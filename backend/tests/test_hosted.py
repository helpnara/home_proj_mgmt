"""인터넷 서버 모드 (가정용 TODO 41) — `MD_MGMT_HOSTED=1`. 서버 PC 가 없다: 모두 로그인, 가장 높은 자격은 대표.

처음 한 번과 대표가 비밀번호를 잃었을 때는 **설치 열쇠**(`MD_MGMT_SETUP_KEY`)가 서버 PC 앞에 앉는 것을 대신한다.
집 PC 판(이 환경 변수가 없을 때)은 아무것도 달라지지 않는다 — 맨 아래 시험이 그것을 본다.
"""
from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings

pytestmark = pytest.mark.login

KEY = "설치열쇠-0123456789abcdefghij"
BASE = "https://slowfamily.onrender.com"


def _client(app, ip="203.0.113.10"):
    # 프록시 뒤 — 연결의 주소는 프록시(10.x), 실제 주소는 머리글에. https 로 불러야 Secure 쿠키가 돌아온다
    client = TestClient(app, base_url=BASE, client=("10.20.0.5", 40000), headers={"x-forwarded-for": ip})
    client.__enter__()
    return client


@pytest.fixture(autouse=True)
def _no_forced_second_step(monkeypatch):
    """가정용 TODO 58 — 이 파일은 2단계 인증이 생기기 전의 흐름(비밀번호 한 걸음)을 본다. 대표에게 2단계를 반드시 켜게 하는 것은
    `test_second.py` 가 본다. 여기서는 그 강제만 끈다(켠 사람에게 코드를 묻는 것은 그대로다)."""
    from app.services import second

    monkeypatch.setattr(second, "LEADER_REQUIRED", False)


@pytest.fixture()
def cloud(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "data" / "vault"))
    monkeypatch.setenv("MD_MGMT_HOSTED", "1")
    monkeypatch.setenv("MD_MGMT_SETUP_KEY", KEY)
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "slowfamily.onrender.com")
    monkeypatch.delenv("MD_MGMT_SHARE", raising=False)
    monkeypatch.delenv("MD_MGMT_BACKUP_DIR", raising=False)
    get_settings.cache_clear()
    from app import readcache, who
    from app.services import auth, setup

    who.forget()
    auth.forget_failures()
    setup.forget_failures()
    from app.main import app

    made = []

    def make(ip="203.0.113.10"):
        made.append(_client(app, ip))
        return made[-1]

    yield make
    for client in made:
        client.__exit__(None, None, None)
    auth.forget_failures()
    setup.forget_failures()
    who.forget()
    readcache.bump()
    get_settings.cache_clear()


def _setup(make, name="아빠", password="Papa-seoul-77"):
    """설치 열쇠 → 대표 정하기. 대표로 로그인된 클라이언트를 돌려준다."""
    client = make()
    assert client.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    done = client.post("/api/setup/leader", json={"name": name, "password": password})
    assert done.status_code == 200, done.text
    return client


# ── 서버 PC 가 없다 ────────────────────────────────────────────────────────
def test_nobody_is_the_server_pc(cloud):
    """같은 기계에서 온 요청도 손님이다 — 집 PC 판이라면 로그인 없이 관리자였을 자리."""
    from app.main import app

    local = TestClient(app, base_url=BASE, client=("127.0.0.1", 50000))
    with local:
        me = local.get("/api/me").json()
        assert me["role"] == "guest" and me["hosted"] is True
        assert local.get("/api/projects").status_code == 401
        assert local.put("/api/people", json={"people": [{"name": "몰래", "role": "admin"}]}).status_code == 401


def test_health_and_robots_need_no_login(cloud):
    guest = cloud()
    assert guest.get("/healthz").json() == {"ok": True}
    robots = guest.get("/robots.txt")
    assert robots.status_code == 200 and "Disallow: /" in robots.text
    # 이름이 무엇으로 오든(앞단 프록시의 상태 점검) 살아 있다고 답한다
    assert guest.get("/healthz", headers={"host": "10.20.0.9:10000"}).status_code == 200


def test_project_files_need_a_login(cloud):
    """가정용 TODO 48 — 인터넷 서버: 일 폴더의 파일(`/files/…`)은 로그인한 사람만. 로그인 전 · 설치 열쇠만 넣은 사람에게는 닫힌다.

    예전에는 `/api/` 밖이라 화면 파일처럼 누구에게나 나갔다 — 폴더 이름(번호 + 일 이름)과 파일 이름(index.md · 날짜-제목.md)을
    짐작하면 로그인 없이 일지와 첨부를 읽을 수 있었다."""
    papa = _setup(cloud)
    made = papa.post("/api/projects", json={"title": "통장 정리", "owners": ["아빠"], "status": "in_progress"}).json()
    assert papa.post(f"/api/projects/{made['id']}/entries", json={"title": "비밀번호 메모", "body": "1234-5678"}).status_code == 201
    folder = papa.get(f"/api/projects/{made['id']}").json()["dir_name"]
    log = next((get_settings().projects_dir / folder / "logs").glob("*.md")).name
    assert "1234-5678" in papa.get(f"/files/{folder}/logs/{log}").text      # 로그인한 사람은 본다(본문의 링크 · 그림)
    guest = cloud("198.51.100.77")
    for path in (f"/files/{folder}/index.md", f"/files/{folder}/logs/{log}", "/files/없는-폴더/index.md"):
        answer = guest.get(path)
        assert answer.status_code == 401 and answer.json()["login"] is True, path
        assert "1234-5678" not in answer.text and "통장" not in answer.text
    keyed = cloud("198.51.100.78")
    assert keyed.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    assert keyed.get(f"/files/{folder}/index.md").status_code == 403                    # 설치 열쇠는 자료를 읽지 못한다
    assert guest.get("/").status_code == 200                                             # 화면 파일(로그인 화면)은 그대로 열린다


