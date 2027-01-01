/**
 * 휴대폰 화면 시험 (가정용 TODO 40) — 휴대폰 크기(아이폰 13)에서 모든 화면을 훑어
 * 옆으로 밀리는 화면 · 화면 밖으로 나간 부품 · 작은 입력 글자(아이폰이 화면을 확대한다) · 화면 밖에 뜨는 펼침 메뉴가 없는지 본다.
 * 넓은 화면(PC)이 그대로인지도 한 번 본다.
 *
 * 실행:  node tests/ui/mobile.mjs [사진 폴더]      (약 1분 · 사진 폴더를 주면 화면마다 사진을 남긴다)
 * 화면 시험(screens.mjs)은 넓은 화면으로만 돌므로, 휴대폰 배치를 건드린 뒤에는 이것을 따로 돌린다.
 */
import { pinClock } from "./clock.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium, devices } = (() => { for (const name of ["playwright", "/opt/node22/lib/node_modules/playwright", "/usr/lib/node_modules/playwright"]) { try { return require(name); } catch { /* 다음 */ } } throw new Error("playwright 를 찾지 못했습니다"); })();
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] || "";
const PORT = Number(process.env.UI_TEST_PORT || 8772);
const BASE = `http://127.0.0.1:${PORT}`;
if (OUT) await mkdir(OUT, { recursive: true });

const vault = await mkdtemp(join(tmpdir(), "mobile-"));
await writeFile(join(vault, "settings.json"), "{}\n", "utf8");
const server = spawn(join(REPO, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"), ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--port", String(PORT)],
  { cwd: REPO, env: { ...process.env, MD_MGMT_VAULT: vault, MD_MGMT_TODAY: "2026-11-09" }, stdio: "ignore" });
for (let i = 0; i < 80; i++) { try { await fetch(`${BASE}/api/meta`); break; } catch { await new Promise((r) => setTimeout(r, 300)); } }
const call = (m, p, b) => fetch(BASE + p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined })
  .then(async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } });

// 가상 자료 — 긴 일 이름 · 여러 담당 · 표와 긴 링크와 할 일이 든 일지 · 메모 · 확정한 정리
const names = ["김민호", "이수진", "김도윤", "남궁예린아"];
await call("PUT", "/api/people", { people: names.map((name) => ({ name })) });
const statuses = ["in_progress", "in_progress", "planned", "done", "on_hold", "dropped"];
const ids = [];
for (let i = 0; i < 9; i++) {
  const long = i % 3 === 0 ? " — 겨울이 오기 전에 베란다와 창고를 한꺼번에 비우고 다시 채우는 큰 정리" : "";
  const made = await call("POST", "/api/projects", { title: `집안일 ${i + 1}${long}`, status: statuses[i % statuses.length],
    owners: i % 2 ? [names[i % 4]] : [names[i % 4], names[(i + 1) % 4]], start_date: `2026-0${1 + (i % 8)}-01`, due_date: `2026-${String(3 + i).padStart(2, "0")}-15`,
    tags: i % 2 ? ["정리", "계절"] : [], effect_expected: 30 });
  if (made && made.id) ids.push(made.id);
}
const body = "세 곳을 비교했다.\n\n| 숙소 | 1박 | 조식 | 주차 | 취소 | 거리 |\n|---|---|---|---|---|---|\n| 바다뷰 펜션 | 18만 | 포함 | 무료 | 3일 전 | 2시간 반 |\n| 시내 호텔 | 14만 | 별도 1.5만 | 1일 1만 | 전날 | 2시간 |\n\n- [ ] 여권 챙기기\n- [x] 렌터카 예약\n\n참고: https://example.com/very/long/link/that/does/not/break/easily/on/a/narrow/phone/screen?with=query&and=more&and=even-more-parameters\n";
await call("POST", `/api/projects/${ids[0]}/entries`, { date: "2026-11-03", title: "숙소 후보 비교", body, spent: 35 });
await call("POST", `/api/projects/${ids[0]}/entries`, { date: "2026-10-20", title: "시작 — 할 일 정리", body: "## 내용\n\n할 일을 나눴다.\n" });
const draft = await call("POST", `/api/projects/${ids[0]}/reports/draft`, { report_date: "2026-11-03", audience: "가족회의" });
if (draft && draft.id) await call("POST", `/api/reports/${draft.id}/freeze`);
await call("POST", `/api/projects/${ids[1]}/reports/draft`, { report_date: "2026-11-10", audience: "가족회의" });

// 가정용 TODO 51 — 속성 · 담당 · 마감이 모두 빈 일(휴대폰 카드에 `-` 가 뜨면 안 된다)
const bare = await call("POST", "/api/projects", { title: "빈 칸 많은 일", status: "in_progress", type: "" });
// 가정용 TODO 46 — 로드맵에 줄기가 하나 서게: 앞선 일로 이은 다음 단계
const next = await call("POST", "/api/projects", { title: "집안일 1 — 다음 해", status: "planned", owners: [names[0]], start_date: "2027-01-01", due_date: "2027-06-30", predecessors: [ids[0]] });

let pass = 0, fail = 0;
const ok = (cond, name, detail = "") => { if (cond) pass += 1; else { fail += 1; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); } };

/** 한 화면의 상태 — 옆으로 밀림 · 화면 밖 부품 · 작은 입력 글자 */
const AUDIT = () => {
  const W = document.documentElement.clientWidth;
  const vis = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.visibility !== "hidden" && s.display !== "none" && r.width > 1 && r.height > 1 && +s.opacity > 0.05; };
  // 스스로 옆으로 미는 상자(표 · 서식 단추 줄 · 로드맵) 안은 뺀다 — 그 안에서 미는 것은 의도한 것
  const clipped = (el) => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return true; } return false; };
  const name = (el) => el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
  const outside = [], small = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!vis(el) || el.closest(".mobile-tabs, .skip-link")) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > W + 2 || r.left < -2) && !clipped(el) && outside.length < 4) outside.push(`${name(el)} ${Math.round(r.left)}~${Math.round(r.right)}`);
  }
  for (const el of document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]), select, textarea")) {
    if (vis(el) && parseFloat(getComputedStyle(el).fontSize) < 16 && small.length < 4) small.push(name(el));
  }
  const scroll = document.scrollingElement.scrollWidth - W;
  // 옆으로 밀리는데 눈에 보이는 범인이 없으면(숨은 부품 · 잘리는 상자 속에서 빠져나온 것) 가장 멀리 나간 것을 적어 준다
  const widest = scroll > 1 ? [...document.querySelectorAll("body *")].map((el) => [el.getBoundingClientRect().right, el]).filter(([right, el]) => right > W + 2 && !clipped(el))
    .sort((a, b) => b[0] - a[0]).slice(0, 3).map(([right, el]) => `${name(el)} ~${Math.round(right)}`) : [];
  return { scroll, outside, small, widest };
};

