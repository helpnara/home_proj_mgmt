import { useEffect, useLayoutEffect, useState } from "react";
import { api } from "../api";
import { usePhone } from "../phone";
import { DETAIL_SECTION_EVENT, KeepPlace } from "./ProjectDetailParts";
import ViewTabs from "./ViewTabs";
import { backTarget } from "../nav";
import { attempt } from "../notify";

import { deriveView, useProjectDetail } from "./ProjectDetailState";
import type { Props } from "./ProjectDetailState";
import ProjectHeaderCards from "./ProjectHeaderCards";
import ProjectOverviewCard from "./ProjectOverviewCard";
import ProjectReportsCard from "./ProjectReportsCard";
import ProjectFilesCard from "./ProjectFilesCard";
import ProjectTimeline from "./ProjectTimeline";

/**
 * 일 화면 (381 — 본체를 나눴다: 상태 · 동작은 `ProjectDetailState`, 화면은 머리 · 개요 · 정리 · 첨부 · 진행일지 조각).
 */
type DetailTab = "entries" | "overview" | "people" | "files" | "reports";
/** 구역 id → 탭 (머리의 숫자 · 남은 할 일 · 요약 한 줄이 `jumpTo` 로 보낸다) */
const TAB_OF: Record<string, DetailTab> = {
  "detail-entries": "entries", "detail-overview": "overview", "detail-people": "people", "detail-files": "files", "detail-reports": "reports",
};

export default function ProjectDetail(props: Props) {
  const d = useProjectDetail(props);
  const { error, back, projectId, load, project } = d;
  // 가정용 TODO 47 — 휴대폰의 일 화면은 요약 카드 + 탭. 처음에는 진행일지(가장 자주 보는 것), 나머지는 탭 한 번.
  // 넓은 화면에는 탭 줄을 그리지 않고 CSS 도 손대지 않는다(두 단 그대로)
  const phone = usePhone();
  const [tab, setTab] = useState<DetailTab>("entries");
  // 다른 일로 가면 처음 탭으로 — 받은 주소가 가리키는 곳이 있으면 그리로
  useLayoutEffect(() => {
    const what = props.changed?.what ?? "";
    setTab(props.openReportId != null ? "reports"
      : props.openDraft === "overview" ? "overview"
      : props.changed && !props.changed.entry ? (what.startsWith("역할") || what.startsWith("돌아보기") ? "people" : what.startsWith("첨부") ? "files" : "overview")
      : "entries");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  // 화면 안에서 열리는 것을 따라간다 — 정리를 열면 [정리], 돌아보기 양식이 열리면 [담당], 개요를 고치면 [개요], 일지를 쓰면 [진행일지]
  useLayoutEffect(() => { if (d.openReport !== null) setTab("reports"); }, [d.openReport]);
  useLayoutEffect(() => { if (d.retroFor) setTab("people"); }, [d.retroFor]);
  useLayoutEffect(() => { if (d.editingOverview) setTab("overview"); }, [d.editingOverview]);
  useLayoutEffect(() => { if (d.creatingEntry || d.editingEntryId !== null) setTab("entries"); }, [d.creatingEntry, d.editingEntryId]);
  useLayoutEffect(() => { if (props.openEntryId != null) setTab("entries"); }, [props.openEntryId]);
  useEffect(() => {
    const onSection = (event: Event) => {
      const next = TAB_OF[(event as CustomEvent<string>).detail];
      if (next) setTab(next);
    };
    window.addEventListener(DETAIL_SECTION_EVENT, onSection);
    return () => window.removeEventListener(DETAIL_SECTION_EVENT, onSection);
  }, []);
  if (error) {
    // 일 번호를 일괄로 바꾸면 예전 주소(즐겨찾기·열어 둔 탭)가 없는 일을 가리킨다.
    // 빈 오류만 띄우면 사용자는 자료가 사라진 줄 안다. 무슨 일이 있었는지 알려 준다.
    const missing = error.includes("찾을 수 없");
    return (
      <section className="project-detail">
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
        <div className={missing ? "card" : "card load-error"}>
          <h2>{missing ? "이 일을 찾을 수 없습니다" : "일을 불러오지 못했습니다"}</h2>
          <p className="hint">
            <code>{projectId}</code>
            {missing ? (
              <>
                {" "}번 일이 없습니다. <b>일 번호가 바뀌었거나</b> 삭제 보관함으로 옮겨졌을 수
                있습니다.
                <br />
                번호를 일괄로 바꾸면 예전 주소·즐겨찾기는 더 이상 맞지 않습니다.
                우리집일에서 이름으로 찾아 주세요.
                <br />
                탐색기·다른 편집기로 일 파일을 고쳤다면 <b>파일을 읽지 못했을 수도</b> 있습니다 —
                [다시 읽기] 를 누르면 무엇이 문제인지 알려 줍니다.
              </>
            ) : (
              <> — {error}</>
            )}
          </p>
          <div className="form-actions">
            {!missing && (
              <button className="ghost" onClick={() => void load()}>
                다시 시도
              </button>
            )}
            {missing && (
              <button data-write
                className="ghost"
                onClick={async () => {
                  if (await attempt(() => api.reindex())) load();
                }}
              >
                다시 읽기
              </button>
            )}
            <a className="button-like primary-link" href="#/projects">
              우리집일로
            </a>
          </div>
        </div>
      </section>
    );
  }
  if (!project) return <div className="app-loading">불러오는 중…</div>;
  const v = deriveView(d, project);
  const { editingSide } = v;
  return (
    <section className="project-detail" data-tab={phone ? tab : undefined}>
      {/* 온 곳이 주소에 실려 있으면 그리로, 없으면 지금까지처럼 우리집일로. */}
      <a className="back" href={backTarget(back).href}>
        ← {backTarget(back).label}
      </a>

      <ProjectHeaderCards v={v} />

      {phone && (
        <ViewTabs
          label="일의 구역"
          className="detail-tabs"
          value={tab}
          onChange={(key) => setTab(key as DetailTab)}
          tabs={[
            { key: "entries", label: <>진행일지 <span className="tab-count">{project.entry_count}</span></> },
            { key: "overview", label: "개요" },
            { key: "people", label: <>담당 <span className="tab-count">{(project.contributions ?? []).length || project.owners.length}</span></> },
            { key: "files", label: <>첨부 <span className="tab-count">{project.attachment_count ?? 0}</span></> },
            { key: "reports", label: <>정리 <span className="tab-count">{project.report_count ?? 0}</span></> },
          ]}
        />
      )}

      <KeepPlace v={v} />
      <div className={`detail-columns${editingSide ? ` editing editing-${editingSide}` : ""}`}>
      <div className="detail-left">
      <ProjectOverviewCard v={v} />
      {/* 가정용 TODO 14 (기업용 420) — 첨부 자료는 담당과 역할 바로 아래(개요의 [📎 파일 첨부]와 같은 단) */}
      <ProjectFilesCard v={v} />
      </div>
      {/* 가정용 TODO 14 (기업용 419) — 정리이력을 오른쪽 진행일지 위로: 왼쪽만 길게 쌓이고 오른쪽 아래가 크게 비던 것 */}
      <div className="detail-right">
      <ProjectReportsCard v={v} />
      <ProjectTimeline v={v} />
      </div>
      </div>
    </section>
  );
}
