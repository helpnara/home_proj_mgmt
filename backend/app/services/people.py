"""가족 구성원와 표기 통일."""
from __future__ import annotations

import sqlite3
from typing import Any

from ..config import FINISHED_STATUSES
from ..vault import markdown as md
from ..vault.indexer import index_project
from . import settings as settings_service
from .projects import now_iso, project_dir


def overview(conn: sqlite3.Connection) -> dict[str, Any]:
    """구성원 목록과, 실제로 일에 쓰이고 있는 이름을 함께 돌려준다.

    둘을 나란히 보여야 "구성원 목록에 없는데 쓰이고 있는 이름"이 눈에 띈다.
    그것이 표기 흔들림이 숨어 있는 자리다.
    """
    registered = settings_service.people()
    names = {person["name"] for person in registered}

    used = {
        row["name"]: row["n"]
        for row in conn.execute(
            "SELECT name, COUNT(*) AS n FROM project_owner GROUP BY name ORDER BY n DESC, name"
        )
    }
    # 떠난 사람이 아직 담당으로 남아 있는 **끝나지 않은** 일의 수 (TODO 122).
    # 구성원 목록 화면에서 "이 사람은 아직 N건이 남아 있다" 를 바로 보여 준다.
    marks = ",".join("?" for _ in FINISHED_STATUSES)
    unfinished = {
        row["name"]: row["n"]
        for row in conn.execute(
            "SELECT po.name AS name, COUNT(DISTINCT po.project_id) AS n"
            " FROM project_owner po JOIN project p ON p.id = po.project_id"
            f" WHERE p.status NOT IN ({marks}) GROUP BY po.name",
            FINISHED_STATUSES,
        )
    }
    # 일의 담당 말고 이 이름이 적힌 기록 (TODO 275) — 함께하는 곳 담당 · 담당과 역할.
    # 구성원 목록에서 이름을 고치거나 뺄 때 "기록이 남는다" 를 알리고, 구성원 목록에 없는 이름도 [통일]로 고칠 수 있게
    # 281 — 한 칸에 쉼표로 여럿을 적은 이름("홍길동, 김철수")은 **사람마다** 센다(접수 리더 · 함께하는 곳 담당자 등)
    from ..names import split_people

    records: dict[str, int] = {}
    # 가정용 TODO 2 — 면담 · 교육 · 경험 · 접수 표는 뺐다(함께하는 곳 담당 · 담당과 역할만 센다)
    for sql in ("SELECT person AS name, COUNT(*) AS n FROM project_partner WHERE person != '' GROUP BY person",
                "SELECT name, COUNT(*) AS n FROM project_contribution WHERE derived = 0 GROUP BY name"):
        try:
            for row in conn.execute(sql):
                for name in split_people(row["name"]):
                    records[name] = records.get(name, 0) + row["n"]
        except sqlite3.Error:
            continue
    split_used: dict[str, int] = {}
    for name, count in used.items():
        for one in split_people(name):
            split_used[one] = split_used.get(one, 0) + count
    used = split_used
    others = {name: n for name, n in records.items() if name not in names and name not in used}
    from . import auth

    have_password = auth.names_with_password()
    from . import second

    have_second = second.names_enabled()
    return {
        "people": [
            {
                **person,
                "used": used.get(person["name"], 0),
                "unfinished": unfinished.get(person["name"], 0),
                "records": records.get(person["name"], 0),
                # 가정용 TODO 5 — 비밀번호를 정했는지만(해시는 내보내지 않는다)
                "has_password": person["name"] in have_password,
                "has_second": person["name"] in have_second,   # 가정용 TODO 58 — 2단계 인증을 켰는지만
            }
            for person in registered
        ],
        # 구성원 목록에 없는데 일에 쓰이고 있는 이름. 오타이거나, 구성원 목록에 넣어야 할 사람이다.
        # 275 — 일의 담당이 아니라 면담 · 교육 · 경험 · 접수에만 남은 이름도(used 0, records n)
        "unregistered": [
            {"name": name, "used": count, "records": records.get(name, 0)} for name, count in used.items() if name not in names
        ] + [{"name": name, "used": 0, "records": n} for name, n in sorted(others.items())],
    }


def _swap(names: list[str], old: str, new: str | None) -> list[str]:
    """이름 목록에서 old → new (`new=None` 이면 뺀다). 새 이름이 이미 있으면 겹쳐 남기지 않는다."""
    out: list[str] = []
    for name in names:
        name = str(name).strip()
        if name == old:
            if new is None:
                continue
            name = new
        if name and name not in out:
            out.append(name)
    return out


