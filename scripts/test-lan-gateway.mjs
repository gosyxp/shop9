import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { Duplex } from 'node:stream';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = process.argv[2]
  ? path.join(path.resolve(process.argv[2]), 'app', 'scripts')
  : path.dirname(fileURLToPath(import.meta.url));
const { registerDevice, revokeDevice } = await import(pathToFileURL(path.join(scriptDir, 'lan-device.mjs')));
const { startGateway, validateConfig } = await import(pathToFileURL(path.join(scriptDir, 'lan-gateway.mjs')));

const evidence = await mkdtemp(path.join(os.tmpdir(), 'tr-lan-test-'));
const certFile = path.join(evidence, 'test-cert.pem');
const keyFile = path.join(evidence, 'test-key.pem');
const caFile = path.join(evidence, 'test-ca.pem');
const caKeyFile = path.join(evidence, 'test-ca-key.pem');
const csrFile = path.join(evidence, 'test-server.csr');
const extFile = path.join(evidence, 'test-server.ext');
const registryFile = path.join(evidence, 'devices.json');
const pairFile = path.join(evidence, 'pair.json');
const logFile = path.join(evidence, 'gateway.jsonl');
const assignedLan = Object.values(os.networkInterfaces()).flat().find(item =>
  item?.family === 'IPv4' && !item.internal && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(item.address))?.address;
