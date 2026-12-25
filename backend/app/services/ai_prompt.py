"""AI 요약 프롬프트 만들기 (TODO 71 · T14 (가)안).

**이 도구는 AI 를 부르지 않는다.** 인터넷이 차단된 사내 PC 에서 돌기 때문이기도 하고,
일 내용을 어디로 보낼지는 사람이 정할 일이기 때문이기도 하다
(vault 를 git 저장소로 두지 않기로 한 것과 같은 판단).

여기서 하는 일은 하나다 — **붙여넣기 좋은 글 한 덩이를 만들어 준다.**
사용자가 사내에서 승인된 AI 도구에 붙여넣고, 나온 요약을 정리 본문에 옮긴다.
나가는 것이 없으니 정책 승인이 필요 없고, 사내 AI 도구가 무엇으로 바뀌어도 그대로 쓴다.

앞뒤에 붙는 글은 **설정에서 사용자가 정한다.** 회사마다 정리처마다 원하는 말투가
다르므로 코드에 굳혀 두면 안 된다. 비워 두면 아래 기본 지시문을 쓴다.
"""
from __future__ import annotations

import re
import sqlite3

# 비워 두었을 때 쓰는 기본 지시문. 사용자가 자기 프롬프트를 넣으면 그것이 이긴다.
DEFAULT_PREFIX = """========================================
너는 우리 집 살림과 일정을 20년 넘게 챙겨 온 꼼꼼한 가족 살림꾼이다.
아래는 가족이 한 일에 대해 적어 둔 진행 기록(원문)이다.
가족회의에서 함께 볼 「이번 주 정리」를 아래 기준에 따라 짧고 분명하게 다시 써라.
결과는 **마크다운(md) 문서**로 낸다 — 그대로 붙여 넣어도 제목 · 목록이 깨끗하게 보여야 한다.
========================================

[가장 먼저 지킬 것]
(1) 원문에 있는 것만 쓴다
- 원문에 없는 금액 · 날짜 · 결과 · 효과를 만들어 내지 않는다
- 모르면 아래 말을 쓴다: 미정 / 알아보는 중 / 가족과 의논 예정 / 할 예정
(2) 가족 누구나 읽기 쉬운 말
- 한 줄에 한 가지 내용만
- 설명보다 결과 먼저, 군더더기 빼기
- 어린 가족 · 어르신도 알아듣게 쉬운 낱말
(3) 한 일(활동)보다 얻은 것(결과) 중심
- X 업체에 전화함 → O 업체 세 곳 견적 받음(최저 240만원)
- X 가족회의 함 → O 여행지 바닷가로 정함, 날짜는 미정
(4) 가족이 정하는 데 필요한 것 먼저
- 방법보다 결과, 과정보다 우리 집에 미치는 영향
- 돈 · 날짜 · 누가 할지
(5) 원문에 없으면 절대 만들지 않는다
- 아낀 돈 · 줄어든 시간 · 진행률(30%, 50% 같은 것)을 지어내지 않는다
(6) 기록이 여러 갈래로 보여도 흐름에 맞게 묶어 한 일의 결과로 쓴다
========================================

[나누기]
원문을 먼저 둘로 나눈다.
(1) 한 일 — 알아보기 · 고르기 · 사기 · 고치기 · 신청 · 예약 · 정리
(2) 걸리는 일 — 일정이 밀림 · 돈이 더 듦 · 정보가 모자람 · 다른 가족 도움 필요 · 함께 정할 일
========================================

[표시]
중요한 일은 제목 맨 앞에 딱지를 붙인다(필요할 때만): [중요] [걸림] [함께 정할 일]
예)
## [중요] 욕실 실리콘 다시 시공 끝남
## [걸림] 업체 일정이 밀려 공사 다음 달로
## [함께 정할 일] 여행 숙소 두 곳 중 고르기
========================================

[돈]
원문 · 아래 정보에 금액이 있을 때만 쓴다(단위 만원).
- 예산과 쓴 돈이 함께 있으면 "예산 ○○만원 중 ○○만원 씀(○○%)" 처럼
- 예산을 넘었거나 거의 다 썼으면 [걸림] 으로 알린다
- 들어온 돈(환급 · 판매)은 따로 적는다
========================================

[날짜]
(1) 원문 날짜 (2) 주(예: 6월 둘째 주) (3) 달(예: 6월) 순서로 쓴다. 날짜를 지어내지 않는다.
========================================

[함께한 사람 · 맡은 일]
원문에 있으면 쓴다. 예) (w/아빠, 6월) · 견적 비교(엄마), 업체 연락(아빠)
========================================

[어려운 말]
어린 가족 · 어르신이 모를 만한 말만 쉽게 풀어 준다.
예) 실리콘 시공 : 욕실 틈을 메워 물이 새지 않게 하는 일
========================================

[마크다운 규칙 — 꼭 지킬 것]
- 큰 묶음은 `#`, 일은 `##` 제목으로 쓴다. ○ ■ ● 같은 기호는 쓰지 않는다
- 항목은 줄 맨 앞 하이픈 `- ` 으로 쓴다. 긴 줄표(—)나 ① ② 같은 번호 기호로 목록을 만들지 않는다
- 한 항목에 내용이 **둘 이상**이면 그 항목 이름만 한 줄에 쓰고, 내용은 아래 줄에 **공백 두 칸 + `- `** 로 하위 항목을 만든다
- 내용이 하나면 `- **항목** : 내용` 처럼 한 줄로 쓴다
- 항목 이름은 굵게(`**왜**`), 화살표 흐름은 하위 항목 순서로 나타낸다(한 줄에 → 를 늘어놓지 않는다)
- 목록 사이 · 제목 앞뒤에는 빈 줄을 하나 둔다. 표 · 코드 블록(```)은 쓰지 않는다
========================================

[쓰는 꼴 — 이 모양 그대로]
# 이번 주 한 일

## 일 이름 (w/함께한 가족, 달)

- **왜** : 무엇이 불편했고 무엇이 필요했는지
- **한 일**
  - 000
  - 000
- **결과**
  - 000
  - 000
- **돈** : 예산 000만원 중 000만원 씀(00%)   ← 원문에 있을 때만, 없으면 이 줄을 빼기
- **다음**
  - 000(00월)
  - 000(00월)

# 걸리는 일 · 함께 정할 일

## [걸림] 000

- **지금** : 000
- **사유** : 000
- **부탁** : 누구에게 무엇을

# 어려운 말

- **000** : 000

걸리는 일이 없으면 그 묶음 아래에 `- 없음` 한 줄, 어려운 말이 없으면 그 묶음을 빼기. 전체는 한 화면(30줄 안팎)을 넘지 않게.
========================================"""

