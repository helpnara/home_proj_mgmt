"""구성원이 쓸 수 있는 것 — 한 곳에서 (TODO 233).

사용자 결정(2026-11-03):

* 구성원은 **본인이 담당인 일**만 고친다 — 그중 **진행일지 · 첨부 · 개요 본문** 만(②).
  상태 · 일정 · 금액 · 담당자 · 속성 · 분류 · 그룹 · 번호 · 보관 · 지우기 · 정리는 대표만(④).
* 같은 일이라도 **남이 쓴 진행일지는 보기만**(③) — 고치고 지우는 것은 본인이 쓴 것만.
* 본인 면담은 **보기만**(⑤ — 고치는 것은 대표), 구성원역량 기록도 보기만(⑦).

규칙은 **허용 목록**이다 — 여기 없는 쓰기는 모두 403. 끝점이 늘어도 구성원에게 저절로 열리지 않는다.
담당인지 · 본인이 썼는지는 **서버가 색인에서** 본다(화면이 보낸 값을 믿지 않는다).
개요 PATCH 의 "본문만" 은 몸통을 읽어야 알 수 있어 `api/projects.py` 가 한 번 더 본다(`member_fields_ok`).
"""
from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass
from urllib.parse import unquote

from .who import MEMBER, User

DENIED = "담당 일의 진행일지 · 첨부 · 개요 · 자기 역할과 돌아보기만 고칠 수 있습니다."
NOT_YOURS = "남이 쓴 진행일지는 고치거나 지울 수 없습니다 — 쓴 사람이나 관리자에게 말해 주세요."
NOT_OWNER = "담당 일만 고칠 수 있습니다 — 이 일의 담당자가 아닙니다."
NOT_YOUR_ROW = "자기 줄만 고칠 수 있습니다 — 다른 사람의 역할 · 돌아보기는 그 사람이나 관리자가 고칩니다."
PROJECT_FIELDS_DENIED = "구성원은 개요 본문만 고칠 수 있습니다 — 상태 · 일정 · 예산 · 담당자 같은 칸은 관리자가 고칩니다."

# 구성원이 PATCH /api/projects/{id} 로 보낼 수 있는 칸
MEMBER_PROJECT_FIELDS = frozenset({"body", "base_updated_at", "base_body_rev"})

