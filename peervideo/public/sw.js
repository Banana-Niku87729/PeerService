"use strict";

// DMの通知。通信やキャッシュには関わらない
const scope = self.registration.scope;
const inScope = (value) => {
  try {
    const { href } = new URL(value, scope);
    return href.startsWith(scope) ? href : scope;
  } catch {
    return scope;
  }
};
const openPages = async () => (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => c.url.startsWith(scope));

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => event.waitUntil((async () => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch {}
  const title = String(data.title || "PeerVIDEO").slice(0, 100);
  const body = String(data.body || "新しいメッセージがあります。").slice(0, 200);
  const url = inScope(data.url || "");
  // 画面を見ているときは、通知の代わりに画面の中で知らせる
  const visible = (await openPages()).filter((c) => c.visibilityState === "visible");
  if (visible.length) return visible.forEach((c) => c.postMessage({ type: "dm", title, body, url }));
  await self.registration.showNotification(title, {
    body, data: { url }, tag: String(data.tag || "dm"), renotify: true, icon: new URL("peervideo-192.png", scope).href,
  });
})()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = inScope(event.notification.data?.url || "");
    const [page] = await openPages();
    if (!page) return self.clients.openWindow(url);
    page.postMessage({ type: "open", url });
    await page.focus();
  })());
});
