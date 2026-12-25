/**
 * 고르기 입력 (TODO 459) — 자동완성 목록(`<input list>` + `<datalist>`)이 붙은 칸을 화면 전체에서 한 번에 바꾼다.
 *
 * 브라우저의 datalist 는 칸에 적힌 글로 목록을 걸러 보여 준다. "전사 주요업무"를 고른 뒤 다른 회의체를 보려고
 * 열면 그 하나만 남아, 글을 지워야 다른 항목이 보였다(사용자 2026-12-15 — "내가 알고 있는 콤보 박스와 조금 다른 것 같아").
 * 이 처리는 칸에 들어가 있는 동안만 브라우저 목록을 끄고(`list` 를 잠시 뗀다 — 나오면 돌려 놓는다) 이 도구의 목록을 띄운다.
 *
 * * 칸 오른쪽 ▾ 자리를 누르거나, 비어 있거나, 이미 목록의 한 항목과 같으면 → **목록 전체**(지금 값은 표시).
 * * 글을 고쳐 쓰는 중이면 → 그 글이 든 항목만(띄어쓰기 · 대소문자 무시).
 * * ↑ · ↓ 옮기기 · Enter 고르기 · Esc 닫기 · 목록 밖 글도 그대로 적을 수 있다(전과 같음).
 * * 535 — `<option value="2026-003">일명</option>` 처럼 값과 다른 이름이 있으면 **함께** 보이고, 이름으로도 거른다(적히는 것은 값).
 * * 쉼표로 여럿 적는 칸(`data-combo="multi"` — 담당자 · 유관부서 담당자 · 접수 리더)은 **골라 담기**(461): 적힌 이름 모두 ✓,
 *   누르면 더하거나 빼고 목록은 열어 둔 채. 이름을 치는 중에 고르면 치던 자리를 채운다.
 *
 * 컴포넌트를 하나하나 고치지 않는다 — 새로 만드는 칸도 `list` 만 달면 같은 동작을 한다.
 */

const ARROW_ZONE = 28;   // 칸 오른쪽 ▾ 자리(px)

let input: HTMLInputElement | null = null;
let listId = "";
let box: HTMLUListElement | null = null;
let items: string[] = [];
let active = -1;
let names = new Map<string, string>();   // 값 → 함께 보일 이름(값과 다를 때만)
let typed = false;   // 글을 고쳐 쓰는 중인가(그때만 거른다)
let openedFor = "";  // 목록을 연 때의 칸 값 — 그 뒤 화면이 값을 바꿨으면(칩으로 넣고 비움 등) 목록은 낡았다

const norm = (text: string) => text.replace(/\s+/g, "").toLowerCase();
const isMulti = (el: HTMLInputElement) => el.dataset.combo === "multi";

function options(): string[] {
  const list = listId ? document.getElementById(listId) : null;
  names = new Map();
  if (!list) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const option of list.querySelectorAll("option")) {
    const value = (option as HTMLOptionElement).value;
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
      const name = (option as HTMLOptionElement).label.replace(/\s+/g, " ").trim();
      if (name && name !== value) names.set(value, name);
    }
  }
  return out;
}

/** 여럿 칸에 이미 적힌 이름들 */
const tokens = (el: HTMLInputElement): string[] => el.value.split(",").map((part) => part.trim()).filter(Boolean);

/** 지금 고칠 자리 — 여럿 칸이면 마지막 쉼표 뒤 */
function currentPart(el: HTMLInputElement): string {
  return isMulti(el) ? el.value.split(",").pop()!.trim() : el.value.trim();
}

