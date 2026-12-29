from __future__ import annotations

import html
import asyncio
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
import anyio
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import deps
from .api import push as push_api
from .api import (auth, presence, mode, update, attachments, dashboard, drafts, edits, entries, errors, export, folders, home,
                  linkfix, meta, people, projects, reports, restore, roadmap, search,
                  settings, trash, versions)
from .api import setup as setup_api
from . import mimefix, permissions, readcache, share, who
from .db import connect
from .services import attachments as attachments_service
from .services import edits as edits_service
from .services import errorlog
from .services import settings as settings_service
from .config import REPO_ROOT, get_settings
from .services import mode as mode_service
from .db import reset_index
from .vault.markdown import ExternalChangeError
from .vault.paths import FileInUseError, safe_join
from .vault.indexer import reindex_all

FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
# PC 레지스트리가 .js 를 text/plain 으로 적어 둔 곳에서 흰 화면이 나던 것 (TODO 245) — 프로그램이 종류를 정한다
MIME_FIXED = mimefix.ensure()
THREAD_POOL_SIZE = 64


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.ensure_dirs()
    # 지난 실행이 남긴 큰 작업 파일(백업 zip · 올린 되살리기 zip — TODO 267)을 치운다
    from .services import workspace

    workspace.clean_stale(everything=True)
    # 지난 실행의 동작 꼬리가 이번 실행의 오류에 붙으면 맥락이 아니라 잡음이다.
    errorlog.clear_trail()
    for ext, before, after in MIME_FIXED:
        print(f"\n  [알림] 이 PC 의 파일 종류 설정이 {ext} → {before or '없음'} 이라 프로그램이 {after} 로 바로잡았습니다.")
        print("  (그대로 두어도 화면은 정상입니다 — 예전 판이 흰 화면이던 원인)")
    conn, rebuilt = deps.setup()
    if rebuilt:
        print("\n  프로그램이 새 버전으로 바뀌어 검색 색인을 다시 만듭니다.")
        print("  (색인은 md 파일에서 다시 만들어지므로 작성한 내용은 그대로입니다)")
    _money_unit_once()
    _reason_words_once()
    # 가정용 TODO 48 — 인터넷 서버: 예전 전체 백업 zip 에는 로그인 서명 열쇠가 들어 있었다. 이 판으로 처음 켤 때 한 번 새로 만든다
    # (모두 한 번 다시 로그인한다 — 비밀번호는 그대로)
    if share.hosted():
        from .services import auth as auth_service

        if auth_service.rotate_secret_once():
            print("  로그인 서명 열쇠를 새로 만들었습니다 — 모두 한 번 다시 로그인합니다(비밀번호는 그대로).")
    # 외부 편집기로 바뀐 내용을 기동 시점에 반영한다.
    indexed, problems = _startup_reindex(conn)
    readcache.bump()
    if problems:
        print(f"\n  [주의] 읽지 못한 파일 {len(problems)}건 — front matter를 확인하세요:")
        for item in problems[:10]:
            print(f"    - {item.rel_path}: {item.reason}")
    print(f"  일 {indexed}건을 읽었습니다.")

    # 자동 백업은 프로그램이 켜져 있는 동안에만 돈다. 사내 PC 에 상주 서비스를 두는 것보다
    # 이 편이 단순하고, 이 도구는 쓸 때 켜 두는 물건이다.
    # 동기 끝점은 스레드 풀에서 돈다. 기본 40 이면 열 명이 홈을 동시에 열 때 뒤의 가벼운 요청(메타 · 상세 · 검색)이
    # 줄을 선다 (TODO 190 실측). 넉넉히 둔다 — SQLite 읽기는 서로 막지 않는다.
    anyio.to_thread.current_default_thread_limiter().total_tokens = THREAD_POOL_SIZE
    backup_task = asyncio.create_task(_backup_loop())
    # 가정용 TODO 109 — 하루 한 번 묶음 알림(저녁). 인터넷 서버에서만 — 휴대폰 알림은 https 에서만 켜진다
    if share.hosted():
        from .services import push_digest

        push_digest.start()
    # 414 — 경험 파일을 미리 한 번 읽어 둔다(뒤에서). 켜진 뒤 처음 [가족역량]을 연 사람이 수백 건을 읽는 값을 치르지 않게.
    try:
        yield
    finally:
        backup_task.cancel()
        deps.teardown()


def _money_unit_once() -> None:
    """가정용 TODO 7 — 기업용 판에서 갈아탄 집의 금액을 억원 → 만원으로 한 번만. 실패해도 켜진다."""
    from .services import money_unit

    try:
        result = money_unit.convert_once()
    except Exception as exc:  # noqa: BLE001
        print(f"\n  [주의] 금액 단위(억원 → 만원)를 바꾸지 못했습니다 — {type(exc).__name__}: {exc}")
        return
    if result["converted"]:
        print(f"\n  금액 단위를 억원 → 만원으로 바꿨습니다(× 10000) — 일 {result['converted']}건. 바꾸기 전 내용은 이전 버전에 있습니다.")
    for item in result["failed"][:10]:
        print(f"  [주의] 금액을 바꾸지 못한 일 — {item}")


def _reason_words_once() -> None:
    """가정용 TODO 77 — 진행일지 도구 기록의 "까닭:" → "변경사유:" (켤 때 한 번). 실패해도 켜진다."""
    from .services import reason_words

    try:
        result = reason_words.convert_once()
    except Exception as exc:  # noqa: BLE001
        print(f"\n  [주의] 진행일지의 '까닭' → '변경사유' 를 바꾸지 못했습니다 — {type(exc).__name__}: {exc}")
        return
    if result["converted"]:
        print(f"\n  진행일지 기록의 '까닭' 을 '변경사유' 로 바꿨습니다 — {result['converted']}건.")
    for item in result["failed"][:10]:
        print(f"  [주의] '변경사유' 로 바꾸지 못한 일지 — {item}")


