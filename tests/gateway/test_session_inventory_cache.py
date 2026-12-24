"""Focused tests for the cached/single-flight banner inventory in ``session_local_inventory``."""
from __future__ import annotations

import asyncio
import os
import threading
from types import SimpleNamespace

import pytest

from gateway import session_local_inventory as inventory
from gateway.session_contract import SessionRef
from persistence.core.errors import AuthorityRefusal


def _inventory_result(**overrides):
    result = {'tools': {'core': ['tool']}, 'skills': {}, 'mcp_servers': [], 'version': 'v',
              'release_date': 'd', 'branch': 'main', 'project': None, 'update_behind': None,
              'update_command': ''}
    result.update(overrides)
    return result


def _policy(cwd, **overrides):
    values = {'source': 'gui', 'platform': 'local', 'cwd': str(cwd), 'model': 'm',
              'toolsets': ('core',), 'config_json': '{}', 'request_json': '{}'}
    values.update(overrides)
    return SimpleNamespace(**values)


class _FakeAuthority:
    def __init__(self, profile_dir, agent=None):
        self.profile_id = str(profile_dir)
        self.runner = SimpleNamespace()
        self.sessions = {'s1': SimpleNamespace(source=SimpleNamespace(platform='local'))}
        self._agent = agent

    def agent(self, ref):
        return self._agent


@pytest.fixture
def env(tmp_path, monkeypatch):
    from gateway import session_local, session_policy, session_usage

    home = tmp_path / 'home'
    home.mkdir()
    config_path = home / 'config.yaml'
    config_path.write_text('model: {default: m}\n')
    policy_holder = {'policy': _policy(tmp_path)}
    volatile_holder = {'value': {'branch': 'main', 'project': None, 'update_behind': None,
                                 'update_command': ''}}
    calls = []
    authority = _FakeAuthority(home)

    def default_inventory(auth, policy, agent, cwd):
        calls.append((auth, policy, agent, cwd))
        return _inventory_result()

    def fake_local_info(auth, ref):
        auth.sessions[ref.session_id]  # emulate real local_session_info's dict lookup
        return {'cwd': str(tmp_path), 'lazy': True, 'tool_count': None}

    monkeypatch.setattr(session_local, 'local_session_info', fake_local_info)
    monkeypatch.setattr(session_policy, 'policy_for_source',
                        lambda runner, source: policy_holder['policy'])
    monkeypatch.setattr(session_usage, 'snapshot_usage', lambda auth, ref, agent: None)
    monkeypatch.setattr(inventory, 'session_inventory', default_inventory)
    monkeypatch.setattr(inventory, 'volatile_inventory',
                        lambda cwd: dict(volatile_holder['value']))
    return SimpleNamespace(tmp_path=tmp_path, home=home, config_path=config_path,
                           policy_holder=policy_holder, volatile_holder=volatile_holder,
                           calls=calls, authority=authority,
                           ref=SessionRef(str(home), 's1'))


@pytest.mark.asyncio
async def test_cache_hit_reuses_inventory_and_returns_deep_copies(env, monkeypatch):
    authority, ref = env.authority, env.ref
    first = await inventory.snapshot_info(authority, ref)
    assert len(env.calls) == 1
    assert first['tools'] == {'core': ['tool']}

    # Mutating a caller's snapshot must not poison the cached value.
    first['tools']['core'].append('poison')
    first['branch'] = 'poison-branch'

    env.volatile_holder['value']['branch'] = 'feature-x'
    second = await inventory.snapshot_info(authority, ref)
    assert len(env.calls) == 1, 'cache hit must not rebuild session_inventory'
    assert second['tools'] == {'core': ['tool']}
    assert second['branch'] == 'feature-x'

    # A recreated policy object with identical values keeps the same cache key.
    env.policy_holder['policy'] = _policy(env.tmp_path)
    third = await inventory.snapshot_info(authority, ref)
    assert len(env.calls) == 1, 'policy identity must not be part of the cache key'
    assert third['tools'] == {'core': ['tool']}


@pytest.mark.asyncio
async def test_concurrent_snapshots_single_flight_and_survive_cancel(env, monkeypatch):
    authority, ref = env.authority, env.ref
    started, release = threading.Event(), threading.Event()
    builds = []

    def gated_inventory(auth, policy, agent, cwd):
        builds.append(1)
        started.set()
        assert release.wait(5.0), 'timed out waiting for release gate'
        return _inventory_result(tools={'core': ['single-flight']})

    monkeypatch.setattr(inventory, 'session_inventory', gated_inventory)
    first = asyncio.create_task(inventory.snapshot_info(authority, ref))
    assert await asyncio.to_thread(started.wait, 5.0)
    second = asyncio.create_task(inventory.snapshot_info(authority, ref))
    await asyncio.sleep(0.05)

    # Cancelling the first waiter must not cancel the shielded build; the retry joins it.
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first
    assert not second.done()
    release.set()
    result = await asyncio.wait_for(second, timeout=5.0)
    assert len(builds) == 1
    assert result['tools'] == {'core': ['single-flight']}