def test_security_headers(cloud):
    guest = cloud()
    page = guest.get("/api/me")
    assert page.headers["strict-transport-security"].startswith("max-age=")
    assert page.headers["x-content-type-options"] == "nosniff"
    assert page.headers["x-frame-options"] == "DENY"
    assert "noindex" in page.headers["x-robots-tag"]
    assert "no-cache" in page.headers["cache-control"]
    # 가정용 TODO 48 — 무엇을 어디서 불러올 수 있나(CSP): 스크립트는 이 서버의 파일(과 화면 파일에 끼워 넣은 한 토막의 해시)뿐
    policy = dict(part.strip().split(" ", 1) for part in page.headers["content-security-policy"].split(";"))
    assert policy["default-src"] == "'self'" and policy["object-src"] == "'none'" and policy["frame-ancestors"] == "'none'"
    assert policy["script-src"].startswith("'self'") and "unsafe-inline" not in policy["script-src"] and "unsafe-eval" not in policy["script-src"]
    assert policy["connect-src"] == "'self'" and policy["form-action"] == "'self'" and policy["base-uri"] == "'self'"
    # 개발 서버용 허용 머리글(CORS)은 인터넷 서버에서 나가지 않는다
    probe = guest.get("/api/me", headers={"origin": "http://localhost:5173"})
    assert "access-control-allow-origin" not in probe.headers


def test_csp_allows_the_inline_script_of_the_page(cloud):
    """화면 파일(index.html)에 끼워 넣은 스크립트(흰 화면 안내)는 그 내용의 해시로만 허락한다 — 내용이 바뀌면 해시도 따라 바뀐다."""
    import base64
    import hashlib
    import re

    from app.main import FRONTEND_DIST

    page = (FRONTEND_DIST / "index.html").read_text(encoding="utf-8")
    inline = re.findall(r"<script>(.*?)</script>", page, flags=re.S)
    assert inline, "끼워 넣은 스크립트가 없으면 이 시험을 지운다"
    policy = cloud().get("/").headers["content-security-policy"]
    for body in inline:
        assert "'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'" in policy


def test_names_are_not_listed(cloud):
    """누구나 여는 주소다 — 로그인 화면에 가족 이름을 내주지 않는다."""
    _setup(cloud)
    body = cloud().get("/api/auth/names").json()
    assert body["names"] == [] and body["typed"] is True and body["min_length"] == 10


# ── 처음 설정 — 설치 열쇠 ──────────────────────────────────────────────────
def test_setup_state_and_wrong_key(cloud):
    guest = cloud()
    state = guest.get("/api/setup/state").json()
    assert state == {"hosted": True, "needed": True, "available": True, "unlocked": False}
    wrong = guest.post("/api/setup/unlock", json={"key": "아무거나-열쇠-아님-1234"})
    assert wrong.status_code == 401 and "설치 열쇠" in wrong.json()["detail"]
    # 열쇠 없이는 대표를 정하지 못한다
    assert guest.post("/api/setup/leader", json={"name": "몰래", "password": "Sneaky-pass-1"}).status_code in (401, 403)
    assert guest.get("/api/setup/people").status_code in (401, 403)


def test_setup_key_lockout(cloud):
    guest = cloud("198.51.100.7")
    for _ in range(5):
        assert guest.post("/api/setup/unlock", json={"key": "틀린-열쇠-0123456789"}).status_code == 401
    locked = guest.post("/api/setup/unlock", json={"key": KEY})
    assert locked.status_code == 429          # 맞는 열쇠여도 10분은 받지 않는다
    assert cloud("198.51.100.8").post("/api/setup/unlock", json={"key": KEY}).status_code == 200   # 다른 주소는 된다


def test_short_setup_key_closes_setup(cloud, monkeypatch):
    monkeypatch.setenv("MD_MGMT_SETUP_KEY", "short")
    guest = cloud()
    assert guest.get("/api/setup/state").json()["available"] is False
    assert guest.post("/api/setup/unlock", json={"key": "short"}).status_code == 403


def test_setup_role_reads_nothing(cloud):
    client = cloud()
    assert client.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    me = client.get("/api/me").json()
    assert me["role"] == "setup" and me["login"] is False
    assert client.get("/api/setup/state").json()["unlocked"] is True
    # 설정 쿠키로는 자료를 읽지도 쓰지도 못한다 — 설정 끝점과 되살리기만
    for path in ("/api/projects", "/api/meta", "/api/settings", "/api/people", "/api/home", "/api/backup"):
        assert client.get(path).status_code == 403, path
    assert client.post("/api/projects", json={"title": "몰래"}).status_code == 403
    assert client.get("/api/setup/people").json()["people"] == []
    # 되살리기 끝점에는 닿는다(zip 이 아니라서 400 — 403 이 아니다)
    bad = client.post("/api/backup/restore/inspect", content=b"not a zip", headers={"x-filename": "x.zip"})
    assert bad.status_code == 400


def test_setup_makes_the_first_leader(cloud):
    client = cloud()
    client.post("/api/setup/unlock", json={"key": KEY})
    # 가정용 TODO 45 — 10자 이상 · 영문 대문자 · 소문자 · 숫자 · 특수문자를 모두. 빠진 것을 말해 준다
    for password, missing, present in [
        ("Pa-1", "10자 이상", "숫자"),                   # 짧다(나머지는 맞음)
        ("papa-seoul-77", "영문 대문자", "특수문자"),      # 예전 규칙(8자 이상)으로는 됐던 것
        ("PAPA-SEOUL-77", "영문 소문자", "영문 대문자"),
        ("Papa-seoul-xx", "숫자", "영문 소문자"),
        ("PapaSeoul1977", "특수문자", "10자 이상"),
        ("12345678", "영문 대문자", None),
    ]:
        refused = client.post("/api/setup/leader", json={"name": "아빠", "password": password})
        assert refused.status_code == 400, password
        gaps = refused.json()["detail"].split("빠진 것:")[1]
        assert missing in gaps and (present is None or present not in gaps), (password, gaps)
    assert client.get("/api/setup/state").json()["needed"] is True     # 실패한 시도는 아무것도 남기지 않는다
    assert client.get("/api/setup/people").json()["people"] == []
    done = client.post("/api/setup/leader", json={"name": "아빠", "password": "Papa-seoul-77"})
    assert done.status_code == 200 and done.json() == {"name": "아빠", "role": "leader"}
    # 그 자리에서 대표로 로그인 — 설정 쿠키는 사라졌다
    me = client.get("/api/me").json()
    assert me["role"] == "leader" and me["name"] == "아빠" and me["login"] is True
    assert client.get("/api/setup/state").json() == {"hosted": True, "needed": False, "available": True, "unlocked": False}
    assert client.get("/api/projects").status_code == 200
    cookie = done.headers["set-cookie"]
    assert "Secure" in cookie and "HttpOnly" in cookie


