"""배포본 판 번호 (TODO 186).

`dist/` 는 git 이 무시한다. 새로 클론한 곳 · 웹 세션의 새 컨테이너에서는 비어 있어, 그것만 세면 이미 전달한
`v1` 과 같은 이름이 다시 붙었다(2026-10-01 세션을 이어받을 때 실제로 그럴 뻔했다). 저장소의 기록도 함께 센다.
"""
from __future__ import annotations

import importlib.util
import sys
from datetime import date
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture()
def make_dist():
    spec = importlib.util.spec_from_file_location("make_dist_under_test", ROOT / "tools" / "make_dist.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write(path: Path, *names: str) -> Path:
    path.write_text("# 설명 줄\n" + "".join(f"{name}\n" for name in names), encoding="utf-8")
    return path


def test_a_fresh_clone_continues_from_the_record(make_dist, tmp_path):
    """빈 dist/ — 예전에는 v1 이 붙었다. 기록에 v2 까지 있으면 v3."""
    out = tmp_path / "dist"
    out.mkdir()
    releases = write(tmp_path / "releases.txt", "느린나이테-20261002-v101", "느린나이테-20261002-v102")
    assert make_dist.next_version("20261002", out, releases) == 103
    # 다른 날에도 번호는 이어진다 (가정용 TODO 10) — 기업용 번호(101 아래)는 세지 않는다
    assert make_dist.next_version("20261004", out, releases) == 103
    assert make_dist.next_version("20261004", out, write(tmp_path / "기업용.txt", "느린나이테-20261002-v2")) == 101


def test_local_zips_still_count(make_dist, tmp_path):
    """기록에 아직 안 적힌(커밋 전) 로컬 ZIP 도 센다. `-no-vendor` 도 같은 날의 판."""
    out = tmp_path / "dist"
    out.mkdir()
    (out / "느린나이테-20261004-v101.zip").write_bytes(b"")
    (out / "느린가족-20261004-v103-no-vendor.zip").write_bytes(b"")
    releases = write(tmp_path / "releases.txt", "느린나이테-20261004-v102")
    assert make_dist.used_versions("20261004", out, releases) == {101, 102, 103}
    assert make_dist.next_version("20261005", out, releases) == 104


def test_recording_adds_once(make_dist, tmp_path):
    releases = tmp_path / "releases.txt"
    make_dist.record_release("느린나이테-20261004-v1", releases)  # 파일이 없어도 만든다
    make_dist.record_release("느린나이테-20261004-v1", releases)
    make_dist.record_release("느린나이테-20261004-v2", releases)
    assert make_dist.released_names(releases) == ["느린나이테-20261004-v1", "느린나이테-20261004-v2"]


def test_a_chosen_version_that_is_taken_stops_before_any_work(make_dist, tmp_path, monkeypatch, capsys):
    """--version 이 겹치면 wheel 을 모으기 전에 멈춘다. 아무것도 만들지 않는다."""
    out = tmp_path / "dist"
    out.mkdir()
    releases = write(tmp_path / "releases.txt", "느린나이테-20261004-v101")
    monkeypatch.setattr(make_dist, "OUT_DIR", out)
    monkeypatch.setattr(make_dist, "RELEASES", releases)
    monkeypatch.setattr(make_dist, "ROOT", tmp_path)
    monkeypatch.setattr(make_dist, "date", type("D", (), {"today": staticmethod(lambda: date(2026, 10, 4))}))
    called = []
    monkeypatch.setattr(make_dist, "export_tree", lambda *a: called.append("export"))
    monkeypatch.setattr(sys, "argv", ["make_dist.py", "--version", "101"])
    assert make_dist.main() == 1
    assert "이미 쓴 이름" in capsys.readouterr().out
    assert called == [] and list(out.iterdir()) == []


def test_the_repository_record_starts_empty_for_home(make_dist, tmp_path):
    """가정용은 배포 기록을 비우고 시작했다(가정용 TODO 1) — 빈 dist/ 에서 첫 판은 v101 (가정용 TODO 3).

    번호를 101 부터 매기는 까닭: 이름 꼴은 기업용과 같아야(집에 깔린 기업용 판이 알아본다) 하지만 같은 날 기업용 판(v1 ~ 몇)과
    이름이 겹치면 안 되고, 같은 날짜라도 가정용 판이 늘 새 판이어야 한다."""
    empty = tmp_path / "dist"
    empty.mkdir()
    assert make_dist.next_version("20261207", empty, tmp_path / "없는-기록.txt") == 101


def test_a_version_below_the_home_range_is_refused(make_dist, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(make_dist, "OUT_DIR", tmp_path)
    monkeypatch.setattr(make_dist, "RELEASES", tmp_path / "releases.txt")
    monkeypatch.setattr(sys, "argv", ["make_dist.py", "--version", "3"])
    assert make_dist.main() == 1
    assert "101 이상" in capsys.readouterr().out


def test_build_info_says_home_branch(make_dist, tmp_path, monkeypatch):
    """배포본-정보.txt 에 `갈래  가정용` — 가정용 업데이트는 이 줄이 있는 배포본만 받는다."""
    monkeypatch.setattr(make_dist, "git", lambda *a: "abc")
    make_dist.write_build_info(tmp_path, "느린나이테-20261207-v101", "3.14", "win_amd64", 0)
    text = (tmp_path / "배포본-정보.txt").read_text(encoding="utf-8")
    assert "배포본 이름  느린나이테-20261207-v101" in text
    from app import updater
    assert updater.branch_of(text) == "가정용"


def test_numbers_continue_across_the_rename(make_dist, tmp_path):
    """이름을 느린가족으로 바꿔도 판 번호는 이어진다 — 옛 이름의 기록도 센다 (가정용 TODO 4)."""
    out = tmp_path / "dist"
    out.mkdir()
    releases = write(tmp_path / "releases.txt", "느린나이테-20261207-v101", "느린나이테-20261207-v102")
    assert make_dist.next_version("20261207", out, releases) == 103
    assert make_dist.NAME == "느린가족" and make_dist.OLD_NAME == "느린나이테"


def test_numbers_continue_across_days(make_dist, tmp_path):
    """가정용 TODO 10 — 어제 v103 이면 오늘 첫 판은 v104(예전처럼 날마다 101 부터 다시 세지 않는다)."""
    out = tmp_path / "dist"
    out.mkdir()
    releases = write(tmp_path / "releases.txt", "느린나이테-20261207-v101", "느린나이테-20261207-v102", "느린가족-20261207-v103")
    assert make_dist.next_version("20261208", out, releases) == 104
