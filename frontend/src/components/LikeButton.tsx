import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { attempt } from "../notify";

export type LikePerson = { name: string; at?: string };

/**
 * 가정용 TODO 70 · 72 — 👍(봤어요). 진행일지 · 메모마다 하나.
 *
 * 단추는 둘로 나뉜다(TODO 72, 사용자가 고른 (가)): **👍 그림**을 누르면 내 👍 를 넣고 거두고, **숫자**를 누르면 누른 사람 명단이
 * 말풍선으로 뜬다 — 말풍선을 다시 누르거나 다른 곳을 누르면 닫힌다. PC 는 숫자에 마우스를 올려도 같은 말풍선.
 * 전에는 명단이 글 아래 · 단추 옆에 늘 나와 "여기저기 손가락이 있어서 산만" 했다.
 * 보기만 계정도 누른다 — 그래서 `data-write` 를 달지 않는다(읽기 전용 화면이 숨기는 단추가 아니다).
 */
export default function LikeButton({ people, me, onToggle, testid, what }: {
  people: LikePerson[] | undefined;
  me: string;
  onToggle: (on: boolean) => Promise<unknown>;
  testid: string;
  /** 화면 읽기 프로그램 · 말 — "이 일지" · "이 메모" */
  what: string;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const list = people ?? [];
  const mine = Boolean(me) && list.some((person) => person.name === me);
  const names = list.map((person) => person.name);
  // 말풍선 밖을 누르면 닫는다
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [open]);
  useLayoutEffect(() => { if (names.length === 0) setOpen(false); }, [names.length]);
  const shown = (open || hover) && names.length > 0;
  return (
    // 가정용 TODO 74 — 팀즈 채팅의 반응처럼 틀 없이 "👍 2". 내가 눌렀으면 옅은 바탕, 아무도 안 눌렀으면 흐린 👍 만
    <span className={`like${mine ? " mine" : ""}${names.length ? " has" : ""}`} data-testid={testid} ref={box} onClick={(event) => event.stopPropagation()}>
      <button type="button" className={mine ? "like-button on" : "like-button"} aria-pressed={mine}
        aria-label={`${what}에 👍${mine ? " (내가 누름 — 다시 누르면 거둡니다)" : ""}`} title={mine ? "다시 누르면 👍 를 거둡니다" : `${what}에 👍(봤어요)를 남깁니다 — 글을 쓰지 않아도 확인했다는 표시입니다`}
        disabled={busy}
        onClick={async (event) => {
          event.stopPropagation();
          setBusy(true);
          await attempt(() => onToggle(!mine));
          setBusy(false);
        }}>
        <span aria-hidden="true">👍</span>
      </button>
      {names.length > 0 && (
        <button type="button" className={open ? "like-count on" : "like-count"} data-testid={`${testid}-count`} aria-expanded={open}
          aria-label={`👍 ${names.length}명: ${names.join(", ")} — 누르면 명단`}
          onClick={(event) => { event.stopPropagation(); setOpen((now) => !now); }}
          onPointerEnter={(event) => { if (event.pointerType === "mouse") setHover(true); }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setHover(false); }}>
          {names.length}
        </button>
      )}
      {shown && (
        <span className="like-pop" role="tooltip" data-testid={`${testid}-names`}
          onClick={(event) => { event.stopPropagation(); setOpen(false); setHover(false); }}>
          <span aria-hidden="true">👍 </span>{names.join(" · ")}
        </span>
      )}
    </span>
  );
}

/** 메모(답) 한 줄을 가리키는 열쇠 — 서버 entry_likes.memo_key 와 같은 꼴 */
export const memoKey = (mark: { date: string; by: string; text: string }) => `${mark.date}|${mark.by.trim()}|${mark.text.trim()}`;
