import { Fragment, useEffect, useState } from "react";
import { SearchX, NotebookPen } from "lucide-react";
import EmptyState from "./EmptyState";
import PopMenu from "./PopMenu";
import { api } from "../api";
import { attempt, notifyError, notifyInfo } from "../notify";
import { isReadonly } from "../readonly";
import { canEditEntry, canEditProject, getMe, isManager } from "../me";
import { hasDraft } from "../unsaved";
import { PencilBadge } from "../presence";
import type { Entry } from "../types";
import { formatBytes } from "../upload";
import { formatDate, formatMoney, stampLine } from "../util";
import EntryEditor from "./EntryEditor";
import MoveEntryDialog from "./MoveEntryDialog";
import { projectLink } from "../nav";
import { DiffLines } from "./EditChanges";
import { MarkdownBody, hasWaitingMemo, splitMemos } from "./ProjectDetailParts";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 일 화면의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectTimeline({ v }: { v: DetailView }) {
  const {
    projectId, meta, onMetaChange, changed, project, change, changeOn, entries, creatingEntry, setCreatingEntry, entrySeed, setEntrySeed, setDraftEntryId, editingEntryId, setEditingEntryId, setExpandedIds, expandAll, setExpandAll, entryFind, setEntryFind, onlyUnreported, setOnlyUnreported, highlightEntryId, load, editingNow, editGate, current, entryBase, needle, visibleEntries, latestReportBoundary, AUTO_OPEN, isOpen, collapsedCount, filesByEntry,
  } = v;
  // 390 — [옮기기] 창을 연 일지
  const [moving, setMoving] = useState<Entry | null>(null);
  // 390 ① — 새 일지를 저장할 일(기본은 이 일). 다음 단계가 있을 때만 고르는 칸이 선다
  const [saveTo, setSaveTo] = useState(projectId);
  const [lineage, setLineage] = useState<{ id: string; title: string; relation: string }[]>([]);
  useEffect(() => {
    if (!creatingEntry) { setSaveTo(projectId); return; }
    api.moveTargets(projectId).then((data) => setLineage(data.items.filter((item) => item.relation && canEditProject(item.id)))).catch(() => setLineage([]));
  }, [creatingEntry, projectId]);

  function toggleEntry(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderEntry(entry: Entry, index: number) {
    return (
        editingEntryId === entry.id ? (
            <li key={entry.id}>
              <EntryEditor
                projectId={current.id}
                knownTags={meta.tags}
                dirName={current.dir_name}
                period={{ start: current.start_date, due: current.status === "done" && current.completed_at ? current.completed_at : current.due_date }}
                budget={current.no_effect ? null : current.effect_expected}
                initial={entry}
                docPath={`projects/${current.dir_name}/${entry.rel_path}`}
                onRestored={() => {
                  setEditingEntryId(null);
                  load();
                }}
                onCancel={() => {
                  setEditingEntryId(null);
                  load();
                }}
                onSaved={(_saved, options) => {
                  if (options.close) setEditingEntryId(null);
                  load();
                  onMetaChange();
                }}
              />
            </li>
          ) : (
            <li
              key={entry.id}
              id={`entry-${entry.id}`}
              className={`card entry${isOpen(entry, index) ? "" : " collapsed"}${
                highlightEntryId === entry.id ? " highlight" : ""
              }${entry.tags.includes("상태변경") ? " status-change" : ""}${
                changeOn && change?.new_entries.some((item) => item.id === entry.id) ? " edit-new" : ""}`}
            >
              <div className="entry-head" onClick={() => toggleEntry(entry.id)}>
                <div>
                  <span className="entry-date" title={entry.date}>
                    {formatDate(entry.date, true)}
                    {/* 394 — 기록 날짜(그 일을 한 날 · 정렬 기준) 옆에 작성 · 최종 수정 일시 */}
                    {stampLine(entry.created_at, entry.updated_at) && <span className="entry-stamp">{stampLine(entry.created_at, entry.updated_at)}</span>}
                    {entry.author && <span className="entry-author">{entry.author}</span>}
                  </span>
                  {/* 접고 펴기를 키보드로도 — 제목이 단추다 (TODO 212). 머리 아무 데나 눌러도 되는 것은 그대로 */}
                  <h3>
                    <button
                      type="button"
                      className="entry-fold"
                      aria-expanded={isOpen(entry, index)}
                      aria-controls={`entry-body-${entry.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleEntry(entry.id);
                      }}
                    >
                      {entry.title}
                    </button>
                  </h3>
                  {/* 정리 여부는 기록 자체에 붙인다 (TODO 35).
                      선만으로는 "8/25 정리 뒤에 8/20 자로 쓴 기록"을 표현할 수 없다 —
                      날짜순으로는 선 아래에 놓이는데 실제로는 미정리이기 때문이다. */}
                  {changeOn && change?.new_entries.some((item) => item.id === entry.id) && (
                    <span className="tag edit-new-tag" data-testid="edit-new-tag">새로 들어옴</span>
                  )}
                  {!entry.reported_on && (
                    <span className="tag unreported" title="아직 확정된 정리에 담기지 않았습니다.">
                      아직 정리 전
                    </span>
                  )}
                  {entry.spent != null && (
                    <span className={entry.spent < 0 ? "tag entry-spent-tag income" : "tag entry-spent-tag"} title="이 일지에서 쓴 돈 (가정용 TODO 13)">
                      {entry.spent < 0 ? `들어온 돈 ${formatMoney(-entry.spent)}만원` : `쓴 돈 ${formatMoney(entry.spent)}만원`}
                    </span>
                  )}
                  {entry.tags.map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="entry-actions">
                  {/* 고치다 만 글이 남아 있다 — [수정] 을 누르면 되살아난다 (TODO 170) */}
                  {hasDraft(`entry:${entry.id}`) && (
                    <span className="draft-waiting" title="저장하지 않은 고친 내용이 남아 있습니다 — [수정] 을 누르면 되살아납니다">
                      작성 중
                    </span>
                  )}
                  <PencilBadge people={editingNow.get(`entry:${entry.id}`)} />
                  {hasWaitingMemo(entry.body) && canEditProject(projectId) && !isReadonly() && (
                    <button className="ghost" data-testid="entry-memo-answer"
                      onClick={async () => {
                        const text = window.prompt("메모에 답하기 — 한 줄로 적어 주세요(일지 끝에 남습니다).", "");
                        if (!text) return;
                        if (await attempt(() => api.answerEntryMemo(entry.id, text))) load(["entries"]);
                      }}>
                      답하기
                    </button>
                  )}
                  {/* 구성원은 본인이 쓴 기록만 고치고 지운다 (TODO 233 ③) */}
                  <button data-write data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} className="ghost" onClick={() => void editGate.tryEdit(`entry:${entry.id}`, () => setEditingEntryId(entry.id))}>
                    수정
                  </button>
                  {/* 가정용 TODO 35 D4 — 가장 잦은 [수정] 하나만 밖에 두고, 이어쓰기 · 메모 · 옮기기 · 삭제는 [⋯] 안에.
                      전에는 카드마다 단추 다섯이 늘어서 본문보다 단추가 먼저 보였다. 지우기는 메뉴 안에서만 빨강.
                      읽기 전용이면 넷 모두 쓸 수 없으므로 [⋯] 를 세우지 않는다. */}
                  {!isReadonly() && (
                    <PopMenu label="⋯" title="더 보기 — 이어쓰기 · 옮기기 · 삭제" buttonClass="ghost entry-more" testid="entry-more">
                      <button type="button" data-write className="pop-item"
                        title="이 기록의 내용을 가져와 오늘 날짜로 새 기록을 씁니다"
                        onClick={() => {
                          setEntrySeed(entry.body ?? "");
                          setCreatingEntry(true);
                        }}
                      >
                        이어쓰기
                      </button>
                      {/* 370 (D8) — 대표 메모(질문)는 본문 끝 인용 줄. 담당자는 답할 메모가 있으면 [답하기] */}
                      {isManager() && (
                        <button type="button" className="pop-item" data-testid="entry-memo" title="이 일지에 질문 메모를 남깁니다 — 담당자의 '내 할 일' 에 답할 메모로 뜹니다"
                          onClick={async () => {
                            const text = window.prompt("대표 메모 — 담당자에게 물을 것을 한 줄로 적어 주세요(일지 끝에 남습니다).", "");
                            if (!text) return;
                            if (await attempt(() => api.addEntryMemo(entry.id, text))) load(["entries"]);
                          }}>
                          메모
                        </button>
                      )}
                      {/* 390 — 다른 일(다음 단계)로 옮기기 · 이어 쓰기 */}
                      <button type="button" data-write data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} className="pop-item"
                        title="다른 일(다음 단계 등)로 옮기거나, 원문은 두고 이어 씁니다" onClick={() => setMoving(entry)}>
                        옮기기
                      </button>
                      <button type="button"
                        className="pop-item danger"
                        data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true}
                        onClick={async () => {
                          if (!window.confirm("이 기록을 삭제 보관함으로 옮길까요?\n이 기록에만 쓰인 첨부도 함께 옮기고, 되돌리면 함께 돌아옵니다.")) return;
                          if (!(await attempt(() => api.deleteEntry(entry.id)))) return;
                          load(["entries", "files"]);
                        }}
                      >
                        삭제
                      </button>
                    </PopMenu>
                  )}
                </div>
              </div>
              {editGate.noticeFor(`entry:${entry.id}`)}
              {changeOn && change?.kind === "diff" && changed?.entry === entry.id && (
                <div className="edit-inline" data-testid="edit-inline-entry"><span className="edit-inline-title">바뀐 곳</span><DiffLines lines={change.lines} /></div>
              )}
              {isOpen(entry, index) && (() => {
                // 383 — 끝의 메모 · 답은 본문과 따로, 줄마다 [수정] · [삭제]
                const memo = splitMemos(entry.body);
                return (
                  <div id={`entry-body-${entry.id}`}>
                    <MarkdownBody text={memo.main} base={entryBase}
                      onToggleTask={canEditEntry(projectId, entry.author) && !isReadonly() ? (next) =>
                        api.updateEntry(entry.id, { body: memo.tail ? `${next.replace(/\s+$/, "")}\n\n${memo.tail}` : next, ...(entry.updated_at ? { base_updated_at: entry.updated_at } : {}) })
                          .then(() => load(["entries"])).catch((err: Error) => { notifyError(err.message); return load(["entries"]); })
                      : undefined} />
                    {memo.marks.length > 0 && (
                      <ul className="memo-thread" data-testid="memo-thread">
                        {memo.marks.map((mark) => {
                          const mine = mark.kind === "memo"
                            ? isManager()
                            : isManager() || (canEditProject(projectId) && mark.by === getMe().name);
                          return (
                            <li key={mark.index} className={`memo-line memo-${mark.kind}`}>
                              <span className="memo-kind">{mark.kind === "memo" ? "💬 대표 메모" : "↳ 답"}</span>
                              <span className="muted">{mark.date} · {mark.by}</span>
                              <span className="memo-text">{mark.text}</span>
                              {mine && !isReadonly() && (
                                <span className="memo-actions">
                                  <button type="button" className="ghost small" data-testid="memo-edit"
                                    onClick={async () => {
                                      const text = window.prompt(mark.kind === "memo" ? "메모 고치기" : "답 고치기", mark.text);
                                      if (text === null || text.trim() === mark.text) return;
                                      if (await attempt(() => api.editEntryMemo(entry.id, mark.index, text, mark.text))) load(["entries"]);
                                    }}>수정</button>
                                  <button type="button" className="ghost small danger" data-testid="memo-delete"
                                    onClick={async () => {
                                      if (!window.confirm(`이 ${mark.kind === "memo" ? "메모" : "답"}을 지울까요?\n"${mark.text}"`)) return;
                                      if (await attempt(() => api.deleteEntryMemo(entry.id, mark.index, mark.text))) load(["entries"]);
                                    }}>삭제</button>
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })()}
              {isOpen(entry, index) && (filesByEntry.get(entry.id) ?? []).length > 0 && (
                <div className="entry-files">
                  <span className="muted">첨부</span>
                  {(filesByEntry.get(entry.id) ?? []).map((file) => (
                    <a key={file.id} href={file.url} target="_blank" rel="noreferrer" className="file-chip">
                      {file.is_image ? "🖼" : "📄"} {file.orig_name}
                      <span className="muted">{formatBytes(file.size_bytes)}</span>
                    </a>
                  ))}
                </div>
              )}
            </li>
          )
    );
  }
  return (
    <>

      <div className="card-head timeline-head" id="detail-entries">
        <h2>
          진행일지 ({entries.length}건)
          {needle && <span className="muted"> · 찾은 것 {visibleEntries.length}건</span>}
          {onlyUnreported && !needle && (
            <button className="linkish small" onClick={() => setOnlyUnreported(false)}>
              · 아직 정리 전인 기록만 보는 중 — 모두 보기
            </button>
          )}
        </h2>
        <div className="timeline-actions">
          {/* 이 일 안에서만 찾는다. 상단 검색은 전체를 훑지만, 여기서는
              "이 일의 그 기록" 하나를 찾는 일이 더 흔하다 (TODO 68). */}
          <input
            type="search"
            className="entry-find"
            value={entryFind}
            onChange={(event) => setEntryFind(event.target.value)}
            placeholder="이 일에서 찾기"
            aria-label="이 일의 진행일지에서 찾기"
          />
          {collapsedCount > 0 && !needle && (
            <button className="ghost small" onClick={() => setExpandAll((value) => !value)}>
              {expandAll ? `최근 ${AUTO_OPEN}건만 보기` : `모두 펼치기 (+${collapsedCount})`}
            </button>
          )}
          {/* 쓰다 만 새 기록이 브라우저에 남아 있으면 알린다 — 전에는 편집기를 열어야 알 수 있었다 (TODO 162) */}
          {!creatingEntry && hasDraft(`entry:new-${projectId}`) && (
            <span className="draft-waiting" title="저장하지 않고 남은 기록이 있습니다 — [기록 추가] 를 누르면 되살아납니다">
              작성 중이던 기록 있음
            </span>
          )}
          {/* 317 — 다른 창에서 이 일에 새 기록을 쓰는 중 */}
          <PencilBadge people={editingNow.get(`entry:new-${projectId}`)} label="새 기록 쓰는 중" />
          <button onClick={() => setCreatingEntry(true)}>기록 추가</button>
        </div>
      </div>

      {/* 390 — 다른 일로 옮긴 일지의 흔적 */}
      {(project?.moved_entries?.length ?? 0) > 0 && (
        <ul className="moved-trail" data-testid="moved-trail">
          {project!.moved_entries!.map((item, index) => (
            <li key={`${item.to}-${item.date}-${index}`}>
              → {item.date} · {item.title} — 옮겨 간 일: <a href={projectLink(item.to)}>{item.to} {item.to_title}</a> ({item.at} 옮김)
            </li>
          ))}
        </ul>
      )}
      {moving && (
        <MoveEntryDialog entry={moving} projectId={projectId} onClose={() => setMoving(null)} onDone={() => load()} />
      )}

      {creatingEntry && (
        <EntryEditor
          projectId={project.id}
          saveTargets={lineage.map((item) => ({ id: item.id, label: `[${item.relation}] ${item.id} ${item.title}` }))}
          saveTo={saveTo}
          onSaveTo={setSaveTo}
          knownTags={meta.tags}
          dirName={project.dir_name}
          period={{ start: project.start_date, due: project.status === "done" && project.completed_at ? project.completed_at : project.due_date }}
          budget={project.no_effect ? null : project.effect_expected}
          initial={{ body: entrySeed ?? project.entry_template ?? "" }}
          onCancel={() => {
            // 편집기가 임시 기록 · 이번에 올린 첨부를 지운 **뒤에** 불린다 — 다시 읽어 수행 이력에서 빠지게 (TODO 213 ①)
            setCreatingEntry(false);
            setEntrySeed(null);
            setDraftEntryId(null);
            load(["entries", "files"]);
            onMetaChange();
          }}
          onSaved={(entry, options) => {
            if (options.close) {
              setCreatingEntry(false);
              setEntrySeed(null);
              setDraftEntryId(null);
              // 390 ① — 다른 일(다음 단계)를 골랐으면 저장한 뒤 그리로 옮긴다
              if (saveTo !== projectId) {
                const to = saveTo;
                void api.moveEntry(entry.id, to).then((done) => {
                  notifyInfo(`'${entry.title}' 일지를 ${done.project_id}(${done.project_title})에 저장했습니다.`, {
                    label: "되돌리기", run: async () => { await api.moveEntry(done.id, projectId); load(); },
                  });
                  load();
                }).catch((err: Error) => notifyError(`이 일에 저장했습니다 — 옮기지 못했습니다: ${err.message}`));
              }
            } else {
              setDraftEntryId(entry.id);
            }
            load();
            onMetaChange();
          }}
        />
      )}

      <ol className="timeline">
        {visibleEntries.map((entry, index) => (
          <Fragment key={entry.id}>
            {/* 선은 **가장 최근 정리 하나만** 긋는다 (TODO 35).
                정리마다 그으면 이력이 쌓일수록 선이 늘어 정작 경계가 안 보인다.
                그 아래에서 개별 기록의 정리 여부는 각 기록의 [아직 정리 전] 딱지가 말해 준다. */}
            {entry.id === latestReportBoundary && (
              <li className="report-marker" aria-hidden="true">
                <span>여기까지 {entry.reported_on} 정리함</span>
              </li>
            )}
            {renderEntry(entry, index)}
          </Fragment>
        ))}
        {visibleEntries.length === 0 && !creatingEntry && (
          <li className="empty card">
            {needle
              ? <EmptyState icon={SearchX} title={`"${entryFind.trim()}" 이(가) 든 기록이 없습니다.`} />
              : <EmptyState icon={NotebookPen} title="아직 기록이 없습니다. [기록 추가]로 첫 진행 내용을 남겨 보세요." />}
          </li>
        )}
      </ol>

    </>
  );
}
