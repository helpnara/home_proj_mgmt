import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { EditingNow, PencilBadge, useEditGate, usePresenceList } from "../presence";
import MdToolbar from "./MdToolbar";
import { renderMarkdown } from "../markdown";
import {
  type EditLedger,
  discardQuestion,
  dropDraft,
  hasDraft,
  loadDraft,
  useDraftKeeper,
  useEditLedger,
  useUnsaved,
} from "../unsaved";
import PasteOfferBar from "./PasteOffer";
import { type PasteOffer, handleEditorPaste } from "../table";
import { placeImages } from "../pasteImages";
import type { IntakeAttachment, IntakeDetail as Detail, IntakeLog } from "../types";
import { type Attachment, uploadAttachment } from "../upload";
import { todayIso, writtenAt } from "../util";
import {
  DATE_MAX,
  DATE_MIN,
  LIMITS,
  dateProblem as dayProblem,
  lengthHint,
  titleProblem,
  } from "../inputRules";
import AttachmentList from "./AttachmentList";
import PreviewToggle, { usePreview } from "./PreviewToggle";
import { UploadMeter } from "./RunningLine";
import XlsxPreview from "./XlsxPreview";


// ── 본문 편집기 — 붙여넣기(이미지·엑셀 표)와 끌어다 놓기를 받는다 ───────────

export function useMarkdownField(initial: string) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (snippet: string) => {
    const area = ref.current;
    const start = area ? area.selectionStart : value.length;
    const end = area ? area.selectionEnd : value.length;
    let inserted = snippet;
    setValue((prev) => {
      const before = prev.slice(0, start);
      const after = prev.slice(end);
      const lead = before.length > 0 && !before.endsWith("\n") ? "\n\n" : "";
      const trail = after.startsWith("\n") || after.length === 0 ? "\n" : "\n\n";
      inserted = `${lead}${snippet}${trail}`;
      return `${before}${inserted}${after}`;
    });
    if (area)
      window.requestAnimationFrame(() => {
        area.focus();
        const caret = start + inserted.length;
        area.setSelectionRange(caret, caret);
      });
  };
  return { value, setValue, ref, insert };
}

// 올리기 진행을 첨부 판에 알린다 (TODO 268) — 올리는 쪽(편집기 · 카드)이 여럿이라 창 사건으로 건넨다
export const UPLOAD_EVENT = "intake-upload-progress";
export type UploadTick = { name: string; loaded: number; total: number; started: number } | null;

async function uploadFiles(intakeId: string, files: File[]): Promise<IntakeAttachment[]> {
  const out: IntakeAttachment[] = [];
  const tell = (detail: UploadTick) => window.dispatchEvent(new CustomEvent<UploadTick>(UPLOAD_EVENT, { detail }));
  try {
    for (const file of files) {
      const started = Date.now();
      tell({ name: file.name, loaded: 0, total: file.size, started });
      const handle = uploadAttachment(`/api/intakes/${encodeURIComponent(intakeId)}/attachments`, file,
        (loaded, total) => tell({ name: file.name, loaded, total, started }));
      out.push((await handle.promise) as unknown as IntakeAttachment);
    }
  } finally {
    tell(null);
  }
  return out;
}

/**
 * 이 글이 가리키는 첨부인가. 첨부는 `assets/<날짜>/NNN-이름` 이고 번호는 날마다 001 부터라,
 * 파일 이름만으로는 다른 날의 같은 이름과 섞인다 — **날짜 폴더부터** 견준다(공백은 `<…>` 로 감싸거나 %20).
 */
