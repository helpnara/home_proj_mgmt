"""면담 · 팀원역량 기록 · 승계 계획도 "연 뒤 먼저 고쳤나" 를 본다 (TODO 348)."""
from __future__ import annotations

import time

from tests.test_contributions import team  # noqa: F401


def test_meeting_and_activity_stale_save_is_refused(client):
    meeting_id = client.post("/api/meetings", json={"person": "김현우", "date": "2026-09-10", "kind": "정기", "summary": "처음"}).json()["id"]
    opened = client.get("/api/meetings", params={"person": "김현우"}).json()["items"][0]["updated_at"]
    time.sleep(1.1)
    assert client.patch(f"/api/meetings/{meeting_id}", json={"summary": "다른 창", "base_updated_at": opened}).status_code == 200
    late = client.patch(f"/api/meetings/{meeting_id}", json={"summary": "옛 창", "base_updated_at": opened})
    assert late.status_code == 409 and "먼저 고쳤습니다" in late.json()["detail"]
    # 시각을 안 보내면(옛 화면) 예전처럼
    assert client.patch(f"/api/meetings/{meeting_id}", json={"summary": "그냥"}).status_code == 200

    created = client.post("/api/activities", json={"person": "김현우", "title": "교육", "kind": "education", "date": "2026-09-01"}).json()
    activity_id = created["ids"][0] if "ids" in created else created["id"]
    item = next(row for row in client.get("/api/activities", params={"person": "김현우"}).json() if row["id"] == activity_id)
    time.sleep(1.1)
    assert client.patch(f"/api/activities/{activity_id}", json={"place": "대전", "base_updated_at": item["updated_at"]}).status_code == 200
    assert client.patch(f"/api/activities/{activity_id}", json={"place": "서울", "base_updated_at": item["updated_at"]}).status_code == 409


def test_succession_plan_stale_save_is_refused(team):  # noqa: F811
    owner = team["owner"]
    plan = owner.post("/api/team-skills/succession", json={"kind": "역량", "name": "데이터 분석", "holders": ["가팀원"],
                                                         "learner": "나팀원", "way": "짝", "due": "2027-03-31"}).json()
    listed = next(p for p in owner.get("/api/team-skills/succession").json()["plans"] if p["id"] == plan["id"])
    assert owner.patch(f"/api/team-skills/succession/{plan['id']}", json={"note": "다른 창", "base_rev": listed["rev"]}).status_code == 200
    late = owner.patch(f"/api/team-skills/succession/{plan['id']}", json={"note": "옛 창", "base_rev": listed["rev"]})
    assert late.status_code == 409


def test_renamed_record_keeps_its_id_so_the_other_window_gets_409(client):
    """350 — 제목 · 날짜를 바꿔 파일 이름이 바뀌어도 번호는 그대로 — 다른 창은 "찾을 수 없습니다"(404)가 아니라 409."""
    created = client.post("/api/activities", json={"person": "김현우", "title": "교육", "kind": "education", "date": "2026-09-01"}).json()
    activity_id = created["ids"][0] if "ids" in created else created["id"]
    item = next(row for row in client.get("/api/activities", params={"person": "김현우"}).json() if row["id"] == activity_id)
    time.sleep(1.1)
    first = client.patch(f"/api/activities/{activity_id}", json={"title": "교육 이름 바꿈", "base_updated_at": item["updated_at"]})
    assert first.status_code == 200
    assert any(row["id"] == activity_id for row in client.get("/api/activities", params={"person": "김현우"}).json())
    late = client.patch(f"/api/activities/{activity_id}", json={"title": "옛 창", "base_updated_at": item["updated_at"]})
    assert late.status_code == 409

    meeting_id = client.post("/api/meetings", json={"person": "김현우", "date": "2026-09-10", "kind": "정기", "summary": "처음"}).json()["id"]
    opened = client.get("/api/meetings", params={"person": "김현우"}).json()["items"][0]["updated_at"]
    time.sleep(1.1)
    assert client.patch(f"/api/meetings/{meeting_id}", json={"date": "2026-09-11", "base_updated_at": opened}).status_code == 200
    assert client.patch(f"/api/meetings/{meeting_id}", json={"summary": "옛 창", "base_updated_at": opened}).status_code == 409

