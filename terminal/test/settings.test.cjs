'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeServer, normalizeStation, normalizePairKey, isPrivateAddress, classifyHealth, isAllowedRequest } = require('../settings.cjs');

test('loopback HTTP and private HTTPS are accepted', () => {
  assert.equal(normalizeServer('http://127.0.0.1:3107'), 'http://127.0.0.1:3107');
  assert.equal(normalizeServer('192.168.1.20:3443'), 'https://192.168.1.20:3443');
  assert.equal(normalizeServer('caixa.local:3443'), 'https://caixa.local:3443');
  assert.equal(normalizeServer('SERVIDOR:3443'), 'https://servidor:3443');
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
