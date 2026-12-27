'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = async (cmd, arg) => { const r = await ipcRenderer.invoke('call', cmd, arg); if (r.err) throw new Error(r.err); return r.ok; };
contextBridge.exposeInMainWorld('bgm', { call, pickDisc: () => ipcRenderer.invoke('pickDisc'), pickLists: () => ipcRenderer.invoke('pickLists'), pickFolder: () => ipcRenderer.invoke('pickFolder'), saveReport: n => ipcRenderer.invoke('saveReport', n), openFolder: p => ipcRenderer.invoke('openFolder', p), pathOf: f => webUtils.getPathForFile(f), onProgress: f => ipcRenderer.on('progress', (_, p) => f(p)) });
