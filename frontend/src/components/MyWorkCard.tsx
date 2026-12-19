import TitleIcon from "./TitleIcon";
import { ListChecks } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { listLink, projectLink } from "../nav";
import type { Meta, MyWork, MyWorkProject } from "../types";
import StatusBadge from "./StatusBadge";
import { roleLabel } from "./ContributionsCard";
import { usePhone } from "../phone";
import { usePrinting } from "../usePrinting";

/**
 * 가정용 TODO 43 — 처음에 세우는 줄 수. 홈 첫 화면이 길어지지 않게 급한 것(일지 쓸 때가 된 일 → 마감이 가까운 일 순, 서버가 그 순서로 준다)부터
 * 이만큼만 보이고 나머지는 "나머지 N건 ▾" 로 그 자리에서 편다. 휴대폰은 한 줄이 더 높아 3건, 혼자 넓게 서는 두 단 배치는 6건(3 + 3).
 */
const LINES = { phone: 3, half: 5, wide: 6 } as const;

/**
 * 구성원의 내 할 일 (TODO 242 C1 · C2 · C3) — 구성원 PC 의 홈 [할 일] 자리. 대표 PC 는 지금처럼 가족 중심(242-3).
 *
 * * 내 진행 중인 일 — 일지가 필요한 것 먼저, 그다음 마감이 가까운 것. 줄마다 [일지 쓰기] 로 새 일지 편집기가 열린 채 간다.
 * * **일지 쓸 때가 됐어요** — 진행중 · 검토중인데 마지막 일지가 2주를 넘었으면 흐린 안내(빨간 경고가 아니다).
 * * 대표의 인정 한 줄 — 이 사람과 대표에게만 보인다. 2주 안의 것은 "새" 딱지.
 * * 순위 · 다른 구성원과의 비교는 만들지 않는다(242 지키는 선).
 */
