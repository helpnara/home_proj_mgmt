"""확인 부탁 — 일지를 누가 봐 달라고 짚는다 (가정용 TODO 109).

사용자 — "내가 아내에게 여행 후보지 목록을 주면 아내가 보고 검토해서 피드백을 줄 수 있게 … 아내가 들어와서 확인하지 않으면 전혀 모르고 있게 되는 상황."
메모는 그 일의 담당 · 쓴 사람에게만 "답할 메모" 로 뜬다 — **받는 사람을 짚는 길**이 없었다.

* 자리 — 일지 파일 머리 정보 `asks: [{to, by, at, note, done_at}]`(👍 와 같은 자리). 받는 사람 한 명에 한 줄(다시 부탁하면 새 것으로 바뀐다).
* 받은 사람이 그 일지에 👍 를 누르거나 메모 · 답을 남기면 `done_at` 이 적힌다 — "내 차례" 에서 내려가고, 보낸 사람은 누가 봤는지 안다.
* **고침이 아니다** — 일지의 `updated_at` 을 바꾸지 않는다(👍 와 같다).
"""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from .. import clock
from .. import schemas as rules

NOTE_MAX = 200


def read(meta: dict[str, Any]) -> list[dict[str, str]]:
    """머리 정보의 확인 부탁 — 손으로 고친 이상한 값은 건너뛴다. 받는 사람이 같으면 뒤의 것."""
    out: dict[str, dict[str, str]] = {}
    for item in meta.get("asks") if isinstance(meta.get("asks"), list) else []:
        if not isinstance(item, dict):
            continue
        to = rules.clean_author(str(item.get("to") or ""))
        if not to:
            continue
        out[to] = {"to": to, "by": rules.clean_author(str(item.get("by") or "")), "at": str(item.get("at") or ""),
                   "note": str(item.get("note") or "")[:NOTE_MAX], "done_at": str(item.get("done_at") or "")}
    return list(out.values())


def from_index(raw: str | None) -> list[dict[str, str]]:
    try:
        data = json.loads(raw) if raw else []
    except ValueError:
        data = []
    return [item for item in data if isinstance(item, dict)] if isinstance(data, list) else []


def _write(conn: sqlite3.Connection, entry_id: int, change) -> tuple[sqlite3.Row, Any]:
    """그 일지의 머리 정보에서 확인 부탁만 바꾼다. `change(asks)` 가 새 목록과 돌려줄 값을 준다(바꿀 것이 없으면 목록 자리에 None)."""
    from . import entries as entries_service
    from ..vault import markdown as md
    from ..vault.indexer import index_project
    from .projects import project_dir

    row, path = entries_service.entry_path(conn, entry_id)
    md.ensure_unchanged(path, row["file_mtime"])
    doc = md.load(path)
    asks, result = change(read(doc.meta))
    if asks is not None:
        meta = dict(doc.meta)
        if asks:
            meta["asks"] = [{key: value for key, value in item.items() if value} for item in asks]
        else:
            meta.pop("asks", None)
        md.save(path, md.MarkdownDoc(meta, doc.body))   # updated_at 은 그대로 — 고침이 아니다
        index_project(conn, project_dir(conn, row["project_id"]))
        conn.commit()
    return row, result


def ask(conn: sqlite3.Connection, entry_id: int, by: str, to: list[str], note: str = "") -> list[str]:
    """`to` 에게 이 일지를 봐 달라고 부탁한다. 부탁이 적힌 사람들을 돌려준다(자기 자신 · 빈 이름은 뺀다)."""
    sender = rules.clean_author(by)
    if not sender:
        raise ValueError("누가 부탁하는지 알 수 없습니다 — 이름으로 로그인해 주세요.")
    names = [name for name in dict.fromkeys(rules.clean_author(str(item or "")) for item in to) if name and name != sender]
    if not names:
        raise ValueError("확인을 부탁할 사람을 골라 주세요.")
    text = " ".join(str(note or "").split())[:NOTE_MAX]
    now = clock.now().isoformat(timespec="seconds")

    def change(asks: list[dict[str, str]]):
        kept = [item for item in asks if item["to"] not in names]
        return kept + [{"to": name, "by": sender, "at": now, "note": text, "done_at": ""} for name in names], names

    return _write(conn, entry_id, change)[1]


def done(conn: sqlite3.Connection, entry_id: int, name: str) -> list[str]:
    """`name` 이 받은 열린 부탁을 "확인함" 으로. 알려 줄 사람(부탁한 사람)들을 돌려준다 — 열린 부탁이 없으면 아무것도 바꾸지 않는다."""
    who = rules.clean_author(name)
    row = conn.execute("SELECT asks FROM entry WHERE id = ?", (entry_id,)).fetchone()
    if not who or row is None or not any(item.get("to") == who and not item.get("done_at") for item in from_index(row["asks"])):
        return []   # 파일을 열지 않고 끝낸다 — 👍 · 메모마다 불린다
    now = clock.now().isoformat(timespec="seconds")

    def change(asks: list[dict[str, str]]):
        senders = [item["by"] for item in asks if item["to"] == who and not item["done_at"] and item["by"]]
        if not senders:
            return None, []
        return [{**item, "done_at": now} if item["to"] == who and not item["done_at"] else item for item in asks], list(dict.fromkeys(senders))

    return _write(conn, entry_id, change)[1]


def withdraw(conn: sqlite3.Connection, entry_id: int, to: str) -> None:
    """`to` 에게 한 부탁을 거둔다."""
    who = rules.clean_author(to)

    def change(asks: list[dict[str, str]]):
        kept = [item for item in asks if item["to"] != who]
        return (kept if len(kept) != len(asks) else None), None

    _write(conn, entry_id, change)


def pending_for(conn: sqlite3.Connection, name: str) -> list[dict[str, Any]]:
    """`name` 이 받은, 아직 확인하지 않은 부탁 — 새것부터. "내 차례" 가 그린다."""
    who = rules.clean_author(name)
    if not who:
        return []
    out: list[dict[str, Any]] = []
    for row in conn.execute(
            "SELECT e.id, e.title, e.date, e.asks, p.id AS pid, p.title AS ptitle FROM entry e JOIN project p ON p.id = e.project_id"
            " WHERE e.asks LIKE ?", (f"%{who}%",)):
        for item in from_index(row["asks"]):
            if item.get("to") == who and not item.get("done_at"):
                out.append({"entry_id": row["id"], "entry_title": row["title"], "date": row["date"], "project_id": row["pid"],
                            "project_title": row["ptitle"], "by": item.get("by", ""), "at": item.get("at", ""), "note": item.get("note", "")})
    return sorted(out, key=lambda item: item["at"], reverse=True)
