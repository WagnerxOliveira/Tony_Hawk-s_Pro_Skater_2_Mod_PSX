'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const WEB_DIR = path.join(ROOT, 'web');
const DATA_DIR = path.join(WEB_DIR, 'data');
const MEDIA_DIR = path.join(WEB_DIR, 'media_local');
const BUILD_DIR = path.join(ROOT, 'build');
const ORIG_DIR = path.join(ROOT, 'originals_backup');
const DOCS_DIR = path.join(ROOT, 'docs');
const REPO_DOCS_DIR = path.join(ROOT, 'repo', 'Docs');

const FFMPEG = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');
const FFPROBE = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffprobe.exe');
const CHDMAN = path.join(ROOT, 'crash_3_psx', 'Crash_Bandicoot_3_Warped_PSX_Reverse_Engineering_THPS2', 'Tools', 'bin', 'chdman.exe');

const SLUS_RAM_BASE = 0x80010000;
const ramToOff = a => (a - SLUS_RAM_BASE) + 0x800;
const offToRam = o => (SLUS_RAM_BASE + (o - 0x800)) >>> 0;
const hex = (n, w = 8) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const alignUp = (n, a) => (n + (a - 1)) & ~(a - 1);

function nsHash(str) {
  let v1 = 0xFFFFFFFF >>> 0;
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    let a1 = (c ^ v1) & 0xFF;
    for (let k = 0; k < 8; k++) {
      v1 = (((v1 << 1) | (v1 >>> 31)) >>> 0);
      if (a1 & 1) v1 = (v1 ^ 0xEDB88320) >>> 0;
      a1 >>>= 1;
    }
  }
  return v1 >>> 0;
}

function sha256File(p) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  let pos = 0;
  while (true) {
    const n = fs.readSync(fd, buf, 0, buf.length, pos);
    if (n <= 0) break;
    h.update(buf.subarray(0, n));
    pos += n;
  }
  fs.closeSync(fd);
  return h.digest('hex');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(filePath, obj) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
}

function readCStr(buf, off, maxLen = 256) {
  if (off < 0 || off >= buf.length) return null;
  const end = buf.indexOf(0, off);
  if (end < 0 || end - off > maxLen) return null;
  return buf.subarray(off, end).toString('latin1');
}

function readSlusStr(buf, ramAddr, maxLen = 256) {
  if (!ramAddr || ramAddr < SLUS_RAM_BASE || ramAddr >= SLUS_RAM_BASE + buf.length - 0x800) return null;
  const off = ramToOff(ramAddr);
  const s = readCStr(buf, off, maxLen);
  if (s === null) return null;
  return /^[\x20-\x7E\x80-\xFF]*$/.test(s) ? s : null;
}

function createRamReader(slusBuf, voicesBuf) {
  let residentBuf = null;
  let residentEnd = 0x800F1800;
  if (voicesBuf && voicesBuf.length >= 30 * 2048) {
    const hsPtrOff = ramToOff(0x800E2674);
    const rawHs = (slusBuf && slusBuf.length >= hsPtrOff + 4) ? slusBuf.readUInt32LE(hsPtrOff) : 0x800F9000;
    const extEnd = (rawHs >= 0x800F1800 && rawHs <= 0x80100000) ? rawHs : 0x800F9000;
    const extBytes = extEnd - 0x800F1800;
    if (extBytes > 0 && voicesBuf.length >= 30 * 2048 + extBytes) {
      residentBuf = Buffer.concat([
        voicesBuf.subarray(0, 30 * 2048),
        voicesBuf.subarray(voicesBuf.length - extBytes),
      ]);
      residentEnd = extEnd;
    } else {
      residentBuf = voicesBuf.subarray(0, 30 * 2048);
    }
  }
  const locate = addr => {
    if (addr >= 0x80010000 && addr < 0x80010000 + slusBuf.length - 0x800) {
      return { buf: slusBuf, off: ramToOff(addr) };
    }
    if (residentBuf && addr >= 0x800E2800 && addr < residentEnd) {
      return { buf: residentBuf, off: addr - 0x800E2800 };
    }
    return null;
  };
  return {
    locate,
    readU32(addr) {
      const r = locate(addr);
      if (!r || r.off + 4 > r.buf.length) return 0;
      return r.buf.readUInt32LE(r.off);
    },
    readU16(addr) {
      const r = locate(addr);
      if (!r || r.off + 2 > r.buf.length) return 0;
      return r.buf.readUInt16LE(r.off);
    },
    readStr(addr, maxLen = 256) {
      const r = locate(addr);
      if (!r) return null;
      const s = readCStr(r.buf, r.off, maxLen);
      if (s === null) return null;
      return /^[\x20-\x7E\x80-\xFF]*$/.test(s) ? s : null;
    },
  };
}

