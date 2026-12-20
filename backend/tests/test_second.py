"""가정용 TODO 58 — 2단계 인증(인증 앱의 6자리 코드). 인터넷 서버 모드에서만.

대표는 반드시(로그인하다가 그 자리에서 켠다), 구성원은 스스로 고른다. 비밀번호가 맞아도 둘째 걸음을 지나기 전에는
쿠키를 주지 않는다 — 그 "건너뛰는 길"이 어디에도 없는지를 본다.
"""
from __future__ import annotations

import time

import pytest

from app.services import auth, logins, second

from .test_hosted import KEY, _family, _setup, cloud  # noqa: F401  (cloud 는 픽스처)

pytestmark = pytest.mark.login   # 쿠키로 사람을 알아본다(표시가 없으면 기업용의 IP 방식으로 돈다)

PAPA = "Papa-seoul-77"
MOM = "Mom-busan-88"


def _code(secret: str, shift: int = 0) -> str:
    return second.code_at(secret, second.step_at() + shift)


def _enroll_at_login(client, name="아빠", password=PAPA, remember=False):
    """대표의 로그인 — 비밀번호 → (그 자리에서) 2단계 켜기. (열쇠, 복구 코드)를 돌려준다."""
    first = client.post("/api/auth/login", json={"name": name, "password": password})
    assert first.status_code == 200 and first.json()["step"] == "setup", first.text
    assert "nn_session" not in first.cookies
    secret = first.json()["secret"]
    done = client.post("/api/auth/login/setup", json={"ticket": first.json()["ticket"], "code": _code(secret), "remember": remember})
    assert done.status_code == 200, done.text
    return secret, done.json()["recovery"]


