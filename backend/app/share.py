"""읽기 전용 공유 모드 (TODO 191 · 192).

`run.py --share` 로 켜면 바깥(0.0.0.0)에 열리면서 **같은 순간** 이 규칙이 켜진다 — 둘이 따로 켜지지 않는다.
서버에는 "누가 보내는가" 를 보는 곳이 없었다. 127.0.0.1 이 유일한 울타리였고, 바깥에 열면 그 울타리가 사라진다.
그래서 막는 기준은 "누구" 가 아니라 **"어디서"** 다 — 서버 PC 안(127.0.0.1)에서 온 요청은 지금처럼 전부,
바깥에서 온 요청은 **읽기만**. 로그인 · 사용자 개념 없이도 안전하다(그것은 2단계, 로드맵-확산단계 3.3).

* GET · HEAD · OPTIONS 만 통과. 나머지 53개 쓰기 끝점은 403 — "읽기 전용으로 공유 중입니다".
* 읽기여도 보여 주면 안 되는 것은 403: 서버 PC 의 폴더 목록(folders) · vault 전체 zip(backup) · 설정(백업 경로 · 구성원 목록) ·
  오류 기록 · 삭제 보관함 · 이전 버전 · 남이 쓰다 만 글(drafts) · 깨진 링크 · health(폴더 경로) · 구성원 목록(people — 사번 칸).
* 면담 기록은 **빈 목록** — 있는지조차 보이지 않게 (182: 대표 본인만). 구성원역량 요약의 면담 칸도 비운다.
* 바깥에서 온 요청은 주소 · 시각 · 끝점 · 결과만 하루 파일로 남긴다(`.logs/access-<날짜>.jsonl`). 누가 무엇을 봤는지의 내용은 적지 않는다.
  설정 → 점검이 "오늘 N명" 을 보인다.
* **주인 PC 는 자기 주소 어느 것으로 열어도 주인이다** (TODO 206 ㉖). 127.0.0.1 · ::1 · localhost 뿐 아니라 서버의
  자기 인터페이스 IP(PC 이름으로 안내한 공유 주소 `http://PC이름:8000` 을 서버 PC 에서 열면 LAN IP 로 들어온다)도
  LOCAL 로 본다. 그 전에는 주인이 안내된 공유 주소로 열면 403 이었고 "쓰려면 127.0.0.1" 규칙이 필요했다.
* `/openapi.json` · `/docs` · `/redoc` 도 바깥에는 403 (TODO 206 ㉘) — 끝점 전체와 스키마 필드명(`backup_dir` · `employee_id`)이 보인다.
"""
from __future__ import annotations

import ipaddress
import json
import os
import socket
import threading
import time
from datetime import date, datetime
from typing import Any

from fastapi import Request

from .config import get_settings

LOCAL_HOSTS = frozenset({"127.0.0.1", "::1", "localhost", "testclient"})

# 서버 자신의 주소들 (TODO 206 ㉖). 처음 물을 때 한 번 구해 둔다 — None 이면 아직 안 구함. 시험이 바꿔 끼운다.
_own_addresses: frozenset[str] | None = None


def _strip_scope(address: str) -> str:
    """`fe80::1%eth0` → `fe80::1`, `::ffff:192.168.0.10` → `192.168.0.10`."""
    address = address.split("%", 1)[0]
    if address.lower().startswith("::ffff:") and address.count(".") == 3:
        address = address[7:]
    return address


def _detect_own_addresses() -> frozenset[str]:
    """이 PC 의 IPv4 · IPv6 주소들. 어느 한 길이 막혀도(오프라인 · 이름 풀이 실패) 나머지로 간다."""
    found: set[str] = set()
    try:
        host = socket.gethostname()
        found.add(host.lower())
        for info in socket.getaddrinfo(host, None):
            found.add(_strip_scope(str(info[4][0])))
    except (OSError, UnicodeError):
        pass
    # UDP 는 보내지 않아도 connect 로 "어느 주소로 나가는가" 를 알 수 있다 — 주 LAN IP 를 얻는 흔한 방법
    for family, target in ((socket.AF_INET, ("10.255.255.255", 1)), (socket.AF_INET6, ("2001:db8::1", 1))):
        try:
            with socket.socket(family, socket.SOCK_DGRAM) as probe:
                probe.connect(target)
                found.add(_strip_scope(str(probe.getsockname()[0])))
        except (OSError, UnicodeError):
            pass
    return frozenset(address for address in found if address)


