import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';

if (process.platform !== 'win32') throw new Error('Este smoke test exige Windows.');
const executable = path.resolve(process.argv[2] || 'dist/releases/0.1.0-alpha/Terminal/win-unpacked/TR Control Terminal.exe');
const profile = path.resolve(process.argv[3] || '.local-demo/r13-terminal-smoke');
const configPath = path.join(profile, 'TR Control', 'Terminal', 'config.json');
let previouslyPaired = false;
try { previouslyPaired = Boolean(JSON.parse(await readFile(configPath, 'utf8')).encryptedKey); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const port = 9331;
await mkdir(profile, { recursive: true });
await new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => server.close(resolve));
});

async function targets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
  return response.json();
}

async function until(task, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const value = await task(); if (value) return value; } catch { /* startup */ }
    await delay(250);
  }
  throw new Error('Tempo esgotado no smoke test do Terminal.');
}

async function attach(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const result = JSON.parse(event.data);
    if (!pending.has(result.id)) return;
    const callback = pending.get(result.id);
    pending.delete(result.id);
    callback(result);
  });
  return {
    evaluate(expression) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, result => result.error ? reject(new Error(result.error.message)) : resolve(result.result.result?.value));
        socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      });
    },
    close: () => socket.close()
  };
}

const child = spawn(executable, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
  env: { ...process.env, LOCALAPPDATA: profile }, windowsHide: true, stdio: 'ignore'
});
try {
  const configTarget = await until(async () => (await targets()).find(t => t.url === 'tr-control://terminal/config.html'));
  const config = await attach(configTarget);
  const title = await until(async () => {
    const current = await config.evaluate('document.title');
    return current === 'TR Control Terminal' ? current : null;
  });
  if (title !== 'TR Control Terminal') throw new Error(`Título inesperado: ${title}`);
  if (previouslyPaired) {
    await until(async () => (await config.evaluate(`document.getElementById('pair-status').textContent`)).includes('Estação pareada'));
  }
  await config.evaluate(`document.getElementById('server').value='http://127.0.0.1:3107'; document.getElementById('station').value='CAIXA-R14'; document.getElementById('save').click(); true`);
  const saved = await until(async () => (await config.evaluate(`document.getElementById('message').textContent`)).includes('Configuração salva'));
  if (!saved) throw new Error('Configuração não foi salva pela janela.');
  const settings = JSON.parse(await readFile(configPath, 'utf8'));
  if (settings.station !== 'CAIXA-R14' || settings.server !== 'http://127.0.0.1:3107') {
    throw new Error('Configuração persistida diverge da janela.');
  }
  const pairKey = 'A'.repeat(43);
  await config.evaluate(`document.getElementById('server').value='https://127.0.0.1:3445'; document.getElementById('pair-key').value='${pairKey}'; document.getElementById('save').click(); true`);
  await until(async () => (await config.evaluate(`document.getElementById('pair-status').textContent`)).includes('Estação pareada'));
  const paired = JSON.parse(await readFile(configPath, 'utf8'));
  if (paired.server !== 'https://127.0.0.1:3445' || !paired.encryptedKey ||
      paired.encryptedKey.includes(pairKey) ||
      await config.evaluate(`document.getElementById('pair-key').value`) !== '' ||
      await config.evaluate(`window.terminal.getConfig().then(value => Boolean(value.encryptedKey) || !value.paired)`)) {
    throw new Error('Pareamento não foi protegido ou a chave vazou para a interface.');
  }
  await config.evaluate(`document.getElementById('pdv').click(); true`);
  const unavailableTarget = await until(async () => (await targets()).find(t => t.url === 'tr-control://terminal/unavailable.html'), 20000);
  const unavailable = await attach(unavailableTarget);
  const unavailableTitle = await until(async () => {
    const current = await unavailable.evaluate('document.title');
    return current === 'Servidor indisponível' ? current : null;
  });
  unavailable.close();
  config.close();
  if (unavailableTitle !== 'Servidor indisponível') throw new Error('Tela de servidor indisponível não apareceu.');
  console.log('Terminal: janela, preload IPC, chave protegida, PDV e tela de indisponibilidade aprovados.');
} finally {
  child.kill();
}
