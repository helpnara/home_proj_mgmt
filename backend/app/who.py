"""요청마다 "지금 누구인가".

**가정용 TODO 5 — 로그인으로 바꿨다.** 서버 PC 는 로그인 없이 관리자, 다른 PC · 휴대폰은 이름 + 비밀번호(`services/auth.py`).
구성원 목록의 역할: 관리자(admin → LEADER) · 구성원(member → FAMILY) · 보기만(viewer → VIEWER). 로그인 전은 GUEST.
아래는 기업용의 설명 — IP 로 알아보던 때(`identify_by_ip`).

(기업용) 등록한 IP 로 사람을 알아본다 (TODO 233 · 193 · 로드맵-확산단계 3.3 의 1).

로그인은 없다(사용자 결정 — 사내 IP 는 사람마다 부여 · 관리되고 입사 뒤 거의 바뀌지 않는다). 셋 중 하나다.

* **owner (관리자)** — 서버 PC 안에서 온 요청(127.0.0.1 · 서버 자신의 주소, `share.is_local_host`). 공유를 켜지 않았으면 언제나.
  처음(233)에는 "대표 PC = 서버 PC" 라 대표이라 불렀다. 서버를 운영 서버로 따로 두면서(247) 서버 운영까지 하는 **관리자**가 됐다.
* **leader (대표)** — 구성원 목록에서 **대표로 지정한 사람(235)의 IP** 에서 온 요청 (TODO 247). 서버 운영(`permissions.ADMIN_ONLY`)을 뺀 모두.
* **member (구성원)** — 설정 → 구성원 목록에서 그 사람에게 붙인 IP 에서 온 요청. **떠난 사람은 아니다**(194).
* **viewer (읽기)** — 그 밖의 사내 PC. 지금(191)의 읽기 전용 그대로다. 가상 PC · 공용 PC 는 등록하지 않으므로 여기다(사용자 결정).

IP 는 **연결의 실제 주소만** 본다 — `X-Forwarded-For` 같은 머리글은 누구나 적어 보낼 수 있어 믿지 않는다(TODO 233 R6).
"""
from __future__ import annotations

import ipaddress
import threading
from contextvars import ContextVar
from dataclasses import dataclass

from fastapi import Request

from . import share

OWNER = "owner"
LEADER = "leader"      # 가정용 — 로그인한 **관리자**
MEMBER = "member"      # 기업용 구성원(담당 일만). 가정용 로그인에서는 쓰지 않는다
FAMILY = "family"      # 가정용 — 로그인한 **구성원**: 일 · 기록 · 정리를 모두 고친다, 설정 · 구성원 목록 · 백업 · 업데이트는 아니다
VIEWER = "viewer"      # 보기만
GUEST = "guest"        # 가정용 — 바깥에서 왔는데 로그인하지 않았다: 로그인 화면만
SETUP = "setup"        # 가정용 TODO 41 — 인터넷 서버에서 **설치 열쇠**로 연 처음 설정(백업 올리기 · 대표 정하기)만. 자료는 읽지 못한다
ROLE_OF = {"admin": LEADER, "member": FAMILY, "viewer": VIEWER}
NAMED = (LEADER, FAMILY, VIEWER)   # 가정용 TODO 28 — 이름으로 로그인한 사람("내 일" 표시 · [내 일만])


@dataclass(frozen=True)
class User:
    role: str
    name: str = ""

    @property
    def key(self) -> str:
        """답 나눠 쓰기(readcache) · 로그의 열쇠 — 구성원은 사람마다 다른 답(자기 면담)을 받는다."""
        # 가정용 TODO 31 — 이름으로 로그인한 가족도 사람마다(정리이력 [내 일만] · 고친 것처럼 사람마다 다른 답이 있다).
        # 예전에는 기업용 팀원만 사람별이라, 엄마의 [내 일만] 답이 5초 안에 연 아이에게 그대로 갈 수 있었다
        return f"{self.role}:{self.name}" if self.name and self.role in (MEMBER, LEADER, FAMILY, VIEWER) else self.role

    @property
    def manages(self) -> bool:
        """가족을 맡은 쪽 — 관리자(서버 PC)와 대표(대표 PC). 모든 일 · 구성원 목록 · 면담 · 설정 (TODO 247)."""
        return self.role in (OWNER, LEADER, FAMILY)

    @property
    def author(self) -> str:
        """가정용 TODO 5 — 로그인한 사람이 쓴 기록의 작성자. 서버 PC 는 ""(설정의 작성자)."""
        return self.name if self.role in (LEADER, FAMILY, MEMBER) else ""