export default function MyWorkCard({ meta, solo = false }: { meta: Meta; /** 옆에 다른 카드 없이 혼자 한 줄을 다 쓴다(구성원의 홈) — 넓으면 안에서 두 단으로 나눈다 */ solo?: boolean }) {
  const [work, setWork] = useState<MyWork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const phone = usePhone();
  const printing = usePrinting();
  useEffect(() => {
    api.myWork().then(setWork).catch((err: Error) => setError(err.message));
  }, []);

  if (error) return <div className="card my-work"><p className="error">{error}</p></div>;
  if (!work) return <div className="card my-work"><p className="muted loading-line" role="status">불러오는 중…</p></div>;

  const stale = work.projects.filter((item) => item.stale).length;
  const dueText = (days: number | null) =>
    days === null ? null : days < 0 ? `마감 ${-days}일 지남` : days === 0 ? "오늘 마감" : `D-${days}`;
  // 가정용 TODO 43 — 옆 단(답할 메모 · 부탁 · 마친 일 · 돌아보기)이 있으면 일 목록과 나란히, 없으면 일 목록을 두 단으로
  const hasSide =
    (work.memos_open?.length ?? 0) > 0 || (work.feedback_open?.total ?? 0) > 0 || (work.recent_done?.length ?? 0) > 0 || work.retro_due.length > 0;
  const limit = phone ? LINES.phone : solo && !hasSide ? LINES.wide : LINES.half;
  const shown = all || printing ? work.projects : work.projects.slice(0, limit);
  const rest = work.projects.length - limit;
  const lastEntryText = (item: MyWorkProject) =>
    item.last_entry ? `마지막 일지 ${item.days_since_entry === 0 ? "오늘" : `${item.days_since_entry}일 전`}` : "일지 없음";

  return (
    <div className={["card my-work", solo ? "solo" : "", hasSide ? "has-side" : ""].filter(Boolean).join(" ")} data-my-work>
      <h2><TitleIcon icon={ListChecks} />
        {work.name} 님의 할 일
        {stale > 0 && <span className="hint"> · 일지를 쓸 때가 된 일 {stale}건</span>}
      </h2>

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
                {item.praise_at && <span className="muted"> · {item.praise_at}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="my-work-body">
      <div className="my-work-main">
      {/* 가정용 TODO 43 — 날마다 보는 줄이라 한 줄로. 풀이는 올리면 뜬다 */}
      <p className="hint my-work-lead" title={`지금 담당인 끝나지 않은 일입니다. 진행중인데 일지가 ${work.stale_days}일 넘게 없으면 “일지를 쓸 때가 됐어요”로 알려 드립니다.`}>
        <b>내 진행 중인 일 {work.projects.length}건</b>
        {/* 337 — 대표가 정리 초안을 쓰기 전에 일지를 채울 수 있게 */}
        {work.next_report_date && (
          <> · 다음 정리 <b data-testid="my-next-report">{nextReportText(work.next_report_date)}</b> — 그 전에 일지를 남겨 주세요.</>
        )}
      </p>
      {work.projects.length === 0 ? (
        <p className="muted">지금 맡은 진행 중인 일이 없습니다.</p>
      ) : (
        <ul className="my-projects" data-testid="my-projects">
          {shown.map((item) => (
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
      )}
      {rest > 0 && !printing && (
        <button type="button" className="linkish home-more my-projects-more" data-testid="my-projects-more" aria-expanded={all} onClick={() => setAll((on) => !on)}>
          {all ? "접기 ▴" : `나머지 ${rest}건 ▾`}
        </button>
      )}
      </div>

      {hasSide && (
      <div className="my-work-side">
      {/* 370 · 가정용 TODO 38 — 내가 담당인 일의 일지 · 내가 쓴 일지에 달린 메모 가운데 답이 없는 것. 메모마다 [답글]로 답하면 내려간다 */}
      {(work.memos_open?.length ?? 0) > 0 && (
        <>
          <p className="hint">
            <b>답할 메모 {work.memos_open!.length}건</b> — 가족이 내 일 · 내가 쓴 일지에 남긴 메모입니다. 그 메모의 <b>[답글]</b>로 답해 주세요.
          </p>
          <ul className="home-stale my-memos" data-testid="my-memos">
            {work.memos_open!.map((item) => (
              <li key={`${item.entry_id}-${item.index ?? 0}`}>
                <span className="due">{item.memo_date}</span>
                <a href={projectLink(item.project_id, { entry: item.entry_id })}>{item.project_title} · {item.entry_title}</a>
                <span className="muted feedback-text">{item.memo_by} “{item.memo}”</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {/* 334 — 내 일에 받은 지시 중 아직 답하지 않은 것 */}
      {(work.feedback_open?.total ?? 0) > 0 && (
        <>
          <p className="hint">
            <b>답하지 않은 부탁 {work.feedback_open!.total}건</b> — 내 일 정리에 받은 부탁 · 질문입니다. 다음 일지 · 정리에 반영해 주세요.
          </p>
          <ul className="home-stale my-feedback" data-testid="my-feedback">
            {work.feedback_open!.items.map((item) => (
              <li key={item.id}>
                <span className="due">{item.report_date}</span>
                <a href={projectLink(item.project_id, { report: item.id })}>{item.project_title}</a>
                <span className="muted feedback-text">{item.feedback}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* 최근 마친 내 일 (TODO 244 A4) — 끝난 지 30일 안 */}
      {(work.recent_done?.length ?? 0) > 0 && (
        <>
          <p className="hint">
            <b>최근 마친 일 {work.recent_done!.length}건</b> — 수고하셨습니다. 일의 [담당과 역할]에 마친 일 요약이 있습니다.
          </p>
          <ul className="home-stale my-recent-done">
            {work.recent_done!.map((item) => (
              <li key={item.id}>
                <span className="due">완료 {item.completed_at}</span>
                <a href={projectLink(item.id)}>{item.title}</a>
              </li>
            ))}
          </ul>
        </>
      )}
      {work.retro_due.length > 0 && (
        <>
          <p className="hint">
            <b>돌아보기를 적을 일 {work.retro_due.length}건</b> — 끝난 내 일(1년 안) 가운데 돌아보기(내가 한 일 · 결과)가 빈 것.
          </p>
          <ul className="home-stale home-retro">
            {work.retro_due.slice(0, 5).map((item) => (
              <li key={item.id}>
                <span className="due">완료 {item.completed_at}</span>
                <a href={projectLink(item.id, { retro: "me" })}>{item.title}</a>
              </li>
            ))}
          </ul>
        </>
      )}

      </div>
      )}
      </div>

      <p className="my-work-links">
        <a href={listLink({ owner: work.name, year: "all" })}>내 우리집일 →</a>
      </p>
    </div>
  );
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 337 — "12월 1일(화)" · 오늘이면 "오늘" */
function nextReportText(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  const today = new Date();
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const text = `${d.getMonth() + 1}월 ${d.getDate()}일(${WEEKDAYS[d.getDay()]})`;
  return same ? `오늘 ${text}` : text;
}

/** 337 — 일 줄의 정리 상태 한 마디 */
function reportStateText(report: MyWorkProject["report"]): string {
  if (report === null) return "정리 불필요";
  if (!report) return "";
  const after = report.unreported_entries > 0 ? ` · 정리 뒤 일지 ${report.unreported_entries}건` : " · 정리 뒤 일지 없음";
  if (report.never_reported) return `아직 정리 안 함${after}`;
  return `마지막 정리 ${report.days_since_report ?? "?"}일 전${after}`;
}
