"""휴대폰 알림(웹 푸시) — 앱을 열지 않아도 알 수 있게 (가정용 TODO 109).

사용자 — "아내가 들어와서 확인하지 않으면 전혀 모르고 있게 되는 상황 … 지금은 웹을 접속하지 않으면 전혀 모르는 상황."

* 표준 웹 푸시(RFC 8030 · 8291 · 8292). 브라우저가 준 주소(애플 · 구글 · 모질라의 알림 서버)로 **암호화한** 한 줄을 보낸다 —
  알림 서버는 내용을 읽지 못한다. 그래도 글에는 누가 · 어느 일인지만 넣는다(본문은 넣지 않는다).
* 자리 — `<자료 폴더>/.push.json`: 서버 열쇠(처음 한 번 만든다) · 사람마다 기기 구독 · 받을 종류. **저장소에 올리지 않는다**(자료 폴더에만).
* 암호 부품(`cryptography`)이 없으면 알림만 꺼진다 — 나머지는 그대로 돈다.
* 보낼 곳은 알려진 알림 서버만(브라우저가 준 주소라도 다른 곳으로는 보내지 않는다).
"""
from __future__ import annotations

import base64
import json
import os
import struct
import threading
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlsplit

from .. import clock
from ..config import get_settings

FILE_NAME = ".push.json"
DEVICES_MAX = 8            # 한 사람에 기기 이만큼까지(오래된 것부터 버린다)
TTL = 24 * 60 * 60         # 기기가 꺼져 있으면 하루 동안 기다렸다 준다
DIGEST_HOUR = 20           # 하루 한 번 묶음 — 저녁 8시(서버 시각: 인터넷 서버는 한국 시각)
# now — 확인 부탁 · 내 글의 메모와 답 · 내 부탁을 확인함 / mine — 내가 담당 · 참여하는 일의 새 일지 / digest — 그 밖의 소식을 저녁에 한 번
PREFS = {"now": True, "mine": True, "digest": True}
# 알려진 알림 서버만 — 애플 · 구글(크롬 · 안드로이드) · 모질라 · 마이크로소프트(엣지)
_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com")
_HOST_TAILS = (".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com")

_lock = threading.Lock()
# 시험이 바꿔 끼운다 — (주소, 본문, 머리글) → 상태 코드
_post: Callable[[str, bytes, dict[str, str]], int] | None = None


def available() -> bool:
    try:
        import cryptography  # noqa: F401
    except ImportError:
        return False
    return True


def _path() -> Path:
    return get_settings().vault_dir / FILE_NAME


def _load() -> dict[str, Any]:
    try:
        data = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    for key in ("subs", "prefs", "digest"):
        if not isinstance(data.get(key), dict):
            data[key] = {}
    return data