# (방법, 경로, 이름) — 이름은 쓰기 기록(edits)과 홈 "구성원이 고친 것" 의 말이 된다
_RULES: list[tuple[str, re.Pattern[str], str]] = [
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/entries$"), "진행일지 추가"),
    ("PATCH", re.compile(r"^/api/entries/(?P<entry>\d+)$"), "진행일지 수정"),
    ("DELETE", re.compile(r"^/api/entries/(?P<entry>\d+)$"), "진행일지 삭제"),
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/attachments$"), "첨부 추가"),
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/attachments$"), "첨부 추가"),
    ("DELETE", re.compile(r"^/api/attachments/(?P<attachment>\d+)$"), "첨부 삭제"),
    ("PATCH", re.compile(r"^/api/projects/(?P<project>[^/]+)$"), "개요 수정"),
    # 370 — 대표 메모에 답하기 — 담당 일의 일지면(남이 쓴 일지여도) 답할 수 있다
    ("POST", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/memo/answer$"), "메모에 답"),
    # 가정용 TODO 38 — 메모마다 답(댓글의 댓글) · 남이 쓴 일지의 할 일 체크(☐ ↔ ☑ 만)
    ("POST", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/memo/\d+/answer$"), "메모에 답"),
    ("POST", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/task$"), "할 일 체크"),
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/task$"), "할 일 체크"),   # 가정용 TODO 107 — 개요의 할 일 체크
    # 383 — 자기 답 고치기 · 지우기(자기 것인지는 끝점이 본다 — 대표 메모는 403)
    ("PATCH", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/memo/\d+$"), "답 고치기"),
    ("DELETE", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/memo/\d+$"), "답 지우기"),
    # 389 — 앞 단계에서 넘어온 할 일 닫기(체크 · 넘기지 않음) — **뒤 단계** 담당이면(원본이 앞 단계 파일이어도, 끝점이 앞 단계인지 본다)
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/carried$"), "넘어온 할 일 닫기"),
    # 390 — 진행일지를 다른 일로 옮기기 · 다음 단계로 이어 쓰기 — 자기 일지 · 맡은 일(옮겨 갈 일도 담당인지는 끝점이 본다)
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/move$"), "진행일지 옮기기"),
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/continue$"), "진행일지 이어 쓰기"),
    # 365 — 담당 일의 완료 · 보류 요청(진행일지 한 줄로 남는다)
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/request$"), "완료 · 보류 요청"),
    # 담당과 역할 · 회고 (TODO 237) — 자기 줄만(`person` 이 자기 이름)
    ("PUT", re.compile(r"^/api/projects/(?P<project>[^/]+)/contributions/(?P<person>[^/]+)$"), "역할 · 회고 수정"),
]
# 쓰다 만 글 — 사람마다 따로 둔다(drafts 가 사람 폴더로 나눈다). 쓰기 기록에는 남기지 않는다
_DRAFTS = re.compile(r"^/api/drafts(/[^/]+)?$")
# 지금 고치는 중 알림 (TODO 317) — 메모리에만 두는 알림이라 쓰기 기록에 남기지 않는다
_PRESENCE = re.compile(r"^/api/presence/(beat|leave)$")


@dataclass
class Decision:
    allowed: bool
    reason: str = ""
    action: str = ""
    project_id: str | None = None
    entry_id: int | None = None
    record: bool = True  # 쓰기 기록에 남길 것인가


def owns(conn: sqlite3.Connection, project_id: str, name: str) -> bool:
    row = conn.execute("SELECT 1 FROM project_owner WHERE project_id = ? AND name = ?", (project_id, name)).fetchone()
    return row is not None


def member_projects(conn: sqlite3.Connection, name: str) -> list[str]:
    """이 사람이 담당인 일 번호 — 화면이 [수정] 단추를 세울 곳(`/api/me`)."""
    return [row["project_id"] for row in conn.execute(
        "SELECT po.project_id FROM project_owner po JOIN project p ON p.id = po.project_id"
        " WHERE po.name = ? ORDER BY po.project_id", (name,))]


def joined_projects(conn: sqlite3.Connection, name: str) -> list[str]:
    """담당은 아니지만 [담당과 역할]에 이름이 있는 일 번호 (TODO 454 — 팀원 화면에 "참여" 로 옅게 표시)."""
    return [row["project_id"] for row in conn.execute(
        "SELECT DISTINCT pc.project_id FROM project_contribution pc JOIN project p ON p.id = pc.project_id"
        " WHERE pc.name = ? AND NOT EXISTS (SELECT 1 FROM project_owner po WHERE po.project_id = pc.project_id AND po.name = ?)"
        " ORDER BY pc.project_id", (name, name))]


def check(conn: sqlite3.Connection, user: User, method: str, path: str) -> Decision:
    """구성원의 쓰기 하나를 판정한다. 대표 · 읽기는 여기 오지 않는다(미들웨어가 가른다)."""
    if user.role != MEMBER:
        return Decision(False, DENIED)
    if _DRAFTS.match(path) or _PRESENCE.match(path):
        return Decision(True, record=False)
    for rule_method, pattern, action in _RULES:
        if method != rule_method:
            continue
        found = pattern.match(path)
        if not found:
            continue
        groups = found.groupdict()
        if "project" in groups:
            project_id = unquote(groups["project"])
            if not owns(conn, project_id, user.name):
                return Decision(False, NOT_OWNER)
            if "person" in groups and unquote(groups["person"]).strip() != user.name:
                return Decision(False, NOT_YOUR_ROW)
            return Decision(True, action=action, project_id=project_id)
        if "entry" in groups:
            entry_id = int(groups["entry"])
            row = conn.execute("SELECT project_id, author FROM entry WHERE id = ?", (entry_id,)).fetchone()
            if row is None:
                return Decision(True, action=action, entry_id=entry_id)  # 없으면 끝점이 404 로 답한다
            if not owns(conn, row["project_id"], user.name):
                return Decision(False, NOT_OWNER)
            if (row["author"] or "") != user.name:
                return Decision(False, NOT_YOURS)
            return Decision(True, action=action, project_id=row["project_id"], entry_id=entry_id)
        if "memo_entry" in groups:
            row = conn.execute("SELECT project_id FROM entry WHERE id = ?", (int(groups["memo_entry"]),)).fetchone()
            if row is None:
                return Decision(True, action=action)
            if not owns(conn, row["project_id"], user.name):
                return Decision(False, NOT_OWNER)
            return Decision(True, action=action, project_id=row["project_id"], entry_id=int(groups["memo_entry"]))
        if not groups:
            return Decision(True, action=action, record=False)  # 끝점이 자기 것인지 본다
        if "attachment" in groups:
            row = conn.execute(
                "SELECT a.project_id, a.entry_id, e.author FROM attachment a LEFT JOIN entry e ON e.id = a.entry_id WHERE a.id = ?",
                (int(groups["attachment"]),),
            ).fetchone()
            if row is None:
                return Decision(True, action=action)
            if not owns(conn, row["project_id"], user.name):
                return Decision(False, NOT_OWNER)
            if row["entry_id"] is not None and (row["author"] or "") != user.name:
                return Decision(False, NOT_YOURS)
            return Decision(True, action=action, project_id=row["project_id"], entry_id=row["entry_id"])
    return Decision(False, DENIED)


# 쓰기 기록의 이름만 — 기업용 구성원의 허용 목록(`check`)에는 넣지 않는다(메모는 대표가 남겼다). 가정용은 가족 누구나 남긴다
_LOG_RULES: list[tuple[str, re.Pattern[str], str]] = [
    ("POST", re.compile(r"^/api/entries/(?P<memo_entry>\d+)/memo$"), "메모 남기기"),
]


def action_of(method: str, path: str) -> tuple[str, str | None, int | None] | None:
    """허용 목록의 이름만 — 대표의 쓰기를 쓰기 기록에 남길 때 (권한은 따지지 않는다)."""
    for rule_method, pattern, action in _RULES + _LOG_RULES:
        found = pattern.match(path) if method == rule_method else None
        if found:
            groups = found.groupdict()
            project = unquote(groups["project"]) if groups.get("project") else None
            # 가정용 TODO 37 — 메모에 답한 것도 일지 번호를 남긴다(없으면 소식에서 어느 일인지 몰라 "그 밖" 으로 떨어졌다)
            entry = int(groups.get("entry") or groups.get("memo_entry") or 0) or None
            return action, project, entry
    return None


def member_fields_ok(changes: dict) -> bool:
    return set(changes) <= MEMBER_PROJECT_FIELDS


# ── 관리자(서버 PC)만 — 서버 운영 (TODO 247) ───────────────────────────────
# 대표 PC(구성원 목록의 대표 IP)는 가족을 맡은 일은 모두 하지만, 서버를 다루는 일은 서버 PC 에 남긴다 — 데이터 통째로 바꾸기 ·
# 서버 폴더 훑기 · 자동 백업 폴더, 그리고 **대표 지정 · 대표 PC 주소**(대표 PC 에서 바꾸면 스스로 잠기거나 다른 PC 를 대표로 만든다).
ADMIN_ONLY_DETAIL = ("서버 PC(관리자)에서만 할 수 있습니다 — 데이터 위치 · 자동 백업 폴더 · 백업에서 되살리기 · "
                     "대표 지정과 대표 PC 주소는 서버를 맡은 쪽의 일입니다.")
ADMIN_ONLY_PREFIXES = ("/api/backup/restore", "/api/folders")
ADMIN_SETTINGS_KEYS = frozenset({"backup_dir", "backup_dir2", "backup_keep", "backup_keep_weekly", "backup_keep_monthly",
                                 "backup_every_hours", "backup_skip_assets", "update_dir"})


def admin_only(path: str) -> bool:
    from . import share

    # 가정용 TODO 41 — 인터넷 서버에는 서버 PC 가 없다: 백업에서 되살리기는 **대표**가 한다(서버 폴더 훑기는 아예 닫는다 — hosted_closed)
    prefixes = ("/api/folders",) if share.hosted() else ADMIN_ONLY_PREFIXES
    return any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes)


# ── 가정용 TODO 41 — 인터넷 서버 모드 ─────────────────────────────────────
HOSTED_CLOSED_DETAIL = "인터넷 서버에는 없는 기능입니다 — 서버 폴더 고르기 · 업데이트 · 체험 모드 · PC 를 켜면 함께 켜기는 집 PC 판의 것입니다."
HOSTED_CLOSED_PREFIXES = ("/api/folders", "/api/update", "/api/settings/autostart")
SETUP_ONLY_DETAIL = "처음 설정 중에는 백업 올리기와 대표 정하기만 할 수 있습니다 — 대표를 정하면 그 이름으로 로그인됩니다."
SETUP_OPEN_PREFIXES = ("/api/setup", "/api/auth", "/api/backup/restore")


def _under(path: str, prefixes: tuple[str, ...]) -> bool:
    return any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes)


def hosted_closed(method: str, path: str) -> bool:
    """인터넷 서버에서 누구에게도 열지 않는 끝점. 체험 모드는 보기(GET)는 두고 바꾸기만 닫는다(화면이 지금 모드를 읽는다)."""
    if path == "/api/update/progress":      # 화면의 "서버가 돌아왔나" — 배포로 다시 켜질 때도 쓴다
        return False
    if _under(path, HOSTED_CLOSED_PREFIXES):
        return True
    return path == "/api/mode" and method not in ("GET", "HEAD", "OPTIONS")


def setup_open(path: str) -> bool:
    return _under(path, SETUP_OPEN_PREFIXES)


def settings_change_denied(changes: dict, stored: dict) -> bool:
    """대표가 보낸 설정 저장에 **바뀐** 자동 백업 칸이 있나. 화면이 그대로 실어 보낸 같은 값은 괜찮다."""
    return any(key in changes and changes[key] != stored.get(key) for key in ADMIN_SETTINGS_KEYS)


def leader_signature(people: list[dict]) -> tuple | None:
    """구성원 목록의 대표 줄 — 이름 · PC 주소 · 떠난 날. 대표 PC 에서 저장한 구성원 목록은 이것이 그대로여야 한다 (TODO 247)."""
    from .who import normalize_ip

    for person in people:
        if not person.get("leader"):
            continue
        ips = []
        for raw in person.get("ips") or []:
            try:
                ips.append(normalize_ip(raw))
            except ValueError:
                ips.append(str(raw))
        return (str(person.get("name") or "").strip(), tuple(sorted(ips)), str(person.get("left_on") or "").strip())
    return None


# ── 가정용 TODO 5 — 구성원(로그인한 가족, who.FAMILY) ───────────────────────
# (TODO 38 로 바뀜 — 일 · 진행일지 · 정리 · 첨부는 **본인이 쓴 것 · 담당인 일만**, 위 family_check.) 집의 설정 · 가족 구성원(구성원 목록 · 비밀번호) · 백업 · 업데이트 ·
# 체험 모드 · 서버 폴더는 관리자의 일이다. 읽기도 막는 곳(서버 폴더 · 백업 · 오류 기록)과 쓰기만 막는 곳(설정 · 구성원 목록)이 있다.
FAMILY_DETAIL = "구성원은 설정 · 가족 구성원 · 백업 · 업데이트를 바꿀 수 없습니다 — 대표나 관리자에게 말해 주세요."
FAMILY_BLOCKED_PREFIXES = ("/api/logins", "/api/folders", "/api/backup", "/api/update", "/api/maintenance", "/api/errors",
                           "/openapi.json", "/docs", "/redoc")
FAMILY_READONLY_PREFIXES = ("/api/settings", "/api/people", "/api/mode", "/api/reindex")


# ── 가정용 TODO 38 — 구성원은 **본인이 쓴 것 · 담당인 일**만 고친다 ──────────────
# 2026-12-18 사용자 결정: 관리자(서버 PC, 모든 기능) · 대표(로그인, 서버 관리 제외 모두) · 구성원(본인 작성 내용만) · 보기만(읽기만).
# 구성원은 어느 일에나 새 일지 · 메모(댓글) · 답을 쓰고 할 일을 체크한다. 고치고 지우는 것은 자기가 쓴 일지 · 메모 · 그 첨부뿐이고,
# 일(개요 · 상태 · 기간 · 담당) · 정리 · 일의 첨부는 **담당인 일**만. 일 지우기 · 여러 개 한꺼번에 · 되살리기는 대표 · 관리자의 일.
FAMILY_NOT_YOURS = "본인이 쓴 것만 고치거나 지울 수 있습니다 — 남이 쓴 일지에는 메모(댓글)를 남겨 주세요."
FAMILY_NOT_OWNER = "담당인 일만 고칠 수 있습니다 — 이 일의 담당이나 대표에게 말해 주세요."
FAMILY_LEAD_ONLY = "대표 · 관리자만 할 수 있습니다 — 일 지우기 · 여러 개 한꺼번에 바꾸기 · 되살리기."
_F_ANY = "any"        # 누구나(보기만 빼고)
_F_MINE = "mine"      # 내가 쓴 일지
_F_OWNER = "owner"    # 내가 담당인 일
_F_REPORT = "report"  # 내가 담당인 일의 정리
_F_FILE = "file"      # 첨부 — 일지에 붙었으면 그 일지를 쓴 사람, 아니면 그 일의 담당
_F_TASK = "task"      # 할 일 체크 — 그 일의 담당이거나 그 일지를 쓴 사람 (가정용 TODO 107)
FAMILY_ASK = "확인 부탁은 그 일의 담당이나 그 일지를 쓴 사람이 합니다."
FAMILY_TASK = "할 일 체크는 그 일의 담당이나 그 일지를 쓴 사람이 합니다 — 담당이나 대표에게 말해 주세요."
_FAMILY_RULES: list[tuple[str, re.Pattern[str], str]] = [
    ("POST", re.compile(r"^/api/projects$"), _F_ANY),                                  # 새 일(만든 사람이 담당에 든다 — 끝점)
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/entries$"), _F_ANY),       # 새 일지는 어느 일에나
    ("PATCH", re.compile(r"^/api/entries/(?P<entry>\d+)$"), _F_MINE),
    ("DELETE", re.compile(r"^/api/entries/(?P<entry>\d+)$"), _F_MINE),
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/move$"), _F_MINE),
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/attachments$"), _F_MINE),
    ("POST", re.compile(r"^/api/entries/\d+/continue$"), _F_ANY),                      # 원문은 그대로, 새 일지를 쓴다
    ("POST", re.compile(r"^/api/entries/\d+/memo$"), _F_ANY),                          # 메모(댓글)
    ("POST", re.compile(r"^/api/entries/\d+/memo/answer$"), _F_ANY),
    ("POST", re.compile(r"^/api/entries/\d+/memo/\d+/answer$"), _F_ANY),
    ("PATCH", re.compile(r"^/api/entries/\d+/memo/\d+$"), _F_ANY),                    # 자기 줄인지는 끝점이 본다
    ("DELETE", re.compile(r"^/api/entries/\d+/memo/\d+$"), _F_ANY),
    # 가정용 TODO 107 — 할 일 체크는 **담당 또는 쓴 사람**(2026-12-28 사용자 결정 — "본인이 작성한 것을 확인해야 하는 것". 전에는 누구나: TODO 38)
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/task$"), _F_TASK),
    ("POST", re.compile(r"^/api/entries/\d+/like$"), _F_ANY),                          # 가정용 TODO 70 — 👍 는 어느 일지 · 메모에나
    # 가정용 TODO 109 — 확인 부탁: 부탁하기 · 거두기는 담당 또는 쓴 사람, "확인했어요" 는 받은 사람(끝점이 본다)
    ("POST", re.compile(r"^/api/entries/(?P<entry>\d+)/ask$"), _F_TASK),
    ("DELETE", re.compile(r"^/api/entries/(?P<entry>\d+)/ask$"), _F_TASK),
    ("POST", re.compile(r"^/api/entries/\d+/ask/done$"), _F_ANY),
    ("POST", re.compile(r"^/api/versions/restore$"), _F_ANY),                            # 어느 문서인지는 끝점이 본다(family_owns_path)
    ("DELETE", re.compile(r"^/api/attachments/(?P<attachment>\d+)$"), _F_FILE),
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/attachments(/cleanup)?$"), _F_OWNER),
    ("PATCH", re.compile(r"^/api/projects/(?P<project>[^/]+)$"), _F_OWNER),
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/(carried|request|request/close|year-fix|task)$"), _F_OWNER),   # task — 개요의 할 일 체크(담당)
    ("PUT", re.compile(r"^/api/projects/(?P<project>[^/]+)/contributions/[^/]+$"), _F_OWNER),
    ("POST", re.compile(r"^/api/projects/(?P<project>[^/]+)/reports/draft$"), _F_OWNER),
    ("PATCH", re.compile(r"^/api/reports/(?P<report>\d+)$"), _F_REPORT),
    ("DELETE", re.compile(r"^/api/reports/(?P<report>\d+)$"), _F_REPORT),
    ("POST", re.compile(r"^/api/reports/(?P<report>\d+)/(freeze|unfreeze|attachments|feedback-done)$"), _F_REPORT),
]
# 가정용 TODO 58 — 2단계 인증(`auth/login/…` · `auth/second/…`)도 본인의 로그인 설정이다. 누가 무엇을 할 수 있는지는 끝점이 본다
# 가정용 TODO 70 — 👍(봤어요). 보기만 계정에 열어 주는 단 하나의 쓰기다(글 · 일은 그대로 못 고친다)
LIKE_PATH = re.compile(r"^/api/entries/\d+/like$")
_FAMILY_OPEN = re.compile(r"^/api/(auth/(login(/(code|setup))?|logout|logout-all|password|second/[a-z-]+)|drafts(/[^/]+)?|presence/(beat|leave)|edits/seen|push/[a-z]+)$")   # edits/seen — 가정용 TODO 102: 자기 소식을 확인했다고 적는 것


def family_check(conn: sqlite3.Connection, user: User, method: str, path: str) -> Decision:
    """구성원(로그인한 가족)의 쓰기 하나를 판정한다. 목록에 없는 쓰기는 대표 · 관리자의 일이다."""
    if _FAMILY_OPEN.match(path):
        return Decision(True, record=False)
    for rule_method, pattern, need in _FAMILY_RULES:
        found = pattern.match(path) if method == rule_method else None
        if not found:
            continue
        groups = found.groupdict()
        if need == _F_ANY:
            return Decision(True)
        if need == _F_MINE:
            row = conn.execute("SELECT author FROM entry WHERE id = ?", (int(groups["entry"]),)).fetchone()
            # 없으면 끝점이 404 로 답한다
            return Decision(True) if row is None or (row["author"] or "") == user.name else Decision(False, FAMILY_NOT_YOURS)
        if need == _F_TASK:
            row = conn.execute("SELECT author, project_id FROM entry WHERE id = ?", (int(groups["entry"]),)).fetchone()
            return Decision(True) if row is None or may_check_task(conn, user, row["project_id"], row["author"]) else Decision(
                False, FAMILY_ASK if path.endswith("/ask") else FAMILY_TASK)
        if need == _F_OWNER:
            return Decision(True) if owns(conn, unquote(groups["project"]), user.name) else Decision(False, FAMILY_NOT_OWNER)
        if need == _F_REPORT:
            row = conn.execute("SELECT project_id FROM report WHERE id = ?", (int(groups["report"]),)).fetchone()
            return Decision(True) if row is None or owns(conn, row["project_id"], user.name) else Decision(False, FAMILY_NOT_OWNER)
        if need == _F_FILE:
            row = conn.execute(
                "SELECT a.project_id, a.entry_id, e.author FROM attachment a LEFT JOIN entry e ON e.id = a.entry_id WHERE a.id = ?",
                (int(groups["attachment"]),)).fetchone()
            if row is None:
                return Decision(True)
            if row["entry_id"] is not None:
                return Decision(True) if (row["author"] or "") == user.name else Decision(False, FAMILY_NOT_YOURS)
            return Decision(True) if owns(conn, row["project_id"], user.name) else Decision(False, FAMILY_NOT_OWNER)
    return Decision(False, FAMILY_LEAD_ONLY)


def may_check_task(conn: sqlite3.Connection, user: User, project_id: str, author: str | None, overview: bool = False) -> bool:
    """이 사람이 이 할 일을 체크해도 되나 (가정용 TODO 107) — 관리자 · 대표는 모두, 구성원은 그 일의 담당이거나 그 일지를 쓴 사람
    (개요의 할 일은 담당만), 보기만은 못 한다. 홈이 체크박스를 세울 줄을 고를 때도 쓴다."""
    from . import who

    if user.role in (who.OWNER, who.LEADER):
        return True
    if user.role != who.FAMILY or not user.name:
        return False
    if not overview and (author or "") == user.name:
        return True
    return owns(conn, project_id, user.name)


def family_owns_path(conn: sqlite3.Connection, name: str, vault_path: str) -> str:
    """구성원이 이 문서(자료 폴더 기준 경로)를 이전 버전으로 되돌려도 되나 — 되면 "", 안 되면 까닭.
    일지면 자기가 쓴 것, 그 밖(개요 · 정리)은 담당인 일의 것."""
    path = vault_path.replace("\\", "/").strip("/")
    path = path[len("projects/"):] if path.startswith("projects/") else path   # 화면은 자료 폴더 기준(`projects/일 폴더/...`)으로 보낸다
    folder, _, rest = path.partition("/")
    project = conn.execute("SELECT id FROM project WHERE dir_name = ?", (folder,)).fetchone()
    if project is None:
        return FAMILY_LEAD_ONLY
    entry = conn.execute("SELECT author FROM entry WHERE project_id = ? AND rel_path = ?", (project["id"], rest)).fetchone()
    if entry is not None:
        return "" if (entry["author"] or "") == name else FAMILY_NOT_YOURS
    return "" if owns(conn, project["id"], name) else FAMILY_NOT_OWNER


def family_denied(method: str, path: str) -> bool:
    def hit(prefix: str) -> bool:
        return path == prefix or path.startswith(prefix + "/")
    if path == "/api/update/progress":
        return False
    if any(hit(prefix) for prefix in FAMILY_BLOCKED_PREFIXES):
        return True
    return method not in ("GET", "HEAD", "OPTIONS") and any(hit(prefix) for prefix in FAMILY_READONLY_PREFIXES)
