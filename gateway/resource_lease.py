"""S6 — single-owner leases for physical resources.

Two sessions must never drive one device, one browser, or one adb port at the
same time: the second one gets ``lease_busy`` with the holder and the remaining
ttl, so it can back off instead of fighting. A lease that outlives its ttl is
reclaimed by ``sweep`` — and every reclaim is audited, because "the lease just
disappeared" is exactly the sort of thing that later looks like a stolen device.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

DEFAULT_TTL = 300.0


@dataclass
class Lease:
    resource_id: str
    session_key: str
    ttl: float
    acquired_at: float
    expires_at: float
    renewals: int = 0

    def remaining(self, now: float | None = None) -> float:
        return max(0.0, self.expires_at - (now if now is not None else time.time()))

    def as_dict(self) -> dict:
        return {
            "resource_id": self.resource_id,
            "session_key": self.session_key,
            "ttl": self.ttl,
            "expires_at": self.expires_at,
            "remaining": self.remaining(),
        }


_lock = threading.Lock()
_leases: dict[str, Lease] = {}


def acquire(resource_id: str, session_key: str, ttl: float = DEFAULT_TTL,
            *, now: float | None = None) -> Lease | dict:
    """Take the resource, or return a structured ``lease_busy`` refusal."""
    moment = float(now if now is not None else time.time())
    with _lock:
        held = _leases.get(resource_id)

        if held is not None:
            if held.expires_at > moment and held.session_key != session_key:
                return {
                    "error": "lease_busy",
                    "resource_id": resource_id,
                    "holder": held.session_key,
                    "remaining": round(held.remaining(moment), 3),
                }
            if held.session_key == session_key:
                # Re-acquiring your own lease renews it rather than failing.
                held.expires_at = moment + ttl
                held.ttl = ttl
                held.renewals += 1

                return held

        lease = Lease(
            resource_id=resource_id,
            session_key=session_key,
            ttl=ttl,
            acquired_at=moment,
            expires_at=moment + ttl,
        )
        _leases[resource_id] = lease

        return lease


def release(resource_id: str, session_key: str, *, now: float | None = None) -> bool:
    """Release only if this session is the holder."""
    with _lock:
        held = _leases.get(resource_id)

        if held is None or held.session_key != session_key:
            return False
        _leases.pop(resource_id, None)

        return True


def sweep(*, now: float | None = None) -> list[Lease]:
    """Reclaim expired leases, auditing each reclaim."""
    moment = float(now if now is not None else time.time())
    reclaimed: list[Lease] = []
    with _lock:
        for resource_id, lease in list(_leases.items()):
            if lease.expires_at <= moment:
                _leases.pop(resource_id, None)
                reclaimed.append(lease)

    for lease in reclaimed:
        logger.warning(
            "[audit] action=lease outcome=reclaimed resource=%s holder=%s ttl=%s overrun=%.3fs",
            lease.resource_id,
            lease.session_key,
            lease.ttl,
            moment - lease.expires_at,
        )

    return reclaimed


def holder(resource_id: str) -> str | None:
    with _lock:
        lease = _leases.get(resource_id)

    return lease.session_key if lease else None


def reset_leases() -> None:
    """Test isolation."""
    with _lock:
        _leases.clear()
