"""375 — 접속 현황: 기록 칸 · 막힌 요청 기록 · 집계 · 보안 규칙 · 관리자만."""
from __future__ import annotations

import json
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.config import get_settings


def _write(day: date, rows: list[dict]) -> None:
    logs = get_settings().logs_dir
    logs.mkdir(parents=True, exist_ok=True)
    with (logs / f"access-{day.isoformat()}.jsonl").open("a", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def test_stats_counts_people_screens_and_security(client):
    today = date.today()
    t = today.isoformat()
    _write(today, [
        {"at": f"{t}T09:00:01", "ip": "10.0.0.21", "name": "가팀원", "role": "member", "method": "GET", "path": "/api/home", "status": 200, "ms": 40},
        {"at": f"{t}T09:00:02", "ip": "10.0.0.21", "name": "가팀원", "role": "member", "method": "GET", "path": "/api/projects/2026-001", "status": 200, "ms": 60},
        {"at": f"{t}T09:00:03", "ip": "10.0.0.21", "name": "가팀원", "role": "member", "method": "POST", "path": "/api/presence/beat", "status": 200, "ms": 2},
        {"at": f"{t}T09:01:00", "ip": "10.0.0.21", "name": "가팀원", "role": "member", "method": "PATCH", "path": "/api/entries/3", "status": 200, "ms": 70},
        {"at": f"{t}T23:10:00", "ip": "10.0.0.52", "role": "viewer", "method": "POST", "path": "/api/projects", "status": 403, "blocked": "readonly", "ms": 3},
        {"at": f"{t}T10:00:00", "ip": "10.0.0.99", "role": "viewer", "method": "POST", "path": "/api/entries/1", "status": 403, "blocked": "origin", "ms": 1},
    ])
    body = client.get("/api/access-stats", params={"from": t, "to": t}).json()
    assert body["kpi"]["visitors"] == 3
    # 고치는 중 알림(presence)은 요청에서 뺀다
    assert body["kpi"]["requests"] == 5 and body["kpi"]["writes"] == 1
    assert {"screen": "홈", "count": 1} in body["screens"] and {"screen": "과제 상세", "count": 1} in body["screens"]
    person = next(p for p in body["people"] if p["key"] == "가팀원")
    assert person["requests"] == 3 and person["writes"] == 1 and person["role"] == "member"
    levels = {row["key"]: (row["level"], row["count"]) for row in body["security"]}
    assert levels["origin"] == ("critical", 1)
    assert levels["denied"][1] == 1
    assert levels["new_ip"][1] >= 2               # 처음 보는 주소(명부에 없는 10.0.0.52 · 10.0.0.99 · 10.0.0.21)
    assert levels["off_hours"][1] >= 1             # 23:10
    # 원본 · 거르기 · CSV
    log = client.get("/api/access-stats/log", params={"from": t, "to": t, "result": "blocked"}).json()
    assert log["total"] == 2 and log["items"][0]["blocked"]
    csv_text = client.get("/api/access-stats/log.csv", params={"from": t, "to": t}).text
    assert "가팀원" in csv_text and "진행일지 쓰기" in csv_text


def test_past_day_summary_is_cached(client):
    past = date.today() - timedelta(days=3)
    p = past.isoformat()
    _write(past, [{"at": f"{p}T14:00:00", "ip": "10.0.0.21", "name": "가팀원", "role": "member", "method": "GET", "path": "/api/home", "status": 200, "ms": 30}])
    client.get("/api/access-stats", params={"from": p, "to": p})
    assert (get_settings().logs_dir / "access-summary" / f"{p}.json").is_file()


def test_only_admin_sees_access_stats(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "vault"))
    monkeypatch.setenv("MD_MGMT_SHARE", "1")
    get_settings.cache_clear()
    from app import share, who

    monkeypatch.setattr(share, "_today", {"date": None, "ips": set(), "requests": 0})
    monkeypatch.setattr(share, "_seen", {})
    who.forget()
    from app.main import app

    with TestClient(app, client=("127.0.0.1", 51001)) as owner, TestClient(app, client=("10.0.0.5", 51002)) as other:
        owner.put("/api/people", json={"people": [{"name": "팀장님", "leader": True, "ips": ["10.0.0.5"]}]})
        who.forget()
        assert owner.get("/api/access-stats").status_code == 200
        assert other.get("/api/access-stats").status_code == 403      # 팀장 PC 도 못 본다
        # 막힌 요청도 기록 — 걸린 시간 · 역할 · 까닭
        lines = [json.loads(line) for line in (get_settings().logs_dir / f"access-{date.today().isoformat()}.jsonl").read_text(encoding="utf-8").splitlines()]
        last = lines[-1]
        assert last["path"] == "/api/access-stats" and last["status"] == 403 and last["blocked"] == "admin"
        assert last["role"] == "leader" and isinstance(last["ms"], int)
    who.forget()
    get_settings.cache_clear()
