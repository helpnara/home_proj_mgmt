import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { PencilBadge, useEditGate, usePresenceList } from "../presence";
import { renderMarkdown } from "../markdown";
import { backTarget, projectLink, setPageTitle } from "../nav";
import LoadError from "./LoadError";
import { notifyError, notifyInfo } from "../notify";
import { copyText } from "../clipboard";
import {
  hasDraft,
  useDrafts,
  } from "../unsaved";
import PrecheckDialog, { BandChip } from "./PrecheckDialog";
import type { IntakeDetail as Detail, Meta } from "../types";
import { effectNumber, sinceText } from "../util";
import IntakeForm from "./IntakeForm";
import { NeedSkillsLine } from "./TeamPlans";
import { isReadonly } from "../readonly";
import { isMember } from "../me";
import VersionPanel from "./VersionPanel";
import LeftTag from "./LeftTag";
import { splitPeople } from "../people";
import { Attachments, BodyEditor, Logs } from "./IntakeEditors";
import { DecisionPanel } from "./IntakeDecisionPanel";
import { PromoteDialog } from "./IntakePromoteDialog";
import { STATUS_LINES } from "./IntakeDecisionPanel";

/**
 * 접수 상세 (TODO 136) — 요청 내용 · 첨부 · 인터뷰 기록 · 판정 · 승격.
 *
 * **풀에 있을 때만 고친다.** 판정이 난 접수는 그때의 기록으로 굳는다 — 반려·이관·병합은
 * [재검토]로 풀에 되돌릴 수 있고, 착수(승격)는 되돌리지 않는다. 과제가 이미 있다.
 *
 * 인터뷰 기록은 **접수 건에 남기고 과제에서는 링크만** 건다 — 문제 정의가 바뀌거나 구체화되는
 * 과정 자체가 기록이다 (사용자 결정 3).
 */
interface Props {
  intakeId: string;
  meta: Meta;
  back: string | null;
  onMetaChange: () => void;
  /** 홈의 "작성 중이던 글" 에서 왔다 — "body" 면 요청 내용 편집기를 연다 (TODO 170) */
  openDraft?: string | null;
}


