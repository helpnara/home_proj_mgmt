import { api } from "../api";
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
 * 과제 상세 (381 — 본체를 나눴다: 상태 · 동작은 `ProjectDetailState`, 화면은 머리 · 개요 · 정리 · 첨부 · 진행일지 조각).
 */
export default function ProjectDetail(props: Props) {
  const d = useProjectDetail(props);
  const { error, back, projectId, load, project } = d;
  if (error) {
    // 과제 번호를 일괄로 바꾸면 예전 주소(즐겨찾기·열어 둔 탭)가 없는 과제를 가리킨다.
    // 빈 오류만 띄우면 사용자는 자료가 사라진 줄 안다. 무슨 일이 있었는지 알려 준다.
    const missing = error.includes("찾을 수 없");
    return (
      <section className="project-detail">
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
        <div className={missing ? "card" : "card load-error"}>
          <h2>{missing ? "이 과제를 찾을 수 없습니다" : "과제를 불러오지 못했습니다"}</h2>
          <p className="hint">
            <code>{projectId}</code>
            {missing ? (
              <>
                {" "}번 과제가 없습니다. <b>과제 번호가 바뀌었거나</b> 삭제 보관함으로 옮겨졌을 수
                있습니다.
                <br />
                번호를 일괄로 바꾸면 예전 주소·즐겨찾기는 더 이상 맞지 않습니다.
                과제목록에서 이름으로 찾아 주세요.
                <br />
                탐색기·다른 편집기로 과제 파일을 고쳤다면 <b>파일을 읽지 못했을 수도</b> 있습니다 —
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
              과제목록으로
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
    <section className="project-detail">
      {/* 온 곳이 주소에 실려 있으면 그리로, 없으면 지금까지처럼 과제 목록으로. */}
      <a className="back" href={backTarget(back).href}>
        ← {backTarget(back).label}
      </a>

      <ProjectHeaderCards v={v} />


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
