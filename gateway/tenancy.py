"""Tenancy: device registry + single-owner leases (merged module)."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field

class DeviceRegistrationError(RuntimeError):
    code = "device_registration_error"

class InboundNotAllowed(DeviceRegistrationError):
    code = "inbound_not_allowed"

@dataclass
class Device:
    device_id: str
    tenant: str
    region: str = ""
    caps: tuple[str, ...] = ()
    direction: str = "outbound"
    last_seen: float = field(default_factory=time.time)

    def as_dict(self) -> dict:
        return {
            "device_id": self.device_id,
            "tenant": self.tenant,
            "region": self.region,
            "caps": list(self.caps),
            "direction": self.direction,
            "last_seen": self.last_seen,
        }

_lock = threading.Lock()
_devices: dict[str, Device] = {}

def register(device_id: str, *, tenant: str, region: str = "", caps: tuple[str, ...] = (),
             direction: str = "outbound", now: float | None = None) -> Device:
    """Record a device that dialled out to us. Inbound entries are refused."""
    if str(direction).strip().lower() != "outbound":
        raise InboundNotAllowed(
            f"device {device_id!r}: only outbound tunnels may register (got {direction!r})"
        )
    if not str(device_id or "").strip():
        raise DeviceRegistrationError("device_id must not be empty")
    if not str(tenant or "").strip():
        raise DeviceRegistrationError("a device must belong to a tenant")

    device = Device(
        device_id=str(device_id),
        tenant=str(tenant),
        region=str(region),
        caps=tuple(caps),
        direction="outbound",
        last_seen=float(now if now is not None else time.time()),
    )
    with _lock:
        _devices[device.device_id] = device

    return device

def touch(device_id: str, *, now: float | None = None) -> bool:
    with _lock:
        device = _devices.get(device_id)

        if device is None:
            return False
        device.last_seen = float(now if now is not None else time.time())

        return True

def get(device_id: str, *, tenant: str) -> Device | None:
    """The device, but only if *tenant* owns it. Another tenant sees nothing."""
    with _lock:
        device = _devices.get(device_id)

    if device is None or device.tenant != str(tenant):
        return None

    return device

def list_for(tenant: str) -> list[Device]:
    with _lock:
        return [d for d in _devices.values() if d.tenant == str(tenant)]

def unregister(device_id: str, *, tenant: str) -> bool:
    with _lock:
        device = _devices.get(device_id)

        if device is None or device.tenant != str(tenant):
            return False
        _devices.pop(device_id, None)

        return True

def reset_devices() -> None:
    """Test isolation / tenant teardown."""
    with _lock:
        _devices.clear()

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
