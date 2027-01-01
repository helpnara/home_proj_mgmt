import { useAutoGrow } from "../autoGrow";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import PopMenu from "./PopMenu";
import { api } from "../api";
import { attempt, useNotifyError } from "../notify";
import { clockNow, discardQuestion, dropDraft, loadDraft, useDraftKeeper, useEditLedger, useUnsaved, NO_CHANGE } from "../unsaved";
import { EditingNow } from "../presence";
import MdToolbar from "./MdToolbar";
import { filesBase, renderMarkdown } from "../markdown";
import { copyAsExcelCell, copyAsPlainText, toPlainText } from "../plaintext";
import { COPY_FAILED } from "../clipboard";
import { isReadonly } from "../readonly";
import { canEditProject } from "../me";
import type { Report } from "../types";
import type { Attachment } from "../upload";
import { formatBytes, formatRate, uploadAttachment } from "../upload";
import PasteOfferBar from "./PasteOffer";
import { type PasteOffer, handleEditorPaste, spliceAtCaret } from "../table";
import { placeImages } from "../pasteImages";
import { scrollEditorIntoView, formatDate } from "../util";
import AttachmentList from "./AttachmentList";
import XlsxPreview from "./XlsxPreview";
import PreviewToggle, { usePreview } from "./PreviewToggle";
import AiPromptPanel from "./AiPromptPanel";
import ReportDiff from "./ReportDiff";
import VersionPanel from "./VersionPanel";
import { REPORT_DRAFT_DAYS, REPORT_FREEZE_AHEAD_DAYS, addDays, reportDateProblem, today } from "../inputRules";
import InlineRetry from "./InlineRetry";
import { TOUCH } from "../touch";
import PickChips, { listFor } from "./PickChips";

interface UploadState {
  key: string;
  name: string;
  loaded: number;
  total: number;
  startedAt: number;
  abort: () => void;
  error?: string;
}

interface Props {
  report: Report;
  dirName?: string;
  /** 받는 사람 자동완성 목록 */
  audiences: string[];
  onChanged: () => void;
  onClose: () => void;
  /** 지워졌을 때. onChanged 와 나눠 둔 이유는 아래 [삭제] 주석 참고. */
  onDeleted: () => void;
  /** 이 문서의 vault 기준 경로. 있으면 [이전 버전]을 열 수 있다 (TODO 37-1). */
  docPath?: string;
  /**
   * 바깥(일 화면의 정리 목록)이 이 편집기를 닫기 전에 물어볼 길 (TODO 211 ④ · 213 ⑥) — 다른 정리를 누르거나
   * 새 초안을 만들 때. 받은 함수는 [닫기] 와 같이 묻고(버리면 이번에 올린 첨부를 지우고) 닫아도 되는지 돌려준다.
   */
  registerCloseGuard?: (guard: (() => Promise<boolean>) | null) => void;
}

