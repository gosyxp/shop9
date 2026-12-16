'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('terminal', Object.freeze({
  getConfig: () => ipcRenderer.invoke('terminal:get-config'),
  saveConfig: value => ipcRenderer.invoke('terminal:save-config', value),
  test: server => ipcRenderer.invoke('terminal:test', server),
  open: mode => ipcRenderer.invoke('terminal:open', mode)
}));
