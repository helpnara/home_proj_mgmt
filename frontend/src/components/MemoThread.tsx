import { useState } from "react";
import { api } from "../api";
import { attempt } from "../notify";
import { canEditMemo, canWrite } from "../me";
import { isReadonly } from "../readonly";
import { formatDate } from "../util";
import type { MemoMark } from "./ProjectDetailParts";
import LikeButton, { memoKey, type LikePerson } from "./LikeButton";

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
  async function send() {
    if (!clean || busy) return;
    if (clean === initial.trim()) { onDone(); return; }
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
      <button type="submit" className="ghost small" disabled={!clean || busy}>{busy ? "올리는 중…" : "올리기"}</button>
      <button type="button" className="ghost small" onClick={onDone}>취소</button>
    </form>
  );
}

/**
 * 진행일지의 메모 · 답 — **게시판 댓글처럼** (가정용 TODO 38).
 *
 * 전에는 답이 늘 일지 끝에 붙어 "마지막 메모" 에만 답할 수 있었다. 이제 메모마다 [답글]이 있고, 답은 그 메모 바로 아래에 달린다.
 * 메모는 가족 누구나(보기만 빼고) 남기고, 고치고 지우는 것은 **자기가 쓴 줄만**(관리자 · 대표는 모두).
 * 답이 달린 메모를 관리자 · 대표가 지우면 그 답도 함께 지운다(남은 답이 앞 메모의 답처럼 보이지 않게).
 */
export default function MemoThread({ entryId, marks, adding, onAddingDone, onChanged, likes, me = "" }: {
  entryId: number; marks: MemoMark[]; adding: boolean; onAddingDone: () => void; onChanged: () => void;
  /** 가정용 TODO 70 — 메모(답)마다 👍 를 누른 사람 · 지금의 나 */
  likes?: Record<string, LikePerson[]>; me?: string;
}) {
  // 지금 열린 입력 칸 — "reply:메모 번호" · "edit:줄 번호"
  const [open, setOpen] = useState<string | null>(null);
  const writable = canWrite() && !isReadonly();
  const groups = groupMemos(marks);
  if (groups.length === 0 && !adding) return null;
  const done = () => { setOpen(null); onChanged(); };

  function line(mark: MemoMark, answers: number) {
    const editing = open === `edit:${mark.index}`;
    const mine = canEditMemo(mark.by) && !isReadonly();
    return (
      <div className={`memo-line memo-${mark.kind}`} data-memo-by={mark.by}>
        <span className="memo-kind">{mark.kind === "memo" ? "💬 메모" : "↳ 답"}</span>
        {/* 가정용 TODO 54 — 날짜는 일지와 같은 꼴("12월 19일")로, 날짜 · 이름은 각각 한 덩어리 */}
        <span className="muted"><span className="nowrap" title={mark.date}>{formatDate(mark.date)}</span> · <span className="nowrap">{mark.by}</span></span>
        {editing ? (
          <MemoInput label={mark.kind === "memo" ? "메모 고치기" : "답 고치기"} initial={mark.text} testid="memo-edit-form"
            submit={(text) => api.editEntryMemo(entryId, mark.index, text, mark.text)} onDone={done} />
        ) : (
          <>
            <span className="memo-text">{mark.text}</span>
            {/* 가정용 TODO 72 — 아래 한 줄: [👍] 는 왼쪽, [답글] · [수정] · [삭제] 는 오른쪽(한데 묶여 맥락이 안 맞아 보였다). 보기만 계정도 👍 는 누른다 */}
            <span className="memo-foot">
            <LikeButton people={likes?.[memoKey(mark)]} me={me} testid="memo-like" what={mark.kind === "memo" ? "이 메모" : "이 답"}
              onToggle={(on) => api.likeEntry(entryId, on, memoKey(mark)).then(onChanged)} />
            <span className="memo-actions">
              {mark.kind === "memo" && writable && (
                <button type="button" className="ghost small" data-testid="memo-reply" onClick={() => setOpen(`reply:${mark.index}`)}>답글</button>
              )}
              {mine && (
                <>
                  <button type="button" className="ghost small" data-testid="memo-edit" onClick={() => setOpen(`edit:${mark.index}`)}>수정</button>
                  <button type="button" className="ghost small danger" data-testid="memo-delete"
                    onClick={async () => {
                      const what = mark.kind === "memo" ? "메모" : "답";
                      const tail = answers > 0 ? `\n달린 답 ${answers}건도 함께 지워집니다.` : "";
                      if (!window.confirm(`이 ${what}을 지울까요?\n"${mark.text}"${tail}`)) return;
                      if (await attempt(() => api.deleteEntryMemo(entryId, mark.index, mark.text))) onChanged();
                    }}>삭제</button>
                </>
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
          {open === `reply:${group.memo.index}` && (
            <div className="memo-line memo-answer">
              <span className="memo-kind">↳ 답</span>
              <MemoInput label="답글을 한 줄로 적어 주세요" testid="memo-reply-form"
                submit={(text) => api.answerEntryMemoAt(entryId, group.memo.index, text, group.memo.text)} onDone={done} />
            </div>
          )}
        </li>
      ))}
      {adding && writable && (
        <li className="memo-group">
          <div className="memo-line memo-memo">
            <span className="memo-kind">💬 메모</span>
            <MemoInput label="메모(댓글)를 한 줄로 적어 주세요 — 일지 끝에 남습니다" testid="memo-add-form"
              submit={(text) => api.addEntryMemo(entryId, text)} onDone={() => { onAddingDone(); onChanged(); }} />
          </div>
        </li>
      )}
    </ul>
  );
}
