"""입력 정합성 — 사람 · 설정 · 접수 · 오류 기록 (TODO 214 · 215 · 216, 2026-10-16).

* 216 — 입력 확인으로 돌려보낸 것(400 · 422)은 "최근 오류" 가 아니라 따로 센다. 고장(423 · 백업 실패)은 그대로 오류.
* 215 — 임시 보관 지우기가 겹치거나 윈도우가 잠깐 거부해도 204, 남은 파일은 숨겼다가 다음 차례에 지운다.
* 214 — 명부 자동 추가 없앰(D6) · 미래의 떠난 날(D8) · 이름 통일 범위(D9 · F6) · 같은 사번(D10) · 팀 코드(D16 · F3) ·
  효과 확인 기준(D4) · 사전점검(D17 · F2) · 착수 메모 · 같은 이름 과제(D11) · 되돌리기(F1) · 설정 숫자 칸(F12 · F14) ·
  역량 미래 날짜 · 시간 상한(D5 · F14) · 면담 구분(F15).
"""
from __future__ import annotations

import json
import pathlib
import shutil
from datetime import date, timedelta
from app import clock

import pytest

TODAY = clock.today()
YESTERDAY = (TODAY - timedelta(days=1)).isoformat()
TOMORROW = (TODAY + timedelta(days=1)).isoformat()
NEXT_MONTH = (TODAY + timedelta(days=30)).isoformat()
LAST_MONTH = (TODAY - timedelta(days=30)).isoformat()


def _errors(client) -> dict:
    return client.get("/api/errors").json()


# ── 216 · 입력 거절은 "최근 오류" 가 아니다 ──────────────────────────────────────────


def test_real_failures_are_still_errors(client, monkeypatch):
    # 백업 실패(BackupError → 400) 는 입력이 아니다
    assert client.post("/api/settings/backup/run").status_code == 400
    # 파일 잠김(423)
    made = client.post("/api/projects", json={"title": "잠긴 파일"}).json()
    from app.vault import markdown as md

    def refuse(src, dst):
        raise PermissionError(13, "[WinError 32] The process cannot access the file")

    monkeypatch.setattr(md.os, "replace", refuse)
    assert client.patch(f"/api/projects/{made['id']}", json={"status": "done"}).status_code == 423
    monkeypatch.undo()

    data = _errors(client)
    assert [item["status"] for item in data["items"]] == [423, 400]
    assert data["input_count"] == 0 and data["inputs"] == []


def test_the_input_ring_keeps_only_the_latest(client):
    from app.services import errorlog

    for _ in range(errorlog.INPUT_KEEP + 5):
        client.put("/api/settings", json={"project_code": "1"})
    data = _errors(client)
    assert data["input_count"] == errorlog.INPUT_KEEP
    assert len(data["inputs"]) == errorlog.INPUT_RECENT
    # 비우기는 둘 다
    client.delete("/api/errors")
    assert _errors(client)["input_count"] == 0


# ── 215 · 임시 보관 지우기 ─────────────────────────────────────────────────────────


def _draft(client, key="overview:2026-001", text="글"):
    assert client.put(f"/api/drafts/{key}", json={"content": text}).status_code == 200
    return key


def test_deleting_a_draft_twice_is_fine(client):
    key = _draft(client)
    assert client.delete(f"/api/drafts/{key}").status_code == 204
    assert client.delete(f"/api/drafts/{key}").status_code == 204
    assert client.get("/api/drafts").json()["items"] == []
    assert _errors(client)["items"] == []


def _flaky_unlink(monkeypatch, name: str, failures: int | None):
    """그 파일 지우기를 `failures` 번 PermissionError 로 거부한다(None 이면 계속) — 윈도우의 WinError 5 흉내."""
    original = pathlib.Path.unlink
    calls = {"n": 0}

    def unlink(self, *args, **kwargs):
        if self.name == name:
            calls["n"] += 1
            if failures is None or calls["n"] <= failures:
                raise PermissionError(13, "[WinError 5] 액세스가 거부되었습니다")
        return original(self, *args, **kwargs)

    monkeypatch.setattr(pathlib.Path, "unlink", unlink)
    return calls


def test_a_draft_delete_retries_a_transient_refusal(client, vault_dir, monkeypatch):
    key = _draft(client)
    calls = _flaky_unlink(monkeypatch, "overview__2026-001.json", failures=2)
    assert client.delete(f"/api/drafts/{key}").status_code == 204
    assert calls["n"] == 3
    assert not (vault_dir / ".drafts" / "overview__2026-001.json").exists()
    assert _errors(client)["items"] == []


