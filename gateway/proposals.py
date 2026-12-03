"""S5 — proposals: the only thing a rotated session inherits.

A privilege change mints a new session (``gateway.session_key.rotate``). The new
session starts with no transcript and exactly one inherited artifact: a proposal
— a diff or a plan, addressed by the sha256 of its body.

Two invariants make that worth anything:

* the hash is recomputed from the stored body immediately before execution, so a
  proposal edited in place fails closed (``proposal_hash_mismatch``);
* the author cannot be the executor, so "提权" cannot mean "I approved myself".
"""

from __future__ import annotations

import hashlib
import json
import os
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

PROPOSAL_VERSION = 1


class ProposalError(RuntimeError):
    code = "proposal_error"


class ProposalHashMismatch(ProposalError):
    code = "proposal_hash_mismatch"


class SelfApprovalDenied(ProposalError):
    code = "self_approval_denied"


class ProposalNotFound(ProposalError):
    code = "proposal_not_found"


@dataclass(frozen=True)
class Proposal:
    id: str
    kind: str  # "diff" | "plan"
    body: str
    sha256: str
    author: str
    base_commit: str = ""
    created_at: float = 0.0

    def as_dict(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "sha256": self.sha256,
            "author": self.author,
            "base_commit": self.base_commit,
            "created_at": self.created_at,
            "version": PROPOSAL_VERSION,
        }


def root() -> Path:
    """Where proposals live. ``HERMES_PROPOSALS_DIR`` wins so tests stay out of $HOME."""
    override = os.environ.get("HERMES_PROPOSALS_DIR", "").strip()
    if override:
        return Path(override)

    home = os.environ.get("HERMES_HOME", "").strip()

    return Path(home) / "proposals" if home else Path.home() / ".hermes" / "proposals"


def _canonical(body: str) -> bytes:
    """The bytes the hash covers — LF-normalised so a Windows checkout of the same
    text cannot produce a different digest."""
    return str(body).replace("\r\n", "\n").encode("utf-8")


def hash_body(body: str) -> str:
    return hashlib.sha256(_canonical(body)).hexdigest()


def _paths(proposal_id: str) -> tuple[Path, Path]:
    base = root()

    return base / f"{proposal_id}.json", base / f"{proposal_id}.body"


def write_proposal(*, kind: str, body: str, author: str, base_commit: str = "") -> Proposal:
    if kind not in {"diff", "plan"}:
        raise ValueError(f"unknown proposal kind {kind!r}")
    if not str(author or "").strip():
        raise ValueError("a proposal needs an author")

    proposal = Proposal(
        id=uuid.uuid4().hex[:12],
        kind=kind,
        body=str(body),
        sha256=hash_body(body),
        author=str(author),
        base_commit=base_commit or "",
        created_at=time.time(),
    )
    meta_path, body_path = _paths(proposal.id)
    meta_path.parent.mkdir(parents=True, exist_ok=True)
    body_path.write_text(proposal.body, encoding="utf-8", newline="")
    meta_path.write_text(json.dumps(proposal.as_dict(), ensure_ascii=False, indent=2), encoding="utf-8")

    return proposal


def load_proposal(proposal_id: str) -> Proposal:
    meta_path, body_path = _paths(proposal_id)
    if not meta_path.exists() or not body_path.exists():
        raise ProposalNotFound(f"no proposal {proposal_id!r}")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    body = body_path.read_text(encoding="utf-8")

    return Proposal(
        id=meta["id"],
        kind=meta["kind"],
        body=body,
        sha256=meta["sha256"],
        author=meta["author"],
        base_commit=meta.get("base_commit", ""),
        created_at=meta.get("created_at", 0.0),
    )


def verify_proposal(proposal_id: str, sha256: str | None = None) -> Proposal:
    """Recompute the digest from the stored body and compare.

    Checked against **both** the recorded hash and the caller's expectation, so a
    body edited on disk and a stale caller-held hash both fail closed.
    """
    proposal = load_proposal(proposal_id)
    actual = hash_body(proposal.body)

    if actual != proposal.sha256:
        raise ProposalHashMismatch(
            f"proposal {proposal_id}: body hash {actual[:12]} != recorded {proposal.sha256[:12]}"
        )
    if sha256 is not None and actual != sha256:
        raise ProposalHashMismatch(
            f"proposal {proposal_id}: body hash {actual[:12]} != requested {str(sha256)[:12]}"
        )

    return proposal


def apply_proposal(proposal_id: str, actor: str, *, sha256: str | None = None,
                   caps: tuple[str, ...] = ()) -> dict:
    """Verify, then hand the proposal back for execution.

    Returns the payload the caller executes; it never executes anything itself.
    Refuses when the author is the executor, or when the hash no longer matches.
    """
    proposal = verify_proposal(proposal_id, sha256)

    if str(actor or "").strip() == proposal.author:
        raise SelfApprovalDenied(
            f"proposal {proposal_id}: {actor!r} authored it and cannot apply it"
        )

    return {
        "status": "verified",
        "proposal": proposal.as_dict(),
        "body": proposal.body,
        "executor": str(actor),
        "caps": list(caps),
    }