export default function IntakeDetail({ intakeId, meta, back, onMetaChange, openDraft }: Props) {
  const [intake, setIntake] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingMeta, setEditingMeta] = useState(false);
  const [editingBody, setEditingBody] = useState(false);
  // 검토 기록 편집기가 열렸는가 — 2단을 잠시 1단으로 돌릴 때 쓴다 (TODO 141)
  const [editingLog, setEditingLog] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  // 사전점검 체크리스트 대화상자 (TODO 155)
  const [prechecking, setPrechecking] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  // 남은 임시 보관 — 요청 내용 [수정] 옆 "작성 중" 표시가 본다 (TODO 170)
  useDrafts();
  // 317 — 다른 창에서 지금 고치는 사람
  const editingNow = usePresenceList();
  // 318 — 부드러운 잠금
  const editGate = useEditGate();
  // 홈의 "작성 중이던 글" 에서 왔으면 요청 내용 편집기를 연다 — 한 번만
  const draftOpened = useRef(false);

  const load = useCallback(() => {
    api
      .getIntake(intakeId)
      .then((row) => {
        setIntake(row);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, [intakeId]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!intake || draftOpened.current || openDraft !== "body" || !intake.in_pool) return;
    draftOpened.current = true;
    setEditingBody(true);
  }, [intake, openDraft]);
  // 브라우저 탭 제목 (TODO 169)
  useEffect(() => {
    if (intake) setPageTitle(`${intake.id} ${intake.title}`);
  }, [intake]);

  const target = back ? backTarget(back) : { href: "#/intakes", label: "과제접수" };

  if (!intake) {
    return (
      <section className="intake-detail">
        <a className="back" href={target.href}>
          ← {target.label}
        </a>
        {/* 불러오기 실패는 모든 화면이 같은 판 — 사유와 [다시 시도] (TODO 165) */}
        {error ? <LoadError message={error} onRetry={load} /> : <p className="muted">불러오는 중…</p>}
      </section>
    );
  }

  const open = intake.in_pool;
  const base = `/intake-files/${encodeURIComponent(intake.dir_name)}`;
  const classes = meta.classifications
    .map((info) => ({ info, value: intake[info.key] }))
    .filter((row) => row.value);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="intake-detail">
      <a className="back" href={target.href}>
        ← {target.label}
      </a>

      <div className="card detail-header">
        <div className="detail-head">
          <div>
            <span className="intake-id-head">{intake.id}</span>
            <h1>
              {intake.picked && <span className="star on" title="착수 후보">★ </span>}
              {intake.title}
            </h1>
            <div className="meta-line">
              <span className={`intake-status intake-${intake.status}`}>{intake.status_label}</span>
              {/* 직접 만든 과제를 풀로 되돌린 접수 (TODO 171) — 과제는 삭제 보관함에 있다 */}
              {intake.demoted_from && (
                <span className="tag demoted-tag" title="과제는 설정 → [보관과 백업] → 삭제 보관함에 있습니다">
                  과제 {intake.demoted_from} 에서 되돌림
                </span>
              )}
              {intake.priority && (
                <span className={`priority priority-${intake.priority}`} title={intake.priority_note ?? undefined}>
                  중요도 {intake.priority}
                </span>
              )}
              {classes.map(({ info, value }) => (
                <span key={info.key} className="chip class-chip">
                  <span className="class-chip-label">{info.label}</span> {value}
                </span>
              ))}
              {intake.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
            {/* 292 D — 필요 역량 · [후보 보기] */}
            <NeedSkillsLine skills={intake.need_skills ?? []} owners={[]} canSee={!isReadonly() && !isMember()} />
            <div className="meta-line muted">
              <span>
                과제리더 {intake.leader ?? "—"}
                {splitPeople(intake.leader ?? "").map((name) => <LeftTag key={name} name={name} />)}
                {intake.leader_team && ` · ${intake.leader_team}`}
              </span>
              <span>접수 {intake.received_on ?? "—"}</span>
              {(intake.start_date || intake.due_date) && (
                <span>
                  추진 {intake.start_date ?? "?"} ~ {intake.due_date ?? "?"}
                </span>
              )}
              {intake.priority_note && <span>중요도 근거: {intake.priority_note}</span>}
            </div>
            {intake.stale && (
              <p className="warn-text stale-note">
                접수 후 {intake.age_days}일째 판정이 없습니다 ({meta.intake_stale_days}일 기준). 요청자에게 진행 상황을
                알려 주거나, 보류·반려로 정리해 주세요.
              </p>
            )}
            {!open && (
              <div className="decision-line">
                <b>{intake.status_label}</b>
                {intake.decided_on && <span className="muted"> · {intake.decided_on}</span>}
                {intake.linked_project && (
                  <>
                    {" "}
                    →{" "}
                    {intake.linked_project.missing ? (
                      <span className="muted">과제 {intake.linked_project.id} (지금은 찾을 수 없음)</span>
                    ) : (
                      <a href={projectLink(intake.linked_project.id)}>
                        <span className="project-id">{intake.linked_project.id}</span> {intake.linked_project.title}
                      </a>
                    )}
                  </>
                )}
                {intake.decision_note && <p className="decision-note">{intake.decision_note}</p>}
              </div>
            )}
            {open && intake.status === "on_hold" && intake.decision_note && (
              <p className="decision-note">보류 조건: {intake.decision_note}</p>
            )}
            {/* 362 (D6) — 요청자에게 보낼 회신 문구를 만들어 복사(메일은 보내지 않는다) */}
            {(!open || intake.status === "on_hold") && (
              <button
                className="ghost small reply-copy"
                data-testid="reply-copy"
                title="결정 · 사유 · 과제 번호로 회신 문구를 만들어 복사합니다. 메일은 직접 보냅니다."
                onClick={async () => {
                  const text = replyText(intake);
                  if (await copyText(text)) notifyInfo("회신 문구를 복사했습니다 — 메일 · 메신저에 붙여 넣으세요.");
                  else notifyError("복사하지 못했습니다 — 이 PC 의 브라우저가 복사를 막았습니다.");
                }}
              >
                회신 문구 복사
              </button>
            )}
          </div>
          <div className="detail-actions">
            {open ? (
              <>
                <button className="primary commit" onClick={() => setPromoting(true)}>
                  착수 · 과제로 승격
                </button>
                <button data-write className="ghost" onClick={() => setEditingMeta((v) => !v)}>
                  {editingMeta ? "닫기" : "접수 정보 수정"}
                </button>
                <button data-write
                  className="ghost"
                  onClick={() => run(() => api.updateIntake(intake.id, { picked: !intake.picked }))}
                >
                  {intake.picked ? "☆ 후보에서 빼기" : "★ 착수 후보로"}
                </button>
                {/* 삭제는 과제 상세와 같은 자리·같은 이름 — 머리의 맨 끝 (TODO 147) */}
                <button
                  className="ghost danger"
                  onClick={() => {
                    if (
                      window.confirm(
                        `${intake.id} 을(를) 삭제 보관함으로 옮길까요?\n\n잘못 만든 접수를 지우는 것입니다. 할 수 없게 된 요청은 지우지 말고 [반려]로 남겨 주세요 — 반년 뒤 같은 요청이 오면 그 기록이 답이 됩니다.`,
                      )
                    )
                      void api
                        .archiveIntake(intake.id)
                        .then(() => (window.location.hash = "#/intakes"))
                        .catch((err: Error) => setError(err.message));
                  }}
                >
                  삭제
                </button>
              </>
            ) : (
              intake.status !== "started" && (
                <button data-write // 쓰기 — 읽기 전용 공유에서는 숨긴다 (TODO 208)
                  className="ghost"
                  onClick={() => {
                    if (window.confirm("풀로 되돌려 다시 검토할까요? 지난 판정은 검토 기록에 남습니다."))
                      void run(() => api.setIntakeStatus(intake.id, "reviewing"));
                  }}
                >
                  재검토 (풀로 되돌리기)
                </button>
              )
            )}
          </div>
        </div>

        {/* 과제 상세와 같은 요약 줄 — 작은 이름 위에 값 (TODO 147) */}
        <dl className="summary-bar">
          {/* 사전점검 (TODO 155) — 요약 줄의 첫 칸. 평소에는 점수 한 칸, 매길 때만 대화상자 */}
          <div className="precheck-cell">
            <dt>사전점검 체크리스트</dt>
            <dd>
              {intake.precheck.score !== null ? (
                <>
                  {intake.precheck.score}점 <BandChip band={intake.precheck.band} />
                </>
              ) : intake.precheck.rated > 0 ? (
                <span className="muted">
                  평가 중 {intake.precheck.rated}/{intake.precheck.total_items}
                </span>
              ) : (
                <span className="muted">미평가</span>
              )}
              {/* 읽기 전용 공유에서도 보인다 — 점수의 근거를 보는 창이고, 창 자체가 읽기 전용으로 열린다 (TODO 208) */}
              <button className="ghost small" onClick={() => setPrechecking(true)}>
                체크리스트
              </button>
            </dd>
          </div>
          <div>
            <dt>경과</dt>
            <dd className={open && intake.stale ? "danger" : undefined}>
              {open && intake.age_days !== null ? sinceText(intake.age_days) : "—"}
            </dd>
          </div>
          <div>
            <dt>검토 기록</dt>
            <dd>{intake.log_count}건</dd>
          </div>
          <div>
            <dt>첨부</dt>
            <dd>{intake.attachments.length}건</dd>
          </div>
          <div title="요청자 추정 — 승격할 때 과제로 옮기지 않고 참고로만 보여 줍니다">
            <dt>요청 기대효과 억원/년</dt>
            <dd>
              {intake.effect_request !== null ? effectNumber(intake.effect_request) : "—"}
              {intake.effect_request !== null && <span className="muted"> · 요청자 추정</span>}
            </dd>
          </div>
          <div>
            <dt>상태</dt>
            <dd>{intake.status_label}</dd>
          </div>
        </dl>

        {open && (
          <div className="decision-bar">
            <span className="muted">판정</span>
            {intake.status === "received" && (
              <button data-write className="ghost small" onClick={() => run(() => api.setIntakeStatus(intake.id, "reviewing"))}>
                검토 시작
              </button>
            )}
            {intake.status === "on_hold" && (
              <button className="ghost small" onClick={() => run(() => api.setIntakeStatus(intake.id, "reviewing"))}>
                보류 풀기 (검토중으로)
              </button>
            )}
            {(["on_hold", "rejected", "transferred", "merged"] as const)
              .filter((key) => key !== intake.status)
              .map((key) => (
                <button
                  key={key}
                  className={`ghost small ${deciding === key ? "on" : ""}`}
                  onClick={() => setDeciding(deciding === key ? null : key)}
                >
                  {STATUS_LINES[key]}
                </button>
              ))}
            <span className="hint">판정은 기록입니다 — 회의에서 정한 것을 적습니다.</span>
          </div>
        )}
        {open && deciding && (
          <DecisionPanel
            kind={deciding}
            meta={meta}
            intakeTitle={intake.title}
            onCancel={() => setDeciding(null)}
            onConfirm={async (note, mergedInto) => {
              await api.setIntakeStatus(intake.id, deciding, note, mergedInto);
              setDeciding(null);
              load();
            }}
          />
        )}
        {editingMeta && open && (
          <IntakeForm
            meta={meta}
            onMetaChange={onMetaChange}
            initial={intake}
            submitLabel="저장"
            onCancel={() => setEditingMeta(false)}
            onSubmit={async (payload) => {
              await api.updateIntake(intake.id, payload);
              setEditingMeta(false);
              load();
            }}
          />
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {prechecking && (
        <PrecheckDialog
          intake={intake}
          meta={meta}
          onClose={() => setPrechecking(false)}
          onSaved={() => {
            setPrechecking(false);
            load();
          }}
        />
      )}

      {promoting && (
        <PromoteDialog
          intake={intake}
          meta={meta}
          onMetaChange={onMetaChange}
          onClose={() => setPromoting(false)}
          onDone={(projectId) => {
            setPromoting(false);
            onMetaChange();
            window.location.hash = projectLink(projectId);
          }}
        />
      )}

      {/* ── 2단 (TODO 141) — 과제 상세와 같은 짜임. 왼쪽은 *무엇을 요청했나*(요청 내용 · 첨부),
          오른쪽은 *어떻게 구체화됐나*(검토 기록). 세로로 늘어놓으면 기록이 쌓일수록 첨부가 밀려
          내려가 스크롤이 길어졌다. 편집기를 연 동안에는 1단으로 넓게 쓰고, 편집 중인 쪽이 위로 온다. */}
      <div
        className={`detail-columns intake-columns${
          editingBody || editingLog ? ` editing editing-${editingBody ? "left" : "right"}` : ""
        }`}
      >
      <div className="detail-left">
      {/* ── 요청 내용 ─────────────────────────────────────────────── */}
      <div className="card intake-body">
        <div className="card-head">
          <h2>
            요청 내용
            {!editingBody && hasDraft(`intake:${intake.id}`) && (
              <span className="draft-waiting" title="저장하지 않은 요청 내용이 남아 있습니다 — [수정] 을 누르면 되살아납니다">
                작성 중
              </span>
            )}
            {!editingBody && <PencilBadge people={editingNow.get(`intake:${intake.id}`)} />}
          </h2>
          <div className="card-head-actions">
            {open && (
              <button data-write
                className={showVersions ? "ghost on" : "ghost"}
                onClick={() => setShowVersions((v) => !v)}
                title="문제 정의가 바뀌기 전의 요청 내용을 봅니다 — 고칠 때마다 한 벌씩 남습니다."
              >
                이전 버전
              </button>
            )}
            {open && !editingBody && (
              <button data-write className="ghost" onClick={() => void editGate.tryEdit(`intake:${intake.id}`, () => setEditingBody(true))}>
                수정
              </button>
            )}
          </div>
        </div>
        {editGate.noticeFor(`intake:${intake.id}`)}
        {showVersions && open && (
          <VersionPanel
            path={`intakes/${intake.dir_name}/request.md`}
            onRestored={() => {
              setShowVersions(false);
              setEditingBody(false);
              load();
            }}
          />
        )}
        {editingBody ? (
          <BodyEditor
            intake={intake}
            onCancel={() => setEditingBody(false)}
            onSaved={() => {
              setEditingBody(false);
              load();
            }}
            onUploaded={load}
          />
        ) : (
          <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(intake.body, base) }} />
        )}
        <p className="hint">
          섹션 제목의 <b>괄호·줄표 앞 이름</b>이 과제 개요와 같으면(배경·목표·추진내용…) 승격할 때 그 자리로 그대로
          넘어갑니다.
        </p>
      </div>

      {/* 첨부 · 기록 삭제의 실패는 그 자리에서 보이게 알림으로 — 머리 카드 아래 한 줄은 동작 자리에서 안 보였다 (TODO 209 ③) */}
      <Attachments intake={intake} onChanged={load} onError={notifyError} />
      </div>
      <div className="detail-right">
        <Logs intake={intake} base={base} onChanged={load} onError={notifyError} onEditingChange={setEditingLog} />
      </div>
      </div>

    </section>
  );
}