// --- ISO-9660 Directory Parser (reads real 2352-byte MODE2 sectors) ---
function readIsoUserSectors(fd, lba, count) {
  const out = Buffer.alloc(count * 2048);
  const raw = Buffer.alloc(2352);
  for (let i = 0; i < count; i++) {
    fs.readSync(fd, raw, 0, 2352, (lba + i) * 2352);
    raw.copy(out, i * 2048, 24, 24 + 2048);
  }
  return out;
}

function parseIsoDir(fd, dirLba, dirSize, prefix = '') {
  const buf = readIsoUserSectors(fd, dirLba, Math.ceil(dirSize / 2048));
  const files = [];
  let pos = 0;
  while (pos < dirSize) {
    const recLen = buf[pos];
    if (recLen === 0) {
      pos = ((pos >> 11) + 1) << 11;
      continue;
    }
    const lba = buf.readUInt32LE(pos + 2);
    const size = buf.readUInt32LE(pos + 10);
    const flags = buf[pos + 25];
    const nameLen = buf[pos + 32];
    const rawName = buf.subarray(pos + 33, pos + 33 + nameLen).toString('ascii');
    if (rawName !== '\x00' && rawName !== '\x01') {
      const cleanName = rawName.replace(/;1$/, '');
      const fullPath = prefix ? `${prefix}\\${cleanName}` : cleanName;
      const suOff = pos + 33 + nameLen + ((nameLen % 2 === 0) ? 1 : 0);
      const su = buf.subarray(suOff, pos + recLen);
      const xaAttr = (su.length >= 14 && su[6] === 0x58 && su[7] === 0x41) ? su.readUInt16BE(4) : null;
      if (flags & 2) {
        files.push(...parseIsoDir(fd, lba, size, fullPath));
      } else {
        files.push({
          path: fullPath,
          lba,
          size,
          sectors: Math.ceil(size / 2048),
          isXaForm2: xaAttr !== null && Boolean(xaAttr & 0x1000),
          xaAttr: xaAttr !== null ? hex(xaAttr, 4) : null,
        });
      }
    }
    pos += recLen;
  }
  return files;
}

