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


# ── 389 앞 단계에서 넘어온 할 일 ────────────────────────────────────────────
def _stage(client, title, body="", predecessors=None, status="in_progress"):
    payload = {"title": title, "status": status, "body": body}
    if predecessors:
        payload["predecessors"] = predecessors
    made = client.post("/api/projects", json=payload)
    assert made.status_code in (200, 201), made.text
    return made.json()["id"]


def test_389_finished_stage_tasks_carry_to_next_and_close_in_original(client):
    one = _stage(client, "1단계 과제", "- [ ] 개요에 남은 일")
    client.post(f"/api/projects/{one}/entries", json={"date": "2026-10-01", "title": "1단계 일지", "body": "- [ ] 측정 다시\n- [ ] 버릴 일"})
    two = _stage(client, "2단계 과제", predecessors=[one])
    # 앞 단계가 진행 중이면 넘기지 않는다
    assert client.get(f"/api/projects/{two}/tasks").json()["carried"] == []
    client.patch(f"/api/projects/{one}", json={"status": "done"})
    carried = client.get(f"/api/projects/{two}/tasks").json()["carried"]
    assert sorted(item["text"] for item in carried) == ["개요에 남은 일", "버릴 일", "측정 다시"]
    assert all(item["from_project"] == one for item in carried)
    # 홈 · 내 할 일 — 뒤 단계의 것으로 센다
    box = client.get("/api/home").json()["this_week"]["open_tasks"]
    assert box["total"] == 3 and box["projects"] == 1
    # 체크 — 원본(앞 단계 일지) 줄에
    measure = next(i for i in carried if i["text"] == "측정 다시")
    ok = client.post(f"/api/projects/{two}/carried", json={"source_project": one, "entry_id": measure["entry_id"], "line": measure["line"], "text": "측정 다시"})
    assert ok.status_code == 200, ok.text
    entry = client.get(f"/api/entries/{measure['entry_id']}").json()
    assert "- [x] 측정 다시" in entry["body"]
    # 넘기지 않음 — 체크 + 줄 긋기 + 날짜
    drop = next(i for i in carried if i["text"] == "버릴 일")
    assert client.post(f"/api/projects/{two}/carried", json={"source_project": one, "entry_id": drop["entry_id"], "line": drop["line"], "text": "버릴 일", "action": "drop"}).status_code == 200
    assert "- [x] ~~버릴 일~~ (넘기지 않음 ·" in client.get(f"/api/entries/{drop['entry_id']}").json()["body"]
    # 본 글과 다르면 409 · 앞 단계가 아닌 과제면 403
    assert client.post(f"/api/projects/{two}/carried", json={"source_project": one, "entry_id": drop["entry_id"], "line": drop["line"], "text": "버릴 일"}).status_code == 409
    other = _stage(client, "남의 과제")
    assert client.post(f"/api/projects/{other}/carried", json={"source_project": one, "line": 0, "text": "개요에 남은 일"}).status_code == 403
    assert [i["text"] for i in client.get(f"/api/projects/{two}/tasks").json()["carried"]] == ["개요에 남은 일"]


def test_389_chain_carries_through_finished_stages_and_skips_duplicates(client):
    one = _stage(client, "줄기 1", "- [ ] 처음 남은 일")
    two = _stage(client, "줄기 2", "- [ ] 처음 남은 일\n- [ ] 둘째 남은 일", predecessors=[one])
    three = _stage(client, "줄기 3", predecessors=[two])
    client.patch(f"/api/projects/{one}", json={"status": "done"})
    # 2단계가 이미 같은 글을 갖고 있으면 넘어온 쪽은 빼고, 3단계는 2단계가 끝나기 전까지 받지 않는다
    assert client.get(f"/api/projects/{two}/tasks").json()["carried"] == []
    assert client.get(f"/api/projects/{three}/tasks").json()["carried"] == []
    client.patch(f"/api/projects/{two}", json={"status": "done"})
    texts = [i["text"] for i in client.get(f"/api/projects/{three}/tasks").json()["carried"]]
    assert sorted(texts) == ["둘째 남은 일", "처음 남은 일"]   # 같은 글은 가까운 단계 것 하나만


def test_389_clone_leaves_open_tasks_out_of_overview(client):
    one = _stage(client, "복제 원본", "## 배경\n본문\n- [ ] 남은 일\n- [x] 끝낸 일")
    draft = client.get(f"/api/projects/{one}/clone").json()
    assert "남은 일" not in draft["body"].replace("끝낸 일", "") and "- [x] 끝낸 일" in draft["body"] and "본문" in draft["body"]


def test_393_same_day_entries_newest_first_even_after_reindex(client):
    """393 — 같은 날 일지는 입력 시각 내림차순. 색인을 다시 만들면 번호가 파일 이름(제목) 순이 되어 섞였다."""
    import time

    from app import clock

    day = clock.today().isoformat()
    p = client.post("/api/projects", json={"title": "같은 날 과제", "status": "in_progress"}).json()["id"]
    for title in ("가 먼저 쓴 것", "다 두번째", "나 세번째"):
        client.post(f"/api/projects/{p}/entries", json={"date": day, "title": title, "body": "본문"})
        time.sleep(1.1)   # 작성 시각은 초 단위
    want = ["나 세번째", "다 두번째", "가 먼저 쓴 것"]
    assert [e["title"] for e in client.get(f"/api/projects/{p}/entries").json()] == want
    client.post("/api/reindex")
    assert [e["title"] for e in client.get(f"/api/projects/{p}/entries").json()] == want