def _startup_reindex(conn):
    """기동 재색인 (TODO 199). **어떤 예외도 프로그램을 안 켜지게 두지 않는다** — 한 번은 색인을 버리고 다시.

    전에는 손으로 고친 `id:` 하나(IntegrityError) 로 `.index` 를 지우기 전까지 켜지지 않았고, 어떤 파일 때문인지도
    안 보였다. 색인은 md 파일에서 다시 만드는 파생물이라 버려도 잃는 것이 없다. 두 번째도 실패하면 어느 예외인지
    적고 멈춘다 — 그때는 진짜 고장이다.
    """
    try:
        return reindex_all(conn)
    except Exception as first:  # noqa: BLE001 — 무엇이든 한 번은 다시 해 본다
        print(f"\n  [주의] 색인을 읽다가 멈췄습니다 ({type(first).__name__}: {str(first).splitlines()[0] if str(first) else ''})")
        print("  색인을 버리고 md 파일에서 다시 만듭니다 — 작성한 내용은 그대로입니다.")
        try:
            conn.rollback()
        except Exception:  # noqa: BLE001
            pass
        reset_index(conn)
        try:
            return reindex_all(conn)
        except Exception as second:
            print(f"\n  [오류] 색인을 다시 만들지 못했습니다 — {type(second).__name__}: {second}")
            print("  위 메시지에 적힌 파일을 고치거나 옮긴 뒤 다시 켜 주세요. (vault 의 .index 폴더를 지워도 됩니다)")
            raise


DEMO_OPEN_PATHS = frozenset({"/api/me", "/api/mode", "/api/meta"})
# 가정용 TODO 5 — 로그인 전에도 답하는 곳(그 밖 /api 는 401). /api/auth/* 도 열려 있다
GUEST_OPEN_PATHS = frozenset({"/api/me", "/api/update/progress"})
LOGIN_DETAIL = "로그인해 주세요 — 다른 PC · 휴대폰에서는 가족 구성원 이름과 비밀번호로 들어옵니다."
SWITCH_OPEN_PATHS = frozenset({"/api/me", "/api/mode"})
# 가정용 TODO 41 — 인터넷 서버 모드: 상태 점검 길 · 로그인 전에도 답하는 처음 설정 끝점(상태 · 설치 열쇠 넣기 · 그만두기)
HEALTH_PATH = "/healthz"
SETUP_GUEST_PATHS = frozenset({"/api/setup/state", "/api/setup/unlock", "/api/setup/lock"})
# 가정용 TODO 48 — `/api/` 밖에 있는 **자료 길**: 일 폴더의 파일(개요 · 일지 md, 첨부)을 그대로 내준다(본문의 상대 링크 · 그림이 여기로 온다).
# 로그인 전 · 설치 열쇠만 넣은 사람에게는 닫는다. 예전에는 "/api/ 가 아니면 화면 파일" 로 보아, 폴더 · 파일 이름을 아는(짐작한) 사람이
# 로그인 없이 일지와 첨부를 읽을 수 있었다(2026-12-19 보안 점검에서 찾음)
DATA_PREFIXES = ("/files/",)


def _data_path(path: str) -> bool:
    return path.startswith(DATA_PREFIXES)
SWITCHING_DETAIL = "체험 · 내 자료로 바꾸는 중입니다 — 끝나면 화면이 새로 열립니다."
DEMO_DETAIL = "지금 서버 PC 가 체험 모드(연습용 가상 자료)입니다 — 체험이 끝나 '내 자료' 로 바꾼 뒤 다시 열어 주세요."

# 백업할 때가 됐는지 들여다보는 주기. 주기 자체(기본 24시간)는 설정에서 정한다.
BACKUP_CHECK_SECONDS = 30 * 60


