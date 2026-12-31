import { useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { attempt } from "../notify";
import { canEditMemo, canWrite } from "../me";
import { linkParts } from "../markdown";
import { isReadonly } from "../readonly";
import { NO_CHANGE } from "../unsaved";
import { formatDate } from "../util";
import type { MemoMark } from "./ProjectDetailParts";
import LikeButton, { memoKey, type LikePerson } from "./LikeButton";
import PopMenu from "./PopMenu";

/** 메모 하나와 그 답들 — 파일의 줄 차례가 곧 묶음이다(답은 위로 가장 가까운 메모의 것, 서버 entry_memos.threads 와 같은 규칙) */
export type MemoGroup = { memo: MemoMark; answers: MemoMark[] };
export function groupMemos(marks: MemoMark[]): MemoGroup[] {
  const out: MemoGroup[] = [];
  for (const mark of marks) {
    if (mark.kind === "memo" || out.length === 0 || out[out.length - 1].memo.kind !== "memo") out.push({ memo: mark, answers: [] });
    else out[out.length - 1].answers.push(mark);
  }
  return out;
}

/** 답할 메모의 수 — 답이 하나도 달리지 않은 메모 가운데 **내가 쓰지 않은 것**(서버 entry_memos.open_memos · my_work 와 같은 규칙).
 *  전에는 "마지막 줄이 메모일 때" 만이라 앞의 메모에는 답할 수 없었다 */
export function openMemoCount(marks: MemoMark[], me: string, likes?: Record<string, LikePerson[]>): number {
  return groupMemos(marks).filter((group) => isOpenMemo(group, likes) && group.memo.by !== me).length;
}

/** 답할 메모인가 — 답이 없고, 가정용 TODO 70: 쓴 사람 말고 누가 👍 를 누르지도 않은 메모(서버 entry_memos.open_memos 와 같은 규칙) */
export function isOpenMemo(group: MemoGroup, likes?: Record<string, LikePerson[]>): boolean {
  if (group.memo.kind !== "memo" || group.answers.length > 0) return false;
  return !(likes?.[memoKey(group.memo)] ?? []).some((person) => person.name !== group.memo.by);
}

/** 한 줄 입력 — Enter 로 올리고 Esc 로 닫는다. 창(prompt)을 띄우지 않고 그 자리에서 쓴다 */
function MemoInput({ label, initial = "", submit, onDone, testid }: {
  label: string; initial?: string; submit: (text: string) => Promise<unknown>; onDone: () => void; testid: string;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const clean = text.trim();
  const changed = clean !== initial.trim();   // 가정용 TODO 82 · 118 — [저장] 은 고친 것이 있을 때만 켜진다(다른 저장 단추와 같게)
  async function send() {
    if (!clean || busy) return;
    if (!changed) { onDone(); return; }
    setBusy(true);
    const ok = await attempt(() => submit(clean));
    setBusy(false);
    if (ok) onDone();
  }
  return (
    <form className="memo-form" data-testid={testid} onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <input type="text" value={text} maxLength={1000} autoFocus aria-label={label} placeholder={label}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onDone(); } }} />
      {/* 가정용 TODO 118 — [취소] → [저장] 차례, 이름은 다른 고치기와 같은 "저장" */}
      <button type="button" className="ghost small" onClick={onDone}>취소</button>
      <button type="submit" className="small" disabled={!clean || busy || !changed} title={changed ? undefined : NO_CHANGE}>{busy ? "저장 중…" : "저장"}</button>
    </form>
  );
}

/**
 * 가정용 TODO 113 — 메모 묶음 맨 아래의 **늘 보이는 입력 칸**(댓글 창처럼). 길게 쓰면 칸이 늘어난다.
 * Enter 로 보낸다(메모는 한 줄로 적힌다 — 줄바꿈은 서버가 빈칸으로 바꾼다). 한글을 조합하는 중의 Enter 는 보내지 않는다.
 */
