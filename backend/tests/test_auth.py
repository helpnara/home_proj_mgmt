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


def test_guest_cannot_read_project_files(home):
    """가정용 TODO 48 — 일 폴더의 파일 길(`/files/…`, `/api/` 밖)도 로그인 전에는 닫혀 있다. 폴더 · 파일 이름을 짐작해도 읽지 못한다."""
    server, stranger, mom = home["server"], home["stranger"], home["mom"]
    made = server.post("/api/projects", json={"title": "통장 정리", "status": "in_progress"}).json()
    assert server.post(f"/api/projects/{made['id']}/entries", json={"title": "비밀번호 메모", "body": "1234"}).status_code == 201
    folder = server.get(f"/api/projects/{made['id']}").json()["dir_name"]
    log = next((get_settings().projects_dir / folder / "logs").glob("*.md")).name
    assert server.get(f"/files/{folder}/index.md").status_code == 200          # 서버 PC 는 본다
    closed = stranger.get(f"/files/{folder}/index.md")
    assert closed.status_code == 401 and closed.json()["login"] is True and "통장" not in closed.text
    assert server.get(f"/files/{folder}/logs/{log}").status_code == 200
    assert stranger.get(f"/files/{folder}/logs/{log}").status_code == 401
    assert stranger.get("/files/없는-폴더/index.md").status_code == 401         # 있는지 없는지도 알려 주지 않는다
    assert _login(mom, "엄마", "mom-1234").status_code == 200
    assert mom.get(f"/files/{folder}/index.md").status_code == 200               # 로그인하면 본다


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
    # 가정용 TODO 38 — 어느 일에나 새 일지를 쓰지만, 남이 담당인 일의 개요 · 상태는 못 고친다
    made = kid.post(f"/api/projects/{home['project']}/entries", json={"title": "실리콘 사 옴"})
    assert made.status_code == 201 and made.json()["author"] == "아이"
    assert kid.patch(f"/api/projects/{home['project']}", json={"status": "on_hold"}).status_code == 403
    # 새 일은 만든다 — 만든 사람이 담당에 든다(그래야 자기가 만든 일을 고친다)
    mine = kid.post("/api/projects", json={"title": "숙제 정리", "status": "planned"})
    assert mine.status_code in (200, 201) and "아이" in mine.json()["owners"]
    assert kid.patch(f"/api/projects/{mine.json()['id']}", json={"status": "in_progress"}).status_code == 200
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


