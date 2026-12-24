"""HTTP transport for one externally driven OpenCode coding task.

Talks directly to the local OpenCode server API (service discovered by
``http_client.discover_service``) and polls session messages until idle.
UI callbacks are best-effort: failures are swallowed.
"""
from __future__ import annotations

import time
from typing import Any, Callable, Optional
from urllib.parse import quote

from .http_client import OpenCodeHttpError, ServiceUnavailable, api_call, discover_service

POLL_INTERVAL = 0.8
IDLE_WAIT_SECONDS = 2.0
TERMINAL_TOOL_STATES = ("completed", "error")

def _result(status: str, *, summary: Any = "", session_id: Optional[str] = None,
            error: Optional[str] = None, permissions: Optional[list] = None,
            tools_used: Optional[list] = None) -> dict:
    return {"status": status, "summary": str(summary or ""), "session_id": session_id,
            "transport": "http", "error": error, "permissions": list(permissions or []),
            "tools_used": list(tools_used or [])}
def _emit(on_progress: Optional[Callable[[dict], Any]], evt: dict) -> None:
    if on_progress is not None:
        try:
            on_progress(evt)
        except Exception:
            pass
def _data_list(body: Any) -> list:
    if isinstance(body, dict):
        body = body.get("data")
    return body if isinstance(body, list) else []
def _created(msg: dict) -> float:
    tm = msg.get("time")
    val = (tm.get("created") if isinstance(tm, dict) else None) or msg.get("created")
    return float(val) if isinstance(val, (int, float)) else 0.0
def _idles(messages: list) -> list:
    return [m for m in messages if isinstance(m, dict) and m.get("type") == "idle"]
def _messages(service: Any, sid: str) -> Optional[list]:
    try:
        return _data_list(api_call(service, "GET", f"/api/session/{sid}/message", timeout=10.0))
    except Exception:
        return None
def _initial_messages(service: Any, sid: str, attempts: int = 3) -> list:
    for attempt in range(attempts):
        msgs = _messages(service, sid)
        if msgs is not None or attempt + 1 >= attempts:
            return msgs or []
        time.sleep(0.4)
    return []
def _extract_summary(messages: list) -> str:
    latest = None
    for msg in messages:
        if isinstance(msg, dict) and msg.get("type") == "assistant" and (
                latest is None or _created(msg) >= _created(latest)):
            latest = msg
    content = latest.get("content") if latest else None
    parts = [str(p.get("text")) for p in (content if isinstance(content, list) else [])
             if isinstance(p, dict) and p.get("type") == "text" and p.get("text")]
    return "\n".join(parts).strip()
def _title_from_prompt(prompt: str) -> str:
    for line in str(prompt or "").splitlines():
        if line.strip():
            return " ".join(line.split())[:80]
    return "OpenCode task"
def _is_interrupted() -> bool:
    try:
        from tools.interrupt import is_interrupted
        return bool(is_interrupted())
    except Exception:
        return False
def _should_stop(stop_event: Any) -> bool:
    try:
        if stop_event is not None and stop_event.is_set():
            return True
    except Exception:
        pass
    return _is_interrupted()
def _fmt_seconds(value: Any) -> str:
    try:
        num = float(value)
    except Exception:
        return str(value)
    return str(int(num)) if num.is_integer() else f"{num:g}"

class _ToolTracker:
    """Tracks tool calls across message polls, emitting start/result once each."""

    def __init__(self, on_progress: Optional[Callable[[dict], Any]]) -> None:
        self.on_progress = on_progress
        self.started: set = set()
        self.finished: set = set()
        self.tools_used: list = []
        self._seq = 0

    def scan(self, messages: list) -> None:
        for msg in messages if isinstance(messages, list) else []:
            content = msg.get("content") if isinstance(msg, dict) else None
            if not isinstance(msg, dict) or msg.get("type") != "assistant":
                continue
            for part in content if isinstance(content, list) else []:
                if not isinstance(part, dict) or part.get("type") != "tool":
                    continue
                state = part.get("state") if isinstance(part.get("state"), dict) else {}
                name = str(part.get("name") or part.get("tool") or "tool")
                tid = str(part.get("id") or part.get("callID") or part.get("toolCallId")
                          or f"{name}:{self._seq}")
                status = str(state.get("status") or part.get("status") or "")
                if tid not in self.started:
                    self.started.add(tid)
                    self._seq += 1
                    _emit(self.on_progress, {"kind": "tool_start", "name": name,
                                             "args": state.get("input")})
                if status in TERMINAL_TOOL_STATES and tid not in self.finished:
                    self.finished.add(tid)
                    if name not in self.tools_used:
                        self.tools_used.append(name)
                    _emit(self.on_progress, {
                        "kind": "tool_result", "name": name,
                        "result": state.get("content") or state.get("error"),
                        "is_error": status == "error",
                    })

def _permission_view(entry: dict) -> Optional[dict]:
    rid = entry.get("id")
    if not rid:
        return None
    meta = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
    action = entry.get("permission") or entry.get("action") or entry.get("type") or ""
    res = entry.get("resources") or entry.get("patterns") or entry.get("path") or []
    res = [res] if isinstance(res, str) else (res if isinstance(res, list) else [])
    msg = entry.get("message") or meta.get("message") or entry.get("title") or ""
    return {"id": str(rid), "action": str(action), "resources": res[:10],
            "message": str(msg)[:200]}
def _pending_permissions(service: Any, sid: str) -> list:
    try:
        body = api_call(service, "GET", f"/api/session/{sid}/permission", timeout=10.0)
    except Exception:
        return []
    views = [_permission_view(e) for e in _data_list(body) if isinstance(e, dict)]
    return [v for v in views if v is not None][:20]
