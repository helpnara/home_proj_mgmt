"""다른 일의 첨부를 가리키는 링크(`/files/<일 폴더>/assets/…`) 관리 (가정용 TODO 82 — 기업용 507).

390 의 [다음 단계로 이어 쓰기]는 첨부를 복사하지 않고 **원래 일의 파일**을 가리키는 링크만 남겼다. 그런데 지우기 · [정리] ·
폴더 이름 바꾸기는 **같은 일 안**의 링크만 보았다(218) — 원문 일지를 지우면 첨부가 삭제 보관함으로 가고, 이어 쓴 쪽 링크는 404.

여기서 하는 일
* `refs_into` — 이 일의 첨부 가운데 **다른 일의 글이 가리키는 것**. 지우기 · [정리]가 그것은 남긴다.
* `localize_body` — 글 속의 다른 일 링크를 **이 일의 파일로 복사**하고 링크를 상대 경로로 바꾼다. 원본이 없으면 삭제 보관함에서 찾는다.
  새로 이어 쓰는 글(`entry_move.continue_entry`)과 이미 쌓인 글 고치기(`linkfix`)가 함께 쓴다.
"""
from __future__ import annotations

import re
import shutil
import sqlite3
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from ..config import get_settings
from ..vault import paths

# `](/files/<폴더>/<경로>)` · `](</files/<폴더>/<경로>>)` — 폴더 · 경로는 %인코딩되어 있을 수 있다
_CROSS = re.compile(r"\]\(\s*(?:<(/files/[^>\n]+)>|(/files/[^)\s]+))")


def _split(url: str) -> tuple[str, str] | None:
    parts = url.split("/", 3)            # "", "files", 폴더, 경로
    if len(parts) < 4 or not parts[2] or not parts[3]:
        return None
    return unquote(parts[2]), unquote(parts[3].split("?")[0].split("#")[0])


def links(body: str | None) -> list[tuple[str, str, str]]:
    """본문의 다른 일 링크 — (적힌 그대로, 폴더 이름, 일 폴더 기준 경로)."""
    out: list[tuple[str, str, str]] = []
    for angled, plain in _CROSS.findall(body or ""):
        url = angled or plain
        hit = _split(url)
        if hit:
            out.append((url, hit[0], hit[1]))
    return out


def refs_into(conn: sqlite3.Connection, project_id: str) -> set[str]:
    """이 일의 파일 가운데 **다른 일**의 일지 · 개요 · 정리가 가리키는 것(일 폴더 기준 경로)."""
    row = conn.execute("SELECT dir_name FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        return set()
    found: set[str] = set()
    for table in ("entry", "report"):
        for other in conn.execute(
                f"SELECT body FROM {table} WHERE project_id <> ? AND body LIKE '%/files/%'", (project_id,)):
            found |= {rel for _, folder, rel in links(other["body"]) if folder == row["dir_name"]}
    for other in conn.execute("SELECT body FROM project WHERE id <> ? AND body LIKE '%/files/%'", (project_id,)):
        found |= {rel for _, folder, rel in links(other["body"]) if folder == row["dir_name"]}
    return found


def _from_trash(folder: str, rel: str) -> Path | None:
    """삭제 보관함에 있는 그 파일(가장 최근에 지운 것) — 원본이 이미 지워졌을 때."""
    from . import trash as trash_service

    origin = f"projects/{folder}/{rel}"
    trash = get_settings().trash_dir
    for item in reversed(trash_service._read_manifest()):
        if item.get("origin") == origin and item.get("trash_name") and (trash / str(item["trash_name"])).is_file():
            return trash / str(item["trash_name"])
    return None


def localize_body(body: str, own_dir: Path, doc_dir: str, *, apply: bool) -> tuple[str, dict[str, Any]]:
    """본문의 다른 일 첨부 링크를 이 일의 파일로 — 복사하고 상대 링크로 바꾼다.

    돌려주는 것: (새 본문, {"copied": n, "from_trash": n, "missing": [적힌 링크…]}). apply=False 면 세기만(파일 · 본문 그대로).
    일 폴더 밖(`..`)을 가리키거나 자기 일를 가리키는 링크는 복사 없이 상대 링크로만 바꾼다.
    """
    import posixpath

    from .attachments import link_target

    projects = get_settings().projects_dir
    stats: dict[str, Any] = {"copied": 0, "from_trash": 0, "missing": []}
    done: dict[str, str] = {}
    for url, folder, rel in links(body):
        if url in done:
            continue
        if ".." in rel.split("/"):
            continue
        if folder == own_dir.name:
            new_rel = rel
        else:
            source = paths.safe_join(projects, folder, *rel.split("/"))
            rescued = False
            if not source.is_file():
                found = _from_trash(folder, rel)
                if found is None:
                    stats["missing"].append(url)
                    continue
                source, rescued = found, True
            dest = paths.safe_join(own_dir, *rel.split("/"))
            if dest.exists() and not _same_file(source, dest):
                dest = paths.unique_path(dest.parent, dest.stem, dest.suffix)
            new_rel = dest.relative_to(own_dir).as_posix()
            if apply and not dest.exists():
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, dest)
            stats["from_trash" if rescued else "copied"] += 1
        done[url] = posixpath.relpath(new_rel, doc_dir) if doc_dir else new_rel
    if not apply:
        return body, stats

    def swap(match: re.Match[str]) -> str:
        angled, plain = match.group(1), match.group(2)
        url = angled or plain
        if url not in done:
            return match.group(0)
        return "](" + link_target(done[url])
    return _CROSS.sub(swap, body), stats


def _same_file(one: Path, two: Path) -> bool:
    try:
        return one.stat().st_size == two.stat().st_size and one.read_bytes() == two.read_bytes()
    except OSError:
        return False
