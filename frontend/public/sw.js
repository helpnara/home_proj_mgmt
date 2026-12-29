/* 느린 가족 — 휴대폰 알림을 받는 일꾼 (가정용 TODO 109).
   화면을 저장해 두지 않는다(캐시 없음) — 알림을 받아 띄우고, 누르면 그 글을 여는 일만 한다. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  // 받은 알림은 반드시 띄운다 — 띄우지 않으면 아이폰이 이 기기의 알림을 끊는다
  event.waitUntil(
    self.registration.showNotification(data.title || "느린 가족", {
      body: data.body || "",
      tag: data.tag || undefined,
      data: { url: data.url || "/" },
      icon: "/icon-180.png",
      badge: "/icon-180.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) {
          await client.focus();
          client.postMessage({ type: "open", url });   // 열려 있는 화면이 그 글로 간다
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(url);
    })(),
  );
});
