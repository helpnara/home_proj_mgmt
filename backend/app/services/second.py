"""2단계 인증 — 인증 앱의 6자리 코드 (가정용 TODO 58, **인터넷 서버 모드에서만**).

비밀번호(아는 것)에 더해 본인의 휴대폰(가진 것)으로 한 번 더 확인한다. 비밀번호가 새어도 휴대폰이 없으면 들어오지 못한다.

* **방식** — 표준 6자리 코드(TOTP, RFC 6238: HMAC-SHA1 · 30초 · 6자리). 아이폰의 "암호" 앱 · 구글 OTP · 마이크로소프트 인증 앱 어느 것이든 된다.
  외부 서비스 · 요금이 없고 주소(도메인)에 묶이지 않는다.
* **누가** — 대표는 반드시(로그인할 때 그 자리에서 켠다), 구성원 · 보기만은 스스로 고른다(사용자 결정 2026-12-20).
* **복구 코드** — 켤 때 한 번 보여 주는 일회용 여덟 개. 휴대폰을 잃었을 때 6자리 대신 쓴다(쓰면 사라진다). 해시만 저장한다.
* **이 기기 기억** — 고르면 그 기기는 30일 동안 코드를 묻지 않는다. 비밀번호를 바꾸거나 "내 모든 기기에서 로그아웃"을 하면 모두 풀린다
  (기억 표가 로그인 도장에 묶여 있다).
* **잠겼을 때** — 구성원은 대표가 꺼 준다. 대표는 복구 코드, 그것도 없으면 설치 열쇠로 대표를 다시 정한다(그때 2단계도 풀린다).
* **백업에는 넣지 않는다** — 전체 백업 zip 에 인증 열쇠가 실려 나가지 않게(`auth.backup_copy` 는 해시와 도장만). 같은 서버에서
  되살릴 때는 지금 것을 지켜 준다(`keep_all` · `put_all`). 새 서버로 옮기면 2단계는 꺼진 채로 오고, 대표는 로그인할 때 다시 켠다.
* 틀린 코드는 비밀번호와 **같은 장부**로 센다(주소마다 10분에 5번 · 사람마다 10번) — 6자리를 맞혀 보는 것을 받지 않는다.
  한 번 쓴 코드는 다시 받지 않는다(어깨 너머로 본 코드를 곧바로 다시 쓰는 것).

저장: `.auth.json` 의 사람마다 `totp = {secret, since, last, recovery: [해시], trusted: {기기 번호: 만료}}`.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import struct
import time
from urllib.parse import quote

from .. import share
from . import auth

PERIOD = 30
DIGITS = 6
WINDOW = 1                    # 앞뒤 한 칸(30초)까지 — 휴대폰 시계가 조금 어긋나도 받는다
RECOVERY_COUNT = 8
TRUST_AGE = 30 * 24 * 3600    # "이 기기에서는 30일 동안 묻지 않기"
TICKET_AGE = 10 * 60          # 비밀번호를 맞힌 뒤 코드를 넣기까지 · 켜는 창을 띄워 둔 시간
COOKIE = "nn_trust"
ISSUER = "느린 가족"
LEADER_REQUIRED = True        # 대표는 반드시 — 시험이 옛 흐름을 볼 때만 끈다

WRONG_CODE = "코드가 맞지 않습니다 — 인증 앱에 지금 떠 있는 6자리를 넣어 주세요(30초마다 바뀝니다)."
STALE = "시간이 지났습니다 — 이름과 비밀번호부터 다시 해 주세요."


def available() -> bool:
    return share.hosted()


def required(person: dict | None) -> bool:
    """이 사람은 2단계를 반드시 켜야 하나 — 인터넷 서버의 대표."""
    return available() and LEADER_REQUIRED and (person or {}).get("role") == "admin"


# ── 6자리 코드 ───────────────────────────────────────────────────────────────
def new_secret() -> str:
    """인증 앱에 넣을 열쇠 — 20바이트를 Base32 로(32자, 채움 글자 없음)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret: str) -> bytes:
    text = "".join(str(secret or "").split()).upper()
    return base64.b32decode(text + "=" * (-len(text) % 8))


