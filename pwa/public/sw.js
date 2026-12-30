const CACHE_NAME = "cloud-soul-shell-v35";
const SHELL_ASSETS = [
  "/",
  "/styles.css",
  "/app.js",
  "/theme-studio.js",
  "/manifest.webmanifest",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never cache dynamic JSON API calls in the shell cache
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && url.origin === self.location.origin) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((hit) =>
          hit || (request.mode === "navigate" ? caches.match("/") : undefined)
        )
      )
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }
  const preview = data?.privacyMode === "preview";
  const named = preview || data?.privacyMode === "persona_only";
  const title = named && typeof data.title === "string" && data.title.trim() ? data.title.trim() : "CloudSoul";
  const body = preview && typeof data.body === "string" && data.body.trim()
    ? data.body.trim() : "有一条新的陪伴消息。";
  const url = preview && typeof data.url === "string" && data.url.startsWith("/?") ? data.url : "/";
  const tag = preview && typeof data.tag === "string" ? data.tag : "cloudsoul-proactive";
  const icon = "/icons/icon-192.png";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge: "/icons/icon-192.png",
      tag,
      renotify: true,
      data: {
        url,
        personaId: preview && typeof data.personaId === "string" ? data.personaId : "",
        sessionId: preview && typeof data.sessionId === "string" ? data.sessionId : ""
      }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl =
    typeof notifData.url === "string" && notifData.url.startsWith("/") ? notifData.url : "/";
  const personaId = typeof notifData.personaId === "string" ? notifData.personaId : "";
  const sessionId = typeof notifData.sessionId === "string" ? notifData.sessionId : "";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(self.location.origin) && "focus" in client) {
          client.postMessage({
            type: "CLOUDSOUL_OPEN_SESSION",
            personaId,
            sessionId,
            url: targetUrl
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
