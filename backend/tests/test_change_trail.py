"""마감일 · 기대효과를 바꾼 흔적(346) · 보류 사유와 재검토일(347)."""
from __future__ import annotations


def _entries(client, pid):
    return client.get(f"/api/projects/{pid}/entries").json()


def test_due_and_effect_changes_leave_a_line_and_keep_the_first_due(client):
    p = client.post("/api/projects", json={"title": "미뤄진 과제", "status": "in_progress",
                                           "start_date": "2026-01-05", "due_date": "2026-06-30", "effect_expected": 1.5}).json()
    client.patch(f"/api/projects/{p['id']}", json={"due_date": "2026-09-30", "change_reason": "설비 납기 지연"})
    client.patch(f"/api/projects/{p['id']}", json={"due_date": "2026-12-31"})
    client.patch(f"/api/projects/{p['id']}", json={"effect_expected": 2.0})
    titles = [e["title"] for e in _entries(client, p["id"])]
    assert "(마감) 2026-06-30 → 2026-09-30" in titles and "(마감) 2026-09-30 → 2026-12-31" in titles
    assert "(기대효과) 1.5 억원/년 → 2 억원/년" in titles
    moved = next(e for e in _entries(client, p["id"]) if e["title"] == "(마감) 2026-06-30 → 2026-09-30")
    assert "설비 납기 지연" in moved["body"]
    project = client.get(f"/api/projects/{p['id']}").json()
    assert project["due_date_original"] == "2026-06-30" and project["due_date"] == "2026-12-31"
    # 화면이 보낸 처음 마감일은 받지 않는다
    client.patch(f"/api/projects/{p['id']}", json={"due_date_original": "2000-01-01"})
    assert client.get(f"/api/projects/{p['id']}").json()["due_date_original"] == "2026-06-30"


def test_hold_reason_and_review_date(client):
    p = client.post("/api/projects", json={"title": "보류 과제", "status": "in_progress"}).json()
    client.patch(f"/api/projects/{p['id']}", json={"status": "on_hold", "hold_reason": "예산 재편성 대기", "review_on": "2026-10-01"})
    project = client.get(f"/api/projects/{p['id']}").json()
    assert project["hold_reason"] == "예산 재편성 대기" and project["review_on"] == "2026-10-01"
    line = next(e for e in _entries(client, p["id"]) if e["title"].startswith("(상태)"))
    assert "예산 재편성 대기" in line["body"] and "2026-10-01" in line["body"]
    # 홈 — 재검토일 지난 보류(시험의 오늘은 2026-10-20)
    review = client.get("/api/home").json()["this_week"]["hold_review"]
    assert [item["id"] for item in review["items"]] == [p["id"]] and review["total"] == 1
    # 보류를 벗어나면 재검토일은 지운다(사유는 남김)
    client.patch(f"/api/projects/{p['id']}", json={"status": "in_progress"})
    project = client.get(f"/api/projects/{p['id']}").json()
    assert project["review_on"] is None and project["hold_reason"] == "예산 재편성 대기"
    assert client.get("/api/home").json()["this_week"]["hold_review"]["total"] == 0


def test_on_time_rate_uses_the_first_due_date(client):
    """346 — 기한 준수율은 처음 마감일로 센다(미룬 마감까지 끝냈어도 처음 마감을 넘겼으면 늦은 것)."""
    a = client.post("/api/projects", json={"title": "제때", "status": "in_progress", "start_date": "2026-01-05", "due_date": "2026-05-31"}).json()
    b = client.post("/api/projects", json={"title": "미뤄서 끝냄", "status": "in_progress", "start_date": "2026-01-05", "due_date": "2026-03-31"}).json()
    client.patch(f"/api/projects/{a['id']}", json={"status": "done", "completed_at": "2026-05-20"})
    client.patch(f"/api/projects/{b['id']}", json={"due_date": "2026-08-31"})
    client.patch(f"/api/projects/{b['id']}", json={"status": "done", "completed_at": "2026-08-15"})
    on_time = client.get("/api/home", params={"year": "2026"}).json()["team"]["on_time"]
    assert on_time == {"done_with_due": 2, "on_time": 1, "moved": 1}
