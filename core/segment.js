'use strict';
// Decides where one item ends and the next begins, and says why.
// Order of trust: marks on the disc > listed playing times > a listed song count > silence.
const { FRAME } = require('./scan'), { settle } = require('./novelty');
const DB = v => 20 * Math.log10(Math.max(v, 0.5) / 32768);
const WHY = {
  'file start': 'each item is its own file on the disc', 'file end': 'the disc marks the end of each item', record: 'the disc carries an end-of-record mark at each item',
  trigger: 'the disc carries a trigger mark at each item', gap: 'the sound stream stops and restarts between items',
};

function analyse(p) {
  if (p.an) return p.an;
  const n = p.rms.length, fr = p.frameRate, db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s += p.rms[j] * p.rms[j]; c++; } db[i] = DB(Math.sqrt(s / c)); }
  const sorted = Float32Array.from(db.filter((_, i) => i % 4 === 0)).sort(), q = x => sorted[Math.floor(x * (sorted.length - 1))];
  const loud = q(0.6), floor = q(0.003);
  const thr = Math.max(-72, Math.min(Math.max(floor + 9, loud - 45), loud - 28, -40));
  // quiet stretches
  const runs = [];
  for (let i = 0; i < n;) { if (db[i] >= thr) { i++; continue; } let j = i, blip = 0; while (j < n && (db[j] < thr || blip < 3)) { blip = db[j] < thr ? 0 : blip + 1; j++; } j -= blip; runs.push({ a: i / fr, b: j / fr }); i = j + 1; }
  const cand = runs.filter(r => r.b - r.a >= 0.1).map(r => ({ t: (r.a + r.b) / 2, a: r.a, b: r.b, len: r.b - r.a, weak: false }));
  // dips without real silence (cross-fades, segues)
  const step = Math.round(fr * 0.2), m = Math.floor(n / step), sm = new Float32Array(m);
  for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < step; j++) s += p.rms[i * step + j] ** 2; sm[i] = DB(Math.sqrt(s / step)); }
  for (let i = 10; i < m - 10; i++) {
    let mn = true; for (let j = i - 5; j <= i + 5 && mn; j++) if (sm[j] < sm[i]) mn = false; if (!mn) continue;
    const w = Array.from(sm.subarray(Math.max(0, i - 40), Math.min(m, i + 40))).sort((x, y) => x - y), drop = w[w.length >> 1] - sm[i], t = (i + 0.5) * 0.2;
    if (drop > 8 && !cand.some(c => t > c.a - 0.6 && t < c.b + 0.6)) cand.push({ t, a: t, b: t, len: 0, weak: true, drop });
  }
  cand.sort((x, y) => x.t - y.t);
  return p.an = { db, thr, loud, floor, cand, seconds: p.seconds };
}

/** Which kinds of on-disc mark really line up with item boundaries? Looks at all programs together. */
function judgeMarks(programs) {
  const kinds = {};
  for (const p of programs) {
    const an = analyse(p), quiet = an.cand.filter(c => !c.weak && c.len >= 0.15);
    let cover = 0, end = 0; for (const c of quiet) { const a = Math.max(end, c.a - 1.5), b = c.b + 1.5; if (b > a) { cover += b - a; end = b; } }
    const by = {}; for (const m of p.marks) (by[m.kind] ||= new Set()).add(m.at);
    for (const [k, set] of Object.entries(by)) {
      const ts = [...set].map(a => a * p.secPerSector).filter(t => t > 2 && t < p.seconds - 2);
      const K = kinds[k] ||= { kind: k, count: 0, near: 0, seconds: 0, cover: 0, programs: 0 };
      K.seconds += p.seconds; K.cover += cover; K.programs += ts.length ? 1 : 0; K.count += ts.length;
      for (const t of ts) if (quiet.some(c => t > c.a - 1.5 && t < c.b + 1.5)) K.near++;
    }
  }
  for (const K of Object.values(kinds)) {
    const chance = Math.min(0.95, K.cover / K.seconds), share = K.count ? K.near / K.count : 0; K.share = share;
    const sparse = K.count > 0 && K.seconds / K.count > 8, structural = K.kind === 'gap' || K.kind.startsWith('file');
    K.good = sparse && (structural ? K.count >= 1 : K.count >= 2 && share >= 0.7 && (share - chance) / (1 - chance) >= 0.5);
  }
  return kinds;
}

