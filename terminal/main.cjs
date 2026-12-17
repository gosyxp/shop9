'use strict';

const { app, BrowserWindow, Menu, ipcMain, net: electronNet, protocol, session, safeStorage } = require('electron');
const { readFile, mkdir, rename, writeFile } = require('node:fs/promises');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dns = require('node:dns/promises');
const { Socket } = require('node:net');
const { randomUUID } = require('node:crypto');
const { normalizeServer, normalizeStation, normalizePairKey, isPrivateAddress, isLoopback, classifyHealth, isAllowedRequest, isPdfPreview } = require('./settings.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'tr-control', privileges: {
  standard: true, secure: true, supportFetchAPI: true
} }]);

const userData = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'TR Control', 'Terminal');
mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
app.setAppUserModelId('br.com.trdesign.trcontrol.terminal');

const configFile = path.join(userData, 'config.json');
const uiFiles = new Map([
  ['/config.html', ['config.html', 'text/html; charset=utf-8']],
  ['/config.js', ['config.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/unavailable.html', ['unavailable.html', 'text/html; charset=utf-8']]
]);
let configWindow = null;
let appWindow = null;
let config = null;
let mode = 'gestao';
let unavailable = false;
let retryTimer = null;
let appProfile = null;

async function handleLocalResource(request) {
  const url = new URL(request.url);
  const entry = url.hostname === 'terminal' ? uiFiles.get(url.pathname) : null;
  if (!entry) return new Response('Recurso não encontrado', { status: 404 });
  return new Response(await readFile(path.join(__dirname, 'ui', entry[0])), {
    headers: { 'Content-Type': entry[1], 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'" }
  });
}

async function loadConfig() {
  try {
    const value = JSON.parse(await readFile(configFile, 'utf8'));
    return {
      server: normalizeServer(value.server),
      station: normalizeStation(value.station),
      stationId: typeof value.stationId === 'string' && /^[0-9a-f-]{36}$/i.test(value.stationId)
        ? value.stationId : randomUUID(),
      encryptedKey: typeof value.encryptedKey === 'string' ? value.encryptedKey : null
    };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveConfig(input) {
  const server = normalizeServer(input.server);
  const pairKey = typeof input.pairKey === 'string' ? input.pairKey.trim() : '';
  let encryptedKey = config?.server === server ? config.encryptedKey : null;
  if (pairKey) {
    if (new URL(server).protocol !== 'https:') throw new Error('Pareamento exige HTTPS.');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Proteção de credenciais do Windows indisponível.');
    encryptedKey = safeStorage.encryptString(normalizePairKey(pairKey)).toString('base64');
  }
  const next = {
    server,
    station: normalizeStation(input.station),
    stationId: config?.stationId || randomUUID(),
    encryptedKey
  };
  await mkdir(userData, { recursive: true });
  const temporary = `${configFile}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await rename(temporary, configFile);
  config = next;
  return publicConfig(next);
}

function publicConfig(value) {
  return value && { server: value.server, station: value.station,
    stationId: value.stationId, paired: Boolean(value.encryptedKey) };
}

function stationHeaders(origin) {
  if (new URL(origin).protocol !== 'https:') return {};
  if (!config || origin !== config.server || !config.encryptedKey) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Proteção de credenciais do Windows indisponível.');
  return { 'X-TR-Control-Station-Id': config.stationId,
    'X-TR-Control-Station-Key': safeStorage.decryptString(Buffer.from(config.encryptedKey, 'base64')) };
}

function localNetworkAvailable() {
  return Object.values(os.networkInterfaces()).some(addresses =>
    addresses?.some(address => !address.internal && isPrivateAddress(address.address)));
}

async function assertLocalResolution(origin) {
  const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '');
  if (isPrivateAddress(hostname)) return;
  const addresses = await dns.lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(value => !isPrivateAddress(value.address))) {
    throw new Error('O hostname não resolveu exclusivamente para endereços da rede local.');
  }
}

async function testServer(origin) {
  try {
    await assertLocalResolution(origin);
    const headers = stationHeaders(origin);
    if (headers === null) return { state: 'terminal_unregistered' };
    let station = null;
    if (new URL(origin).protocol === 'https:') {
      const device = await electronNet.fetch(`${origin}/tr-control/device/status`, {
        method: 'GET', headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(5000)
      });
      if (device.status === 401) return { state: 'terminal_revoked' };
      if (!device.ok) return { state: 'server_unavailable', detail: `Gateway respondeu ${device.status}.` };
      station = await device.json();
    }
    const response = await electronNet.fetch(`${origin}/api/local/status`, {
      method: 'GET', headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(5000)
    });
    const body = await response.json();
    return { state: classifyHealth(body), health: body, station };
  } catch (error) {
    const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    return {
      state: !isLoopback(hostname) && !localNetworkAvailable() ? 'network_unavailable' : 'server_unavailable',
      detail: error.message
    };
  }
}

function testExternal() {
  return new Promise(resolve => {
    const socket = new Socket();
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(result);
    }
    socket.setTimeout(1500);
    socket.once('connect', () => finish('connected'));
    socket.once('timeout', () => finish('unavailable'));
    socket.once('error', () => finish('unavailable'));
    socket.connect(443, '1.1.1.1');
  });
}

function createConfigWindow() {
  if (configWindow && !configWindow.isDestroyed()) { configWindow.focus(); return; }
  configWindow = new BrowserWindow({
    width: 760, height: 690, minWidth: 620, minHeight: 580,
    title: 'TR Control Terminal — Configuração',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, devTools: false, webviewTag: false
    }
  });
  configWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  configWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const target = new URL(url);
      if (target.protocol !== 'tr-control:' || target.hostname !== 'terminal' || !uiFiles.has(target.pathname)) {
        event.preventDefault();
      }
    } catch { event.preventDefault(); }
  });
  configWindow.on('closed', () => { configWindow = null; });
  configWindow.loadURL('tr-control://terminal/config.html');
}

function installAppSession() {
  if (appProfile) return appProfile;
  appProfile = session.fromPartition('persist:tr-control-server');
  appProfile.protocol.handle('tr-control', handleLocalResource);
  appProfile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  appProfile.setPermissionCheckHandler(() => false);
  appProfile.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    callback({ cancel: !isAllowedRequest(details.url, config.server) });
  });
  appProfile.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    try {
      if (new URL(details.url).origin === config?.server) {
        const headers = stationHeaders(config.server);
        if (headers) Object.assign(requestHeaders, headers);
      }
    } catch { /* An invalid pairing cannot authorize a request. */ }
    callback({ requestHeaders });
  });
  return appProfile;
}

function showUnavailable() {
  if (!appWindow || appWindow.isDestroyed()) return;
  unavailable = true;
  appWindow.loadURL('tr-control://terminal/unavailable.html');
}

function loadMode(nextMode) {
  mode = nextMode;
  if (!appWindow || appWindow.isDestroyed()) return;
  unavailable = false;
  const route = mode === 'pdv' ? '/pdv' : '/app';
  appWindow.loadURL(`${config.server}${route}`).catch(showUnavailable);
}

async function reconnect() {
  if (!config || !appWindow || appWindow.isDestroyed()) return;
  const result = await testServer(config.server);
  if (result.state === 'available') loadMode(mode);
  else showUnavailable();
}

function createMenu() {
  const menu = Menu.buildFromTemplate([{
    label: 'TR Control', submenu: [
      { label: 'Gestão', accelerator: 'Ctrl+1', click: () => loadMode('gestao') },
      { label: 'PDV', accelerator: 'Ctrl+2', click: () => loadMode('pdv') },
      { label: 'Reconectar', accelerator: 'Ctrl+R', click: reconnect },
      { label: 'Configuração e diagnóstico', accelerator: 'Ctrl+,', click: createConfigWindow },
      { label: 'Imprimir', accelerator: 'Ctrl+P', click: () => {
        const active = BrowserWindow.getFocusedWindow();
        if (active?.webContents.session === appProfile) active.webContents.print({ silent: false, printBackground: true });
      } },
      { label: 'Tela cheia', accelerator: 'F11', click: () => appWindow?.setFullScreen(!appWindow.isFullScreen()) },
      { type: 'separator' }, { role: 'quit', label: 'Sair' }
    ]
  }]);
  Menu.setApplicationMenu(menu);
}

async function createAppWindow(nextMode) {
  if (!config) throw new Error('Configure o servidor antes de abrir o terminal.');
  if (new URL(config.server).protocol === 'https:' && !stationHeaders(config.server)) {
    throw new Error('Cadastre e pareie esta estação no servidor antes de abrir.');
  }
  await assertLocalResolution(config.server);
  if (appWindow && !appWindow.isDestroyed()) appWindow.close();
  const profile = installAppSession();
  appWindow = new BrowserWindow({
    width: 1280, height: 820, minWidth: 960, minHeight: 640,
    title: `TR Control — ${config.station}`, icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      session: profile, nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, devTools: false, webviewTag: false
    }
  });
  // Chromium keeps the original POST body for labels and the paired session for all previews.
  appWindow.webContents.setWindowOpenHandler(details => {
    if (!isPdfPreview(details, config.server)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent: appWindow, width: 960, height: 780, autoHideMenuBar: true,
        webPreferences: { session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
          webSecurity: true, webviewTag: false, devTools: false }
      }
    };
  });
  appWindow.webContents.on('did-create-window', (preview, { url }) => {
    preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    preview.webContents.on('will-redirect', event => event.preventDefault());
    preview.webContents.on('will-navigate', (event, target) => {
      if (target !== url) event.preventDefault();
    });
  });
  appWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  appWindow.webContents.on('will-navigate', (event, url) => {
    try { if (new URL(url).origin !== config.server) event.preventDefault(); }
    catch { event.preventDefault(); }
  });
  appWindow.webContents.on('did-fail-load', (_event, _code, _description, url, isMainFrame) => {
    if (isMainFrame && url.startsWith(config.server)) showUnavailable();
  });
  const createdWindow = appWindow;
  appWindow.on('closed', () => {
    if (appWindow === createdWindow) {
      appWindow = null;
      if (retryTimer) clearInterval(retryTimer);
    }
  });
  createMenu();
  loadMode(nextMode);
  if (retryTimer) clearInterval(retryTimer);
  retryTimer = setInterval(() => { if (unavailable) reconnect(); }, 10000);
  if (configWindow && !configWindow.isDestroyed()) configWindow.close();
}

function assertConfigSender(event) {
  if (!configWindow || event.sender !== configWindow.webContents ||
      event.sender.getURL() !== 'tr-control://terminal/config.html') {
    throw new Error('Origem IPC não autorizada.');
  }
}

app.whenReady().then(async () => {
  protocol.handle('tr-control', handleLocalResource);
  ipcMain.handle('terminal:get-config', event => { assertConfigSender(event); return publicConfig(config); });
  ipcMain.handle('terminal:save-config', async (event, value) => {
    assertConfigSender(event);
    return saveConfig(value);
  });
  ipcMain.handle('terminal:test', async (event, value, checkInternet) => {
    assertConfigSender(event);
    const server = normalizeServer(value);
    const [local, external] = await Promise.all([testServer(server), checkInternet === true ? testExternal() : 'skipped']);
    return { ...local, external };
  });
  ipcMain.handle('terminal:open', async (event, nextMode) => {
    assertConfigSender(event);
    if (!['gestao', 'pdv'].includes(nextMode)) throw new Error('Modo inválido.');
    if (!config) throw new Error('Salve a configuração antes de abrir.');
    await createAppWindow(nextMode);
  });
  try { config = await loadConfig(); }
  catch (error) { console.error('Configuração inválida:', error.message); }
  createConfigWindow();
}).catch(error => { console.error(error); app.quit(); });

app.on('window-all-closed', () => app.quit());
