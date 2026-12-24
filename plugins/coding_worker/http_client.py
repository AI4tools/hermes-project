"""HTTP client and local OpenCode discovery helpers (stdlib only)."""

from __future__ import annotations

import base64
import http.client
import json
import os
import re
import shutil
import socket
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlsplit


class ServiceUnavailable(Exception):
    """The local OpenCode service cannot be reached or its auth is invalid."""


class OpenCodeHttpError(Exception):
    """The OpenCode HTTP API returned a non-auth error response."""

    def __init__(self, status: int, body: str = "") -> None:
        self.status = status
        self.body = _bounded(body, 800)
        super().__init__(_bounded(f"OpenCode HTTP {status}: {self.body}", 800))


def _bounded(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "...(truncated)"


def _is_loopback(url: str) -> bool:
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        return parts.scheme in ("http", "https") and host in ("127.0.0.1", "localhost", "::1")
    except Exception:
        return False


def _candidate_paths() -> list[Path]:
    home = Path.home()
    out: list[Path] = []
    for env, default in (("XDG_STATE_HOME", home / ".local/state"),
                         ("XDG_CONFIG_HOME", home / ".config")):
        base = os.environ.get(env)
        if base:
            out.append(Path(base) / "opencode" / "service.json")
        out.append(default / "opencode" / "service.json")
    return out


def discover_service() -> Optional[dict]:
    """Return first valid local OpenCode service state, or None."""
    for path in _candidate_paths():
        try:
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if not isinstance(data, dict):
                continue
            url, password = data.get("url"), data.get("password")
            if not (isinstance(url, str) and url.strip() and isinstance(password, str) and password.strip()):
                continue
            url = url.strip().rstrip("/")
            if _is_loopback(url):
                return {"url": url, "password": password, "pid": data.get("pid")}
        except Exception:
            continue
    return None


_EXE_RE = re.compile(r'"([^"]+\.exe)"|([^\s"]+\.exe)', re.IGNORECASE)


def _resolve_windows_target(path: str) -> Optional[str]:
    p = Path(path)
    if p.suffix.lower() not in (".cmd", ".ps1", ".bat"):
        return None
    exe = p.with_suffix(".exe")
    if exe.exists():
        return str(exe)
    cmd = p.with_suffix(".cmd")
    if cmd.exists():
        try:
            text = cmd.read_text(encoding="utf-8", errors="ignore")
            for match in _EXE_RE.finditer(text):
                token = match.group(1) or match.group(2)
                token = re.sub(
                    r"^(?:%~?dp0%?|%dp0%)[\\/]*",
                    lambda _match: str(cmd.parent) + os.sep,
                    token,
                    flags=re.IGNORECASE,
                )
                candidate = Path(token)
                if not candidate.is_absolute():
                    candidate = cmd.parent / candidate
                if candidate.is_file():
                    return str(candidate)
        except Exception:
            pass
    return None


def resolve_cli_command() -> list[str]:
    """Return argv prefix for the local OpenCode CLI, or [] if unavailable."""
    env_bin = os.environ.get("OPENCODE_BIN")
    candidates = [env_bin] if env_bin else []
    if not candidates:
        for name in ("opencode.exe", "opencode"):
            found = shutil.which(name)
            if found:
                candidates.append(found)
                break
    for path in candidates:
        if not path:
            continue
        if os.name == "nt":
            target = _resolve_windows_target(path)
            if target:
                return [target]
            if Path(path).suffix.lower() in (".cmd", ".ps1", ".bat"):
                comspec = os.environ.get("COMSPEC", "cmd.exe")
                return [comspec, "/d", "/s", "/c", path]
        return [path]
    return []


def api_call(
    service: dict,
    method: str,
    path: str,
    body: Any = None,
    timeout: float = 20.0,
) -> Any:
    """Call the local OpenCode HTTP API and decode JSON (None if empty)."""
    url = service["url"] + path
    password = service.get("password", "")
    headers: dict[str, str] = {"Connection": "close"}
    if password:
        token = base64.b64encode(f"opencode:{password}".encode("utf-8")).decode("ascii")
        headers["Authorization"] = f"Basic {token}"
    data = None
    if body is not None and method.upper() in ("POST", "PATCH"):
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
        if not raw:
            return None
        return json.loads(raw.decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            err_body = exc.read(4096).decode("utf-8", errors="replace")
        except Exception:
            err_body = ""
        if exc.code in (401, 403):
            raise ServiceUnavailable(f"OpenCode service rejected auth/HTTP {exc.code}") from exc
        raise OpenCodeHttpError(exc.code, err_body) from exc
    except (urllib.error.URLError, socket.timeout, TimeoutError, OSError,
            http.client.HTTPException) as exc:
        raise ServiceUnavailable(str(exc)) from exc
    except json.JSONDecodeError as exc:
        raise ServiceUnavailable(f"invalid JSON response: {exc}") from exc