def test_setup_key_resets_a_lost_leader_password(cloud):
    """대표가 비밀번호를 잃었다 — 설치 열쇠로 다시 정한다(집 PC 판의 "서버 PC 에서 새로 정해 주기")."""
    _setup(cloud)
    again = cloud()
    assert again.post("/api/setup/unlock", json={"key": KEY}).json() == {"unlocked": True, "needed": False}
    people = again.get("/api/setup/people").json()["people"]
    assert people == [{"name": "아빠", "role": "admin", "has_password": True}]
    assert again.post("/api/setup/leader", json={"name": "아빠", "password": "New-papa-pass-9"}).status_code == 200
    fresh = cloud()
    assert fresh.post("/api/auth/login", json={"name": "아빠", "password": "Papa-seoul-77"}).status_code == 401
    assert fresh.post("/api/auth/login", json={"name": "아빠", "password": "New-papa-pass-9"}).status_code == 200


# ── 대표 · 구성원 · 보기만 ─────────────────────────────────────────────────
def _family(make):
    papa = _setup(make)
    assert papa.put("/api/people", json={"people": [
        {"name": "아빠", "role": "admin"}, {"name": "엄마", "role": "member"}, {"name": "할머니", "role": "viewer"}]}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "엄마", "password": "Mom-busan-88"}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "할머니", "password": "Gm-daegu-99!"}).status_code == 200
    return papa


def _login(make, name, password, ip="203.0.113.20"):
    client = make(ip)
    answer = client.post("/api/auth/login", json={"name": name, "password": password})
    assert answer.status_code == 200, answer.text
    return client


def test_leader_does_what_the_server_pc_did_but_not_server_things(cloud):
    papa = _family(cloud)
    project = papa.post("/api/projects", json={"title": "욕실 수리", "owners": ["아빠"], "status": "in_progress"})
    assert project.status_code == 201
    # 서버 PC 의 일 — 인터넷 서버에는 없다(누구에게든 404)
    for method, path in (("get", "/api/folders"), ("get", "/api/update"), ("post", "/api/update"),
                         ("get", "/api/settings/autostart"), ("post", "/api/mode")):
        answer = getattr(papa, method)(path, **({"json": {}} if method == "post" else {}))
        assert answer.status_code == 404, (path, answer.status_code)
        assert "인터넷 서버" in answer.json()["detail"]
    assert papa.get("/api/update/progress").json() == {"phase": "idle"}
    # 자동 백업 폴더 같은 서버 칸은 바꾸지 못한다(고정)
    assert papa.put("/api/settings", json={"backup_keep": 30}).status_code == 403
    assert papa.put("/api/settings", json={"report_cycle_days": 14}).status_code == 200


def test_member_and_viewer_keep_their_limits(cloud):
    papa = _family(cloud)
    project = papa.post("/api/projects", json={"title": "욕실 수리", "owners": ["아빠"], "status": "in_progress"}).json()["id"]
    mom = _login(cloud, "엄마", "Mom-busan-88")
    assert mom.get("/api/me").json()["role"] == "family"
    assert mom.post(f"/api/projects/{project}/entries", json={"title": "견적", "body": "받음"}).status_code == 201
    assert mom.patch(f"/api/projects/{project}", json={"status": "done"}).status_code == 403   # 담당이 아니다
    assert mom.put("/api/people", json={"people": []}).status_code == 403
    assert mom.post("/api/backup/restore/inspect", content=b"x").status_code == 403
    grandma = _login(cloud, "할머니", "Gm-daegu-99!", ip="203.0.113.30")
    assert grandma.get("/api/projects").status_code == 200
    assert grandma.post(f"/api/projects/{project}/entries", json={"title": "x", "body": "y"}).status_code == 403
    # 보기만 자격도 로그아웃은 된다
    assert grandma.post("/api/auth/logout").status_code == 200
    assert grandma.get("/api/me").json()["role"] == "guest"


def test_last_leader_password_cannot_be_cleared(cloud):
    papa = _family(cloud)
    stuck = papa.post("/api/people/password", json={"name": "아빠", "password": None})
    assert stuck.status_code == 400 and "대표" in stuck.json()["detail"]
    assert papa.post("/api/people/password", json={"name": "엄마", "password": None}).status_code == 200


# ── 비밀번호 ───────────────────────────────────────────────────────────────
def test_short_password_from_home_pc_must_be_changed(cloud):
    """집 PC 판에서 정한 4~7자 비밀번호 — 맞아도 그대로는 못 들어온다. 그 자리에서 새로 정한다."""
    _family(cloud)
    from app.services import auth

    # 옮겨 온 자료에 든 짧은 비밀번호(집 PC 판의 규칙으로 저장된 것)를 흉내 낸다
    data = auth._load()
    data["users"]["엄마"] = {"hash": auth.hash_password("mom1"), "stamp": "옛도장"}
    auth._save(data)
    mom = cloud("203.0.113.40")
    first = mom.post("/api/auth/login", json={"name": "엄마", "password": "mom1"})
    assert first.status_code == 200 and first.json() == {"name": "엄마", "change": True, "min_length": 10}
    assert "set-cookie" not in first.headers
    assert mom.get("/api/me").json()["role"] == "guest"
    # 새 비밀번호 — 지금 것을 한 번 더 확인한다
    assert mom.post("/api/auth/password", json={"name": "엄마", "current": "틀림", "new": "Mom-busan-88"}).status_code == 401
    assert mom.post("/api/auth/password", json={"name": "엄마", "current": "mom1", "new": "short"}).status_code == 400
    changed = mom.post("/api/auth/password", json={"name": "엄마", "current": "mom1", "new": "Mom-busan-88"})
    assert changed.status_code == 200 and changed.json()["role"] == "family"
    assert mom.get("/api/me").json()["name"] == "엄마"