# ── 6자리 코드 자체 ───────────────────────────────────────────────────────────
def test_codes_match_the_published_test_vectors():
    """RFC 6238 의 시험값(SHA1 · 8자리의 끝 6자리)."""
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"   # "12345678901234567890"
    assert second.code_at(secret, 59 // 30) == "287082"
    assert second.code_at(secret, 1111111109 // 30) == "081804"
    assert second.code_at(secret, 2000000000 // 30) == "279037"


def test_code_window_and_shape():
    secret = second.new_secret()
    assert len(secret) == 32 and secret.isalnum()
    now = time.time()
    step = second.step_at(now)
    assert second.matching_step(secret, second.code_at(secret, step), now) == step
    assert second.matching_step(secret, second.code_at(secret, step - 1), now) == step - 1     # 30초 전 것까지
    assert second.matching_step(secret, second.code_at(secret, step - 2), now) is None          # 그보다 옛 것은 안 된다
    assert second.matching_step(secret, " 12 3", now) is None and second.matching_step(secret, "", now) is None
    assert second.matching_step(secret, second.code_at(secret, step), now, after=step) is None  # 쓴 칸은 다시 안 받는다
    spaced = second.code_at(secret, step)
    assert second.matching_step(secret, f"{spaced[:3]} {spaced[3:]}", now) == step              # "123 456" 처럼 띄워 적어도
    uri = second.uri(secret, "아빠")
    assert uri.startswith("otpauth://totp/") and f"secret={secret}" in uri and "period=30" in uri and "digits=6" in uri


# ── 대표는 반드시 ─────────────────────────────────────────────────────────────
def test_leader_must_turn_it_on_while_logging_in(cloud):
    _setup(cloud)
    fresh = cloud("203.0.113.71")
    first = fresh.post("/api/auth/login", json={"name": "아빠", "password": PAPA})
    body = first.json()
    assert body["step"] == "setup" and body["uri"].startswith("otpauth://") and "role" not in body
    assert fresh.get("/api/me").json()["role"] == "guest"          # 비밀번호만으로는 들어오지 못했다
    assert fresh.get("/api/projects").status_code == 401
    # 틀린 코드로는 켜지지 않는다
    wrong = fresh.post("/api/auth/login/setup", json={"ticket": body["ticket"], "code": "000000"})
    assert wrong.status_code == 401 and not second.enabled("아빠")
    done = fresh.post("/api/auth/login/setup", json={"ticket": body["ticket"], "code": _code(body["secret"])})
    assert done.status_code == 200 and done.json()["role"] == "leader"
    codes = done.json()["recovery"]
    assert len(codes) == second.RECOVERY_COUNT and len(set(codes)) == len(codes) and all(len(code) == 11 for code in codes)
    assert fresh.get("/api/me").json()["name"] == "아빠" and second.enabled("아빠")
    kinds = [item["kind"] for item in logins.recent(10)]
    assert "second-on" in kinds and "second-fail" in kinds


def test_then_every_login_asks_for_the_code(cloud):
    _setup(cloud)
    secret, _ = _enroll_at_login(cloud("203.0.113.72"))
    other = cloud("203.0.113.73")
    first = other.post("/api/auth/login", json={"name": "아빠", "password": PAPA})
    assert first.json()["step"] == "code" and "secret" not in first.json()
    assert other.get("/api/me").json()["role"] == "guest"
    assert other.post("/api/auth/login/code", json={"ticket": first.json()["ticket"], "code": "123456"}).status_code == 401
    assert other.get("/api/me").json()["role"] == "guest"
    ok = other.post("/api/auth/login/code", json={"ticket": first.json()["ticket"], "code": _code(secret, 1)})
    assert ok.status_code == 200 and ok.json()["role"] == "leader"
    assert other.get("/api/me").json()["name"] == "아빠"


def test_a_used_code_is_not_accepted_twice(cloud):
    _setup(cloud)
    secret, _ = _enroll_at_login(cloud("203.0.113.74"))
    code = _code(secret, 1)
    a = cloud("203.0.113.75")
    ticket = a.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    assert a.post("/api/auth/login/code", json={"ticket": ticket, "code": code}).status_code == 200
    b = cloud("203.0.113.76")
    again = b.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    assert b.post("/api/auth/login/code", json={"ticket": again, "code": code}).status_code == 401   # 어깨 너머로 본 코드


def test_tickets_cannot_be_forged_swapped_or_used_late(cloud, monkeypatch):
    papa = _family(cloud)
    secret, _ = _enroll_at_login(cloud("203.0.113.77"))
    guest = cloud("203.0.113.78")
    ticket = guest.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    code = _code(secret, 1)
    body, _, sig = ticket.partition(".")
    assert guest.post("/api/auth/login/code", json={"ticket": body + "." + sig[::-1], "code": code}).status_code == 401
    assert guest.post("/api/auth/login/code", json={"ticket": "", "code": code}).status_code == 401
    # 다른 종류의 표(켜기)를 코드 넣는 곳에, 로그인 쿠키를 표 자리에 — 모두 받지 않는다
    enroll = second.make_ticket("enroll", "아빠", {"t": secret, "l": True})
    assert guest.post("/api/auth/login/code", json={"ticket": enroll, "code": code}).status_code == 401
    assert guest.post("/api/auth/login/code", json={"ticket": papa.cookies.get("nn_session"), "code": code}).status_code == 401
    assert auth.read_token(ticket) is None                       # 표는 로그인 쿠키가 아니다
    # 이미 켠 사람에게 "로그인하며 켜기"는 통하지 않는다(남의 열쇠로 바꿔치기)
    mine = second.new_secret()
    swap = second.make_ticket("enroll", "아빠", {"t": mine, "l": True})
    assert guest.post("/api/auth/login/setup", json={"ticket": swap, "code": _code(mine)}).status_code == 401
    # 10분이 지난 표
    late = second.make_ticket("login", "아빠", now=time.time() - second.TICKET_AGE - 5)
    assert guest.post("/api/auth/login/code", json={"ticket": late, "code": code}).status_code == 401
    # 그 사이 비밀번호가 바뀌면 옛 표는 못 쓴다
    auth.set_password("아빠", "Papa-newer-pass-5")
    assert guest.post("/api/auth/login/code", json={"ticket": ticket, "code": code}).status_code == 401
    assert guest.get("/api/me").json()["role"] == "guest"


def test_wrong_codes_lock_like_wrong_passwords(cloud):
    _setup(cloud)
    secret, _ = _enroll_at_login(cloud("203.0.113.79"))
    auth.forget_failures()
    noisy = cloud("198.51.100.150")
    ticket = noisy.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    for _ in range(auth.FAIL_LIMIT):
        assert noisy.post("/api/auth/login/code", json={"ticket": ticket, "code": "111111"}).status_code == 401
    locked = noisy.post("/api/auth/login/code", json={"ticket": ticket, "code": _code(secret, 1)})
    assert locked.status_code == 429                              # 맞는 코드여도 쉬는 동안은 받지 않는다
    assert noisy.get("/api/me").json()["role"] == "guest"


# ── 복구 코드 · 기기 기억 ─────────────────────────────────────────────────────
def test_recovery_code_works_once(cloud):
    _setup(cloud)
    _secret, codes = _enroll_at_login(cloud("203.0.113.80"))
    lost = cloud("203.0.113.81")
    ticket = lost.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    ok = lost.post("/api/auth/login/code", json={"ticket": ticket, "code": codes[0].upper()})   # 대문자 · 줄표는 너그럽게
    assert ok.status_code == 200 and ok.json()["recovery_left"] == second.RECOVERY_COUNT - 1
    assert "second-recovery" in [item["kind"] for item in logins.recent(5)]
    again = cloud("203.0.113.82")
    ticket = again.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    assert again.post("/api/auth/login/code", json={"ticket": ticket, "code": codes[0]}).status_code == 401
    # 저장된 것은 해시뿐이다
    raw = (auth._path()).read_text(encoding="utf-8")
    assert all(code not in raw and code.replace("-", "") not in raw for code in codes)


def test_remembered_device_skips_the_code_until_logout_all_or_password_change(cloud):
    _setup(cloud)
    phone = cloud("203.0.113.83")
    secret, _ = _enroll_at_login(phone, remember=True)
    assert phone.cookies.get("nn_trust")
    phone.post("/api/auth/logout")
    back = phone.post("/api/auth/login", json={"name": "아빠", "password": PAPA})
    assert back.status_code == 200 and back.json().get("role") == "leader" and "step" not in back.json()   # 기억한 기기
    # 다른 기기는 여전히 코드를 묻는다 · 남의 기억 표는 통하지 않는다
    other = cloud("203.0.113.84")
    assert other.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["step"] == "code"
    other.cookies.set("nn_trust", phone.cookies.get("nn_trust")[:-3] + "abc", domain="slowfamily.onrender.com", path="/api/auth")
    assert other.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["step"] == "code"
    # 내 모든 기기에서 로그아웃 → 기억도 풀린다
    assert phone.post("/api/auth/logout-all").status_code == 200
    again = phone.post("/api/auth/login", json={"name": "아빠", "password": PAPA})
    assert again.json()["step"] == "code"
    done = phone.post("/api/auth/login/code", json={"ticket": again.json()["ticket"], "code": _code(secret, 1), "remember": True})
    assert done.status_code == 200
    # 비밀번호를 바꾸면 기억한 기기도 다시 묻는다(2단계 자체는 그대로 켜져 있다)
    assert phone.post("/api/auth/password", json={"current": PAPA, "new": "Papa-newer-pass-5"}).status_code == 200
    phone.post("/api/auth/logout")
    assert phone.post("/api/auth/login", json={"name": "아빠", "password": "Papa-newer-pass-5"}).json()["step"] == "code"
    assert second.enabled("아빠")


# ── 구성원은 스스로 ───────────────────────────────────────────────────────────
def _mom(make, ip="203.0.113.90"):
    client = make(ip)
    answer = client.post("/api/auth/login", json={"name": "엄마", "password": MOM})
    assert answer.status_code == 200 and answer.json().get("role") == "family", answer.text
    return client


def test_member_logs_in_without_it_and_may_turn_it_on(cloud):
    _family(cloud)
    mom = _mom(cloud)                                             # 구성원은 켜지 않아도 들어온다
    state = mom.get("/api/auth/second").json()
    assert state == {"available": True, "required": False, "enabled": False, "since": "", "recovery_left": 0, "trusted": 0}
    assert mom.post("/api/auth/second/start", json={"password": "wrong-Pass-00!"}).status_code == 401   # 비밀번호를 한 번 더
    start = mom.post("/api/auth/second/start", json={"password": MOM}).json()
    assert not second.enabled("엄마")                             # 시작만으로는 켜지지 않는다
    assert mom.post("/api/auth/second/enable", json={"ticket": start["ticket"], "code": "999999"}).status_code == 401
    on = mom.post("/api/auth/second/enable", json={"ticket": start["ticket"], "code": _code(start["secret"])})
    assert on.status_code == 200 and len(on.json()["recovery"]) == second.RECOVERY_COUNT and on.json()["enabled"] is True
    # 이제 엄마의 로그인도 코드를 묻는다
    other = cloud("203.0.113.91")
    assert other.post("/api/auth/login", json={"name": "엄마", "password": MOM}).json()["step"] == "code"
    # 끄려면 비밀번호와 코드가 모두 맞아야 한다
    assert mom.post("/api/auth/second/disable", json={"password": MOM, "code": "000000"}).status_code == 401
    assert mom.post("/api/auth/second/disable", json={"password": "wrong-Pass-00!", "code": _code(start["secret"], 1)}).status_code == 401
    off = mom.post("/api/auth/second/disable", json={"password": MOM, "code": _code(start["secret"], 1)})
    assert off.status_code == 200 and off.json()["enabled"] is False
    assert "role" in cloud("203.0.113.92").post("/api/auth/login", json={"name": "엄마", "password": MOM}).json()


def test_enrolling_needs_my_own_ticket(cloud):
    papa = _family(cloud)
    mom = _mom(cloud)
    start = mom.post("/api/auth/second/start", json={"password": MOM}).json()
    # 엄마의 표로 아빠가 켤 수 없다 · 로그인 안 한 사람은 아무것도 못 한다
    assert papa.post("/api/auth/second/enable", json={"ticket": start["ticket"], "code": _code(start["secret"])}).status_code == 401
    guest = cloud("203.0.113.93")
    for path, body in (("/api/auth/second/start", {"password": MOM}), ("/api/auth/second/enable", {"ticket": start["ticket"], "code": "1"}),
                       ("/api/auth/second/disable", {"password": MOM, "code": "1"}), ("/api/auth/second/recovery", {"code": "1"}),
                       ("/api/auth/second/forget-devices", {}), ("/api/auth/second/reset", {"name": "엄마"})):
        assert guest.post(path, json=body).status_code == 401, path
    assert guest.get("/api/auth/second").json()["available"] is False


def test_leader_cannot_turn_it_off_but_can_enroll_a_new_phone(cloud):
    _setup(cloud)
    papa = cloud("203.0.113.94")
    secret, old_codes = _enroll_at_login(papa)
    assert papa.get("/api/auth/second").json()["required"] is True
    assert papa.post("/api/auth/second/disable", json={"password": PAPA, "code": _code(secret, 1)}).status_code == 400
    start = papa.post("/api/auth/second/start", json={"password": PAPA}).json()
    again = papa.post("/api/auth/second/enable", json={"ticket": start["ticket"], "code": _code(start["secret"])})
    assert again.status_code == 200 and again.json()["recovery"] != old_codes
    other = cloud("203.0.113.95")
    ticket = other.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["ticket"]
    assert other.post("/api/auth/login/code", json={"ticket": ticket, "code": _code(secret, 1)}).status_code == 401      # 옛 휴대폰
    assert other.post("/api/auth/login/code", json={"ticket": ticket, "code": old_codes[1]}).status_code == 401          # 옛 복구 코드
    assert other.post("/api/auth/login/code", json={"ticket": ticket, "code": _code(start["secret"], 1)}).status_code == 200


def test_new_recovery_codes_replace_the_old(cloud):
    _setup(cloud)
    papa = cloud("203.0.113.96")
    secret, old = _enroll_at_login(papa)
    assert papa.post("/api/auth/second/recovery", json={"code": old[0]}).status_code == 401     # 복구 코드로는 새로 못 만든다
    fresh = papa.post("/api/auth/second/recovery", json={"code": _code(secret, 1)})
    assert fresh.status_code == 200 and len(fresh.json()["recovery"]) == second.RECOVERY_COUNT
    assert second.check_code("아빠", old[0]) is None and second.check_code("아빠", fresh.json()["recovery"][0]) == "recovery"


def test_leader_resets_a_member_who_lost_the_phone(cloud):
    papa = _family(cloud)
    mom = _mom(cloud)
    start = mom.post("/api/auth/second/start", json={"password": MOM}).json()
    mom.post("/api/auth/second/enable", json={"ticket": start["ticket"], "code": _code(start["secret"])})
    people = {p["name"]: p for p in papa.get("/api/people").json()["people"]}
    assert people["엄마"]["has_second"] is True and people["아빠"]["has_second"] is False
    assert mom.post("/api/auth/second/reset", json={"name": "아빠"}).status_code == 403          # 구성원은 남의 것을 못 끈다
    assert papa.post("/api/auth/second/reset", json={"name": "아빠"}).status_code == 400          # 자기 것은 여기서 아니다
    assert papa.post("/api/auth/second/reset", json={"name": "엄마"}).status_code == 200
    assert not second.enabled("엄마")
    assert "role" in cloud("203.0.113.97").post("/api/auth/login", json={"name": "엄마", "password": MOM}).json()
    assert papa.post("/api/auth/second/reset", json={"name": "엄마"}).status_code == 404


# ── 건너뛰는 길이 없다 ────────────────────────────────────────────────────────
def test_changing_password_before_login_does_not_skip_the_second_step(cloud, monkeypatch):
    """비밀번호가 규칙에 못 미치면 로그인 전에 새로 정하고 그 자리에서 쿠키를 받는다 — 2단계를 켠 사람은 그 길로 건너뛰지 못한다."""
    _setup(cloud)
    secret, _ = _enroll_at_login(cloud("203.0.113.98"))
    guest = cloud("203.0.113.99")
    skip = guest.post("/api/auth/password", json={"name": "아빠", "current": PAPA, "new": "Papa-newer-pass-5"})
    assert skip.status_code == 401 and guest.get("/api/me").json()["role"] == "guest"
    assert cloud("203.0.113.100").post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()["step"] == "code"   # 바뀌지도 않았다
    # 규칙이 바뀌어 지금 비밀번호가 못 미치게 되면: 코드 → "새로 정하기"(표를 들고) → 그때 로그인
    monkeypatch.setattr(auth, "HOSTED_MIN_LENGTH", 20)
    first = guest.post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()
    assert first["step"] == "code"
    passed = guest.post("/api/auth/login/code", json={"ticket": first["ticket"], "code": _code(secret, 1)}).json()
    assert passed["change"] is True and passed["passed"] and guest.get("/api/me").json()["role"] == "guest"
    done = guest.post("/api/auth/password", json={"name": "아빠", "current": PAPA, "new": "Papa-much-longer-pass-2026", "passed": passed["passed"]})
    assert done.status_code == 200 and guest.get("/api/me").json()["name"] == "아빠"


def test_leader_who_never_enrolled_cannot_take_the_password_shortcut_either(cloud):
    _setup(cloud)                                                 # 설치 열쇠로 들어온 대표 — 아직 켜지 않았다
    guest = cloud("203.0.113.101")
    skip = guest.post("/api/auth/password", json={"name": "아빠", "current": PAPA, "new": "Papa-newer-pass-5"})
    assert skip.status_code == 401 and guest.get("/api/me").json()["role"] == "guest"


def test_setup_key_is_the_last_way_back_in(cloud):
    """휴대폰도 복구 코드도 잃은 대표 — 설치 열쇠로 대표를 다시 정하면 2단계가 풀리고, 다음 로그인 때 새로 켠다."""
    _setup(cloud)
    _enroll_at_login(cloud("203.0.113.102"))
    assert second.enabled("아빠")
    rescue = cloud("203.0.113.103")
    assert rescue.post("/api/setup/unlock", json={"key": KEY}).status_code == 200
    assert rescue.post("/api/setup/leader", json={"name": "아빠", "password": "Papa-rescue-pass-3"}).status_code == 200
    assert not second.enabled("아빠") and rescue.get("/api/me").json()["name"] == "아빠"
    assert cloud("203.0.113.104").post("/api/auth/login", json={"name": "아빠", "password": "Papa-rescue-pass-3"}).json()["step"] == "setup"


# ── 백업 · 되살리기 · 집 PC 판 ────────────────────────────────────────────────
def test_backup_carries_no_second_step_secrets(cloud):
    _setup(cloud)
    secret, codes = _enroll_at_login(cloud("203.0.113.105"))
    copy = auth.backup_copy()
    assert secret not in copy and "totp" not in copy and "recovery" not in copy
    kept = second.keep_all()
    assert kept["아빠"]["secret"] == secret
    # 되살린 뒤(백업의 .auth.json 에는 2단계가 없다) — 들고 있던 것을 되돌려 준다. 기억한 기기는 비운다
    auth._path().write_text(copy, encoding="utf-8")
    assert not second.enabled("아빠")
    second.put_all(kept)
    assert second.enabled("아빠") and second.status("아빠")["trusted"] == 0
    assert second.check_code("아빠", codes[0]) == "recovery"


def test_home_pc_build_has_no_second_step(client):
    """집 PC 판은 그대로 — 2단계가 없고, 로그인은 비밀번호 한 걸음."""
    assert client.get("/api/auth/second").json()["available"] is False
    assert client.post("/api/auth/second/start", json={"password": "x"}).status_code == 404
    assert client.post("/api/auth/login/code", json={"ticket": "a.b", "code": "123456"}).status_code == 401
    assert second.required({"role": "admin"}) is False


def test_viewer_may_protect_the_account_too(cloud):
    """보기만 자격은 자료를 못 고치지만 자기 로그인 설정(2단계)은 한다."""
    _family(cloud)
    grandma = cloud("203.0.113.110")
    assert grandma.post("/api/auth/login", json={"name": "할머니", "password": "Gm-daegu-99!"}).json()["role"] == "viewer"
    start = grandma.post("/api/auth/second/start", json={"password": "Gm-daegu-99!"})
    assert start.status_code == 200
    assert grandma.post("/api/auth/second/enable", json={"ticket": start.json()["ticket"], "code": _code(start.json()["secret"])}).status_code == 200
    assert cloud("203.0.113.111").post("/api/auth/login", json={"name": "할머니", "password": "Gm-daegu-99!"}).json()["step"] == "code"


def test_renaming_a_person_keeps_the_second_step(cloud):
    """구성원 목록에서 이름을 고쳐도 2단계 인증(코드 · 복구 코드)은 따라간다."""
    _setup(cloud)
    secret, codes = _enroll_at_login(cloud("203.0.113.112"))
    auth.rename("아빠", "아버지")
    assert second.enabled("아버지") and not second.enabled("아빠")
    assert second.check_code("아버지", codes[0]) == "recovery"
    assert second.check_code("아버지", _code(secret, 1)) == "code"


def test_first_time_secret_is_shown_only_until_it_is_turned_on(cloud):
    """대표가 아직 켜지 않은 동안에는 비밀번호를 아는 사람이 먼저 켤 수 있다(처음 한 번의 약점) — 그래서 켠 뒤에는 열쇠를 다시 내주지 않는다."""
    _setup(cloud)
    first = cloud("203.0.113.113").post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()
    again = cloud("203.0.113.114").post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()
    assert first["step"] == again["step"] == "setup" and first["secret"] != again["secret"]     # 매번 새 열쇠 — 저장된 것이 없다
    _enroll_at_login(cloud("203.0.113.115"))
    after = cloud("203.0.113.116").post("/api/auth/login", json={"name": "아빠", "password": PAPA}).json()
    assert after["step"] == "code" and "secret" not in after and "uri" not in after
    # 먼저 받아 둔 "켜기" 표는 이제 못 쓴다
    late = cloud("203.0.113.117").post("/api/auth/login/setup", json={"ticket": first["ticket"], "code": _code(first["secret"])})
    assert late.status_code == 401
