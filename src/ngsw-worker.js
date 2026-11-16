// Until November 2026 the app had a service worker (Angular's), which served it from the phone, so a phone could stay on
// an old release for weeks. A phone that installed it looks here for a newer one whenever the app is opened, and gets
// this one, which removes it: it deletes the old worker's caches, unregisters, and reloads the app's pages the old
// worker was serving, which then come from the server, in the current release. Keep this file (README, "Updates").
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (names) {
        return Promise.all(
          names
            .filter(function (name) {
              return /^ngsw:/.test(name);
            })
            .map(function (name) {
              return caches.delete(name);
            })
        );
      })
      .then(function () {
        return self.registration.unregister();
      })
      .then(function () {
        // Only the pages this worker controls: the ones the old worker was serving.
        return self.clients.matchAll({ type: 'window' });
      })
      .then(function (pages) {
        return Promise.all(
          pages.map(function (page) {
            return typeof page.navigate === 'function' ? page.navigate(page.url).catch(function () {}) : null;
          })
        );
      })
  );
});
