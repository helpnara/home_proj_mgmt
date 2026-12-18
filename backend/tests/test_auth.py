"""로그인 (가정용 TODO 5) — 서버 PC 는 로그인 없이 관리자, 다른 PC · 휴대폰은 이름 + 비밀번호.

역할: 관리자(admin → leader) · 구성원(member → family) · 보기만(viewer). 로그인 전은 손님(guest) — 로그인 화면만.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings

pytestmark = pytest.mark.login


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "vault"))
    monkeypatch.setenv("MD_MGMT_SHARE", "1")
    get_settings.cache_clear()
    from app import readcache, share, who
    from app.services import auth

    monkeypatch.setattr(share, "_today", {"date": None, "ips": set(), "requests": 0})
    monkeypatch.setattr(share, "_seen", {})
    who.forget()
    auth.forget_failures()
    from app.main import app

    clients = {
        "server": TestClient(app, client=("127.0.0.1", 52001)),
        "mom": TestClient(app, client=("10.0.0.11", 52002)),
        "kid": TestClient(app, client=("10.0.0.12", 52003)),
        "grandma": TestClient(app, client=("10.0.0.13", 52004)),
        "stranger": TestClient(app, client=("10.0.0.14", 52005)),
    }
    for client in clients.values():
        client.__enter__()
    server = clients["server"]
    assert server.put("/api/people", json={"people": [
        {"name": "엄마", "role": "admin"}, {"name": "아이", "role": "member"}, {"name": "할머니", "role": "viewer"},
        {"name": "아빠"}]}).status_code == 200
    for name, password in (("엄마", "mom-1234"), ("아이", "kid-1234"), ("할머니", "gm-1234")):
        assert server.post("/api/people/password", json={"name": name, "password": password}).status_code == 200
    project = server.post("/api/projects", json={"title": "욕실 수리", "owners": ["엄마"], "status": "in_progress"}).json()
    readcache.bump()
    yield {**clients, "project": project["id"]}
    for client in clients.values():
        client.__exit__(None, None, None)
    auth.forget_failures()
    who.forget()
    get_settings.cache_clear()


def _login(client, name, password):
    return client.post("/api/auth/login", json={"name": name, "password": password})


def test_server_pc_needs_no_login(home):
    me = home["server"].get("/api/me").json()
    assert me["role"] == "owner" and me["login"] is False
    assert home["server"].get("/api/projects").status_code == 200


def test_guest_sees_only_the_login_screen(home):
    stranger = home["stranger"]
    assert stranger.get("/api/me").json()["role"] == "guest"
    blocked = stranger.get("/api/projects")
    assert blocked.status_code == 401 and blocked.json()["login"] is True
    assert stranger.get("/api/meta").status_code == 401
    assert stranger.post("/api/projects", json={"title": "몰래"}).status_code == 401
    assert stranger.get("/api/update/progress").json() == {"phase": "idle"}
    assert stranger.get("/openapi.json").status_code == 403
    # 로그인 화면의 이름 — 비밀번호를 정한 사람만(아빠는 아직 없다)
    assert stranger.get("/api/auth/names").json()["names"] == ["아이", "엄마", "할머니"]   # 명부 순서(이름순)


def test_login_with_wrong_password_and_lockout(home):
    stranger = home["stranger"]
    assert _login(stranger, "엄마", "틀림").status_code == 401
    assert _login(stranger, "없는사람", "아무거나").status_code == 401
    assert _login(stranger, "아빠", "비밀번호없음").status_code == 401   # 비밀번호를 정하지 않은 사람
    for _ in range(2):
        assert _login(stranger, "엄마", "틀림").status_code == 401
    locked = _login(stranger, "엄마", "mom-1234")   # 다섯 번 틀린 뒤에는 맞아도 잠시 받지 않는다
    assert locked.status_code == 429 and "10분" in locked.json()["detail"]
    # 다른 주소는 막히지 않는다
    assert _login(home["mom"], "엄마", "mom-1234").status_code == 200


def test_admin_logs_in_and_manages_everything_but_server_ops(home):
    mom = home["mom"]
    done = _login(mom, "엄마", "mom-1234")
    assert done.status_code == 200 and done.json() == {"name": "엄마", "role": "leader"}
    assert "httponly" in done.headers["set-cookie"].lower() and "samesite=lax" in done.headers["set-cookie"].lower()
    me = mom.get("/api/me").json()
    assert me["role"] == "leader" and me["name"] == "엄마" and me["login"] is True
    assert mom.get("/api/meta").json()["readonly"] is False
    # 기록의 작성자는 로그인한 사람
    entry = mom.post(f"/api/projects/{home['project']}/entries", json={"title": "타일 주문", "author": "다른이름"}).json()
    assert entry["author"] == "엄마"
    # 설정 · 가족 구성원도 고친다
    assert mom.post("/api/people/password", json={"name": "아빠", "password": "dad-1234"}).status_code == 200
    # 서버 운영(서버 폴더 · 업데이트)은 서버 PC 에서만
    assert mom.get("/api/folders").status_code == 403
    assert mom.get("/api/update").status_code == 403


def test_admin_cannot_lock_themselves_out(home):
    mom = home["mom"]
    _login(mom, "엄마", "mom-1234")
    rows = home["server"].get("/api/people").json()["people"]
    demoted = [{**row, "role": "member"} if row["name"] == "엄마" else row for row in rows]
    denied = mom.put("/api/people", json={"people": demoted})
    assert denied.status_code == 403 and "자기 자신" in denied.json()["detail"]
    # 다른 사람의 역할은 바꾼다
    changed = [{**row, "role": "viewer"} if row["name"] == "아이" else row for row in rows]
    assert mom.put("/api/people", json={"people": changed}).status_code == 200


def test_family_member_edits_work_but_not_settings(home):
    kid = home["kid"]
    assert _login(kid, "아이", "kid-1234").json()["role"] == "family"
    me = kid.get("/api/me").json()
    assert me["role"] == "family" and me["name"] == "아이"
    # 남의 과제도 고친다(가족은 같이 한다)
    made = kid.post(f"/api/projects/{home['project']}/entries", json={"title": "실리콘 사 옴"})
    assert made.status_code == 201 and made.json()["author"] == "아이"
    assert kid.patch(f"/api/projects/{home['project']}", json={"status": "on_hold"}).status_code == 200
    assert kid.post("/api/projects", json={"title": "숙제 정리", "status": "planned"}).status_code in (200, 201)
    # 설정 · 가족 구성원 · 백업 · 업데이트는 관리자만
    assert kid.get("/api/settings").status_code == 200       # 읽기는 된다(화면이 쓰는 기본값)
    assert kid.put("/api/settings", json={"author": "아이"}).status_code == 403
    assert kid.put("/api/people", json={"people": [{"name": "아이"}]}).status_code == 403
    assert kid.post("/api/people/password", json={"name": "엄마", "password": "hacked"}).status_code == 403
    assert kid.get("/api/backup/status").status_code == 403
    assert kid.get("/api/update").status_code == 403
    assert kid.get("/api/folders").status_code == 403
    # 명부 읽기에 비밀번호 해시는 없다
    people = kid.get("/api/people").json()["people"]
    assert all("hash" not in p and "password" not in p for p in people)
    assert {p["name"]: p["has_password"] for p in people}["아빠"] is False


def test_viewer_only_reads(home):
    grandma = home["grandma"]
    assert _login(grandma, "할머니", "gm-1234").json()["role"] == "viewer"
    assert grandma.get("/api/projects").status_code == 200
    assert grandma.get("/api/meta").json()["readonly"] is True
    assert grandma.post(f"/api/projects/{home['project']}/entries", json={"title": "보기만"}).status_code == 403


def test_password_change_and_removal_log_out_other_devices(home):
    mom, server = home["mom"], home["server"]
    _login(mom, "엄마", "mom-1234")
    assert mom.get("/api/me").json()["role"] == "leader"
    server.post("/api/people/password", json={"name": "엄마", "password": "new-pass"})
    assert mom.get("/api/me").json()["role"] == "guest"     # 옛 쿠키는 무효
    assert _login(mom, "엄마", "new-pass").status_code == 200
    # 떠난 날을 적으면 로그인이 풀린다
    rows = server.get("/api/people").json()["people"]
    server.put("/api/people", json={"people": [{**row, "left_on": "2026-10-01"} if row["name"] == "엄마" else row for row in rows]})
    assert mom.get("/api/me").json()["role"] == "guest"


def test_logout(home):
    kid = home["kid"]
    _login(kid, "아이", "kid-1234")
    assert kid.get("/api/me").json()["role"] == "family"
    assert kid.post("/api/auth/logout").status_code == 200
    assert kid.get("/api/me").json()["role"] == "guest"


def test_tampered_cookie_is_rejected(home):
    from app.services import auth

    kid = home["kid"]
    token = _login(kid, "아이", "kid-1234").cookies.get(auth.COOKIE) or kid.cookies.get(auth.COOKIE)
    body, _, sig = token.rpartition(".")
    name_part, rest = body.split(".", 1)
    forged = f"{auth._b64('엄마'.encode())}.{rest}.{sig}"
    kid.cookies.clear()
    kid.cookies.set(auth.COOKIE, forged)
    assert kid.get("/api/me").json()["role"] == "guest"


def test_rename_in_roster_keeps_the_password(home):
    server, stranger = home["server"], home["stranger"]
    rows = server.get("/api/people").json()["people"]
    rows = [{**row, "name": "아들", "former": "아이"} if row["name"] == "아이" else row for row in rows]
    assert server.put("/api/people", json={"people": rows}).status_code == 200
    assert _login(stranger, "아들", "kid-1234").status_code == 200


def test_password_rules(home):
    server = home["server"]
    short = server.post("/api/people/password", json={"name": "아빠", "password": "12"})
    assert short.status_code == 400 and "4자" in short.json()["detail"]
    assert server.post("/api/people/password", json={"name": "모르는", "password": "1234"}).status_code == 404
    assert server.post("/api/people/password", json={"name": "아이", "password": None}).json()["has_password"] is False
    assert _login(home["kid"], "아이", "kid-1234").status_code == 401
    bad_role = server.put("/api/people", json={"people": [{"name": "엄마", "role": "boss"}]})
    assert bad_role.status_code == 400


# ── 가정용 TODO 28 (기업용 454) — 이름으로 로그인한 사람의 "내 과제" ───────────────────────────────

def test_me_lists_my_projects_for_named_logins_only(home):
    server, mom, kid = home["server"], home["mom"], home["kid"]
    # 엄마가 함께 맡았다가 넘겨준 과제 — 담당은 아니지만 [담당과 역할]에 이름(참여)
    kid_project = server.post("/api/projects", json={"title": "학원 고르기", "owners": ["아이", "엄마"], "status": "in_progress"}).json()["id"]
    assert server.patch(f"/api/projects/{kid_project}", json={"owners": ["아이"]}).status_code == 200
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    assert _login(kid, "아이", "kid-1234").status_code == 200
    me_mom = mom.get("/api/me").json()
    assert me_mom["mine"] == [home["project"]] and me_mom["joined"] == [kid_project]
    me_kid = kid.get("/api/me").json()
    assert me_kid["mine"] == [kid_project] and me_kid["joined"] == []
    me_server = server.get("/api/me").json()
    assert me_server["mine"] == [] and me_server["joined"] == []


def test_report_history_mine_filter(home):
    server, mom = home["server"], home["mom"]
    other = server.post("/api/projects", json={"title": "아빠 일", "owners": ["아빠"], "status": "in_progress"}).json()["id"]
    for pid in (home["project"], other):
        draft = server.post(f"/api/projects/{pid}/reports/draft", json={"report_date": "2026-11-03", "audience": "가족회의"}).json()
        server.post(f"/api/reports/{draft['id']}/freeze")
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    everything = mom.get("/api/reports?with_total=1").json()
    mine = mom.get("/api/reports?with_total=1&mine=1").json()
    assert everything["total"] == 2 and mine["total"] == 1
    assert {item["project_id"] for item in mine["items"]} == {home["project"]}
    # 서버 PC 는 mine 을 듣지 않는다(전체)
    assert server.get("/api/reports?with_total=1&mine=1").json()["total"] == 2


def test_family_member_writes_show_on_admin_home(home):
    """가정용 TODO 31 — 엄마(구성원)가 다른 PC 에서 쓴 일지가 아빠(관리자) 홈의 "구성원이 고친 것" 에 뜬다(v119 사용자 확인: 안 떴다)."""
    server, mom, kid = home["server"], home["mom"], home["kid"]
    assert _login(kid, "아이", "kid-1234").status_code == 200
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    made = kid.post(f"/api/projects/{home['project']}/entries", json={"title": "아이가 쓴 일지"})
    assert made.status_code in (200, 201), made.text
    # 서버 PC(관리자) · 엄마(관리자 로그인) 홈에 — 아이(구성원)가 쓴 줄
    for viewer in (server, mom):
        items = viewer.get("/api/edits/recent").json()["items"]
        assert any(item["name"] == "아이" and item["action"].startswith("진행일지") for item in items), items
    # 쓴 사람 자신의 홈에는 자기 줄이 없다
    assert all(item["name"] != "아이" for item in kid.get("/api/edits/recent").json()["items"])


def test_named_logins_do_not_share_cached_answers(home):
    """가정용 TODO 31 — 답 나눠 쓰기(5초)의 열쇠가 사람마다. 엄마의 [내 과제만] 답이 곧바로 연 아이에게 가지 않는다."""
    server, mom, kid = home["server"], home["mom"], home["kid"]
    kid_project = server.post("/api/projects", json={"title": "아이 일", "owners": ["아이"], "status": "in_progress"}).json()["id"]
    for pid in (home["project"], kid_project):
        draft = server.post(f"/api/projects/{pid}/reports/draft", json={"report_date": "2026-11-03", "audience": "가족회의"}).json()
        server.post(f"/api/reports/{draft['id']}/freeze")
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    assert _login(kid, "아이", "kid-1234").status_code == 200
    mine_mom = mom.get("/api/reports?with_total=1&mine=1").json()
    mine_kid = kid.get("/api/reports?with_total=1&mine=1").json()   # 같은 주소 · 5초 안
    assert {i["project_id"] for i in mine_mom["items"]} == {home["project"]}
    assert {i["project_id"] for i in mine_kid["items"]} == {kid_project}


def test_my_work_lists_memos_from_others_only(home):
    """가정용 TODO 31 — 내 과제 일지에 **다른 가족이** 남긴 메모만 "답할 메모"(내가 남긴 것은 빼고). 구성원 로그인도 내 할 일을 받는다."""
    server, mom, kid = home["server"], home["mom"], home["kid"]
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    assert _login(kid, "아이", "kid-1234").status_code == 200
    entry = mom.post(f"/api/projects/{home['project']}/entries", json={"title": "견적 받음", "body": "## 내용\n\n둘 받음\n"}).json()
    assert kid.post(f"/api/entries/{entry['id']}/memo", json={"text": "얼마였어요?"}).status_code in (200, 201)
    work = mom.get("/api/projects/my-work").json()
    assert work["name"] == "엄마" and [m["memo"] for m in work["memos_open"]] == ["얼마였어요?"]


def test_family_news_carries_entry_titles_and_new_projects(home):
    """가정용 TODO 32 — 가족 소식은 조작 횟수가 아니라 내용: 새 일지의 제목 · 쓴 돈, 새로 만든 과제."""
    server, kid = home["server"], home["kid"]
    assert _login(kid, "아이", "kid-1234").status_code == 200
    server.patch(f"/api/projects/{home['project']}", json={"effect_expected": 50})
    made = kid.post(f"/api/projects/{home['project']}/entries", json={"title": "축의금 정리", "body": "## 내용\n\n사촌 결혼식\n", "spent": 15}).json()
    kid.patch(f"/api/entries/{made['id']}", json={"body": "## 내용\n\n사촌 결혼식 10 · 조카 돌 5\n"})
    new_project = kid.post("/api/projects", json={"title": "겨울 김장", "status": "planned"}).json()["id"]
    items = server.get("/api/edits/recent").json()["items"]
    added = next(item for item in items if item["action"] == "진행일지 추가")
    assert [(e["title"], e["spent"]) for e in added["entries"]] == [("축의금 정리", 15.0)]
    edited = next(item for item in items if item["action"] == "진행일지 수정")
    assert edited["entries"][0]["id"] == made["id"]
    assert any(item["action"] == "새 일 추가" and item["project_id"] == new_project and item["name"] == "아이" for item in items)
    # 가정용 TODO 37 — 본문 첫 줄이 붙고(서식의 빈 제목 `## 내용` 은 건너뜀), 새 일지 번호를 그때 기록해 시각 짐작에 기대지 않는다
    assert added["entries"][0]["excerpt"] == "사촌 결혼식 10 · 조카 돌 5" and added["entries"][0]["id"] == made["id"]
    from app.config import get_settings
    import json as _json
    logged = [_json.loads(line) for path in get_settings().logs_dir.glob("edits-*.jsonl") for line in path.read_text(encoding="utf-8").splitlines()]
    assert [line.get("new_id") for line in logged if line["action"] == "진행일지 추가"] == [made["id"]]
    # 쓴 사람 이름이 기록과 달라도(옛 자료) 번호로 찾는다 — 전에는 "새 일지 1건" 으로 물러났다
    from app.db import connect
    conn = connect()
    conn.execute("UPDATE entry SET author = '다른 이름' WHERE id = ?", (made["id"],)); conn.commit(); conn.close()
    again = next(item for item in server.get("/api/edits/recent").json()["items"] if item["action"] == "진행일지 추가")
    assert [e["title"] for e in again["entries"]] == ["축의금 정리"]
    # 메모에 답한 것은 그 일 · 그 일지에 붙는다("그 밖" 으로 떨어지지 않는다)
    assert server.post(f"/api/entries/{made['id']}/memo", json={"text": "영수증 있어?"}).status_code in (200, 201)
    assert kid.post(f"/api/entries/{made['id']}/memo/answer", json={"text": "네"}).status_code in (200, 201)
    answer = next(item for item in server.get("/api/edits/recent").json()["items"] if item["action"] == "메모에 답")
    assert answer["project_id"] == home["project"] and answer["entries"][0]["title"] == "축의금 정리"
    # 서버 PC 가 만든 과제는 소식에 들지 않는다
    mine = server.post("/api/projects", json={"title": "서버 PC 에서 만든 과제"}).json()["id"]
    assert all(item["project_id"] != mine for item in server.get("/api/edits/recent").json()["items"])
