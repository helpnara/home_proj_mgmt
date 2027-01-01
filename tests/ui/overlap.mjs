/**
 * 겹침 전수 조사 (TODO 252 마무리) — 모든 화면 · 탭 · 연 상태(폼 · 창 · 메뉴) × 아홉 폭(아이폰 390 · 아이패드 744 · 820 · 1024 · 1180 · 데스크톱 900 · 1100 · 1440 · 1920)에서
 * 글자 겹침 · 부품 겹침 · 잘린 글자 · 카드 밖으로 나간 글자 · 가로 스크롤을 센다.
 *
 * 보이는 부분만 본다(overflow 로 잘린 조상 · 접힌 설명은 뺀다). 창 · 펼침 메뉴 · 고정 머리줄처럼 위에 뜨는 겹은 일부러 덮으므로
 * 같은 겹끼리만 비교한다. 긴 일 이름 · 긴 사람 이름을 넣은 가상 데이터로 돈다.
 *
 * 실행:  node tests/ui/overlap.mjs [결과 폴더]     → 결과 폴더/audit.json, 화면에 갈래별 건수 ({} 이면 깨끗)
 * 화면 시험(screens.mjs)과 따로 둔다 — 한 번에 144 화면을 훑어 느리고, 디자인을 크게 바꾼 뒤에 돌리는 것이다.
 */
import { pinClock } from "./clock.mjs";
import { BROKEN_WORDS } from "./wrapcheck.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(import.meta.url);
import { fileURLToPath } from "node:url";
const { chromium } = (() => { for (const name of ["playwright", "/opt/node22/lib/node_modules/playwright", "/usr/lib/node_modules/playwright"]) { try { return require(name); } catch { /* 다음 */ } } throw new Error("playwright 를 찾지 못했습니다"); })();
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] || tmpdir();
const PORT = Number(process.env.UI_TEST_PORT || 8770);
const BASE = `http://127.0.0.1:${PORT}`;
const vault = await mkdtemp(join(tmpdir(), "audit-"));
await writeFile(join(vault, "settings.json"), "{}\n", "utf8");   // 가정용 TODO 6 — 옛 기본 속성(기업용에서 갈아탄 집)
const server = spawn(join(REPO, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"), ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--port", String(PORT)],
  { cwd: REPO, env: { ...process.env, MD_MGMT_VAULT: vault, MD_MGMT_TODAY: "2026-11-09" }, stdio: "ignore" });
