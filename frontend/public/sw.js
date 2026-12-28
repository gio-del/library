'use strict';
// Only the «Server unreachable» page is cached; never /api/* or covers (data behind login).
// If the list of files changes, change the cache name.
const CACHE = 'library-v5';
const FILES = ['/offline.html', '/offline.css', '/offline.js', '/emblem.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  // the offline page needs its own files too, not only itself
  const { pathname } = new URL(e.request.url);
  const file = e.request.mode === 'navigate' ? '/offline.html' : FILES.includes(pathname) && pathname;
  if (file) e.respondWith(fetch(e.request).catch(() => caches.match(file)));
});
