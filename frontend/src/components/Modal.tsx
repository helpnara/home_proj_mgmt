import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 공통 창 (TODO 360 · 전수 검토 C14) — 창마다 Esc · 포커스 · 바깥 누르기가 조금씩 달랐다.
 *
 * * **Esc** 로 닫는다(`onClose` 가 없거나 `busy` 면 닫지 않는다 — 저장 중에 창이 사라지지 않게).
 * * 열리면 창 안 첫 칸으로 포커스(안에서 이미 칸에 포커스를 줬으면 그대로), 닫히면 **연 단추로 돌아간다**.
 * * Tab 은 창 안에서만 돈다. 바깥(어두운 곳)을 누르면 닫는다 — `backdropCloses={false}` 면 닫지 않는다(고르는 중인 창).
 * * 겉모양은 그대로 — `.modal-backdrop` · `.modal` 을 그대로 쓴다.
 */
export default function Modal({
  label,
  onClose,
  busy = false,
  backdropCloses = true,
  className = "",
  testId,
  onKeyDown,
  children,
}: {
  label: string;
  onClose?: () => void;
  busy?: boolean;
  backdropCloses?: boolean;
  className?: string;
  testId?: string;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<(() => void) | undefined>(undefined);
  closeRef.current = onClose && !busy ? onClose : undefined;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const box = boxRef.current;
    // 안의 칸이 스스로 포커스를 잡을 틈을 준 뒤(NameDialog 등), 아직 창 밖이면 첫 칸으로
    const timer = window.setTimeout(() => {
      if (box && !box.contains(document.activeElement)) {
        const first = box.querySelector<HTMLElement>(FOCUSABLE);
        (first ?? box).focus();
      }
    }, 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeRef.current) {
        event.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.key !== "Tab" || event.defaultPrevented || !boxRef.current) return;
    const items = [...boxRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={() => {
        if (backdropCloses) closeRef.current?.();
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        className={`modal ${className}`.trim()}
        data-testid={testId}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={trapTab}
      >
        {children}
      </div>
    </div>
  );
}