def code_at(secret: str, step: int) -> str:
    digest = hmac.new(_key(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    number = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(number % (10 ** DIGITS)).zfill(DIGITS)


def step_at(now: float | None = None) -> int:
    return int((now if now is not None else time.time()) // PERIOD)


def _digits(code: object) -> str:
    return "".join(ch for ch in str(code or "") if ch.isdigit())


def matching_step(secret: str, code: object, now: float | None = None, after: int = -1) -> int | None:
    """이 코드가 맞는 칸(30초 단위 번호). 앞뒤 `WINDOW` 칸까지 보고, `after` 보다 뒤의 칸만 받는다(쓴 코드 다시 쓰기 막기)."""
    given = _digits(code)
    if len(given) != DIGITS:
        return None
    current = step_at(now)
    found = None
    try:
        for step in range(current - WINDOW, current + WINDOW + 1):
            if hmac.compare_digest(code_at(secret, step), given) and step > after:
                found = step if found is None else found
    except (ValueError, TypeError):
        return None
    return found


def uri(secret: str, name: str) -> str:
    """인증 앱이 읽는 주소(QR 의 내용 · "인증 앱에서 열기" 링크)."""
    label = quote(f"{ISSUER}:{name}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(ISSUER)}&algorithm=SHA1&digits={DIGITS}&period={PERIOD}"


# ── 복구 코드 ────────────────────────────────────────────────────────────────
_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"   # 헷갈리는 글자(i · l · o · 0 · 1)는 뺐다


def _new_recovery() -> list[str]:
    def one() -> str:
        text = "".join(secrets.choice(_ALPHABET) for _ in range(10))
        return f"{text[:5]}-{text[5:]}"
    return [one() for _ in range(RECOVERY_COUNT)]


def _plain(code: object) -> str:
    return "".join(ch for ch in str(code or "").lower() if ch.isalnum())


def _recovery_hash(code: str) -> str:
    # 이름을 섞지 않는다 — 구성원 목록에서 이름을 고쳐도 복구 코드가 그대로 통하게. 코드가 50비트 무작위라 소금 없이도 맞혀 볼 수 없다
    return hashlib.sha256(f"nn-recovery:{_plain(code)}".encode("utf-8")).hexdigest()


# ── 저장 ─────────────────────────────────────────────────────────────────────
def _item(data: dict, name: str) -> dict | None:
    user = data["users"].get(name) if name else None
    if not isinstance(user, dict) or not user.get("hash"):
        return None
    item = user.get("totp")
    return item if isinstance(item, dict) and item.get("secret") else None


def enabled(name: str) -> bool:
    return _item(auth._load(), name) is not None


def names_enabled() -> set[str]:
    data = auth._load()
    return {name for name in data["users"] if _item(data, name) is not None}


def status(name: str) -> dict:
    data = auth._load()
    item = _item(data, name)
    now = time.time()
    return {
        "enabled": item is not None,
        "since": (item or {}).get("since", ""),
        "recovery_left": len((item or {}).get("recovery") or []),
        "trusted": sum(1 for until in ((item or {}).get("trusted") or {}).values() if isinstance(until, int) and until >= now),
    }


def enable(name: str, secret: str, used_step: int = -1) -> list[str]:
    """켠다(이미 켜져 있으면 새 열쇠로 바꾼다) — 복구 코드 여덟 개를 돌려준다(이때 한 번만 보인다). 기억한 기기는 모두 지운다."""
    from datetime import datetime

    codes = _new_recovery()
    with auth._lock:
        data = auth._load()
        user = data["users"].get(name)
        if not isinstance(user, dict) or not user.get("hash"):
            raise ValueError("비밀번호를 정한 사람만 2단계 인증을 켤 수 있습니다.")
        user["totp"] = {"secret": secret, "since": datetime.now().isoformat(timespec="seconds"), "last": used_step,
                        "recovery": [_recovery_hash(code) for code in codes], "trusted": {}}
        auth._save(data)
    return codes


def disable(name: str) -> bool:
    with auth._lock:
        data = auth._load()
        user = data["users"].get(name)
        if not isinstance(user, dict) or "totp" not in user:
            return False
        user.pop("totp", None)
        auth._save(data)
        return True


def new_recovery(name: str) -> list[str]:
    codes = _new_recovery()
    with auth._lock:
        data = auth._load()
        item = _item(data, name)
        if item is None:
            raise ValueError("2단계 인증이 꺼져 있습니다.")
        item["recovery"] = [_recovery_hash(code) for code in codes]
        auth._save(data)
    return codes


def forget_devices(name: str) -> None:
    with auth._lock:
        data = auth._load()
        item = _item(data, name)
        if item is not None and item.get("trusted"):
            item["trusted"] = {}
            auth._save(data)


def check_code(name: str, code: object, now: float | None = None, allow_recovery: bool = True) -> str | None:
    """맞으면 무엇으로 맞았는지("code" · "recovery") — 쓴 것은 다시 못 쓰게 적어 둔다. 틀리면 None."""
    with auth._lock:
        data = auth._load()
        item = _item(data, name)
        if item is None:
            return None
        last = item.get("last") if isinstance(item.get("last"), int) else -1
        step = matching_step(item["secret"], code, now, after=last)
        if step is not None:
            item["last"] = step
            auth._save(data)
            return "code"
        if allow_recovery and len(_plain(code)) == 10:
            wanted = _recovery_hash(str(code))
            kept = [stored for stored in (item.get("recovery") or []) if not hmac.compare_digest(str(stored), wanted)]
            if len(kept) != len(item.get("recovery") or []):
                item["recovery"] = kept
                auth._save(data)
                return "recovery"
        return None


# ── 표(잠깐 쓰는 증표) ───────────────────────────────────────────────────────
def _sign(data: dict, body: str) -> str:
    # 로그인 쿠키와 같은 열쇠를 쓰되 앞에 다른 말을 붙인다 — 이 표를 로그인 쿠키로, 쿠키를 이 표로 쓸 수 없게
    return auth._sign(auth._secret(data), "second|" + body)


def make_ticket(kind: str, name: str, extra: dict | None = None, now: float | None = None) -> str:
    """비밀번호를 맞힌 뒤 다음 걸음(코드 넣기 · 켜기)으로 넘어갈 때 쥐여 주는 표 — 10분, 서명됨. 쿠키가 아니라 화면이 들고 있다."""
    data = auth._load()
    stamp = data["users"].get(name, {}).get("stamp", "")
    payload = {"k": kind, "n": name, "s": stamp, "x": int((now if now is not None else time.time()) + TICKET_AGE), **(extra or {})}
    body = auth._b64(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    return f"{body}.{_sign(data, body)}"


def open_ticket(token: object, kind: str, now: float | None = None) -> dict | None:
    """서명 · 종류 · 만료 · 도장(그 사이 비밀번호가 바뀌지 않았다)이 맞으면 표의 내용."""
    text = str(token or "")
    if text.count(".") != 1:
        return None
    data = auth._load()
    if not data.get("secret"):
        return None
    body, _, signature = text.partition(".")
    if not hmac.compare_digest(signature, _sign(data, body)):
        return None
    try:
        payload = json.loads(auth._unb64(body).decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict) or payload.get("k") != kind or not isinstance(payload.get("x"), int):
        return None
    if payload["x"] < (now if now is not None else time.time()):
        return None
    user = data["users"].get(payload.get("n"))
    if not isinstance(user, dict) or not user.get("hash") or user.get("stamp", "") != payload.get("s"):
        return None
    return payload


# ── 기억한 기기 ──────────────────────────────────────────────────────────────
def make_trust(name: str, now: float | None = None) -> str | None:
    """이 기기를 30일 기억하는 표(쿠키 값) — 이름 · 만료 · 도장 · 기기 번호 · 서명. 기기 번호는 그 사람의 목록에도 적는다."""
    moment = now if now is not None else time.time()
    with auth._lock:
        data = auth._load()
        item = _item(data, name)
        if item is None:
            return None
        expires = int(moment + TRUST_AGE)
        device = secrets.token_hex(8)
        trusted = {key: until for key, until in (item.get("trusted") or {}).items() if isinstance(until, int) and until >= moment}
        trusted[device] = expires
        if len(trusted) > 20:   # 기억한 기기가 끝없이 쌓이지 않게 — 오래된 것부터 버린다
            for key in sorted(trusted, key=trusted.get)[: len(trusted) - 20]:
                trusted.pop(key)
        item["trusted"] = trusted
        stamp = data["users"][name].get("stamp", "")
        auth._save(data)
        body = f"{auth._b64(name.encode('utf-8'))}.{expires}.{stamp}-{device}"
        return f"{body}.{_sign(data, 'trust|' + body)}"


def trusted(name: str, token: object, now: float | None = None) -> bool:
    """이 기기는 이 사람이 기억해 둔 기기인가 — 서명 · 만료 · 도장 · 목록에 있는 번호."""
    text = str(token or "")
    if not name or text.count(".") != 3:
        return False
    data = auth._load()
    item = _item(data, name)
    if item is None or not data.get("secret"):
        return False
    body, _, signature = text.rpartition(".")
    if not hmac.compare_digest(signature, _sign(data, "trust|" + body)):
        return False
    moment = now if now is not None else time.time()
    try:
        encoded, expires, mark = body.split(".")
        if auth._unb64(encoded).decode("utf-8") != name or int(expires) < moment:
            return False
    except (ValueError, UnicodeDecodeError):
        return False
    stamp, _, device = mark.partition("-")
    if stamp != data["users"][name].get("stamp", ""):
        return False
    until = (item.get("trusted") or {}).get(device)
    return isinstance(until, int) and until >= moment


# ── 되살리기 — 같은 서버에서는 지금의 2단계를 지킨다 ─────────────────────────
def keep_all() -> dict:
    data = auth._load()
    return {name: dict(user["totp"]) for name, user in data["users"].items() if _item(data, name) is not None}


def put_all(kept: dict | None) -> None:
    """되살린 뒤 — 들고 있던 2단계를 그 이름의 사람(비밀번호가 있는)에게 되돌려 준다. 백업에는 2단계가 없다."""
    if not kept:
        return
    with auth._lock:
        data = auth._load()
        changed = False
        for name, item in kept.items():
            user = data["users"].get(name)
            if isinstance(user, dict) and user.get("hash") and not user.get("totp"):
                user["totp"] = {**item, "trusted": {}}   # 도장이 바뀌었을 수 있다 — 기억한 기기는 비운다
                changed = True
        if changed:
            auth._save(data)
