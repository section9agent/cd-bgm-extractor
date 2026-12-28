'use strict';
// Understands the song lists that travel with CD-BGM discs.
const fs = require('fs'), path = require('path');
const clean = s => s.replace(/\s+/g, ' ').trim();
const nice = s => clean(s).toLowerCase().replace(/(^|[\s(\[\-\/."&])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());

/** Philips BMS list: fixed columns, "TRACK 1".."TRACK 4", durations written 3.28 */
function philips(txt) {
  if (!/^\s*TRACK\s+\d+\s*$/im.test(txt) || !/\d\.\d\d\s*$/m.test(txt)) return null;
  const lines = txt.split(/\r\n|\r|\n/), groups = []; let cur = null, col = null;
  const prod = /(?:Produktienummer|Product\w*)\s+(\S+)/i.exec(txt), cat = /Categor\w+\s+(.+?)(?:\s{2,}|$)/im.exec(txt);
  for (const l of lines) {
    if (/TITEL|TITLE/i.test(l) && /DUUR|DURATION|TIME|\bDUR\b/i.test(l)) { const c = l.search(/COMPONIST|COMPOSER/i); if (c > 0) col = c; continue; }
    const rule = !col && /^(-{10,}\s+)-{10,}/.exec(l); if (rule) { col = rule[1].length; continue; } // no headings I know: the dashes under them show the columns too
    let m = /^\s*TRACK\s+(\d+)\s*$/i.exec(l); if (m) { cur = { n: +m[1], songs: [] }; groups.push(cur); continue; }
    if (!cur || /^[\s-]*$/.test(l)) continue;
    m = /^(.*?)\s+(?:((?:19|20)\d\d)\s+)?(\d{1,2})[.:](\d\d)\s*$/.exec(l); if (!m) continue;
    let t = m[1], comp = '';
    if (col && t.length > col) { comp = clean(t.slice(col)); t = t.slice(0, col); }
    else if (!col) { const p = t.split(/\s{2,}/); t = p[0]; comp = p.slice(1).join(' '); }
    if (clean(t)) cur.songs.push({ title: nice(t), raw: clean(t), composer: comp, year: m[2] || '', seconds: +m[3] * 60 + +m[4] });
  }
  const g = groups.filter(x => x.songs.length);
  return g.length ? { style: 'Philips BMS title list', product: prod ? prod[1] : '', category: cat ? clean(cat[1]) : '', groups: g } : null;
}
/** "Downey Jr., Robert And Sting" -> "Robert Downey Jr. And Sting"; real band names with commas stay. */
function flip(a) {
  if (/^(blood|peter|earth|emerson|crosby|tyler),/i.test(a)) return a;
  const m = /^([^,]+), ([^,&]+?)((?:\s+(?:And|With|Featuring|Feat\.?|Ft\.?|Vs\.?)\s.*)|(?:\s*[&(].*))?$/i.exec(a);
  return m && m[2].split(' ').length <= 3 ? clean(`${m[2]} ${m[1]}${m[3] || ''}`) : a;
}
/** AEI / DMX discs hide a full playlist in data sectors at the head of the music file ("MBGM", 512 bytes per song). */
function mbgm(b, counts) {
  if (b.length < 640 || b.toString('latin1', 0, 4) !== 'MBGM') return null;
  const str = (o, n) => { const e = b.indexOf(0, o); return clean(b.toString('latin1', o, e < 0 || e > o + n ? o + n : e)); }, songs = [];
  const total = counts.reduce((x, y) => x + y, 0);
  for (let o = 128; o + 410 <= b.length && songs.length < total; o += 512) { const t = str(o + 180, 150), a = str(o + 20, 80); if (!t && !a) break; songs.push({ artist: flip(a), title: (t || a).replace(/^(.+), (The|A|An)( [(\[].*)?$/, '$2 $1$3'), label: str(o + 340, 38), catalog: str(o + 380, 30), seconds: 0 }); }
  if (!songs.length || total !== songs.length) return null; let k = 0;
  return { style: 'AEI / DMX hidden playlist', product: str(64, 60), category: '', name: 'inside the music file', groups: counts.map((n, i) => ({ n: i + 1, songs: songs.slice(k, k += n) })) };
}
/** DMX/AEI list: artist / title / label blocks, then "track0 s01 s02 ..." */
function dmx(txt) {
  const idx = [...txt.matchAll(/^\s*track\s*(\d+)\s+((?:s\d+\s*)+)$/gim)]; if (!idx.length) return null;
  const body = txt.slice(0, idx[0].index).split(/\r\n|\r|\n/).map(clean).join('\n').split(/\n{2,}/).map(b => b.split('\n').filter(Boolean)).filter(b => b.length);
  const want = idx.reduce((n, m) => n + m[2].trim().split(/\s+/).length, 0);
  const head = body.length > want ? body.splice(0, body.length - want).flat().join(' ') : '';
  if (body.length !== want) return null;
  
  return { style: 'DMX / AEI playlist', product: head, category: '', groups: idx.map(m => ({ n: +m[1] + 1, songs: m[2].trim().split(/\s+/).map(s => {
    const b = body[+s.slice(1) - 1] || ['?']; return { artist: flip(b[0]), title: b[1] || b[0], label: b.slice(2).join(' '), seconds: 0 }; }) })) };
}
/** Simple list for hand-made playlists: "Program 1" headings, "Artist - Title 3:45" lines. */
function plain(txt) {
  const groups = []; let cur = null, disc = '';
  for (const raw of txt.split(/\r\n|\r|\n/)) {
    const l = clean(raw); if (!l || l[0] === '#') continue;
    const dm = !cur && /^disc:\s*(.+)$/i.exec(l); if (dm) { disc = dm[1]; continue; }
    let m = /^(?:program(?:me)?|track|block|segment|channel)\s*(\d+)\s*:?$/i.exec(l); if (m) { cur = { n: +m[1], songs: [] }; groups.push(cur); continue; }
    if (!cur) { cur = { n: 1, songs: [] }; groups.push(cur); }
    let t = l.replace(/^\d{1,3}[.)]\s+/, ''), s = 0;
    m = /[\s(\[]+(\d{1,2})[:.](\d\d)[)\]]?$/.exec(t); if (m) { s = +m[1] * 60 + +m[2]; t = t.slice(0, m.index); }
    const p = t.split(/\s+[-–—]\s+|\t/); if (!clean(t)) continue;
    cur.songs.push(p.length > 1 ? { artist: clean(p[0]), title: clean(p.slice(1).join(' - ')), seconds: s } : { title: clean(t), seconds: s });
  }
  const g = groups.filter(x => x.songs.length); return g.length ? { style: 'your song list', disc, product: '', category: '', groups: g } : null;
}
function parseTitles(txt, allowPlain) { return philips(txt) || dmx(txt) || (allowPlain ? plain(txt) : null); }
/** The "BGMINDEX" file: start and end disc address of every item, per channel. */
function bgmIndex(b) {
  if (b.length < 80 || b.toString('latin1', 0, 8) !== 'BGMINDEX') return null;
  const bc = v => (v >> 4) * 10 + (v & 15), at = o => (bc(b[o]) * 60 + bc(b[o + 1])) * 75 + bc(b[o + 2]) - 150, chans = [];
  let first = b.length; for (let o = 8, c = 0; o + 4 <= first && c < 32; o += 4, c++) {
    const n = b.readUInt16BE(o), p = b.readUInt16BE(o + 2); if (!n || p < 12 || p + 8 > b.length) { chans.push(null); continue; }
    first = Math.min(first, p); chans.push(p);
  }
  // The stored count can be one short (AEI Commuter Pop, hours 3 and 4), so read on to the next channel's table.
  const ps = chans.filter(p => p !== null).sort((x, y) => x - y);
  chans.forEach((p, i) => { const items = [], end = p === null ? 0 : ps.find(q => q > p) || b.length; for (let o = p; p !== null && o + 8 <= end; o += 8) { const x = { a: at(o), b: at(o + 4) }; if (x.b <= x.a || (items.length && x.a < items[items.length - 1].a)) break; items.push(x); } chans[i] = items; });
  return chans.some(c => c.length) ? chans : null;
}
const isText = b => { if (b.length < 8) return false; let t = 0; const n = Math.min(b.length, 4096); for (let i = 0; i < n; i++) { const c = b[i]; if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c >= 0xc0) t++; } return t / n > 0.95; };
/** Lists that come with the app (lists/*.txt). The "Disc:" line at the top says which disc each one is for. */
function knownList(name) {
  const dir = path.join(__dirname, '..', 'lists'); let files = []; try { files = fs.readdirSync(dir).filter(f => /\.txt$/i.test(f)); } catch {}
  for (const f of files) { const l = plain(fs.readFileSync(path.join(dir, f), 'utf8')); if (l && l.disc && l.disc.toLowerCase() === name.toLowerCase()) return { ...l, name: f, style: 'list that comes with the app' }; }
  return null;
}
const bare = t => t.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Add the known list's artists to the disc's own titles. Only if both have the same number of songs in every program. */
function addArtists(lists, known) {
  const mine = joinLists(lists), theirs = known.groups; if (mine.length !== theirs.length || mine.some((g, i) => g.songs.length !== theirs[i].songs.length)) return false;
  mine.forEach((g, i) => g.songs.forEach((s, k) => { const t = theirs[i].songs[k]; if (!s.artist && t.artist) s.artist = t.artist; if (bare(t.title) !== bare(s.title)) { s.onDisc = s.title; s.title = t.title; } })); return true;
}
/** Several lists in a row (say 246 then 247) are numbered on: 1-4, then 5-8. */
function joinLists(lists) {
  const programs = [];
  for (const l of lists) for (const g of l.groups) programs.push({ list: l, n: g.n, songs: g.songs });
  return programs;
}
module.exports = { parseTitles, isText, joinLists, nice, bgmIndex, mbgm, knownList, addArtists };
