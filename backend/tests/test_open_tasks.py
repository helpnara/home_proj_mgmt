"""일지 속 남은 할 일 모아 보기 (TODO 345)."""
from __future__ import annotations

from app.services.open_tasks import tasks_in


def test_tasks_in_reads_open_boxes_only():
    text = "## 할 일\n- [ ] 시료 준비\n- [x] 끝낸 일\n  1. [ ] 들여쓴 번호 할 일\n```\n- [ ] 코드 속\n```\n* [ ] 별표"
    assert tasks_in(text) == [(1, "시료 준비"), (3, "들여쓴 번호 할 일"), (7, "별표")]


def test_project_home_and_my_work_counts(client):
    p = client.post("/api/projects", json={"title": "할 일 과제", "status": "in_progress", "body": "- [ ] 개요 할 일"}).json()
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-10-01", "title": "첫 일지", "body": "- [ ] 측정\n- [x] 준비"})
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-10-10", "title": "둘째", "body": "- [ ] 정리"})
    items = client.get(f"/api/projects/{p['id']}/tasks").json()["items"]
    assert [item["text"] for item in items] == ["개요 할 일", "정리", "측정"]
    assert items[0]["source"] == "overview" and items[1]["entry_title"] == "둘째"
    box = client.get("/api/home").json()["this_week"]["open_tasks"]
    assert box["total"] == 3 and box["projects"] == 1
    # 끝난 과제의 할 일은 세지 않는다
    client.patch(f"/api/projects/{p['id']}", json={"status": "done"})
    assert client.get("/api/home").json()["this_week"]["open_tasks"]["total"] == 0
