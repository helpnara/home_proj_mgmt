"""예산 단위 갈아타기 — 억원 → 만원, 한 번만 (가정용 TODO 7 ①).

사용자 결정(2026-12-07): *바꾸기*. 기업용 판의 효과 금액은 **억원**으로 적혀 있다. 가정용 TODO 6 에서 칸 이름을
예산 · 쓴 돈(만원)으로 바꾸면서 값은 그대로 두었더니 1.5(억원)가 1.5만원으로 읽혔다. 그래서 켤 때 **한 번만**
과제 파일의 두 금액(`effect_expected` · `effect_verified`)에 10000 을 곱한다.

* 했다는 표시는 설정 파일의 `money_unit: "만원"`. 표시가 있으면 다시 하지 않는다.
* 새로 설치한 집(설정 파일이 없음)은 곱하지 않는다 — 표시는 `settings.save` 가 첫 저장 때 적는다.
* 파일은 `markdown.save` 로 쓴다 — 바꾸기 전 내용이 **이전 버전**으로 남는다. 업데이트가 먼저 백업도 한다.
* 과제마다 진행일지에 한 줄을 남긴다(`(예산 단위) 억원 → 만원`) — 언제 왜 숫자가 바뀌었는지 과제 안에서 보이게.
* 휴지통(`.trash`)의 과제도 곱한다 — 되살렸을 때 혼자 억원이면 안 된다(진행일지 줄은 남기지 않는다).
* **실패해도 프로그램은 켜진다.** 못 바꾼 파일은 켤 때 알리고 설정 파일(`money_unit_failed`)에 적는다. 다시 하지는 않는다 —
  다시 하면 이미 바꾼 파일을 두 번 곱한다.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ..config import EFFECT_FIELDS, get_settings

MARK_KEY = "money_unit"
UNIT = "만원"
FACTOR = 10000


def _settings_path() -> Path:
    from . import settings as settings_service

    return settings_service._path()


def _stored() -> dict[str, Any] | None:
    path = _settings_path()
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"__unreadable__": True}
    return data if isinstance(data, dict) else {"__unreadable__": True}


def done() -> bool:
    stored = _stored()
    return bool(stored and stored.get(MARK_KEY) == UNIT)


def _mark(count: int, failed: list[str]) -> None:
    from . import settings as settings_service
    from .. import clock

    stored = _stored() or {}
    stored[MARK_KEY] = UNIT
    stored["money_unit_changed_on"] = clock.today().isoformat()
    stored["money_unit_projects"] = count
    if failed:
        stored["money_unit_failed"] = failed
    settings_service.write_atomic(_settings_path(), json.dumps(stored, ensure_ascii=False, indent=2) + "\n")


def _project_files() -> tuple[list[Path], list[Path]]:
    settings = get_settings()
    live = sorted(settings.projects_dir.glob("*/index.md")) if settings.projects_dir.exists() else []
    trashed = sorted(settings.trash_dir.rglob("index.md")) if settings.trash_dir.exists() else []
    return live, trashed


def _number(value: object) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        return float(value) if value not in (None, "") else None  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _scaled(number: float) -> int | float:
    value = round(number * FACTOR, 2)
    return int(value) if value == int(value) else value


def _convert_file(path: Path, log: bool) -> bool:
    """이 파일의 금액을 곱했으면 True. 금액이 없는 파일은 건드리지 않는다."""
    from ..vault import markdown
    from .projects import log_system_line

    doc = markdown.load(path)
    changes: list[str] = []
    for field in EFFECT_FIELDS:
        number = _number(doc.meta.get(field))
        if number is None:
            continue
        new = _scaled(number)
        doc.meta[field] = new
        label = "예산" if field == "effect_expected" else "쓴 돈"
        changes.append(f"- {label}: {number:g} 억원 → **{new:g} 만원**")
    if not changes:
        return False
    markdown.save(path, doc)
    if log:
        log_system_line(
            path.parent,
            "(예산 단위) 억원 → 만원",
            "가족용으로 바꾸면서 금액 단위를 **억원에서 만원**으로 바꿨다(값 × 10000). 바꾸기 전 내용은 이전 버전에 있다.\n\n"
            + "\n".join(changes) + "\n",
        )
    return True


def convert_once() -> dict[str, Any]:
    """켤 때 · 자료 폴더를 바꿀 때 부른다. 돌려주는 값: {"converted": n, "failed": [...], "skipped": 까닭}."""
    if done():
        return {"converted": 0, "failed": [], "skipped": "done"}
    if _stored() is None:
        # 설정 파일이 없는 폴더 — 새로 설치한 집이다(기업용 판을 쓴 집에는 늘 있다). 첫 저장이 만원 표시를 적는다.
        # 여기서 설정 파일을 만들지 않는다: 설정 파일이 있으면 "자료가 있는 폴더" 로 본다(되살리기 · 모드 고르기).
        return {"converted": 0, "failed": [], "skipped": "fresh"}
    if _stored().get("__unreadable__"):  # type: ignore[union-attr]
        # 읽지 못하는 설정 파일은 덮어쓰지 않는다(settings 가 알리고 기본값으로 돈다) — 고친 뒤 켜면 그때 바꾼다
        return {"converted": 0, "failed": [], "skipped": "unreadable"}
    live, trashed = _project_files()
    converted, failed = 0, []
    for path, log in [(p, True) for p in live] + [(p, False) for p in trashed]:
        try:
            if _convert_file(path, log):
                converted += 1
        except Exception as exc:  # noqa: BLE001 — 한 파일 때문에 켜지지 않으면 안 된다
            failed.append(f"{path.parent.name}: {type(exc).__name__}")
    _mark(converted, failed)
    return {"converted": converted, "failed": failed, "skipped": ""}
