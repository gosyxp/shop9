import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.start_url, '/');
for (const size of [192, 512]) {
  const icon = new URL(`../public/icon-${size}.png`, import.meta.url);
  assert.ok((await stat(icon)).size > 0);
  const metadata = await sharp(fileURLToPath(icon)).metadata();
  assert.equal(metadata.width, size);
  assert.equal(metadata.height, size);
}
const offline = await readFile(new URL('../public/offline.html', import.meta.url), 'utf8');
assert.match(offline, /Você está sem conexão/);
assert.match(offline, /\/icon-192\.png/);

const listeners = new Map();
let cachedPaths = [];
const offlineResponse = { status: 200, text: async () => 'offline' };
const context = {
  self: {
    addEventListener: (name, handler) => listeners.set(name, handler),
    skipWaiting: () => {},
    clients: { claim: () => Promise.resolve() },
  },
  caches: {
    open: async () => ({ addAll: async paths => { cachedPaths = paths; } }),
    keys: async () => [],
    match: async path => path === '/offline.html' ? offlineResponse : undefined,
  },
  fetch: async () => { throw new Error('sem conexão'); },
};
runInNewContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
let installPromise;
listeners.get('install')({ waitUntil: promise => { installPromise = promise; } });
await installPromise;
assert.ok(cachedPaths.includes('/offline.html'));
assert.ok(cachedPaths.includes('/icon-192.png'));
let fetchPromise;
listeners.get('fetch')({ request: { mode: 'navigate', method: 'GET' }, respondWith: promise => { fetchPromise = promise; } });
assert.equal(await (await fetchPromise).text(), 'offline');
let intercepted = false;
listeners.get('fetch')({ request: { mode: 'no-cors', method: 'POST' }, respondWith: () => { intercepted = true; } });
assert.equal(intercepted, false);
console.log('PWA: manifesto, ícones 192/512, cache de marca e fallback offline de navegação aprovados.');
