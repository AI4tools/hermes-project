"""Stateful parser for generic ``opencode run --format json`` events."""

from __future__ import annotations

from typing import Any, Callable, Optional


class CliEventState:
    """Tracks CLI JSON events and turns them into progress events."""

    def __init__(
        self, on_session_ready: Optional[Callable[[str], Any]] = None
    ) -> None:
        self.on_session_ready = on_session_ready
        self.session_id: Optional[str] = None
        self.texts: dict[str, str] = {}
        self.tools_started: set[str] = set()
        self.tools_finished: set[str] = set()
        self.tools_used: list[str] = []
        self.seq = 0

    def feed(self, obj: Any) -> list[dict]:
        """Consume one decoded JSON object and return ordered progress events."""
        events: list[dict] = []
        self.seq += 1

        if not isinstance(obj, dict):
            return events

        if self.session_id is None:
            sid = self._find_session_id(obj)
            if sid is not None:
                self.session_id = sid
                if callable(self.on_session_ready):
                    try:
                        self.on_session_ready(sid)
                    except Exception:
                        pass

        obj_type = obj.get("type")
        part = obj.get("part")
        if not isinstance(part, dict):
            part = obj

        part_type = part.get("type")

        if part_type == "text" or obj_type == "text":
            text = part.get("text") or obj.get("text")
            if isinstance(text, str):
                part_id = str(
                    part.get("id") or obj.get("id") or f"text_{self.seq}"
                )
                if self.texts.get(part_id) != text:
                    self.texts[part_id] = text
                    events.append({"kind": "text", "text": text})

        if part_type == "tool" or obj_type in ("tool_use", "tool_call"):
            name = (
                part.get("tool")
                or part.get("name")
                or part.get("toolName")
                or obj.get("name")
                or "tool"
            )
            state = part.get("state")
            if not isinstance(state, dict):
                state = obj.get("state")
            if not isinstance(state, dict):
                state = part

            status = str(state.get("status") or "")
            tool_id = str(part.get("id") or obj.get("id") or name)

            if tool_id not in self.tools_started:
                self.tools_started.add(tool_id)
                events.append(
                    {
                        "kind": "tool_start",
                        "name": name,
                        "args": state.get("input"),
                    }
                )

            if status in ("completed", "error") and tool_id not in self.tools_finished:
                self.tools_finished.add(tool_id)
                if name not in self.tools_used:
                    self.tools_used.append(name)
                events.append(
                    {
                        "kind": "tool_result",
                        "name": name,
                        "result": state.get("content") or state.get("error"),
                        "is_error": status == "error",
                    }
                )

        return events

    def summary(self) -> str:
        """Return the final accumulated assistant text in insertion order."""
        return "\n".join(text for text in self.texts.values() if text).strip()

    @staticmethod
    def _find_session_id(value: Any, depth: int = 0) -> Optional[str]:
        if depth > 6:
            return None
        if isinstance(value, dict):
            for key in ("sessionID", "sessionId"):
                found = value.get(key)
                if isinstance(found, str) and found:
                    return found
            for child in value.values():
                sid = CliEventState._find_session_id(child, depth + 1)
                if sid is not None:
                    return sid
        elif isinstance(value, list):
            for child in value:
                sid = CliEventState._find_session_id(child, depth + 1)
                if sid is not None:
                    return sid
        return None
