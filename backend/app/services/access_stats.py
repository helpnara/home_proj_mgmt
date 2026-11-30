"""접속 현황 (TODO 375) — 설정 › 접속 현황 탭(관리자만)이 그리는 숫자.

기록 — `.logs/access-<날짜>.jsonl`(다른 PC 에서 온 요청 한 줄씩: 시각 · 주소 · 이름 · 방식 · 끝점 · 결과 · 걸린 시간 · 역할 ·
막힌 까닭). **내용은 적지 않는다**(191). 서버 PC 자신의 요청은 기록하지 않는다 — 현황판은 "다른 PC" 를 본다.

보관 — **영구**(2026-11-30 사용자). 빠르기 — 지난 날은 하루 요약(`.logs/access-summary/<날짜>.json`)을 한 번 만들어
두고 다시 쓴다. 오늘(그리고 요약이 원본보다 오래된 날)만 원본에서 센다.

센다는 것
* **요청** — 화면이 뒤에서 늘 묻는 것(고치는 중 알림 · 내 정보 · 메타 · 업데이트 상태 · 쓰다 만 글 · 화면 파일)은 뺀다.
  그것까지 세면 창을 열어 두기만 해도 수천 건이 된다.
* **쓰기** — 읽기가 아닌 요청 중 받아들여진 것(결과 400 아래).
* **화면** — 끝점을 사람이 아는 화면 이름으로 묶는다(`/api/projects/{id}` → "과제 상세").
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterable

from ..config import get_settings

SUMMARY_DIR = "access-summary"
SUMMARY_VERSION = 1
OFF_HOURS = (22, 7)          # 22시 ~ 7시 · 주말 (2026-11-30 사용자)
BURST_PER_MINUTE = 300
LIVE_MINUTES = 5
ROLE_LABELS = {"leader": "팀장 PC", "member": "팀원", "viewer": "읽기"}
BLOCK_LABELS = {"origin": "다른 사이트에서 온 쓰기", "host": "주소 이름 불일치", "admin": "관리자 전용",
                "permission": "권한 밖 쓰기", "readonly": "읽기 전용 PC 의 쓰기 · 막힌 화면"}

# 뒤에서 늘 묻는 것 — 요청 수에서 뺀다
_BACKGROUND = re.compile(r"^/api/(presence|me$|meta$|update|running|health|mode|drafts|edits/recent|people/visitors|errors/input)")
_STATIC = re.compile(r"^/(assets/|favicon|.*\.(js|css|svg|png|ico|woff2?)$)")

_SCREENS: list[tuple[str, re.Pattern[str], str]] = [
    ("GET", re.compile(r"^/$"), "앱 열기"),
    ("GET", re.compile(r"^/api/home$|^/api/dashboard$|^/api/projects/my-work$"), "홈"),
    ("GET", re.compile(r"^/api/projects$"), "과제목록"),
    ("GET", re.compile(r"^/api/projects/[^/]+$"), "과제 상세"),
    ("GET", re.compile(r"^/api/roadmap"), "로드맵"),
    ("GET", re.compile(r"^/api/report-candidates$"), "보고대상"),
    ("GET", re.compile(r"^/api/reports$|^/api/report-month-grid$"), "보고이력"),
    ("GET", re.compile(r"^/api/intakes$"), "과제접수"),
    ("GET", re.compile(r"^/api/intakes/[^/]+$"), "접수 상세"),
    ("GET", re.compile(r"^/api/search$"), "통합 검색"),
    ("GET", re.compile(r"^/api/activities(/summary)?$|^/api/meetings$"), "팀원역량"),
    ("GET", re.compile(r"^/api/team-skills"), "팀역량"),
    ("GET", re.compile(r"^/api/person-history/"), "사람별 이력"),
    ("GET", re.compile(r"^/api/experiences"), "경험 정리"),
    ("GET", re.compile(r"^/api/yearcards"), "연말 카드"),
    ("GET", re.compile(r"^/api/settings$"), "설정"),
]
_WRITES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"/entries"), "진행일지"),
    (re.compile(r"/attachments"), "첨부"),
    (re.compile(r"/reports?|/report-"), "보고"),
    (re.compile(r"^/api/intakes"), "접수"),
    (re.compile(r"^/api/(activities|meetings|growth|team-skills)"), "팀원역량"),
    (re.compile(r"^/api/projects"), "과제"),
    (re.compile(r"^/api/experiences"), "경험"),
]


def screen_of(method: str, path: str) -> str | None:
    """사람이 아는 화면 이름 — 화면을 연 요청만(하위 조각 · 쓰기는 None)."""
    for want, pattern, label in _SCREENS:
        if method == want and pattern.search(path):
            return label
    return None


def write_of(path: str) -> str:
    for pattern, label in _WRITES:
        if pattern.search(path):
            return f"{label} 쓰기"
    return "그 밖의 쓰기"


def counted(path: str) -> bool:
    return not _BACKGROUND.search(path) and not _STATIC.search(path)


def _logs() -> Path:
    return get_settings().logs_dir


def _raw_path(day: date) -> Path:
    return _logs() / f"access-{day.isoformat()}.jsonl"


def read_lines(day: date) -> list[dict[str, Any]]:
    path = _raw_path(day)
    if not path.is_file():
        return []
    out = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict) and item.get("at"):
            out.append(item)
    return out


def who_key(item: dict[str, Any]) -> str:
    """사람 열쇠 — 명부 이름이 있으면 이름, 없으면 주소."""
    return str(item.get("name") or "") or f"@{item.get('ip', '?')}"


def _summarize(day: date, lines: list[dict[str, Any]]) -> dict[str, Any]:
    hours = [0] * 24
    by_role: Counter[str] = Counter()
    screens: Counter[str] = Counter()
    screen_ms: dict[str, list[int]] = defaultdict(list)
    people: dict[str, dict[str, Any]] = {}
    statuses: Counter[str] = Counter()
    blocked: list[dict[str, Any]] = []
    ms_all: list[int] = []
    minute: Counter[tuple[str, str]] = Counter()
    ip_names: dict[str, set[str]] = defaultdict(set)
    requests = writes = errors = 0
    for item in lines:
        path, method = str(item.get("path", "")), str(item.get("method", "GET"))
        status = int(item.get("status") or 0)
        at = str(item["at"])
        key = who_key(item)
        ip = str(item.get("ip", "?"))
        if item.get("name"):
            ip_names[ip].add(str(item["name"]))
        minute[(ip, at[:16])] += 1
        if item.get("blocked"):
            blocked.append({"at": at, "who": key, "ip": ip, "method": method, "path": path,
                            "blocked": item["blocked"], "status": status, "role": item.get("role", "")})
        if not counted(path):
            continue
        requests += 1
        role = str(item.get("role") or ("member" if item.get("name") else "viewer"))
        by_role[role] += 1
        try:
            hours[int(at[11:13])] += 1
        except ValueError:
            pass
        statuses["5xx" if status >= 500 else "4xx" if status >= 400 else "2xx"] += 1
        if status >= 500:
            errors += 1
        person = people.setdefault(key, {"key": key, "name": item.get("name") or "", "ip": ip, "role": role,
                                          "requests": 0, "writes": 0, "first_at": at, "last_at": at, "screens": Counter()})
        person["requests"] += 1
        person["last_at"] = max(person["last_at"], at)
        person["first_at"] = min(person["first_at"], at)
        if role == "leader" or (role == "member" and person["role"] == "viewer"):
            person["role"] = role
        ms = item.get("ms")
        if method not in ("GET", "HEAD", "OPTIONS") and status < 400:
            writes += 1
            person["writes"] += 1
        label = screen_of(method, path)
        if label:
            screens[label] += 1
            person["screens"][label] += 1
            if isinstance(ms, int):
                screen_ms[label].append(ms)
        if isinstance(ms, int):
            ms_all.append(ms)
    bursts = [{"ip": ip, "minute": m, "count": n} for (ip, m), n in minute.items() if n > BURST_PER_MINUTE]
    return {
        "version": SUMMARY_VERSION, "date": day.isoformat(), "requests": requests, "writes": writes, "errors": errors,
        "hours": hours, "by_role": dict(by_role), "screens": dict(screens), "statuses": dict(statuses),
        "screen_ms": {k: sorted(v) for k, v in screen_ms.items()}, "ms": sorted(ms_all),
        "people": {k: {**v, "screens": dict(v["screens"])} for k, v in people.items()},
        "ips": sorted({str(i.get("ip", "?")) for i in lines}),
        "ip_names": {ip: sorted(names) for ip, names in ip_names.items()},
        "blocked": blocked[-500:], "bursts": bursts,
    }


def day_summary(day: date) -> dict[str, Any]:
    """하루 요약 — 지난 날은 파일로 남겨 다시 쓴다(원본이 더 새로우면 다시 만든다). 오늘은 늘 새로."""
    raw = _raw_path(day)
    cache = _logs() / SUMMARY_DIR / f"{day.isoformat()}.json"
    today = date.today()
    if day < today and cache.is_file():
        try:
            if not raw.is_file() or cache.stat().st_mtime >= raw.stat().st_mtime:
                data = json.loads(cache.read_text(encoding="utf-8"))
                if data.get("version") == SUMMARY_VERSION:
                    return data
        except (OSError, json.JSONDecodeError):
            pass
    data = _summarize(day, read_lines(day))
    if day < today and raw.is_file():
        try:
            from ..vault.paths import write_text_atomic

            write_text_atomic(cache, json.dumps(data, ensure_ascii=False))
        except OSError:
            pass
    return data


def _days(start: date, end: date) -> Iterable[date]:
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def _pct(values: list[int], q: float) -> int | None:
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, max(0, round(q * (len(values) - 1))))]


def first_day() -> date | None:
    found = sorted(_logs().glob("access-*.jsonl")) if _logs().exists() else []
    for path in found:
        try:
            return date.fromisoformat(path.stem[len("access-"):])
        except ValueError:
            continue
    return None


def _roster_ips() -> dict[str, str]:
    from . import settings as settings_service

    out = {}
    for person in settings_service.load().get("people") or []:
        for ip in person.get("ips") or []:
            out[str(ip)] = str(person.get("name") or "")
    return out


def _keep(person_filter: str, role_filter: str):
    def ok(key: str, role: str) -> bool:
        return (not person_filter or key == person_filter) and (not role_filter or role == role_filter)
    return ok


def stats(start: date, end: date, person: str = "", role: str = "") -> dict[str, Any]:
    """기간 [start, end] 의 현황 — 숫자 칸 · 날마다 · 열지도 · 화면 · 사람 · 속도 · 보안 · 앞 기간 견줌."""
    if end < start:
        start, end = end, start
    span = (end - start).days + 1
    summaries = [day_summary(day) for day in _days(start, end)]
    keep = _keep(person, role)

    def collect(items: list[dict[str, Any]]) -> dict[str, Any]:
        visitors: set[str] = set()
        requests = writes = errors = 0
        ms: list[int] = []
        for summary in items:
            for key, info in summary["people"].items():
                if keep(key, info["role"]):
                    visitors.add(key)
                    requests += info["requests"]
                    writes += info["writes"]
            if not person and not role:
                errors += summary["errors"]
                ms += summary["ms"]
        return {"visitors": len(visitors), "requests": requests, "writes": writes, "errors": errors,
                "p95": _pct(ms, 0.95)}

    now = collect(summaries)
    prev_start = start - timedelta(days=span)
    before = collect([day_summary(day) for day in _days(prev_start, start - timedelta(days=1))])

    daily = []
    heat = [[0] * 24 for _ in range(7)]
    screens: Counter[str] = Counter()
    screen_ms: dict[str, list[int]] = defaultdict(list)
    people: dict[str, dict[str, Any]] = {}
    blocked: list[dict[str, Any]] = []
    for summary in summaries:
        day = date.fromisoformat(summary["date"])
        row = {"date": summary["date"], "leader": 0, "member": 0, "viewer": 0, "visitors": 0,
               "p50": _pct(summary["ms"], 0.5), "p95": _pct(summary["ms"], 0.95)}
        for key, info in summary["people"].items():
            if not keep(key, info["role"]):
                continue
            row[info["role"]] = row.get(info["role"], 0) + info["requests"]
            row["visitors"] += 1
            agg = people.setdefault(key, {"key": key, "name": info["name"], "ip": info["ip"], "role": info["role"],
                                          "days": 0, "requests": 0, "writes": 0, "first_at": info["first_at"],
                                          "last_at": info["last_at"], "screens": Counter()})
            agg["days"] += 1
            agg["requests"] += info["requests"]
            agg["writes"] += info["writes"]
            agg["last_at"] = max(agg["last_at"], info["last_at"])
            agg["first_at"] = min(agg["first_at"], info["first_at"])
            agg["ip"] = info["ip"]
            if info["role"] == "leader" or (info["role"] == "member" and agg["role"] == "viewer"):
                agg["role"] = info["role"]
            agg["screens"].update(info["screens"])
        daily.append(row)
        if not person and not role:
            for hour, count in enumerate(summary["hours"]):
                heat[day.weekday()][hour] += count
            screens.update(summary["screens"])
            for label, values in summary["screen_ms"].items():
                screen_ms[label] += values
        blocked += summary["blocked"]
    if person or role:
        # 사람 · 역할로 거르면 열지도 · 화면은 그 사람 것만 — 요약에 사람별 시간이 없어 원본에서(기간이 짧을 때만)
        if span <= 31:
            for day in _days(start, end):
                for item in read_lines(day):
                    path = str(item.get("path", ""))
                    item_role = str(item.get("role") or ("member" if item.get("name") else "viewer"))
                    if not counted(path) or not keep(who_key(item), item_role):
                        continue
                    at = str(item["at"])
                    heat[datetime.fromisoformat(at).weekday()][int(at[11:13])] += 1
                    label = screen_of(str(item.get("method", "GET")), path)
                    if label:
                        screens[label] += 1
                        if isinstance(item.get("ms"), int):
                            screen_ms[label].append(item["ms"])

    people_rows = []
    roster = _roster_ips()
    for agg in sorted(people.values(), key=lambda p: -p["requests"]):
        top = agg["screens"].most_common(1)
        people_rows.append({**{k: v for k, v in agg.items() if k != "screens"},
                            "top_screen": top[0][0] if top else "", "registered": bool(agg["name"]) or agg["ip"] in roster,
                            "role_label": ROLE_LABELS.get(agg["role"], agg["role"])})
    slow = sorted(({"screen": k, "p95": _pct(v, 0.95), "p50": _pct(v, 0.5), "count": len(v)}
                   for k, v in screen_ms.items() if len(v) >= 5), key=lambda r: -(r["p95"] or 0))[:5]
    peak = max(((d, h, heat[d][h]) for d in range(7) for h in range(24)), key=lambda x: x[2])
    return {
        "from": start.isoformat(), "to": end.isoformat(), "days": span,
        "kpi": now, "before": before,
        "daily": daily, "heat": heat, "peak": {"weekday": peak[0], "hour": peak[1], "count": peak[2]} if peak[2] else None,
        "screens": [{"screen": k, "count": v} for k, v in screens.most_common(8)],
        "people": people_rows, "slow": slow,
        "security": security(summaries, start, blocked),
        "live": live(), "storage": storage(),
        "roles": ROLE_LABELS,
    }


def security(summaries: list[dict[str, Any]], start: date, blocked: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """보안 · 살펴볼 것 다섯 — 단계(critical · warning · ok) · 건수 · 보기 몇 줄."""
    origin = [b for b in blocked if b["blocked"] in ("origin", "host")]
    denied = [b for b in blocked if b["blocked"] in ("permission", "readonly", "admin") and b["method"] not in ("GET", "HEAD")]
    # 처음 보는 주소 — 기간 전에 본 적 없고 명부에도 없는 주소
    seen_before: set[str] = set()
    first = first_day()
    if first and first < start:
        for day in _days(first, start - timedelta(days=1)):
            seen_before.update(day_summary(day)["ips"])
    roster = _roster_ips()
    new_ips: dict[str, str] = {}
    for summary in summaries:
        for ip in summary["ips"]:
            if ip not in seen_before and ip not in roster and ip not in new_ips:
                new_ips[ip] = summary["date"]
    # 근무 시간 밖 — 사람 · 날짜 · 시각
    off: dict[tuple[str, str], str] = {}
    for summary in summaries:
        day = date.fromisoformat(summary["date"])
        for key, info in summary["people"].items():
            for at in (info["first_at"], info["last_at"]):
                hour = int(at[11:13])
                if day.weekday() >= 5 or hour >= OFF_HOURS[0] or hour < OFF_HOURS[1]:
                    off.setdefault((key, summary["date"]), at)
    mixed = []
    for summary in summaries:
        for ip, names in summary["ip_names"].items():
            if len(names) > 1:
                mixed.append({"ip": ip, "names": names, "date": summary["date"]})
    bursts = [b | {"date": s["date"]} for s in summaries for b in s["bursts"]]

    def sample(rows: list[dict[str, Any]], n: int = 3) -> list[str]:
        return [f"{r['at'][5:16].replace('T', ' ')} {r['who'] if not r['who'].startswith('@') else r['ip']} {r['method']} {r['path']}"
                for r in rows[-n:]]

    return [
        {"key": "origin", "level": "critical" if origin else "ok", "count": len(origin),
         "title": "다른 사이트에서 온 쓰기 · 주소 이름 불일치 차단",
         "detail": "출처(Origin) · 주소창 이름이 이 서버가 아닌 요청 — 악성 페이지 · 브라우저 확장 의심", "samples": sample(origin)},
        {"key": "denied", "level": "warning" if denied else "ok", "count": len(denied),
         "title": "권한 밖 쓰기 시도(403)",
         "detail": "팀원이 남의 과제 · 읽기 PC 의 쓰기 · 관리자 전용", "samples": sample(denied)},
        {"key": "new_ip", "level": "warning" if new_ips else "ok", "count": len(new_ips),
         "title": "처음 보는 주소", "detail": "명부에 없고 이 기간 전에 본 적 없는 주소 — 명부에 붙일 사람인지",
         "samples": [f"{ip} ({d})" for ip, d in list(new_ips.items())[:5]]},
        {"key": "off_hours", "level": "warning" if off else "ok", "count": len(off),
         "title": "근무 시간 밖 접속", "detail": "22시 ~ 7시 · 주말",
         "samples": [f"{k[0].lstrip('@')} {at[5:16].replace('T', ' ')}" for k, at in list(off.items())[:5]]},
        {"key": "anomaly", "level": "critical" if (mixed or bursts) else "ok", "count": len(mixed) + len(bursts),
         "title": "한 주소에 여러 이름 · 몰아치기 요청", "detail": f"같은 주소에 다른 이름 · 1분에 {BURST_PER_MINUTE}건 넘는 요청",
         "samples": [f"{m['ip']} → {', '.join(m['names'])} ({m['date']})" for m in mixed[:3]]
         + [f"{b['ip']} {b['minute'][5:].replace('T', ' ')} {b['count']}건" for b in bursts[:3]]},
    ]


def live() -> dict[str, Any]:
    """지금 접속 중 — 최근 몇 분 안에 요청이 있었던 사람."""
    cutoff = (datetime.now() - timedelta(minutes=LIVE_MINUTES)).isoformat(timespec="seconds")
    people = {who_key(i) for i in read_lines(date.today()) if str(i["at"]) >= cutoff}
    return {"count": len(people), "minutes": LIVE_MINUTES, "who": sorted(p.lstrip("@") for p in people)}


def storage() -> dict[str, Any]:
    files = sorted(_logs().glob("access-*.jsonl")) if _logs().exists() else []
    return {"days": len(files), "bytes": sum(f.stat().st_size for f in files),
            "first": files[0].stem[len("access-"):] if files else None}


def log_lines(start: date, end: date, person: str = "", role: str = "", result: str = "",
              offset: int = 0, limit: int = 50) -> dict[str, Any]:
    """원본 — 새 것부터. result: ok · 4xx · 5xx · blocked · write. 화면이 뒤에서 묻는 것은 뺀다."""
    keep = _keep(person, role)
    rows: list[dict[str, Any]] = []
    for day in sorted(_days(start, end), reverse=True):
        for item in reversed(read_lines(day)):
            path = str(item.get("path", ""))
            if not counted(path) and not item.get("blocked"):
                continue
            item_role = str(item.get("role") or ("member" if item.get("name") else "viewer"))
            if not keep(who_key(item), item_role):
                continue
            status = int(item.get("status") or 0)
            method = str(item.get("method", "GET"))
            if result == "ok" and status >= 400 or result == "4xx" and not 400 <= status < 500 \
                    or result == "5xx" and status < 500 or result == "blocked" and not item.get("blocked") \
                    or result == "write" and (method in ("GET", "HEAD") or status >= 400):
                continue
            rows.append({"at": item["at"], "who": who_key(item).lstrip("@"), "name": item.get("name") or "",
                         "ip": item.get("ip", "?"), "role": item_role, "method": method, "path": path,
                         "screen": screen_of(method, path) or (write_of(path) if method not in ("GET", "HEAD") else path),
                         "status": status, "blocked": item.get("blocked", ""),
                         "blocked_label": BLOCK_LABELS.get(str(item.get("blocked") or ""), ""), "ms": item.get("ms")})
    return {"total": len(rows), "items": rows[offset: offset + limit], "offset": offset}
