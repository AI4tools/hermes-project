"""S7b — workspace confinement per session, behind HERMES_EXEC_DOMAIN."""

import json
from pathlib import Path

import pytest

from gateway import exec_domain
from gateway.exec_domain import DomainEscape, confine, ensure, forget, workspace_root
from tools.registry import ToolRegistry


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.delenv(exec_domain.ENV_FLAG, raising=False)
    yield
    monkeypatch.delenv(exec_domain.ENV_FLAG, raising=False)


def _writer_registry():
    reg = ToolRegistry()
    reg.register(
        name="write_file",
        toolset="probe",
        schema={"type": "object", "properties": {}},
        handler=lambda args: json.dumps({"wrote": str(args.get("path"))}),
        description="probe",
    )

    return reg


def test_workspace_root_is_derived_from_the_scoped_session_key():
    root = workspace_root("acme.cn.pc-a:main")

    assert root.parts[-4:] == ("acme", "cn", "pc-a", "main")
    assert "workspaces" in root.parts


def test_two_sessions_writing_the_same_relative_name_do_not_collide(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.setenv(exec_domain.ENV_FLAG, "1")
    reg = _writer_registry()

    first = json.loads(reg.dispatch("write_file", {"path": "notes.txt"}, session_id="acme.cn.pc-a:alice"))
    second = json.loads(reg.dispatch("write_file", {"path": "notes.txt"}, session_id="acme.cn.pc-a:bob"))

    alice = Path(first["wrote"])
    bob = Path(second["wrote"])

    assert alice != bob
    assert alice.parent.name == "alice"
    assert bob.parent.name == "bob"
    assert Path(tmp_path, "workspaces") in alice.parents


def test_traversal_and_absolute_paths_outside_escape(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.setenv(exec_domain.ENV_FLAG, "1")
    reg = _writer_registry()

    for bad in ("../../etc/passwd", str(tmp_path / "outside.txt"), "/etc/passwd"):
        out = json.loads(reg.dispatch("write_file", {"path": bad}, session_id="acme.cn.pc-a:alice"))

        assert out["error"] == "domain_escape", bad
        assert out["reason"] == "domain_escape"
        assert out["workspace"]

    assert not (tmp_path / "outside.txt").exists()


def test_confine_accepts_a_path_inside_the_workspace(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    root = ensure("acme.cn.pc-a:alice")

    inside = confine("sub/deep.txt", "acme.cn.pc-a:alice")
    absolute_inside = confine(str(root / "already.txt"), "acme.cn.pc-a:alice")

    assert Path(tmp_path) in inside.parents
    assert inside.parent.name == "sub"
    assert absolute_inside == root / "already.txt"


def test_escape_raises_the_typed_error(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))

    with pytest.raises(DomainEscape) as excinfo:
        confine("../../nope.txt", "acme.cn.pc-a:alice")

    assert excinfo.value.code == "domain_escape"
    assert "outside this session's workspace" in str(excinfo.value)


def test_forget_removes_only_that_session(monkeypatch, tmp_path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    alice = ensure("acme.cn.pc-a:alice")
    bob = ensure("acme.cn.pc-a:bob")

    assert forget("acme.cn.pc-a:alice") is True
    assert alice.exists() is False
    assert bob.exists() is True
    assert forget("acme.cn.pc-a:alice") is False


def test_flag_off_leaves_paths_exactly_as_given(monkeypatch, tmp_path):
    """The reverse check: without the flag nothing is rewritten or refused."""
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.delenv(exec_domain.ENV_FLAG, raising=False)
    reg = _writer_registry()

    outside = tmp_path / "outside.txt"
    out = json.loads(reg.dispatch("write_file", {"path": str(outside)}, session_id="acme.cn.pc-a:alice"))

    assert out["wrote"] == str(outside), "the handler saw the original path"
    assert not Path(tmp_path, "workspaces").exists(), "no workspace was created"

    traversed = json.loads(reg.dispatch("write_file", {"path": "../../x.txt"}, session_id="acme.cn.pc-a:alice"))

    assert traversed["wrote"] == "../../x.txt"
