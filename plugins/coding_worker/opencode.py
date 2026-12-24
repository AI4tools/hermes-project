"""OpenCode transport facade for the coding_worker plugin.

Prefers the already-running local OpenCode HTTP service and falls back to the
``opencode run --format json`` CLI when direct HTTP is unavailable (or when a
bare model id cannot be represented in the HTTP create payload). UI callbacks
are forwarded to the transport runners unchanged.
"""

from __future__ import annotations

from typing import Any, Callable, Optional

from .http_client import ServiceUnavailable, discover_service, resolve_cli_command


def opencode_available() -> bool:
    """True when a local service state file or CLI command looks usable."""
    try:
        return discover_service() is not None or bool(resolve_cli_command())
    except Exception:
        return False


def _failure(message: str) -> dict[str, Any]:
    return {
        "status": "failed",
        "summary": "",
        "session_id": None,
        "transport": "http",
        "error": message,
        "permissions": [],
        "tools_used": [],
    }


def run_opencode(
    *,
    prompt: str,
    workdir: str,
    model: Optional[str] = None,
    agent: Optional[str] = None,
    timeout_seconds: float,
    auto_approve: bool = False,
    continue_session: Optional[str] = None,
    on_progress: Optional[Callable[[dict], Any]] = None,
    on_session_ready: Optional[Callable[..., Any]] = None,
    stop_event: Any = None,
) -> dict[str, Any]:
    """Run one OpenCode turn via HTTP, falling back to the CLI transport."""
    try:
        service = discover_service()
    except Exception:
        service = None

    if service is not None and (not model or "/" in model):
        from .opencode_http import run_http

        try:
            return run_http(
                prompt=prompt,
                workdir=workdir,
                model=model,
                agent=agent,
                timeout_seconds=timeout_seconds,
                auto_approve=auto_approve,
                continue_session=continue_session,
                on_progress=on_progress,
                on_session_ready=on_session_ready,
                stop_event=stop_event,
            )
        except ServiceUnavailable:
            pass

    try:
        prefix = resolve_cli_command()
    except Exception:
        prefix = []

    if prefix:
        from .opencode_cli import run_cli

        try:
            return run_cli(
                prompt=prompt,
                workdir=workdir,
                model=model,
                agent=agent,
                timeout_seconds=timeout_seconds,
                auto_approve=auto_approve,
                continue_session=continue_session,
                on_progress=on_progress,
                on_session_ready=on_session_ready,
                stop_event=stop_event,
            )
        except Exception as exc:  # defensive: transport must return a result
            return _failure(f"OpenCode CLI transport failed: {exc}")

    return _failure(
        "OpenCode is not available on this machine. Install the OpenCode CLI "
        "(and put it on PATH or set OPENCODE_BIN) or start the local OpenCode "
        "service, then retry."
    )
