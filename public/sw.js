"use strict";

// 通知から開くページ。PeerLINEの中のページだけを受け付ける
function appUrl(value) {
  if (typeof value !== "string") return null;
  const url = new URL(value, self.registration.scope);
  return url.href.startsWith(self.registration.scope) ? url.href : null;
}

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch {}
    const url = appUrl(data.url);
    // 画面を見ているときは通知しない。再設定の結果は、そのページを開いているときだけ省く
    const onForgotPage = url?.includes("/forgot/");
    if (windows.some((client) => client.visibilityState === "visible" && (!onForgotPage || client.url === url))) return;

    const title = String(data.title || "PeerLINE").slice(0, 100);
    const body = String(data.body || "新しいメッセージがあります。").slice(0, 200);
    const roomId = typeof data.roomId === "string" ? data.roomId : null;
    const icon = typeof data.icon === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data.icon)
      ? data.icon
      : new URL("peerline.png", self.registration.scope).href;
    await self.registration.showNotification(title, {
      body,
      icon,
      tag: `peerline-${roomId || (typeof data.tag === "string" ? data.tag : "message")}`,
      data: { roomId, url },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { roomId, url: target } = event.notification.data || {};
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (target) {
      const opened = windows.find((client) => client.url === target);
      await (opened ? opened.focus() : self.clients.openWindow(target));
      return;
    }
    for (const client of windows) {
      if ("focus" in client && !client.url.includes("/forgot/")) {
        await client.focus();
        if (roomId) client.postMessage({ type: "peerline-open-room", roomId });
        return;
      }
    }
    const url = new URL("./", self.registration.scope);
    if (roomId) url.searchParams.set("openRoom", roomId);
    await self.clients.openWindow(url.href);
  })());
});
