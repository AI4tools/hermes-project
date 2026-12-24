"""CLI transport for one externally driven OpenCode coding task.

Spawns ``opencode run --format json``, reads its JSON event stream via reader
threads, and converts events through ``CliEventState``. UI callbacks are
best-effort: failures are swallowed.
"""
from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
import time
from typing import Any, Callable, Optional

TAIL_LIMIT = 2000
POLL_SECONDS = 0.1

def _result(status: str, *, summary: Any = "", session_id: Optional[str] = None,
            error: Optional[str] = None, tools_used: Optional[list] = None) -> dict:
    return {"status": status, "summary": str(summary or ""), "session_id": session_id,
            "transport": "cli", "error": error, "permissions": [],
            "tools_used": list(tools_used or [])}

def _emit(on_progress: Optional[Callable[[dict], Any]], evt: dict) -> None:
    if on_progress is not None:
        try:
            on_progress(evt)
        except Exception:
            pass

def _is_interrupted() -> bool:
    try:
        from tools.interrupt import is_interrupted
        return bool(is_interrupted())
    except Exception:
        return False

def _short_title(prompt: str) -> str:
    for line in str(prompt or "").splitlines():
        if line.strip():
            return " ".join(line.split())[:80]
    return "OpenCode task"

def _build_argv(prefix: list, prompt: str, workdir: str, model: Optional[str],
                agent: Optional[str], auto_approve: bool,
                continue_session: Optional[str]) -> list:
    argv = [str(a) for a in prefix] + [
        "run", "--format", "json", "--dir", str(workdir), "--title", _short_title(prompt)]
    if model:
        argv += ["--model", str(model)]
    if agent:
        argv += ["--agent", str(agent)]
    if continue_session:
        argv += ["--session", str(continue_session)]
    argv += ["--auto"] if auto_approve else []
    return argv + [str(prompt)]

def _make_kill_fn(proc: subprocess.Popen) -> Callable[[], None]:
    def kill_fn() -> None:
        try:
            if os.name == "nt":
                try:
                    subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                                   capture_output=True, timeout=5)
                except Exception:
                    pass
            else:
                try:
                    proc.terminate()
                    proc.wait(timeout=1)
                except Exception:
                    pass
            if proc.poll() is None:
                proc.kill()
        except Exception:
            pass
    return kill_fn

def run_cli(*, prompt: str, workdir: str, model: Optional[str] = None,
            agent: Optional[str] = None, timeout_seconds: float,
            auto_approve: bool = False, continue_session: Optional[str] = None,
            on_progress: Optional[Callable[[dict], Any]] = None,
            on_session_ready: Optional[Callable[..., Any]] = None,
            stop_event: Any = None) -> dict:
    try:
        from .http_client import resolve_cli_command
        prefix = list(resolve_cli_command() or [])
    except Exception:
        prefix = []
    if not prefix:
        return _result("failed",
                       error="OpenCode CLI not found. Install opencode or set OPENCODE_BIN.")
    from .cli_events import CliEventState

    argv = _build_argv(prefix, prompt, workdir, model, agent, auto_approve, continue_session)
    kwargs: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE,
                    "stderr": subprocess.PIPE, "text": True, "encoding": "utf-8",
                    "errors": "replace", "bufsize": 1}
    if os.name == "nt":
        try:
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        except Exception:
            pass
    try:
        proc = subprocess.Popen(argv, cwd=workdir, **kwargs)
    except OSError as exc:
        return _result("failed", error=str(exc) or "Failed to start OpenCode CLI")

    kill_fn = _make_kill_fn(proc)

    def ready_cb(sid: Any, *_args: Any, **_kw: Any) -> None:
        try:
            if on_session_ready is not None:
                on_session_ready(sid, lambda _text: False, kill_fn)
        except Exception:
            pass

    state = CliEventState(on_session_ready=ready_cb)
    lines: "queue.Queue[tuple[str, str]]" = queue.Queue()

    def reader(stream: Any, name: str) -> None:
        try:
            for line in iter(stream.readline, ""):
                lines.put((name, line))
        except Exception:
            pass
        finally:
            try:
                stream.close()
            except Exception:
                pass

    threads = [threading.Thread(target=reader, args=(stream, name), daemon=True)
               for stream, name in ((proc.stdout, "stdout"), (proc.stderr, "stderr"))]
    for thread in threads:
        thread.start()

    stdout_tail, stderr_tail, latest_text = "", "", ""

    def handle(stream: str, line: str) -> None:
        nonlocal stdout_tail, stderr_tail, latest_text
        if stream != "stdout":
            stderr_tail = (stderr_tail + line)[-TAIL_LIMIT:]
            return
        stripped = line.strip()
        if stripped.startswith("{"):
            try:
                obj = json.loads(stripped)
            except Exception:
                obj = None
            if isinstance(obj, (dict, list)):
                try:
                    events = state.feed(obj) or []
                except Exception:
                    events = []
                for evt in events:
                    if isinstance(evt, dict):
                        if evt.get("kind") == "text" and evt.get("text"):
                            latest_text = str(evt.get("text"))
                        _emit(on_progress, evt)
                return
        stdout_tail = (stdout_tail + line)[-TAIL_LIMIT:]

    def drain() -> None:
        while True:
            try:
                stream, line = lines.get_nowait()
            except queue.Empty:
                return
            handle(stream, line)

    deadline = time.monotonic() + max(0.0, float(timeout_seconds))
    marked: Optional[str] = None
    while proc.poll() is None:
        drain()
        try:
            stopped = stop_event is not None and bool(stop_event.is_set())
        except Exception:
            stopped = False
        if stopped or _is_interrupted():
            marked = "interrupted"
        elif time.monotonic() >= deadline:
            marked = "timeout"
        if marked:
            kill_fn()
            break
        time.sleep(POLL_SECONDS)

    if marked:
        try:
            proc.wait(timeout=5)
        except Exception:
            pass
    for thread in threads:
        thread.join(timeout=0.5)
    drain()
    rc = proc.poll()

    sid = getattr(state, "session_id", None)
    try:
        tools_used = list(getattr(state, "tools_used", None) or [])
        summary = state.summary() or latest_text
    except Exception:
        tools_used, summary = [], latest_text

    if marked == "interrupted":
        return _result("interrupted", summary=summary, session_id=sid, tools_used=tools_used)
    if marked == "timeout":
        return _result("timeout", summary=summary, session_id=sid, tools_used=tools_used,
                       error=f"OpenCode CLI turn timed out after {timeout_seconds:g}s "
                             f"(session {sid})")
    if rc == 0:
        return _result("succeeded",
                       summary=summary or "OpenCode completed without a final text reply.",
                       session_id=sid, tools_used=tools_used)
    err = (stderr_tail.strip() or stdout_tail.strip()
           or f"OpenCode exited with code {rc}")[:TAIL_LIMIT]
    return _result("failed", summary=summary, session_id=sid, error=err, tools_used=tools_used)
