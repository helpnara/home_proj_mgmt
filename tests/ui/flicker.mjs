/**
 * 깜빡임 시험 (가정용 TODO 81) — 잠깐 보였다 사라지는 단추 · 글 · 탭이 없는지, **그리는 순간마다** 재서 본다.
 *
 * 까닭: 구성원이 남이 담당인 일을 열면 쓰기 단추가 한 프레임(약 0.02초) 보였다 숨었다. 결과만 보는 시험은 이런 것을 못 잡는다.
 * 모든 화면 × 계정(대표 · 구성원 · 보기만) × 폭(휴대폰 390 · PC 1440) × 여는 법(주소로 바로 · 앱 안 이동)과 화면 안 동작을 돈다.
 * 인터넷 서버처럼 응답을 주소마다 0.08~0.3초 늦춘다 — 받기 전의 빈 값(0 · 옛 글)이 보이는지 드러나게.
 *
 * 실행:  node tests/ui/flicker.mjs            (약 1분 — 열 갈래로 동시에)
 *        FLICKER_ONLY="설정,정리" node tests/ui/flicker.mjs      고른 화면만
 * 흔히 나는 까닭: 숨김 표시나 처음 값을 `useEffect`(그린 **뒤**)에서 정한 것 → `useLayoutEffect`(그리기 **전**), 받기 전의 수를 0 으로 보인 것 → 비워 둔다.
 *
 * 정상으로 보는 것: "…중…" 으로 끝나는 불러오기 말 · 글 뒤에 이어 붙는 것("내 일만" → "내 일만 3") · 글 칸에 들어가면 숨는 휴대폰 아래 메뉴 ·
 * 다른 창이 고치는 중 표시(✏️ — 이 시험이 여러 창을 동시에 연다).
 */
import { pinClock } from "./clock.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = (() => { for (const name of ["playwright", "/opt/node22/lib/node_modules/playwright", "/usr/lib/node_modules/playwright"]) { try { return require(name); } catch { /* 다음 */ } } throw new Error("playwright 가 없습니다"); })();
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const APP = process.env.FLICKER_APP || REPO;   // 옛 판과 견줄 때 — 그 판을 푼 폴더
const PORT = Number(process.env.UI_TEST_PORT || 8786);
const KEY = "ui-test-setup-key-0123456789", PAPA = "Papa-seoul-77", MOM = "Mom-busan-88";
const ONLY = (process.env.FLICKER_ONLY || "").split(",").map((word) => word.trim()).filter(Boolean);
const SHORT = 700, LANES = 10;