# 뒤에 붙는 글은 기본값을 두지 않는다. 필요한 사람만 채운다.
DEFAULT_SUFFIX = ""

SEPARATOR = "--- 진행 내용 ---"
# 가정용 TODO 30 (기업용 462) — 이 일의 지난 확정 정리(최근 것부터). 흐름 · 말투를 잇고, 같은 말을 되풀이하지 않고, 받은 부탁에 답하게
PAST_SEPARATOR = "--- 지난 정리(최근 것부터) — 흐름을 잇고 같은 말을 되풀이하지 말 것, 받은 부탁이 있으면 답하는 문장을 넣을 것 ---"
PAST_DEFAULT = 3
# 가정용 TODO 82 (기업용 527) — 진행 내용만으로는 왜 하는 일인지 · 언제까지인지 알 수 없다. 일의 정보와 개요를 **참고**로 함께 넣는다
INFO_SEPARATOR = "--- 일의 정보(참고) ---"
OVERVIEW_SEPARATOR = "--- 일의 개요(참고) ---"
CONTEXT_RULE = ("[일의 정보]와 [일의 개요]는 왜 하는 일인지 · 전체 흐름을 이해하기 위한 참고입니다. 요약은 [진행 내용]을 중심으로 쓰고, "
                "개요의 계획 · 목표를 이번에 한 일이나 이룬 결과처럼 쓰지 마세요.")
OVERVIEW_MAX = 5_000            # 방향을 잡는 참고 — 길면 앞부분만
_INFO_SKIP = {"일 번호", "등록", "정리", "담당", "예산 (만원)"}      # 관리용 칸 · 위의 사실 줄(담당 · 돈)에 이미 있는 것
PAST_MAX = 10


def overview_text(body: str | None) -> str:
    """개요에서 **쓴 부분만** — 주석 · 사진 · 서식의 안내 문장 · 비워 둔 구분은 뺀다."""
    from .plain import inline
    from .projects import INDEX_TEMPLATE, LEGACY_INDEX_TEMPLATES

    guides = {line.strip() for text in (INDEX_TEMPLATE, *LEGACY_INDEX_TEMPLATES) for line in text.split("\n") if line.strip().startswith(">")}
    lines = []
    for raw in re.sub(r"<!--.*?-->", "", body or "", flags=re.S).split("\n"):
        if raw.strip() in guides:
            continue
        indent = raw[: len(raw) - len(raw.lstrip())]
        text, _ = inline(raw)
        if text.strip(" -*·>"):
            lines.append(indent + text)

    def level(line: str) -> int:
        found = re.match(r"^\s*(#{1,6})\s", line)
        return len(found.group(1)) if found else 0

    kept = []
    for i, line in enumerate(lines):
        if level(line):
            following = next((other for other in lines[i + 1:] if not level(other) or level(other) <= level(line)), "")
            if not following or level(following):       # 아래에 적은 글이 하나도 없는 구분
                continue
        kept.append(line)
    text = "\n".join(kept)
    return text if len(text) <= OVERVIEW_MAX else text[:OVERVIEW_MAX].rstrip() + "\n(뒤는 줄임)"