def _replace_in_projects(
    conn: sqlite3.Connection, project_ids: list[str], old: str, new: str | None
) -> list[str]:
    """일 파일의 담당자 이름을 바꾼다(또는 `new=None` 이면 뺀다). **파일이 원본이다.**

    TODO 214 D9 — 함께하는 곳 담당자(`partners[].people`)도 함께 바꾼다. 담당 · 함께하는 곳 어느 쪽이든 바뀐 일의 번호를 돌려준다.
    """
    return [project_id for project_id, _, _ in _rename_in_projects(conn, project_ids, old, new)]


def _rename_in_projects(
    conn: sqlite3.Connection, project_ids: list[str], old: str, new: str | None, *, handover: bool = False
) -> list[tuple[str, bool, bool]]:
    """일마다 (번호, 담당이 바뀌었나, 함께하는 곳이 바뀌었나). 바뀐 것이 없는 일은 파일을 건드리지 않는다.

    담당과 역할 (TODO 237) — **넘기기**(`handover`)는 다른 사람에게 일을 넘기는 것이라 담당 기간이 따라 적힌다
    (옛 사람은 오늘까지, 받은 사람은 오늘부터). **표기 통일**은 같은 사람이라 줄의 이름만 바꾼다.
    """
    from .. import contributions as contrib
    from .projects import date_today, normalize_partners

    out: list[tuple[str, bool, bool]] = []
    for project_id in project_ids:
        directory = project_dir(conn, project_id)
        index_md = directory / "index.md"
        doc = md.load(index_md)
        owners = doc.meta.get("owners") or []
        if isinstance(owners, str):
            owners = [owners]
        owners = [str(name).strip() for name in owners]
        new_owners = _swap(owners, old, new)
        owners_changed = old in owners
        partners = normalize_partners(doc.meta.get("partners"))
        partners_changed = any(old in row["people"] for row in partners)
        if not owners_changed and not partners_changed:
            continue
        if owners_changed:
            rows = (contrib.follow_owners(doc.meta, new_owners, date_today()) if handover or new is None
                    else contrib.rename(doc.meta, old, new))
            if rows is not None:
                doc.meta["contributions"] = contrib.to_meta(rows)
            doc.meta["owners"] = new_owners
        if partners_changed:
            # 넘기기(new=None 은 쓰지 않음)든 통일이든 가족 줄은 그대로, 사람만 바꾼다
            doc.meta["partners"] = [{**row, "people": _swap(row["people"], old, new)} for row in partners]
        doc.meta["updated_at"] = now_iso()
        md.save(index_md, doc)
        index_project(conn, directory)
        out.append((project_id, owners_changed, partners_changed))
    return out


def _projects_naming(conn: sqlite3.Connection, name: str, include_finished: bool = True) -> list[str]:
    """그 이름이 담당 또는 함께하는 곳 담당으로 들어간 일의 번호."""
    sql = ("SELECT p.id AS id FROM project p WHERE p.id IN ("
           " SELECT project_id FROM project_owner WHERE name = ?"
           " UNION SELECT project_id FROM project_partner WHERE person = ?)")
    params: list[Any] = [name, name]
    if not include_finished:
        sql += f" AND p.status NOT IN ({','.join('?' for _ in FINISHED_STATUSES)})"
        params.extend(FINISHED_STATUSES)
    return [row["id"] for row in conn.execute(sql + " ORDER BY p.id", params)]


def handover_targets(conn: sqlite3.Connection, old: str) -> list[dict[str, Any]]:
    """352 — 넘기기 창이 보일 일: 그 사람이 담당 · 함께하는 곳 담당인 **끝나지 않은** 일."""
    old = " ".join((old or "").split())
    ids = _projects_naming(conn, old, include_finished=False)
    rows = []
    for project_id in ids:
        row = conn.execute("SELECT id, title, status FROM project WHERE id = ?", (project_id,)).fetchone()
        owner = conn.execute("SELECT 1 FROM project_owner WHERE project_id = ? AND name = ?", (project_id, old)).fetchone()
        rows.append({"id": row["id"], "title": row["title"], "status": row["status"],
                     "role": "담당" if owner else "함께하는 곳 담당"})
    return rows


def _names(old: str, new: str, empty_message: str) -> tuple[str, str]:
    """옛 이름은 그대로(손으로 고친 이상한 표기를 고치려고 부르는 자리다), 새 이름은 구성원 목록 규칙으로 (TODO 214 F6)."""
    old, new = (old or "").strip(), (new or "").strip()
    if not old or not new:
        raise ValueError(empty_message)
    if old == new:
        raise ValueError("두 이름이 같습니다.")
    return old, settings_service.person_name(new)


