'use strict';

const net = require('node:net');

function isLoopback(host) {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase();
  return value === 'localhost' || value === '127.0.0.1' || value === '::1';
}

function isPrivateAddress(host) {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (isLoopback(value)) return true;
  if (net.isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIP(value) === 6) {
    return /^f[cd]/.test(value) || /^fe[89ab]/.test(value);
  }
  return false;
}

function isLocalHostname(host) {
  return /^[a-z0-9][a-z0-9-]{0,62}(?:\.local)?$/i.test(host) && !host.endsWith('-');
}

function normalizeServer(input) {
  if (typeof input !== 'string') throw new Error('Informe IP ou hostname do servidor.');
  const raw = input.trim();
  if (!raw || raw.length > 255 || /[\s\\]/.test(raw)) throw new Error('Endereço do servidor inválido.');
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(candidate); } catch { throw new Error('Endereço do servidor inválido.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use apenas endereço e porta, sem caminho ou credenciais.');
  }
  if (!isPrivateAddress(host) && !isLocalHostname(host)) {
    throw new Error('O servidor deve estar no próprio computador ou na rede local.');
  }
  if (url.protocol === 'http:' && !isLoopback(host)) {
    throw new Error('A rede local exige HTTPS com certificado confiável.');
  }
  return url.origin;
}

function normalizeStation(input) {
  if (typeof input !== 'string') throw new Error('Identifique a estação.');
  const station = input.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(station)) {
    throw new Error('Identificação: 2 a 32 letras, números ou hífens.');
  }
  return station;
}

function normalizePairKey(input) {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.trim())) {
    throw new Error('Chave de pareamento inválida; informe os 43 caracteres fornecidos pelo servidor.');
  }
  return input.trim();
}

function classifyHealth(response, networkAvailable = true) {
  if (!networkAvailable) return 'network_unavailable';
  if (!response) return 'server_unavailable';
  if (response.server === 'available' && response.database === 'unavailable') return 'database_unavailable';
  if (response.server === 'available' && response.database === 'available') return 'available';
  return 'server_unavailable';
}

function isAllowedRequest(requestUrl, serverOrigin) {
  try {
    const url = new URL(requestUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin === serverOrigin;
    if (url.protocol === 'blob:') return url.origin === serverOrigin;
    if (url.protocol === 'data:') return true;
    if (url.protocol === 'tr-control:') return url.hostname === 'terminal' &&
      ['/config.html', '/config.js', '/style.css', '/unavailable.html'].includes(url.pathname);
    return false;
  } catch { return false; }
}

module.exports = { isLoopback, isPrivateAddress, normalizeServer, normalizeStation, normalizePairKey, classifyHealth, isAllowedRequest };