const browser = await chromium.launch();
pinClock(browser, "2026-11-09");   // 가정용 TODO 121 — 브라우저의 오늘도 시험 서버와 같은 날로(해가 바뀌면 화면이 다른 해를 골랐다)
const pageErrors = [];
try {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));
  // 가정용 TODO 69 — 글 칸을 누른 채면 탭 줄이 숨는다(같은 주소로 가면 화면이 그대로라 칸도 그대로) — 옮기기 전에 칸에서 벗어난다
  const go = async (hash) => { await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur()); await page.goto(`${BASE}/${hash}`); await page.locator("[data-testid=mobile-tabs]").waitFor({ timeout: 10000 }); await page.waitForTimeout(700); };
  const check = async (name, { full = true } = {}) => {
    await page.waitForTimeout(250);
    const a = await page.evaluate(AUDIT);
    ok(a.scroll <= 1, `${name}: 옆으로 밀리지 않는다`, `${a.scroll}px 넘침 · ${a.widest.join(" | ")}`);
    ok(a.outside.length === 0, `${name}: 화면 밖으로 나간 부품이 없다`, a.outside.join(" | "));
    ok(a.small.length === 0, `${name}: 입력 글자가 16px 이상(아이폰이 확대하지 않는다)`, a.small.join(" | "));
    if (OUT) await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
  };
  /** 아래에서 올라오는 시트 — 화면 안에, 아래에 붙어서 뜬다 */
  const sheetOk = async (name, selector) => {
    const panel = page.locator(selector).first();
    await panel.waitFor({ timeout: 5000 });
    await page.waitForTimeout(300);
    const box = await panel.boundingBox();
    const view = page.viewportSize();
    ok(!!box && box.x >= -1 && box.x + box.width <= view.width + 1, `${name}: 시트가 화면 폭 안에 뜬다`, box ? `${Math.round(box.x)}~${Math.round(box.x + box.width)}` : "없음");
    ok(!!box && Math.abs(box.y + box.height - view.height) <= 2 && box.y >= 0, `${name}: 시트가 화면 아래에 붙어 뜬다`, box ? `${Math.round(box.y)}~${Math.round(box.y + box.height)} / ${view.height}` : "없음");
    await check(name, { full: false });
  };

  // ── 뼈대: 위 한 줄 머리 · 아래 탭 줄
  await go("#/");
  ok(await page.locator(".app-header .nav").isHidden(), "머리줄의 메뉴는 숨는다(아래 탭이 대신)");
  const tabs = page.locator("[data-testid=mobile-tabs]");
  const tabBox = await tabs.boundingBox();
  ok(!!tabBox && Math.abs(tabBox.y + tabBox.height - page.viewportSize().height) <= 1, "탭 줄이 화면 아래에 붙어 있다");
  for (const id of ["tab-home", "tab-list", "tab-write", "tab-reports", "tab-more"]) {
    const box = await page.locator(`[data-testid=${id}]`).boundingBox();
    ok(!!box && box.height >= 44 && box.width >= 44, `탭 ${id} 는 44px 이상`, box ? `${Math.round(box.width)}×${Math.round(box.height)}` : "없음");
  }
  ok(await page.locator("[data-testid=tab-home]").evaluate((el) => el.classList.contains("on")), "지금 화면의 탭이 켜져 있다");
  await check("home");

  // ── 더보기 · 적기 시트
  await page.locator("[data-testid=tab-more]").click();
  await sheetOk("more-sheet", ".pop-panel.sheet");
  const moreItems = (await page.locator(".pop-panel.sheet .pop-item").allInnerTexts()).map((t) => t.trim());
  for (const want of ["로드맵", "정리이력", "설정", "도움말"]) ok(moreItems.includes(want), `더보기에 ${want}`, moreItems.join(","));
  await page.locator(".pop-panel.sheet .pop-item", { hasText: "로드맵" }).click();
  await page.waitForTimeout(600);
  ok(page.url().includes("#/roadmap"), "더보기 › 로드맵으로 간다", page.url());
  ok(await page.locator(".pop-panel.sheet").count() === 0, "고르면 시트가 닫힌다");
  await go("#/");
  // 가정용 TODO 99 — 더보기의 글자 크기 세 단계(작게 · 보통 · 크게)
  await page.locator("[data-testid=tab-more]").click();
  const font99 = page.getByTestId("font-toggle-item");
  await font99.waitFor({ timeout: 5000 });
  const picks99 = await font99.locator("button").evaluateAll((all) => all.map((b) => `${b.innerText.trim()}${b.getAttribute("aria-pressed") === "true" ? "●" : ""}:${Math.round(b.getBoundingClientRect().height)}`));
  ok(picks99.map((p) => p.split(":")[0]).join(" ") === "작게● 보통 크게" && picks99.every((p) => Number(p.split(":")[1]) >= 36), "글자 크기 세 단추(지금은 작게) · 누를 만한 크기", picks99.join(" "));
  const row99 = await font99.evaluate((el) => { const r = el.getBoundingClientRect(); const last = [...el.querySelectorAll("button")].pop().getBoundingClientRect(); return last.right <= r.right + 1 && r.right <= innerWidth; });
  ok(row99, "세 단추가 한 줄에 화면 안에");
  await page.getByTestId("font-pick-2").click();
  await page.waitForTimeout(500);
  const big99 = await page.evaluate(() => ({ cls: document.documentElement.classList.contains("font-xlarge"), sm: getComputedStyle(document.documentElement).getPropertyValue("--fs-sm").trim(), wide: document.documentElement.scrollWidth > innerWidth + 1,
    tabs: [...document.querySelectorAll(".mobile-tabs :is(a.tab, .tab-more > button, .tab-write > button)")].every((t) => t.scrollWidth <= t.clientWidth + 1), field: parseFloat(getComputedStyle(document.querySelector(".search-box input")).fontSize) }));
  ok(big99.cls && big99.sm === "18.5px" && !big99.wide && big99.tabs && big99.field >= 18, "크게 — 글자가 커지고 넘치지 않는다(탭 이름 · 입력 칸도)", JSON.stringify(big99));
  await check("font-large-home");
  for (const hash of ["#/projects", `#/projects/${ids[0]}`, "#/reports", "#/history", "#/roadmap", "#/settings"]) {
    await go(hash); await page.waitForTimeout(400);
    ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `크게에서 가로 넘침 없음 ${hash}`);
  }
  await check("font-large-settings");
  await go("#/");
  await page.locator("[data-testid=tab-more]").click();
  await page.getByTestId("font-pick-0").click();
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => !document.documentElement.classList.contains("font-xlarge") && !document.documentElement.classList.contains("font-large")), "작게로 되돌린다");
  await go("#/");
  await page.locator("[data-testid=tab-write]").click();
  await sheetOk("write-sheet", "[data-testid=tab-write-panel]");
  await page.keyboard.press("Escape");

  // ── 홈 "우리 집 지금" 숫자 칸 — 옆으로 밀지 않고 두 줄(3 + 2)로 모두 화면 안에 (가정용 TODO 62)
  await go("#/");
  const nowRow = await page.locator("[data-testid=home-now] .home-week-row").evaluate((row) => {
    const box = row.getBoundingClientRect(); const cells = [...row.children].map((el) => el.getBoundingClientRect());
    return { scroll: row.scrollWidth - row.clientWidth, cells: cells.length, rows: new Set(cells.map((c) => Math.round(c.top))).size,
      inside: cells.every((c) => c.left >= box.left - 1 && c.right <= box.right + 1 && c.right <= window.innerWidth),
      lines: cells.map((c) => Math.round(c.height)) };
  });
  ok(nowRow.scroll <= 0 && nowRow.inside, "홈 \"우리 집 지금\" 숫자 칸은 옆으로 넘치지 않고 모두 화면 안에 있다", JSON.stringify(nowRow));
  ok(nowRow.cells === 5 && nowRow.rows === 2, "숫자 칸 다섯이 두 줄로 놓인다", JSON.stringify(nowRow));

  // ── 화면마다
  await go("#/?tab=status"); await check("home-status");
  await go("#/projects");
  const row = page.locator(".project-table > tbody > tr").first();
  ok(await row.evaluate((el) => getComputedStyle(el).display) === "flex", "우리집일은 표 대신 카드로 보인다");
  ok(await page.locator(".project-table > thead").isHidden(), "우리집일 카드에는 표 머리줄이 없다");
  ok(await page.locator("[data-testid=cols-toggle]").count() === 0 || await page.locator("[data-testid=cols-toggle]").isHidden(), "칸 고르기는 휴대폰에서 숨는다");
  await check("projects");
  // 가정용 TODO 51 — 빈 칸은 카드에서 통째로 빠진다: 속성 · 담당 · 마감이 없는 일의 카드에 `-` 가 없다
  const bareRow = page.locator(".project-table > tbody > tr", { hasText: "빈 칸 많은 일" });
  ok(await bareRow.count() === 1, "빈 칸 많은 일이 목록에 있다", bare && bare.id ? bare.id : JSON.stringify(bare).slice(0, 80));
  const bareShown = await bareRow.locator("td").evaluateAll((cells) => cells.filter((td) => getComputedStyle(td).display !== "none").map((td) => (td.getAttribute("data-col") || "title") + ":" + td.innerText.trim().replace(/\s+/g, " ")));
  ok(bareShown.every((text) => !/:-$|: -$| -$/.test(text)) && !bareShown.some((text) => text.startsWith("owners:") || text.startsWith("due:") || text.startsWith("type:")), "빈 칸(속성 · 담당 · 마감)은 카드에 서지 않는다", JSON.stringify(bareShown));
  const fullRow = page.locator(".project-table > tbody > tr", { hasText: "집안일 2" }).first();
  ok(await fullRow.locator("td[data-col=owners]").isVisible() && await fullRow.locator("td[data-col=due]").isVisible(), "값이 있는 칸은 그대로 보인다");
  await page.locator(".view-switch button", { hasText: "보드" }).click();
  await check("board");
  await page.locator(".view-switch button", { hasText: "표" }).click();
  await page.getByRole("button", { name: "새 일 추가" }).click();
  await check("project-new");
  // 가정용 TODO 121 — 손가락 기기에서는 브라우저의 자동완성 목록을 떼고(아이폰은 칸 위에 띄워 칸 이름을 덮는다) 칸 아래의 칩으로 고른다
  const picks121 = await page.evaluate(() => { const owners = document.querySelector('input[placeholder="예: 김민호, 이수진"]'); const group = document.querySelector('input[placeholder="예: 가족회의"]');
    return { 담당목록: owners?.getAttribute("list"), 그룹목록: group?.getAttribute("list"), 칩: [...document.querySelectorAll(".pick-chips")].map((el) => el.innerText.replace(/\s+/g, " ").trim().slice(0, 40)) }; });
  ok(picks121.담당목록 === null && picks121.그룹목록 === null && picks121.칩.some((text) => text.startsWith("가족")), "새 일 양식 — 자동완성 목록 대신 칸 아래 칩", JSON.stringify(picks121));
  const owners121 = page.locator('input[placeholder="예: 김민호, 이수진"]').first();
  const orig121 = await owners121.inputValue();
  await owners121.fill("");
  await page.locator(".pick-chips", { hasText: "가족" }).first().locator("button").first().click();
  const first121 = await owners121.inputValue();
  await page.locator(".pick-chips", { hasText: "가족" }).first().locator("button").first().click();
  const both121 = await owners121.inputValue();
  ok(first121.length > 0 && both121.split(",").length === 2 && both121.startsWith(first121), "담당자 칩 — 누르면 이름이 들어가고, 한 번 더 누르면 쉼표로 이어진다", `${first121} → ${both121}`);
  await owners121.fill(orig121);   // 원래대로 — 고친 것이 남으면 다음 화면으로 갈 때 "저장 안 한 글" 확인에 막힌다

  await go(`#/projects/${ids[0]}`);
  const item = page.locator("li.entry", { hasText: "숙소 후보 비교" });
  await item.waitFor({ timeout: 8000 });
  const table = item.locator(".markdown table").first();
  ok(await table.evaluate((el) => el.scrollWidth > el.clientWidth + 1), "넓은 표는 표 안에서 옆으로 민다");
  await check("detail");
  // 가정용 TODO 72 · 74 — 휴대폰 일지: [👍] 는 본문 아래 왼쪽 끝, 머리의 [메모][수정][⋯] 는 오른쪽 끝
  const likeRow = await item.evaluate((el) => {
    const bar = el.querySelector(".entry-actions").getBoundingClientRect(); const like = el.querySelector(".entry-like-row [data-testid=entry-like]")?.getBoundingClientRect();
    const last = [...el.querySelectorAll(".entry-actions > button, .entry-actions > div button")].pop()?.getBoundingClientRect();
    const card = el.getBoundingClientRect();
    const body = el.querySelector(".markdown")?.getBoundingClientRect();
    return { like: like ? Math.round(like.left - card.left) : null, last: last ? Math.round(card.right - last.right) : null, wide: Math.round(bar.width), card: Math.round(card.width),
      below: Boolean(like && body && like.top >= body.bottom - 1) };
  });
  ok(likeRow.like !== null && likeRow.like < 40 && likeRow.last !== null && likeRow.last < 40 && likeRow.wide > likeRow.card * 0.8 && likeRow.below,
    "휴대폰 일지 — [👍] 본문 아래 왼쪽 끝 · 머리 단추 오른쪽 끝", JSON.stringify(likeRow));
  // 가정용 TODO 47 — 휴대폰의 일 화면은 요약 카드 + 탭. 진행일지가 요약 바로 밑에서 시작하고, 나머지는 탭 한 번에
  const dtabs = page.locator(".detail-tabs [role=tab]");
  ok(await dtabs.count() === 5, "일 화면에 탭 다섯(진행일지 · 개요 · 담당 · 첨부 · 정리)", String(await dtabs.count()));
  ok(await page.locator(".detail-tabs [data-tab=entries]").getAttribute("aria-selected") === "true", "처음에는 진행일지 탭");
  const firstEntry = await page.locator("#detail-entries").boundingBox();
  ok(!!firstEntry && firstEntry.y < page.viewportSize().height * 1.6, "진행일지가 요약 바로 밑에서 시작한다(화면 1.6장 안)", firstEntry ? String(Math.round(firstEntry.y)) : "없음");
  ok(await page.locator("#detail-overview").isHidden() && await page.locator("#detail-people").isHidden() && await page.locator("#detail-reports").isHidden(), "다른 구역은 탭 뒤에 있다");
  for (const [key, target] of [["overview", "#detail-overview"], ["people", "#detail-people"], ["files", "#detail-files"], ["reports", "#detail-reports"]]) {
    await page.locator(`.detail-tabs [data-tab=${key}]`).click();
    await page.waitForTimeout(250);
    ok(await page.locator(target).isVisible() && await page.locator("#detail-entries").isHidden(), `[${key}] 탭 — 그 구역만 보인다`);
    await check(`detail-${key}`);
  }
  // 요약 카드의 [⋯] — 덜 쓰는 단추(이 일로 새 일 · 삭제)
  await page.locator("[data-testid=detail-more]").click();
  ok(await page.locator(".pop-item", { hasText: "삭제" }).isVisible() && await page.locator(".pop-item", { hasText: "이 일로 새 일" }).isVisible(), "요약 카드 [⋯] 에 이 일로 새 일 · 삭제");
  await page.locator(".sheet-backdrop").first().click({ position: { x: 20, y: 20 } });
  // 가정용 TODO 78 — [정리] 탭에서 정리 줄을 누르면 편집기가 그 탭 안에 보인다(전에는 숨는 상자에 들어가 아무 일도 없어 보였다)
  await page.locator(".detail-tabs [data-tab=reports]").click();
  await page.getByRole("button", { name: "정리 초안 만들기" }).click();
  const editor78 = page.locator("#detail-report-editor");
  await editor78.waitFor({ timeout: 8000 });
  ok(await editor78.isVisible(), "정리 초안을 만들면 [정리] 탭에 편집기가 보인다");
  ok(await editor78.locator('input[placeholder="예: 가족회의, 할머니"]').getAttribute("list") === null, "정리의 받는 사람 칸 — 손가락 기기에서는 브라우저 목록을 쓰지 않는다(가정용 TODO 121)");
  const row78 = page.locator("#detail-reports button.report-open[aria-expanded=true]").first();
  await row78.click();                                         // 다시 누르면 닫힌다
  await page.waitForTimeout(400);
  ok(await page.locator("#detail-report-editor").count() === 0, "정리 줄을 다시 누르면 편집기가 닫힌다");
  await page.locator("#detail-reports button.report-open").first().click();
  await editor78.waitFor({ timeout: 8000 });
  const box78 = await editor78.boundingBox();
  ok(await editor78.isVisible() && !!box78 && box78.height > 100, "정리 줄을 누르면 편집기가 열려 보인다", JSON.stringify(box78));
  await page.waitForTimeout(900);
  const top78 = await editor78.evaluate((el) => el.getBoundingClientRect().top);
  const tabs78 = await page.locator(".detail-tabs").evaluate((el) => el.getBoundingClientRect().bottom);
  ok(top78 >= tabs78 - 2 && top78 < page.viewportSize().height / 2, "편집기가 화면 위쪽으로 내려 와 탭 줄 아래에 보인다", `편집기 위 ${Math.round(top78)} · 탭 줄 아래 ${Math.round(tabs78)}`);
  // 가정용 TODO 79 — 편집기 머리 단추는 [AI 요약 프롬프트] [⋯] [닫기] 셋, 한 줄. 나머지는 [⋯] 안(아래에서 올라오는 메뉴)
  const head79 = editor78.locator(".report-head-actions");
  const heads79 = await head79.evaluate((el) => [...el.querySelectorAll(":scope > button, :scope > .pop-menu > button")].map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().top)]));
  ok(heads79.length === 3 && heads79.map((h) => h[0]).join("|") === "AI 요약 프롬프트|⋯|닫기" && new Set(heads79.map((h) => h[1])).size === 1, "정리 머리 단추는 셋이 한 줄", JSON.stringify(heads79));
  await editor78.locator("[data-testid=report-more]").click();
  await sheetOk("report-more-sheet", "[data-testid=report-more-panel]");
  const items79 = await page.locator("[data-testid=report-more-panel] .pop-item").allInnerTexts();
  ok(["지난 정리 대비", "이 정리 인쇄", "엑셀 셀로 복사", "평문 복사"].every((name) => items79.some((t) => t.includes(name))), "[⋯] 안에 지난 정리 대비 · 인쇄 · 복사", items79.join(" · "));
  await page.locator(".sheet-backdrop").first().click({ position: { x: 20, y: 20 } });
  await check("report-open");
  // 가정용 TODO 91 — [내용 비우기] 한 번으로 비우고 되돌린다
  const area91 = editor78.locator(".split textarea"), clear91 = editor78.getByTestId("report-clear");
  const text91 = await area91.inputValue();
  const box91 = await editor78.locator(".split-head > button").evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.top), Math.round(r.right), Math.round(r.height)]; }));
  ok(box91.length === 2 && box91[0][0] === "내용 비우기" && box91[0][1] === box91[1][1] && box91[1][2] <= 390 && box91[0][3] >= 40, "[내용 비우기] 가 미리보기 왼쪽에 한 줄로", JSON.stringify(box91));
  await clear91.click();
  ok(await area91.inputValue() === "", "누르면 비워진다");
  await page.waitForTimeout(900);
  const seen91 = await editor78.evaluate((el) => { const r = (q) => { const b = el.querySelector(q).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
    return { tabs: Math.round(document.querySelector(".detail-tabs").getBoundingClientRect().bottom), bar: r(".md-toolbar"), head: r(".split-head"), area: r(".split textarea"), high: innerHeight }; });
  ok(seen91.bar[0] >= seen91.tabs - 2 && seen91.head[0] >= seen91.bar[1] - 2 && seen91.area[0] >= seen91.head[1] - 2 && seen91.area[1] <= seen91.high, "비운 뒤 서식 단추 줄 · 두 단추 · 빈 칸이 겹치지 않고 한 화면에", JSON.stringify(seen91));
  await check("report-cleared");
  await clear91.click();
  ok(await area91.inputValue() === text91, "되돌리면 원래 글이 돌아온다");
  // 가정용 TODO 89 — 확정하면 읽는 문서로: 입력칸 · 점선 상자 · "고치는 중" 이 없다
  page.once("dialog", (dialog) => dialog.accept());
  await editor78.getByRole("button", { name: "정리 확정" }).click();
  await editor78.locator(".frozen-tag").waitFor({ timeout: 8000 });
  await page.waitForTimeout(600);
  const calm89 = await editor78.evaluate((el) => ({ fields: el.querySelectorAll("input, select, textarea").length, heads: [...el.querySelectorAll(".report-head-actions > button, .report-head-actions > .pop-menu > button")].map((b) => b.textContent.trim()).join("|"), dashed: getComputedStyle(el.querySelector(".snapshot")).borderLeftStyle }));
  ok(calm89.fields === 0 && calm89.heads === "⋯|닫기" && calm89.dashed === "none", "확정된 정리는 읽는 문서로 보인다", JSON.stringify(calm89));
  const busy89 = await page.evaluate(async () => (await (await fetch("/api/presence?client=nobody")).json()).items.filter((i) => i.target.startsWith("report:")).length);
  ok(busy89 === 0, "확정된 정리를 읽는 동안 '고치는 중' 으로 알리지 않는다", String(busy89));
  await check("report-frozen");
  await editor78.getByRole("button", { name: "부탁 적기" }).click();
  ok(await editor78.locator(".feedback-text").isVisible(), "[부탁 적기] 를 누르면 칸이 나온다");
  await editor78.locator(".feedback-actions").getByRole("button", { name: "취소" }).click();
  await editor78.locator("[data-testid=report-more]").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("[data-testid=report-more-panel]").getByRole("button", { name: "확정 해제" }).click();
  await editor78.locator(".md-toolbar").waitFor({ timeout: 8000 });
  // 가정용 TODO 92 — 확정을 풀어도 편집기 머리가 탭 줄 아래 · 화면 안에 남는다
  await page.waitForTimeout(900);
  const spot92 = await editor78.evaluate((el) => ({ top: Math.round(el.getBoundingClientRect().top), tabs: Math.round(document.querySelector(".detail-tabs").getBoundingClientRect().bottom), high: innerHeight }));
  ok(spot92.top >= spot92.tabs - 12 && spot92.top < spot92.high * 0.6, "확정 해제 뒤 편집기가 화면에 남는다", JSON.stringify(spot92));
  await page.locator(".detail-tabs [data-tab=entries]").click();
  ok(!(await editor78.isVisible()), "[진행일지] 탭에서는 정리 편집기가 숨는다");
  await page.locator(".detail-tabs [data-tab=reports]").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#detail-reports li.draft").first().getByRole("button", { name: "삭제" }).click();   // 시험이 만든 초안은 치운다
  await page.waitForTimeout(800);
  // 요약 한 줄(개요의 첫 글줄)을 누르면 [개요] 탭, 정리를 열면 [정리] 탭
  await page.locator(".detail-tabs [data-tab=entries]").click();
  // 처음 문제가 된 곳 — 일지의 [⋯] 메뉴가 화면 밖에 떴다
  ok(await item.locator("[data-testid=entry-memo-row], [data-testid=entry-memo]").first().isVisible(), "일지에 메모 단추(💬)가 보인다");
  await item.locator("[data-testid=entry-more]").click();
  await sheetOk("entry-more-sheet", "[data-testid=entry-more-panel]");
  await page.locator("[data-testid=entry-more-panel] .pop-item", { hasText: "옮기기" }).click();
  const modal = page.locator(".modal").first();
  await modal.waitFor({ timeout: 5000 });
  const modalBox = await modal.boundingBox();
  ok(!!modalBox && modalBox.width >= page.viewportSize().width - 1 && modalBox.height >= page.viewportSize().height - 1, "창은 화면 전체로 뜬다", modalBox ? `${Math.round(modalBox.width)}×${Math.round(modalBox.height)}` : "없음");
  await check("move-modal", { full: false });
  await page.keyboard.press("Escape");
  await item.locator("[data-testid=entry-memo-row], [data-testid=entry-memo]").first().click();
  await item.locator("[data-testid=memo-add-form] textarea").waitFor({ timeout: 5000 });
  await check("memo-add");
  await page.getByRole("button", { name: "내보내기" }).click();
  await sheetOk("export-sheet", ".export-panel.sheet");
  await page.locator(".sheet-backdrop").first().click({ position: { x: 20, y: 20 } });   // 휴대폰에서는 시트 밖(어두운 곳)을 눌러 닫는다
  ok(await page.locator(".export-panel.sheet").count() === 0, "시트 밖을 누르면 닫힌다");
  await page.getByRole("button", { name: "기록 추가" }).click();
  await page.locator(".entry-editor").first().waitFor({ timeout: 5000 });
  const day = await page.locator(".entry-editor .entry-day-field").first().boundingBox();
  const spent = await page.locator(".entry-editor .entry-spent").first().boundingBox();
  ok(!!day && !!spent && day.y < spent.y + spent.height && spent.y < day.y + day.height && spent.x >= day.x + day.width - 1, "일지 편집 — 날짜와 쓴 돈이 한 줄", day && spent ? `${Math.round(day.y)} / ${Math.round(spent.y)}` : "없음");
  await check("entry-editor");
  // 가정용 TODO 86 — 손가락으로 눌러도: 빈 줄에 기본 형태가 나온다
  const blankArea = page.locator(".entry-editor textarea").first();
  const blankBefore = await blankArea.inputValue();
  await blankArea.fill("");
  await blankArea.tap();
  for (const [name, mark] of [["제목 — 누를 때마다 제목2 · 제목3 · 제목1 · 없음", "## "], ["제목 — 누를 때마다 제목2 · 제목3 · 제목1 · 없음", "### "], ["글머리 목록 (-)", "- "], ["번호 목록 (1.)", "1. "], ["할 일 목록 (- [ ])", "- [ ] "]]) {
    await page.locator(".entry-editor [data-testid=md-toolbar]").getByRole("button", { name, exact: true }).tap();
    const now = await blankArea.inputValue();
    ok(now === mark && await blankArea.evaluate((el) => document.activeElement === el && el.selectionStart === el.value.length), `휴대폰 — 빈 칸에서 ${name}`, JSON.stringify(now));
  }
  if (OUT) await page.screenshot({ path: join(OUT, "blank-line.png") });
  // 가정용 TODO 87 — 옆으로 밀지 않는다: 일곱이 한 줄에 다 보이고, [⋯] 로 나머지가 아래에 펼쳐지고, 글을 쓰는 동안 위에 붙는다
  const mdBar = page.locator(".entry-editor [data-testid=md-toolbar]");
  const barNow = () => mdBar.evaluate((el) => { const r = el.getBoundingClientRect(); const b = [...el.querySelectorAll(".md-btn")].map((x) => x.getBoundingClientRect());
    return { n: b.length, out: b.filter((x) => x.right > r.right + 1 || x.left < r.left - 1).length, rows: new Set(b.map((x) => Math.round(x.top))).size, slide: el.scrollWidth > el.clientWidth + 1, thin: Math.min(...b.map((x) => x.width)), top: r.top, tabs: document.querySelector(".detail-tabs").getBoundingClientRect().bottom }; });
  let mb = await barNow();
  ok(mb.n === 7 && mb.rows === 1 && !mb.out && !mb.slide && mb.thin >= 36, "서식 단추 일곱이 한 줄에 다 보인다", JSON.stringify(mb));
  await mdBar.getByRole("button", { name: "서식 더 보기" }).tap();
  mb = await barNow();
  // 가정용 TODO 110 — 형광펜 단추가 하나 늘어 열여섯
  ok(mb.n === 16 && !mb.out && !mb.slide && await blankArea.evaluate((el) => document.activeElement === el), "[⋯] 로 나머지가 펼쳐지고 글 칸을 떠나지 않는다", JSON.stringify(mb));
  await blankArea.fill("");
  await mdBar.getByRole("button", { name: "인용 (>)" }).tap();
  ok(await blankArea.inputValue() === "> ", "펼친 단추도 듣는다", await blankArea.inputValue());
  await check("md-toolbar-more");
  await mdBar.getByRole("button", { name: "서식 접기" }).tap();
  ok(await mdBar.locator(".md-more.on").count() === 1, "접으면 숨은 서식(인용)이 켜져 있다고 [⋯] 에 보인다");
  // 가정용 TODO 88 — 쓴 만큼 길어진다: 칸 안이 따로 굴러가지 않고, 쓰는 줄이 화면에 보이고, 지우면 줄어든다
  await blankArea.fill("짧게");
  const lowBox = (await blankArea.boundingBox()).height;
  await blankArea.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  for (let i = 1; i <= 25; i += 1) await page.keyboard.type(`\n줄 ${i}`);
  await page.waitForTimeout(100);
  const grown = await blankArea.evaluate((el) => ({ h: el.offsetHeight, inside: el.scrollHeight > el.clientHeight + 1, end: Math.round(el.getBoundingClientRect().bottom), screen: innerHeight }));
  ok(grown.h > lowBox + 300 && !grown.inside && grown.end - 40 < grown.screen, "글 칸이 쓴 만큼 길어지고 쓰는 줄이 보인다", JSON.stringify([lowBox, grown]));
  await blankArea.fill("짧게");
  ok((await blankArea.boundingBox()).height === lowBox, "지우면 줄어든다", String((await blankArea.boundingBox()).height));
  const scrolledFrom = await page.evaluate(() => window.scrollY);
  await blankArea.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 40));
  await page.waitForTimeout(150);
  mb = await barNow();
  ok(Math.abs(mb.top - mb.tabs) <= 2, "글을 쓰는 동안 단추 줄이 탭 줄 바로 아래에 붙는다", JSON.stringify(mb));
  await page.evaluate(() => { window.scrollBy(0, -90);   // 글 칸이 화면에 넉넉히 있는 자리에서 — 단추 줄은 글 칸 끝까지만 따라온다
    Object.defineProperty(window.visualViewport, "offsetTop", { value: 120, configurable: true }); window.visualViewport.dispatchEvent(new Event("scroll")); });
  await page.waitForTimeout(100);
  ok((await barNow()).top >= 119, "글자판에 밀려 보이는 창이 내려가면(아이폰) 그만큼 따라 내려온다", JSON.stringify(await barNow()));
  await page.evaluate(() => { delete window.visualViewport.offsetTop; window.visualViewport.dispatchEvent(new Event("scroll")); });
  // 글 칸을 누른 채 맨 아래 [저장] 이 화면 위쪽에 올 때까지 내려도 단추 줄이 덮지 않는다
  const saveButton = page.locator(".entry-editor").getByRole("button", { name: "저장", exact: true });
  await saveButton.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 70));
  await page.waitForTimeout(100);
  const free = await saveButton.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, same: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el }; });
  ok(free.top < 120 && free.same && await blankArea.evaluate((el) => document.activeElement === el), "붙어 온 단추 줄이 [저장] 을 덮지 않는다", JSON.stringify(free));
  await blankArea.evaluate((el) => el.blur());
  await page.waitForTimeout(100);
  ok((await barNow()).top < mb.tabs - 10, "손을 떼면 제자리로 — 첨부 · 저장을 가리지 않는다", JSON.stringify(await barNow()));
  await page.evaluate((y) => window.scrollTo(0, y), scrolledFrom);
  await blankArea.fill(blankBefore);   // 되돌려 두어야 떠날 때 묻지 않는다
  await go(`#/projects/${ids[0]}`);
  await page.getByRole("button", { name: "정보 수정" }).click();
  await check("project-form");
  // 가정용 TODO 68 — 긴 이름의 앞선 일 딱지: 카드 안에서 줄을 바꾸고 [×] 가 화면 안에 있다
  if (next && next.id) {
    await go(`#/projects/${next.id}`);
    await page.getByRole("button", { name: "정보 수정" }).click();
    await page.locator(".predecessor-chip").first().waitFor({ timeout: 5000 });
    const chip = await page.locator(".predecessor-chip").first().evaluate((el) => {
      const box = el.getBoundingClientRect(); const x = el.querySelector("button").getBoundingClientRect(); const field = el.closest(".predecessor-field").getBoundingClientRect();
      const text = el.querySelector(".predecessor-chip-text"); const t = text.getBoundingClientRect();
      return { right: Math.round(box.right), field: Math.round(field.right), x: Math.round(x.right), vw: window.innerWidth, lines: Math.round(box.height),
        textFits: text.scrollWidth <= Math.ceil(t.width) + 1 && t.right <= box.right + 1,
        // 가정용 TODO 71 — 글 · [×] 가 딱지 위아래로 삐져나오지 않고, 딱지가 아래 입력 칸과 겹치지 않는다
        inside: t.top >= box.top - 1 && t.bottom <= box.bottom + 1 && x.top >= box.top - 1 && x.bottom <= box.bottom + 1,
        clear: box.bottom <= el.closest(".predecessor-chips").querySelector("input").getBoundingClientRect().top + 1 };
    });
    ok(chip.right <= chip.field + 1 && chip.x <= chip.vw && chip.textFits, "정보 수정 — 긴 앞선 일 딱지가 칸 안에(글은 딱지 안에서 줄을 바꿈), [×] 가 화면 안에", JSON.stringify(chip));
    ok(chip.inside && chip.clear, "정보 수정 — 앞선 일 딱지가 글 · [×] 만큼 자라고 아래 입력 칸과 겹치지 않는다", JSON.stringify(chip));
    const partner = await page.evaluate(() => { const head = document.querySelector(".partner-head > span"); const field = document.querySelector(".partner-field");
      const prev = field.previousElementSibling; const gap = field.getBoundingClientRect().top - (prev ? prev.getBoundingClientRect().bottom : 0);
      return { weight: getComputedStyle(head).fontWeight, gap: Math.round(gap) }; });
    ok(partner.weight === "400" && partner.gap >= 10, "정보 수정 — '함께하는 사람' 이름표가 다른 칸과 같은 굵기 · 위 칸과 띄어 있다", JSON.stringify(partner));
    await check("project-form-predecessor");
    // 가정용 TODO 69 — 글 칸을 누르고 있는 동안 탭 줄이 숨고, 벗어나면 돌아온다(아이폰 글자판 위에 떠 그 아래로 글이 비쳤다)
    await page.getByLabel("일 이름").first().focus();
    await page.waitForTimeout(200);
    ok(await page.locator("[data-testid=mobile-tabs]").isHidden(), "글 칸을 누르면 아래 탭 줄이 숨는다");
    await page.locator(".predecessor-field > span").first().click();
    await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
    await page.waitForTimeout(200);
    ok(await page.locator("[data-testid=mobile-tabs]").isVisible(), "글 칸에서 벗어나면 탭 줄이 돌아온다");
    // [적기] 시트 안의 찾기 칸은 탭 줄 안이라 숨기지 않는다
    await go("#/");
    await page.locator("[data-testid=tab-write]").click();
    const sheetInput = page.locator("[data-testid=tab-write-panel] input").first();
    if (await sheetInput.count()) {
      await sheetInput.focus();
      await page.waitForTimeout(200);
      ok(await page.locator("[data-testid=tab-write-panel]").isVisible(), "[적기] 시트의 찾기 칸을 눌러도 시트가 그대로");
    }
    await page.keyboard.press("Escape");
  }

  await go("#/roadmap");
  // 가정용 TODO 46 — 휴대폰의 로드맵은 줄기 카드 + 단계 목록(막대 그림 없음)
  ok(await page.locator("[data-testid=roadmap-list] .rm-card").count() >= 1 && await page.locator(".roadmap-grid").count() === 0, "로드맵 — 줄기 카드로 서고 막대 그림은 없다",
    `${await page.locator("[data-testid=roadmap-list] .rm-card").count()} / ${await page.locator(".roadmap-grid").count()}`);
  ok(await page.locator(".rm-card-rows a.rm-card-row").count() >= 2, "로드맵 — 단계마다 한 줄, 누르면 그 일로");
  await check("roadmap");
  await go("#/reports");
  ok(await page.locator(".report-candidates-table > tbody > tr").first().evaluate((el) => getComputedStyle(el).display) === "flex", "정리 후보도 카드로 보인다");
  await check("reports");
  await go("#/history");
  // 가정용 TODO 46 — 일 × 월 표의 이름 칸을 줄여 달 칸이 잘리지 않게 · 찾을 조건의 날짜 두 칸이 같은 폭으로 나란히
  const nameCol = await page.locator(".month-grid th.month-name").first().boundingBox();
  ok(!!nameCol && nameCol.width <= 150, "정리이력 표 — 이름 칸이 화면의 절반을 넘지 않는다", nameCol ? String(Math.round(nameCol.width)) : "없음");
  const dates = await page.locator(".history-filters input[type=date]").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)]; }));
  ok(dates.length === 2 && dates[0][1] === dates[1][1] && Math.abs(dates[0][2] - dates[1][2]) <= 2 && dates[1][0] >= dates[0][0] + dates[0][2] + 6, "정리이력 찾을 조건 — 날짜 두 칸이 같은 폭으로 떨어져 선다", JSON.stringify(dates));
  await check("history");
  await go(`#/search?q=${encodeURIComponent("집안일")}`); await check("search");
  await go("#/help"); await check("help");
  for (const tab of ["", "class", "report", "forms", "backup", "check"]) { await go(`#/settings${tab ? `?tab=${tab}` : ""}`); await check(`settings-${tab || "basic"}`); }
  await go("#/settings");
  // 가정용 TODO 46 — 속성 줄은 한 줄(색 점 · 이름 · 건수 · ↑ ↓ · ✕)
  const typeRow = await page.locator(".type-rows li").first().boundingBox();
  ok(!!typeRow && typeRow.height <= 64, "설정 › 속성 줄이 한 줄에 선다", typeRow ? String(Math.round(typeRow.height)) : "없음");
  const edit = page.locator("[data-testid=person-edit]").first();
  const editBox = await edit.boundingBox();
  ok(!!editBox && editBox.x + editBox.width <= page.viewportSize().width, "설정 › 구성원 카드의 [고치기]가 잘리지 않는다");

  // 가정용 TODO 50 — 홈 화면에 추가한 앱(아이폰)에서 파일 받기: 화면을 옮기지 않고 [저장하기] 창으로(파일 주소로 가면 돌아올 단추가 없다)
  {
    const appCtx = await browser.newContext({ ...devices["iPhone 13"], locale: "ko-KR" });
    await appCtx.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });   // 아이폰의 홈 화면 앱만 이 표시를 준다
      window.__shared = [];
      navigator.canShare = () => true;
      navigator.share = async (data) => { window.__shared.push((data.files || []).map((file) => [file.name, file.size])); };
    });
    const app = await appCtx.newPage();
    app.on("pageerror", (e) => pageErrors.push(e.message));
    await app.goto(`${BASE}/#/projects/${ids[0]}`);
    await app.locator("li.entry").first().waitFor({ timeout: 10000 });
    const before = app.url();
    await app.getByRole("button", { name: "내보내기" }).click();
    await app.locator(".export-panel a[href*='/export?']").first().click();
    await app.getByTestId("save-file-share").waitFor({ timeout: 20000 });
    ok(app.url() === before, "홈 화면 앱 — 내보내기를 눌러도 화면이 파일 주소로 넘어가지 않는다", app.url());
    const exportName = await app.getByTestId("save-file-name").innerText();
    ok(/\.(zip|md|html)/.test(exportName), "받은 파일 창에 파일 이름 · 크기가 보인다", exportName);
    await app.getByTestId("save-file-share").click();
    await app.getByTestId("save-file").waitFor({ state: "detached", timeout: 5000 });
    let shared = await app.evaluate(() => window.__shared);
    ok(shared.length === 1 && shared[0].length === 1 && shared[0][0][1] > 0, "[저장하기] — 아이폰의 공유 창으로 파일이 넘어간다", JSON.stringify(shared));
    // 전체 백업 — 다 만들면 저절로 창이 뜨고, 닫으면 보던 화면 그대로
    await app.goto(`${BASE}/#/settings?tab=backup`);
    await app.getByRole("button", { name: /전체 백업 내려받기/ }).click();
    await app.getByTestId("save-file-share").waitFor({ timeout: 30000 });
    ok((await app.getByTestId("save-file-name").innerText()).includes(".zip") && app.url().includes("#/settings"), "홈 화면 앱 — 전체 백업도 창으로 받는다", await app.getByTestId("save-file-name").innerText());
    await app.getByTestId("save-file-close").click();
    ok(await app.getByTestId("save-file").count() === 0 && await app.locator(".settings-grid").first().isVisible(), "닫으면 보던 화면 그대로");
    await appCtx.close();
    // 브라우저(홈 화면 앱이 아님)에서는 예전처럼 — 창이 뜨지 않는다
    ok(await page.getByTestId("save-file").count() === 0, "브라우저에서는 받은 파일 창을 쓰지 않는다");
  }

  // 홈 화면에 추가 — 앱처럼 열리게 하는 표시
  const head = await page.evaluate(() => ({ viewport: document.querySelector("meta[name=viewport]")?.getAttribute("content") || "", manifest: document.querySelector("link[rel=manifest]")?.getAttribute("href") || "" }));
  ok(head.viewport.includes("viewport-fit=cover"), "화면 아래 여백(홈 막대)을 쓸 수 있게 viewport-fit=cover");
  const manifest = await fetch(BASE + head.manifest);
  ok(manifest.ok && (manifest.headers.get("content-type") || "").includes("manifest"), "manifest 가 제 종류로 나간다", manifest.headers.get("content-type") || String(manifest.status));
  const info = manifest.ok ? await manifest.json() : {};
  ok(info.display === "standalone" && (info.icons || []).length > 0, "manifest — 주소창 없이 열리고 아이콘이 있다");
  await ctx.close();

  // ── 넓은 화면(PC)은 그대로
  const wide = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desk = await wide.newPage();
  desk.on("pageerror", (e) => pageErrors.push(e.message));
  await desk.goto(`${BASE}/#/projects/${ids[0]}`);
  await desk.locator("li.entry").first().waitFor({ timeout: 10000 });
  ok(await desk.locator("[data-testid=mobile-tabs]").count() === 0, "PC — 아래 탭 줄이 없다");
  ok(await desk.locator(".detail-tabs").count() === 0 && await desk.locator("#detail-overview").isVisible() && await desk.locator("#detail-reports").isVisible(), "PC — 일 화면은 탭 없이 두 단 그대로");
  ok(await desk.locator(".app-header .nav").isVisible(), "PC — 머리줄 메뉴가 보인다");
  await desk.locator("li.entry", { hasText: "숙소 후보 비교" }).locator("[data-testid=entry-more]").click();
  const pop = desk.locator("[data-testid=entry-more-panel]");
  await pop.waitFor({ timeout: 5000 });
  ok(await pop.evaluate((el) => getComputedStyle(el).position) === "absolute", "PC — 펼침 메뉴는 단추 옆에 뜬다(시트 아님)");
  ok(await desk.locator(".sheet-backdrop").first().isHidden(), "PC — 시트 뒤 가림막이 없다");
  await desk.keyboard.press("Escape");
  await desk.goto(`${BASE}/#/roadmap`);
  await desk.locator(".roadmap-grid").waitFor({ timeout: 10000 });
  ok(await desk.locator("[data-testid=roadmap-list]").count() === 0, "PC — 로드맵은 막대 그림 그대로");
  await desk.goto(`${BASE}/#/projects`);
  await desk.locator(".project-table > tbody > tr").first().waitFor({ timeout: 10000 });
  ok(await desk.locator(".project-table > tbody > tr").first().evaluate((el) => getComputedStyle(el).display) === "table-row", "PC — 우리집일은 표 그대로");
  const deskBare = desk.locator(".project-table > tbody > tr", { hasText: "빈 칸 많은 일" });
  ok((await deskBare.locator("td[data-col=type]").innerText()).trim() === "-" && await deskBare.locator("td[data-col=type]").isVisible(), "PC — 표의 빈 칸은 `-` 로 자리를 지킨다");
  await wide.close();

  // ── 가정용 TODO 54 — 휴대폰의 일지 머리 줄: 첫 줄 = 날짜 + 쓴 사람, 둘째 줄 = 작성 · 수정 시각 ──
  const phoneCtx = await browser.newContext({ ...devices["iPhone 13"], locale: "ko-KR" });
  const phonePage = await phoneCtx.newPage();
  phonePage.on("pageerror", (error) => pageErrors.push(String(error)));
  await fetch(`${BASE}/api/projects/${ids[0]}/entries`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "머리 줄 시험 — 제주도 여행 후 27년 해외 여행 계획 재수립", body: "- 시험", author: "권경락" }) });
  await phonePage.goto(`${BASE}/#/projects/${ids[0]}`);
  const entryHead = phonePage.locator("li.entry", { hasText: "머리 줄 시험" }).locator(".entry-date");
  await entryHead.waitFor({ timeout: 10000 });
  const headBox = await entryHead.evaluate((el) => {
    const top = (sel) => { const n = el.querySelector(sel); return n ? Math.round(n.getBoundingClientRect().top) : null; };
    const author = el.querySelector(".entry-author");
    return { day: top(".entry-day"), author: top(".entry-author"), stamp: top(".entry-stamp"),
      authorRects: author ? author.getClientRects().length : 0, authorWrap: author ? getComputedStyle(author).whiteSpace : "",
      partWrap: [...el.querySelectorAll(".stamp-part")].map((n) => getComputedStyle(n).whiteSpace), text: el.innerText.replace(/\s+/g, " ") };
  });
  ok(headBox.author !== null && Math.abs(headBox.author - headBox.day) <= 6, "일지 머리 — 날짜와 쓴 사람이 같은 줄", JSON.stringify(headBox));
  ok(headBox.stamp !== null && headBox.stamp > headBox.day + 8, "일지 머리 — 작성 · 수정 시각은 둘째 줄", JSON.stringify(headBox));
  ok(headBox.authorRects === 1 && headBox.authorWrap === "nowrap", "일지 머리 — 이름 딱지는 두 줄로 쪼개지지 않는다", JSON.stringify(headBox));
  ok(headBox.partWrap.length > 0 && headBox.partWrap.every((w) => w === "nowrap"), "일지 머리 — 시각 조각은 가운데서 꺾이지 않는다", JSON.stringify(headBox));
  ok(/작성/.test(headBox.text), "일지 머리 — 작성 시각이 그대로 보인다", headBox.text);
  // ── 가정용 TODO 57 — 맨 위 붙박이 띠: 머리 줄의 위 여백과 같은 높이 · 색, 일 화면의 탭 줄은 그 아래에 붙는다 ──
  const strip = await phonePage.evaluate(() => {
    const el = document.querySelector("[data-testid=top-strip]"); const header = document.querySelector(".app-header"); const tabs = document.querySelector(".detail-tabs");
    const cs = getComputedStyle(el); const hs = getComputedStyle(header);
    return { position: cs.position, top: el.getBoundingClientRect().top, height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width, vw: innerWidth,
      color: cs.backgroundColor, headerColor: hs.backgroundColor, headerPad: parseFloat(hs.paddingTop), tabsTop: tabs ? getComputedStyle(tabs).top : "" };
  });
  ok(strip.position === "fixed" && strip.top === 0 && strip.width === strip.vw, "맨 위 붙박이 띠 — 화면 맨 위에 가로 전체로 고정", JSON.stringify(strip));
  // 가정용 TODO 121 — 머리 줄의 위 여백은 띠보다 4px 크다: 찾기 칸의 포커스 테두리(3px)가 띠 밑에 가리지 않게
  ok(strip.height > 0 && strip.headerPad - strip.height >= 3 && strip.headerPad - strip.height <= 5 && strip.color === strip.headerColor, "맨 위 붙박이 띠 — 머리 줄의 위 여백보다 4px 낮고 같은 색(찾기 칸의 포커스 테두리가 가리지 않는다)", JSON.stringify(strip));
  await phonePage.evaluate(() => window.scrollTo(0, 0));
  await phonePage.locator(".search-box input").focus();
  const ring121 = await phonePage.evaluate(() => { const el = document.querySelector(".search-box input"), r = el.getBoundingClientRect(); const over = document.elementFromPoint((r.left + r.right) / 2, r.top - 1.5);
    return { 위: over?.className ?? "", 띠아래: Math.round(r.top - document.querySelector("[data-testid=top-strip]").getBoundingClientRect().bottom) }; });
  ok(!String(ring121.위).includes("top-strip") && ring121.띠아래 >= 3, "찾기 칸의 포커스 테두리가 맨 위 띠에 가리지 않는다", JSON.stringify(ring121));
  await phonePage.locator(".search-box input").blur();
  ok(parseFloat(strip.tabsTop) === strip.height, "일 화면의 탭 줄 — 띠 바로 아래에 붙는다", JSON.stringify(strip));
  await phoneCtx.close();

  // ── 가정용 TODO 85 — 손가락으로 쓰는 기기: Ctrl+V · 끌어다 놓기 안내 대신 할 수 있는 말, 글 칸에는 자동 완성(연락처)이 필요 없다는 표시. PC 는 그대로 ──
  for (const [label, options, touch] of [["아이폰", { ...devices["iPhone 13"] }, true],
    ["아이패드", { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true }, true], ["PC", { viewport: { width: 1440, height: 900 } }, false]]) {
    const fieldCtx = await browser.newContext({ ...options, locale: "ko-KR" });
    const field = await fieldCtx.newPage();
    field.on("pageerror", (error) => pageErrors.push(String(error)));
    await field.goto(`${BASE}/#/projects/${ids[0]}`);
    await field.locator("li.entry").first().waitFor({ timeout: 10000 });
    await field.getByRole("button", { name: /기록 추가/ }).first().click();
    const bodyField = field.locator(".md-editor textarea, .entry-form textarea, textarea").first();
    await bodyField.waitFor({ timeout: 10000 });
    await bodyField.click();
    const seen = await field.evaluate(() => ({ hint: document.querySelector(".attach-actions .hint")?.innerText ?? "", place: document.activeElement?.getAttribute("placeholder") ?? "",
      focused: document.activeElement?.tagName, fill: document.activeElement?.getAttribute("autocomplete"),
      bare: [...document.querySelectorAll("textarea, input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden])")].filter((el) => !el.hasAttribute("autocomplete")).length }));
    ok(seen.focused === "TEXTAREA" && (touch ? seen.fill === "off" && seen.bare === 0 : seen.fill === null), `${label} — 글 칸의 자동 완성 표시${touch ? "" : " 없음(브라우저 그대로)"}`, JSON.stringify(seen));
    ok(touch ? seen.hint === "사진 · 파일을 골라 붙입니다." && !/Ctrl/.test(seen.place) : /Ctrl\+V/.test(seen.hint) && /Ctrl\+V/.test(seen.place), `${label} — 첨부 안내가 그 기기에 맞는다`, JSON.stringify(seen));
    if (OUT) await field.locator(".attachment-panel").last().screenshot({ path: join(OUT, `attach-${label}.png`) });
    await fieldCtx.close();
  }
  // 위에서 한 사람이 세 기기로 새 기록을 열었다 — 다른 창에서 보면 이름은 한 번, 단추 줄은 화면 안에
  for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1180, 820], [1440, 900]]) {
    const badgeCtx = await browser.newContext({ viewport: { width, height }, isMobile: width < 1300, hasTouch: width < 1300, locale: "ko-KR" });
    const other = await badgeCtx.newPage();
    await other.goto(`${BASE}/#/projects/${ids[0]}`);
    const badge = other.locator(".timeline-actions [data-testid=pencil-badge]");
    await badge.waitFor({ timeout: 10000 });
    const text = (await badge.innerText()).replace(/\s+/g, " ").trim();
    const right = await other.locator(".timeline-actions > *").evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().right)));
    ok((text.match(/ · /g) ?? []).length === 0 && /새 기록 쓰는 중$/.test(text), `${width}px — "쓰는 중" 딱지에 같은 이름은 한 번`, text);
    ok(right <= width, `${width}px — "쓰는 중" 딱지가 있어도 [기록 추가] 줄이 화면 안에`, `${right}`);
    const title = await other.locator(".timeline-head h2").evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    ok(title < 1.5, `${width}px — "쓰는 중" 딱지가 있어도 제목은 한 줄`, `${title}`);
    if (OUT) await other.locator(".timeline-head").screenshot({ path: join(OUT, `badge-${width}.png`) });
    await badgeCtx.close();
  }

  // ── 가정용 TODO 54 — 아이패드: 세로는 메뉴를 접지 않고(두 줄 머리 · 본문 한 단), 가로는 데스크톱과 같은 두 단 ──
  const layout = async (width, height) => {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, locale: "ko-KR" });
    const tab = await ctx.newPage();
    tab.on("pageerror", (error) => pageErrors.push(String(error)));
    await tab.goto(`${BASE}/#/projects/${ids[0]}`);
    await tab.locator("li.entry").first().waitFor({ timeout: 10000 });
    const seen = await tab.evaluate(() => {
      const top = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().top ?? -1);
      const nav = document.querySelector(".app-header .nav");
      return { nav: nav ? getComputedStyle(nav).display : "", navLinks: nav ? [...nav.querySelectorAll("a")].filter((a) => a.getBoundingClientRect().width > 0).length : 0,
        toggle: document.querySelectorAll("[data-testid=nav-toggle]").length, navTop: top(".app-header .nav"), searchTop: top(".app-header .search-box"),
        columns: getComputedStyle(document.querySelector(".detail-columns")).gridTemplateColumns.split(" ").length,
        tabs: document.querySelectorAll("[data-testid=mobile-tabs]").length, overflow: document.documentElement.scrollWidth - window.innerWidth,
        wide: [...document.querySelectorAll("main *, header *")].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && el.getBoundingClientRect().width > 0)
          .slice(0, 6).map((el) => { const chain = []; for (let n = el; n && chain.length < 5; n = n.parentElement) chain.push(`${n.tagName.toLowerCase()}.${String(n.className).split(" ")[0]}`); return `${chain.reverse().join(">")} “${(el.innerText || "").slice(0, 30)}” ${Math.round(el.getBoundingClientRect().right)}`; }) };
    });
    await ctx.close();
    return seen;
  };
  const portrait = await layout(820, 1180);
  ok(portrait.nav === "flex" && portrait.navLinks >= 6 && portrait.toggle === 0, "아이패드 세로 — 메뉴가 접히지 않고 늘 보인다([메뉴▾] 없음)", JSON.stringify(portrait));
  ok(portrait.searchTop > portrait.navTop + 20, "아이패드 세로 — 머리 줄은 메뉴 한 줄 + 찾기 한 줄", JSON.stringify(portrait));
  ok(portrait.columns === 1 && portrait.tabs === 0 && portrait.overflow <= 0, "아이패드 세로 — 본문은 한 단, 아래 탭 줄 없음, 가로 넘침 없음", JSON.stringify(portrait));
  const mini = await layout(744, 1133);
  ok(mini.nav === "flex" && mini.navLinks >= 6 && mini.overflow <= 0, "아이패드 미니 세로(744px) — 메뉴가 한 줄에 들어가고 넘치지 않는다", JSON.stringify(mini));
  const landscape = await layout(1180, 820);
  ok(landscape.columns === 2, "아이패드 가로(1180px) — 일 화면이 데스크톱처럼 두 단", JSON.stringify(landscape));
  ok(Math.abs(landscape.searchTop - landscape.navTop) < 20 && landscape.toggle === 0, "아이패드 가로 — 머리 줄은 데스크톱처럼 한 줄", JSON.stringify(landscape));
  const old = await layout(1024, 768);
  ok(old.columns === 2 && old.nav === "flex" && old.overflow <= 0, "1024px(옛 아이패드 가로) — 두 단 · 메뉴 보임 · 넘침 없음", JSON.stringify(old));
  // 가정용 TODO 63 덤 — 홈 "우리 집 지금" 숫자 칸: 721px 부터는 다섯 칸이 늘 한 줄(아이패드 세로에서 4 + 1 로 접히던 것)
  for (const [width, height] of [[744, 1133], [820, 1180], [1024, 768], [1180, 820], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1300, locale: "ko-KR" });
    const tab = await ctx.newPage();
    await tab.goto(`${BASE}/#/`);
    await tab.locator("[data-testid=home-now] .home-week-row").waitFor({ timeout: 10000 });
    const row = await tab.locator("[data-testid=home-now] .home-week-row").evaluate((el) => {
      const cells = [...el.children].map((c) => c.getBoundingClientRect());
      return { cells: cells.length, rows: new Set(cells.map((c) => Math.round(c.top))).size, scroll: el.scrollWidth - el.clientWidth,
        widths: [...new Set(cells.map((c) => Math.round(c.width)))] };
    });
    ok(row.cells === 5 && row.rows === 1 && row.scroll <= 0 && row.widths.length === 1, `${width}px — 홈 "우리 집 지금" 다섯 칸이 같은 폭으로 한 줄`, JSON.stringify(row));
    await ctx.close();
  }
  // 넓은 화면에는 붙박이 띠가 없다
  const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const deskPage = await deskCtx.newPage();
  await deskPage.goto(`${BASE}/#/`);
  await deskPage.locator(".app-header").waitFor({ timeout: 10000 });
  ok(await deskPage.locator("[data-testid=top-strip]").evaluate((el) => getComputedStyle(el).display) === "none", "PC — 맨 위 붙박이 띠가 없다");
  await deskCtx.close();
  ok(pageErrors.length === 0, "화면 오류가 없다", pageErrors.slice(0, 3).join(" | "));
} catch (error) {
  fail += 1;
  console.log(`  ✗ 시험이 중간에 멈췄습니다 — ${String(error && error.message || error).split("\n").slice(0, 4).join(" / ")}`);
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n휴대폰 화면 ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