def project_info(conn: sqlite3.Connection, project_id: str) -> str:
    """일의 정보 칸들 — 적은 것만 "이름: 값" 한 줄씩(상태 · 기간 · 분류 · 담당 · 함께하는 사람 · 예산 · 앞뒤 일 …)."""
    from . import settings as settings_service
    from .export import info_rows

    project = conn.execute("SELECT * FROM project WHERE id = ?", (project_id,)).fetchone()
    if project is None:
        return ""
    tags = [row["name"] for row in conn.execute(
        "SELECT t.name FROM project_tag pt JOIN tag t ON t.id = pt.tag_id WHERE pt.project_id = ? ORDER BY t.name", (project_id,))]
    return "\n".join(f"{label}: {' '.join(value.split())}" for label, value in info_rows(conn, project, tags, settings_service.type_labels())
                     if label not in _INFO_SKIP)


def build(conn: sqlite3.Connection, report_id: int, past: int = PAST_DEFAULT) -> str:
    """정리 문서 하나를 AI 에게 넘길 글 한 덩이로 만든다.

    본문은 **마크다운 그대로** 넣는다. 평문으로 눌러 담으면 표와 목록의 구조가
    사라지는데, AI 는 마크다운을 그대로 읽는다. 잃을 것만 있고 얻을 것이 없다.
    """
    from . import settings as settings_service

    row = conn.execute(
        "SELECT r.*, p.title AS project_title, p.body AS overview FROM report r"
        " JOIN project p ON p.id = r.project_id WHERE r.id = ?",
        (report_id,),
    ).fetchone()
    if row is None:
        raise KeyError(report_id)

    facts = [
        f"일: {row['project_title']} ({row['project_id']})",
        f"정리일: {row['report_date']}",
    ]
    if row["covers_from"]:
        facts.append(f"포함 기간: {row['covers_from']} ~ {row['covers_to']}")
    if row["audience"]:
        facts.append(f"받는 사람: {row['audience']}")
    # 가정용 TODO 16 — 담당 · 예산과 쓴 돈(있으면). 프롬프트의 [돈] · [함께한 사람] 이 이 줄을 본다
    owners = [r["name"] for r in conn.execute(
        "SELECT name FROM project_owner WHERE project_id = ? ORDER BY position, name", (row["project_id"],))]
    if owners:
        facts.append(f"담당: {', '.join(owners)}")
    money = conn.execute("SELECT effect_expected, effect_verified, no_effect FROM project WHERE id = ?",
                         (row["project_id"],)).fetchone()
    if money and not money["no_effect"] and (money["effect_expected"] or money["effect_verified"] is not None):
        parts_money = []
        if money["effect_expected"]:
            parts_money.append(f"예산 {money['effect_expected']:g}만원")
        if money["effect_verified"] is not None:
            parts_money.append(f"지금까지 쓴 돈 {money['effect_verified']:g}만원")
        if money["effect_expected"] and money["effect_verified"] is not None:
            parts_money.append(f"예산의 {round(money['effect_verified'] / money['effect_expected'] * 100)}%")
        facts.append("돈: " + " · ".join(parts_money))

    body = (row["body"] or "").strip()
    info, overview = project_info(conn, row["project_id"]), overview_text(row["overview"])
    parts = [
        settings_service.ai_prompt_prefix(),
        CONTEXT_RULE,
        "\n".join(facts),
        f"{INFO_SEPARATOR}\n{info}" if info else "",
        f"{OVERVIEW_SEPARATOR}\n{overview}" if overview else "",
        f"{SEPARATOR}\n{body}" if body else f"{SEPARATOR}\n(진행 내용이 비어 있습니다)",
        _past_reports(conn, row, past),   # 가정용 TODO 30 (기업용 462) — 지난 확정 정리
        settings_service.ai_prompt_suffix(),
    ]
    return "\n\n".join(part for part in (p.strip() for p in parts) if part) + "\n"


def _past_reports(conn: sqlite3.Connection, row, past: int) -> str:
    """가정용 TODO 30 (기업용 462) — 같은 일의 지난 **확정** 정리, 이 보고일 이전(같은 날이면 먼저 만든 것)부터 최근 순으로 `past` 건."""
    if past <= 0:
        return ""
    rows = conn.execute(
        "SELECT report_date, audience, body, feedback, feedback_done FROM report"
        " WHERE project_id = ? AND id <> ? AND frozen_at IS NOT NULL"
        "   AND (report_date < ? OR (report_date = ? AND id < ?))"
        " ORDER BY report_date DESC, id DESC LIMIT ?",
        (row["project_id"], row["id"], row["report_date"], row["report_date"], row["id"], min(past, PAST_MAX)),
    ).fetchall()
    if not rows:
        return ""
    blocks = []
    for item in rows:
        head = f"### {item['report_date']}" + (f" · {item['audience']}" if item["audience"] else "")
        text = (item["body"] or "").strip() or "(본문 없음)"
        feedback = ""
        if item["feedback"] and str(item["feedback"]).strip():
            feedback = f"\n받은 부탁: {str(item['feedback']).strip()}" + (" (답함)" if item["feedback_done"] else " (아직 답하지 않음)")
        blocks.append(f"{head}\n{text}{feedback}")
    return f"{PAST_SEPARATOR}\n\n" + "\n\n".join(blocks)


__all__ = ["build", "DEFAULT_PREFIX", "DEFAULT_SUFFIX", "PAST_DEFAULT", "SEPARATOR"]