# ── 가정용 TODO 38 — 자격별 권한 · 메모는 게시판 댓글처럼 ─────────────────────────
def test_family_member_changes_only_own_writing(home):
    """구성원은 본인이 쓴 일지 · 메모 · 첨부와 담당인 일만 고친다. 대표(로그인)와 관리자(서버 PC)는 모두."""
    import io

    server, mom, kid = home["server"], home["mom"], home["kid"]
    _login(mom, "엄마", "mom-1234"); _login(kid, "아이", "kid-1234")
    pid = home["project"]                       # 담당: 엄마
    dads = server.post(f"/api/projects/{pid}/entries", json={"title": "아빠 일지", "body": "- [ ] 실리콘 사기\n- [ ] 환풍기 닦기"}).json()
    kids = kid.post(f"/api/projects/{pid}/entries", json={"title": "아이 일지", "body": "내가 씀"}).json()
    # 남이 쓴 일지 — 고치기 · 지우기 · 옮기기 · 첨부 모두 403 (까닭은 한국어)
    denied = kid.patch(f"/api/entries/{dads['id']}", json={"title": "몰래"})
    assert denied.status_code == 403 and "본인이 쓴 것만" in denied.json()["detail"]
    assert kid.delete(f"/api/entries/{dads['id']}").status_code == 403
    assert kid.post(f"/api/entries/{dads['id']}/move", json={"project_id": pid}).status_code == 403
    files = {"file": ("a.txt", io.BytesIO(b"x"), "text/plain")}
    assert kid.post(f"/api/entries/{dads['id']}/attachments", files=files).status_code == 403
    # 자기가 쓴 일지 — 고치고 첨부를 붙이고 지운다
    assert kid.patch(f"/api/entries/{kids['id']}", json={"title": "아이 일지 고침"}).status_code == 200
    up = kid.post(f"/api/entries/{kids['id']}/attachments", files={"file": ("a.txt", io.BytesIO(b"x"), "text/plain")})
    assert up.status_code == 201
    # 남의 일지에 붙은 첨부는 못 지우고, 자기 것은 지운다
    dads_file = server.post(f"/api/entries/{dads['id']}/attachments", files={"file": ("b.txt", io.BytesIO(b"y"), "text/plain")}).json()
    assert kid.delete(f"/api/attachments/{dads_file['id']}").status_code == 403
    assert kid.delete(f"/api/attachments/{up.json()['id']}").status_code == 204
    # 담당이 아닌 일 — 개요 · 정리 · 일의 첨부 403, 일 지우기 · 여러 개 한꺼번에 · 되살리기는 대표 · 관리자만
    assert "담당인 일만" in kid.patch(f"/api/projects/{pid}", json={"summary": "몰래"}).json()["detail"]
    assert kid.post(f"/api/projects/{pid}/reports/draft", json={}).status_code == 403
    assert kid.post(f"/api/projects/{pid}/attachments", files=files).status_code == 403
    for call in (kid.post(f"/api/projects/{pid}/archive"), kid.post("/api/projects/bulk", json={"ids": [pid], "changes": {}}),
                 kid.post("/api/trash/x/restore"), kid.post("/api/versions/restore", json={"path": "없는 폴더/a.md", "stamp": "b"})):
        assert call.status_code == 403 and "대표 · 관리자만" in call.json()["detail"]
    # 이전 버전으로 되돌리기 — 남이 쓴 일지 · 담당이 아닌 일의 개요는 403, 자기 일지는 길이 열린다(없는 판이라 404)
    folder = server.get(f"/api/projects/{pid}").json()["dir_name"]
    rels = {row["id"]: row["rel_path"] for row in server.get(f"/api/projects/{pid}/entries").json()}
    assert kid.post("/api/versions/restore", json={"path": f"projects/{folder}/{rels[dads['id']]}", "stamp": "x"}).status_code == 403
    assert kid.post("/api/versions/restore", json={"path": f"projects/{folder}/project.md", "stamp": "x"}).status_code == 403
    assert kid.post("/api/versions/restore", json={"path": f"projects/{folder}/{rels[kids['id']]}", "stamp": "x"}).status_code == 404
    # 가정용 TODO 107 — 할 일 체크는 **담당 또는 그 일지를 쓴 사람**(대표 · 관리자는 모두). 담당도 아니고 쓰지도 않았으면 403
    denied = kid.post(f"/api/entries/{dads['id']}/task", json={"line": 0, "checked": True, "expect": "- [ ] 실리콘 사기"})
    assert denied.status_code == 403 and "담당이나 그 일지를 쓴 사람" in denied.json()["detail"]
    assert kid.post(f"/api/projects/{pid}/task", json={"line": 0, "checked": True}).status_code == 403          # 개요의 할 일은 담당만
    # 자기가 쓴 일지의 할 일은 담당이 아니어도 체크한다 — 글은 그대로, [ ] 만 [x] 로
    own = kid.post(f"/api/projects/{pid}/entries", json={"title": "아이 할 일", "body": "- [ ] 방 치우기"}).json()
    done = kid.post(f"/api/entries/{own['id']}/task", json={"line": 0, "checked": True, "text": "방 치우기"})
    assert done.status_code == 200 and done.json()["body"].startswith("- [x] 방 치우기")
    # 대표(로그인한 엄마)는 남의 것도 — 화면이 본 줄(줄 전체 · 할 일의 글)과 다르면 409
    checked = mom.post(f"/api/entries/{dads['id']}/task", json={"line": 0, "checked": True, "expect": "- [ ] 실리콘 사기"})
    assert checked.status_code == 200 and checked.json()["body"].startswith("- [x] 실리콘 사기\n- [ ] 환풍기 닦기")
    assert mom.post(f"/api/entries/{dads['id']}/task", json={"line": 1, "checked": True, "expect": "- [ ] 다른 글"}).status_code == 409
    assert mom.post(f"/api/entries/{dads['id']}/task", json={"line": 1, "checked": True, "text": "다른 글"}).status_code == 409
    assert mom.post(f"/api/entries/{dads['id']}/task", json={"line": 9, "checked": True}).status_code == 409
    # 대표(로그인한 엄마)와 관리자(서버 PC)는 남의 것도 모두 고친다
    assert mom.patch(f"/api/entries/{dads['id']}", json={"title": "엄마가 고침"}).status_code == 200
    assert mom.patch(f"/api/entries/{kids['id']}", json={"title": "엄마가 고침 2"}).status_code == 200
    assert server.delete(f"/api/entries/{kids['id']}").status_code == 204
    # 담당이 되면 그 일의 개요 · 정리를 고친다
    assert server.patch(f"/api/projects/{pid}", json={"owners": ["엄마", "아이"]}).status_code == 200
    assert kid.patch(f"/api/projects/{pid}", json={"summary": "이제 됨"}).status_code == 200
    assert kid.post(f"/api/projects/{pid}/reports/draft", json={}).status_code == 201
    # 담당이 되면 남이 쓴 일지의 할 일도 체크한다 (가정용 TODO 107)
    assert kid.post(f"/api/entries/{dads['id']}/task", json={"line": 1, "checked": True, "text": "환풍기 닦기"}).status_code == 200


