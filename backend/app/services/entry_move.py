"""진행일지를 다른 일로 옮기기 · 다음 단계로 이어 쓰기 (TODO 390).

사용자(2026-12-02): *"시점의 차이로 인해 이미 다음 단계 일이 생성이 된 상황이고 마무리 단계를 진행하고 있다면 현재 작업하고 있는
글을 다음 단계 일로 넘겨야 하는 상황도 있을텐데"* → 권하는 대로(아무 일로나 · 같은 줄기를 위에 · 정리된 일지는 이어 쓰기만).

옮기기(`move`) — 일지 파일을 옮겨 갈 일의 `logs/` 로. 함께 가는 것:
* 그 일지의 첨부 — 이 일지만 쓰는 것은 **옮기고**, 다른 글도 링크하는 것은 **복사**한다(옮기면 그쪽 링크가 끊긴다).
  같은 이름이 이미 있으면 새 이름으로 두고 본문 링크를 고친다. 링크 모양(`../assets/…`)은 일 안 자리가 같아 그대로 산다.
* 대표 메모 · 답(본문 안) · 남은 할 일(본문 안) · 이전 버전(`versions.follow`).
* 앞 일에는 흔적 한 줄 — 개요 머리 정보 `moved_entries`(날짜 · 제목 · 옮겨 간 일 · 옮긴 날). 일 화면 진행일지 위에 보인다.
  되돌리기(같은 끝점으로 원래 일에)면 그 흔적을 지운다.
* 일지 머리에 `moved_from`(어느 일에서 · 언제).

막는 것 — **확정 정리에 들어간 일지**는 옮기지 않는다(앞 단계 정리 이력과 근거가 어긋난다) → 이어 쓰기를 권한다(409).

이어 쓰기(`continue`) — 원문은 그대로 두고, 옮겨 갈 일에 새 일지(오늘 날짜): 맨 위 "← 원래 일 · 날짜 · 제목 에서 이어짐" 링크 +
원문 본문. 첨부는 옮겨 갈 일로 **복사**하고 링크도 그 일 안을 가리킨다(507 — 전에는 원래 일의 파일을 가리키기만 해 원문을 지우면 끊겼다).
"""
from __future__ import annotations

import posixpath
import shutil
import sqlite3
from pathlib import Path
from typing import Any
from urllib.parse import quote

from .. import clock
from ..vault import markdown as md
from ..vault import paths, versions
from ..vault.indexer import index_project
from .projects import now_iso, project_dir


class ReportedEntryError(Exception):
    """확정 정리에 들어간 일지 — 옮기지 않는다(409)."""


def _reported(conn: sqlite3.Connection, entry_id: int) -> str | None:
    row = conn.execute(
        "SELECT MIN(r.report_date) AS d FROM report_entry re JOIN report r ON r.id = re.report_id"
        " WHERE re.entry_id = ? AND r.frozen_at IS NOT NULL", (entry_id,)).fetchone()
    return row["d"] if row else None


