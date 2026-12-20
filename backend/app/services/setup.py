"""처음 설정 — 설치 열쇠 (가정용 TODO 41, 인터넷 서버 모드에서만).

집 PC 판은 **서버 PC 앞에 앉는 것**이 가장 높은 자격이다 — 처음 비밀번호를 정하는 것도, 대표가 비밀번호를 잃었을 때 새로
정해 주는 것도 서버 PC 다. 인터넷 서버에는 그 자리가 없다. 대신 **설치 열쇠**를 둔다:

* 서버를 만들 때 운영 화면(Render 대시보드)이 만들어 환경 변수 `MD_MGMT_SETUP_KEY` 에 넣어 준다. 그 화면에 들어갈 수 있는
  사람만 본다 — "서버 PC 앞에 앉을 수 있는 사람" 과 같은 뜻이다.
* 열쇠가 맞으면 2시간짜리 **설정 쿠키**를 준다. 그 쿠키로는 설정 끝점(`/api/setup/*`)과 백업에서 되살리기만 열린다 —
  자료를 읽거나 고치지 못한다(로그인한 사람이 아니다, `who.SETUP`).
* 할 수 있는 일은 둘: ① 집 PC 의 백업 zip 을 올려 자료를 옮긴다 ② **대표를 정한다**(이름 + 비밀번호). ②가 끝나면 그 대표로
  로그인되고 설정 쿠키는 지운다. 비밀번호를 잃었을 때도 같은 길(②만)이다.
* 쿠키 서명은 **열쇠에서** 만든다 — 로그인 쿠키의 서명 열쇠(`.auth.json`)는 백업을 되살리면 통째로 바뀌기 때문이다.
* 열쇠가 없거나 16자보다 짧으면 이 길은 닫힌다(짧은 열쇠를 맞혀 보는 것을 받지 않는다).
"""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import threading
import time

from .. import share
from . import auth
from . import settings as settings_service

COOKIE = "nn_setup"
MAX_AGE = 2 * 3600
ENV = "MD_MGMT_SETUP_KEY"
MIN_KEY = 16
FAIL_LIMIT = 5          # 한 주소에서 10분에
GLOBAL_FAIL_LIMIT = 30  # 어디서든 10분에 — 주소를 바꿔 가며 맞혀 보기
FAIL_WINDOW = 600

NO_KEY = ("이 서버에는 설치 열쇠가 설정되어 있지 않습니다 — 서버 운영 화면(Render 대시보드)의 환경 변수 "
          "MD_MGMT_SETUP_KEY 를 확인해 주세요.")
WRONG_KEY = "설치 열쇠가 맞지 않습니다 — 서버 운영 화면(Render 대시보드 › Environment)의 MD_MGMT_SETUP_KEY 값을 그대로 붙여 넣어 주세요."
LOCKED = "설치 열쇠가 여러 번 틀려 10분 동안 받지 않습니다. 잠시 뒤에 다시 해 주세요."

_lock = threading.Lock()
_fails: dict[str, list[float]] = {}


def key() -> str:
    return os.environ.get(ENV, "").strip()


def available() -> bool:
    return share.hosted() and len(key()) >= MIN_KEY


def needed() -> bool:
    """처음 설정을 해야 하나 — 인터넷 서버인데 로그인할 수 있는 대표가 아직 없다."""
    return share.hosted() and not auth.leader_ready()


def _recent(who: str, now: float) -> list[float]:
    times = [t for t in _fails.get(who, []) if now - t < FAIL_WINDOW]
    _fails[who] = times
    return times


def forget_failures() -> None:
    with _lock:
        _fails.clear()


def _secret() -> bytes:
    return hashlib.sha256(("nn-setup:" + key()).encode("utf-8")).digest()


def _sign(body: str) -> str:
    return hmac.new(_secret(), body.encode(), hashlib.sha256).hexdigest()


def make_token(now: float | None = None) -> str:
    body = f"{int((now or time.time()) + MAX_AGE)}.{secrets.token_hex(8)}"
    return f"{body}.{_sign(body)}"


def read_token(token: str | None, now: float | None = None) -> bool:
    if not token or token.count(".") != 2 or not available():
        return False
    body, _, signature = token.rpartition(".")
    if not hmac.compare_digest(signature, _sign(body)):
        return False
    try:
        return int(body.split(".")[0]) >= (now or time.time())
    except ValueError:
        return False


def unlock(given: object, ip: str) -> str:
    """열쇠가 맞으면 설정 쿠키 값. 아니면 ValueError(WRONG_KEY) · PermissionError(LOCKED) · LookupError(NO_KEY)."""
    if not available():
        raise LookupError(NO_KEY)
    now = time.time()
    with _lock:
        if len(_recent(ip, now)) >= FAIL_LIMIT or len(_recent("*", now)) >= GLOBAL_FAIL_LIMIT:
            raise PermissionError(LOCKED)
    text = str(given or "").strip()
    if not hmac.compare_digest(text.encode("utf-8"), key().encode("utf-8")):
        with _lock:
            _recent(ip, now).append(now)
            _recent("*", now).append(now)
        raise ValueError(WRONG_KEY)
    return make_token()


def candidates() -> list[dict]:
    """대표로 정할 수 있는 사람 — 지금 있는 구성원(이름 · 지금 역할 · 비밀번호를 정했나)."""
    have = auth.names_with_password()
    return [{"name": person["name"], "role": person.get("role") or "member", "has_password": person["name"] in have}
            for person in settings_service.people() if not settings_service.has_left(person)]


def set_leader(name: object, password: object) -> str:
    """이 사람을 대표로(구성원 목록에 없으면 더한다) · 비밀번호를 정한다. 정리한 이름을 돌려준다. 틀리면 ValueError."""
    clean = settings_service.person_name(name)
    text = auth.check_password_rule(password, clean)   # 구성원 목록을 건드리기 전에
    people = [dict(person) for person in settings_service.people()]
    mine = next((person for person in people if person["name"] == clean), None)
    if mine is None:
        people.append({"name": clean, "role": "admin"})
    else:
        if settings_service.has_left(mine):
            raise ValueError("떠난 사람으로 적힌 이름입니다 — 다른 이름을 고르거나, 대표로 들어온 뒤 구성원 목록에서 떠난 날을 지워 주세요.")
        mine["role"] = "admin"
    settings_service.save({"people": people})
    auth.set_password(clean, text)
    # 가정용 TODO 58 — 설치 열쇠는 맨 마지막 길이다: 휴대폰도 복구 코드도 잃은 대표가 여기로 온다. 2단계를 풀어 주고,
    # 다음에 로그인할 때 새로 켜게 한다(대표는 반드시 켠다)
    from . import second

    second.disable(clean)
    return clean
