/**
 * 짧은 글 꺾임 (TODO 519) — 이름표 · 단추 · 머리 · 딱지 같은 **짧은 글이 단어 중간에서** 줄이 바뀐 곳("연 / 도").
 * 문장은 보지 않는다(띄어쓰기에서 바뀐 줄도 정상). 브라우저 안에서 도는 함수라 바깥 것을 쓰지 않는다.
 * overlap.mjs(모든 화면 × 네 폭)와 screens.mjs(시험이 여는 모든 창)가 함께 쓴다.
 */
export const BROKEN_WORDS = (selector = "body") => {
  const SHORT = "label, button, th, dt, h1, h2, h3, h4, .tag, .chip, .hint-chip, .status, .people-pill, .dash-chip, .button-like, summary, option";
  const out = [];
  for (const root of document.querySelectorAll(selector)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walk.nextNode());) {
      const el = node.parentElement, text = node.textContent;
      if (!el || !text.trim() || el.closest("textarea, select, script, style, code, pre, svg, .markdown, [hidden], .print-only")) continue;
      if (el.closest("details:not([open]) > :not(summary)")) continue;
      const brief = text.trim().length <= 12;
      if (!brief && !(el.closest(SHORT) && text.trim().length <= 40)) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || style.writingMode !== "horizontal-tb") continue;
      for (const word of text.matchAll(/[^\s·/(),~—-]{2,12}/g)) {
        if (!/[가-힣]/.test(word[0])) continue;
        const range = document.createRange();
        range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
        const tops = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 1).map((r) => r.top);
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 4) {
          const path = []; for (let e = el; e && e !== document.body && path.length < 3; e = e.parentElement) path.unshift(e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : ""));
          out.push({ kind: "글꺾임", where: path.join(" > "), text: `${word[0]} ← ${text.trim().slice(0, 24)}` });
          break;
        }
      }
    }
  }
  return out;
};
