"""UI bridge for one externally driven OpenCode coding task.

Publishes a synthetic subagent roster record, a live transcript, and progress
messages while an external session runs. Every UI interaction is best-effort:
failures are swallowed so they can never fail the underlying tool call.
"""

from __future__ import annotations

import threading
import time
from typing import Any, Callable, Optional


class CodingWorkerBridge:
    """Context manager exposing UI hooks for one external coding task."""

    def __init__(self, subagent_id: str, delegation_id: str, goal: str,
                 model: Optional[str], agent_session_id: Optional[str]) -> None:
        self.subagent_id = subagent_id
        self.delegation_id = delegation_id
        self.goal = goal
        self.model = model
        self.agent_session_id = agent_session_id
        self.stop_event = threading.Event()
        self._steer_fn: Optional[Callable[[str], Any]] = None
        self._interrupt_fn: Optional[Callable[[], Any]] = None
        self._live_transcript_path: Optional[str] = None
        self._writer: Any = None
        self._record: Optional[dict] = None
        self.opencode_session_id: Optional[str] = None
        self._finished = False
        self.tool_count = 0
        self.latest_text = ""
        self._adapter = _Adapter(self)

    def __enter__(self) -> "CodingWorkerBridge":
        try:
            from tools.delegation_live_log import LiveTranscriptWriter
            self._writer = LiveTranscriptWriter(self.delegation_id, 0, self.goal)
            path = getattr(self._writer, "path", None)
            if path:
                self._live_transcript_path = str(path)
                self._adapter._live_transcript_path = self._live_transcript_path
        except Exception:
            self._writer = None
        try:
            import tools.delegate_tool_registry as reg
            from gateway.session_context import get_session_env
            owner_ui = get_session_env("HERMES_UI_SESSION_ID", "") or None
            transport = session_record = None
            if owner_ui:
                transport, session_record = reg._capture_gateway_steer_authority(owner_ui)
            record: dict[str, Any] = {
                "subagent_id": self.subagent_id, "parent_id": None, "depth": 0,
                "goal": self.goal, "delegation_id": self.delegation_id,
                "model": self.model or "opencode", "started_at": time.time(),
                "status": "running", "tool_count": 0, "last_tool": "",
                "agent": self._adapter,
                "owner_agent_session_id": self.agent_session_id or None,
                "owner_session_id": owner_ui, "owner_transport": transport,
                "owner_session_record": session_record,
            }
            reg._register_subagent(record)
            self._record = record
        except Exception:
            self._record = None
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        try:
            if not self._finished:
                self.finish("failed", "unexpected worker error")
        except Exception:
            pass
        return False

    def on_session_ready(self, session_id: Optional[str],
                         steer_fn: Optional[Callable[[str], Any]],
                         interrupt_fn: Optional[Callable[[], Any]]) -> None:
        self._steer_fn = steer_fn
        self._interrupt_fn = interrupt_fn
        self.opencode_session_id = session_id

    def on_progress(self, evt: dict) -> None:
        try:
            if not isinstance(evt, dict):
                return
            kind = evt.get("kind") or evt.get("event") or evt.get("type")
            if kind == "tool_start":
                name = str(evt.get("name") or evt.get("tool") or "")
                self.tool_count += 1
                self._update_record(tool_count=self.tool_count, last_tool=name, status="running")
                self._writer_call("tool_start", name, evt.get("args"))
                self._report(f"OpenCode: {name}")
            elif kind == "tool_result":
                name = str(evt.get("name") or evt.get("tool") or "")
                is_error = bool(evt.get("is_error") or evt.get("error"))
                self._writer_call("tool_result", name, evt.get("result"), is_error=is_error)
                self._report(f"OpenCode: {name} done" if not is_error else f"OpenCode: {name} error")
            elif kind == "status":
                msg = evt.get("message") or evt.get("status")
                if msg:
                    self._report(str(msg))
                    self._writer_call("event", "worker", str(msg))
            elif kind == "text" and evt.get("text") is not None:
                self.latest_text = str(evt.get("text"))
        except Exception:
            pass

    def finish(self, status: str, error: Optional[str] = None) -> None:
        try:
            if self._finished:
                return
            self._finished = True
            if self._writer is not None:
                try:
                    if self.latest_text:
                        self._writer.assistant_text(self.latest_text)
                except Exception:
                    pass
                try:
                    self._writer.finalize({"status": status, "error": error or ""})
                except Exception:
                    self._writer_call("marker", f"end status={status}")
                try:
                    self._writer.flush_stream()
                except Exception:
                    pass
            self._update_record(status="completed" if status == "succeeded" else status,
                                error=error or "")
            try:
                import tools.delegate_tool_registry as reg
                reg._unregister_subagent(self.subagent_id, agent=self._adapter)
            except Exception:
                pass
        except Exception:
            pass

    def _update_record(self, **fields: Any) -> None:
        record = self._record
        if record is None:
            return
        try:
            import tools.delegate_tool_registry as reg
            lock = getattr(reg, "_active_subagents_lock", None)
            if lock is not None:
                with lock:
                    record.update(fields)
            else:
                record.update(fields)
        except Exception:
            try:
                record.update(fields)
            except Exception:
                pass

    def _writer_call(self, method: str, *args: Any, **kwargs: Any) -> None:
        try:
            if self._writer is not None:
                fn = getattr(self._writer, method, None)
                if callable(fn):
                    fn(*args, **kwargs)
        except Exception:
            pass

    @staticmethod
    def _report(message: str) -> None:
        try:
            from agent.tool_progress_relay import current_tool_progress
            fn = current_tool_progress()
            if fn:
                fn(0.0, None, message)
        except Exception:
            pass


class _Adapter:
    """Minimal agent-shaped object placed on the roster record."""

    def __init__(self, bridge: CodingWorkerBridge) -> None:
        self._bridge = bridge
        self.session_id: Optional[str] = None
        self._live_transcript_path: Optional[str] = None
        self._delegate_stop_requested = False

    def steer(self, text: str) -> bool:
        try:
            if self._bridge._steer_fn is not None:
                return bool(self._bridge._steer_fn(text))
        except Exception:
            pass
        return False

    def hard_interrupt(self, message: str, tool_reason: Any = None) -> bool:
        try:
            self._delegate_stop_requested = True
            self._bridge.stop_event.set()
            if self._bridge._interrupt_fn is not None:
                self._bridge._interrupt_fn()
        except Exception:
            pass
        return True

    interrupt = hard_interrupt
