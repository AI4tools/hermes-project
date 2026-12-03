"""S6 — device registry: only outbound tunnels, and only inside a tenant.

The cloud never listens for a device. A device dials out, the tunnel is torn down
from the inside, and this registry is a book of *who called in*, not a set of
addresses to connect to. That is why ``register`` refuses anything that is not
marked ``outbound``: an inbound device entry would mean the control plane has an
open port, which is exactly what this design removes.

Tenant isolation is a hard cut, not a filter: an unknown tenant sees an empty
book, so a mistyped or hostile tenant id cannot enumerate devices.
"""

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
