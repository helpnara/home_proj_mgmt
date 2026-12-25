import { useState, type ReactNode } from "react";
import { storageGet, storageSet } from "../storage";
import { isPhone } from "../phone";

const KEY = "md-mgmt:preview";

/**
 * 편집기의 미리보기를 켜고 끈다.
 *
 * 2단 화면에서 편집 칸은 절반의 절반이 된다. 표를 그리거나 문장을 다듬을 때는
 * 미리보기를 접어 입력 칸을 두 배로 쓰는 편이 낫다. 선택은 사람마다 다르므로
 * 브라우저에 기억해 둔다.
 */
export function usePreview(): [boolean, () => void] {
  // 가정용 TODO 40 — 휴대폰에서는 접어 둔 채로 시작(본문과 미리보기가 위아래로 놓여 편집 칸이 화면 밖으로 밀린다)
  const [on, setOn] = useState(() => { const saved = storageGet(KEY); return saved ? saved !== "off" : !isPhone(); }); // 막힌 PC 에서도 넘어지지 않게 (TODO 212)
  const toggle = () =>
    setOn((value) => {
      const next = !value;
      storageSet(KEY, next ? "on" : "off");
      return next;
    });
  return [on, toggle];
}

export default function PreviewToggle({ on, onToggle, children }: { on: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <div className="split-head">
      {children}
      <button type="button" className="ghost small" onClick={onToggle}>
        {on ? "미리보기 접기" : "미리보기 펼치기"}
      </button>
    </div>
  );
}