def test_memos_are_threaded_like_board_comments(home):
    """메모가 여럿이어도 메모마다 답이 달린다 — 답은 자기가 답한 메모 바로 아래. 구성원은 자기가 쓴 줄만 고치고 지운다."""
    server, mom, kid = home["server"], home["mom"], home["kid"]
    _login(mom, "엄마", "mom-1234"); _login(kid, "아이", "kid-1234")
    entry = kid.post(f"/api/projects/{home['project']}/entries", json={"title": "숙소 예약", "body": "예약함"}).json()
    eid = entry["id"]
    assert server.post(f"/api/entries/{eid}/memo", json={"text": "얼마였어?"}).status_code == 200      # 0
    assert server.post(f"/api/entries/{eid}/memo", json={"text": "조식 포함이야?"}).status_code == 200  # 1
    # 내가 쓴 일지에 달린 메모 둘 — 둘 다 내 할 일의 답할 메모(담당이 아닌 일이어도)
    memos = kid.get("/api/projects/my-work").json()["memos_open"]
    assert [(m["memo"], m["index"]) for m in memos] == [("얼마였어?", 0), ("조식 포함이야?", 1)]
    # 첫 메모에 답한다 — 둘째 메모 **위**(첫 메모 바로 아래)에 붙는다
    body = kid.post(f"/api/entries/{eid}/memo/0/answer", json={"text": "40만원", "expect": "얼마였어?"}).json()["body"]
    lines = [line for line in body.splitlines() if line.startswith(">")]
    assert ["얼마였어?" in lines[0], "40만원" in lines[1] and "아이" in lines[1], "조식 포함이야?" in lines[2]] == [True] * 3
    assert [m["memo"] for m in kid.get("/api/projects/my-work").json()["memos_open"]] == ["조식 포함이야?"]
    # 같은 메모에 답이 또 달리면 앞선 답 뒤에. 메모 번호는 줄 차례라 둘째 메모는 이제 3번
    body = mom.post(f"/api/entries/{eid}/memo/0/answer", json={"text": "생각보다 싸네"}).json()["body"]
    lines = [line for line in body.splitlines() if line.startswith(">")]
    assert "생각보다 싸네" in lines[2] and "조식 포함이야?" in lines[3]
    assert kid.post(f"/api/entries/{eid}/memo/3/answer", json={"text": "응", "expect": "옛 글"}).status_code == 409   # 그 사이 바뀜
    assert kid.post(f"/api/entries/{eid}/memo/9/answer", json={"text": "응"}).status_code == 409
    assert kid.post(f"/api/entries/{eid}/memo/3/answer", json={"text": "응, 포함"}).status_code == 200
    assert kid.get("/api/projects/my-work").json()["memos_open"] == []
    # 구성원은 남이 쓴 메모 · 답을 못 고치고 못 지운다 — 자기 답은 된다
    assert kid.patch(f"/api/entries/{eid}/memo/0", json={"text": "몰래"}).status_code == 403
    assert kid.delete(f"/api/entries/{eid}/memo/2").status_code == 403            # 엄마의 답
    assert "40만원쯤" in kid.patch(f"/api/entries/{eid}/memo/1", json={"text": "40만원쯤"}).json()["body"]
    # 구성원도 메모를 남긴다(가족 누구나). 답이 달린 자기 메모는 못 지우고, 답이 없으면 지운다
    assert kid.post(f"/api/entries/{eid}/memo", json={"text": "취소 수수료 있대"}).status_code == 200   # 5
    assert server.post(f"/api/entries/{eid}/memo/5/answer", json={"text": "알았어"}).status_code == 200  # 6
    stuck = kid.delete(f"/api/entries/{eid}/memo/5")
    assert stuck.status_code == 403 and "답이 달린 메모" in stuck.json()["detail"]
    assert kid.post(f"/api/entries/{eid}/memo", json={"text": "지울 메모"}).status_code == 200          # 7
    assert "지울 메모" not in kid.delete(f"/api/entries/{eid}/memo/7").json()["body"]
    # 대표 · 관리자가 답이 달린 메모를 지우면 그 답도 함께 지운다(남은 답이 앞 메모의 답처럼 보이지 않게)
    body = mom.delete(f"/api/entries/{eid}/memo/0").json()["body"]
    assert "얼마였어?" not in body and "40만원쯤" not in body and "생각보다 싸네" not in body and "조식 포함이야?" in body
    assert body.startswith("예약함")