# 가정용 TODO 39 — 주소를 **한 번만** 구해 두면 틀린다: PC 를 켜면서 함께 켜면(TODO 35 S1) 와이파이가 붙기 전이라
# 127.0.0.1 만 잡히고, 공유기가 주소를 바꿔 줘도 옛 주소를 쥐고 있다(옛 주소를 받은 다른 기기가 서버 PC 로 보일 수도 있다).
# 그래서 30초마다 다시 구하고, 모르는 주소를 물으면 2초만 지났어도 다시 구한다.
_OWN_TTL = 30.0
_OWN_RETRY = 2.0
_own_checked = 0.0


def own_addresses(*, missed: bool = False) -> frozenset[str]:
    global _own_addresses, _own_checked
    age = time.monotonic() - _own_checked
    if _own_addresses is None or age > _OWN_TTL or (missed and age > _OWN_RETRY):
        _own_addresses = _detect_own_addresses()
        _own_checked = time.monotonic()
    return _own_addresses


def is_local_host(host: str | None) -> bool:
    """서버 PC 안에서 온 주소인가 — 루프백이거나 서버 자신의 인터페이스 주소 (TODO 206 ㉖)."""
    if not host:
        return False
    address = _strip_scope(host)
    if host in LOCAL_HOSTS or address in LOCAL_HOSTS:
        return True
    address = address.lower()
    return address in own_addresses() or address in own_addresses(missed=True)

# 읽기(GET)여도 바깥에는 열지 않는 끝점 — 앞부분이 맞으면 막는다
BLOCKED_PREFIXES = (
    "/api/logins",  # 로그인 기록 — 대표만 (가정용 TODO 48)
    "/api/folders", "/api/backup", "/api/settings", "/api/errors", "/api/trash",
    "/api/versions", "/api/drafts", "/api/maintenance", "/api/health", "/api/people",  # maintenance = 링크 점검 (TODO 220)
    "/api/edits",  # 누가 무엇을 고쳤나 — 대표의 홈 (TODO 233)
    "/api/update",
    # API 문서 — 끝점 전체 · 스키마 필드명이 보인다 (TODO 206 ㉘)
    "/openapi.json", "/docs", "/redoc",
)
# 빈 결과로 답하는 끝점 — 화면이 오류 대신 "없음" 을 보이게
EMPTY_RESPONSES: dict[str, dict[str, Any]] = {}  # 가정용 TODO 2 — 면담을 빼며 비었다
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
READONLY_DETAIL = "읽기 전용으로 공유 중입니다. 고치려면 서버 PC 에서 여세요."


def hosted() -> bool:
    """가정용 TODO 41 — **인터넷 서버 모드**(Render 같은 바깥 서버에 올려 늘 켜 둔다). `MD_MGMT_HOSTED=1` 일 때만.

    집 PC 판과 다른 점은 하나다 — **서버 PC 가 없다.** 화면 앞에 앉아 로그인 없이 모든 것을 하던 관리자가 없으므로
    모두 로그인하고(가장 높은 자격은 대표), 서버 PC 만 하던 일은 (가) 대표에게 넘기거나(백업에서 되살리기)
    (나) 아예 닫는다(서버 폴더 훑기 · 업데이트 zip · 체험 모드 · PC 를 켜면 함께 켜기). 처음 한 번과 비밀번호를 잃었을 때는
    서버 운영 화면(Render 대시보드)에만 보이는 **설치 열쇠**가 "서버 PC 앞에 앉는 것" 을 대신한다(`services/setup.py`)."""
    return os.environ.get("MD_MGMT_HOSTED") == "1"


def enabled() -> bool:
    return hosted() or os.environ.get("MD_MGMT_SHARE") == "1"


