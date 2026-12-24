"""Tests for coding_worker OpenCode CLI event parsing and fallback."""

from __future__ import annotations

import sys
import textwrap
import time

from plugins.coding_worker import opencode, opencode_cli
from plugins.coding_worker.cli_events import CliEventState


def _write_script(tmp_path, name: str, body: str) -> str:
    path = tmp_path / name
    path.write_text(textwrap.dedent(body), encoding="utf-8")
    return str(path)


def test_cli_event_state_parses_text_tools_session():
    ready: list[str] = []
    state = CliEventState(on_session_ready=ready.append)

    evts = state.feed({"type": "text", "text": "Hello"})
    assert [e["kind"] for e in evts] == ["text"]
    assert evts[0]["text"] == "Hello"
    assert "Hello" in state.summary()

    evts = state.feed(
        {
            "type": "text",
            "part": {
                "id": "p1",
                "sessionID": "ses_cli_1",
                "type": "text",
                "text": "Final reply",
            },
        }
    )
    assert [e["kind"] for e in evts] == ["text"]
    assert evts[0]["text"] == "Final reply"
    assert ready == ["ses_cli_1"]
    assert state.session_id == "ses_cli_1"
    assert "Final reply" in state.summary()

    tool_part = {
        "id": "tool_1",
        "type": "tool",
        "tool": "bash",
        "state": {"status": "running", "input": {"command": "echo hi"}},
    }
    evts = state.feed({"type": "tool_use", "part": tool_part})
    assert [e["kind"] for e in evts] == ["tool_start"]
    assert evts[0]["name"] == "bash"

    done_part = {
        "id": "tool_1",
        "type": "tool",
        "tool": "bash",
        "state": {"status": "completed", "content": "hi"},
    }
    evts = state.feed({"type": "tool_use", "part": done_part})
    assert [e["kind"] for e in evts] == ["tool_result"]
    assert evts[0]["name"] == "bash"
    assert state.tools_used == ["bash"]

    # Repeated events for the same completed tool must not duplicate output.
    assert state.feed({"type": "tool_use", "part": done_part}) == []
    assert state.tools_used == ["bash"]
    assert ready == ["ses_cli_1"]


def test_run_opencode_falls_back_to_cli(tmp_path, monkeypatch):
    script = _write_script(
        tmp_path,
        "fake_opencode.py",
        """
        import json, sys
        def emit(obj):
            sys.stdout.write(json.dumps(obj) + "\\n")
            sys.stdout.flush()
        emit({"type": "text", "part": {"id": "p1", "sessionID": "ses_cli_1",
              "type": "text", "text": "Working"}})
        emit({"type": "tool_use", "part": {"id": "t1", "type": "tool", "tool": "bash",
              "state": {"status": "running", "input": {"command": "echo hi"}}}})
        emit({"type": "tool_use", "part": {"id": "t1", "type": "tool", "tool": "bash",
              "state": {"status": "completed", "content": "hi"}}})
        emit({"type": "text", "part": {"id": "p1", "sessionID": "ses_cli_1",
              "type": "text", "text": "Final CLI reply"}})
        """,
    )
    monkeypatch.setattr(opencode, "discover_service", lambda: None)
    monkeypatch.setattr(
        opencode, "resolve_cli_command", lambda: [sys.executable, script]
    )
    monkeypatch.setattr(
        "plugins.coding_worker.http_client.resolve_cli_command",
        lambda: [sys.executable, script],
    )

    events: list[dict] = []
    sessions: list[str] = []

    def on_ready(sid, *_args, **_kwargs):
        sessions.append(sid)

    result = opencode.run_opencode(
        prompt="do task",
        workdir=str(tmp_path),
        timeout_seconds=10,
        on_progress=events.append,
        on_session_ready=on_ready,
    )

    assert result["status"] == "succeeded", result
    assert result["transport"] == "cli"
    assert result["session_id"] == "ses_cli_1"
    assert result["summary"] == "Final CLI reply"
    assert "bash" in result["tools_used"]
    kinds = [e.get("kind") for e in events]
    assert "tool_start" in kinds
    assert "tool_result" in kinds
    assert "text" in kinds
    assert sessions == ["ses_cli_1"]


def test_run_cli_failed_exit_surfaces_tail(tmp_path, monkeypatch):
    script = _write_script(
        tmp_path,
        "fake_fail.py",
        """
        import sys
        sys.stderr.write("boom failure\\n")
        sys.stderr.flush()
        sys.exit(2)
        """,
    )
    monkeypatch.setattr(
        "plugins.coding_worker.http_client.resolve_cli_command",
        lambda: [sys.executable, script],
    )

    result = opencode_cli.run_cli(
        prompt="fail please", workdir=str(tmp_path), timeout_seconds=10
    )

    assert result["status"] == "failed"
    assert "boom failure" in (result["error"] or "")


def test_run_cli_timeout_and_stop_event(tmp_path, monkeypatch):
    script = _write_script(
        tmp_path,
        "fake_slow.py",
        """
        import json, sys, time
        sys.stdout.write(json.dumps({"type": "text", "part": {"id": "p1",
            "sessionID": "ses_cli_timeout", "type": "text", "text": "Slow"}}) + "\\n")
        sys.stdout.flush()
        time.sleep(30)
        """,
    )
    monkeypatch.setattr(
        "plugins.coding_worker.http_client.resolve_cli_command",
        lambda: [sys.executable, script],
    )

    started = time.monotonic()
    result = opencode_cli.run_cli(
        prompt="slow task", workdir=str(tmp_path), timeout_seconds=1.0
    )
    elapsed = time.monotonic() - started

    assert result["status"] == "timeout"
    assert result["session_id"] == "ses_cli_timeout"
    assert elapsed < 8.0
