"""가정용 TODO 18 — 처음 예산(예산을 처음 바꿀 때 남긴다) · 홈의 달별 쓴 돈."""
from __future__ import annotations


def _project(client, **extra):
    data = {"title": "욕실 수리", "start_date": "2026-01-05", "due_date": "2026-12-20", "effect_expected": 100, **extra}
    response = client.post("/api/projects", json=data)
    assert response.status_code in (200, 201), response.text
    return response.json()


def _entry(client, pid, date, spent, title="견적"):
    response = client.post(f"/api/projects/{pid}/entries", json={"date": date, "title": title, "spent": spent})
    assert response.status_code in (200, 201), response.text


def test_first_budget_is_kept_on_first_change_only(client, vault_dir):
    pid = _project(client)["id"]
    assert client.get(f"/api/projects/{pid}").json()["effect_expected_original"] is None
    assert client.patch(f"/api/projects/{pid}", json={"effect_expected": 150}).status_code == 200
    project = client.get(f"/api/projects/{pid}").json()
    assert project["effect_expected"] == 150 and project["effect_expected_original"] == 100
    # 두 번째 바꿈에도 처음 값은 그대로
    assert client.patch(f"/api/projects/{pid}", json={"effect_expected": 180}).status_code == 200
    assert client.get(f"/api/projects/{pid}").json()["effect_expected_original"] == 100
    # 화면에서 보내도 손댈 수 없다
    assert client.patch(f"/api/projects/{pid}", json={"effect_expected_original": 1, "title": "욕실 수리 2"}).status_code in (200, 422)
    assert client.get(f"/api/projects/{pid}").json()["effect_expected_original"] == 100
    assert "effect_expected_original: 100" in "".join(p.read_text(encoding="utf-8") for p in (vault_dir / "projects").rglob("index.md"))


def test_no_first_budget_when_budget_was_empty(client):
    pid = _project(client, effect_expected=None)["id"]
    assert client.patch(f"/api/projects/{pid}", json={"effect_expected": 50}).status_code == 200
    assert client.get(f"/api/projects/{pid}").json()["effect_expected_original"] is None


def test_spent_by_month_counts_entry_spent_by_month(client):
    pid = _project(client)["id"]
    _entry(client, pid, "2026-02-01", 30)
    _entry(client, pid, "2026-02-20", 10, "부품")
    _entry(client, pid, "2026-03-03", -5, "환급")
    table = client.get("/api/home", params={"year": "2026"}).json()["spent_by_month"]
    assert len(table["months"]) == 12
    feb = next(item for item in table["months"] if item["month"] == "2026-02")
    mar = next(item for item in table["months"] if item["month"] == "2026-03")
    assert feb["spent"] == 40 and feb["entries"] == 2 and feb["income"] == 0
    assert mar["income"] == 5 and mar["spent"] == 0
    assert table["total"] == 40 and table["income"] == 5
    assert sum(feb["by_type"].values()) == 40 and sum(mar["by_cost"].values()) == -5


def test_spent_by_month_skips_no_effect_projects(client):
    pid = _project(client, no_effect=True)["id"]
    _entry(client, pid, "2026-02-01", 30)
    table = client.get("/api/home", params={"year": "2026"}).json()["spent_by_month"]
    assert table["total"] == 0
