import { gzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';

const target = process.argv[2] ?? 'http://localhost:3000/login';
const times = [];
let html = '';
let response;
for (let i = 0; i < 6; i++) {
  const started = performance.now();
  response = await fetch(target, { cache: 'no-store' });
  html = await response.text();
  if (i > 0) times.push(Math.round(performance.now() - started));
}
const scripts = [...new Set([...html.matchAll(/<script[^>]+src="([^"]+\.js(?:\?[^"]*)?)"/g)].map(match => match[1]))];
let bytes = 0;
let gzipBytes = 0;
for (const src of scripts) {
  const asset = await fetch(new URL(src, target));
  if (!asset.ok) throw new Error(`Asset JS indisponível: HTTP ${asset.status}`);
  const body = Buffer.from(await asset.arrayBuffer());
  bytes += body.length;
  gzipBytes += gzipSync(body).length;
}
times.sort((a,b) => a-b);
console.log(JSON.stringify({
  route: new URL(target).pathname,
  status: response.status,
  warmLocalMs: times,
  warmLocalMedianMs: times[Math.floor(times.length / 2)],
  initialScriptCount: scripts.length,
  initialScriptBytes: bytes,
  initialScriptGzipBytes: gzipBytes,
  securityHeaders: {
    nosniff: response.headers.get('x-content-type-options'),
    frame: response.headers.get('x-frame-options'),
    referrer: response.headers.get('referrer-policy'),
  },
}, null, 2));