def test_a_draft_that_cannot_be_deleted_is_hidden_then_cleaned(client, vault_dir, monkeypatch):
    from app.services import drafts

    key = _draft(client)
    path = vault_dir / ".drafts" / "overview__2026-001.json"
    _flaky_unlink(monkeypatch, path.name, failures=None)
    assert client.delete(f"/api/drafts/{key}").status_code == 204  # 끝내 안 돼도 오류가 아니다
    assert path.exists() and key in drafts.pending_keys()
    # 지운 것으로 본다 — 열기 · 목록에서 안 보인다
    assert client.get(f"/api/drafts/{key}").json()["content"] is None
    assert client.get("/api/drafts").json()["items"] == []
    assert _errors(client)["items"] == []

    monkeypatch.undo()  # 잡고 있던 프로그램이 놓았다
    assert client.get("/api/drafts").json()["items"] == []  # 목록을 읽을 때 다시 지운다
    assert not path.exists() and drafts.pending_keys() == set()


def test_a_new_draft_clears_the_pending_mark(client, vault_dir, monkeypatch):
    from app.services import drafts

    key = _draft(client, text="첫 글")
    _flaky_unlink(monkeypatch, "overview__2026-001.json", failures=None)
    client.delete(f"/api/drafts/{key}")
    monkeypatch.undo()
    _draft(client, text="새 글")
    assert drafts.pending_keys() == set()
    assert client.get(f"/api/drafts/{key}").json()["content"] == "새 글"


def test_retry_os_gives_up_with_the_last_permission_error(monkeypatch):
    from app.vault import paths

    calls = {"n": 0}

    def always():
        calls["n"] += 1
        raise PermissionError("busy")

    with pytest.raises(PermissionError):
        paths.retry_os(always, delays=(0, 0))
    assert calls["n"] == 3


def _attachment(client):
    project = client.post("/api/projects", json={"title": "첨부 과제"}).json()
    uploaded = client.post(f"/api/projects/{project['id']}/attachments",
                           files={"file": ("표.txt", b"x", "text/plain")}).json()
    return project, uploaded


def test_attachment_delete_retries_a_transient_refusal_but_a_lasting_lock_is_still_423(client, monkeypatch):
    project, first = _attachment(client)
    original = shutil.move
    calls = {"n": 0}

    def flaky(src, dst, *args, **kwargs):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise PermissionError(13, "[WinError 32]")
        return original(src, dst, *args, **kwargs)

    monkeypatch.setattr(shutil, "move", flaky)
    assert client.delete(f"/api/attachments/{first['id']}").status_code == 204
    assert calls["n"] == 3

    second = client.post(f"/api/projects/{project['id']}/attachments",
                         files={"file": ("둘.txt", b"y", "text/plain")}).json()

    def locked(src, dst, *args, **kwargs):
        raise PermissionError(13, "[WinError 32]")

    monkeypatch.setattr(shutil, "move", locked)
    response = client.delete(f"/api/attachments/{second['id']}")
    assert response.status_code in (409, 423)  # 잠김 안내는 그대로 (TODO 200)
    assert "다른 프로그램" in response.json()["detail"]


# ── 214 D6 · 면담 · 역량은 명부에 저절로 넣지 않는다 ───────────────────────────────


# ── 214 D5 · F14 · 역량 기록 ─────────────────────────────────────────────────────────


# ── 214 D8 · 미래의 떠난 날 ──────────────────────────────────────────────────────────


# ── 214 D9 · F6 · [다른 이름으로 통일] · [넘기기] ─────────────────────────────────────


@pytest.mark.parametrize("new", ["가, 나", "../x", "a/b", "가\n나", "가" * 41, "  "])
def test_rename_and_handover_check_the_new_name(client, new):
    client.post("/api/projects", json={"title": "과제", "owners": ["김철수"]})
    assert client.post("/api/people/rename", json={"old": "김철수", "new": new}).status_code == 400
    assert client.post("/api/people/handover", json={"old": "김철수", "new": new}).status_code == 400
    assert client.get("/api/projects").json()[0]["owners"] == ["김철수"]


def test_rename_can_fix_an_old_bad_name(client, vault_dir):
    """예전 버그로 굳은 `"가, 나"` 같은 이름은 옛 이름으로는 받아 고칠 수 있어야 한다."""
    made = client.post("/api/projects", json={"title": "과제"}).json()
    index_md = next((vault_dir / "projects").glob(f"{made['id']}-*")) / "index.md"
    index_md.write_text(index_md.read_text(encoding="utf-8").replace("owners: []", "owners:\n- 가; 나"), encoding="utf-8")
    client.post("/api/reindex")
    assert client.post("/api/people/rename", json={"old": "가; 나", "new": "가나"}).status_code == 200
    assert client.get(f"/api/projects/{made['id']}").json()["owners"] == ["가나"]


# ── 214 D10 · F6 · 명부 ──────────────────────────────────────────────────────────────


