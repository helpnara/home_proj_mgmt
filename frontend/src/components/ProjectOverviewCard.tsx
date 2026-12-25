import TitleIcon from "./TitleIcon";
import { useAutoGrow } from "../autoGrow";
import { FileText } from "lucide-react";
import { api } from "../api";
import { renderMarkdown } from "../markdown";
import { notifyError } from "../notify";
import { isReadonly } from "../readonly";
import { canEditProject } from "../me";
import { discardQuestion, dropDraft, NO_CHANGE } from "../unsaved";
import { EditingNow, PencilBadge } from "../presence";
import DraftWaiting from "./DraftWaiting";
import MdToolbar from "./MdToolbar";
import { uploadAttachment } from "../upload";
import PasteOfferBar from "./PasteOffer";
import { handleEditorPaste, spliceAtCaret } from "../table";
import { placeImages } from "../pasteImages";
import VersionPanel from "./VersionPanel";
import ContributionsCard from "./ContributionsCard";
import { DiffLines } from "./EditChanges";
import PreviewToggle from "./PreviewToggle";
import { UploadMeter } from "./RunningLine";
import { MarkdownBody } from "./ProjectDetailParts";

import ProjectFacts, { createdText } from "./ProjectFacts";
import { formatDate } from "../util";

import type { DetailView } from "./ProjectDetailState";
import { TOUCH } from "../touch";

