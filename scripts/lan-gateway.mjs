import { createHash, createPrivateKey, createPublicKey, timingSafeEqual, X509Certificate } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import https from 'node:https';
import http from 'node:http';

const maxBodyBytes = 10 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const keyPattern = /^[A-Za-z0-9_-]{43}$/;

function privateIpv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

function localHostname(hostname) {
  return hostname !== 'localhost' && /^[a-z0-9][a-z0-9-]{0,62}(?:\.local)?$/i.test(hostname) && !hostname.endsWith('-');
}

export function validateConfig(value, { interfaces = networkInterfaces() } = {}) {
  if (!value || typeof value !== 'object') throw new Error('Configuração LAN ausente.');
  const bindAddress = String(value.bindAddress || '').trim();
  const testOnly = value.testOnly === true;
  if (!privateIpv4(bindAddress) && !(testOnly && bindAddress === '127.0.0.1')) {
    throw new Error('Escolha um IPv4 privado específico; 0.0.0.0 e IP público são recusados.');
  }
  const assigned = Object.values(interfaces).flat().some(item => item?.address === bindAddress);
  if (!assigned && !(testOnly && bindAddress === '127.0.0.1')) {
    throw new Error('O IP LAN não pertence a uma interface deste computador.');
  }
  const hostname = String(value.hostname || '').trim().toLowerCase();
  if (hostname !== bindAddress && !localHostname(hostname)) {
    throw new Error('Hostname LAN inválido. Use nome local ou o IP selecionado.');
  }
  const port = Number(value.port);
  const upstreamPort = Number(value.upstreamPort);
  if (![port, upstreamPort].every(n => Number.isInteger(n) && n >= 1024 && n <= 65535) || port === upstreamPort) {
    throw new Error('Portas LAN/HTTP inválidas ou iguais.');
  }
  for (const name of ['certificateFile', 'privateKeyFile', 'registryFile', 'logFile']) {
    if (typeof value[name] !== 'string' || !isAbsolute(value[name])) throw new Error(`${name} deve ser absoluto.`);
  }
  const certificate = readFileSync(value.certificateFile);
  const privateKey = readFileSync(value.privateKeyFile);
  const x509 = new X509Certificate(certificate);
  const certificateKey = x509.publicKey.export({ type: 'spki', format: 'der' });
  const suppliedKey = createPublicKey(createPrivateKey(privateKey)).export({ type: 'spki', format: 'der' });
  if (!certificateKey.equals(suppliedKey)) throw new Error('Certificado e chave privada não correspondem.');
  if (Date.parse(x509.validFrom) > Date.now() || Date.parse(x509.validTo) <= Date.now()) {
    throw new Error('Certificado LAN fora da validade.');
  }
  const match = isIP(hostname) ? x509.checkIP(hostname) : x509.checkHost(hostname);
  if (!match) throw new Error('Certificado não cobre o hostname/IP LAN configurado.');
  const registry = readRegistry(value.registryFile);
  if (!Array.isArray(registry.devices)) throw new Error('Cadastro de terminais inválido.');
  appendFileSync(value.logFile, '');
  return {
    bindAddress, hostname, port, upstreamPort, testOnly,
    certificate, privateKey,
    registryFile: value.registryFile, logFile: value.logFile,
    origin: `https://${hostname}:${port}`
  };
}

function readRegistry(file) {
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (!value || !Array.isArray(value.devices)) throw new Error('Cadastro de terminais inválido.');
  return value;
}

