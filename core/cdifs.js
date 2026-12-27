'use strict';
// Reads the CD-i file system (big-endian cousin of ISO 9660) straight from the image.
const text = b => b.toString('latin1').replace(/\0/g, ' ').trim();
function records(d, iso) {
  const out = [];
  for (let o = 0; o + 34 <= d.length;) {
    const l = d[o]; if (!l) { o = (Math.floor(o / 2048) + 1) * 2048; continue; }
    if (l < 34 || o + l > d.length) break;
    const r = d.subarray(o, o + l), nl = r[32]; if (33 + nl > l) break; o += l;
    if (nl === 1 && r[33] < 2) continue;
    const a = 33 + nl + (nl % 2 === 0 ? 1 : 0);
    const attr = !iso && a + 6 <= l ? r.readUInt16BE(a + 4) : 0;
    out.push({ name: r.toString('latin1', 33, 33 + nl).replace(/;1$/, ''), lba: r.readUInt32BE(6), size: r.readUInt32BE(14),
      dir: iso ? !!(r[25] & 2) : !!(attr & 0x8000), attr, fileNo: a + 9 <= l ? r[a + 8] : 0 });
  }
  return out;
}
function readFs(img) {
  const res = { ok: false, album: '', volume: '', files: [], notes: [] };
  let pvd = null, iso = false;
  for (let l = 16; l < 32; l++) {
    const s = img.data(l); if (!s) break;
    for (const [id, i] of [['CD-I ', false], ['CD001', true]]) if (!pvd && s.toString('latin1', 1, 6) === id && s[0] === 1) { pvd = Buffer.from(s); iso = i; }
    if (pvd) break;
  }
  if (!pvd) { res.notes.push('No CD-i file system found, so I read the sound sectors directly.'); return res; }
  res.ok = true; res.system = text(pvd.subarray(8, 40)); res.volume = text(pvd.subarray(40, 72)); res.album = text(pvd.subarray(190, 318));
  res.publisher = text(pvd.subarray(318, 446)); res.application = text(pvd.subarray(574, 702));
  let root;
  const ptSize = pvd.readUInt32BE(136), ptLba = pvd.readUInt32BE(148);
  const pt = img.data(ptLba);
  if (pt && ptSize) root = pt.readUInt32BE(2);
  if (!root) root = pvd.readUInt32BE(158);
  const q = [['', root, 0]], seen = new Set();
  while (q.length && res.files.length < 20000) {
    const [pre, lba, depth] = q.shift(); if (seen.has(lba) || depth > 32) continue; seen.add(lba);
    const first = img.data(lba); if (!first) { res.notes.push('A folder could not be read.'); continue; }
    const size = Math.min(first.readUInt32BE(14) || 2048, 4 << 20), parts = [Buffer.from(first)];
    for (let k = 1; k < Math.ceil(size / 2048); k++) { const s = img.data(lba + k); if (!s) break; parts.push(Buffer.from(s)); }
    for (const r of records(Buffer.concat(parts), iso)) {
      r.path = pre + r.name; if (r.dir) q.push([r.path + '/', r.lba, depth + 1]); else res.files.push(r);
    }
  }
  res.files.sort((a, b) => a.lba - b.lba);
  return res;
}
/** Contents of an ordinary (non real-time) file. */
function readFile(img, f, max = 1 << 20) {
  const n = Math.min(f.size, max), parts = [];
  for (let k = 0; k * 2048 < n; k++) { const s = img.data(f.lba + k); if (!s) break; parts.push(Buffer.from(s)); }
  return Buffer.concat(parts).subarray(0, n);
}
module.exports = { readFs, readFile };
