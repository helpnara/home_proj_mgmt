"""366 (D10) — 연말 팀 성과 정리."""
from __future__ import annotations


def test_team_summary_lists_done_projects_and_members(client):
    client.put("/api/people", json={"people": [{"name": "가팀원"}]})
    made = client.post("/api/projects", json={"title": "끝낸 과제", "status": "in_progress", "owners": ["가팀원"],
                                               "start_date": "2026-01-05", "effect_expected": 1.5}).json()
    assert client.patch(f"/api/projects/{made['id']}", json={"status": "done", "completed_at": "2026-06-30",
                                                             "effect_verified": 1.2}).status_code == 200
    body = client.get("/api/team-summary", params={"year": "2026"}).json()
    text = body["markdown"]
    assert text.startswith("# 2026년 팀 성과 정리")
    assert "## 마친 과제" in text and made["id"] in text and "1.5 → 1.2" in text
    assert "| 가팀원 |" in text
    assert client.get("/api/team-summary", params={"year": "20x6"}).status_code == 422
