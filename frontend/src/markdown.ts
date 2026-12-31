import MarkdownIt from "markdown-it";

import { photoSize } from "./photos";

const renderer = new MarkdownIt({ html: false, linkify: true, breaks: true });

/** 상대 경로(assets/...)를 서버가 서빙하는 절대 경로로 바꾼다. */
function resolveHref(href: string, base?: string): string {
  if (!base) return href;
  if (/^[a-z]+:/i.test(href) || href.startsWith("//") || href.startsWith("/") || href.startsWith("#")) {
    return href;
  }
  return `${base}/${href}`;
}

// 가정용 TODO 110 — 형광펜: `==글==` → <mark>글</mark> (느린 여백과 같은 적는 법). 여는 표시 바로 뒤 · 닫는 표시 바로 앞이 빈칸이면
// 형광펜이 아니다("a == b" 같은 글을 건드리지 않는다). 한 줄 안에서만, 안쪽의 굵게 · 링크는 그대로 먹는다
renderer.inline.ruler.before("emphasis", "mark", (state, silent) => {
  const { src, pos } = state;
  if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d || src.charCodeAt(pos + 2) === 0x3d) return false;
  const end = src.indexOf("==", pos + 2);
  if (end < 0 || end >= state.posMax) return false;
  const inner = src.slice(pos + 2, end);
  if (!inner || /^\s|\s$/.test(inner) || inner.includes("\n")) return false;
  if (!silent) {
    state.push("mark_open", "mark", 1).markup = "==";
    const max = state.posMax;
    state.pos = pos + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push("mark_close", "mark", -1).markup = "==";
  }
  state.pos = end + 2;
  return true;
});

const renderImage = renderer.renderer.rules.image!;
renderer.renderer.rules.image = (tokens, idx, options, env, self) => {
  const src = tokens[idx].attrGet("src");
  if (src) {
    const full = resolveHref(src, env?.base);
    // 가정용 TODO 100 — 이 서버의 사진은 **가벼운 한 벌**(?v=view)을 받는다. 크게 보기 · 원본 열기는 원본(PhotoViewer 가 v 를 뗀다).
    // 줄일 것이 없으면 서버가 원본을 그대로 준다. 화면 밖의 사진은 가까이 갈 때 받는다(loading=lazy)
    const local = full.startsWith("/files/") && /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(full.split(/[?#]/)[0]);
    tokens[idx].attrSet("src", local ? `${full}${full.includes("?") ? "&" : "?"}v=view` : full);
    tokens[idx].attrSet("loading", "lazy");
    tokens[idx].attrSet("decoding", "async");
    // 가정용 TODO 94 · 100 — 크기를 알면 처음부터 단다: 사진이 오기 전에 자리가 잡히고, 사진 묶음의 줄이 흔들리지 않는다
    const size = photoSize(full);
    if (size) {
      tokens[idx].attrSet("style", size.width ? `--ar:${size.ratio};--w:${size.width}px` : `--ar:${size.ratio}`);
      if (size.width) tokens[idx].attrJoin("class", "sized");
    }
  }
  return renderImage(tokens, idx, options, env, self);
};

/**
 * 사진 묶음 (가정용 TODO 94) — **사진만** 연달아 있는 문단(둘 이상)에 `photos` 를 단다. 넓은 화면은 이것을 여러 줄로 나란히 놓는다.
 * 사진을 여러 장 고르면 한 줄에 하나씩 이어 들어가고(한 문단), 한 장씩 붙이면 빈 줄로 떨어지기도 한다 — 이어진 사진 문단은 하나로 합친다.
 * 글이 섞인 문단 · 링크로 감싼 사진 · 한 장뿐인 사진은 그대로 둔다. 세 장까지는 `few`(조금 크게).
 */
renderer.core.ruler.after("inline", "photo_runs", (state) => {
  const tokens = state.tokens;
  const photosIn = (at: number): number => {
    if (tokens[at]?.type !== "paragraph_open" || tokens[at + 1]?.type !== "inline" || tokens[at + 2]?.type !== "paragraph_close") return 0;
    let count = 0;
    for (const child of tokens[at + 1].children ?? []) {
      if (child.type === "image") count += 1;
      else if (child.type === "softbreak" || child.type === "hardbreak" || (child.type === "text" && !child.content.trim())) continue;
      else return 0;
    }
    return count;
  };
  for (let i = 0; i < tokens.length; i += 1) {
    let count = photosIn(i);
    if (!count) continue;
    for (let more = photosIn(i + 3); more && tokens[i + 3].level === tokens[i].level; more = photosIn(i + 3)) {
      tokens[i + 1].children!.push(new state.Token("softbreak", "br", 0), ...(tokens[i + 4].children ?? []));
      tokens.splice(i + 3, 3);
      count += more;
    }
    if (count >= 2) tokens[i].attrJoin("class", count <= 3 ? "photos few" : "photos");
  }
});

const renderLink =
  renderer.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
renderer.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet("href");
  if (href) tokens[idx].attrSet("href", resolveHref(href, env?.base));
  // 앱 안 주소(`#/projects/…` — `>>` 일 연결, 321)는 같은 창에서, 바깥 주소 · 첨부는 새 창에서
  if (!(href ?? "").startsWith("#")) {
    tokens[idx].attrSet("target", "_blank");
    tokens[idx].attrSet("rel", "noreferrer");
  }
  return renderLink(tokens, idx, options, env, self);
};

/**
 * 할 일 체크박스 (TODO 321 2단계) — 목록 항목이 `[ ] ` · `[x] ` 로 시작하면 체크박스로 그린다.
 * `data-task-line` 에 그 항목의 **원문 줄 번호(0 부터)** 를 싣는다 — 누르면 화면이 그 줄의 한 글자만 바꿔 저장한다.
 * 누를 수 있는 것은 부르는 쪽이 `tasks: true` 를 줄 때만(진행일지 · 개요의 읽기 화면). 미리보기 · 다른 곳은 보기만(disabled).
 */
renderer.core.ruler.after("inline", "task_items", (state) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i += 1) {
    const inline = tokens[i];
    if (inline.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
    const first = inline.children?.[0];
    const hit = first && first.type === "text" ? first.content.match(/^\[([ xX])\]\s/) : null;
    if (!hit || !first) continue;
    const checked = hit[1] !== " ";
    const line = tokens[i - 2].map?.[0] ?? -1;
    first.content = first.content.slice(hit[0].length);
    const box = new state.Token("html_inline", "", 0);
    const enabled = Boolean(state.env?.tasks) && line >= 0;
    box.content = `<input type="checkbox" class="task-box" data-task-line="${line}"${checked ? " checked" : ""}${enabled ? "" : " disabled"} aria-label="할 일 ${checked ? "끝냄" : "남음"}"> `;
    inline.children!.unshift(box);
    tokens[i - 2].attrJoin("class", checked ? "task-item done" : "task-item");
  }
});

// 열이 많은 표는 좁은 칸을 그대로 뚫고 나간다. 표만 가로로 스크롤되게 감싼다.
renderer.renderer.rules.table_open = () => '<div class="table-scroll"><table>';
renderer.renderer.rules.table_close = () => "</table></div>";

/**
 * 표 칸 안의 줄바꿈 `<br>` 만 되살린다 (TODO 148).
 *
 * 본문에 섞인 HTML 은 실행하지 않고 글자로 보인다(`html: false` — 붙여넣은 글에 무엇이 섞여도 안전하게).
 * 그런데 마크다운 표는 한 칸이 한 줄이라 칸 안 줄바꿈을 `<br>` 로 적는 것이 관례이고, 엑셀 표를 붙여넣으면
 * 도구가 직접 그렇게 적는다(137). **속성 없는 `<br>` 한 가지만** 되살리고 나머지는 계속 글자로 둔다.
 * 코드(`…`) 안은 적힌 그대로 둔다.
 */
export function restoreLineBreaks(html: string): string {
  return html
    .split(/(<code[\s\S]*?<\/code>)/)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/&lt;br\s*\/?&gt;/gi, "<br>")))
    .join("");
}

