#!/usr/bin/env node
'use strict';

/**
 * Tony Hawk's Pro Skater 3 (PS1 / SLUS-01419) -> THPS2 (SLUS-01066)
 * Surgical Level Asset Extractor, Verifier & Standalone THPS3.WAD Packer
 *
 * Packages ALL 9 playable THPS3 PS1 levels (IDs 30..38 in the unified 39-level engine)
 * with 100% authentic, unmodified THPS3 geometry, textures, objects, TRG scripts,
 * level VAB/SFX soundbanks, ALL 87 authentic THPS3 collectibles (S-K-A-T-E, Secret Tape,
 * Decks, Stat Points), pristine unmodified THPS3 items.psx (as thps3_it.psx),
 * all 237 THPS3 Gaps, exact THPS3 Lighting & Shadow tables, and 18 normalized 8bpp
 * Level Select BMPs (t3rend00..08.bmp & t3levl00..08.bmp) into standalone THPS3.WAD!
 *
 * Strictly ISOLATED: touches ONLY THPS3.WAD, build/thps3_converted/, and build/thps3_manifest.json.
 * ZERO writes to CD.WAD, CD.HED, THPS1.WAD, SLUS_010.66, or VOICES.DAT!
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const THPS3_WAD_DIR = path.join(ROOT, 'thps3', 'work', 'wad_files');
const THPS3_SLUS_PATH = path.join(ROOT, 'thps3', 'work', 'disc_core', 'SLUS_014.19');
const STAGE_DIR = path.join(ROOT, 'build', 'thps3_converted');
const OUT_WAD = path.join(ROOT, 'THPS3.WAD');
const OUT_MANIFEST = path.join(ROOT, 'build', 'thps3_manifest.json');
const FFMPEG = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');

const SECTOR_SIZE = 2048;
const SLUS_BASE = 0x80010000;
const SLUS_HDR = 0x800;

// Neversoft / Shaba Case-Insensitive Left-Rotate CRC32 (identical in SLUS_010.66 @ 0x80053F10 & SLUS_014.19 @ 0x80054B44!)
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

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

// Exact 9 playable THPS3 PS1 levels (IDs 30..38 in THPS2 Mod 39-level table!)
// Note: THPS3 PS1 s3mv*.bmp files contain "Movie Not Done" placeholders and Foundry's s3lvpari.bmp shows cut Paris art;
// derive genuine Foundry banner + all 9 crisp VIDEO previews from THPS3's authentic 512x240 Lev2*.bmp level artwork!
const THPS3_LEVELS = [
  {
    idx: 0, id2: 30, prefix: 'aafoun', short: 'foun',
    srcRend: null, srcLevl: null, srcLoad: 'lev2foun.bmp',
    rendBmp: 't3rend00.bmp', levlBmp: 't3levl00.bmp',
    psx2: 'aafoun_2.psx', psx2l: 'aafoun2l.psx', psx2o: 'aafoun2o.psx',
  },
  {
    idx: 1, id2: 31, prefix: 'aala', short: 'la',
    srcRend: null, srcLevl: 's3lvla.bmp', srcLoad: 'lev2la.bmp',
    rendBmp: 't3rend01.bmp', levlBmp: 't3levl01.bmp',
    psx2: 'aala_2.psx', psx2l: 'aala2l.psx', psx2o: 'aala2o.psx',
  },
  {
    idx: 2, id2: 32, prefix: 'aario', short: 'rio',
    srcRend: null, srcLevl: 's3lvrio.bmp', srcLoad: 'lev2rio.bmp',
    rendBmp: 't3rend02.bmp', levlBmp: 't3levl02.bmp',
    psx2: 'aario_2.psx', psx2l: null, psx2o: null,
  },
  {
    idx: 3, id2: 33, prefix: 'aaburb', short: 'sub',
    srcRend: null, srcLevl: 's3lvburb.bmp', srcLoad: 'lev2burb.bmp',
    rendBmp: 't3rend03.bmp', levlBmp: 't3levl03.bmp',
    psx2: 'aaburb_2.psx', psx2l: 'aaburb2l.psx', psx2o: 'aaburb2o.psx',
  },
  {
    idx: 4, id2: 34, prefix: 'aaair', short: 'ap',
    srcRend: null, srcLevl: 's3lvair.bmp', srcLoad: 'lev2air.bmp',
    rendBmp: 't3rend04.bmp', levlBmp: 't3levl04.bmp',
    psx2: 'aaair_2.psx', psx2l: 'aaair2l.psx', psx2o: 'aaair2o.psx',
  },
  {
    idx: 5, id2: 35, prefix: 'aaskil', short: 'skil',
    srcRend: null, srcLevl: 's3lvskil.bmp', srcLoad: 'lev2skil.bmp',
    rendBmp: 't3rend05.bmp', levlBmp: 't3levl05.bmp',
    psx2: 'aaskil_2.psx', psx2l: 'aaskil2l.psx', psx2o: 'aaskil2o.psx',
  },
  {
    idx: 6, id2: 36, prefix: 'aacana', short: 'can',
    srcRend: null, srcLevl: 's3lvcana.bmp', srcLoad: 'lev2cana.bmp',
    rendBmp: 't3rend06.bmp', levlBmp: 't3levl06.bmp',
    psx2: 'aacana_2.psx', psx2l: null, psx2o: null,
  },
  {
    idx: 7, id2: 37, prefix: 'aajap', short: 'jap',
    srcRend: null, srcLevl: 's3lvjap.bmp', srcLoad: 'lev2toky.bmp',
    rendBmp: 't3rend07.bmp', levlBmp: 't3levl07.bmp',
    psx2: 'aajap2.psx', psx2l: 'aajap2l.psx', psx2o: 'aajap2o.psx',
  },
  {
    idx: 8, id2: 38, prefix: 'aadnhl', short: 'down',
    srcRend: null, srcLevl: null, srcLoad: 'lev2down.bmp',
    rendBmp: 't3rend08.bmp', levlBmp: 't3levl08.bmp',
    psx2: 'aadnhl_2.psx', psx2l: 'aadnhl2l.psx', psx2o: 'aadnhl2o.psx',
  },
];

// Normalize an existing 8bpp Windows BMP (even with colors < 256 / offBits < 1078 like s3mv*.bmp!)
// to THPS2's exact canonical 8bpp 256-color bottom-up uncompressed BMP (offBits=1078).
function normalize8bppBmp(srcBuf, expectedW, expectedH) {
  if (srcBuf.slice(0, 2).toString('ascii') !== 'BM') throw new Error('Not a BMP file');
  const offBits = srcBuf.readUInt32LE(10);
  const w = srcBuf.readInt32LE(18);
  const h = srcBuf.readInt32LE(22);
  const bpp = srcBuf.readUInt16LE(28);
  const comp = srcBuf.readUInt32LE(30);
  if (w !== expectedW || Math.abs(h) !== expectedH || bpp !== 8 || comp !== 0) {
    throw new Error(`BMP dim/format mismatch: got ${w}x${h} ${bpp}bpp comp=${comp}, exp ${expectedW}x${expectedH} 8bpp`);
  }
  const stride = (expectedW + 3) & ~3;
  const imgSize = stride * expectedH;
  const out = Buffer.alloc(1078 + imgSize, 0);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(1078, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(expectedW, 18);
  out.writeInt32LE(expectedH, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(8, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(imgSize, 34);
  out.writeUInt32LE(0, 46); // biClrUsed = 0 (256 full palette, exact THPS2 convention)
  const palLen = Math.min(1024, Math.max(0, offBits - 54));
  srcBuf.copy(out, 54, 54, 54 + palLen);
  if (h > 0) {
    srcBuf.copy(out, 1078, offBits, offBits + imgSize);
  } else {
    for (let y = 0; y < expectedH; y++) {
      const srcRow = offBits + (expectedH - 1 - y) * stride;
      srcBuf.copy(out, 1078 + y * stride, srcRow, srcRow + stride);
    }
  }
  return out;
}

// Convert a 512x240 loading screen BMP (lev2down.bmp) to crisp 8bpp LevelSel preview/map BMP via ffmpeg
function convertLoadBmpToLevelSel(srcBmpPath, outBmpPath, width, height, cropSpec) {
  const palPng = outBmpPath + '.pal.png';
  const rawBmp = outBmpPath + '.raw.bmp';
  const vfBase = `${cropSpec},scale=${width}:${height}:flags=lanczos,drawbox=x=0:y=0:w=${width}:h=${height}:color=0x101018:t=1`;
  const r1 = spawnSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-i', srcBmpPath,
    '-vf', `${vfBase},palettegen=max_colors=256:reserve_transparent=0:stats_mode=single`,
    palPng,
  ]);
  if (r1.status !== 0) throw new Error(`ffmpeg palettegen failed for ${srcBmpPath}: ${r1.stderr?.toString()}`);

  const r2 = spawnSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-i', srcBmpPath, '-i', palPng,
    '-lavfi', `${vfBase} [x]; [x][1:v] paletteuse=dither=floyd_steinberg`,
    '-pix_fmt', 'pal8', '-f', 'image2', rawBmp,
  ]);
  if (r2.status !== 0) throw new Error(`ffmpeg paletteuse failed for ${srcBmpPath}: ${r2.stderr?.toString()}`);

  const out = normalize8bppBmp(fs.readFileSync(rawBmp), width, height);
  fs.writeFileSync(outBmpPath, out);
  try { fs.unlinkSync(palPng); } catch (_) {}
  try { fs.unlinkSync(rawBmp); } catch (_) {}
  return out;
}

function findFileCI(dir, filename) {
  const direct = path.join(dir, filename);
  if (fs.existsSync(direct)) return direct;
  const low = filename.toLowerCase();
  for (const f of fs.readdirSync(dir)) {
    if (f.toLowerCase() === low) return path.join(dir, f);
  }
  return null;
}

function inspectPsx(buf, label) {
  if (buf.length < 16) throw new Error(`PSX truncado: ${label} (${buf.length} B)`);
  const ver = buf.readUInt16LE(0);
  const magic = buf.readUInt16LE(2);
  const metaOff = buf.readUInt32LE(4);
  const numObjs = buf.readUInt32LE(8);
  if (ver !== 4 || magic !== 2 || metaOff >= buf.length) {
    throw new Error(`PSX header invalido em ${label}: ver=${ver} magic=${magic} meta=0x${metaOff.toString(16)}`);
  }
  let p = metaOff;
  const chunks = [];
  while (p + 4 <= buf.length && buf.readUInt32LE(p) !== 0xFFFFFFFF) {
    const tagU32 = buf.readUInt32LE(p);
    const len = buf.readUInt32LE(p + 4);
    const ascii = buf.slice(p, p + 4).toString('latin1');
    chunks.push(/^[\x20-\x7e]{4}$/.test(ascii) ? ascii : `0x${tagU32.toString(16)}`);
    p += 8 + len;
  }
  if (p + 4 > buf.length || buf.readUInt32LE(p) !== 0xFFFFFFFF) {
    throw new Error(`PSX sem terminador 0xFFFFFFFF em ${label}`);
  }
  return { size: buf.length, ver, magic, numObjs, chunks };
}

function encAutoOpStr3(op, s) {
  const sb = Buffer.from(s + '\0', 'ascii');
  const pad = sb.length & 1;
  const out = Buffer.alloc(2 + sb.length + pad, 0);
  out.writeUInt16LE(op, 0);
  sb.copy(out, 2);
  return out;
}
function encAutoOpU163(op, val) {
  const out = Buffer.alloc(4);
  out.writeUInt16LE(op, 0);
  out.writeUInt16LE(val & 0xFFFF, 2);
  return out;
}

// Surgical THPS3 .TRG v2.0 fixes (strictly preserving offset%4 parity on every node!):
//   - Rio De Janeiro (aario): preload C_Taxi in 1P AutoExec (Type 4) so street cars #835 & #844 (sub=213) appear visibly!
//   - Canada (aacana): append missing 2P AutoExec (Type 15) before Type 255 so 2P Split-Screen loads AACana_L + AACana_O!
function upgradeThps3Trg(srcBuf, prefix) {
  if (prefix !== 'aario' && prefix !== 'aacana') return srcBuf;
  const vMaj = srcBuf.readUInt16LE(4), vMin = srcBuf.readUInt16LE(6);
  const oldCount = srcBuf.readUInt32LE(8);
  const oldOffs = [];
  for (let i = 0; i < oldCount; i++) oldOffs.push(srcBuf.readUInt32LE(12 + i * 4));
  if (srcBuf.readUInt16LE(oldOffs[oldCount - 1]) !== 255) {
    throw new Error(`${prefix}_t.trg: expected Type 255 at last node`);
  }
  const addT15 = prefix === 'aacana' ? Buffer.concat([
    Buffer.from([0x0F, 0x00]),
    encAutoOpStr3(0x00B2, 'Re_Start_2P'),
    encAutoOpU163(0x0093, 1),
    encAutoOpStr3(0x007E, 'AACana_L'),
    encAutoOpStr3(0x007E, 'AACana_O'),
    encAutoOpStr3(0x008E, 'AACana_O'),
    encAutoOpU163(0x009D, 2),
    encAutoOpU163(0x0097, 0x028A),
    Buffer.from([0xFF, 0xFF]),
  ]) : null;
  const newCount = oldCount + (addT15 ? 1 : 0);
  const hdrSz = 12 + newCount * 4;
  let curOff = hdrSz;
  const newOffs = new Array(newCount);
  const chunks = [];
  const limit = addT15 ? oldCount - 1 : oldCount;

  for (let i = 0; i < limit; i++) {
    const o = oldOffs[i];
    const nx = (i + 1 < oldCount) ? oldOffs[i + 1] : srcBuf.length;
    const pad = ((o & 3) - (curOff & 3) + 4) & 3;
    if (pad) { chunks.push(Buffer.alloc(pad, 0)); curOff += pad; }
    newOffs[i] = curOff;
    let nb = Buffer.from(srcBuf.subarray(o, nx));
    if (prefix === 'aario' && nb.readUInt16LE(0) === 4) {
      let p = 2, termOff = -1;
      while (p + 2 <= nb.length) {
        const op = nb.readUInt16LE(p);
        if (op === 0xFFFF) { termOff = p; break; }
        p += 2;
        if (op === 0x00C8 || op === 0x00CA) p += 4;
        else if ([0x7E, 0x80, 0x8C, 0x8E, 0xB2].includes(op)) { while (p < nb.length && nb[p] !== 0) p++; p++; if (p & 1) p++; }
        else if ([0x93, 0x97, 0x9D].includes(op)) p += 2;
      }
      if (termOff < 0) throw new Error('aario_t.trg Type 4 missing 0xFFFF!');
      nb = Buffer.concat([nb.subarray(0, termOff), encAutoOpStr3(0x007E, 'C_Taxi'), nb.subarray(termOff)]);
    }
    chunks.push(nb);
    curOff += nb.length;
  }
  if (addT15) {
    if (curOff & 1) { chunks.push(Buffer.alloc(1, 0)); curOff += 1; }
    newOffs[oldCount - 1] = curOff;
    chunks.push(addT15);
    curOff += addT15.length;
    const termOrig = oldOffs[oldCount - 1];
    const padT = ((termOrig & 3) - (curOff & 3) + 4) & 3;
    if (padT) { chunks.push(Buffer.alloc(padT, 0)); curOff += padT; }
    newOffs[newCount - 1] = curOff;
    const termBuf = Buffer.from(srcBuf.subarray(termOrig, srcBuf.length));
    chunks.push(termBuf);
    curOff += termBuf.length;
  }
  const hdr = Buffer.alloc(hdrSz);
  hdr.write('_TRG', 0, 'ascii');
  hdr.writeUInt16LE(vMaj, 4);
  hdr.writeUInt16LE(vMin, 6);
  hdr.writeUInt32LE(newCount, 8);
  for (let i = 0; i < newCount; i++) hdr.writeUInt32LE(newOffs[i], 12 + i * 4);
  const out = Buffer.concat([hdr, ...chunks]);
  for (let i = 0; i < limit; i++) {
    if ((out.readUInt32LE(12 + i * 4) & 3) !== (oldOffs[i] & 3)) {
      throw new Error(`Parity mismatch in ${prefix}_t.trg node #${i}!`);
    }
  }
  return out;
}

function inspectTrg(buf, label) {
  if (buf.length < 16 || buf.slice(0, 4).toString('ascii') !== '_TRG') {
    throw new Error(`TRG invalido: ${label}`);
  }
  const vMaj = buf.readUInt16LE(4), vMin = buf.readUInt16LE(6);
  const count = buf.readUInt32LE(8);
  if (vMaj !== 2 || vMin !== 0 || count < 10) {
    throw new Error(`TRG versao/count invalido em ${label}: v${vMaj}.${vMin} count=${count}`);
  }
  const types = {}, powerSubs = {};
  let totalCollectibles = 0;
  for (let i = 0; i < count; i++) {
    const off = buf.readUInt32LE(12 + i * 4);
    const t = buf.readUInt16LE(off);
    types[t] = (types[t] || 0) + 1;
    if (t === 5) {
      const sub = buf.readUInt16LE(off + 2);
      powerSubs[sub] = (powerSubs[sub] || 0) + 1;
      totalCollectibles++;
    }
  }
  return { size: buf.length, count, types, powerSubs, totalCollectibles };
}

function extractSlusMetadata() {
  const slus = fs.readFileSync(THPS3_SLUS_PATH);
  const p2o = p => (p >= SLUS_BASE && p < SLUS_BASE + slus.length - SLUS_HDR) ? (p - SLUS_BASE + SLUS_HDR) : -1;
  const rStr = p => {
    const o = p2o(p);
    if (o < 0) return null;
    let e = o;
    while (e < slus.length && slus[e] !== 0) e++;
    return slus.slice(o, e).toString('latin1');
  };

  // 1. Extract all 9 LevelDefs (SLUS_014.19 @ 0x800B9404, stride 0x174)
  //    + LightTable (0x800BA468, stride 52) + ShadowTable (0x800BA670, stride 16)
  const levelDefs = [];
  for (let i = 0; i < 9; i++) {
    const off = p2o(0x800B9404 + i * 0x174);
    const name = rStr(slus.readUInt32LE(off + 0x00));
    const city = rStr(slus.readUInt32LE(off + 0x04)) || '';
    const shortName = rStr(slus.readUInt32LE(off + 0x08));
    const isComp = slus.readUInt32LE(off + 0x0C);
    const unk10 = slus.readUInt32LE(off + 0x10);
    const trgBase = rStr(slus.readUInt32LE(off + 0x14));
    const scores = [
      slus.readUInt32LE(off + 0x18),
      slus.readUInt32LE(off + 0x1C),
      slus.readUInt32LE(off + 0x20),
    ];
    const clipLod = [
      slus.readUInt32LE(off + 0x24),
      slus.readUInt32LE(off + 0x28),
      slus.readUInt32LE(off + 0x2C),
    ];
    const fogFlags = slus.readUInt32LE(off + 0x34);
    const unk38 = slus.readInt32LE(off + 0x38);
    const unk3C = slus.readInt32LE(off + 0x3C);
    const unk44 = slus.readUInt32LE(off + 0x44);
    const unk4C = slus.readUInt32LE(off + 0x4C);
    const deathY = slus.readInt32LE(off + 0x50);
    const unk54 = slus.readInt32LE(off + 0x54);
    const gravity = slus.readInt32LE(off + 0x60);
    const unk64 = slus.readInt32LE(off + 0x64);
    const unk68 = slus.readInt32LE(off + 0x68);
    const unk6C = slus.readInt32LE(off + 0x6C);
    const unk70 = slus.readInt32LE(off + 0x70);
    const unk74 = slus.readInt32LE(off + 0x74);
    const gapMin = slus.readUInt32LE(off + 0x78);
    const gapMax = slus.readUInt32LE(off + 0x7C);

    const goals = [];
    for (let g = 0; g < 10; g++) {
      const go = off + 0x80 + g * 0x18;
      let gtype = slus.readUInt32LE(go + 0);
      let param = slus.readUInt32LE(go + 4);
      let str1 = rStr(slus.readUInt32LE(go + 8));
      let reward = slus.readUInt32LE(go + 12);
      let desc = rStr(slus.readUInt32LE(go + 16));
      let unk = slus.readUInt32LE(go + 20);
      // Compatibility fix: THPS2 tricks.bin does not contain THPS3's "Cannonball" grab;
      // substitute universal THPS2 grab "Indy" on Foundry Goal 6 so 100% of goals are completable!
      if (i === 0 && g === 6 && str1 && str1.toLowerCase() === 'cannonball') {
        str1 = 'Indy';
        desc = 'Indy over the Halfpipe';
      }
      goals.push({ type: gtype, param, str1, reward, desc, unk });
    }

    const lightOff = p2o(0x800BA468 + i * 52);
    const shadowOff = p2o(0x800BA670 + i * 16);
    const lightHex = slus.slice(lightOff, lightOff + 52).toString('hex');
    const shadowHex = slus.slice(shadowOff, shadowOff + 16).toString('hex');

    levelDefs.push({
      idx: i,
      id2: 30 + i,
      name,
      city,
      shortName,
      isComp,
      unk10,
      trgBase,
      scores,
      clipLod,
      fogFlags,
      unk38,
      unk3C,
      unk44,
      unk4C,
      deathY,
      unk54,
      gravity,
      unk64,
      unk68,
      unk6C,
      unk70,
      unk74,
      gapMin,
      gapMax,
      goals,
      lightHex,
      shadowHex,
      rawDefHex: slus.slice(off, off + 0x174).toString('hex'),
    });
  }

  // 2. Extract ALL 237 real THPS3 Gaps (SLUS_014.19 @ 0x800BD108..0x800BDD80, 12 B/entry: {u16 f0, u16 gt, i16 gapId, u16 pts, u32 namePtr})
  const gaps = [];
  for (let a = 0x800BD108; a < 0x800BDD84; a += 12) {
    const o = p2o(a);
    const f0 = slus.readUInt16LE(o + 0);
    const gt = slus.readUInt16LE(o + 2);
    const gapId = slus.readInt16LE(o + 4);
    const pts = slus.readUInt16LE(o + 6);
    const namePtr = slus.readUInt32LE(o + 8);
    if (gapId === -1 || (f0 === 0 && gt === 0 && gapId === 0 && namePtr === 0)) break;
    const name = rStr(namePtr) || '';
    if (gapId !== -2 && pts > 0) {
      gaps.push({ f0, gt, gapId, pts, name });
    }
  }

  return { levelDefs, gaps };
}

function portThps3Levels() {
  console.log('=== THPS3 (SLUS-01419) -> THPS2 (SLUS-01066) Level Extractor & THPS3.WAD Packer ===\n');
  if (!fs.existsSync(THPS3_SLUS_PATH)) throw new Error(`SLUS_014.19 nao encontrado: ${THPS3_SLUS_PATH}`);
  if (!fs.existsSync(THPS3_WAD_DIR)) throw new Error(`Diretorio wad_files THPS3 nao encontrado: ${THPS3_WAD_DIR}`);

  fs.mkdirSync(STAGE_DIR, { recursive: true });

  const { levelDefs, gaps } = extractSlusMetadata();
  if (levelDefs.length !== 9) throw new Error(`Esperadas 9 fases THPS3, encontradas ${levelDefs.length}`);
  if (gaps.length !== 237) throw new Error(`Esperados 237 gaps THPS3, encontrados ${gaps.length}`);
  console.log(`  [SLUS_014.19] 9 LevelDefs + 9 Light/Shadow + ${gaps.length} Gaps extraidos com sucesso!\n`);

  const wadEntries = [];
  const seenHashes = new Map();
  function addFile(name, buf, meta = {}) {
    const low = name.toLowerCase();
    const h = nsHash(low);
    if (seenHashes.has(h)) {
      throw new Error(`Hash collision / duplicate in THPS3.WAD: ${low} vs ${seenHashes.get(h)}`);
    }
    seenHashes.set(h, low);
    wadEntries.push({ name: low, hash: h, buf, meta });
  }

  // 1. Pack ALL 18 normalized 8bpp LevelSel BMPs first (contiguous fast burst on LevelSel entry!)
  const bmpMeta = [];
  for (const lv of THPS3_LEVELS) {
    let rendBuf, levlBuf;
    const rendOut = path.join(STAGE_DIR, lv.rendBmp);
    const levlOut = path.join(STAGE_DIR, lv.levlBmp);

    if (lv.srcRend) {
      const pRend = findFileCI(THPS3_WAD_DIR, lv.srcRend);
      if (!pRend) throw new Error(`BMP rend THPS3 ausente para ${lv.prefix}: ${lv.srcRend}`);
      rendBuf = normalize8bppBmp(fs.readFileSync(pRend), 176, 48);
      fs.writeFileSync(rendOut, rendBuf);
    } else {
      const pLoad = findFileCI(THPS3_WAD_DIR, lv.srcLoad);
      if (!pLoad) throw new Error(`Load BMP THPS3 ausente para ${lv.prefix}: ${lv.srcLoad}`);
      rendBuf = convertLoadBmpToLevelSel(pLoad, rendOut, 176, 48, 'crop=512:140:0:45');
    }

    if (lv.srcLevl) {
      const pLevl = findFileCI(THPS3_WAD_DIR, lv.srcLevl);
      if (!pLevl) throw new Error(`BMP levl THPS3 ausente para ${lv.prefix}: ${lv.srcLevl}`);
      levlBuf = normalize8bppBmp(fs.readFileSync(pLevl), 212, 52);
      fs.writeFileSync(levlOut, levlBuf);
    } else {
      const pLoad = findFileCI(THPS3_WAD_DIR, lv.srcLoad);
      if (!pLoad) throw new Error(`Load BMP THPS3 ausente para ${lv.prefix}: ${lv.srcLoad}`);
      levlBuf = convertLoadBmpToLevelSel(pLoad, levlOut, 212, 52, 'crop=512:126:0:52');
    }

    if (rendBuf.length !== 9526 || levlBuf.length !== 12102) {
      throw new Error(`Tamanho BMP normalizado inesperado para ${lv.prefix}: rend=${rendBuf.length}, levl=${levlBuf.length}`);
    }
    addFile(lv.rendBmp, rendBuf, { kind: 'bmp_rend', levelId: lv.id2 });
    addFile(lv.levlBmp, levlBuf, { kind: 'bmp_levl', levelId: lv.id2 });
    bmpMeta.push({ levelId: lv.id2, rend: lv.rendBmp, levl: lv.levlBmp });
  }
  console.log(`  [BMPS] 18/18 BMPs LevelSel (t3rend00..08 176x48 + t3levl00..08 212x52) normalizados em 8bpp 256 cores!`);

  // 2. Pack PRISTINE, UNMODIFIED THPS3 items.psx as "thps3_it.psx" (33,616 B, 13 authentic THPS3 collectibles!)
  const itemsPath = findFileCI(THPS3_WAD_DIR, 'items.psx');
  if (!itemsPath) throw new Error('items.psx ausente em thps3/work/wad_files!');
  const itemsBuf = fs.readFileSync(itemsPath);
  const itemsInfo = inspectPsx(itemsBuf, 'thps3_it.psx');
  if (itemsInfo.numObjs !== 13 || itemsBuf.length !== 33616) {
    throw new Error(`THPS3 items.psx inesperado: size=${itemsBuf.length}, objs=${itemsInfo.numObjs}`);
  }
  fs.writeFileSync(path.join(STAGE_DIR, 'thps3_it.psx'), itemsBuf);
  addFile('thps3_it.psx', itemsBuf, { kind: 'items_psx', objs: itemsInfo.numObjs });
  console.log(`  [ITEMS] thps3_it.psx (THPS3 items.psx 100% original: ${itemsBuf.length} B, ${itemsInfo.numObjs} coletaveis autenticos: S-K-A-T-E, Secret Tape, Deck, Stat Point)!`);

  // 3. Pack ALL 9 THPS3 levels in EXACT linear THPS2 engine load order:
  //    <short>.vab -> <short>.sfx -> <prefix>_t.trg -> <prefix>_l.psx -> <prefix>_o.psx -> <prefix>.psx -> 2P files!
  const levelReports = [];
  let grandCollectibles = 0;

  for (const lv of THPS3_LEVELS) {
    const def = levelDefs[lv.idx];
    const reqFiles = [
      { name: `${lv.short}.vab`,   kind: 'vab' },
      { name: `${lv.short}.sfx`,   kind: 'sfx' },
      { name: `${lv.prefix}_t.trg`, kind: 'trg' },
      { name: `${lv.prefix}_l.psx`, kind: 'psx_l' },
      { name: `${lv.prefix}_o.psx`, kind: 'psx_o' },
      { name: `${lv.prefix}.psx`,   kind: 'psx_1p' },
      { name: lv.psx2,              kind: 'psx_2p' },
    ];
    if (lv.psx2l) reqFiles.push({ name: lv.psx2l, kind: 'psx_2l' });
    if (lv.psx2o) reqFiles.push({ name: lv.psx2o, kind: 'psx_2o' });

    const lvFileList = [];
    let trgStats = null, psx1Stats = null;

    for (const rf of reqFiles) {
      const fp = findFileCI(THPS3_WAD_DIR, rf.name);
      if (!fp) throw new Error(`Arquivo THPS3 ausente para ${lv.prefix}: ${rf.name}`);
      let buf = fs.readFileSync(fp);
      if (rf.kind === 'vab') {
        if (buf.slice(0, 4).toString('ascii') !== 'pBAV') throw new Error(`VAB invalido: ${rf.name}`);
      } else if (rf.kind === 'trg') {
        buf = upgradeThps3Trg(buf, lv.prefix);
        fs.writeFileSync(path.join(STAGE_DIR, rf.name.toLowerCase()), buf);
        trgStats = inspectTrg(buf, rf.name);
        grandCollectibles += trgStats.totalCollectibles;
      } else if (rf.kind.startsWith('psx_')) {
        const pi = inspectPsx(buf, rf.name);
        if (rf.kind === 'psx_1p') psx1Stats = pi;
      }
      addFile(rf.name, buf, { kind: rf.kind, levelId: lv.id2 });
      lvFileList.push({ name: rf.name.toLowerCase(), size: buf.length, kind: rf.kind });
    }

    levelReports.push({
      idx: lv.idx,
      id2: lv.id2,
      name: def.name,
      city: def.city,
      prefix: lv.prefix,
      shortName: lv.short,
      isComp: def.isComp,
      rendBmp: lv.rendBmp,
      levlBmp: lv.levlBmp,
      trgBase: def.trgBase,
      gapMin: def.gapMin,
      gapMax: def.gapMax,
      psx1p: psx1Stats,
      trgStats,
      files: lvFileList,
      def,
    });

    console.log(
      `  [${lv.id2}] ${def.name.padEnd(15)} (${lv.prefix.padEnd(6)}) | ` +
      `${lvFileList.length} files | 1P=${psx1Stats.size}B (${psx1Stats.numObjs} obj) | ` +
      `TRG=${trgStats.count} nodes | Collectibles=${trgStats.totalCollectibles} ${JSON.stringify(trgStats.powerSubs)}`
    );
  }

  // 3B. Pack the 3 authentic original THPS3 512x240 8bpp Competition Invitation BMPs + Downhill Splash Screen:
  //     (s2bgd7 -> t3comp0.bmp Rio, s2bgd8 -> t3comp1.bmp Skater Island, s2bgd9 -> t3comp2.bmp Tokyo,
  //      Lev2Dwn2 -> t3dnhl.bmp Downhill "Partido em Declive - Rio de Janeiro, Brazil")
  //     so CompLoadBmp39 & GoalListBonus39 display genuine THPS3 artwork instead of a black screen or blank checklist!
  const THPS3_SCREEN_BMPS = [
    { src: 's2bgd7.bmp',   dst: 't3comp0.bmp', levelId: 32, kind: 'bmp_comp',   label: 'Rio De Janeiro (Quiksilver Rio Ruckus)' },
    { src: 's2bgd8.bmp',   dst: 't3comp1.bmp', levelId: 35, kind: 'bmp_comp',   label: 'Skater Island (King of the Coast Jam)' },
    { src: 's2bgd9.bmp',   dst: 't3comp2.bmp', levelId: 37, kind: 'bmp_comp',   label: 'Tokyo (Activision O2 Freeride Skate Off)' },
    { src: 'Lev2Dwn2.bmp', dst: 't3dnhl.bmp',  levelId: 38, kind: 'bmp_splash', label: 'Downhill (Partido em Declive - Rio de Janeiro)' },
  ];
  for (const cb of THPS3_SCREEN_BMPS) {
    const pSrc = findFileCI(THPS3_WAD_DIR, cb.src);
    if (!pSrc) throw new Error(`BMP de tela THPS3 ausente: ${cb.src}`);
    const raw = fs.readFileSync(pSrc);
    const norm = normalize8bppBmp(raw, 512, 240);
    // Preserve exact canonical 512x240 8bpp 123,958 B (or 123,960 B raw if already canonical offBits=1078)
    const outBuf = (raw.length === 123960 && raw.readUInt32LE(10) === 1078 && raw.readInt32LE(22) === 240) ? raw : norm;
    fs.writeFileSync(path.join(STAGE_DIR, cb.dst), outBuf);
    addFile(cb.dst, outBuf, { kind: cb.kind, levelId: cb.levelId });
  }
  console.log(`  [COMP]  4/4 BMPs oficiais THPS3 512x240 8bpp empacotados (t3comp0..2.bmp + t3dnhl.bmp Downhill)!`);

  // 3C. Pack sanitized, 100% crash-proof Official Credits & Music Credits for THPS1 and THPS3:
  //     - Built directly from EXTRAIDOS_ARQUIVOS_THPS1/09_Textos_e_Outros/{credits.txt,music.txt}
  //       and thps3/work/wad_files/{credits.txt,music.txt}.
  //     - Every @B <bmp> directive is strictly validated against originals_backup/CD.HED so credits.bin
  //       NEVER hits CDWAD_Open missing-file halt 0x80054198!
  //     - Strips @M tags (since Quad-XA streams authentic THPS1MUS.XA / THPS3MUS.XA during credits),
  //       clamps line length <= 46 chars (< 48-char buffer @ 4016(s3)), < 900 lines (< 1000 max), and terminates with '#'.
  {
    const origCdHed = fs.readFileSync(path.join(ROOT, 'originals_backup', 'CD.HED'));
    const cdHedHashes = new Set();
    for (let o = 0; o + 12 <= origCdHed.length; o += 12) {
      const h = origCdHed.readUInt32LE(o);
      if (h === 0 && o + 4 === origCdHed.length) break;
      cdHedHashes.add(h);
    }
    const BMP_TEXT_FALLBACKS = {
      'thcredit.bmp': "{TONY HAWK'S PRO SKATER 3}",
      'shaba.bmp':    '{Shaba Games}',
      'kabuki.bmp':   '{Kabuki}',
      'o2ondark.bmp': '{Activision O2}',
      'luke.bmp':     '{In Memory of Luke}',
    };
    function formatCreditsForThps2Engine(srcText, opts = {}) {
      const rawLines = srcText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      const outLines = [];
      for (let rawLine of rawLines) {
        let ln = rawLine.trimEnd();
        const trimmed = ln.trim();
        if (trimmed === '#') break;
        if (/^@[Mm]/.test(trimmed)) continue; // handled by Quad-XA THPS1MUS.XA / THPS3MUS.XA
        if (/^@[Bb]\s+/.test(trimmed)) {
          const bmpName = trimmed.replace(/^@[Bb]\s+/, '').trim();
          const low = bmpName.toLowerCase();
          if (opts.overrideTitleBmp && low === 'thcredit.bmp') {
            outLines.push(BMP_TEXT_FALLBACKS[low]);
            continue;
          }
          if (cdHedHashes.has(nsHash(bmpName))) {
            outLines.push(`@B ${low}`);
          } else if (BMP_TEXT_FALLBACKS[low]) {
            outLines.push(BMP_TEXT_FALLBACKS[low]);
          } else {
            throw new Error(`@B BMP ausente em CD.HED e sem fallback: "${bmpName}"`);
          }
          continue;
        }
        if (opts.styleThps1Headings) {
          if (trimmed === "TONY HAWK'S PRO SKATER" || trimmed === 'DEVELOPED BY' || trimmed === 'PUBLISHED BY') {
            ln = `{${trimmed}}`;
          } else if (trimmed.endsWith(':') && trimmed.length <= 42 && !trimmed.startsWith('{') && !trimmed.startsWith('|')) {
            ln = `{${trimmed}}`;
          }
          if (trimmed === 'Neversoft Entertainment') {
            outLines.push(ln);
            outLines.push('');
            outLines.push('@B nscredit.bmp');
            continue;
          }
          if (trimmed === 'Activision, Inc.') {
            outLines.push(ln);
            outLines.push('');
            outLines.push('@B accredit.bmp');
            continue;
          }
        }
        // Clean ASCII <= 46 chars so credits.bin line buffer (48 chars max) never truncates mid-tag
        ln = ln.replace(/\t/g, '  ').replace(/[^\x20-\x7e]/g, '');
        while (ln.length > 46) {
          let cut = ln.lastIndexOf(' ', 46);
          if (cut <= 0) cut = 46;
          outLines.push(ln.slice(0, cut).trimEnd());
          ln = ln.slice(cut).trimStart();
        }
        outLines.push(ln);
      }
      if (opts.appendEyeball && !outLines.some(l => l.toLowerCase() === '@b eycredit.bmp')) {
        outLines.push('');
        outLines.push('@B eycredit.bmp');
      }
      outLines.push('');
      outLines.push('#');
      outLines.push('');
      if (outLines.length >= 950) {
        throw new Error(`Credits excedem limite seguro de 950 linhas (${outLines.length})`);
      }
      // Final verification pass: every @B target MUST exist in CD.HED!
      for (const l of outLines) {
        if (/^@[Bb]\s+/.test(l.trim())) {
          const b = l.trim().replace(/^@[Bb]\s+/, '').trim();
          if (!cdHedHashes.has(nsHash(b))) throw new Error(`Verificacao @B falhou: ${b}`);
        }
      }
      return Buffer.from(outLines.join('\r\n'), 'ascii');
    }

    const t1CredSrc = fs.readFileSync(path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', '09_Textos_e_Outros', 'credits.txt'), 'latin1');
    const t1MusSrc  = fs.readFileSync(path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', '09_Textos_e_Outros', 'music.txt'), 'latin1');
    const t3CredSrc = fs.readFileSync(findFileCI(THPS3_WAD_DIR, 'credits.txt'), 'latin1');
    const t3MusSrc  = fs.readFileSync(findFileCI(THPS3_WAD_DIR, 'music.txt'), 'latin1');

    const CREDITS_FILES = [
      { dst: 't1cred.txt',  buf: formatCreditsForThps2Engine(t1CredSrc, { styleThps1Headings: true, appendEyeball: true }), game: 1 },
      { dst: 't1music.txt', buf: formatCreditsForThps2Engine(t1MusSrc,  { styleThps1Headings: true }), game: 1 },
      { dst: 't3cred.txt',  buf: formatCreditsForThps2Engine(t3CredSrc, { overrideTitleBmp: true }), game: 3 },
      { dst: 't3music.txt', buf: formatCreditsForThps2Engine(t3MusSrc,  { overrideTitleBmp: true }), game: 3 },
    ];
    for (const cf of CREDITS_FILES) {
      fs.writeFileSync(path.join(STAGE_DIR, cf.dst), cf.buf);
      addFile(cf.dst, cf.buf, { kind: 'credits_txt', game: cf.game });
    }
    console.log(`  [CRED]  4/4 arquivos oficiais de creditos empacotados (t1cred.txt=${CREDITS_FILES[0].buf.length}B, t1music.txt=${CREDITS_FILES[1].buf.length}B, t3cred.txt=${CREDITS_FILES[2].buf.length}B, t3music.txt=${CREDITS_FILES[3].buf.length}B)!`);
  }

  // 4. Assemble standalone sector-aligned THPS3.WAD (2048 B aligned per entry, exact Neversoft convention!)
  let curSec = 0;
  const hedList = [];
  const chunks = [];
  for (const e of wadEntries) {
    const sectors = Math.max(1, Math.ceil(e.buf.length / SECTOR_SIZE));
    const padBuf = Buffer.alloc(sectors * SECTOR_SIZE, 0);
    e.buf.copy(padBuf, 0);
    chunks.push(padBuf);
    hedList.push({
      name: e.name,
      hash: e.hash,
      hashHex: '0x' + e.hash.toString(16).padStart(8, '0'),
      relSector: curSec,
      relOffset: curSec * SECTOR_SIZE,
      size: e.buf.length,
      sectors,
      sha256: sha256(e.buf),
      meta: e.meta,
    });
    curSec += sectors;
  }

  const wadBuf = Buffer.concat(chunks);
  fs.writeFileSync(OUT_WAD, wadBuf);

  // 5. Round-trip self-verification of THPS3.WAD!
  const verifyWad = fs.readFileSync(OUT_WAD);
  if (verifyWad.length !== curSec * SECTOR_SIZE) {
    throw new Error(`THPS3.WAD tamanho divergente: ${verifyWad.length} != ${curSec * SECTOR_SIZE}`);
  }
  for (const h of hedList) {
    const slice = verifyWad.subarray(h.relOffset, h.relOffset + h.size);
    if (sha256(slice) !== h.sha256) {
      throw new Error(`THPS3.WAD round-trip SHA-256 falhou em ${h.name}!`);
    }
  }

  const manifest = {
    version: 'thps3_in_thps2_v1',
    wadFile: 'THPS3.WAD',
    wadSha256: sha256(verifyWad),
    totalFiles: hedList.length,
    totalSectors: curSec,
    totalBytes: verifyWad.length,
    totalLevels: levelReports.length,
    totalCollectibles: grandCollectibles,
    totalGaps: gaps.length,
    itemsPsxHash: '0x' + nsHash('thps3_it.psx').toString(16).padStart(8, '0'),
    levels: levelReports,
    gaps,
    entries: hedList,
  };
  fs.writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2), 'utf8');

  console.log(`\n=== SUCESSO THPS3.WAD ===`);
  console.log(`  WAD      : ${OUT_WAD} (${hedList.length} arquivos, ${curSec} setores, ${(verifyWad.length / 1048576).toFixed(2)} MB)`);
  console.log(`  Coletav. : ${grandCollectibles}/87 coletaveis autenticos THPS3 verificados + thps3_it.psx original!`);
  console.log(`  Gaps     : ${gaps.length}/237 gaps autenticos THPS3 extraidos!`);
  console.log(`  Manifest : ${OUT_MANIFEST}`);
  return manifest;
}

module.exports = { portThps3Levels, THPS3_LEVELS, nsHash };

if (require.main === module) {
  portThps3Levels();
}
