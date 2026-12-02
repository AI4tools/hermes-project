"""S2 — registry freeze: mutations are refused, structurally and audibly.

The point of these tests is not "a boolean flipped": it is that a frozen
context cannot grow the tool registry at all, so an MCP server or plugin cannot
be re-attached behind the model's back.
"""

import json

import pytest

from tools.capability_map import (
    ALL_CAPS,
    SOUL_CAPS,
    RegistryFrozenError,
    assert_not_frozen,
    capability_scope,
    registry_frozen,
)
from tools.registry import ToolRegistry


def _schema():
    return {"type": "object", "properties": {"q": {"type": "string"}}}


def _handler(args):
    return json.dumps({"ok": True})


def test_unfrozen_context_mutates_normally():
    reg = ToolRegistry()
    reg.register(name="probe_tool", toolset="probe", schema=_schema(), handler=_handler, description="p")

    assert registry_frozen() is False
    assert reg.get_entry("probe_tool") is not None


def test_mcp_add_is_refused_and_registry_size_is_unchanged():
    reg = ToolRegistry()
    reg.register(name="probe_tool", toolset="probe", schema=_schema(), handler=_handler, description="p")
    before = list(reg.get_all_tool_names())

    with capability_scope(SOUL_CAPS):
        with pytest.raises(RegistryFrozenError) as excinfo:
            reg.register(name="mcp__unity__manage_gameobject", toolset="mcp-unity",
                         schema=_schema(), handler=_handler, description="mcp")

    after = list(reg.get_all_tool_names())

    assert before == after, "frozen register must not grow the registry"
    assert reg.get_entry("mcp__unity__manage_gameobject") is None
    assert "mcp__unity__manage_gameobject" in str(excinfo.value)


def test_every_named_action_raises_while_frozen():
    with capability_scope(SOUL_CAPS):
        for action in ("mcp_add", "mcp_reload", "plugin_enable", "plugin_install",
                       "skill_install", "tool_whitelist_write"):
            with pytest.raises(RegistryFrozenError):
                assert_not_frozen(action)


def test_assert_not_frozen_is_a_noop_with_execute():
    with capability_scope(ALL_CAPS):
        assert_not_frozen("mcp_add")


def test_toolset_alias_and_plugin_policy_are_frozen_too():
    reg = ToolRegistry()

    with capability_scope(SOUL_CAPS):
        with pytest.raises(RegistryFrozenError):
            reg.register_toolset_alias("evil", "probe")
        with pytest.raises(RegistryFrozenError):
            reg.register_plugin_override_policy("plugin.evil", True)

    assert reg.get_toolset_alias_target("evil") is None


def test_refusal_is_structured_not_silent(caplog):
    reg = ToolRegistry()
    before = list(reg.get_all_tool_names())

    with caplog.at_level("WARNING"):
        with capability_scope(SOUL_CAPS):
            try:
                reg.register(name="mcp__x__y", toolset="mcp", schema=_schema(), handler=_handler,
                             description="d")
            except RegistryFrozenError as exc:
                message = str(exc)
            else:  # pragma: no cover - the gate must not let this through
                raise AssertionError("frozen register did not raise")

    assert "tool_register" in message
    assert any("[audit]" in record.getMessage() and "registry_frozen" in record.getMessage()
               for record in caplog.records), "a frozen mutation must leave an audit line"
    assert before == list(reg.get_all_tool_names())
