import { useEffect, useState } from "react";

/**
 * 글자 크기 — 작게 · 보통 · 크게 세 단계 (442 → 가정용 TODO 99).
 *
 * 화면 글자 대부분이 13 · 15px 이라 눈이 피로하거나 큰 모니터에서 작게 보였다. 처음에는 한 단계([가+])만 있었고,
 * 더 키우고 싶다는 요청으로 한 단계를 더했다: **작게**(처음 그대로) · **보통**(예전의 [가+]) · **크게**(새 단계).
 * 글자 크기 토큰(`--fs-*`)과 칸 높이(`--control-h`)만 바꿔 배치는 그대로.
 * **이 기기의 브라우저에 기억**한다(가족 PC 는 설정을 못 열어 머리 띠에 둔다 — 가정용 TODO 23). 예전에 [가+] 를 켜 둔 기기는 "보통" 으로 이어진다.
 */
const KEY = "md-font-large";   // 예전 이름 그대로 — "0" 작게 · "1" 보통(예전의 켬) · "2" 크게
const CLASSES = ["", "font-large", "font-xlarge"] as const;
export const FONT_NAMES = ["작게", "보통", "크게"] as const;
const CHANGED = "font-size-changed";

function stored(): number {
  try {
    const level = Number(window.localStorage.getItem(KEY) ?? "0");
    return level === 1 || level === 2 ? level : 0;
  } catch {
    return 0;   // 저장소를 못 쓰는 브라우저 — 작게
  }
}

function show(level: number): void {
  CLASSES.forEach((name, at) => { if (name) document.documentElement.classList.toggle(name, at === level); });
}

export function applyFontSize(): void {
  show(stored());
}

function current(): number {
  const list = document.documentElement.classList;
  return list.contains("font-xlarge") ? 2 : list.contains("font-large") ? 1 : 0;
}

function useFontLevel(): [number, (next: number) => void] {
  const [level, setLevel] = useState(current);
  // 머리 띠의 단추와 휴대폰 [더보기] 의 단추가 서로 따라온다
  useEffect(() => {
    const sync = () => setLevel(current());
    window.addEventListener(CHANGED, sync);
    return () => window.removeEventListener(CHANGED, sync);
  }, []);
  const change = (next: number) => {
    const to = Math.max(0, Math.min(CLASSES.length - 1, next));
    show(to);
    try {
      window.localStorage.setItem(KEY, String(to));
    } catch {
      /* 기억은 못 해도 지금 화면에는 적용 */
    }
    window.dispatchEvent(new Event(CHANGED));
  };
  return [level, change];
}

export default function FontSizeToggle({ item = false }: { /** 메뉴 안의 한 줄로(휴대폰 [더보기] — 가정용 TODO 40) */ item?: boolean } = {}) {
  const [level, change] = useFontLevel();
  if (item)
    return (
      <div className="pop-font" role="group" aria-label="글자 크기" data-testid="font-toggle-item">
        <span className="pop-font-name">글자 크기</span>
        {FONT_NAMES.map((name, at) => (
          <button key={name} type="button" className={at === level ? "ghost small on" : "ghost small"} aria-pressed={at === level}
            data-testid={`font-pick-${at}`} onClick={() => change(at)}>
            {name}
          </button>
        ))}
      </div>
    );
  const hint = `글자 크기: ${FONT_NAMES[level]} — 이 기기에 기억합니다`;
  return (
    <span className="font-toggle" role="group" aria-label={`글자 크기 — 지금 ${FONT_NAMES[level]}`} data-testid="font-toggle" data-level={level}>
      <button type="button" className="ghost small" data-testid="font-down" disabled={level === 0}
        title={level === 0 ? "가장 작은 글자입니다" : `글자 ${FONT_NAMES[level - 1]}로 · ${hint}`} aria-label="글자 작게" onClick={() => change(level - 1)}>
        가−
      </button>
      <button type="button" className="ghost small" data-testid="font-up" disabled={level === CLASSES.length - 1}
        title={level === CLASSES.length - 1 ? "가장 큰 글자입니다" : `글자 ${FONT_NAMES[level + 1]}로 · ${hint}`} aria-label="글자 크게" onClick={() => change(level + 1)}>
        가+
      </button>
    </span>
  );
}
