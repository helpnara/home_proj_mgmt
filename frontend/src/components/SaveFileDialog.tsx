import { useEffect, useState } from "react";
import { closePendingFile, inHomeScreenApp, onPendingFile, saveFile, type PendingFile } from "../saveFile";
import { formatBytes } from "../upload";
import Modal from "./Modal";

/**
 * 받은 파일 창 (가정용 TODO 50) — 홈 화면에 추가한 앱(아이폰)에서만 뜬다. `saveFile` 이 파일을 앱 안에 받아 두면,
 * 여기서 [저장하기]를 눌러 아이폰의 공유 창(파일에 저장 · 메일 · 에어드롭)으로 넘긴다. 화면은 옮기지 않는다 — 닫으면 보던 화면 그대로.
 */
export default function SaveFileDialog() {
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => onPendingFile((next) => { setPending(next); setNote(""); }), []);
  // 첨부 · 글 속의 파일 링크(`/files/…`)도 같은 길로 — 홈 화면 앱에서는 새 창이 뜨지 않고 그 파일 화면으로 넘어가 버린다
  useEffect(() => {
    if (!inHomeScreenApp()) return;
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || event.defaultPrevented) return;
      let path = "";
      try {
        const target = new URL(link.href, window.location.href);
        if (target.origin !== window.location.origin) return;
        path = target.pathname;
      } catch {
        return;
      }
      if (!path.startsWith("/files/")) return;
      event.preventDefault();
      saveFile(link.getAttribute("href") ?? link.href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  if (!pending) return null;

  const canShare = pending.file !== undefined && typeof navigator.share === "function"
    && (typeof navigator.canShare !== "function" || navigator.canShare({ files: [pending.file] }));

  const share = async () => {
    if (!pending.file) return;
    try {
      await navigator.share({ files: [pending.file] });
      closePendingFile();
    } catch (err) {
      // 공유 창에서 [취소] — 창은 그대로 둔다(다시 누를 수 있게). 그 밖의 실패는 알린다
      if ((err as Error).name !== "AbortError") setNote("저장 창을 열지 못했습니다 — 한 번 더 눌러 보거나, Safari 로 이 주소를 열어 받아 주세요.");
    }
  };

  return (
    <Modal label="파일 받기" onClose={closePendingFile} className="save-file" testId="save-file">
      <h2>파일 받기</h2>
      <p className="save-file-name" data-testid="save-file-name">
        <b>{pending.name}</b>
        {pending.size > 0 && <span className="muted"> · {formatBytes(pending.size)}</span>}
      </p>
      {pending.state === "loading" && <p className="muted loading-line" role="status">받는 중… 잠시만 기다려 주세요.</p>}
      {pending.state === "ready" && canShare && (
        <p className="hint">
          <b>[저장하기]</b>를 누르면 아이폰의 공유 창이 뜹니다 — <b>파일에 저장</b>을 고르면 파일 앱에 들어갑니다. 닫으면 보던 화면으로 돌아갑니다.
        </p>
      )}
      {pending.state === "ready" && !canShare && (
        <p className="field-error" role="alert">
          이 기기의 앱 화면에서는 파일을 저장할 수 없습니다 — Safari 에서 같은 주소로 들어와 받아 주세요.
        </p>
      )}
      {pending.state === "error" && (
        <p className="field-error" role="alert">
          {pending.error === "big"
            ? "파일이 커서 앱 화면에서는 받을 수 없습니다 — Safari 에서 같은 주소로 들어와 받아 주세요(또는 PC 에서)."
            : pending.error}
        </p>
      )}
      {note && <p className="field-error" role="alert">{note}</p>}
      <div className="form-actions">
        {pending.state === "ready" && canShare && (
          <button type="button" data-testid="save-file-share" onClick={() => void share()}>저장하기</button>
        )}
        <button type="button" className="ghost" data-testid="save-file-close" onClick={closePendingFile}>닫기</button>
      </div>
    </Modal>
  );
}
