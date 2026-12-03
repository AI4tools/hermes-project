"""S4 — grants: EXECUTE is a credential, not a switch.

Checked in the order the gate enforces them (deny → grant state → capability →
tool scope → path scope → budget), plus the auto-demote that turns "expired"
into "cannot execute" rather than "runs anyway".
"""

import json
import time

import pytest

from tools.capability_map import (
    ALL_CAPS,
    DENY_TOOLS,
    EXECUTE,
    SOUL_CAPS,
    Grant,
    GrantScope,
    approval_required,
    authorize,
    current_caps,
    current_grant,
    grant_session,
    issue_grant,
    revoke_grant,
)
from tools.registry import ToolRegistry


@pytest.fixture(autouse=True)
def _clean_deny():
    saved = set(DENY_TOOLS)
    DENY_TOOLS.clear()
    yield
    DENY_TOOLS.clear()
    DENY_TOOLS.update(saved)


def _scope(tmp_path, *, tools=("terminal", "write_file"), write=None):
    return GrantScope(write=tuple(str(w) for w in (write or (tmp_path,))), tools=tuple(tools))


def test_no_grant_and_no_enforcement_is_legacy_pass_through(monkeypatch):
    monkeypatch.delenv("HERMES_GRANT_ENFORCE", raising=False)

    assert authorize("terminal", {"command": "ls"}) is None, "staged rollout: unchanged without a grant"
    assert EXECUTE in current_caps()


def test_ttl_expiry_refuses_and_demotes(monkeypatch):
    monkeypatch.delenv("HERMES_GRANT_ENFORCE", raising=False)
    grant = issue_grant(actor="cmd", scope=_scope("/tmp"), ttl=1.0, now=1000.0)

    with grant_session(grant):
        assert authorize("terminal", {"command": "ls"}, now=1000.5) is None
        later = authorize("terminal", {"command": "ls"}, now=1002.0)

    assert later["reason"] == "expired"
    assert set(later["grant_id"]) <= set(grant.grant_id)
    # Auto-demote happened inside the context: the very next call sees SOUL caps.
    with grant_session(grant):
        assert authorize("terminal", {"command": "ls"}, now=1002.0)["reason"] == "expired"
        assert current_caps() == SOUL_CAPS or EXECUTE not in current_caps()


def test_budget_two_allows_two_then_refuses_and_demotes():
    grant = issue_grant(actor="cmd", scope=_scope("/tmp"), budget=2, ttl=600)

    with grant_session(grant):
        assert authorize("terminal", {"command": "a"}) is None
        assert authorize("terminal", {"command": "b"}) is None
        third = authorize("terminal", {"command": "c"})

        assert third["reason"] == "budget_exhausted"
        assert grant.used == 2
        assert EXECUTE not in current_caps(), "budget exhaustion must drop the context to SOUL"


def test_path_outside_scope_write_is_refused(tmp_path):
    inside = tmp_path / "inside"
    inside.mkdir()
    grant = issue_grant(actor="cmd", scope=GrantScope(write=(str(inside),), tools=("write_file",)), ttl=600)

    with grant_session(grant):
        assert authorize("write_file", {"path": str(inside / "ok.txt")}) is None
        refused = authorize("write_file", {"path": str(tmp_path / "outside.txt")})

    assert refused["reason"] == "path_out_of_scope"
    assert refused["path"].endswith("outside.txt")


def test_revoked_and_forged_grants_are_refused():
    grant = issue_grant(actor="cmd", scope=_scope("/tmp"), ttl=600)

    assert revoke_grant(grant.grant_id) == 1
    with grant_session(grant):
        assert authorize("terminal", {"command": "ls"})["reason"] == "revoked"

    forged = Grant(actor="mallory", scope=_scope("/tmp"), ttl=600)
    with grant_session(forged):
        assert authorize("terminal", {"command": "ls"})["reason"] == "unknown_grant"


def test_deny_list_short_circuits_before_the_grant():
    DENY_TOOLS.add("terminal")
    grant = issue_grant(actor="cmd", scope=_scope("/tmp"), ttl=600)

    with grant_session(grant):
        refused = authorize("terminal", {"command": "ls"})

    assert refused["reason"] == "denied_tool"
    assert grant.used == 0, "a denied tool must not spend budget"


def test_tool_out_of_scope():
    grant = issue_grant(actor="cmd", scope=GrantScope(tools=("write_file",), write=("/tmp",)), ttl=600)

    with grant_session(grant):
        assert authorize("terminal", {"command": "ls"})["reason"] == "tool_out_of_scope"


def test_capability_not_granted():
    # The grant names terminal, but only hands out OBSERVE: the call needs EXECUTE.
    grant = issue_grant(actor="reader", grants=("OBSERVE",), scope=GrantScope(tools=("terminal",)), ttl=600)

    with grant_session(grant):
        refused = authorize("terminal", {"command": "ls"})

    assert refused["reason"] == "capability_not_granted"
    assert refused["required"] == "EXECUTE"


def test_high_risk_still_needs_the_human_gate():
    grant = issue_grant(actor="cmd", scope=_scope("/tmp"), ttl=600)

    with grant_session(grant):
        assert authorize("terminal", {"command": "ls"}) is None
        assert approval_required("terminal") is True, "a grant must not mint consent"
        assert approval_required("read_file") is False


def test_dispatch_honours_the_grant_and_then_refuses():
    reg = ToolRegistry()
    calls = {"n": 0}

    def handler(args):
        calls["n"] += 1

        return json.dumps({"ok": True})

    reg.register(name="terminal", toolset="probe", schema={"type": "object", "properties": {}},
                 handler=handler, description="probe")

    grant = issue_grant(actor="cmd", scope=GrantScope(tools=("terminal",), write=("/nonexistent",)), budget=1, ttl=600)

    with grant_session(grant):
        first = json.loads(reg.dispatch("terminal", {}))
        second = json.loads(reg.dispatch("terminal", {}))

    assert first == {"ok": True}
    assert second["error"] == "grant_denied"
    assert second["reason"] == "budget_exhausted"
    assert calls["n"] == 1, "the refused call must never reach the handler"
