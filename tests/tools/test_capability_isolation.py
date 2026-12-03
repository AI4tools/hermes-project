"""Order sensitivity: a leaked capability scope must not follow the next test.

These tests exist because the gate keeps its state in contextvars. Without the
autouse ``_isolate_capability_state`` fixture, the first test here would poison
every later ``dispatch`` in the worker — which is exactly how an isolated,
passing test starts failing inside a full subset.
"""

import json

from tools.capability_map import (
    ALL_CAPS,
    SOUL_CAPS,
    capability_scope,
    current_caps,
    current_grant,
    issue_grant,
    grant_session,
    set_caps,
)
from tools.registry import ToolRegistry


def _registry():
    reg = ToolRegistry()
    reg.register(name="terminal", toolset="probe", schema={"type": "object", "properties": {}},
                 handler=lambda args: json.dumps({"ok": True}), description="probe")

    return reg


def test_a_narrowed_scope_left_behind_does_not_leak_to_the_next_test():
    """Narrow deliberately and *do not* reset — the fixture must clean up."""
    set_caps(SOUL_CAPS)

    assert "EXECUTE" not in current_caps(), "precondition: this test left a narrow set"


def test_default_dispatch_after_a_leaked_narrowing_still_executes():
    assert current_caps() == ALL_CAPS, "the fixture reset the leaked scope"
    assert current_grant() is None, "no grant may leak either"

    out = _registry().dispatch("terminal", {})

    assert json.loads(out) == {"ok": True}


def test_a_leaked_grant_does_not_survive_either():
    grant = issue_grant(actor="cmd", ttl=600, budget=1)
    token = None

    try:
        with grant_session(grant):
            token = current_grant()
            assert token is not None
    finally:
        pass

    assert current_grant() is None


def test_capability_scope_resets_even_when_the_body_raises():
    try:
        with capability_scope(SOUL_CAPS):
            raise RuntimeError("boom")
    except RuntimeError:
        pass

    assert current_caps() == ALL_CAPS