def is_remote(request: Request) -> bool:
    """바깥에서 온 요청인가. 공유를 켜지 않았으면 언제나 아니다. 보낸 쪽을 모르면(클라이언트 정보 없음) 바깥으로 본다."""
    if hosted():
        return True   # 인터넷 서버에는 "서버 PC 안" 이 없다 — 같은 기계에서 온 요청(상태 점검 · 프록시)도 바깥이다
    if not enabled():
        return False
    client = request.client
    return client is None or not is_local_host(client.host)


# 구성원(등록한 IP, TODO 233)에게는 열리는 것 — 자기 쓰다 만 글(사람마다 따로 둔다)
MEMBER_OPEN_PREFIXES = ("/api/drafts",)


def blocked_path(path: str, member: bool = False) -> bool:
    def hit(prefix: str) -> bool:
        return path == prefix or path.startswith(prefix + "/") or path.startswith(prefix + "?")
    if member and any(hit(prefix) for prefix in MEMBER_OPEN_PREFIXES):
        return False
    if path == "/api/update/progress":   # 업데이트 덮개가 "서버가 돌아왔나" 를 묻는 곳 — 누구에게나 (가정용 TODO 5)
        return False
    return any(hit(prefix) for prefix in BLOCKED_PREFIXES)


# ── 다른 사이트에서 온 쓰기를 막는다 (TODO 233 R5) ──────────────────────────
# 권한이 "어디서"(주소)에 붙으면, 그 PC 의 브라우저가 연 **아무 페이지나** 같은 권한을 갖는다 — 사내 다른 사이트의 글이
# 이 서버로 몰래 쓰기를 보낼 수 있다(CSRF). 첨부 올리기 같은 폼 전송은 브라우저가 미리 묻지도 않는다. **서버 PC 에도 있던 틈**이다.
# 브라우저는 쓰기 요청에 `Origin` 을 붙인다 — 그것이 이 서버(이 PC 의 이름 · 주소)가 아니면 받지 않는다.
# Origin 이 없는 요청(시험 · 스크립트 · 아주 옛 브라우저)은 받는다 — 브라우저가 남의 페이지에서 보낸 쓰기에는 늘 붙는다.
FOREIGN_ORIGIN = "다른 사이트에서 보낸 쓰기 요청은 받지 않습니다. 이 도구의 화면에서 다시 해 주세요."
_DEV_ORIGINS = frozenset({"localhost", "127.0.0.1", "::1"})


def hosted_names() -> set[str]:
    """인터넷 서버 모드에서 이 서버의 이름들 — Render 가 알려 주는 주소(`RENDER_EXTERNAL_HOSTNAME`)와
    따로 붙인 도메인(`MD_MGMT_ALLOWED_HOSTS`, 쉼표)."""
    names = {item.strip().lower() for item in os.environ.get("MD_MGMT_ALLOWED_HOSTS", "").split(",") if item.strip()}
    render = os.environ.get("RENDER_EXTERNAL_HOSTNAME", "").strip().lower()
    if render:
        names.add(render)
    return names


def client_ip(request: Request) -> str:
    """보낸 쪽 주소. 인터넷 서버 모드에서는 연결의 주소가 프록시라, 프록시가 적어 준 머리글을 읽는다.

    집 PC 판은 **연결의 실제 주소만** 본다(TODO 233 R6 — 머리글은 누구나 적어 보낸다). 인터넷 서버 모드에서는 주소에
    권한이 붙지 않는다(모두 로그인) — 여기서 얻는 주소는 접속 기록과 "틀린 비밀번호 세기" 에만 쓰고, 꾸며 보낼 수 있음을 안다
    (그래서 틀린 시도는 주소와 함께 **계정마다** 따로 센다 — `services/auth.py`)."""
    direct = request.client.host if request.client else "?"
    if not hosted():
        return direct
    # 가정용 TODO 48 — `true-client-ip` 는 뺐다: 앞단이 덮어쓰지 않는 곳에서는 보내는 쪽이 마음대로 적는다(주소별 잠금을 피한다).
    # `cf-connecting-ip` 는 앞단(Cloudflare)이 늘 덮어쓴다. 그것도 없으면 프록시가 이어 적는 머리글의 첫 주소 — 꾸며 보낼 수 있음을
    # 알고 쓴다(잠금의 뒷받침은 이름별로 세는 쪽이다 — `services/auth.py`)
    value = (request.headers.get("cf-connecting-ip") or "").strip()
    if value:
        return value[:64]
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return forwarded[:64] or direct


