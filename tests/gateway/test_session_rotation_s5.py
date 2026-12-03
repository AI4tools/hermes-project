"""S5 — rotation + proposals: new session, one inherited artifact, no self-approval."""

import pytest

from gateway.proposals import (
    ProposalHashMismatch,
    SelfApprovalDenied,
    apply_proposal,
    hash_body,
    load_proposal,
    verify_proposal,
    write_proposal,
)
from gateway.session_key import (
    archive,
    build_key,
    can_read_transcript,
    is_readonly,
    make_scope,
    rotate,
    same_scope,
    scope_of,
    session_record,
)


@pytest.fixture(autouse=True)
def _isolated_proposals(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_PROPOSALS_DIR", str(tmp_path / "proposals"))


def test_rotation_mints_a_new_key_and_seals_the_old_one():
    scope = make_scope("acme", "cn", "pc-a")
    old = build_key("main", scope)

    new = rotate(old, caps=("OBSERVE", "PROPOSE", "EXECUTE"))

    assert new != old, "a privilege change must be a new session"
    assert parse_id(new) != parse_id(old)
    assert same_scope(new, old) is True, "same cell, different session id"

    assert is_readonly(old) is True
    assert session_record(old).archived is True
    assert session_record(old).rotated_to == new


def parse_id(key: str) -> str:
    from gateway.session_key import parse_key

    return parse_key(key)[1]


def test_successor_cannot_read_the_transcript_it_was_rotated_from():
    old = build_key("main", make_scope("acme", "cn", "pc-a"))
    new = rotate(old, caps=("OBSERVE",))

    assert can_read_transcript(new, old) is False
    assert can_read_transcript(old, old) is True, "a session keeps its own transcript"


def test_rotated_session_rebuilds_its_caps_from_the_new_argument():
    old = build_key("main", make_scope("acme", "cn", "pc-a"))
    session_record(old)  # ensure the old session exists

    new = rotate(old, caps=("OBSERVE", "PROPOSE"))

    assert session_record(new).caps == frozenset({"OBSERVE", "PROPOSE"})
    assert "EXECUTE" not in session_record(new).caps


def test_archive_seals_without_a_successor():
    key = build_key("main", make_scope("acme", "cn", "pc-a"))

    assert archive(key) is True

    assert is_readonly(key) is True
    assert can_read_transcript(build_key("other", make_scope("acme", "cn", "pc-a")), key) is False


def test_hash_mismatch_after_a_one_character_edit(tmp_path):
    proposal = write_proposal(kind="diff", body="--- a\n+++ b\n+hello\n", author="planner")
    body_path = tmp_path / "proposals" / f"{proposal.id}.body"

    assert verify_proposal(proposal.id).sha256 == proposal.sha256

    tampered = proposal.body.replace("+hello", "+hellp")
    body_path.write_text(tampered, encoding="utf-8", newline="")

    with pytest.raises(ProposalHashMismatch) as excinfo:
        apply_proposal(proposal.id, actor="executor")

    assert excinfo.value.code == "proposal_hash_mismatch"
    assert hash_body(tampered) != proposal.sha256


def test_author_cannot_apply_their_own_proposal():
    proposal = write_proposal(kind="plan", body="1. do the thing\n", author="planner")

    with pytest.raises(SelfApprovalDenied) as excinfo:
        apply_proposal(proposal.id, actor="planner")

    assert excinfo.value.code == "self_approval_denied"

    result = apply_proposal(proposal.id, actor="executor")

    assert result["status"] == "verified"
    assert result["executor"] == "executor"
    assert result["proposal"]["sha256"] == proposal.sha256


def test_callers_stale_hash_is_refused():
    proposal = write_proposal(kind="diff", body="x = 1\n", author="planner")

    with pytest.raises(ProposalHashMismatch):
        apply_proposal(proposal.id, actor="executor", sha256="0" * 64)

    assert load_proposal(proposal.id).sha256 == proposal.sha256
