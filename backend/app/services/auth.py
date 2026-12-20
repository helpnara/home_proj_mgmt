"""로그인 (가정용 TODO 5) — 다른 PC · 휴대폰에서 들어올 때 이름과 비밀번호로.

사용자 결정(2026-12-07): 역할은 **관리자 · 구성원 · 보기만** 셋, **서버 PC 는 로그인 없이 관리자**(기업용과 같다).

* 비밀번호는 구성원 목록(설정 파일)에 두지 않는다 — 설정은 화면 · 백업 · 내보내기로 여기저기 가므로 해시라도 섞지 않는다.
  데이터 폴더의 `.auth.json` 에 사람마다 pbkdf2 해시와 **도장**(비밀번호를 바꿀 때마다 새로)을 둔다.
* 로그인하면 서명한 쿠키(HttpOnly · SameSite=Lax · 30일)를 준다 — 이름 · 만료 · 도장 · HMAC.
  비밀번호를 바꾸거나 지우면 도장이 바뀌어 **그 사람의 다른 기기도 모두 로그아웃**된다.
* 틀린 비밀번호가 한 주소에서 10분에 5번이면 10분 동안 받지 않는다.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from pathlib import Path

from ..config import get_settings

COOKIE = "nn_session"
MAX_AGE = 30 * 24 * 3600
ITERATIONS = 600_000        # 가정용 TODO 48 — 20만 → 60만(PBKDF2-HMAC-SHA256 권고). 예전 값으로 저장된 것은 맞게 로그인한 순간 다시 저장한다
# 로그인 서명 열쇠를 한 번 새로 만든 표시 — 예전 전체 백업 zip 에는 열쇠가 들어 있었다(그 zip 을 가진 사람은 비밀번호 없이 로그인 표를 만들 수 있었다)
SECRET_NOTE = "2026-12-out-of-backups"
MIN_LENGTH = 4
HOSTED_MIN_LENGTH = 10     # 가정용 TODO 45 — 인터넷 서버에서는 10자 이상 · 대소문자 · 숫자 · 특수문자(2026-12-19 사용자 결정. TODO 41 에서는 8자)
# 규칙 하나하나의 이름 — 화면(`frontend/src/passwordRule.ts`)과 같은 차례 · 같은 말
RULE_LABELS = {"length": f"{HOSTED_MIN_LENGTH}자 이상", "upper": "영문 대문자", "lower": "영문 소문자", "digit": "숫자", "special": "특수문자"}
MAX_LENGTH = 200
FAIL_LIMIT = 5
ACCOUNT_FAIL_LIMIT = 10    # 인터넷 서버 — 한 사람(이름)에게 10분에 10번 틀리면 그 사람의 로그인을 10분 쉰다(주소를 바꿔 가며 맞혀 보기 막기)
FAIL_WINDOW = 600
FILE_NAME = ".auth.json"

WRONG = "이름이나 비밀번호가 맞지 않습니다."
LOCKED = "비밀번호가 여러 번 틀려 10분 동안 로그인을 받지 않습니다. 잠시 뒤에 다시 해 주세요."
TOO_SIMPLE = "너무 쉬운 비밀번호입니다 — 같은 글자만 되풀이하거나 차례로 이어지는 숫자 · 이름 그대로는 피해 주세요."

_lock = threading.Lock()
_fails: dict[str, list[float]] = {}


def _path() -> Path:
    return get_settings().vault_dir / FILE_NAME


def _load() -> dict:
    try:
        data = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get("users"), dict):
        data["users"] = {}
    return data


def _save(data: dict) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def _secret(data: dict) -> bytes:
    """쿠키 서명 열쇠 — 처음 한 번 만들어 둔다. 지우면 모두 로그아웃될 뿐이다."""
    if not data.get("secret"):
        data["secret"] = secrets.token_hex(32)
        _save(data)
    return bytes.fromhex(data["secret"])


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt}${digest.hex()}"


def _rounds(stored: str) -> int:
    try:
        return int(stored.split("$")[1])
    except (IndexError, ValueError):
        return 0


def _matches(password: str, stored: str) -> bool:
    try:
        kind, rounds, salt, digest = stored.split("$")
        if kind != "pbkdf2_sha256":
            return False
        again = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(rounds))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(again.hex(), digest)


def min_length() -> int:
    from .. import share

    return HOSTED_MIN_LENGTH if share.hosted() else MIN_LENGTH


def rule_gaps(password: object) -> list[str]:
    """가정용 TODO 45 — 지금 규칙에서 **빠진 것**들(`RULE_LABELS` 의 열쇠). 다 맞으면 빈 목록.

    인터넷 서버: 10자 이상 · 영문 대문자 · 영문 소문자 · 숫자 · 특수문자(글자 · 숫자 · 빈칸이 아닌 것) 하나 이상씩.
    집 PC 판: 예전 그대로 4자 이상뿐."""
    from .. import share

    text = str(password or "")
    if not share.hosted():
        return ["length"] if len(text) < MIN_LENGTH else []
    gaps = []
    if len(text) < HOSTED_MIN_LENGTH:
        gaps.append("length")
    if not any("A" <= ch <= "Z" for ch in text):
        gaps.append("upper")
    if not any("a" <= ch <= "z" for ch in text):
        gaps.append("lower")
    if not any("0" <= ch <= "9" for ch in text):
        gaps.append("digit")
    if not any(not ch.isalnum() and not ch.isspace() for ch in text):
        gaps.append("special")
    return gaps


def below_rule(password: object) -> bool:
    """지금 규칙에 못 미치는가 — 규칙이 생기기 전에 정한 비밀번호 · 집 PC 판에서 옮겨 온 짧은 비밀번호.
    맞는 비밀번호여도 로그인 때 그 자리에서 새로 정하게 한다(규칙에 맞으면 평소처럼 들어온다)."""
    return bool(rule_gaps(password))


def _too_simple(text: str, name: str) -> bool:
    lowered = text.lower()
    if len(set(lowered)) <= 2:                       # 11111111 · abababab
        return True
    if name and lowered.replace(" ", "") == name.lower().replace(" ", ""):
        return True
    steps = {ord(b) - ord(a) for a, b in zip(lowered, lowered[1:])}
    return steps in ({1}, {-1})                      # 12345678 · 87654321 · abcdefgh


def check_password_rule(password: object, name: str = "") -> str:
    from .. import share

    text = str(password or "")
    gaps = rule_gaps(text)
    if gaps and share.hosted():
        missing = " · ".join(RULE_LABELS[key] for key in gaps)
        raise ValueError(f"비밀번호는 {HOSTED_MIN_LENGTH}자 이상이고 영문 대문자 · 소문자 · 숫자 · 특수문자를 모두 넣어야 합니다 — 빠진 것: {missing}.")
    if gaps:
        raise ValueError(f"비밀번호는 {MIN_LENGTH}자 이상으로 정해 주세요.")
    if len(text) > MAX_LENGTH:
        raise ValueError(f"비밀번호가 너무 깁니다({MAX_LENGTH}자까지).")
    if share.hosted() and _too_simple(text, name):
        raise ValueError(TOO_SIMPLE)
    return text


def has_password(name: str) -> bool:
    return bool(_load()["users"].get(name, {}).get("hash"))


def names_with_password() -> set[str]:
    return {name for name, item in _load()["users"].items() if isinstance(item, dict) and item.get("hash")}


def set_password(name: str, password: str) -> None:
    text = check_password_rule(password, name)
    with _lock:
        data = _load()
        old = data["users"].get(name)
        data["users"][name] = {"hash": hash_password(text), "stamp": secrets.token_hex(8)}
        # 가정용 TODO 58 — 비밀번호를 바꿔도 2단계 인증은 그대로다(휴대폰은 그대로니까). 기억한 기기는 도장이 바뀌어 저절로 풀린다
        if isinstance(old, dict) and isinstance(old.get("totp"), dict):
            data["users"][name]["totp"] = {**old["totp"], "trusted": {}}
        _save(data)


def clear_password(name: str) -> bool:
    with _lock:
        data = _load()
        if name not in data["users"]:
            return False
        data["users"].pop(name)
        _save(data)
        return True


def bump_stamp(name: str) -> bool:
    """가정용 TODO 41 — 모든 기기에서 로그아웃: 도장만 새로(비밀번호는 그대로). 이 사람의 쿠키가 모두 무효가 된다."""
    with _lock:
        data = _load()
        item = data["users"].get(name)
        if not isinstance(item, dict) or not item.get("hash"):
            return False
        item["stamp"] = secrets.token_hex(8)
        _save(data)
        return True


def keep_login(name: str) -> dict | None:
    """되살리기 전에 — 이 사람의 비밀번호 기록과 쿠키 서명 열쇠를 들고 있는다 (가정용 TODO 42).

    백업 zip 에는 `.auth.json` 도 있어, 되살리면 비밀번호와 서명 열쇠가 백업 시점의 것으로 바뀐다. 인터넷 서버에서
    대표가 집 PC 의 백업을 되살리면(그 백업에는 대표의 비밀번호가 없다) 스스로를 잠갔다.
    비밀번호가 없는 사람이면 None.
    """
    data = _load()
    item = data["users"].get(name) if name else None
    if not isinstance(item, dict) or not item.get("hash"):
        return None
    _secret(data)
    return {"name": name, "user": dict(item), "secret": data["secret"]}


def put_login(kept: dict | None) -> None:
    """되살린 뒤에 — 들고 있던 것을 새 `.auth.json` 에 되돌려 놓는다. 도장과 서명 열쇠가 같아 그 사람의 로그인(쿠키)이 이어진다.

    다른 사람의 비밀번호는 백업의 것 그대로다. 그들의 예전 쿠키는 도장이 달라 끊긴다(같은 서버의 백업이면 이어진다).
    """
    if not kept:
        return
    data = _load()
    data["users"][kept["name"]] = dict(kept["user"])
    data["secret"] = kept["secret"]
    _save(data)


def leader_ready() -> bool:
    """로그인할 수 있는 대표가 있나 — 지금 있는 사람 · 역할이 대표 · 비밀번호를 정함. 인터넷 서버의 "처음 설정이 끝났나"."""
    from . import settings as settings_service

    have = names_with_password()
    return any(person["name"] in have and (person.get("role") or "") == "admin" and not settings_service.has_left(person)
               for person in settings_service.people())


def rename(old: str, new: str) -> None:
    """구성원 목록에서 이름을 고치면 비밀번호도 따라간다 — 도장은 그대로(로그인은 풀린다: 쿠키에 옛 이름이 있다)."""
    if not old or not new or old == new:
        return
    with _lock:
        data = _load()
        if old in data["users"] and new not in data["users"]:
            data["users"][new] = data["users"].pop(old)
            _save(data)


# ── 틀린 시도 세기 ─────────────────────────────────────────────────────────
def _recent(ip: str, now: float) -> list[float]:
    times = [t for t in _fails.get(ip, []) if now - t < FAIL_WINDOW]
    _fails[ip] = times
    if len(_fails) > 2000:   # 가정용 TODO 48 — 이름 · 주소를 바꿔 가며 두드려도 이 표가 끝없이 자라지 않게, 비어 있는 것은 버린다
        for key in [key for key, kept in _fails.items() if key != ip and not any(now - t < FAIL_WINDOW for t in kept)]:
            _fails.pop(key, None)
    return times


def locked(ip: str) -> bool:
    with _lock:
        return len(_recent(ip, time.time())) >= FAIL_LIMIT


def _failed(ip: str) -> None:
    with _lock:
        now = time.time()
        _recent(ip, now).append(now)


def forget_failures() -> None:
    with _lock:
        _fails.clear()


# ── 쿠키 ───────────────────────────────────────────────────────────────────
def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(secret: bytes, body: str) -> str:
    return _b64(hmac.new(secret, body.encode(), hashlib.sha256).digest())


def make_token(name: str, now: float | None = None) -> str:
    """로그인 표(쿠키 값) — 이름 · 만료 · 도장 · **기기 번호** · 서명.

    가정용 TODO 48 — 기기 번호(sid)는 로그인할 때마다 새로 뽑는다. 로그아웃하면 그 번호를 "버린 표"에 적어, 쿠키를 지운 뒤에도
    같은 값(누가 베껴 간 쿠키)이 만료일까지 통하던 것을 막는다."""
    data = _load()
    stamp = data["users"].get(name, {}).get("stamp", "")
    expires = int((now or time.time()) + MAX_AGE)
    body = f"{_b64(name.encode('utf-8'))}.{expires}.{stamp}-{secrets.token_hex(6)}"
    return f"{body}.{_sign(_secret(data), body)}"


def _open_token(token: str | None, data: dict, now: float) -> tuple[str, int, str, str] | None:
    """서명 · 만료가 맞으면 (이름, 만료, 도장, 기기 번호). 기기 번호는 예전 표(번호 없음)면 ""."""
    if not token or token.count(".") != 3 or not data.get("secret"):
        return None
    body, _, signature = token.rpartition(".")
    if not hmac.compare_digest(signature, _sign(bytes.fromhex(data["secret"]), body)):
        return None
    try:
        encoded, expires, mark = body.split(".")
        name = _unb64(encoded).decode("utf-8")
        if int(expires) < now:
            return None
    except (ValueError, UnicodeDecodeError):
        return None
    stamp, _, sid = mark.partition("-")
    return name, int(expires), stamp, sid


def revoke(token: str | None, now: float | None = None) -> bool:
    """로그아웃 — 이 표를 버린다(만료일까지 "버린 표"에 적어 둔다). 서명이 맞는 표만 받는다. 번호 없는 예전 표는 버릴 수 없다(False)."""
    moment = now or time.time()
    with _lock:
        data = _load()
        opened = _open_token(token, data, moment)
        if opened is None or not opened[3]:
            return False
        _name, expires, _stamp, sid = opened
        revoked = {key: until for key, until in (data.get("revoked") or {}).items() if isinstance(until, int) and until >= moment}
        revoked[sid] = expires
        data["revoked"] = revoked
        _save(data)
        return True


def read_token(token: str | None, now: float | None = None) -> str | None:
    """쿠키가 맞으면 이름, 아니면 None — 서명 · 만료 · 도장(비밀번호를 바꾸면 옛 쿠키는 무효)."""
    data = _load()
    opened = _open_token(token, data, now or time.time())
    if opened is None:
        return None
    name, _expires, stamp, sid = opened
    item = data["users"].get(name)
    if not isinstance(item, dict) or not item.get("hash") or item.get("stamp") != stamp:
        return None
    if sid and sid in (data.get("revoked") or {}):   # 로그아웃한 기기의 표 (가정용 TODO 48)
        return None
    return name


_DUMMY_HASH: str | None = None


def _account_key(name: str) -> str:
    return f"name:{name}"


def _account_locked(name: str) -> bool:
    with _lock:
        return len(_recent(_account_key(name), time.time())) >= ACCOUNT_FAIL_LIMIT


def verify(name: str, password: str, ip: str) -> None:
    """이름과 비밀번호가 맞는지만 — 틀리면 ValueError(WRONG), 잠겼으면 PermissionError(LOCKED). 틀린 시도를 센다."""
    from .. import share

    global _DUMMY_HASH
    hosted = share.hosted()
    if locked(ip) or (hosted and name and _account_locked(name)):
        raise PermissionError(LOCKED)
    item = _load()["users"].get(name) if name else None
    stored = item.get("hash") if isinstance(item, dict) else None
    if not stored:
        # 없는 이름도 같은 만큼 걸리게(걸린 시간으로 "있는 이름" 을 가려내지 못하게)
        if _DUMMY_HASH is None:
            _DUMMY_HASH = hash_password(secrets.token_hex(8))
        _matches(str(password or ""), _DUMMY_HASH)
        ok = False
    else:
        ok = _matches(str(password or ""), stored)
        if ok and _rounds(stored) != ITERATIONS:
            _rehash(name, str(password or ""), stored)
    if not ok:
        _failed(ip)
        if hosted and name:
            _failed(_account_key(name))
        raise ValueError(WRONG)


def is_locked(name: str, ip: str) -> bool:
    """가정용 TODO 58 — 지금 이 주소 · 이 사람의 로그인을 쉬고 있나(2단계의 코드도 같은 장부로 센다)."""
    from .. import share

    return locked(ip) or (share.hosted() and bool(name) and _account_locked(name))


def note_failure(name: str, ip: str) -> None:
    """틀린 시도 한 번 — 비밀번호든 2단계 코드든 같은 장부에 적는다."""
    from .. import share

    _failed(ip)
    if share.hosted() and name:
        _failed(_account_key(name))


def _rehash(name: str, password: str, old: str) -> None:
    """가정용 TODO 48 — 예전 반복 횟수로 저장된 해시를 지금 횟수로 다시 적는다. 도장은 그대로라 로그인(다른 기기 포함)은 이어진다."""
    with _lock:
        data = _load()
        item = data["users"].get(name)
        if isinstance(item, dict) and item.get("hash") == old:
            item["hash"] = hash_password(password)
            _save(data)


# ── 서명 열쇠와 백업 (가정용 TODO 48) ────────────────────────────────────────
def backup_copy() -> str:
    """전체 백업 zip 에 넣을 `.auth.json` — **사람마다의 해시와 도장만**. 로그인 서명 열쇠 · 버린 표 · 2단계 인증의 열쇠는 넣지 않는다.

    예전에는 파일을 그대로 넣어, 백업 zip 을 손에 넣은 사람이 비밀번호를 몰라도 서명 열쇠로 아무 이름의 로그인 표를 만들 수 있었다.
    해시는 남긴다 — 새 서버로 옮길 때 가족이 비밀번호를 다시 정하지 않게."""
    users = {name: {"hash": item.get("hash"), "stamp": item.get("stamp", "")}
             for name, item in _load()["users"].items() if isinstance(item, dict) and item.get("hash")}
    return json.dumps({"users": users}, ensure_ascii=False, indent=1)


def after_restore() -> None:
    """되살린 뒤 — 백업에 실려 온 서명 열쇠 · 버린 표는 쓰지 않는다(예전 백업에는 열쇠가 들어 있다). 열쇠는 다음에 쓸 때 새로 만든다.
    되살린 사람의 로그인은 `put_login` 이 지금 열쇠를 되돌려 놓아 이어진다."""
    with _lock:
        data = _load()
        data.pop("secret", None)
        data.pop("revoked", None)
        data["secret_note"] = SECRET_NOTE
        _save(data)


def rotate_secret_once() -> bool:
    """인터넷 서버를 이 판으로 처음 켤 때 한 번 — 서명 열쇠를 새로 만든다. 예전 백업 zip 에 실려 나간 열쇠를 못 쓰게 한다.
    모두 한 번 다시 로그인한다(비밀번호는 그대로). 이미 했으면 False."""
    with _lock:
        data = _load()
        if data.get("secret_note") == SECRET_NOTE:
            return False
        had = bool(data.get("secret"))
        data["secret"] = secrets.token_hex(32)
        data.pop("revoked", None)
        data["secret_note"] = SECRET_NOTE
        _save(data)
        return had


def login(name: str, password: str, ip: str) -> str:
    """맞으면 쿠키 값을 준다. 틀리면 ValueError(WRONG · LOCKED). 이름이 구성원 목록에 있는지는 부르는 쪽이 본다."""
    verify(name, password, ip)
    return make_token(name)
