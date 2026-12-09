"""369 — 보고 기준 주기를 설정에서 고친다. 홈 "오래 보고되지 않은 과제" 와 보고대상이 따른다."""
from __future__ import annotations


def test_cycle_is_a_setting_and_drives_home_stale(client):
    assert client.get("/api/meta").json()["report_cycle_days"] == 30   # 가정용 TODO 21 — 한 달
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


def test_old_default_7_becomes_a_month_until_chosen(client, vault_dir):
    """가정용 TODO 21 — 기업용 판이 적어 둔 7(손대지 않은 값)은 30일로, 사람이 7 을 저장하면 7."""
    import json
    path = vault_dir / "settings.json"
    stored = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    stored["report_cycle_days"] = 7
    stored.pop("report_cycle_set", None)
    path.write_text(json.dumps(stored, ensure_ascii=False), encoding="utf-8")
    assert client.get("/api/meta").json()["report_cycle_days"] == 30
    assert client.put("/api/settings", json={"report_cycle_days": 7}).status_code == 200
    assert client.get("/api/meta").json()["report_cycle_days"] == 7
    # 다른 설정을 저장해도 직접 정한 7 은 그대로
    assert client.put("/api/settings", json={"attach_max_mb": 300}).status_code == 200
    assert client.get("/api/meta").json()["report_cycle_days"] == 7

