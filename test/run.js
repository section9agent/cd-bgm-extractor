'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'); const { build, philipsText, wav } = require('./make-disc'), { Session } = require('../core/session');
const dir = process.argv[2] || path.join(require('os').homedir(), 'testdata'), A = path.join(dir, 'audio'), info = JSON.parse(fs.readFileSync(path.join(A, 'list.json'))); const secs = Object.fromEntries(info.map(x => [x.name, x.seconds]));
const W1 = ['Neon', 'Velvet', 'Midnight', 'Chrome', 'Palm', 'Laser', 'Sunset', 'Static'], W2 = ['Escalator', 'Food Court', 'Skyline', 'Arcade', 'Lobby', 'Parking Lot', 'Cassette', 'Fountain']; let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function progs(n, per, withAnn, gap) { let c = 0, a = 0; return Array.from({ length: n }, () => { const r = []; for (let k = 0; k < per; k++) { const i = c++; r.push({ name: `song${String(i % 24).padStart(2, '0')}`, title: `${W1[i % 8]} ${W2[(i * 3 + (i >> 3)) % 8]}`, composer: 'C.LAUDE', gap: gap() }); if (withAnn && (k % 2 === 1) && k < per - 1) r.push({ name: `ann${a++ % 8}`, gap: gap() }); } return r; }); }
function check(name, s, truth) {
  let tot = 0, ok = 0, kindOk = 0, titleOk = 0, titles = 0, extra = 0, worst = 0; truth.forEach((t, i) => { const g = s.splits[i].segs; for (const x of t) { tot++; const m = g.find(y => Math.abs(y.from - x.from) < 2.2 && y.to >= x.to - 1 && y.to - x.to < 5); if (!m) { console.log('   missed', i + 1, x.name, x.from.toFixed(1), x.to.toFixed(1), g.filter(y => y.to > x.from - 5 && y.from < x.to + 5).map(y => `${y.from.toFixed(1)}-${y.to.toFixed(1)}`).join(' ')); continue; } ok++; worst = Math.max(worst, x.from - m.to, m.from - x.from); if ((m.kind === 'announcement') === x.name.startsWith('ann')) kindOk++; else console.log('   kind', x.name, m.kind, m.speech.toFixed(2)); if (m.title) { titles++; if (m.title === x.title) titleOk++; } } extra += Math.max(0, g.length - t.length); });
  console.log(`${name}: ${ok}/${tot} pieces, ${kindOk} right kind, titles ${titleOk}/${titles}, extra ${extra}, basis ${s.splits.map(x => x.basis)[0]}, cuts into a song by at most ${Math.max(0, worst).toFixed(3)} s`);
}
(async () => {
  const D = path.join(dir, 'discs'); fs.mkdirSync(D, { recursive: true }); const g13 = () => 1 + rnd() * 1.5, cases = [];
  let P = progs(8, 4, true, g13); const song = p => p.filter(x => x.title).map(x => ({ ...x, seconds: secs[x.name] }));
  cases.push(['philips-style-list-no-marks', P, { texts: [['bgm_titels1', Buffer.from(philipsText(900, P.slice(0, 4).map(song)))], ['bgm_titels2', Buffer.from(philipsText(901, P.slice(4).map(song)))]], album: 'Neon Mall 900' }]);
  cases.push(['stereo-record-marks', progs(4, 5, true, g13), { stereo: true, marks: 'record', align: true, album: 'Stereo Lobby' }]);
  cases.push(['mono-trigger-marks', progs(4, 4, true, g13), { marks: 'trigger', align: true }]);
  cases.push(['silence-only-2448-offset', progs(2, 5, true, g13), { stride: 2448, offset: 1000 }]);
  cases.push(['scrambled-silence', progs(1, 4, true, g13), { scramble: true, stereo: true }]);
  cases.push(['short-gaps-0.3s-list', (P = progs(4, 5, false, () => 0.3)), { texts: [['bgm_titels1', Buffer.from(philipsText(77, P.map(song)))]] }]);
  const only = process.argv[3];
  for (const [n, p, o] of cases) { if (only && !n.startsWith(only)) continue; const f = path.join(D, n + '.bin'), tf = f + '.json'; let truth; if (fs.existsSync(tf)) truth = JSON.parse(fs.readFileSync(tf)); else { truth = build(f, A, p, o); fs.writeFileSync(tf, JSON.stringify(truth)); } const s = await Session.open(f); check(n, s, truth);
    // sound check: decoded audio against the original
    const p0 = truth[0][0], w = wav(path.join(A, p0.name + '.wav')), x = s.pcm(0, 0, 20); let e = 0, v = 0; for (let i = 0; i < 37800 * 20; i++) { const r = x.channels === 2 ? w[i * 2] : (w[i * 2] + w[i * 2 + 1]) >> 1, d = x.pcm[i * x.channels] - r; e += d * d; v += r * r; } console.log(`   decode signal to noise ${(10 * Math.log10(v / e)).toFixed(1)} dB; mid-stream seek exact: ${same(s)}`); fs.writeFileSync(path.join(D, n + '.report.txt'), s.report()); s.close(); }
})();
function same(s) { const a = s.pcm(0, 0, 40), b = s.pcm(0, 31.7, 33), o = Math.round(31.7 * 37800) * a.channels; for (let i = 0; i < b.pcm.length; i++) if (a.pcm[o + i] !== b.pcm[i]) return false; return true; }
