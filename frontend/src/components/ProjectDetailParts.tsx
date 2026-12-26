import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, errorText, OFFLINE_MESSAGE } from "../api";
import { renderMarkdown } from "../markdown";
import { notifyError } from "../notify";
import { toggleTask } from "../mdEdit";
import type { Report } from "../types";
import LoadError from "./LoadError";
import ReportEditor from "./ReportEditor";
import { keepInView } from "../util";
import type { DetailView } from "./ProjectDetailState";



/**
 * 일 화면에서 편집을 닫거나 확정 · 해제해 배치가 바뀔 때 다루던 것을 화면에 남긴다 (가정용 TODO 92).
 * 여는 쪽은 편집기가 스스로 그 자리로 온다(scrollEditorIntoView). 일지 편집을 닫는 것은 ProjectDetailState 가 맡는다.
 */
export function KeepPlace({ v }: { v: DetailView }) {
  const now = {
    side: v.editingSide, report: v.openReport, creating: v.creatingEntry, entry: v.editingEntryId,
    overview: v.editingOverview, form: v.editingProject || v.cloneDraft !== null,
  };
  const last = useRef(now);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = now;
    const el = (id: string) => document.getElementById(id);
    if (was.form && !now.form) window.scrollTo({ top: 0, behavior: "instant" });   // 정보 수정 · 이 일로 새 일 — 누른 단추가 있던 머리로
    else if (was.overview && !now.overview) keepInView(el("detail-overview"));
    else if (was.creating && !now.creating) keepInView(el("detail-entries"));
    else if (was.report !== null && now.report === null) keepInView(el("detail-reports"));
    else if (was.side !== now.side && now.report !== null && was.report === now.report && !now.creating && now.entry === null && was.entry === null && !now.overview)
      keepInView(el("detail-report-editor"));   // 열어 둔 정리를 확정 · 해제
  });
  return null;
}

export function ReportEditorLoader({
  reportId,
  dirName,
  audiences,
  onChanged,
  onClose,
  onDeleted,
  docPath,
  registerCloseGuard,
}: {
  reportId: number;
  dirName?: string;
  audiences: string[];
  onChanged: () => void;
  onClose: () => void;
  onDeleted: () => void;
  docPath?: string;
  registerCloseGuard?: (guard: (() => Promise<boolean>) | null) => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);

  // 못 읽으면 말한다 (TODO 209 ②) — 전에는 삼켜서 정리를 눌러도 아무 일도 안 일어났다.
  // 처음 열 때는 그 자리에 사유와 [다시 시도], 열린 뒤 다시 읽다 실패하면 알림만(편집 중인 글은 그대로).
  const reload = useCallback(() => {
    setError(null);
    api
      .getReport(reportId)
      .then((row) => {
        shown.current = true;
        setReport(row);
      })
      .catch((err: Error) => {
        if (shown.current) notifyError(err.message);
        else setError(err.message);
      });
  }, [reportId]);

  useEffect(reload, [reload]);

  if (!report) return error ? <LoadError message={`정리를 열지 못했습니다 — ${error}`} onRetry={reload} /> : null;
  return (
    <ReportEditor
      // 정리마다 새로 세운다 — 앞 정리의 장부 · 저장 표시가 다음 정리로 새지 않게 (TODO 213)
      key={report.id}
      registerCloseGuard={registerCloseGuard}
      report={report}
      dirName={dirName}
      audiences={audiences}
      onChanged={() => {
        reload();
        onChanged();
      }}
      onClose={onClose}
      onDeleted={onDeleted}
      docPath={docPath}
    />
  );
}

/**
 * 본문에서 쓰지 않는 첨부를 보관함으로 (TODO 204 · 197). api.ts 에 아직 없어 같은 규칙(오류 문구 · 연결 실패)으로 여기서 부른다.
 * 404 — 없는 일, 423 — 다른 프로그램이 파일을 쓰는 중. 정리 자료는 서버가 옮기지 않는다.
 */