def test_family_requests_done_or_hold_instead_of_setting_it(home):
    """가정용 TODO 80 — 구성원은 맡은 일이라도 완료 · 보류 · 중단을 직접 정하지 않는다. [상태 요청]으로 대표에게."""
    kid = home["kid"]
    _login(kid, "아이", "kid-1234")
    mine = kid.post("/api/projects", json={"title": "방 정리", "status": "planned"}).json()
    assert kid.patch(f"/api/projects/{mine['id']}", json={"status": "in_progress"}).status_code == 200   # 시작은 직접
    for status in ("done", "on_hold", "dropped"):
        denied = kid.patch(f"/api/projects/{mine['id']}", json={"status": status})
        assert denied.status_code == 403 and "상태 요청" in denied.json()["detail"], (status, denied.text)
    # 다른 칸만 고친 저장(상태는 그대로)은 된다
    assert kid.patch(f"/api/projects/{mine['id']}", json={"status": "in_progress", "title": "방 정리 — 책상"}).status_code == 200
    made = kid.post(f"/api/projects/{mine['id']}/request", json={"kind": "done", "note": "다 치웠어요"})
    assert made.status_code == 201, made.text
    server = home["server"]
    pending = server.get("/api/projects/requests/pending").json()["items"]
    assert any(item["project_id"] == mine["id"] and item["kind"] == "done" and item["author"] == "아이" for item in pending)
    # 대표는 직접 바꾼다 — 요청도 내려간다
    assert server.patch(f"/api/projects/{mine['id']}", json={"status": "done"}).status_code == 200
    assert not any(item["project_id"] == mine["id"] for item in server.get("/api/projects/requests/pending").json()["items"])


def test_82_family_can_start_or_postpone_own_planned_work(home):
    """가정용 TODO 82 (기업용 513) — 시작일이 지난 예정 일: 담당 구성원도 홈에서 [진행 중으로] · [시작일 미루기] 를 직접 한다. 남의 일은 못 한다."""
    kid, server = home["kid"], home["server"]
    _login(kid, "아이", "kid-1234")
    mine = kid.post("/api/projects", json={"title": "화분 갈이", "status": "planned", "start_date": "2026-01-05"}).json()
    other = server.post("/api/projects", json={"title": "보험 갱신", "status": "planned", "start_date": "2026-01-06"}).json()
    items = {item["id"] for item in kid.get("/api/home").json()["this_week"]["start_due"]["items"]}
    assert {mine["id"], other["id"]} <= items
    assert kid.patch(f"/api/projects/{mine['id']}", json={"start_date": "2099-01-05"}).status_code == 200
    assert mine["id"] not in {item["id"] for item in kid.get("/api/home").json()["this_week"]["start_due"]["items"]}
    assert kid.patch(f"/api/projects/{mine['id']}", json={"status": "in_progress"}).status_code == 200
    assert kid.patch(f"/api/projects/{other['id']}", json={"status": "in_progress"}).status_code == 403
