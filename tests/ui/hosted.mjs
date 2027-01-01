/**
 * 인터넷 서버 모드 화면 시험 (가정용 TODO 41) — `MD_MGMT_HOSTED=1` 로 켠 서버에서
 * 처음 설정(설치 열쇠 → 백업 올리기 → 대표 정하기) · 로그인(이름 직접 입력 · 짧은 비밀번호 새로 정하기) ·
 * 내 비밀번호 · 설정 화면(서버 PC 의 카드가 없고 인터넷 서버 카드가 선다)을 본다.
 *
 * 실행:  node tests/ui/hosted.mjs [사진 폴더]      (약 1분)
 * 다른 화면 시험은 집 PC 판으로만 돈다 — 인터넷 서버 모드(로그인 · 처음 설정 · share.hosted 갈림)를 건드렸으면 이것을 따로 돌린다.
 */
import { pinClock } from "./clock.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium, devices } = (() => { for (const name of ["playwright", "/opt/node22/lib/node_modules/playwright", "/usr/lib/node_modules/playwright"]) { try { return require(name); } catch { /* 다음 */ } } throw new Error("playwright 가 없습니다"); })();
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] || "";
const PORT = Number(process.env.UI_TEST_PORT || 8773);
const KEY = "ui-test-setup-key-0123456789";
if (OUT) await mkdir(OUT, { recursive: true });

const servers = [];
async function startServer(port) {
  const root = await mkdtemp(join(tmpdir(), "hosted-"));
  const vault = join(root, "vault");
  const child = spawn(join(REPO, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
    ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--port", String(port)],
    { cwd: REPO, env: { ...process.env, MD_MGMT_VAULT: vault, MD_MGMT_HOSTED: "1", MD_MGMT_SETUP_KEY: KEY, MD_MGMT_TODAY: "2026-11-09" }, stdio: "ignore" });
  servers.push(child);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { try { const r = await fetch(`${base}/healthz`); if (r.ok) break; } catch { /* 아직 */ } await new Promise((r) => setTimeout(r, 300)); }
  return { base, vault };
}

// 가정용 TODO 58 — 인증 앱 노릇: 화면에 뜬 열쇠로 6자리를 만든다(RFC 6238 · SHA1 · 30초). 서버는 한 번 쓴 칸을 다시 받지 않으므로
// 같은 열쇠로 잇달아 로그인할 때는 다음 칸의 코드를 쓴다(서버는 앞뒤 한 칸까지 받는다 — 그보다 앞서면 그 칸이 올 때까지 기다린다).
const b32 = (text) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = "";
  for (const ch of text.replace(/\s/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
};
const codeAt = (secret, step) => {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", b32(secret)).update(counter).digest(); const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
};
const usedSteps = new Map();
const nowStep = () => Math.floor(Date.now() / 30000);
async function freshCode(secret) {
  const want = Math.max(nowStep(), (usedSteps.get(secret) ?? -1) + 1);
  while (want > nowStep() + 1) await new Promise((r) => setTimeout(r, 1000));
  usedSteps.set(secret, want);
  return codeAt(secret, want);
}

let pass = 0, fail = 0;
const ok = (cond, name, detail = "") => { if (cond) pass += 1; else { fail += 1; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); } };
const shot = async (page, name) => { if (OUT) await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true }); };

