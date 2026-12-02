"""팀원역량 기록의 첨부 (TODO 386).

사용자(2026-12-01): *"팀원 역량 강화 활동(기록 탭)에서 관련 자료를 첨부할 수 있게 첨부 기능을 넣으면 좋을 것 같아.
이 화면은 팀원 전체가 볼 수 있으니 공유 차원에서도 도움이 될 것 같고."*

자리 — 기록 파일 옆 `people/<사람>/activities/assets/<기록 파일 이름>/NNN-원래이름`.
* 기록 하나 = md 파일 하나라 폴더가 따로 없다. 기록 파일 이름(날짜-제목)을 폴더 이름으로 쓴다 — DB 번호는
  색인을 다시 만들면 바뀌어 쓸 수 없다. 날짜 · 제목 · 사람을 고쳐 기록 파일이 옮겨 가면 첨부 폴더도 함께 옮긴다
  (`activities.update`), 기록을 지우면 첨부 폴더도 함께 삭제 보관함으로(되돌리면 함께 돌아온다).
* 색인은 `*/activities/*.md` 만 읽어 `assets/` 안의 파일(.md 여도)을 기록으로 착각하지 않는다.
* 같은 행사에 여럿이 가면 기록이 사람 수만큼이다(74) — 첨부는 올린 기록에 붙고, 화면은 같은 행사로 묶은 줄에
  모두의 첨부를 함께 보인다(한 번 올리면 같이 간 사람 모두의 줄에 보인다).

누가 — 올리기 · 지우기는 기록을 고칠 수 있는 쪽(팀장 · 관리자). 팀원 PC 는 팀원역량 기록이 보기만(233 ⑦)이라
허용 목록(`permissions._RULES`)에 넣지 않는다 → 403. 보기 · 내려받기는 기록을 보는 모두.
크기 — 과제 첨부와 같은 최대 크기(설정 › 첨부 최대 크기) · 남은 자리 확인. 스크립트가 돌 수 있는 종류는 내려받기로만(204 ㉒).
"""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import quote

from ..config import get_settings
from ..vault import paths
from . import trash as trash_service

FILES = "assets"   # 첨부 제외 백업이 `assets/` 폴더를 빼는 규칙 그대로(197 ③)


def files_dir_for(record: Path) -> Path:
    """기록 파일(`…/activities/2026-03-02-교육.md`) → 그 첨부 폴더(`…/activities/assets/2026-03-02-교육`)."""
    return record.parent / FILES / record.stem


def _record(conn: sqlite3.Connection, activity_id: int) -> Path:
    from .activities import file_path

    return file_path(conn, activity_id)


def _info(activity_id: int, folder: Path, path: Path) -> dict[str, Any]:
    from .attachments import guess_mime, is_image

    name = path.name.split("-", 1)[1] if path.name[:3].isdigit() and "-" in path.name else path.name
    mime = guess_mime(path.name, None)
    rel = path.relative_to(folder).as_posix()
    return {
        "rel_path": rel,
        "orig_name": name,
        "mime": mime,
        "size_bytes": path.stat().st_size,
        "is_image": is_image(mime),
        "url": f"/api/activities/{activity_id}/files/{quote(rel)}",
        "activity_id": activity_id,   # 391 — 같은 행사의 다른 기록 첨부도 고치는 자리에서 지울 수 있게
    }


def list_for_path(activity_id: int, record: Path) -> list[dict[str, Any]]:
    folder = files_dir_for(record)
    if not folder.is_dir():
        return []
    return [_info(activity_id, folder, path) for path in sorted(folder.iterdir())
            if path.is_file() and not path.name.endswith(".part")]


def list_files(conn: sqlite3.Connection, activity_id: int) -> list[dict[str, Any]]:
    return list_for_path(activity_id, _record(conn, activity_id))


def save(conn: sqlite3.Connection, activity_id: int, filename: str, source: BinaryIO) -> dict[str, Any]:
    from .attachments import _stream_to_temp, safe_filename

    record = _record(conn, activity_id)
    if not record.is_file():
        raise KeyError(activity_id)
    folder = files_dir_for(record)
    tmp_path, _, _ = _stream_to_temp(source, folder)
    clean = safe_filename(filename)
    target = folder / f"{paths.next_sequence_prefix(folder)}-{clean}"
    if target.exists():
        target = paths.unique_path(folder, target.stem, target.suffix)
    os.replace(tmp_path, target)
    return _info(activity_id, folder, target)


def _file(conn: sqlite3.Connection, activity_id: int, rel_path: str) -> Path:
    folder = files_dir_for(_record(conn, activity_id))
    if not rel_path or "/" in rel_path.strip("/") or rel_path.startswith("."):
        raise ValueError("첨부가 아닙니다.")
    path = paths.safe_join(folder, rel_path)
    if not path.is_file() or path.name.endswith(".part"):
        raise FileNotFoundError(rel_path)
    return path


def file_path(conn: sqlite3.Connection, activity_id: int, rel_path: str) -> Path:
    return _file(conn, activity_id, rel_path)


def delete(conn: sqlite3.Connection, activity_id: int, rel_path: str) -> None:
    path = _file(conn, activity_id, rel_path)
    trash = get_settings().trash_dir
    trash.mkdir(parents=True, exist_ok=True)
    target = paths.unique_path(trash, f"{path.stem}-{datetime.now():%Y%m%d%H%M%S}", path.suffix)
    paths.move(path, target)
    trash_service.record("attachment", label=path.name, moved_to=target, origin=path, project_id=None)
    _drop_if_empty(path.parent)


def _drop_if_empty(folder: Path) -> None:
    """빈 첨부 폴더 · 빈 assets 폴더는 치운다(탐색기에서 빈 폴더가 쌓이지 않게)."""
    for directory in (folder, folder.parent):
        try:
            if directory.name and directory.is_dir() and not any(directory.iterdir()):
                directory.rmdir()
        except OSError:
            return


def follow(old_record: Path, new_record: Path) -> None:
    """기록 파일이 옮겨 갔다(날짜 · 제목 · 사람을 고침) — 첨부 폴더도 따라간다."""
    old = files_dir_for(old_record)
    if not old.is_dir():
        return
    new = files_dir_for(new_record)
    if new.exists():
        new = paths.unique_path(new.parent, new.name, "")
    new.parent.mkdir(parents=True, exist_ok=True)
    paths.move(old, new)
    _drop_if_empty(old.parent)


def trash_with(record: Path, record_trash_name: str) -> None:
    """기록을 보관함으로 옮길 때 첨부 폴더도 함께 — 기록을 되돌리면 함께 돌아온다(218 의 주인 · 딸림)."""
    folder = files_dir_for(record)
    if not folder.is_dir():
        return
    trash = get_settings().trash_dir
    target = paths.unique_path(trash, f"{folder.name}-첨부-{datetime.now():%Y%m%d%H%M%S}", "")
    paths.move(folder, target)
    trash_service.record("attachment", label=f"{record.stem} 첨부", moved_to=target, origin=folder,
                         project_id=None, parent=record_trash_name)
    _drop_if_empty(folder.parent)
