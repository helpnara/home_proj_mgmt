import { useState } from "react";

/**
 * 442 — 글자 크게(한 단계). 화면 글자 대부분이 12 · 14px 이라 눈이 피로하거나 큰 모니터에서 작게 보였다.
 * 글자 크기 토큰(`--fs-*`)만 바꿔 배치는 그대로. **이 PC 의 브라우저에 기억**(가족 PC 는 설정을 못 열어 머리 띠에 둔다 — 가정용 TODO 23).
 */
const KEY = "md-font-large";

export function applyFontSize(): void {
  try {
    document.documentElement.classList.toggle("font-large", window.localStorage.getItem(KEY) === "1");
  } catch {
    /* 저장소를 못 쓰는 브라우저 — 보통 크기 */
  }
}

export default function FontSizeToggle({ item = false }: { /** 메뉴 안의 한 줄로(휴대폰 [더보기] — 가정용 TODO 40) */ item?: boolean } = {}) {
  const [large, setLarge] = useState(() => document.documentElement.classList.contains("font-large"));
  const flip = () => {
    const next = !large;
    setLarge(next);
    document.documentElement.classList.toggle("font-large", next);
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* 기억은 못 해도 지금 화면에는 적용 */
    }
  };
  if (item)
    return (
      <button type="button" className="pop-item" aria-pressed={large} data-testid="font-toggle-item" onClick={flip}>
        {large ? "글자 보통으로" : "글자 크게"}
      </button>
    );
  return (
    <button type="button" className={`ghost small font-toggle${large ? " on" : ""}`} aria-pressed={large} data-testid="font-toggle"
      title={large ? "글자 보통으로 — 이 PC 에 기억합니다" : "글자 크게(한 단계) — 이 PC 에 기억합니다"} aria-label={large ? "글자 보통으로" : "글자 크게"}
      onClick={flip}>
      {large ? "가−" : "가+"}
    </button>
  );
}