def test_password_from_before_the_rule_must_be_changed_but_a_good_one_logs_in(cloud):
    """가정용 TODO 45 — 규칙이 생기기 전에 정한 비밀번호(8자 이상이지만 대문자가 없다)는 맞아도 그 자리에서 새로 정하게 한다.
    규칙에 맞는 비밀번호는 평소처럼 들어온다(사용자 결정: "부합하지 않는 경우에 한해서 … 부합하는 경우는 평상시처럼")."""
    _family(cloud)
    from app.services import auth

    data = auth._load()
    data["users"]["엄마"] = {"hash": auth.hash_password("mom-busan-88"), "stamp": "옛도장"}
    auth._save(data)
    mom = cloud("203.0.113.61")
    first = mom.post("/api/auth/login", json={"name": "엄마", "password": "mom-busan-88"})
    assert first.status_code == 200 and first.json()["change"] is True
    assert "set-cookie" not in first.headers and mom.get("/api/me").json()["role"] == "guest"   # 아직 들어온 것이 아니다
    # 새 비밀번호도 규칙을 지켜야 한다
    weak = mom.post("/api/auth/password", json={"name": "엄마", "current": "mom-busan-88", "new": "mom-busan-99"})
    assert weak.status_code == 400 and "영문 대문자" in weak.json()["detail"]
    assert mom.post("/api/auth/password", json={"name": "엄마", "current": "mom-busan-88", "new": "Mom-busan-99!"}).status_code == 200
    assert mom.get("/api/me").json()["name"] == "엄마"
    # 규칙에 맞는 비밀번호는 바로 들어온다
    again = cloud("203.0.113.62").post("/api/auth/login", json={"name": "엄마", "password": "Mom-busan-99!"})
    assert again.status_code == 200 and "change" not in again.json()
    papa = cloud("203.0.113.63").post("/api/auth/login", json={"name": "아빠", "password": "Papa-seoul-77"})
    assert papa.status_code == 200 and "change" not in papa.json()


def test_change_my_password_logs_out_my_other_devices(cloud):
    _family(cloud)
    phone = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.41")
    laptop = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.42")
    # 로그인한 사람은 이름을 보내도 자기 것만 바꾼다
    sneaky = phone.post("/api/auth/password", json={"name": "아빠", "current": "Mom-busan-88", "new": "Takeover-pass-1"})
    assert sneaky.status_code == 200 and sneaky.json()["name"] == "엄마"
    assert phone.get("/api/me").json()["name"] == "엄마"        # 바꾼 기기는 이어진다
    assert laptop.get("/api/me").json()["role"] == "guest"      # 다른 기기는 로그아웃
    assert _login(cloud, "아빠", "Papa-seoul-77", ip="203.0.113.43").get("/api/me").json()["role"] == "leader"
    same = phone.post("/api/auth/password", json={"current": "Takeover-pass-1", "new": "Takeover-pass-1"})
    assert same.status_code == 400


def test_logout_throws_the_token_away(cloud):
    """가정용 TODO 48 — 로그아웃하면 그 기기의 로그인 표는 서버에서도 버린다. 누가 쿠키 값을 베껴 갔어도 로그아웃 뒤에는 통하지 않는다.
    같은 사람의 다른 기기는 그대로다."""
    _family(cloud)
    from app.services import auth

    phone = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.71")
    laptop = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.72")
    copied = phone.cookies.get(auth.COOKIE)
    assert copied and auth.read_token(copied) == "엄마"
    assert phone.post("/api/auth/logout").status_code == 200
    assert auth.read_token(copied) is None                              # 베껴 둔 값으로는 못 들어온다
    thief = cloud("198.51.100.90")
    thief.cookies.set(auth.COOKIE, copied)
    assert thief.get("/api/me").json()["role"] == "guest"
    assert laptop.get("/api/me").json()["name"] == "엄마"                # 다른 기기는 그대로
    # 버린 표는 만료일이 지나면 목록에서도 사라진다(끝없이 쌓이지 않는다)
    later = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.73")
    token = later.cookies.get(auth.COOKIE)
    import time

    assert auth.revoke(token, now=time.time() + auth.MAX_AGE + 5) is False   # 이미 만료된 표
    assert auth.revoke(token) is True
    assert len(auth._load()["revoked"]) == 2
    assert auth.revoke("가짜.표.입니다.x") is False


def test_old_password_hash_is_rewritten_on_login(cloud, monkeypatch):
    """가정용 TODO 48 — 해시 반복 횟수를 올렸다(60만). 예전 횟수로 저장된 비밀번호는 맞게 로그인한 순간 지금 횟수로 다시 적는다 —
    도장은 그대로라 다른 기기의 로그인은 이어진다."""
    from app.services import auth

    assert auth.ITERATIONS == 2_000          # 시험에서는 줄여 둔 값(conftest)
    import importlib

    source = importlib.import_module("app.services.auth").__dict__
    assert "600_000" in open(source["__file__"], encoding="utf-8").read()   # 실제 값은 60만
    _family(cloud)
    other = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.81")
    data = auth._load()
    monkeypatch.setattr(auth, "ITERATIONS", 500)
    data["users"]["엄마"]["hash"] = auth.hash_password("Mom-busan-88")    # 옛 횟수(500)로 저장된 것
    auth._save(data)
    monkeypatch.setattr(auth, "ITERATIONS", 2_000)
    stamp = auth._load()["users"]["엄마"]["stamp"]
    assert auth._load()["users"]["엄마"]["hash"].split("$")[1] == "500"
    assert cloud("203.0.113.82").post("/api/auth/login", json={"name": "엄마", "password": "wrong-Pass-00!"}).status_code == 401
    assert auth._load()["users"]["엄마"]["hash"].split("$")[1] == "500"    # 틀린 비밀번호로는 바뀌지 않는다
    _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.83")
    after = auth._load()["users"]["엄마"]
    assert after["hash"].split("$")[1] == "2000" and after["stamp"] == stamp
    assert other.get("/api/me").json()["name"] == "엄마"                   # 다른 기기는 그대로
    _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.84")              # 새 해시로도 들어온다