for (let i = 0; i < 80; i++) { try { await fetch(`${BASE}/api/meta`); break; } catch { await new Promise((r) => setTimeout(r, 300)); } }
const call = (m, p, b) => fetch(BASE + p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }).then(async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } });
const names = ["김민준", "이서연", "박도윤", "최지우", "정하준", "강서윤", "남궁예린아", "조은우"];
await call("PUT", "/api/people", { people: names.map((name) => ({ name })) });
// 가정용 TODO 121 — 번호 앞 코드를 쓰는 집("2026-느린가족-001")에서는 번호가 길어 상태 딱지가 칸 밖으로 밀렸다. 시험도 긴 번호로 돈다
await call("PUT", "/api/settings", { project_code: "느린가족" });
const st = ["in_progress", "in_progress", "planned", "reviewing", "done", "on_hold", "dropped"];
const types = ["rnd", "smart", "improve", "rnd"];
const ids = [];
for (let i = 0; i < 22; i++) {
  const long = i % 5 === 0 ? " — 고온 고압 환경에서 장시간 운전 시 발생하는 열피로 균열 원인 분석과 개선안 도출" : "";
  const r = await call("POST", "/api/projects", { title: `일 ${i + 1}${long}`, status: st[i % st.length], type: types[i % 4],
    owners: i % 6 === 0 ? [names[i % 8], names[(i + 3) % 8]] : [names[i % 8]], start_date: `2026-0${1 + (i % 8)}-01`, due_date: `2026-${String(2 + (i % 11)).padStart(2, "0")}-15`,
    effect_expected: i % 3 ? 2.5 : null, group: i % 4 ? "본부장 지시" : "주간 회의체", tags: i % 2 ? ["자동화", "품질"] : [] });
  if (r && r.id) ids.push(r.id);
}
for (let d = 1; d <= 6; d++) await call("POST", `/api/projects/${ids[0]}/entries`, { date: `2026-10-0${d}`, title: `${d}차 진행 — 설비 조건 변경 시험 결과 정리`, body: "## 내용\n\n" + "조건을 바꿔 가며 시험했다. ".repeat(12) + "\n\n## 계획\n\n다음 주 2차 시험\n" });
const draft = await call("POST", `/api/projects/${ids[0]}/reports/draft`, { report_date: "2026-11-03", audience: "전사 주요업무 정리" });
if (draft && draft.id) await call("POST", `/api/reports/${draft.id}/freeze`);
const draft2 = await call("POST", `/api/projects/${ids[0]}/reports/draft`, { report_date: "2026-11-10", audience: "가족 주간회의" });
// 홈 [할 일] 의 [나머지 n건 ▾] 를 열려면 한 목록이 3줄을 넘어야 한다 — 가정용 TODO 2 로 접수가 빠진 뒤로는 안 끝낸 정리 초안으로 채운다
for (let i = 1; i <= 3; i++) await call("POST", `/api/projects/${ids[i]}/reports/draft`, { report_date: "2026-11-10", audience: "가족 주간회의" });
await call("PUT", `/api/projects/${ids[0]}/contributions/${encodeURIComponent(names[0])}`, { role: "주관", part: "판정 기준 정리 — 고온 고압 설비의 장시간 운전 조건 비교", did: "- 불량 유형 재분류\n- 두 단계 판정 설계", result: "재검 월 30건 → 12건", skills: ["이미지 판정", "Python"] });
// 가정용 TODO 121 — 다년도 일(앞선 일로 이어진 단계 띠): 첫 일을 잇는 다음 단계 둘
const stage2 = await call("POST", "/api/projects", { title: "일 1 — 다음 단계", status: "in_progress", owners: [names[0]], start_date: "2027-01-05", due_date: "2027-06-30", predecessors: [ids[0]] });
if (stage2 && stage2.id) await call("POST", "/api/projects", { title: "일 1 — 셋째 단계", status: "planned", owners: [names[1]], start_date: "2028-01-05", predecessors: [stage2.id] });
const routes = [
  ["home", "#/"], ["home-status", "#/?tab=status"],
  ["projects", "#/projects"], ["board", "#/projects?view=board"], ["detail", `#/projects/${ids[0]}`], ["detail-long", `#/projects/${ids[5]}`],
  ["report-editor", `#/projects/${ids[0]}?report=${draft2?.id}`], ["roadmap", "#/roadmap"], ["reports", "#/reports"], ["history", "#/history"],
  ["search", `#/search?q=${encodeURIComponent("일")}`], ["help", "#/help"],
  ...["", "class", "report", "forms", "backup", "check"].map((t) => [`settings-${t || "basic"}`, `#/settings${t ? `?tab=${t}` : ""}`]),
];
const AUDIT = () => {
  const vis = (el) => { if (el.closest("details:not([open]) > :not(summary)")) return false; /* 접힌 <details> 속은 그려지지 않는다(크롬은 자리만 남김) */ const s = getComputedStyle(el); if (s.visibility === "hidden" || s.display === "none" || +s.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const path = (el) => { const p = []; for (let e = el; e && e !== document.body && p.length < 4; e = e.parentElement) p.unshift(e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "")); return p.join(" > "); };
  const scrollAnc = (el, stop) => { for (let e = el.parentElement; e && e !== stop; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) return e; } return null; };
  const out = [];
  // 보이는 부분만 — overflow 로 잘린 조상(접힌 설명 · 스크롤 상자)의 상자와 겹친 만큼만 남긴다
  const clipOf = (el) => { let c = { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 }; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) { const r = e.getBoundingClientRect(); c = { left: Math.max(c.left, r.left), top: Math.max(c.top, r.top), right: Math.min(c.right, r.right), bottom: Math.min(c.bottom, r.bottom) }; } } return c; };
  const clip = (r, c) => ({ left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) });
  const live = (r) => r.right - r.left > 1 && r.bottom - r.top > 1;
  // 겹(layer) — 창 · 펼침 메뉴 · 고정 머리줄처럼 위에 뜨는 것은 일부러 덮는다. 같은 겹끼리만 비교한다
  const layerOf = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e); if (s.position === "fixed" || s.position === "sticky" || (s.position === "absolute" && s.zIndex !== "auto")) return e; } return document.documentElement; };
  const modalOpen = document.querySelector(".modal-backdrop");
  if (document.scrollingElement.scrollWidth > innerWidth + 1) {
    // 가정용 TODO 56 — 무엇이 밀어냈는지도 적는다(가장 오른쪽으로 나간 것 셋)
    const wide = [...document.querySelectorAll("main *, header *")].filter((el) => vis(el) && el.getBoundingClientRect().right > innerWidth + 1 && !scrollAnc(el, document.body))
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right).slice(0, 3).map((el) => `${path(el)}:${Math.round(el.getBoundingClientRect().right)}`);
    out.push({ kind: "가로스크롤", where: `${document.scrollingElement.scrollWidth} > ${innerWidth}`, text: wide.join(" · ") });
  }
  // 글자 조각
  const texts = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    if (!n.textContent.trim() || !n.parentElement || !vis(n.parentElement)) continue;
    if (n.parentElement.closest("textarea, select, option, script, style, [hidden], .explain-more[hidden]")) continue;
    if (modalOpen && !modalOpen.contains(n.parentElement)) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const c = clipOf(n.parentElement);
    for (const raw of range.getClientRects()) { const r = clip(raw, c); if (live(r)) texts.push({ r, raw, n, el: n.parentElement }); }
  }
  const hit = (a, b, m = 1) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > m && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > m;
  texts.sort((a, b) => a.r.top - b.r.top);
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length && texts[j].r.top < texts[i].r.bottom; j++) {
    const A = texts[i], B = texts[j]; if (A.n === B.n) continue;
    // 서로 다른 겹(위에 뜬 창 · 잘린 칸 안)이면 건너뛴다
    if (layerOf(A.el) !== layerOf(B.el)) continue;
    if (hit(A.r, B.r, 2)) {
      const sa = scrollAnc(A.el), sb = scrollAnc(B.el);
      out.push({ kind: "글자겹침", where: path(A.el) + "  ×  " + path(B.el), text: `${A.n.textContent.trim().slice(0, 24)} / ${B.n.textContent.trim().slice(0, 24)}`, same: sa === sb });
    }
  }
  // 부품
  const parts = [...document.querySelectorAll("main button, main a, main input:not([type=hidden]), main select, main textarea, main .tag, main .status, main .icon-tile, main .home-stat, main h1, main h2, main h3, .modal button, .modal input, .modal select, .modal textarea, .modal label")].filter(vis);
  const boxes = parts.map((el) => ({ el, r: clip(el.getBoundingClientRect(), clipOf(el.parentElement)) })).filter((b) => live(b.r)).sort((a, b) => a.r.top - b.r.top);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length && boxes[j].r.top < boxes[i].r.bottom; j++) {
    const A = boxes[i], B = boxes[j]; if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
    if (layerOf(A.el) !== layerOf(B.el)) continue;
    if (modalOpen && (!modalOpen.contains(A.el) || !modalOpen.contains(B.el))) continue;
    if (hit(A.r, B.r, 2)) out.push({ kind: "부품겹침", where: path(A.el) + "  ×  " + path(B.el), text: `${(A.el.innerText || A.el.value || "").trim().slice(0, 20)} / ${(B.el.innerText || B.el.value || "").trim().slice(0, 20)}` });
  }
  // 글자가 단추 · 입력 칸에 바짝 붙음 (가정용 TODO 95) — 겹치지는 않아도 사이가 6px 이 안 되면 한 덩어리로 읽힌다("돌아보기 비어 있음[적기]")
  // 테두리나 바탕이 있는 것만 본다(글자처럼 보이는 단추 · 링크는 글 속에 섞여도 된다). 같은 줄(세로로 반 넘게 겹침)에서 좌우 사이를 잰다
  const NEAR = 6;
  const boxed = (el) => { if (!el.matches("button, a.button-like, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]):not([type=range]), textarea")) return false;
    const s = getComputedStyle(el); return (parseFloat(s.borderLeftWidth) > 0 && s.borderLeftStyle !== "none" && s.borderLeftColor !== "rgba(0, 0, 0, 0)") || !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(s.backgroundColor); };
  const controls = [...document.querySelectorAll("main button, main a.button-like, main select, main input, main textarea, .modal button, .modal a.button-like, .modal select, .modal input, .modal textarea")].filter((el) => vis(el) && boxed(el))
    .map((el) => ({ el, r: clip(el.getBoundingClientRect(), clipOf(el.parentElement)) })).filter((b) => live(b.r));
  for (const C of controls) for (const T of texts) {
    if (C.el.contains(T.el) || layerOf(C.el) !== layerOf(T.el)) continue;
    if (modalOpen && !modalOpen.contains(C.el)) continue;
    const share = Math.min(C.r.bottom, T.r.bottom) - Math.max(C.r.top, T.r.top);
    if (share <= (T.r.bottom - T.r.top) / 2) continue;
    const gap = Math.max(T.r.left - C.r.right, C.r.left - T.r.right);
    if (gap >= NEAR || gap < -(T.r.right - T.r.left) / 2) continue;   // 글자가 반 넘게 들어가 있으면 그 칸에 얹은 글(칸 안 안내 · 단위)
    out.push({ kind: "붙음", where: path(T.el) + "  ↔  " + path(C.el), text: `${T.n.textContent.trim().slice(0, 24)} / ${(C.el.innerText || C.el.value || C.el.getAttribute("aria-label") || C.el.placeholder || "").trim().slice(0, 16)}`, d: Math.round(gap * 10) / 10 });
  }
  // 잘린 글자 · 상자 밖으로 나간 글자
  for (const el of document.querySelectorAll("main button, main .tag, main .status, main .dash-chip, main .people-pill, main th, main h1, main h2, main h3, main label, main .home-stat-label, main .home-stat strong, main .view-tab, main a.button-like")) {
    if (!vis(el)) continue; const s = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== "ellipsis" && !/(auto|scroll)/.test(s.overflowX)) out.push({ kind: s.overflowX === "visible" ? "글자넘침" : "글자잘림", where: path(el), text: (el.innerText || "").trim().slice(0, 30), d: el.scrollWidth - el.clientWidth });
  }
  // 체크박스 · 라디오가 잘리는 상자(overflow) 끝에 붙음 (TODO 265) — 체크하면 채움 · 포커스 테두리 끝이 깎여 보인다
  for (const el of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (!/(auto|scroll|hidden|clip)/.test(st.overflowX + st.overflowY)) continue;
      const c = e.getBoundingClientRect();
      // 가로는 늘, 세로는 그 상자가 세로로 스크롤되지 않을 때만(스크롤로 가려진 줄은 잘림이 아니다)
      const sides = [r.left - c.left - e.clientLeft, c.right - r.right];
      if (e.scrollHeight <= e.clientHeight + 1) sides.push(r.top - c.top, c.bottom - r.bottom);
      else if (r.bottom < c.top || r.top > c.bottom) break;
      const gap = Math.min(...sides);
      if (gap < 3) out.push({ kind: "체크박스잘림", where: path(el) + "  ⊂  " + path(e), text: (el.closest("label")?.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 24), d: Math.round(gap * 10) / 10 });
      break;
    }
  }
  // 가정용 TODO 121 — 딱지 · 단추 · 칸이 **테두리 있는 상자 밖으로** 나감(글자는 안 넘쳐도 상자째 밀려 나간 것 — 긴 일 번호 옆의 상태 딱지)
  for (const el of document.querySelectorAll("main .status, main .tag, main button, main .button-like, main .file-chip, main .like, main input, main select, main .project-id")) {
    if (!vis(el)) continue; const r = el.getBoundingClientRect();
    for (let e = el.parentElement; e && e.tagName !== "MAIN"; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (/(auto|scroll|hidden|clip)/.test(st.overflowX)) break;   // 그 안에서 스크롤 · 잘림 — 위의 글자잘림 검사가 본다
      const edged = (parseFloat(st.borderLeftWidth) > 0 && st.borderLeftStyle !== "none" && !/rgba\(0, 0, 0, 0\)|transparent/.test(st.borderLeftColor)) || (parseFloat(st.borderRightWidth) > 0 && st.borderRightStyle !== "none" && !/rgba\(0, 0, 0, 0\)|transparent/.test(st.borderRightColor));
      if (!edged || st.display === "inline") continue;
      const c = e.getBoundingClientRect();
      const over = Math.max(r.right - c.right, c.left - r.left);
      if (over > 1.5) out.push({ kind: "상자밖", where: path(el) + "  ⊄  " + path(e), text: (el.innerText || el.value || "").trim().slice(0, 24), d: Math.round(over * 10) / 10 });
      break;
    }
  }
  // 카드 밖으로 나감
  for (const card of document.querySelectorAll("main .card")) {
    if (!vis(card)) continue; const cr = card.getBoundingClientRect();
    for (const t of texts) if (card.contains(t.el) && !scrollAnc(t.el, card) && (t.r.right > cr.right + 1 || t.r.left < cr.left - 1)) out.push({ kind: "카드밖", where: path(t.el), text: t.n.textContent.trim().slice(0, 30), d: Math.round(Math.max(t.r.right - cr.right, cr.left - t.r.left)) });
  }
  return out;
};
// 가정용 TODO 121 — 포커스 테두리(box-shadow 3px)가 위에 뜬 띠에 가려지거나 잘리는 상자 끝에서 깎임(휴대폰 맨 위 찾기 칸 — 사용자 화면)
const RINGS = () => {
  const out = [];
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && r.bottom > 0 && r.top < innerHeight; };
  const path = (el) => { const bits = []; for (let e = el; e && bits.length < 3; e = e.parentElement) bits.unshift(e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "")); return bits.join(" > "); };
  const fields = [...document.querySelectorAll('header input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]), main input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]), main select, main textarea')].filter(vis).slice(0, 14);
  const was = document.activeElement;
  for (const el of fields) {
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;
    const ring = parseFloat((getComputedStyle(el).boxShadow.match(/0px 0px 0px (\d+(?:\.\d+)?)px/) ?? [])[1] ?? "0");
    if (!ring) continue;
    const r = el.getBoundingClientRect();
    // ① 잘리는 조상의 끝에 붙음
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (!/(auto|scroll|hidden|clip)/.test(st.overflowX + st.overflowY)) continue;
      const c = e.getBoundingClientRect();
      const sides = [];
      if (/(auto|scroll|hidden|clip)/.test(st.overflowX) && e.scrollWidth <= e.clientWidth + 1) sides.push(r.left - c.left - e.clientLeft, c.right - r.right);
      if (/(auto|scroll|hidden|clip)/.test(st.overflowY) && e.scrollHeight <= e.clientHeight + 1) sides.push(r.top - c.top - e.clientTop, c.bottom - r.bottom);
      const gap = Math.min(...sides, 99);
      if (gap < ring - 0.5) out.push({ kind: "포커스잘림", where: path(el) + "  ⊂  " + path(e), text: el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "", d: Math.round(gap * 10) / 10 });
      break;
    }
    // ② 위에 뜬 것(고정 띠 등)이 테두리를 덮음 — 테두리 자리의 맨 위 요소가 이 칸의 조상도 형제도 아닌 고정 · 붙박이 요소
    const spots = [[(r.left + r.right) / 2, r.top - ring / 2], [(r.left + r.right) / 2, r.bottom + ring / 2], [r.left - ring / 2, (r.top + r.bottom) / 2], [r.right + ring / 2, (r.top + r.bottom) / 2]];
    for (const [x, y] of spots) {
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) { out.push({ kind: "포커스잘림", where: path(el) + "  ⊂  화면 끝", text: el.getAttribute("aria-label") || el.getAttribute("placeholder") || "", d: 0 }); break; }
      const top = document.elementFromPoint(x, y);
      if (!top || top === el || top.contains(el)) continue;
      let cover = null;
      for (let e = top; e && e !== document.body; e = e.parentElement) { const ps = getComputedStyle(e).position; if (ps === "fixed" || ps === "sticky") { cover = e; break; } }
      if (cover && !cover.contains(el)) { out.push({ kind: "포커스가림", where: path(el) + "  ◁  " + path(cover), text: el.getAttribute("aria-label") || el.getAttribute("placeholder") || "", d: 0 }); break; }
    }
  }
  if (was && was.focus) was.focus({ preventScroll: true }); else document.activeElement?.blur?.();
  return out;
};
const audit = async (page) => [...await page.evaluate(AUDIT), ...await page.evaluate(BROKEN_WORDS), ...await page.evaluate(RINGS)];   // 가정용 TODO 82 (기업용 519) — 단어 중간에서 꺾인 짧은 글도
// 열고 닫는 것까지 — 폼 · 창 · 메뉴를 연 상태 (route, 누를 단추 이름)
const actions = [
  ["projects+새 일 추가", "#/projects", "새 일 추가"], ["detail+기록 추가", `#/projects/${ids[0]}`, "기록 추가"], ["detail+개요 수정", `#/projects/${ids[0]}`, "수정"],
  ["detail+내보내기", `#/projects/${ids[0]}`, "내보내기"], ["detail+정보 수정", `#/projects/${ids[0]}`, "정보 수정"],
  ["settings+사람 추가", "#/settings", "사람 추가"], ["home+나머지", "#/", "나머지"],
];
const browser = await chromium.launch();
pinClock(browser, "2026-11-09");   // 가정용 TODO 121 — 브라우저의 오늘도 시험 서버와 같은 날로(해가 바뀌면 화면이 다른 해를 골랐다)
const all = [];
// 가정용 TODO 56 — **데스크톱 · 아이패드 · 아이폰 모두**(2026-12-20 사용자 지시 — 빌드 전에 늘):
//   아이폰 390(휴대폰 배치) · 아이패드 미니 세로 744 · 세로 820 · 옛 가로 1024 · 가로 1180 · 데스크톱 900 · 1100 · 1440 · 1920.
//   `UI_WIDTHS=390,820` 으로 골라 돌릴 수 있다. 720px 아래는 휴대폰처럼(터치 · 좁은 화면), 1199px 까지는 터치 화면으로 연다.
const WIDTHS = (process.env.UI_WIDTHS ?? "390,744,820,900,1024,1100,1180,1440,1920").split(",").map(Number);
// 가정용 TODO 99 — 글자 크기 단계(0 작게 · 1 보통 · 2 크게)를 골라 돈다. `UI_FONT=2` — 글자가 커지면 넘치고 겹치는 곳이 따로 생긴다
const FONT = process.env.UI_FONT ?? "0";
for (const width of WIDTHS) {
  const phone = width <= 720;
  const context = await browser.newContext(phone
    ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width, height: 900 }, hasTouch: width < 1200 });
  if (FONT !== "0") await context.addInitScript((level) => { try { window.localStorage.setItem("md-font-large", level); } catch { /* 없음 */ } }, FONT);
  const page = await context.newPage();
  page.on("dialog", (d) => d.accept().catch(() => {}));
  // 가정용 TODO 95 — 다른 기기가 새 기록을 쓰는 중이면 진행일지 머리에 "쓰는 중" 딱지가 선다(좁은 단에서 [기록 추가] 를 덮었다). 잊히지 않게 화면마다 다시 알린다
  const writing = () => call("POST", "/api/presence/beat", { target: `entry:new-${ids[0]}`, client: "audit-other-device", idle: 0 });
  for (const [name, hash] of routes) {
    if (name.startsWith("detail")) await writing();
    await page.goto(`${BASE}/${hash}`); await page.waitForTimeout(1300);
    // 숨은 설명 펼치기는 하지 않는다 — 기본 화면 그대로
    const found = await audit(page);
    for (const f of found) all.push({ width, route: name, ...f });
    // 휴대폰의 일 화면은 탭으로 나뉜다 — 탭마다 본다
    if (phone && name.startsWith("detail")) {
      for (const tab of ["overview", "people", "files", "reports"]) {
        const button = page.locator(`.detail-tabs [data-tab=${tab}]`);
        if (!(await button.count())) continue;
        await button.click(); await page.waitForTimeout(500);
        for (const f of await audit(page)) all.push({ width, route: `${name}/${tab}`, ...f });
      }
    }
  }
  for (const [name, hash, label] of actions) {
    await page.goto(`${BASE}/${hash}`); await page.reload(); await page.waitForTimeout(1300);
    const btn = (label === "수정" ? page.locator(".detail-left .card-head button", { hasText: /^수정$/ }) : page.getByRole("button", { name: new RegExp(label) })).first();
    if (!(await btn.count())) { if (!phone) all.push({ width, route: name, kind: "단추없음", where: label }); continue; }   // 휴대폰은 들어가는 길이 다른 것이 있다(아래 탭 줄 · ⋯)
    await btn.click().catch(() => {}); await page.waitForTimeout(700);
    for (const f of await audit(page)) all.push({ width, route: name, ...f });
  }
  await context.close();
}
const key = (f) => `${f.kind}|${f.route}|${f.where}|${f.text ?? ""}`;
const uniq = new Map(); for (const f of all) { const k = key(f); const u = uniq.get(k) || { ...f, widths: [] }; u.widths.push(f.width); uniq.set(k, u); }
const list = [...uniq.values()];
await writeFile(join(OUT, "audit.json"), JSON.stringify(list, null, 1));
const byKind = {}; for (const f of list) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
console.log(JSON.stringify(byKind));
await browser.close(); server.kill();
