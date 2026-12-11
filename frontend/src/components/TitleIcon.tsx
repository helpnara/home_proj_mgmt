import type { LucideIcon } from "lucide-react";

/**
 * 430 — 제목 안에 넣는 아이콘 칸. `IconTitle`(252)과 같은 연파랑 둥근 칸 · 파란 선 아이콘이지만, 제목의 구조(뒤에 붙는
 * 건수 · 딱지 · 고르기)를 그대로 둔 채 **맨 앞에만** 끼운다. 꾸밈이라 화면 낭독기에는 숨긴다.
 */
export default function TitleIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="icon-tile title-icon" aria-hidden="true">
      <Icon size={18} strokeWidth={2} />
    </span>
  );
}
