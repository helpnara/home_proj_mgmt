import { formatDate } from "../util";
import TitleIcon from "./TitleIcon";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { listLink, projectLink } from "../nav";
import type { Meta, MyWork, MyWorkProject } from "../types";
import StatusBadge from "./StatusBadge";
import { roleLabel } from "./ContributionsCard";
import { usePhone } from "../phone";
import { usePrinting } from "../usePrinting";

/**
 * 가정용 TODO 43 — 내 차례에 처음 세우는 줄 수. 홈 첫 화면이 길어지지 않게 급한 것부터 이만큼만 보이고
 * 나머지는 "나머지 N건 ▾" 로 그 자리에서 편다. 휴대폰은 화면이 짧아 3건.
 */
const LINES = { phone: 3, wide: 5 } as const;

/** 내 차례 한 줄 — 무엇 때문에(딱지) · 어느 일 · 한 마디 · 누를 곳 */
export interface Turn {
  key: string;
  /** memo 답할 메모 · ask 답하지 않은 부탁 · due 마감이 7일 안이거나 지난 내 일 · write 일지 쓸 때가 된 내 일 · retro 돌아보기를 적을 일 */
  kind: "look" | "memo" | "ask" | "due" | "write" | "retro";
  chip: string;
  tone: "" | "warn" | "danger";
  title: string;
  href: string;
  detail: string;
  act: string;
  actHref: string;
  /** 가족 카드에서 같은 줄을 빼는 데 쓴다 — due · write · retro 는 일 id, ask 는 정리 id */
  ref: string;
}

/** 마감이 이 날수 안이면 "내 차례" */
const DUE_DAYS = 7;

/**
 * 가정용 TODO 43 — **내 차례**: 내가 지금 손대야 하는 것만. 누가 기다리는 것(메모 · 부탁) → 날짜가 급한 것 → 일지 쓸 때 → 돌아보기 순.
 * 그냥 진행 중인 내 일은 여기 세우지 않는다(카드 아래 "내 진행 중인 일 N건 ▾"에 접어 둔다).
 */
