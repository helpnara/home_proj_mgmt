import { useEffect, useState } from "react";
import { onNotify, type Notice } from "../notify";

/**
 * 알림 한 곳 (TODO 161 · 351 · 354). 화면 아래 가운데에 쌓이고 15초 뒤 사라진다. [×] 로 먼저 닫을 수 있다.
 * 같은 글이 겹쳐 오면(두 번 누름) 하나로 둔다. 오류는 빨강, 알림(예: "삭제 보관함으로 옮겼습니다 [되돌리기]")은 회색.
 */
export default function Toast() {
  const [items, setItems] = useState<(Notice & { id: number; busy?: boolean })[]>([]);
  useEffect(
    () =>
      onNotify((notice) => {
        const id = Date.now() + Math.random();
        setItems((prev) => (prev.some((item) => item.message === notice.message) ? prev : [...prev, { ...notice, id }].slice(-3)));
        window.setTimeout(() => setItems((prev) => prev.filter((item) => item.id !== id)), 15000);   // 351 — 긴 글도 읽게
      }),
    [],
  );
  if (items.length === 0) return null;
  const close = (id: number) => setItems((prev) => prev.filter((other) => other.id !== id));
  return (
    <div className="toast-stack" role="alert" aria-live="assertive">
      {items.map((item) => (
        <div key={item.id} className={item.kind === "info" ? "toast info" : "toast"} data-testid={item.kind === "info" ? "toast-info" : undefined}>
          <span className="toast-mark" aria-hidden="true">{item.kind === "info" ? "i" : "!"}</span>
          <span className="toast-text">{item.message}</span>
          {item.action && (
            <button
              className="small"
              disabled={item.busy}
              onClick={async () => {
                setItems((prev) => prev.map((other) => (other.id === item.id ? { ...other, busy: true } : other)));
                try {
                  await item.action!.run();
                } finally {
                  close(item.id);
                }
              }}
            >
              {item.action.label}
            </button>
          )}
          <button className="ghost small" aria-label="알림 닫기" onClick={() => close(item.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
