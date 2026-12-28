import { Fragment } from "react";
import { api } from "../api";
import { backTarget, listLink, projectLink, screenLink } from "../nav";
import { attempt, notifyError, notifyInfo } from "../notify";
import { MineTag } from "../mine";
import { formatBytes } from "../upload";
import { budgetPercent, budgetTone, EFFECT_UNIT, formatMoney, effectText, formatDate, taskDueLabel, periodText, sinceText, todayIso, formatDateTime } from "../util";
import ExportMenu from "./ExportMenu";
import { myName } from "./ContributionsCard";
import { DiffLines, diffCounts } from "./EditChanges";
import ProjectForm from "./ProjectForm";
import StatusBadge, { TypeBadge } from "./StatusBadge";
import { isLeader, leftLabel } from "../people";
import StageBand from "./StageBand";
import CarriedTasks from "./CarriedTasks";
import { FORM_SHOWN_WARNING, warningList } from "../inputRules";
import { YearFixNote } from "./ProjectYearFixNote";
import { jumpTo, stageYears } from "./ProjectDetailParts";
import ProjectFacts, { createdText } from "./ProjectFacts";
import TagLink from "./TagLink";
import PopMenu from "./PopMenu";
import { usePhone } from "../phone";
import { canEditProject, isFamily, isMember } from "../me";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 일 화면의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectHeaderCards({ v }: { v: DetailView }) {
  const {
    meta, onMetaChange, back, changed, project, change, changeOn, setChangeOn, showBefore, setShowBefore, memberEdit, editingProject, setEditingProject, setRetroFor, setJustCompleted, cloneDraft, setCloneDraft, switchReport, openTasks, showTasks, setShowTasks, onlyUnreported, setOnlyUnreported, load, due, sinceLastReport,
  } = v;

  const phone = usePhone();
  // 가정용 TODO 80 — 구성원(기업용 옛 팀원 포함)은 **맡은 일**의 완료 · 보류를 직접 정하지 않고 대표에게 요청한다
  const canRequest = (isFamily() || isMember()) && canEditProject(project.id) && !["done", "dropped"].includes(project.status);
  // 답을 기다리는 요청 — 진행일지의 (요청) · (상태) · (요청 답) 줄 가운데 가장 늦은 것이 요청이고, 상태가 아직 그대로면
  const pendingRequest = (() => {
    const lines = (v.entries ?? []).filter((entry) => /^\((요청|상태|요청 답)\)/.test(entry.title ?? ""));
    lines.sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id - b.id);
    const last = lines[lines.length - 1];
    if (!last || !last.title.startsWith("(요청) ")) return null;
    const kind = last.title.endsWith("완료 요청") ? "done" : last.title.endsWith("보류 요청") ? "on_hold" : "";
    return kind && kind !== project.status ? { kind, label: kind === "done" ? "완료 요청" : "보류 요청", date: last.date } : null;
  })();
  // 가정용 TODO 47 — 휴대폰의 요약 카드에 "왜 하나" 한두 줄(개요의 첫 글줄). 서식 그대로면(아직 작성 전) 세우지 않는다
  const excerpt = project.overview_blank ? "" : overviewExcerpt(project.body);
  const cloneStart = async () => {
    if (cloneDraft) {
      setCloneDraft(null);
      return;
    }
    // 실패는 알림으로 — 불러오기 오류(error)에 넣으면 화면 전체가 "일을 불러오지 못했습니다" 가 됐다 (TODO 209 ①)
    try {
      setCloneDraft(await api.cloneDraft(project.id));
    } catch (err) {
      notifyError((err as Error).message);
    }
  };
  const removeProject = async () => {
    if (!window.confirm("이 일을 삭제 보관함으로 옮길까요?\n\n설정 → [보관과 백업] → 삭제 보관함에서 되돌릴 수 있습니다.")) return;
    if (!(await attempt(() => api.archiveProject(project.id)))) return;
    // 보관한 일은 사라진다. 온 곳이 목록 성격이면 그리로 돌려보낸다.
    window.location.hash = backTarget(back).href;
  };

  return (
    <>
      <div className="card detail-header">
        <div className="detail-head">
          <div>
            <span className="project-id">{project.id}</span>
            <h1>
              {project.title} <StageBand stage={project.stage} /> <MineTag id={project.id} />
            </h1>
            <div className="meta-line">
              <StatusBadge status={project.status} meta={meta} />
              {pendingRequest && <span className="draft-tag request-pending-tag" data-testid="request-pending-tag" title={`${pendingRequest.date} — 대표 확인 기다림`}>{pendingRequest.label} 중</span>}
              {project.type && <TypeBadge type={project.type} meta={meta} />}
              {project.group && <span className="chip">{project.group}</span>}
              {/* 가정용 TODO 53 — 태그를 누르면 같은 태그의 일 · 일지를 찾는다 */}
              {project.tags.map((tag) => <TagLink key={tag} tag={tag} />)}
            </div>
            <div className="meta-line muted">
              <span>{periodText(project.start_date, project.due_date)}</span>
              {/* 346 — 마감을 미뤘으면 처음 마감일을 곁에 */}
              {project.due_date_original && project.due_date_original !== project.due_date && (
                <span title="처음 정한 마감일 — 마감을 바꾼 흔적은 진행일지에 남습니다">처음 마감 {formatDate(project.due_date_original)}</span>
              )}
              {project.completed_at && <span>완료 {formatDate(project.completed_at)}</span>}
              {due && <span className={`due due-${due.tone}`}>{due.text}</span>}
              {/* 347 — 보류 · 중단 사유와 재검토일 */}
              {(project.status === "on_hold" || project.status === "dropped") && project.hold_reason && (
                <span data-testid="hold-reason">{project.status === "on_hold" ? "보류" : "중단"} 사유: {project.hold_reason}</span>
              )}
              {project.status === "on_hold" && project.review_on && (
                <span className={project.review_on <= todayIso() ? "due due-warn" : undefined}>재검토 {formatDate(project.review_on)}</span>
              )}
              {project.owners.length > 0 && (
                <span>
                  담당{" "}
                  {project.owners.map((name, i) => (
                    <span key={name}>
                      {i > 0 && ", "}
                      {name}
                      {isLeader(meta, name) && <span className="tag leader-tag">대표</span>}
                      {/* 떠난 사람이면 딱지. 이름은 지우지 않는다 (TODO 122) */}
                      {leftLabel(meta, name) && (
                        <span className="tag left-tag">{leftLabel(meta, name)}</span>
                      )}
                    </span>
                  ))}
                </span>
              )}
              <span className="meta-updated">최근 업데이트 {formatDate(project.updated_at)}</span>
              {/* 가정용 TODO 53 — 누가 언제 만든 일인지. 저장만 되고 내보내기에서만 보이던 값 */}
              {createdText(project) && <span className="meta-updated meta-created" data-testid="project-created">{createdText(project)}</span>}
            </div>
            {/* 가정용 TODO 47 — 휴대폰: 개요의 첫 글줄 두 줄까지. 누르면 [개요] 탭 */}
            {phone && excerpt && (
              <button type="button" className="detail-excerpt" data-testid="detail-excerpt" onClick={() => jumpTo("detail-overview")} title="개요 보기">
                <span>{excerpt}</span>
              </button>
            )}
            {/* 가정용 TODO 19 — 필요 역량 한 줄은 뺐다(칸이 없으니 고칠 수도 없다) */}
            {/* 가정용 TODO 35 U3 — 분류 넷(성격 · 분류 · 하는 방법 · 돈 구분)과 지난 번 · 다음 번을 **한 줄 요약**으로.
                전에는 회색 덩이 넷이 상태 딱지 곁에 서고, 성격("반기별 반복")이 아래 줄에 한 번 더 나왔다.
                값을 누르면 같은 분류의 일만 걸러 본다 (TODO 136). */}
            <ProjectFacts project={project} meta={meta} />
            {/* 다년도 일의 줄기 (TODO 172) — 이어진 일을 단계별로. 한 단계에 여럿일 수 있다 */}
            {/* 함께하는 곳 (TODO 92). 누르면 그 곳·사람과 함께 하는 일만 걸러 본다 —
                "설비기술팀이랑 뭐뭐 하고 있더라" 가 실제로 자주 하는 물음이다. */}
            {(project.partners ?? []).length > 0 && (
              <div className="meta-line partner-line">
                <span className="muted">함께하는 사람</span>
                {project.partners.map((partner) => (
                  <span key={partner.team} className="partner-chip">
                    <a href={listLink({ partner: partner.team })}>{partner.team}</a>
                    {partner.people.length > 0 ? (
                      partner.people.map((name) => (
                        <a key={name} className="partner-person" href={listLink({ partner: name })}>
                          {name}
                        </a>
                      ))
                    ) : (
                      <span className="partner-person muted">담당자 미정</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="detail-actions">
            <ExportMenu projectId={project.id} />
            <button data-write data-owner-only className="ghost" onClick={() => setEditingProject((value) => !value)}>
              {editingProject ? "닫기" : "정보 수정"}
            </button>
            {/* 365 (D7) · 가정용 TODO 80 — 구성원은 맡은 일의 완료 · 보류를 대표에게 요청한다(진행일지 한 줄 + 대표 홈).
                단추 둘을 늘어놓지 않고 [상태 요청] 하나 — 휴대폰에서도 머리 단추가 한 줄에 선다 */}
            {canRequest && (
              <PopMenu label="상태 요청" title="대표에게 완료 · 보류를 요청합니다" buttonClass={pendingRequest ? "ghost on" : "ghost"} testid="status-request">
                {pendingRequest && (
                  <p className="pop-head" data-testid="status-request-pending">{pendingRequest.label}을 남겼습니다 — 대표 확인 기다림</p>
                )}
                {(["done", "on_hold"] as const).filter((kind) => kind !== project.status).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="pop-item"
                    data-testid={`request-${kind}`}
                    onClick={async () => {
                      const label = kind === "done" ? "완료" : "보류";
                      const note = window.prompt(`대표에게 ${label}를 요청합니다. 요청 사유를 한 줄 적어 주세요(진행일지에 남습니다).`, "");
                      if (note === null) return;
                      try {
                        await api.memberRequest(project.id, kind, note);
                        notifyInfo(`${label} 요청을 남겼습니다 — 대표 홈에 보입니다.`);
                        void load();
                      } catch (err) {
                        notifyError((err as Error).message);
                      }
                    }}
                  >
                    {kind === "done" ? "완료 요청" : "보류 요청"}
                  </button>
                ))}
              </PopMenu>
            )}
            {/* 끝난 일의 이어지는 일 (TODO 109). 개요·담당자·태그가 넘어오고 이력은 남지 않는다.
                누르면 **미리 채운 새 일 칸**만 연다 — [만들기] 를 눌러야 생긴다 (TODO 173).
                가정용 TODO 47 — 휴대폰은 덜 쓰는 둘(이 일로 새 일 · 삭제)을 [⋯] 에 넣어 단추 줄을 한 줄로 */}
            {phone ? (
              <PopMenu label="⋯" title="더 보기 — 이 일로 새 일 · 삭제" buttonClass="ghost detail-more" testid="detail-more">
                <button type="button" data-write data-owner-only className="pop-item" onClick={() => void cloneStart()}>
                  {cloneDraft ? "새 일 칸 닫기" : "이 일로 새 일"}
                </button>
                <button type="button" className="pop-item danger" data-owner-only data-lead-only onClick={() => void removeProject()}>
                  삭제
                </button>
              </PopMenu>
            ) : (
              <>
                <button data-write data-owner-only
                  className={cloneDraft ? "ghost on" : "ghost"}
                  title="이 일의 개요·담당자·태그를 가져와 새 일 칸을 엽니다. 진행일지·정리는 넘어오지 않습니다."
                  onClick={() => void cloneStart()}
                >
                  이 일로 새 일
                </button>
                <button
                  className="ghost danger"
                  data-owner-only
                  data-lead-only
                  title="일을 삭제 보관함으로 옮깁니다 — 대표 · 관리자만"
                  onClick={() => void removeProject()}
                >
                  {/* 이름은 **삭제** — 기록·접수·첨부의 삭제와 같은 말. 모두 보관함으로 옮길 뿐이다 (TODO 147) */}
                  삭제
                </button>
              </>
            )}
          </div>
        </div>

        {/* 다년도 일의 단계 흐름 (TODO 172 · 176). 한 줄 띠는 한 단계에 일이 여럿이면 꺾여 어느 일이 몇 단계인지
            흐려졌다 — 단계마다 칸 하나, 같은 단계의 일은 그 칸 안에 위아래로. 머리 아래 카드 폭 전체를 쓴다. */}
        {project.lineage?.stage != null && (
          <div className="stage-flow" aria-label="다년도 일의 단계">
            <div className="stage-flow-head">
              <b>다년도 일</b>
              <span className="muted">
                {project.lineage.stages.length}단계 중 <b className="stage-flow-now">{project.lineage.stage}단계</b>
              </span>
              <a className="lineage-roadmap" href={screenLink("roadmap", { focus: project.id })}>
                로드맵에서 보기 →
              </a>
            </div>
            <div className="stage-flow-columns">
              {project.lineage.stages.map((group, index) => (
                <Fragment key={group.stage}>
                  {index > 0 && (
                    <span className="stage-flow-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <div className={group.stage === project.lineage?.stage ? "stage-flow-col current" : "stage-flow-col"}>
                    <div className="stage-flow-name">
                      {group.stage}단계
                      <span className="muted">{stageYears(group.items)}</span>
                    </div>
                    {group.items.map((item) =>
                      item.missing ? (
                        <div key={item.id} className="stage-flow-item missing" title="삭제 보관함에 있거나 찾을 수 없는 일입니다">
                          <span className="project-id">{item.id}</span>
                          <span className="stage-flow-title">찾을 수 없음</span>
                        </div>
                      ) : (
                        <a
                          key={item.id}
                          className={item.here ? "stage-flow-item here" : "stage-flow-item"}
                          href={item.here ? undefined : projectLink(item.id)}
                          title={`${item.id} ${item.title ?? ""}${item.here ? " — 지금 보고 있는 일" : ""}`}
                          aria-current={item.here ? "page" : undefined}
                        >
                          <span className="stage-flow-top">
                            <span className="project-id">{item.id}</span>
                            {item.status && <StatusBadge status={item.status} meta={meta} />}
                          </span>
                          <span className="stage-flow-title">{item.title}</span>
                        </a>
                      ),
                    )}
                  </div>
                </Fragment>
              ))}
            </div>
          </div>
        )}

        {cloneDraft && (
          <div className="card clone-panel">
            <h2>새 일 — {project.id} 를 바탕으로</h2>
            <p className="hint">
              일 이름 · 담당자 · 함께하는 사람 · 태그 · 분류와 <b>개요</b>가 넘어오고, 이 일이 <b>앞선 일</b>로 이어집니다. 진행일지 ·
              정리 · 첨부 · 금액 · 기간은 넘어오지 않습니다. <b>[만들기]</b>를 눌러야 일이 생깁니다 — [취소]하면 아무것도
              남지 않습니다.
            </p>
            <ProjectForm
              meta={meta}
              onMetaChange={onMetaChange}
              initial={cloneDraft}
              submitLabel="만들기"
              onCancel={() => setCloneDraft(null)}
              onSubmit={async (payload) => {
                const created = await api.createProject({ ...payload, body: cloneDraft.body });
                setCloneDraft(null);
                onMetaChange();
                window.location.hash = projectLink(created.id);
              }}
            />
          </div>
        )}



        {/* 번호의 연도가 시작일과 어긋났으면 여기서 알린다 (TODO 95) — 번호를 옮기는 것은 대표 (233) */}
        {!memberEdit && <YearFixNote
          project={project}
          onMoved={(newId) => {
            // projectLink 가 지금 주소의 back 을 그대로 실어 준다 — 온 곳을 잃지 않는다.
            window.location.hash = projectLink(newId);
            onMetaChange();
          }}
        />}

        {/* 지난 정리에서 받고 아직 답하지 않은 지시 (TODO 107). 다음 초안이 이것을 맨 위에 문다. */}
        {(project.open_feedback?.length ?? 0) > 0 && (
          <div className="feedback-band" data-testid="open-feedback">
            <b>답하지 않은 부탁 {project.open_feedback!.length}건</b>
            <ul>
              {project.open_feedback!.map((item) => (
                <li key={item.id}>
                  <a
                    href={projectLink(project.id, { report: item.id })}
                    onClick={(event) => {
                      // 같은 주소면 hashchange 가 안 나 열리지 않는다 — 여기서 연다(편집 중이면 먼저 묻는다) (TODO 210 ⑥)
                      event.preventDefault();
                      void switchReport(item.id);
                    }}
                  >
                    {formatDate(item.report_date)}
                    {item.audience && ` · ${item.audience}`}
                  </a>
                  <span className="feedback-excerpt">{item.feedback}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 최근 진행일지의 계획 칸 — 다음 할 일 (TODO 112). 진행일지가 알려 주는 것을 위로 올린다. */}
        {project.next_plan && (() => {
          const plan = project.next_plan;
          const items = plan.text.split("\n");
          const link = { href: projectLink(project.id, { entry: plan.entry_id }), title: `${formatDate(plan.date)} 진행일지의 계획` };
          return (
            <div className="next-plan" data-testid="next-plan">
              <span className="muted">다음 할 일</span>{" "}
              {items.length === 1 && <a {...link}>{items[0]}</a>}
              <span className="muted"> · {formatDate(plan.date)}</span>
              {/* 가정용 TODO 84 — 여러 가지를 적었으면 하나에 한 줄(한 덩어리로 이어지지 않게) */}
              {items.length > 1 && <ul>{items.map((item, at) => <li key={at}><a {...link}>{item}</a></li>)}</ul>}
            </div>
          );
        })()}

        <dl className="summary-bar">
          {/* 345 — 일지 · 개요 속 남은 할 일. 누르면 줄마다 어디 있는지 펼친다 */}
          {openTasks.length > 0 && (
            <div>
              <dt>남은 할 일</dt>
              <dd>
                <button type="button" className={`linkish${showTasks ? " on" : ""}`} onClick={() => setShowTasks((v) => !v)}
                  aria-expanded={showTasks} data-testid="open-tasks-toggle">
                  {openTasks.length}건
                </button>
              </dd>
            </div>
          )}
          <div className="sb-tabbed">
            <dt>진행일지</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-entries")} title="진행일지로 내려가기">{project.entry_count}건</button></dd>
          </div>
          <div className={(project.unreported_entries ?? 0) > 0 ? undefined : "sb-tabbed"}>
            <dt>정리 전</dt>
            <dd className={(project.unreported_entries ?? 0) > 0 ? "accent" : undefined}>
              {(project.unreported_entries ?? 0) > 0 ? (
                <button
                  className={`linkish${onlyUnreported ? " on" : ""}`}
                  title={onlyUnreported ? "모든 기록 보기" : "아직 정리 전인 기록만 보기"}
                  onClick={() => setOnlyUnreported((value) => !value)}
                >
                  {project.unreported_entries}건
                </button>
              ) : (
                "0건"
              )}
            </dd>
          </div>
          <div className="sb-tabbed">
            <dt>정리이력</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-reports")} title="정리이력으로 내려가기">{project.report_count ?? 0}건</button></dd>
          </div>
          <div className="sb-tabbed">
            <dt>마지막 정리</dt>
            <dd>
              {project.last_reported_at ? (
                <>
                  {formatDate(project.last_reported_at)}
                  {sinceLastReport !== null && <span className="muted" title={`D+${sinceLastReport}`}> · {sinceText(sinceLastReport)}</span>}
                </>
              ) : (
                <span className="muted">없음</span>
              )}
            </dd>
          </div>
          <div className={project.effect_expected == null && project.effect_verified == null && !project.outcome ? "sb-tabbed" : undefined}>
            <dt>예산 <span className="muted">{EFFECT_UNIT}</span></dt>
            <dd>
              {(() => {
                const effect = effectText(project.effect_expected, project.effect_verified);
                // 비대상 일 — 금액이 있어도 합계에서 빠진다(흐리게) (TODO 214 D2). 진행 중인 일의 실증은 중간 결산으로 합계에 든다 (217)
                if (project.no_effect)
                  return (
                    <span className="effect-dim" title="예산 관리를 안 하는 일 — 적어 둔 금액은 합계에서 빠집니다">
                      {effect ? effect.text : "비대상"}
                      {effect && <span className="muted"> · 비대상, 합계에서 빠집니다</span>}
                    </span>
                  );
                if (!effect) return <span className="muted">미입력</span>;
                return (
                  <span className={effect.verified ? "accent" : undefined}>
                    {effect.text}
                    {!effect.verified && <span className="muted"> · 예산</span>}
                    {effect.verified && project.status !== "done" && (
                      <span className="muted" title="진행 중인 일에 지금까지 쓴 돈 — 홈 합계에 들어갑니다">
                        {" "}· 지금까지
                      </span>
                    )}
                    {(() => {
                      // 가정용 TODO 13 — 예산 대비 % · 일지 쓴 돈의 합인지
                      const percent = budgetPercent(project.effect_expected, project.effect_verified);
                      return (
                        <>
                          {percent != null && (
                            <span className={`budget-pct ${budgetTone(percent)}`} title="쓴 돈 ÷ 예산"> · 예산의 {percent}%</span>
                          )}
                          {/* 가정용 TODO 18 — 예산을 바꿨으면 처음 예산과 그 대비 % */}
                          {project.effect_expected_original != null && project.effect_expected_original !== project.effect_expected && (
                            <span className="muted" data-testid="first-budget" title="예산을 처음 바꿀 때 남겨 둔 값입니다">
                              {" "}· 처음 예산 {formatMoney(project.effect_expected_original)}
                              {(() => {
                                const first = budgetPercent(project.effect_expected_original, project.effect_verified);
                                return first == null ? null : <> (처음 예산의 {first}%)</>;
                              })()}
                            </span>
                          )}
                          {(project.spent_entries ?? 0) > 0 && (
                            <span className="muted" title="진행일지에 적은 쓴 돈을 합친 값입니다 — 일의 정보의 쓴 돈 칸 대신 씁니다">
                              {" "}· 일지 {project.spent_entries}건의 합
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </span>
                );
              })()}
              {/* 금액 아닌 성과 한 줄 (TODO 237 A4) */}
              {project.outcome && (
                <div className="outcome-line" title="그 밖의 결과 — 금액이 아닌 숫자">
                  <span className="muted">그 밖의 결과 · </span>
                  {project.outcome}
                </div>
              )}
            </dd>
          </div>
          <div className="sb-tabbed">
            <dt>첨부</dt>
            <dd>
              <button type="button" className="linkish" onClick={() => jumpTo("detail-files")} title="첨부 자료로 내려가기">{project.attachment_count ?? 0}건</button>
              <span className="muted"> · {formatBytes(project.attachment_bytes ?? 0)}</span>
            </dd>
          </div>
        </dl>
        {showTasks && openTasks.length > 0 && (
          <ul className="open-task-list" data-testid="open-task-list">
            {openTasks.map((task) => (
              <li key={`${task.entry_id ?? "o"}-${task.line}`}>
                {/* 가정용 TODO 107 — 글 속에 기한을 적어 둔 것은 적은 날 대신 기한을 */}
                {taskDueLabel(task)
                  ? <span className={taskDueLabel(task)!.tone ? `due due-${taskDueLabel(task)!.tone}` : "due"} title={task.date ? `적은 날 ${formatDate(task.date)}` : undefined}>{taskDueLabel(task)!.text}</span>
                  : <span className="muted">{task.date ? formatDate(task.date) : "개요"}</span>}{" "}
                {task.entry_id ? (
                  <a href={projectLink(project.id, { entry: String(task.entry_id) })} title={`${task.entry_title} — 그 일지로`}>☐ {task.text}</a>
                ) : (
                  <button type="button" className="linkish" onClick={() => jumpTo("detail-overview")}>☐ {task.text}</button>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* 389 — 끝난 앞 단계에서 넘어온 확인 사항(원본 줄 그대로) */}
        <CarriedTasks projectId={project.id} refreshKey={openTasks} />

        {editingProject && (
          <ProjectForm
            meta={meta}
            onMetaChange={onMetaChange}
            initial={project}
            submitLabel="저장"
            onCancel={() => setEditingProject(false)}
            onSubmit={async (payload) => {
              const saved = await api.updateProject(project.id, payload);
              // 완료로 **바뀌는** 순간 — 내가 담당이면 회고 양식을 연다 (TODO 237 A3). 비워 두고 닫아도 된다
              const opening = payload.status === "done" && project.status !== "done";
              if (opening) setJustCompleted(true);
              // 서버가 막지 않고 알린 것 — 폼이 저장 전에 이미 보인 것(같은 이름 · 예산 · 앞선 일 연도)은 빼고 (TODO 214)
              // 가정용 TODO 20 — 다음 번 일을 만든 것은 경고가 아니라 알림
              for (const warning of warningList(saved, FORM_SHOWN_WARNING))
                (/다음 번 일|지난 회차|12-31 로 적었습니다|연도 말을 빼고/.test(warning) ? notifyInfo : notifyError)(`저장했습니다 — ${warning}`);
              setEditingProject(false);
              // 325 — 완료로 **바뀌는** 순간 내 줄의 회고 양식을 연다(TODO 237 A3). 일을 다시 읽은 **뒤에** 연다 —
              // 먼저 열면 양식이 저장 전 일을 기준으로 잡아, 바로 써서 저장하면 내 저장에 내가 걸려 409 였다
              await load();
              const me = myName(meta);
              if (opening && me && saved.owners.includes(me)) setRetroFor(me);
              onMetaChange();
            }}
          />
        )}
      </div>

      {/* 305 — 홈 "구성원이 고친 것" 에서 왔다: 누가 · 언제 · 무엇, 바뀐 줄 수, [고치기 전 전체 보기] · [표시 끄기] */}
      {changed && changeOn && (
        <div className="card edit-band" role="status" data-testid="edit-band">
          <div className="edit-band-head">
            <span>
              <b>{changed.by}</b> · {formatDateTime(changed.to || changed.from)} 고침 — {changed.what}{changed.count > 1 ? ` ${changed.count}번` : ""}
              {change && <> · <b>{diffCounts(change)}</b></>}
              {change?.others.length ? <span className="muted"> · 그 뒤 {change.others.join(", ")} 도 고침</span> : null}
            </span>
            <span className="edit-band-actions">
              {change?.kind === "diff" && change.before !== undefined && (
                <button type="button" className="ghost small" aria-expanded={showBefore} onClick={() => setShowBefore((on) => !on)}>고치기 전 전체 보기</button>
              )}
              <button type="button" className="ghost small" onClick={() => setChangeOn(false)}>표시 끄기</button>
            </span>
          </div>
          {change === null ? <p className="muted">바뀐 곳을 찾는 중…</p>
            : change.kind === "none" ? <p className="muted">고치기 전 보관본이 없어(보관 기간이 지났거나 바뀐 글이 없음) 바뀐 줄은 표시하지 못합니다 — 그 자리만 강조합니다.</p>
            : change.kind === "gone" ? <p className="muted">그 글은 지금 없습니다(지워졌거나 옮겨짐).</p>
            : change.kind === "files" ? <p className="muted">첨부 파일 속은 비교하지 않습니다 — 아래 첨부 목록을 확인하세요.</p>
            : change.kind === "new" ? <p className="muted">새로 들어온 일지는 아래 진행일지에서 <b>새로 들어옴</b> 표시로 보입니다.</p>
            : changed.what.startsWith("역할") ? <DiffLines lines={change.lines} />   /* 역할 · 회고는 여기서 바로 */
            : <p className="muted">바뀐 줄은 아래 {changed.entry ? "그 진행일지" : "개요"}에 색으로 표시했습니다 — <span className="edit-diff-add">더한 줄</span> · <span className="edit-diff-new">고친 줄</span> · <span className="edit-diff-del">지운 줄</span>.</p>}
          {showBefore && change?.kind === "diff" && (
            <pre className="edit-before" data-testid="edit-before">{change.before || "(비어 있었음)"}</pre>
          )}
        </div>
      )}
    </>
  );
}

/** 가정용 TODO 47 — 개요(마크다운)의 첫 글줄. 제목 줄 · 빈 줄 · 주석은 건너뛰고, 줄 머리의 목록 표시와 굵게 표시는 걷어 낸다 */
function overviewExcerpt(body: string | null | undefined): string {
  const out: string[] = [];
  for (const raw of (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("|") || line.startsWith("```") || /^[-*_]{3,}$/.test(line)) continue;
    const text = line.replace(/^>\s?/, "").replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "").replace(/^\d+[.)]\s+/, "").replace(/[*_`]{1,3}/g, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
    if (!text) continue;
    out.push(text);
    if (out.join(" ").length > 120 || out.length >= 3) break;
  }
  return out.join(" · ");
}
