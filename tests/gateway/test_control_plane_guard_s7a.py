"""S7a — the control plane cannot write, and the persistence layer still can."""

import builtins
import os
from pathlib import Path

import pytest

from gateway.control_plane_guard import (
    ControlPlaneWriteError,
    WRITE_ALLOWLIST,
    armed,
    control_plane_guard,
    install_guard,
    uninstall_guard,
)

GATEWAY_DIR = Path(__file__).resolve().parents[2] / "gateway"


def _synthetic_function(module_name: str, source: str):
    """A function whose frames report *module_name* as their module.

    That is what the guard inspects (``frame.f_globals['__name__']``), so this is
    the only way to exercise "code in gateway/ wrote to disk" without shipping a
    writer in gateway/.
    """
    namespace = {"__name__": module_name, "__file__": str(GATEWAY_DIR / "synthetic.py")}
    exec(compile(source, f"<{module_name}>", "exec"), namespace)

    return namespace["run"]


@pytest.fixture(autouse=True)
def _clean_guard():
    uninstall_guard()
    yield
    uninstall_guard()


def test_gateway_module_writing_raises(tmp_path):
    target = tmp_path / "state.json"
    writer = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('x', encoding='utf-8')\n",
    )

    with control_plane_guard():
        with pytest.raises(ControlPlaneWriteError) as excinfo:
            writer(target)

    assert excinfo.value.code == "control_plane_write"
    assert excinfo.value.module == "gateway.run_turn"
    assert excinfo.value.target == str(target), "the refusal names the path it refused"
    assert not target.exists(), "the guarded write must not have happened"


def test_open_for_writing_from_gateway_also_raises(tmp_path):
    target = tmp_path / "state.txt"
    writer = _synthetic_function(
        "gateway.message_handler",
        "def run(p):\n    open(p, 'w').write('x')\n",
    )

    with control_plane_guard():
        with pytest.raises(ControlPlaneWriteError):
            writer(target)

    assert not target.exists()


def test_reading_is_never_blocked(tmp_path):
    target = tmp_path / "read-me.txt"
    target.write_text("payload", encoding="utf-8")
    reader = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    return open(p).read()\n",
    )

    with control_plane_guard():
        assert reader(target) == "payload"


def test_allowlisted_persistence_layer_may_write(tmp_path):
    target = tmp_path / "durable.json"
    writer = _synthetic_function(
        f"{WRITE_ALLOWLIST[0]}.sessions",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('ok', encoding='utf-8')\n",
    )

    with control_plane_guard():
        writer(target)

    assert target.read_text(encoding="utf-8") == "ok"


def test_tool_handler_frames_are_not_control_plane(tmp_path):
    """Writes made by a tool (execution domain) are allowed: the frame is tools.*."""
    target = tmp_path / "tool-output.txt"
    writer = _synthetic_function(
        "tools.file_ops",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('from a tool', encoding='utf-8')\n",
    )

    with control_plane_guard():
        writer(target)

    assert target.read_text(encoding="utf-8") == "from a tool"


def test_a_request_that_only_reads_writes_nothing(tmp_path):
    """The shape of a normal request: no gateway frame writes, so the guard is silent."""
    reads = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    import json\n    return json.loads(open(p).read())['n']\n",
    )
    payload = tmp_path / "in.json"
    payload.write_text('{"n": 7}', encoding="utf-8")
    before = sorted(p.name for p in tmp_path.iterdir())

    with control_plane_guard():
        assert reads(payload) == 7

    assert sorted(p.name for p in tmp_path.iterdir()) == before, "no new files appeared"


def test_guard_is_inactive_when_not_armed(tmp_path):
    target = tmp_path / "unguarded.txt"
    writer = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('x', encoding='utf-8')\n",
    )

    assert armed() is False
    writer(target)

    assert target.exists()


def test_install_is_idempotent_and_restores_builtin_open():
    original = builtins.open

    install_guard()
    install_guard()
    assert builtins.open is not original

    uninstall_guard()
    assert builtins.open is original


def test_os_and_shutil_writes_are_covered(tmp_path):
    source = tmp_path / "a.txt"
    source.write_text("a", encoding="utf-8")
    mover = _synthetic_function(
        "gateway.run_turn",
        "def run(src, dst):\n    import shutil\n    shutil.copy2(src, dst)\n",
    )

    with control_plane_guard():
        with pytest.raises(ControlPlaneWriteError):
            mover(source, tmp_path / "b.txt")

    assert not (tmp_path / "b.txt").exists()


@pytest.mark.asyncio
async def test_the_request_entry_arms_the_guard_when_enabled(monkeypatch, tmp_path):
    """run_turn's entry is wrapped; the env flag is what turns the wrapper on."""
    monkeypatch.setenv("HERMES_CONTROL_PLANE_GUARD", "1")

    from gateway.run_turn import _guarded_when_enabled

    writer = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('x', encoding='utf-8')\n",
    )

    async def body():
        writer(tmp_path / "state.txt")

    guarded = _guarded_when_enabled(body)

    with pytest.raises(ControlPlaneWriteError):
        await guarded()

    assert not (tmp_path / "state.txt").exists()


@pytest.mark.asyncio
async def test_the_request_entry_is_transparent_when_disabled(monkeypatch, tmp_path):
    monkeypatch.delenv("HERMES_CONTROL_PLANE_GUARD", raising=False)

    from gateway.run_turn import _guarded_when_enabled

    writer = _synthetic_function(
        "gateway.run_turn",
        "def run(p):\n    from pathlib import Path\n    Path(p).write_text('x', encoding='utf-8')\n",
    )

    async def body():
        writer(tmp_path / "state.txt")

    await _guarded_when_enabled(body)()

    assert (tmp_path / "state.txt").exists()
