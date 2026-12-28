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


def test_deadline_is_read_from_task_text():
    """가정용 TODO 107 — 글 속 날짜를 기한으로: 마지막 날짜 · '이후' 는 그날부터 · 연도 없는 날짜는 적은 날 뒤 처음 오는 날."""
    from datetime import date

    from app.services.open_tasks import deadline_in

    today = date(2026, 12, 28)
    read = lambda text, written="2026-12-20": deadline_in(text, written, today)   # noqa: E731
    assert read("위스키 사기 (1리터는 많으니) (1/1)") == {"due": "2027-01-01", "due_kind": "by", "due_month": False, "due_days": 4}
    assert read("사진 등록 예정(1/15 이후 배송 예정)") == {"due": "2027-01-15", "due_kind": "after", "due_month": False, "due_days": 18}
    assert read("세금 123,450원 납부(27.5월)") == {"due": "2027-05-31", "due_kind": "by", "due_month": True, "due_days": 154}
    assert read("1월 15일까지 주문")["due"] == "2027-01-15"
    assert read("2027-02-03 까지 서류 내기")["due"] == "2027-02-03"
    assert read("2027/02/03 서류")["due"] == "2027-02-03"                       # 긴 꼴 안의 02/03 을 따로 읽지 않는다
    assert read("3월 말까지 예약") == {"due": "2027-03-31", "due_kind": "by", "due_month": True, "due_days": 93}
    assert read("12/15 까지였던 일")["due"] == "2026-12-15" and read("12/15 까지였던 일")["due_days"] == -13   # 적은 날에서 조금 지난 것은 그해(지난 기한)
    assert read("처음은 1/5, 미뤄서 1/20")["due"] == "2027-01-20"               # 마지막 날짜
    # 날짜가 아닌 것 — 분수 · 양 · 금액 · 없는 날짜
    for text in ("밀가루 1/2컵 넣기", "750ml 한 병 (1리터는 많으니)", "15.5만원 보내기", "13/45 쪽 읽기", "2/30 확인", "3월 여행 계획"):
        assert read(text) is None, text


def test_home_lists_all_open_tasks_soonest_deadline_first(client):
    p = _project(client, title="기한 시험 일")
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-01", "title": "오래된 일지", "body": "- [ ] 기한 없는 오래된 일\n"})
    body = "\n".join(f"- [ ] 할 일 {n}" for n in range(1, 8)) + "\n- [ ] 먼 기한 (2031-05-01)\n- [ ] 가까운 기한 (2030-01-02)\n"
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-05", "title": "많은 일지", "body": body})
    tasks = client.get("/api/home").json()["this_week"]["open_tasks"]
    mine = [item for item in tasks["items"] if item["project_id"] == p["id"]]
    assert len(mine) == 10                                                     # 전에는 5건까지만 왔다
    assert [item["text"] for item in mine][:2] == ["가까운 기한 (2030-01-02)", "먼 기한 (2031-05-01)"]   # 기한이 가까운 것부터
    assert mine[2]["text"] == "기한 없는 오래된 일" and "due" not in mine[2]   # 기한 없는 것은 그 아래 오래된 것부터
    listed = client.get(f"/api/projects/{p['id']}/tasks").json()["items"]
    assert next(item for item in listed if item["text"].startswith("먼 기한"))["due"] == "2031-05-01"
