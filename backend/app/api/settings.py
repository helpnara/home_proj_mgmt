from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, StrictBool

from ..deps import get_db
from ..services import renumber as renumber_svc
from ..services import settings as svc
from ..vault.paths import FileInUseError

router = APIRouter(prefix="/api/settings", tags=["settings"])


class SettingsUpdate(BaseModel):
    author: str | None = None
    # 일의 속성별 진행일지 서식. "" 키가 공통 서식이다.
    entry_templates: dict[str, str] | None = None
    # 정리 초안 서식. {summary} 자리에 미정리 진행일지가 들어간다.
    report_template: str | None = None
    # 일 번호의 번호 앞 코드. 비우면 2026-001, "소재" 면 2026-소재-001.
    project_code: str | None = None
    # 가족 주간 정리를 하는 요일 (0=월 … 6=일). 정리 예정일과 리마인더가 함께 따라간다.
    report_weekday: int | None = None
    # 자동 백업 (바깥쪽 안전망). 폴더를 비우면 꺼진다.
    backup_dir: str | None = None
    backup_dir2: str | None = None
    update_dir: str | None = None      # 업데이트 폴더 (TODO 298) — 서버 PC 만
    backup_keep: int | None = None
    # 층을 나눠 남긴다 — 일 · 주 · 월 (TODO 119)
    backup_keep_weekly: int | None = None
    backup_keep_monthly: int | None = None
    backup_every_hours: int | None = None
    # AI 요약 프롬프트의 앞뒤에 붙일 글. 도구가 AI 를 부르지는 않는다 (TODO 71).
    ai_prompt_prefix: str | None = None
    ai_prompt_suffix: str | None = None
    # 일의 분류 넷의 목록 (TODO 136)
    classifications: dict[str, list[str] | str] | None = None
    attach_max_mb: int | None = None   # 335
    report_cycle_days: int | None = None  # 369 — 정리 기준 주기(일)
    # 백업에 첨부를 넣지 않는다 (TODO 202) — 참/거짓만
    backup_skip_assets: StrictBool | None = None
    # 금액 단위 확인 기준선 (TODO 214 D4) — 만원, 0 이면 묻지 않음
    effect_confirm_over: float | None = None


@router.get("")
def read_settings() -> dict:
    from ..vault import versions

    stored = svc.load()
    return {
        **stored,
        # 구성원 목록의 대표 (TODO 235) — 있으면 작성자는 이 이름을 따라간다(설정의 작성자 칸은 쓰지 않는다)
        "leader": svc.leader_name(stored),
        # 설정 파일에서 읽지 못해 기본값을 쓰는 열쇠 — 설정 화면이 한 줄로 알린다 (TODO 163)
        "unreadable": svc.unreadable_keys(),
        # 이전 버전을 남기지 못한 문서 (TODO 206 ㉕) — 긴 경로 등. 점검 자리가 보일 재료, 저장 자체는 됐다.
        "version_keep_failures": versions.keep_failures(),
    }


