'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeServer, normalizeStation, normalizePairKey, isPrivateAddress, classifyHealth, isAllowedRequest, isPdfPreview } = require('../settings.cjs');

test('loopback HTTP and private HTTPS are accepted', () => {
  assert.equal(normalizeServer('http://127.0.0.1:3107'), 'http://127.0.0.1:3107');
  assert.equal(normalizeServer('192.168.1.20:3443'), 'https://192.168.1.20:3443');
  assert.equal(normalizeServer('caixa.local:3443'), 'https://caixa.local:3443');
  assert.equal(normalizeServer('SERVIDOR:3443'), 'https://servidor:3443');
});

test('PDF previews keep labels POST and commercial document GET on the configured server', () => {
  const id = 'efccf0c1-541e-4908-bedd-16340e042130';
  for (const origin of ['http://127.0.0.1:3107', 'https://servidor.local:3443']) {
    const base = origin + '/app/' + id + '/' + id;
    const labels = base + '/products/labels/pdf';
    const postBody = { contentType: 'application/x-www-form-urlencoded' };
    assert.ok(isPdfPreview({ url: labels, postBody }, origin));
    assert.equal(isPdfPreview({ url: labels }, origin), false);
    for (const kind of ['orders', 'quotes']) {
      const url = base + '/' + kind + '/' + id + '/pdf';
      assert.ok(isPdfPreview({ url }, origin));
      assert.equal(isPdfPreview({ url, postBody }, origin), false);
      for (const invalid of [url + '?download=1', url + '#page=1', url.replace(origin, 'https://outro.local'),
        url.replace(id, 'invalid'), url.replace('/pdf', '/edit'), url.replace('://', '://user@'),
        base + '/products/' + id + '/pdf', 'file:///doc.pdf', 'about:blank', 'https://wa.me/']) {
        assert.equal(isPdfPreview({ url: invalid }, origin), false, invalid);
      }
    }
  }
});

test('public, insecure remote and credential-bearing URLs are rejected', () => {
  for (const value of ['https://example.com', 'https://1.1.1.1', 'http://192.168.1.20:3107',
    'https://user:password@servidor.local', 'https://servidor.local/app', 'file:///tmp/app']) {
    assert.throws(() => normalizeServer(value), value);
  }
});

test('private address ranges are bounded', () => {
  assert.equal(isPrivateAddress('172.16.0.1'), true);
  assert.equal(isPrivateAddress('172.31.255.254'), true);
  assert.equal(isPrivateAddress('172.32.0.1'), false);
  assert.equal(isPrivateAddress('192.169.1.1'), false);
});

test('station label and status categories', () => {
  assert.equal(normalizeStation(' caixa-01 '), 'CAIXA-01');
  assert.throws(() => normalizeStation('x'));
  assert.equal(classifyHealth(null, false), 'network_unavailable');
  assert.equal(classifyHealth(null), 'server_unavailable');
  assert.equal(classifyHealth({ server: 'available', database: 'unavailable' }), 'database_unavailable');
  assert.equal(classifyHealth({ server: 'available', database: 'available' }), 'available');
});

test('pairing key requires the generated 256-bit base64url format', () => {
  assert.equal(normalizePairKey('A'.repeat(43)), 'A'.repeat(43));
  assert.throws(() => normalizePairKey('short'));
  assert.throws(() => normalizePairKey('A'.repeat(42) + '/'));
});

test('remote requests, WebSockets and local file access are blocked', () => {
  const origin = 'https://servidor.local:3443';
  assert.equal(isAllowedRequest(`${origin}/pdv`, origin), true);
  assert.equal(isAllowedRequest('https://outro.local:3443/api', origin), false);
  assert.equal(isAllowedRequest('wss://outro.local/socket', origin), false);
  assert.equal(isAllowedRequest('wss://servidor.local:3443/socket', origin), false);
  assert.equal(isAllowedRequest('file:///C:/Windows/win.ini', origin), false);
  assert.equal(isAllowedRequest('tr-control://terminal/unavailable.html', origin), true);
});
