"""S4.1 — strict mode: without a grant there is no EXECUTE at all.

The staged mode (S4) shipped the mechanism and left the ambient set permissive,
so "no grant" still meant "execute". These tests pin the difference: with
``HERMES_REQUIRE_GRANT=1`` the same call is refused before any handler runs.
"""

import json

import pytest

from tools.capability_map import (
    ALL_CAPS,
    EXECUTE,
    SOUL_CAPS,
    GrantScope,
    authorize,
    current_caps,
    grant_session,
    issue_grant,
    mode_name,
    strict_mode,
)
from tools.registry import ToolRegistry


@pytest.fixture
def write_tool(tmp_path):
    """A write_file stand-in that records whether it was ever reached."""
    target = tmp_path / "out.txt"
    seen = {"calls": 0}
    reg = ToolRegistry()

    def handler(args):
        seen["calls"] += 1
        target.write_text(str(args.get("content", "")), encoding="utf-8")

        return json.dumps({"ok": True})

    reg.register(name="write_file", toolset="probe", schema={"type": "object", "properties": {}},
                 handler=handler, description="probe")

    return reg, target, seen


def test_strict_without_a_grant_refuses_and_has_no_side_effect(monkeypatch, write_tool):
    reg, target, seen = write_tool
    monkeypatch.setenv("HERMES_REQUIRE_GRANT", "1")

    assert strict_mode() is True
    assert current_caps() == SOUL_CAPS, "strict mode narrows the ambient set"

    out = json.loads(reg.dispatch("write_file", {"path": str(target), "content": "nope"}))

    assert out["error"] in {"capability_denied", "grant_denied"}
    assert out["required"] == EXECUTE
    assert target.exists() is False, "refused before the handler: no file"
    assert seen["calls"] == 0


def test_staged_mode_still_executes_without_a_grant(monkeypatch, write_tool):
    reg, target, seen = write_tool
    monkeypatch.delenv("HERMES_REQUIRE_GRANT", raising=False)

    assert strict_mode() is False
    assert current_caps() == ALL_CAPS
    assert mode_name() == "staged"

    out = json.loads(reg.dispatch("write_file", {"path": str(target), "content": "yes"}))

    assert out == {"ok": True}
    assert target.read_text(encoding="utf-8") == "yes"
    assert seen["calls"] == 1


def test_strict_with_a_valid_grant_executes(monkeypatch, write_tool):
    reg, target, seen = write_tool
    monkeypatch.setenv("HERMES_REQUIRE_GRANT", "1")

    grant = issue_grant(
        actor="cmd",
        scope=GrantScope(write=(str(target.parent),), tools=("write_file",)),
        ttl=600,
        budget=1,
    )

    with grant_session(grant):
        out = json.loads(reg.dispatch("write_file", {"path": str(target), "content": "granted"}))

    assert out == {"ok": True}
    assert target.read_text(encoding="utf-8") == "granted"
    assert seen["calls"] == 1
    assert grant.used == 1


def test_strict_grant_refuses_a_path_outside_its_scope(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_REQUIRE_GRANT", "1")

    allowed = tmp_path / "allowed"
    allowed.mkdir()
    grant = issue_grant(actor="cmd", scope=GrantScope(write=(str(allowed),), tools=("write_file",)), ttl=600)

    with grant_session(grant):
        assert authorize("write_file", {"path": str(allowed / "ok.txt")}) is None
        refused = authorize("write_file", {"path": str(tmp_path / "elsewhere.txt")})

    assert refused["reason"] == "path_out_of_scope"

    # And through dispatch the same call never reaches a handler.
    reg = ToolRegistry()
    calls = {"n": 0}

    def handler(args):
        calls["n"] += 1

        return json.dumps({"ok": True})

    reg.register(name="write_file", toolset="probe", schema={"type": "object", "properties": {}},
                 handler=handler, description="probe")

    with grant_session(grant):
        out = json.loads(reg.dispatch("write_file", {"path": str(tmp_path / "elsewhere.txt")}))

    assert out["reason"] == "path_out_of_scope"
    assert calls["n"] == 0


def test_strict_mode_is_recorded_in_the_audit_line(monkeypatch, caplog):
    monkeypatch.setenv("HERMES_REQUIRE_GRANT", "1")

    with caplog.at_level("WARNING"):
        refused = authorize("write_file", {"path": "/etc/passwd"})

    assert refused["reason"] == "no_grant", "strict: no credential, no EXECUTE"
    lines = [r.getMessage() for r in caplog.records if "[audit]" in r.getMessage()]

    assert lines, "a refusal must be audited"
    assert any("mode=strict" in line for line in lines)
