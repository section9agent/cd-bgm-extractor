'use strict';
// One opened disc: everything the window (or the command line) can ask for.
const fs = require('fs'), path = require('path');
const { DiscImage } = require('./image'), { readFs, readFile } = require('./cdifs'), { scan, decodeRange } = require('./scan');
const nov = require('./novelty'), { parseTitles, isText, joinLists, nice, bgmIndex, mbgm, knownList, addArtists } = require('./titles'), seg = require('./segment'), { Pool } = require('./encoder');
const lower = (a, v) => { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; };
const VERSION = require('../package.json').version;

class Session {
  static async open(file, opt = {}) {
    const s = new Session(); const say = s.say = opt.progress || (() => {});
    s.img = await DiscImage.open(file, { tmp: opt.tmp, progress: x => say('Unzipping the disc image', x) });
    try {
      s.fs = readFs(s.img); s.scan = scan(s.img, s.fs, x => say('Reading every sector and sorting the programs', x));
    } catch (e) { s.close(); throw e; }
    s.programs = s.scan.programs; s.discTexts = []; s.lists = []; s.listSource = '';
    if (!s.programs.length) { const n = s.scan.stats; s.close(); throw new Error(n.audio ? 'I only found very short sounds on this disc, no music programs.' : 'There is no CD-i sound on this image. If it\'s a normal audio CD, any CD ripper will do.'); }
    for (const f of s.fs.files) if (f.size > 0 && f.size < 400000 && !(f.attr & 0x1000)) {
      let b; try { b = readFile(s.img, f); } catch { continue; }
      const ix = bgmIndex(b); if (ix) { s.index = ix; s.indexName = f.path; continue; } if (!isText(b)) continue; const text = b.toString('latin1'); s.discTexts.push({ name: f.path, text });
      const l = parseTitles(text); if (l) { l.name = f.path; s.lists.push(l); }
    }
    if (s.lists.length) { s.lists.sort((a, b) => (a.product || a.name).localeCompare(b.product || b.name, 'en', { numeric: true })); s.listSource = 'disc'; }
    if (s.index) for (const p of s.programs) { // turn disc addresses into times inside each program
      const it = s.index[p.channel]; if (!it || !it.length) continue; const sec = l => lower(p.sect, l - s.img.lba0) * p.secPerSector;
      const x = it.map(i => ({ from: sec(i.a), to: Math.min(p.seconds, sec(i.b) + p.secPerSector) })).filter(i => i.to - i.from > 1); if (x.length >= it.length * 0.8) p.index = x;
    }
    if (!s.lists.length && s.scan.stats.rtHead.length) { const l = mbgm(Buffer.concat(s.scan.stats.rtHead), (s.index || []).map(c => c.length).filter(Boolean)); if (l) { s.lists.push(l); s.listSource = 'disc'; } }
    s.name = discName(s); const known = opt.known === false ? null : knownList(s.name);
    if (known && !s.lists.length) { s.lists.push(known); s.listSource = 'app'; } else if (known) s.artistsFrom = addArtists(s.lists, known) ? 'app' : '';
    say('Finding where each song starts', 0.99); s.kinds = seg.judgeMarks(s.programs);
    s.fileName = s.img.name; s.resplit(); return s;
  }
  /** Song list for each program, or null. Only used when the numbers can be lined up. */
  songLists() {
    const j = joinLists(this.lists); if (!j.length) return this.programs.map(() => null);
    if (j.length === this.programs.length) return j.map(x => x.songs);
    const by = this.programs.map((p, i) => { const m = j.filter(x => x.n === i + 1); return m.length === 1 ? m[0].songs : null; });
    return by;
  }
  resplit(opt = {}, only = null) {
    const L = this.songLists(); this.splits ||= [];
    this.programs.forEach((p, i) => { if (only === null || only === i) this.splits[i] = seg.split(p, { ...opt, songs: L[i], kinds: this.kinds, listen: (bonus, count) => nov.changes(this.img, p, { sense: opt.sense ?? 0.5, bonus, count, progress: x => (this.say || (() => {}))(`Listening for song changes in program ${i + 1}`, x) }) }); });
    return this.splits;
  }
  addLists(texts) {
    const ls = texts.map(t => { const l = parseTitles(t.text, true); if (l) l.name = t.name; return l; }).filter(Boolean);
    if (!ls.length) throw new Error('I couldn\'t find any song titles in that file.');
    ls.sort((a, b) => (a.product || a.name).localeCompare(b.product || b.name, 'en', { numeric: true })); this.lists = ls; this.listSource = 'you'; this.artistsFrom = ''; const n = joinLists(ls).length;
    this.resplit(); return { programs: n, songs: ls.reduce((a, l) => a + l.groups.reduce((x, g) => x + g.songs.length, 0), 0), matched: this.songLists().filter(Boolean).length };
  }
  wave(i, points = 2400) {
    const p = this.programs[i], n = p.pk.length, a = new Uint8Array(points);
    for (let k = 0; k < points; k++) { let m = 0; for (let j = Math.floor(k * n / points), e = Math.max(j + 1, Math.floor((k + 1) * n / points)); j < e && j < n; j++) if (p.pk[j] > m) m = p.pk[j]; a[k] = Math.min(255, Math.round(Math.sqrt(m / 32768) * 255)); } return a;
  }
  zoom(i, from, to, points) { const p = this.programs[i], f = p.frameRate, out = new Uint8Array(points); for (let k = 0; k < points; k++) { let m = 0; const a = Math.floor((from + (to - from) * k / points) * f), b = Math.max(a + 1, Math.floor((from + (to - from) * (k + 1) / points) * f)); for (let j = Math.max(0, a); j < b && j < p.pk.length; j++) if (p.pk[j] > m) m = p.pk[j]; out[k] = Math.min(255, Math.round(Math.sqrt(m / 32768) * 255)); } return out; }
  classify(i, from, to) { const p = this.programs[i]; return { speech: seg.speechness(p, from, to), sound: seg.sounding(p, from, to) }; }
  trimmed(i, from, to) {
    const p = this.programs[i], an = seg.analyse(p), f = p.frameRate; let a = Math.max(0, Math.floor(from * f)), b = Math.min(an.db.length, Math.ceil(to * f)); const A = a, B = b;
    const t = an.thr - 6; while (a < b && an.db[a] < t) a++; while (b > a && an.db[b - 1] < t) b--; if (a >= b) return [from, to];
    return [Math.max(from, (a / f) - 0.15), Math.min(to, b / f + 0.35)];
  }
  pcm(i, from, to) { const p = this.programs[i], r = p.coding.rate; return { pcm: decodeRange(this.img, p, from * r, to * r), rate: r, channels: p.coding.channels }; }
  summary() {
    const st = this.scan.stats;
    return { version: VERSION, name: this.name, fileName: this.fileName, volume: this.fs.volume, album: this.fs.album, publisher: this.fs.publisher || '', fsOk: this.fs.ok,
      seconds: this.programs.reduce((a, p) => a + p.seconds, 0), lists: this.lists.map(l => ({ name: l.name, style: l.style, product: l.product, category: l.category })), listSource: this.listSource, artistsFrom: this.artistsFrom || '', texts: this.discTexts.map(t => t.name),
      programs: this.programs.map((p, i) => ({ index: i, file: p.file, channel: p.channel, rate: p.coding.rate, channels: p.coding.channels, level: p.coding.level, bits: p.coding.bits, seconds: p.seconds, marks: count(p.marks.map(m => m.kind)), ...this.splits[i] })),
      extras: this.scan.extras.length, missing: st.addressJumps, kinds: this.kinds, stride: this.img.stride };
  }
  /** A small text file describing how the disc is built. No music inside. */
  report() {
    const L = [], s = this.summary(), st = this.scan.stats, t = x => `${Math.floor(x / 60)}:${(x % 60).toFixed(2).padStart(5, '0')}`;
    L.push(`CD-BGM Extractor ${VERSION} disc report`, `Image: ${this.fileName}  ${this.img.size} bytes  stride ${this.img.stride}  start ${this.img.start}  first LBA ${this.img.lba0}${this.img.scrambled ? '  scrambled' : ''}`, `Volume "${s.volume}"  album "${s.album}"  publisher "${s.publisher}"  application "${this.fs.application || ''}"`, ...this.fs.notes, '', 'SECTORS', `audio ${st.audio}  video ${st.video}  data ${st.data}  empty ${st.empty}  odd ${st.other + st.badHeader}  address jumps ${st.addressJumps}`, 'file/channel/submode/coding : count');
    for (const [k, v] of Object.entries(st.sub).sort().slice(0, 400)) L.push(`  ${k} : ${v}`);
    L.push('', 'FILES (lba, bytes, attributes, file number)'); for (const f of this.fs.files) L.push(`  ${String(f.lba).padStart(7)} ${String(f.size).padStart(10)} ${f.attr.toString(16).padStart(4, '0')} ${f.fileNo}  ${f.path}`);
    L.push('', 'MARKS JUDGED'); for (const k of Object.values(this.kinds)) L.push(`  ${k.kind}: ${k.count} in ${k.programs} programs, ${(k.share * 100).toFixed(0)}% beside silence, ${k.good ? 'used' : 'not used'}`);
    this.programs.forEach((p, i) => {
      L.push('', `PROGRAM ${i + 1}  file ${p.file} channel ${p.channel} coding ${p.ci.toString(16)}  level ${p.coding.level} ${p.coding.channels === 2 ? 'stereo' : 'mono'} ${p.coding.rate} Hz  ${t(p.seconds)}  sectors ${p.sect.length} from ${p.sect[0]} to ${p.sect[p.sect.length - 1]}`);
      const an = seg.analyse(p); L.push(`  typical ${an.loud.toFixed(0)} dB, floor ${an.floor.toFixed(0)} dB, silence below ${an.thr.toFixed(0)} dB`);
      if (p.marks.length) L.push('  marks: ' + p.marks.slice(0, 120).map(m => `${m.kind}@${t(m.at * p.secPerSector)}${m.name ? '(' + m.name + ')' : ''}`).join(' ') + (p.marks.length > 120 ? ` ... ${p.marks.length} in all` : ''));
      L.push('  silences: ' + an.cand.filter(c => !c.weak && c.len >= 0.4).slice(0, 200).map(c => `${t(c.a)}+${c.len.toFixed(1)}`).join(' ')); L.push('  ' + this.splits[i].how);
      this.splits[i].segs.forEach((g, k) => L.push(`  ${String(k + 1).padStart(3)} ${t(g.from)} - ${t(g.to)}  ${g.kind}  voice ${(g.speech * 100).toFixed(0)}%  ${g.title}${g.listed ? ' [' + t(g.listed) + ']' : ''}  ${g.notes.join('; ')}`));
    });
    if (st.rtData.length) { L.push('', `DATA INSIDE THE SOUND STREAM (${st.rtData.length})`); for (const d of st.rtData.slice(0, 200)) L.push(`  ${d.i} ${d.f}/${d.c}/${d.sm.toString(16)} ${d.hex}`); }
    L.push('', 'SMALL FILES ON THE DISC (first bytes)');
    for (const f of this.fs.files.filter(f => f.size < 200000).slice(0, 80)) { const b = readFile(this.img, f, 512); L.push(`--- ${f.path} (${f.size})`); if (isText(b)) L.push(b.toString('latin1').replace(/\r\n?/g, '\n')); else for (let o = 0; o < Math.min(b.length, 256); o += 32) L.push('  ' + b.toString('hex', o, o + 32) + '  ' + b.toString('latin1', o, o + 32).replace(/[^ -~]/g, '.')); }
    return L.join('\n') + '\n';
  }
  /** items: [{program, number, from, to, kind, title, artist, composer, year}] */
  async export(items, opt, progress = () => {}) {
    const root = path.join(opt.folder, safe(opt.album || this.name)); fs.mkdirSync(root, { recursive: true }); const made = [], used = new Set(), pool = new Pool(); let n0 = 0;
    try { for (const it of items) {
      const [a, b] = opt.trim === false ? [it.from, it.to] : this.trimmed(it.program, it.from, it.to), x = this.pcm(it.program, a, b);
      if (opt.trim !== false) fade(x.pcm, x.channels, x.rate);
      const num = `${it.program + 1}${String(it.number).padStart(2, '0')}`, title = it.title || (it.kind === 'announcement' ? 'Announcement' : 'Untitled');
      const dir = it.kind === 'announcement' ? path.join(root, 'Announcements') : opt.folders === false ? root : path.join(root, `Program ${it.program + 1}`); fs.mkdirSync(dir, { recursive: true });
      let base = safe(`${num} - ${it.artist ? it.artist + ' - ' : ''}${title}`), n = base, c = 2; while (used.has(path.join(dir, n).toLowerCase())) n = `${base} (${c++})`; used.add(path.join(dir, n).toLowerCase());
      const ext = opt.format || 'flac', meta = { title, artist: it.artist, composer: it.composer, year: it.year, album: opt.album || this.name, track: it.number, disc: it.program + 1, genre: it.kind === 'announcement' ? 'Announcement' : 'Background music' };
      const f = path.join(dir, `${n}.${ext}`); made.push(f);
      await pool.push({ file: f, ext, pcm: x.pcm, rate: x.rate, channels: x.channels, meta }, () => progress(++n0 / items.length, path.basename(f)));
    } await pool.finish(); } finally { pool.close(); }
    if (opt.texts !== false && this.discTexts.length) { const d = path.join(root, 'Texts from the disc'); fs.mkdirSync(d, { recursive: true }); for (const t of this.discTexts) fs.writeFileSync(path.join(d, safe(t.name.replace(/\//g, '_')) + (/\.\w{2,4}$/.test(t.name) ? '' : '.txt')), t.text, 'latin1'); }
    return { root, files: made };
  }
  close() { this.img && this.img.close(); }
}
function discName(s) {
  const pt = s.discTexts.find(t => /production_title$/i.test(t.name)), hid = s.lists.find(l => /AEI/.test(l.style)), a = s.fs.album, n = s.fs.volume;
  const m = /^BACKGROUND MUSIC \((.+)\)$/i.exec(a);
  const x = (pt && pt.text.trim()) || (m && m[1]) || (hid && hid.product) || (a && !/^(AEI CDi Music|CD-BGM)$/i.test(a) && a) || n || a || s.img.name; return nice(x.split(/[\r\n]/)[0]).replace(/\b(Uk|Usa|Ii|Iii)\b/g, w => w.toUpperCase());
}
const count = a => a.reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {});
const safe = s => { let x = String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 140).replace(/[. ]+$/, ''); if (!x || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x)) x = '_' + x; return x; };
function fade(p, ch, rate) { const n = Math.min(Math.round(rate * 0.005), Math.floor(p.length / ch / 2)), L = p.length / ch; for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { p[i * ch + c] = p[i * ch + c] * i / n; p[(L - 1 - i) * ch + c] = p[(L - 1 - i) * ch + c] * i / n; } }
module.exports = { Session, safe };