@router.put("")
def update_settings(payload: SettingsUpdate, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """설정 저장은 쓰기 잠금 안에서 (TODO 202 ㉓) — 기록 추가가 구성원 목록에 이름을 더하는 것과 겹치면 한쪽이 사라졌다."""
    changes = payload.model_dump(exclude_unset=True)
    # 대표 PC (TODO 247) — 자동 백업 칸은 관리자(서버 PC)만 바꾼다(구성원 목록의 대표 줄은 /api/people 이 지킨다)
    from .. import permissions, who

    if who.of(request).role == who.LEADER:   # 구성원(FAMILY)은 미들웨어가 설정 쓰기를 막는다
        stored = svc.load()
        if permissions.settings_change_denied(changes, stored):
            raise HTTPException(status_code=403, detail=permissions.ADMIN_ONLY_DETAIL)
    if "project_code" in changes:
        try:
            changes["project_code"] = svc.validate_project_code(changes["project_code"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if "report_weekday" in changes:
        try:
            changes["report_weekday"] = svc.validate_report_weekday(changes["report_weekday"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if "backup_dir" in changes:
        from ..services.backup import BackupError, validate_dir

        try:
            changes["backup_dir"] = validate_dir(changes["backup_dir"] or "")
        except BackupError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if "backup_dir2" in changes:
        from ..services.backup import BackupError, validate_dir2

        try:
            first = changes["backup_dir"] if "backup_dir" in changes else str(svc.load().get("backup_dir") or "")
            changes["backup_dir2"] = validate_dir2(changes["backup_dir2"] or "", first)
        except BackupError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    # 보내지 않은 항목은 건드리지 않는다.
    # save() 안에서도 값을 검사한다(백업 개수·주기 등). 그 거절은 사용자 실수이지
    # 프로그램 고장이 아니므로 400 으로 돌려준다.
    try:
        return svc.save(changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/defaults")
def read_defaults() -> dict:
    """설정을 비웠을 때 쓰이는 기본 서식. 화면에서 안내 문구로 보여 준다."""
    from ..config import DEFAULT_ENTRY_TEMPLATE
    from ..services.ai_prompt import DEFAULT_PREFIX
    from ..services.reports import DRAFT_TEMPLATE

    return {
        "entry_template": DEFAULT_ENTRY_TEMPLATE,
        "report_template": DRAFT_TEMPLATE,
        "ai_prompt_prefix": DEFAULT_PREFIX,
        # 가정용 TODO 12 — 설정의 [기본값으로] 가 채울 가족용 기본 목록(체험 자료와 같은 값). 저장은 하지 않는다
        "project_types": svc.default_project_types(fresh=True),
        "classifications": svc.default_classifications(fresh=True),
    }


# ── 일의 속성 (TODO 100) ──────────────────────────────
#
# 속성은 오래 코드에 박혀 있었다. 가족마다 쓰는 말이 다르고, 하나 더하려면 개발자를
# 불러야 했다. 여기서 더하고 빼고 고친다.
#
# **쓰고 있는 속성은 뺄 수 없다.** 빼면 그 일들이 색인에서 미지정이 된다.
# 몇 건이 쓰고 있는지는 화면이 이미 알고 있어야 하므로 목록과 함께 준다.

class ProjectTypeIn(BaseModel):
    """열쇠를 비워 보내면 새로 짓는다 — 화면에서 갓 더한 줄이다."""

    key: str = ""
    label: str


class ProjectTypesUpdate(BaseModel):
    types: list[ProjectTypeIn]


def _type_counts(conn: sqlite3.Connection) -> dict[str, int]:
    return {
        row["type"]: row["n"]
        for row in conn.execute(
            "SELECT type, COUNT(*) AS n FROM project WHERE type IS NOT NULL AND type <> ''"
            " GROUP BY type"
        )
    }


@router.get("/project-types")
def read_project_types(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """지금 목록과 **각 속성을 쓰는 일의 수**. 뺄 수 있는지 화면이 알아야 한다."""
    counts = _type_counts(conn)
    return {
        "types": [{**item, "count": counts.get(item["key"], 0)} for item in svc.project_types()],
        # 목록에 없는 열쇠를 쓰는 일 — 설정 파일을 손으로 고쳤거나 예전 값이다.
        # 그대로 두면 그 일들이 미지정으로 보이므로 사실을 알려 준다.
        "orphans": [
            {"key": key, "count": count}
            for key, count in sorted(counts.items())
            if key not in {item["key"] for item in svc.project_types()}
        ],
    }


@router.put("/project-types")
def save_project_types(
    payload: ProjectTypesUpdate, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    try:
        wanted = svc.validate_project_types([item.model_dump() for item in payload.types])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # 275 에서는 스마트과제(`smart`)를 뺄 수 없었다(분류 칸이 그 속성에만 섰다). 가정용 TODO 12 — 스마트과제가 목록에 없으면
    # 분류 칸이 모든 일에 서므로(settings.classified_type) 뺄 수 있다. 쓰는 일이 있으면 아래에서 막는 것은 같다.

    # 쓰고 있는 속성이 사라지면 그 일들이 색인에서 미지정이 된다. 먼저 옮기게 한다.
    counts = _type_counts(conn)
    labels = svc.type_labels()
    keeping = {item["key"] for item in wanted}
    lost = [
        f"{labels.get(key, key)}({count}건)"
        for key, count in sorted(counts.items())
        if key not in keeping and count > 0 and key in labels
    ]
    if lost:
        raise HTTPException(
            status_code=400,
            detail=(
                "아직 쓰고 있는 속성은 뺄 수 없습니다: "
                + ", ".join(lost)
                + ". 그 일들의 속성을 먼저 바꾼 뒤에 빼 주세요."
            ),
        )

    svc.save({"project_types": wanted})
    return read_project_types(conn)


class RenumberRequest(BaseModel):
    """일 번호를 새 번호 앞 코드로 한 번에 맞춘다."""

    code: str


@router.post("/project-code/renumber/preview")
def preview_renumber(
    payload: RenumberRequest, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    """무엇이 어떻게 바뀌는지만 돌려준다. 파일은 건드리지 않는다."""
    try:
        return renumber_svc.plan(conn, payload.code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/project-code/renumber")
def run_renumber(payload: RenumberRequest, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """미리보기대로 실제로 바꾸고, 설정의 번호 앞 코드도 함께 맞춘다."""
    try:
        from ..services import running

        with running.track("번호 바꾸기", "renumber"):   # 폴더 옮기기 · 색인 다시 만들기(TODO 268)
            result = renumber_svc.apply(conn, payload.code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # 번호를 바꿔 놓고 설정이 예전 코드면 다음에 만드는 일이 또 어긋난다.
    svc.save({"project_code": result["code"]})
    return result


# ── 자동 백업 (바깥쪽 안전망) ─────────────────────────

@router.get("/backup/status")
def backup_status() -> dict:
    from ..services import backup as backup_svc

    return backup_svc.status()


class AutostartIn(BaseModel):
    enabled: StrictBool


def _server_pc(request: Request) -> None:
    from .. import who

    if who.of(request).role != who.OWNER:
        raise HTTPException(status_code=403, detail="PC 를 켜면 함께 켜기는 서버 PC 에서만 바꿉니다.")


@router.get("/autostart")
def autostart_status(request: Request) -> dict:
    """가정용 TODO 35 S1 — PC 를 켜면 함께 켜기: 지금 켜져 있나."""
    from ..services import autostart

    _server_pc(request)
    return autostart.status()


@router.post("/autostart")
def autostart_set(payload: AutostartIn, request: Request) -> dict:
    """시작프로그램 폴더에 실행 파일 하나를 두거나 지운다."""
    from ..services import autostart

    _server_pc(request)
    try:
        return autostart.set_enabled(payload.enabled)
    except autostart.AutostartError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@router.post("/backup/check")
def backup_check() -> dict:
    """가정용 TODO 35 S2 — 가장 새 백업을 실제로 열어 되살릴 수 있는지 본다(파일마다 끝까지 읽는다)."""
    from ..services import backup as backup_svc
    from ..services import running

    with running.track("백업 점검", "backup-check"):
        return backup_svc.check_latest(reason="manual")


@router.post("/backup/run")
def backup_now(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """지금 한 벌 내보낸다. 설정을 바꾼 직후 실제로 되는지 확인하는 자리이기도 하다."""
    from ..services import backup as backup_svc

    from ..services import running

    try:
        with running.track("지금 백업", "backup-run"):   # zip 만들기 진행(TODO 268)
            return backup_svc.run(conn, reason="manual")
    except backup_svc.BackupError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ── 분류 넷의 값 정리 (TODO 275) — 쓰는 수 · 이름 바꾸기(합치기) ─────────────

class ClassRename(BaseModel):
    field: str
    old: str
    new: str


@router.get("/classifications/usage")
def classification_usage(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """칸마다 값 · 쓰는 일의 수 · 접수 수 · 목록에 있나(목록에 없는 옛 값까지)."""
    from ..services import classify

    return {"usage": classify.usage(conn)}


@router.post("/classifications/rename")
def classification_rename(payload: ClassRename, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """값 이름 바꾸기 — 쓰는 일 · 접수 파일과 목록을 함께. 새 이름이 목록에 있으면 합친다."""
    from ..services import classify

    try:
        return classify.rename(conn, payload.field, payload.old, payload.new)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ── 그룹 · 태그 이름 바꾸기 · 합치기 (TODO 341) ─────────────────────────────
class LabelRename(BaseModel):
    kind: str
    old: str
    new: str


@router.get("/labels/usage")
def label_usage(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """그룹 · 태그마다 쓰는 일의 수."""
    from ..services import labels

    return {"usage": labels.usage(conn)}


@router.post("/labels/rename")
def label_rename(payload: LabelRename, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """그룹 · 태그 이름 바꾸기 — 쓰는 일 파일을 함께. 새 이름을 이미 쓰면 합친다."""
    from ..services import labels

    try:
        return labels.rename(conn, payload.kind, payload.old, payload.new)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