function setValue(el: HTMLInputElement, value: string) {
  let next = value;
  if (isMulti(el)) {
    const parts = el.value.split(",").map((part) => part.trim());
    const last = parts[parts.length - 1];
    const every = options();
    if (typed && last && !every.includes(last)) {
      // 치던 자리를 고른 이름으로 채운다
      parts[parts.length - 1] = value;
      next = parts.filter(Boolean).join(", ");
    } else {
      // 461 — 골라 담기: 이미 있으면 빼고, 없으면 더한다(목록은 열어 둔 채)
      const have = parts.filter(Boolean);
      next = (have.includes(value) ? have.filter((name) => name !== value) : [...have, value]).join(", ");
    }
  }
  // React 가 알아듣게 — 값 바꾸기 + input 이벤트
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function close() {
  box?.remove();
  box = null;
  active = -1;
  if (input) input.setAttribute("aria-expanded", "false");
}

function place() {
  if (!box || !input) return;
  const r = input.getBoundingClientRect();
  const below = window.innerHeight - r.bottom;
  box.style.minWidth = `${Math.round(r.width)}px`;
  box.style.maxWidth = `${Math.min(Math.max(Math.round(r.width), names.size ? 640 : 360), window.innerWidth - 16)}px`;
  box.style.left = `${Math.max(8, Math.min(Math.round(r.left), window.innerWidth - box.offsetWidth - 8))}px`;   // 창 밖으로 나가지 않게
  if (below < 180 && r.top > below) {
    box.style.top = "";
    box.style.bottom = `${Math.round(window.innerHeight - r.top + 2)}px`;
  } else {
    box.style.bottom = "";
    box.style.top = `${Math.round(r.bottom + 2)}px`;
  }
}

function open(all: boolean) {
  if (!input) return;
  const every = options();
  if (!every.length) { close(); return; }
  const part = currentPart(input);
  const exact = every.some((value) => value === part);
  const chosen = new Set(isMulti(input) ? tokens(input) : [input.value.trim()]);
  items = all || !part || exact || !typed ? every : every.filter((value) => norm(`${value} ${names.get(value) ?? ""}`).includes(norm(part)));
  if (!items.length) { close(); return; }
  if (!box) {
    box = document.createElement("ul");
    box.className = "combo-list";
    box.id = "combo-list";
    box.setAttribute("role", "listbox");
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();   // 칸의 초점을 지킨다
      const li = (event.target as HTMLElement).closest("li");
      if (li && input) {
        setValue(input, li.dataset.value ?? "");
        typed = false;
        if (isMulti(input)) open(true);   // 461 — 여럿 칸은 열어 둔 채 이어서 고른다
        else close();
      }
    });
    document.body.appendChild(box);
  }
  // ↑ · ↓ 로 직접 고르기 전에는 아무것도 고르지 않은 상태 — Enter 는 칸 원래의 일(칩 넣기 · 저장)을 한다(브라우저 목록과 같게)
  active = -1;
  openedFor = input.value;
  box.replaceChildren(...items.map((value, index) => {
    const li = document.createElement("li");
    li.dataset.value = value;
    li.textContent = value;
    const name = names.get(value);
    if (name) {
      const span = document.createElement("span");
      span.className = "combo-name";
      span.textContent = name;
      li.append(" ", span);
      li.title = `${value} ${name}`;
    }
    li.setAttribute("role", "option");
    li.id = `combo-opt-${index}`;
    if (chosen.has(value)) { li.classList.add("current"); li.setAttribute("aria-selected", "true"); }
    return li;
  }));
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "combo-list");
  place();
  box.querySelector(".current, .active")?.scrollIntoView({ block: "nearest" });
}

function move(step: number) {
  if (!box || !items.length) return;
  if (active < 0) {
    const current = input ? items.indexOf(currentPart(input)) : -1;
    active = step > 0 ? (current >= 0 ? current : 0) : (current >= 0 ? current : items.length - 1);
  } else active = (active + step + items.length) % items.length;
  box.querySelectorAll("li").forEach((li, index) => li.classList.toggle("active", index === active));
  box.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  input?.setAttribute("aria-activedescendant", `combo-opt-${active}`);
}

function take(el: EventTarget | null): HTMLInputElement | null {
  if (!(el instanceof HTMLInputElement)) return null;
  if (el.getAttribute("list") || el.dataset.comboList) return el;
  return null;
}

function attach(el: HTMLInputElement) {
  if (input === el) return;
  detach();
  input = el;
  listId = el.getAttribute("list") || el.dataset.comboList || "";
  el.dataset.comboList = listId;
  el.removeAttribute("list");   // 브라우저 목록을 끈다 — 나오면 돌려 놓는다
  el.setAttribute("role", "combobox");
  el.setAttribute("aria-autocomplete", "list");
  typed = false;
}

function detach() {
  close();
  if (input && input.dataset.comboList) {
    input.setAttribute("list", input.dataset.comboList);
    input.removeAttribute("aria-activedescendant");
  }
  input = null;
  listId = "";
}

export function installCombo(): void {
  document.addEventListener("focusin", (event) => {
    const el = take(event.target);
    if (el) attach(el);
    else if (input && event.target !== input) detach();
  });
  document.addEventListener("focusout", (event) => {
    if (event.target === input) window.setTimeout(() => { if (input && document.activeElement !== input) detach(); }, 0);
  });
  document.addEventListener("mousedown", (event) => {
    const el = take(event.target);
    if (!el) return;
    if (input !== el) attach(el);
    const r = el.getBoundingClientRect();
    const onArrow = event.clientX >= r.right - ARROW_ZONE;
    if (box && onArrow) { close(); return; }
    typed = false;
    window.setTimeout(() => open(onArrow), 0);
  });
  document.addEventListener("input", (event) => {
    if (event.target !== input || !input || !event.isTrusted) return;
    typed = true;
    open(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.target !== input || !input) return;
    if (box && input.value !== openedFor) close();   // 화면이 값을 바꿨다 — 낡은 목록을 닫는다
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!box) { typed = false; open(true); } else move(event.key === "ArrowDown" ? 1 : -1);
      event.preventDefault();
    } else if (event.key === "Enter" && box && active >= 0) {
      const keep = active;
      setValue(input, items[active]);
      typed = false;
      if (isMulti(input)) { open(true); active = keep; move(0); } else close();
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "Enter" && box) {
      // 가정용 TODO 82 — Enter 로 칩에 들어가 칸이 비면 목록도 닫는다: 옛 자리에 떠서 옆 칸을 가렸다
      window.setTimeout(() => { if (box && input && input.value !== openedFor) close(); }, 0);
    } else if (event.key === "Escape" && box) {
      close();
      event.stopPropagation();   // 창(모달)까지 닫지 않는다
    } else if (event.key === "Tab") {
      close();
    }
  }, true);
  window.addEventListener("scroll", () => place(), true);
  window.addEventListener("resize", () => place());
}
