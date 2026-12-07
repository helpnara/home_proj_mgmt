/**
 * Ctrl+S(맥은 ⌘S) — 어느 편집기에서나 저장 (TODO 385).
 *
 * 진행일지 · 정리 · 개요 · 접수 편집기(162 · 211)만 Ctrl+S 를 받았고, 나머지(설정 카드 · 구성원 목록 · 경험 · 면담 · 담당과 역할 ·
 * 가족역량 목표 · 연말 카드 …)에서 누르면 브라우저의 "다른 이름으로 페이지 저장" 창이 떴다. 편집기마다 따로 달지 않고
 * 한 곳에서 받는다:
 *
 * 1. 편집기가 스스로 받았으면(preventDefault) 그대로 둔다 — 위의 다섯 곳은 지금처럼.
 * 2. 브라우저의 페이지 저장 창은 언제나 막는다.
 * 3. 지금 고치는 칸(초점)에서 바깥으로 한 겹씩 나가며 **처음 만나는 저장 단추**를 누른다.
 *    폼 안이면 폼을 낸다(과제 정보 수정 · 면담 · 담당과 역할 — 제출 단추가 [저장]인 폼만. 검색 · 새로 만들기는 아니다). 한 겹에 저장 단추가 둘 이상이면 고르지 않는다.
 *    초점이 칸에 없으면 열린 창(대화 상자) 또는 화면 전체에서 저장 단추가 **하나뿐**일 때만 누른다.
 * 4. 저장 단추: 글이 "저장" · "○○ 저장" · "저장하기" 인 단추, 또는 `data-save` 를 단 단추. 내보내기(파일 저장 · PDF ·
 *    폴더 저장 · 백업)는 아니다. `data-save="off"` 로 뺄 수 있다.
 *    찾기 칸(type=search)에서는 누르지 않는다.
 * 5. 단추가 꺼져 있으면(고친 것이 없음 · 저장 중) 누르지 않고 한 줄로 알린다.
 */
import { notifyInfo } from "./notify";
import { isReadonly } from "./readonly";

const NOT_SAVE = /PDF|파일 저장|폴더 저장|내려받|백업|자동 저장|저장 안 함|저장하지/;
const SAVE_TEXT = /^(저장|저장하기|저장 중…|저장하는 중…|[^ ]{1,8} 저장)$/;

function visible(element: HTMLElement): boolean {
  return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
}

export function isSaveButton(button: HTMLButtonElement): boolean {
  const flag = button.dataset.save;
  if (flag === "off") return false;
  if (flag !== undefined) return true;
  const text = (button.textContent || "").replace(/\s+/g, " ").trim();
  return SAVE_TEXT.test(text) && !NOT_SAVE.test(text);
}

function saveButtonsIn(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button")).filter((b) => isSaveButton(b) && visible(b));
}

function submitOf(form: HTMLFormElement): HTMLButtonElement | null {
  // 검색 칸처럼 저장이 아닌 폼은 내지 않는다 — 제출 단추가 저장 단추일 때만
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  return button && visible(button) && isSaveButton(button) ? button : null;
}

function press(button: HTMLButtonElement): void {
  if (button.disabled) {
    const text = (button.textContent || "").trim();
    notifyInfo(text.includes("중…") ? "저장하는 중입니다." : "지금은 저장할 것이 없습니다 — 고친 것이 없거나, 고칠 곳이 남아 [저장] 단추가 꺼져 있습니다.");
    return;
  }
  button.click();
}

/** 초점에서 바깥으로 — 처음 만나는 폼(제출 단추) 또는 저장 단추 하나. 찾았으면 true */
function fromFocus(start: Element): boolean | "many" {
  let node: Element | null = start;
  while (node && node !== document.body) {
    if (node instanceof HTMLFormElement) {
      const submit = submitOf(node);
      if (submit) {
        if (submit.disabled) press(submit);
        else node.requestSubmit(submit);
        return true;
      }
    }
    // 다른 카드 안의 저장 단추는 그 카드의 것이다 — 고치는 칸이 든 카드 밖이면 뺀다(설정처럼 카드마다 [저장])
    const found = saveButtonsIn(node).filter((b) => {
      const card = b.closest(".card");
      return !card || card.contains(start);
    });
    if (found.length === 1) {
      press(found[0]);
      return true;
    }
    if (found.length > 1) return "many";
    if (node.getAttribute("role") === "dialog") return false; // 열린 창 밖의 단추는 누르지 않는다
    node = node.parentElement;
  }
  return false;
}

export function handleSaveShortcut(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
  if (event.defaultPrevented) return; // 편집기가 스스로 받았다(진행일지 · 정리 · 개요 · 접수)
  event.preventDefault(); // 브라우저의 "페이지 저장" 창은 언제나 막는다
  if (isReadonly()) return;
  const active = document.activeElement;
  const typing = Boolean(active && active !== document.body && active instanceof HTMLElement
    && (["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName) || active.isContentEditable));
  // 찾기 칸(검색)은 고치는 칸이 아니다 — 옆 카드의 [저장]을 누르지 않는다
  if (active instanceof HTMLInputElement && active.type === "search") {
    notifyInfo("Ctrl+S — 찾기 칸입니다. 고친 칸을 누른 뒤 다시 눌러 주세요.");
    return;
  }
  if (active && active !== document.body) {
    const result = fromFocus(active);
    if (result === true) return;
    if (result === "many") {
      notifyInfo("Ctrl+S — 저장 단추가 여럿이라 고르지 않았습니다. [저장] 을 직접 눌러 주세요.");
      return;
    }
  }
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(visible);
  const scope: ParentNode = dialogs.length ? dialogs[dialogs.length - 1] : document;
  const found = saveButtonsIn(scope);
  if (found.length === 1) press(found[0]);
  else if (typing) notifyInfo("Ctrl+S — 이 칸에는 저장 단추가 따로 없습니다(바로 반영되거나 다른 단추로 냅니다).");
}

export function installSaveShortcut(): () => void {
  window.addEventListener("keydown", handleSaveShortcut);
  return () => window.removeEventListener("keydown", handleSaveShortcut);
}
