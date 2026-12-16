import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * 가정용 TODO 35 D8 — 빈 화면의 한 가지 모양: **작은 그림 + 한 줄 + (설명) + (단추 하나)**.
 *
 * 전에는 화면마다 회색 글 한 줄이라 "고장인지 · 아직 없는 것인지 · 거른 탓인지" 가 같은 얼굴이었다.
 * 그림은 꾸밈이라 화면 읽기에는 숨긴다. 표 안(td) · 목록 안(li) · 카드 어디에 넣어도 되게 겉 상자를 두지 않는다.
 */
export default function EmptyState({ icon: Icon, title, hint, children }: {
  icon: LucideIcon;
  title: ReactNode;
  hint?: ReactNode;
  /** 단추 하나(있으면) */
  children?: ReactNode;
}) {
  return (
    <div className="empty-state" data-testid="empty-state">
      <span className="empty-art" aria-hidden="true"><Icon size={26} strokeWidth={1.6} /></span>
      <p className="empty-title">{title}</p>
      {hint && <p className="empty-hint hint">{hint}</p>}
      {children && <div className="empty-action">{children}</div>}
    </div>
  );
}
