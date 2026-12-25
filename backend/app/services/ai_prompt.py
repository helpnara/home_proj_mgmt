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
# 가정용 TODO 91 — 결과를 정리 본문에 **그대로 붙여 넣는다**: 진행일지 묶음 전체가 한 건, 다섯 줄 안팎, 배경 → 목적 → 내용 → 진행 → 계획.
# (전에는 한 일마다 제목을 두고 서른 줄까지 써서 붙여 넣은 뒤 다시 줄여야 했다)
DEFAULT_PREFIX = """너는 우리 집 살림과 일정을 오래 챙겨 온 꼼꼼한 가족 살림꾼이다.
아래 [진행 내용]은 한 가지 일에 대해 가족이 여러 날에 걸쳐 적은 진행일지 묶음이다.
가족회의에서 함께 볼 수 있게 묶음 전체를 **한 건으로 합쳐 다섯 줄 안팎**으로 요약해라.

[쓰는 꼴 — 이 순서 그대로]
```markdown
- **배경** : 왜 하게 된 일인지
- **목적** : 무엇이 되면 끝인지
- **내용** : 무엇을 하는 일인지
- **진행** : 이번 기간에 한 일과 나온 결과
- **계획** : 다음에 할 일(언제, 누가)
```

[지킬 것]
1. 한 건으로 합친다 — 날짜별 · 일지별 · 작업별로 나누지 않는다. 비슷한 일은 묶고, 작은 일은 뺀다.
2. 항목마다 한 줄, 한 문장으로 쓴다. 꼭 필요할 때만 두 문장. 제목(#) · 하위 항목 · 표는 쓰지 않는다.
3. **목적**은 배경만으로 알기 어려울 때만 쓰고, 필요 없으면 줄째 뺀다. 나머지 넷은 순서대로 쓴다.
4. 한 일보다 결과를 먼저 쓴다. 예) 업체에 전화함(X) → 업체 세 곳 견적 받음, 최저 240만원(O)
5. 원문에 없는 금액 · 날짜 · 결과 · 진행률을 지어내지 않는다. 계획이 적혀 있지 않으면 "미정" 으로 쓴다.
6. 쓴 돈이 있으면 **진행** 줄에 함께 쓴다. 예) 예산 100만원 중 40만원 씀
7. 밀리거나 막힌 일, 가족이 함께 정할 일이 있으면 **계획** 줄에 함께 쓴다.
8. 어린 가족 · 어르신도 알아듣게 쉬운 말로 쓴다.

[내는 꼴]
- 결과는 마크다운(md)으로, 위와 같은 ```markdown 코드 블록 **하나에만** 담아 바로 복사할 수 있게 한다.
- 인사말 · 설명 · 덧붙이는 말은 쓰지 않는다."""

# 뒤에 붙는 글은 기본값을 두지 않는다. 필요한 사람만 채운다.
DEFAULT_SUFFIX = ""

SEPARATOR = "--- 진행 내용 ---"
# 가정용 TODO 30 (기업용 462) — 이 일의 지난 확정 정리(최근 것부터). 흐름 · 말투를 잇고, 같은 말을 되풀이하지 않고, 받은 부탁에 답하게
PAST_SEPARATOR = "--- 지난 정리(최근 것부터) — 흐름을 잇고 같은 말을 되풀이하지 말 것, 받은 부탁이 있으면 진행 · 계획에서 답할 것. 지난 정리의 꼴 · 길이는 따르지 말 것 ---"
PAST_DEFAULT = 3
# 가정용 TODO 82 (기업용 527) — 진행 내용만으로는 왜 하는 일인지 · 언제까지인지 알 수 없다. 일의 정보와 개요를 **참고**로 함께 넣는다
INFO_SEPARATOR = "--- 일의 정보(참고) ---"
OVERVIEW_SEPARATOR = "--- 일의 개요(참고) ---"
CONTEXT_RULE = ("[일의 정보]와 [일의 개요]는 왜 하는 일인지 · 전체 흐름을 이해하기 위한 참고입니다. 배경 · 목적은 여기서 가져와도 되지만 요약은 [진행 내용]을 중심으로 쓰고, "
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
