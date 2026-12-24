"""The lazy-session tool snapshot in ``session.info`` is memoized.

The banner/status snapshot is polled; a lazy session has no agent to read the tool list off, so
every poll used to run a full ``get_tool_definitions`` (registry sweep + per-tool check_fn probes).
This pins the memo: same policy -> one build, changed policy -> a rebuild.
"""
from __future__ import annotations

import pytest

from gateway import session_local_inventory as inventory


class _Policy:
    platform = "local"
    source = "desktop"

    def __init__(self, toolsets=("core",), config=None):
        self._toolsets = list(toolsets)
        self._config = config or {}

    def current_toolsets(self, config):
        return list(self._toolsets)

    def config(self, authority, secrets=False):
        return self._config


@pytest.fixture(autouse=True)
def _reset_cache():
    inventory._POLICY_TOOLS_CACHE.clear()
    yield
    inventory._POLICY_TOOLS_CACHE.clear()


def test_same_policy_builds_tools_once(monkeypatch):
    calls = []

    def fake_get_tool_definitions(**kwargs):
        calls.append(kwargs)
        return [{"type": "function", "function": {"name": "terminal"}},
                {"type": "function", "function": {"name": "read_file"}}]

    import model_tools

    monkeypatch.setattr(model_tools, "get_tool_definitions", fake_get_tool_definitions)

    first_enabled, first = inventory._policy_tools(_Policy(), {})
    second_enabled, second = inventory._policy_tools(_Policy(), {})

    assert len(calls) == 1, "the second poll must come from the memo, not a rebuild"
    assert first_enabled == second_enabled
    assert [t["function"]["name"] for t in first] == ["terminal", "read_file"]
    assert [t["function"]["name"] for t in second] == ["terminal", "read_file"]
    # Callers get their own list: one session snapshot must not mutate another's tools.
    second.append({"type": "function", "function": {"name": "extra"}})
    assert [t["function"]["name"] for t in inventory._policy_tools(_Policy(), {})[1]] == ["terminal", "read_file"]


def test_changed_toolsets_rebuild(monkeypatch):
    calls = []

    def fake_get_tool_definitions(**kwargs):
        calls.append(kwargs)
        return [{"type": "function", "function": {"name": "terminal"}}]

    import model_tools

    monkeypatch.setattr(model_tools, "get_tool_definitions", fake_get_tool_definitions)

    inventory._policy_tools(_Policy(("core",)), {})
    inventory._policy_tools(_Policy(("core", "web")), {})

    assert len(calls) == 2
    assert calls[1]["enabled_toolsets"] == ["core", "web"]


def test_disabled_none_does_not_crash(monkeypatch):
    calls = []

    def fake_get_tool_definitions(**kwargs):
        calls.append(kwargs)
        return [{"type": "function", "function": {"name": "read_file"}}]

    import model_tools
    import toolsets

    monkeypatch.setattr(model_tools, "get_tool_definitions", fake_get_tool_definitions)
    monkeypatch.setattr(toolsets, "session_disabled_toolsets", lambda *args, **kwargs: None)

    enabled, tools = inventory._policy_tools(_Policy(), {})
    again_enabled, again_tools = inventory._policy_tools(_Policy(), {})

    assert enabled == again_enabled == ["core"]
    assert [tool["function"]["name"] for tool in tools] == ["read_file"]
    assert [tool["function"]["name"] for tool in again_tools] == ["read_file"]
    assert len(calls) == 1
    assert calls[0]["disabled_toolsets"] is None