/** 381 — 일 화면의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectOverviewCard({ v }: { v: DetailView }) {
  const {
    meta, changed, project, setProject, change, changeOn, retroFor, setRetroFor, justCompleted, editingOverview, openingOverview, overviewEdited, setEditingOverview, showOverviewVersions, setShowOverviewVersions, preview, togglePreview, overviewRef, overviewFileRef, uploading, overviewMeter, overviewDraft, setOverviewDraft, savingOverview, overviewRestored, setOverviewRestored, overviewLedger, overviewAreaRef, pasteOffer, setPasteOffer, closeOffer, load, overviewKey, overviewDirty, editingNow, editGate, startOverviewEdit, saveOverview, attachToOverview, base,
  } = v;
  useAutoGrow(overviewAreaRef, overviewDraft);

  return (
    <>

      <div
        className="card overview-card"
        id="detail-overview"
        ref={overviewRef}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void attachToOverview(Array.from(event.dataTransfer.files));
        }}
      >
        <div className="card-head">
          <h2><TitleIcon icon={FileText} />
            개요
            {/* 서식 그대로면 진짜 내용처럼 보인다 — 아직 안 썼다고 말해 준다 (TODO 106-B) */}
            {project.overview_blank && !editingOverview && (
              <span className="tag blank-tag" title="아래 안내 문장은 서식입니다. [수정]을 눌러 채워 주세요.">
                아직 작성 전
              </span>
            )}
            {/* 쓰다 만 개요가 데이터 폴더에 남아 있다 — [수정] 을 누르면 되살아난다 (TODO 170) */}
            {!editingOverview && <DraftWaiting draftKey={overviewKey} onOpen={() => void editGate.tryEdit(overviewKey, () => void startOverviewEdit())} />}
            {!editingOverview && <PencilBadge people={editingNow.get(overviewKey)} />}
          </h2>
          <div className="overview-actions">
            <input
              ref={overviewFileRef}
              data-testid="overview-file"
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void attachToOverview(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
            <button
              className="attach-button"
              disabled={uploading !== null}
              onClick={() => overviewFileRef.current?.click()}
              title="견적서 · 영수증 등 일에 딸린 자료를 붙입니다 (엑셀 · PDF · 사진)"
            >
              {uploading ? `올리는 중… ${uploading}` : "📎 파일 첨부"}
            </button>
            <button data-write data-owner-only
              className={showOverviewVersions ? "ghost on" : "ghost"}
              onClick={() => setShowOverviewVersions((value) => !value)}
              title="개요의 이전 내용으로 되돌립니다."
            >
              이전 버전
            </button>
            <button data-write
              className="ghost"
              onClick={() => {
                if (editingOverview) {
                  // [취소] — 쓴 것이나 편집 중에 올린 첨부가 있으면 사실대로 묻고, 버리면 그 첨부도 지운다 (TODO 162 · 213 ⑤)
                  const uploaded = overviewLedger.uploaded.length;
                  if (
                    (overviewDirty || uploaded > 0) &&
                    !window.confirm(discardQuestion({ what: "개요를", uploaded }))
                  )
                    return;
                  if (uploaded > 0) void overviewLedger.rollback((id) => api.deleteAttachment(id)).then(() => load());
                  dropDraft(overviewKey);
                  setOverviewRestored(false);
                  setEditingOverview(false);
                  return;
                }
                void editGate.tryEdit(overviewKey, () => void startOverviewEdit());
              }}
            >
              {editingOverview || openingOverview ? "취소" : "수정"}
            </button>
          </div>
        </div>
        {/* 가정용 TODO 47 — 휴대폰은 분류 한 줄(성격 · 분류 · 하는 방법 · 돈 구분)이 머리 카드 대신 여기 선다. 넓은 화면에서는 CSS 가 숨긴다 */}
        <ProjectFacts project={project} meta={meta} where="overview" />
        {/* 가정용 TODO 53 — 휴대폰은 요약 카드에서 뺀 날짜 둘(만든 사람 · 최근 업데이트)을 개요 탭에서 */}
        <p className="hint overview-stamp" data-testid="overview-stamp">
          {[createdText(project), `최근 업데이트 ${formatDate(project.updated_at)}`].filter(Boolean).join(" · ")}
        </p>
        {editGate.noticeFor(overviewKey)}
        <UploadMeter meter={overviewMeter.meter} />
        {showOverviewVersions && (
          <VersionPanel
            path={`projects/${project.dir_name}/index.md`}
            onRestored={() => {
              setEditingOverview(false);
              overviewLedger.clear(); // 되돌린 개요가 그 첨부를 쓰는지 알 수 없어 지우지 않는다
              load();
            }}
          />
        )}
        {editingOverview ? (
          <>
            <EditingNow target={overviewKey} />
            <div className="md-zone">
              <MdToolbar target={overviewAreaRef} />
              <PreviewToggle on={preview} onToggle={togglePreview} />
              <div className={preview ? "split" : "split solo"}>
                <textarea
                  ref={overviewAreaRef}
                  value={overviewDraft}
                  onChange={(event) => setOverviewDraft(event.target.value)}
                  onKeyDown={(event) => {
                    // 다른 편집기와 같이 Ctrl+S 로 저장 (TODO 162). 읽기 전용 공유에서는 403 toast 대신 아무 일도 (208)
                    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                      event.preventDefault();
                      if (!isReadonly()) void saveOverview();
                    }
                  }}
                  onPaste={(event) =>
                    // 다른 편집기와 같은 판 — 표는 커서 자리에, 캡처는 첨부로 (TODO 137)
                    handleEditorPaste(event, {
                      onInsert: (snippet) =>
                        setOverviewDraft((prev) => spliceAtCaret(overviewAreaRef.current, prev, snippet)),
                      onFiles: (files) => void attachToOverview(files),
                      onOffer: setPasteOffer,
                      // 섞인 붙여넣기의 그림은 그 자리에 (TODO 225)
                      onImages: (jobs, spare) =>
                        void placeImages(
                          jobs,
                          spare,
                          async (file) => {
                            const saved = await uploadAttachment(`/api/projects/${project.id}/attachments`, file, () => undefined).promise;
                            if (!saved.deduplicated) overviewLedger.addUploaded(saved.id);
                            return saved.markdown;
                          },
                          (marker, text) => setOverviewDraft((prev) => prev.replace(marker, text)),
                        ),
                    })
                  }
                  spellCheck={false}
                />
                {preview && (
                  <div
                    className="preview markdown"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(overviewDraft, base) }}
                  />
                )}
              </div>
            </div>
            <PasteOfferBar
              offer={pasteOffer}
              area={overviewAreaRef.current}
              setValue={setOverviewDraft}
              onFiles={(files) => void attachToOverview(files)}
              onClose={closeOffer}
            />
            {overviewRestored && (
              <p className="hint restored">
                저장하지 않은 작성 중 내용을 복구했습니다.{" "}
                <button
                  className="ghost small"
                  onClick={() => {
                    dropDraft(overviewKey);
                    setOverviewDraft(project.body ?? "");
                    setOverviewRestored(false);
                  }}
                >
                  복구한 내용 버리기
                </button>
              </p>
            )}
            <div className="form-actions">
              {!TOUCH && <span className="hint">Ctrl+S 로도 저장됩니다</span>}
              <button disabled={savingOverview || !overviewEdited} title={overviewEdited ? undefined : NO_CHANGE} onClick={() => void saveOverview()}>
                {savingOverview ? "저장 중…" : "저장"}
              </button>
            </div>
          </>
        ) : openingOverview ? (
          <p className="hint" role="status">작성 중이던 개요를 여는 중…</p>
        ) : (
          <>
            {/* 305 — 구성원이 고친 개요의 바뀐 줄 */}
            {changeOn && change?.kind === "diff" && changed?.what === "개요 수정" && (
              <div className="edit-inline" data-testid="edit-inline-overview"><span className="edit-inline-title">바뀐 곳</span><DiffLines lines={change.lines} /></div>
            )}
            <MarkdownBody text={project.body ?? ""} base={base}
              onToggleTask={canEditProject(project.id) && !isReadonly() ? (next) =>
                api.updateProject(project.id, {
                  body: next,
                  ...(project.updated_at ? { base_updated_at: project.updated_at } : {}),
                  ...(project.body_rev ? { base_body_rev: project.body_rev } : {}),
                }).then(() => load([])).catch((err: Error) => { notifyError(err.message); return load([]); })
              : undefined} />
          </>
        )}
      </div>

      {/* 담당과 역할 · 회고 (TODO 237) — 업무 이력 정리의 재료. 구성원은 자기 줄만 */}
      <ContributionsCard
        project={project}
        meta={meta}
        onSaved={(saved) => setProject(saved)}
        openFor={retroFor}
        onOpened={() => setRetroFor(null)}
        celebrate={justCompleted}
      />

    </>
  );
}
