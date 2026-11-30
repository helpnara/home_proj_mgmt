import { useEffect, useState } from "react";
import { api } from "../api";
import type { Meta, Project } from "../types";
import StatusBadge from "./StatusBadge";

export const STATUS_LINES: Record<string, string> = {
  on_hold: "보류",
  rejected: "반려",
  transferred: "이관",
  merged: "병합",
};

// ── 판정 사유 ──────────────────────────────────────────────────────────────

export function DecisionPanel({
  kind,
  meta,
  intakeTitle,
  onCancel,
  onConfirm,
}: {
  kind: string;
  meta: Meta;
  intakeTitle: string;
  onCancel: () => void;
  onConfirm: (note: string, mergedInto?: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  // null = 아직 받는 중. 못 받았으면 빈 목록이 아니라 오류를 보인다 — 조용한 빈 칸은
  // "원래 고를 것이 없다" 로 읽혀 원인을 알 길이 없다 (TODO 140).
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== "merged") return;
    api
      .listProjects({ sort: "updated" })
      .then((rows) => setProjects(rows.filter((row) => !["done", "dropped"].includes(row.status))))
      .catch((err: Error) => {
        setProjects([]);
        setError(`과제 목록을 불러오지 못했습니다 — ${err.message}`);
      });
  }, [kind]);

  const prompts: Record<string, string> = {
    on_hold: "다시 볼 조건 — 예: 설비 교체(2027 상반기) 이후 재검토",
    rejected: "반려 사유 — 반년 뒤 같은 요청이 오면 이 한 줄이 답이 됩니다",
    transferred: "어느 팀 소관인지, 누구에게 넘겼는지",
    merged: "왜 같은 일로 보았는지 (선택)",
  };
  const required = kind !== "merged";
  // [정리] 단추가 꺼진 까닭 (TODO 214 U2)
  const why =
    kind === "merged" && !target
      ? "흡수할 과제를 골라 주세요."
      : required && !note.trim()
        ? `${STATUS_LINES[kind]} 사유를 적어 주세요.`
        : null;

  // 흡수할 과제 고르기 (TODO 151) — **과제 번호순**, 찾기 칸의 낱말은 띄어 쓰면 **모두 든 것**만 남긴다.
  // 번호로도 찾는다(`007`). 찾기 전에는 접수 제목과 낱말이 겹치는 과제를 위에 따로 세운다 — 같은
  // 요청이면 대개 제목이 닮았다.
  const sorted = [...(projects ?? [])].sort((a, b) => a.id.localeCompare(b.id, "ko", { numeric: true }));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = sorted.filter((project) => {
    const hay = `${project.id} ${project.title}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
  const titleWords = intakeTitle.split(/[\s·,()/\-]+/).filter((word) => word.length >= 2);
  const similar = words.length
    ? []
    : sorted.filter((project) => titleWords.some((word) => project.title.includes(word)));
  const chosen = sorted.find((project) => project.id === target);
  const row = (project: Project) => (
    <li key={project.id}>
      <button type="button" className="merge-option" onClick={() => setTarget(project.id)}>
        <span className="merge-option-id">{project.id}</span>
        <span className="merge-option-title">{project.title}</span>
        <StatusBadge status={project.status} meta={meta} />
      </button>
    </li>
  );

  return (
    <div className="decision-panel">
      {kind === "merged" && (
        <div className="merge-picker">
          <span className="merge-picker-label">흡수할 과제</span>
          {chosen ? (
            <p className="merge-chosen">
              <b>{chosen.id}</b> {chosen.title} <StatusBadge status={chosen.status} meta={meta} />
              <button type="button" className="ghost small" onClick={() => setTarget("")}>
                다시 고르기
              </button>
            </p>
          ) : (
            <>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="과제명·번호의 낱말 — 띄어 쓰면 모두 든 과제만 (예: 온도 예측)"
                aria-label="흡수할 과제 찾기"
                disabled={projects === null}
                autoFocus
              />
              {projects === null && <p className="hint">불러오는 중…</p>}
              {projects !== null && projects.length === 0 && !error && (
                <p className="hint">끝나지 않은 과제가 없습니다 — 병합은 진행 중인 과제에 잇는 것입니다.</p>
              )}
              {similar.length > 0 && (
                <>
                  <p className="hint merge-group">접수 제목과 낱말이 겹치는 과제</p>
                  <ul className="merge-list">{similar.map(row)}</ul>
                  <p className="hint merge-group">전체 (과제 번호순)</p>
                </>
              )}
              {projects !== null && projects.length > 0 && (
                <ul className="merge-list">
                  {matches.length === 0 ? <li className="hint">맞는 과제가 없습니다.</li> : matches.map(row)}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      <label>
        {/* 필수 표시 * (TODO 214 U1) */}
        {STATUS_LINES[kind]} {required ? "사유 *" : "메모"}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={prompts[kind]} rows={2} />
      </label>
      {error && <p className="error form-error">{error}</p>}
      <div className="form-actions">
        {/* 단추가 꺼진 까닭은 단추 옆에 (TODO 214 U1 · U2) — 단추는 오른쪽(308) */}
        {why && <span className="hint warn-text decision-why form-warn">{why}</span>}
        <button className="ghost" onClick={onCancel} disabled={busy}>
          취소
        </button>
        <button
          disabled={busy || Boolean(why)}
          title={why ?? undefined}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm(note.trim(), target || undefined);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {STATUS_LINES[kind]}(으)로 정리
        </button>
      </div>
    </div>
  );
}
