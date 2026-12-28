'use strict';
// For programs that never go quiet between songs: listens for the moment the *sound* changes
// (instrument balance and key) and stays changed, the way you'd notice a DJ moved on.
const { decodeRange } = require('./scan');
const N = 1024, HOP = 0.25, BANDS = 26, DIM = BANDS + 12;
let W, CO, SI, REV;
// Tuned on the 351 known cuts of Presto 247, Dance 1, Commuter Pop and Pop Style with their index and silences hidden.
const WINDOW = 80, KEY = 2; // compare 80 s either side; a change of key counts double a change of instruments
const BASE = 1.1, LEN = 0.15, LEN_COUNTED = 0.06; // how big a change must be, and how much an odd song length costs
function init() { W = new Float64Array(N); CO = new Float64Array(N / 2); SI = new Float64Array(N / 2); REV = new Uint16Array(N); for (let i = 0; i < N; i++) { W[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); let r = 0; for (let b = 0; b < 10; b++) if (i >> b & 1) r |= 512 >> b; REV[i] = r; } for (let i = 0; i < N / 2; i++) { CO[i] = Math.cos(2 * Math.PI * i / N); SI[i] = -Math.sin(2 * Math.PI * i / N); } }
function power(x, out) { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[REV[i]] = x[i] * W[i]; for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, st = N / s; for (let i = 0; i < N; i += s) for (let j = 0; j < h; j++) { const c = CO[j * st], d = SI[j * st], a = i + j, b = a + h, tr = re[b] * c - im[b] * d, ti = re[b] * d + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; } } for (let i = 0; i < N / 2; i++) out[i] = re[i] * re[i] + im[i] * im[i]; }
/** One row of DIM numbers every 0.25 s. */
function features(img, p, progress) {
  if (p.feat) return p.feat; if (!W) init();
  const ch = p.coding.channels, r = p.coding.rate, n = Math.floor(p.seconds / HOP), F = new Float32Array(n * DIM), pw = new Float64Array(N / 2), acc = new Float64Array(N / 2), x = new Float64Array(N), dec = r > 30000 ? 2 : 1, sr = r / dec;
  const band = new Int16Array(N / 2).fill(-1), chroma = new Int16Array(N / 2).fill(-1); for (let k = 2; k < N / 2; k++) { const f = k * sr / N; band[k] = Math.max(0, Math.min(BANDS - 1, Math.floor(BANDS * Math.log(f / 36) / Math.log(sr / 2 / 36)))); if (f > 150 && f < 2200) chroma[k] = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12; }
  const CH = 60; for (let t0 = 0; t0 < p.seconds; t0 += CH) {
    const pcm = decodeRange(img, p, t0 * r, (t0 + CH + 0.2) * r), L = pcm.length / ch;
    for (let q = 0; q < CH / HOP; q++) { const row = Math.round(t0 / HOP) + q; if (row >= n) break; acc.fill(0);
      for (const add of [0, 0.125]) { const o = Math.floor((q * HOP + add) * r); for (let i = 0; i < N; i++) { let v = 0; for (let d = 0; d < dec; d++) { const m = (o + i * dec + d); if (m < L) v += ch === 2 ? pcm[m * 2] + pcm[m * 2 + 1] : pcm[m] * 2; } x[i] = v / dec; } power(x, pw); for (let i = 0; i < N / 2; i++) acc[i] += pw[i]; }
      const o = row * DIM, B = new Float64Array(BANDS), C = new Float64Array(12), bn = new Float64Array(BANDS); for (let k = 2; k < N / 2; k++) { B[band[k]] += acc[k]; bn[band[k]]++; if (chroma[k] >= 0) C[chroma[k]] += Math.sqrt(acc[k]); }
      let m = 0, c = 0; for (let b = 0; b < BANDS; b++) { B[b] = Math.log(B[b] / Math.max(1, bn[b]) + 1e6); m += B[b] / BANDS; } for (const v of C) c += v; for (let b = 0; b < BANDS; b++) F[o + b] = B[b] - m; for (let b = 0; b < 12; b++) F[o + BANDS + b] = c ? 12 * C[b] / c : 1; }
    progress && progress(Math.min(1, t0 / p.seconds)); }
  return p.feat = { F, n };
}
/** How different the `sec` seconds before each moment are from the ones after it. */
function curve({ F, n }, sec = 28) {
  const w = Math.round(sec / HOP), A = new Float64Array((n + 1) * DIM), Q = new Float64Array((n + 1) * DIM), out = new Float32Array(n);
  for (let i = 0; i < n; i++) for (let d = 0; d < DIM; d++) { const v = F[i * DIM + d]; A[(i + 1) * DIM + d] = A[i * DIM + d] + v; Q[(i + 1) * DIM + d] = Q[i * DIM + d] + v * v; }
  const m0 = Math.round(10 / HOP), skip = 4;
  for (let i = m0; i < n - m0; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w), l = i - skip - a, r = b - i - skip; if (l < 20 || r < 20) continue; let s = 0, c = 0;
    for (let d = 0; d < DIM; d++) { const ml = (A[(i - skip) * DIM + d] - A[a * DIM + d]) / l, mr = (A[b * DIM + d] - A[(i + skip) * DIM + d]) / r, vl = (Q[(i - skip) * DIM + d] - Q[a * DIM + d]) / l - ml * ml, vr = (Q[b * DIM + d] - Q[(i + skip) * DIM + d]) / r - mr * mr, z = (ml - mr) ** 2 / (vl + vr + 0.02); if (d < BANDS) s += z; else c += z; }
    out[i] = Math.sqrt(s / BANDS) + KEY * Math.sqrt(c / 12); }
  return out;
}
/** Moments where the music changes for good. `sense` 0..1: higher finds more cuts. Weighs the change against a normal song length.
 *  `count`: a song list says how many songs there are, so find exactly that many (fewer only if there aren't enough places to cut). */
