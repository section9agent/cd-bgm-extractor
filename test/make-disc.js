'use strict';
// Builds CD-i style disc images from test audio, so the extractor can be checked against known answers.
const fs = require('fs'), path = require('path'); const { scr, SYNC } = require('../core/image');
const K0 = [0, 240, 460, 392], K1 = [0, 0, -208, -220];
function encUnit(x, st) { // x: 28 samples
  let best = null; for (let f = 0; f < 4; f++) { let pk = 0, a = st[0], b = st[1]; for (const v of x) { pk = Math.max(pk, Math.abs(v - ((K0[f] * a + K1[f] * b) >> 8))); b = a; a = v; }
    let r = 12; while (r > 0 && pk > (7 << 12 >> r)) r--; for (const q of [r, Math.min(12, r + 1)]) { let s0 = st[0], s1 = st[1], err = 0; const n = []; for (const v of x) { const p = (K0[f] * s0 + K1[f] * s1 + 128) >> 8; let c = Math.round((v - p) / (1 << (12 - q))); c = Math.max(-8, Math.min(7, c)); let y = ((c << 12) >> q) + p; y = Math.max(-32768, Math.min(32767, y)); err += (v - y) ** 2; s1 = s0; s0 = y; n.push(c & 15); }
      if (!best || err < best.err) best = { err, h: (f << 4) | q, n, st: [s0, s1] }; } }
  st[0] = best.st[0]; st[1] = best.st[1]; return best; }
function encSector(pcm, off, stereo, st, out, o) { const get = (c, i) => { const v = pcm[off * 2 + i * 2 + c]; return v === undefined ? 0 : v; };
  for (let g = 0; g < 18; g++) for (let u = 0; u < 8; u++) { const x = new Array(28), c = u & 1, base = stereo ? g * 112 + (u >> 1) * 28 : g * 224 + u * 28; for (let i = 0; i < 28; i++) x[i] = stereo ? get(c, base + i) : (get(0, base + i) + get(1, base + i)) >> 1;
    const e = encUnit(x, stereo ? st[c] : st[0]), b = o + g * 128, h = (u & 3) + (u & 4) * 2; out[b + h] = out[b + h + 4] = e.h; for (let i = 0; i < 28; i++) out[b + 16 + (u >> 1) + i * 4] |= (u & 1 ? e.n[i] << 4 : e.n[i]); } }
const bcd = n => (Math.floor(n / 10) << 4) | (n % 10);
function wav(f) { const b = fs.readFileSync(f); const p = b.indexOf('data') + 8; return new Int16Array(b.buffer.slice(b.byteOffset + p, b.byteOffset + b.length)); }
/** programs: [[{name,gap}]]; opt: stereo, marks: none|trigger|record|loose, texts, offset, stride, scramble, dataOnly,
 *  index: 'items' (Philips/AEI: every item listed) or 'whole' (Muzak: each program is one item); shortCount: channels whose stored count is one too low */
