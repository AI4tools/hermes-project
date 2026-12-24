"""``get_tool_definitions(disabled_tools=[...])``: a per-NAME restriction the toolset unit can't express.

The ``file`` toolset ships ``read_file`` and ``write_file`` together, so plan mode had no way to keep
reads while dropping writes. This pins the filter, its cache separation, and that plan mode's own
list removes the mutating surface while keeping reads.
"""
from __future__ import annotations

from agent.mode_context import PLAN_DISABLED_TOOLS
from model_tools import get_tool_definitions


def _names(**kwargs) -> set[str]:
    return {tool["function"]["name"] for tool in get_tool_definitions(quiet_mode=True, **kwargs)}


def test_disabled_tools_drops_names_but_keeps_the_rest():
    base = _names(enabled_toolsets=["file", "terminal"])
    filtered = _names(enabled_toolsets=["file", "terminal"], disabled_tools=["write_file", "terminal"])

    assert {"read_file", "write_file", "terminal"} <= base
    assert "write_file" not in filtered
    assert "terminal" not in filtered
    assert "read_file" in filtered, "reads must survive the filter"


def test_disabled_tools_is_part_of_the_cache_key():
    filtered = _names(enabled_toolsets=["file"], disabled_tools=["write_file"])
    plain = _names(enabled_toolsets=["file"])

    assert "write_file" not in filtered
    assert "write_file" in plain, "the plain selection must not be served from the filtered cache entry"


def test_plan_mode_list_removes_the_whole_mutating_surface():
    toolsets = ["file", "terminal", "web", "todo", "search"]
    plain = _names(enabled_toolsets=toolsets)
    plan = _names(enabled_toolsets=toolsets, disabled_tools=sorted(PLAN_DISABLED_TOOLS))

    assert PLAN_DISABLED_TOOLS & plain, "fixture drift: no plan-disabled tool is even available here"
    assert not (PLAN_DISABLED_TOOLS & plan), f"plan mode still exposes: {sorted(PLAN_DISABLED_TOOLS & plan)}"
    assert {"read_file", "search_files"} <= plan