function changes(img, p, { sense = 0.5, progress, bonus, count } = {}) {
  const f = features(img, p, progress), c = p.curve ||= curve(f, WINDOW), g = Math.round(6 / HOP), P = [{ t: 0, s: 0 }], T = f.n * HOP;
  for (let i = 1; i < c.length - 1; i++) { if (c[i] < (count ? 0.3 : 0.5)) continue; let top = true; for (let j = Math.max(0, i - g); j <= Math.min(c.length - 1, i + g) && top; j++) if (c[j] > c[i]) top = false; if (top) P.push({ t: i * HOP, s: c[i] + (bonus ? bonus(i * HOP) : 0) }); }
  P.push({ t: T, s: 0 }); if (count) { const r = exactly(P, count); if (r) return r; } const D = P.map(() => -1e9), B = P.map(() => -1); D[0] = 0; const base = BASE - (sense - 0.5) * 0.8;
  for (let j = 1; j < P.length; j++) for (let i = j - 1; i >= 0; i--) { const L = P[j].t - P[i].t; if (L < 60 && j < P.length - 1) continue; if (L > 900 && i < j - 1) break; const z = Math.log(Math.max(L, 20) / 230) / 0.28, v = D[i] - LEN * z * z + (j < P.length - 1 ? (P[j].s - base) : 0); if (v > D[j]) { D[j] = v; B[j] = i; } }
  const out = []; for (let j = B[P.length - 1]; j > 0; j = B[j]) out.unshift({ t: P[j].t, score: P[j].s }); return out;
}
/** The best way to split at places P into exactly `count` songs, or null if it can't be done. */
function exactly(P, count) {
  const N = P.length, mean = P[N - 1].t / count, back = []; let D = new Float64Array(N).fill(-1e9); D[0] = 0;
  for (let k = 1; k <= count; k++) {
    const E = new Float64Array(N).fill(-1e9), B = new Int32Array(N).fill(-1);
    for (let j = k; j < N; j++) for (let i = j - 1; i >= 0; i--) { const L = P[j].t - P[i].t; if (L < 60) continue; if (L > 900) break; if (D[i] < -1e8) continue; const z = Math.log(L / mean) / 0.28, v = D[i] - LEN_COUNTED * z * z + P[j].s; if (v > E[j]) { E[j] = v; B[j] = i; } }
    back.push(B); D = E;
  }
  if (D[N - 1] < -1e8) return null;
  const out = []; for (let k = count - 1, j = back[k][N - 1]; j > 0; j = back[--k][j]) out.unshift({ t: P[j].t, score: P[j].s }); return out;
}
/** The listener notices a new song when the band comes in. This looks back (and a little ahead) for where it really began: usually where
 *  the old song has faded and stopped sounding like itself. Weights were fitted on the songs of the four indexed discs, mixed together
 *  Muzak-style so the true starts were known, and checked each time on a disc left out of the fitting. */