const root = await mkdtemp(join(tmpdir(), "flicker-"));
const child = spawn(join(REPO, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
  ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--port", String(PORT)],
  { cwd: APP, env: { ...process.env, MD_MGMT_VAULT: join(root, "vault"), MD_MGMT_HOSTED: "1", MD_MGMT_SETUP_KEY: KEY, MD_MGMT_TODAY: "2026-11-09" }, stdio: "ignore" });
const base = `http://127.0.0.1:${PORT}`;

/** 화면 안에서 매 프레임 — 보이는 것마다 처음 · 마지막으로 보인 때 */
const WATCH = () => {
  const store = (window.__f = { items: new Map(), t0: performance.now(), now: 0 });
  const SEL = "button, a, h1, h2, h3, [role=tab], [role=alert], [role=status], .hint, .chip, .tag, .notice, .error, select, input";
  const LEAF = ", span, b, strong, p, li, td, th, dt, dd, small, em, summary, label, div";
  const textOf = (el) => {
    let text = el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
    for (const badge of el.querySelectorAll("[data-testid=pencil-badge]")) text = text.replace(badge.innerText, "");
    return text.trim().replace(/\s+/g, " ").slice(0, 80);
  };
  const tick = () => {
    const now = performance.now();
    for (const el of document.querySelectorAll(SEL + LEAF)) {
      if (!el.matches(SEL) && (el.childElementCount || !el.textContent.trim())) continue;
      if (el.closest(".mobile-tabs, [data-testid=pencil-badge]")) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") continue;
      const text = textOf(el); if (!text) continue;
      const key = `${el.tagName.toLowerCase()}${el.getAttribute("aria-selected") === "true" ? "[고름]" : ""}:${text}`;
      const item = store.items.get(key);
      if (item) item.last = now; else store.items.set(key, { first: now, last: now });
    }
    store.now = now; requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const RESET = () => { const s = window.__f; s.before = new Set([...s.items].filter(([, v]) => s.now - v.last < 100).map(([k]) => k)); s.items.clear(); s.t0 = performance.now(); };
const READ = (short) => {
  const s = window.__f, stay = [...s.items].filter(([, v]) => s.now - v.last < 100).map(([k]) => k);
  return [...s.items].filter(([k, v]) => s.now - v.last >= 100 && v.last - v.first < short && !s.before?.has(k)
    && !/중(…|\.\.\.)$/.test(k) && !stay.some((other) => other.startsWith(k))).map(([k, v]) => ({ what: k, ms: Math.round(v.last - v.first) }));
};

const found = [], broken = [];
let visits = 0;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* 아직 */ } await new Promise((r) => setTimeout(r, 300)); }
  const browser = await chromium.launch();
  pinClock(browser, "2026-11-09");   // 가정용 TODO 121 — 브라우저의 오늘도 시험 서버와 같은 날로(해가 바뀌면 화면이 다른 해를 골랐다)
  const context = (w, h, storageState) => browser.newContext({ viewport: { width: w, height: h }, locale: "ko-KR", hasTouch: w < 1300, ...(storageState ? { storageState } : {}) });
  const lead = await context(1440, 900); const lp = await lead.newPage();
  await lp.goto(base + "/");
  await lp.getByLabel("설치 열쇠").fill(KEY); await lp.getByRole("button", { name: "열기" }).click();
  await lp.getByLabel("대표 이름").fill("아빠"); await lp.getByLabel("대표 비밀번호", { exact: true }).fill(PAPA); await lp.getByLabel("대표 비밀번호 한 번 더").fill(PAPA);
  await lp.getByRole("button", { name: "대표로 정하고 들어가기" }).click(); await lp.locator("[data-role-chip]").first().waitFor();
  const made = await lp.evaluate(async (password) => {
    const call = async (method, path, body) => { const r = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json(); };
    await call("PUT", "/api/people", { people: [{ name: "아빠", role: "admin" }, { name: "엄마", role: "member" }, { name: "할머니", role: "viewer" }] });
    for (const name of ["엄마", "할머니"]) await call("POST", "/api/people/password", { name, password });
    const body = "## 왜 하나\n\n미루던 일을 이번에 마친다.\n\n## 목표\n\n가족 모두 편하게.\n";
    const mine = await call("POST", "/api/projects", { title: "김장 준비", status: "in_progress", owners: ["아빠", "엄마", "할머니"], body, start_date: "2026-10-01", due_date: "2026-11-11" });   // 이틀 뒤 마감 — 내 차례와 살펴볼 것에 함께 걸린다
    const other = await call("POST", "/api/projects", { title: "자동차 정비", status: "in_progress", owners: ["아빠"], body, start_date: "2026-10-01", due_date: "2026-12-20" });
    let entry = null;
    for (const p of [mine, other]) for (let k = 1; k <= 8; k++) { const e = await call("POST", `/api/projects/${p.id}/entries`, { date: `2026-10-0${k}`, title: `${p.title} 기록 ${k}`, body: `- ${k}번째로 한 일` }); if (p === mine && k === 1) entry = e.id; }
    const gone = await call("POST", `/api/projects/${other.id}/entries`, { date: "2026-10-20", title: "지울 기록", body: "- 지움" });
    await call("DELETE", `/api/entries/${gone.id}`);   // 삭제 보관함에 한 건
    const report = await call("POST", `/api/projects/${mine.id}/reports/draft`, { report_date: "2026-11-09" });
    return { mine: mine.id, other: other.id, entry, report: report.id };
  }, MOM);
  const states = { 대표: await lead.storageState() }; await lead.close();
  for (const [role, name] of [["구성원", "엄마"], ["보기만", "할머니"]]) {
    const ctx = await context(1440, 900), page = await ctx.newPage();
    await page.goto(base + "/"); await page.getByTestId("login-name").fill(name); await page.getByLabel("비밀번호", { exact: true }).fill(MOM);
    await page.getByRole("button", { name: "로그인" }).click(); await page.locator("[data-role-chip]").first().waitFor(); states[role] = await ctx.storageState(); await ctx.close();
  }
  const mine = `#/projects/${encodeURIComponent(made.mine)}`, other = `#/projects/${encodeURIComponent(made.other)}`;
  const go = (hash) => (page) => page.evaluate((x) => { window.location.hash = x; }, hash);
  const SCREENS = { "홈": "#/", "우리집일": "#/projects", "담당인 일": mine, "남이 담당인 일": other, "일지로 바로": `${mine}?entry=${made.entry}`, "없는 일지로": `${mine}?entry=99999`,
    "정리로 바로": `${mine}?report=${made.report}`, "정보 수정으로": `${mine}?edit=1`, "개요 쓰기로": `${mine}?draft=overview`, "새 일지로": `${mine}?draft=entry-new`, "돌아보기로": `${mine}?retro=me`,
    "로드맵": "#/roadmap", "정리": "#/reports", "정리이력": "#/history", "설정": "#/settings", "설정 분류": "#/settings?tab=class", "설정 정리": "#/settings?tab=report", "설정 서식": "#/settings?tab=forms", "설정 보관": "#/settings?tab=backup", "설정 점검": "#/settings?tab=check", "도움말": "#/help", "찾기": `#/search?q=${encodeURIComponent("기록")}` };
  const tabFirst = async (page, w, tab) => { if (w < 720) { await page.locator(`.detail-tabs [data-tab=${tab}]`).click(); await page.waitForTimeout(400); await page.evaluate(RESET); } };
  const ACTS = { "담당인 일 → 남의 일": [mine, go(other)], "남의 일 → 담당인 일": [other, go(mine)], "남의 일 → 홈": [other, go("#/")], "소식에서 일지로": [other, go(`${mine}?entry=${made.entry}`)],
    "정리 줄 누르기": [mine, async (p, w) => { await tabFirst(p, w, "reports"); await p.locator("#detail-reports button.report-open").first().click(); }],
    "한 해 통계": ["#/", (p) => p.locator(".home-tabs").getByText("한 해 통계").click()], "우리집일 → 정리이력": ["#/projects", go("#/history")],
    "정보 수정": [mine, (p) => p.getByRole("button", { name: "정보 수정" }).click(), true], "기록 추가": [mine, (p) => p.getByRole("button", { name: "기록 추가" }).click(), true],
    "개요 수정": [mine, async (p, w) => { await tabFirst(p, w, "overview"); await p.locator("#detail-overview").getByRole("button", { name: "수정" }).click(); }, true] };
  const jobs = [];
  for (const role of Object.keys(states)) for (const w of [390, 1440]) {
    for (const [name, hash] of Object.entries(SCREENS)) if ((!ONLY.length || ONLY.includes(name)) && !(name.startsWith("설정") && role !== "대표")) jobs.push({ role, w, name, hash });
    for (const [name, [hash, act, writes]] of Object.entries(ACTS)) if ((!ONLY.length || ONLY.includes(name)) && !(writes && role === "보기만")) jobs.push({ role, w, name, hash, act });
  }
  const run = async ({ role, w, name, hash, act }) => {
    const ctx = await context(w, w < 720 ? 844 : 900, states[role]); const page = await ctx.newPage();
    page.on("pageerror", (error) => broken.push(`${role} ${w} ${name}: ${String(error).slice(0, 160)}`));
    await page.route("**/api/**", async (route) => {
      let x = 7; for (const ch of new URL(route.request().url()).pathname) x = (x * 31 + ch.charCodeAt(0)) % 997;
      await new Promise((r) => setTimeout(r, 80 + (x % 220))); await route.continue().catch(() => {});
    });
    await page.addInitScript(WATCH);
    const note = async (how) => { visits += 1; for (const item of await page.evaluate(READ, SHORT)) found.push({ ...item, where: `${name} · ${how}`, who: `${role} ${w}` }); };
    await page.goto(`${base}/${act || name !== "도움말" ? hash : "#/help"}`); await page.waitForTimeout(act ? 1600 : 2000);
    // 동작을 재기 전에 화면이 다 그려지기를 기다린다 — 느린 기계에서는 1.6초 안에 홈이 다 오지 않아, 뒤늦게 나타난 내용이
    // 동작(탭 누르기)으로 곧 사라지며 "보였다 사라짐" 으로 잡혔다(화면의 깜빡임이 아니라 시험이 일찍 누른 것 — 가정용 TODO 110 때 찾음)
    if (act) { await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(300); }
    if (act) { await page.evaluate(RESET); await act(page, w); await page.waitForTimeout(1500); await note("동작"); }
    else {
      await note("바로 열기");
      await page.evaluate((x) => { window.location.hash = x; }, name === "도움말" ? "#/projects" : "#/help"); await page.waitForTimeout(700);
      await page.evaluate(RESET); await page.evaluate((x) => { window.location.hash = x; }, hash); await page.waitForTimeout(1500); await note("앱 안 이동");
    }
    await ctx.close();
  };
  let at = 0;
  await Promise.all(Array.from({ length: LANES }, async () => { while (at < jobs.length) { const job = jobs[at++]; await run(job).catch((error) => broken.push(`${job.role} ${job.w} ${job.name}: ${String(error).split("\n")[0].slice(0, 160)}`)); } }));
  await browser.close();
} finally { child.kill(); await new Promise((r) => setTimeout(r, 300)); await rm(root, { recursive: true, force: true }).catch(() => {}); }

const groups = new Map();
for (const item of found) { const key = `${item.where} — "${item.what}"`; const group = groups.get(key) ?? { ms: [], who: new Set() }; group.ms.push(item.ms); group.who.add(item.who); groups.set(key, group); }
for (const [key, group] of [...groups].sort()) console.log(`  ✗ ${key} 이 ${Math.max(...group.ms)}ms 보였다 사라짐 (${[...group.who].join(", ")})`);
for (const line of broken) console.log(`  ✗ ${line}`);
console.log(`깜빡임 ${visits}번 열어 봄 — 깜빡인 것 ${groups.size}가지, 돌리지 못한 것 ${broken.length}건`);
process.exit(groups.size || broken.length || !visits ? 1 : 0);
