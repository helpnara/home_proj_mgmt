/**
 * 가정용 TODO 50 — 홈 화면에 추가한 앱(아이폰 · 아이패드)에서 파일 받기.
 *
 * 홈 화면 앱에는 주소창도 뒤로 단추도 없다. 파일 주소로 그냥 가면(브라우저가 하던 "내려받기") 화면이 그 파일의 미리보기로 바뀐 채
 * **돌아올 단추가 없다**(2026-12-19 사용자: 전체 백업을 받은 뒤 나갈 방법이 없음). 그래서 이 모드에서는 화면을 옮기지 않는다:
 * 파일을 앱 안에서 받아 두고(`fetch`), 사용자가 [저장하기]를 누르면 아이폰의 공유 창(파일에 저장 · 메일 …)을 띄운다.
 *
 * * 공유 창은 **사용자가 누른 순간**에만 뜰 수 있다 — 그래서 받아 둔 뒤에 단추를 따로 둔다(`SaveFileDialog`).
 * * 다른 곳(브라우저 · 안드로이드 · PC)은 손대지 않는다: `saveFile` 이 false 를 주면 부르는 쪽이 하던 대로 한다.
 */

/** 홈 화면에 추가한 앱으로 열렸나 — 아이폰 · 아이패드만 이 표시를 준다 */
export function inHomeScreenApp(): boolean {
  return typeof navigator !== "undefined" && (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** 앱 안에 받아 둘 수 있는 크기 — 넘으면 Safari 로 받으라고 안내한다(휴대폰의 메모리에 통째로 올려야 한다) */
export const SAVE_MAX_BYTES = 300 * 1024 * 1024;

export interface PendingFile {
  url: string;
  state: "loading" | "ready" | "error";
  name: string;
  size: number;
  file?: File;
  error?: string;
}

type Listener = (pending: PendingFile | null) => void;
const listeners = new Set<Listener>();
let current: PendingFile | null = null;
let ticket = 0;

function publish(next: PendingFile | null): void {
  current = next;
  for (const listener of listeners) listener(next);
}

export function onPendingFile(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

export function closePendingFile(): void {
  ticket += 1;
  publish(null);
}

/** 답의 머리글(Content-Disposition)에서 파일 이름 — 한글 이름은 `filename*=UTF-8''…` 로 온다 */
export function nameFromHeader(header: string | null, fallback: string): string {
  const text = header ?? "";
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(text);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* 아래로 */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(text);
  return plain ? plain[1].trim() : fallback;
}

/**
 * 파일을 받는다. 홈 화면 앱이면 앱 안에 받아 두고 창(`SaveFileDialog`)을 띄운 뒤 **true** — 부르는 쪽은 하던 일(링크 따라가기)을 멈춘다.
 * 그 밖에는 아무것도 하지 않고 **false**.
 */
export function saveFile(url: string, hint: { name?: string; size?: number } = {}): boolean {
  if (!inHomeScreenApp()) return false;
  const mine = (ticket += 1);
  const fallback = hint.name || decodeURIComponent(url.split("?")[0].split("/").pop() || "파일");
  if ((hint.size ?? 0) > SAVE_MAX_BYTES) {
    publish({ url, state: "error", name: fallback, size: hint.size ?? 0, error: "big" });
    return true;
  }
  publish({ url, state: "loading", name: fallback, size: hint.size ?? 0 });
  void (async () => {
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) {
        const detail = await response.json().then((body: { detail?: string }) => body.detail).catch(() => "");
        throw new Error(detail || `받지 못했습니다(${response.status}).`);
      }
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > SAVE_MAX_BYTES) {
        if (mine === ticket) publish({ url, state: "error", name: fallback, size: declared, error: "big" });
        return;
      }
      const name = nameFromHeader(response.headers.get("content-disposition"), fallback);
      const blob = await response.blob();
      if (mine !== ticket) return;   // 그사이 닫았거나 다른 파일을 눌렀다
      publish({ url, state: "ready", name, size: blob.size, file: new File([blob], name, { type: blob.type || "application/octet-stream" }) });
    } catch (err) {
      if (mine === ticket) publish({ url, state: "error", name: fallback, size: 0, error: (err as Error).message || "받지 못했습니다." });
    }
  })();
  return true;
}
