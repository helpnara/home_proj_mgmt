import TitleIcon from "./TitleIcon";
import CardIntro from "./CardIntro";
import { CalendarDays } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { MonthGrid as GridData } from "../types";
import { projectLink } from "../nav";
import { isMine, MineTag, mineClass } from "../mine";
import TotalRow from "./TotalRow";
import { useLatest, formatDate } from "../util";
import { storageGet, storageSet } from "../storage";

/**
 * 일 × 월 정리 표 (TODO 77).
 *
 * 처음에는 홈에 있었는데 **정리 이력 화면으로 옮겼다** (TODO 79).
 * 줄이 일 수만큼 늘어나므로, 가족이 크면 홈의 "한눈에" 성격과 어긋난다 —
 * 50명 가족이면 일이 수백 건이다. 여기서는 이 표가 주인공이라 길어도 괜찮다.
 *
 * 연도는 **위쪽 기간 조건에서 받아 온다.** 화면 하나에 연도 고르는 곳이 둘이면
 * 어느 쪽이 이기는지 매번 헷갈린다.
 */
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
// 326 — 한 칸에 **모두** 세운다. 예전에는 두 건까지만 세우고 +N 으로 접었는데, +N 은 아래 정리 이력 목록의 기간만
// 그 달로 바꿔(다른 일 정리까지 섞여) 눌러도 그 일의 나머지가 그 자리에 보이지 않았다. 한 일을 한 달에
// 세 번 넘게 정리하는 일은 드물어, 그 줄만 조금 높아지는 편이 낫다.
const OPEN_KEY = "md-mgmt:month-grid";
const ONLY_KEY = "md-mgmt:month-grid-only-reported";   // 316

interface Props {
  year: string;
  /** 위쪽 기간 조건. 여기 든 정리는 표에서 **붉게** 세운다 (TODO 93). */
  from?: string;
  to?: string;
  /** 452 — 위쪽 조건(피보고자 · 회의체 · 검색어 · 기간 …)에 맞는 보고 번호. 있으면 기간 대신 이것으로 붉게 세운다 */
  marks?: Set<number> | null;
  /** 머리 · 설명에 쓰는 말 — "기간에 든 보고" · "조건에 맞는 보고" */
  markLabel?: string;
  /** 454 — 팀원 PC 의 [내 일만]: 내 일(담당 · 참여) 줄만 */
  mineOnly?: boolean;
}