def origin_ok(origin: str | None, host_header: str | None = None, forwarded_host: str | None = None) -> bool:
    if origin is None:
        return True
    if hosted():
        # 프록시가 Host 를 바꿔 넘기는 곳에서도 이 화면에서 보낸 쓰기를 알아보게 — 프록시가 적은 원래 이름 · 이 서버의 이름
        asked = origin.split("://", 1)[-1].strip().lower()
        if asked and (asked == (forwarded_host or "").split(",")[0].strip().lower() or asked in hosted_names()):
            return True
        # 가정용 TODO 48 — 인터넷 서버에서는 여기까지다: 주소창(Host)과 같은 것만 더 받고, 집 PC 판의 "이 PC · 개발 서버 · PC 이름" 은 받지 않는다
        return bool(host_header) and asked == host_header.strip().lower()
    # 가정용 TODO 39 — 주소창(Host)과 글자 그대로 같으면 이 화면에서 보낸 것이다(Host 는 위 host_ok 를 이미 지났다)
    if host_header and origin.split("://", 1)[-1].strip().lower() == host_header.strip().lower():
        return True
    from urllib.parse import urlsplit

    try:
        host = (urlsplit(origin).hostname or "").lower()
    except ValueError:
        return False
    if not host:
        return False  # "null" — 파일 · 샌드박스에서 연 페이지
    if host in _DEV_ORIGINS or is_local_host(host):
        return True
    # 사내 DNS 의 긴 이름(pc01.corp.local)도 이 PC 의 이름이면 받는다
    return host.split(".")[0] == socket.gethostname().lower().split(".")[0]


# ── 328 — 주소창의 이름(Host)이 이 서버가 아니면 받지 않는다 ─────────────────────────
# 권한이 "어디서 왔나"(IP)에 붙으므로, 남의 페이지가 자기 이름을 이 PC 의 IP 로 바꿔 치는 방식(DNS 리바인딩)으로
# 서버 PC 의 브라우저를 거쳐 화면 내용을 읽어 갈 수 있었다(Origin 검사는 쓰기만 본다). 브라우저는 Host 를 바꿔 보낼 수 없다.
# 받는 이름 — localhost · 이 PC 의 IP · PC 이름(짧은 이름 · 사내 DNS 의 긴 이름). 따로 쓰는 별칭이 있으면
# 환경 변수 MD_MGMT_ALLOWED_HOSTS(쉼표)로 더한다.
FOREIGN_HOST = "이 주소로는 열 수 없습니다 — 서버 PC 화면 맨 위 \"공유 중\" 에 적힌 주소로 접속해 주세요."
_TEST_HOSTS = frozenset({"testserver", "testclient"})


def host_ok(host_header: str | None) -> bool:
    if not host_header:
        return True   # HTTP/1.0 · 스크립트 — 브라우저는 늘 보낸다
    if hosted():
        # 이 검사가 막는 것은 "주소(IP)에 붙은 권한" 을 남의 이름으로 훔치는 것(DNS 리바인딩)이다. 인터넷 서버 모드는
        # 주소에 권한이 없고(모두 로그인 — 쿠키는 이름마다 따로) 앞단 프록시의 상태 점검이 어떤 이름으로 올지 정해져 있지 않다
        return True
    raw = host_header.strip().lower()
    if raw.startswith("["):
        host = raw[1:raw.find("]")] if "]" in raw else raw[1:]
    else:
        host = raw.rsplit(":", 1)[0] if raw.count(":") == 1 else raw
    if not host:
        return False
    if host in _DEV_ORIGINS or host in _TEST_HOSTS or is_local_host(host):
        return True
    # 가정용 TODO 39 — 주소창이 **숫자 주소**면 받는다. 이 검사가 막으려는 것은 남의 페이지가 자기 **이름**을 이 PC 로
    # 돌려 치는 것(DNS 리바인딩)이고, 숫자 주소에는 돌려 칠 이름이 없다. 예전에는 "이 PC 의 주소" 만 받아서,
    # 주소를 잘못 알고 있으면(위 own_addresses) 안내한 공유 주소로 들어온 휴대폰이 403 이었다(2026-12-18 사용자 제보).
    try:
        ipaddress.ip_address(_strip_scope(host))
        return True
    except ValueError:
        pass
    extra = {item.strip().lower() for item in os.environ.get("MD_MGMT_ALLOWED_HOSTS", "").split(",") if item.strip()}
    if host in extra:
        return True
    return host.split(".")[0] == socket.gethostname().lower().split(".")[0]


