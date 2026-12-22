'use strict';
/* SKP service worker — offline shell + asset cache. API and uploads always go to network. */
const SHELL_CACHE = 'skp-shell-v1';
const ASSET_CACHE = 'skp-assets-v1';
const SHELL = ['/', '/styles.css', '/app.js', '/icons/icon-192.png', '/icons/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL).catch(() => undefined)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (ev) => {
  if (ev.data === 'SKIP_WAITING') self.skipWaiting();
});

function isBypassed(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/media/') ||
    url.pathname.startsWith('/admin') ||
    url.pathname === '/sw.js'
  );
}

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassed(url)) return;

  /* navigations: network first, fall back to cached shell when offline */
  if (req.mode === 'navigate') {
    ev.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put('/', copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('/').then((hit) => hit || offlinePage()))
    );
    return;
  }

  /* static assets: cache first, refresh in background */
  ev.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(ASSET_CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || net;
    })
  );
});

function offlinePage() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>SKP — Offline</title>' +
      '<body style="margin:0;font-family:system-ui,sans-serif;background:#14061F;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center">' +
      '<div style="padding:24px"><div style="font-size:42px;font-weight:800;background:linear-gradient(90deg,#7C3AED,#E6007E);-webkit-background-clip:text;background-clip:text;color:transparent">SKP</div>' +
      '<p style="opacity:.85;margin:12px 0 18px">You are offline. Check your connection and try again.</p>' +
      '<button onclick="location.reload()" style="background:#E6007E;color:#fff;border:0;border-radius:999px;padding:12px 22px;font-weight:700">Retry</button></div></body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