export function referencedIn(text: string, item: IntakeAttachment): boolean {
  const tail = item.rel_path.replace(/^assets\//, "");
  return !!tail && (text.includes(tail) || text.includes(encodeURI(tail)));
}

/** 접수 첨부를 과제 첨부 목록 모양으로 — 진행일지와 **같은 목록 부품**을 쓰려고 (TODO 138). */
export function asAttachments(items: IntakeAttachment[], kind: "markdown" | "markdown_log"): Attachment[] {
  return items.map((item, index) => ({
    id: index,
    entry_id: null,
    report_id: null,
    preview_url: item.preview_url ?? null,
    rel_path: item.rel_path,
    orig_name: item.orig_name,
    mime: item.mime,
    size_bytes: item.size_bytes,
    is_image: item.is_image,
    url: item.url,
    thumb_url: null,
    markdown: item[kind],
    orphan: false,
    deduplicated: false,
  }));
}

/**
 * 첨부 판 — 📎 · 끌어다 놓기 안내 · 목록 · [본문에 삽입] · [내용 보기] · 삭제 (TODO 138).
 *
 * 136 에서 접수 편집기를 새로 짜며 진행일지의 첨부 판을 옮겨 오지 않아, 편집 중에는 📎 가 없고
 * 첨부 카드에는 작은 흐린 단추뿐이었다. **파일을 붙이는 자리는 모두 이 판 하나를 쓴다.**
 */
export function AttachPanel({
  intake,
  kind,
  heading,
  onUpload,
  onInsert,
  onChanged,
  onError,
  only,
  emptyText,
  ledger,
}: {
  intake: Detail;
  kind: "markdown" | "markdown_log";
  heading: "h2" | "h3";
  onUpload: (files: File[]) => Promise<void>;
  onInsert?: (markdown: string) => void;
  onChanged: () => void;
  onError: (message: string) => void;
  /** 보일 첨부만 고른다 — 검토기록은 **그 기록의 첨부만** (TODO 150). 없으면 전부 */
  only?: (item: IntakeAttachment) => boolean;
  emptyText?: string;
  /**
   * 편집기 안의 첨부 판이면 그 편집의 장부 (TODO 213 ③) — [삭제] 는 "지울 예정" 으로만, 실제 삭제는 [저장] 때.
   * 없으면(첨부 카드) 지금처럼 바로 지운다.
   */
  ledger?: EditLedger<string>;
}) {
  const items = only ? intake.attachments.filter(only) : intake.attachments;
  const [busy, setBusy] = useState(0);
  const [meter, setMeter] = useState<UploadTick>(null);
  useEffect(() => {
    const listen = (event: Event) => setMeter((event as CustomEvent<UploadTick>).detail);
    window.addEventListener(UPLOAD_EVENT, listen);
    return () => window.removeEventListener(UPLOAD_EVENT, listen);
  }, []);
  const [previewing, setPreviewing] = useState<Attachment | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const Title = heading;
  const editable = intake.in_pool;

  async function upload(files: File[]) {
    if (files.length === 0) return;
    setBusy((n) => n + files.length);
    try {
      await onUpload(files);
    } finally {
      setBusy((n) => Math.max(0, n - files.length));
    }
  }

  return (
    <div className={heading === "h3" ? "attachment-panel" : undefined}>
      <div className="card-head">
        <Title>첨부 ({items.length})</Title>
        {editable && (
          <div className="attach-actions">
            <span className="hint">이미지는 Ctrl+V, 파일은 끌어다 놓아도 됩니다.</span>
            <button className="attach-button" disabled={busy > 0} onClick={() => inputRef.current?.click()}>
              {busy > 0 ? `올리는 중… (${busy})` : "📎 파일 첨부"}
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = ""; // 같은 파일을 다시 골라도 반응하도록 비운다
                void upload(files);
              }}
            />
          </div>
        )}
      </div>
      {busy > 0 && <UploadMeter meter={meter} />}
      {items.length === 0 ? (
        <p className="hint">
          {emptyText ?? "과제정의서(PPT)·부연 설명·공정 설명·활용 화면을 붙여 두세요. 승격하면 과제로 복사됩니다."}
        </p>
      ) : (
        <AttachmentList
          attachments={asAttachments(items, kind)}
          onInsert={onInsert ? (item) => onInsert(item.markdown) : undefined}
          onPreview={setPreviewing}
          pending={ledger ? (item) => ledger.isDoomed(item.rel_path) : undefined}
          onRestore={ledger ? (item) => ledger.toggleDoomed(item.rel_path) : undefined}
          onDelete={
            editable && ledger
              ? (item) => ledger.toggleDoomed(item.rel_path)
              : editable
              ? async (item) => {
                  const used = intake.body.includes(item.rel_path.split("/").pop() ?? "");
                  const warn = used ? "\n\n이 첨부는 요청 본문에서 쓰이는 중입니다. 지우면 그 자리가 깨집니다." : "";
                  if (!window.confirm(`${item.orig_name} 을(를) 삭제 보관함으로 옮길까요?${warn}`)) return;
                  try {
                    await api.deleteIntakeAttachment(intake.id, item.rel_path);
                    onChanged();
                  } catch (err) {
                    onError((err as Error).message);
                  }
                }
              : undefined
          }
        />
      )}
      {ledger && ledger.doomed.length > 0 && (
        <p className="hint pending-note">지울 예정인 첨부 {ledger.doomed.length}건은 [저장] 할 때 삭제 보관함으로 옮깁니다.</p>
      )}
      {previewing && <XlsxPreview attachment={previewing} onClose={() => setPreviewing(null)} />}
    </div>
  );
}

