/*
 * 栖岛的 Service Worker。
 *
 * 处理网页本地通知的点击跳转。
 * **不注册 fetch 事件**，所以它不缓存、不拦截任何请求 ——
 * 避免干扰平台的预览注入与品牌脚本，也不会让页面变旧。
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
