"""Tests for the bundled ``coding_worker`` plugin."""

from __future__ import annotations

import base64
import importlib
import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest

from plugins.coding_worker.worker import handle_coding_worker


@pytest.fixture
def repo(tmp_path):
    """A real temp git repo with one commit."""
    repo = tmp_path / "repo"
    repo.mkdir()
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}

    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=str(repo), capture_output=True, text=True,
            stdin=subprocess.DEVNULL, env=env, check=True, timeout=30,
        )

    git("init", "-q")
    git("config", "user.email", "test@test")
    git("config", "user.name", "Test")
    (repo / "README.md").write_text("hello\n", encoding="utf-8")
    git("add", "-A")
    git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "seed")
    return repo


class _OpenCodeState:
    def __init__(self, repo):
        self.repo, self.lock, self._seq = Path(repo), threading.Lock(), 0
        self.sessions, self.messages, self.prompts = {}, {}, {}
        self.permissions, self.replies, self.interrupts = {}, {}, []
        self.require_permission = self.write_file = False

    def _next(self):
        self._seq += 1
        return self._seq

    def _add(self, sid, msg):
        self.messages.setdefault(sid, []).insert(0, msg)

    def assistant(self, sid):
        self._add(sid, {
            "type": "assistant", "time": {"created": self._next()},
            "content": [
                {"type": "text", "text": "Fake OpenCode worker finished the task."},
                {"type": "tool", "name": "edit", "id": "call_edit",
                 "state": {"status": "completed", "input": {"path": "src/new_feature.py"},
                           "content": "ok"}},
            ],
        })

    def idle(self, sid, outcome="succeeded"):
        if outcome == "interrupted" and any(m.get("type") == "idle"
                                            for m in self.messages.get(sid, [])):
            return
        self._add(sid, {"type": "idle", "time": {"created": self._next()},
                        "outcome": outcome})


class _Handler(BaseHTTPRequestHandler):
    state: _OpenCodeState = None
    expected_auth = "Basic " + base64.b64encode(b"opencode:test-pw").decode("ascii")

    def log_message(self, *args):
        pass

    def _send(self, payload, code=200):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def _handle(self, method):
        if self.headers.get("Authorization") != self.expected_auth:
            self._send({"error": "unauthorized"}, 401); return
        parts = [unquote(p) for p in urlsplit(self.path).path.split("/") if p]
        st = self.state
        if parts[:2] != ["api", "session"]:
            self._send({"error": "not found"}, 404); return
        with st.lock:
            if method == "POST" and len(parts) == 2:
                body = self._body()
                sid = f"ses_fake_{len(st.sessions) + 1}"
                st.sessions[sid] = (body.get("location") or {}).get("directory", "")
                st.messages[sid], st.prompts[sid], st.permissions[sid] = [], [], []
                self._send({"data": {"id": sid}}); return
            sid, action = parts[2], (parts[3] if len(parts) > 3 else "")
            if method == "GET" and action == "message":
                self._send({"data": list(st.messages.get(sid, []))}); return
            if method == "GET" and action == "permission":
                self._send({"data": list(st.permissions.get(sid, []))}); return
            if method == "POST" and action == "prompt":
                body = self._body()
                st.prompts.setdefault(sid, []).append(body)
                if body.get("delivery") != "steer":
                    if st.write_file:
                        target = Path(st.sessions[sid]) / "src" / "new_feature.py"
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_text("VALUE = 1\n", encoding="utf-8")
                    st.assistant(sid)
                    if st.require_permission and not st.replies:
                        st.permissions[sid] = [{"id": "perm_1", "permission": "edit",
                            "resources": ["src/new_feature.py"], "message": "Allow edit?"}]
                    else:
                        st.idle(sid, "succeeded")
                self._send({"data": {}}); return
            if method == "POST" and action == "permission" and len(parts) >= 6 and parts[5] == "reply":
                rid = parts[4]
                st.replies.setdefault(rid, []).append(self._body().get("decision"))
                st.permissions[sid] = []
                st.assistant(sid); st.idle(sid, "succeeded")
                self._send({"data": {}}); return
            if method == "POST" and action == "interrupt":
                st.interrupts.append(sid); st.idle(sid, "interrupted")
                self._send({}); return
        self._send({"error": "not found"}, 404)

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")


@pytest.fixture
def fake_opencode(tmp_path, monkeypatch, repo):
    state = _OpenCodeState(repo)
    handler = type("Handler", (_Handler,), {"state": state})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    home = tmp_path / "home"
    state_dir = home / ".local" / "state"
    service = state_dir / "opencode" / "service.json"
    service.parent.mkdir(parents=True, exist_ok=True)
    url = f"http://127.0.0.1:{server.server_address[1]}"
    service.write_text(json.dumps({"url": url, "password": "test-pw", "pid": 1}),
                       encoding="utf-8")
    hermes_home = tmp_path / "hermes_home"
    hermes_home.mkdir()
    for key, value in {
        "HOME": str(home),
        "USERPROFILE": str(home),
        "XDG_STATE_HOME": str(state_dir),
        "XDG_CONFIG_HOME": str(home / ".config"),
        "HERMES_HOME": str(hermes_home),
    }.items():
        monkeypatch.setenv(key, value)
    monkeypatch.delenv("OPENCODE_BIN", raising=False)
    try:
        yield state, repo
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _run(repo, **extra):
    args = {"goal": "Add feature", "directory": str(repo), "timeout_seconds": 10}
    args.update(extra)
    return json.loads(handle_coding_worker(args, session_id="sess-parent"))