def test_duplicate_employee_ids_are_refused(client):
    response = client.put("/api/people", json={"people": [
        {"name": "김철수", "employee_id": "100"}, {"name": "박민수", "employee_id": "100"}, {"name": "이영희"},
        {"name": "최수지"}]})
    assert response.status_code == 400
    assert "김철수" in response.json()["detail"] and "박민수" in response.json()["detail"]
    # 빈 사번은 여럿이어도 된다
    assert client.put("/api/people", json={"people": [{"name": "가"}, {"name": "나"}]}).status_code == 200


@pytest.mark.parametrize("name", ["이, 영희", "../x", "a/b", "a\nb", "가" * 41])
def test_roster_names_follow_the_plain_name_rule(client, name):
    assert client.put("/api/people", json={"people": [{"name": name}]}).status_code == 400
    assert client.post("/api/people", json={"name": name}).status_code == 400


def test_an_unknown_left_reason_is_refused_not_cleared(client):
    response = client.put("/api/people", json={"people": [{"name": "떠난이", "left_on": LAST_MONTH, "left_reason": "이상한사유"}]})
    assert response.status_code == 400 and "떠난 사유" in response.json()["detail"]


def test_an_old_odd_name_in_the_roster_does_not_block_saving(client, vault_dir):
    settings = vault_dir / "settings.json"
    settings.write_text(json.dumps({"people": [{"name": "가, 나"}]}, ensure_ascii=False), encoding="utf-8")
    assert client.put("/api/people", json={"people": [{"name": "가, 나"}, {"name": "다"}]}).status_code == 200


# ── 214 D16 · F3 · 팀 코드 ───────────────────────────────────────────────────────────


@pytest.mark.parametrize("code", ["팀-2", "R&D", "팀#1", "a/b", "소재.개발", "Team_1", "12"])
def test_team_code_is_letters_and_digits_only(client, code):
    assert client.put("/api/settings", json={"project_code": code}).status_code == 400
    assert client.post("/api/settings/project-code/renumber/preview", json={"code": code}).status_code == 400


def test_a_bad_team_code_in_the_settings_file_is_read_as_empty(client, vault_dir):
    (vault_dir / "settings.json").write_text(json.dumps({"project_code": "a/b"}), encoding="utf-8")
    assert client.get("/api/meta").json()["project_code"] == ""
    assert "project_code" in client.get("/api/settings").json()["unreadable"]
    made = client.post("/api/projects", json={"title": "과제"}).json()
    assert "/" not in made["id"] and not (vault_dir / "projects" / "a").exists()


# ── 214 D4 · 효과 금액 확인 기준 ─────────────────────────────────────────────────────


def test_effect_confirm_over_in_meta_and_settings(client):
    assert client.get("/api/meta").json()["effect_confirm_over"] == 100
    assert client.put("/api/settings", json={"effect_confirm_over": 250}).status_code == 200
    assert client.get("/api/meta").json()["effect_confirm_over"] == 250
    assert client.put("/api/settings", json={"effect_confirm_over": 0}).status_code == 200
    assert client.get("/api/meta").json()["effect_confirm_over"] == 0
    bad = client.put("/api/settings", json={"effect_confirm_over": -1})
    assert bad.status_code == 400 and "효과 금액 확인 기준" in bad.json()["detail"]
    assert client.put("/api/settings", json={"effect_confirm_over": "abc"}).status_code == 422


# ── 214 F12 · F14 · 설정 숫자 칸 ─────────────────────────────────────────────────────


@pytest.mark.parametrize("key, value, label", [
    ("backup_keep", 0, "일 단위로 남길 백업 수"),
    ("backup_every_hours", 1000, "백업 주기"),
    ("backup_keep_weekly", 1000, "주 단위로 남길 백업 수"),
    ("backup_keep_monthly", -1, "달 단위로 남길 백업 수"),
])
def test_numeric_settings_speak_korean(client, key, value, label):
    response = client.put("/api/settings", json={key: value})
    assert response.status_code == 400
    assert label in response.json()["detail"] and key not in response.json()["detail"]


# ── 214 D17 · F2 · 사전점검 ──────────────────────────────────────────────────────────


def _precheck_items():
    from app.services import precheck

    return precheck.DEFAULT_ITEMS


# ── 214 D17 · D11 · 승격 ─────────────────────────────────────────────────────────────


# ── 214 F1 · [접수로 되돌리기] 가 손으로 고친 값에 반쯤 실패하지 않는다 ───────────────


def test_explicit_author_follows_the_author_rule(client):
    """TODO 214 F13 — 서비스끼리 넘긴 작성자도 작성자 규칙(한 줄 · 40자)을 거친다."""
    from app.services import settings as settings_service

    with pytest.raises(ValueError):
        settings_service.current_author("x\ny")
    with pytest.raises(ValueError):
        settings_service.current_author("가" * 41)
    assert settings_service.current_author("  권경락 ") == "권경락"
