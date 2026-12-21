"""가정용 TODO 73 — 한 줄 발췌에 사진 · 링크 주소가 드러나지 않는다. 사진만 있으면 "📷 사진 N장"."""
from __future__ import annotations

from app.services import plain
from app.services.edits import _excerpt
from app.services.reports import readable_text


def test_photo_only_entry_says_how_many():
    assert _excerpt("![IMG_7996.png](../assets/2026-12-20/003-IMG_7996.png)\n", "제목") == "📷 사진 1장"
    assert _excerpt("## 내용\n\n![a.png](../assets/x/a.png)\n![b.png](../assets/x/b.png)\n", "제목") == "📷 사진 2장"


def test_text_wins_over_photos_and_links_keep_their_words():
    body = "![a.png](../assets/x/a.png)\n숙소 예약 완료 [영수증](../assets/x/r.pdf)\n"
    assert _excerpt(body, "제목") == "숙소 예약 완료 영수증"
    assert "../assets" not in _excerpt(body, "제목")


def test_link_without_words_shows_the_file_name():
    assert plain.inline("[](../assets/2026-12-06/일정표_v1.xlsx)") == ("일정표_v1.xlsx", 0)


def test_search_and_report_excerpts_hide_addresses():
    text = readable_text("## 내용\n- ![a.png](../assets/2026_12/a_b.png) 사진과 [링크](http://x.y/z) 글")
    assert text == "사진과 링크 글"


def test_news_line_of_a_photo_entry(client):
    client.put("/api/settings", json={"author": "권경락"})
    project = client.post("/api/projects", json={"title": "사진 일", "status": "in_progress"}).json()
    entry = client.post(f"/api/projects/{project['id']}/entries", json={"title": "센터장 업무 스타일", "body": "## 내용\n\n![IMG.png](../assets/2026-12-20/003-IMG.png)\n"}).json()
    from app.db import connect
    from app.services.edits import _entries_of

    conn = connect()
    try:
        rows = _entries_of(conn, {"action": "진행일지 추가", "project_id": project["id"], "new_ids": [entry["id"]], "count": 1})
    finally:
        conn.close()
    assert rows and rows[0]["excerpt"] == "📷 사진 1장"
