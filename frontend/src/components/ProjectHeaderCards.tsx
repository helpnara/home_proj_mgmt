import { Fragment } from "react";
import { api } from "../api";
import { backTarget, intakeBackLink, listLink, projectLink, screenLink } from "../nav";
import { attempt, notifyError, notifyInfo } from "../notify";
import { isReadonly } from "../readonly";
import { isMember } from "../me";
import { formatBytes } from "../upload";
import { EFFECT_UNIT, effectText, formatDate, periodText, sinceText, todayIso } from "../util";
import ExportMenu from "./ExportMenu";
import { myName } from "./ContributionsCard";
import { DiffLines, diffCounts } from "./EditChanges";
import { NeedSkillsLine } from "./TeamPlans";
import ProjectForm from "./ProjectForm";
import StatusBadge, { TypeBadge } from "./StatusBadge";
import { isLeader, leftLabel } from "../people";
import StageBand from "./StageBand";
import CarriedTasks from "./CarriedTasks";
import { FORM_SHOWN_WARNING, warningList } from "../inputRules";
import { YearFixNote } from "./ProjectYearFixNote";
import { jumpTo, stageYears } from "./ProjectDetailParts";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 과제 상세의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectHeaderCards({ v }: { v: DetailView }) {
  const {
    meta, onMetaChange, back, changed, project, change, changeOn, setChangeOn, showBefore, setShowBefore, memberEdit, editingProject, setEditingProject, setRetroFor, setJustCompleted, overviewRef, confirmingArchive, setConfirmingArchive, demotePlan, setDemotePlan, demoting, setDemoting, cloneDraft, setCloneDraft, switchReport, openTasks, showTasks, setShowTasks, onlyUnreported, setOnlyUnreported, load, due, sinceLastReport,
  } = v;

  return (
    <>
      <div className="card detail-header">
        <div className="detail-head">
          <div>
            <span className="project-id">{project.id}</span>
            <h1>
              {project.title} <StageBand stage={project.stage} />
            </h1>
            <div className="meta-line">
              <StatusBadge status={project.status} meta={meta} />
              {project.type && <TypeBadge type={project.type} meta={meta} />}
              {/* 과제 분류 넷 (TODO 136). 누르면 같은 분류의 과제만 걸러 본다. */}
              {meta.classifications.map((info) => {
                const value = project[info.key];
                return value ? (
                  <a key={info.key} className="chip class-chip" href={listLink({ [info.key]: value, year: "all" })}
                     title={`${info.label} — 같은 ${info.label}의 과제 보기`}>
                    <span className="class-chip-label">{info.label}</span> {value}
                  </a>
                ) : null;
              })}
              {project.group && <span className="chip">{project.group}</span>}
              {project.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
            <div className="meta-line muted">
              <span>{periodText(project.start_date, project.due_date)}</span>
              {/* 346 — 마감을 미뤘으면 처음 마감일을 곁에 */}
              {project.due_date_original && project.due_date_original !== project.due_date && (
                <span title="처음 정한 마감일 — 마감을 바꾼 흔적은 진행일지에 남습니다">처음 마감 {project.due_date_original}</span>
              )}
              {project.completed_at && <span>완료 {project.completed_at}</span>}
              {due && <span className={`due due-${due.tone}`}>{due.text}</span>}
              {/* 347 — 보류 · 중단 사유와 재검토일 */}
              {(project.status === "on_hold" || project.status === "dropped") && project.hold_reason && (
                <span data-testid="hold-reason">{project.status === "on_hold" ? "보류" : "중단"} 사유: {project.hold_reason}</span>
              )}
              {project.status === "on_hold" && project.review_on && (
                <span className={project.review_on <= todayIso() ? "due due-warn" : undefined}>재검토 {project.review_on}</span>
              )}
              {project.owners.length > 0 && (
                <span>
                  담당{" "}
                  {project.owners.map((name, i) => (
                    <span key={name}>
                      {i > 0 && ", "}
                      {name}
                      {isLeader(meta, name) && <span className="tag leader-tag">팀장</span>}
                      {/* 떠난 사람이면 딱지. 이름은 지우지 않는다 (TODO 122) */}
                      {leftLabel(meta, name) && (
                        <span className="tag left-tag">{leftLabel(meta, name)}</span>
                      )}
                    </span>
                  ))}
                </span>
              )}
              <span>최근 업데이트 {formatDate(project.updated_at)}</span>
            </div>
            {/* 292 D — 필요 역량 · [후보 보기](팀장 화면만) */}
            <NeedSkillsLine skills={project.need_skills ?? []} owners={project.owners} canSee={!isReadonly() && !isMember()} />
            {/* 이 과제가 온 접수 · 이 과제에 병합된 접수 (TODO 136) — 양쪽 링크의 과제 쪽 끝 */}
            {(project.intakes ?? []).length > 0 && (
              <div className="meta-line intake-line">
                <span className="muted">접수</span>
                {(project.intakes ?? []).map((item) => (
                  <a key={item.id} className="intake-link" href={intakeBackLink(item.id)}>
                    {item.relation === "started" ? "← " : "⇠ "}
                    <span className="intake-link-id">{item.id}</span> {item.title}
                    <span className="muted"> · {item.relation === "started" ? "여기서 승격" : "병합됨"}</span>
                    {item.precheck_score != null && <span className="muted"> · 사전점검 {item.precheck_score}점</span>}
                  </a>
                ))}
              </div>
            )}
            {/* 다년도 과제의 줄기 (TODO 172) — 이어진 과제를 단계별로. 한 단계에 여럿일 수 있다 */}
            {/* 유관부서 (TODO 92). 누르면 그 팀·사람과 함께 하는 과제만 걸러 본다 —
                "설비기술팀이랑 뭐뭐 하고 있더라" 가 실제로 자주 하는 물음이다. */}
            {(project.partners ?? []).length > 0 && (
              <div className="meta-line partner-line">
                <span className="muted">유관부서</span>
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
            {/* 365 (D7) — 팀원은 상태를 바꾸지 못한다. 대신 팀장에게 완료 · 보류를 요청한다(진행일지 한 줄 + 팀장 홈) */}
            {memberEdit && !["done", "dropped"].includes(project.status) && (
              <>
                {(["done", "on_hold"] as const).filter((kind) => kind !== project.status).map((kind) => (
                  <button
                    key={kind}
                    className="ghost"
                    data-testid={`request-${kind}`}
                    onClick={async () => {
                      const label = kind === "done" ? "완료" : "보류";
                      const note = window.prompt(`팀장에게 ${label}를 요청합니다. 까닭을 한 줄 적어 주세요(진행일지에 남습니다).`, "");
                      if (note === null) return;
                      try {
                        await api.memberRequest(project.id, kind, note);
                        notifyInfo(`${label} 요청을 남겼습니다 — 팀장 홈에 보입니다.`);
                        void load();
                      } catch (err) {
                        notifyError((err as Error).message);
                      }
                    }}
                  >
                    {kind === "done" ? "완료 요청" : "보류 요청"}
                  </button>
                ))}
              </>
            )}
            <button data-write data-owner-only className="ghost" onClick={() => setEditingProject((value) => !value)}>
              {editingProject ? "닫기" : "과제 정보 수정"}
            </button>
            {/* 끝난 과제의 후속 과제 (TODO 109). 개요·담당자·태그가 넘어오고 이력은 남지 않는다.
                누르면 **미리 채운 새 과제 칸**만 연다 — [만들기] 를 눌러야 생긴다 (TODO 173). */}
            <button data-write data-owner-only
              className={cloneDraft ? "ghost on" : "ghost"}
              title="이 과제의 개요·담당자·태그를 가져와 새 과제 칸을 엽니다. 진행일지·보고는 넘어오지 않습니다."
              onClick={async () => {
                if (cloneDraft) {
                  setCloneDraft(null);
                  return;
                }
                // 실패는 알림으로 — 불러오기 오류(error)에 넣으면 화면 전체가 "과제를 불러오지 못했습니다" 가 됐다 (TODO 209 ①)
                try {
                  setCloneDraft(await api.cloneDraft(project.id));
                } catch (err) {
                  notifyError((err as Error).message);
                }
              }}
            >
              이 과제로 새 과제
            </button>
            {/* 접수를 거치지 않고 만든 스마트과제를 풀로 (TODO 171) — 무엇이 어디로 가는지 판에서 먼저 보인다 */}
            {(project.intakes ?? []).length === 0 && project.type === meta.classified_type && (
              <button data-write data-owner-only // 쓰기 — 읽기 전용 공유에서는 숨긴다 (TODO 208)
                className={demotePlan ? "ghost on" : "ghost"}
                title="이 과제를 접수로 되돌려 풀에서 검토 · 사전점검 · 판정을 받게 합니다"
                onClick={async () => {
                  if (demotePlan) {
                    setDemotePlan(null);
                    return;
                  }
                  try {
                    setDemotePlan(await api.toIntakePlan(project.id));
                  } catch (err) {
                    notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                  }
                }}
              >
                접수로 되돌리기
              </button>
            )}
            <button
              className="ghost danger"
              data-owner-only
              onClick={async () => {
                // 접수에서 온 과제면 확인창 대신 판을 연다 — 지우면 접수가 풀로 돌아간다는 것과
                // 그만둔 과제는 [중단]이 맞다는 것을 함께 말해야 한다 (TODO 145)
                if ((project.intakes ?? []).length > 0) {
                  setConfirmingArchive((value) => !value);
                  return;
                }
                if (!window.confirm("이 과제를 삭제 보관함으로 옮길까요?\n\n설정 → [보관과 백업] → 삭제 보관함에서 되돌릴 수 있습니다.")) return;
                if (!(await attempt(() => api.archiveProject(project.id)))) return;
                // 보관한 과제는 사라진다. 온 곳이 목록 성격이면 그리로 돌려보낸다.
                window.location.hash = backTarget(back).href;
              }}
            >
              {/* 이름은 **삭제** — 기록·접수·첨부의 삭제와 같은 말. 모두 보관함으로 옮길 뿐이다 (TODO 147) */}
              삭제
            </button>
          </div>
        </div>

        {/* 다년도 과제의 단계 흐름 (TODO 172 · 176). 한 줄 띠는 한 단계에 과제가 여럿이면 꺾여 어느 과제가 몇 단계인지
            흐려졌다 — 단계마다 칸 하나, 같은 단계의 과제는 그 칸 안에 위아래로. 머리 아래 카드 폭 전체를 쓴다. */}
        {project.lineage?.stage != null && (
          <div className="stage-flow" aria-label="다년도 과제의 단계">
            <div className="stage-flow-head">
              <b>다년도 과제</b>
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
                        <div key={item.id} className="stage-flow-item missing" title="삭제 보관함에 있거나 찾을 수 없는 과제입니다">
                          <span className="project-id">{item.id}</span>
                          <span className="stage-flow-title">찾을 수 없음</span>
                        </div>
                      ) : (
                        <a
                          key={item.id}
                          className={item.here ? "stage-flow-item here" : "stage-flow-item"}
                          href={item.here ? undefined : projectLink(item.id)}
                          title={`${item.id} ${item.title ?? ""}${item.here ? " — 지금 보고 있는 과제" : ""}`}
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
            <h2>새 과제 — {project.id} 를 바탕으로</h2>
            <p className="hint">
              과제명 · 담당자 · 유관부서 · 태그 · 분류와 <b>개요</b>가 넘어오고, 이 과제가 <b>선행 과제</b>로 이어집니다. 진행일지 ·
              보고 · 첨부 · 효과 금액 · 기간은 넘어오지 않습니다. <b>[만들기]</b>를 눌러야 과제가 생깁니다 — [취소]하면 아무것도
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

        {demotePlan && (
          <div className="archive-panel demote-panel">
            {demotePlan.eligible ? (
              <>
                <p>
                  이 과제를 접수 <b>{demotePlan.next_intake_id}</b>(검토중)로 되돌려 <b>풀에서 관리</b>합니다.
                </p>
                <ul className="hint">
                  <li>과제 개요 → 요청 내용 · 분류와 기대효과 → 그대로(기대효과는 요청 효과 자리에)</li>
                  <li>진행일지 {demotePlan.entries}건 → 검토 기록 · 첨부 {demotePlan.attachments}개 → 복사</li>
                  <li>
                    접수일은 처음 과제로 등록한 날({demotePlan.received_on})이 됩니다 — 풀의 경과가 실제로 기다린 날수가 되게
                  </li>
                  <li>
                    과제 <b>{project.id}</b> 는 삭제 보관함으로 갑니다. 이 번호는 다시 쓰지 않고, 접수에서 다시 착수하면 새 번호가
                    붙습니다.
                  </li>
                  {demotePlan.successors > 0 && (
                    <li className="warn-text">
                      이 과제를 선행으로 둔 후속 과제가 {demotePlan.successors}건 있습니다 — 그쪽 줄기에는 "찾을 수 없음" 으로
                      남습니다.
                    </li>
                  )}
                </ul>
                <div className="form-actions">
                  <button className="ghost" onClick={() => setDemotePlan(null)}>
                    취소
                  </button>
                  <button
                    disabled={demoting}
                    onClick={async () => {
                      setDemoting(true);
                      try {
                        const done = await api.toIntake(project.id);
                        onMetaChange();
                        window.location.hash = `#/intakes/${encodeURIComponent(done.intake_id)}`;
                      } catch (err) {
                        notifyError((err as Error).message);
                      } finally {
                        setDemoting(false);
                      }
                    }}
                  >
                    {demoting ? "되돌리는 중…" : "접수로 되돌리기"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>{demotePlan.reason}</p>
                <div className="form-actions left">
                  <button className="ghost" onClick={() => setDemotePlan(null)}>
                    닫기
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {confirmingArchive && (
          <div className="archive-panel">
            <p>
              이 과제는 접수{" "}
              <b>{(project.intakes ?? []).map((item) => item.id).join(", ")}</b> 와(과) 이어져 있습니다. 보관함으로
              삭제하면(삭제 보관함으로) 그 접수는 <b>검토중으로 풀에 돌아갑니다</b>(검토 기록에 한 줄 남습니다).
            </p>
            <p className="hint">
              <b>하다가 그만둔 과제</b>라면 지우지 말고 상태를 <b>중단</b>으로 두세요 — 요청이 어떻게 끝났는지가
              기록에 남습니다. 삭제는 <b>잘못 만든 과제</b>를 치울 때 씁니다.
            </p>
            <div className="form-actions">
              <button className="ghost" onClick={() => setConfirmingArchive(false)}>
                취소
              </button>
              <button
                className="ghost danger"
                onClick={async () => {
                  try {
                    await api.archiveProject(project.id);
                    window.location.hash = backTarget(back).href;
                  } catch (err) {
                    notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                  }
                }}
              >
                그래도 삭제
              </button>
              {project.status !== "dropped" && (
                <button
                  onClick={async () => {
                    try {
                      await api.updateProject(project.id, { status: "dropped" });
                      setConfirmingArchive(false);
                      load();
                    } catch (err) {
                      notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                    }
                  }}
                >
                  중단으로 바꾸기
                </button>
              )}
            </div>
          </div>
        )}

        {/* 번호의 연도가 시작일과 어긋났으면 여기서 알린다 (TODO 95) — 번호를 옮기는 것은 팀장 (233) */}
        {!memberEdit && <YearFixNote
          project={project}
          onMoved={(newId) => {
            // projectLink 가 지금 주소의 back 을 그대로 실어 준다 — 온 곳을 잃지 않는다.
            window.location.hash = projectLink(newId);
            onMetaChange();
          }}
        />}

        {/* 지난 보고에서 받고 아직 답하지 않은 지시 (TODO 107). 다음 초안이 이것을 맨 위에 문다. */}
        {(project.open_feedback?.length ?? 0) > 0 && (
          <div className="feedback-band" data-testid="open-feedback">
            <b>답하지 않은 지시 {project.open_feedback!.length}건</b>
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
        {project.next_plan && (
          <p className="next-plan" data-testid="next-plan">
            <span className="muted">다음 할 일</span>{" "}
            <a href={projectLink(project.id, { entry: project.next_plan.entry_id })} title={`${formatDate(project.next_plan.date)} 진행일지의 계획`}>
              {project.next_plan.text}
            </a>
            <span className="muted"> · {formatDate(project.next_plan.date)}</span>
          </p>
        )}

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
          <div>
            <dt>진행일지</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-entries")} title="진행일지로 내려가기">{project.entry_count}건</button></dd>
          </div>
          <div>
            <dt>미보고</dt>
            <dd className={(project.unreported_entries ?? 0) > 0 ? "accent" : undefined}>
              {(project.unreported_entries ?? 0) > 0 ? (
                <button
                  className={`linkish${onlyUnreported ? " on" : ""}`}
                  title={onlyUnreported ? "모든 기록 보기" : "미보고 기록만 보기"}
                  onClick={() => setOnlyUnreported((value) => !value)}
                >
                  {project.unreported_entries}건
                </button>
              ) : (
                "0건"
              )}
            </dd>
          </div>
          <div>
            <dt>보고 이력</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-reports")} title="보고 이력으로 내려가기">{project.report_count ?? 0}건</button></dd>
          </div>
          <div>
            <dt>마지막 보고</dt>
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
          <div>
            <dt>효과 <span className="muted">{EFFECT_UNIT}</span></dt>
            <dd>
              {(() => {
                const effect = effectText(project.effect_expected, project.effect_verified);
                // 비대상 과제 — 금액이 있어도 합계에서 빠진다(흐리게) (TODO 214 D2). 진행중 과제의 실증은 중간 결산으로 합계에 든다 (217)
                if (project.no_effect)
                  return (
                    <span className="effect-dim" title="효과성 관리 비대상 과제 — 적어 둔 금액은 합계에서 빠집니다">
                      {effect ? effect.text : "비대상"}
                      {effect && <span className="muted"> · 비대상, 합계에서 빠집니다</span>}
                    </span>
                  );
                if (!effect) return <span className="muted">미입력</span>;
                return (
                  <span className={effect.verified ? "accent" : undefined}>
                    {effect.text}
                    {!effect.verified && <span className="muted"> · 기대</span>}
                    {effect.verified && project.status !== "done" && (
                      <span className="muted" title="진행중 과제의 실증효과 — 분기 · 반기 결산으로 적은 값이 홈 합계에 들어갑니다">
                        {" "}· 중간 결산
                      </span>
                    )}
                  </span>
                );
              })()}
              {/* 금액 아닌 성과 한 줄 (TODO 237 A4) */}
              {project.outcome && (
                <div className="outcome-line" title="그 밖의 성과 — 금액이 아닌 숫자">
                  <span className="muted">그 밖의 성과 · </span>
                  {project.outcome}
                </div>
              )}
            </dd>
          </div>
          <div>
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
                <span className="muted">{task.date ?? "개요"}</span>{" "}
                {task.entry_id ? (
                  <a href={projectLink(project.id, { entry: String(task.entry_id) })} title={`${task.entry_title} — 그 일지로`}>☐ {task.text}</a>
                ) : (
                  <button type="button" className="linkish" onClick={() => overviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>☐ {task.text}</button>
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
              // 서버가 막지 않고 알린 것 — 폼이 저장 전에 이미 보인 것(같은 이름 · 효과 · 선행 과제 연도)은 빼고 (TODO 214)
              for (const warning of warningList(saved, FORM_SHOWN_WARNING)) notifyError(`저장했습니다 — ${warning}`);
              setEditingProject(false);
              // 325 — 완료로 **바뀌는** 순간 내 줄의 회고 양식을 연다(TODO 237 A3). 과제를 다시 읽은 **뒤에** 연다 —
              // 먼저 열면 양식이 저장 전 과제를 기준으로 잡아, 바로 써서 저장하면 내 저장에 내가 걸려 409 였다
              await load();
              const me = myName(meta);
              if (opening && me && saved.owners.includes(me)) setRetroFor(me);
              onMetaChange();
            }}
          />
        )}
      </div>

      {/* 305 — 홈 "팀원이 고친 것" 에서 왔다: 누가 · 언제 · 무엇, 바뀐 줄 수, [고치기 전 전체 보기] · [표시 끄기] */}
      {changed && changeOn && (
        <div className="card edit-band" role="status" data-testid="edit-band">
          <div className="edit-band-head">
            <span>
              <b>{changed.by}</b> · {(changed.to || changed.from).slice(5, 16).replace("T", " ")} 고침 — {changed.what}{changed.count > 1 ? ` ${changed.count}번` : ""}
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
            : <p className="muted">바뀐 줄은 아래 {changed.entry ? "그 진행일지" : "과제 개요"}에 색으로 표시했습니다 — <span className="edit-diff-add">더한 줄</span> · <span className="edit-diff-new">고친 줄</span> · <span className="edit-diff-del">지운 줄</span>.</p>}
          {showBefore && change?.kind === "diff" && (
            <pre className="edit-before" data-testid="edit-before">{change.before || "(비어 있었음)"}</pre>
          )}
        </div>
      )}
    </>
  );
}
