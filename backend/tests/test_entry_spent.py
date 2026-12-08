"""가정용 TODO 13 — 진행일지 쓴 돈 · 과제 쓴 돈 = 일지 합 · 예산 대비 · 80% 알림 · 정리 초안 한 줄."""
from __future__ import annotations


def _project(client, **extra):
    data = {"title": "욕실 수리", "start_date": "2026-01-05", "due_date": "2026-12-20", "effect_expected": 100, **extra}
    return client.post("/api/projects", json=data).json()


def _entry(client, pid, **extra):
    r = client.post(f"/api/projects/{pid}/entries", json={"date": "2026-02-01", "title": "견적", **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()


def test_spent_sums_into_project_and_keeps_manual_value(client):
    pid = _project(client, effect_verified=10)["id"]
    first = _entry(client, pid, spent=30)
    assert first["spent"] == 30
    _entry(client, pid, title="환급", spent="-5")          # 들어온 돈은 빼기
    project = client.get(f"/api/projects/{pid}").json()
    assert project["effect_verified"] == 25 and project["spent_entries"] == 2
    assert project["effect_verified_file"] == 10           # 손으로 적은 값은 파일에 그대로

    # 과제 정보에서 쓴 돈을 보내도 합이 이긴다(파일에 합을 적지 않는다)
    assert client.patch(f"/api/projects/{pid}", json={"effect_verified": 999, "title": "욕실 수리 2"}).status_code == 200
    project = client.get(f"/api/projects/{pid}").json()
    assert project["effect_verified"] == 25 and project["effect_verified_file"] == 10

    # 일지 쓴 돈을 모두 지우면 손으로 적은 값으로 돌아간다
    for entry in client.get(f"/api/projects/{pid}/entries").json():
        r = client.patch(f"/api/entries/{entry['id']}", json={"spent": ""})
        assert r.status_code == 200, r.text
    project = client.get(f"/api/projects/{pid}").json()
    assert project["effect_verified"] == 10 and project["spent_entries"] == 0


def test_spent_rejects_text_and_huge(client):
    pid = _project(client)["id"]
    r = client.post(f"/api/projects/{pid}/entries", json={"date": "2026-02-01", "title": "a", "spent": "많이"})
    assert r.status_code == 400 and "쓴 돈" in r.text
    r = client.post(f"/api/projects/{pid}/entries", json={"date": "2026-02-01", "title": "a", "spent": 1e12})
    assert r.status_code == 400


def test_budget_alert_over_80_percent(client):
    pid = _project(client, status="in_progress")["id"]
    _entry(client, pid, spent=85)
    alerts = client.get("/api/home").json()["this_week"]["budget_alerts"]
    assert alerts["total"] == 1 and alerts["items"][0]["percent"] == 85


def test_draft_has_spent_line(client):
    pid = _project(client, status="in_progress")["id"]
    _entry(client, pid, spent=20)
    _entry(client, pid, title="부품", spent=12.5)
    r = client.post(f"/api/projects/{pid}/reports/draft", json={"report_date": "2026-02-10"})
    assert r.status_code == 201, r.text
    body = client.get(f"/api/reports/{r.json()['id']}").json()["body"]
    assert "이번 기간 쓴 돈 32.5만원" in body and "예산 100만원의 32%" in body
