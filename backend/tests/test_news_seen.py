"""가정용 TODO 102 — 가족 소식의 "확인함" 을 계정에 적는다."""
from __future__ import annotations

from datetime import timedelta


def test_marked_news_comes_back_as_seen(client):
    from app.services import edits

    edits.record("엄마", "family", "진행일지 추가", "2026-001", 1)
    edits.record("엄마", "family", "개요 수정", "2026-001")
    items = client.get("/api/edits/recent").json()["items"]
    assert len(items) == 2 and all(item["seen"] is False for item in items)

    first = items[0]["key"]
    assert client.post("/api/edits/seen", json={"keys": [first]}).json() == {"count": 1}
    again = {item["key"]: item["seen"] for item in client.get("/api/edits/recent").json()["items"]}
    assert again[first] is True and list(again.values()).count(False) == 1
    assert client.post("/api/edits/seen", json={"keys": [first, first, ""]}).json() == {"count": 1}   # 두 번 적어도 하나 · 빈 것은 버린다


def test_each_person_keeps_their_own(client):
    from app.services import news_seen

    key = "엄마|2026-001|1|진행일지 추가|2026-11-09T10:00:00"
    news_seen.mark("아빠", [key])
    assert news_seen.seen("아빠") == {key}
    assert news_seen.seen("할머니") == set()
    assert news_seen.seen("") == set()                       # 이름 없이 쓰는 자리(집 PC)는 따로 한 묶음


def test_old_keys_are_dropped_and_broken_file_is_survived(client):
    from app import clock
    from app.config import get_settings
    from app.services import news_seen

    old = (clock.now() - timedelta(days=200)).isoformat(timespec="seconds")
    now = clock.now().isoformat(timespec="seconds")
    news_seen.mark("아빠", [f"엄마|2026-001||개요 수정|{old}", f"엄마|2026-001||개요 수정|{now}"])
    assert news_seen.seen("아빠") == {f"엄마|2026-001||개요 수정|{now}"}                # 소식이 사라진 뒤의 열쇠는 남기지 않는다
    (get_settings().logs_dir / "news-seen.json").write_text("{깨진 글", encoding="utf-8")
    assert news_seen.seen("아빠") == set()                                               # 파일이 깨져도 멈추지 않는다
    assert news_seen.mark("아빠", [f"x|{now}"]) == 1


def test_family_member_may_mark_their_own_news():
    from app import permissions

    assert permissions._FAMILY_OPEN.match("/api/edits/seen")
    assert not permissions._FAMILY_OPEN.match("/api/edits/recent")
