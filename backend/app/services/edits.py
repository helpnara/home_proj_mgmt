"""누가 무엇을 고쳤나 — 쓰기 기록 (TODO 233 ⑥ · R7).

구성원이 쓰기 시작하면 대표는 **무엇이 바뀌었는지** 알아야 한다(홈 "구성원이 고친 것 — 최근 7일"). 두 사람이 같은 글을 고치다
부딪히면 "누가 먼저 고쳤나" 도 말해 줘야 한다(409). 그래서 진행일지 · 첨부 · 개요의 쓰기를 한 줄씩 남긴다.

* 남기는 것 — 시각 · 사람 · 역할 · 무엇(진행일지 추가 …) · 일 번호 · 진행일지 번호. **글 내용은 남기지 않는다**(오류 기록 · 접속 기록과 같은 원칙).
* 자리 — `.logs/edits-YYYY-MM.jsonl`(달마다 한 파일). 지워도 도구는 멈추지 않는다 — 홈의 칸이 비고 409 의 "누가" 가 빠질 뿐이다.
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from .. import clock
from ..config import get_settings

_lock = threading.Lock()


def _file(at: datetime) -> Path:
    return get_settings().logs_dir / f"edits-{at.strftime('%Y-%m')}.jsonl"


def entry_ref(conn: sqlite3.Connection, entry_id: int | None) -> dict[str, str]:
    """가정용 TODO 76 — 일지의 **바뀌지 않는 표**: 만든 시각 · 쓴 사람(md 머리 정보에 있어 옮기기 · 이름 바꾸기 · 색인 다시 만들기에도
    그대로다). 일지 번호(`entry.id`)는 색인이 매기는 번호라 다른 일로 옮기거나 색인을 통째로 다시 만들면 바뀌고, 지운 일지의 번호는
    다음 일지가 다시 받기도 한다 — 그래서 소식이 엉뚱한 일 · 없는 일지로 이어졌다. 만든 시각이 없는 옛 파일은 일 · 파일 자리를 남긴다."""
    if not entry_id:
        return {}
    try:
        row = conn.execute("SELECT project_id, rel_path, created_at, author FROM entry WHERE id = ?", (entry_id,)).fetchone()
    except sqlite3.Error:
        return {}
    if row is None:
        return {}
    place = {"project": row["project_id"], "path": row["rel_path"]}
    return {"created": row["created_at"], "author": row["author"] or "", **place} if row["created_at"] else place


def locate(conn: sqlite3.Connection, entry_id: int | None, ref: dict | None) -> tuple[int, str] | None:
    """기록에 남은 일지가 **지금** 어디 있나 — (일지 번호, 일 번호). 지웠으면 None.

    * 표(만든 시각)가 있으면 그것으로 찾는다 — 옮겼어도 · 번호가 바뀌었어도 찾고, 같은 번호를 받은 다른 일지로 새지 않는다.
      같은 시각(초)이 둘 이상이면(한꺼번에 만든 것 · 복사본) 쓴 사람 → 같은 자리 → 같은 번호 순으로 고른다.
    * 자리(일 · 파일)만 남은 옛 파일 — 그 자리, 없으면 같은 일의 같은 번호(이름만 바꾼 경우)
    * 표가 없는 옛 기록(v155 전) — 번호 그대로"""
    try:
        if ref and ref.get("created"):
            rows = conn.execute("SELECT id, project_id, rel_path, author FROM entry WHERE created_at = ?", (ref["created"],)).fetchall()
            if not rows:
                return None
            best = max(rows, key=lambda row: ((row["author"] or "") == (ref.get("author") or ""),
                                              (row["project_id"], row["rel_path"]) == (ref.get("project"), ref.get("path")),
                                              row["id"] == entry_id))
            return int(best["id"]), best["project_id"]
        if ref and ref.get("path"):
            row = conn.execute("SELECT id, project_id FROM entry WHERE project_id = ? AND rel_path = ?",
                               (ref.get("project"), ref["path"])).fetchone()
            if row is None and entry_id:
                row = conn.execute("SELECT id, project_id FROM entry WHERE id = ? AND project_id = ?",
                                   (entry_id, ref.get("project"))).fetchone()
            return (int(row["id"]), row["project_id"]) if row else None
        if entry_id:
            row = conn.execute("SELECT id, project_id FROM entry WHERE id = ?", (entry_id,)).fetchone()
            return (int(row["id"]), row["project_id"]) if row else None
    except sqlite3.Error:
        return None
    return None


def record(name: str, role: str, action: str, project_id: str | None, entry_id: int | None = None, new_id: int | None = None,
           ref: dict | None = None, new_ref: dict | None = None) -> None:
    now = clock.now()
    base = ""
    if action in ("진행일지 수정", "개요 수정", "역할 · 회고 수정"):
        try:  # 305 — 이 저장이 남긴 고치기 전 보관본. 못 찾아도 기록은 남긴다
            from .edit_diff import latest_stamp

            base = latest_stamp(project_id, entry_id)
        except Exception:  # noqa: BLE001
            base = ""
    # real — 이 PC 의 실제 시각(이전 버전 보관본의 이름과 같은 꼴). 305 — 고치기 전 보관본을 찾아 "바뀐 곳" 을 보인다
    line = json.dumps({"at": now.isoformat(timespec="seconds"), "name": name, "role": role, "action": action,
                       "project_id": project_id, "entry_id": entry_id,
                       "real": datetime.now().strftime("%Y-%m-%d_%H%M%S"), "base": base,
                       # 가정용 TODO 37 — 새로 만든 일지의 번호. `entry_id` 는 비워 둔 채(추가는 "그 사이에 만든 것"으로 묶는다) 따로 남긴다
                       **({"new_id": new_id} if new_id else {}),
                       # 가정용 TODO 76 — 일지의 바뀌지 않는 표(번호가 바뀌어도 지금 자리를 다시 찾는다)
                       **({"ref": ref} if ref else {}), **({"new_ref": new_ref} if new_ref else {})}, ensure_ascii=False)
    with _lock:
        try:
            path = _file(now)
            path.parent.mkdir(parents=True, exist_ok=True)
            fresh = not path.exists()
            with path.open("a", encoding="utf-8") as handle:
                handle.write(line + "\n")
            if fresh:  # 달이 바뀌어 새 파일을 연 때에만 — 날마다 훑지 않는다
                _prune(now)
        except OSError:
            pass  # 기록에 실패해도 쓰기를 막지 않는다


# 가정용 TODO 35 S4 — 고친 기록은 **열두 달**만 둔다(이번 달 + 지난 12달). 읽는 쪽은 홈의 소식(7일) · 409 의 "누가"(방금)뿐이라
# 그보다 오래된 달은 쓰이지 않으면서 해마다 쌓이기만 했다. 진행일지 · 이전 버전 보관본은 건드리지 않는다.
KEEP_MONTHS = 12


def _prune(now: datetime) -> None:
    """보관 기간이 지난 달의 `edits-YYYY-MM.jsonl` 을 지운다. 이름이 그 꼴이 아닌 파일은 손대지 않는다."""
    cutoff = now.year * 12 + now.month - KEEP_MONTHS
    for path in get_settings().logs_dir.glob("edits-*.jsonl"):
        try:
            year, month = (int(part) for part in path.stem.removeprefix("edits-").split("-"))
        except ValueError:
            continue
        if not 1 <= month <= 12:
            continue
        if year * 12 + month < cutoff:
            path.unlink(missing_ok=True)


def _months_between(start: datetime, end: datetime) -> list[str]:
    """시작 달부터 끝 달까지 모든 달 — 327: 예전에는 시작 · 끝 두 달만 읽어 60일(3월 1일 → 1 · 2월)처럼
    가운데 달 · 해 넘김의 쓰기가 "구성원이 고친 것" 에서 빠졌다."""
    year, month = start.year, start.month
    out = []
    while (year, month) <= (end.year, end.month):
        out.append(f"{year:04d}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return out


def _lines(since: datetime) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for month in _months_between(since, clock.now()):
        path = get_settings().logs_dir / f"edits-{month}.jsonl"
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        for raw in text.splitlines():
            try:
                item = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(item, dict) and str(item.get("at", "")) >= since.isoformat(timespec="seconds"):
                out.append(item)
    return out


def recent(conn: sqlite3.Connection, days: int = 7, role: str | tuple[str, ...] | None = "member") -> list[dict[str, Any]]:
    """최근 며칠의 쓰기 — 새 것부터, 일 이름을 붙여. 같은 사람 · 일 · 무엇이 이어지면 한 줄로 묶어 횟수를 센다."""
    since = clock.now() - timedelta(days=days)
    # 파일은 오래된 것부터 쌓인다 — 뒤집은 뒤 시각으로 정렬하면 같은 초에 남은 것도 나중 것이 먼저 선다
    roles = (role,) if isinstance(role, str) else role   # 가정용 TODO 31 — 역할 여럿(구성원 · 관리자)
    items = [item for item in reversed(_lines(since)) if roles is None or item.get("role") in roles]
    items.sort(key=lambda item: item.get("at", ""), reverse=True)
    items = [_resolve(conn, item) for item in items]
    titles: dict[str, str | None] = {}
    grouped: list[dict[str, Any]] = []
    from . import settings as settings_service

    leader = settings_service.leader_name()
    for item in items:
        last = grouped[-1] if grouped else None
        # 305 — 같은 일지끼리만 묶는다(다른 일지를 고친 것까지 한 줄이면 "어디가 바뀌었나" 를 짚을 수 없다)
        if last and (last["name"], last["project_id"], last["action"], last["entry_id"]) == \
                (item.get("name"), item.get("project_id"), item.get("action"), item.get("entry_id")) \
                and last["at"][:10] == str(item.get("at", ""))[:10]:
            last["count"] += 1
            last["first_at"] = item.get("at", "")              # 새 것부터 보므로 묶이는 것은 더 이른 것
            last["first_real"] = item.get("real") or ""
            last["first_base"] = item.get("base") or ""
            if item.get("new_id"):
                last["new_ids"].append(item["new_id"])
            last["legacy_new"] += int(item.get("legacy_new", 0))
            last["gone"] = last["gone"] and bool(item.get("gone"))
            continue
        project_id = item.get("project_id")
        if not project_id and item.get("entry_id"):
            # 가정용 TODO 37 — 일 번호 없이 남은 줄(메모에 답 등)은 일지로 일을 찾는다. 못 찾으면 "그 밖" 그대로
            found = conn.execute("SELECT project_id FROM entry WHERE id = ?", (item["entry_id"],)).fetchone()
            project_id = found["project_id"] if found else None
        if project_id and project_id not in titles:
            row = conn.execute("SELECT title FROM project WHERE id = ?", (project_id,)).fetchone()
            titles[project_id] = row["title"] if row else None
        grouped.append({
            "at": item.get("at", ""), "name": item.get("name", ""), "action": item.get("action", ""),
            # 대표가 노트북 IP 를 구성원 목록 자기 줄에 적고 쓴 것 (TODO 235 ②) — 구성원 권한이지만 "대표" 으로 따로 보인다
            "leader": bool(leader) and item.get("name") == leader,
            "project_id": project_id, "project_title": titles.get(project_id) if project_id else None,
            "entry_id": item.get("entry_id"), "count": 1,
            # 305 — 이 줄의 첫 수정(그 직전 보관본 ↔ 지금) · 본 것 표시의 열쇠(새로 고치면 at 이 바뀌어 다시 "안 봄")
            "first_at": item.get("at", ""), "first_real": item.get("real") or "", "first_base": item.get("base") or "",
            "new_ids": [item["new_id"]] if item.get("new_id") else [],
            "legacy_new": int(item.get("legacy_new", 0)),
            # 가정용 TODO 76 — 가리키던 일지가 지금은 없다(지웠다). 화면은 그 일지로 잇지 않고 일만 연다
            "gone": bool(item.get("gone")),
            # 본 것 표시의 열쇠는 **기록에 남은 그대로** — 일지를 옮겨 지금 자리가 바뀌어도 다시 "안 봄" 이 되지 않게
            "key_at": (item.get("logged_project"), item.get("logged_entry")),
        })
    for line in grouped:
        logged_project, logged_entry = line.pop("key_at")
        line["key"] = "|".join(str(v or "") for v in (line.get("name"), logged_project, logged_entry, line.get("action"), line.get("at")))
        line["entries"] = _entries_of(conn, line)
        line.pop("new_ids", None)
        line.pop("legacy_new", None)
    return grouped


def _resolve(conn: sqlite3.Connection, item: dict[str, Any]) -> dict[str, Any]:
    """가정용 TODO 76 — 기록 한 줄이 가리키는 일지를 **지금 자리**로 고쳐 쓴다(옮긴 일지는 새 일 · 새 번호로, 지운 일지는 `gone`).
    새 일지(`new_id`)도 같다 — 지운 새 일지는 빼고, 번호 없이 남은 옛 기록만 `legacy_new` 로 세어 짐작에 맡긴다."""
    out = dict(item)
    out["logged_project"], out["logged_entry"] = item.get("project_id"), item.get("entry_id")
    if item.get("entry_id"):
        found = locate(conn, item["entry_id"], item.get("ref"))
        if found:
            out["entry_id"], out["project_id"] = found
        else:
            out["entry_id"], out["gone"] = None, True
    if item.get("new_id"):
        found = locate(conn, item["new_id"], item.get("new_ref"))
        out.pop("new_id", None)
        if found:
            out["new_id"] = found[0]
            if item.get("action") == "진행일지 추가":
                out["project_id"] = found[1]
        else:
            out["gone"] = True
    elif item.get("action") == "진행일지 추가":
        out["legacy_new"] = 1
    return out


_MARKS = re.compile(r"^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)+")


def _excerpt(body: str | None, title: str | None) -> str:
    """가정용 TODO 37 — 소식에 붙이는 본문 첫 줄. 머리말 기호(`##` · `-` · `☐`)를 떼고, 서식의 빈 제목(`## 내용`)과 제목을 되풀이한 줄은 건너뛴다."""
    from .plain import inline, photos_label, short_urls, strip_marks

    own = (title or "").strip()
    photos = 0
    for raw in (body or "").splitlines():
        heading = raw.lstrip().startswith("#")
        # 가정용 TODO 73 — 사진은 글에서 빼고 세기만, 링크는 글만(주소가 드러나지 않게)
        text, count = inline(strip_marks(re.sub(r"\*\*|__|`", "", _MARKS.sub("", raw))))
        text = short_urls(text)   # 가정용 TODO 84 — 맨 주소도 "youtu.be 링크" 로
        photos += count
        if not text or text == own or heading:
            continue
        return text if len(text) <= 60 else text[:59].rstrip() + "…"
    return photos_label(photos)   # 글 없이 사진만 — "📷 사진 N장"


def _entries_of(conn: sqlite3.Connection, line: dict[str, Any]) -> list[dict[str, Any]]:
    """가정용 TODO 32 — 소식의 **내용**: 이 줄이 가리키는 일지의 제목 · 날짜 · 쓴 돈. "일지 추가 1" 이 아니라 "새 일지 「축의금 정리」 · 15만원".
    가정용 TODO 37 — 새 일지는 **만들 때 남긴 번호**(`new_ids`)로 찾는다. 번호가 없는 옛 기록만 "그 사람이 그 사이에 만든 일지"로
    짐작한다(쓴 사람 이름이 다르게 남았거나 시각이 어긋나면 못 찾아 "새 일지 N건" 으로 물러났다). 본문 첫 줄(`excerpt`)도 붙인다."""
    action = line.get("action") or ""
    project_id = line.get("project_id")
    if not project_id or not (action.startswith("진행일지") or action in ("메모에 답", "메모 남기기", "할 일 체크")):
        return []
    try:
        if action == "진행일지 추가":
            ids = list(line.get("new_ids") or [])
            if line.get("legacy_new"):   # 가정용 TODO 76 — 번호 없이 남은 옛 기록만 짐작(지운 새 일지를 다른 일지로 채우지 않게)
                from .edit_diff import _new_entries

                ids += [item["id"] for item in _new_entries(conn, project_id, line.get("name") or "", line.get("first_at") or line.get("at") or "", line.get("at") or "")
                        if item["id"] not in ids]
        else:
            ids = [line["entry_id"]] if line.get("entry_id") else []
        if not ids:
            return []
        rows = conn.execute(
            f"SELECT id, title, date, spent, body FROM entry WHERE id IN ({','.join('?' for _ in ids)}) ORDER BY date DESC, id DESC", ids).fetchall()
        return [{"id": row["id"], "title": row["title"], "date": row["date"], "spent": row["spent"], "excerpt": _excerpt(row["body"], row["title"])} for row in rows]
    except Exception:  # noqa: BLE001 — 소식의 덧붙임이라 못 찾아도 줄은 보인다
        return []


def last_editor(project_id: str | None, entry_id: int | None, after: str) -> str | None:
    """`after`(ISO 시각) 뒤에 그 글을 고친 마지막 사람 — 409 의 "누가 먼저 고쳤나". 모르면 None."""
    try:
        since = datetime.fromisoformat(after.replace("Z", "+00:00")) - timedelta(seconds=1)
    except ValueError:
        since = clock.now() - timedelta(days=1)
    found = None
    for item in _lines(since):
        same = item.get("entry_id") == entry_id if entry_id is not None else (item.get("project_id") == project_id and item.get("entry_id") is None)
        if same:
            found = item.get("name") or found
    return found
