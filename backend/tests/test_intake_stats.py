"""361 (D5) — 접수 통계."""
from __future__ import annotations


def test_stats_count_years_teams_and_reasons(client):
    a = client.post("/api/intakes", json={"title": "가", "leader_team": "생산팀", "received_on": "2026-03-02"}).json()
    client.post("/api/intakes", json={"title": "나", "leader_team": "생산팀", "received_on": "2026-04-01"})
    client.post("/api/intakes", json={"title": "다", "leader_team": "품질팀", "received_on": "2025-12-01"})
    assert client.post(f"/api/intakes/{a['id']}/status",
                       json={"status": "rejected", "note": "효과가 작다", "decided_on": "2026-03-12"}).status_code == 200
    body = client.get("/api/intakes/stats").json()
    y2026 = next(y for y in body["years"] if y["year"] == "2026")
    assert y2026["received"] == 2 and y2026["decided"] == 1
    assert y2026["avg_days"] is not None and y2026["avg_days"] >= 0
    team = next(t for t in body["teams"] if t["team"] == "생산팀")
    assert team["total"] == 2 and team["rejected"] == 1 and team["pool"] == 1
    assert body["reasons"][0]["note"] == "효과가 작다" and body["reasons"][0]["label"] == "반려"
