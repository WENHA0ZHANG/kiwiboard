// kiwiboard — service worker.
// Jobs: (1) make the site installable as a PWA, (2) show the last-loaded page
// when offline, (3) display Web Push notifications.
//
// Deliberately conservative so it can't serve a stale dashboard: only this
// site's pages and the files of its languages (lang/) are handled,
// network-first. API calls (workers.dev), CDN scripts and images are never
// intercepted or cached.
//
// Kill switch: if this ever misbehaves, replace this file with one whose
// activate handler calls `self.registration.unregister()` and redeploy.

const SHELL_CACHE = "pt-shell-v1";
const PRECACHE = ["/", "/manifest.webmanifest", "/favicon.svg", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("pt-") && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const isPage = req.mode === "navigate";
  if (!isPage && !url.pathname.startsWith("/lang/")) return;
  const key = isPage ? "/" : url.pathname;   // a language without its ?v=

  event.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      if (fresh.ok && url.pathname === key) {
        const cache = await caches.open(SHELL_CACHE);
        await cache.put(key, fresh.clone());
      }
      return fresh;
    } catch {
      return (await caches.match(key)) || Response.error();
    }
  })());
});

// ── Web Push ────────────────────────────────────────────────────────────────
// Payload (JSON, sent by the Worker): { title, body, url, tag, id }; id is its
// number in the user's list of notifications. Open pages hear when one arrives
// (the bell counts it) and when one is opened (it is marked as read).
const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || "kiwiboard", {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.tag || "poortrader",
      renotify: Boolean(data.tag),
      data: { url: data.url || "/", id: data.id },
    }),
    windows().then((wins) => { for (const w of wins) w.postMessage({ type: "alert" }); }),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, id } = event.notification.data || {};
  const target = new URL(url || "/", self.location.origin);
  event.waitUntil((async () => {
    for (const w of await windows()) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        if (id) w.postMessage({ type: "opened", id });
        return "navigate" in w ? w.navigate(target.href) : undefined;
      }
    }
    if (id) target.searchParams.set("alert", id);
    return self.clients.openWindow(target.href);
  })());
});