def test_login_history_is_for_the_leader(cloud):
    """가정용 TODO 48 — 로그인 기록: 언제 · 누가 · 어디서 들어왔거나 틀렸는지 대표가 본다. 비밀번호와 "목록에 없는 이름"은 적지 않는다."""
    papa = _family(cloud)
    agent = {"user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"}
    mom = cloud("203.0.113.91")
    assert mom.post("/api/auth/login", json={"name": "엄마", "password": "Mom-busan-88"}, headers=agent).status_code == 200
    assert cloud("198.51.100.91").post("/api/auth/login", json={"name": "엄마", "password": "guess-Pass-11!"}).status_code == 401
    assert cloud("198.51.100.92").post("/api/auth/login", json={"name": "Hunter2-secret!", "password": "x"}).status_code == 401
    items = papa.get("/api/logins").json()["items"]
    assert [item["kind"] for item in items[:3]] == ["fail", "fail", "ok"]        # 최근 것부터
    unknown, wrong, ok = items[:3]
    assert "name" not in unknown and "Hunter2" not in str(items)                  # 이름 칸에 잘못 적은 것은 남기지 않는다
    assert wrong["name"] == "엄마" and wrong["ip"] == "198.51.100.91" and wrong["label"] == "틀림"
    assert ok["name"] == "엄마" and ok["ip"] == "203.0.113.91" and ok["device"] == "아이폰 · Safari"
    assert "Mom-busan-88" not in str(items) and "guess-Pass" not in str(items)
    # 대표만 — 구성원 · 보기만 · 로그인 전에는 닫혀 있다
    assert mom.get("/api/logins").status_code == 403
    assert _login(cloud, "할머니", "Gm-daegu-99!", ip="203.0.113.92").get("/api/logins").status_code == 403
    assert cloud("198.51.100.93").get("/api/logins").status_code == 401
    # 설치 열쇠를 두드린 것도 남는다
    assert cloud("198.51.100.94").post("/api/setup/unlock", json={"key": "틀린-열쇠-0123456789"}).status_code == 401
    assert papa.get("/api/logins").json()["items"][0]["kind"] == "setup-fail"


def test_logout_everywhere(cloud):
    _family(cloud)
    phone = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.44")
    laptop = _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.45")
    assert phone.post("/api/auth/logout-all").status_code == 200
    assert phone.get("/api/me").json()["role"] == "guest" and laptop.get("/api/me").json()["role"] == "guest"
    assert _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.46").get("/api/me").json()["name"] == "엄마"   # 비밀번호는 그대로
    assert cloud().post("/api/auth/logout-all").status_code == 401


def test_login_name_forgives_spaces_and_letter_case(cloud):
    """가정용 TODO 42 — 손으로 적는 이름: 띄어쓰기 · 영문 대소문자만 다르면 같은 사람. 호칭 · 별명은 여전히 아니다."""
    papa = _family(cloud)
    assert papa.put("/api/people", json={"people": [
        {"name": "아빠", "role": "admin"}, {"name": "엄마", "role": "member"}, {"name": "할머니", "role": "viewer"},
        {"name": "Kim 서윤", "role": "member"}]}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "Kim 서윤", "password": "Seoyun-jeju-55"}).status_code == 200
    loose = cloud("203.0.113.31").post("/api/auth/login", json={"name": " kim서윤 ", "password": "Seoyun-jeju-55"})
    assert loose.status_code == 200 and loose.json()["name"] == "Kim 서윤"      # 답 · 쿠키는 목록의 이름
    spaced = cloud("203.0.113.32")
    assert spaced.post("/api/auth/login", json={"name": "엄 마", "password": "Mom-busan-88"}).status_code == 200
    assert spaced.get("/api/me").json()["name"] == "엄마"
    # 비밀번호가 틀리면 그대로 401, 다른 이름(호칭)은 없는 사람
    assert cloud("203.0.113.33").post("/api/auth/login", json={"name": "KIM서윤", "password": "Wrong-pass-00"}).status_code == 401
    assert cloud("203.0.113.34").post("/api/auth/login", json={"name": "어머니", "password": "Mom-busan-88"}).status_code == 401


def test_login_name_that_fits_two_people_fits_nobody(cloud):
    """띄어쓰기만 다른 이름이 둘이면 글자 그대로 적은 사람만 들어온다 — 느슨한 맞춤으로 남의 계정을 건드리지 않는다."""
    papa = _family(cloud)
    assert papa.put("/api/people", json={"people": [
        {"name": "아빠", "role": "admin"}, {"name": "김 민", "role": "member"}, {"name": "김민", "role": "member"}]}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "김 민", "password": "Kim-one-1111"}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "김민", "password": "Kim-two-2222"}).status_code == 200
    assert cloud("203.0.113.41").post("/api/auth/login", json={"name": "김민", "password": "Kim-two-2222"}).status_code == 200
    assert cloud("203.0.113.42").post("/api/auth/login", json={"name": "김 민", "password": "Kim-one-1111"}).status_code == 200
    assert cloud("203.0.113.43").post("/api/auth/login", json={"name": "김  민", "password": "Kim-one-1111"}).status_code == 401


