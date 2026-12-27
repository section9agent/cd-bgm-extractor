'use strict';
// Opens .cue / .bin / .img / .iso / .zip and presents it as numbered raw sectors.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const SYNC = Buffer.from('00ffffffffffffffffffff00', 'hex');
const bcd = v => (v >> 4) * 10 + (v & 15);

function zipEntries(fd, size) {
  const n = Math.min(size, 65557 + 20), tail = Buffer.alloc(n);
  fs.readSync(fd, tail, 0, n, size - n);
  let e = -1;
  for (let i = n - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This .zip looks damaged or incomplete. Try downloading it again.');
  let cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  if ((cdOff === 0xffffffff || cdSize === 0xffffffff) && e >= 20 && tail.readUInt32LE(e - 20) === 0x07064b50) {
    const r = Buffer.alloc(56); fs.readSync(fd, r, 0, 56, Number(tail.readBigUInt64LE(e - 12)));
    cdSize = Number(r.readBigUInt64LE(40)); cdOff = Number(r.readBigUInt64LE(48));
  }
  if (cdSize > 64e6 || cdOff + cdSize > size) throw new Error('This .zip looks damaged or incomplete. Try downloading it again.');
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
  const out = [];
  for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50;) {
    const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
    const it = { method: cd.readUInt16LE(p + 10), csize: cd.readUInt32LE(p + 20), size: cd.readUInt32LE(p + 24), off: cd.readUInt32LE(p + 42), name: cd.toString('utf8', p + 46, p + 46 + nl) };
    for (let x = p + 46 + nl, end = x + xl; x + 4 <= end;) {
      const id = cd.readUInt16LE(x), l = cd.readUInt16LE(x + 2); let q = x + 4;
      if (id === 1) for (const k of ['size', 'csize', 'off']) if (it[k] === 0xffffffff && q + 8 <= x + 4 + l) { it[k] = Number(cd.readBigUInt64LE(q)); q += 8; }
      x += 4 + l;
    }
    out.push(it); p += 46 + nl + xl + cl;
  }
  return out;
}

async function unzipDisc(file, tmpRoot, progress) {
  const fd = fs.openSync(file, 'r');
  try {
    const list = zipEntries(fd, fs.fstatSync(fd).size).filter(e => !e.name.endsWith('/'));
    const disc = list.filter(e => /\.(bin|img|iso|raw|mdf)$/i.test(e.name)).sort((a, b) => b.size - a.size)[0]
      || list.sort((a, b) => b.size - a.size)[0];
    if (!disc || disc.size < 2352 * 20) throw new Error('There is no disc image inside this .zip.');
    if (disc.method !== 0 && disc.method !== 8) throw new Error('This .zip uses a compression I can\'t read. Unzip it first, then open the .bin.');
    const h = Buffer.alloc(30); fs.readSync(fd, h, 0, 30, disc.off);
    const start = disc.off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const dir = fs.mkdtempSync(path.join(tmpRoot || os.tmpdir(), 'cdbgm-'));
    // the name inside the archive is never used as a path
    const out = path.join(dir, 'disc.bin'); let done = 0;
    const count = new Transform({ transform(c, _, cb) {
      done += c.length;
      if (done > disc.size + 1024) return cb(new Error('This .zip looks damaged.'));
      progress && progress(done / disc.size); cb(null, c);
    } });
    const src = fs.createReadStream(file, { start, end: start + disc.csize - 1 });
    const chain = disc.method === 8 ? [src, zlib.createInflateRaw(), count] : [src, count];
    try { await pipeline(...chain, fs.createWriteStream(out)); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
    return { out, dir, name: path.basename(disc.name.replace(/\\/g, '/')) };
  } finally { fs.closeSync(fd); }
}

function cueTarget(cue) {
  const txt = fs.readFileSync(cue, 'latin1'), dir = path.dirname(cue);
  const files = []; let cur = null;
  for (const line of txt.split(/\r?\n/)) {
    let m = /^\s*FILE\s+(?:"([^"]+)"|(\S+))/i.exec(line);
    if (m) { cur = { name: m[1] || m[2], data: false }; files.push(cur); continue; }
    if (cur && /^\s*TRACK\s+\d+\s+(MODE|CDI)/i.test(line)) cur.data = true;
  }
  const want = files.find(f => f.data) || files[0];
  if (want) {
    const p = path.resolve(dir, want.name.replace(/\\/g, '/').split('/').pop());
    if (fs.existsSync(p)) return p;
  }
  const same = cue.replace(/\.cue$/i, '');
  for (const x of ['.bin', '.BIN', '.img', '.iso']) if (fs.existsSync(same + x)) return same + x;
  throw new Error(`The .cue points at "${want ? want.name : '?'}", which isn't in the same folder. You can open the .bin directly instead, no .cue needed.`);
}

