"""Code/Plan posture persistence in ``tui_gateway.session_mode``."""

from __future__ import annotations

import pytest

from tui_gateway import session_mode
from tui_gateway.session_mode import MODE_CODE, MODE_PLAN, mode_key, read_mode, write_mode


class _StateMeta:
    def __init__(self):
        self.values: dict[str, str] = {}

    def get(self, key: str):
        return self.values.get(key)

    def set(self, key: str, value: str) -> None:
        self.values[key] = value


class _Store:
    def __init__(self):
        self.state_meta = _StateMeta()


def test_supplied_store_roundtrips_and_defaults_to_code():
    store = _Store()
    assert read_mode("s1", store=store) == MODE_CODE
    assert write_mode("s1", "plan", store=store) == MODE_PLAN
    assert read_mode("s1", store=store) == MODE_PLAN
    assert store.state_meta.get(mode_key("s1")) == MODE_PLAN
    assert store.state_meta.get(mode_key("other")) is None


def test_default_path_uses_session_db(monkeypatch):
    store = _Store()
    monkeypatch.setattr(session_mode, "_session_db", lambda: store)
    assert read_mode("s2") == MODE_CODE
    assert write_mode("s2", "plan") == MODE_PLAN
    assert read_mode("s2") == MODE_PLAN


def test_read_mode_falls_back_to_code_when_store_fails():
    class _Broken:
        class state_meta:
            @staticmethod
            def get(key):
                raise OSError("gone")

    assert read_mode("s1", store=_Broken()) == MODE_CODE


def test_write_mode_rejects_unknown_mode_without_writing():
    store = _Store()
    with pytest.raises(ValueError):
        write_mode("s1", "yolo", store=store)
    assert store.state_meta.values == {}
    assert read_mode("s1", store=store) == MODE_CODE