function MemoCompose({ label, submit, onSent, onEscape, testid, focus }: {
  label: string; submit: (text: string) => Promise<unknown>; onSent: () => void; onEscape: () => void; testid: string;
  /** 바뀔 때마다 칸에 커서를 둔다([💬 메모] · [답글] 을 누른 때) */
  focus: number;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const clean = text.trim();
  const fit = () => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  useLayoutEffect(fit, [text]);
  useLayoutEffect(() => { if (focus > 0) area.current?.focus(); }, [focus]);
  async function send() {
    if (!clean || busy) return;
    setBusy(true);
    const ok = await attempt(() => submit(clean));
    setBusy(false);
    if (!ok) return;
    setText("");
    area.current?.blur();   // 휴대폰 글자판을 내려 방금 올린 메모가 보이게
    onSent();
  }
  return (
    <form className="memo-compose" data-testid={testid} onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea ref={area} rows={1} value={text} maxLength={1000} aria-label={label} placeholder={label} enterKeyHint="send"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); setText(""); area.current?.blur(); onEscape(); }
          else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void send(); }
        }} />
      <button type="submit" className="primary small" disabled={!clean || busy}>{busy ? "보내는 중…" : "보내기"}</button>
    </form>
  );
}

/**
 * 진행일지의 메모 · 답 — **게시판 댓글처럼** (가정용 TODO 38 · 113).
 *
 * 메모마다 [답글]이 있고, 답은 그 메모 바로 아래에 달린다. 메모는 가족 누구나(보기만 빼고) 남기고, 고치고 지우는 것은
 * **자기가 쓴 줄만**(관리자 · 대표는 모두). 답이 달린 메모를 관리자 · 대표가 지우면 그 답도 함께 지운다.
 *
 * 가정용 TODO 113(사용자 — "아내가 메모로 답변하는 것에 대해서 댓글 다는게 불편하다" · 네이버 구조를 본떠):
 * - 묶음 맨 아래에 입력 칸이 **늘 보인다**(메모가 하나라도 있으면. 없으면 [💬 메모] 를 눌렀을 때). 전에는 머리 줄의 [메모] 를 찾아 눌러야 열렸다
 * - [답글] 을 누르면 같은 입력 칸이 "○○ 님에게 답글" 로 바뀐다(메모마다 작은 입력 칸이 따로 열리지 않는다)
 * - 메모 줄에는 👍 · [답글] 만, [수정] · [삭제] 는 [⋯] 안에(휴대폰에서 줄마다 단추 넷이 빽빽했다)
 */
