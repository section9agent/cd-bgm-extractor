#!/usr/bin/env node
'use strict';
// node cli.js <disc> [--out folder] [--format flac|wav|mp3] [--list titles.txt ...] [--report file] [--no-known: ignore the lists that come with the app]
const { Session } = require('./core/session'), fs = require('fs'), path = require('path');
(async () => {
  const a = process.argv.slice(2), get = k => { const r = []; for (let i = 0; i < a.length; i++) if (a[i] === k) r.push(a[i + 1]); return r; };
  if (!a[0]) return console.log('Usage: node cli.js disc.bin [--out folder] [--format flac|wav|mp3] [--list titles.txt] [--report report.txt]');
  const s = await Session.open(a[0], { known: !a.includes('--no-known') }); const L = get('--list'); if (L.length) console.log(s.addLists(L.map(f => ({ name: path.basename(f), text: fs.readFileSync(f, 'latin1') }))));
  for (const p of s.summary().programs) console.log(`Program ${p.index + 1}: ${(p.seconds / 60).toFixed(1)} min, level ${p.level} ${p.channels === 2 ? 'stereo' : 'mono'}, ${p.segs.filter(x => x.kind === 'song').length} songs, ${p.segs.filter(x => x.kind !== 'song').length} announcements. ${p.how}`);
  if (get('--report')[0]) fs.writeFileSync(get('--report')[0], s.report());
  if (get('--out')[0]) { const items = s.splits.flatMap((x, i) => x.segs.map((g, k) => ({ ...g, program: i, number: k + 1 }))); const r = await s.export(items, { folder: get('--out')[0], format: get('--format')[0] || 'flac' }); console.log(`${r.files.length} files in ${r.root}`); }
  s.close();
})().catch(e => { console.error(e.message); process.exit(1); });