/** Best run of cuts for a known list of songs. Handles pieces that aren't on the list. */
function fitList(an, songs) {
  const T = an.seconds, n = songs.length;
  const C = [{ t: 0, a: 0, b: 0, len: 9, edge: 1 }, ...an.cand.filter(c => c.t > 1 && c.t < T - 1), { t: T, a: T, b: T, len: 9, edge: 1 }], N = C.length;
  const timed = songs.filter(s => s.seconds).length === n, mean = T / n, INF = 1e9;
  const cut = C.map(c => c.edge ? 0 : c.weak ? 6 - Math.min(3, (c.drop - 8) / 6) : 2.2 - 2.2 * Math.min(1, c.len / 0.8));
  let start = new Float64Array(N).fill(INF); const back = [], from = [];
  // before the first song: silence is free, sound costs a little (could be an unlisted item)
  const extra = d => d < 2 ? d * 0.2 : timed ? 2.5 + d * 0.02 : 12 + d * 0.05;
  for (let i = 0; i < N; i++) { const lead = i && C[1] && C[i].a < 1 ? 0 : C[i].t; start[i] = lead ? extra(lead) : 0; }
  for (let k = 0; k < n; k++) {
    const end = new Float64Array(N).fill(INF), eb = new Int32Array(N).fill(-1), d = songs[k].seconds;
    for (let i = 0; i < N; i++) if (start[i] < INF) for (let j = i + 1; j < N; j++) {
      const L = C[j].a - C[i].b, len = L > 0 ? L : C[j].t - C[i].t;
      let c;
      if (d) { const over = len - d; if (over > 60) break; if (over < -60) continue; c = Math.min((over / 2.5) ** 2 * 0.5, 3 + Math.abs(over) * 0.4); }
      else { if (len < 40) continue; if (len > 900) break; c = 0.5 * ((len - mean) / 70) ** 2; }
      c += start[i] + cut[j]; if (c < end[j]) { end[j] = c; eb[j] = i; }
    }
    back.push(eb); start = new Float64Array(N).fill(INF); const sf = new Int32Array(N).fill(-1);
    if (k < n - 1) for (let j = 0; j < N; j++) if (end[j] < INF) {
      if (end[j] < start[j]) { start[j] = end[j]; sf[j] = j; }
      for (let i = j + 1; i < N && C[i].t - C[j].t < 180; i++) { const c = end[j] + extra(C[i].a - C[j].b > 0 ? C[i].a - C[j].b : 0) + cut[i]; if (c < start[i]) { start[i] = c; sf[i] = j; } }
    }
    from.push(sf);
    if (k === n - 1) {
      let best = -1, bc = INF; for (let j = 0; j < N; j++) if (end[j] < INF) { const c = end[j] + extra(Math.max(0, T - C[j].b)); if (c < bc) { bc = c; best = j; } }
      if (best < 0) return null;
      const segs = []; let e = best;
      for (let q = n - 1; q >= 0; q--) { const s = back[q][e]; segs.unshift({ i: s, j: e, song: songs[q] }); e = q ? from[q - 1][s] : -1; }
      const out = []; let pos = 0; const T0 = i => C[i].t;
      for (const s of segs) { if (C[s.i].a - pos > 1.5) out.push({ from: pos, to: T0(s.i), song: null }); out.push({ from: T0(s.i), to: T0(s.j), song: s.song, weak: C[s.j].weak || C[s.i].weak }); pos = T0(s.j); }
      if (T - pos > 1.5) out.push({ from: pos, to: T, song: null });
      return { segs: out, cost: bc / n };
    }
  }
}

function sounding(p, a, b) { // does [a,b] seconds hold any real sound?
  const an = analyse(p), f = p.frameRate; let n = 0; for (let i = Math.floor(a * f); i < b * f && i < an.db.length; i++) if (an.db[i] >= an.thr) n++; return n / f;
}
/** 0..1, how much a stretch behaves like a voice: syllable-sized gaps and jumpy pitch. A guess, never a fact. */
function speechness(p, a, b) {
  const f = p.frameRate, i0 = Math.floor(a * f), i1 = Math.min(p.rms.length, Math.floor(b * f)), W = Math.round(f);
  if (i1 - i0 < 2 * W) return 0;
  const an = analyse(p); let low = 0, tot = 0, zs = [], quiet = 0;
  for (let i = i0; i + W <= i1; i += W) {
    let m = 0; for (let j = 0; j < W; j++) m += p.rms[i + j]; m /= W; if (DB(m) < an.thr) continue;
    const z = []; for (let j = 0; j < W; j++) { tot++; if (p.rms[i + j] < m * 0.5) low++; if (an.db[i + j] < an.thr + 8) quiet++; z.push(p.zc[i + j]); }
    const mu = z.reduce((x, y) => x + y, 0) / W; zs.push(Math.sqrt(z.reduce((x, y) => x + (y - mu) ** 2, 0) / W) / (mu + 3));
  }
  if (!tot) return 0;
  zs.sort((x, y) => x - y); const zz = zs[zs.length >> 1];
  const s = (low / tot - 0.33) * 9 + (zz - 0.6) * 3 + (quiet / tot - 0.06) * 5;
  return 1 / (1 + Math.exp(-s));
}