/** base를 주면 첨부 링크가 실제 파일을 가리키도록 렌더링한다. */
export function renderMarkdown(text: string, base?: string, options: { tasks?: boolean } = {}): string {
  return restoreLineBreaks(renderer.render(text ?? "", { base, tasks: options.tasks }));
}

/**
 * 마크다운 안의 상대 링크를 풀 기준 경로.
 * 문서가 놓인 폴더(logs, reports/<날짜> 등)까지 포함해야 ../ 링크가 맞게 풀린다.
 */
export function filesBase(dirName: string | undefined, docDir = ""): string | undefined {
  if (!dirName) return undefined;
  const base = `/files/${encodeURIComponent(dirName)}`;
  return docDir ? `${base}/${docDir.split("/").map(encodeURIComponent).join("/")}` : base;
}

/**
 * 가정용 TODO 119 — 한 줄 글(메모 · 답) 속의 웹 주소를 찾는다. 본문과 **같은 찾개**(markdown-it 의 linkify)를 써서
 * 본문에서 링크가 되는 주소는 메모에서도 링크가 된다(주소 끝의 마침표 · 닫는 괄호를 빼는 것도 같다).
 * `http(s)://` 로 열리는 것만 돌려준다 — 다른 스킴(javascript: 등)은 링크로 만들지 않는다.
 */
export function linkParts(text: string): { text: string; href?: string }[] {
  const found = (renderer.linkify.match(text) ?? []).filter((item) => /^https?:\/\//i.test(item.url));
  if (found.length === 0) return [{ text }];
  const out: { text: string; href?: string }[] = [];
  let at = 0;
  for (const item of found) {
    if (item.index > at) out.push({ text: text.slice(at, item.index) });
    out.push({ text: item.text, href: item.url });
    at = item.lastIndex;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
