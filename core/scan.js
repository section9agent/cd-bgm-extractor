'use strict';
// Walks every sector once: sorts the interleaved sound slices into programs,
// measures loudness, and notes every mark the disc carries.
const { coding, decodeSector } = require('./adpcm');
const SM = { EOR: 1, VIDEO: 2, AUDIO: 4, DATA: 8, TRIG: 16, FORM2: 32, RT: 64, EOF: 128 };
const FRAME = 252; // sample frames per loudness measurement (6.7 ms at 37.8 kHz)

function scan(img, fs, progress) {
  const streams = new Map(), stats = { audio: 0, video: 0, data: 0, empty: 0, other: 0, badHeader: 0, addressJumps: 0, rtData: [], rtHead: [], sub: {} };
  const N = 256, buf = Buffer.alloc(N * 2352); let prevAddr = null;
  for (let i = 0; i < img.count; i += N) {
    const n = img.read(i, N, buf);
    for (let k = 0; k < n; k++) {
      const o = k * 2352, idx = i + k;
      if (buf[o + 15] !== 2) { stats[buf[o + 15] === 1 ? 'data' : 'badHeader']++; prevAddr = null; continue; }
      const addr = (bcd(buf[o + 12]) * 60 + bcd(buf[o + 13])) * 75 + bcd(buf[o + 14]);
      if (prevAddr !== null && addr !== prevAddr + 1 && img.head === 0) stats.addressJumps++;
      prevAddr = addr;
      let h = o + 16; const f = buf[h], c = buf[h + 1], sm = buf[h + 2], ci = buf[h + 3];
      const key = `${f}/${c}/${sm.toString(16)}/${ci.toString(16)}`; stats.sub[key] = (stats.sub[key] || 0) + 1;
      if (sm & SM.AUDIO && sm & SM.FORM2) {
        stats.audio++;
        const C = coding(ci); if (!C.valid) { stats.other++; continue; }
        const sk = (f << 16) | (c << 8) | (ci & 0x3f);
        let s = streams.get(sk);
        if (!s) {
          s = { file: f, channel: c, ci: ci & 0x7f, c: C, sect: [], states: [], marks: [], st: new Int32Array(4), pcm: new Int16Array(C.frames * C.channels), rms: [], pk: [], zc: [] };
          streams.set(sk, s);
        }
        const j = s.sect.length, prev = j ? s.sect[j - 1] : idx;
        if (j && idx - prev > 75 + 2 * C.interval) s.marks.push({ kind: 'gap', at: j, len: (idx - prev) / 75 });
        if (sm & SM.TRIG) s.marks.push({ kind: 'trigger', at: j });
        if (sm & SM.EOR) s.marks.push({ kind: 'record', at: j + 1 });
        if (sm & SM.EOF) s.marks.push({ kind: 'file end', at: j + 1 });
        s.sect.push(idx); s.states.push(s.st[0], s.st[1], s.st[2], s.st[3]);
        decodeSector(buf, o + 24, C, s.st, s.pcm, 0); measure(s);
      } else if (sm & SM.VIDEO) stats.video++;
      else if (sm & SM.DATA) { stats.data++; if (sm & SM.RT && !(sm & SM.FORM2) && stats.rtHead.length < 64) stats.rtHead.push(Buffer.from(buf.subarray(o + 24, o + 2072))); if (sm & SM.RT && stats.rtData.length < 5000) stats.rtData.push({ i: idx, f, c, sm, hex: buf.toString('hex', o + 24, o + 56) }); }
      else stats.empty++;
      // marks can also sit on data or empty sectors of the same file
      if (!(sm & SM.AUDIO) && sm & (SM.TRIG | SM.EOR | SM.EOF) && sm & SM.RT) (stats.loose ||= []).push({ i: idx, f, c, sm });
    }
    progress && (i / N) % 40 === 0 && progress(i / img.count);
  }
  const all = [...streams.values()].map(s => finish(s, img, fs));
  for (const m of stats.loose || []) for (const s of all) if (s.file === m.f) {
    const at = lower(s.sect, m.i); if (at > 0 && at < s.sect.length) s.marks.push({ kind: m.sm & SM.TRIG ? 'trigger' : m.sm & SM.EOR ? 'record' : 'file end', at, loose: true });
  }
  for (const s of all) s.marks.sort((a, b) => a.at - b.at);
  const real = all.filter(s => s.seconds >= 20).sort((a, b) => a.file - b.file || a.channel - b.channel);
  const extras = all.filter(s => s.seconds < 20);
  return { programs: real, extras, stats };
}
const bcd = v => (v >> 4) * 10 + (v & 15);
function lower(a, v) { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; }

function measure(s) {
  const p = s.pcm, ch = s.c.channels, L = p.length;
  for (let o = 0; o < L; o += FRAME * ch) {
    const e = Math.min(L, o + FRAME * ch); let sum = 0, pk = 0, z = 0, last = 0;
    for (let i = o; i < e; i++) { const v = p[i]; sum += v * v; const a = v < 0 ? -v : v; if (a > pk) pk = a; }
    for (let i = o; i < e; i += ch) { const v = p[i]; if ((v ^ last) < 0) z++; last = v; }
    s.rms.push(Math.sqrt(sum / (e - o))); s.pk.push(pk); s.zc.push(z);
  }
}
function finish(s, img, fs) {
  const c = s.c;
  const out = { file: s.file, channel: s.channel, ci: s.ci, coding: c, sect: Int32Array.from(s.sect), states: Int16Array.from(s.states), marks: s.marks,
    rms: Float32Array.from(s.rms), pk: Uint16Array.from(s.pk), zc: Uint16Array.from(s.zc),
    frameRate: c.rate / FRAME, seconds: s.sect.length * c.frames / c.rate, secPerSector: c.frames / c.rate };
  // each real-time file that starts inside this stream is a boundary too
  for (const f of (fs && fs.files) || []) {
    if (f.fileNo && f.fileNo !== s.file) continue;
    const at = lower(out.sect, f.lba - img.lba0);
    if (at > 0 && at < out.sect.length && out.sect[at] - (f.lba - img.lba0) < 80) out.marks.push({ kind: 'file start', at, name: f.path });
  }
  s.sect = s.states = null; return out;
}

/** Decode sample frames [from, to) of a program. Exact, because the decoder state was saved per sector. */
function decodeRange(img, p, from, to) {
  const c = p.coding, ch = c.channels; from = Math.max(0, Math.round(from)); to = Math.min(p.sect.length * c.frames, Math.round(to));
  const out = new Int16Array(Math.max(0, to - from) * ch); if (!out.length) return out;
  const a = Math.floor(from / c.frames), b = Math.ceil(to / c.frames), tmp = new Int16Array(c.frames * ch), sec = Buffer.alloc(2352);
  const st = Int32Array.from(p.states.subarray(a * 4, a * 4 + 4));
  for (let j = a; j < b; j++) {
    img.read(p.sect[j], 1, sec); decodeSector(sec, 24, c, st, tmp, 0);
    const base = j * c.frames, s0 = Math.max(0, from - base), s1 = Math.min(c.frames, to - base);
    out.set(tmp.subarray(s0 * ch, s1 * ch), (base + s0 - from) * ch);
  }
  return out;
}
module.exports = { scan, decodeRange, FRAME, SM };
