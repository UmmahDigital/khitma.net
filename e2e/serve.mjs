import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Serves the e2e build like Firebase Hosting does: real files first, then index.html for app routes.
const root = fileURLToPath(new URL('../dist/khitma-e2e/', import.meta.url));
const port = Number(process.env.E2E_PORT || 4300);

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

// For e2e/tests/updates.spec.ts: /ngsw-worker.js can be a stand-in for the service worker the app had until November
// 2026, which served an old release from the phone (switched with /__e2e/old-worker?on=1 or 0).
let oldWorker = false;
const OLD_WORKER = `
const CACHE = 'ngsw:/:1:assets:app:cache';
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.put('/', new Response(
    '<!doctype html><title>old release</title><p id="old-release">An old release, from the phone</p>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match('/')));
  }
});
`;

async function resolveFile(urlPath) {
  const candidate = normalize(join(root, urlPath));
  if (!candidate.startsWith(root.endsWith(sep) ? root : root + sep)) {
    return null;
  }
  try {
    const info = await stat(candidate);
    return info.isDirectory() ? join(candidate, 'index.html') : candidate;
  } catch {
    return join(root, 'index.html');
  }
}

createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (urlPath === '/__e2e/old-worker') {
    oldWorker = new URL(req.url, 'http://localhost').searchParams.get('on') === '1';
    res.writeHead(204).end();
    return;
  }
  if (oldWorker && urlPath === '/ngsw-worker.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(OLD_WORKER);
    return;
  }
  const file = await resolveFile(urlPath);
  if (!file) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Serving ${root} on http://localhost:${port}`);
});
