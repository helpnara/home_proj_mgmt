"""로그인 기록 (가정용 TODO 48) — 언제 · 누가 · 어디서(주소 · 기기) 들어왔거나 틀렸는지. 대표가 설정에서 본다.

인터넷에 올린 뒤로는 낯선 접속을 알아챌 길이 있어야 한다. 접속 기록(`access-<날짜>.jsonl`)에는 모든 요청이 섞여 있고 화면도 없다 —
로그인에 얽힌 일만 따로 한 파일(`.logs/logins.jsonl`)에 적는다.

* 적는 것 — 시각 · 결과(kind) · 이름(구성원 목록에 있는 이름일 때만) · 주소 · 기기(브라우저가 밝힌 것을 줄인 말).
* **적지 않는 것** — 비밀번호, 그리고 구성원 목록에 없는 "적어 넣은 이름"(이름 칸에 비밀번호를 잘못 적는 일이 있다).
* 최근 `KEEP` 줄만 남긴다. 기록에 실패해도 로그인은 멈추지 않는다.
"""
from __future__ import annotations

import json
import threading
from datetime import datetime
from typing import Any

from ..config import get_settings

FILE_NAME = "logins.jsonl"
KEEP = 300          # 남기는 줄 수
TRIM_AT = 600       # 이만큼 쌓이면 KEEP 줄로 줄인다
KINDS = {
    "ok": "로그인",
    "change": "비밀번호를 새로 정해야 함",       # 비밀번호는 맞지만 규칙에 못 미쳐 그 자리에서 바꾸게 함
    "fail": "틀림",
    "locked": "잠김",
    "password": "비밀번호 바꿈",
    "logout-all": "모든 기기에서 로그아웃",
    "setup-ok": "설치 열쇠로 들어옴",
    "setup-fail": "설치 열쇠 틀림",
    # 가정용 TODO 58 — 2단계 인증
    "second-fail": "2단계 코드 틀림",
    "second-recovery": "복구 코드로 들어옴",
    "second-on": "2단계 인증 켬",
    "second-off": "2단계 인증 끔",
    "second-reset": "대표가 2단계 인증을 꺼 줌",
}

_lock = threading.Lock()


def _path():
    return get_settings().logs_dir / FILE_NAME


def device(agent: str | None) -> str:
    """브라우저가 밝힌 것(User-Agent)을 "아이폰 · Safari" 같은 짧은 말로. 모르면 ""."""
    text = agent or ""
    if not text:
        return ""
    system = ("아이폰" if "iPhone" in text else "아이패드" if "iPad" in text else "안드로이드" if "Android" in text
              else "윈도우" if "Windows" in text else "맥" if "Macintosh" in text or "Mac OS" in text else "리눅스" if "Linux" in text else "")
    browser = ("삼성 인터넷" if "SamsungBrowser" in text else "Edge" if "Edg/" in text or "EdgiOS" in text or "EdgA" in text
               else "Whale" if "Whale" in text else "Firefox" if "Firefox" in text or "FxiOS" in text
               else "Chrome" if "Chrome" in text or "CriOS" in text else "Safari" if "Safari" in text else "")
    return " · ".join(part for part in (system, browser) if part)


def record(kind: str, name: str = "", ip: str = "", agent: str | None = None) -> None:
    line = json.dumps({"at": datetime.now().isoformat(timespec="seconds"), "kind": kind, **({"name": name} if name else {}),
                       "ip": ip[:64], "device": device(agent)}, ensure_ascii=False)
    try:
        with _lock:
            path = _path()
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8") as handle:
                handle.write(line + "\n")
            lines = path.read_text(encoding="utf-8").splitlines()
            if len(lines) > TRIM_AT:
                tmp = path.with_suffix(".tmp")
                tmp.write_text("\n".join(lines[-KEEP:]) + "\n", encoding="utf-8")
                tmp.replace(path)
    except OSError:
        pass


def recent(limit: int = 50) -> list[dict[str, Any]]:
    """최근 것부터. 깨진 줄은 건너뛴다."""
    try:
        lines = _path().read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out: list[dict[str, Any]] = []
    for raw in reversed(lines):
        try:
            item = json.loads(raw)
        except ValueError:
            continue
        if isinstance(item, dict) and item.get("kind") in KINDS:
            item["label"] = KINDS[item["kind"]]
            out.append(item)
        if len(out) >= limit:
            break
    return out