/**
 * 검토기록의 임시 보관 열쇠 (TODO 211 ③). 서버가 받는 열쇠 모양은 `intake:<글자 · 숫자 · _ · ->` 라(drafts.py),
 * 접수 번호 뒤에 `--log-<기록 이름>` 을 붙인다. 기록 이름의 `.md` · 점 · 공백은 `_` 로 바꾸고 80자 안으로 자른다.
 */
export function logDraftKey(intakeId: string, name?: string): string {
  const prefix = `${intakeId}--log-`;
  const stem = (name ?? "new").replace(/\.md$/, "").replace(/[^0-9A-Za-z가-힣_-]/g, "_");
  return `intake:${prefix}${stem.slice(0, Math.max(1, 80 - prefix.length))}`;
}

export function MarkdownArea({
  field,
  intake,
  base,
  linkKind,
  onUploaded,
  onError,
  placeholder,
  ledger,
}: {
  field: ReturnType<typeof useMarkdownField>;
  intake: Detail;
  base: string;
  linkKind: "markdown" | "markdown_log";
  onUploaded: () => void;
  onError: (message: string) => void;
  placeholder: string;
  /** 이 편집의 장부 (TODO 213 ⑦) — 올린 첨부를 적어 두어 버리면 지운다. Ctrl+S 는 편집기 루트가 받는다(211 ⑥). */
  ledger: EditLedger<string>;
}) {
  const [preview, togglePreview] = usePreview();
  const [pasteOffer, setPasteOffer] = useState<PasteOffer | null>(null);
  const closeOffer = useCallback(() => setPasteOffer(null), []);
  // 이번 편집에서 올린 첨부(장부) — 본문에서 링크를 지웠어도 목록에는 남겨 다시 넣을 수 있게 (TODO 150)
  const uploadedNow = ledger.uploaded;

  // 올린 파일은 링크를 커서 자리에 넣는다 — 진행일지 편집기와 같다.
  async function handleFiles(files: File[]) {
    if (files.length === 0) return;
    try {
      const saved = await uploadFiles(intake.id, files);
      for (const item of saved) field.insert(item[linkKind]);
      for (const item of saved) ledger.addUploaded(item.rel_path);
      onUploaded();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <div
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void handleFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <MdToolbar target={field.ref} />
      <PreviewToggle on={preview} onToggle={togglePreview} />
      <div className={preview ? "split" : "split solo"}>
        <textarea
          ref={field.ref}
          value={field.value}
          onChange={(event) => field.setValue(event.target.value)}
          onPaste={(event) =>
            handleEditorPaste(event, {
              onInsert: field.insert,
              onFiles: (files) => void handleFiles(files),
              onOffer: setPasteOffer,
              // 섞인 붙여넣기의 그림은 그 자리에 (TODO 225)
              onImages: (jobs, spare) =>
                void placeImages(
                  jobs,
                  spare,
                  async (file) => {
                    const [saved] = await uploadFiles(intake.id, [file]);
                    ledger.addUploaded(saved.rel_path);
                    onUploaded();
                    return saved[linkKind];
                  },
                  (marker, text) => field.setValue((prev) => prev.replace(marker, text)),
                ),
            })
          }
          placeholder={placeholder}
          spellCheck={false}
        />
        {preview && (
          <div className="preview markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(field.value, base) }} />
        )}
      </div>
      <PasteOfferBar
        offer={pasteOffer}
        area={field.ref.current}
        setValue={field.setValue}
        onFiles={(files) => void handleFiles(files)}
        onClose={closeOffer}
      />
      <AttachPanel
        intake={intake}
        kind={linkKind}
        heading="h3"
        onUpload={handleFiles}
        onInsert={field.insert}
        onChanged={onUploaded}
        onError={onError}
        ledger={ledger}
        // 검토기록은 그날 한 번의 인터뷰다 — 접수의 첨부 전부가 아니라 **이 기록의 첨부만** (TODO 150).
        // 요청 내용은 접수 전체를 다루므로 전부.
        only={
          linkKind === "markdown_log"
            ? (item) => uploadedNow.includes(item.rel_path) || referencedIn(field.value, item)
            : undefined
        }
        emptyText={
          linkKind === "markdown_log"
            ? "이 기록에 붙인 첨부가 없습니다. 📎 로 올리거나 끌어다 놓으면 여기에 섭니다. 접수의 첨부 전체는 왼쪽 첨부 카드에 있습니다."
            : undefined
        }
      />
    </div>
  );
}

export function BodyEditor({
  intake,
  onCancel,
  onSaved,
  onUploaded,
}: {
  intake: Detail;
  onCancel: () => void;
  onSaved: () => void;
  onUploaded: () => void;
}) {
  // 요청 내용 — 떠날 때 묻고, 쓰던 글은 임시 보관한다 (TODO 162)
  const draftKey = `intake:${intake.id}`;
  const original = intake.body ?? "";
  const [restored, setRestored] = useState(false);
  const field = useMarkdownField(original);
  // 남은 글이 있으면 되살린다 — 데이터 폴더에서 가져오므로 편집기가 열린 뒤 곧 채워진다 (TODO 170)
  useEffect(() => {
    let alive = true;
    void loadDraft<string>(draftKey, (content) => content === original).then((kept) => {
      if (!alive || typeof kept !== "string") return;
      field.setValue(kept);
      setRestored(true);
    });
    return () => {
      alive = false;
    };
    // 편집기를 열 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/intake-files/${encodeURIComponent(intake.dir_name)}`;
  const dirty = field.value !== original;
  // 편집 한 번의 장부 (TODO 213 ⑦) — 올린 첨부 · 지우기로 한 첨부(접수 폴더 기준 경로)
  const ledger = useEditLedger<string>();
  useUnsaved(draftKey, dirty || !ledger.empty);
  useDraftKeeper(draftKey, field.value, field.value === original);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.updateIntake(intake.id, { body: field.value });
      // 지우기로 한 첨부는 저장할 때 지운다 (TODO 213 ③)
      await ledger.commit((path) => api.deleteIntakeAttachment(intake.id, path));
      dropDraft(draftKey);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** [취소] — 진행일지 [닫기] 와 같은 규칙: 사실대로 묻고, 버리면 이번에 올린 첨부를 지운다 (TODO 213 ⑦) */
  async function discard() {
    if (
      (dirty || !ledger.empty) &&
      !window.confirm(
        discardQuestion({ what: "요청 내용을", uploaded: ledger.uploaded.length, doomed: ledger.doomedExisting.length }),
      )
    )
      return;
    const had = ledger.uploaded.length > 0;
    setBusy(true);
    await ledger.rollback((path) => api.deleteIntakeAttachment(intake.id, path));
    dropDraft(draftKey);
    onCancel();
    if (had) onUploaded(); // 지운 첨부가 목록에서 빠지게 다시 읽는다
  }

  return (
    <div
      className="body-editor"
      onKeyDown={(event) => {
        // Ctrl+S 는 편집기 어디서나 — 본문 칸에서만 먹던 것을 루트로 (TODO 211 ⑥)
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void save();
        }
      }}
    >
      <EditingNow target={draftKey} />
      <MarkdownArea
        field={field}
        intake={intake}
        base={base}
        linkKind="markdown"
        onUploaded={onUploaded}
        onError={setError}
        ledger={ledger}
        placeholder="과제정의서의 내용을 옮겨 적습니다. 이미지는 Ctrl+V 로, 엑셀 표는 그대로 붙여넣으면 표가 됩니다."
      />
      {restored && (
        <p className="hint restored">
          저장하지 않은 작성 중 내용을 복구했습니다.{" "}
          <button
            className="ghost small"
            onClick={() => {
              dropDraft(draftKey);
              field.setValue(original);
              setRestored(false);
            }}
          >
            복구한 내용 버리기
          </button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button className="ghost" onClick={() => void discard()} disabled={busy}>
          취소
        </button>
        <button disabled={busy} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

// ── 첨부 ───────────────────────────────────────────────────────────────────

export function Attachments({
  intake,
  onChanged,
  onError,
}: {
  intake: Detail;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const upload = async (files: File[]) => {
    try {
      await uploadFiles(intake.id, files);
      onChanged();
    } catch (err) {
      onError((err as Error).message);
    }
  };
  return (
    <div
      className="card intake-files"
      // 카드에 끌어다 놓아도 받는다 — 과제 개요 카드와 같다 (TODO 138)
      onDragOver={(event) => intake.in_pool && event.preventDefault()}
      onDrop={(event) => {
        if (!intake.in_pool) return;
        event.preventDefault();
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      <AttachPanel intake={intake} kind="markdown" heading="h2" onUpload={upload} onChanged={onChanged} onError={onError} />
    </div>
  );
}

// ── 검토기록 (인터뷰) ──────────────────────────────────────────────────────

export function Logs({
  intake,
  base,
  onChanged,
  onError,
  onEditingChange,
}: {
  intake: Detail;
  base: string;
  onChanged: () => void;
  onError: (message: string) => void;
  onEditingChange: (editing: boolean) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => onEditingChange(adding || editing !== null), [adding, editing, onEditingChange]);
  const editingNow = usePresenceList();   // 317
  const editGate = useEditGate();         // 318
  // 과제 상세의 수행 이력과 **같은 짜임**이다 (TODO 147) — 머리는 카드 밖, 기록은 한 장씩 카드,
  // [기록 추가]는 주 단추, [수정]·[삭제]는 보통 크기. 2단의 오른쪽이 두 화면에서 같게 읽히게 한다.
  return (
    <div className="intake-logs">
      <div className="card-head timeline-head">
        <h2>검토기록 ({intake.log_count}건)</h2>
        {intake.in_pool && !adding && (
          <div className="timeline-actions">
            {/* 쓰다 만 새 검토기록이 남아 있다 — [기록 추가] 를 누르면 되살아난다 (TODO 211 ③) */}
            {hasDraft(logDraftKey(intake.id)) && (
              <span className="draft-waiting" title="저장하지 않고 남은 기록이 있습니다 — [기록 추가] 를 누르면 되살아납니다">
                작성 중이던 기록 있음
              </span>
            )}
            <PencilBadge people={editingNow.get(logDraftKey(intake.id))} label="새 기록 쓰는 중" />
            <button onClick={() => setAdding(true)}>기록 추가</button>
          </div>
        )}
      </div>
      <p className="hint timeline-hint">
        인터뷰·협의로 문제 정의가 바뀌고 구체화되는 과정을 남깁니다. 승격해도 여기 남고, 과제에서는 링크로 이어집니다.
      </p>
      {adding && (
        <div className="card log-editor-card">
          <LogEditor
            intake={intake}
            base={base}
            onCancel={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              onChanged();
            }}
            onUploaded={onChanged}
          />
        </div>
      )}
      {intake.logs.length === 0 && !adding && <p className="empty card">아직 기록이 없습니다.</p>}
      <ol className="timeline">
        {intake.logs.map((log) => {
          const auto = log.tags.includes("상태변경");
          if (editing === log.name)
            return (
              <li key={log.name} className="card log-editor-card">
                <LogEditor
                  intake={intake}
                  base={base}
                  log={log}
                  onCancel={() => setEditing(null)}
                  onSaved={() => {
                    setEditing(null);
                    onChanged();
                  }}
                  onUploaded={onChanged}
                />
              </li>
            );
          return (
            <li key={log.name} className={`card entry${auto ? " status-change" : ""}`}>
              <div className="entry-head">
                <div>
                  <span className="entry-date">
                    {log.date}
                    {/* 393 — 작성 시간(진행일지와 같은 모양) */}
                    {writtenAt(log.date, log.created_at) && <span className="entry-time" title={`작성 ${log.created_at ?? ""}`}>{writtenAt(log.date, log.created_at)}</span>}
                    {log.author && <span className="entry-author">{log.author}</span>}
                  </span>
                  <h3>{log.title}</h3>
                </div>
                {intake.in_pool && !auto && (
                  <div className="entry-actions">
                    {hasDraft(logDraftKey(intake.id, log.name)) && (
                      <span className="draft-waiting" title="저장하지 않은 고친 내용이 남아 있습니다 — [수정] 을 누르면 되살아납니다">
                        작성 중
                      </span>
                    )}
                    <PencilBadge people={editingNow.get(logDraftKey(intake.id, log.name))} />
                    <button data-write className="ghost" onClick={() => void editGate.tryEdit(logDraftKey(intake.id, log.name), () => setEditing(log.name))}>
                      수정
                    </button>
                    <button
                      className="ghost danger"
                      onClick={async () => {
                        if (!window.confirm(`"${log.title}" 기록을 삭제 보관함으로 옮길까요?`)) return;
                        try {
                          await api.deleteIntakeLog(intake.id, log.name);
                          onChanged();
                        } catch (err) {
                          onError((err as Error).message);
                        }
                      }}
                    >
                      삭제
                    </button>
                  </div>
                )}
              </div>
              {editGate.noticeFor(logDraftKey(intake.id, log.name))}
              <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(log.body, `${base}/logs`) }} />
              {/* 이 기록의 첨부만 — 진행일지의 *첨부* 줄과 같은 모양 (TODO 150) */}
              {intake.attachments.some((item) => referencedIn(log.body, item)) && (
                <div className="entry-files">
                  <span className="muted">첨부</span>
                  {intake.attachments
                    .filter((item) => referencedIn(log.body, item))
                    .map((item) => (
                      <a key={item.rel_path} href={item.url} target="_blank" rel="noreferrer" className="file-chip">
                        {item.is_image ? "🖼" : "📄"} {item.orig_name}
                      </a>
                    ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function LogEditor({
  intake,
  base,
  log,
  onCancel,
  onSaved,
  onUploaded,
}: {
  intake: Detail;
  base: string;
  log?: IntakeLog;
  onCancel: () => void;
  onSaved: () => void;
  onUploaded: () => void;
}) {
  const [date, setDate] = useState(log?.date ?? todayIso());
  const [title, setTitle] = useState(log?.title ?? "");
  const field = useMarkdownField(log?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 떠날 때 묻는다 (TODO 162)
  const dirty =
    field.value !== (log?.body ?? "") || title !== (log?.title ?? "") || date !== (log?.date ?? todayIso());
  // 편집 한 번의 장부 (TODO 213 ⑦)
  const ledger = useEditLedger<string>();
  useUnsaved(`intake-log:${intake.id}:${log?.name ?? "new"}`, dirty || !ledger.empty);
  // 임시 보관 (TODO 211 ③) — 요청 내용 · 진행일지와 같은 안전망. 인터뷰 기록을 길게 쓰다 창이 죽어도 돌아온다
  const draftKey = logDraftKey(intake.id, log?.name);
  const [restored, setRestored] = useState(false);
  useDraftKeeper(draftKey, { date, title, body: field.value }, !dirty);
  useEffect(() => {
    let alive = true;
    const original = { date: log?.date ?? todayIso(), title: log?.title ?? "", body: log?.body ?? "" };
    void loadDraft<{ date?: string; title?: string; body?: string }>(
      draftKey,
      (kept) =>
        typeof kept !== "object" ||
        kept === null ||
        (kept.body === original.body && kept.title === original.title && kept.date === original.date),
    ).then((kept) => {
      if (!alive || !kept || typeof kept.body !== "string") return;
      setDate(kept.date || original.date);
      setTitle(kept.title ?? "");
      field.setValue(kept.body);
      setRestored(true);
    });
    return () => {
      alive = false;
    };
    // 편집기를 열 때 한 번
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 날짜 · 제목 검사 (TODO 214 D5 · D14 · U10) — 비우면 서버가 오늘로 남긴다
  const dateError = dayProblem(date, "날짜");
  const titleError = titleProblem(title, "제목");
  const titleLeft = lengthHint(title, LIMITS.title);
  const blocker = dateError ?? titleError;

  async function save() {
    if (busy) return;
    if (blocker) {
      setError(blocker);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (log) await api.updateIntakeLog(intake.id, log.name, { date, title, body: field.value, mtime: log.mtime });
      else await api.createIntakeLog(intake.id, { date, title, body: field.value });
      // 지우기로 한 첨부는 저장할 때 지운다 (TODO 213 ③)
      await ledger.commit((path) => api.deleteIntakeAttachment(intake.id, path));
      dropDraft(draftKey);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** [취소] — 사실대로 묻고, 버리면 이번에 올린 첨부를 지운다 (TODO 213 ⑦) */
  async function discard() {
    if (
      (dirty || !ledger.empty) &&
      !window.confirm(
        discardQuestion({ what: "기록을", uploaded: ledger.uploaded.length, doomed: ledger.doomedExisting.length }),
      )
    )
      return;
    const had = ledger.uploaded.length > 0;
    setBusy(true);
    await ledger.rollback((path) => api.deleteIntakeAttachment(intake.id, path));
    dropDraft(draftKey);
    onCancel();
    if (had) onUploaded();
  }

  return (
    <div
      className="log-editor"
      onKeyDown={(event) => {
        // Ctrl+S 는 편집기 어디서나 — 날짜 · 제목 칸에서도 (TODO 211 ⑥)
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void save();
        }
      }}
    >
      <EditingNow target={draftKey} />
      <div className="form-row">
        <label>
          날짜
          <input
            type="date"
            value={date}
            min={DATE_MIN}
            max={DATE_MAX}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={dateError ? true : undefined}
          />
          {!date && <span className="hint">비우면 오늘</span>}
          {dateError && <span className="form-warn date-warn">{dateError}</span>}
        </label>
        <label className="grow">
          제목
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="예: 1차 인터뷰 — 적용 범위 협의"
            autoFocus
            aria-invalid={titleError ? true : undefined}
          />
          {titleError ? (
            <span className="form-warn">{titleError}</span>
          ) : (
            titleLeft && <span className="hint length-count">{titleLeft}</span>
          )}
        </label>
      </div>
      <MarkdownArea
        field={field}
        intake={intake}
        base={`${base}/logs`}
        linkKind="markdown_log"
        onUploaded={onUploaded}
        onError={setError}
        ledger={ledger}
        placeholder="누구와 무엇을 이야기했고, 문제 정의가 어떻게 바뀌었는지 적습니다."
      />
      {restored && (
        <p className="hint restored">
          저장하지 않은 작성 중 내용을 복구했습니다.{" "}
          <button
            className="ghost small"
            onClick={() => {
              dropDraft(draftKey);
              setDate(log?.date ?? todayIso());
              setTitle(log?.title ?? "");
              field.setValue(log?.body ?? "");
              setRestored(false);
            }}
          >
            복구한 내용 버리기
          </button>
        </p>
      )}
      {error && <p className="error form-error">{error}</p>}
      <div className="form-actions">
        <button className="ghost" onClick={() => void discard()} disabled={busy}>
          취소
        </button>
        <button disabled={busy || Boolean(blocker)} title={blocker ?? undefined} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}