export async function cleanupOrphans(projectId: string): Promise<{ moved: number; names: string[] }> {
  let response: Response;
  try {
    response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/attachments/cleanup`, { method: "POST" });
  } catch {
    throw new Error(OFFLINE_MESSAGE);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(errorText(response.status, body));
  }
  return (await response.json()) as { moved: number; names: string[] };
}

/** 마크다운 본문 — 변환은 글이 바뀔 때만 (TODO 212). 개요를 치거나 이 일에서 찾을 때 기록 100건을 매번 다시 바꾸지 않게. */
export const MarkdownBody = memo(function MarkdownBody({ text, base, onToggleTask }: { text: string; base?: string; onToggleTask?: (next: string, line: number) => Promise<unknown> }) {
  const tasks = Boolean(onToggleTask);
  // 325 — 저장하고 다시 읽는 동안은 다른 체크박스를 받지 않는다. 받으면 아직 옛 글로 계산해 앞의 체크를 되돌리거나
  // 옛 수정 시각을 보내 내 저장에 내가 걸렸다(빠르게 두 번 누를 때)
  const busy = useRef(false);
  const html = useMemo(() => renderMarkdown(text, base, { tasks }), [text, base, tasks]);
  // 321 2단계 — 읽기 화면에서 할 일 체크박스를 누르면 그 줄의 [ ] ↔ [x] 한 글자만 바꿔 저장(부르는 쪽이)
  return (
    <div className="markdown" dangerouslySetInnerHTML={{ __html: html }}
      onClick={onToggleTask ? (event) => {
        const box = (event.target as HTMLElement).closest("input.task-box") as HTMLInputElement | null;
        if (!box) return;
        if (busy.current) { event.preventDefault(); return; }
        const line = Number(box.dataset.taskLine);
        const next = toggleTask(text, line);
        if (next === null) { event.preventDefault(); return; }
        busy.current = true;
        void onToggleTask(next, line).finally(() => { busy.current = false; });
      } : undefined} />
  );
});

/** 단계 칸 머리의 연도 — 그 단계 일들의 시작 ~ 끝 연도 (TODO 176) */
export function stageYears(items: { start_date?: string | null; end_date?: string | null; missing?: boolean }[]): string {
  const years = items
    .filter((item) => !item.missing)
    .flatMap((item) => [item.start_date, item.end_date])
    .filter((text): text is string => Boolean(text && /^\d{4}/.test(text)))
    .map((text) => Number(text.slice(0, 4)));
  if (years.length === 0) return "";
  const first = Math.min(...years);
  const last = Math.max(...years);
  return first === last ? String(first) : `${first}~${String(last).slice(2)}`;
}

/** 340 — 머리 숫자를 누르면 그 부분으로(주소는 #/… 라 링크 대신 굴린다). 머리가 고정이라 그만큼 띄운다 */
export function jumpTo(id: string) {
  // 가정용 TODO 47 — 휴대폰은 구역이 탭 뒤에 있다. 먼저 그 탭을 열어 달라고 알리고(일 화면이 듣는다), 그려진 뒤에 굴린다
  window.dispatchEvent(new CustomEvent(DETAIL_SECTION_EVENT, { detail: id }));
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (!target) return;
    const tabs = document.querySelector(".detail-tabs") as HTMLElement | null;
    const header = document.querySelector(".app-header") as HTMLElement | null;
    // 휴대폰은 머리가 따라오지 않고 탭 줄이 위에 붙는다 — 그 높이만큼 띄운다
    const lead = tabs ? tabs.offsetHeight : header?.offsetHeight ?? 0;
    const top = target.getBoundingClientRect().top + window.scrollY - lead - 12;
    window.scrollTo({ top, behavior: "smooth" });
  }));
}

/** 일 화면의 구역으로 가 달라는 알림 — `detail` 은 구역 id(detail-entries · detail-overview · detail-people · detail-files · detail-reports) */
export const DETAIL_SECTION_EVENT = "detail-section";

/** 383 — 일지 본문을 "본문" 과 끝의 메모 · 답 덩어리로 나눈다. 메모 줄이 본문 중간에 섞여 있으면 나누지 않는다(그대로 그림) */
export type MemoMark = { kind: "memo" | "answer"; date: string; by: string; text: string; index: number };
const MEMO_LINE = /^> (💬 \*\*(?:팀장 )?메모\*\*|↳ \*\*답\*\*) \((\d{4}-\d{2}-\d{2}) · ([^)]*)\) ?(.*)$/;
export function splitMemos(body: string | null | undefined): { main: string; tail: string; marks: MemoMark[] } {
  const text = body ?? "";
  const lines = text.split("\n");
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (line === "" || MEMO_LINE.test(line)) start = i;
    else break;
  }
  const tailLines = lines.slice(start);
  const marks: MemoMark[] = [];
  tailLines.forEach((line) => {
    const found = MEMO_LINE.exec(line.trim());
    if (found) marks.push({ kind: found[1].startsWith("💬") ? "memo" : "answer", date: found[2], by: found[3].trim(), text: found[4].trim(), index: marks.length });
  });
  // 본문 중간에도 메모 줄이 있으면(손으로 옮김) 번호가 어긋난다 — 나누지 않는다
  const inMain = lines.slice(0, start).some((line) => MEMO_LINE.test(line.trim()));
  if (marks.length === 0 || inMain) return { main: text, tail: "", marks: [] };
  return { main: lines.slice(0, start).join("\n").replace(/\s+$/, ""), tail: tailLines.join("\n"), marks };
}