THE_OWNER = User(OWNER)
A_VIEWER = User(VIEWER)
A_GUEST = User(GUEST)
A_SETUP = User(SETUP)
# 가정용 TODO 5 — 지금 요청의 작성자(로그인한 사람). 미들웨어가 정하고 settings.current_author 가 읽는다
request_author: ContextVar[str] = ContextVar("request_author", default="")
MAX_IPS = 5


def normalize_ip(value: object) -> str:
    """`10.1.2.31` · `::ffff:10.1.2.31` · `fe80::1%eth0` → 한 모양으로. 주소가 아니면 ValueError."""
    text = share._strip_scope(str(value or "").strip())
    try:
        return str(ipaddress.ip_address(text))
    except ValueError as exc:
        raise ValueError(f"IP 주소 모양이 아닙니다: {str(value)[:40]}") from exc


def check_ip(value: object) -> str:
    """구성원 목록에 적을 IP 하나의 검사 — 모양 · 서버 PC 자신의 주소가 아닌가."""
    ip = normalize_ip(value)
    if share.is_local_host(ip):
        raise ValueError(f"{ip} 는 서버 PC 자신의 주소입니다 — 구성원 PC 의 주소를 적어 주세요.")
    return ip


# IP → 이름. 설정 파일이 바뀌면 다시 만든다(파일 시각으로 안다) — 요청마다 설정 파일을 읽지 않게
_lock = threading.Lock()
_cache: dict[str, object] = {"stamp": None, "map": {}, "leader": ""}


def _settings_stamp() -> tuple:
    from .services import settings as settings_service

    path = settings_service._path()
    try:
        stat = path.stat()
        return (str(path), stat.st_mtime_ns, stat.st_size)
    except OSError:
        return (str(path), None, None)


def _load() -> tuple[dict[str, str], str]:
    from .services import settings as settings_service

    stamp = _settings_stamp()
    with _lock:
        if _cache["stamp"] == stamp:
            return dict(_cache["map"]), str(_cache["leader"])  # type: ignore[arg-type]
    mapping: dict[str, str] = {}
    leader = ""
    for person in settings_service.people():
        if settings_service.has_left(person):
            continue
        if person.get("leader"):
            leader = person["name"]
        for ip in person.get("ips") or []:
            mapping.setdefault(ip, person["name"])
    with _lock:
        _cache.update({"stamp": stamp, "map": mapping, "leader": leader})
    return dict(mapping), leader


def ip_map() -> dict[str, str]:
    """지금 있는 사람의 IP → 이름. 떠난 사람(떠난 날이 오늘이거나 지남)의 IP 는 넣지 않는다."""
    return _load()[0]


def forget() -> None:
    """시험 · 구성원 목록 저장 뒤 — 다음 요청이 다시 읽게."""
    with _lock:
        _cache.update({"stamp": None, "map": {}, "leader": ""})


def identify(request: Request) -> User:
    """가정용 TODO 5 — 서버 PC 안이면 관리자(로그인 없이). 바깥이면 **로그인 쿠키**로 — 구성원 목록의 역할을 따른다.
    쿠키가 없거나 틀렸거나, 그 사람이 구성원 목록에서 빠졌거나 떠났으면 손님(로그인 화면만). IP 로 알아보기는 하지 않는다."""
    if not share.is_remote(request):
        return THE_OWNER
    from .services import auth
    from .services import settings as settings_service

    name = auth.read_token(request.cookies.get(auth.COOKIE))
    person = next((p for p in settings_service.people() if p["name"] == name), None) if name else None
    if person is not None and not settings_service.has_left(person):
        return User(ROLE_OF.get(person.get("role") or "member", FAMILY), name)
    if share.hosted():
        # 가정용 TODO 41 — 설치 열쇠로 연 처음 설정(로그인한 사람이 아니다 — 설정 끝점만 열린다)
        from .services import setup as setup_service

        if setup_service.read_token(request.cookies.get(setup_service.COOKIE)):
            return A_SETUP
    return A_GUEST


def identify_by_ip(request: Request) -> User:
    """기업용의 IP 로 알아보기 (TODO 233) — 가정용은 쓰지 않는다. 시험 · 비교용으로 남긴다."""
    if not share.is_remote(request):
        return THE_OWNER
    client = request.client
    if client is None:
        return A_VIEWER
    try:
        ip = normalize_ip(client.host)
    except ValueError:
        return A_VIEWER
    mapping, leader = _load()
    name = mapping.get(ip)
    if not name:
        return A_VIEWER
    # 구성원 목록의 대표면 대표 (TODO 247) — 대표 PC 가 서버 PC 와 다를 때
    return User(LEADER, name) if name == leader else User(MEMBER, name)


def of(request: Request) -> User:
    """미들웨어가 정해 둔 사람. 미들웨어를 거치지 않은 길(시험의 함수 호출)이면 대표."""
    user = getattr(request.state, "user", None)
    return user if isinstance(user, User) else THE_OWNER