const browser = await chromium.launch();
pinClock(browser, "2026-11-09");   // 가정용 TODO 121 — 브라우저의 오늘도 시험 서버와 같은 날로(해가 바뀌면 화면이 다른 해를 골랐다)
try {
  // ── ① 빈 서버에서 처음 설정 ─────────────────────────────────────────────
  const one = await startServer(PORT);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", deviceScaleFactor: OUT ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  // 가정용 TODO 48 — 무엇을 어디서 불러올 수 있나(CSP)에 걸려 막힌 것이 있으면 브라우저가 콘솔에 적는다. 하나도 없어야 한다
  const blocked = [];
  page.on("console", (message) => { if (message.type() === "error" && /Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(message.text())) blocked.push(message.text().slice(0, 200)); });
  await page.goto(one.base + "/");
  await page.getByTestId("setup-key").waitFor();
  ok(await page.getByText("처음 설정부터 합니다").count() === 1, "처음이면 로그인 대신 처음 설정이 선다");
  ok(await page.locator("select").count() === 0, "처음 설정 화면에 이름 목록이 없다");
  await shot(page, "01-설치열쇠");
  await page.getByLabel("설치 열쇠").fill("틀린-열쇠-0123456789");
  await page.getByRole("button", { name: "열기" }).click();
  await page.getByRole("alert").waitFor();
  ok((await page.getByRole("alert").innerText()).includes("설치 열쇠가 맞지 않습니다"), "틀린 설치 열쇠는 까닭을 말한다");
  await page.getByLabel("설치 열쇠").fill(KEY);
  await page.getByRole("button", { name: "열기" }).click();
  await page.getByTestId("setup-leader").waitFor();
  ok(await page.getByTestId("setup-restore").count() === 1, "처음이면 자료 옮기기 단계가 선다");
  ok(await page.getByLabel("대표로 정할 사람").count() === 0, "구성원이 없으면 이름을 적는다");
  const finish = page.getByRole("button", { name: "대표로 정하고 들어가기" });
  await page.getByLabel("대표 이름").fill("아빠");
  await page.getByLabel("대표 비밀번호", { exact: true }).fill("short");
  await page.getByLabel("대표 비밀번호 한 번 더").fill("short");
  ok(await finish.isDisabled(), "짧으면 정하기 단추가 꺼져 있다");
  // 가정용 TODO 45 — 10자 이상 · 대소문자 · 숫자 · 특수문자. 적는 동안 무엇이 빠졌는지 칸 아래에 보인다
  await page.getByLabel("대표 비밀번호", { exact: true }).fill("papa-seoul-77");
  await page.getByLabel("대표 비밀번호 한 번 더").fill("papa-seoul-77");
  const rule = async (key) => page.locator(`[data-testid=setup-leader] [data-rule=${key}]`).getAttribute("data-ok");
  ok(await rule("upper") === "0" && await rule("lower") === "1" && await rule("digit") === "1" && await rule("special") === "1" && await rule("length") === "1",
    "규칙 목록이 빠진 것(대문자)만 아직으로 보인다");
  ok(await finish.isDisabled(), "규칙에 맞지 않으면 정하기 단추가 꺼져 있다");
  await shot(page, "02-대표정하기");
  await page.getByLabel("대표 비밀번호", { exact: true }).fill("Papa-seoul-77");
  await page.getByLabel("대표 비밀번호 한 번 더").fill("Papa-seoul-77");
  await finish.click();
  await page.locator("[data-role-chip]").first().waitFor();
  ok((await page.locator("[data-role-chip]").first().innerText()).includes("대표 · 아빠"), "대표로 로그인된다", await page.locator("[data-role-chip]").first().innerText());
  ok(await page.locator(".share-chip").count() === 0, "공유 주소 칩이 없다");
  // 가정용 TODO 58 — 설치 열쇠로 들어온 대표는 2단계 인증을 아직 켜지 않았다: 위에 한 줄로 알리고 [비밀번호] 창으로 데려간다
  await page.getByTestId("second-notice").waitFor();
  ok((await page.getByTestId("second-notice").innerText()).includes("2단계 인증이 아직 꺼져 있습니다"), "2단계를 켜지 않은 대표에게 위에 알림이 선다");
  await page.getByTestId("second-notice-open").click();
  await page.getByTestId("second-section").waitFor();
  ok((await page.getByTestId("second-state").innerText()) === "꺼짐" && await page.getByTestId("second-turn-on").count() === 1, "[지금 켜기] → [비밀번호] 창의 2단계 인증 칸");
  await page.keyboard.press("Escape");

  // ── ② 설정 — 서버 PC 의 카드가 없고 인터넷 서버 카드가 선다 ──────────────
  await page.goto(one.base + "/#/settings?tab=backup");
  await page.getByTestId("hosted-card").waitFor();
  const backupTab = await page.locator(".settings-grid").innerText();
  ok(!backupTab.includes("이 판으로 업데이트") && !backupTab.includes("PC 를 켜면 함께 켜기"), "업데이트 · 함께 켜기 카드가 없다");
  ok(!backupTab.includes("데이터 위치") && !backupTab.includes("서버 운영은 서버 PC 에서"), "데이터 위치 · 서버 PC 안내가 없다");
  ok(await page.locator("[data-restore-card]").count() === 1, "대표에게 백업에서 되살리기가 선다");
  await page.waitForFunction(() => document.querySelector('[data-testid="hosted-disk"]')?.textContent?.includes("남은 자리"), null, { timeout: 8000 }).catch(() => {});
  ok((await page.getByTestId("hosted-disk").innerText()).includes("남은 자리"), "서버 디스크의 남은 자리가 보인다", await page.getByTestId("hosted-disk").innerText());
  ok((await page.getByTestId("hosted-download").innerText()).includes("아직 내려받은 적이 없습니다"), "서버 밖 백업 현황이 보인다");
  await page.getByTestId("hosted-backup-now").click();
  await page.getByText("백업했습니다").waitFor();
  ok(true, "[지금 서버 안에 백업]이 된다");
  await shot(page, "03-설정-인터넷서버");

  // 가족 더하기 — API 로(화면은 다른 시험이 본다). 일 하나와 일지 하나
  const api = async (method, path, body) => {
    // 브라우저 안에서 부른다 — 로그인 쿠키가 Secure 라, 시험 도구의 요청(http)에는 실리지 않는다(브라우저는 127.0.0.1 을 믿는다)
    return page.evaluate(async ([m, url, data]) => {
      const r = await fetch(url, { method: m, headers: data ? { "content-type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, [method, path, body ?? null]);
  };
  ok((await api("PUT", "/api/people", { people: [{ name: "아빠", role: "admin" }, { name: "엄마", role: "member" }] })).status === 200, "구성원 목록 저장");
  ok((await api("POST", "/api/people/password", { name: "엄마", password: "mom7" })).status === 400, "인터넷 서버에서는 4자 비밀번호를 정하지 못한다");
  ok((await api("POST", "/api/people/password", { name: "엄마", password: "Mom-busan-88" })).status === 200, "규칙에 맞으면 된다");
  const made = await api("POST", "/api/projects", { title: "겨울 김장", owners: ["아빠"], status: "in_progress" });
  await api("POST", `/api/projects/${made.body.id}/entries`, { date: "2026-11-03", title: "배추 주문", body: "## 내용\n\n20포기\n" });

  // 가정용 TODO 48 — 화면을 한 바퀴 돌아도 보안 머리글(CSP)에 걸리는 것이 없다: 홈 · 우리집일 · 일 화면(일지 편집기까지) · 로드맵 · 정리 · 정리이력 · 찾기 · 도움말 · 설정 탭들
  const policy = await page.evaluate(async () => (await fetch("/")).headers.get("content-security-policy") || "");
  ok(policy.includes("script-src 'self'") && !policy.includes("unsafe-eval") && policy.includes("object-src 'none'"), "화면에 보안 머리글(CSP)이 붙는다", policy.slice(0, 120));
  for (const hash of ["#/", "#/?tab=status", "#/projects", `#/projects/${made.body.id}`, "#/roadmap", "#/reports", "#/history", "#/search?q=김장", "#/help",
    "#/settings", "#/settings?tab=class", "#/settings?tab=report", "#/settings?tab=forms", "#/settings?tab=backup", "#/settings?tab=check"]) {
    await page.goto(one.base + "/" + hash);
    await page.waitForTimeout(900);
  }
  await page.goto(one.base + `/#/projects/${made.body.id}`);
  await page.getByRole("button", { name: "기록 추가" }).click();
  await page.locator(".entry-editor").first().waitFor();
  await page.locator(".entry-editor textarea").first().fill("그림 ![x](https://example.invalid/a.png) 과 **굵게**");
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "내보내기" }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  ok(blocked.length === 0, "화면을 한 바퀴 돌아도 보안 머리글에 걸리는 것이 없다", blocked.slice(0, 3).join(" | "));
  ok(errors.length === 0, "한 바퀴 도는 동안 화면 오류가 없다", errors.join(" | "));
  // 머리글이 실제로 막는지 — 화면 안에 끼워 넣은 스크립트는 돌지 않는다(글 그리기의 HTML 막이 뚫렸을 때의 둘째 막)
  const ran = await page.evaluate(() => {
    const tag = document.createElement("script"); tag.textContent = "window.__sneaked = 1"; document.body.appendChild(tag);
    const img = document.createElement("img"); img.setAttribute("onerror", "window.__sneaked = 2"); img.src = "data:image/png;base64,xx"; document.body.appendChild(img);
    return new Promise((resolve) => setTimeout(() => resolve(window.__sneaked ?? 0), 400));
  });
  ok(ran === 0 && blocked.length >= 1, "끼워 넣은 스크립트 · 속성 스크립트는 돌지 않는다", `${ran} / 막힌 것 ${blocked.length}`);
  // 쓰던 글은 버린다 — 화면을 옮길 때 "저장하지 않은 글" 확인 창이 뜨면 받아 준다(먼저 걸어 두어야 한다: 안 받으면 옮기지 않고 그 화면에 남는다)
  const leave = (dialog) => { dialog.accept().catch(() => undefined); };
  page.on("dialog", leave);
  await page.goto(one.base + "/#/");
  await page.locator(".home-tabs").waitFor();
  page.off("dialog", leave);
  // 최근 로그인 — 대표만 보는 카드. 처음 설정(설치 열쇠)이 맨 먼저 적혀 있다
  await page.goto(one.base + "/#/settings?tab=backup");
  await page.getByTestId("logins-list").waitFor();
  const loginRows = await page.locator("[data-testid=logins-list] > li").allInnerTexts();
  ok(loginRows.some((row) => row.includes("설치 열쇠로 들어옴")), "최근 로그인 카드에 설치 열쇠로 들어온 것이 보인다", loginRows.join(" / ").slice(0, 160));
  await shot(page, "03b-최근로그인");

  await page.goto(one.base + "/#/settings?tab=people");
  await page.locator(".person-cards, .people-main").first().waitFor();
  const peopleText = await page.locator(".settings-grid").first().innerText();
  ok(!peopleText.includes("서버 PC"), "가족 구성원 카드에 서버 PC 이야기가 없다", peopleText.match(/.{0,20}서버 PC.{0,20}/)?.[0] ?? "");

  // ── ③ 내 비밀번호 ───────────────────────────────────────────────────────
  await page.getByTestId("my-password-open").click();
  await page.getByTestId("my-password").waitFor();
  await page.getByLabel("지금 비밀번호").fill("Papa-seoul-77");
  await page.getByLabel("새 비밀번호", { exact: true }).fill("Papa-seoul-99");
  await page.getByLabel("새 비밀번호 한 번 더").fill("Papa-seoul-99");
  await shot(page, "04-내비밀번호");
  await page.getByRole("button", { name: "비밀번호 바꾸기" }).click();
  await page.getByTestId("my-password-done").waitFor();
  ok(true, "본인이 비밀번호를 바꾼다");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("[data-role-chip]").first().waitFor();
  ok((await page.locator("[data-role-chip]").first().innerText()).includes("아빠"), "바꾼 기기는 로그인이 이어진다");

  // 옮길 백업을 받아 둔다(④에서 다른 빈 서버에 올린다)
  const zip = Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch("/api/backup")).arrayBuffer()))));
  ok(zip.length > 200 && zip[0] === 0x50 && zip[1] === 0x4b, "전체 백업을 내려받는다");
  await page.goto(one.base + "/#/settings?tab=backup");
  await page.getByTestId("hosted-download").waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="hosted-download"]')?.textContent?.includes("마지막으로 내려받은 날"));
  ok(true, "내려받은 날이 적힌다");

  // ── ④ 로그아웃 → 로그인 화면 ────────────────────────────────────────────
  // 가정용 TODO 44 — 설정 화면에서 로그아웃한다. 주소가 홈으로 돌아가, 다음 사람이 앞사람이 보던 화면에서 시작하지 않는다
  await page.goto(one.base + "/#/settings?tab=backup");
  await page.getByTestId("hosted-card").waitFor();
  await page.getByTestId("logout").click();
  await page.getByTestId("login-name").waitFor();
  ok(!page.url().includes("settings"), "로그아웃하면 주소가 홈으로 돌아간다", page.url());
  // 가정용 TODO 48 — 로그인 전에는 일 폴더의 파일 길(/files/…)도 닫혀 있다(있는 폴더인지도 알려 주지 않는다)
  const closedFile = await page.evaluate(async (path) => (await fetch(path)).status, `/files/${encodeURIComponent(made.dir_name ?? "2026-001-겨울-김장")}/index.md`);
  ok(closedFile === 401, "로그인 전에는 일 폴더의 파일을 읽지 못한다", String(closedFile));
  ok(await page.locator("select").count() === 0, "로그인 화면에 이름 목록이 없다(직접 적는다)");
  ok(!(await page.locator("body").innerText()).includes("엄마"), "로그인 화면에 가족 이름이 보이지 않는다");
  await shot(page, "05-로그인");
  // 가정용 TODO 42 — 이름을 직접 적는 화면이라 무엇을 적는지 한 줄로 알려 주고, 띄어쓰기만 다른 이름은 같은 사람으로 받는다
  ok((await page.getByTestId("login-name-hint").innerText()).includes("가족 구성원에 적힌 이름"), "이름 칸 아래에 무엇을 적는지 안내가 있다");
  await page.getByTestId("login-name").fill("엄 마");
  await page.getByLabel("비밀번호", { exact: true }).fill("틀린비밀번호");
  await page.getByRole("button", { name: "로그인" }).click();
  await page.getByRole("alert").waitFor();
  ok((await page.getByRole("alert").innerText()).includes("맞지 않습니다"), "틀린 비밀번호");
  await page.getByLabel("비밀번호", { exact: true }).fill("Mom-busan-88");
  await page.getByRole("button", { name: "로그인" }).click();
  await page.locator("[data-role-chip]").first().waitFor();
  ok((await page.locator("[data-role-chip]").first().innerText()).includes("구성원 · 엄마"), "구성원으로 로그인(띄어 적은 이름도 같은 사람)");
  // 가정용 TODO 43 — 홈 [현황]: 우리 집 지금(숫자 한 줄) · 내 차례 | 우리 가족 소식
  await page.locator("[data-my-work] [data-testid=my-turn-title]").waitFor();   // 주소를 따로 열지 않아도 홈이다(가정용 TODO 44)
  ok(!page.url().includes("settings") && await page.locator(".home-tabs").count() === 1, "다른 사람이 로그인하면 홈에서 시작한다", page.url());
  ok(await page.locator("[data-testid=home-now] .home-stat").count() === 5, "우리 집 지금에 숫자 다섯 칸", String(await page.locator("[data-testid=home-now] .home-stat").count()));
  ok((await page.locator("[data-my-work] [data-testid=my-turn-title]").innerText()).includes("내 차례"), "내 차례 묶음이 선다", await page.locator("[data-my-work] [data-testid=my-turn-title]").innerText());
  ok((await page.locator("[data-testid=family-card]").innerText()).includes("우리 가족 소식"), "우리 가족 소식 카드가 선다");
  // 가정용 TODO 108 — 살펴볼 것 한 카드(위에 내 차례 · 아래에 가족이 함께 볼 것)가 왼쪽 넓은 칸, 우리 가족 소식이 오른쪽 좁은 칸
  { const cols = await page.evaluate(() => { const care = document.querySelector("[data-testid=care-card]"); const mine = care?.querySelector("[data-my-work]"); const fam = document.querySelector("[data-testid=family-card]");
      const check = care?.querySelector("[data-testid=check-card]"); const a = care?.getBoundingClientRect(), b = fam?.getBoundingClientRect();
      return { mine: Boolean(mine), famOutside: Boolean(fam) && !care?.contains(fam), famRight: Boolean(a && b && b.left > a.right - 1), careWider: Boolean(a && b && a.width > b.width * 1.4),
        checkBelow: check && mine ? check.getBoundingClientRect().top > mine.getBoundingClientRect().bottom - 1 : null,
        cut: /내 차례에 올린/.test(document.querySelector(".home-panel")?.innerText ?? "") }; });
    ok(cols.mine && cols.famOutside && cols.famRight && cols.careWider && cols.checkBelow !== false && !cols.cut, "넓은 홈 — 왼쪽 넓은 칸에 살펴볼 것(내 차례 → 가족이 함께 볼 것), 오른쪽에 우리 가족 소식", JSON.stringify(cols)); }
  ok((await page.locator(".home-tabs").innerText()).includes("현황") && (await page.locator(".home-tabs").innerText()).includes("한 해 통계"), "탭은 현황 · 한 해 통계");
  await shot(page, "05b-홈-현황");
  await page.goto(one.base + "/#/projects");   // 홈은 "내 일"만 보인다 — 엄마가 담당이 아닌 일은 우리집일에서
  await page.getByText("겨울 김장").first().waitFor();
  ok(true, "구성원에게 일이 보인다");
  // 가정용 TODO 81 — 남이 담당인 일을 열 때 쓰기 단추([정보 수정] 등)가 **한 번도** 그려지지 않는다(보였다 사라지는 깜빡임이 없다).
  // 매 프레임(그리는 순간)마다 [정보 수정] 이 보이는지 센다 — 고치기 전에는 열 때마다 한 프레임 보였다(MutationObserver 로는 못 잡는다)
  { await page.evaluate(() => {
      window.__shown81 = 0;
      const tick = () => {
        const edit = [...document.querySelectorAll(".detail-actions button")].find((b) => b.textContent.trim() === "정보 수정");
        if (edit && getComputedStyle(edit).display !== "none") window.__shown81 += 1;
        if (!window.__stop81) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.getByText("겨울 김장").first().click();
    await page.locator(".detail-actions").waitFor({ timeout: 8000 });
    await page.waitForTimeout(700);
    const shown = await page.evaluate(() => { window.__stop81 = true; return window.__shown81; });
    ok(shown === 0, "남이 담당인 일을 열 때 [정보 수정] 이 한 프레임도 보이지 않는다(깜빡임 없음)", `보인 프레임 ${shown}`);
    ok(await page.getByTestId("status-request").count() === 0, "남이 담당인 일에는 [상태 요청] 이 없다");
    await page.goto(one.base + "/#/projects"); await page.getByText("겨울 김장").first().waitFor(); }
  // 가정용 TODO 80 — 구성원은 맡은 일의 완료 · 보류를 [상태 요청]으로 대표에게(직접 바꾸지 않는다)
  { const made = await page.evaluate(async () => (await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "엄마가 맡은 장보기", status: "in_progress" }) })).json());
    const direct = await page.evaluate(async (id) => (await fetch(`/api/projects/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "done" }) })).status, made.id);
    ok(direct === 403, "구성원은 맡은 일이라도 완료로 직접 바꾸지 못한다(서버)", String(direct));
    await page.goto(`${one.base}/#/projects/${encodeURIComponent(made.id)}`);
    const req = page.getByTestId("status-request");
    await req.waitFor({ timeout: 8000 });
    const row = await page.locator(".detail-actions").evaluate((el) => [...el.querySelectorAll(":scope > button, :scope > .pop-menu > button, :scope > .export-menu > button, :scope > * > button")]
      .filter((b) => b.offsetParent).map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().top)]));
    ok(row.some(([t]) => t === "상태 요청") && new Set(row.map((r) => r[1])).size === 1, "일 머리 단추가 한 줄 — [상태 요청] 하나(완료 · 보류 둘을 늘어놓지 않는다)", JSON.stringify(row));
    await req.click();
    ok(await page.getByTestId("request-done").isVisible() && await page.getByTestId("request-on_hold").isVisible(), "[상태 요청] 안에 완료 요청 · 보류 요청");
    page.once("dialog", (dialog) => dialog.accept("다 샀어요"));
    await page.getByTestId("request-done").click();
    await page.getByTestId("request-pending-tag").waitFor({ timeout: 8000 });
    ok((await page.getByTestId("request-pending-tag").innerText()).includes("완료 요청 중"), "요청하면 상태 옆에 '완료 요청 중'");
    await page.getByRole("button", { name: "정보 수정" }).click();
    const opts = await page.locator(".detail-actions ~ * select, form select").first().evaluate((sel) => [...sel.options].map((o) => [o.value, o.disabled]));
    ok(opts.filter(([v]) => ["done", "on_hold", "dropped"].includes(v)).every(([, d]) => d) && opts.some(([v, d]) => v === "in_progress" && !d),
      "[정보 수정]의 상태 칸 — 완료 · 보류 · 중단은 고를 수 없다", JSON.stringify(opts));
    ok(await page.getByTestId("family-status-hint").isVisible(), "상태 칸 아래에 [상태 요청] 안내");
    await shot(page, "05c-구성원-상태요청");
    await page.getByRole("button", { name: "닫기" }).first().click(); }
  // 설치 열쇠로 가는 길
  await page.getByTestId("logout").click();
  await page.getByTestId("login-to-setup").click();
  await page.getByTestId("setup-key").waitFor();
  ok(await page.getByText("대표를 다시 정합니다").count() === 1, "대표가 비밀번호를 잃었을 때의 길이 있다");
  await page.getByRole("button", { name: "로그인으로 돌아가기" }).click();
  await page.getByTestId("login-name").waitFor();
  ok(true, "로그인으로 돌아온다");
  ok(await page.getByTestId("login-name").inputValue() === "엄마", "지난번에 들어온 이름(목록의 이름)을 미리 적어 둔다", await page.getByTestId("login-name").inputValue());
  ok(errors.length === 0, "화면 오류가 없다", errors.join(" | "));
  await context.close();

  // ── ⑤ 빈 서버로 옮기기 — 설치 열쇠 → 백업 올리기 → 대표 정하기 ──────────
  const two = await startServer(PORT + 1);
  const move = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", deviceScaleFactor: OUT ? 2 : 1 });
  const mp = await move.newPage();
  const errors2 = [];
  mp.on("pageerror", (error) => errors2.push(String(error)));
  mp.on("dialog", (dialog) => void dialog.accept());
  await mp.goto(two.base + "/");
  await mp.getByLabel("설치 열쇠").fill(KEY);
  await mp.getByRole("button", { name: "열기" }).click();
  await mp.getByTestId("setup-restore").waitFor();
  await mp.getByLabel("되살릴 백업 파일").setInputFiles({ name: "느린가족-전체백업.zip", mimeType: "application/zip", buffer: zip });
  await mp.locator("[data-restore-report]").waitFor();
  ok((await mp.locator("[data-restore-report]").innerText()).includes("일 1건"), "올린 백업을 살펴본다", await mp.locator("[data-restore-report]").innerText());
  await shot(mp, "06-백업올리기");
  await mp.getByRole("button", { name: "되살리기", exact: true }).click();
  await mp.locator("[data-restore-done]").waitFor({ timeout: 60000 });
  ok(true, "설치 열쇠로 백업을 되살린다");
  const picker = mp.getByLabel("대표로 정할 사람");
  await picker.waitFor();
  const options = await picker.locator("option").allInnerTexts();
  ok(options.some((text) => text.startsWith("아빠")) && options.some((text) => text.startsWith("엄마")), "옮겨 온 구성원이 대표 후보로 선다", options.join(" / "));
  ok(await picker.inputValue() === "아빠", "대표가 한 사람이면 미리 골라 둔다", await picker.inputValue());
  await shot(mp, "07-옮긴뒤-대표정하기");
  await mp.getByLabel("대표 비밀번호", { exact: true }).fill("Papa-moved-2026");
  await mp.getByLabel("대표 비밀번호 한 번 더").fill("Papa-moved-2026");
  await mp.getByRole("button", { name: "대표로 정하고 들어가기" }).click();
  await mp.locator("[data-role-chip]").first().waitFor();
  // 가정용 TODO 43 — 홈의 내 차례는 손댈 것만 세운다. 맡은 일 전체는 "내 진행 중인 일 N건 ▾"에 접혀 있다
  await mp.getByTestId("my-projects-toggle").click();
  await mp.getByTestId("my-projects").getByText("겨울 김장").first().waitFor();
  ok(true, "옮긴 자료가 보이고 대표로 들어온다");
  await mp.goto(two.base + "/#/settings?tab=check");
  await mp.getByTestId("build-line").waitFor();
  ok((await mp.getByTestId("build-line").innerText()).includes("느린가족-"), "지금 판 이름이 보인다", await mp.getByTestId("build-line").innerText());

  // 집 PC 판에서 정한 짧은 비밀번호(4자) — 맞아도 새로 정해야 들어온다
  const authPath = join(two.vault, ".auth.json");
  const auth = JSON.parse(await readFile(authPath, "utf8"));
  const salt = randomBytes(16).toString("hex");
  auth.users["엄마"] = { hash: `pbkdf2_sha256$200000$${salt}$${pbkdf2Sync("mom7", Buffer.from(salt, "hex"), 200000, 32, "sha256").toString("hex")}`, stamp: "old" };
  await writeFile(authPath, JSON.stringify(auth), "utf8");
  await mp.getByTestId("logout").click();
  await mp.getByTestId("login-name").fill("엄마");
  await mp.getByLabel("비밀번호", { exact: true }).fill("mom7");
  await mp.getByRole("button", { name: "로그인" }).click();
  await mp.getByTestId("login-change").waitFor();
  ok((await mp.getByTestId("login-change").innerText()).includes("새로 정해야"), "규칙에 맞지 않는 비밀번호는 새로 정하게 한다");
  await shot(mp, "08-짧은비밀번호");
  await mp.getByLabel("새 비밀번호", { exact: true }).fill("Mom-moved-2026");
  await mp.getByLabel("새 비밀번호 한 번 더").fill("Mom-moved-2026");
  await mp.getByRole("button", { name: "새 비밀번호로 들어가기" }).click();
  await mp.locator("[data-role-chip]").first().waitFor();
  ok((await mp.locator("[data-role-chip]").first().innerText()).includes("엄마"), "새 비밀번호로 들어온다");
  ok(errors2.length === 0, "화면 오류가 없다(옮기기)", errors2.join(" | "));
  await move.close();

  // ── ⑥ 휴대폰 — 로그인 · 처음 설정 화면이 옆으로 밀리지 않고 입력 글자가 16px 이상 ──
  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "ko-KR" });
  const pp = await phone.newPage();
  const audit = () => {
    const width = document.documentElement.clientWidth;
    const small = [...document.querySelectorAll("input, select, textarea")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).length;
    return { overflow: document.documentElement.scrollWidth - width, small };
  };
  await pp.goto(two.base + "/");
  await pp.getByTestId("login-name").waitFor();
  let seen = await pp.evaluate(audit);
  ok(seen.overflow <= 1 && seen.small === 0, "휴대폰 로그인 화면", JSON.stringify(seen));
  await shot(pp, "09-휴대폰-로그인");
  await pp.getByTestId("login-to-setup").click();
  await pp.getByLabel("설치 열쇠").fill(KEY);
  await pp.getByRole("button", { name: "열기" }).click();
  await pp.getByTestId("setup-leader").waitFor();
  seen = await pp.evaluate(audit);
  ok(seen.overflow <= 1 && seen.small === 0, "휴대폰 대표 정하기 화면", JSON.stringify(seen));
  ok(await pp.getByTestId("setup-restore").count() === 0, "대표가 이미 있으면 자료 옮기기 단계는 서지 않는다");
  await shot(pp, "10-휴대폰-대표다시정하기");
  await pp.getByRole("button", { name: "취소" }).click();
  await pp.getByTestId("login-name").waitFor();
  ok(true, "그만두면 로그인으로 돌아온다");
  // 로그인한 휴대폰 — 더보기에 내 비밀번호
  await pp.getByTestId("login-name").fill("아빠");
  await pp.getByLabel("비밀번호", { exact: true }).fill("Papa-moved-2026");
  await pp.getByRole("button", { name: "로그인" }).click();
  // 가정용 TODO 58 — 대표는 비밀번호가 맞아도 그대로 들어오지 못한다: 그 자리에서 2단계 인증을 켠다
  await pp.getByTestId("login-second-setup").waitFor();
  ok(await pp.getByTestId("tab-more").count() === 0 && await pp.evaluate(async () => (await (await fetch("/api/me")).json()).role) === "guest", "대표 — 비밀번호만으로는 아직 로그인된 것이 아니다");
  seen = await pp.evaluate(audit);
  ok(seen.overflow <= 1 && seen.small === 0, "휴대폰 2단계 인증 켜기 화면", JSON.stringify(seen));
  ok(await pp.getByTestId("second-qr").count() === 1 && (await pp.getByTestId("second-open-app").getAttribute("href")).startsWith("otpauth://totp/"), "켜기 — QR 과 [인증 앱에서 열기](otpauth 주소)가 있다");
  const papaSecret = (await pp.getByTestId("second-secret").innerText()).replace(/\s/g, "");
  ok(/^[A-Z2-7]{32}$/.test(papaSecret), "켜기 — 직접 입력할 열쇠(32자)가 보인다", papaSecret.length + "자");
  ok(await pp.getByRole("button", { name: "켜고 들어가기" }).isDisabled(), "켜기 — 6자리를 넣기 전에는 단추가 꺼져 있다");
  // 가정용 TODO 60 — 인증 앱에 다녀오면 아이폰은 화면을 새로 연다: 새로 열려도 켜던 화면 · 같은 열쇠 그대로
  await pp.reload();
  await pp.getByTestId("login-second-setup").waitFor();
  ok((await pp.getByTestId("second-secret").innerText()).replace(/\s/g, "") === papaSecret, "화면이 새로 열려도 켜던 화면에서 잇는다(열쇠가 바뀌지 않는다)");
  await shot(pp, "10b-휴대폰-2단계-켜기");
  await pp.getByTestId("second-code").fill("000000");
  await pp.getByRole("button", { name: "켜고 들어가기" }).click();
  await pp.getByRole("alert").waitFor();
  ok((await pp.getByRole("alert").innerText()).includes("코드가 맞지 않습니다"), "켜기 — 틀린 6자리는 까닭을 말한다");
  await pp.getByTestId("second-code").fill(await freshCode(papaSecret));
  await pp.getByRole("button", { name: "켜고 들어가기" }).click();
  await pp.getByTestId("login-recovery").waitFor();
  const papaCodes = await pp.locator(".second-recovery-list code").allInnerTexts();
  ok(papaCodes.length === 8 && papaCodes.every((code) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(code)) && new Set(papaCodes).size === 8, "켠 뒤 — 복구 코드 여덟 개를 한 번 보여 준다", papaCodes.join(" "));
  ok(await pp.getByTestId("tab-more").count() === 0, "복구 코드를 적어 두었다고 누르기 전에는 넘어가지 않는다");
  seen = await pp.evaluate(audit);
  ok(seen.overflow <= 1, "휴대폰 복구 코드 화면", JSON.stringify(seen));
  await shot(pp, "10c-휴대폰-복구코드");
  // 가정용 TODO 60 — 복구 코드를 적어 두기 전에 화면이 새로 열려도(이미 로그인됐다) 다시 보여 준다 · 적어 두었다고 하면 다시 뜨지 않는다
  await pp.reload();
  await pp.getByTestId("recovery-again").waitFor();
  ok(JSON.stringify(await pp.locator("[data-testid=recovery-again] .second-recovery-list code").allInnerTexts()) === JSON.stringify(papaCodes), "화면이 새로 열려도 복구 코드를 다시 보여 준다");
  await pp.getByTestId("second-recovery-done").click();
  await pp.getByTestId("tab-more").waitFor();
  await pp.reload();
  await pp.getByTestId("tab-more").waitFor();
  ok(await pp.getByTestId("recovery-again").count() === 0, "적어 두었다고 한 뒤에는 복구 코드가 다시 뜨지 않는다");
  await pp.getByTestId("tab-more").click();
  await pp.getByTestId("more-password").click();
  await pp.getByTestId("my-password").waitFor();
  seen = await pp.evaluate(audit);
  ok(seen.overflow <= 1 && seen.small === 0, "휴대폰 내 비밀번호 창", JSON.stringify(seen));
  await shot(pp, "11-휴대폰-내비밀번호");
  // 가정용 TODO 61 — [닫기]는 창 가운데가 아니라 맨 위(✕)와 맨 아래에
  const closeSpots = await pp.evaluate(() => {
    const box = document.querySelector("[data-testid=my-password]");
    const top = (sel) => Math.round(box.querySelector(sel)?.getBoundingClientRect().top ?? -1);
    const bottoms = [...box.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height > 0).map((b) => Math.round(b.getBoundingClientRect().bottom));
    return { x: top("[data-testid=my-password-x]"), title: top("h2"), close: Math.round(box.querySelector("[data-testid=my-password-close]").getBoundingClientRect().bottom),
      lowest: Math.max(...bottoms), inForm: box.querySelectorAll("form.my-password button.ghost:not(.danger)").length, change: top("form.my-password button[type=submit]") };
  });
  ok(Math.abs(closeSpots.x - closeSpots.title) < 30 && closeSpots.close === closeSpots.lowest && closeSpots.inForm === 0 && closeSpots.close > closeSpots.change,
    "내 비밀번호 창 — ✕ 는 제목 줄에, [닫기]는 맨 아래에(가운데에는 없다)", JSON.stringify(closeSpots));
  ok((await pp.getByTestId("second-required-note").innerText()).includes("필수"), "대표에게 [끄기]가 없는 까닭을 한 줄로 알린다");
  await pp.getByTestId("my-password-close").scrollIntoViewIfNeeded();
  await shot(pp, "11b-휴대폰-내비밀번호-아래");
  await pp.getByTestId("my-password-close").click();
  ok(await pp.getByTestId("my-password").count() === 0, "맨 아래 [닫기]로 닫힌다");
  await pp.getByTestId("tab-more").click();
  await pp.getByTestId("more-password").click();
  await pp.getByTestId("my-password").waitFor();
  await pp.getByTestId("my-password-x").click();
  ok(await pp.getByTestId("my-password").count() === 0, "맨 위 ✕ 로도 닫힌다");
  await pp.getByTestId("tab-more").click();
  await pp.getByTestId("more-password").click();
  await pp.getByTestId("my-password").waitFor();
  // 가정용 TODO 58 — [비밀번호] 창의 2단계 인증 칸: 대표는 켜짐 · 끄기 단추가 없다
  await pp.getByTestId("second-section").waitFor();
  ok((await pp.getByTestId("second-state").innerText()) === "켜짐" && (await pp.getByTestId("second-facts").innerText()).includes("8개"), "내 비밀번호 창 — 2단계 인증이 켜짐 · 남은 복구 코드 8개", await pp.getByTestId("second-section").innerText());
  ok(await pp.getByTestId("second-turn-off").count() === 0 && await pp.getByTestId("second-again").count() === 1, "대표에게는 [끄기]가 없고 [다시 등록]이 있다");
  ok((await pp.getByTestId("second-facts").innerText()).includes("1대"), "이 휴대폰을 기억해 두었다(30일 동안 묻지 않기)");
  // 가정용 TODO 49 — 보기만 자격으로 들어온 휴대폰: 위 안내 띠의 굵은 글자가 한 글자씩 세로로 꺾이지 않는다 · 날짜 칸의 높이가 다른 칸과 같다
  await pp.keyboard.press("Escape");
  const viewerMade = await pp.evaluate(async () => {
    const people = (await (await fetch("/api/people")).json()).people.map((p) => ({ name: p.name, role: p.role }));
    const put = await fetch("/api/people", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ people: [...people, { name: "할머니", role: "viewer" }] }) });
    const pw = await fetch("/api/people/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "할머니", password: "Gm-daegu-99!" }) });
    await fetch("/api/auth/logout", { method: "POST" });
    return [put.status, pw.status];
  });
  ok(viewerMade[0] === 200 && viewerMade[1] === 200, "보기만 자격의 가족을 더한다", JSON.stringify(viewerMade));
  await pp.goto(two.base + "/");
  await pp.getByTestId("login-name").fill("할머니");
  await pp.getByLabel("비밀번호", { exact: true }).fill("Gm-daegu-99!");
  await pp.getByRole("button", { name: "로그인" }).click();
  await pp.locator(".readonly-band").waitFor();
  const band = await pp.locator(".readonly-band").evaluate((el) => ({
    bold: [...el.querySelectorAll("b")].map((b) => Math.round(b.getBoundingClientRect().height)),
    line: parseFloat(getComputedStyle(el).lineHeight) || 24, height: Math.round(el.getBoundingClientRect().height), text: el.innerText.replace(/\s+/g, " "),
  }));
  ok(band.bold.every((h) => h <= band.line * 1.3) && band.height <= 110 && band.text.includes("보기만으로 들어왔습니다"), "보기만 안내 띠 — 굵은 글자가 세로로 꺾이지 않는다", JSON.stringify(band));
  await shot(pp, "14-휴대폰-보기만-띠");
  // 가정용 TODO 61 — 보기만 자격도 **자기 계정의 일**은 한다: [비밀번호] 창의 단추가 숨지 않는다(보기만 화면은 자료를 고치는 단추를 숨긴다 — 그 규칙에 함께 숨었다)
  await pp.getByTestId("tab-more").click();
  await pp.getByTestId("more-password").click();
  await pp.getByTestId("my-password").waitFor();
  await pp.getByTestId("second-section").waitFor();
  const own = await pp.evaluate(() => {
    const box = document.querySelector("[data-testid=my-password]");
    const shown = (el) => Boolean(el) && el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== "none";
    const back = box.closest(".modal-backdrop");
    return { change: shown(box.querySelector("form.my-password button[type=submit]")), logoutAll: shown(box.querySelector("[data-testid=logout-all]")),
      turnOn: shown(box.querySelector("[data-testid=second-turn-on]")), close: shown(box.querySelector("[data-testid=my-password-close]")),
      fills: Math.round(box.getBoundingClientRect().height) === Math.round(back.getBoundingClientRect().height) && Math.round(back.getBoundingClientRect().height) === window.innerHeight,
      backdrop: getComputedStyle(back).backgroundColor, surface: getComputedStyle(box).backgroundColor };
  });
  ok(own.change && own.logoutAll && own.turnOn && own.close, "보기만 자격의 [비밀번호] 창 — 비밀번호 바꾸기 · 모든 기기에서 로그아웃 · 2단계 인증 켜기가 보인다", JSON.stringify(own));
  ok(own.fills && own.backdrop === own.surface, "휴대폰의 창은 화면을 끝까지 채우고 뒤 화면이 비치지 않는다(바탕이 불투명)", JSON.stringify(own));
  await shot(pp, "14b-휴대폰-보기만-내비밀번호");
  // 보기만 자격이 실제로 2단계 인증을 켠다 — 비밀번호 → 열쇠 → 6자리 → 복구 코드
  await pp.getByTestId("second-turn-on").click();
  await pp.getByTestId("second-password").fill("Gm-daegu-99!");
  ok(await pp.getByRole("button", { name: "다음" }).isVisible(), "보기만 — 2단계 인증의 [다음] 단추가 보인다");
  await pp.getByRole("button", { name: "다음" }).click();
  await pp.getByTestId("second-setup").waitFor();
  const gmSecret = (await pp.getByTestId("second-secret").innerText()).replace(/\s/g, "");
  await pp.getByTestId("second-code").fill(await freshCode(gmSecret));
  await pp.getByRole("button", { name: "켜기", exact: true }).click();
  await pp.getByTestId("second-recovery").waitFor();
  ok(await pp.getByTestId("second-recovery-done").isVisible(), "보기만 — 복구 코드의 [적어 두었습니다]가 보인다");
  await pp.getByTestId("second-recovery-done").click();
  ok((await pp.getByTestId("second-state").innerText()) === "켜짐" && await pp.getByTestId("second-turn-off").isVisible(), "보기만 자격이 2단계 인증을 켰다 — [끄기]도 보인다");
  await pp.getByTestId("my-password-close").click();
  // 가정용 TODO 70 — 보기만도 👍(봤어요)는 누른다(글 · 메모 · 수정 단추는 여전히 없다)
  const liked = await pp.evaluate(async () => {
    for (const p of await (await fetch("/api/projects")).json()) {
      const list = await (await fetch(`/api/projects/${p.id}/entries`)).json();
      if (list.length) return { pid: p.id, title: list[0].title };
    }
    return null;
  });
  ok(Boolean(liked), "보기만 👍 시험에 쓸 일지가 있다");
  if (liked) {
    await pp.goto(`${two.base}/#/projects/${liked.pid}`);
    const entryItem = pp.locator("li.entry", { hasText: liked.title }).first();
    await entryItem.waitFor({ timeout: 10000 });
    const likeButton = entryItem.locator("[data-testid=entry-like] button.like-button");
    ok(await likeButton.isVisible() && await entryItem.locator("[data-testid=entry-memo]").count() === 0, "보기만 — 일지에 [👍] 는 보이고 [메모] 는 없다");
    await likeButton.click();
    await pp.waitForTimeout(900);
    ok(await likeButton.getAttribute("aria-pressed") === "true", "보기만 — [👍] 를 누르면 내 👍 로 남는다", await likeButton.getAttribute("aria-pressed"));
  }
  await pp.goto(two.base + "/#/history");
  await pp.locator(".history-filters input[type=date]").first().waitFor();
  const dateBox = await pp.evaluate(() => {
    const date = document.querySelector(".history-filters input[type=date]"); const text = document.querySelector(".history-filters input[type=search]");
    const style = getComputedStyle(date);
    return { date: Math.round(date.getBoundingClientRect().height), text: Math.round(text.getBoundingClientRect().height), line: parseFloat(style.lineHeight), align: style.textAlign };
  });
  ok(Math.abs(dateBox.date - dateBox.text) <= 2 && Math.abs(dateBox.line - (dateBox.date - 2)) <= 2 && dateBox.align === "center", "날짜 칸 — 다른 칸과 같은 높이 · 글자는 세로 가운데 · 거르기 줄(조작 줄)이라 가로도 가운데(가정용 TODO 106)", JSON.stringify(dateBox));
  await shot(pp, "15-휴대폰-정리이력-날짜");
  await phone.close();

  // ── ⑥-2 2단계 인증 — 코드로 들어가기 · 복구 코드 · 구성원이 스스로 켜기 · 대표가 꺼 주기 (가정용 TODO 58) ──────────
  const second = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", deviceScaleFactor: OUT ? 2 : 1 });
  const lp = await second.newPage();
  lp.on("dialog", (dialog) => void dialog.accept());
  await lp.goto(two.base + "/");
  await lp.getByTestId("login-name").fill("아빠");
  await lp.getByLabel("비밀번호", { exact: true }).fill("Papa-moved-2026");
  await lp.getByRole("button", { name: "로그인" }).click();
  await lp.getByTestId("login-second").waitFor();
  ok(await lp.getByTestId("second-qr").count() === 0 && await lp.getByTestId("second-secret").count() === 0, "다른 기기의 로그인 — 6자리만 묻는다(열쇠 · QR 은 다시 보이지 않는다)");
  await shot(lp, "16-2단계-코드");
  // 가정용 TODO 60 — 6자리를 보러 인증 앱에 다녀오면 화면이 새로 열린다: 이름 · 비밀번호부터가 아니라 이 화면에서 잇는다
  await lp.reload();
  await lp.getByTestId("login-second").waitFor();
  ok(await lp.getByTestId("login-name").count() === 0 && (await lp.getByTestId("login-second").innerText()).includes("아빠"), "화면이 새로 열려도 6자리 넣는 화면에서 잇는다");
  await lp.getByTestId("second-back").click();
  await lp.getByTestId("login-name").waitFor();
  await lp.reload();
  await lp.getByTestId("login-name").waitFor();
  ok(await lp.getByTestId("login-second").count() === 0, "[처음으로]를 누르면 적어 둔 걸음을 버린다(새로 열어도 로그인 화면)");
  await lp.getByTestId("login-name").fill("아빠");
  await lp.getByLabel("비밀번호", { exact: true }).fill("Papa-moved-2026");
  await lp.getByRole("button", { name: "로그인" }).click();
  await lp.getByTestId("login-second").waitFor();
  // 가정용 TODO 64 — "30일 동안 묻지 않기" 줄: 네모는 제 크기, 글은 한 줄로 네모 오른쪽에(전에는 네모가 줄을 다 차지해 글이 세로로 섰다)
  const remember = await lp.locator(".second-remember").evaluate((label) => { const box = label.querySelector("input").getBoundingClientRect(); const line = label.getBoundingClientRect();
    return { box: Math.round(box.width), height: Math.round(line.height), textRight: box.right < line.right - 100 }; });
  ok(remember.box <= 24 && remember.height <= 48 && remember.textRight, "2단계 화면 — \"30일 동안 묻지 않기\" 는 작은 네모 + 한 줄 글", JSON.stringify(remember));
  // 다른 체크 칸도 줄을 다 차지하지 않는다
  const wide = await lp.evaluate(() => [...document.querySelectorAll("input[type=checkbox], input[type=radio]")].filter((el) => el.getBoundingClientRect().width > 40).length);
  ok(wide === 0, "체크 · 고르기 칸이 넓게 늘어나지 않는다", String(wide));
  await lp.getByTestId("second-code").fill("123456");
  await lp.getByRole("button", { name: "확인" }).click();
  await lp.getByRole("alert").waitFor();
  ok((await lp.getByRole("alert").innerText()).includes("코드가 맞지 않습니다") && await lp.locator("[data-role-chip]").count() === 0, "틀린 6자리로는 들어오지 못한다");
  // 휴대폰이 없을 때 — 복구 코드로
  await lp.getByTestId("second-use-recovery").click();
  await lp.getByTestId("second-code").fill(papaCodes[0]);
  await lp.getByTestId("second-remember").uncheck();
  await lp.getByRole("button", { name: "확인" }).click();
  await lp.locator("[data-role-chip]").first().waitFor();
  ok((await lp.locator("[data-role-chip]").first().innerText()).includes("대표 · 아빠"), "복구 코드로 들어온다");
  ok(await lp.evaluate(() => window.localStorage.getItem("nn-login-second")) === null, "들어온 뒤에는 적어 둔 걸음이 남지 않는다");
  await lp.getByTestId("my-password-open").click();
  await lp.getByTestId("second-section").waitFor();
  ok((await lp.getByTestId("second-facts").innerText()).includes("7개"), "쓴 복구 코드는 사라진다(8 → 7)", await lp.getByTestId("second-facts").innerText());
  await shot(lp, "17-내비밀번호-2단계");
  await lp.keyboard.press("Escape");
  // 구성원(엄마)은 그대로 들어오고, 스스로 켠다
  const momCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR" });
  const mq = await momCtx.newPage();
  mq.on("dialog", (dialog) => void dialog.accept());
  await mq.goto(two.base + "/");
  await mq.getByTestId("login-name").fill("엄마");
  await mq.getByLabel("비밀번호", { exact: true }).fill("Mom-moved-2026");
  await mq.getByRole("button", { name: "로그인" }).click();
  await mq.locator("[data-role-chip]").first().waitFor();
  ok((await mq.locator("[data-role-chip]").first().innerText()).includes("구성원 · 엄마"), "구성원은 2단계 없이 들어온다(스스로 고른다)");
  // 가정용 TODO 109 — 확인 부탁: 아빠가 일지를 엄마에게 봐 달라고 한다 → 엄마의 내 차례 · 일지의 띠 → 👍 로 답하면 내려간다
  const askMade = await lp.evaluate(async () => {
    const H = { "content-type": "application/json" };
    const project = await (await fetch("/api/projects", { method: "POST", headers: H, body: JSON.stringify({ title: "확인 부탁 시험 일", owners: ["아빠"], status: "in_progress" }) })).json();
    const entry = await (await fetch(`/api/projects/${encodeURIComponent(project.id)}/entries`, { method: "POST", headers: H, body: JSON.stringify({ title: "여행 후보지 목록", body: "- 제주\n- 강릉\n" }) })).json();
    const nobody = await fetch(`/api/entries/${entry.id}/ask`, { method: "POST", headers: H, body: JSON.stringify({ to: ["옆집 사람"] }) });
    const asked = await fetch(`/api/entries/${entry.id}/ask`, { method: "POST", headers: H, body: JSON.stringify({ to: ["엄마"], note: "주말까지 골라 줘" }) });
    return { pid: project.id, eid: entry.id, status: asked.status, nobody: nobody.status };
  });
  ok(askMade.status === 200 && askMade.nobody === 400, "대표가 일지를 엄마에게 확인 부탁한다(계정 없는 사람에게는 400)", JSON.stringify(askMade));
  await mq.goto(two.base + "/#/");
  await mq.reload();   // 이미 홈에 있다 — 새로 읽어야 방금 받은 부탁이 보인다
  const look = mq.locator("[data-testid=my-turns] > li[data-kind=look]");
  await look.first().waitFor({ timeout: 10000 });
  const lookText = (await look.first().innerText()).replace(/\s+/g, " ");
  ok(lookText.includes("확인 부탁") && lookText.includes("여행 후보지 목록") && lookText.includes("아빠 님이 부탁") && lookText.includes("주말까지 골라 줘"), "엄마의 내 차례 맨 위에 받은 확인 부탁", lookText);
  await look.first().locator("a.my-project-write").click();
  const askBox = mq.locator(`#entry-body-${askMade.eid} [data-testid=entry-ask]`);
  await askBox.getByTestId("ask-banner").waitFor({ timeout: 10000 });
  ok(await askBox.getByTestId("ask-open").count() === 0, "담당도 아니고 쓰지도 않은 일지에서는 [확인 부탁] 단추가 없다");
  const denied = await mq.evaluate(async (id) => (await fetch(`/api/entries/${id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: ["아빠"] }) })).status, askMade.eid);
  ok(denied === 403, "서버도 막는다 — 부탁은 담당이나 쓴 사람이", String(denied));
  await shot(mq, "17b-확인-부탁-받은-일지");
  await mq.locator(`#entry-body-${askMade.eid} [data-testid=entry-like] button.like-button`).click();
  await mq.waitForFunction((id) => !document.querySelector(`#entry-body-${id} [data-testid=ask-banner]`) && document.querySelector(`#entry-body-${id} [data-testid=ask-chip].done`), askMade.eid, { timeout: 8000 });
  ok((await askBox.getByTestId("ask-chip").first().innerText()).includes("✓ 확인"), "👍 로 답하면 부탁이 확인됨으로 바뀐다", await askBox.getByTestId("ask-chip").first().innerText());
  await mq.goto(two.base + "/#/");
  await mq.locator("[data-my-work]").waitFor();
  await mq.waitForTimeout(600);
  ok(await mq.locator("[data-testid=my-turns] > li[data-kind=look]").count() === 0, "확인한 부탁은 내 차례에서 내려간다");
  // 가정용 TODO 109 — 알림 창: 이 기기에서 되는지 · 받을 종류 · 켜는 방법 안내
  await mq.getByTestId("notify-open").click();
  await mq.getByTestId("notify-dialog").waitFor();
  await mq.getByTestId("notify-pref-digest").waitFor({ timeout: 8000 });
  ok((await mq.getByTestId("notify-state").first().innerText()).includes("이 기기: 알림 꺼짐"), "알림 창 — 이 기기의 상태를 말해 준다", await mq.getByTestId("notify-state").first().innerText());
  ok(await mq.getByTestId("notify-on").count() === 1 && (await mq.getByTestId("notify-guide").innerText()).includes("알림 켜는 방법"), "켜기 단추 · 켜는 방법 안내가 있다");
  await mq.getByTestId("notify-pref-digest").uncheck();
  await mq.waitForTimeout(500);
  const prefs = await mq.evaluate(async () => (await (await fetch("/api/push")).json()).prefs);
  ok(prefs.digest === false && prefs.now === true, "받을 종류를 끄면 계정에 적힌다", JSON.stringify(prefs));
  await mq.getByTestId("notify-guide").locator("summary").click();
  await shot(mq, "17c-알림-창");
  await mq.getByTestId("notify-dialog").getByRole("button", { name: "닫기", exact: true }).last().click();
  await mq.getByTestId("my-password-open").click();
  await mq.getByTestId("second-section").waitFor();
  ok((await mq.getByTestId("second-state").innerText()) === "꺼짐" && (await mq.getByTestId("second-section").innerText()).includes("스스로 정합니다"), "구성원의 [비밀번호] 창 — 2단계 인증 꺼짐 · 스스로 켠다");
  await mq.getByTestId("second-turn-on").click();
  await mq.getByTestId("second-password").fill("Mom-moved-2026");
  await mq.getByRole("button", { name: "다음" }).click();
  await mq.getByTestId("second-setup").waitFor();
  const momSecret = (await mq.getByTestId("second-secret").innerText()).replace(/\s/g, "");
  await shot(mq, "18-구성원-2단계-켜기");
  await mq.getByTestId("second-code").fill(await freshCode(momSecret));
  await mq.getByRole("button", { name: "켜기", exact: true }).click();
  await mq.getByTestId("second-recovery").waitFor();
  await mq.getByTestId("second-recovery-done").click();
  ok((await mq.getByTestId("second-state").innerText()) === "켜짐" && await mq.getByTestId("second-turn-off").count() === 1, "구성원이 켰다 — [끄기]도 있다(대표와 다르다)");
  await momCtx.close();
  // 이제 엄마의 로그인도 6자리를 묻는다 → 대표가 꺼 준다(휴대폰을 잃었을 때)
  const asked = await lp.evaluate(async () => {
    const fresh = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "엄마", password: "Mom-moved-2026" }) });
    return (await fresh.json()).step ?? "";
  }).catch(() => "?");
  ok(asked === "code" || asked === "", "엄마의 다음 로그인은 6자리를 묻는다", asked);   // 대표로 로그인한 창에서 불러 본다 — 쿠키는 바뀌지 않는다(코드를 넣지 않았다)
  await lp.goto(two.base + "/#/settings");
  await lp.getByTestId("person-second-on").first().waitFor();
  ok(await lp.getByTestId("person-second-on").count() === 3, "구성원 카드 — 2단계 인증을 켠 사람(아빠 · 엄마 · 할머니)이 보인다", String(await lp.getByTestId("person-second-on").count()));
  await lp.locator(".person-card", { hasText: "엄마" }).getByRole("button", { name: "수정" }).click();   // 이름표는 "○○ 수정"
  await lp.getByTestId("person-second").waitFor();
  ok((await lp.getByTestId("person-second-state").innerText()) === "켜짐", "엄마의 창 — 2단계 인증 켜짐");
  await shot(lp, "19-구성원창-2단계");
  await lp.getByTestId("person-second-reset").click();
  await lp.waitForFunction(() => document.querySelector("[data-testid=person-second-state]")?.textContent === "꺼짐", null, { timeout: 8000 });
  ok(await lp.getByTestId("person-second-reset").count() === 0, "대표가 꺼 주면 꺼짐으로 바뀐다");
  await lp.keyboard.press("Escape");
  // 대표 자신의 창에는 [꺼 주기]가 없다
  await lp.locator(".person-card", { hasText: "아빠" }).getByRole("button", { name: "수정" }).click();   // 이름표는 "○○ 수정"
  await lp.getByTestId("person-second").waitFor();
  ok(await lp.getByTestId("person-second-reset").count() === 0 && (await lp.getByTestId("person-second").innerText()).includes("다시 등록"), "대표 자신의 2단계는 구성원 창에서 끄지 못한다");
  await lp.keyboard.press("Escape");
  // 로그인 기록에 남는다
  await lp.goto(two.base + "/#/settings?tab=backup");
  await lp.getByTestId("logins-card").waitFor();
  await lp.waitForTimeout(600);
  const secondRows = (await lp.locator("[data-testid=logins-list] > li").allInnerTexts()).join(" | ");
  ok(secondRows.includes("2단계 인증 켬") && secondRows.includes("2단계 코드 틀림") && secondRows.includes("복구 코드로 들어옴") && secondRows.includes("대표가 2단계 인증을 꺼 줌"), "로그인 기록에 2단계 인증의 일들이 남는다", secondRows.slice(0, 260));
  await second.close();

  // ── ⑦ 대표가 로그인한 채 백업을 되살린다 — 되살린 대표는 잠기지 않는다 (가정용 TODO 42) ──────────
  // 올리는 zip 은 다른 서버(one)의 것: 그 안의 아빠 비밀번호는 Papa-seoul-99, 서명 열쇠도 다르다.
  // 고치기 전에는 되살리는 순간 로그인이 끊기고(진행 화면이 "로그인해 주세요"), 백업의 비밀번호를 모르면 다시 들어올 수 없었다.
  const keep = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", deviceScaleFactor: OUT ? 2 : 1 });
  const kp = await keep.newPage();
  kp.on("dialog", (dialog) => void dialog.accept());
  await kp.goto(two.base + "/");
  await kp.getByTestId("login-name").fill("아빠");
  await kp.getByLabel("비밀번호", { exact: true }).fill("Papa-moved-2026");
  await kp.getByRole("button", { name: "로그인" }).click();
  await kp.getByTestId("login-second").waitFor();   // 가정용 TODO 58 — 인증 앱의 6자리
  await kp.getByTestId("second-code").fill(await freshCode(papaSecret));
  await kp.getByRole("button", { name: "확인" }).click();
  await kp.locator("[data-role-chip]").first().waitFor();
  await kp.goto(two.base + "/#/settings?tab=backup");
  await kp.locator("[data-restore-card]").waitFor();
  await kp.locator("[data-restore-card]").getByLabel("되살릴 백업 파일").setInputFiles({ name: "다른서버-전체백업.zip", mimeType: "application/zip", buffer: zip });
  await kp.locator("[data-restore-keeper]").waitFor();
  ok((await kp.locator("[data-restore-keeper]").innerText()).includes("아빠"), "되살리기 전에 — 비밀번호도 바뀌고 되살리는 사람 것만 남는다고 알린다");
  await shot(kp, "12-되살리기전-안내");
  await kp.locator("[data-restore-card]").getByRole("button", { name: "되살리기", exact: true }).click();
  await kp.locator("[data-restore-done]").waitFor({ timeout: 60000 });
  ok((await kp.locator("[data-restore-kept]").innerText()).includes("아빠"), "되살린 뒤 — 지금 비밀번호 그대로 들어온다고 알린다");
  await shot(kp, "13-되살린뒤-안내");
  await kp.getByRole("button", { name: "새로 불러오기" }).click();
  await kp.locator("[data-role-chip]").first().waitFor();
  ok((await kp.locator("[data-role-chip]").first().innerText()).includes("대표 · 아빠"), "되살린 대표는 로그인이 이어진다", await kp.locator("[data-role-chip]").first().innerText());
  const tryLogin = async (password) => {
    const fresh = await browser.newContext();
    const fp = await fresh.newPage();
    await fp.goto(two.base + "/");
    const status = await fp.evaluate(async (pw) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "아빠", password: pw }) })).status, password);
    await fresh.close();
    return status;
  };
  ok(await tryLogin("Papa-moved-2026") === 200, "다른 기기에서도 지금 비밀번호로 들어온다");
  // 가정용 TODO 58 — 되살린 뒤에도 대표의 2단계 인증은 그대로다(백업에는 2단계가 없다 — 되살리는 사람의 것은 지켜 준다)
  const afterRestore = await kp.evaluate(async () => (await (await fetch("/api/auth/second")).json()));
  ok(afterRestore.enabled === true && afterRestore.required === true, "되살린 뒤에도 대표의 2단계 인증이 켜져 있다", JSON.stringify(afterRestore));
  ok(await tryLogin("Papa-seoul-99") === 401, "백업 속의 옛 비밀번호로는 못 들어온다");
  await keep.close();
} catch (error) {
  fail += 1;
  console.log(`  ✗ 시험이 멈췄습니다 — ${String(error).split("\n").slice(0, 4).join(" ")}`);
} finally {
  await browser.close();
  for (const child of servers) child.kill();
}
console.log(`인터넷 서버 모드 화면 ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
