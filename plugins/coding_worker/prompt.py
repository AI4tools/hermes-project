"""Prompt construction for one external OpenCode coding task."""

from __future__ import annotations

from typing import Optional


def build_worker_prompt(goal: str, context: Optional[str] = None, worktree: Optional[dict] = None) -> str:
    """Build a self-contained coding brief; no Hermes transcript is forwarded."""
    sections: list[str] = [
        "You are the coding worker for Hermes Agent. Complete the coding task directly in this repository.",
        f"Goal:\n{goal.strip()}",
    ]
    if context and context.strip():
        sections.append(f"Context:\n{context.strip()}")
    if worktree and worktree.get("path"):
        sections.append(
            "[WORKTREE ISOLATION]\n"
            f"You are working in an isolated git worktree at: {worktree.get('path')}\n"
            f"Your dedicated branch is: {worktree.get('branch')}\n"
            "Do NOT edit the main repository checkout. All edits and commands must stay inside this worktree. "
            "Do NOT commit, push, or rewrite git history; leave changes in the working tree for Hermes to review."
        )
    sections.append(
        "Rules:\n"
        "- Keep changes tightly scoped to the task; do not revert or reformat unrelated work.\n"
        "- Run relevant tests or checks when reasonable and report the exact commands/results.\n"
        "- Do not commit, push, or alter git history.\n"
        "- Finish with a concise report: summary, files changed, tests run, and any risks or unresolved items."
    )
    return "\n\n".join(sections)