def lan_ip() -> str:
    """이 PC 가 집 안 망으로 나가는 IPv4 주소. 못 구하면(오프라인) ""."""
    try:
        # UDP 는 보내지 않아도 connect 로 "어느 주소로 나가는가" 를 알 수 있다
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("10.255.255.255", 1))
            address = str(probe.getsockname()[0])
    except (OSError, UnicodeError):
        return ""
    return "" if address.startswith("127.") or address == "0.0.0.0" else address


def share_url(port: int | None) -> str:
    """가족에게 알려 줄 주소 — **IP 로**(가정용 TODO 38, 2026-12-18 사용자 요청: 휴대폰은 PC 이름으로 못 찾는 일이 잦다).
    IP 를 못 구하면(망이 끊김) 전처럼 PC 이름으로."""
    return f"http://{lan_ip() or socket.gethostname()}:{port or 8000}"


# ── 접속 기록 — 바깥에서 온 요청만, 내용 없이 ────────────────────────────────
_lock = threading.Lock()
_today: dict[str, Any] = {"date": None, "ips": set(), "requests": 0}
# 오늘 접속한 주소마다 마지막 시각 · 요청 수 (TODO 233) — 설정 → 구성원 목록에서 등록 안 된 주소를 골라 사람에게 붙인다
_seen: dict[str, dict[str, Any]] = {}


def record_access(ip: str, method: str, path: str, status: int, name: str = "", *,
                  ms: int | None = None, role: str = "", blocked: str = "") -> None:
    today = date.today().isoformat()
    # 구성원(등록한 IP)이면 누구인지도 (TODO 233) — 내용은 여전히 적지 않는다
    # 375 — 걸린 시간(ms) · 역할(leader · member · viewer) · 막힌 까닭(host · origin · admin · permission · readonly)
    extra: dict[str, Any] = {}
    if ms is not None:
        extra["ms"] = int(ms)
    if role:
        extra["role"] = role
    if blocked:
        extra["blocked"] = blocked
    line = json.dumps({"at": datetime.now().isoformat(timespec="seconds"), "ip": ip, **({"name": name} if name else {}),
                       "method": method, "path": path.split("?")[0], "status": status, **extra}, ensure_ascii=False)
    with _lock:
        if _today["date"] != today:
            _today.update({"date": today, "ips": set(), "requests": 0})
            _seen.clear()
        _today["ips"].add(ip)
        _today["requests"] += 1
        seen = _seen.setdefault(ip, {"ip": ip, "requests": 0})
        seen.update({"last_at": datetime.now().isoformat(timespec="seconds"), "requests": seen["requests"] + 1})
        try:
            logs = get_settings().logs_dir
            logs.mkdir(parents=True, exist_ok=True)
            with (logs / f"access-{today}.jsonl").open("a", encoding="utf-8") as handle:
                handle.write(line + "\n")
        except OSError:
            pass  # 기록에 실패해도 서비스를 멈추지 않는다 (errorlog 와 같은 원칙)


def visitor_list() -> list[dict[str, Any]]:
    """오늘 바깥에서 접속한 주소 — 마지막 접속이 늦은 것부터."""
    with _lock:
        if _today["date"] != date.today().isoformat():
            return []
        items = [dict(item) for item in _seen.values()]
    items.sort(key=lambda item: item.get("last_at", ""), reverse=True)
    return items


def visitors_today() -> dict[str, int]:
    with _lock:
        if _today["date"] != date.today().isoformat():
            return {"visitors": 0, "requests": 0}
        return {"visitors": len(_today["ips"]), "requests": _today["requests"]}
