"""356 (A7) — 상태 · 이전 버전 파일은 한 번에 쓴다: 도중에 실패하면 옛 파일이 그대로."""
from __future__ import annotations

import os

import pytest

from app.vault import paths


def test_failed_replace_keeps_old_file(tmp_path, monkeypatch):
    target = tmp_path / "state.json"
    target.write_text('{"ok": 1}', encoding="utf-8")

    def boom(*_args, **_kwargs):
        raise OSError("끊김")

    monkeypatch.setattr(os, "replace", boom)
    with pytest.raises(OSError):
        paths.write_text_atomic(target, '{"ok": 2, "half')
    assert target.read_text(encoding="utf-8") == '{"ok": 1}'
    assert [p.name for p in tmp_path.iterdir()] == ["state.json"]   # 임시 파일도 남지 않는다


def test_updater_pending_written_whole(tmp_path):
    from app import updater

    updater._write_json(tmp_path / "updates" / "x.json", {"a": "가"})
    assert (tmp_path / "updates" / "x.json").read_text(encoding="utf-8").startswith("{")
    assert not list((tmp_path / "updates").glob(".*.tmp"))
