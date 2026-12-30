import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SearchX, NotebookPen } from "lucide-react";
import EmptyState from "./EmptyState";
import PopMenu from "./PopMenu";
import { api } from "../api";
import { attempt, notifyError, notifyInfo } from "../notify";
import { isReadonly } from "../readonly";
import EntryAsk from "./EntryAsk";
import { canEditEntry, canEditProject, canWrite, getMe } from "../me";
import DraftWaiting from "./DraftWaiting";
import { PencilBadge } from "../presence";
import type { Entry } from "../types";
import { formatBytes } from "../upload";
import { formatDate, formatMoney, keepInView, stampParts, formatDateTime } from "../util";
import EntryEditor from "./EntryEditor";
import MoveEntryDialog from "./MoveEntryDialog";
import { projectLink } from "../nav";
import { DiffLines } from "./EditChanges";
import { MarkdownBody, splitMemos } from "./ProjectDetailParts";
import { saveFile } from "../saveFile";
import MemoThread, { openMemoCount } from "./MemoThread";
import LikeButton from "./LikeButton";
import TagLink from "./TagLink";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 일 화면의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectTimeline({ v }: { v: DetailView }) {
  const {
    projectId, meta, onMetaChange, changed, project, change, changeOn, entries, creatingEntry, setCreatingEntry, entrySeed, setEntrySeed, setDraftEntryId, editingEntryId, setEditingEntryId, setExpandedIds, expandAll, setExpandAll, entryFind, setEntryFind, onlyUnreported, setOnlyUnreported, highlightEntryId, load, editingNow, editGate, current, entryBase, needle, visibleEntries, latestReportBoundary, AUTO_OPEN, isOpen, collapsedCount, filesByEntry,
  } = v;
  // 390 — [옮기기] 창을 연 일지
  const [moving, setMoving] = useState<Entry | null>(null);
  // 가정용 TODO 38 · 40 — 머리줄의 [메모] 를 누른 일지(그 일지의 댓글 칸 끝에 입력 칸이 선다)
  const [memoFor, setMemoFor] = useState<number | null>(null);
  // 390 ① — 새 일지를 저장할 일(기본은 이 일). 다음 단계가 있을 때만 고르는 칸이 선다
  const [saveTo, setSaveTo] = useState(projectId);
  const [lineage, setLineage] = useState<{ id: string; title: string; relation: string }[]>([]);
  useEffect(() => {
    if (!creatingEntry) { setSaveTo(projectId); return; }
    api.moveTargets(projectId).then((data) => setLineage(data.items.filter((item) => item.relation && canEditProject(item.id)))).catch(() => setLineage([]));
  }, [creatingEntry, projectId]);

  // 가정용 TODO 92 — 저장하면 목록을 다시 읽는다. 날짜에 따라 기록의 자리가 달라지므로, 읽은 뒤 그 기록이 안 보이면 데려간다
  const saved = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (saved.current === null || creatingEntry || editingEntryId !== null) return;
    const row = document.getElementById(`entry-${saved.current}`);
    if (!row) return;
    saved.current = null;
    keepInView(row, 0.8);
  }, [entries]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleEntry(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 서버 PC 는 로그인 이름이 없다 — 거기서 쓴 메모의 작성자는 "서버 PC 를 쓰는 사람"(meta.leader), 그도 없으면 "관리자"(entry_memos.add_memo)
  const myName = getMe().name || getMe().author || meta.leader || (getMe().role === "owner" ? "관리자" : "");

  // 가정용 TODO 70 · 72 — 👍(봤어요): 👍 그림은 누르기 · 거두기, 숫자는 누른 사람 명단 말풍선. 보기만 계정도 누른다
  const likeButton = (entry: Entry) => (
    <LikeButton people={entry.likes} me={myName} testid="entry-like" what="이 일지"
      onToggle={(on) => api.likeEntry(entry.id, on).then(() => load(["entries"]))} />
  );

  // 가정용 TODO 113 — 메모 입력 칸 열기: 접혀 있으면 펼치고, 입력 칸에 커서를 두고, 그 칸이 보이는 데까지 화면을 옮긴다
  function openMemo(entry: Entry, index: number) {
    if (!isOpen(entry, index)) toggleEntry(entry.id);
    setMemoFor(null);   // 같은 일지에서 두 번째로 눌러도 다시 커서가 가게 — 한 번 비웠다 준다
    window.setTimeout(() => setMemoFor(entry.id), 0);
    window.setTimeout(() => document.querySelector(`#entry-${entry.id} .memo-compose`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 90);
  }

  function renderEntry(entry: Entry, index: number) {
    const memoCount = splitMemos(entry.body).marks.length;
    // 답할 메모 — 답이 없는 메모 가운데 내가 쓰지 않은 것 (가정용 TODO 38)
    const toAnswer = canWrite() && !isReadonly() ? openMemoCount(splitMemos(entry.body).marks, myName, entry.memo_likes) : 0;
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
                onSaved={(entry, options) => {
                  if (options.close) { saved.current = entry.id; setEditingEntryId(null); }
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
                    <span className="entry-day">{formatDate(entry.date, true)}</span>
                    {/* 394 — 기록 날짜(그 일을 한 날 · 정렬 기준) 옆에 작성 · 최종 수정 일시.
                        가정용 TODO 54 — 조각("… 작성" · "… 수정")마다 한 덩어리로: 좁은 화면에서 시각 한가운데나 이름 딱지 안에서 줄이 꺾였다 */}
                    {stampParts(entry.created_at, entry.updated_at).length > 0 && (
                      <span className="entry-stamp">
                        {stampParts(entry.created_at, entry.updated_at).map((part, i) => (
                          <Fragment key={part}>{i > 0 && " / "}<span className="stamp-part">{part}</span></Fragment>
                        ))}
                      </span>
                    )}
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
                  {/* 가정용 TODO 53 — 태그를 누르면 같은 태그의 일 · 일지를 찾는다 */}
                  {entry.tags.map((tag) => <TagLink key={tag} tag={tag} />)}
                  {/* 가정용 TODO 74 — 접힌 일지는 본문이 안 보여 👍 도 못 누른다: 제목 줄에 "👍 N" 만 읽기로(펼치면 본문 아래에서 누른다) */}
                  {!isOpen(entry, index) && (entry.likes?.length ?? 0) > 0 && (
                    <span className="like-peek" data-testid="entry-like-peek" title={`👍 ${entry.likes!.map((person) => person.name).join(" · ")}`}>👍 {entry.likes!.length}</span>
                  )}
                </div>
                {/* 가정용 TODO 111 — 단추 줄의 누름은 머리 줄(접고 펴기)로 넘어가지 않는다. 전에는 접힌 일지에서 [메모] · [답할 메모] 를
                    누르면 펼쳤다가 같은 누름으로 다시 접혀, 한 번 더 펼쳐야 입력 칸이 보였다(사용자 확인 2026-12-29) */}
                <div className="entry-actions" onClick={(event) => event.stopPropagation()}>
                  {/* 고치다 만 글이 남아 있다 — [수정] 을 누르면 되살아난다 (TODO 170) */}
                  <DraftWaiting draftKey={`entry:${entry.id}`} onOpen={() => void editGate.tryEdit(`entry:${entry.id}`, () => setEditingEntryId(entry.id))} />
                  <PencilBadge people={editingNow.get(`entry:${entry.id}`)} />
                  {/* 가정용 TODO 38 — 답이 없는 메모가 있으면 알린다. 누르면 일지를 펼쳐 댓글 칸을 보인다(답은 메모마다 [답글]) */}
                  {toAnswer > 0 && (
                    <button className="ghost" data-testid="entry-memo-answer" title="답이 달리지 않은 메모가 있습니다 — 펼쳐서 메모마다 [답글]로 답합니다"
                      onClick={() => {
                        if (!isOpen(entry, index)) toggleEntry(entry.id);
                        window.setTimeout(() => document.querySelector(`#entry-${entry.id} .memo-group.open`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
                      }}>
                      답할 메모 {toAnswer}
                    </button>
                  )}
                  {/* 가정용 TODO 113 — 머리 줄에는 "💬 N"(메모 수). 누르면 펼치고 메모 입력 칸으로 간다. 글 아래 👍 옆에도 같은 단추가 있다.
                      메모(댓글)는 가족 누구나(보기만 빼고). 보기만 계정에는 수만 보인다 */}
                  {canWrite() ? (
                    <button type="button" className="ghost memo-count" data-testid="entry-memo" aria-label={memoCount ? `메모 ${memoCount}개 — 메모 남기기` : "메모 남기기"}
                      title="이 일지에 메모(댓글)를 남깁니다 — 쓴 사람 · 담당의 '내 차례' 에 답할 메모로 뜹니다" onClick={() => openMemo(entry, index)}>
                      💬{memoCount ? ` ${memoCount}` : ""}
                    </button>
                  ) : memoCount > 0 ? <span className="like-peek" title={`메모 ${memoCount}개`}>💬 {memoCount}</span> : null}
                  {/* 구성원은 본인이 쓴 기록만 고치고 지운다 (TODO 233 ③) */}
                  <button data-write data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} data-not-mine={canEditEntry(projectId, entry.author) ? undefined : true} className="ghost" onClick={() => void editGate.tryEdit(`entry:${entry.id}`, () => setEditingEntryId(entry.id))}>
                    수정
                  </button>
                  {/* 가정용 TODO 35 D4 — 가장 잦은 [메모] · [수정] 만 밖에 두고, 이어쓰기 · 옮기기 · 삭제는 [⋯] 안에.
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
                      {/* 390 — 다른 일(다음 단계)로 옮기기 · 이어 쓰기 */}
                      <button type="button" data-write data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} data-not-mine={canEditEntry(projectId, entry.author) ? undefined : true} className="pop-item"
                        title="다른 일(다음 단계 등)로 옮기거나, 원문은 두고 이어 씁니다" onClick={() => setMoving(entry)}>
                        옮기기
                      </button>
                      <button type="button"
                        className="pop-item danger"
                        data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} data-not-mine={canEditEntry(projectId, entry.author) ? undefined : true}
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
                    {/* 본문을 고칠 수 있으면(쓴 사람 · 대표 · 관리자) 본문 저장으로, 쓰지는 않았지만 **이 일의 담당**이면 체크만 바꾸는 길로.
                        담당도 아니고 쓰지도 않았으면 체크박스는 보기만 (가정용 TODO 107 — 2026-12-28 사용자 결정. 전에는 누구나: TODO 38) */}
                    <MarkdownBody text={memo.main} base={entryBase}
                      onToggleTask={isReadonly() || !canWrite() ? undefined : canEditEntry(projectId, entry.author) ? (next) =>
                        api.updateEntry(entry.id, { body: memo.tail ? `${next.replace(/\s+$/, "")}\n\n${memo.tail}` : next, ...(entry.updated_at ? { base_updated_at: entry.updated_at } : {}) })
                          .then(() => load(["entries"])).catch((err: Error) => { notifyError(err.message); return load(["entries"]); })
                      : !canEditProject(projectId) ? undefined : (next, line) =>
                        api.toggleEntryTask(entry.id, line, /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(next.split("\n")[line] ?? ""), memo.main.split("\n")[line] ?? "")
                          .then(() => load(["entries"])).catch((err: Error) => { notifyError(err.message); return load(["entries"]); })} />
                    {/* 가정용 TODO 74 — 👍 는 본문을 다 읽은 뒤: 본문 바로 아래 왼쪽(페이스북 · 밴드 · 슬랙 · 팀즈 · 깃허브처럼). 메모 줄의 👍 와 같은 자리 · 모양 */}
                    {/* 가정용 TODO 113 — 글 아래 한 줄(네이버처럼): 👍 · 💬 메모 · 확인 부탁. 글을 다 읽고 내려온 자리에서 바로 메모를 남긴다 */}
                    <div className="entry-like-row">
                      {likeButton(entry)}
                      {canWrite() && !isReadonly() && (
                        <button type="button" className="ghost small memo-open" data-testid="entry-memo-row" onClick={() => openMemo(entry, index)}>
                          💬 메모{memo.marks.length ? ` ${memo.marks.length}` : ""}
                        </button>
                      )}
                      {/* 가정용 TODO 109 — 확인 부탁: 이 일지를 누가 봐 달라고 짚는다(받은 사람의 내 차례 · 휴대폰 알림) */}
                      {!isReadonly() && (
                        <EntryAsk entry={entry} me={myName} accounts={meta.accounts ?? []} onChanged={() => void load(["entries"])}
                          canAsk={canWrite() && (canEditEntry(projectId, entry.author) || canEditProject(projectId))} />
                      )}
                    </div>
                    <MemoThread entryId={entry.id} marks={memo.marks} adding={memoFor === entry.id} likes={entry.memo_likes} me={myName}
                      onAddingDone={() => setMemoFor(null)} onChanged={() => void load(["entries"])} />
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
                  {/* 가정용 TODO 96 — 첨부가 여럿이면 zip 하나로. 홈 화면 앱(아이폰)은 화면을 옮기지 않고 받아 둔다 */}
                  {(filesByEntry.get(entry.id) ?? []).length > 1 && (
                    <a className="button-like ghost small files-all" data-testid="entry-files-all" href={`/api/entries/${entry.id}/attachments.zip`}
                      title={`첨부 ${(filesByEntry.get(entry.id) ?? []).length}개를 zip 파일 하나로 받습니다`}
                      onClick={(event) => {
                        const size = (filesByEntry.get(entry.id) ?? []).reduce((sum, file) => sum + (file.size_bytes ?? 0), 0);
                        if (saveFile(event.currentTarget.getAttribute("href") ?? "", { size })) event.preventDefault();
                      }}>
                      한번에 내려받기
                    </a>
                  )}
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
          {/* 가정용 TODO 59 — 글자처럼 보이는 단추다. "small" 을 함께 달면 주 단추의 규칙(올리면 밤색 바탕)이 걸려 글자가 묻혔다 */}
          {onlyUnreported && !needle && (
            <button type="button" className="linkish" data-testid="only-unreported-off" onClick={() => setOnlyUnreported(false)}>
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
          {!creatingEntry && <DraftWaiting draftKey={`entry:new-${projectId}`} onOpen={() => setCreatingEntry(true)} />}
          {/* 317 — 다른 창에서 이 일에 새 기록을 쓰는 중 */}
          <PencilBadge people={editingNow.get(`entry:new-${projectId}`)} label="새 기록 쓰는 중" />
          <button onClick={() => setCreatingEntry(true)}>기록 추가</button>
        </div>
      </div>

      {/* 가정용 TODO 76 — 주소의 일지가 없다(지웠다): 머리 줄 아래 따로 한 줄 */}
      {v.missingEntry && (
        <p className="entry-missing" role="status" data-testid="entry-missing">
          찾는 일지가 없습니다 — 지운 일지입니다.{" "}
          <button type="button" className="linkish" onClick={() => v.setMissingEntry(false)}>닫기</button>
        </p>
      )}
      {/* 390 — 다른 일로 옮긴 일지의 흔적 */}
      {(project?.moved_entries?.length ?? 0) > 0 && (
        <ul className="moved-trail" data-testid="moved-trail">
          {project!.moved_entries!.map((item, index) => (
            <li key={`${item.to}-${item.date}-${index}`}>
              → {formatDate(item.date)} · {item.title} — 옮겨 간 일: <a href={projectLink(item.to)}>{item.to} {item.to_title}</a> ({formatDateTime(item.at)} 옮김)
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
              saved.current = entry.id;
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
                <span title={entry.reported_on ?? undefined}>여기까지 {formatDate(entry.reported_on)} 정리함</span>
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
