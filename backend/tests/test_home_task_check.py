"""가정용 TODO 107 — 홈 "일지 속 남은 할 일" 을 그 자리에서 체크: 개요의 할 일 체크 · 홈 목록의 체크 가능 표시."""
from __future__ import annotations


def _project(client, title="체크 시험 일", **more):
    return client.post("/api/projects", json={"title": title, "status": "in_progress", **more}).json()


def test_overview_task_is_checked_in_place(client):
    p = _project(client)
    assert client.patch(f"/api/projects/{p['id']}", json={"body": "## 배경\n\n- [ ] 견적 받기\n- [ ] 날짜 잡기\n"}).status_code == 200
    tasks = client.get(f"/api/projects/{p['id']}/tasks").json()["items"]
    first = next(t for t in tasks if t["text"] == "견적 받기")
    assert client.post(f"/api/projects/{p['id']}/task", json={"line": first["line"], "checked": True, "text": "견적 받기"}).json() == {"ok": True}
    body = client.get(f"/api/projects/{p['id']}").json()["body"]
    assert "- [x] 견적 받기" in body and "- [ ] 날짜 잡기" in body and "## 배경" in body          # 그 줄의 체크만 바뀐다
    # 되돌리기 — 같은 줄을 다시 비운다
    assert client.post(f"/api/projects/{p['id']}/task", json={"line": first["line"], "checked": False, "text": "견적 받기"}).status_code == 200
    assert "- [ ] 견적 받기" in client.get(f"/api/projects/{p['id']}").json()["body"]
    # 화면이 본 글과 다르면 체크하지 않고 알린다 · 할 일이 아닌 줄도
    assert client.post(f"/api/projects/{p['id']}/task", json={"line": first["line"], "checked": True, "text": "다른 글"}).status_code == 409
    assert client.post(f"/api/projects/{p['id']}/task", json={"line": 0, "checked": True}).status_code == 409
    assert client.post("/api/projects/2026-없는일-999/task", json={"line": 0, "checked": True}).status_code == 404


def test_home_marks_which_tasks_may_be_checked(client):
    p = _project(client)
    client.patch(f"/api/projects/{p['id']}", json={"body": "- [ ] 개요 할 일\n"})
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-05", "title": "할 일 일지", "body": "- [ ] 일지 할 일\n"})
    items = client.get("/api/home").json()["this_week"]["open_tasks"]["items"]
    mine = [item for item in items if item["project_id"] == p["id"]]
    assert {item["text"] for item in mine} == {"개요 할 일", "일지 할 일"}
    assert all(item["can_check"] is True for item in mine)                 # 서버 PC(관리자)는 모두
    assert all("author" not in item for item in mine)                      # 쓴 사람 이름은 판정에만 쓰고 내보내지 않는다


def test_may_check_task_rule():
    """담당 또는 쓴 사람 — 개요의 할 일은 담당만 · 보기만은 못 한다 · 대표와 관리자는 모두."""
    import sqlite3

    from app import permissions, who

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("CREATE TABLE project_owner (project_id TEXT, name TEXT)")
    conn.execute("INSERT INTO project_owner VALUES ('2026-001', '아빠')")
    family = lambda name: who.User(who.FAMILY, name)   # noqa: E731
    assert permissions.may_check_task(conn, family("아빠"), "2026-001", "엄마")                       # 담당
    assert permissions.may_check_task(conn, family("엄마"), "2026-001", "엄마")                       # 쓴 사람
    assert not permissions.may_check_task(conn, family("아이"), "2026-001", "엄마")                   # 둘 다 아님
    assert not permissions.may_check_task(conn, family("엄마"), "2026-001", "엄마", overview=True)    # 개요는 담당만
    assert permissions.may_check_task(conn, family("아빠"), "2026-001", None, overview=True)
    assert permissions.may_check_task(conn, who.User(who.LEADER, "할머니"), "2026-001", "엄마")
    assert permissions.may_check_task(conn, who.THE_OWNER, "2026-001", None, overview=True)
    assert not permissions.may_check_task(conn, who.User(who.VIEWER, "아이"), "2026-001", "아이")