class DiscImage {
  static async open(file, opt = {}) {
    let bin = file, cleanup = null, shown = path.basename(file);
    if (/\.cue$/i.test(file)) bin = cueTarget(file);
    const head = Buffer.alloc(4), f0 = fs.openSync(bin, 'r'); fs.readSync(f0, head, 0, 4, 0); fs.closeSync(f0);
    if (head.readUInt32LE(0) === 0x04034b50) {
      const z = await unzipDisc(bin, opt.tmp, opt.progress); bin = z.out; cleanup = z.dir; shown = z.name;
    }
    try { const d = new DiscImage(bin); d.cleanup = cleanup; d.name = shown.replace(/\.(bin|img|iso|raw|cue|mdf|zip)$/i, ''); return d; }
    catch (e) { if (cleanup) fs.rmSync(cleanup, { recursive: true, force: true }); throw e; }
  }
  constructor(bin) {
    this.path = bin; this.fd = fs.openSync(bin, 'r'); this.size = fs.fstatSync(this.fd).size;
    try { this._layout(); } catch (e) { fs.closeSync(this.fd); throw e; }
  }
  _layout() {
    const b = Buffer.alloc(Math.min(this.size, 1 << 20)); fs.readSync(this.fd, b, 0, b.length, 0);
    let i = b.indexOf(SYNC);
    for (; i >= 0; i = b.indexOf(SYNC, i + 1)) {
      for (const s of [2352, 2448, 2368]) if (i + s + 12 <= b.length && b.compare(SYNC, 0, 12, i + s, i + s + 12) === 0) {
        this.start = i % s; this.stride = s; this.head = 0;
        // Some dumps are kept scrambled, the way the bits sit on the disc.
        this.scrambled = b[i + 15] === 0x62;
        return this._base(b, i);
      }
    }
    // 2336-byte sectors: sync and header removed, subheader kept twice.
    const looks = o => { let n = 0; for (let k = 0; k < 32; k++) { const p = o + k * 2336; if (p + 8 <= b.length && b.readUInt32LE(p) === b.readUInt32LE(p + 4) && b[p + 2]) n++; } return n; };
    if (looks(0) > 24) { this.start = 0; this.stride = 2336; this.head = 16; this.lba0 = 0; this.count = Math.floor(this.size / 2336); return; }
    if (this.size % 2048 === 0 && b.toString('latin1', 0x8001, 0x8006).match(/CD-I |CD001/)) throw new Error('This image was saved with 2048-byte sectors, which throws the music away. The disc needs to be ripped again in RAW mode (2352 bytes per sector).');
    throw new Error('I don\'t recognise this as a CD image. It needs to be a raw .bin (2352 bytes per sector).');
  }
  _base(b, i) {
    this.count = Math.floor((this.size - this.start) / this.stride);
    let h = b.subarray(i + 12, i + 16);
    if (this.scrambled) h = Buffer.from([h[0] ^ 1, h[1] ^ 0x80, h[2], h[3] ^ 0x60]);
    const abs = (bcd(h[0]) * 60 + bcd(h[1])) * 75 + bcd(h[2]);
    this.lba0 = abs - 150 - Math.floor((i - this.start) / this.stride); // address of the first stored sector
    if (Math.abs(this.lba0) > 400000) this.lba0 = 0;
  }
  /** Read n sectors starting at stored index i, as n*2352 bytes. */
  read(i, n, out) {
    n = Math.min(n, this.count - i); if (n <= 0) return 0;
    if (this.stride === 2352) fs.readSync(this.fd, out, 0, n * 2352, this.start + i * 2352);
    else {
      const t = Buffer.alloc(n * this.stride); fs.readSync(this.fd, t, 0, t.length, this.start + i * this.stride);
      for (let k = 0; k < n; k++) {
        const o = k * 2352;
        if (this.head) { SYNC.copy(out, o); out.fill(0, o + 12, o + 16); out[o + 15] = 2; }
        t.copy(out, o + this.head, k * this.stride, k * this.stride + 2352 - this.head);
      }
    }
    if (this.scrambled) { const T = scr(); for (let k = 0; k < n; k++) for (let j = 12, o = k * 2352; j < 2352; j++) out[o + j] ^= T[j - 12]; }
    return n;
  }
  /** 2048 data bytes of the sector at logical address lba, or null. */
  data(lba) {
    const i = lba - this.lba0; if (i < 0 || i >= this.count) return null;
    const b = Buffer.alloc(2352); if (!this.read(i, 1, b)) return null;
    return b[15] === 1 ? b.subarray(16, 2064) : b.subarray(24, 2072);
  }
  close() { try { fs.closeSync(this.fd); } catch {} if (this.cleanup) fs.rmSync(this.cleanup, { recursive: true, force: true }); }
}
let T;
function scr() {
  if (T) return T; T = Buffer.alloc(2340); let s = 1;
  for (let i = 0; i < 2340; i++) { let v = 0; for (let b = 0; b < 8; b++) { v |= (s & 1) << b; s = (s >> 1) | (((s ^ (s >> 1)) & 1) << 14); } T[i] = v; }
  return T;
}
module.exports = { DiscImage, scr, SYNC };