export default function ReportEditor({ report, dirName, audiences, onChanged, onClose, onDeleted, docPath, registerCloseGuard }: Props) {
  const [showVersions, setShowVersions] = useState(false);
  const [body, setBody] = useState(report.body ?? "");
  const [audience, setAudience] = useState(report.audience ?? "");
  const [cleared, setCleared] = useState<string | null>(null);   // [내용 비우기] 로 비운 글 — 되돌릴 수 있게
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [previewing, setPreviewing] = useState<Attachment | null>(null);
  // 정리일. 초안일 때만 고칠 수 있다 — 확정된 정리의 날짜는 "언제 정리했는가"라는 사실이다.
  const [reportDate, setReportDate] = useState(report.report_date);
  // 정리 자리에서 받은 지시 (TODO 107). 확정된 정리에만 적고, 본문과 따로 저장한다.
  const [feedback, setFeedback] = useState(report.feedback ?? "");
  const [feedbackTouched, setFeedbackDirty] = useState(false);
  const feedbackDirty = feedbackTouched && feedback !== (report.feedback ?? "");
  const [preview, togglePreview] = usePreview();
  // "지난주와 뭐가 달라졌나" — 정리 자리에서 가장 많이 받는 질문이다.
  const [showDiff, setShowDiff] = useState(false);
  // AI 에게 넘길 글. 곧바로 복사하지 않고 **먼저 보여 준다** (TODO 71).
  const [showPrompt, setShowPrompt] = useState(false);
  const [touched, setDirty] = useState(false);
  // 가정용 TODO 82 (기업용 525) — 건드렸어도 되돌려 처음과 같으면 고친 것이 아니다
  const dirty = touched && (body !== (report.body ?? "") || audience !== (report.audience ?? "") || (reportDate || report.report_date) !== report.report_date);
  // 편집 한 번의 장부 (TODO 213 ⑥) — 이번에 올린 정리 자료 · 지우기로 한 정리 자료(첨부 번호)
  const ledger = useEditLedger<number>();
  // 이 편집에서 마지막으로 저장한 때 — 버릴 때 "마지막 저장 이후" 로 묻는다
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  const rootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(textareaRef, body);
  const [pasteOffer, setPasteOffer] = useState<PasteOffer | null>(null);
  const closeOffer = useCallback(() => setPasteOffer(null), []);

  // 정리 문서를 열면 좌측 칸이 맨 위로 올라온다. 문서가 있는 자리로 데려간다.
  useEffect(() => scrollEditorIntoView(rootRef.current), []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const base = filesBase(dirName, report.doc_dir);
  const frozen = report.frozen;
  // 읽기 전용 공유 (TODO 208) — 초안이라도 확정본처럼 **스냅숏**으로 보인다. 고치는 칸 · 저장 · 확정 해제 · 지시사항이 없고
  // Ctrl+S 도 아무 일도 하지 않는다. 복사 단추는 남는다 — 공유의 쓸모가 그것이다.
  // 가정용 TODO 38 — 구성원은 담당인 일의 정리만 쓴다. 남이 담당인 일의 정리는 읽기만(읽기 전용 공유와 같은 모양)
  const notOwner = !isReadonly() && !canEditProject(report.project_id);
  const readonly = isReadonly() || notOwner;
  const editable = !frozen && !readonly;
  // 가정용 TODO 89 — 확정된 정리(와 읽기만인 정리)는 칸을 잠그는 대신 글로 보인다. 확정 뒤에도 고칠 수 있는 둘은 부를 때만 칸이 된다
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // 정리일 검사 (TODO 214 D5 · U10) — 바꾼 날짜만 본다(예전 정리의 날짜는 그대로 둔다). 비우면 원래 날짜로 남는다
  const todayDay = today();
  const dateError = editable && reportDate && reportDate !== report.report_date ? reportDateProblem(reportDate) : null;
  // 확정은 정리일이 오늘보다 1주 넘게 뒤면 막는다 — 미래 날짜로 확정하면 그 일이 함께 돌아볼 일에서 영영 빠졌다
  const effectiveDate = reportDate || report.report_date;
  const freezeLimit = addDays(todayDay, REPORT_FREEZE_AHEAD_DAYS);
  const freezeBlocked =
    effectiveDate > freezeLimit
      ? `정리일(${effectiveDate})이 오늘보다 ${REPORT_FREEZE_AHEAD_DAYS}일 넘게 뒤라 아직 확정할 수 없습니다 — 정리한 뒤 확정합니다.`
      : null;

  // 333 — 못 불러오면 "정리 자료 0건"으로 보이지 않게
  const [attachError, setAttachError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api.listReportAttachments(report.id).then((rows) => { setAttachments(rows); setAttachError(null); })
      .catch((err: Error) => setAttachError(err.message));
  }, [report.id]);

  useEffect(refresh, [refresh]);
  // 서버 본문으로 맞추기 (TODO 211 ⑤) — 전에는 저장 뒤 다시 읽은 본문이 오면 무조건 덮어써,
  // Ctrl+S 직후 계속 친 글자가 왕복 사이에 조용히 사라졌다. 이제는 **다른 정리로 바뀌었거나, 고친 것이 없을 때**만 맞춘다.
  // [이전 버전] 으로 되돌린 때는 되돌린 글이 보여야 하므로 forceSync 로 덮어쓴다.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const forceSync = useRef(false);
  const shownId = useRef(report.id);
  useLayoutEffect(() => {
    const switched = shownId.current !== report.id;
    shownId.current = report.id;
    if (switched || forceSync.current || !dirtyRef.current) {
      forceSync.current = false;
      setBody(report.body ?? "");
      if (switched) setDirty(false);
    }
  }, [report.id, report.body]);
  // 쓰던 정리 — 떠날 때 묻고, 임시 보관한다 (TODO 162). 확정된 정리는 본문을 고칠 수 없으니 빼고.
  const draftKey = `report:${report.id}`;
  const [restored, setRestored] = useState(false);
  // 지시사항 칸은 **확정된 정리에만** 있다 — 떠남 경고를 `!frozen` 에 묶어 두니 절대 안 떴다 (TODO 207).
  // 읽기 전용 공유에서는 고칠 칸이 없으니 묻지 않는다 (208).
  // 올린 · 지우기로 한 정리 자료가 있어도 묻는다 — 떠날 때는 지우지 않는다(임시 보관이 그 첨부를 가리킨다, TODO 213)
  useUnsaved(draftKey, !readonly && (frozen ? feedbackDirty : dirty || !ledger.empty));
  useDraftKeeper(editable ? draftKey : null, body, body === (report.body ?? ""));
  useEffect(() => {
    if (!editable) return;
    let alive = true;
    const original = report.body ?? "";
    void loadDraft<string>(draftKey, (content) => content === original).then((kept) => {
      if (!alive || typeof kept !== "string") return;
      setBody(kept);
      setDirty(true);
      setRestored(true);
    });
    return () => {
      alive = false;
    };
    // 문서를 바꿔 열 때만 — 저장해서 본문이 바뀐 것은 되살릴 일이 아니다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report.id]);
  // 지시사항도 임시 보관한다 (TODO 207) — 회의 직후 받은 지시를 적다 다른 정리를 눌러도 남는다.
  // 서버가 받는 열쇠 모양은 `report:<번호>` 뿐이고, 확정된 정리에서는 본문 보관이 꺼져 있어 그 열쇠가 비어 있다.
  // 본문(글 하나)과 섞이지 않게 `{ feedback }` 묶음으로 둔다 — 확정을 풀어 본문 보관이 되살아나도 글이 아니면 무시한다.
  const [feedbackRestored, setFeedbackRestored] = useState(false);
  const feedbackOriginal = report.feedback ?? "";
  useDraftKeeper(frozen && !readonly ? draftKey : null, { feedback }, feedback === feedbackOriginal, feedbackOpen);
  useEffect(() => {
    if (!frozen || readonly) return;
    let alive = true;
    const original = report.feedback ?? "";
    void loadDraft<{ feedback?: unknown }>(
      draftKey,
      (content) => typeof content !== "object" || content === null || content.feedback === original,
    ).then((kept) => {
      if (!alive || !kept || typeof kept.feedback !== "string") return;
      setFeedback(kept.feedback);
      setFeedbackDirty(true);
      setFeedbackRestored(true);
      setFeedbackOpen(true);   // 되살린 글이 보여야 한다
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report.id]);
  useLayoutEffect(() => setAudience(report.audience ?? ""), [report.id, report.audience]);
  useLayoutEffect(() => setReportDate(report.report_date), [report.id, report.report_date]);
  useLayoutEffect(() => {
    setFeedback(report.feedback ?? "");
    setFeedbackDirty(false);
  }, [report.id, report.feedback]);
  useLayoutEffect(() => { setAudienceOpen(false); setFeedbackOpen(false); setCleared(null); }, [report.id, frozen]);

  async function save(): Promise<void> {
    // 보낸 글을 잡아 둔다 — 왕복 사이에 더 쳤으면 "저장 안 됨" 이 그대로 남아야 한다 (TODO 211 ⑤)
    const sent = bodyRef.current;
    // 정리일은 초안일 때만 보낸다. 바뀌면 서버가 문서 폴더도 함께 옮긴다.
    await api.updateReport(report.id, {
      body: sent,
      audience,
      ...(frozen ? {} : { report_date: reportDate }),
    });
    if (bodyRef.current === sent) setDirty(false);
    // 지우기로 한 정리 자료는 저장할 때 지운다. 이번에 올린 것은 이제 저장된 것이다 (TODO 213 ③)
    await ledger.commit((id) => api.deleteAttachment(id));
    setLastSavedAt(clockNow());
    refresh();
    onChanged();
  }

  // [저장] 이 요청 중이면 다시 누르지 못한다 — 두 번 누르면 PATCH 두 번 (TODO 209 ④)
  const saving = useRef(false);
  async function runSave(): Promise<void> {
    if (saving.current) return;
    // 서버가 거절할 날짜면 보내지 않는다 — 칸 옆에 이유가 있다 (TODO 214 U2)
    if (dateError) {
      setError(dateError);
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      await save();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  /**
   * 닫아도 되나 — [닫기] · 다른 정리 열기 · 새 초안 (TODO 211 ④ · 213 ⑥). 진행일지 편집기와 같은 규칙:
   * 고친 것이나 이 편집에서 먼저 서버에 쓴 것(첨부)이 있으면 사실대로 묻고, 버리면 이번에 올린 첨부를 지운다.
   * 지우기로 한 첨부는 그대로 둔다. 메뉴 이동으로 떠날 때는 묻기만 하고 지우지 않는다(임시 보관이 남는다).
   */
  async function confirmClose(): Promise<boolean> {
    if (readonly) return true;
    if (frozen) {
      if (feedbackDirty && !window.confirm(discardQuestion({ what: "부탁을" }))) return false;
      if (feedbackDirty) dropDraft(draftKey);
      return true;
    }
    if (!dirty && ledger.empty) return true;
    if (
      !window.confirm(
        discardQuestion({
          what: "정리를",
          savedAt: lastSavedAt,
          uploaded: ledger.uploaded.length,
          doomed: ledger.doomedExisting.length,
        }),
      )
    )
      return false;
    for (const upload of uploads) if (!upload.error) upload.abort();
    await ledger.rollback((id) => api.deleteAttachment(id));
    dropDraft(draftKey);
    return true;
  }
  const confirmCloseRef = useRef(confirmClose);
  confirmCloseRef.current = confirmClose;
  useEffect(() => {
    if (!registerCloseGuard) return;
    registerCloseGuard(() => confirmCloseRef.current());
    return () => registerCloseGuard(null);
  }, [registerCloseGuard]);

  /** 초안에 딸려 온 "진행 내용"만 지우고 정리 글 뼈대는 남긴다. */
  function clearProgressSection() {
    if (!window.confirm("초안에 붙어 온 '진행 내용'을 지울까요? 요약·특이사항·다음 계획은 남습니다.")) {
      return;
    }
    setBody((prev) => {
      const start = prev.indexOf("## 진행 내용");
      if (start < 0) return prev;
      const rest = prev.slice(start + 1);
      const nextHeading = rest.indexOf("\n## ");
      return nextHeading < 0 ? prev.slice(0, start).trimEnd() + "\n" : prev.slice(0, start) + rest.slice(nextHeading + 1);
    });
    setDirty(true);
  }

  function insertAtCursor(snippet: string) {
    const textarea = textareaRef.current;
    const start = textarea ? textarea.selectionStart : body.length;
    // 빈 칸이면 앞뒤에 빈 줄을 더하지 않는다
    setBody((prev) => (prev.trim() ? `${prev.slice(0, start)}\n${snippet}\n${prev.slice(start)}` : `${snippet.trim()}\n`));
    setDirty(true);
  }

  async function handleFiles(files: File[]) {
    for (const file of files) {
      const key = `${file.name}-${Date.now()}`;
      const handle = uploadAttachment(`/api/reports/${report.id}/attachments`, file, (loaded, total) =>
        setUploads((prev) => prev.map((item) => (item.key === key ? { ...item, loaded, total } : item))),
      );
      setUploads((prev) => [
        ...prev,
        { key, name: file.name, loaded: 0, total: file.size, startedAt: Date.now(), abort: handle.abort },
      ]);
      try {
        const saved = await handle.promise;
        // 이번 편집에서 올린 것 — 버리면 지운다(같은 파일을 돌려받은 것은 남의 것이라 빼고) (TODO 213 ⑥)
        if (!saved.deduplicated) ledger.addUploaded(saved.id);
        setUploads((prev) => prev.filter((item) => item.key !== key));
        refresh();
      } catch (err) {
        setUploads((prev) =>
          prev.map((item) => (item.key === key ? { ...item, error: (err as Error).message } : item)),
        );
      }
    }
  }

  async function copy(kind: "excel" | "plain") {
    const text = toPlainText(body);
    // 공유 주소(비보안 컨텍스트)에서는 clipboard API 가 없다 — 폴백으로 넣고, 안 되면 한국어로 안내 (TODO 208)
    const ok = kind === "excel" ? await copyAsExcelCell(text) : await copyAsPlainText(text);
    if (!ok) {
      setError(COPY_FAILED);
      return;
    }
    setError(null);
    setNotice(kind === "excel" ? "엑셀 한 칸에 붙여넣을 수 있게 복사했습니다." : "평문으로 복사했습니다.");
    window.setTimeout(() => setNotice(null), 4000);
  }

  const facts = (report.covers_from
    ? `포함 기간 ${formatDate(report.covers_from)} ~ ${formatDate(report.covers_to)} · 진행일지 ${report.entry_count}건`
    : "포함된 진행일지가 없습니다.") + (report.author ? ` · 작성 ${report.author}` : "");

  async function togglePrompt(): Promise<void> {
    if (showPrompt) {
      setShowPrompt(false);
      return;
    }
    // 비워 둔 채로 프롬프트를 다시 열면 저장하지 않는다 — 저장된 글(요약할 거리)까지 비워진다 (가정용 TODO 91)
    if (dirty && editable && body.trim()) {
      try {
        await save();
      } catch (err) {
        setError((err as Error).message);
        return;
      }
    }
    setShowPrompt(true);
  }

  return (
    <div
      ref={rootRef}
      className={`report-editor card${frozen ? " frozen" : ""}${readonly ? " readonly-snapshot" : ""}`}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (editable && (dirty || !ledger.empty)) void runSave(); // 읽기 전용이면 아무 일도 (208)
        }
      }}
      onDragOver={editable ? (event) => event.preventDefault() : undefined}
      onDrop={
        !editable
          ? undefined
          : (event) => {
              event.preventDefault();
              void handleFiles(Array.from(event.dataTransfer.files));
            }
      }
    >
      <EditingNow target={editable || feedbackOpen ? draftKey : null} />
      <div className="card-head">
        <h2>
          <span title={report.report_date}>{formatDate(report.report_date)}</span> 정리
          {frozen ? (
            <span className="frozen-tag">확정됨</span>
          ) : (
            <span className="draft-tag">작성 중</span>
          )}
          {readonly && !frozen && <span className="frozen-tag">{notOwner ? "읽기만 — 이 일의 담당 · 대표가 고칩니다" : "읽기 전용 공유 — 서버 PC 에서 고칩니다"}</span>}
        </h2>
        {/* 가정용 TODO 79 — 단추가 여덟이라 휴대폰에서 화면 한 장을 차지했다. 정리의 주된 흐름(초안 → AI 로 요약)에 쓰는
            [AI 요약 프롬프트] 와 [닫기] 만 남기고, 나머지 여섯은 [⋯] 에 묶음(보기 · 내보내기 · 고치기)으로. 휴대폰 · 아이패드 · PC 같은 모양 */}
        <div className="form-actions report-head-actions" style={{ margin: 0 }}>
          {/* 프롬프트는 **저장된 본문**으로 만든다(서버가 만든다). 고치던 중이면 먼저 저장해
              화면에 보이는 글과 복사되는 글이 어긋나지 않게 한다. [지난 정리 대비]와 같은 방식이다. */}
          {/* 가정용 TODO 89 — 확정된 뒤에는 요약할 차례가 지났다 — [⋯] 로 */}
          {!frozen && (
            <button
              className={showPrompt ? "ghost on" : "ghost"}
              title="AI 에게 넘길 글을 만들어 보여 줍니다. 이 도구가 AI 를 부르지는 않습니다."
              onClick={() => void togglePrompt()}
            >
              AI 요약 프롬프트
            </button>
          )}
          <PopMenu label="⋯" title="더 보기 — 지난 정리 대비 · 이전 버전 · 인쇄 · 복사 · 진행 내용 비우기" buttonClass={showDiff || showVersions ? "ghost report-more on" : "ghost report-more"} testid="report-more">
            <p className="pop-head">보기</p>
            <button type="button" className="pop-item" title="직전에 확정한 정리와 비교합니다." onClick={() => setShowDiff((prev) => !prev)}>
              {showDiff ? "지난 정리 대비 닫기" : "지난 정리 대비"}
            </button>
            {docPath && (
              <button type="button" data-write className="pop-item" title="이 정리 문서의 이전 내용으로 되돌립니다." onClick={() => setShowVersions((prev) => !prev)}>
                {showVersions ? "이전 버전 닫기" : "이전 버전"}
              </button>
            )}
            <div className="pop-sep" role="separator" />
            <p className="pop-head">내보내기</p>
            {/* 359 (C11) — 이 정리만 깨끗하게 인쇄(새 창에 본문만 그려 인쇄 창을 연다) */}
            <button type="button" className="pop-item" data-testid="report-print" onClick={() => printReport(`${formatDate(report.report_date)} 정리`, renderMarkdown(body, base))}>
              이 정리 인쇄
            </button>
            <button type="button" className="pop-item" onClick={() => copy("excel")}>엑셀 셀로 복사</button>
            <button type="button" className="pop-item" onClick={() => copy("plain")}>평문 복사</button>
            {frozen && (
              <button type="button" className="pop-item" title="AI 에게 넘길 글을 만들어 보여 줍니다. 이 도구가 AI 를 부르지는 않습니다." onClick={() => void togglePrompt()}>
                {showPrompt ? "AI 요약 프롬프트 닫기" : "AI 요약 프롬프트"}
              </button>
            )}
            {frozen && !readonly && (
              <>
                <div className="pop-sep" role="separator" />
                <p className="pop-head">수정</p>
                <button type="button" data-write className="pop-item" onClick={() => setAudienceOpen(true)}>받는 사람 바꾸기</button>
                <button type="button" data-write className="pop-item" title="확정을 풀면 본문 · 정리일 · 정리 자료를 다시 고칠 수 있습니다."
                  onClick={async () => {
                    if (!window.confirm("확정을 해제하면 문서를 다시 고칠 수 있습니다. 해제할까요?")) return;
                    if (await attempt(() => api.unfreezeReport(report.id))) onChanged();
                  }}>
                  확정 해제
                </button>
              </>
            )}
            {editable && body.includes("## 진행 내용") && (
              <>
                <div className="pop-sep" role="separator" />
                <p className="pop-head">수정</p>
                <button type="button" data-write className="pop-item danger" onClick={clearProgressSection}>진행 내용 비우기</button>
              </>
            )}
          </PopMenu>
          <button
            className="ghost"
            onClick={async () => {
              // 고친 것이 있으면 묻는다 — 진행일지와 같은 규칙 (TODO 211 ④ · 213 ⑥)
              if (await confirmClose()) onClose();
            }}
          >
            닫기
          </button>
        </div>
      </div>

      {editable ? (
        <div className="report-meta">
          <label className="report-date-field">
            정리일
            <input
              type="date"
              value={reportDate}
              min={addDays(todayDay, -REPORT_DRAFT_DAYS)}
              max={addDays(todayDay, REPORT_DRAFT_DAYS)}
              onChange={(event) => {
                setReportDate(event.target.value);
                setDirty(true);
              }}
              aria-invalid={dateError ? true : undefined}
            />
            {!reportDate && <span className="hint">비우면 원래 날짜({formatDate(report.report_date)})</span>}
            {dateError && <span className="form-warn date-warn">{dateError}</span>}
          </label>
          <label>
            받는 사람 · 모임
            {/* 가정용 TODO 121 — 손가락 기기에서는 브라우저 목록을 떼고(칸 이름과 위 칸을 덮었다) 아래의 "쓰던 받는 사람" 칩으로 고른다 */}
            <input
              list={listFor("audience-options")}
              value={audience}
              onChange={(event) => {
                setAudience(event.target.value);
                setDirty(true);
              }}
              placeholder="예: 가족회의, 할머니"
            />
            <datalist id="audience-options">
              {audiences.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          {/* 자동완성 목록은 칸을 눌러야 뜨고 브라우저마다 모양이 달라, 있는 줄 모르고
              매번 손으로 치게 된다. 쓰던 것을 눌러서 넣게 한다 (진행일지 태그와 같은 방식). */}
          {audiences.length > 0 && (
            <div className="tag-suggest audience-suggest">
              <span className="muted">쓰던 받는 사람</span>
              {audiences
                .filter((name) => name !== audience)
                .slice(0, 8)
                .map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="tag-pick"
                    onClick={() => {
                      setAudience(name);
                      setDirty(true);
                    }}
                  >
                    {name}
                  </button>
                ))}
            </div>
          )}

          <span className="hint">{facts}</span>
        </div>
      ) : (
        <>
          <p className="report-facts" data-testid="report-facts">
            {report.audience && <><b>받는 사람</b> {report.audience} · </>}{facts}
          </p>
          {audienceOpen && frozen && !readonly && (
            <div className="report-meta">
              <label>
                받는 사람 · 모임
                <input list={listFor("audience-options")} value={audience} autoFocus onChange={(event) => setAudience(event.target.value)} placeholder="예: 가족회의, 할머니" />
                <PickChips options={audiences} value={audience} onPick={setAudience} label="쓰던 받는 사람" />
                <datalist id="audience-options">
                  {audiences.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
              <div className="form-actions">
                <button className="ghost small" onClick={() => { setAudience(report.audience ?? ""); setAudienceOpen(false); }}>취소</button>
                <button
                  className="small"
                  disabled={audience === (report.audience ?? "")}
                  title={audience === (report.audience ?? "") ? NO_CHANGE : undefined}
                  onClick={async () => {
                    if (!(await attempt(() => api.updateReport(report.id, { audience })))) return;
                    setAudienceOpen(false);
                    onChanged();
                  }}
                >
                  받는 사람 저장
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {docPath && showVersions && (
        <VersionPanel
          path={docPath}
          onRestored={() => {
            // 되돌린 글이 보여야 한다 — 고치던 중이어도 덮어쓴다 (211 ⑤ 의 예외)
            forceSync.current = true;
            onChanged();
          }}
        />
      )}

      {showDiff && <ReportDiff reportId={report.id} />}

      {showPrompt && <AiPromptPanel reportId={report.id} />}

      {frozen || readonly ? (
        <>
          <div className="markdown snapshot" dangerouslySetInnerHTML={{ __html: renderMarkdown(body, base) }} />
          {/* 정리 결과 · 지시사항 (TODO 107). 본문은 굳었지만 "그 자리에서 무슨 말을 들었는가"는
              정리가 끝난 뒤에야 적을 수 있다. 다음 초안이 이 칸을 맨 위에 물고 나온다.
              읽기 전용 공유에서는 적힌 것만 보인다 — 칸도 단추도 없다 (TODO 208). */}
          {frozen && readonly && (
            <section className="feedback-box" data-testid="report-feedback">
              <div className="feedback-head">
                <b>정리 결과 · 부탁</b>
                {report.feedback?.trim() ? (
                  report.feedback_done ? (
                    <span className="feedback-state done">답변함 · {report.feedback_done}</span>
                  ) : (
                    <span className="feedback-state open">답하지 않음</span>
                  )
                ) : (
                  <span className="hint">적힌 부탁이 없습니다.</span>
                )}
              </div>
              {report.feedback?.trim() && <p className="feedback-text snapshot-text">{report.feedback}</p>}
            </section>
          )}
          {frozen && !readonly && (
          <section className="feedback-box" data-testid="report-feedback">
            <div className="feedback-head">
              <b>정리 결과 · 부탁</b>
              {report.feedback?.trim() ? (
                report.feedback_done ? (
                  <span className="feedback-state done">답변함 · {report.feedback_done}</span>
                ) : (
                  <span className="feedback-state open">답하지 않음 — 다음 초안 맨 위에 딸려 갑니다</span>
                )
              ) : (
                <span className="hint">{feedbackOpen ? "비워 두면 아무 데도 나타나지 않습니다." : "가족회의에서 나온 부탁 · 질문 · 정한 것을 적어 둡니다."}</span>
              )}
            </div>
            {feedbackOpen ? (
            <textarea
              className="feedback-text"
              rows={3}
              value={feedback}
              placeholder="가족회의에서 나온 부탁 · 질문 · 정한 것"
              onChange={(event) => {
                setFeedback(event.target.value);
                setFeedbackDirty(true);
              }}
              onPaste={(event) => {
                // 지시가 엑셀 표로 오기도 한다 — 표만 받는다(첨부는 정리 자료 칸의 일) (TODO 137)
                const area = event.currentTarget;
                handleEditorPaste(event, {
                  onInsert: (text) => {
                    setFeedback((prev) => spliceAtCaret(area, prev, text));
                    setFeedbackDirty(true);
                  },
                });
              }}
            />
            ) : report.feedback?.trim() ? (
              <p className="feedback-text snapshot-text">{report.feedback}</p>
            ) : null}
            <div className="form-actions feedback-actions">
              {!feedbackOpen && (
                <button className="ghost small" data-write onClick={() => setFeedbackOpen(true)}>{report.feedback?.trim() ? "수정" : "부탁 적기"}</button>
              )}
              {feedbackOpen && (
              <>
              <button
                className="ghost small"
                disabled={busy}
                onClick={() => {
                  if (feedbackDirty && !window.confirm(discardQuestion({ what: "부탁을" }))) return;
                  if (feedbackDirty) dropDraft(draftKey);
                  setFeedback(report.feedback ?? "");
                  setFeedbackDirty(false);
                  setFeedbackRestored(false);
                  setFeedbackOpen(false);
                }}
              >
                취소
              </button>
              <button
                className="small"
                disabled={!feedbackDirty || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.updateReport(report.id, { feedback });
                    setFeedbackDirty(false);
                    dropDraft(draftKey); // 저장했으니 임시 보관은 지운다 (207)
                    setFeedbackRestored(false);
                    setFeedbackOpen(false);
                    onChanged();
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                부탁 저장
              </button>
              </>
              )}
              {!feedbackOpen && report.feedback?.trim() && (
                <button
                  className="ghost small"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api.feedbackDone(report.id, !report.feedback_done);
                      onChanged();
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {report.feedback_done ? "아직 답하지 않음으로" : "답변함"}
                </button>
              )}
            </div>
            {feedbackRestored && feedbackDirty && (
              <p className="hint restored">
                저장하지 않은 부탁을 복구했습니다.{" "}
                <button
                  className="ghost small"
                  onClick={() => {
                    dropDraft(draftKey);
                    setFeedback(report.feedback ?? "");
                    setFeedbackDirty(false);
                    setFeedbackRestored(false);
                  }}
                >
                  복구한 내용 버리기
                </button>
              </p>
            )}
          </section>
          )}
        </>
      ) : (
        <>
        <div className="md-zone">
          <MdToolbar target={textareaRef} />
          <PreviewToggle on={preview} onToggle={togglePreview}>
            {/* 가정용 TODO 91 — AI 가 준 글을 붙여 넣기 전에 비운다(휴대폰에서 글 전체를 골라 지우기 어렵다). 묻지 않는 대신 바로 되돌릴 수 있다 */}
            {!body.trim() && cleared !== null ? (
              <button type="button" className="ghost small" data-testid="report-clear" onClick={() => { setBody(cleared); setDirty(true); setCleared(null); }}>
                비운 내용 되돌리기
              </button>
            ) : (
              <button type="button" className="ghost small" data-testid="report-clear" disabled={!body.trim()}
                title="글 칸을 비웁니다. [저장] 하기 전에는 원래 글이 그대로 남아 있습니다."
                onClick={(event) => {
                  const zone = event.currentTarget.closest(".md-zone");
                  setCleared(body); setBody(""); setDirty(true);
                  textareaRef.current?.focus({ preventScroll: true });
                  // 긴 글이 사라지면 칸이 짧아진다 — 단추 줄부터 빈 칸까지 보이게
                  requestAnimationFrame(() => scrollEditorIntoView(zone as HTMLDivElement | null));
                }}>
                내용 비우기
              </button>
            )}
          </PreviewToggle>
          <div className={preview ? "split" : "split solo"}>
            <textarea
              ref={textareaRef}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setDirty(true);
              }}
              onPaste={(event) =>
                // 정리 문서야말로 엑셀 표를 그대로 옮겨 오는 일이 잦다 — 표가 그림보다 먼저다 (TODO 137)
                handleEditorPaste(event, {
                  onInsert: (text) => {
                    insertAtCursor(text);
                    setDirty(true);
                  },
                  onFiles: (files) => void handleFiles(files),
                  onOffer: setPasteOffer,
                  // 섞인 붙여넣기의 그림은 그 자리에 — 정리 자료로 올리고 본문에 링크 (TODO 225)
                  onImages: (jobs, spare) =>
                    void placeImages(
                      jobs,
                      spare,
                      async (file) => {
                        const saved = await uploadAttachment(`/api/reports/${report.id}/attachments`, file, () => undefined).promise;
                        if (!saved.deduplicated) ledger.addUploaded(saved.id);
                        refresh();
                        return saved.markdown;
                      },
                      (marker, text) => {
                        setBody((prev) => prev.replace(marker, text));
                        setDirty(true);
                      },
                    ),
                })
              }
              spellCheck={false}
            />
            {preview && (
              <div className="preview markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(body, base) }} />
            )}
          </div>
        </div>
        </>
      )}

      <PasteOfferBar
        offer={pasteOffer}
        area={textareaRef.current}
        setValue={(next) => {
          setBody(next);
          setDirty(true);
        }}
        onFiles={(files) => void handleFiles(files)}
        onClose={closeOffer}
      />

      {uploads.length > 0 && (
        <ul className="uploads">
          {uploads.map((upload) => {
            const percent = upload.total ? Math.round((upload.loaded / upload.total) * 100) : 0;
            const elapsed = (Date.now() - upload.startedAt) / 1000;
            return (
              <li key={upload.key} className={upload.error ? "upload-error" : undefined}>
                <div className="upload-head">
                  <span className="upload-name">{upload.name}</span>
                  <span className="muted">
                    {upload.error
                      ? upload.error
                      : `${formatBytes(upload.loaded)} / ${formatBytes(upload.total)} · ${formatRate(
                          elapsed > 0 ? upload.loaded / elapsed : 0,
                        )}`}
                  </span>
                  {!upload.error && (
                    <button className="ghost small" onClick={upload.abort}>
                      취소
                    </button>
                  )}
                </div>
                <div className="progress">
                  <div className="progress-bar" style={{ width: `${percent}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 붙인 것이 없는 확정 정리에는 빈 칸을 두지 않는다 (가정용 TODO 89) */}
      {(editable || attachError || attachments.length > 0) && (
      <div className="attachment-panel">
        {attachError && <InlineRetry what="정리 자료 목록" message={attachError} onRetry={refresh} />}
        <div className="card-head">
          <h3>정리 자료 ({attachError ? "?" : attachments.length})</h3>
          {editable && (
            <div className="attach-actions">
              <span className="hint">{TOUCH ? "사진 · 엑셀 파일을 골라 붙입니다." : "엑셀·이미지를 끌어다 놓아도 됩니다."}</span>
              <button className="attach-button" onClick={() => fileInputRef.current?.click()}>
                📎 파일 첨부
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  void handleFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </div>
          )}
        </div>
        {/* 확정된 정리의 첨부는 지우지 않는다 — 그 문서는 "그때 무엇을 정리했는가" 다
            (본문·삭제를 막는 것과 같은 이유, TODO 103-F). 확정을 풀면 지울 수 있다. */}
        {/* 편집기 안의 [삭제] 는 "지울 예정" 으로만 — [저장] 할 때 지우고, 버리면 아무 일도 없다 (TODO 213 ③ ⑥) */}
        <AttachmentList
          attachments={attachments}
          onPreview={(attachment) => setPreviewing(attachment)}
          onInsert={editable ? (attachment) => insertAtCursor(attachment.markdown) : undefined}
          pending={editable ? (attachment) => ledger.isDoomed(attachment.id) : undefined}
          onRestore={editable ? (attachment) => ledger.toggleDoomed(attachment.id) : undefined}
          onDelete={
            !editable
              ? undefined
              : (attachment) => {
                  // 본문에서 쓰이는 중이면 그 사실을 말해 준다 (TODO 129). 막지는 않는다 — 급할 때 못 쓴다.
                  const stored = attachment.rel_path.split("/").pop() ?? "";
                  const used = stored !== "" && body.includes(stored);
                  if (
                    used &&
                    !window.confirm(
                      `${attachment.orig_name} 은(는) 본문에서 쓰이는 중입니다. 지우면 그 자리가 깨집니다.\n\n[저장] 할 때 지우도록 표시할까요?`,
                    )
                  )
                    return;
                  ledger.toggleDoomed(attachment.id);
                }
          }
        />
        {editable && ledger.doomed.length > 0 && (
          <p className="hint pending-note">지울 예정인 정리 자료 {ledger.doomed.length}건은 [저장] 할 때 삭제 보관함으로 옮깁니다.</p>
        )}
      </div>
      )}

      {restored && dirty && (
        <p className="hint restored">
          저장하지 않은 작성 중 내용을 복구했습니다.{" "}
          <button
            className="ghost small"
            onClick={() => {
              dropDraft(draftKey);
              setBody(report.body ?? "");
              setDirty(false);
              setRestored(false);
            }}
          >
            복구한 내용 버리기
          </button>
        </p>
      )}
      {notice && <p className="hint notice">{notice}</p>}

      {/* 읽기 전용 공유에는 저장 · 확정 · 확정 해제가 없다 — 눌러 봐야 403 이다 (TODO 208) */}
      {editable && (
      <div className="editor-footer">
        <span className="muted save-state">
          {dirty || !ledger.empty ? "저장 안 됨" : lastSavedAt ? `${lastSavedAt} 저장됨` : ""}
        </span>
        <div className="form-actions">
            <>
              {/* 확정이 꺼진 까닭은 단추 줄에 (TODO 214 U2) */}
              {(freezeBlocked || dateError) && <span className="form-warn freeze-why">{freezeBlocked ?? dateError}</span>}
              {/* 초안을 잘못 만들었을 때 만든 자리에서 바로 지운다. 지금까지는 편집기를 닫고
                  일 화면의 정리 이력 목록까지 가야 했다. 확정된 정리에는 두지 않는다 —
                  그 문서는 "언제 무엇을 정리했는가"라는 기록이라, 확정을 먼저 풀어야 한다. */}
              <button
                className="ghost danger"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("이 정리 초안을 삭제 보관함으로 옮길까요?\n\n설정 → [보관과 백업] → 삭제 보관함에서 되돌릴 수 있습니다."))
                    return;
                  setBusy(true);
                  try {
                    await api.deleteReport(report.id);
                    // onChanged 를 쓰면 안 된다 — 그쪽은 "바뀌었으니 이 정리를 다시 읽어라"
                    // 라는 뜻이라, 방금 지운 문서를 다시 불러 404 가 난다.
                    onDeleted();
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                삭제
              </button>
              <button
                data-write
                className="ghost"
                disabled={busy || (!dirty && ledger.empty) || Boolean(dateError)}
                title={dateError ?? (!dirty && ledger.empty ? NO_CHANGE : undefined)}
                onClick={() => void runSave()}
              >
                {busy ? "저장 중…" : "저장"}
              </button>
              <button
                className="commit"
                disabled={busy || Boolean(freezeBlocked) || Boolean(dateError)}
                title={freezeBlocked ?? dateError ?? undefined}
                onClick={async () => {
                  if (!window.confirm("정리를 확정하면 이 문서는 읽기 전용이 되고, 정리 전 기록 수가 0으로 돌아갑니다.")) return;
                  setBusy(true);
                  try {
                    if (dirty || !ledger.empty) await save();
                    await api.freezeReport(report.id);
                    onChanged();
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                정리 확정
              </button>
            </>
        </div>
      </div>
      )}

      {previewing && <XlsxPreview attachment={previewing} onClose={() => setPreviewing(null)} />}
    </div>
  );
}

/** 359 — 정리 하나만 새 창에 그려 인쇄. 머리 · 메뉴 · 단추 없이 제목과 본문만(그림 주소는 이 서버 기준) */
export function printReport(title: string, html: string): void {
  const win = window.open("", "_blank");
  if (!win) {
    window.print();
    return;
  }
  const esc = (text: string) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
  win.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><base href="${location.origin}/">
<title>${esc(title)}</title><style>
body{font-family:"Malgun Gothic","Apple SD Gothic Neo",sans-serif;font-size:11pt;line-height:1.6;margin:15mm;color:#111}
h1{font-size:16pt;margin:0 0 6mm} h2{font-size:13pt;margin:6mm 0 2mm} h3{font-size:11.5pt}
table{border-collapse:collapse;width:100%} td,th{border:1px solid #999;padding:2px 6px} img{max-width:100%}
@page{size:A4;margin:12mm}
</style></head><body><h1>${esc(title)}</h1>${html}</body></html>`);
  win.document.close();
  win.focus();
  win.setTimeout(() => win.print(), 300);
}