def _wait_for_new_idle(service: Any, sid: str, baseline: int,
                       max_seconds: float = IDLE_WAIT_SECONDS) -> list:
    end = time.monotonic() + max_seconds
    while True:
        msgs = _messages(service, sid) or []
        if len(_idles(msgs)) > baseline or time.monotonic() >= end:
            return msgs
        time.sleep(0.2)
def _finalize(idles: list, summary: str, sid: str, tools_used: list) -> dict:
    latest = max(idles, key=_created)
    outcome = str(latest.get("outcome") or "")
    if outcome in ("succeeded", "interrupted"):
        return _result(outcome, summary=summary, session_id=sid, tools_used=tools_used)
    err = latest.get("error")
    msg = str(err.get("message") or "") if isinstance(err, dict) else (str(err) if err else "")
    if not msg and outcome != "failed":
        msg = f"OpenCode turn ended with unexpected outcome: {outcome or 'unknown'}"
    return _result("failed", summary=summary, session_id=sid,
                   error=msg or "OpenCode turn failed", tools_used=tools_used)

def run_http(*, prompt: str, workdir: str, model: Optional[str] = None,
             agent: Optional[str] = None, timeout_seconds: float,
             auto_approve: bool = False, continue_session: Optional[str] = None,
             on_progress: Optional[Callable[[dict], Any]] = None,
             on_session_ready: Optional[Callable[..., Any]] = None,
             stop_event: Any = None) -> dict:
    service = discover_service()
    if not service:
        raise ServiceUnavailable("OpenCode HTTP service was not discovered")
    model_obj: Optional[dict] = None
    if model:
        provider, sep, rest = model.partition("/")
        variant: Optional[str] = None
        if "#" in rest:
            rest, variant = rest.split("#", 1)
            variant = variant or None
        if not sep or not provider or not rest:
            raise ServiceUnavailable(f"HTTP transport needs a provider/model id, got {model!r}")
        model_obj = {"providerID": provider, "id": rest}
        if variant:
            model_obj["variant"] = variant
    sid: Optional[str] = continue_session or None
    if sid is None:
        body: dict = {"title": _title_from_prompt(prompt), "location": {"directory": workdir}}
        if agent:
            body["agent"] = agent
        if model_obj:
            body["model"] = model_obj
        try:
            resp = api_call(service, "POST", "/api/session", body=body)
        except ServiceUnavailable:
            raise
        except OpenCodeHttpError as exc:
            return _result("failed", error=str(exc))
        data = resp.get("data") if isinstance(resp, dict) else None
        new_id = data.get("id") if isinstance(data, dict) else None
        if not new_id:
            return _result("failed", error="OpenCode did not return a session id")
        sid = str(new_id)
    messages = _initial_messages(service, sid)
    baseline = len(_idles(messages))
    tracker = _ToolTracker(on_progress)
    tracker.scan(messages)
    last_text = _extract_summary(messages)
    if last_text:
        _emit(on_progress, {"kind": "text", "text": last_text})

    def steer_fn(text: str) -> bool:
        try:
            api_call(service, "POST", f"/api/session/{sid}/prompt",
                     body={"text": str(text), "delivery": "steer"}, timeout=10.0)
        except Exception:
            return False
        return True

    def interrupt_fn() -> bool:
        try:
            api_call(service, "POST", f"/api/session/{sid}/interrupt", timeout=10.0)
        except Exception:
            return False
        return True

    if on_session_ready is not None:
        try:
            on_session_ready(sid, steer_fn, interrupt_fn)
        except Exception:
            pass
    try:
        api_call(service, "POST", f"/api/session/{sid}/prompt", body={"text": prompt})
    except ServiceUnavailable:
        raise
    except OpenCodeHttpError as exc:
        return _result("failed", session_id=sid, error=str(exc), tools_used=tracker.tools_used)

    deadline = time.monotonic() + max(0.0, float(timeout_seconds))
    answered: set = set()
    approval_error = ("OpenCode requested permission approval; rerun with "
                      "auto_approve=true only if the user authorizes it.")

    def stop_and_wait() -> list:
        interrupt_fn()
        after = _wait_for_new_idle(service, sid, baseline)
        tracker.scan(after)
        return after

    while True:
        msgs = _messages(service, sid)
        if msgs is not None:
            tracker.scan(msgs)
            latest_text = _extract_summary(msgs)
            if latest_text != last_text:
                last_text = latest_text
                _emit(on_progress, {"kind": "text", "text": latest_text})
            idles = _idles(msgs)
            if len(idles) > baseline:
                return _finalize(idles, last_text, sid, tracker.tools_used)
        pending = _pending_permissions(service, sid)
        if pending:
            if auto_approve:
                for perm in pending:
                    rid = perm["id"]
                    if rid in answered:
                        continue
                    answered.add(rid)
                    try:
                        api_call(service, "POST",
                                 f"/api/session/{sid}/permission/{quote(rid, safe='')}/reply",
                                 body={"decision": "once"}, timeout=10.0)
                    except Exception:
                        pass
            else:
                after = stop_and_wait()
                return _result("needs_approval", summary=_extract_summary(after) or last_text,
                               session_id=sid, error=approval_error, permissions=pending,
                               tools_used=tracker.tools_used)
        if _should_stop(stop_event):
            after = stop_and_wait()
            return _result("interrupted", summary=_extract_summary(after) or last_text,
                           session_id=sid, tools_used=tracker.tools_used)
        if time.monotonic() >= deadline:
            after = stop_and_wait()
            return _result("timeout", summary=_extract_summary(after) or last_text,
                           session_id=sid, tools_used=tracker.tools_used,
                           error=(f"OpenCode turn timed out after {_fmt_seconds(timeout_seconds)}s "
                                  f"(session {sid}); continue this session to resume"))
        time.sleep(POLL_INTERVAL)