export default function MemoThread({ entryId, marks, adding, onAddingDone, onChanged, likes, me = "" }: {
  entryId: number; marks: MemoMark[]; adding: boolean; onAddingDone: () => void; onChanged: () => void;
  /** 가정용 TODO 70 — 메모(답)마다 👍 를 누른 사람 · 지금의 나 */
  likes?: Record<string, LikePerson[]>; me?: string;
}) {
  const [editing, setEditing] = useState<number | null>(null);     // 고치는 줄
  const [replyTo, setReplyTo] = useState<MemoMark | null>(null);   // 답글을 다는 메모
  const [focus, setFocus] = useState(0);
  const writable = canWrite() && !isReadonly();
  const groups = groupMemos(marks);
  // [💬 메모] 를 눌러 들어왔으면 입력 칸에 커서를
  useLayoutEffect(() => { if (adding) setFocus((n) => n + 1); }, [adding]);
  if (groups.length === 0 && !adding) return null;
  // 답글을 달던 메모가 그 사이 지워지거나 바뀌었으면 답글 지정을 푼다
  const target = replyTo && marks.find((mark) => mark.index === replyTo.index && mark.text === replyTo.text && mark.kind === "memo") ? replyTo : null;

  function line(mark: MemoMark, answers: number) {
    const mine = canEditMemo(mark.by) && !isReadonly();
    return (
      <div className={`memo-line memo-${mark.kind}${target?.index === mark.index ? " replying" : ""}`} data-memo-by={mark.by}>
        <span className="memo-kind">{mark.kind === "memo" ? "💬 메모" : "↳ 답"}</span>
        {/* 가정용 TODO 54 — 날짜는 일지와 같은 꼴("12월 19일")로, 날짜 · 이름은 각각 한 덩어리 */}
        <span className="muted"><span className="nowrap" title={mark.date}>{formatDate(mark.date)}</span> · <span className="nowrap">{mark.by}</span></span>
        {editing === mark.index ? (
          <MemoInput label={mark.kind === "memo" ? "메모 고치기" : "답 고치기"} initial={mark.text} testid="memo-edit-form"
            submit={(text) => api.editEntryMemo(entryId, mark.index, text, mark.text)} onDone={() => { setEditing(null); onChanged(); }} />
        ) : (
          <>
            {/* 가정용 TODO 119 — 메모 속의 웹 주소는 누르면 새 창으로 열린다(본문의 링크와 같게) */}
            <span className="memo-text">
              {linkParts(mark.text).map((part, i) => (part.href
                ? <a key={i} href={part.href} target="_blank" rel="noreferrer noopener" data-testid="memo-link">{part.text}</a>
                : part.text))}
            </span>
            {/* 아래 한 줄: [👍] 는 왼쪽, [답글] · [⋯] 는 오른쪽. 보기만 계정도 👍 는 누른다 */}
            <span className="memo-foot">
              <LikeButton people={likes?.[memoKey(mark)]} me={me} testid="memo-like" what={mark.kind === "memo" ? "이 메모" : "이 답"}
                onToggle={(on) => api.likeEntry(entryId, on, memoKey(mark)).then(onChanged)} />
              <span className="memo-actions">
                {mark.kind === "memo" && writable && (
                  <button type="button" className="ghost small" data-testid="memo-reply" onClick={() => { setReplyTo(mark); setFocus((n) => n + 1); }}>답글</button>
                )}
                {mine && (
                  <PopMenu label="⋯" title="더 보기 — 수정 · 삭제" buttonClass="ghost small memo-more" testid="memo-more">
                    <button type="button" className="pop-item" data-testid="memo-edit" onClick={() => setEditing(mark.index)}>수정</button>
                    <button type="button" className="pop-item danger" data-testid="memo-delete"
                      onClick={async () => {
                        const what = mark.kind === "memo" ? "메모" : "답";
                        const tail = answers > 0 ? `\n달린 답 ${answers}건도 함께 지워집니다.` : "";
                        if (!window.confirm(`이 ${what}을 지울까요?\n"${mark.text}"${tail}`)) return;
                        if (await attempt(() => api.deleteEntryMemo(entryId, mark.index, mark.text))) onChanged();
                      }}>삭제</button>
                  </PopMenu>
                )}
              </span>
            </span>
          </>
        )}
      </div>
    );
  }

  return (
    <ul className="memo-thread" data-testid="memo-thread">
      {groups.map((group) => (
        <li key={group.memo.index} className={isOpenMemo(group, likes) ? "memo-group open" : "memo-group"}>
          {line(group.memo, group.answers.length)}
          {group.answers.map((answer) => <div key={answer.index}>{line(answer, 0)}</div>)}
        </li>
      ))}
      {writable && (
        <li className="memo-compose-row">
          {target && (
            <p className="memo-replying" data-testid="memo-replying">
              <span>↳ <b>{target.by}</b> 님에게 답글 <span className="muted">“{target.text.length > 24 ? `${target.text.slice(0, 24)}…` : target.text}”</span></span>
              <button type="button" className="link-button" data-testid="memo-reply-cancel" onClick={() => setReplyTo(null)}>취소</button>
            </p>
          )}
          <MemoCompose focus={focus} testid={target ? "memo-reply-form" : "memo-add-form"}
            label={target ? "답글을 적어 주세요" : groups.length === 0 ? "메모(댓글)를 적어 주세요 — 일지 끝에 남습니다" : "메모 남기기…"}
            submit={(text) => (target ? api.answerEntryMemoAt(entryId, target.index, text, target.text) : api.addEntryMemo(entryId, text))}
            onSent={() => { setReplyTo(null); onAddingDone(); onChanged(); }}
            onEscape={() => { setReplyTo(null); onAddingDone(); }} />
        </li>
      )}
    </ul>
  );
}
