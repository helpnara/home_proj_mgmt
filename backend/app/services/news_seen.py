"""가족 소식의 "확인함" — 계정마다 서버에 적는다 (가정용 TODO 102).

전에는 읽음을 그 기기의 브라우저에만 적었다 — 휴대폰에서 읽어도 PC 에서는 새 소식이었다.
이제 사람마다 확인한 소식의 열쇠(`edits.recent` 의 `key`)를 적어 두고, 소식을 줄 때 `seen` 으로 알려 준다.

* 자리 — `.logs/news-seen.json`(`{이름: [열쇠 …]}`). 지워도 도구는 멈추지 않는다 — 소식이 다시 새 것으로 보일 뿐이다.
* 소식은 7일(길어야 60일) 동안만 보이므로 오래된 열쇠는 버린다 — 열쇠의 끝이 그 소식의 시각이다.
* 이름으로 로그인하지 않은 자리(집 PC 의 주인 화면)는 한 묶음(`""`)으로 적는다.
"""
from __future__ import annotations

import json
import threading
from datetime import timedelta
from pathlib import Path

from .. import clock
from ..config import get_settings

KEEP_DAYS = 70       # 소식을 볼 수 있는 가장 긴 기간(60일)보다 조금 길게
KEEP_MAX = 3000      # 한 사람에 이만큼까지(새 것부터)
KEY_MAX = 400        # 열쇠 하나의 길이 — 이름 · 일 번호 · 무엇 · 시각을 이은 글

_lock = threading.Lock()


def _file() -> Path:
    return get_settings().logs_dir / "news-seen.json"


def _read() -> dict[str, list[str]]:
    try:
        data = json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(name): [str(key) for key in keys] for name, keys in data.items() if isinstance(keys, list)} if isinstance(data, dict) else {}


def seen(name: str) -> set[str]:
    """그 사람이 확인한 소식의 열쇠."""
    return set(_read().get(name or "", []))


def mark(name: str, keys: list[str]) -> int:
    """확인했다고 적는다. 적어 둔 수를 돌려준다."""
    wanted = [key for key in dict.fromkeys(str(key) for key in keys) if key and len(key) <= KEY_MAX]
    if not wanted:
        return len(_read().get(name or "", []))
    oldest = (clock.now() - timedelta(days=KEEP_DAYS)).isoformat(timespec="seconds")
    with _lock:
        data = _read()
        kept = [key for key in data.get(name or "", []) if key not in wanted]
        merged = [key for key in kept + wanted if key.rsplit("|", 1)[-1] >= oldest]   # 끝이 시각 — 오래된 소식의 열쇠는 버린다
        data[name or ""] = merged[-KEEP_MAX:]
        path = _file()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
        return len(data[name or ""])
