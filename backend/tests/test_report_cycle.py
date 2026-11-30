"""369 — 보고 기준 주기를 설정에서 고친다. 홈 "오래 보고되지 않은 과제" 와 보고대상이 따른다."""
from __future__ import annotations


def test_cycle_is_a_setting_and_drives_home_stale(client):
    assert client.get("/api/meta").json()["report_cycle_days"] == 7
    made = client.post("/api/projects", json={"title": "주기 시험", "status": "in_progress", "start_date": "2026-01-01"}).json()
    stale_ids = lambda: [i["id"] for i in client.get("/api/home").json()["this_week"]["stale"]]  # noqa: E731
    assert made["id"] in stale_ids()           # 시작한 지 오래 — 7일을 넘겼다
    assert client.put("/api/settings", json={"report_cycle_days": 3650 // 10}).status_code == 200
    assert client.get("/api/meta").json()["report_cycle_days"] == 365
    assert client.get("/api/report-candidates").json()["cycle_days"] == 365
    days = next(i for i in client.get("/api/report-candidates").json()["items"] if i["id"] == made["id"])["days_since_report"]
    assert (made["id"] in stale_ids()) == (days > 365)
    assert client.put("/api/settings", json={"report_cycle_days": 0}).status_code == 400
    assert client.put("/api/settings", json={"report_cycle_days": 366}).status_code == 400
