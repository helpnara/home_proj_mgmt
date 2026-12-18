import { useEffect, useState } from "react";

/**
 * 가정용 TODO 40 — 휴대폰 폭인가(720px 아래). CSS 의 `@media (max-width: 720px)` 와 같은 금이다.
 *
 * 배치는 CSS 가 바꾼다. 여기는 **그릴지 말지**가 달라지는 곳만 쓴다 — 아래 탭 줄(넓은 화면에는 아예 없다),
 * 일지 편집의 미리보기를 접어 두고 여는 것 같은.
 */
export const PHONE_QUERY = "(max-width: 720px)";

export function isPhone(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

export function usePhone(): boolean {
  const [phone, setPhone] = useState(isPhone);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => setPhone(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return phone;
}