def _save(data: dict[str, Any]) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _keys(data: dict[str, Any]):
    """서버 열쇠(VAPID · P-256) — 처음 한 번 만들어 둔다. 지우면 모든 기기가 알림을 다시 켜야 한다."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    stored = data.get("vapid") if isinstance(data.get("vapid"), dict) else None
    if stored and stored.get("private"):
        private = ec.derive_private_key(int(stored["private"], 16), ec.SECP256R1())
    else:
        private = ec.generate_private_key(ec.SECP256R1())
        data["vapid"] = {"private": format(private.private_numbers().private_value, "x")}
        _save(data)
    public = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return private, public


def public_key() -> str:
    """브라우저가 구독할 때 쓰는 서버 공개 열쇠."""
    with _lock:
        return _b64(_keys(_load())[1])


def allowed_endpoint(endpoint: str) -> bool:
    parts = urlsplit(endpoint or "")
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and bool(host) and (host in _HOSTS or any(host.endswith(tail) for tail in _HOST_TAILS))


def prefs(name: str) -> dict[str, bool]:
    stored = _load()["prefs"].get(name)
    return {key: bool(stored.get(key, default)) if isinstance(stored, dict) else default for key, default in PREFS.items()}


def set_prefs(name: str, changes: dict[str, Any]) -> dict[str, bool]:
    with _lock:
        data = _load()
        now = {key: bool((data["prefs"].get(name) or {}).get(key, default)) for key, default in PREFS.items()}
        now.update({key: bool(value) for key, value in changes.items() if key in PREFS and value is not None})
        data["prefs"][name] = now
        _save(data)
        return now


def devices(name: str) -> list[dict[str, str]]:
    return [item for item in _load()["subs"].get(name, []) if isinstance(item, dict) and item.get("endpoint")]


def subscribe(name: str, endpoint: str, p256dh: str, auth: str, ua: str = "", contact: str = "") -> int:
    """이 기기를 `name` 의 알림 받을 곳으로 적는다. 적힌 기기 수를 돌려준다."""
    if not name:
        raise ValueError("이름으로 로그인한 뒤에 알림을 켤 수 있습니다.")
    if not allowed_endpoint(endpoint):
        raise ValueError("이 브라우저의 알림 서버는 지원하지 않습니다.")
    try:
        if len(_unb64(p256dh)) != 65 or len(_unb64(auth)) != 16:
            raise ValueError
    except (ValueError, TypeError) as exc:
        raise ValueError("알림 구독 정보가 올바르지 않습니다 — 알림을 껐다 다시 켜 주세요.") from exc
    with _lock:
        data = _load()
        for other in list(data["subs"]):   # 같은 기기를 다른 사람이 쓰기 시작했으면 앞사람 것에서 뺀다
            data["subs"][other] = [item for item in data["subs"][other] if isinstance(item, dict) and item.get("endpoint") != endpoint]
        mine = data["subs"].get(name, [])
        mine.append({"endpoint": endpoint, "p256dh": p256dh, "auth": auth, "ua": str(ua or "")[:200],
                     "at": clock.now().isoformat(timespec="seconds")})
        data["subs"][name] = mine[-DEVICES_MAX:]
        if contact.startswith("https://") and not data.get("contact"):
            data["contact"] = contact[:200]   # 알림 서버에 밝히는 보낸 곳(이 서버의 주소)
        _save(data)
        return len(data["subs"][name])


def remember_contact(origin: str) -> None:
    """알림 서버에 밝히는 "보낸 곳"(이 서버의 https 주소)을 아직 모르면 적어 둔다 — 비어 있으면 알림 서버가 받지 않을 수 있다."""
    if not (origin or "").startswith("https://"):
        return
    with _lock:
        data = _load()
        if not data.get("contact"):
            data["contact"] = origin[:200]
            _save(data)


def unsubscribe(name: str, endpoint: str) -> int:
    with _lock:
        data = _load()
        data["subs"][name] = [item for item in data["subs"].get(name, []) if isinstance(item, dict) and item.get("endpoint") != endpoint]
        _save(data)
        return len(data["subs"][name])


def _drop(endpoints: list[str]) -> None:
    if not endpoints:
        return
    with _lock:
        data = _load()
        for name in list(data["subs"]):
            data["subs"][name] = [item for item in data["subs"][name] if isinstance(item, dict) and item.get("endpoint") not in endpoints]
        _save(data)


def encrypt(message: bytes, p256dh: str, auth: str) -> bytes:
    """RFC 8291(aes128gcm) — 받는 기기의 열쇠로 암호화한 본문."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF

    their_bytes = _unb64(p256dh)
    theirs = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), their_bytes)
    mine = ec.generate_private_key(ec.SECP256R1())
    mine_bytes = mine.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = mine.exchange(ec.ECDH(), theirs)

    def derive(salt: bytes, material: bytes, info: bytes, length: int) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(material)

    ikm = derive(_unb64(auth), shared, b"WebPush: info\x00" + their_bytes + mine_bytes, 32)
    salt = os.urandom(16)
    key = derive(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = derive(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    sealed = AESGCM(key).encrypt(nonce, message + b"\x02", None)   # 0x02 — 마지막 토막
    return salt + struct.pack("!IB", 4096, len(mine_bytes)) + mine_bytes + sealed


def _vapid(private, public: bytes, endpoint: str, contact: str) -> str:
    """RFC 8292 — 보낸 곳을 밝히는 서명(ES256)."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

    parts = urlsplit(endpoint)
    head = _b64(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    claims = _b64(json.dumps({"aud": f"{parts.scheme}://{parts.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": contact},
                             separators=(",", ":")).encode())
    r, s = decode_dss_signature(private.sign(f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256())))
    token = f"{head}.{claims}.{_b64(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"
    return f"vapid t={token}, k={_b64(public)}"


def _http_post(endpoint: str, body: bytes, headers: dict[str, str]) -> int:
    """알림 서버로 보낸다 — 파이썬 기본 기능만 쓴다. 인터넷 서버 이미지에는 `httpx` 가 없다(시험 도구라 깔지 않는다 — v180 에서
    그것으로 보내려다 모두 실패했다: 사용자 확인 "보낼 기기가 없거나 보내지 못했습니다")."""
    import urllib.error
    import urllib.request

    request = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=10) as response:   # noqa: S310 — 주소는 allowed_endpoint 가 https · 알려진 알림 서버로 거른다
            return int(response.status)
    except urllib.error.HTTPError as error:   # 4xx · 5xx 도 응답이다(404 · 410 은 사라진 기기)
        return int(error.code)


def send(name: str, title: str, body: str, url: str = "/", tag: str = "") -> dict[str, Any]:
    """`name` 의 모든 기기에 알림 한 줄. `{"sent": 보낸 수, "failed": 실패, "gone": 사라진 기기, "why": 실패한 까닭}` —
    사라진 기기(404 · 410)는 목록에서 뺀다. `why` 는 알림 서버의 응답 번호나 오류 이름(시험 알림 창이 보여 준다)."""
    result: dict[str, Any] = {"sent": 0, "failed": 0, "gone": 0, "why": ""}
    targets = devices(name)
    if not targets or not available():
        return result
    with _lock:
        data = _load()
        private, public = _keys(data)
        # 보낸 곳 — 구독할 때 적어 둔 이 서버의 주소, 없으면 Render 가 알려 주는 주소
        contact = data.get("contact") or os.environ.get("RENDER_EXTERNAL_URL") or "https://localhost"
    message = json.dumps({"title": title, "body": body, "url": url, "tag": tag}, ensure_ascii=False).encode("utf-8")
    gone: list[str] = []
    for item in targets:
        endpoint = item["endpoint"]
        if not allowed_endpoint(endpoint):
            gone.append(endpoint)
            continue
        try:
            headers = {"Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": str(TTL), "Urgency": "normal",
                       "Authorization": _vapid(private, public, endpoint, contact)}
            status = (_post or _http_post)(endpoint, encrypt(message, item["p256dh"], item["auth"]), headers)
        except Exception as error:   # noqa: BLE001 — 알림이 안 가도 쓰던 일은 끝나야 한다
            result["failed"] += 1
            result["why"] = type(error).__name__
            continue
        if status in (404, 410):
            gone.append(endpoint)
            result["gone"] += 1
        elif 200 <= status < 300:
            result["sent"] += 1
        else:
            result["failed"] += 1
            result["why"] = f"알림 서버 응답 {status}"
    _drop(gone)
    return result


def notify(names: list[str], title: str, body: str, url: str = "/", tag: str = "", kind: str = "now") -> None:
    """여럿에게 알린다 — **뒤에서** 보낸다(알림 서버가 느려도 쓰던 사람은 기다리지 않는다). 그 종류를 꺼 둔 사람은 뺀다."""
    targets = [name for name in dict.fromkeys(names) if name and devices(name) and prefs(name).get(kind, True)]
    if not targets or not available():
        return

    def work() -> None:
        for name in targets:
            try:
                send(name, title, body, url, tag)
            except Exception:   # noqa: BLE001
                pass

    if _post is not None:
        work()   # 시험에서는 바로 — 결과를 그 자리에서 본다
    else:
        threading.Thread(target=work, daemon=True).start()


def digest_due(name: str, now=None) -> bool:
    """오늘 묶음 알림을 보낼 때인가 — 저녁 8시가 지났고 오늘 아직 보내지 않았다."""
    now = now or clock.now()
    return now.hour >= DIGEST_HOUR and _load()["digest"].get(name) != now.date().isoformat() and prefs(name)["digest"] and bool(devices(name))


def digest_sent(name: str, now=None) -> None:
    now = now or clock.now()
    with _lock:
        data = _load()
        data["digest"][name] = now.date().isoformat()
        _save(data)


def subscribed_names() -> list[str]:
    return [name for name, items in _load()["subs"].items() if items]
