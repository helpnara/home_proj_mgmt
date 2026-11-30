"""인수인계를 과제마다 나누기 (TODO 352)."""
from __future__ import annotations


def test_split_handover_logs_a_line_with_memo(client):
    client.put("/api/people", json={"people": [{"name": "떠날이", "left_on": "2026-10-01", "left_reason": "전배"},
                                               {"name": "가팀원"}, {"name": "나팀원"}]})
    a = client.post("/api/projects", json={"title": "가 과제", "status": "in_progress", "owners": ["떠날이"]}).json()
    b = client.post("/api/projects", json={"title": "나 과제", "status": "in_progress", "owners": ["떠날이", "나팀원"]}).json()
    c = client.post("/api/projects", json={"title": "남길 과제", "status": "in_progress", "owners": ["떠날이"]}).json()
    done = client.post("/api/people/handover", json={
        "old": "떠날이", "assignments": {a["id"]: "가팀원", b["id"]: "나팀원", c["id"]: ""},
        "memo": "설비 담당자 연락처는 공유 폴더에"}).json()
    assert sorted(done["changed"]) == sorted([a["id"], b["id"]])
    assert client.get(f"/api/projects/{a['id']}").json()["owners"] == ["가팀원"]
    assert client.get(f"/api/projects/{b['id']}").json()["owners"] == ["나팀원"]   # 이미 있던 사람이면 하나로
    assert client.get(f"/api/projects/{c['id']}").json()["owners"] == ["떠날이"]    # 빈 값은 넘기지 않음
    line = next(e for e in client.get(f"/api/projects/{a['id']}/entries").json() if e["title"] == "(담당) 떠날이 → 가팀원")
    assert "설비 담당자 연락처" in line["body"]
    # 받을 사람이 하나도 없으면 400
    assert client.post("/api/people/handover", json={"old": "떠날이", "assignments": {c["id"]: ""}}).status_code == 400


def test_old_single_recipient_handover_still_works(client):
    client.put("/api/people", json={"people": [{"name": "떠날이"}, {"name": "가팀원"}]})
    a = client.post("/api/projects", json={"title": "가", "status": "in_progress", "owners": ["떠날이"]}).json()
    assert client.post("/api/people/handover", json={"old": "떠날이", "new": "가팀원"}).status_code == 200
    assert client.get(f"/api/projects/{a['id']}").json()["owners"] == ["가팀원"]
    titles = [e["title"] for e in client.get(f"/api/projects/{a['id']}/entries").json()]
    assert "(담당) 떠날이 → 가팀원" in titles


def test_handover_targets_lists_unfinished_with_role(client):
    client.put("/api/people", json={"people": [{"name": "떠날이"}, {"name": "가팀원"}]})
    a = client.post("/api/projects", json={"title": "담당 과제", "status": "in_progress", "owners": ["떠날이"]}).json()
    client.post("/api/projects", json={"title": "끝난 과제", "status": "done", "owners": ["떠날이"]})
    rows = client.get("/api/people/handover", params={"old": "떠날이"}).json()["projects"]
    assert [(r["id"], r["role"]) for r in rows] == [(a["id"], "담당")]
