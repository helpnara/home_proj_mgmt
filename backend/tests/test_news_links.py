"""가정용 TODO 76 — 가족 소식을 눌러도 그 일지 · 메모로 못 가던 것.

일지 번호(`entry.id`)는 색인이 매기는 번호다. 다른 일로 옮기면 새 번호를 받고, 색인을 통째로 다시 만들면 다시 매겨지고,
지운 일지의 번호는 다음 일지가 다시 받기도 한다. 쓰기 기록은 그 번호만 남겨 소식이 옛 일 · 없는 일지 · 엉뚱한 일지로 이어졌다.
이제 기록에 일지의 **바뀌지 않는 표**(만든 시각 · 쓴 사람)를 함께 남기고, 소식을 만들 때 지금 자리를 다시 찾는다.
"""
from __future__ import annotations

import json
import time

from app import clock
from app.config import get_settings
from app.db import connect
from app.services import edits


def _news(action: str | None = None) -> list[dict]:
    conn = connect()
    try:
        items = edits.recent(conn, days=7, role=None)
    finally:
        conn.close()
    return [item for item in items if action is None or item["action"] == action]


def _setup(client):
    client.put("/api/settings", json={"author": "김연지"})
    a = client.post("/api/projects", json={"title": "가족 여행", "status": "in_progress"}).json()["id"]
    b = client.post("/api/projects", json={"title": "집 고치기", "status": "in_progress"}).json()["id"]
    return a, b


def _new_entry(client, project, title, body="## 내용\n\n적음"):
    made = client.post(f"/api/projects/{project}/entries", json={"title": title, "body": body})
    assert made.status_code == 201, made.text
    return made.json()


def _edit(client, entry, body):
    done = client.patch(f"/api/entries/{entry['id']}", json={"body": body, "base_updated_at": entry["updated_at"]})
    assert done.status_code == 200, done.text
    return done.json()


def test_moved_entry_news_follows_it_to_the_new_project(client):
    a, b = _setup(client)
    entry = _new_entry(client, a, "숙박 예약")
    entry = _edit(client, entry, "## 내용\n\n예약 고침")
    assert client.post(f"/api/entries/{entry['id']}/memo", json={"text": "몇 시 체크인?"}).status_code == 200
    keys_before = {item["action"]: item["key"] for item in _news()}
    moved = client.post(f"/api/entries/{entry['id']}/move", json={"project_id": b})
    assert moved.status_code == 200, moved.text
    new_id = moved.json()["id"]
    news = _news()
    for action in ("진행일지 추가", "진행일지 수정", "메모 남기기", "진행일지 옮기기"):
        item = next(item for item in news if item["action"] == action)
        assert item["project_id"] == b, (action, item)
        assert item.get("gone") is False, (action, item)
        assert [e["id"] for e in item["entries"]] == [new_id], (action, item)
        if action != "진행일지 추가":
            assert item["entry_id"] == new_id
    # 본 것 표시의 열쇠는 기록 그대로 — 옮겼다고 다시 "새 소식" 이 되지 않는다
    for action, key in keys_before.items():
        assert next(item for item in news if item["action"] == action)["key"] == key


def test_deleted_entry_news_says_gone_and_points_nowhere(client):
    a, _ = _setup(client)
    entry = _new_entry(client, a, "버릴 일지")
    _edit(client, entry, "## 내용\n\n고침")
    assert client.delete(f"/api/entries/{entry['id']}").status_code == 204
    news = _news()
    for action in ("진행일지 추가", "진행일지 수정", "진행일지 삭제"):
        item = next(item for item in news if item["action"] == action)
        assert item["gone"] is True and item["entry_id"] is None and item["entries"] == [], (action, item)
        assert item["project_id"] == a                      # 일은 그대로 열린다