export function turnsOf(work: MyWork): Turn[] {
  const out: Turn[] = [];
  // 가정용 TODO 109 — 받은 확인 부탁이 맨 먼저(누가 나를 짚어 기다린다)
  for (const item of work.asks_open ?? []) {
    out.push({
      key: `look-${item.entry_id}`, kind: "look", chip: "확인 부탁", tone: "warn",
      title: `${item.project_title} · ${item.entry_title}`, href: projectLink(item.project_id, { entry: item.entry_id }),
      detail: `${item.by} 님이 부탁${item.note ? ` “${item.note}”` : ""} · ${formatDate(item.at)}`, act: "보러 가기", actHref: projectLink(item.project_id, { entry: item.entry_id }), ref: String(item.entry_id),
    });
  }
  for (const item of work.memos_open ?? []) {
    out.push({
      key: `memo-${item.entry_id}-${item.index ?? 0}`, kind: "memo", chip: "답할 메모", tone: "",
      // 가정용 TODO 112 — 답이 없는 그 메모에 화면을 맞춘다
      title: `${item.project_title} · ${item.entry_title}`, href: projectLink(item.project_id, { entry: item.entry_id, memo: "open" }),
      detail: `${item.memo_by} “${item.memo}” · ${formatDate(item.memo_date)}`, act: "답글", actHref: projectLink(item.project_id, { entry: item.entry_id, memo: "open" }), ref: String(item.entry_id),
    });
  }
  for (const item of work.feedback_open?.items ?? []) {
    out.push({
      key: `ask-${item.id}`, kind: "ask", chip: "받은 부탁", tone: "",
      title: item.project_title, href: projectLink(item.project_id, { report: item.id }),
      detail: `${item.feedback} · ${formatDate(item.report_date)}`, act: "정리 열기", actHref: projectLink(item.project_id, { report: item.id }), ref: String(item.id),
    });
  }
  const due = work.projects.filter((item) => item.days_left !== null && item.days_left <= DUE_DAYS).sort((x, y) => (x.days_left ?? 0) - (y.days_left ?? 0));
  for (const item of due) {
    const days = item.days_left ?? 0;
    out.push({
      key: `due-${item.id}`, kind: "due", chip: days < 0 ? `마감 ${-days}일 지남` : days === 0 ? "오늘 마감" : `마감 D-${days}`, tone: days < 0 ? "danger" : "warn",
      title: item.title, href: projectLink(item.id),
      detail: item.stale ? `일지를 쓸 때가 됐어요 · ${lastEntryText(item)}` : lastEntryText(item),
      act: "일지 쓰기", actHref: projectLink(item.id, { draft: "entry-new" }), ref: item.id,
    });
  }
  for (const item of work.projects.filter((row) => row.stale && !due.includes(row))) {
    out.push({
      key: `write-${item.id}`, kind: "write", chip: "일지 쓸 때", tone: "warn",
      title: item.title, href: projectLink(item.id),
      detail: item.last_entry ? `마지막 일지가 ${item.days_since_entry}일 전입니다` : `시작한 지 ${item.days_since_entry}일, 아직 일지가 없습니다`,
      act: "일지 쓰기", actHref: projectLink(item.id, { draft: "entry-new" }), ref: item.id,
    });
  }
  for (const item of work.retro_due.slice(0, 5)) {
    out.push({
      key: `retro-${item.id}`, kind: "retro", chip: "돌아보기", tone: "",
      title: item.title, href: projectLink(item.id, { retro: "me" }),
      detail: `완료 ${formatDate(item.completed_at)} — 내가 한 일 · 결과를 적어 두면 좋습니다`, act: "적기", actHref: projectLink(item.id, { retro: "me" }), ref: item.id,
    });
  }
  return out;
}

function lastEntryText(item: MyWorkProject): string {
  return item.last_entry ? `마지막 일지 ${item.days_since_entry === 0 ? "오늘" : `${item.days_since_entry}일 전`}` : "일지 없음";
}

/**
 * 내 차례 (가정용 TODO 43 — 예전 "○○ 님의 할 일", TODO 242 C1 · C2 · C3).
 *
 * 홈은 **현황**을 보는 화면이라, 이 카드는 "내가 맡은 일 전부"가 아니라 **지금 내가 손댈 것**만 세운다(`turnsOf`).
 * 예전에는 내 진행 중인 일을 다 늘어놓아 옆의 가족 카드(다가오는 일 · 돌아보지 못한 일)와 같은 일이 두 번 나왔다.
 *
 * * 급한 것부터 5건(휴대폰 3건), 나머지는 그 자리에서 편다. 줄마다 누를 곳은 하나([답글] · [일지 쓰기] · …).
 * * 내 진행 중인 일 전체는 "내 진행 중인 일 N건 ▾"에 접어 둔다 — 줄마다 [일지 쓰기].
 * * 대표의 인정 한 줄 — 이 사람과 대표에게만 보인다. 2주 안의 것은 "새" 딱지.
 * * 순위 · 다른 구성원과의 비교는 만들지 않는다(242 지키는 선).
 */
