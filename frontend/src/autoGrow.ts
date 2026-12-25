import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { caretPoint } from "./components/MdToolbar";
import { TOUCH } from "./touch";

/**
 * 가정용 TODO 88 — 글 칸이 쓴 만큼 길어진다(지우면 줄어든다). 진행일지 · 개요 · 정리가 같이 쓴다.
 *
 * 높이가 아니라 **최소 높이**를 준다 — 손잡이로 더 늘린 크기와, 넓은 화면에서 미리보기를 따라 늘어나는 것이 그대로 산다.
 * 글보다 한 줄 넉넉히 둔다 — 줄을 바꾸는 순간에도 칸 안이 따로 굴러가지 않는다.
 */
function fit(el: HTMLTextAreaElement): void {
  const hold = el.parentElement;
  if (!hold) return;
  // 줄어드는 것을 보려면 칸을 접고 재야 한다. 그동안 둘레의 높이를 붙들어 화면이 튀지 않게
  const kept = hold.style.minHeight;
  const height = el.style.height;
  hold.style.minHeight = `${hold.offsetHeight}px`;
  el.style.minHeight = "";
  el.style.height = "0px";
  const css = getComputedStyle(el);
  const border = parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth);
  const wanted = Math.ceil(el.scrollHeight + border);
  const base = parseFloat(css.minHeight) || 0;
  const line = parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.4;
  el.style.height = height;
  if (wanted > base) el.style.minHeight = `${Math.ceil(wanted + line)}px`;
  hold.style.minHeight = kept;
}

/** 쓰는 줄이 글자판(또는 화면 끝) 아래나 위에 붙은 단추 줄 뒤로 가면 보이는 데까지 화면을 옮긴다 */
function reveal(el: HTMLTextAreaElement): void {
  const point = caretPoint(el, el.selectionEnd);
  const top = el.getBoundingClientRect().top + point.top;
  const view = window.visualViewport;
  // 아이폰은 글자판 위에 띠(자동 완성 · ✓)가 글을 덮고 뜬다 — 그만큼 더 띄운다
  const floor = (view ? view.offsetTop + view.height : window.innerHeight) - (TOUCH ? 56 : 8);
  const bar = el.closest(".md-zone")?.querySelector(".md-toolbar")?.getBoundingClientRect().bottom ?? 0;
  const down = top + point.height - floor;
  const move = down > 0 ? down : Math.min(0, top - bar - 4);
  if (move) window.scrollBy({ top: move, behavior: "instant" });
}

export function useAutoGrow(target: RefObject<HTMLTextAreaElement | null>, value: string): void {
  const last = useRef<{ el: HTMLTextAreaElement | null; value: string; width: number }>({ el: null, value: "", width: 0 });

  // 칸은 편집을 열 때 생기고 미리보기를 여닫으면 폭이 바뀐다 — 그릴 때마다 보되, 달라졌을 때만 잰다
  useLayoutEffect(() => {
    const el = target.current;
    const before = last.current;
    if (!el) { before.el = null; return; }
    const typed = before.el === el && before.value !== value;
    if (before.el === el && !typed && before.width === el.clientWidth) return;
    if (el.clientWidth) fit(el);   // 다른 탭 뒤에 숨어 있으면 폭이 0 — 다시 보일 때 잰다
    last.current = { el, value, width: el.clientWidth };
    if (typed && el.clientWidth && document.activeElement === el) reveal(el);
  });

  // 기기를 돌리거나 숨었던 탭이 다시 보일 때 — 칸이 새로 생기면 새 칸을 지켜본다
  const watch = useRef<{ el: HTMLTextAreaElement; seen: ResizeObserver } | null>(null);
  useEffect(() => {
    const el = target.current;
    if (watch.current?.el === el || typeof ResizeObserver === "undefined") return;
    watch.current?.seen.disconnect();
    watch.current = null;
    if (!el) return;
    const seen = new ResizeObserver(() => {
      if (!el.clientWidth || el.clientWidth === last.current.width) return;
      fit(el);
      last.current.width = el.clientWidth;
    });
    seen.observe(el);
    watch.current = { el, seen };
  });
  useEffect(() => () => { watch.current?.seen.disconnect(); watch.current = null; }, []);
}
