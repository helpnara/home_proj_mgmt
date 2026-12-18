import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

/** 가정용 TODO 36 — 인쇄하는 동안만 true.
 * 화면에서는 접어 두는 것(오래된 진행일지 · "나머지 N건")을 종이에는 다 펼쳐 찍기 위해서다.
 * 브라우저는 `beforeprint` 가 끝나자마자 쪽을 짜므로, 바뀐 화면이 그 전에 그려지도록 flushSync 로 바로 반영한다. */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => flushSync(() => setPrinting(true));
    // 되돌릴 때도 바로 — 인쇄 중에는 브라우저가 미뤄 둔 일을 건너뛰는 수가 있어, 미루면 펼친 채로 남는다
    const off = () => flushSync(() => setPrinting(false));
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    return () => {
      window.removeEventListener("beforeprint", on);
      window.removeEventListener("afterprint", off);
    };
  }, []);
  return printing;
}