def handover(
    conn: sqlite3.Connection, old: str, new: str, *, include_finished: bool = False,
    assignments: dict[str, str] | None = None, memo: str = "",
) -> dict[str, Any]:
    """담당자를 넘긴다 — 전배·퇴사로 빠진 사람의 일을 다른 사람에게 (TODO 122).

    `rename_owner`(표기 통일)와 **뜻이 다르다.** 저쪽은 같은 사람의 이름을 바로잡는 것이라
    구성원 목록의 이름까지 바꾸지만, 이쪽은 **다른 사람에게 일을 넘기는 것**이다. 그래서

    * 구성원 목록은 건드리지 않는다 — 떠난 사람은 떠난 사람으로 남는다.
    * **끝난 일은 기본으로 손대지 않는다.** 그때 그 사람이 한 것은 사실이고,
      바꾸면 지난 정리·지난해 구성원별 성과와 어긋난다.
    * TODO 214 D9 — 담당뿐 아니라 **함께하는 곳 담당 · 풀에 있는 접수의 일리더**도 넘긴다(남은 일).
      역량 · 면담 기록은 넘기지 않는다 — 그 사람의 지난 이력이지 일감이 아니다.
    """
    from .projects import log_system_line

    memo = " ".join((memo or "").split())[:500]
    if assignments is not None:
        # 352 — 일마다 받을 사람(빈 값은 넘기지 않음). 받을 사람이 없는 일만 남으면 400
        old = " ".join((old or "").split())
        picked = {pid: " ".join((name or "").split()) for pid, name in assignments.items() if (name or "").strip()}
        if not old or not picked:
            raise ValueError("넘길 일마다 받을 사람을 한 명 이상 고르세요.")
        if any(name == old for name in picked.values()):
            raise ValueError("떠나는 사람에게 다시 넘길 수는 없습니다.")
        allowed = set(_projects_naming(conn, old, include_finished))
        changes = []
        for project_id, name in picked.items():
            if project_id in allowed:
                changes += _rename_in_projects(conn, [project_id], old, name, handover=True)
        new = " ".join((new or "").split())
    else:
        old, new = _names(old, new, "넘길 사람과 받을 사람을 모두 고르세요.")
        picked = None
        targets = _projects_naming(conn, old, include_finished)
        changes = _rename_in_projects(conn, targets, old, new, handover=True)
    # 352 — 넘긴 일마다 진행일지에 한 줄 "(담당) A → B" (+ 인수인계 메모). 실패해도 넘기기는 그대로
    for project_id, owners_changed, _ in changes:
        if not owners_changed:
            continue
        to = picked[project_id] if picked is not None else new
        log_system_line(project_dir(conn, project_id), f"(담당) {old} → {to}",
                        f"담당을 **{old}** 에서 **{to}** 에게 넘겼다.\n" + (f"\n넘겨주는 메모: {memo}\n" if memo else ""))
    reindex = {project_id for project_id, owners_changed, _ in changes if owners_changed}
    for project_id in reindex:
        index_project(conn, project_dir(conn, project_id))
    conn.commit()
    changed = [project_id for project_id, _, _ in changes]
    return {"changed": changed, "count": len(changed), "old": old, "new": new,
            "include_finished": include_finished,
            "counts": {"owners": sum(1 for _, o, _ in changes if o), "partners": sum(1 for _, _, p in changes if p)}}


def rename_owner(conn: sqlite3.Connection, old: str, new: str) -> dict[str, Any]:
    """사람 표기를 한 번에 바꾼다. **파일이 원본이므로 파일부터 고친다.**

    `권 경락` → `권경락` 처럼 이미 쌓인 흔들림을 정리하는 데 쓴다.
    TODO 214 D9 — 담당 · 함께하는 곳 담당 · 구성원 목록. (가정용 TODO 2 — 역량 · 면담 · 접수 기록은 뺐다)
    작성자 · 등록자(author · created_by)는 그때의 사실이라 두고, 끝난 일도 바꾼다(같은 사람의 표기이므로).
    """
    old, new = _names(old, new, "바꿀 이름과 새 이름을 모두 입력하세요.")
    changes = _rename_in_projects(conn, _projects_naming(conn, old), old, new)
    # 가정용 TODO 2 — 역량 · 면담 · 경험 · 접수 기록은 뺐다(그 파일은 데이터 폴더에 그대로 두고 읽지 않는다)

    # 구성원 목록에서도 이름을 바꾼다 (사번·계정은 그대로 따라간다).
    registered = settings_service.people()
    if any(person["name"] == old for person in registered):
        merged: list[dict[str, str]] = []
        for person in registered:
            if person["name"] == old:
                person = {**person, "name": new}
            if not any(existing["name"] == person["name"] for existing in merged):
                merged.append(person)
        settings_service.save({"people": merged})

    conn.commit()
    changed = [project_id for project_id, _, _ in changes]
    return {"changed": changed, "count": len(changed), "old": old, "new": new,
            "counts": {"owners": sum(1 for _, o, _ in changes if o), "partners": sum(1 for _, _, p in changes if p)}}
