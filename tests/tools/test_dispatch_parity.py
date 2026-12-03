"""Dispatch shape parity: every path returns a JSON *string*, as before S1.

The gate, the grant check and the audit logger were added around the handler
call. None of them may change what a caller receives on the default (staged)
path: a string, parseable to a dict, with the handler's own payload intact.
"""

import json

import pytest

from tools.capability_map import GrantScope, SOUL_CAPS, capability_scope, grant_session, issue_grant
from tools.registry import ToolRegistry


@pytest.fixture
def reg():
    registry = ToolRegistry()
    registry.register(name="read_file", toolset="probe", schema={"type": "object", "properties": {}},
                      handler=lambda args: json.dumps({"ok": True, "n": 1}), description="read")
    registry.register(name="write_file", toolset="probe", schema={"type": "object", "properties": {}},
                      handler=lambda args: json.dumps({"ok": True}), description="write")
    registry.register(name="terminal", toolset="probe", schema={"type": "object", "properties": {}},
                      handler=lambda args: json.dumps({"ok": True}), description="exec")

    return registry


def test_default_caps_return_the_handler_payload_as_a_string(reg):
    out = reg.dispatch("write_file", {"path": "/tmp/x"})

    assert isinstance(out, str), "dispatch must stay str-typed (it used to be, always)"
    assert json.loads(out) == {"ok": True}


def test_unknown_tool_is_still_an_error_string(reg):
    out = reg.dispatch("no_such_tool", {})

    assert isinstance(out, str)
    assert "Unknown tool" in json.loads(out)["error"]


def test_capability_denial_is_a_string_not_a_dict(reg):
    with capability_scope(SOUL_CAPS):
        out = reg.dispatch("terminal", {})

    assert isinstance(out, str)
    payload = json.loads(out)
    assert payload["error"] == "capability_denied"
    assert payload["required"] == "EXECUTE"


def test_grant_denial_is_a_string_not_a_dict(reg):
    grant = issue_grant(actor="cmd", scope=GrantScope(tools=("terminal",), write=("/tmp",)),
                        budget=0, ttl=600)

    with grant_session(grant):
        out = reg.dispatch("terminal", {})

    assert isinstance(out, str)
    payload = json.loads(out)
    assert payload["error"] == "grant_denied"
    assert payload["reason"] == "budget_exhausted"


def test_observe_tool_is_unaffected_by_the_gate(reg):
    with capability_scope(SOUL_CAPS):
        out = reg.dispatch("read_file", {"path": "/tmp/x"})

    assert isinstance(out, str)
    assert json.loads(out)["ok"] is True
