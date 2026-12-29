import { api } from "./api";

/**
 * 휴대폰 알림(웹 푸시) — 이 기기에서 켜고 끄기 (가정용 TODO 109).
 *
 * 아이폰 · 아이패드는 **홈 화면에 추가한 앱**에서만 된다(iOS 16.4 부터, 사파리 탭에서는 안 된다). 권한은 사람이 단추를 눌렀을 때만
 * 물을 수 있다 — 그래서 `enablePush` 는 서버에 묻기 전에 권한부터 묻는다(그 사이에 기다리면 "누른 것" 으로 쳐 주지 않는다).
 */
export type PushSupport = "ok" | "need-install" | "insecure" | "unsupported";

export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return "insecure";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIos() && !isStandalone() ? "need-install" : "unsupported";
  return "ok";
}

function keyBytes(key: string): Uint8Array {
  const text = atob(key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (key.length % 4)) % 4));
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

/** 이 기기의 구독 주소 — 켜지 않았으면 "" */
export async function currentEndpoint(): Promise<string> {
  if (pushSupport() !== "ok") return "";
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return (await registration?.pushManager.getSubscription())?.endpoint ?? "";
  } catch {
    return "";
  }
}

/** 이 기기에서 알림을 켠다. `key` 는 서버 공개 열쇠(창을 열 때 미리 받아 둔 것) */
export async function enablePush(key: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(permission === "denied" ? "DENIED" : "알림을 허용하지 않았습니다 — 다시 눌러 [허용] 을 골라 주세요.");
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource };
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe(options);
    } catch (error) {
      // 예전 서버 열쇠로 만든 구독이 남아 있으면 지우고 다시
      await (await registration.pushManager.getSubscription())?.unsubscribe();
      subscription = await registration.pushManager.subscribe(options).catch(() => { throw error; });
    }
  }
  const keys = subscription.toJSON().keys ?? {};
  await api.pushSubscribe({ endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh ?? "", auth: keys.auth ?? "" }, ua: navigator.userAgent });
}

/** 이 기기의 알림을 끈다 */
export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe().catch(() => undefined);
  await api.pushUnsubscribe(endpoint);
}

/** 알림을 누르면 일꾼(sw.js)이 "이 주소를 열어라" 고 알려 준다 — 열려 있는 화면이 그 글로 간다 */
export function listenPushOpen(): void {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data as { type?: string; url?: string } | null;
    if (data?.type !== "open" || !data.url) return;
    try {
      const target = new URL(data.url, window.location.origin);
      if (target.origin === window.location.origin) window.location.hash = target.hash || "#/";
    } catch { /* 주소가 이상하면 그대로 둔다 */ }
  });
}
