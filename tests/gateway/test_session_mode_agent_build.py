"""Gateway turn builds bind the stored Code/Plan posture read from ``state_meta``."""
from __future__ import annotations

from types import SimpleNamespace

from agent.mode_context import plan_mode_active
from gateway.session_execution import GatewaySessionAgentMixin


class _Turn(GatewaySessionAgentMixin):
    def __init__(self, runner, ctx):
        self._runner = runner
        self._ctx = ctx


def _build(monkeypatch, modes, *, session_id="sid-1", session_key="key-1", get_error=False):
    if get_error:
        class _BrokenMeta:
            def get(self, _key):
                raise RuntimeError("state_meta unavailable")

        store = SimpleNamespace(state_meta=_BrokenMeta())
    else:
        store = SimpleNamespace(state_meta=SimpleNamespace(get=modes.get))
    runner = SimpleNamespace(
        session_authority=SimpleNamespace(persistence=store),
        _prefill_messages=None,
        _refresh_fallback_model=lambda: None,
    )
    source = SimpleNamespace(
        user_id=None, user_id_alt=None, user_name=None, chat_id="chat", chat_name=None,
        chat_type=None, thread_id=None,
    )
    seen = []

    def AIAgent(**_kwargs):
        seen.append(plan_mode_active())
        return SimpleNamespace(plan_mode=seen[-1])

    ctx = SimpleNamespace(
        source=source, AIAgent=AIAgent, user_config={}, enabled_toolsets=["file"],
        disabled_toolsets=None, session_id=session_id, session_key=session_key,
    )
    monkeypatch.setattr("gateway.session_policy.policy_for_source", lambda runner, source: None)
    _Turn(runner, ctx)._build_fresh_agent(
        {"model": "m", "runtime": {}}, "local", None, 10, None, {}, False,
    )
    return seen


def test_build_fresh_agent_uses_plan_mode_scope(monkeypatch):
    seen = _build(monkeypatch, {"session_mode:sid-plan": "plan"}, session_id="sid-plan", session_key="k")
    assert seen == [True]
    assert plan_mode_active() is False


def test_build_fresh_agent_uses_code_mode_scope(monkeypatch):
    # No stored session_id falls back to the session key for the mode lookup.
    seen = _build(monkeypatch, {"session_mode:key-code": "code"}, session_id=None, session_key="key-code")
    assert seen == [False]
    assert plan_mode_active() is False


def test_build_fresh_agent_mode_read_failure_defaults_to_code(monkeypatch):
    seen = _build(monkeypatch, {}, get_error=True)
    assert seen == [False]
    assert plan_mode_active() is False