def test_a_reused_number_does_not_lead_to_someone_elses_entry(client):
    a, _ = _setup(client)
    _new_entry(client, a, "먼저 쓴 일지")
    time.sleep(1.1)   # 같은 사람이 같은 초에 만든 둘은 만든 시각으로 가르지 못한다(자리 · 번호로 가른다) — 사람 손으로는 생기지 않는다
    doomed = _new_entry(client, a, "지울 일지")
    _edit(client, doomed, "## 내용\n\n고침")
    assert client.delete(f"/api/entries/{doomed['id']}").status_code == 204
    time.sleep(1.1)   # 사람이 지우고 다시 쓰는 사이 — 만든 시각(초)이 다르다
    reborn = _new_entry(client, a, "새로 쓴 일지")
    assert reborn["id"] == doomed["id"]                     # 색인이 그 번호를 다시 준다 — 이것이 엇나감의 씨앗
    edited = next(item for item in _news("진행일지 수정"))
    assert edited["gone"] is True and edited["entries"] == []
    added = [e["title"] for item in _news("진행일지 추가") for e in item["entries"]]
    assert "새로 쓴 일지" in added and "지울 일지" not in added


def test_news_survives_renumbered_index(client):
    a, _ = _setup(client)
    entry = _new_entry(client, a, "번호가 바뀔 일지")
    _edit(client, entry, "## 내용\n\n고침")
    conn = connect()
    try:   # 색인을 통째로 다시 만들면 번호가 다시 매겨진다 — 그 모양을 그대로 흉내
        conn.execute("UPDATE entry SET id = id + 500")
        conn.commit()
    finally:
        conn.close()
    item = next(item for item in _news("진행일지 수정"))
    assert item["entry_id"] == entry["id"] + 500 and item["entries"][0]["title"] == "번호가 바뀔 일지"
    added = next(item for item in _news("진행일지 추가"))
    assert [e["id"] for e in added["entries"]] == [entry["id"] + 500]


def test_old_lines_without_a_ref_still_work(client):
    a, _ = _setup(client)
    entry = _new_entry(client, a, "옛 기록의 일지")
    path = get_settings().logs_dir / f"edits-{clock.now().strftime('%Y-%m')}.jsonl"
    path.write_text(path.read_text(encoding="utf-8") + json.dumps({
        "at": clock.now().isoformat(timespec="seconds"), "name": "권현수", "role": "family", "action": "메모 남기기",
        "project_id": a, "entry_id": entry["id"], "real": "", "base": ""}, ensure_ascii=False) + "\n", encoding="utf-8")
    item = next(item for item in _news("메모 남기기"))
    assert item["entry_id"] == entry["id"] and item["gone"] is False and item["entries"][0]["title"] == "옛 기록의 일지"


def test_hand_made_file_without_created_at_is_found_by_its_place(client, vault_dir):
    a, _ = _setup(client)
    folder = next(p for p in (vault_dir / "projects").iterdir() if p.name.startswith(a))
    (folder / "logs").mkdir(exist_ok=True)
    (folder / "logs" / "2026-12-01-손으로.md").write_text("---\ndate: 2026-12-01\ntitle: 손으로 쓴 일지\n---\n\n본문\n", encoding="utf-8")
    assert client.post("/api/reindex").status_code == 200
    conn = connect()
    try:
        row = conn.execute("SELECT id FROM entry WHERE title = '손으로 쓴 일지'").fetchone()
        ref = edits.entry_ref(conn, row["id"])
        assert ref == {"project": a, "path": "logs/2026-12-01-손으로.md"}       # 만든 시각이 없으면 자리만
        assert edits.locate(conn, row["id"] + 999, ref) == (row["id"], a)      # 번호가 바뀌어도 자리로 찾는다
        assert edits.locate(conn, row["id"], {"project": a, "path": "logs/없음.md"}) == (row["id"], a)   # 이름만 바뀜
        assert edits.locate(conn, row["id"], {"project": "2026-999", "path": "logs/없음.md"}) is None
    finally:
        conn.close()


def test_place_says_where_an_entry_lives_without_404(client):
    a, b = _setup(client)
    entry = _new_entry(client, a, "자리 묻기")
    assert client.get(f"/api/entries/{entry['id']}/place").json() == {"id": entry["id"], "project_id": a}
    moved = client.post(f"/api/entries/{entry['id']}/move", json={"project_id": b}).json()
    assert client.get(f"/api/entries/{moved['id']}/place").json() == {"id": moved["id"], "project_id": b}
    assert client.delete(f"/api/entries/{moved['id']}").status_code == 204
    gone = client.get(f"/api/entries/{moved['id']}/place")
    assert gone.status_code == 200 and gone.json() == {"id": None, "project_id": None}
