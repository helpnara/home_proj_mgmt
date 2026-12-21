"""가정용 TODO 77 — 진행일지의 도구 기록에 남은 "까닭:" → "변경사유:", 켤 때 한 번.

사용자(2026-12-21): "마감일을 변경하면서 사유를 넣으면 진행일지에 '까닭'으로 나오는데, 용어를 '변경사유'로 표현하자."
새 기록은 `projects._log_field_change` · `_log_status_change` 가 "변경사유:" 로 쓴다. 이미 쓰인 기록도 같은 말로 맞춘다.

* 고치는 것 — **도구가 남긴 일지**(`상태변경` 태그)의 줄머리만:
  `(마감)` · `(예산)` 의 "까닭: " → "변경사유: ", `(상태)` 의 "사유: " → "변경사유: ", `(요청 답)` 의 "까닭: " → "사유: ".
  사람이 쓴 일지 · 본문 가운데의 같은 글자는 건드리지 않는다.
* 머리 정보(고친 시각 · 쓴 사람)는 그대로 — 가족 소식에 "고침" 으로 뜨지 않는다. 바꾸기 전 내용은 이전 버전으로 남는다.
* 휴지통의 일도 고친다(되살렸을 때 혼자 옛말이면 안 된다).
* 몇 번을 돌려도 같다(고칠 줄이 없으면 쓰지 않는다). 했다는 표시는 색인 폴더의 작은 파일 — 지워져도 다시 훑을 뿐이다.
* **실패해도 프로그램은 켜진다.**
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from ..config import get_settings

MARK_NAME = "reason-words-v1.done"
TAG = "상태변경"
# 제목 머리 → (옛 줄머리, 새 줄머리)
RULES: tuple[tuple[str, str, str], ...] = (
    ("(마감)", "까닭: ", "변경사유: "),
    ("(예산)", "까닭: ", "변경사유: "),
    ("(상태)", "사유: ", "변경사유: "),
    ("(요청 답)", "까닭: ", "사유: "),
)


def _mark() -> Path:
    return get_settings().index_dir / MARK_NAME


def _log_files() -> list[Path]:
    settings = get_settings()
    files: list[Path] = []
    if settings.projects_dir.exists():
        files += sorted(settings.projects_dir.glob("*/logs/*.md"))
    if settings.trash_dir.exists():
        files += sorted(path for path in settings.trash_dir.rglob("*.md") if path.parent.name == "logs")
    return files


def rewrite(title: str, body: str) -> str:
    """제목에 맞는 줄머리만 바꾼 본문(바꿀 것이 없으면 그대로)."""
    for head, old, new in RULES:
        if title.startswith(head):
            body = re.sub(rf"(?m)^{re.escape(old)}", new, body)
    return body


def convert_file(path: Path) -> bool:
    from ..vault import markdown

    doc = markdown.load(path)
    tags = doc.meta.get("tags") or []
    if TAG not in (tags if isinstance(tags, list) else [tags]):
        return False
    body = doc.body or ""
    fixed = rewrite(str(doc.meta.get("title") or ""), body)
    if fixed == body:
        return False
    markdown.save(path, markdown.MarkdownDoc(doc.meta, fixed))
    return True


def convert_once() -> dict[str, Any]:
    """켤 때 부른다. 돌려주는 값: {"converted": n, "failed": [...], "skipped": "done" | ""}."""
    mark = _mark()
    if mark.exists():
        return {"converted": 0, "failed": [], "skipped": "done"}
    converted, failed = 0, []
    for path in _log_files():
        try:
            if convert_file(path):
                converted += 1
        except Exception as exc:  # noqa: BLE001 — 한 파일 때문에 켜지지 않으면 안 된다
            failed.append(f"{path.parent.parent.name}/{path.name}: {type(exc).__name__}")
    if not failed:
        try:
            mark.parent.mkdir(parents=True, exist_ok=True)
            mark.write_text(f"converted {converted}\n", encoding="utf-8")
        except OSError:
            pass
    return {"converted": converted, "failed": failed, "skipped": ""}
