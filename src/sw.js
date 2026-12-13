/* Custom service worker (injectManifest): precache + font caching, plus Web
   Push handlers so reminders arrive with the app closed. */
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { clientsClaim } from 'workbox-core';

self.skipWaiting();
clientsClaim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

/* Fonts are served from this site since 12 Dec 2026 (src/fonts.css); they
   used to come from Google. Cached the same way once used. The old Google
   copies are never read again, so their cache is dropped. */
registerRoute(
  ({ request, url }) => url.origin === self.location.origin && request.destination === 'font',
  new CacheFirst({
    cacheName: 'fonts',
    plugins: [new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 })],
  }),
);
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('google-fonts').catch(() => {}));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch {}
  const title = data.title || 'MacroForge';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'Time to check in on your macros.',
    icon: '/pwa-192.png',
    badge: '/pwa-192.png',
    tag: data.tag || 'macroforge-reminder',
    data: { url: '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => 'focus' in w);
      if (win) return win.focus();
      return self.clients.openWindow('/');
    }),
  );
});