export default function MyWorkCard({ meta, work, error, embedded, extra, extraCount = 0 }: {
  meta: Meta; work: MyWork | null; error?: string | null;
  /** 가정용 TODO 108 — 홈의 "살펴볼 것" 카드 안에 한 묶음으로 선다(카드 테두리 · 큰 제목 없이) */
  embedded?: boolean;
  /** 내 차례 줄 아래에 세울 내 것(내 남은 할 일 · 저장 안 한 글)과 그 건수 */
  extra?: ReactNode; extraCount?: number;
}) {
  const [all, setAll] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const phone = usePhone();
  const printing = usePrinting();

  const shell = embedded ? "my-work embedded" : "card my-work";
  if (error) return <div className={shell}><p className="error">{error}</p></div>;
  if (!work) return <div className={shell}><p className="muted loading-line" role="status">불러오는 중…</p></div>;

  const dueText = (days: number | null) =>
    days === null ? null : days < 0 ? `마감 ${-days}일 지남` : days === 0 ? "오늘 마감" : `D-${days}`;
  const turns = turnsOf(work);
  const limit = phone ? LINES.phone : LINES.wide;
  const shown = all || printing ? turns : turns.slice(0, limit);
  const rest = turns.length - limit;
  const showList = listOpen || printing;

  return (
    <div className={shell} data-my-work>
      {embedded ? (
        <h3 className="care-title" data-testid="my-turn-title">내 차례<span className="hint"> · {work.name} 님이 챙길 것 {turns.length + extraCount}건</span></h3>
      ) : (
        <h2><TitleIcon icon={ListChecks} />
          내 차례
          <span className="hint"> · {work.name} 님이 챙길 것 {turns.length}건</span>
        </h2>
      )}

      {work.praises.length > 0 && (
        <div className="my-praise">
          <p className="hint">
            <b>대표가 남긴 한 줄</b> — 나와 대표에게만 보입니다.
          </p>
          <ul>
            {work.praises.map((item) => (
              <li key={`${item.project_id}-${item.praise_at}`}>
                {item.new && <span className="tag new-tag">새</span>}
                <span className="praise-text">“{item.praise}”</span>
                <a href={projectLink(item.project_id)} className="muted">{item.title}</a>
                {item.praise_at && <span className="muted"> · {formatDate(item.praise_at)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {turns.length === 0 ? (
        extraCount === 0 && !extra ? <p className="muted my-turn-empty" data-testid="my-turn-empty">지금 내 차례인 것이 없습니다 — 수고하셨어요.</p> : null
      ) : (
        <ul className="my-projects my-turns" data-testid="my-turns">
          {shown.map((item) => (
            <li key={item.key} className={`my-project my-turn${item.tone ? ` ${item.tone}` : ""}`} data-kind={item.kind}>
              <span className="my-project-head">
                <span className={`tag turn-chip${item.tone ? ` ${item.tone}` : ""}`}>{item.chip}</span>
                <a href={item.href} className="my-project-title">{item.title}</a>
              </span>
              <span className="my-project-meta"><span className="muted">{item.detail}</span></span>
              <a className="button-link ghost small my-project-write" href={item.actHref}>{item.act}</a>
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && !printing && (
        <button type="button" className="linkish home-more my-projects-more" data-testid="my-turns-more" aria-expanded={all} onClick={() => setAll((on) => !on)}>
          {all ? "접기 ▴" : `나머지 ${rest}건 ▾`}
        </button>
      )}

      {extra}

      {/* 최근 마친 내 일 (TODO 244 A4) — 끝난 지 30일 안. 할 것이 아니라 한 줄로만 */}
      {(work.recent_done?.length ?? 0) > 0 && (
        <p className="hint my-done-line" data-testid="my-recent-done">
          <b>최근 마친 일 {work.recent_done!.length}건</b> — 수고하셨습니다.{" "}
          {work.recent_done!.slice(0, 3).map((item, index) => (
            <span key={item.id}>{index > 0 && " · "}<a href={projectLink(item.id)}>{item.title}</a></span>
          ))}
          {work.recent_done!.length > 3 && " …"}
        </p>
      )}

      {/* 내 진행 중인 일 전체 — 접어 둔다. 줄마다 [일지 쓰기] 로 새 일지 편집기가 열린 채 간다 */}
      <p className="my-work-links">
        {work.projects.length > 0 ? (
          <button type="button" className="linkish home-more" data-testid="my-projects-toggle" aria-expanded={showList} onClick={() => setListOpen((on) => !on)}>
            내 진행 중인 일 {work.projects.length}건 {showList ? "▴" : "▾"}
          </button>
        ) : <span className="muted">지금 맡은 진행 중인 일이 없습니다.</span>}
        <a href={listLink({ owner: work.name, year: "all" })}>내 우리집일 →</a>
      </p>
      {showList && work.projects.length > 0 && (
        <>
          <p className="hint my-work-lead">
            진행중인데 일지가 {work.stale_days}일 넘게 없으면 내 차례에 올립니다.
            {/* 337 — 대표가 정리 초안을 쓰기 전에 일지를 채울 수 있게 */}
            {work.next_report_date && (
              <> 다음 정리 <b data-testid="my-next-report">{nextReportText(work.next_report_date)}</b> — 그 전에 일지를 남겨 주세요.</>
            )}
          </p>
          <ul className="my-projects" data-testid="my-projects">
            {work.projects.map((item) => (
              <li key={item.id} className={item.stale ? "my-project stale" : "my-project"} data-project={item.id}>
                <span className="my-project-head">
                  <StatusBadge status={item.status} meta={meta} />
                  <a href={projectLink(item.id)} className="my-project-title">{item.title}</a>
                  {item.role && <span className="muted my-project-role">{roleLabel(item.role)}</span>}
                </span>
                {dueText(item.days_left) ? (
                  <span className={item.days_left !== null && item.days_left < 0 ? "due due-danger" : item.days_left !== null && item.days_left <= 7 ? "due due-warn" : "due"}>
                    {dueText(item.days_left)}
                  </span>
                ) : <span className="due" aria-hidden="true" />}
                <span className="my-project-meta">
                  {item.stale ? (
                    <span className="my-stale-note">
                      일지를 쓸 때가 됐어요 ·{" "}
                      {item.last_entry ? `마지막 일지 ${item.days_since_entry}일 전` : `시작한 지 ${item.days_since_entry}일, 아직 일지 없음`}
                    </span>
                  ) : (
                    <span className="muted my-last-entry">{lastEntryText(item)}</span>
                  )}
                  {reportStateText(item.report) && (
                    <span className="muted my-report-state" data-testid="my-report-state">{reportStateText(item.report)}</span>
                  )}
                  {(item.open_tasks ?? 0) > 0 && (
                    <a className="muted my-open-tasks" href={projectLink(item.id)} title="일지 · 개요에 체크하지 않은 할 일 — 일의 머리의 [남은 할 일]에서 봅니다">
                      남은 할 일 {item.open_tasks}
                    </a>
                  )}
                </span>
                <a className="button-link ghost small my-project-write" href={projectLink(item.id, { draft: "entry-new" })}>
                  일지 쓰기
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 337 — "12월 1일(화)" · 오늘이면 "오늘" */
function nextReportText(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  const today = new Date();
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const text = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;   // 가정용 TODO 55 — 요일은 한 칸 띄운다(일지의 날짜와 같은 꼴)
  return same ? `오늘 ${text}` : text;
}

/** 337 — 일 줄의 정리 상태 한 마디 */
function reportStateText(report: MyWorkProject["report"]): string {
  if (report === null) return "정리 불필요";
  if (!report) return "";
  const after = report.unreported_entries > 0 ? ` · 정리 뒤 일지 ${report.unreported_entries}건` : " · 정리 뒤 일지 없음";
  if (report.never_reported) return `아직 정리 안 함${after}`;
  // 가정용 TODO 43 — 정리 날짜가 오늘 · 다가오는 정리일이면(정리 예정일 자로 미리 쓴 정리) "-1일 전"이 아니라 이번 정리에 넣었다고 적는다
  if (report.days_since_report !== null && report.days_since_report <= 0) return `이번 정리에 넣음${after}`;
  return `마지막 정리 ${report.days_since_report ?? "?"}일 전${after}`;
}