def test_register_and_availability(tmp_path, monkeypatch):
    plugin = importlib.import_module("plugins.coding_worker")
    captured = {}

    class Ctx:
        def register_tool(self, **kwargs):
            captured.update(kwargs)

    plugin.register(Ctx())
    assert captured["name"] == "coding_worker"
    assert captured["toolset"] == "coding_worker"
    assert captured["schema"]["name"] == "coding_worker"
    assert callable(captured["check_fn"])
    check = plugin.check_coding_worker_requirements

    home = tmp_path / "home"
    service = home / ".local" / "state" / "opencode" / "service.json"
    service.parent.mkdir(parents=True)
    service.write_text(json.dumps(
        {"url": "http://127.0.0.1:4096", "password": "pw", "pid": 1}), encoding="utf-8")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    for key in ("XDG_STATE_HOME", "XDG_CONFIG_HOME", "OPENCODE_BIN"):
        monkeypatch.delenv(key, raising=False)
    assert check() is True

    service.unlink()
    exe = tmp_path / "opencode.exe"
    exe.write_text("", encoding="utf-8")
    monkeypatch.setenv("OPENCODE_BIN", str(exe))
    assert check() is True

    opencode = importlib.import_module("plugins.coding_worker.opencode")
    http_client = importlib.import_module("plugins.coding_worker.http_client")
    monkeypatch.setattr(opencode, "discover_service", lambda: None)
    monkeypatch.setattr(opencode, "resolve_cli_command", lambda: [])
    monkeypatch.setattr(http_client, "discover_service", lambda: None)
    monkeypatch.setattr(http_client, "resolve_cli_command", lambda: [])
    assert check() is False


def test_http_worktree_run_keeps_dirty_worktree(fake_opencode):
    state, repo = fake_opencode
    state.write_file = True
    result = _run(repo)

    assert result["ok"] is True
    assert result["status"] == "succeeded"
    assert result["transport"] == "http"
    assert result["opencode_session_id"].startswith("ses_fake_")
    assert "Fake OpenCode worker finished the task." in result["summary"]
    assert "not verification" in result["verification"]
    assert isinstance(result["duration_seconds"], (int, float))
    assert not isinstance(result["duration_seconds"], bool)

    wt = result["worktree"]
    assert Path(wt["path"]).resolve() != repo.resolve()
    assert wt["branch"].startswith("hermes-subagent/")
    assert wt["kept"] is True
    assert "src/new_feature.py" in result["files_changed"]
    assert not (repo / "src" / "new_feature.py").exists()

    prompt = state.prompts[result["opencode_session_id"]][0]["text"]
    assert "Add feature" in prompt
    assert "[WORKTREE ISOLATION]" in prompt
    assert str(wt["path"]) in prompt


def test_http_worktree_run_prunes_clean_worktree(fake_opencode):
    state, repo = fake_opencode
    state.write_file = False
    result = _run(repo)

    assert result["ok"] is True
    assert result["status"] == "succeeded"
    assert result["files_changed"] == []
    wt = result["worktree"]
    assert wt["pruned"] is True
    assert not Path(wt["path"]).exists()


def test_permission_fail_closed_requires_explicit_auto_approve(fake_opencode):
    state, repo = fake_opencode
    state.require_permission = True
    result = _run(repo)

    assert result["ok"] is False
    assert result["status"] == "needs_approval"
    assert result["permissions"]
    assert "auto_approve=true" in result["error"]
    assert state.interrupts, "server should have received the interrupt request"
    assert state.replies == {}


def test_permission_auto_approve_replies_once(fake_opencode):
    state, repo = fake_opencode
    state.require_permission = True
    result = _run(repo, auto_approve=True)

    assert result["ok"] is True
    assert result["status"] == "succeeded"
    assert state.replies.get("perm_1") == ["once"]


def test_coding_worker_bridge_registers_and_finalizes(tmp_path, monkeypatch):
    hermes_home = tmp_path / "hermes_home"
    hermes_home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(hermes_home))
    from plugins.coding_worker.bridge import CodingWorkerBridge
    import tools.delegate_tool_registry as reg

    subagent_id = "coding_test1234"
    with CodingWorkerBridge(subagent_id, "coding_test1234", "Ship the fix",
                            "opencode", "sess-parent") as bridge:
        record = reg._active_subagents[subagent_id]
        assert record["subagent_id"] == subagent_id
        assert record["depth"] == 0
        assert record["owner_agent_session_id"] == "sess-parent"
        bridge.on_progress({"kind": "tool_start", "name": "bash", "args": {"cmd": "ls"}})
        bridge.on_progress({"kind": "tool_result", "name": "bash", "result": "ok"})
        bridge.on_progress({"kind": "status", "message": "working"})
        bridge.on_progress({"kind": "text", "text": "All done"})
        assert record["tool_count"] == 1
        assert record["last_tool"] == "bash"
        assert bridge.latest_text == "All done"
        transcript = Path(bridge._live_transcript_path)
        assert transcript.is_file()
    assert subagent_id not in reg._active_subagents
    log = transcript.read_text(encoding="utf-8")
    assert "All done" in log
    assert "end status=failed" in log


