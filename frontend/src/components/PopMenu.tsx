import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * 가정용 TODO 35 (U2 · D4) — 단추를 누르면 그 아래 뜨는 작은 상자. [칸 고르기] · 일지의 [⋯ 더 보기]가 함께 쓴다.
 *
 * * 밖을 누르거나 Esc 를 누르면 닫힌다(Esc 는 단추로 초점을 돌려준다).
 * * `closeOnPick` — 안의 단추를 누르면 닫는다(메뉴). 체크 상자 묶음처럼 여러 번 누르는 상자는 끈다.
 * * 내용은 열렸을 때만 그린다 — 닫힌 메뉴의 단추가 화면 읽기 · Tab 순서에 끼지 않게.
 */
export default function PopMenu({
  label, title, className = "", buttonClass = "ghost", testid, closeOnPick = true, align = "right", children,
}: {
  label: ReactNode;
  /** 단추에 마우스를 올리면 보이는 말 — 화면 읽기에는 이름으로 쓰인다 */
  title?: string;
  className?: string;
  buttonClass?: string;
  testid?: string;
  closeOnPick?: boolean;
  align?: "left" | "right";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  return (
    <div className={`pop-menu ${className}`.trim()} ref={box}>
      <button type="button" ref={button} className={`${buttonClass}${open ? " on" : ""}`} aria-haspopup="true" aria-expanded={open}
        title={title} aria-label={typeof label === "string" ? undefined : title} data-testid={testid}
        onClick={() => setOpen((value) => !value)}>
        {label}
      </button>
      {open && (
        <div className={`pop-panel pop-${align}`} data-testid={testid ? `${testid}-panel` : undefined}
          onClick={closeOnPick ? (event) => { if ((event.target as HTMLElement).closest("button, a")) setOpen(false); } : undefined}>
          {children}
        </div>
      )}
    </div>
  );
}