def test_account_lockout_follows_the_name_not_the_address(cloud):
    """주소를 바꿔 가며 한 사람의 비밀번호를 맞혀 보기 — 10번이면 그 이름은 10분 쉰다(다른 사람은 들어온다)."""
    _family(cloud)
    for attempt in range(10):
        wrong = cloud(f"198.51.100.{attempt + 1}").post("/api/auth/login", json={"name": "엄마", "password": f"guess-{attempt}-xx"})
        assert wrong.status_code == 401
    locked = cloud("198.51.100.200").post("/api/auth/login", json={"name": "엄마", "password": "Mom-busan-88"})
    assert locked.status_code == 429
    assert cloud("198.51.100.201").post("/api/auth/login", json={"name": "아빠", "password": "Papa-seoul-77"}).status_code == 200


def test_address_lockout_uses_the_forwarded_address(cloud):
    _family(cloud)
    noisy = cloud("198.51.100.50")
    for attempt in range(5):
        assert noisy.post("/api/auth/login", json={"name": f"없는이름{attempt}", "password": "Whatever-123"}).status_code == 401
    assert noisy.post("/api/auth/login", json={"name": "아빠", "password": "Papa-seoul-77"}).status_code == 429
    # 같은 프록시를 거친 다른 사람(연결 주소는 같다)은 막히지 않는다
    assert cloud("198.51.100.51").post("/api/auth/login", json={"name": "아빠", "password": "Papa-seoul-77"}).status_code == 200


def test_writes_from_another_site_are_refused(cloud):
    papa = _family(cloud)
    evil = papa.post("/api/projects", json={"title": "남의 사이트에서"}, headers={"origin": "https://evil.example"})
    assert evil.status_code == 403
    mine = papa.post("/api/projects", json={"title": "이 화면에서"}, headers={"origin": BASE})
    assert mine.status_code == 201
    # 프록시가 Host 를 안쪽 이름으로 바꿔 넘겨도 이 서버의 이름이면 받는다
    inner = papa.post("/api/projects", json={"title": "프록시 뒤"}, headers={"origin": BASE, "host": "srv-abc:10000"})
    assert inner.status_code == 201
    # 가정용 TODO 48 — 집 PC 판에서 받던 "이 PC · 개발 서버" 출처는 인터넷 서버에서 받지 않는다
    for origin in ("http://localhost:5173", "http://127.0.0.1:8000", "http://localhost"):
        assert papa.post("/api/projects", json={"title": "내 PC 의 다른 페이지"}, headers={"origin": origin}).status_code == 403, origin


# ── 백업 ───────────────────────────────────────────────────────────────────
def test_backup_place_is_fixed_and_download_is_remembered(cloud, tmp_path):
    papa = _family(cloud)
    papa.post("/api/projects", json={"title": "욕실 수리", "owners": ["아빠"], "status": "in_progress"})
    status = papa.get("/api/settings/backup/status").json()
    assert status["hosted"] is True and status["enabled"] is True
    assert status["directory"] == str((tmp_path / "data" / "backups").resolve())
    assert status["keep"] == 3 and status["second"] is None
    assert status["disk"]["free_bytes"] > 0
    assert status["download"]["downloaded_at"] is None and status["download"]["due"] is False   # 옮긴 지 7일 안
    assert papa.post("/api/settings/backup/run").status_code == 200
    assert papa.get("/api/settings/backup/status").json()["count"] == 1
    # 전체 백업을 내려받으면 그날이 적힌다
    got = papa.get("/api/backup")
    assert got.status_code == 200 and got.content[:2] == b"PK"
    after = papa.get("/api/settings/backup/status").json()["download"]
    assert after["downloaded_at"] and after["days"] == 0 and after["due"] is False
    # 가정용 TODO 48 — 백업 zip 에는 로그인 서명 열쇠가 들어가지 않는다(해시 · 도장만) — 내려받은 것도, 서버 안 자동 백업도
    import json as _json
    import zipfile

    from app.services import auth

    secret = auth._load()["secret"]
    stored = sorted((tmp_path / "data" / "backups").glob("*.zip"))[-1].read_bytes()
    for blob in (got.content, stored):
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            inside = _json.loads(archive.read(".auth.json"))
        assert set(inside) == {"users"} and set(inside["users"]["아빠"]) == {"hash", "stamp"}
        assert secret.encode() not in blob


def test_download_reminder_after_30_days(cloud):
    _family(cloud)
    from datetime import datetime, timedelta

    from app.services import backup

    now = datetime.now()
    assert backup.download_status(now)["due"] is False                          # 오늘 옮겨 왔다(이날부터 센다)
    assert backup.download_status(now + timedelta(days=6))["due"] is False
    assert backup.download_status(now + timedelta(days=8))["due"] is True       # 한 번도 안 받았으면 7일 뒤부터
    backup.note_download(now)
    assert backup.download_status(now + timedelta(days=29))["due"] is False
    assert backup.download_status(now + timedelta(days=31))["due"] is True


def test_move_from_home_pc_by_restoring_a_backup(cloud):
    """집 PC 의 전체 백업 zip 을 설치 열쇠로 올려 옮긴다 — 자료 · 구성원이 그대로 오고, 그 가운데 한 사람을 대표로 정한다."""
    papa = _family(cloud)
    papa.post("/api/projects", json={"title": "욕실 수리", "owners": ["아빠"], "status": "in_progress"})
    backup = papa.get("/api/backup").content
    # 서버를 비운 셈 치고(자료와 로그인 정보를 지운다) 처음 설정부터 — 같은 zip 을 올린다
    import shutil

    vault = get_settings().vault_dir
    shutil.rmtree(vault / "projects")
    (vault / ".auth.json").unlink()
    (vault / "settings.json").unlink()
    from app import readcache, who

    who.forget()
    readcache.bump()
    mover = cloud("203.0.113.60")
    assert mover.get("/api/setup/state").json()["needed"] is True
    assert mover.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    seen = mover.post("/api/backup/restore/inspect", content=backup, headers={"x-filename": "home-backup.zip"})
    assert seen.status_code == 200 and seen.json()["ok"] is True, seen.text
    applied = mover.post("/api/backup/restore", json={"token": seen.json()["token"]})
    assert applied.status_code == 200, applied.text
    names = {person["name"]: person for person in mover.get("/api/setup/people").json()["people"]}
    assert set(names) == {"아빠", "엄마", "할머니"} and names["엄마"]["role"] == "member"
    # 엄마를 대표로 정한다 — 구성원 목록의 역할이 바뀌고 그 이름으로 로그인된다
    assert mover.post("/api/setup/leader", json={"name": "엄마", "password": "Mom-leader-55"}).status_code == 200
    assert mover.get("/api/me").json()["role"] == "leader"
    titles = [item["title"] for item in mover.get("/api/projects").json()]
    assert titles == ["욕실 수리"]


