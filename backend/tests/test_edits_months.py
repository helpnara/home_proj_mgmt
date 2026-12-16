"""팀원이 고친 것 — 기간이 두 달을 넘어도 가운데 달 · 해 넘김을 빠뜨리지 않는다 (TODO 327)."""
from __future__ import annotations

import json
from datetime import datetime

from app import clock
from app.config import get_settings
from app.services import edits


def _write(month: str, at: str) -> None:
    path = get_settings().logs_dir / f"edits-{month}.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps({"at": at, "name": "가팀원", "role": "member", "action": "진행일지 추가",
                                 "project_id": None, "entry_id": None}, ensure_ascii=False) + "\n")


def test_months_between_crosses_the_year():
    assert edits._months_between(datetime(2026, 12, 20), datetime(2027, 3, 1)) == ["2026-12", "2027-01", "2027-02", "2027-03"]


def test_lines_read_every_month_in_between(client, monkeypatch):
    for month, at in (("2026-12", "2026-12-31T09:00:00"), ("2027-01", "2027-01-15T09:00:00"),
                      ("2027-02", "2027-02-10T09:00:00"), ("2027-03", "2027-03-01T08:00:00")):
        _write(month, at)
    monkeypatch.setattr(clock, "now", lambda: datetime(2027, 3, 1, 12, 0, 0))
    got = sorted(item["at"][:7] for item in edits._lines(datetime(2026, 12, 30)))
    assert got == ["2026-12", "2027-01", "2027-02", "2027-03"]


def test_old_months_are_pruned_when_a_new_month_file_opens(client, monkeypatch):
    """가정용 TODO 35 S4 — 열두 달이 지난 달의 파일만 지운다. 새 달 파일을 처음 열 때 한 번."""
    logs = get_settings().logs_dir
    for month in ("2025-11", "2025-12", "2026-01", "2026-11"):
        _write(month, f"{month}-10T09:00:00")
    (logs / "edits-메모.jsonl").write_text("손으로 둔 파일\n", encoding="utf-8")
    monkeypatch.setattr(clock, "now", lambda: datetime(2026, 12, 16, 9, 0, 0))
    edits.record("엄마", "family", "진행일지 추가", None)
    names = sorted(path.name for path in logs.glob("edits-*.jsonl"))
    # 2026-12 에서 열두 달 전은 2025-12 — 그 달까지 남고 2025-11 만 사라진다
    assert names == ["edits-2025-12.jsonl", "edits-2026-01.jsonl", "edits-2026-11.jsonl", "edits-2026-12.jsonl", "edits-메모.jsonl"]

    # 같은 달에 또 쓰면 훑지 않는다 — 그 사이에 생긴 옛 파일은 다음 달 첫 쓰기 때 지워진다
    _write("2024-01", "2024-01-10T09:00:00")
    edits.record("엄마", "family", "진행일지 추가", None)
    assert (logs / "edits-2024-01.jsonl").exists()
    monkeypatch.setattr(clock, "now", lambda: datetime(2027, 1, 2, 9, 0, 0))
    edits.record("엄마", "family", "진행일지 추가", None)
    assert not (logs / "edits-2024-01.jsonl").exists()
    assert not (logs / "edits-2025-12.jsonl").exists() and (logs / "edits-2026-01.jsonl").exists()
