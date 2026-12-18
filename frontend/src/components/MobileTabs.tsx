import { Home as HomeIcon, ListChecks, Menu, PenLine, ClipboardList } from "lucide-react";
import type { ReactNode } from "react";
import PopMenu from "./PopMenu";
import QuickWrite from "./QuickWrite";

/**
 * 가정용 TODO 40 — 휴대폰의 **아래 탭 줄**. 엄지가 닿는 자리에 가장 자주 가는 곳을 둔다.
 *
 * 홈 · 우리집일 · **적기** · 정리 · 더보기. [적기]는 어느 화면에서나 "어느 일에 적을까요" 를 연다(홈의 [오늘 한 일 적기]와 같은 것).
 * [더보기]에는 위 머리에서 내려온 것들 — 나머지 메뉴 · 글자 크게 · 누구로 들어왔나 · 로그아웃.
 * 넓은 화면에는 그리지 않는다(App 이 `usePhone` 으로 가른다).
 */
export default function MobileTabs({ active, canWrite, more, moreActive }: {
  active: string;
  canWrite: boolean;
  /** [더보기] 시트 안 — App 이 지금 사람 · 권한에 맞게 채운다 */
  more: ReactNode;
  moreActive: boolean;
}) {
  const tab = (href: string, name: string, label: string, icon: ReactNode) => (
    <a href={href} className={active === name ? "tab on" : "tab"} aria-current={active === name ? "page" : undefined} data-testid={`tab-${name}`}>
      {icon}
      <span>{label}</span>
    </a>
  );
  return (
    <nav className="mobile-tabs" aria-label="아래 메뉴" data-testid="mobile-tabs">
      {tab("#/", "home", "홈", <HomeIcon size={22} strokeWidth={1.9} aria-hidden="true" />)}
      {tab("#/projects", "list", "우리집일", <ListChecks size={22} strokeWidth={1.9} aria-hidden="true" />)}
      {canWrite && (
        <QuickWrite className="tab-write" testid="tab-write"
          label={<><span className="tab-write-mark"><PenLine size={22} strokeWidth={2} aria-hidden="true" /></span><span>적기</span></>} />
      )}
      {tab("#/reports", "reports", "정리", <ClipboardList size={22} strokeWidth={1.9} aria-hidden="true" />)}
      <PopMenu className="tab-more" buttonClass={moreActive ? "tab on" : "tab"} testid="tab-more" title="더보기"
        label={<><Menu size={22} strokeWidth={1.9} aria-hidden="true" /><span>더보기</span></>}>
        {more}
      </PopMenu>
    </nav>
  );
}