def test_leader_can_restore_while_logged_in(cloud):
    papa = _family(cloud)
    backup = papa.get("/api/backup").content
    seen = papa.post("/api/backup/restore/inspect", content=backup, headers={"x-filename": "b.zip"})
    assert seen.status_code == 200 and seen.json()["ok"] is True


def _home_backup(backup: bytes, drop: str) -> bytes:
    """집 PC 의 백업처럼 — 그 사람의 비밀번호가 없는 zip(서버 PC 로만 써서 비밀번호를 정한 적이 없다)."""
    import io
    import json
    import zipfile

    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(backup)) as source, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename.endswith(".auth.json"):
                auth_data = json.loads(data)
                auth_data["users"].pop(drop, None)
                auth_data["secret"] = "ab" * 32            # 다른 서버의 서명 열쇠
                data = json.dumps(auth_data).encode()
            target.writestr(info, data)
    return out.getvalue()


def test_restoring_leader_keeps_their_login(cloud):
    """가정용 TODO 42 — 대표가 백업을 되살려도 **되살린 대표는 지금 비밀번호로 계속 들어온다**.

    백업에는 비밀번호 파일도 있어 되살리면 그것까지 백업 시점으로 돌아간다. 집 PC 의 백업에는 대표의 비밀번호가 없어
    (서버 PC 로만 썼다) 되살린 사람이 스스로를 잠갔다(2026-12-19 사용자: "백업 파일을 되돌리기 하니 아빠가 로그인이 안되는데?").
    """
    papa = _family(cloud)
    papa.post("/api/projects", json={"title": "욕실 수리", "owners": ["아빠"], "status": "in_progress"})
    home = _home_backup(papa.get("/api/backup").content, drop="아빠")
    papa.post("/api/projects", json={"title": "연습으로 만든 일", "owners": ["아빠"], "status": "in_progress"})
    seen = papa.post("/api/backup/restore/inspect", content=home, headers={"x-filename": "home.zip"})
    applied = papa.post("/api/backup/restore", json={"token": seen.json()["token"]})
    assert applied.status_code == 200, applied.text
    assert applied.json()["kept_login"] == "아빠"
    # 로그인이 이어지고(쿠키 그대로), 자료는 백업의 것
    me = papa.get("/api/me").json()
    assert me["role"] == "leader" and me["name"] == "아빠", me
    assert [item["title"] for item in papa.get("/api/projects").json()] == ["욕실 수리"]
    # 다른 기기에서도 지금 비밀번호로 들어온다 · 처음 설정이 다시 열리지 않는다
    again = _login(cloud, "아빠", "Papa-seoul-77", ip="203.0.113.77")
    assert again.get("/api/me").json()["role"] == "leader"
    assert cloud("203.0.113.78").get("/api/setup/state").json()["needed"] is False
    # 다른 가족의 비밀번호는 백업의 것 그대로
    assert _login(cloud, "엄마", "Mom-busan-88", ip="203.0.113.79").get("/api/me").json()["role"] == "family"


def test_restoring_leader_stays_leader_even_if_backup_says_otherwise(cloud):
    """백업 속에서 그 사람이 구성원이거나 목록에 없어도 — 되살린 대표는 대표로 남는다(아무도 못 들어오는 서버가 되지 않게)."""
    papa = _family(cloud)
    backup = papa.get("/api/backup").content
    # 지금 서버에서는 새 대표 "삼촌"이 되살린다 — 백업 속에는 없는 이름
    assert papa.put("/api/people", json={"people": [
        {"name": "아빠", "role": "admin"}, {"name": "엄마", "role": "member"}, {"name": "삼촌", "role": "admin"}]}).status_code == 200
    assert papa.post("/api/people/password", json={"name": "삼촌", "password": "Uncle-jeju-33"}).status_code == 200
    uncle = _login(cloud, "삼촌", "Uncle-jeju-33", ip="203.0.113.81")
    seen = uncle.post("/api/backup/restore/inspect", content=backup, headers={"x-filename": "b.zip"})
    applied = uncle.post("/api/backup/restore", json={"token": seen.json()["token"]})
    assert applied.status_code == 200, applied.text
    me = uncle.get("/api/me").json()
    assert me["role"] == "leader" and me["name"] == "삼촌", me
    names = {person["name"]: person["role"] for person in uncle.get("/api/people").json()["people"]}
    assert names["삼촌"] == "admin" and names["아빠"] == "admin" and names["엄마"] == "member"


def test_restore_job_keeps_the_leader_login_too(cloud):
    """화면은 뒤에서 도는 작업(`/jobs`)으로 되살린다 — 그 길도 같다."""
    import time

    papa = _family(cloud)
    home = _home_backup(papa.get("/api/backup").content, drop="아빠")
    seen = papa.post("/api/backup/restore/inspect", content=home, headers={"x-filename": "home.zip"})
    job = papa.post("/api/backup/restore/jobs", json={"token": seen.json()["token"]}).json()
    for _ in range(100):
        state = papa.get(f"/api/backup/restore/jobs/{job['id']}")
        if state.status_code == 200 and state.json()["state"] != "running":
            break
        time.sleep(0.1)
    assert state.json()["state"] == "done", state.text
    assert state.json()["result"]["kept_login"] == "아빠"
    assert papa.get("/api/me").json()["role"] == "leader"