def _project(conn: sqlite3.Connection, project_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT id, title FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise KeyError(project_id)
    return row


def _rewrite(text: str, old_rel: str, new_rel: str) -> str:
    """본문 · 머리 정보 속 첨부 경로를 바꾼다 — 그대로 적힌 것과 %인코딩된 것 모두."""
    for old, new in ((old_rel, new_rel), (quote(old_rel), quote(new_rel))):
        text = text.replace(old, new)
    return text


def move_entry(conn: sqlite3.Connection, entry_id: int, target_id: str) -> dict[str, Any]:
    from .attachments import ENTRY_DOC_DIR, referenced_paths
    from .entries import _owned_attachments, entry_path, require_project_folder

    row, path = entry_path(conn, entry_id)
    source_id = row["project_id"]
    if target_id == source_id:
        raise ValueError("지금 일과 같은 일입니다.")
    target = _project(conn, target_id)
    reported = _reported(conn, entry_id)
    if reported:
        raise ReportedEntryError(
            f"{reported} 정리에 들어간 일지라 옮기지 않습니다 — 앞 일의 정리이력과 근거가 어긋납니다. "
            "[다음 단계로 이어 쓰기]로 새 일에 이어 쓰세요.")
    source_dir = project_dir(conn, source_id)
    target_dir = project_dir(conn, target_id)
    require_project_folder(target_dir)

    doc = md.load(path)
    # 첨부 — 이 일지만 쓰면 옮기고, 다른 글도 쓰면 복사
    owned = {a["rel_path"] for a in _owned_attachments(conn, row)}
    linked = {p for p in referenced_paths([(doc.body or "", ENTRY_DOC_DIR)]) if p.startswith("assets/")}
    linked |= {a["rel_path"] for a in conn.execute(
        "SELECT rel_path FROM attachment WHERE entry_id = ? AND rel_path LIKE 'assets/%'", (entry_id,))}
    moves: list[tuple[Path, Path, bool]] = []
    body, meta_files = doc.body or "", list(doc.meta.get("attachments") or [])
    for rel in sorted(linked):
        source_file = source_dir / rel
        if not source_file.is_file():
            continue
        dest = target_dir / rel
        if dest.exists():
            dest = paths.unique_path(dest.parent, dest.stem, dest.suffix)
        new_rel = dest.relative_to(target_dir).as_posix()
        if new_rel != rel:
            body = _rewrite(body, rel, new_rel)
            meta_files = [new_rel if item == rel else item for item in meta_files]
        moves.append((source_file, dest, rel in owned))

    logs = target_dir / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    new_path = paths.unique_path(logs, path.stem, ".md")
    meta = dict(doc.meta)
    meta["attachments"] = meta_files
    meta["moved_from"] = {"project": source_id, "at": now_iso()}
    meta["updated_at"] = now_iso()

    # 파일 먼저(첨부 → 일지), 실패하면 옮긴 것을 되돌린다
    done: list[tuple[Path, Path, bool]] = []
    try:
        for source_file, dest, owned_file in moves:
            dest.parent.mkdir(parents=True, exist_ok=True)
            if owned_file:
                paths.move(source_file, dest, retry=True)
            else:
                shutil.copy2(source_file, dest)
            done.append((source_file, dest, owned_file))
        md.save(new_path, md.MarkdownDoc(meta, body))
    except Exception:
        for source_file, dest, owned_file in reversed(done):
            try:
                if owned_file:
                    paths.move(dest, source_file)
                else:
                    dest.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    versions.follow(path, new_path)
    path.unlink()

    _trace(source_dir, target_dir, source_id, target_id, row, add=True)
    index_project(conn, source_dir)
    index_project(conn, target_dir)
    conn.commit()
    new = conn.execute("SELECT id FROM entry WHERE project_id = ? AND rel_path = ?",
                       (target_id, new_path.relative_to(target_dir).as_posix())).fetchone()
    return {"id": int(new["id"]) if new else None, "project_id": target_id, "project_title": target["title"],
            "from_project": source_id, "attachments": len(moves)}


def _trace(source_dir: Path, target_dir: Path, source_id: str, target_id: str, row: sqlite3.Row, add: bool) -> None:
    """앞선 일(source) 개요 머리에 흔적 한 줄. 되돌림(옮겨 간 일 → 원래 일)이면 원래 일의 흔적을 지운다."""
    # 옮겨 가는 일(target)에 이 일지의 흔적이 있으면(되돌리기) 지운다
    back = target_dir / "index.md"
    doc = md.load(back)
    trail = list(doc.meta.get("moved_entries") or [])
    kept = [t for t in trail if not (isinstance(t, dict) and t.get("to") == source_id
                                     and t.get("title") == row["title"] and t.get("date") == row["date"])]
    if len(kept) != len(trail):
        doc.meta["moved_entries"] = kept or None
        if not kept:
            doc.meta.pop("moved_entries", None)
        md.save(back, doc)
        return  # 되돌리기 — 원래 자리로 왔으니 흔적을 새로 남기지 않는다
    if not add:
        return
    front = source_dir / "index.md"
    doc = md.load(front)
    trail = list(doc.meta.get("moved_entries") or [])
    trail.append({"date": row["date"], "title": row["title"], "to": target_id, "at": clock.today().isoformat()})
    doc.meta["moved_entries"] = trail
    md.save(front, doc)


def continue_entry(conn: sqlite3.Connection, entry_id: int, target_id: str, author: str | None = None) -> dict[str, Any]:
    """원문은 두고, 옮겨 갈 일에 이어 쓰는 새 일지(오늘)."""
    from .attachments import _REF_PATTERN, resolve_link
    from .entries import create_entry, entry_path

    row, path = entry_path(conn, entry_id)
    source_id = row["project_id"]
    if target_id == source_id:
        raise ValueError("지금 일과 같은 일입니다.")
    target = _project(conn, target_id)
    source_dir = project_dir(conn, source_id)
    doc = md.load(path)

    def absolute(match) -> str:
        whole, angled, plain = match.group(0), match.group(1), match.group(2)
        link = angled or plain
        resolved = resolve_link(link, "logs")
        if not resolved:
            return whole
        url = f"/files/{quote(source_dir.name)}/{quote(resolved)}"
        return whole.replace(f"<{link}>" if angled else link, url, 1)

    body = _REF_PATTERN.sub(absolute, doc.body or "")
    # 가정용 TODO 82 (기업용 507) — 첨부를 **옮겨 갈 일로 복사**하고 링크도 그 일 안의 상대 경로로. 전에는 원래 일의 파일을 가리키기만 해서,
    # 원문 일지를 지우거나(첨부가 삭제 보관함으로) 원래 일의 이름을 바꾸면 이어 쓴 쪽 링크가 끊겼다.
    from . import crosslinks
    from .entries import require_project_folder

    target_dir = project_dir(conn, target_id)
    require_project_folder(target_dir)
    body, _ = crosslinks.localize_body(body, target_dir, "logs", apply=True)
    head = (f"> ← [{source_id} · {row['date']} · {row['title']}](#/projects/{quote(source_id)}?entry={entry_id}) 에서 이어짐\n\n")
    new_id = create_entry(conn, target_id, {"date": clock.today().isoformat(), "title": row["title"],
                                             "body": head + body, "author": author})
    return {"id": new_id, "project_id": target_id, "project_title": target["title"], "from_project": source_id}


def moved_trail(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    """일 화면 진행일지 위의 "옮긴 일지" 흔적."""
    try:
        doc = md.load(project_dir(conn, project_id) / "index.md")
    except (OSError, KeyError, ValueError):
        return []
    out = []
    for item in doc.meta.get("moved_entries") or []:
        if isinstance(item, dict) and item.get("to"):
            to = conn.execute("SELECT title FROM project WHERE id = ?", (str(item["to"]),)).fetchone()
            out.append({"date": str(item.get("date") or ""), "title": str(item.get("title") or ""),
                        "to": str(item["to"]), "to_title": to["title"] if to else "", "at": str(item.get("at") or "")})
    return out


def lineage_first(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    """옮겨 갈 일 고르기 — 같은 줄기(뒤 단계 · 앞 단계)를 위에, 그다음 끝나지 않은 일."""
    from ..config import FINISHED_STATUSES

    after = [r["project_id"] for r in conn.execute(
        "SELECT project_id FROM project_predecessor WHERE predecessor_id = ? ORDER BY project_id", (project_id,))]
    before = [r["predecessor_id"] for r in conn.execute(
        "SELECT predecessor_id FROM project_predecessor WHERE project_id = ? ORDER BY predecessor_id", (project_id,))]
    out: list[dict[str, Any]] = []
    seen = {project_id}
    for pid, relation in [(p, "다음 단계") for p in after] + [(p, "앞 단계") for p in before]:
        row = conn.execute("SELECT id, title, status FROM project WHERE id = ?", (pid,)).fetchone()
        if row and pid not in seen:
            seen.add(pid)
            out.append({"id": row["id"], "title": row["title"], "status": row["status"], "relation": relation})
    marks = ",".join("?" * len(FINISHED_STATUSES))
    for row in conn.execute(f"SELECT id, title, status FROM project WHERE status NOT IN ({marks}) ORDER BY id DESC",
                            [*FINISHED_STATUSES]):
        if row["id"] not in seen:
            seen.add(row["id"])
            out.append({"id": row["id"], "title": row["title"], "status": row["status"], "relation": ""})
    return out
