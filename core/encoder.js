'use strict';
// Encodes on several processor cores at once, so saving a whole disc doesn't take all afternoon.
const { Worker, parentPort, isMainThread, workerData } = require('worker_threads'), os = require('os'), fs = require('fs');
if (!isMainThread && workerData && workerData.encoder) {
  const out = require('./audio-out');
  parentPort.on('message', j => { try { fs.writeFileSync(j.file, out[j.ext](j.pcm, j.rate, j.channels, j.meta)); parentPort.postMessage({}); } catch (e) { parentPort.postMessage({ err: e.message, code: e.code }); } });
}
class Pool {
  constructor(n = Math.max(1, Math.min(4, os.cpus().length - 1))) { this.w = Array.from({ length: n }, () => { const w = new Worker(__filename, { workerData: { encoder: true } }); w.idle = true; return w; }); }
  /** Resolves once a free core has taken the job; `done` runs when the file is written. */
  async push(job, done) {
    let w; while (!(w = this.w.find(x => x.idle)) && !this.fail) await Promise.race(this.w.map(x => x.p)); if (this.fail) throw this.fail;
    w.idle = false; w.p = new Promise(r => { const end = m => { w.off('message', end); w.off('error', bad); w.idle = true; if (m && m.err) this.fail = Object.assign(new Error(m.err), { code: m.code }); else done(); r(); }; const bad = e => end({ err: e.message }); w.on('message', end); w.on('error', bad); });
    w.postMessage(job, [job.pcm.buffer]);
  }
  async finish() { await Promise.all(this.w.map(x => x.p)); this.close(); if (this.fail) throw this.fail; }
  close() { this.w.forEach(w => w.terminate()); }
}
module.exports = { Pool };