def test_restore_does_not_bring_back_an_old_signing_key(cloud):
    """가정용 TODO 48 — 예전 백업 zip 에는 서명 열쇠가 들어 있다. 되살려도 그 열쇠는 쓰지 않는다 — 그 zip 을 가진 사람이
    만들어 둔 로그인 표가 되살린 뒤에 통하지 않는다. 되살린 대표의 로그인은 이어진다."""
    papa = _family(cloud)
    from app.services import auth

    old_zip = _home_backup(papa.get("/api/backup").content, drop="")    # 다른 서명 열쇠가 든 예전 꼴의 백업
    with __import__("zipfile").ZipFile(io.BytesIO(old_zip)) as archive:
        carried = __import__("json").loads(archive.read(".auth.json"))["secret"]
    token = papa.post("/api/backup/restore/inspect", content=old_zip, headers={"x-filename": "old.zip"}).json()["token"]
    assert papa.post("/api/backup/restore", json={"token": token}).status_code == 200
    now = auth._load()
    assert now["secret"] != carried and now.get("secret_note") == auth.SECRET_NOTE
    assert papa.get("/api/me").json()["name"] == "아빠"


def test_signing_key_is_made_new_once(cloud):
    """인터넷 서버를 이 판으로 처음 켤 때 한 번 서명 열쇠를 새로 만든다(예전 백업에 실려 나간 열쇠를 못 쓰게). 두 번째부터는 그대로."""
    papa = _family(cloud)
    from app.services import auth

    data = auth._load()
    data.pop("secret_note", None)          # 예전 판에서 올라온 서버를 흉내 낸다
    old = data["secret"]
    auth._save(data)
    assert auth.rotate_secret_once() is True
    assert auth._load()["secret"] != old
    assert papa.get("/api/me").json()["role"] == "guest"       # 모두 한 번 다시 로그인한다
    again = auth._load()["secret"]
    assert auth.rotate_secret_once() is False and auth._load()["secret"] == again
    _login(cloud, "아빠", "Papa-seoul-77", ip="203.0.113.99")   # 비밀번호는 그대로


def test_setup_restore_has_no_one_to_keep(cloud):
    """설치 열쇠로 되살릴 때는 로그인한 사람이 없다 — 아무것도 들고 가지 않는다(대표는 그다음 단계에서 정한다)."""
    papa = _family(cloud)
    home = _home_backup(papa.get("/api/backup").content, drop="아빠")
    mover = cloud("203.0.113.90")
    assert mover.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    seen = mover.post("/api/backup/restore/inspect", content=home, headers={"x-filename": "home.zip"})
    applied = mover.post("/api/backup/restore", json={"token": seen.json()["token"]})
    assert applied.status_code == 200 and applied.json()["kept_login"] is None
    assert mover.get("/api/setup/state").json()["needed"] is True   # 대표(아빠)의 비밀번호가 없다 → 처음 설정이 열린다


# ── 집 PC 판은 그대로 ──────────────────────────────────────────────────────
def test_home_pc_mode_is_untouched(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "vault"))
    monkeypatch.setenv("MD_MGMT_SHARE", "1")
    monkeypatch.delenv("MD_MGMT_HOSTED", raising=False)
    monkeypatch.setenv("MD_MGMT_SETUP_KEY", KEY)        # 열쇠가 있어도 인터넷 서버 모드가 아니면 뜻이 없다
    get_settings.cache_clear()
    from app import who
    from app.services import auth

    who.forget()
    auth.forget_failures()
    from app.main import app

    with TestClient(app, client=("127.0.0.1", 52001)) as server, TestClient(app, client=("10.0.0.11", 52002)) as mom:
        me = server.get("/api/me").json()
        assert me["role"] == "owner" and me["hosted"] is False
        assert server.put("/api/people", json={"people": [{"name": "엄마", "role": "admin"}]}).status_code == 200
        assert server.post("/api/people/password", json={"name": "엄마", "password": "mom1"}).status_code == 200   # 4자 그대로
        assert mom.get("/api/auth/names").json() == {"names": ["엄마"], "typed": False, "min_length": 4}
        logged = mom.post("/api/auth/login", json={"name": "엄마", "password": "mom1"})
        assert logged.status_code == 200 and "change" not in logged.json()
        assert "Secure" not in logged.headers["set-cookie"]
        assert "strict-transport-security" not in logged.headers
        assert mom.get("/api/setup/state").json() == {"hosted": False, "needed": False, "available": False, "unlocked": False}
        assert mom.post("/api/setup/unlock", json={"key": KEY}).status_code == 404
        assert server.get("/api/folders").status_code == 200
        assert server.get("/healthz").json() == {"ok": True}
        # 집 PC 판에서도 본인이 비밀번호를 바꿀 수 있다
        assert mom.post("/api/auth/password", json={"current": "mom1", "new": "mom2"}).status_code == 200
        assert server.get("/api/settings/backup/status").json()["hosted"] is False
    auth.forget_failures()
    who.forget()
    get_settings.cache_clear()


def test_backup_state_keeps_download_day_and_no_fake_last(cloud):
    """내려받은 날만 적힌 기록을 "마지막 백업"으로 읽지 않고, 백업 결과를 새로 적어도 내려받은 날은 남는다."""
    from app.services import backup

    papa = _setup(cloud)
    backup.note_download()
    status = backup.status()
    assert status["last"] is None                      # 화면이 last.at 을 읽다 깨지던 자리
    assert status["download"]["downloaded_at"]
    backup._fail("test", "일부러 낸 실패")
    status = backup.status()
    assert status["last"]["ok"] is False and status["last"]["at"]
    assert status["download"]["downloaded_at"]         # 실패 기록이 내려받은 날을 지우지 않는다
    assert papa.post("/api/settings/backup/run").status_code == 200
    status = backup.status()
    assert status["last"]["ok"] is True
    assert status["download"]["downloaded_at"]         # 성공 기록도 지우지 않는다
