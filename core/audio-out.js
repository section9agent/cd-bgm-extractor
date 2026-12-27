'use strict';
// WAV, FLAC and MP3 writers. FLAC and WAV keep the disc's own 37,800 Hz.
const crypto = require('crypto');
const tagsOf = m => [['TITLE', m.title], ['ARTIST', m.artist], ['ALBUM', m.album], ['COMPOSER', m.composer], ['DATE', m.year], ['TRACKNUMBER', m.track], ['DISCNUMBER', m.disc], ['GENRE', m.genre], ['COMMENT', m.comment]].filter(x => x[1]).map(x => [x[0], String(x[1])]);
const bytes = pcm => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

function wav(pcm, rate, ch, meta = {}) {
  const map = { TITLE: 'INAM', ARTIST: 'IART', ALBUM: 'IPRD', DATE: 'ICRD', TRACKNUMBER: 'ITRK', COMMENT: 'ICMT' }, parts = [Buffer.from('INFO')];
  for (const [k, v] of tagsOf(meta)) if (map[k]) { let b = Buffer.from(v + '\0', 'utf8'); if (b.length & 1) b = Buffer.concat([b, Buffer.alloc(1)]); const h = Buffer.alloc(8); h.write(map[k]); h.writeUInt32LE(b.length, 4); parts.push(h, b); }
  const info = Buffer.concat(parts), d = bytes(pcm), h = Buffer.alloc(44), l = Buffer.alloc(8);
  h.write('RIFF'); h.writeUInt32LE(36 + d.length + 8 + info.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * ch * 2, 28); h.writeUInt16LE(ch * 2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  l.write('LIST'); l.writeUInt32LE(info.length, 4); return Buffer.concat([h, d, l, info]);
}

/* ---- FLAC ---- */
const C8 = new Uint8Array(256), C16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) { let a = i, b = i << 8; for (let k = 0; k < 8; k++) { a = a & 128 ? (a << 1) ^ 7 : a << 1; b = b & 0x8000 ? (b << 1) ^ 0x8005 : b << 1; } C8[i] = a; C16[i] = b; }
class Bits {
  constructor(n) { this.b = Buffer.alloc(n); this.p = 0; this.acc = 0; this.n = 0; }
  put(v, n) { while (n > 16) { n -= 16; this._p((v >>> n) & 0xffff, 16); } this._p(v & ((1 << n) - 1), n); }
  _p(v, n) { this.acc = ((this.acc << n) | v) >>> 0; this.n += n; while (this.n >= 8) { this.n -= 8; this.b[this.p++] = (this.acc >>> this.n) & 255; } this.acc &= (1 << this.n) - 1; }
  unary(q) { while (q >= 16) { this._p(0, 16); q -= 16; } this._p(1, q + 1); }
  align() { if (this.n) this._p(0, 8 - this.n); }
}
const BS = 4096;
function residual(x, n, o, r) {
  for (let i = o; i < n; i++) r[i] = o === 0 ? x[i] : o === 1 ? x[i] - x[i - 1] : o === 2 ? x[i] - 2 * x[i - 1] + x[i - 2] : o === 3 ? x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3] : x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
}
/** LPC via Levinson-Durbin, quantised to 13 bits. */
function lpc(x, n, order) {
  const w = new Float64Array(n), ac = new Float64Array(order + 1); for (let i = 0; i < n; i++) { const t = (2 * i) / (n - 1) - 1; w[i] = x[i] * (1 - t * t); }
  for (let l = 0; l <= order; l++) { let s = 0; for (let i = l; i < n; i++) s += w[i] * w[i - l]; ac[l] = s; }
  if (!ac[0]) return null; let e = ac[0]; const a = new Float64Array(order);
  for (let i = 0; i < order; i++) { let r = -ac[i + 1]; for (let j = 0; j < i; j++) r -= a[j] * ac[i - j]; r /= e; const t = a.slice(); a[i] = r; for (let j = 0; j < i; j++) a[j] = t[j] + r * t[i - 1 - j]; e *= 1 - r * r; if (!(e > 0)) return null; }
  let mx = 0; for (const v of a) mx = Math.max(mx, Math.abs(v)); let sh = 11 - Math.floor(Math.log2(mx) ); sh = Math.max(0, Math.min(15, sh)); const q = new Int32Array(order); let er = 0;
  for (let i = 0; i < order; i++) { er += -a[i] * (1 << sh); q[i] = Math.max(-4096, Math.min(4095, Math.round(er))); er -= q[i]; } return { q, sh };
}
function lpcRes(x, n, m, r) { const o = m.q.length, q = m.q, d = 2 ** m.sh; for (let i = o; i < n; i++) { let s = 0; for (let j = 0; j < o; j++) s += q[j] * x[i - 1 - j]; r[i] = x[i] - Math.floor(s / d); if (r[i] > 0x3fffffff || r[i] < -0x3fffffff) return false; } return true; }
function rice(r, n, o) { // choose partition order and parameters
  let best = null; const u = i => (r[i] << 1) ^ (r[i] >> 31);
  for (let po = 0; po <= 5 && (n % (1 << po)) === 0 && (n >> po) > o; po++) {
    const L = n >> po, ks = []; let bits = 6;
    for (let p = 0; p < 1 << po; p++) { const a = p ? p * L : o, b = (p + 1) * L; let s = 0; for (let i = a; i < b; i++) s += u(i) >>> 0; const c = b - a; let k = Math.max(0, Math.min(14, Math.floor(Math.log2(s / c * 0.693 + 1e-9)) + 0)), bb = 1e18, bk = 0;
      for (let t = Math.max(0, k - 1); t <= Math.min(14, k + 1); t++) { let z = c * (t + 1); for (let i = a; i < b; i++) z += (u(i) >>> 0) >>> t; if (z < bb) { bb = z; bk = t; } } ks.push(bk); bits += 4 + bb; }
    if (!best || bits < best.bits) best = { po, ks, bits };
  }
  return best;
}
function subframe(bw, x, n, bps) {
  let same = true; for (let i = 1; i < n; i++) if (x[i] !== x[0]) { same = false; break; }
  if (same) { bw.put(0, 8); bw.put(x[0] & (2 ** bps - 1), bps); return; }
  const r = new Int32Array(n); let bo = 0, bs = Infinity;
  for (let o = 0; o <= 4 && o < n; o++) { residual(x, n, o, r); let s = 0; for (let i = 4; i < n; i++) s += Math.abs(r[i]); if (s < bs) { bs = s; bo = o; } }
  residual(x, n, bo, r); let ch = { type: 8 + bo, o: bo, r, R: rice(r, n, bo) }; ch.bits = ch.R.bits + bo * bps;
  if (n > 64) for (const od of [8]) { const m = lpc(x, n, od); if (!m) continue; const r2 = new Int32Array(n); if (!lpcRes(x, n, m, r2)) continue; const R = rice(r2, n, od), b = R.bits + od * bps + 9 + od * 13; if (b < ch.bits) ch = { type: 32 + od - 1, o: od, r: r2, R, m, bits: b }; }
  if (ch.bits >= n * bps) { bw.put(1 << 1, 8); for (let i = 0; i < n; i++) bw.put(x[i] & (2 ** bps - 1), bps); return; }
  bw.put(ch.type << 1, 8); for (let i = 0; i < ch.o; i++) bw.put(x[i] & (2 ** bps - 1), bps);
  if (ch.m) { bw.put(12, 4); bw.put(ch.m.sh, 5); for (const q of ch.m.q) bw.put(q & 8191, 13); }
  bw.put(0, 2); bw.put(ch.R.po, 4); const L = n >> ch.R.po;
  for (let p = 0; p < ch.R.ks.length; p++) { const k = ch.R.ks[p]; bw.put(k, 4); for (let i = p ? p * L : ch.o; i < (p + 1) * L; i++) { const u = ((ch.r[i] << 1) ^ (ch.r[i] >> 31)) >>> 0; bw.unary(u >>> k); if (k) bw.put(u & ((1 << k) - 1), k); } }
}
function utf8(n) { if (n < 128) return [n]; if (n < 0x800) return [0xc0 | n >> 6, 0x80 | n & 63]; if (n < 0x10000) return [0xe0 | n >> 12, 0x80 | n >> 6 & 63, 0x80 | n & 63]; return [0xf0 | n >> 18, 0x80 | n >> 12 & 63, 0x80 | n >> 6 & 63, 0x80 | n & 63]; }
function flac(pcm, rate, ch, meta = {}) {
  const total = pcm.length / ch, frames = []; let mn = 1e9, mx = 0;
  for (let f = 0; f * BS < total; f++) {
    const n = Math.min(BS, total - f * BS), X = []; for (let c = 0; c < ch; c++) { const x = new Int32Array(n); for (let i = 0; i < n; i++) x[i] = pcm[(f * BS + i) * ch + c]; X.push(x); }
    let mode = ch - 1, B = [16, 16];
    if (ch === 2) { const M = new Int32Array(n), S = new Int32Array(n); for (let i = 0; i < n; i++) { S[i] = X[0][i] - X[1][i]; M[i] = (X[0][i] + X[1][i]) >> 1; }
      const cost = x => { let s = 0; for (let i = 2; i < n; i++) s += Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]); return Math.log2(s / n + 1); }, cl = cost(X[0]), cr = cost(X[1]), cm = cost(M), cs = cost(S);
      const o = [[cl + cr, 1, X, [16, 16]], [cl + cs, 8, [X[0], S], [16, 17]], [cs + cr, 9, [S, X[1]], [17, 16]], [cm + cs, 10, [M, S], [16, 17]]].sort((a, b) => a[0] - b[0])[0]; mode = o[1]; X.splice(0, 2, ...o[2]); B = o[3]; }
    const bw = new Bits(n * ch * 3 + 256), full = n === BS;
    bw.put(0xfff8, 16); bw.put(full ? 12 : 7, 4); bw.put(13, 4); bw.put(mode, 4); bw.put(4, 3); bw.put(0, 1); for (const b of utf8(f)) bw.put(b, 8); if (!full) bw.put(n - 1, 16); bw.put(rate, 16);
    let c8 = 0; for (let i = 0; i < bw.p; i++) c8 = C8[c8 ^ bw.b[i]]; bw.put(c8, 8);
    for (let c = 0; c < ch; c++) subframe(bw, X[c], n, B[c]); bw.align();
    let c = 0; for (let i = 0; i < bw.p; i++) c = ((c << 8) ^ C16[(c >> 8) ^ bw.b[i]]) & 0xffff; bw.put(c, 16);
    const out = Buffer.from(bw.b.subarray(0, bw.p)); frames.push(out); mn = Math.min(mn, out.length); mx = Math.max(mx, out.length);
  }
  const si = Buffer.alloc(38); si[0] = 0; si.writeUIntBE(34, 1, 3); si.writeUInt16BE(BS, 4); si.writeUInt16BE(BS, 6); si.writeUIntBE(mn, 8, 3); si.writeUIntBE(mx, 11, 3);
  si.writeBigUInt64BE((BigInt(rate) << 44n) | (BigInt(ch - 1) << 41n) | (15n << 36n) | BigInt(total), 14); crypto.createHash('md5').update(bytes(pcm)).digest().copy(si, 22);
  const vend = Buffer.from('CD-BGM Extractor'), P = [u32(vend.length), vend], t = tagsOf(meta); P.push(u32(t.length)); for (const [k, v] of t) { const b = Buffer.from(k + '=' + v); P.push(u32(b.length), b); }
  const vc = Buffer.concat(P), vh = Buffer.alloc(4); vh[0] = 0x84; vh.writeUIntBE(vc.length, 1, 3); return Buffer.concat([Buffer.from('fLaC'), si, vh, vc, ...frames]);
}
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

