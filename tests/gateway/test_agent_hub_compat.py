"""Compatibility for older token-mode AgentHub clients."""
import asyncio
import json
from types import SimpleNamespace

import pytest

from gateway.session_authority import SessionAuthority
from gateway.session_controls import AuthorityConnection
from persistence.core.errors import AuthorityRefusal
from tests.gateway.fixtures.storage_handles import storage_handle


class RecordingConnection(AuthorityConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.seen = {}

    def handlers(self):
        async def create(ref, params):
            self.seen['session.create'] = dict(params)
            raise AuthorityRefusal('probe')

        async def submit(ref, params):
            self.seen['prompt.submit'] = dict(params)
            raise AuthorityRefusal('probe')

        return {'session.create': create, 'prompt.submit': submit}


@pytest.mark.asyncio
async def test_agent_hub_create_desktop_alias_and_implicit_submission_id(tmp_path):
    db = storage_handle(tmp_path)
    try:
        epoch = db.runtime.begin_epoch(instance_id='test')
        authority = SessionAuthority(SimpleNamespace(), profile_id='test', instance_id='test',
                                     epoch=epoch, persistence=db)
        connection = RecordingConnection(authority, object(), {'user_id': 'human'})
        await connection.dispatch({'id': 1, 'method': 'session.create',
                                   'params': {'source': 'desktop'}})
        assert connection.seen['session.create']['source'] == 'gui'
        await connection.dispatch({'id': 2, 'method': 'prompt.submit',
                                   'params': {'session_id': 's', 'text': 'hi'}})
        assert connection.seen['prompt.submit']['text'] == 'hi'
        assert connection.seen['prompt.submit']['submission_id']
    finally:
        db.close()


def test_token_mode_ws_sends_top_level_gateway_ready_for_agent_hub(monkeypatch):
    from tui_gateway import server, ws as ws_mod

    monkeypatch.setattr(server, '_WS_ORPHAN_REAP_GRACE_S', 0)
    sent = []

    class FakeWS:
        scope = {}

        async def accept(self, **_kw):
            pass

        async def send_text(self, line):
            sent.extend(json.loads(part) for part in line.splitlines() if part.strip())

        async def receive_text(self):
            raise ws_mod._WebSocketDisconnect()

        async def close(self, **_kw):
            pass

    asyncio.run(ws_mod.handle_ws(FakeWS(), auth_identity={'user_id': 'u', 'provider': 'session-token'}))
    assert sent[0]['method'] == 'event'
    assert sent[0]['params']['type'] == 'gateway.ready'
    assert sent[1]['method'] == 'gateway.ready'