const openssl = process.env.TR_TEST_OPENSSL ||
  (process.platform === 'win32' ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe' : 'openssl');
function opensslRun(args) {
  const result = spawnSync(openssl, args, { windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`OpenSSL não gerou certificado sintético: ${result.stderr?.slice(-300)}`);
}
opensslRun(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKeyFile,
  '-out', caFile, '-days', '1', '-subj', '/CN=TR-Control-R14-Test-CA',
  '-addext', 'basicConstraints=critical,CA:TRUE',
  '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
opensslRun(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile,
  '-out', csrFile, '-subj', '/CN=127.0.0.1']);
await writeFile(extFile, `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:tr-control.local${assignedLan ? `,IP:${assignedLan}` : ''}\n`);
opensslRun(['x509', '-req', '-in', csrFile, '-CA', caFile, '-CAkey', caKeyFile,
  '-CAcreateserial', '-out', certFile, '-days', '1', '-sha256', '-extfile', extFile]);

const stationId = randomUUID();
const branchId = randomUUID();
await registerDevice(registryFile, { stationId, name: 'CAIXA-R14', branchId }, pairFile);
const pair = JSON.parse(await readFile(pairFile, 'utf8'));
const gatewayToken = randomUUID();
const upstream = http.createServer((req, res) => {
  res.setHeader('Set-Cookie', 'local_test=1; HttpOnly; SameSite=Strict');
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/upload') {
    req.on('data', () => {});
    req.on('end', () => res.end(JSON.stringify({ received: true })));
    return;
  }
  res.end(JSON.stringify({ host: req.headers.host, terminalId: req.headers['x-tr-control-terminal-id'],
    branchId: req.headers['x-tr-control-branch-id'],
    gatewayVerified: req.headers['x-tr-control-gateway'] === gatewayToken,
    secretForwarded: Boolean(req.headers['x-tr-control-station-key']), path: req.url,
    forwarded: req.headers.forwarded, originalHost: req.headers['x-original-host'],
    leaked: req.headers['x-leak'] }));
});
await new Promise(resolve => upstream.listen(3115, '127.0.0.1', resolve));
const config = validateConfig({ testOnly: true, bindAddress: '127.0.0.1', hostname: '127.0.0.1',
  port: 3445, upstreamPort: 3115, certificateFile: certFile, privateKeyFile: keyFile,
  registryFile, logFile });
assert.throws(() => validateConfig({ testOnly: true, bindAddress: '0.0.0.0', hostname: '127.0.0.1',
  port: 3445, upstreamPort: 3115, certificateFile: certFile, privateKeyFile: keyFile,
  registryFile, logFile }), /IPv4 privado/);
assert.equal(validateConfig({ testOnly: true, bindAddress: '127.0.0.1', hostname: 'tr-control.local',
  port: 3445, upstreamPort: 3115, certificateFile: certFile, privateKeyFile: keyFile,
  registryFile, logFile }).hostname, 'tr-control.local');
assert.throws(() => validateConfig({ testOnly: true, bindAddress: '127.0.0.1', hostname: 'outro.local',
  port: 3445, upstreamPort: 3115, certificateFile: certFile, privateKeyFile: keyFile,
  registryFile, logFile }), /Certificado não cobre/);
const gateway = await startGateway({ ...config, gatewayToken });
const ca = await readFile(caFile);

function memorySocketPair() {
  let left;
  let right;
  left = new Duplex({ read() {}, write(chunk, _encoding, done) { right.push(chunk); done(); },
    final(done) { right.push(null); done(); } });
  right = new Duplex({ read() {}, write(chunk, _encoding, done) { left.push(chunk); done(); },
    final(done) { left.push(null); done(); } });
  left.remoteAddress = '127.0.0.1';
  right.remoteAddress = '127.0.0.1';
  return { client: left, server: right };
}

function request(urlPath, headers = {}, method = 'GET', trust = true, body = null) {
  return new Promise((resolve, reject) => {
    const agent = new https.Agent({ keepAlive: false });
    agent.createConnection = options => {
      const pair = memorySocketPair();
      gateway.emit('connection', pair.server);
      return tls.connect({ ...options, socket: pair.client, ca: trust ? ca : undefined,
        rejectUnauthorized: true, servername: '' });
    };
    const req = https.request({ hostname: '127.0.0.1', port: 3445, path: urlPath, method,
      ca: trust ? ca : undefined, rejectUnauthorized: true, timeout: 5000,
      agent,
      headers: { Host: '127.0.0.1:3445', ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

try {
  const stationHeaders = { 'X-TR-Control-Station-Id': stationId, 'X-TR-Control-Station-Key': pair.key };
  assert.equal((await request('/tr-control/health')).status, 200);
  assert.equal((await request('/echo')).status, 401);
  const valid = await request('/echo', stationHeaders);
  assert.equal(valid.status, 200);
  assert.equal((await request('/tr-control/device/status', stationHeaders)).body.branchId, branchId);
  assert.equal(valid.body.terminalId, stationId);
  assert.equal(valid.body.branchId, branchId);
  assert.equal(valid.body.secretForwarded, false);
  assert.equal(valid.body.gatewayVerified, true);
  const sanitized = await request('/echo', { ...stationHeaders,
    'X-TR-Control-Terminal-Id': 'forged', 'X-TR-Control-Branch-Id': randomUUID(), Forwarded: 'host=evil.local',
    'X-Original-Host': 'evil.local', Connection: 'X-Leak', 'X-Leak': 'secret' });
  assert.equal(sanitized.body.terminalId, stationId);
  assert.equal(sanitized.body.gatewayVerified, true);
  assert.equal(sanitized.body.branchId, branchId);
  assert.equal(sanitized.body.forwarded, undefined);
  assert.equal(sanitized.body.originalHost, undefined);
  assert.equal(sanitized.body.leaked, undefined);
  assert.match(valid.headers['set-cookie'][0], /; Secure$/);
  assert.equal((await request('/echo', { ...stationHeaders, Host: 'evil.local:3445' })).status, 421);
  assert.equal((await request('/echo', { ...stationHeaders, Origin: 'https://evil.local:3445' }, 'POST')).status, 403);
  assert.equal((await request('/upload', { ...stationHeaders, Origin: config.origin,
    'Transfer-Encoding': 'chunked' }, 'POST', true, Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);
  const validRegistry = await readFile(registryFile, 'utf8');
  await writeFile(registryFile, validRegistry.replace(branchId, 'invalid-branch'));
  assert.equal((await request('/echo', stationHeaders)).status, 401);
  await writeFile(registryFile, validRegistry);
  await assert.rejects(request('/echo', stationHeaders, 'GET', false), /certificate|self-signed/i);
  await revokeDevice(registryFile, stationId);
  assert.equal((await request('/echo', stationHeaders)).status, 401);
  const replacement = path.join(evidence,'replacement.json');
  await registerDevice(registryFile,{ stationId, name:'CAIXA-R14',branchId },replacement);
  const nextPair = JSON.parse(await readFile(replacement,'utf8'));
  assert.notEqual(nextPair.key,pair.key);
  assert.equal((await request('/echo',stationHeaders)).status,401);
  assert.equal((await request('/echo',{...stationHeaders,'X-TR-Control-Station-Key':nextPair.key})).status,200);
  await revokeDevice(registryFile,stationId);
  for (let attempt = 0; attempt < 19; attempt++) await request('/echo', stationHeaders);
  assert.equal((await request('/echo', stationHeaders)).status, 429);
  console.log('Gateway LAN: TLS validado, Host/Origin, cadastro, revogação, rate limit, proxy e cookie Secure aprovados.');
} finally {
  await new Promise(resolve => gateway.close(resolve));
  await new Promise(resolve => upstream.close(resolve));
}

if (assignedLan) {
  const lanConfig = validateConfig({ bindAddress: assignedLan, hostname: assignedLan,
    port: 3446, upstreamPort: 3115, certificateFile: certFile, privateKeyFile: keyFile,
    registryFile, logFile });
  const lanGateway = await startGateway(lanConfig);
  try {
    assert.equal(lanGateway.address().address, assignedLan);
    await new Promise((resolve, reject) => {
      const socket = net.connect(3446, assignedLan);
      socket.setTimeout(3000, () => socket.destroy(new Error('Conexão TCP LAN local expirou.')));
      socket.once('connect', () => { socket.end(); resolve(); });
      socket.once('error', reject);
    });
    console.log(`Bind privado ${assignedLan}: conexão TCP no mesmo computador aprovada; LAN física não testada.`);
  } finally { await new Promise(resolve => lanGateway.close(resolve)); }
} else console.log('Bind privado: sem interface IPv4 privada atribuída; teste não executado.');