function parseIsoFiles(isoPath) {
  const fd = fs.openSync(isoPath, 'r');
  try {
    const pvd = readIsoUserSectors(fd, 16, 1);
    const volSpaceSectors = pvd.readUInt32LE(80);
    const rootLba = pvd.readUInt32LE(156 + 2);
    const rootSize = pvd.readUInt32LE(156 + 10);
    const files = parseIsoDir(fd, rootLba, rootSize, '');
    files.sort((a, b) => a.lba - b.lba);
    const stat = fs.statSync(isoPath);
    return {
      totalBytes: stat.size,
      totalSectors: Math.floor(stat.size / 2352),
      pvdSectors: volSpaceSectors,
      files,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// --- CD.HED / CD.WAD / .PRE helpers ---
function parseHed(hedPath) {
  const buf = fs.readFileSync(hedPath);
  const entries = [];
  for (let off = 0; off + 12 <= buf.length; off += 12) {
    const hash = buf.readUInt32LE(off);
    if (hash === 0 && off + 4 === buf.length) break;
    const offset = buf.readUInt32LE(off + 4);
    const size = buf.readUInt32LE(off + 8);
    entries.push({ idx: entries.length, hash, hashHex: hex(hash), offset, size, sectors: Math.max(1, Math.ceil(size / 2048)) });
  }
  return entries;
}

function classifyBuffer(b, size) {
  if (size === 0) return { type: 'EMPTY', ext: '.bin' };
  const u32 = b.length >= 4 ? b.readUInt32LE(0) : 0;
  const ascii4 = b.subarray(0, 4).toString('ascii');
  if (b[0] === 0x42 && b[1] === 0x4D) return { type: 'BMP', ext: '.bmp' };
  if (u32 === 0x00020004 || u32 === 0x00020006 || u32 === 0x00020003) return { type: 'PSX', ext: '.psx' };
  if (ascii4 === '_TRG') return { type: 'TRG', ext: '.trg' };
  if (ascii4 === 'pBAV') return { type: 'VAB', ext: '.vab' };
  if (ascii4 === '#ifn') return { type: 'PSH', ext: '.psh' };
  if (u32 === 0x00004E25) return { type: 'PRK', ext: '.prk' };
  if (u32 === 0x3C020000) return { type: 'OVL_BIN', ext: '.bin' };
  if (u32 === 0x00000001 && size < 4096) return { type: 'OVL_REL', ext: '.rel' };
  if (u32 >= 2 && u32 <= 200 && b.length >= 20) {
    const nul = b.indexOf(0, 4);
    if (nul > 6 && nul < 24) {
      const first = b.subarray(4, nul).toString('ascii');
      if (/^[A-Za-z0-9_]+\.[A-Za-z0-9]{2,4}$/.test(first)) return { type: 'PRE', ext: '.pre' };
    }
  }
  return { type: 'DATA', ext: '.dat' };
}

function parsePreArchive(buf) {
  const cnt = buf.readUInt32LE(0);
  let pos = 4;
  const items = [];
  for (let i = 0; i < cnt; i++) {
    const nul = buf.indexOf(0, pos);
    if (nul < 0) break;
    const name = buf.subarray(pos, nul).toString('ascii');
    pos += alignUp(nul - pos + 1, 4);
    const size = buf.readUInt32LE(pos);
    pos += 4;
    const dataOffset = pos;
    const data = buf.subarray(pos, pos + size);
    items.push({ index: i, name, offset: dataOffset, size, data });
    pos = (i < cnt - 1) ? alignUp(pos + size, 4) : pos + size;
  }
  return items;
}

function loadWadCatalog() {
  const { execFileSync } = require('child_process');
  const raw = execFileSync('node', [path.join(ROOT, 'tools', 'thps2_wad.js'), 'list'], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const list = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s*\|\s*(0x[0-9A-F]{8})\s*\|\s*(\S+)\s*\|\s*off=(0x[0-9A-F]{8})\s*\|\s*sz=\s*(\d+)\s*\|\s*(.+)$/);
    if (m) {
      const offset = parseInt(m[4], 16);
      const size = parseInt(m[5], 10);
      const name = m[6].trim();
      list.push({
        idx: parseInt(m[1], 10),
        hash: parseInt(m[2], 16) >>> 0,
        hashHex: m[2],
        type: m[3],
        offset,
        offsetHex: m[4],
        size,
        sectors: Math.max(1, Math.ceil(size / 2048)),
        name,
        resolved: !name.startsWith('(unknown_'),
      });
    }
  }
  return list;
}

// --- Sony PS1 SPU-ADPCM 4-bit Decoder (Exact Fixed-Point Hardware Filters) ---
const SPU_K0 = [0, 60, 115, 98, 122];
const SPU_K1 = [0, 0, -52, -55, -60];

function decodeSpuAdpcmToPcm16(buf, opts = {}) {
  const stopOnFlag1 = opts.stopOnFlag1 !== false;
  const stopOnSentinel07 = opts.stopOnSentinel07 !== false;
  const numBlocks = Math.floor(buf.length / 16);
  const samples = [];
  let s1 = 0;
  let s2 = 0;

  for (let blk = 0; blk < numBlocks; blk++) {
    const o = blk * 16;
    const hdr0 = buf[o];
    const flags = buf[o + 1];

    // Sony VABTool silent stop sentinel (0x07, 0x00, 0x77...)
    if (stopOnSentinel07 && hdr0 === 0x07 && flags === 0x00 && buf[o + 2] === 0x77 && buf[o + 3] === 0x77) {
      break;
    }
    if (flags === 0x07) break;

    let shift = hdr0 & 0x0F;
    if (shift > 12) shift = 9; // PS1 SPU hardware quirk
    const filter = Math.min(4, (hdr0 >> 4) & 0x0F);
    const k0 = SPU_K0[filter];
    const k1 = SPU_K1[filter];

    // Skip silent lead-in / trailing stop block if all 14 payload bytes are 0 and it's the final stop
    const isAllZeroPayload = (flags === 0x01) && buf.subarray(o + 2, o + 16).every(b => b === 0);
    if (isAllZeroPayload && blk > 0 && stopOnFlag1) break;

    for (let j = 2; j < 16; j++) {
      const byteVal = buf[o + j];
      for (let nibIdx = 0; nibIdx < 2; nibIdx++) {
        let nib = nibIdx === 0 ? (byteVal & 0x0F) : ((byteVal >> 4) & 0x0F);
        if (nib >= 8) nib -= 16;
        const shifted = (nib << 12) >> shift;
        let sample = shifted + Math.trunc((s1 * k0 + s2 * k1 + 32) / 64);
        if (sample > 32767) sample = 32767;
        else if (sample < -32768) sample = -32768;
        s2 = s1;
        s1 = sample;
        samples.push(sample);
      }
    }

    if (stopOnFlag1 && (flags & 0x01)) {
      // One-shot stop flag (unless it's a looping tone with bit 1 = 0x02)
      if (!(flags & 0x02)) break;
    }
  }

  const out = Int16Array.from(samples);
  // Remove severe SPU-ADPCM IIR integrator DC drift if present (prevents playback clicks in browsers)
  if (out.length > 32) {
    let sum = 0;
    for (let i = 0; i < out.length; i++) sum += out[i];
    const mean = sum / out.length;
    if (Math.abs(mean) > 400) {
      const m = Math.round(mean);
      for (let i = 0; i < out.length; i++) {
        let v = out[i] - m;
        if (v > 32767) v = 32767;
        else if (v < -32768) v = -32768;
        out[i] = v;
      }
    }
  }
  return out;
}

// --- Sony CD-ROM XA ADPCM 4-bit Decoder (Stereo/Mono, 37800/18900 Hz) ---
// Each Mode 2 Form 2 audio sector payload (2304 B starting right after the 8-byte subheader)
// holds 18 sound groups x 128 B = 2016 stereo sample pairs (or 4032 mono samples).
function decodeXaPayloadSectorsToPcm16(sectorPayloads, isStereo = true) {
  const XA_K0 = [0, 60, 115, 98];
  const XA_K1 = [0, 0, -52, -55];
  const samplesPerSector = isStereo ? (18 * 4 * 28 * 2) : (18 * 8 * 28);
  const out = new Int16Array(sectorPayloads.length * samplesPerSector);
  let outPos = 0;
  let l1 = 0, l2 = 0, r1 = 0, r2 = 0;

  for (let s = 0; s < sectorPayloads.length; s++) {
    const sec = sectorPayloads[s];
    for (let g = 0; g < 18; g++) {
      const base = g * 128;
      if (isStereo) {
        for (let pair = 0; pair < 4; pair++) {
          const suL = pair * 2;
          const suR = pair * 2 + 1;
          const pL = sec[base + 4 + suL];
          const pR = sec[base + 4 + suR];
          let shL = pL & 0x0F; if (shL > 12) shL = 9;
          let shR = pR & 0x0F; if (shR > 12) shR = 9;
          const flL = (pL >> 4) & 0x03;
          const flR = (pR >> 4) & 0x03;
          const k0L = XA_K0[flL], k1L = XA_K1[flL];
          const k0R = XA_K0[flR], k1R = XA_K1[flR];

          const byteOff = pair; // 0..3 inside each 4-byte word of the 28-word data block
          for (let w = 0; w < 28; w++) {
            const b = sec[base + 16 + w * 4 + byteOff];
            let nL = b & 0x0F; if (nL >= 8) nL -= 16;
            let nR = (b >> 4) & 0x0F; if (nR >= 8) nR -= 16;

            let vL = ((nL << 12) >> shL) + Math.trunc((l1 * k0L + l2 * k1L + 32) / 64);
            if (vL > 32767) vL = 32767; else if (vL < -32768) vL = -32768;
            l2 = l1; l1 = vL;

            let vR = ((nR << 12) >> shR) + Math.trunc((r1 * k0R + r2 * k1R + 32) / 64);
            if (vR > 32767) vR = 32767; else if (vR < -32768) vR = -32768;
            r2 = r1; r1 = vR;

            out[outPos++] = vL;
            out[outPos++] = vR;
          }
        }
      } else {
        for (let su = 0; su < 8; su++) {
          const p = sec[base + 4 + su];
          let sh = p & 0x0F; if (sh > 12) sh = 9;
          const fl = (p >> 4) & 0x03;
          const k0 = XA_K0[fl], k1 = XA_K1[fl];
          const byteOff = su >> 1;
          const hiNib = su & 1;
          for (let w = 0; w < 28; w++) {
            const b = sec[base + 16 + w * 4 + byteOff];
            let n = hiNib ? ((b >> 4) & 0x0F) : (b & 0x0F);
            if (n >= 8) n -= 16;
            let v = ((n << 12) >> sh) + Math.trunc((l1 * k0 + l2 * k1 + 32) / 64);
            if (v > 32767) v = 32767; else if (v < -32768) v = -32768;
            l2 = l1; l1 = v;
            out[outPos++] = v;
          }
        }
      }
    }
  }
  return out;
}

function analyzePcm16(pcm, sampleRate, channels) {
  let peak = 0;
  let sum = 0;
  let sumSq = 0;
  let clipped = 0;
  const n = pcm.length;
  for (let i = 0; i < n; i++) {
    const v = pcm[i];
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    if (a >= 32760) clipped++;
    sum += v;
    sumSq += v * v;
  }
  const frames = Math.floor(n / channels);
  return {
    samples: n,
    frames,
    durationSec: Number((frames / sampleRate).toFixed(3)),
    peakAbs: peak,
    rms: n > 0 ? Math.round(Math.sqrt(sumSq / n)) : 0,
    dcMean: n > 0 ? Math.round(sum / n) : 0,
    clippedRatio: n > 0 ? Number((clipped / n).toFixed(4)) : 0,
  };
}

function writeWavPcm16(filePath, pcmInt16, sampleRate, channels = 1) {
  ensureDir(path.dirname(filePath));
  const dataBytes = pcmInt16.length * 2;
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0, 'ascii');
  hdr.writeUInt32LE(36 + dataBytes, 4);
  hdr.write('WAVEfmt ', 8, 'ascii');
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20); // PCM
  hdr.writeUInt16LE(channels, 22);
  hdr.writeUInt32LE(sampleRate, 24);
  hdr.writeUInt32LE(sampleRate * channels * 2, 28);
  hdr.writeUInt16LE(channels * 2, 32);
  hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36, 'ascii');
  hdr.writeUInt32LE(dataBytes, 40);
  const body = Buffer.from(pcmInt16.buffer, pcmInt16.byteOffset, dataBytes);
  fs.writeFileSync(filePath, Buffer.concat([hdr, body]));
  return 44 + dataBytes;
}