async def _backup_loop() -> None:
    """때가 되면 백업한다. **실패해도 프로그램에 영향을 주지 않는다.**

    커넥션은 그때그때 제 것을 연다 — 요청이 쓰는 커넥션과 나눠 쓰면 서로의
    중간 상태를 보게 된다 (deps.py 주석 참고).
    """
    from .db import connect
    from .services import backup as backup_service

    def once():
        conn = connect()
        try:
            return backup_service.maybe_run(conn)
        finally:
            conn.close()

    while True:
        try:
            # 켜자마자 백업하면 기동이 느려진다. 조금 두고 본다.
            await asyncio.sleep(20)
            result = await asyncio.to_thread(once)
            if result:
                print(f"  백업을 남겼습니다: {result['file']}")
            await asyncio.sleep(BACKUP_CHECK_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception:
            # 백업이 프로그램을 멈추게 하면 본말이 뒤바뀐다.
            await asyncio.sleep(BACKUP_CHECK_SECONDS)


app = FastAPI(title="느린 가족 — 가족 일 관리 도구", version="0.1.0", lifespan=lifespan)

class _DevCors:
    """로컬 개발 시 Vite 개발 서버(5173)에서 API 를 호출할 수 있게 한다 — **집 PC 판에서만**.

    가정용 TODO 48 — 인터넷 서버에는 개발 서버가 없다. 다른 출처에 답을 읽게 해 주는 머리글을 아예 내보내지 않는다."""

    def __init__(self, app) -> None:
        self.plain = app
        self.cors = CORSMiddleware(app, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                                   allow_methods=["*"], allow_headers=["*"])

    async def __call__(self, scope, receive, send) -> None:
        await (self.plain if share.hosted() else self.cors)(scope, receive, send)


app.add_middleware(_DevCors)

_inflight: dict[tuple, asyncio.Event] = {}


@app.middleware("http")
async def trash_undo_header(request: Request, call_next):
    """354 — 지우기가 보관함으로 옮겼으면 그 이름을 응답 머리에(화면이 [되돌리기] 를 띄운다). 하나일 때만."""
    if request.method in share.SAFE_METHODS:
        return await call_next(request)
    from .services import trash as trash_service

    bucket: list[str] = []
    token = trash_service.RECORDED.set(bucket)
    try:
        response = await call_next(request)
    finally:
        trash_service.RECORDED.reset(token)
    if response.status_code < 300 and len(bucket) == 1:
        from urllib.parse import quote

        response.headers["X-Trash-Name"] = quote(bucket[0])   # 한글 이름 — 머리에는 %인코딩으로
    return response


@app.middleware("http")
async def shared_reads(request: Request, call_next):
    """무거운 읽기의 답을 잠깐 나눠 쓴다 (TODO 190, `readcache.py`). 쓰기가 끝나면 판을 올려 전부 버린다."""
    path = request.url.path
    if request.method not in share.SAFE_METHODS and not readcache.quiet_write(path):
        # TODO 200 — 실패로 끝난 쓰기도 판을 올린다. 423(파일 잠김) 으로 끝났어도 파일은 이미 바뀌었을 수
        # 있어(저장 뒤 옮기기 실패), 성공일 때만 비우면 목록이 5초 동안 옛값을 보였다.
        try:
            return await call_next(request)
        finally:
            readcache.bump()
    if request.method != "GET" or not readcache.cacheable(path) or "if-none-match" in request.headers:
        return await call_next(request)
    # 열쇠에 **사람**을 넣는다 (TODO 233 R12) — 구성원은 자기 면담처럼 사람마다 다른 답을 받는다. 대표 · 읽기는 지금처럼 하나씩
    key = (path, request.url.query, who.of(request).key)
    hit = readcache.get(key)
    if hit is not None:
        status, body, headers = hit
        return Response(content=body, status_code=status, headers=headers)
    # 같은 답을 동시에 계산하지 않는다 — 열 명이 같은 순간 홈을 열면 첫 사람이 계산하는 동안 아홉은 기다렸다가 그 답을 받는다.
    # (답 나눠 쓰기만으로는 **같은 순간**에 온 요청이 모두 계산했다 — 10명 p95 가 그대로 3초였다.)
    waiting = _inflight.get(key)
    if waiting is not None:
        await waiting.wait()
        hit = readcache.get(key)
        if hit is not None:
            status, body, headers = hit
            return Response(content=body, status_code=status, headers=headers)
    done = asyncio.Event()
    _inflight[key] = done
    try:
        ver = readcache.version()
        response = await call_next(request)
        if response.status_code != 200:
            return response
        chunks = [chunk async for chunk in response.body_iterator]
        body = b"".join(chunks)
        headers = {k: v for k, v in response.headers.items() if k.lower() in ("content-type", "etag")}
        readcache.put(key, ver, response.status_code, body, headers)
        return Response(content=body, status_code=response.status_code, headers=headers)
    finally:
        _inflight.pop(key, None)
        done.set()


@app.middleware("http")
async def readonly_share(request: Request, call_next):
    """누가 무엇을 할 수 있나 — 지키는 곳은 여기 하나 (TODO 191 · 233). 규칙은 `share.py` · `who.py` · `permissions.py`.

    * 관리자(서버 PC 안) — 모두. 읽기 전용 공유 전에도 지금도 같다(247 전에는 "대표" 이라 불렀다).
    * 대표(구성원 목록의 대표 IP, TODO 247) — 서버 운영(`permissions.ADMIN_ONLY_*`)을 뺀 모두.
    * 구성원(구성원 목록에 등록한 IP) — 읽기는 읽기 전용과 같고(막힌 것도 같다, 자기 쓰다 만 글만 열린다), 쓰기는 **허용 목록**(담당 일의
      진행일지 · 첨부 · 개요)만. 고친 것은 쓰기 기록(edits)에 남는다 — 대표 홈의 "구성원이 고친 것".
    * 그 밖(등록 안 한 사내 PC · 가상 PC · 공용 PC) — 읽기만 (191).
    * 누구든 — 다른 사이트에서 온 쓰기(Origin 이 이 서버가 아님)는 받지 않는다 (233 R5).
    """
    path = request.url.path
    if path == HEALTH_PATH:
        # 가정용 TODO 41 — 서버 운영 쪽의 상태 점검(살아 있나). 자료 · 판 번호를 주지 않고, 접속 기록에도 남기지 않는다
        return JSONResponse({"ok": True})
    if path == "/robots.txt" and share.hosted():
        return Response("User-agent: *\nDisallow: /\n", media_type="text/plain")   # 검색 로봇은 들이지 않는다
    user = who.identify(request)
    request.state.user = user
    who.request_author.set(user.author)
    request.state.readonly = not user.manages
    writing = request.method not in share.SAFE_METHODS
    started = time.perf_counter()
    client_ip = share.client_ip(request)

    def access(status: int, blocked: str = "") -> None:
        # 375 — 접속 기록 한 줄: 걸린 시간 · 역할 · 막힌 까닭과 함께(내용은 여전히 안 적는다)
        share.record_access(client_ip, request.method, path, status, user.name,
                            ms=round((time.perf_counter() - started) * 1000), role=user.role, blocked=blocked)

    # 328 — 주소창의 이름이 이 서버가 아니면 읽기도 받지 않는다(DNS 리바인딩)
    if not share.host_ok(request.headers.get("host")):
        access(403, "host")   # 375 — 막힌 것도 기록(예전에는 막기만 했다)
        # 가정용 TODO 39 — 주소창에 바로 뜨는 답이라 사람이 읽을 수 있게(예전: 글자 표기 없는 JSON 이 휴대폰에서 깨져 보였다)
        if "text/html" in (request.headers.get("accept") or ""):
            return HTMLResponse(
                '<!doctype html><html lang="ko"><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1"><title>느린 가족</title>'
                '<body style="font:16px/1.6 system-ui,sans-serif;margin:2rem;color:#2b2622;background:#f6f4f0">'
                f"<h1 style=\"font-size:1.2rem\">느린 가족</h1><p>{html.escape(share.FOREIGN_HOST)}</p></body></html>",
                status_code=403,
            )
        return JSONResponse({"detail": share.FOREIGN_HOST}, status_code=403, media_type="application/json; charset=utf-8")
    # 335 — 첨부 올리기: 최대 크기를 넘으면 받기 전에 거절하고, 받는 동안의 임시 파일은 데이터 폴더 드라이브에
    # (예전: 웹 틀이 시스템 임시 폴더 C: 에 먼저 써서, 큰 파일 하나로 서버 PC 의 C: 가 찼다)
    if writing and request.method == "POST" and path.endswith("/attachments"):
        from .services import attachments as attach_service
        from .services import settings as settings_service
        from .services import workspace

        limit = settings_service.attach_max_bytes()
        try:
            declared = int(request.headers.get("content-length") or 0)
        except ValueError:
            declared = 0
        if declared > limit + 1024 * 1024:   # 폼의 머리 몫으로 1MB 를 더 봐준다
            return JSONResponse({"detail": attach_service.too_large_message(limit)}, status_code=413)
        try:
            import tempfile

            tempfile.tempdir = str(workspace.work_dir("upload"))
        except OSError:
            pass
    if writing and not share.origin_ok(request.headers.get("origin"), request.headers.get("host"),
                                       request.headers.get("x-forwarded-host")):
        access(403, "origin")   # 375 — 다른 사이트에서 온 쓰기 — 서버 PC 여도 기록
        return JSONResponse({"detail": share.FOREIGN_ORIGIN}, status_code=403)
    # 가정용 TODO 41 — 인터넷 서버에는 없는 것(서버 PC 의 일): 서버 폴더 훑기 · 업데이트 zip · 체험 모드 · PC 를 켜면 함께 켜기.
    # 끝점마다 "서버 PC 만" 으로 막혀 있지만(서버 PC 가 없으니 아무도 못 한다), 길목에서 한 번 더 닫는다 — 누구에게든
    if share.hosted() and permissions.hosted_closed(request.method, path):
        access(404, "hosted")
        return JSONResponse({"detail": permissions.HOSTED_CLOSED_DETAIL}, status_code=404)
    # 가정용 TODO 41 — 설치 열쇠로 연 처음 설정: 설정 끝점 · 백업에서 되살리기만(자료는 읽지 못한다)
    if user.role == who.SETUP:
        if path.startswith("/api/") and not permissions.setup_open(path) and path not in GUEST_OPEN_PATHS:
            access(403, "setup")
            return JSONResponse({"detail": permissions.SETUP_ONLY_DETAIL, "login": True}, status_code=403)
        if not path.startswith("/api/") and (share.blocked_path(path) or _data_path(path)):
            access(403, "setup")
            return JSONResponse({"detail": permissions.SETUP_ONLY_DETAIL}, status_code=403)
        response = await call_next(request)
        if path.startswith("/api/"):
            access(response.status_code)
        return response
    # 가정용 TODO 5 — 바깥에서 왔는데 로그인 전이면 로그인 화면에 필요한 것만(화면 파일 · 로그인 · 나는 누구)
    if user.role == who.GUEST:
        if (path.startswith("/api/") and not path.startswith("/api/auth/") and path not in GUEST_OPEN_PATHS
                and path not in SETUP_GUEST_PATHS):
            access(401, "login")
            return JSONResponse({"detail": LOGIN_DETAIL, "login": True}, status_code=401)
        if not path.startswith("/api/") and share.blocked_path(path):   # API 문서(/docs · /openapi.json)
            access(403, "readonly")
            return JSONResponse({"detail": LOGIN_DETAIL, "login": True}, status_code=403)
        if _data_path(path):   # 가정용 TODO 48 — 일 폴더의 파일은 로그인한 사람에게만
            access(401, "login")
            return JSONResponse({"detail": LOGIN_DETAIL, "login": True}, status_code=401)
        response = await call_next(request)
        if path.startswith("/api/"):
            access(response.status_code)
        return response
    # 297 — 체험 · 내 자료로 바꾸는 동안에는 자료를 읽거나 쓰지 않는다(폴더 · 색인이 바뀌는 중) — 오류 대신 "바꾸는 중"
    if (path.startswith("/api/") and path not in SWITCH_OPEN_PATHS and mode_service.switching()
            and request.headers.get(mode_service.SEED_HEADER) != mode_service.seed_token()):
        return JSONResponse({"detail": SWITCHING_DETAIL}, status_code=503)
    # 295 — 체험 중에는 서버 PC 만 쓴다. 구성원 · 대표 PC 가 가상 자료를 실제로 알고 쓰지 않게(화면은 안내만 보인다)
    if user.role != who.OWNER and path.startswith("/api/") and path not in DEMO_OPEN_PATHS and get_settings().mode == "demo":
        return JSONResponse({"detail": DEMO_DETAIL}, status_code=403)
    if user.role == who.OWNER:
        target = _edit_target(request.method, path) if writing else None
        response = await call_next(request)
        if writing and response.status_code < 400:
            _record_edit(user, target, _new_entry_id(request))
        return response
    if user.role in (who.LEADER, who.FAMILY):
        # 대표 PC (TODO 247) — 서버 운영만 빼고 관리자와 같다. 바깥에서 왔으므로 접속 기록에도 남긴다
        # 가정용 TODO 5 — 구성원은 그에 더해 설정 · 구성원 목록 · 백업 · 업데이트를 바꾸지 못한다(permissions.family_denied)
        blocked = ""
        if permissions.admin_only(path):
            response = JSONResponse({"detail": permissions.ADMIN_ONLY_DETAIL}, status_code=403)
            blocked = "admin"
        elif user.role == who.FAMILY and permissions.family_denied(request.method, path):
            response = JSONResponse({"detail": permissions.FAMILY_DETAIL}, status_code=403)
            blocked = "family"
        elif user.role == who.FAMILY and writing and path.startswith("/api/") and (denied := _family_denied(user, request.method, path)):
            # 가정용 TODO 38 — 구성원은 본인이 쓴 것 · 담당인 일만 고친다
            response = JSONResponse({"detail": denied}, status_code=403)
            blocked = "permission"
        else:
            target = _edit_target(request.method, path) if writing else None
            response = await call_next(request)
            if writing and response.status_code < 400:
                _record_edit(user, target, _new_entry_id(request))
        access(response.status_code, blocked)
        return response
    member = user.role == who.MEMBER
    decision = None
    blocked = ""
    if writing and member:
        conn = connect()
        try:
            decision = permissions.check(conn, user, request.method, path)
        finally:
            conn.close()
        response = await call_next(request) if decision.allowed else JSONResponse({"detail": decision.reason}, status_code=403)
        if not decision.allowed:
            blocked = "permission"
    elif path.startswith("/api/auth/"):
        # 보기만 자격도 로그아웃 · 자기 비밀번호 바꾸기는 한다(예전에는 "읽기 전용" 403 이라 로그아웃이 안 됐다 — 가정용 TODO 41 에서 찾음)
        response = await call_next(request)
    elif user.role == who.VIEWER and path.startswith("/api/push/"):
        # 가정용 TODO 109 — 보기만 계정도 자기 기기의 알림은 켜고 끈다(글 · 일은 그대로 못 고친다)
        response = await call_next(request)
    elif user.role == who.VIEWER and request.method == "POST" and permissions.LIKE_PATH.match(path):
        # 가정용 TODO 70 — 보기만 계정도 👍 는 누른다(글 · 일은 그대로 못 고친다). 쓰기 기록(가족 소식의 "고침")에는 남기지 않는다
        response = await call_next(request)
    elif writing or share.blocked_path(path, member=member):
        response = JSONResponse({"detail": share.READONLY_DETAIL}, status_code=403)
        blocked = "readonly"
    elif path in share.EMPTY_RESPONSES and not member:
        response = JSONResponse(share.EMPTY_RESPONSES[path])
    else:
        response = await call_next(request)
    if decision is not None and decision.allowed and decision.record and response.status_code < 400:
        edits_service.record(user.name, user.role, decision.action, decision.project_id, decision.entry_id, new_id=_new_entry_id(request))
    access(response.status_code, blocked)
    return response


def _family_denied(user: "who.User", method: str, path: str) -> str:
    """구성원의 쓰기가 막히면 그 까닭(한국어), 되면 ""."""
    conn = connect()
    try:
        decision = permissions.family_check(conn, user, method, path)
    finally:
        conn.close()
    return "" if decision.allowed else decision.reason


def _edit_target(method: str, path: str) -> tuple[str, str | None, int | None, dict] | None:
    """쓰기 기록에 남길 것(무엇 · 일 · 일지). 가정용 TODO 32 — 일지 주소(/api/entries/3)에는 일 번호가 없어, 로그인한 가족이
    일지를 고치거나 지운 줄이 일 없이 남았다(기업용 팀원 길만 일을 찾아 넣었다). **요청 전에** 일지로 일을 찾아 둔다(지우면 못 찾는다)."""
    action = permissions.action_of(method, path)
    if action is None:
        return None
    name, project, entry = action
    ref: dict = {}
    if entry is not None:
        conn = connect()
        try:
            if project is None:
                row = conn.execute("SELECT project_id FROM entry WHERE id = ?", (entry,)).fetchone()
                project = row["project_id"] if row else None
            # 가정용 TODO 76 — 일지 번호는 옮기기 · 색인 다시 만들기에서 바뀐다. 바뀌지 않는 표(만든 시각 · 쓴 사람)를 함께 남긴다
            ref = edits_service.entry_ref(conn, entry)
        finally:
            conn.close()
    return name, project, entry, ref


def _new_entry_id(request: Request) -> int | None:
    """가정용 TODO 37 — 방금 만든 일지의 번호(끝점이 `request.state` 에 적어 둔다). 쓰기 기록에 남겨 소식이 제목을 놓치지 않게."""
    value = getattr(request.state, "new_entry_id", None)
    return value if isinstance(value, int) else None


def _record_edit(user: "who.User", target: tuple[str, str | None, int | None, dict] | None, new_id: int | None = None) -> None:
    """서버 PC · 로그인한 가족의 쓰기도 진행일지 · 첨부 · 개요라면 한 줄 — 409 의 "누가 먼저 고쳤나" 와 홈의 우리 가족 최근 소식에 쓴다."""
    if target is None:
        return
    name = user.author or settings_service.current_author() or "관리자"
    new_ref: dict = {}
    if new_id:
        conn = connect()
        try:
            new_ref = edits_service.entry_ref(conn, new_id)
        finally:
            conn.close()
    edits_service.record(name, user.role, target[0], target[1], target[2], new_id=new_id, ref=target[3], new_ref=new_ref)


@app.middleware("http")
async def record_failures(request: Request, call_next):
    """실패한 요청을 파일에 남긴다 (services/errorlog.py).

    화면에는 "요청에 실패했습니다" 한 줄만 뜨고 끝이라, 나중에 원인을 물어볼 근거가
    아무것도 남지 않았다. 여기서 동작과 오류 종류만 남긴다 — 일 내용은 담지 않는다.

    HTTPException(409·507 …)은 아래 처리기가 사유까지 함께 남기므로 여기서는 세지 않는다.
    여기 걸리는 것은 **아무도 잡지 않은 예외**, 곧 진짜 고장이다.
    """
    action = f"{request.method} {request.url.path}"
    try:
        response = await call_next(request)
    except Exception as exc:
        errorlog.record(action=action, status=500, error=type(exc).__name__, detail=str(exc))
        raise
    if response.status_code < 400:
        # 성공한 동작은 파일에 쓰지 않고 꼬리에만 남긴다 — 오류가 날 때 함께 적히는 맥락이다.
        errorlog.note(action)
    return response


def is_input_rejection(status: int, exc: BaseException) -> bool:
    """입력 규칙이 돌려보낸 것인가 (TODO 216) — 그러면 "최근 오류" 가 아니라 "입력 확인" 으로 센다.

    * 422 — 화면이 서버가 받지 못하는 모양을 보냈다(칸 검사).
    * 400 이면서 원인이 **ValueError** — 서비스의 입력 규칙(`schemas` · 날짜 순서 · 빈 제목 …)이 낸 거절.
      OSError(파일) · 백업 실패(BackupError) · 파일을 읽다 난 글자 깨짐(UnicodeError)은 입력이 아니라 고장이다.
    원인이 없는 400(라우터가 바로 낸 것)은 지금처럼 오류로 남긴다.
    """
    if status == 422:
        return True
    if status != 400:
        return False
    cause = exc.__cause__ or exc.__context__
    if not isinstance(cause, ValueError) or isinstance(cause, (OSError, UnicodeError)):
        return False
    from .services.backup import BackupError

    return not isinstance(cause, BackupError)


@app.exception_handler(StarletteHTTPException)
async def record_http_error(request: Request, exc: StarletteHTTPException):
    """의도해서 돌려보낸 오류(파일이 열려 있음, 저장 공간 부족 …)를 사유까지 남긴다."""
    if is_input_rejection(exc.status_code, exc):
        # TODO 216 — 사용자가 고치면 되는 거절은 고장과 같은 줄에 세우지 않는다
        errorlog.record_input(
            action=f"{request.method} {request.url.path}", status=exc.status_code, detail=str(exc.detail)
        )
    elif errorlog.should_record(exc.status_code):
        errorlog.record(
            action=f"{request.method} {request.url.path}",
            status=exc.status_code,
            error="HTTPException",
            detail=str(exc.detail),
        )
    return await http_exception_handler(request, exc)


# ── 파일 잠김 · 바깥 수정 · 파일 없음 — 한 곳에서 (TODO 200) ────────────────────────────────
# 라우터마다 try/except 를 되풀이하다 빠뜨린 자리(진행일지 제목 변경 · md.save 의 PermissionError ·
# 탐색기에서 지운 폴더)가 전부 500 이었다. 라우터가 먼저 잡으면 그대로, 못 잡은 것은 여기서 받는다.
# 처리기가 상태 코드로 바꾸므로 record_failures 미들웨어에는 500 으로 안 보인다 — 여기서 사유를 남긴다.

FILE_MISSING_DETAIL = "파일이 폴더에 없습니다 — 탐색기에서 옮기거나 지웠다면 [다시 읽기]로 맞춰 주세요."
FILE_IN_USE_DETAIL = (
    "다른 프로그램이 파일을 쓰고 있습니다 — 파일을 연 프로그램(엑셀·뷰어·편집기 등)을 닫고 다시 시도하세요."
)


def _file_error_response(request: Request, status: int, detail: str, exc: Exception) -> JSONResponse:
    errorlog.record(
        action=f"{request.method} {request.url.path}", status=status, error=type(exc).__name__, detail=detail
    )
    return JSONResponse(status_code=status, content={"detail": detail})


@app.exception_handler(attachments_service.TooLargeError)
async def too_large(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=413)


@app.exception_handler(FileInUseError)
async def file_in_use(request: Request, exc: FileInUseError):
    return _file_error_response(request, 423, str(exc) or FILE_IN_USE_DETAIL, exc)


@app.exception_handler(ExternalChangeError)
async def external_change(request: Request, exc: ExternalChangeError):
    return _file_error_response(request, 409, str(exc), exc)


@app.exception_handler(PermissionError)
async def permission_denied(request: Request, exc: PermissionError):
    # 서비스가 한글로 적어 보낸 PermissionError(확정된 정리 …)는 그 말을 그대로, OS 가 낸 것은 잠김 안내로.
    text = str(exc)
    detail = text if any("가" <= ch <= "힣" for ch in text) else FILE_IN_USE_DETAIL
    return _file_error_response(request, 423, detail, exc)


@app.exception_handler(FileNotFoundError)
async def file_not_found(request: Request, exc: FileNotFoundError):
    # 색인에는 있는데 폴더에 없다 — 탐색기에서 옮기거나 지운 뒤 아직 [다시 읽기] 전이다.
    return _file_error_response(request, 409, FILE_MISSING_DETAIL, exc)


@app.exception_handler(RequestValidationError)
async def record_validation_error(request: Request, exc: RequestValidationError):
    """화면이 서버가 받지 못하는 값을 보낸 경우. "입력 확인" 고리에 남긴다 (TODO 216 — 최근 오류에는 세우지 않는다)."""
    # 받은 값(`input`)을 그대로 돌려주면 NaN · 무한대 같은 값은 JSON 으로 못 적어 **500 이 났다**
    # (TODO 167). 화면에 필요한 것은 어느 칸이 왜 틀렸는가뿐이다.
    # 문구는 한글로, 칸 이름을 붙여서 (TODO 205 ㉞) — 예전에는 pydantic 의 영어 문장이 그대로 나갔다.
    # `detail` 은 지금처럼 목록(loc · msg · type), 그 한글 문장을 이어 붙인 한 줄은 `message` 에 싣는다.
    items = [
        {"loc": [str(part) for part in error.get("loc", ())], "msg": validation_message(error),
         "type": str(error.get("type", ""))}
        for error in exc.errors()
    ]
    message = " · ".join(dict.fromkeys(item["msg"] for item in items))
    errorlog.record_input(action=f"{request.method} {request.url.path}", status=422, detail=message)
    return JSONResponse(status_code=422, content={"detail": items, "message": message})


# 422 의 형별 한글 문구 (TODO 205 ㉞). 모르는 형은 마지막 줄.
_VALIDATION_TEXT = {
    "missing": "꼭 필요한 칸입니다",
    "float_parsing": "숫자로 적어 주세요",
    "float_type": "숫자로 적어 주세요",
    "finite_number": "숫자로 적어 주세요 — 무한대 · NaN 은 받지 않습니다",
    "int_parsing": "정수로 적어 주세요",
    "int_type": "정수로 적어 주세요",
    "int_from_float": "소수 없이 정수로 적어 주세요",
    "int_parsing_size": "숫자가 너무 큽니다",
    "list_type": "목록으로 보내야 합니다",
    "tuple_type": "목록으로 보내야 합니다",
    "set_type": "목록으로 보내야 합니다",
    "string_type": "글자로 적어 주세요",
    "string_unicode": "글자로 적어 주세요",
    "string_too_long": "너무 깁니다",
    "string_too_short": "너무 짧습니다",
    "string_pattern_mismatch": "형식이 맞지 않습니다",
    "bool_type": "예/아니오(true/false)로 보내야 합니다",
    "bool_parsing": "예/아니오(true/false)로 보내야 합니다",
    "dict_type": "묶음(객체)으로 보내야 합니다",
    "model_type": "묶음(객체)으로 보내야 합니다",
    "model_attributes_type": "묶음(객체)으로 보내야 합니다",
    "json_invalid": "보낸 내용을 JSON 으로 읽지 못했습니다",
    "json_type": "보낸 내용을 JSON 으로 읽지 못했습니다",
    "greater_than": "값이 너무 작습니다",
    "greater_than_equal": "값이 너무 작습니다",
    "less_than": "값이 너무 큽니다",
    "less_than_equal": "값이 너무 큽니다",
    "literal_error": "고를 수 있는 값이 아닙니다",
    "enum": "고를 수 있는 값이 아닙니다",
    "union_tag_invalid": "형식이 맞지 않습니다",
    "too_long": "항목이 너무 많습니다",
    "too_short": "항목이 너무 적습니다",
    "extra_forbidden": "받지 않는 칸입니다",
}
_LOC_HEADS = {"body": "보낸 내용", "query": "주소의 조건", "path": "주소", "header": "머리글", "cookie": "쿠키"}


def validation_message(error: dict) -> str:
    """pydantic 오류 하나 → `예산: 숫자로 적어 주세요` (TODO 205 ㉞)."""
    from .schemas import field_label

    kind = str(error.get("type", ""))
    text = _VALIDATION_TEXT.get(kind, "값을 받지 못했습니다")
    ctx = error.get("ctx") or {}
    bound = next((ctx[key] for key in ("ge", "gt", "le", "lt", "max_length", "min_length") if key in ctx), None)
    if bound is not None and kind in ("greater_than", "greater_than_equal", "less_than", "less_than_equal",
                                      "string_too_long", "string_too_short", "too_long", "too_short"):
        text = f"{text} (기준: {bound})"
    loc = [str(part) for part in error.get("loc", ())]
    # 맨 앞(body · query …)과 목록 번호 · 형 이름(`list[str]`)은 떼고, 남은 마지막 칸 이름을 한글로
    names = [part for part in loc[1:] if not part.isdigit() and "[" not in part]
    if names:
        where = field_label(names[-1])
    else:
        where = _LOC_HEADS.get(loc[0], loc[0]) if loc else "보낸 내용"
    return f"{where}: {text}"


app.include_router(meta.router)
app.include_router(auth.router)   # 로그인 (가정용 TODO 5)
app.include_router(auth.logins_router)   # 로그인 기록 — 대표만 (가정용 TODO 48)
app.include_router(setup_api.router)   # 처음 설정 · 설치 열쇠 (가정용 TODO 41 — 인터넷 서버 모드)
app.include_router(presence.router)   # 지금 고치는 중 (TODO 317)
app.include_router(push_api.router)   # 휴대폰 알림 (가정용 TODO 109)
app.include_router(dashboard.router)
app.include_router(home.router)
app.include_router(projects.router)
app.include_router(entries.router)
app.include_router(attachments.router)
app.include_router(reports.router)
app.include_router(search.router)
app.include_router(export.router)
app.include_router(settings.router)
app.include_router(people.router)
app.include_router(trash.router)
app.include_router(errors.router)
app.include_router(versions.router)
app.include_router(folders.router)
app.include_router(linkfix.router)
# 일 접수 풀 (TODO 136) — /intake-files 도 여기 있으므로 SPA 되돌림보다 먼저 선다
app.include_router(drafts.router)
# 다년도 일 로드맵 (TODO 174)
app.include_router(roadmap.router)
# 구성원 면담 (TODO 182)
app.include_router(edits.router)
app.include_router(restore.router)  # 전체 백업에서 되살리기 (TODO 246)
app.include_router(mode.router)  # 체험 · 내 자료 (TODO 295)
app.include_router(update.router)  # 업데이트 (TODO 298)

if FRONTEND_DIST.exists():
    @app.get("/assets/{name}")
    def asset(name: str, request: Request):
        """화면 묶음(JS · CSS). 이름에 해시가 있어 **1년 캐시**해도 안전하고, 빌드가 `.gz` 를 함께 내므로 브라우저가 받으면
        그것을 그대로 보낸다 — 574KB 가 184KB 로, 요청마다 압축하는 CPU 없이 (TODO 190). 100명이 같은 순간 첫 화면을 열 때의 값이다."""
        try:
            path = safe_join(FRONTEND_DIST / "assets", name)
        except ValueError:
            path = None
        if path is None or not path.is_file():
            raise StarletteHTTPException(status_code=404)
        headers = {"Cache-Control": "public, max-age=31536000, immutable", "Vary": "Accept-Encoding"}
        media_type = mimefix.media_type(path)
        gz = path.with_name(path.name + ".gz")
        if gz.is_file() and "gzip" in request.headers.get("accept-encoding", ""):
            headers["Content-Encoding"] = "gzip"
            return FileResponse(gz, media_type=media_type, headers=headers)
        return FileResponse(path, media_type=media_type, headers=headers)

    @app.get("/{full_path:path}")
    def spa(full_path: str) -> FileResponse:
        # 가정용 TODO 2 — 없는 API 는 화면 파일(200) 대신 404. 기능을 뺀 뒤 옛 화면이 뺀 끝점을 부르면
        # HTML 을 JSON 으로 읽다 알 수 없는 오류가 났다 — "없는 기능" 이라고 말한다
        if full_path == "api" or full_path.startswith("api/"):
            raise StarletteHTTPException(status_code=404, detail="이 판에는 없는 기능입니다 — 화면을 새로 고쳐 주세요.")
        # 빌드 결과 밖을 가리키는 경로는 무시하고 SPA 진입점을 돌려준다.
        try:
            candidate = safe_join(FRONTEND_DIST, full_path) if full_path else None
        except ValueError:
            candidate = None
        if candidate is not None and candidate.is_file():
            return FileResponse(candidate, media_type=mimefix.media_type(candidate))
        # 진입점은 캐시하지 않는다 (TODO 117). 새 배포본을 덮어써도 브라우저가 옛 index.html 을
        # 들고 있으면 옛 묶음(assets/index-<해시>.js)을 계속 부른다 — "새 기능이 안 보인다".
        # 묶음 파일은 이름에 해시가 있어 캐시해도 안전하다. 진입점만 매번 확인하게 한다.
        return FileResponse(FRONTEND_DIST / "index.html", media_type="text/html", headers={"Cache-Control": "no-cache"})


# ── 가정용 TODO 41 — 인터넷 서버 모드의 보안 머리글 ───────────────────────────────────────────────
# 집 PC 판(집 안 망 · http)에는 붙이지 않는다 — HSTS 는 http 주소에서 뜻이 없고, 나머지도 지금 화면을 바꾸지 않으려고.
HOSTED_HEADERS = {
    "Strict-Transport-Security": "max-age=31536000",          # 늘 https 로만
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",                                # 남의 페이지 안에 끼워 넣지 못하게(눌러 속이기)
    "Content-Security-Policy": "",   # 아래 `_content_policy()` 가 채운다(화면 파일에 끼워 넣은 스크립트의 해시가 들어간다)
    "Referrer-Policy": "same-origin",                          # 바깥 링크를 눌러도 이 주소(일 번호 · 찾은 말)가 따라가지 않게
    "X-Robots-Tag": "noindex, nofollow, noarchive",            # 검색에 걸리지 않게
    "Cross-Origin-Opener-Policy": "same-origin",
}


_POLICY: dict[str, str] = {}


def _content_policy() -> str:
    """가정용 TODO 48 — 무엇을 어디서 불러올 수 있나(CSP). 스크립트는 **이 서버의 파일**과 화면 파일(index.html)에 끼워 넣은 한 토막만.

    글(마크다운)에는 HTML 을 넣지 못하게 이미 막고 있지만, 그 막이 뚫려도 끼워 넣은 스크립트가 돌지 않게 하는 둘째 막이다.
    * script-src — 'self' + index.html 의 끼워 넣은 스크립트(흰 화면 안내, TODO 245)의 해시. 'unsafe-inline' · 'unsafe-eval' 없음.
    * style-src — 화면이 요소마다 style 속성을 쓴다(막대 폭 · 색) → 'unsafe-inline'.
    * img-src — 이 서버 · 붙여 넣은 그림(data · blob) · 글에 넣은 바깥 그림 주소(https).
    * 그 밖 — 바깥으로 보내는 것(connect · form) · 끼워 넣기(frame · object)는 이 서버뿐이거나 없음."""
    index = FRONTEND_DIST / "index.html"
    try:
        stamp = str(index.stat().st_mtime_ns)
    except OSError:
        stamp = ""
    if _POLICY.get("stamp") != stamp:
        import base64
        import hashlib
        import re as _re

        try:
            page = index.read_text(encoding="utf-8")
        except OSError:
            page = ""
        hashes = " ".join("'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'"
                          for body in _re.findall(r"<script>(.*?)</script>", page, flags=_re.S))
        _POLICY["stamp"] = stamp
        _POLICY["value"] = "; ".join([
            "default-src 'self'",
            f"script-src 'self'{' ' + hashes if hashes else ''}",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "media-src 'self' blob:",
            "object-src 'none'",
            "frame-src 'none'",
            "worker-src 'self' blob:",
            "manifest-src 'self'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ])
    return _POLICY["value"]


@app.middleware("http")
async def hosted_headers(request: Request, call_next):
    response = await call_next(request)
    if share.hosted():
        for key, value in HOSTED_HEADERS.items():
            response.headers.setdefault(key, value or _content_policy())
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "private, no-cache")   # 사이의 저장소(프록시)에 가족 기록이 남지 않게 — 304 다시 묻기는 그대로
    return response


# ── 가정용 TODO 27 — API 답 압축(gzip) ─────────────────────────────────────────────────────────────
# 화면 묶음(JS · CSS)은 미리 압축한 .gz 를 보내는데 API 답(JSON)은 그대로 갔다 — 우리집일 196KB → 7KB(28배).
# **맨 바깥**에 둔다(위 미들웨어 · 답 나눠 쓰기가 만든 답을 마지막에 줄인다). /api/ 만, 이미 압축된 것(Content-Encoding)과
# 받는 파일(zip · 그림 · 엑셀 · PDF …)은 건드리지 않는다 — 큰 첨부를 다시 압축하느라 CPU 를 쓰지 않게.
from starlette.middleware.gzip import GZipMiddleware  # noqa: E402

_NO_GZIP_TYPES = (
    "application/zip", "application/x-zip-compressed", "application/gzip", "application/x-gzip", "application/octet-stream",
    "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "video/mp4", "audio/mpeg",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/event-stream",
)


class _ApiGzip:
    """/api/ 아래의 답만 GZipMiddleware 로(그 밖 — 화면 파일 · 첨부 경로는 그대로)."""

    def __init__(self, app) -> None:  # noqa: ANN001
        self.plain = app
        self.gzip = GZipMiddleware(app, minimum_size=1024, exclude_content_types=_NO_GZIP_TYPES)

    async def __call__(self, scope, receive, send) -> None:  # noqa: ANN001
        if scope["type"] == "http" and scope.get("path", "").startswith("/api/"):
            await self.gzip(scope, receive, send)
        else:
            await self.plain(scope, receive, send)


app.add_middleware(_ApiGzip)