function stationFor(req, config) {
  const id = req.headers['x-tr-control-station-id'];
  const key = req.headers['x-tr-control-station-key'];
  if (typeof id !== 'string' || !uuid.test(id) || typeof key !== 'string' || !keyPattern.test(key)) return null;
  const entry = readRegistry(config.registryFile).devices.find(item => item.id === id && item.active === true);
  if (!entry || !uuid.test(entry.branchId) || typeof entry.keyHash !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(entry.keyHash)) return null;
  const actual = createHash('sha256').update(key).digest();
  return timingSafeEqual(actual, Buffer.from(entry.keyHash, 'hex')) ? entry : null;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function record(config, req, status, stationId = null) {
  const pathname = new URL(req.url, 'https://local.invalid').pathname;
  appendFileSync(config.logFile, `${JSON.stringify({
    atUtc: new Date().toISOString(), remoteAddress: req.socket.remoteAddress,
    stationId, method: req.method, path: pathname, status
  })}\n`);
}

export function createGateway(config) {
  const expectedHost = `${config.hostname}:${config.port}`;
  const failedAttempts = new Map();
  const server = https.createServer({ key: config.privateKey, cert: config.certificate, minVersion: 'TLSv1.2' }, (req, res) => {
    let station = null;
    const finish = (status, body) => { sendJson(res, status, body); record(config, req, status, station?.id); };
    try {
      const hostHeaders = req.rawHeaders.filter((item, index) => index % 2 === 0 && item.toLowerCase() === 'host');
      if (hostHeaders.length !== 1 || req.headers.host?.toLowerCase() !== expectedHost ||
          !req.url.startsWith('/') || req.url.startsWith('//')) {
        finish(421, { code: 'invalid_host' }); return;
      }
      if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        finish(405, { code: 'method_not_allowed' }); return;
      }
      if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== config.origin) {
        finish(403, { code: 'invalid_origin' }); return;
      }
      if (req.url === '/tr-control/health' && req.method === 'GET') {
        finish(200, { gateway: 'available', mode: 'lan' }); return;
      }
      station = stationFor(req, config);
      if (!station) {
        const remote = req.socket.remoteAddress || 'unknown';
        const current = failedAttempts.get(remote);
        const attempts = current && current.until > Date.now() ? current.count + 1 : 1;
        failedAttempts.set(remote, { count: attempts, until: Date.now() + 60_000 });
        if (failedAttempts.size > 1000) {
          for (const [address, value] of failedAttempts) if (value.until <= Date.now()) failedAttempts.delete(address);
          while (failedAttempts.size > 1000) failedAttempts.delete(failedAttempts.keys().next().value);
        }
        finish(attempts > 20 ? 429 : 401, { code: attempts > 20 ? 'too_many_attempts' : 'station_not_authorized' });
        return;
      }
      if (req.url === '/tr-control/device/status' && req.method === 'GET') {
        finish(200, { stationId: station.id, stationName: station.name, branchId: station.branchId }); return;
      }
      const length = Number(req.headers['content-length'] || 0);
      if (!Number.isFinite(length) || length > maxBodyBytes) { finish(413, { code: 'body_too_large' }); return; }
      const headers = { ...req.headers };
      const connectionTokens = String(req.headers.connection || '').split(',').map(value => value.trim().toLowerCase());
      for (const name of connectionTokens) delete headers[name];
      for (const name of ['connection', 'proxy-connection', 'keep-alive', 'transfer-encoding', 'upgrade',
        'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port',
        'x-forwarded-prefix', 'x-real-ip', 'x-original-host', 'x-original-url', 'x-rewrite-url',
        'x-tr-control-station-key', 'x-tr-control-station-id', 'x-tr-control-terminal-id',
        'x-tr-control-branch-id', 'x-tr-control-gateway']) delete headers[name];
      headers.host = expectedHost;
      headers['x-forwarded-proto'] = 'https';
      headers['x-forwarded-host'] = expectedHost;
      headers['x-tr-control-terminal-id'] = station.id;
      headers['x-tr-control-branch-id'] = station.branchId;
      if (config.gatewayToken) headers['x-tr-control-gateway'] = config.gatewayToken;
      const upstream = http.request({ hostname: '127.0.0.1', port: config.upstreamPort,
        path: req.url, method: req.method, headers, timeout: 15000 }, answer => {
        const responseHeaders = { ...answer.headers };
        if (responseHeaders['set-cookie']) {
          responseHeaders['set-cookie'] = responseHeaders['set-cookie'].map(cookie =>
            /(?:^|;)\s*secure(?:;|$)/i.test(cookie) ? cookie : `${cookie}; Secure`);
        }
        delete responseHeaders.connection;
        delete responseHeaders['transfer-encoding'];
        res.writeHead(answer.statusCode || 502, responseHeaders);
        answer.pipe(res);
        record(config, req, answer.statusCode || 502, station.id);
      });
      upstream.on('error', () => { if (!res.headersSent) finish(502, { code: 'server_unavailable' }); else res.destroy(); });
      let received = 0;
      req.on('data', chunk => {
        received += chunk.length;
        if (received > maxBodyBytes) {
          req.unpipe(upstream);
          upstream.destroy();
          if (!res.headersSent) finish(413, { code: 'body_too_large' });
          req.resume();
        }
      });
      req.pipe(upstream);
    } catch {
      if (!res.headersSent) finish(503, { code: 'gateway_unavailable' });
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
  server.on('upgrade', (req, socket) => { record(config, req, 426); socket.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n'); });
  return server;
}

export async function startGateway(config) {
  const server = createGateway(config);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.bindAddress, resolve);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const configFile = process.argv[2];
  if (!configFile || !isAbsolute(configFile)) throw new Error('Informe caminho absoluto de lan.json.');
  const config = validateConfig(JSON.parse(readFileSync(configFile, 'utf8')));
  if (process.argv.includes('--check')) console.log(`LAN configurada para ${config.origin} em ${config.bindAddress}.`);
  else startGateway(config).then(() => console.log(`Gateway LAN em ${config.origin}.`));
}
