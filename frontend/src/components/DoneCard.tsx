import type { DoneSummary } from "../types";
import { effectNumber } from "../util";

/** 마친 과제 띠 (TODO 244 A4) — 완료된 과제의 [담당과 역할] 위. 방금 완료로 바꿨으면 "수고하셨습니다" 로 강조.
 *  가정용 TODO 2 — 연말 카드(YearCard.tsx)를 빼면서 이 조각만 옮겨 왔다. */
export function DoneCard({ summary, fresh }: { summary: DoneSummary; fresh: boolean }) {
  const parts = [
    summary.months ? `${summary.months}개월` : null,
    `일지 ${summary.entries}건`,
    summary.reports ? `보고 ${summary.reports}번` : null,
    `담당 ${summary.people}명`,
    summary.milestones ? `중간 성과 ${summary.milestones}건` : null,
    summary.effect_verified ? `실증 효과 ${effectNumber(summary.effect_verified)}억원/년` : null,
  ].filter(Boolean);
  return (
    <div className={fresh ? "done-card fresh" : "done-card"} data-done-card>
      <div className="done-card-head">
        <b>{fresh ? "과제를 마쳤습니다 — 수고하셨습니다" : "마친 과제"}</b>
        <span className="muted">
          {summary.start ?? "?"} ~ {summary.end ?? "?"}
        </span>
      </div>
      <div className="done-card-stats">{parts.join(" · ")}</div>
      {summary.outcome && <div className="done-card-outcome">{summary.outcome}</div>}
    </div>
  );
}
