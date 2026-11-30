import { useEffect, useState } from "react";
import Modal from "./Modal";
import { api } from "../api";
import { renderMarkdown } from "../markdown";
import { notifyError } from "../notify";
import type { IntakeDetail as Detail, Meta, PromotionPlan } from "../types";
import { dateOrderProblem, effectNumber } from "../util";
import {
  DATE_MAX,
  DATE_MIN,
  LIMITS,
  checkPeople,
  confirmEffects,
  confirmOutsiders,
  confirmPeople,
  dateProblem as dayProblem,
  effectProblem,
  isDeparted,
  lengthHint,
  similarTeam,
  splitNames,
  titleProblem,
  warningList,
  FORM_SHOWN_WARNING,
} from "../inputRules";
import { confirmSameTitle } from "./ProjectForm";
import TagSuggestions from "./TagSuggestions";


// ── 승격 ───────────────────────────────────────────────────────────────────

/** 유관부서 담당자 칸의 이름들 — 서버처럼 쉼표 · 세미콜론 · 줄바꿈으로 나눈다 */
export const partnerNames = (value: string) => splitNames(value.replace(/[;\n]/g, ","));

export function PromoteDialog({
  intake,
  meta,
  onMetaChange,
  onClose,
  onDone,
}: {
  intake: Detail;
  meta: Meta;
  onMetaChange: () => void;
  onClose: () => void;
  onDone: (projectId: string) => void;
}) {
  const [plan, setPlan] = useState<PromotionPlan | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [partners, setPartners] = useState<{ team: string; people: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBody, setShowBody] = useState(false);
  // Esc 로 닫는다 — 보내는 중에는 막는다 (TODO 169 · 360 공통 창)

  useEffect(() => {
    api
      .promotionPlan(intake.id)
      .then((row) => {
        setPlan(row);
        setForm({
          title: row.title,
          type: row.type ?? "",
          status: row.status,
          owners: row.owners.join(", "),
          start_date: row.start_date ?? "",
          due_date: row.due_date ?? "",
          effect_expected: "",
          nature: row.nature ?? "",
          category: row.category ?? "",
          delivery: row.delivery ?? "",
          cost_kind: row.cost_kind ?? "",
          tags: row.tags.join(", "),
          decision_note: "",
        });
        setPartners(row.partners.map((p) => ({ team: p.team, people: p.people.join(", ") })));
      })
      .catch((err: Error) => setError(err.message));
  }, [intake.id]);

  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  // ── 과제 폼과 같은 검사 (TODO 214 F9 · U2 · U4) — 전에는 시작 > 마감을 막지 않았고, 효과는 `<form>` 밖이라
  //    음수 · `1,000` 이 저장한 뒤에야 400 이었다.
  const title = form.title ?? "";
  const titleError = plan ? (title.trim() ? titleProblem(title, "과제명") : "과제명을 적어 주세요.") : null;
  const titleLeft = lengthHint(title, LIMITS.title);
  const startProblem = dayProblem(form.start_date, "시작일");
  const dueProblem =
    dayProblem(form.due_date, "마감일") ?? dateOrderProblem(form.start_date, form.due_date, "시작일", "마감일");
  const effectError = effectProblem(form.effect_expected ?? "", "기대효과");
  // 유관부서 — 담당자만 적고 부서를 비운 줄은 말없이 사라졌다 (F8)
  const partnerMissingTeam = partners
    .map((row, index) => (!row.team.trim() && row.people.trim() ? index : -1))
    .filter((index) => index >= 0);
  const blockers = [
    titleError,
    startProblem,
    dueProblem,
    effectError,
    partnerMissingTeam.length > 0 ? "유관부서 줄에 부서를 적어 주세요." : null,
  ].filter((item): item is string => Boolean(item));
  // 담당 자동완성 — 떠난 사람은 뺀다 (D7 · D8). 전에는 명부 전체가 보였다
  const departed = new Set((meta.people_left ?? []).filter(isDeparted).map((person) => person.name));
  const ownerOptions = meta.people.filter((name) => !departed.has(name));

  async function promote() {
    if (!plan || busy || blockers.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      // 같은 이름 과제 (D11)
      if (!(await confirmSameTitle(title))) return setBusy(false);
      // 담당자 — 명부에 없으면 추가할지, 떠난 사람이면 그래도 맡길지 (D6 · D7)
      const owners = splitNames(form.owners ?? "");
      const addsPeople = checkPeople(owners, meta).unknown.length > 0;
      if (!(await confirmPeople(owners, meta, api.addPerson, "담당자"))) return setBusy(false);
      if (addsPeople) onMetaChange();
      // 유관부서 담당자 — 처음 적는 이름이면 묻는다(명부에는 넣지 않는다). 접수에서 넘어온 이름은 묻지 않는다
      const planned = plan.partners.flatMap((row) => row.people);
      const newPartnerPeople = partners
        .flatMap((row) => partnerNames(row.people))
        .filter((name) => !planned.includes(name));
      if (
        !(await confirmOutsiders(newPartnerPeople, meta, { role: "유관부서 담당자", known: meta.partner_people ?? [] }))
      )
        return setBusy(false);
      // 금액 단위 (D4)
      const effect = (form.effect_expected ?? "").trim() === "" ? null : Number(form.effect_expected);
      if (!confirmEffects([{ label: "기대효과", value: effect }], meta)) return setBusy(false);
      const result = await api.promoteIntake(intake.id, {
        title: title.trim(),
        type: form.type,
        status: form.status,
        owners,
        partners: partners
          .filter((row) => row.team.trim())
          .map((row) => ({ team: row.team.trim(), people: partnerNames(row.people) })),
        start_date: form.start_date || null,
        due_date: form.due_date || null,
        effect_expected: effect,
        nature: form.nature || null,
        category: form.category || null,
        delivery: form.delivery || null,
        cost_kind: form.cost_kind || null,
        tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
        // 착수 판정 메모 — 선택 (D17). 비우면 보내지 않는다
        ...((form.decision_note ?? "").trim() ? { decision_note: form.decision_note.trim() } : {}),
      });
      // 서버가 막지 않고 알린 것 — 같은 이름 · 명부에 없는 이름 · 떠난 사람은 위에서 물었으니 빼고
      for (const warning of warningList(result, FORM_SHOWN_WARNING)) notifyError(`승격했습니다 — ${warning}`);
      onDone(result.project_id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal label="과제로 승격" onClose={onClose} busy={busy} backdropCloses={false} className="promote-dialog">
        <div className="card-head">
          <h2>착수 · 과제로 승격</h2>
          <button className="ghost small" onClick={onClose}>
            닫기
          </button>
        </div>
        {!plan && !error && <p className="muted">준비 중…</p>}
        {plan && (
          <>
            <p className="hint">
              <b>{intake.id}</b> 을(를) 과제로 만듭니다 — 지금 승격하면 과제 번호 <b className="next-id">{plan.next_project_id}</b>
              {form.start_date ? " (시작일의 연도 기준)" : ""}. 접수 건은 <b>착수</b>로 닫히고, 양쪽에 링크가 남습니다.
            </p>
            <label>
              {/* 필수 표시 * (TODO 214 U1) · 남은 글자 (D14) */}
              과제명 *
              <input value={title} onChange={(e) => set("title", e.target.value)} aria-invalid={titleError ? true : undefined} />
              {titleError ? (
                <span className="form-warn">{titleError}</span>
              ) : (
                titleLeft && <span className="hint length-count">{titleLeft}</span>
              )}
            </label>
            <div className="form-row">
              <label>
                속성
                <select value={form.type} onChange={(e) => set("type", e.target.value)}>
                  <option value="">선택 안 함</option>
                  {meta.types.map((type) => (
                    <option key={type.key} value={type.key}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                상태
                <select value={form.status} onChange={(e) => set("status", e.target.value)}>
                  {meta.statuses.map((status) => (
                    <option key={status.key} value={status.key}>
                      {status.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                시작일
                <input
                  type="date"
                  value={form.start_date}
                  min={DATE_MIN}
                  max={DATE_MAX}
                  onChange={(e) => set("start_date", e.target.value)}
                  aria-invalid={startProblem ? true : undefined}
                />
                {startProblem && <span className="form-warn date-warn">{startProblem}</span>}
              </label>
              <label>
                마감일
                <input
                  type="date"
                  value={form.due_date}
                  min={form.start_date || DATE_MIN}
                  max={DATE_MAX}
                  onChange={(e) => set("due_date", e.target.value)}
                  aria-invalid={dueProblem ? true : undefined}
                />
                {dueProblem && <span className="form-warn date-warn">{dueProblem}</span>}
              </label>
            </div>
            <label>
              담당자 (우리 팀 · 쉼표로 여러 명)
              <input list="promote-owner-options" value={form.owners} onChange={(e) => set("owners", e.target.value)} />
              <datalist id="promote-owner-options">
                {ownerOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            {plan.leader && (
              <p className="hint">
                과제리더 <b>{plan.leader}</b>
                {(plan.leader_departed?.length ?? 0) > 0
                  ? ` — ${plan.leader_departed!.join(", ")} 은(는) 명부에서 떠난 사람이라 담당 · 유관부서 어디에도 넣지 않았습니다. 지금 맡을 담당자를 위에 적어 주세요.`
                  : plan.leader_in_roster
                  ? "은(는) 담당자 명부에 있어 담당자로 넣었습니다."
                  : "은(는) 명부에 없어(현업) 유관부서 줄로 보냈습니다. 우리 팀 담당자를 위에 적어 주세요."}
              </p>
            )}
            <div className="partner-field">
              <div className="partner-head">
                <span>유관부서</span>
                <button data-write
                  type="button"
                  className="ghost small"
                  onClick={() => setPartners((prev) => [...prev, { team: "", people: "" }])}
                >
                  + 부서 추가
                </button>
              </div>
              {partners.map((row, index) => {
                // 비슷한 팀 이름 (D13) · 부서 없는 줄 (F8)
                const similar = similarTeam(row.team.trim(), meta.partner_teams ?? []);
                const noTeam = partnerMissingTeam.includes(index);
                return (
                  <div key={index} className="partner-row">
                    <input
                      value={row.team}
                      placeholder="부서"
                      list="promote-team-options"
                      aria-label={`유관부서 ${index + 1} 부서명`}
                      aria-invalid={noTeam ? true : undefined}
                      onChange={(e) =>
                        setPartners((prev) => prev.map((r, i) => (i === index ? { ...r, team: e.target.value } : r)))
                      }
                    />
                    <input
                      value={row.people}
                      placeholder="담당자 (쉼표로)"
                      list="promote-partner-person-options"
                      aria-label={`유관부서 ${index + 1} 담당자`}
                      onChange={(e) =>
                        setPartners((prev) => prev.map((r, i) => (i === index ? { ...r, people: e.target.value } : r)))
                      }
                    />
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => setPartners((prev) => prev.filter((_, i) => i !== index))}
                    >
                      삭제
                    </button>
                    {noTeam && <span className="form-warn partner-warn">부서를 적어 주세요 — 담당자만 적은 줄은 저장할 수 없습니다.</span>}
                    {similar && <span className="hint warn-text partner-warn">비슷한 팀이 있습니다: {similar}</span>}
                  </div>
                );
              })}
              {/* 자동완성 출처 통일 — 팀은 쓰던 팀, 사람은 쓰던 유관부서 담당자(떠난 사람 빼고) (U7) */}
              <datalist id="promote-team-options">
                {(meta.partner_teams ?? []).map((team) => (
                  <option key={team} value={team} />
                ))}
              </datalist>
              <datalist id="promote-partner-person-options">
                {(meta.partner_people ?? [])
                  .filter((name) => !departed.has(name))
                  .map((name) => (
                    <option key={name} value={name} />
                  ))}
              </datalist>
            </div>
            <div className="form-row class-row">
              {meta.classifications.map((info) => (
                <label key={info.key}>
                  {info.label}
                  <select value={form[info.key]} onChange={(e) => set(info.key, e.target.value)}>
                    <option value="">선택 안 함</option>
                    {[...info.items, ...(form[info.key] && !info.items.includes(form[info.key]) ? [form[info.key]] : [])].map(
                      (item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              ))}
            </div>
            <div className="form-row">
              <label>
                기대효과 (억원/년) — 검토한 값
                {/* 글 칸으로 받아 직접 검사한다 — 숫자 칸은 `1,000` 을 빈 값으로 넘겼다 (U4) */}
                <input
                  type="text"
                  inputMode="decimal"
                  value={form.effect_expected}
                  onChange={(e) => set("effect_expected", e.target.value)}
                  placeholder="검토 후 확정한 값"
                  aria-label="기대효과 (억원/년)"
                  aria-invalid={effectError ? true : undefined}
                />
                {effectError && <span className="form-warn">{effectError}</span>}
                {plan.effect_request !== null && (
                  <span className="hint">
                    요청자 추정 <b>{effectNumber(plan.effect_request)}</b> — 참고용입니다. 홈의 팀 합계에는 검토한 값만
                    들어갑니다.
                  </span>
                )}
              </label>
              <label className="grow">
                태그
                <input value={form.tags} onChange={(e) => set("tags", e.target.value)} />
                <TagSuggestions known={meta.tags ?? []} value={form.tags ?? ""} onPick={(next) => set("tags", next)} />
              </label>
            </div>
            {/* 착수 판정 메모 — 선택 (TODO 214 D17). 판정 줄 · 검토 기록에 남는다 */}
            <label className="stack-label">
              판정 메모 (선택)
              <textarea
                rows={2}
                value={form.decision_note ?? ""}
                onChange={(e) => set("decision_note", e.target.value)}
                placeholder="예: 9/12 사업부장 회의에서 착수 결정 — 1단계는 3라인만"
              />
            </label>
            <div className="promote-preview">
              <p>
                <b>개요로 넘어가는 것</b> —{" "}
                {plan.matched_sections.length > 0 ? (
                  <>같은 제목 {plan.matched_sections.map((s) => `「${s}」`).join(" ")}</>
                ) : (
                  <span className="muted">같은 제목으로 넘어가는 섹션이 없습니다 (요청 내용이 서식 그대로)</span>
                )}
                {plan.leftover_sections.length > 0 && (
                  <>
                    {" "}
                    · 짝 없는 섹션 {plan.leftover_sections.map((s) => `「${s}」`).join(" ")} → 맨 아래 「접수 내용」
                  </>
                )}
              </p>
              <p>
                <b>첨부</b> — {plan.attachments.length > 0 ? `${plan.attachments.length}건을 과제로 복사합니다 (접수에도 원본이 남습니다)` : "없음"}
              </p>
              <button type="button" className="ghost small" onClick={() => setShowBody((v) => !v)}>
                {showBody ? "개요 미리보기 접기" : "개요 미리보기"}
              </button>
              {showBody && (
                <div
                  className="markdown promote-body"
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(plan.body_preview, `/intake-files/${encodeURIComponent(intake.dir_name)}`),
                  }}
                />
              )}
            </div>
          </>
        )}
        {/* 오류 · 막는 까닭은 단추 바로 위에 (TODO 214 U5) */}
        {error && <p className="error form-error">{error}</p>}
        {plan && blockers.length > 0 && (
          <p className="hint warn-text form-blocker">
            {startProblem || dueProblem ? "날짜를 고쳐야 승격할 수 있습니다." : `승격하려면 — ${blockers[0]}`}
          </p>
        )}
        <div className="form-actions">
          <button className="ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button
            className="primary commit"
            disabled={busy || !plan || blockers.length > 0}
            title={blockers[0]}
            onClick={() => void promote()}
          >
            {busy ? "승격 중…" : "승격하고 과제 열기"}
          </button>
        </div>
    </Modal>
  );
}
