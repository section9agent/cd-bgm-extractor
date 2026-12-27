'use strict';
// CD-i / CD-ROM XA ADPCM decoder (levels A, B, C; mono and stereo).
// Written from the Green Book description and checked against the E-Di
// emulator's decoder (crates/cdi-core/src/cdic.rs, MIT).
const K0 = [0, 240, 460, 392];
const K1 = [0, 0, -208, -220];

/** Decode the "coding information" byte of an audio sector. */
function coding(ci) {
  const stereo = (ci & 3) === 1, bits8 = ((ci >> 4) & 3) === 1, half = ((ci >> 2) & 3) === 1;
  const valid = (ci & 3) <= 1 && ((ci >> 2) & 3) <= 1 && ((ci >> 4) & 3) <= 1;
  const rate = half ? 18900 : 37800, channels = stereo ? 2 : 1;
  const units = bits8 ? 4 : 8;
  const frames = 18 * units * 28 / channels; // sample frames per sector
  return {
    valid, stereo, channels, rate, bits: bits8 ? 8 : 4, emphasis: !!(ci & 0x40), units, frames,
    level: bits8 ? 'A' : half ? 'C' : 'B',
    // one sector out of this many keeps the sound playing in real time
    interval: Math.round(frames / rate * 75),
  };
}

/** Decode one sector's 2304 audio bytes at `off`. `st` = [l0,l1,r0,r1] carries over. */
function decodeSector(buf, off, c, st, out, outPos) {
  const { stereo, units, bits } = c;
  const ch = stereo ? 2 : 1;
  for (let g = 0; g < 18; g++) {
    const b = off + g * 128, base = outPos + g * units * 28;
    for (let u = 0; u < units; u++) {
      const p = bits === 8 ? buf[b + 4 + u] : buf[b + 4 + (u & 3) + (u & 4) * 2];
      const k0 = K0[(p >> 4) & 3], k1 = K1[(p >> 4) & 3];
      let range = p & 15; if (range > 12) range = 12;
      const side = stereo ? (u & 1) * 2 : 0;
      let s0 = st[side], s1 = st[side + 1];
      let o = stereo ? base + (u >> 1) * 56 + (u & 1) : base + u * 28;
      const d = b + 16 + (bits === 8 ? u : u >> 1), hi = u & 1;
      for (let i = 0; i < 28; i++) {
        const raw = buf[d + i * 4];
        const x = bits === 8 ? (raw << 24) >> 16 : (hi ? ((raw >> 4) << 28) : (raw << 28)) >> 16;
        let v = (x >> range) + ((k0 * s0 + k1 * s1 + 128) >> 8);
        if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
        s1 = s0; s0 = v; out[o] = v; o += ch;
      }
      st[side] = s0; st[side + 1] = s1;
    }
  }
}
module.exports = { coding, decodeSector };
