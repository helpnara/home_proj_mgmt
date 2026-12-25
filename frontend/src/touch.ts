/**
 * 가정용 TODO 85 — 손가락으로 쓰는 기기인가(아이폰 · 아이패드). 폭이 아니라 **누르는 방법**으로 가른다:
 * 아이패드는 PC 만큼 넓어도 Ctrl+V · 끌어다 놓기가 없고, 좁힌 PC 창에는 있다.
 * 쓰는 동안 바뀌지 않으므로 처음 한 번만 본다(그린 뒤 글이 바뀌어 깜빡이지 않게).
 */
export const TOUCH = typeof window !== "undefined" && typeof window.matchMedia === "function"
  && window.matchMedia("(hover: none) and (pointer: coarse)").matches;

const TEXT_FIELDS = "textarea:not([autocomplete]), input:not([autocomplete]):not([type=password]):not([type=checkbox])"
  + ":not([type=radio]):not([type=file]):not([type=hidden])";

/**
 * 글 칸에 "자동 완성이 필요 없는 칸" 표시 — 아이폰 글자판 위의 [자동 완성 연락처] 를 덜 뜨게.
 * 칸마다 적지 않고 누르는 순간(글자판이 올라오기 전) 화면의 칸 모두에 단다: 새로 생기는 칸도 빠지지 않는다.
 * 로그인 · 비밀번호 · 인증 코드처럼 제 표시(`autoComplete`)를 가진 칸은 건드리지 않는다 — 저장한 비밀번호는 그대로 채워진다.
 * PC 에서는 브라우저의 지난 입력 목록을 쓰는 사람이 있어 하지 않는다.
 */
export function installNoContactFill(): void {
  if (!TOUCH) return;
  const mark = () => document.querySelectorAll(TEXT_FIELDS).forEach((field) => field.setAttribute("autocomplete", "off"));
  document.addEventListener("pointerdown", mark, true);
  document.addEventListener("focusin", mark, true);
}
