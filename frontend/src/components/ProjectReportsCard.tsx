import { useEffect } from "react";
import TitleIcon from "./TitleIcon";
import { History } from "lucide-react";
import { api } from "../api";
import { filesBase, renderMarkdown } from "../markdown";
import { projectLink } from "../nav";
import { hasDraft } from "../unsaved";
import { PencilBadge } from "../presence";
import { usePhone } from "../phone";
import { formatDate, formatDateTime, todayIso } from "../util";
import { REPORT_DRAFT_DAYS, addDays, reportDateProblem } from "../inputRules";
import { ReportEditorLoader } from "./ProjectDetailParts";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 일 화면의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectReportsCard({ v }: { v: DetailView }) {
  const {
    meta, project, reports, openReport, setOpenReport, draftDate, setDraftDate, setReportError, creatingDraft, setCreatingDraft, reportGuard, registerReportGuard, switchReport, load, editingNow,
  } = v;
  // 가정용 TODO 78 — 휴대폰은 편집기가 정리 목록 아래에 열린다. 화면 밖이면 그리로 내려 준다(눌렀는데 아무 일도 없어 보이지 않게)
  const phone = usePhone();
  useEffect(() => {
    if (!phone || openReport === null) return;
    const timer = window.setTimeout(() => document.getElementById("detail-report-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }), 250);
    return () => window.clearTimeout(timer);
  }, [phone, openReport]);

  return (
    <>
      {/* 정리는 대표의 일 (TODO 233 ④) — 구성원이 담당 일을 고칠 때도 이 칸은 읽기 전용 그대로 */}
      <div className="card reports-card readonly-zone" id="detail-reports">
        <div className="card-head">
          <h2><TitleIcon icon={History} />
            <span className="nowrap">정리이력 {reports.length}건</span>
            {project.last_reported_at && (
              <span className="muted nowrap"> · 마지막 정리 {formatDate(project.last_reported_at)}</span>
            )}
          </h2>
          {/* 초안 만들기는 쓰기 — 읽기 전용 공유에서는 날짜 칸만 덩그러니 남지 않게 묶음째 숨긴다 (TODO 208) */}
          <div className="draft-controls" data-write>
            {/* 초안 날짜는 오늘 앞뒤 1년 (TODO 214 D5) — 달력이 먼저 흐리고, 손으로 친 값은 단추 옆에 이유 */}
            <input
              type="date"
              value={draftDate}
              min={addDays(todayIso(), -REPORT_DRAFT_DAYS)}
              max={addDays(todayIso(), REPORT_DRAFT_DAYS)}
              onChange={(event) => setDraftDate(event.target.value)}
              title="이 날짜로 정리 초안을 만듭니다. 만든 뒤에도 바꿀 수 있습니다."
              aria-invalid={reportDateProblem(draftDate) ? true : undefined}
            />
            {reportDateProblem(draftDate) && <span className="form-warn date-warn">{reportDateProblem(draftDate)}</span>}
            <button
              className="report"
              disabled={!draftDate || creatingDraft || Boolean(reportDateProblem(draftDate))}
              onClick={async () => {
                if (creatingDraft) return;
                // 열린 정리를 고치던 중이면 먼저 묻는다 (TODO 211 ④)
                if (reportGuard.current && !(await reportGuard.current())) return;
                setReportError(null);
                setCreatingDraft(true);
                try {
                  const draft = await api.createDraft(project.id, draftDate);
                  setOpenReport(draft.id);
                  load();
                } catch (err) {
                  setReportError((err as Error).message);
                } finally {
                  setCreatingDraft(false);
                }
              }}
            >
              {creatingDraft ? "만드는 중…" : "정리 초안 만들기"}
            </button>
          </div>
        </div>
        {reports.length === 0 ? (
          <p className="hint">아직 정리한 것이 없습니다. 마지막 정리 이후의 진행일지로 초안을 만들 수 있습니다.</p>
        ) : (
          <ul className="report-list">
            {reports.map((report) => (
              <li key={report.id} className={report.frozen ? "frozen" : "draft"}>
                {/* 다른 정리로 바꾸거나 닫을 때도 [닫기] 와 같이 묻는다 (TODO 211 ④) */}
                <button
                  className="report-open"
                  aria-expanded={report.id === openReport}
                  onClick={() => void switchReport(report.id === openReport ? null : report.id)}
                >
                  <span className="report-date" title={report.report_date}>{formatDate(report.report_date)}</span>
                  {/* 초안의 본문 · 확정 정리의 지시사항 — 둘 다 같은 열쇠에 남는다 (TODO 207) */}
                  {hasDraft(`report:${report.id}`) && <span className="draft-waiting">작성 중</span>}
                  <PencilBadge people={editingNow.get(`report:${report.id}`)} />
                  {report.audience ? (
                    <span className="report-audience" title={report.audience}>{report.audience}</span>
                  ) : (
                    <span className="report-audience missing">(받는 사람 미입력)</span>
                  )}
                  {report.frozen ? (
                    /* 확정 시각까지 적으면 줄이 길어지고, 정작 중요한 것은 '정리일'이다.
                       확정 시각은 마우스를 올리면 보인다. */
                    <span
                      className="report-done"
                      title={`확정 ${formatDateTime(report.frozen_at)}`}
                    >
                      정리 완료
                    </span>
                  ) : (
                    <span className="draft-tag">작성 중</span>
                  )}
                  <span className="muted">진행일지 {report.entry_count}건</span>
                </button>
                {/* 확정된 정리는 여기서도 못 지운다 — 편집기와 말이 맞아야 한다 (TODO 61).
                    비활성 단추로 두면 "지울 수 있나?" 를 한 번 생각하게 하므로 아예 세우지
                    않는다 (TODO 103-F). 지우려면 [확정 해제] 를 먼저 누르게 한다. */}
                {!report.frozen && (
                <button
                  className="ghost small danger"
                  onClick={async () => {
                    if (!window.confirm(`${formatDate(report.report_date)} 정리를 삭제 보관함으로 옮길까요?`)) return;
                    try {
                      await api.deleteReport(report.id);
                      setOpenReport(null);
                      load(["reports", "entries"]);
                    } catch (err) {
                      setReportError((err as Error).message);
                    }
                  }}
                >
                  삭제
                </button>
                )}
                {/* 382 — 인쇄할 때만: 정리 본문 · 받은 지시를 펼쳐 찍는다(화면에서는 숨김 — 누르면 편집기로 연다) */}
                <div className="print-only report-print-body">
                  {report.body?.trim()
                    ? <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(report.body, filesBase(project.dir_name, report.doc_dir)) }} />
                    : <p className="muted">본문 없음</p>}
                  {report.feedback && <p className="report-print-feedback"><b>받은 부탁</b> {report.feedback}{report.feedback_done ? ` (답함 ${report.feedback_done})` : ""}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 가정용 TODO 78 — 휴대폰 [정리] 탭은 오른쪽 단에서 정리 카드만 남기고 숨긴다. 편집기도 이 id 로 함께 남긴다
          (전에는 이 상자에 id 가 없어 숨겨져, 휴대폰에서 정리 줄을 눌러도 아무 일도 없어 보였다) */}
      {openReport !== null && reports.some((report) => report.id === openReport) && (
        <div className="readonly-zone" id="detail-report-editor">
        <ReportEditorLoader
          reportId={openReport}
          dirName={project.dir_name}
          audiences={meta.audiences}
          docPath={`projects/${project.dir_name}/${
            reports.find((item) => item.id === openReport)?.rel_path ?? ""
          }`}
          onChanged={() => void load(["reports"])}
          onClose={() => setOpenReport(null)}
          registerCloseGuard={registerReportGuard}
          onDeleted={() => {
            setOpenReport(null);
            // 주소에 지운 정리가 남아 있으면 새로고침했을 때 없는 문서를 열려 한다.
            // projectLink 가 온 곳(back)은 그대로 두고 report 만 뗀다.
            window.history.replaceState(window.history.state, "", projectLink(project.id));
            load();
          }}
        />
        </div>
      )}


    </>
  );
}
