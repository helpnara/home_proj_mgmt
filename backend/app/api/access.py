"""접속 현황 (TODO 375) — 서버 PC(관리자)만. `permissions.ADMIN_ONLY_PREFIXES` · `share.BLOCKED_PREFIXES` 에 들어 있다."""
from __future__ import annotations

import csv
import io
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from ..services import access_stats as svc

router = APIRouter(prefix="/api/access-stats", tags=["access"])


def _range(start: str | None, end: str | None) -> tuple[date, date]:
    try:
        to = date.fromisoformat(end) if end else date.today()
        since = date.fromisoformat(start) if start else to - timedelta(days=6)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="기간은 2026-11-30 처럼 적어 주세요.") from exc
    if since > to:
        since, to = to, since
    if (to - since).days > 3660:
        raise HTTPException(status_code=400, detail="기간은 10년까지 볼 수 있습니다.")
    return since, to


@router.get("")
def stats(start: str | None = Query(None, alias="from"), end: str | None = Query(None, alias="to"),
          person: str = "", role: str = "") -> dict:
    since, to = _range(start, end)
    return svc.stats(since, to, person=person, role=role)


@router.get("/log")
def log(start: str | None = Query(None, alias="from"), end: str | None = Query(None, alias="to"),
        person: str = "", role: str = "", result: str = "", offset: int = Query(0, ge=0),
        limit: int = Query(50, ge=1, le=500)) -> dict:
    since, to = _range(start, end)
    return svc.log_lines(since, to, person=person, role=role, result=result, offset=offset, limit=limit)


@router.get("/log.csv")
def log_csv(start: str | None = Query(None, alias="from"), end: str | None = Query(None, alias="to"),
            person: str = "", role: str = "", result: str = "") -> Response:
    since, to = _range(start, end)
    rows = svc.log_lines(since, to, person=person, role=role, result=result, limit=10**9)["items"]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["시각", "사람", "주소", "역할", "방식", "화면 · 동작", "경로", "결과", "막힌 까닭", "걸린 시간(ms)"])
    for r in rows:
        writer.writerow([r["at"], r["name"], r["ip"], svc.ROLE_LABELS.get(r["role"], r["role"]), r["method"], r["screen"],
                         r["path"], r["status"], r["blocked_label"], r["ms"] if r["ms"] is not None else ""])
    name = f"접속기록-{since.isoformat()}-{to.isoformat()}.csv"
    from urllib.parse import quote

    return Response("﻿" + buffer.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})
