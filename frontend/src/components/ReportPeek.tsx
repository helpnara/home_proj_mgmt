import { useState, type ReactNode } from "react";
import { api } from "../api";
import { filesBase, renderMarkdown } from "../markdown";
import type { Report } from "../types";

/**
 * 보고 하나를 줄로 보이고, 누르면 그 자리에서 펼쳐 읽는다 (TODO 462).
 *
 * 쓰는 곳 둘 — 보고이력 목록(펼치면 본문 · 받은 지시 + [과제로 가기] · [닫기])과 과제 상세의 보고 초안 아래
 * "지난 확정 보고"(쓰면서 지난 보고를 바로 읽는다). 여럿을 함께 펼쳐 견줄 수 있어 줄마다 [닫기]가 있다.
 *
 * 본문은 `report.body` 가 있으면 그것을, 없으면 펼칠 때 한 번 받아 온다(보고이력 목록은 요약만 온다).
 */
export default function ReportPeek({ reportId, report, summary, goHref, defaultOpen = false, className = "", rowClassName = "" }: {
  reportId: number;
  /** 본문까지 이미 받은 보고(과제 상세) — 없으면 펼칠 때 받는다 */
  report?: Report;
  /** 접힌 줄에 보일 것 */
  summary: ReactNode;
  /** [과제로 가기] — 없으면 단추를 세우지 않는다 */
  goHref?: string;
  defaultOpen?: boolean;
  className?: string;
  rowClassName?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState<Report | null>(report ?? null);
  const [error, setError] = useState<string | null>(null);
  const data = report ?? loaded;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !data) {
      api.getReport(reportId).then(setLoaded).catch((err: Error) => setError(err.message));
    }
  };

  return (
    <div className={`report-peek${open ? " open" : ""}${className ? ` ${className}` : ""}`} data-testid="report-peek">
      <button type="button" className={`report-peek-row${rowClassName ? ` ${rowClassName}` : ""}`} aria-expanded={open} onClick={toggle}>
        {summary}
        <span className="report-peek-caret" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="report-peek-body">
          {error ? (
            <p className="form-error">{error}</p>
          ) : !data ? (
            <p className="muted loading-line" role="status">불러오는 중…</p>
          ) : (
            <>
              {data.body?.trim()
                ? <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(data.body, filesBase(data.project_dir ?? undefined, data.doc_dir)) }} />
                : <p className="muted">본문 없음</p>}
              {data.feedback && (
                <p className="report-peek-feedback"><b>받은 부탁</b> {data.feedback}{data.feedback_done ? ` (답함 ${data.feedback_done})` : ""}</p>
              )}
            </>
          )}
          <div className="report-peek-actions">
            {goHref && <a className="button-like ghost history-go" href={goHref}>과제로 가기 →</a>}
            <button type="button" className="ghost" onClick={() => setOpen(false)}>닫기</button>
          </div>
        </div>
      )}
    </div>
  );
}