export default function MonthGrid({ year, from = "", to = "", marks = null, markLabel = "기간에 든 정리", mineOnly = false }: Props) {
  const [grid, setGrid] = useState<GridData | null>(null);
  const [gridOpen, setGridOpen] = useState(() => storageGet(OPEN_KEY) !== "off");
  // 316 — 기본은 그 해 정리가 있는 일만(일이 많으면 600줄이 넘었다). 정리 없는 일의 수는 머리에 남긴다
  const [onlyReported, setOnlyReported] = useState(() => storageGet(ONLY_KEY) !== "off");
  useEffect(() => { storageSet(ONLY_KEY, onlyReported ? "on" : "off"); }, [onlyReported]);
  const scroller = useRef<HTMLDivElement>(null);
  // 못 불러오면 조용히 사라지지 않고 한 줄 + [다시 시도] (TODO 209 ③)
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // 사생활 보호 모드 등 — 접힘 상태를 기억 못 할 뿐이다 (storage.ts, TODO 212)
    storageSet(OPEN_KEY, gridOpen ? "on" : "off");
  }, [gridOpen]);

  // 연도를 빨리 바꾸면 앞 요청이 늦게 올 수 있다 — 마지막 것만 (TODO 210 ①)
  const latest = useLatest();
  const load = useCallback(() => {
    const mine = latest();
    api
      .monthGrid(year)
      .then((next) => {
        if (!mine()) return;
        setGrid(next);
        setError(null);
      })
      .catch((err: Error) => {
        if (!mine()) return;
        setGrid(null);
        setError(err.message);
      });
  }, [year, latest]);

  useEffect(load, [load]);

  /**
   * 표시한 칸이 화면 밖에 있으면 가로로 밀어 준다 (TODO 93).
   *
   * 열두 달이 좁은 화면(1366×768, 125%)에는 다 안 들어간다. 9월 것을 붉게 칠해 놓아도
   * 그 열이 오른쪽 밖이면 여전히 찾아야 한다. **세로는 건드리지 않는다** —
   * 화면을 옮기면 맨 위에서 시작한다는 규칙과 부딪친다.
   */
  useEffect(() => {
    const box = scroller.current;
    if (!box || (!from && !to && !marks)) return;
    const cell = box.querySelector(".month-cell.marked");
    if (!cell) return;
    const target = cell.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (target.left >= view.left && target.right <= view.right) return;
    box.scrollLeft += target.left - view.left - (view.width - target.width) / 2;
  }, [from, to, marks, grid, gridOpen]);

  /**
   * 위쪽 기간 조건에 든 정리인가 (TODO 93).
   *
   * 기간을 안 걸었으면 아무것도 표시하지 않는다 — 온통 붉으면 표시가 아니다.
   * 한쪽만 걸어도 (그날 이후 / 그날까지) 그대로 통한다.
   */
  function inRange(date: string): boolean {
    if (!from && !to) return false;
    return (!from || date >= from) && (!to || date <= to);
  }
  type GridReport = GridData["reports"][number];
  /** 붉게 세울 보고인가 — 조건 번호가 왔으면 그것(목록과 같은 조건, 452), 아니면 기간(93) */
  const isHit = (report: GridReport): boolean => (marks ? marks.has(report.id) : inRange(report.date));
  const marking = Boolean(marks) || Boolean(from || to);

  /** 기간에 든 것을 앞으로. 나머지 순서는 그대로 둔다 (날짜순). */
  if (error)
    return (
      <p className="inline-load-error month-grid-error" role="alert">
        월별 정리 표를 불러오지 못했습니다 — {error}{" "}
        <button className="ghost small" onClick={load}>
          다시 시도
        </button>
      </p>
    );
  if (!grid || grid.projects.length === 0) return null;

  // 일 → 달 → 그 달의 정리들. 열두 칸으로 나누는 일은 화면 몫이다 (서버는 목록만 준다).
  type Report = GridData["reports"][number];
  type Months = Map<number, Report[]>;
  const noReports: Months = new Map();
  const byProject = new Map<string, Months>();
  const monthTotals: Record<number, number> = {};
  let marked = 0;
  for (const report of grid.reports) {
    const month = Number(report.date.slice(5, 7));
    monthTotals[month] = (monthTotals[month] ?? 0) + 1;
    if (isHit(report)) marked += 1;
    if (!byProject.has(report.project_id)) byProject.set(report.project_id, new Map());
    const months = byProject.get(report.project_id)!;
    months.set(month, [...(months.get(month) ?? []), report]);
  }

  const quietCount = grid.projects.filter((project) => !byProject.has(project.id)).length;
  const shownProjects = (onlyReported ? grid.projects.filter((project) => byProject.has(project.id)) : grid.projects)
    .filter((project) => !mineOnly || isMine(project.id));

  return (
    <div className="card month-card wide">
        <div className="card-head">
          <h2><TitleIcon icon={CalendarDays} />
            일마다 정리 — {year}년
            <span className="hint"> · 확정된 정리 {grid.reports.length}건</span>
            {marking && (
              <span className="month-marked-count" data-testid="month-marked-count">
                {markLabel} {marked}건
              </span>
            )}
            {marks && marks.size > marked && (
              <span className="hint" data-testid="month-marked-outside"> · 이 표 밖 {marks.size - marked}건(다른 해 · 작성 중)</span>
            )}
          </h2>
          <span className="month-grid-tools">
            <label className="check-label" title="끄면 그 해에 걸친 일을 모두 — 정리가 한 번도 없는 일도 줄로 섭니다">
              <input type="checkbox" checked={onlyReported} onChange={(e) => setOnlyReported(e.target.checked)} data-testid="month-only-reported" />
              보고 있는 일만
            </label>
            {onlyReported && quietCount > 0 && <span className="hint" data-testid="month-quiet-count">· 정리 없는 일 {quietCount}건 숨김</span>}
            <button className="ghost small" onClick={() => setGridOpen((prev) => !prev)}>
              {gridOpen ? "접기" : "펼치기"}
            </button>
          </span>
        </div>
        {gridOpen && (
          <>
            <div className="table-scroll" ref={scroller}>
              <table className="grid month-grid">
                <thead>
                  <tr>
                    <th className="month-name">일</th>
                    {MONTHS.map((month) => (
                      <th key={month}>{month}월</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownProjects.length === 0 && (
                    <tr>
                      <td colSpan={13} className="empty">{year}년에 확정한 정리가 아직 없습니다 — [보고 있는 일만]을 끄면 그 해의 일을 모두 봅니다.</td>
                    </tr>
                  )}
                  {shownProjects.map((project) => {
                    const mine = byProject.get(project.id) ?? noReports;
                    return (
                      <tr key={project.id} className={[mine.size ? "" : "quiet-row", mineClass(project.id)].filter(Boolean).join(" ") || undefined}>
                        <td className="month-name">
                          {/* 번호는 제목 **위** — 우리집일·주간 정리와 같은 순서 (TODO 147) */}
                          <span className="project-id">{project.id}</span>
                          <a href={projectLink(project.id)} title={project.title}>
                            {project.title}
                          </a>
                          <MineTag id={project.id} />
                        </td>
                        {MONTHS.map((month) => {
                          // 326 — 모두 날짜 순으로(접지 않으므로 기간에 든 것을 앞으로 당길 까닭이 없다)
                          const cell = [...(mine.get(month) ?? [])].sort((a, b) => a.date.localeCompare(b.date));
                          const hitCount = cell.filter(isHit).length;
                          return (
                            <td
                              key={month}
                              className={
                                (cell.length ? "month-cell" : "month-cell zero") +
                                (hitCount ? " marked" : "")
                              }
                            >
                              {cell.map((report) => {
                                const hit = isHit(report);
                                return (
                                  <a
                                    key={report.id}
                                    className={hit ? "month-hit marked" : "month-hit"}
                                    href={projectLink(project.id, { report: report.id })}
                                    title={`${formatDate(report.date)}${report.audience ? ` · ${report.audience}` : ""} — 그때 정리한 내용 열기${hit ? " (지금 거른 조건에 맞는 정리입니다)" : ""}`}
                                  >
                                    <span className="month-date">
                                      {/* 색만으로 알리지 않는다 — 흑백으로 뽑아도 표가 남는다 */}
                                      {hit && <span className="month-flag" aria-hidden="true">●</span>}
                                      {/* 가정용 TODO 55 — 달은 열이 말한다: 칸에는 "5일"만(전에는 "12-05") */}
                                      {Number(report.date.slice(8, 10))}일
                                    </span>
                                    {report.audience && (
                                      <span className="month-audience">{report.audience}</span>
                                    )}
                                  </a>
                                );
                              })}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
                {/* 달마다 정리 수 — 전에는 머리에 작게 붙어 있던 것을 다른 표처럼 맨 아래 합계 줄로 (TODO 157) */}
                <TotalRow
                  label={`합계 (정리 ${grid.reports.length}건)`}
                  labelClass="month-name"
                  cells={MONTHS.map((month) => (monthTotals[month] ? `${monthTotals[month]}건` : null))}
                />
              </table>
            </div>
            {/* 가정용 TODO 35 U5 — 네 줄 설명을 한 줄 + [설명 ▾] 로 */}
            <CardIntro id="month-grid">
              <b>확정된 정리만</b> 셉니다 — 초안은 아직 정리한 것이 아닙니다. <span className="screen-only">칸을 누르면 그 일의
              그 정리가 열립니다. </span>줄은 <b>{year}년 번호의 일</b>과 <b>{year}년에 정리가 있었던 일</b>을
              합친 것이라, 지난해 번호 일이라도 그해 정리했다면 함께 섭니다.
              한 줄이 통째로 비어 있으면 <b>그해 한 번도 정리하지 않은 일</b>입니다.
              {marking && (
                <>
                  {" "}위에서 거른 <b>{markLabel}</b>는 <span className="month-legend">●&nbsp;붉게</span>{" "}
                  칠했습니다 — 나머지 파란 칸은 같은 해의 다른 정리입니다.
                </>
              )}
              {grid.skipped > 0 && (
                <>
                  {" "}<b>별도 정리 불필요</b>로 표시한 일 {grid.skipped}건은 이 표에서 빠져 있습니다 —
                  빈 줄로 세우면 손 놓은 일처럼 읽히기 때문입니다.
                </>
              )}
            </CardIntro>
          </>
        )}
    </div>
  );
}
