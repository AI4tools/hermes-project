"""``session.mode.set`` on the session authority: persists Code/Plan and evicts only that session."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from gateway.session_authority import LiveSession, SessionAuthority
from gateway.session_controls import AuthorityConnection
from persistence_assembly import open_persistence, profile_scope
from tests.fixtures.storage_seed import seed_session
from tui_gateway.session_mode import MODE_CODE, MODE_PLAN, read_mode


@pytest.mark.asyncio
async def test_authority_session_mode_set_validates_persists_and_evicts_only_target(tmp_path):
    evicted = []
    db = open_persistence(profile_scope(home=tmp_path))
    try:
        for sid in ("a", "b"):
            seed_session(db, sid, "test")
        epoch = db.runtime.begin_epoch(instance_id="test")

        def evict(route, **kwargs):
            evicted.append((route, kwargs))

        runner = SimpleNamespace(_draining=False, _evict_cached_agent=evict)
        authority = SessionAuthority(runner, profile_id="test", instance_id="test",
                                     epoch=epoch, persistence=db)
        for sid in ("a", "b"):
            authority.sessions[sid] = LiveSession(None, f"{sid}-route")
        connection = AuthorityConnection(authority, object(), {"user_id": "human"})
        try:
            assert "session.mode.set" in connection.handlers()
            changed = await connection.dispatch({
                "id": 1, "method": "session.mode.set",
                "params": {"session_id": "a", "mode": "plan"},
            })
            assert changed["result"] == {"mode": MODE_PLAN, "rebuilt": True}
            assert read_mode("a", store=db) == MODE_PLAN
            assert read_mode("b", store=db) == MODE_CODE
            assert evicted == [("a-route", {"release_after_turn": True})]

            unchanged = await connection.dispatch({
                "id": 2, "method": "session.mode.set",
                "params": {"session_id": "a", "mode": "plan"},
            })
            assert unchanged["result"] == {"mode": MODE_PLAN, "rebuilt": False}
            assert len(evicted) == 1

            invalid = await connection.dispatch({
                "id": 3, "method": "session.mode.set",
                "params": {"session_id": "a", "mode": "yolo"},
            })
            assert invalid["error"]["code"] == 4001
            assert invalid["error"]["message"] == "invalid_params"
            assert invalid["error"]["data"]["field"] == "mode"
            assert read_mode("a", store=db) == MODE_PLAN
            assert read_mode("b", store=db) == MODE_CODE
            assert len(evicted) == 1
        finally:
            await connection.close()
    finally:
        db.close()
