import { Home as HomeIcon, ListChecks, Menu, PenLine, ClipboardList } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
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
  // 가정용 TODO 69 — 글 칸을 누르고 있는 동안(글자판이 올라온 동안) 탭 줄을 숨긴다. 아이폰은 글자판이 올라와도 붙박이 줄을 옮기지 않아
  // 탭 줄이 화면 가운데에 뜨고 그 아래로 뒤 화면 글이 비쳤다. 글을 쓰는 동안에는 탭 줄을 쓸 일이 없다.
  // 탭 줄 안의 칸([적기] 시트의 찾기 칸)은 빼고, 칸에서 칸으로 옮겨 갈 때 깜빡이지 않게 다음 틀에서 본다
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const typing = (el: Element | null): boolean => {
      if (!(el instanceof HTMLElement) || nav.current?.contains(el)) return false;
      if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
      return el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "image", "hidden"].includes(el.type);
    };
    let frame = 0;
    let later = 0;
    const apply = () => document.body.classList.toggle("typing", typing(document.activeElement));
    const update = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      frame = requestAnimationFrame(apply);
      later = window.setTimeout(apply, 400);   // 화면이 바뀌는 중이면 칸이 아직 남아 있다 — 다 바뀐 뒤 한 번 더
    };
    // 누르고 있던 칸이 화면째 사라지면(다른 화면으로 · 창 닫기) focusout 이 오지 않는다 — 화면이 바뀔 때 · 누를 때 · 키를 뗄 때도 다시 본다
    const events = ["focusin", "focusout", "pointerdown", "keyup"] as const;
    for (const name of events) document.addEventListener(name, update, true);
    window.addEventListener("hashchange", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      for (const name of events) document.removeEventListener(name, update, true);
      window.removeEventListener("hashchange", update);
      document.body.classList.remove("typing");
    };
  }, []);
  const tab = (href: string, name: string, label: string, icon: ReactNode) => (
    <a href={href} className={active === name ? "tab on" : "tab"} aria-current={active === name ? "page" : undefined} data-testid={`tab-${name}`}>
      {icon}
      <span>{label}</span>
    </a>
  );
  return (
    <nav ref={nav} className="mobile-tabs" aria-label="아래 메뉴" data-testid="mobile-tabs">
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
