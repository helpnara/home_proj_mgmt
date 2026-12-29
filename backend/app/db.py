"""SQLite 인덱스. 파생 데이터이므로 언제든 파일에서 재생성할 수 있다."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from . import clock
from .config import get_settings

SCHEMA_PATH = Path(__file__).with_name("vault") / "schema.sql"

# 한국어 부분 문자열 검색을 위해 trigram을 쓰되, 구버전 SQLite에서는 unicode61로 물러난다.
_FTS_TRIGRAM = """
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  kind, ref_id UNINDEXED, project_id UNINDEXED, title, body,
  tokenize = "trigram"
);
"""
_FTS_FALLBACK = """
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  kind, ref_id UNINDEXED, project_id UNINDEXED, title, body
);
"""


def open_index(db_path: Path | None = None) -> tuple[sqlite3.Connection, bool]:
    """색인을 연다. 구조가 바뀌었거나 파일이 깨졌으면 새로 만든다.

    색인은 md 파일에서 다시 만들 수 있는 파생물이므로, 문제가 생기면
    사용자를 막아 세우는 대신 버리고 다시 만드는 편이 낫다.
    """
    path = db_path or get_settings().db_path
    conn: sqlite3.Connection | None = None
    try:
        conn = connect(path)
        return conn, init_schema(conn)
    except sqlite3.DatabaseError:
        # 파일이 손상됐거나 SQLite가 읽지 못하는 상태 — 지우고 다시 만든다.
        # TODO 199 — 실패한 커넥션을 **먼저 닫는다.** 윈도우는 열려 있는 sqlite 파일을 지우지 못해
        # (PermissionError) "복구" 경로 자체가 기동 크래시였다.
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
        for suffix in ("", "-wal", "-shm"):
            Path(str(path) + suffix).unlink(missing_ok=True)
        conn = connect(path)
        init_schema(conn)
        return conn, True


def reset_index(conn: sqlite3.Connection) -> None:
    """색인을 비우고 빈 구조로 다시 만든다 (TODO 199) — 기동 재색인이 실패했을 때의 1회 재시도용.

    `init_schema` 가 버전이 바뀌었을 때 하는 일과 같다. 원본은 md 파일이므로 잃을 것이 없다.
    """
    _drop_everything(conn)
    init_schema(conn)


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or get_settings().db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")
    # 쓰는 요청이 겹치면 SQLite 는 곧바로 "database is locked" 를 낸다.
    # 사람이 저장 단추를 누르는 속도에서는 잠깐 기다렸다 쓰는 편이 언제나 낫다.
    conn.execute("PRAGMA busy_timeout = 5000")
    # SQL 안의 '오늘' 도 시계 한 곳에서 (TODO 220 — 219 가 놓친 자리). `DATE('now')` 는 실제 오늘이라
    # 시험의 고정된 오늘과 어긋났다. 질의는 `app_today()` 를 쓴다.
    conn.create_function("app_today", 0, lambda: clock.today().isoformat())
    return conn


# 인덱스 구조를 바꿀 때마다 하나씩 올린다.
# 값이 달라지면 인덱스를 통째로 다시 만든다 — 원본은 md 파일이므로 잃을 것이 없다.
SCHEMA_VERSION = 34  # 34: 확인 부탁(가정용 TODO 109) · 33: 진행일지 · 메모의 👍 (가정용 TODO 70) · 32: 쓰이지 않던 열 넷(spent_sum · need_skills · intake_id · report_type) 걷어 냄 (가정용 TODO 53) · 31: 성격 = 반복 주기 — 옛 낱말 · 간격을 새 넷으로 다시 읽음 (가정용 TODO 26) · 30: 되풀이 (가정용 TODO 20) · 29: 처음 예산 (가정용 TODO 18) · 28: 28: 진행일지 쓴 돈 · 일 쓴 돈 = 일지 합 (가정용 TODO 13) · 27: 27: 가정용 — 접수 · 역량 이력 · 면담 · 경험 표를 뺌 (가정용 TODO 2) · 26: 처음 마감일 · 보류 사유 · 재검토일 (TODO 346 · 347) · 25: 교육 기록의 배운 보유 기술 (TODO 310 D) · 24: 교육 기록의 관련 역량 (TODO 292 E) · 23: 구성원별 경험 (TODO 257) · 22: 중간 결과 (TODO 243) · 21: 21: 인정 한 줄 (TODO 242) · 20: 20: 회고에서 문제 칸을 없앰 (TODO 239 ⑤) · 19: 담당과 역할의 기술 · 도구 (TODO 239) · 18: 담당과 역할 · 금액 아닌 성과 (TODO 237) · 17: 역량 기록의 지난 예정 확인 (TODO 231) · 16: 구성원 면담 (TODO 182) · 15: 앞선 일 칸 (TODO 172) · 14: 접수 사전점검 합계 칸 (TODO 155) · 13: 일의 분류 넷 · intake_id · 접수 색인 (TODO 136)


def _drop_everything(conn: sqlite3.Connection) -> None:
    """기존 인덱스 테이블을 모두 지운다 (파생 데이터라 안전하다)."""
    conn.execute("PRAGMA foreign_keys = OFF")
    for kind in ("view", "table"):
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'",
            (kind,),
        ).fetchall()
        for row in rows:
            conn.execute(f'DROP {kind.upper()} IF EXISTS "{row[0]}"')
    conn.commit()
    conn.execute("PRAGMA foreign_keys = ON")


def init_schema(conn: sqlite3.Connection) -> bool:
    """스키마를 준비한다. 구조가 바뀌어 다시 만들었으면 True를 돌려준다.

    'CREATE TABLE IF NOT EXISTS' 만으로는 예전에 만들어 둔 DB에 새 컬럼이
    추가되지 않는다. 버전을 확인해 어긋나면 인덱스를 새로 만든다.
    """
    current = conn.execute("PRAGMA user_version").fetchone()[0]
    rebuilt = False
    if current != SCHEMA_VERSION:
        has_tables = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1"
        ).fetchone()
        if has_tables:
            _drop_everything(conn)
            rebuilt = True

    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    try:
        conn.executescript(_FTS_TRIGRAM)
    except sqlite3.OperationalError:
        conn.executescript(_FTS_FALLBACK)
    conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    conn.commit()
    return rebuilt