/** 362 (D6) — 접수 결정을 요청자에게 알릴 문구. 결정 · 날짜 · 사유 · 과제 번호로 만든다(꾸밈 없이 고쳐 쓰기 쉽게) */
export function replyText(intake: Detail): string {
  const who = intake.leader ? `${intake.leader}님, ` : "";
  const when = intake.received_on ? `${intake.received_on}에 ` : "";
  const head = `${who}${when}요청하신 「${intake.title}」(접수 ${intake.id}) 건 회신드립니다.`;
  const note = (intake.decision_note ?? "").trim();
  const day = intake.decided_on ? `${intake.decided_on}에 ` : "";
  const linked = intake.linked_project && !intake.linked_project.missing ? intake.linked_project : null;
  let body: string;
  switch (intake.status) {
    case "started":
      body = `${day}과제로 착수하기로 했습니다.${linked ? ` 과제 번호는 ${linked.id} 입니다.` : ""}${note ? `\n참고: ${note}` : ""}`;
      break;
    case "rejected":
      body = `검토 결과 ${day}이번에는 진행하지 않기로 했습니다.${note ? `\n사유: ${note}` : ""}`;
      break;
    case "transferred":
      body = `${day}다른 곳에서 맡도록 이관했습니다.${note ? `\n사유: ${note}` : ""}`;
      break;
    case "merged":
      body = `${day}진행 중인 과제${linked ? ` ${linked.id}${linked.title ? `(${linked.title})` : ""}` : ""}에 합쳐 함께 진행하기로 했습니다.${note ? `\n참고: ${note}` : ""}`;
      break;
    case "on_hold":
      body = `지금은 보류하고, 조건이 갖춰지면 다시 검토하겠습니다.${note ? `\n보류 조건: ${note}` : ""}`;
      break;
    default:
      body = "지금 검토하고 있습니다. 결정되면 다시 알려 드리겠습니다.";
  }
  return `${head}\n\n${body}\n\n감사합니다.`;
}
