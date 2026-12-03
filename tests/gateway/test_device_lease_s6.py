"""S6 — outbound-only device registry, single-owner leases, device authorization."""

import pytest

from gateway import device_registry, resource_lease
from gateway.device_registry import InboundNotAllowed, get as get_device, list_for, register
from gateway.resource_lease import acquire, holder, release, sweep
from tools.capability_map import (
    GrantScope,
    authorize,
    grant_session,
    is_device_tool,
    issue_grant,
)


@pytest.fixture(autouse=True)
def _clean():
    device_registry.reset_devices()
    resource_lease.reset_leases()
    yield
    device_registry.reset_devices()
    resource_lease.reset_leases()


def test_two_sessions_cannot_hold_one_resource():
    first = acquire("unity-editor:1", "cn:alice", ttl=300, now=1000.0)

    second = acquire("unity-editor:1", "cn:bob", ttl=300, now=1001.0)

    assert first.session_key == "cn:alice"
    assert second["error"] == "lease_busy"
    assert second["holder"] == "cn:alice"
    assert second["remaining"] == pytest.approx(299.0)
    assert holder("unity-editor:1") == "cn:alice"


def test_expired_lease_is_reclaimed_with_an_audit_line_and_can_be_taken(caplog):
    acquire("adb:emulator-5554", "cn:alice", ttl=10, now=1000.0)

    with caplog.at_level("WARNING"):
        reclaimed = sweep(now=1015.0)

    assert [lease.session_key for lease in reclaimed] == ["cn:alice"]
    lines = [r.getMessage() for r in caplog.records if "[audit]" in r.getMessage()]

    assert lines and "outcome=reclaimed" in lines[0]
    assert holder("adb:emulator-5554") is None

    taken = acquire("adb:emulator-5554", "cn:bob", ttl=60, now=1016.0)

    assert taken.session_key == "cn:bob"


def test_release_only_works_for_the_holder():
    acquire("browser:chrome", "cn:alice", ttl=300, now=1000.0)

    assert release("browser:chrome", "cn:bob") is False
    assert holder("browser:chrome") == "cn:alice"

    assert release("browser:chrome", "cn:alice") is True
    assert holder("browser:chrome") is None


def test_devices_are_invisible_across_tenants():
    register("pc-a", tenant="acme", region="cn", caps=("unity",))
    register("pc-b", tenant="other", region="cn", caps=("unity",))

    assert [d.device_id for d in list_for("acme")] == ["pc-a"]
    assert get_device("pc-a", tenant="acme") is not None
    assert get_device("pc-a", tenant="other") is None, "another tenant must not see it"
    assert get_device("pc-b", tenant="acme") is None
    assert list_for("nobody") == []


def test_registry_refuses_inbound_registrations():
    with pytest.raises(InboundNotAllowed):
        register("pc-a", tenant="acme", direction="inbound")

    assert list_for("acme") == []


def test_device_tool_without_device_grant_is_refused():
    grant = issue_grant(actor="cmd", scope=GrantScope(tools=("unity",), write=("/tmp",)), ttl=600)

    with grant_session(grant):
        refused = authorize("unity_manage_scene", {"device_id": "pc-a"})

    assert refused["reason"] == "device_unauthorized"
    assert refused["device"] == "pc-a"
    assert grant.used == 0, "a device refusal must not spend budget"


def test_device_tool_with_device_grant_is_allowed():
    register("pc-a", tenant="acme", region="cn")
    grant = issue_grant(
        actor="cmd",
        scope=GrantScope(tools=("unity",), write=("/tmp",), devices=("pc-a",)),
        ttl=600,
    )

    with grant_session(grant):
        assert authorize("unity_manage_scene", {"device_id": "pc-a"}) is None

    assert grant.used == 1


def test_device_tool_without_a_named_device_is_refused():
    grant = issue_grant(actor="cmd", scope=GrantScope(tools=("adb",), write=("/tmp",), devices=("pc-a",)),
                        ttl=600)

    with grant_session(grant):
        refused = authorize("adb_shell", {})

    assert refused["reason"] == "device_required"


def test_device_detection_covers_the_known_families():
    for name in ("unity_manage_gameobject", "adb_shell", "browser_exec", "mcp__unity__x"):
        assert is_device_tool(name) is True

    assert is_device_tool("write_file") is False
