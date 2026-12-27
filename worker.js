'use strict';
const { parentPort } = require('worker_threads'); const { Session } = require('./core/session');
let s = null; let last = 0;
const progress = (text, x) => { const t = Date.now(); if (t - last > 60 || x >= 1) { last = t; parentPort.postMessage({ progress: { text, x } }); } };
const api = {
  async open({ file }) { const n = await Session.open(file, { progress }); if (s) s.close(); s = n; return state(); },
  wave: ({ i }) => s.wave(i), zoom: ({ i, from, to, points }) => s.zoom(i, from, to, points), classify: ({ i, from, to }) => s.classify(i, from, to),
  resplit({ i, opt }) { s.resplit(opt, i); return state(); },
  lists({ texts }) { const r = s.addLists(texts); return { ...state(), added: r }; },
  pcm({ i, from, to }) { const x = s.pcm(i, from, to); return x; },
  report: () => s.report(),
  export({ items, opt }) { return s.export(items, opt, (x, name) => parentPort.postMessage({ progress: { text: `Saving ${name}`, x } })); },
  close() { if (s) s.close(); s = null; },
};
const state = () => ({ ...s.summary(), waves: s.programs.map((_, i) => s.wave(i)) });
parentPort.on('message', async ({ id, cmd, arg }) => {
  try { const r = await api[cmd](arg || {}); parentPort.postMessage({ id, ok: r }); } catch (e) { parentPort.postMessage({ id, err: e.code === 'ENOSPC' ? 'The drive is full.' : e.code === 'EACCES' || e.code === 'EPERM' ? 'I\'m not allowed to use that file or folder.' : e.message }); }
});