function build(file, audio, programs, opt = {}) {
  const ch = programs.length, stereo = !!opt.stereo, spf = stereo ? 2016 : 4032, truth = [], tracks = programs.map((items, pi) => { const parts = []; let pos = 0; const t = [], marks = new Set(); for (const it of items) { const w = it.cache || wav(path.join(audio, it.name + '.wav')); let n = w.length / 2; if (opt.align) { const end = Math.ceil((pos + n + it.gap * 37800) / spf) * spf; parts.push([pos, w]); t.push({ name: it.name, from: pos / 37800, to: (pos + n) / 37800, title: it.title }); pos = end; } else { parts.push([pos, w]); t.push({ name: it.name, from: pos / 37800, to: (pos + n) / 37800, title: it.title }); pos += n + Math.round(it.gap * 37800); } marks.add(Math.floor(pos / spf)); }
    if (opt.overlap) t.forEach((x, i) => { x.to = t[i + 1] ? t[i + 1].from : pos / 37800; }); // songs run together: one ends where the next begins
    truth.push(t); return { parts, len: Math.ceil(pos / spf), marks }; });
  const ixItems = truth.map(t => opt.index === 'whole' ? 1 : t.length), ix = Buffer.alloc(Math.max(80, 8 + ch * 4 + ixItems.reduce((a, n) => a + n * 8, 0)));
  const files = [['cdi_bgm_app', Buffer.alloc(9000, 0x4a)], ...(opt.index ? [['bgmindex', ix]] : []), ...(opt.texts || [])], secs = [], sector = (sub, d, form2) => secs.push({ sub, d, form2 });
  for (let i = 0; i < 16; i++) sector([0, 0, 0x20, 0], Buffer.alloc(2324), 1);
  const slots = stereo ? 4 : 8, rtLen = Math.max(...tracks.map(t => t.len)) * slots; let lba = 20; const dir = [];
  for (const [n, b] of files) { dir.push([n, lba, b.length, 0, 0]); lba += Math.ceil(b.length / 2048); } dir.push(['bgm.rtf', lba, rtLen * 2048, 0x1000, 1]);
  if (opt.index) { // disc addresses (minute, second, frame) of the first and last sector of every item
    ix.write('BGMINDEX', 0, 'latin1'); let o = 8 + ch * 4; const msf = (l, at) => { l += 150; ix[at] = bcd(Math.floor(l / 4500)); ix[at + 1] = bcd(Math.floor(l / 75) % 60); ix[at + 2] = bcd(l % 75); }, sec = t => Math.floor(t * 37800 / spf);
    truth.forEach((t, c) => { const its = opt.index === 'whole' ? [{ from: 0, to: t[t.length - 1].to }] : t; ix.writeUInt16BE(its.length - ((opt.shortCount || []).includes(c) ? 1 : 0), 8 + c * 4); ix.writeUInt16BE(o, 10 + c * 4); for (const x of its) { msf(lba + sec(x.from) * slots + c, o); msf(lba + sec(x.to) * slots + c, o + 4); o += 8; } });
  }
  const pvd = Buffer.alloc(2048), put = (b, o, s, n) => b.write(s.padEnd(n), o, 'latin1'); pvd[0] = 1; put(pvd, 1, 'CD-I ', 5); pvd[6] = 1; put(pvd, 8, 'CD-RTOS', 32); put(pvd, 40, opt.volume || 'TESTDISC', 32); pvd.writeUInt32BE(10, 136); pvd.writeUInt32BE(18, 148); put(pvd, 190, opt.album || 'Test Disc', 128); put(pvd, 318, 'Home made', 128);
  const pt = Buffer.alloc(2048); pt[0] = 1; pt.writeUInt32BE(19, 2); const D = Buffer.alloc(2048); let q = 0; const rec = (name, l, s, a, fn) => { const nb = Buffer.isBuffer(name) ? name : Buffer.from(name), pad = nb.length % 2 === 0 ? 1 : 0, L = 33 + nb.length + pad + 10; D[q] = L; D.writeUInt32BE(l, q + 6); D.writeUInt32BE(s, q + 14); D[q + 32] = nb.length; nb.copy(D, q + 33); D.writeUInt16BE(a, q + 33 + nb.length + pad + 4); D[q + 33 + nb.length + pad + 8] = fn; q += L; };
  rec(Buffer.from([0]), 19, 2048, 0x8000, 0); rec(Buffer.from([1]), 19, 2048, 0x8000, 0); for (const f of dir) rec(...f);
  for (const b of [pvd, Buffer.alloc(2048), pt, D]) sector([0, 0, 8, 0], b); for (const [, b] of files) for (let o = 0; o < b.length; o += 2048) sector([0, 0, 8, 0], b.subarray(o, o + 2048));
  const base = secs.length, stride = opt.stride || 2352, fd = fs.openSync(file, 'w'); if (opt.offset) fs.writeSync(fd, Buffer.alloc(opt.offset, 7));
  const write = (i, sub, d) => { const s = Buffer.alloc(stride); SYNC.copy(s); const a = i + 150; s[12] = bcd(Math.floor(a / 4500)); s[13] = bcd(Math.floor(a / 75) % 60); s[14] = bcd(a % 75); s[15] = 2; for (let k = 0; k < 8; k++) s[16 + k] = sub[k & 3]; d.copy(s, 24); if (opt.scramble) { const T = scr(); for (let j = 12; j < 2352; j++) s[j] ^= T[j - 12]; } return s; };
  let batch = secs.map((s, i) => write(i, s.sub, s.d)); const st = tracks.map(() => [[0, 0], [0, 0]]), flush = () => { fs.writeSync(fd, Buffer.concat(batch)); batch = []; };
  const cur = tracks.map(() => 0), pcm = new Int16Array(spf * 2);
  for (let i = 0; i < rtLen; i++) { const c = i % slots, k = Math.floor(i / slots), t = tracks[c], d = Buffer.alloc(2324); if (!t || k >= t.len) { batch.push(write(base + i, [1, 0, 0x60, 0], d)); }
    else { pcm.fill(0); while (t.parts[cur[c]] && t.parts[cur[c]][0] + t.parts[cur[c]][1].length / 2 <= k * spf) cur[c]++; for (let z = cur[c]; z < t.parts.length && t.parts[z][0] < (k + 1) * spf; z++) { const [p0, w] = t.parts[z], a = Math.max(p0, k * spf), b = Math.min(p0 + w.length / 2, (k + 1) * spf); if (b > a) pcm.set(w.subarray((a - p0) * 2, (b - p0) * 2), (a - k * spf) * 2); }
      encSector(pcm, 0, stereo, st[c], d, 0); let sm = 0x64; if (opt.marks === 'trigger' && t.marks.has(k)) sm |= 0x10; if (opt.marks === 'record' && t.marks.has(k + 1)) sm |= 1; if (k === t.len - 1) sm |= 0x80; batch.push(write(base + i, [1, c, sm, stereo ? 1 : 0], d)); }
    if (batch.length > 2000) flush(); }
  flush(); fs.closeSync(fd); return truth;
}
/** A list laid out the way the Philips title files are. */
function philipsText(no, groups, { short, wide } = {}) { const L = ['Philips Export B.V.                                           File TEST_' + no + '.ASC', 'Department BMS', 'Eindhoven', '', `Categorie 10 TEST                            Produktienummer ${no}   dd. 26.12.26`, '', 'TITEL                          COMPONIST/TEKSTDICHTER         PROD.JAAR    DUUR', '------------------------------ ------------------------------ ---------   -----', ''];
  groups.forEach((g, i) => { L.push('TRACK ' + (i + 1), ''); for (const s of g) L.push((wide ? s.title.replace(' ', '  ') : s.title).toUpperCase().padEnd(31) + (s.composer || '').toUpperCase().padEnd(31) + '  ' + '2026' + '      ' + `${Math.floor(s.seconds / 60)}.${String(Math.floor(s.seconds % 60)).padStart(2, '0')}`); L.push(''); }); if (short) L[6] = L[6].replace('PROD.JAAR    DUUR', 'PUBL.YEAR    DUR.'); return L.join('\r\n'); }
module.exports = { build, philipsText, wav };
