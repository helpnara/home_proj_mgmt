"""가정용 TODO 70 — 진행일지 · 메모에 👍(봤어요).

정한 것: 👍 하나 · 메모에 👍 를 누르면 "답할 메모" 에서 빠진다 · 보기만도 누른다 · 알림은 글쓴이의 "우리 가족 소식" 에만.
👍 는 고침이 아니다 — 일지의 수정 시각을 바꾸지 않고(쓰던 사람에게 409 가 뜨지 않는다) 가족 소식의 "고침" 에 들지 않는다.
"""
from __future__ import annotations

import pytest

from app.config import get_settings
from app.vault import markdown as md

from .test_hosted import _family, _login, cloud  # noqa: F401  (cloud 는 픽스처)


def _entry(client, author="권경락"):
    client.put("/api/settings", json={"author": author})
    project = client.post("/api/projects", json={"title": "좋아요 시험", "status": "in_progress"}).json()
    entry = client.post(f"/api/projects/{project['id']}/entries", json={"title": "숙박 예약", "body": "## 내용\n\n예약함"}).json()
    return project, entry


def _memo_key(entry):
    import re

    line = [l for l in entry["body"].splitlines() if l.startswith("> 💬")][-1]
    found = re.match(r"^> 💬 \*\*메모\*\* \((\d{4}-\d{2}-\d{2}) · ([^)]*)\) ?(.*)$", line)
    return f"{found.group(1)}|{found.group(2).strip()}|{found.group(3).strip()}"


def test_like_and_unlike_an_entry_does_not_touch_updated_at(client):
    _, entry = _entry(client)
    client.put("/api/settings", json={"author": "김연지"})
    done = client.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    assert done.status_code == 200, done.text
    data = done.json()
    assert [p["name"] for p in data["likes"]] == ["김연지"]
    assert data["updated_at"] == entry["updated_at"]          # 고침이 아니다
    # 같은 사람이 또 눌러도 한 번
    again = client.post(f"/api/entries/{entry['id']}/like", json={"on": True}).json()
    assert [p["name"] for p in again["likes"]] == ["김연지"]
    off = client.post(f"/api/entries/{entry['id']}/like", json={"on": False}).json()
    assert off["likes"] == []


def test_two_people_do_not_erase_each_other(client):
    _, entry = _entry(client)
    for name in ("김연지", "권현수"):
        client.put("/api/settings", json={"author": name})
        client.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    data = client.get(f"/api/entries/{entry['id']}").json()
    assert sorted(p["name"] for p in data["likes"]) == ["권현수", "김연지"]
    # 파일에 남는다 — 색인을 새로 만들어도 그대로
    client.post("/api/reindex")
    assert sorted(p["name"] for p in client.get(f"/api/entries/{entry['id']}").json()["likes"]) == ["권현수", "김연지"]


def test_an_editor_left_open_is_not_a_conflict(client):
    _, entry = _entry(client)
    client.put("/api/settings", json={"author": "김연지"})
    client.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    client.put("/api/settings", json={"author": "권경락"})
    # 👍 전에 연 편집기에서 저장 — 409 가 아니고, 👍 도 남는다
    saved = client.patch(f"/api/entries/{entry['id']}", json={"body": "## 내용\n\n예약함 — 고침", "base_updated_at": entry["updated_at"]})
    assert saved.status_code == 200, saved.text
    assert [p["name"] for p in client.get(f"/api/entries/{entry['id']}").json()["likes"]] == ["김연지"]


def test_memo_like_closes_the_open_memo(client):
    project, entry = _entry(client, author="권경락")
    client.put("/api/settings", json={"author": "김연지"})
    with_memo = client.post(f"/api/entries/{entry['id']}/memo", json={"text": "타일 색은 정했나요?"}).json()
    key = _memo_key(with_memo)
    # 쓴 사람이 자기 메모에 누른 것은 답으로 치지 않는다
    client.post(f"/api/entries/{entry['id']}/like", json={"on": True, "memo": key})
    from app.db import connect
    from app.services import entry_memos

    conn = connect()
    try:
        assert len(entry_memos.pending(conn, [project["id"]])) == 1
    finally:
        conn.close()
    client.put("/api/settings", json={"author": "권경락"})
    data = client.post(f"/api/entries/{entry['id']}/like", json={"on": True, "memo": key}).json()
    assert sorted(p["name"] for p in data["memo_likes"][key]) == ["권경락", "김연지"]
    conn = connect()
    try:
        assert entry_memos.pending(conn, [project["id"]]) == []      # 👍 로 끝난 메모
    finally:
        conn.close()
    # 메모 줄(본문)은 그대로
    assert "타일 색은 정했나요?" in client.get(f"/api/entries/{entry['id']}").json()["body"]


def test_like_on_a_removed_memo_is_409(client):
    _, entry = _entry(client)
    gone = client.post(f"/api/entries/{entry['id']}/like", json={"on": True, "memo": "2026-01-01|없는사람|없는 메모"})
    assert gone.status_code == 409


def test_unknown_entry_is_404(client):
    client.put("/api/settings", json={"author": "권경락"})
    assert client.post("/api/entries/99999/like", json={"on": True}).status_code == 404


def test_likes_live_in_the_entry_file(client):
    _, entry = _entry(client)
    client.put("/api/settings", json={"author": "김연지"})
    client.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    files = [p for p in (get_settings().vault_dir / "projects").rglob("*.md") if "logs" in p.parts and p.is_file()]
    meta = md.load(files[0]).meta
    assert [p["name"] for p in meta["likes"]] == ["김연지"]


@pytest.mark.login
def test_viewer_can_like_only_and_author_sees_it_in_news(cloud):
    papa = _family(cloud)
    project = papa.post("/api/projects", json={"title": "가족 일", "status": "in_progress", "owners": ["아빠", "엄마"]}).json()
    mom = _login(cloud, "엄마", "Mom-busan-88")
    entry = mom.post(f"/api/projects/{project['id']}/entries", json={"title": "렌트카", "body": "## 내용\n\n예약"}).json()
    grandma = _login(cloud, "할머니", "Gm-daegu-99!", ip="203.0.113.32")
    # 보기만: 👍 는 되고, 글은 그대로 못 고친다
    liked = grandma.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    assert liked.status_code == 200, liked.text
    assert grandma.patch(f"/api/entries/{entry['id']}", json={"body": "고침"}).status_code == 403
    assert grandma.post(f"/api/entries/{entry['id']}/memo", json={"text": "메모"}).status_code == 403
    papa.post(f"/api/entries/{entry['id']}/like", json={"on": True})
    # 글쓴이(엄마)의 소식에 👍 두 줄, 아빠의 소식에는 남의 👍 가 뜨지 않는다(자기 글이 아니므로)
    news = mom.get("/api/edits/recent").json()["items"]
    likes = [item for item in news if item["action"] == "좋아요"]
    assert sorted(item["name"] for item in likes) == ["아빠", "할머니"]
    assert all(item["entries"][0]["title"] == "렌트카" for item in likes)
    papa_news = papa.get("/api/edits/recent").json()["items"]
    assert not [item for item in papa_news if item["action"] == "좋아요"]
    # 👍 는 "고침" 이 아니다 — 아빠 소식에 엄마 일지의 "진행일지 수정" 이 생기지 않는다
    assert not [item for item in papa_news if item["action"] == "진행일지 수정"]
