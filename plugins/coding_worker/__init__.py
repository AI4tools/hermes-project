"""coding_worker plugin: delegate a self-contained coding task to local OpenCode.

The plugin registers one tool, ``coding_worker``. Importing this package has no
side effects; :func:`register` wires the tool into a Hermes ``PluginContext``.
"""

from __future__ import annotations

from .tool import CODING_WORKER_SCHEMA, check_coding_worker_requirements
from .worker import handle_coding_worker


def register(ctx) -> None:
    """Register the ``coding_worker`` tool with Hermes."""
    ctx.register_tool(
        name="coding_worker",
        toolset="coding_worker",
        schema=CODING_WORKER_SCHEMA,
        handler=handle_coding_worker,
        check_fn=check_coding_worker_requirements,
        emoji="🛠️",
    )
