'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron'); const path = require('path'), fs = require('fs'), { Worker } = require('worker_threads');
let win, w, id = 0; const wait = new Map();
function start() { w = new Worker(path.join(__dirname, 'worker.js')); w.on('message', m => { if (m.progress) return win && !win.isDestroyed() && win.webContents.send('progress', m.progress); const p = wait.get(m.id); wait.delete(m.id); if (p) m.err ? p[1](new Error(m.err)) : p[0](m.ok); }); w.on('error', e => { for (const p of wait.values()) p[1](new Error('Something broke while reading this disc: ' + e.message)); wait.clear(); start(); }); }
const call = (cmd, arg) => new Promise((a, b) => { const n = ++id; wait.set(n, [a, b]); w.postMessage({ id: n, cmd, arg }); });
const CMDS = new Set(['open', 'wave', 'zoom', 'classify', 'resplit', 'lists', 'pcm', 'export']); let chosen = '';
ipcMain.handle('call', async (_, cmd, arg) => { if (!CMDS.has(cmd)) return { err: 'Unknown command' }; if (cmd === 'export') { if (!chosen) return { err: 'Pick a folder first.' }; arg.opt.folder = chosen; } try { return { ok: await call(cmd, arg) }; } catch (e) { return { err: e.message }; } });
ipcMain.handle('pickDisc', async () => { const r = await dialog.showOpenDialog(win, { title: 'Open a CD-BGM disc image', properties: ['openFile'], filters: [{ name: 'Disc images', extensions: ['bin', 'cue', 'img', 'iso', 'raw', 'zip'] }, { name: 'All files', extensions: ['*'] }] }); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('pickLists', async () => { const r = await dialog.showOpenDialog(win, { title: 'Open a song list', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Text files', extensions: ['txt', 'asc', 'csv', 'md'] }, { name: 'All files', extensions: ['*'] }] }); if (r.canceled) return null; return r.filePaths.map(f => { const b = fs.readFileSync(f); const u = b.toString('utf8'); return { name: path.basename(f), text: u.includes('\ufffd') ? b.toString('latin1') : u }; }); });
ipcMain.handle('pickFolder', async () => { const r = await dialog.showOpenDialog(win, { title: 'Where should the songs go?', properties: ['openDirectory', 'createDirectory'], defaultPath: chosen || app.getPath('music') }); if (!r.canceled) chosen = r.filePaths[0]; return chosen; });
ipcMain.handle('saveReport', async (_, name) => { const r = await dialog.showSaveDialog(win, { title: 'Save disc report', defaultPath: path.join(app.getPath('documents'), name + ' disc report.txt') }); if (r.canceled) return null; fs.writeFileSync(r.filePath, await call('report')); return r.filePath; });
ipcMain.handle('openFolder', (_, p) => { if (chosen && path.resolve(p).startsWith(path.resolve(chosen))) shell.openPath(p); });
function create() {
  win = new BrowserWindow({ width: 1240, height: 800, minWidth: 860, minHeight: 600, backgroundColor: '#070b1f', title: 'CD-BGM Extractor', icon: path.join(__dirname, 'assets', 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', e => e.preventDefault()); win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}
Menu.setApplicationMenu(null);
app.whenReady().then(() => { start(); create(); }); app.on('window-all-closed', async () => { try { await Promise.race([call('close'), new Promise(r => setTimeout(r, 1500))]); } catch {} app.quit(); });
