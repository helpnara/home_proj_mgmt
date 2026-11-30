"""과제 하나만 되살리기 (TODO 371 · 전수 검토 D9).

전체 되살리기(246)는 데이터 폴더를 통째로 바꾼다. 여기서는 ZIP 안의 **과제 하나**만 골라 지금 데이터에 넣는다.

받는 ZIP 두 가지
* **전체 백업**(`과제이력-전체백업-….zip`) — `projects/<폴더>/index.md` 가 과제마다 있다. 그중 하나를 고른다.
* **과제 백업**(과제 상세 › 내보내기 › 원본 폴더 그대로, `<폴더>-백업.zip`) — 맨 위에 `index.md`.
  (합친 문서 · HTML 내보내기는 원본이 아니라 되살릴 수 없다)

같은 번호의 과제가 지금 있으면 고른다 (2026-11-30 사용자 — 권하는 대로)
* **새 번호로** — 같은 연도 · 코드의 다음 번호를 받아 함께 둔다(번호 장부 · 보관함 번호도 피한다).
* **덮어쓰기** — 지금 과제는 **삭제 보관함으로** 옮기고(되돌릴 수 있다) 백업의 것을 그 번호로 둔다.

안전 — 이름은 하나씩 따진다(절대 경로 · `..` 거부, `restore._clean_name`). 데이터 폴더 안 작업 자리에 먼저 다 푼 뒤
옮긴다 — 도중에 실패하면 작업 자리만 지우고 지금 데이터는 그대로.
"""
from __future__ import annotations

import shutil
import sqlite3
import uuid
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from ..config import get_settings
from ..vault import markdown as md
from ..vault import paths
from ..vault.indexer import index_project
from . import restore as restore_service

WORK = ".restoring-project"


def _entries(archive: zipfile.ZipFile) -> list[tuple[zipfile.ZipInfo, PurePosixPath]]:
    out = []
    for info in archive.infolist():
        if info.is_dir():
            continue
        clean = restore_service._clean_name(info.filename)
        if clean is not None:
            out.append((info, clean))
    return out


def _candidates(archive: zipfile.ZipFile) -> list[dict[str, Any]]:
    """ZIP 안의 과제 — 열쇠(과제 폴더의 ZIP 안 머리) · 번호 · 제목 · 파일 수."""
    entries = _entries(archive)
    heads: dict[str, list[PurePosixPath]] = {}
    for _, path in entries:
        parts = path.parts
        # 전체 백업: [감싼 폴더/]projects/<폴더>/...
        if "projects" in parts[:2]:
            at = parts.index("projects")
            if len(parts) > at + 2:
                heads.setdefault("/".join(parts[: at + 2]), []).append(path)
    if not heads:
        # 과제 백업: 맨 위(또는 감싼 폴더 하나 아래)에 index.md
        names = {path for _, path in entries}
        if PurePosixPath("index.md") in names:
            heads[""] = list(names)
        else:
            tops = {path.parts[0] for path in names}
            if len(tops) == 1:
                only = next(iter(tops))
                if PurePosixPath(only, "index.md") in names:
                    heads[only] = list(names)
    found = []
    for head, files in sorted(heads.items()):
        index_name = f"{head}/index.md" if head else "index.md"
        info = next((i for i, p in entries if p.as_posix() == index_name), None)
        if info is None:
            continue
        try:
            doc = md.loads(archive.read(info).decode("utf-8"))
        except (UnicodeDecodeError, ValueError, KeyError):
            continue
        project_id = str(doc.meta.get("id") or "").strip()
        if not project_id:
            continue
        found.append({"key": head, "id": project_id, "title": str(doc.meta.get("title") or ""),
                      "status": str(doc.meta.get("status") or ""), "files": len(files)})
    return found


def inspect(conn: sqlite3.Connection, path: Path) -> dict[str, Any]:
    try:
        with zipfile.ZipFile(path) as archive:
            items = _candidates(archive)
    except zipfile.BadZipFile as exc:
        raise restore_service.RestoreError("ZIP 파일이 아니거나 깨졌습니다.") from exc
    if not items:
        raise restore_service.RestoreError(
            "되살릴 과제를 찾지 못했습니다 — 전체 백업이나 과제 백업(원본 폴더 그대로) ZIP 을 올려 주세요. "
            "합친 문서 · HTML 내보내기는 원본이 아니라 되살릴 수 없습니다.")
    for item in items:
        row = conn.execute("SELECT title FROM project WHERE id = ?", (item["id"],)).fetchone()
        item["exists"] = row is not None
        item["current_title"] = row["title"] if row else None
    return {"items": items}


def apply(conn: sqlite3.Connection, token: str, key: str, mode: str = "new") -> dict[str, Any]:
    from . import projects as projects_service
    from .renumber import split_id

    if mode not in ("new", "overwrite"):
        raise restore_service.RestoreError("같은 번호가 있을 때 새 번호로 둘지 덮어쓸지 골라 주세요.")
    source = restore_service.upload_path(token)
    settings = get_settings()
    work = settings.vault_dir / WORK / uuid.uuid4().hex
    try:
        with zipfile.ZipFile(source) as archive:
            chosen = next((item for item in _candidates(archive) if item["key"] == key), None)
            if chosen is None:
                raise restore_service.RestoreError("고른 과제가 ZIP 에 없습니다 — 다시 올려 주세요.")
            prefix = PurePosixPath(key) if key else None
            work.mkdir(parents=True)
            for info, path in _entries(archive):
                if prefix is not None:
                    if path.parts[: len(prefix.parts)] != prefix.parts:
                        continue
                    rel = PurePosixPath(*path.parts[len(prefix.parts):])
                else:
                    rel = path
                if not rel.parts:
                    continue
                target = paths.safe_join(work, *rel.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)

        index_md = work / "index.md"
        doc = md.load(index_md)
        old_id = chosen["id"]
        title = str(doc.meta.get("title") or old_id)
        exists = conn.execute("SELECT 1 FROM project WHERE id = ?", (old_id,)).fetchone() is not None
        new_id = old_id
        replaced = None
        if exists and mode == "new":
            parsed = split_id(old_id)
            if parsed is None:
                raise restore_service.RestoreError(f"번호 {old_id} 의 모양을 읽지 못해 새 번호를 정할 수 없습니다.")
            year, code, _ = parsed
            new_id = projects_service.next_project_id(int(year), code)
            doc.meta["id"] = new_id
            md.save(index_md, doc)
        elif exists:
            projects_service.archive_project(conn, old_id)   # 지금 것은 보관함으로(되돌릴 수 있다)
            replaced = old_id
            # 354 의 [되돌리기] 알림은 띄우지 않는다 — 같은 번호가 곧 다시 차서, 되돌리면 번호가 겹친다(보관함에서 따로)
            from . import trash as trash_service

            bucket = trash_service.RECORDED.get()
            if bucket is not None:
                bucket.clear()
        final = paths.unique_path(settings.projects_dir, paths.project_dir_name(new_id, title), "")
        paths.move(work, final)
        index_project(conn, final)
        conn.commit()
        return {"id": new_id, "title": title, "from_id": old_id, "renumbered": new_id != old_id,
                "replaced": replaced, "folder": final.name}
    finally:
        shutil.rmtree(work, ignore_errors=True)
        try:
            (settings.vault_dir / WORK).rmdir()
        except OSError:
            pass
