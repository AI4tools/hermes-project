"""S8 — exec backends: the strategy/mechanism seam.

Both implementations must satisfy the same contract; only the mechanism differs.
"""

from __future__ import annotations

import os

import pytest

from gateway.exec_backend import Escape, ExecBackend, LocalFSBackend, NullBackend, get_backend


@pytest.fixture(autouse=True)
def _isolated_home(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "home"))
    monkeypatch.delenv("HERMES_EXEC_BACKEND", raising=False)
    return tmp_path


def test_both_backends_satisfy_the_protocol():
    for backend in (LocalFSBackend(), NullBackend()):
        assert isinstance(backend, ExecBackend), backend.name
        assert backend.name and backend.describe()


def test_local_backend_gives_each_session_its_own_root():
    b = LocalFSBackend()
    a = b.root("tenant-a.region-1.dev1:sA")
    c = b.root("tenant-a.region-1.dev2:sB")
    assert a != c
    assert b.confine("report.txt", "tenant-a.region-1.dev1:sA").parent == a


def test_local_backend_refuses_escapes():
    b = LocalFSBackend()
    key = "tenant-a.region-1.dev1:sA"
    for bad in ("../escape.txt", str(b.root(key).parent / "outside.txt")):
        with pytest.raises(Escape):
            b.confine(bad, key)


def test_local_backend_cleanup_is_idempotent():
    b = LocalFSBackend()
    key = "tenant-a.region-1.dev1:sA"
    b.confine("x.txt", key)
    # Idempotent means "safe to call again", not "always reports work done":
    # the first call removes the tree, the second finds nothing and returns False.
    assert b.cleanup(key) is True
    assert b.cleanup(key) is False


def test_null_backend_refuses_every_confine():
    b = NullBackend()
    with pytest.raises(Escape):
        b.confine("x.txt", "any:session")
    assert b.cleanup("any:session") is True


def test_selector_defaults_to_local():
    assert isinstance(get_backend(), LocalFSBackend)


def test_selector_honours_explicit_null():
    assert isinstance(get_backend({"HERMES_EXEC_BACKEND": "null"}), NullBackend)


def test_selector_falls_back_and_audits_on_unknown():
    assert isinstance(get_backend({"HERMES_EXEC_BACKEND": "container"}), LocalFSBackend)


def test_unknown_backend_audit_line_is_printed(capsys):
    get_backend({"HERMES_EXEC_BACKEND": "container"})
    out = capsys.readouterr().out
    assert "action=exec_backend" in out and "fallback=local" in out


def test_registry_env_path_still_uses_the_local_backend(monkeypatch):
    # The wiring keeps reading the backend selector, so an env typo cannot silently
    # change which directory a tool writes into.
    monkeypatch.setenv("HERMES_EXEC_BACKEND", "container")
    b = get_backend(os.environ)
    assert isinstance(b, LocalFSBackend)
    assert b.confine("a.txt", "t.r.d:s").name == "a.txt"