/** opt: { songs, kinds, method: auto|marks|list|silence, minGap, minItem } */
function split(p, opt = {}) {
  const an = analyse(p), kinds = opt.kinds || judgeMarks([p]), T = p.seconds, songs = opt.songs && opt.songs.length ? opt.songs : null;
  const minGap = opt.minGap || 0.7, minItem = opt.minItem || 4; let method = opt.method || 'auto', cuts = null, how = '', basis = '', segs;
  const snap = t => { if (an.cand.some(c => !c.weak && t >= c.a - 0.15 && t <= c.b + 0.15)) return t; let best = null; for (const c of an.cand) if (!c.weak && t > c.a - 1.5 && t < c.b + 1.5 && (!best || Math.abs(c.t - t) < Math.abs(best.t - t))) best = c; return best ? best.t : t; };
  const usable = Object.values(kinds).filter(k => k.good).map(k => k.kind), mine = p.marks.filter(m => usable.includes(m.kind));
  const inner = [...new Set(mine.map(m => +snap(m.at * p.secPerSector).toFixed(3)))].filter(t => t > 1 && t < T - 1).sort((a, b) => a - b).filter((t, i, a) => !i || t - a[i - 1] > 1);
  if ((method === 'auto' || method === 'marks') && p.index && !(p.index.length < 3 && T / p.index.length > 600)) {
    // the disc's own index names a start and an end; anything audible outside those is reported as unlisted
    const c = [...p.index].sort((a, b) => a.from - b.from), out = []; let pos = 0;
    c.forEach((x, i) => { const nx = c[i + 1]; if (x.from - pos > 3 && sounding(p, pos, x.from) > 3) out.push({ from: pos, to: x.from, off: true });
      let to = x.to; const lim = nx ? nx.from : p.seconds; const f = p.frameRate; while (to < lim && an.db[Math.min(an.db.length - 1, Math.floor(to * f))] >= an.thr && to - x.to < 1.5) to += 0.05; out.push({ from: x.from, to: Math.min(lim, to) }); pos = to; });
    if (p.seconds - pos > 3 && sounding(p, pos, p.seconds) > 3) out.push({ from: pos, to: p.seconds, off: true });
    segs = out; basis = 'index'; how = 'The disc has an index file with the start and end of every item. I used it as is.';
    const ln = out.filter(x => !x.off); if (songs) { if (songs.length === ln.length) ln.forEach((x, i) => x.song = songs[i]); else assign(p, ln, songs); }
  } else if ((method === 'auto' && inner.length && !(songs && inner.length + 1 < songs.length * 0.7)) || method === 'marks') {
    cuts = inner; basis = 'marks'; how = inner.length ? 'Cut at marks on the disc: ' + [...new Set(mine.map(m => WHY[m.kind]))].join(', and ') + '.' : 'No usable marks in this program.';
  } else if ((method === 'auto' && songs && songs.some(x => x.seconds) || method === 'list') && songs) {
    const fit = fitList(an, songs);
    if (fit) { basis = 'list'; const timed = songs.every(s => s.seconds);
      how = timed ? `Matched ${songs.length} listed playing times against the quiet spots.` : `Looked for the ${songs.length} listed songs at the likeliest quiet spots. The list has no playing times, so check the cuts.`;
      segs = fit.segs.map(s => ({ from: s.from, to: s.to, song: s.song, weak: s.weak })); }
  }
  if (!cuts && !segs && opt.listen && (method === 'listen' || method === 'auto')) {
    const q = an.cand.filter(c => !c.weak && c.len >= minGap && c.t > 0.5 && c.t < T - 0.5), edge = [0, ...q.map(c => c.t), T], longest = Math.max(...edge.slice(1).map((x, i) => x - edge[i]));
    if (method === 'listen' || (p.index && p.index.length < 3) || longest > 600) {
      const count = method === 'auto' && songs ? songs.length : 0; // a list without times still says how many songs to listen for
      const found = opt.listen(t => { let b = 0; for (const c of an.cand) if (!c.weak && Math.abs(c.t - t) < 6) b = Math.max(b, 0.1 + 0.3 * Math.min(1, c.len / 0.6)); /* mere dips prove nothing: music is full of them */ return b; }, count);
      cuts = []; const soft = []; for (const x of found) { const y = settle(p, an, x.t); if (y.t > 5 && y.t < T - 5 && (!cuts.length || y.t - cuts[cuts.length - 1] > 20)) { cuts.push(y.t); soft.push(!y.clear); } }
      basis = 'listen'; opt.soft = soft; how = 'The songs run straight into each other here and the disc doesn\'t say where they change. I listened for the points where the music itself changes. Treat these cuts as a rough draft.';
      if (count && cuts.length + 1 === count) how = `The songs run straight into each other and the disc doesn't say where they change. The list says there are ${count}, so I listened for the ${count - 1} likeliest places. The order comes from the list; the exact cuts are still by ear.`;
    }
  }
  if (!cuts && !segs) {
    const g = an.cand.filter(c => !c.weak && c.len >= minGap && c.t > 0.5 && c.t < T - 0.5); cuts = g.map(c => c.t); basis = 'silence';
    how = `No marks and no list for this program, so I cut at every silence of ${minGap} seconds or more. This is a guess worth checking.`;
    if (songs) how = `Cut at every silence of ${minGap} seconds or more, then matched against the list.`;
  }
  if (!segs) {
    segs = []; let a = 0; for (const c of [...cuts, T]) { segs.push({ from: a, to: c }); a = c; }
    if (basis === 'listen') segs.forEach((x, i) => { x.rough = !!((i && opt.soft[i - 1]) || opt.soft[i]); });
    // stray scraps join the neighbour they are closest to, except when the disc itself marked them
    if (basis === 'silence') for (let i = 0; i < segs.length; i++) if (segs.length > 1 && sounding(p, segs[i].from, segs[i].to) < minItem) {
      const gap = t => (an.cand.find(c => Math.abs(c.t - t) < 0.01) || { len: 9 }).len;
      const left = i > 0 ? gap(segs[i].from) : 99, right = i < segs.length - 1 ? gap(segs[i].to) : 99;
      if (left <= right) { segs[i - 1].to = segs[i].to; segs.splice(i, 1); } else { segs[i + 1].from = segs[i].from; segs.splice(i, 1); } i = Math.max(-1, i - 2);
    }
    if (songs && basis === 'listen' && segs.length === songs.length) segs.forEach((x, i) => { x.song = songs[i]; });
    else if (songs && basis !== 'index') assign(p, segs, songs);
  }
  segs = segs.filter(s => sounding(p, s.from, s.to) > 0.3);
  for (const s of segs) label(p, s, songs && basis !== undefined);
  return { segs, basis, how, listed: songs ? songs.length : 0 };
}
/** Lay a song list over ready-made pieces, skipping pieces that don't fit. */
function assign(p, segs, songs) {
  const n = segs.length, m = songs.length, len = segs.map(s => sounding(p, s.from, s.to));
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(1e9)), B = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); D[0][0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    if (i && D[i - 1][j] + 3 + Math.min(3, len[i - 1] / 60) < D[i][j]) { D[i][j] = D[i - 1][j] + 3 + Math.min(3, len[i - 1] / 60); B[i][j] = 1; }
    if (j && D[i][j - 1] + 6 < D[i][j]) { D[i][j] = D[i][j - 1] + 6; B[i][j] = 2; }
    if (i && j) { const d = songs[j - 1].seconds, c = d ? Math.min(12, Math.abs(len[i - 1] - d) / 4) : len[i - 1] < 45 ? 8 : 0; if (D[i - 1][j - 1] + c < D[i][j]) { D[i][j] = D[i - 1][j - 1] + c; B[i][j] = 3; } }
  }
  for (let i = n, j = m; i || j;) { const b = B[i][j]; if (b === 3) { segs[--i].song = songs[--j]; } else if (b === 1) segs[--i].song = null; else j--; }
}
function label(p, s, hasList) {
  const len = sounding(p, s.from, s.to); s.speech = speechness(p, s.from, s.to); s.notes = [];
  if (s.song) {
    s.kind = 'song'; s.sure = true; const { song } = s; s.title = song.title; s.artist = song.artist || ''; s.composer = song.composer || ''; s.year = song.year || ''; s.listed = song.seconds || 0;
    if (song.onDisc) s.notes.push(`the disc calls it "${song.onDisc}"`);
    if (s.listed && Math.abs(len - s.listed) > Math.max(8, s.listed * 0.05)) { s.notes.push(`${Math.abs(Math.round(len - s.listed))} s ${len > s.listed ? 'longer' : 'shorter'} than listed`); s.sure = false; }
    if (s.weak) { s.notes.push('no clear silence at a cut'); s.sure = false; }
  } else {
    const ann = len <= 100 && s.speech >= 0.6, short = len < 75 && hasList;
    s.kind = ann || short ? 'announcement' : 'song'; s.sure = false; s.title = '';
    s.notes.push(ann ? (hasList ? 'not on the song list, sounds like a voice' : 'short and sounds like a voice (a guess)') : short ? 'short and not on the song list (a guess)' : hasList ? 'not on the song list' : '');
    s.notes = s.notes.filter(Boolean);
  }
  if (s.rough !== undefined) { s.notes.push(s.rough ? 'cut placed by ear' : 'found by ear, at a pause'); s.sure = false; delete s.rough; }
  delete s.song; delete s.weak; delete s.off;
}
module.exports = { split, judgeMarks, analyse, speechness, sounding, FRAME };
