/* ARC admin console — service worker.

   Deliberately minimal. It exists so the browser can offer the console as an installable app; it does not
   cache anything and has no fetch handler, so every page, script and API call still goes straight to the
   server. That keeps a rebuilt UI visible on the next load and means a signed-out or changed-permission
   screen can never be served from a stale copy.

   It takes over at once on install and update, so a new version never waits behind an old one. To remove
   it everywhere, publish a sw.js that calls `self.registration.unregister()` in its activate event. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