const LOOK = { back: 25, ahead: 6, change: 3.14, unlikeOld: 1.15, quiet: 1.08, early: 1.23, late: 4.49 };
function beginning(p, t) {
  const { F, n } = p.feat, c = Math.round(t / HOP), lo = Math.max(40, c - LOOK.back / HOP), hi = Math.min(n - 40, c + LOOK.ahead / HOP); if (hi - lo < 8) return t;
  if (!p.spread) { p.spread = new Float64Array(DIM); for (let d = 0; d < DIM; d++) { let m = 0, q = 0; for (let i = 0; i < n; i++) { const v = F[i * DIM + d]; m += v; q += v * v; } p.spread[d] = Math.sqrt(Math.max(0, q / n - (m / n) ** 2)) + 1e-6; } }
  const sd = p.spread, wt = d => d < BANDS ? 1 : 1.5, clip = (a, b, m) => [Math.max(0, a), Math.min(m, b)], avg = (C, a, b) => { [a, b] = clip(a, b, C.length - 1); return b > a ? (C[b] - C[a]) / (b - a) : 0; };
  // what the old song sounds like: up to a minute of it, stopping short of the search
  const a0 = Math.max(0, lo - 240), a1 = Math.max(a0 + 40, lo - 20), old = new Float64Array(DIM); for (let i = a0; i < a1; i++) for (let d = 0; d < DIM; d++) old[d] += F[i * DIM + d] / (a1 - a0);
  let usual = 0; for (let i = a0; i < a1; i++) for (let d = 0; d < DIM; d++) usual += wt(d) * Math.abs(F[i * DIM + d] - old[d]) / sd[d] / (a1 - a0);
  const s0 = Math.max(0, lo - 60), s1 = Math.min(n, hi + 60), far = new Float64Array(s1 - s0 + 1); // running total of "how unlike the old song"
  for (let i = s0; i < s1; i++) { let v = 0; const [x, y] = clip(i - 2, i + 3, n); for (let d = 0; d < DIM; d++) { let m = 0; for (let k = x; k < y; k++) m += F[k * DIM + d]; v += wt(d) * Math.abs(m / (y - x) - old[d]) / sd[d]; } far[i - s0 + 1] = far[i - s0] + v / usual; }
  const loud = i => { let e = 0, k = 0; for (let j = Math.floor(i * HOP * p.frameRate); j < (i + 1) * HOP * p.frameRate && j < p.rms.length; j++) { e += p.rms[j] ** 2; k++; } return 20 * Math.log10(Math.sqrt(k ? e / k : 0) + 20); };
  const norm = []; for (let i = a0; i < lo; i++) norm.push(loud(i)); norm.sort((x, y) => x - y); const normal = norm[norm.length >> 1];
  let best = t, bs = -1e9;
  for (let u = lo; u < hi; u++) {
    let jump5 = 0; for (let d = 0; d < DIM; d++) { let a = 0, b = 0; for (let k = 0; k < 20; k++) { a += F[(u - 1 - k) * DIM + d]; b += F[(u + k) * DIM + d]; } jump5 += wt(d) * Math.abs(a - b) / 20 / sd[d] / DIM; }
    const o = u - s0, before = (loud(u - 1) + loud(u - 2) + loud(u - 3) + loud(u - 4)) / 4;
    const v = LOOK.change * jump5 + LOOK.unlikeOld * (avg(far, o, o + 32) - avg(far, o - 32, o)) + LOOK.quiet * Math.max(0, Math.min(30, normal - before)) / 10 - LOOK.early * Math.max(0, c - u) / 40 - LOOK.late * Math.max(0, u - c) / 40;
    if (v > bs) { bs = v; best = u * HOP; }
  }
  return best;
}
/** Turn a rough moment into a cut: find where the song begins, then use a real pause if there is one right there, else the sharpest entry. */
function settle(p, an, t) {
  if (p.feat) t = beginning(p, t);
  const q = an.cand.filter(c => !c.weak && c.len >= 0.12 && c.a < t + 2 && c.b > t - 2).sort((x, y) => (y.len - Math.abs(y.t - t) * 0.3) - (x.len - Math.abs(x.t - t) * 0.3))[0];
  if (q) return { t: q.b - Math.min(0.05, q.len / 2), clear: q.len >= 0.3 };
  const f = p.frameRate, w = Math.round(f * 0.15), reach = 0.6, a2 = Math.max(0, Math.floor((t - reach) * f)), b2 = Math.min(an.db.length, Math.floor((t + reach) * f)); let best = t, bs = -1e9;
  const e = i => { let s = 0; for (let j = 0; j < w; j++) s += p.rms[Math.min(p.rms.length - 1, Math.max(0, i + j))]; return s / w; };
  for (let i = a2; i < b2; i += 3) { const pre = e(i - w), post = e(i), v = 20 * Math.log10((post + 20) / (pre + 20)) - 0.25 * 20 * Math.log10(pre + 20) - Math.abs(i / f - t) * 0.35; if (v > bs) { bs = v; best = i / f; } }
  return { t: best, clear: false };
}
module.exports = { features, curve, changes, settle, HOP, DIM };