// --- PNG Encoder (Zero dependency, crisp RGBA) ---
const CRC32_TAB = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC32_TAB[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function writePngRgba(filePath, w, h, rgba) {
  ensureDir(path.dirname(filePath));
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const rowBytes = w * 4;
  const raw = Buffer.alloc(h * (1 + rowBytes));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + rowBytes)] = 0;
    rgba.copy(raw, y * (1 + rowBytes) + 1, y * rowBytes, (y + 1) * rowBytes);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  fs.writeFileSync(filePath, Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]));
}

// --- Neversoft Windows BMP -> RGBA decoder (4bpp, 8bpp, 24bpp + magenta #FF00FF transparency) ---
function decodeBmpToRgba(buf, opts = {}) {
  if (buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4D) {
    throw new Error('BMP invalido');
  }
  const offBits = buf.readUInt32LE(10);
  const hdrSize = buf.readUInt32LE(14);
  const w = buf.readInt32LE(18);
  const rawH = buf.readInt32LE(22);
  const topDown = rawH < 0;
  const h = Math.abs(rawH);
  const bpp = buf.readUInt16LE(28);
  const clrUsed = buf.readUInt32LE(46);
  const magentaTransparent = opts.magentaTransparent !== false;

  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) {
    throw new Error(`Dimensoes BMP invalidas: ${w}x${h}`);
  }

  const rgba = Buffer.alloc(w * h * 4);
  let magIdx = -1;

  if (bpp === 8 || bpp === 4) {
    const nColors = clrUsed || (1 << bpp);
    const palOff = 14 + hdrSize;
    const pal = new Array(nColors);
    for (let i = 0; i < nColors; i++) {
      const po = palOff + i * 4;
      const b = buf[po], g = buf[po + 1], r = buf[po + 2];
      const isMag = (r >= 248 && g <= 8 && b >= 248);
      if (isMag && magIdx < 0) magIdx = i;
      pal[i] = [r, g, b, (magentaTransparent && isMag) ? 0 : 255];
    }
    const rowStride = ((w * bpp + 31) >> 5) << 2;
    for (let y = 0; y < h; y++) {
      const srcY = topDown ? y : (h - 1 - y);
      const rowOff = offBits + srcY * rowStride;
      for (let x = 0; x < w; x++) {
        let ci;
        if (bpp === 8) {
          ci = buf[rowOff + x];
        } else {
          const bv = buf[rowOff + (x >> 1)];
          ci = (x & 1) ? (bv & 0x0F) : ((bv >> 4) & 0x0F);
        }
        const c = pal[ci] || [0, 0, 0, 255];
        const d = (y * w + x) * 4;
        rgba[d] = c[0]; rgba[d + 1] = c[1]; rgba[d + 2] = c[2]; rgba[d + 3] = c[3];
      }
    }
  } else if (bpp === 24) {
    const rowStride = ((w * 24 + 31) >> 5) << 2;
    for (let y = 0; y < h; y++) {
      const srcY = topDown ? y : (h - 1 - y);
      const rowOff = offBits + srcY * rowStride;
      for (let x = 0; x < w; x++) {
        const b = buf[rowOff + x * 3];
        const g = buf[rowOff + x * 3 + 1];
        const r = buf[rowOff + x * 3 + 2];
        const isMag = (r >= 248 && g <= 8 && b >= 248);
        const d = (y * w + x) * 4;
        rgba[d] = r; rgba[d + 1] = g; rgba[d + 2] = b;
        rgba[d + 3] = (magentaTransparent && isMag) ? 0 : 255;
      }
    }
  } else {
    throw new Error(`BMP bpp nao suportado: ${bpp}`);
  }

  return { w, h, bpp, magIdx, rgba };
}

module.exports = {
  ROOT,
  WEB_DIR,
  DATA_DIR,
  MEDIA_DIR,
  BUILD_DIR,
  ORIG_DIR,
  DOCS_DIR,
  REPO_DOCS_DIR,
  FFMPEG,
  FFPROBE,
  CHDMAN,
  SLUS_RAM_BASE,
  ramToOff,
  offToRam,
  hex,
  alignUp,
  nsHash,
  sha256File,
  ensureDir,
  writeJson,
  readCStr,
  readSlusStr,
  createRamReader,
  parseIsoFiles,
  parseHed,
  classifyBuffer,
  parsePreArchive,
  loadWadCatalog,
  decodeSpuAdpcmToPcm16,
  decodeXaPayloadSectorsToPcm16,
  analyzePcm16,
  writeWavPcm16,
  writePngRgba,
  decodeBmpToRgba,
};