/* ---- MP3: 37.8 kHz isn't an MP3 rate, so stretch 6 samples into 7 for 44.1 kHz (exact ratio) ---- */
let H;
function to441(pcm, ch, rate) {
  const half = rate === 18900, up = half ? 7 : 7, dn = half ? 3 : 6, T = 32;
  if (!H || H.dn !== dn) { H = []; H.dn = dn; for (let p = 0; p < up; p++) { const h = new Float64Array(T); let s = 0; for (let i = 0; i < T; i++) { const x = i - T / 2 + 1 - p / up, w = Math.abs(x) >= T / 2 ? 0 : 0.42 + 0.5 * Math.cos(2 * Math.PI * x / T) + 0.08 * Math.cos(4 * Math.PI * x / T); h[i] = (x ? Math.sin(Math.PI * x * 0.97) / (Math.PI * x) : 0.97) * w; s += h[i]; } for (let i = 0; i < T; i++) h[i] /= s; H.push(h); } }
  const n = pcm.length / ch, m = Math.floor(n * up / dn), out = []; for (let c = 0; c < ch; c++) out.push(new Int16Array(m));
  for (let i = 0; i < m; i++) { const pos = i * dn, b = Math.floor(pos / up), h = H[pos % up]; for (let c = 0; c < ch; c++) { let s = 0; for (let k = 0; k < T; k++) { const q = b + k - T / 2 + 1; if (q >= 0 && q < n) s += h[k] * pcm[q * ch + c]; } out[c][i] = s > 32767 ? 32767 : s < -32768 ? -32768 : Math.round(s); } }
  return out;
}
function id3(meta) {
  const map = { TITLE: 'TIT2', ARTIST: 'TPE1', ALBUM: 'TALB', COMPOSER: 'TCOM', DATE: 'TYER', TRACKNUMBER: 'TRCK', DISCNUMBER: 'TPOS', GENRE: 'TCON' }, P = [];
  for (const [k, v] of tagsOf(meta)) if (map[k]) { const b = Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from(v, 'utf16le')]), h = Buffer.alloc(10); h.write(map[k]); h.writeUInt32BE(b.length, 4); P.push(h, b); }
  const b = Buffer.concat(P), h = Buffer.from('ID3\x03\0\0\0\0\0\0', 'latin1'); for (let i = 0; i < 4; i++) h[9 - i] = (b.length >> (7 * i)) & 127; return Buffer.concat([h, b]);
}
let Lame; // this LAME build is a browser script, so it is run in a small context of its own and used unmodified
function lame() { if (!Lame) { const f = require.resolve('@breezystack/lamejs'); Lame = require('vm').runInThisContext(`(function(){${require('fs').readFileSync(f, 'utf8')}\n;return lamejs})()`, { filename: f }); } return Lame; }
function mp3(pcm, rate, ch, meta = {}) {
  const { Mp3Encoder } = lame(); const x = to441(pcm, ch, rate), enc = new Mp3Encoder(ch, 44100, ch === 2 ? 256 : 160), out = [id3(meta)];
  for (let i = 0; i < x[0].length; i += 1152) { const b = ch === 2 ? enc.encodeBuffer(x[0].subarray(i, i + 1152), x[1].subarray(i, i + 1152)) : enc.encodeBuffer(x[0].subarray(i, i + 1152)); if (b.length) out.push(Buffer.from(b)); }
  const e = enc.flush(); if (e.length) out.push(Buffer.from(e)); return Buffer.concat(out);
}
module.exports = { wav, flac, mp3 };