@pytest.mark.asyncio
async def test_resume_serves_expired_stale_inventory_and_refreshes_background(env, monkeypatch):
    authority, ref = env.authority, env.ref
    now = [1000.0]
    monkeypatch.setattr(inventory, 'time', SimpleNamespace(monotonic=lambda: now[0]))
    version = {'n': 1}
    started, release = threading.Event(), threading.Event()
    builds = []

    def versioned_inventory(auth, policy, agent, cwd):
        builds.append(version['n'])
        if version['n'] == 1:
            return _inventory_result(tools={'core': ['tool-v1']}, branch='main')
        started.set()
        assert release.wait(5.0), 'timed out waiting for background release'
        return _inventory_result(tools={'core': ['tool-v2']}, branch='main')

    monkeypatch.setattr(inventory, 'session_inventory', versioned_inventory)
    first = await inventory.snapshot_info(authority, ref)
    assert first['tools'] == {'core': ['tool-v1']}

    version['n'] = 2
    now[0] += 120.0  # past the fresh TTL, so resume must serve stale while rebuilding
    env.volatile_holder['value']['branch'] = 'new-branch'
    pending = asyncio.create_task(inventory.snapshot_info(authority, ref, resume=True))
    stale = await asyncio.wait_for(pending, timeout=2.0)
    assert stale['tools'] == {'core': ['tool-v1']}
    assert stale['branch'] == 'new-branch'
    assert await asyncio.to_thread(started.wait, 5.0)
    assert len(builds) == 2

    release.set()
    await asyncio.gather(*list(getattr(authority, '_inventory_inflight', {}).values()))
    refreshed = await inventory.snapshot_info(authority, ref)
    assert refreshed['tools'] == {'core': ['tool-v2']}
    assert len(builds) == 2


@pytest.mark.asyncio
async def test_cache_hit_refreshes_volatile_fields(env):
    authority, ref = env.authority, env.ref
    first = await inventory.snapshot_info(authority, ref)
    assert first['branch'] == 'main'
    assert len(env.calls) == 1
    env.volatile_holder['value'].update(branch='feature-y', project={'id': 'p1'},
                                        update_behind=4, update_command='hermes update')
    second = await inventory.snapshot_info(authority, ref)
    assert len(env.calls) == 1, 'volatile refresh must stay a cache hit'
    assert second['branch'] == 'feature-y'
    assert second['project'] == {'id': 'p1'}
    assert second['update_behind'] == 4
    assert second['update_command'] == 'hermes update'


def test_volatile_inventory_collects_moving_banner_fields(monkeypatch):
    from hermes_cli import banner, config
    from tui_gateway import git_probe

    monkeypatch.setattr(git_probe, 'branch', lambda cwd: 'branch-x')
    monkeypatch.setattr(inventory, '_project', lambda cwd: {'id': 'p1'})
    monkeypatch.setattr(inventory, '_start_update_prefetch', lambda: None)
    monkeypatch.setattr(banner, 'get_update_result', lambda timeout=0.5: 7)
    monkeypatch.setattr(config, 'recommended_update_command', lambda: 'hermes update')
    assert inventory.volatile_inventory('/tmp/repo') == {
        'branch': 'branch-x', 'project': {'id': 'p1'},
        'update_behind': 7, 'update_command': 'hermes update'}


@pytest.mark.asyncio
async def test_cache_key_invalidates_on_state_changes(env, monkeypatch):
    from tools import registry as registry_mod

    authority, ref = env.authority, env.ref

    async def poll():
        return await inventory.snapshot_info(authority, ref)

    await poll()
    assert len(env.calls) == 1

    # Same policy values in a new object -> still a cache hit.
    env.policy_holder['policy'] = _policy(env.tmp_path)
    await poll()
    assert len(env.calls) == 1

    # Registry generation changes on plugin/MCP tool registration.
    monkeypatch.setattr(registry_mod.registry, '_generation',
                        registry_mod.registry._generation + 1)
    await poll()
    assert len(env.calls) == 2

    # check_fn invalidation epoch changes on /reload-mcp, reprobe, etc.
    monkeypatch.setattr(registry_mod, '_check_fn_epoch', registry_mod._check_fn_epoch + 1)
    await poll()
    assert len(env.calls) == 3

    # Frozen policy values change.
    env.policy_holder['policy'] = _policy(env.tmp_path, config_json='{"model": {"provider": "x"}}')
    await poll()
    assert len(env.calls) == 4

    # Kanban task environment flag participates in tool selection.
    monkeypatch.setenv('HERMES_KANBAN_TASK', 'task-1')
    await poll()
    assert len(env.calls) == 5

    # Profile config.yaml stat/content fingerprint changes.
    env.config_path.write_text('model: {default: other}\n')
    stat = env.config_path.stat()
    os.utime(env.config_path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    await poll()
    assert len(env.calls) == 6

    # Resident agent identity/attributes change the snapshot.
    authority._agent = SimpleNamespace(
        model='m2', provider='p', requested_provider='p', base_url='http://x',
        tools=[{'function': {'name': 'terminal'}}], enabled_toolsets=['terminal'],
        _cached_system_prompt='sys', context_compressor=SimpleNamespace(context_length=64000))
    await poll()
    assert len(env.calls) == 7
    await poll()
    assert len(env.calls) == 7


@pytest.mark.asyncio
async def test_snapshot_info_refuses_not_found_when_retired_after_authorize(env, monkeypatch):
    from gateway import session_local

    authority, ref = env.authority, env.ref

    # Retired before snapshot_info looks up the live entry.
    authority.sessions.pop('s1')
    with pytest.raises(AuthorityRefusal) as before_read:
        await inventory.snapshot_info(authority, ref)
    assert before_read.value.reason == 'not_found'
    assert len(env.calls) == 0

    # Retired while the off-loop local_session_info read runs.
    authority.sessions['s1'] = SimpleNamespace(source=SimpleNamespace(platform='local'))
    fake_local_info = session_local.local_session_info

    def retire_mid_read(auth, ref_arg):
        auth.sessions.pop(ref_arg.session_id, None)
        return fake_local_info(auth, ref_arg)

    monkeypatch.setattr(session_local, 'local_session_info', retire_mid_read)
    with pytest.raises(AuthorityRefusal) as during_read:
        await inventory.snapshot_info(authority, ref)
    assert during_read.value.reason == 'not_found'
    assert len(env.calls) == 0
