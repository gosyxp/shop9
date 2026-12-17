'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('terminal', Object.freeze({
  getConfig: () => ipcRenderer.invoke('terminal:get-config'),
  saveConfig: value => ipcRenderer.invoke('terminal:save-config', value),
  test: (server, checkInternet) => ipcRenderer.invoke('terminal:test', server, checkInternet),
  open: mode => ipcRenderer.invoke('terminal:open', mode)
}));
