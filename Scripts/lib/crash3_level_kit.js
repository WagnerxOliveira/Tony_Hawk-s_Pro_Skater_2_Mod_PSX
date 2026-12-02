#!/usr/bin/env node
'use strict';

/**
 * THPS2 PS1 (SLUS-01066) — Crash Bandicoot 3 Special Worlds Shared Compiler Kit
 *
 * Senior PS1 Hardware-Safe Asset, Geometry, Texture, Sky Dome, Walking Character & TRG Compiler:
 *   1. Crash 3 .OBJ + .PNG -> Standalone 16-Frame Animated Walking Character CCar .PSX (c_crXX*.psx)
 *      - Exact Crash 3 (+Y up, +Z fwd) -> THPS2 (-Y up, -Z fwd, det=+1) transform
 *      - Feet grounded strictly at Y_max = +1760 (+110 * 16, matching CCar::Update -110<<12)
 *      - Automatic vertex-cluster welding ONLY when verts > 244 (preserves silhouette & <= 255 PS1 u8 limit)
 *      - Native 16-frame looping Tag 0x2a walking bounce + shoulder sway + stride animation (60 FPS!)
 *      - Crisp 8bpp (256-color) PS1 texture with 0x7C1F cutout where alpha exists & ZERO opaque 0x0000 holes
 *   2. Crash 3 .OBJ + .PNG -> Evil Collectible Villain Meshes (G4 Knockdown sub=402 & G5 Spinning sub=33)
 *      & Faceted 3D Crash 3 Colored Secret Gems / Power Crystals / Time Relics (G8 sub=16 w/ additive aura!)
 *   3. Safe _o.psx Model Appender & Sky Dome Texture Replacer (preserves all retail objects, tags & rgbOff)
 *   4. Geometry-Aware 60-30-10 Crash 3 TPAG World Reskinner for sk*_l.psx (classifies FLOOR/RAMP/WALL/SKY,
 *      preserves 100% of 0x7C1F cutout masks, ZERO opaque 0x0000 pixels across all 4bpp & 8bpp palettes!)
 *   5. Exact 3D Triangle Vertical Raycaster (findFloorYAt) against real sk*.psx geometry so every walking
 *      character waypoint, G4 knockdown villain, G5 spinning villain, C-R-A-S-H letter, Cash & Secret Gem
 *      lands flush on real skateable geometry!
 *   6. Universal .TRG v2.0 Upgrader (node parity preserved, Type 255 last, Type 4/15 prefix & 0x007E preloads,
 *      DrawDist/Fog/ClearColor patching, 4 live Gap remaps, 4 walking CCar loops, 5 G4 knockdown villains,
 *      5 G5 spinning villains, C-R-A-S-H, Cash, Secret Gem, optional new Type 10 Grind Rails)
 *   7. 8bpp Level Select Preview Card Builder (176x48 t1rendXX.bmp & 212x52 t1levlXX.bmp)
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const psxLib = require('./../psx_skater_lib');
const { parseObjFile } = require('./../mod_skater_crash');
const floorMats = require('./crash3_floor_materials');

const ROOT = psxLib.rootDir;
const C3_BASE = path.join(ROOT, 'crash_3_psx', 'crash3_thps2_master', '02_extracted_crash3_complete');
const SHEETS_DIR = path.join(C3_BASE, '03_textures_tpag', 'used_palettized_sheets');
const OBJ_DIR = path.join(C3_BASE, '04_models_3d_objects', 'obj');
const BACKUP_DIR = path.join(ROOT, 'originals_backup');
const FFMPEG = psxLib.ffmpegExe;

const clamp = psxLib.clamp;
const lerp = psxLib.lerp;
const nsHash = psxLib.nsHash;
const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };

// ============================================================================
// 1. Original CD.WAD Reader & PNG Decoder / Swatch Cache
// ============================================================================
let _origWadCache = null;
function getOriginalWadFile(name) {
  if (!_origWadCache) {
    const hed = fs.readFileSync(path.join(BACKUP_DIR, 'CD.HED'));
    const wad = fs.readFileSync(path.join(BACKUP_DIR, 'CD.WAD'));
    const byHash = new Map();
    for (let off = 0; off + 12 <= hed.length; off += 12) {
      const h = hed.readUInt32LE(off);
      if (h === 0 && off + 4 === hed.length) break;
      byHash.set(h >>> 0, { offset: hed.readUInt32LE(off + 4), size: hed.readUInt32LE(off + 8) });
    }
    _origWadCache = { wad, byHash };
  }
  const e = _origWadCache.byHash.get(nsHash(name));
  if (!e) throw new Error(`Arquivo original nao encontrado em originals_backup/CD.WAD: ${name}`);
  return Buffer.from(_origWadCache.wad.subarray(e.offset, e.offset + e.size));
}

const _pngCache = new Map();
function decodePngRgba(pngPath) {
  if (_pngCache.has(pngPath)) return _pngCache.get(pngPath);
  const b = fs.readFileSync(pngPath);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const raw = spawnSync(FFMPEG, ['-v', 'error', '-i', pngPath, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  if (raw.status !== 0 || raw.stdout.length !== w * h * 4) {
    throw new Error(`Falha ao decodificar PNG: ${pngPath}`);
  }
  const res = { w, h, rgba: raw.stdout };
  _pngCache.set(pngPath, res);
  return res;
}

function resizeRgba(src, dstW, dstH, preserveAlpha = true) {
  const out = Buffer.alloc(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const fy = ((y + 0.5) * src.h) / dstH - 0.5;
    const y0 = clamp(Math.floor(fy), 0, src.h - 1);
    const y1 = clamp(y0 + 1, 0, src.h - 1);
    const wy = clamp(fy - y0, 0, 1);
    for (let x = 0; x < dstW; x++) {
      const fx = ((x + 0.5) * src.w) / dstW - 0.5;
      const x0 = clamp(Math.floor(fx), 0, src.w - 1);
      const x1 = clamp(x0 + 1, 0, src.w - 1);
      const wx = clamp(fx - x0, 0, 1);
      const i00 = (y0 * src.w + x0) * 4, i10 = (y0 * src.w + x1) * 4;
      const i01 = (y1 * src.w + x0) * 4, i11 = (y1 * src.w + x1) * 4;
      const di = (y * dstW + x) * 4;
      if (preserveAlpha) {
        const aTop = lerp(src.rgba[i00 + 3], src.rgba[i10 + 3], wx);
        const aBot = lerp(src.rgba[i01 + 3], src.rgba[i11 + 3], wx);
        const a = lerp(aTop, aBot, wy);
        if (a < 128) {
          out[di] = 0; out[di + 1] = 0; out[di + 2] = 0; out[di + 3] = 0;
          continue;
        }
      }
      // Weighted average over opaque neighbors only so transparent background never bleeds black halos!
      let rS = 0, gS = 0, bS = 0, wS = 0;
      const pts = [
        [i00, (1 - wx) * (1 - wy)], [i10, wx * (1 - wy)],
        [i01, (1 - wx) * wy],       [i11, wx * wy],
      ];
      for (const [idx, wt] of pts) {
        if (!preserveAlpha || src.rgba[idx + 3] >= 128) {
          rS += src.rgba[idx] * wt; gS += src.rgba[idx + 1] * wt; bS += src.rgba[idx + 2] * wt; wS += wt;
        }
      }
      if (wS < 1e-4) {
        const ni = i00;
        out[di] = src.rgba[ni]; out[di + 1] = src.rgba[ni + 1]; out[di + 2] = src.rgba[ni + 2]; out[di + 3] = 255;
      } else {
        out[di] = clamp(Math.round(rS / wS), 8, 255);
        out[di + 1] = clamp(Math.round(gS / wS), 8, 255);
        out[di + 2] = clamp(Math.round(bS / wS), 8, 255);
        out[di + 3] = 255;
      }
    }
  }
  return out;
}

function cropResizeRgba(src, sx0, sy0, sw, sh, dstW, dstH) {
  const out = Buffer.alloc(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const fy = sy0 + ((y + 0.5) * sh) / dstH - 0.5;
    const y0 = clamp(Math.floor(fy), 0, src.h - 1);
    const y1 = clamp(y0 + 1, 0, src.h - 1);
    const wy = clamp(fy - y0, 0, 1);
    for (let x = 0; x < dstW; x++) {
      const fx = sx0 + ((x + 0.5) * sw) / dstW - 0.5;
      const x0 = clamp(Math.floor(fx), 0, src.w - 1);
      const x1 = clamp(x0 + 1, 0, src.w - 1);
      const wx = clamp(fx - x0, 0, 1);
      const i00 = (y0 * src.w + x0) * 4, i10 = (y0 * src.w + x1) * 4;
      const i01 = (y1 * src.w + x0) * 4, i11 = (y1 * src.w + x1) * 4;
      const di = (y * dstW + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = lerp(src.rgba[i00 + c], src.rgba[i10 + c], wx);
        const bot = lerp(src.rgba[i01 + c], src.rgba[i11 + c], wx);
        out[di + c] = clamp(Math.round(lerp(top, bot, wy)), 10, 255);
      }
      out[di + 3] = 255;
    }
  }
  return out;
}

function makeSeamlessBlend(rgba, w, h) {
  // True 2D U+V seamless wrap blend (horizontal left<->right AND vertical top<->bottom!)
  const tmp = Buffer.from(rgba);
  const bw = Math.max(3, Math.floor(w / 10));
  for (let y = 0; y < h; y++) {
    for (let k = 0; k < bw; k++) {
      const t = 0.5 * (1 - k / bw);
      const iL = (y * w + k) * 4, iR = (y * w + (w - 1 - k)) * 4;
      for (let c = 0; c < 3; c++) {
        tmp[iL + c] = Math.round(lerp(rgba[iL + c], rgba[iR + c], t));
        tmp[iR + c] = Math.round(lerp(rgba[iR + c], rgba[iL + c], t));
      }
    }
  }
  const out = Buffer.from(tmp);
  const bh = Math.max(3, Math.floor(h / 10));
  for (let x = 0; x < w; x++) {
    for (let k = 0; k < bh; k++) {
      const t = 0.5 * (1 - k / bh);
      const iT = (k * w + x) * 4, iB = ((h - 1 - k) * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        out[iT + c] = Math.round(lerp(tmp[iT + c], tmp[iB + c], t));
        out[iB + c] = Math.round(lerp(tmp[iB + c], tmp[iT + c], t));
      }
    }
  }
  return out;
}

// ============================================================================
// 2. PS1 Hardware-Safe Color Conversion & Perceptual 4bpp / 8bpp Quantizers
//    (STRICT INVARIANT: ZERO opaque 0x0000 black pixels; cutout via 0x7C1F;
//     exact 4-byte PS1 row stride + Rec.601 2R/4G/1B perceptual K-means++!)
// ============================================================================
const BAYER4 = [
   0,  8,  2, 10,
  12,  4, 14,  6,
   3, 11,  1,  9,
  15,  7, 13,  5,
];

function perceptualDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return 2.0 * dr * dr + 4.0 * dg * dg + 1.0 * db * db;
}

function rgbToPs1Bgr555Opaque(r, g, b) {
  const r5 = clamp(Math.round(r * 31 / 255), 0, 31);
  const g5 = clamp(Math.round(g * 31 / 255), 0, 31);
  const b5 = clamp(Math.round(b * 31 / 255), 0, 31);
  let v = (b5 << 10) | (g5 << 5) | r5;
  if (v === 0x0000) v = 0x0421;
  if (v === 0x7C1F) v = (31 << 10) | (1 << 5) | 31;
  return v;
}

function bgr555ToRgb(v) {
  return [
    Math.round((v & 31) * 255 / 31),
    Math.round(((v >> 5) & 31) * 255 / 31),
    Math.round(((v >> 10) & 31) * 255 / 31),
  ];
}

function buildJointPalette4Bit(samples, transparentIdx0 = false) {
  const startSlot = transparentIdx0 ? 1 : 0;
  const maxOpaque = 16 - startSlot;
  // Deduplicate samples by BGR555 bin with weights for ultra-fast, high-accuracy perceptual K-means++!
  const hist = new Map();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const bgr = rgbToPs1Bgr555Opaque(s[0], s[1], s[2]);
    let e = hist.get(bgr);
    if (!e) { e = { r: s[0], g: s[1], b: s[2], w: 0 }; hist.set(bgr, e); }
    e.w++;
  }
  const bins = [...hist.values()];
  const centroids = [];
  if (bins.length > 0) {
    // Seed 0 = highest-weight dominant color
    bins.sort((a, b) => b.w - a.w);
    centroids.push([bins[0].r, bins[0].g, bins[0].b]);
  }
  while (centroids.length < maxOpaque && bins.length > 0) {
    let bestIdx = -1, bestScore = -1;
    for (let i = 0; i < bins.length; i++) {
      const s = bins[i];
      let minD = 1e15;
      for (const c of centroids) {
        const d = perceptualDistSq(s.r, s.g, s.b, c[0], c[1], c[2]);
        if (d < minD) minD = d;
      }
      const sc = minD * Math.pow(s.w, 0.35);
      if (sc > bestScore && minD > 4) { bestScore = sc; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    centroids.push([bins[bestIdx].r, bins[bestIdx].g, bins[bestIdx].b]);
  }
  while (centroids.length < maxOpaque) centroids.push([28, 28, 28]);

  for (let it = 0; it < 12; it++) {
    const sums = Array.from({ length: maxOpaque }, () => [0, 0, 0, 0]);
    for (const s of bins) {
      let best = 0, bestD = 1e15;
      for (let k = 0; k < maxOpaque; k++) {
        const c = centroids[k];
        const d = perceptualDistSq(s.r, s.g, s.b, c[0], c[1], c[2]);
        if (d < bestD) { bestD = d; best = k; }
      }
      sums[best][0] += s.r * s.w;
      sums[best][1] += s.g * s.w;
      sums[best][2] += s.b * s.w;
      sums[best][3] += s.w;
    }
    for (let k = 0; k < maxOpaque; k++) {
      if (sums[k][3] > 0) {
        centroids[k] = [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]];
      }
    }
  }

  const palBuf = Buffer.alloc(32);
  const palRgb = [];
  for (let i = 0; i < 16; i++) {
    if (transparentIdx0 && i === 0) {
      palBuf.writeUInt16LE(0x7C1F, 0);
      palRgb.push([255, 0, 255]);
    } else {
      const c = centroids[i - startSlot];
      const v = rgbToPs1Bgr555Opaque(c[0], c[1], c[2]);
      palBuf.writeUInt16LE(v, i * 2);
      palRgb.push(bgr555ToRgb(v));
    }
  }
  return { palBytes: palBuf, palRgb, startSlot };
}

function buildJointPalette8Bit(samples, transparentIdx0 = false) {
  const startSlot = transparentIdx0 ? 1 : 0;
  const maxColors = 256 - startSlot;
  const hist = new Map();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const bgr = rgbToPs1Bgr555Opaque(s[0], s[1], s[2]);
    hist.set(bgr, (hist.get(bgr) || 0) + 1);
  }
  let paletteBgr = [];
  if (hist.size <= maxColors) {
    paletteBgr = [...hist.keys()];
  } else {
    const bins = [];
    for (const [bgr, cnt] of hist.entries()) {
      bins.push({ bgr, r: bgr & 31, g: (bgr >> 5) & 31, b: (bgr >> 10) & 31, cnt });
    }
    const boxes = [bins];
    while (boxes.length < maxColors) {
      let splitIdx = -1, bestScore = -1, splitAxis = 'r';
      for (let i = 0; i < boxes.length; i++) {
        const bx = boxes[i];
        if (bx.length < 2) continue;
        let r0 = 31, r1 = 0, g0 = 31, g1 = 0, b0 = 31, b1 = 0, pop = 0;
        for (const p of bx) {
          if (p.r < r0) r0 = p.r; if (p.r > r1) r1 = p.r;
          if (p.g < g0) g0 = p.g; if (p.g > g1) g1 = p.g;
          if (p.b < b0) b0 = p.b; if (p.b > b1) b1 = p.b;
          pop += p.cnt;
        }
        const dr = (r1 - r0) * 1.4, dg = (g1 - g0) * 2.0, db = (b1 - b0) * 1.0;
        const maxSpan = Math.max(dr, dg, db);
        const score = maxSpan * Math.sqrt(pop);
        if (score > bestScore && maxSpan > 0) {
          bestScore = score;
          splitIdx = i;
          splitAxis = (dg >= dr && dg >= db) ? 'g' : (dr >= db ? 'r' : 'b');
        }
      }
      if (splitIdx < 0) break;
      const bx = boxes[splitIdx];
      bx.sort((a, b) => a[splitAxis] - b[splitAxis]);
      let total = 0; for (const p of bx) total += p.cnt;
      let acc = 0, mid = 1;
      for (let i = 0; i < bx.length - 1; i++) {
        acc += bx[i].cnt; mid = i + 1;
        if (acc >= total / 2) break;
      }
      boxes.splice(splitIdx, 1, bx.slice(0, mid), bx.slice(mid));
    }
    for (const bx of boxes) {
      let rS = 0, gS = 0, bS = 0, wS = 0;
      for (const p of bx) { rS += p.r * p.cnt; gS += p.g * p.cnt; bS += p.b * p.cnt; wS += p.cnt; }
      const r5 = clamp(Math.round(rS / wS), 0, 31);
      const g5 = clamp(Math.round(gS / wS), 0, 31);
      const b5 = clamp(Math.round(bS / wS), 0, 31);
      let v = (b5 << 10) | (g5 << 5) | r5;
      if (v === 0x0000) v = 0x0421;
      if (v === 0x7C1F) v = (31 << 10) | (1 << 5) | 31;
      paletteBgr.push(v);
    }
  }
  const palBuf = Buffer.alloc(512);
  const palRgb = [];
  for (let i = 0; i < 256; i++) {
    if (transparentIdx0 && i === 0) {
      palBuf.writeUInt16LE(0x7C1F, 0);
      palRgb.push([255, 0, 255]);
    } else {
      const v = (i - startSlot < paletteBgr.length) ? paletteBgr[i - startSlot] : 0x0421;
      palBuf.writeUInt16LE(v, i * 2);
      palRgb.push(bgr555ToRgb(v));
    }
  }
  return { palBytes: palBuf, palRgb, startSlot };
}

function encodeRgbaWithPalette(w, h, rgba, palRgb, palSize, transparentIdx0 = false, ditherAmp = 0) {
  const startSlot = transparentIdx0 ? 1 : 0;
  const nCols = (palSize === 256) ? 256 : 16;
  const stride = (palSize === 256) ? ((w + 3) & ~3) : ((Math.ceil(w / 2) + 3) & ~3);
  const pxBytes = Buffer.alloc(stride * h, 0);
  const bgrCache = (palSize === 256) ? new Map() : null;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let ci = 0;
      if (!(transparentIdx0 && rgba[o + 3] < 128)) {
        const dBias = ditherAmp > 0 ? ((BAYER4[((y & 3) << 2) | (x & 3)] / 15.0 - 0.5) * ditherAmp) : 0;
        const r = clamp(Math.round(rgba[o] + dBias), 8, 255);
        const g = clamp(Math.round(rgba[o + 1] + dBias), 8, 255);
        const b = clamp(Math.round(rgba[o + 2] + dBias), 8, 255);
        if (palSize === 256) {
          const bgr = rgbToPs1Bgr555Opaque(r, g, b);
          ci = bgrCache.get(bgr);
          if (ci === undefined) {
            const [qr, qg, qb] = bgr555ToRgb(bgr);
            let best = startSlot, bestD = 1e15;
            for (let k = startSlot; k < nCols; k++) {
              const p = palRgb[k];
              const d = perceptualDistSq(qr, qg, qb, p[0], p[1], p[2]);
              if (d < bestD) { bestD = d; best = k; }
            }
            ci = best;
            bgrCache.set(bgr, ci);
          }
        } else {
          let best = startSlot, bestD = 1e15;
          for (let k = startSlot; k < nCols; k++) {
            const p = palRgb[k];
            const d = perceptualDistSq(r, g, b, p[0], p[1], p[2]);
            if (d < bestD) { bestD = d; best = k; }
          }
          ci = best;
        }
      }
      if (palSize === 256) {
        pxBytes[y * stride + x] = ci;
      } else {
        const byteOff = y * stride + (x >> 1);
        if (x & 1) pxBytes[byteOff] |= (ci & 0x0F) << 4;
        else pxBytes[byteOff] |= (ci & 0x0F);
      }
    }
  }
  return pxBytes;
}

function make4BitTex(w, h, rgba, transparentIdx0 = false, dither = false) {
  const samples = [];
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (transparentIdx0 && rgba[o + 3] < 128) continue;
    samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }
  const { palBytes, palRgb } = buildJointPalette4Bit(samples, transparentIdx0);
  const pxBytes = encodeRgbaWithPalette(w, h, rgba, palRgb, 16, transparentIdx0, dither ? 9 : 0);
  return { w, h, palSize: 16, palBytes, pxBytes };
}

function make8BitTex(w, h, rgba, transparentIdx0 = false, dither = false) {
  const samples = [];
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (transparentIdx0 && rgba[o + 3] < 128) continue;
    samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }
  const { palBytes, palRgb } = buildJointPalette8Bit(samples, transparentIdx0);
  const pxBytes = encodeRgbaWithPalette(w, h, rgba, palRgb, 256, transparentIdx0, dither ? 4 : 0);
  return { w, h, palSize: 256, palBytes, pxBytes };
}

function makeJointIndexedTex(items, palSize, transparentIdx0 = false, dither = true) {
  // Jointly quantizes multiple textures sharing ONE PS1 CLUT (pm.refs > 1 -> ZERO extra VRAM CLUTs!)
  const samples = [];
  for (const it of items) {
    const { w, h, rgba } = it;
    const step = (w * h > 4096) ? 2 : 1;
    for (let i = 0; i < w * h; i += step) {
      const o = i * 4;
      if (transparentIdx0 && rgba[o + 3] < 128) continue;
      samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
    }
  }
  const built = (palSize === 256)
    ? buildJointPalette8Bit(samples, transparentIdx0)
    : buildJointPalette4Bit(samples, transparentIdx0);
  const dAmp = dither ? (palSize === 256 ? 4 : 9) : 0;
  const pxList = items.map(it => encodeRgbaWithPalette(it.w, it.h, it.rgba, built.palRgb, palSize, transparentIdx0, dAmp));
  return { palSize, palBytes: built.palBytes, pxList };
}

// ============================================================================
// 3. PS1 Mesh Builder (Direct-RGB fl=0x1003 Opaque & fl=0x10C3 Additive)
// ============================================================================
class PsxMeshBuilder {
  constructor() {
    this.verts = [];
    this.norms = [];
    this.faces = [];
  }
  addV(x, y, z, dedup = true) {
    const rx = clamp(Math.round(x), -32760, 32760);
    const ry = clamp(Math.round(y), -32760, 32760);
    const rz = clamp(Math.round(z), -32760, 32760);
    if (dedup) {
      for (let i = 0; i < this.verts.length; i++) {
        const v = this.verts[i];
        if (v[0] === rx && v[1] === ry && v[2] === rz) return i;
      }
    }
    this.verts.push([rx, ry, rz]);
    return this.verts.length - 1;
  }
  addN(nx, ny, nz) {
    const len = Math.hypot(nx, ny, nz) || 1;
    const fx = clamp(Math.round((nx / len) * 4095), -4095, 4095);
    const fy = clamp(Math.round((ny / len) * 4095), -4095, 4095);
    const fz = clamp(Math.round((nz / len) * 4095), -4095, 4095);
    for (let i = 0; i < this.norms.length; i++) {
      const n = this.norms[i];
      // Quantize normals tightly (~26-42 unit directions, <=336 B instead of ~2.6 KB!) — fl=0x1003 uses direct RGB!
      if (Math.abs(n[0] - fx) < 680 && Math.abs(n[1] - fy) < 680 && Math.abs(n[2] - fz) < 680) return i;
    }
    this.norms.push([fx, fy, fz]);
    return this.norms.length - 1;
  }
  tri(v0, v1, v2, ti, uv0, uv1, uv2, { rgb = [136, 136, 136], fl = 0x1003, gpu = 0x2c, doubleSided = false, outNormal = null } = {}) {
    if (v0 === v1 || v1 === v2 || v0 === v2) return;
    const p0 = this.verts[v0], p1 = this.verts[v1], p2 = this.verts[v2];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], ez = p1[2] - p0[2];
    const fx = p2[0] - p0[0], fy = p2[1] - p0[1], fz = p2[2] - p0[2];
    let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    let v = [v0, v1, v2, v2];
    let uv = [uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1], uv2[0], uv2[1]];
    if (outNormal) {
      if (nx * outNormal[0] + ny * outNormal[1] + nz * outNormal[2] >= 0) {
        v = [v1, v0, v2, v2];
        uv = [uv1[0], uv1[1], uv0[0], uv0[1], uv2[0], uv2[1], uv2[0], uv2[1]];
      }
      nx = outNormal[0]; ny = outNormal[1]; nz = outNormal[2];
    }
    const ni = this.addN(nx, ny, nz);
    this.faces.push({ fl, v, rgb: [rgb[0], rgb[1], rgb[2], gpu], ni, ti, uv });
    if (doubleSided) {
      const niB = this.addN(-nx, -ny, -nz);
      this.faces.push({
        fl, v: [v[1], v[0], v[2], v[2]],
        rgb: [rgb[0], rgb[1], rgb[2], gpu], ni: niB, ti,
        uv: [uv[2], uv[3], uv[0], uv[1], uv[4], uv[5], uv[4], uv[5]],
      });
    }
  }
  quad(v0, v1, v2, v3, ti, uv0, uv1, uv2, uv3, { rgb = [136, 136, 136], fl = 0x1003, gpu = 0x2c, doubleSided = false, outNormal = null } = {}) {
    const p0 = this.verts[v0], p1 = this.verts[v1], p2 = this.verts[v2];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], ez = p1[2] - p0[2];
    const fx = p2[0] - p0[0], fy = p2[1] - p0[1], fz = p2[2] - p0[2];
    let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    let q = [v0, v1, v2, v3];
    let uv = [uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1], uv3[0], uv3[1]];
    if (outNormal) {
      if (nx * outNormal[0] + ny * outNormal[1] + nz * outNormal[2] >= 0) {
        q = [v1, v0, v3, v2];
        uv = [uv1[0], uv1[1], uv0[0], uv0[1], uv3[0], uv3[1], uv2[0], uv2[1]];
      }
      nx = outNormal[0]; ny = outNormal[1]; nz = outNormal[2];
    }
    const ni = this.addN(nx, ny, nz);
    this.faces.push({ fl, v: q, rgb: [rgb[0], rgb[1], rgb[2], gpu], ni, ti, uv });
    if (doubleSided) {
      const niB = this.addN(-nx, -ny, -nz);
      this.faces.push({
        fl, v: [q[1], q[0], q[3], q[2]],
        rgb: [rgb[0], rgb[1], rgb[2], gpu], ni: niB, ti,
        uv: [uv[2], uv[3], uv[0], uv[1], uv[6], uv[7], uv[4], uv[5]],
      });
    }
  }
  buildBuffer({ bboxDiv = 1 } = {}) {
    const nV = this.verts.length, nN = this.norms.length, nF = this.faces.length;
    if (nV > 255) throw new Error(`Mesh excedeu limite PS1 de 255 vertices: ${nV}`);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9, maxR = 0;
    for (const [x, y, z] of this.verts) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
      const r = Math.hypot(x, y, z);
      if (r > maxR) maxR = r;
    }
    const rad = Math.ceil(Math.max((maxR / bboxDiv) * 1.12, 48)) * 4096;
    const buf = Buffer.alloc(28 + nV * 8 + nN * 8 + nF * 28, 0);
    buf.writeUInt16LE(0x0008, 0);
    buf.writeUInt16LE(nV, 2);
    buf.writeUInt16LE(nN, 4);
    buf.writeUInt16LE(nF, 6);
    buf.writeUInt32LE(rad >>> 0, 8);
    buf.writeInt16LE(clamp(Math.ceil(x1 / bboxDiv), -32767, 32767), 12);
    buf.writeInt16LE(clamp(Math.floor(x0 / bboxDiv), -32767, 32767), 14);
    buf.writeInt16LE(clamp(Math.ceil(y1 / bboxDiv), -32767, 32767), 16);
    buf.writeInt16LE(clamp(Math.floor(y0 / bboxDiv), -32767, 32767), 18);
    buf.writeInt16LE(clamp(Math.ceil(z1 / bboxDiv), -32767, 32767), 20);
    buf.writeInt16LE(clamp(Math.floor(z0 / bboxDiv), -32767, 32767), 22);
    buf.writeUInt32LE(0xFFFF7FFF, 24);
    let off = 28;
    for (const [x, y, z] of this.verts) {
      buf.writeInt16LE(x, off); buf.writeInt16LE(y, off + 2); buf.writeInt16LE(z, off + 4); buf.writeUInt16LE(0, off + 6);
      off += 8;
    }
    for (const [nx, ny, nz] of this.norms) {
      buf.writeInt16LE(nx, off); buf.writeInt16LE(ny, off + 2); buf.writeInt16LE(nz, off + 4); buf.writeUInt16LE(0, off + 6);
      off += 8;
    }
    for (const f of this.faces) {
      buf.writeUInt16LE(f.fl, off);
      buf.writeUInt16LE(28, off + 2);
      buf[off + 4] = f.v[0]; buf[off + 5] = f.v[1]; buf[off + 6] = f.v[2]; buf[off + 7] = f.v[3];
      buf[off + 8] = f.rgb[0]; buf[off + 9] = f.rgb[1]; buf[off + 10] = f.rgb[2]; buf[off + 11] = f.rgb[3];
      buf.writeUInt16LE(f.ni, off + 12);
      buf.writeUInt16LE(0, off + 14);
      buf.writeUInt32LE(f.ti, off + 16);
      for (let k = 0; k < 8; k++) buf[off + 20 + k] = f.uv[k];
      off += 28;
    }
    return buf;
  }
}

// ============================================================================
// 4. Crash 3 .OBJ Loader + Precision Silhouette-Preserving Vertex Welder (<= 244v)
// ============================================================================
let _objDirsCache = null;
const _parsedObjCache = new Map();

function loadCrash3ObjByPrefix(prefix) {
  if (_parsedObjCache.has(prefix)) return _parsedObjCache.get(prefix);
  if (!_objDirsCache) _objDirsCache = fs.readdirSync(OBJ_DIR).sort();
  const dir = _objDirsCache.find(d => d === prefix || d.startsWith(prefix + '_'));
  if (!dir) throw new Error(`Crash 3 OBJ dir nao encontrado para prefixo: ${prefix}`);
  const dp = path.join(OBJ_DIR, dir);
  const objFile = fs.readdirSync(dp).find(f => f.endsWith('.obj'));
  if (!objFile) throw new Error(`Nenhum .obj dentro de ${dp}`);
  const parsed = parseObjFile(path.join(dp, objFile));
  parsed._dirName = dir;
  parsed._dirPath = dp;
  _parsedObjCache.set(prefix, parsed);
  return parsed;
}

function weldVerticesToLimit(verts, vcols, faces, maxVerts = 244) {
  if (verts.length <= maxVerts) {
    return { verts, vcols, faces };
  }
  // Iterative shortest-edge / closest-pair vertex welding preserving overall silhouette & UV integrity
  const curV = verts.map(v => v.slice());
  const curC = vcols.map(c => c.slice());
  const remap = Int32Array.from({ length: curV.length }, (_, i) => i);
  const active = new Uint8Array(curV.length).fill(1);
  let activeCount = curV.length;

  const findRoot = (i) => {
    while (remap[i] !== i) { remap[i] = remap[remap[i]]; i = remap[i]; }
    return i;
  };

  // Prefer collapsing shortest mesh edges first so topology stays faithful!
  while (activeCount > maxVerts) {
    let bestA = -1, bestB = -1, bestD2 = 1e18;
    for (const f of faces) {
      const a = findRoot(f.a.v), b = findRoot(f.b.v), c = findRoot(f.c.v);
      const pairs = [[a, b], [b, c], [c, a]];
      for (const [u, w] of pairs) {
        if (u === w) continue;
        const p = curV[u], q = curV[w];
        const d2 = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestA = u; bestB = w; }
      }
    }
    if (bestA < 0) {
      // Fallback: closest pair among any remaining active verts
      for (let i = 0; i < curV.length; i++) {
        if (!active[i]) continue;
        for (let j = i + 1; j < curV.length; j++) {
          if (!active[j]) continue;
          const p = curV[i], q = curV[j];
          const d2 = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
          if (d2 < bestD2) { bestD2 = d2; bestA = i; bestB = j; }
        }
      }
    }
    if (bestA < 0 || bestB < 0) break;
    curV[bestA] = [
      (curV[bestA][0] + curV[bestB][0]) * 0.5,
      (curV[bestA][1] + curV[bestB][1]) * 0.5,
      (curV[bestA][2] + curV[bestB][2]) * 0.5,
    ];
    curC[bestA] = [
      (curC[bestA][0] + curC[bestB][0]) * 0.5,
      (curC[bestA][1] + curC[bestB][1]) * 0.5,
      (curC[bestA][2] + curC[bestB][2]) * 0.5,
    ];
    remap[bestB] = bestA;
    active[bestB] = 0;
    activeCount--;
  }

  const newIdx = new Int32Array(curV.length).fill(-1);
  const outV = [], outC = [];
  for (let i = 0; i < curV.length; i++) {
    if (active[i]) {
      newIdx[i] = outV.length;
      outV.push(curV[i]);
      outC.push(curC[i]);
    }
  }
  const outF = [];
  for (const f of faces) {
    const a = newIdx[findRoot(f.a.v)];
    const b = newIdx[findRoot(f.b.v)];
    const c = newIdx[findRoot(f.c.v)];
    if (a === b || b === c || a === c) continue;
    outF.push({
      a: { v: a, vt: f.a.vt },
      b: { v: b, vt: f.b.vt },
      c: { v: c, vt: f.c.vt },
      mat: f.mat,
    });
  }
  return { verts: outV, vcols: outC, faces: outF };
}

function dilateOpaqueRgba(src, iterations = 12) {
  const { w, h } = src;
  let cur = Buffer.from(src.rgba);
  let nxt = Buffer.alloc(cur.length);
  for (let it = 0; it < iterations; it++) {
    cur.copy(nxt);
    let filled = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (cur[i + 3] >= 128) continue;
        let rS = 0, gS = 0, bS = 0, cnt = 0;
        if (x > 0     && cur[i - 4 + 3] >= 128)     { rS += cur[i - 4];     gS += cur[i - 3];     bS += cur[i - 2];     cnt++; }
        if (x + 1 < w && cur[i + 4 + 3] >= 128)     { rS += cur[i + 4];     gS += cur[i + 5];     bS += cur[i + 6];     cnt++; }
        if (y > 0     && cur[i - w * 4 + 3] >= 128) { rS += cur[i - w * 4]; gS += cur[i - w * 4 + 1]; bS += cur[i - w * 4 + 2]; cnt++; }
        if (y + 1 < h && cur[i + w * 4 + 3] >= 128) { rS += cur[i + w * 4]; gS += cur[i + w * 4 + 1]; bS += cur[i + w * 4 + 2]; cnt++; }
        if (cnt > 0) {
          nxt[i] = Math.round(rS / cnt);
          nxt[i + 1] = Math.round(gS / cnt);
          nxt[i + 2] = Math.round(bS / cnt);
          nxt[i + 3] = 255;
          filled++;
        }
      }
    }
    const tmp = cur; cur = nxt; nxt = tmp;
    if (filled === 0) break;
  }
  return { w, h, rgba: cur };
}

function buildCrash3ObjMeshAndTex(objPrefix, {
  targetHeight = 2250,
  feetY = 1760,
  centerY = null,
  bboxDiv = 16,
  texW = 64,
  texH = 64,
  bpp = 8,
  yawDeg = 0,
  brighten = 1.14,
  maxVerts = 232,
  maxFaces = 380,
} = {}) {
  const obj = loadCrash3ObjByPrefix(objPrefix);

  // Smooth silhouette-preserving vertex welding: NEVER delete triangles (prevents hole-punching!).
  // If welded face count still exceeds PS1 OT budget (maxFaces), gently weld vertex budget down cleanly.
  let curMaxV = Math.min(244, maxVerts);
  let welded = weldVerticesToLimit(obj.verts, obj.vcols, obj.faces, curMaxV);
  while (welded.faces.length > maxFaces && curMaxV > 108) {
    curMaxV = Math.max(108, curMaxV - 16);
    welded = weldVerticesToLimit(obj.verts, obj.vcols, obj.faces, curMaxV);
  }

  // Measure TRUE interior triangle alpha coverage on the original high-res Crash 3 atlas!
  // Crash 3 atlases pack opaque UV islands over alpha=0 blank gutters; naive resize bled gutter alpha over islands!
  const mat = Object.values(obj.matTex)[0] || null;
  let hasAlpha = false;
  let texRgba;
  if (mat) {
    let totalTriSamples = 0, transTriSamples = 0;
    const sampleSrcAlpha = (u, v) => {
      const px = clamp(Math.round(u * (mat.w - 1)), 0, mat.w - 1);
      const py = clamp(Math.round((1 - v) * (mat.h - 1)), 0, mat.h - 1);
      return mat.rgba[(py * mat.w + px) * 4 + 3];
    };
    for (const f of obj.faces) {
      if (f.a.vt < 0 || f.b.vt < 0 || f.c.vt < 0) continue;
      if (f.a.vt >= obj.uvs.length || f.b.vt >= obj.uvs.length || f.c.vt >= obj.uvs.length) continue;
      const ua = obj.uvs[f.a.vt], ub = obj.uvs[f.b.vt], uc = obj.uvs[f.c.vt];
      const cu = (ua[0] + ub[0] + uc[0]) / 3;
      const cv = (ua[1] + ub[1] + uc[1]) / 3;
      totalTriSamples++;
      if (sampleSrcAlpha(cu, cv) < 128) transTriSamples++;
    }
    const useCutout = totalTriSamples > 0 && (transTriSamples / totalTriSamples) > 0.025;

    // Dilate opaque island colors into alpha=0 gutters so bilinear downsampling NEVER bleeds black/transparent holes!
    const dilated = dilateOpaqueRgba(mat, 14);
    texRgba = resizeRgba(dilated, texW, texH, false);

    if (useCutout) {
      // Transfer ONLY genuine cutout alpha from original source while preserving clean dilated RGB
      const alphaMask = resizeRgba(mat, texW, texH, true);
      for (let i = 0; i < texW * texH; i++) {
        const o = i * 4;
        if (alphaMask[o + 3] < 128) {
          texRgba[o + 3] = 0;
          hasAlpha = true;
        }
      }
    }

    for (let i = 0; i < texW * texH; i++) {
      const o = i * 4;
      if (hasAlpha && texRgba[o + 3] < 128) continue;
      texRgba[o + 0] = clamp(Math.round(texRgba[o + 0] * brighten + 6), 12, 255);
      texRgba[o + 1] = clamp(Math.round(texRgba[o + 1] * brighten + 6), 12, 255);
      texRgba[o + 2] = clamp(Math.round(texRgba[o + 2] * brighten + 6), 12, 255);
      texRgba[o + 3] = 255;
    }
  } else {
    texW = 16; texH = 16;
    texRgba = Buffer.alloc(texW * texH * 4, 240);
    for (let i = 3; i < texRgba.length; i += 4) texRgba[i] = 255;
  }
  const tex = (texW <= 16 || bpp === 4) ? make4BitTex(texW, texH, texRgba, hasAlpha) : make8BitTex(texW, texH, texRgba, hasAlpha);

  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const v of welded.verts) {
    if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const heightSpan = Math.max(maxY - minY, (maxX - minX) * 0.55, (maxZ - minZ) * 0.55, 1e-4);
  const sc = targetHeight / heightSpan;

  const radYaw = (yawDeg * Math.PI) / 180;
  const cosY = Math.cos(radYaw), sinY = Math.sin(radYaw);

  const mb = new PsxMeshBuilder();
  const yShift = (centerY !== null)
    ? (centerY + cy * sc)
    : (feetY + minY * sc);

  for (const v of welded.verts) {
    const lx = (v[0] - cx) * sc;
    const ly = -v[1] * sc + yShift;
    const lz = -(v[2] - cz) * sc;
    const rx = lx * cosY + lz * sinY;
    const rz = -lx * sinY + lz * cosY;
    mb.addV(rx, ly, rz, false);
  }

  const mapUv = (vtIdx) => {
    if (vtIdx < 0 || vtIdx >= obj.uvs.length || !mat) return [Math.floor(texW / 2), Math.floor(texH / 2)];
    const uv = obj.uvs[vtIdx];
    const u = clamp(Math.round(uv[0] * (texW - 1)), 0, texW - 1);
    const v = clamp(Math.round((1 - uv[1]) * (texH - 1)), 0, texH - 1);
    return [u, v];
  };

  for (const f of welded.faces) {
    const p0 = mb.verts[f.a.v], p1 = mb.verts[f.b.v], p2 = mb.verts[f.c.v];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], ez = p1[2] - p0[2];
    const fx = p2[0] - p0[0], fy = p2[1] - p0[1], fz = p2[2] - p0[2];
    const outN = [ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx];
    const nlen = Math.hypot(outN[0], outN[1], outN[2]);
    if (nlen < 1e-3) continue;
    const ny = outN[1] / nlen, nz = outN[2] / nlen;

    const c0 = welded.vcols[f.a.v], c1 = welded.vcols[f.b.v], c2 = welded.vcols[f.c.v];
    const avgR = (c0[0] + c1[0] + c2[0]) / 3;
    const avgG = (c0[1] + c1[1] + c2[1]) / 3;
    const avgB = (c0[2] + c1[2] + c2[2]) / 3;
    const shade = 132 + (-ny) * 18 + Math.abs(nz) * 10;
    const rgb = [
      clamp(Math.round(shade * (0.48 + 0.62 * avgR)), 82, 182),
      clamp(Math.round(shade * (0.48 + 0.62 * avgG)), 82, 182),
      clamp(Math.round(shade * (0.48 + 0.62 * avgB)), 82, 182),
    ];

    const uv0 = mapUv(f.a.vt), uv1 = mapUv(f.b.vt), uv2 = mapUv(f.c.vt);
    let isCutout = false;
    if (hasAlpha) {
      const mu = Math.round((uv0[0] + uv1[0] + uv2[0]) / 3);
      const mv = Math.round((uv0[1] + uv1[1] + uv2[1]) / 3);
      if (texRgba[(mv * texW + mu) * 4 + 3] < 128) isCutout = true;
    }

    mb.tri(f.a.v, f.b.v, f.c.v, 0, uv0, uv1, uv2, {
      rgb,
      doubleSided: isCutout,
      outNormal: outN,
    });
  }

  return { mb, tex, origVerts: obj.verts.length, outVerts: mb.verts.length, outFaces: mb.faces.length, bboxDiv, hasAlpha };
}

// ============================================================================
// 5. Compile Standalone Walking Crash 3 Character CCar .PSX (16-Frame Walk Cycle!)
// ============================================================================
function buildWalkingTag2a(numFrames = 16, { bounceAmp = 105, rollDeg = 4.5, yawDeg = 5.5 } = {}) {
  // Exact verified Tag 0x2a format (c_kart.psx & 0x8fe5c565):
  //   [0..3]  u32 numAnims = 1
  //   [4..7]  u32 frameDataOff = 12
  //   [8..11] u32 numFrames = 16
  //   [12..]  numFrames * (9 x i16 3x3 rot matrix [0x1000=1.0] + 3 x i16 tx,ty,tz)
  const payload = Buffer.alloc(12 + numFrames * 24, 0);
  payload.writeUInt32LE(1, 0);
  payload.writeUInt32LE(12, 4);
  payload.writeUInt32LE(numFrames, 8);

  for (let fi = 0; fi < numFrames; fi++) {
    const phase = (fi / numFrames) * Math.PI * 2;
    // Two steps per full stride cycle -> double-frequency vertical hop!
    const hop = -Math.round(Math.abs(Math.sin(phase)) * bounceAmp);
    const rz = (Math.sin(phase) * rollDeg * Math.PI) / 180;
    const ry = (Math.cos(phase) * yawDeg * Math.PI) / 180;
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    // R = R_y(ry) * R_z(rz)
    const m = [
       cy * cz, -cy * sz,  sy,
            sz,       cz,   0,
      -sy * cz,  sy * sz,  cy,
    ];
    const off = 12 + fi * 24;
    for (let k = 0; k < 9; k++) payload.writeInt16LE(clamp(Math.round(m[k] * 4096), -4096, 4096), off + k * 2);
    payload.writeInt16LE(0, off + 18);   // tx
    payload.writeInt16LE(hop, off + 20); // ty (negative = up!)
    payload.writeInt16LE(0, off + 22);   // tz
  }
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32LE(0x2a, 0);
  hdr.writeUInt32LE(payload.length, 4);
  return Buffer.concat([hdr, payload]);
}

function compileCrash3WalkingCharPsx(objPrefix, modelName, outPath, opts = {}) {
  const {
    targetHeight = 2350,
    yawDeg = 0,
    bounceAmp = 105,
    rollDeg = 4.5,
    texW = 48,
    texH = 48,
    bpp = 4,
    brighten = 1.15,
    maxVerts = 82,
    maxFaces = 112,
  } = opts;

  const built = buildCrash3ObjMeshAndTex(objPrefix, {
    targetHeight,
    feetY: 1760, // EXACT CCar ground alignment (110 * 16 cancels CCar -110<<12!)
    bboxDiv: 16,
    texW,
    texH,
    bpp,
    yawDeg,
    brighten,
    maxVerts,
    maxFaces,
  });

  // Strict CLUT zero-0x0000 self-audit
  const palBuf = built.tex.palBytes;
  for (let i = 0; i < palBuf.length; i += 2) {
    if (palBuf.readUInt16LE(i) === 0x0000) {
      throw new Error(`CLUT 0x0000 ilegal detectado em ${modelName} slot ${i / 2}!`);
    }
  }

  const meshBuf = built.mb.buildBuffer({ bboxDiv: 16 });
  // Build PSX v4 header: 1 object, 1 mesh
  const hdrSize = 12 + 36 + 4 + 4; // 56 bytes
  const topHdr = Buffer.alloc(hdrSize, 0);
  topHdr.writeUInt16LE(0x0004, 0);
  topHdr.writeUInt16LE(0x0002, 2);
  const ptrMeta = hdrSize + meshBuf.length;
  topHdr.writeUInt32LE(ptrMeta, 4);
  topHdr.writeUInt32LE(1, 8); // numObjs = 1
  // obj[0] @ 12..47: all zeros except meshIdx=0 (already 0)
  topHdr.writeUInt32LE(1, 48);      // numMeshes = 1
  topHdr.writeUInt32LE(hdrSize, 52); // meshPtr[0]

  const tag2a = buildWalkingTag2a(16, { bounceAmp, rollDeg });
  const tagHier = Buffer.alloc(12, 0);
  tagHier.writeUInt32LE(0x52454948, 0); // "HIER"
  tagHier.writeUInt32LE(4, 4);
  const tagRgbs = Buffer.alloc(12, 0);
  tagRgbs.writeUInt32LE(0x73424752, 0); // "RGBs"
  tagRgbs.writeUInt32LE(4, 4);
  const endTag = Buffer.alloc(4);
  endTag.writeUInt32LE(0xFFFFFFFF, 0);

  const metaTags = Buffer.concat([tag2a, tagHier, tagRgbs, endTag]);

  const mhBuf = Buffer.alloc(4);
  mhBuf.writeUInt32LE(nsHash(modelName), 0);
  const thBuf = Buffer.alloc(8);
  thBuf.writeUInt32LE(1, 0);
  thBuf.writeUInt32LE(nsHash(modelName + '_t'), 4);

  const palId = (0xC3A00000 ^ (nsHash(modelName) & 0x000FFFFF)) >>> 0;
  let p16Buf, p256Buf;
  if (built.tex.palSize === 256) {
    p16Buf = Buffer.alloc(4, 0);
    p256Buf = Buffer.alloc(4 + 516, 0);
    p256Buf.writeUInt32LE(1, 0);
    p256Buf.writeUInt32LE(palId, 4);
    built.tex.palBytes.copy(p256Buf, 8);
  } else {
    p16Buf = Buffer.alloc(4 + 36, 0);
    p16Buf.writeUInt32LE(1, 0);
    p16Buf.writeUInt32LE(palId, 4);
    built.tex.palBytes.copy(p16Buf, 8);
    p256Buf = Buffer.alloc(4, 0);
  }

  const th = Buffer.alloc(20, 0);
  th.writeUInt32LE(0, 0);
  th.writeUInt32LE(built.tex.palSize, 4);
  th.writeUInt32LE(palId, 8);
  th.writeUInt32LE(0, 12); // texHash index 0
  th.writeUInt16LE(built.tex.w, 16);
  th.writeUInt16LE(built.tex.h, 18);
  const padLen = (4 - ((20 + built.tex.pxBytes.length) % 4)) % 4;
  const texBlk = padLen ? Buffer.concat([th, built.tex.pxBytes, Buffer.alloc(padLen, 0)]) : Buffer.concat([th, built.tex.pxBytes]);

  const preTexLen = metaTags.length + mhBuf.length + thBuf.length + p16Buf.length + p256Buf.length;
  const texTblBuf = Buffer.alloc(8);
  texTblBuf.writeUInt32LE(1, 0);
  texTblBuf.writeUInt32LE(ptrMeta + preTexLen + 8, 4);

  const outBuf = Buffer.concat([topHdr, meshBuf, metaTags, mhBuf, thBuf, p16Buf, p256Buf, texTblBuf, texBlk]);
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, outBuf);
  }
  return { buf: outBuf, size: outBuf.length, origVerts: built.origVerts, outVerts: built.outVerts, outFaces: built.outFaces };
}

// ============================================================================
// 6. Collectible Evil Villain & Secret 3D Gem Builders + _o.psx Injector
// ============================================================================
function buildCollectibleEvilVillainSpec(objPrefix, hashName, { mode = 'g4', targetHeight = 165, yawDeg = 0 } = {}) {
  // mode='g4' (Type 1 sub=402 knockdown): feet at Y=+62 (exact Hangar barrel grounding!)
  // mode='g5' (Type 5 sub=33 spinning pickup): centered around Y=0
  const built = buildCrash3ObjMeshAndTex(objPrefix, {
    targetHeight,
    feetY: mode === 'g4' ? 62 : 0,
    centerY: mode === 'g5' ? 0 : null,
    bboxDiv: 1,
    texW: 48,
    texH: 48, // crisp perceptual 4bpp (1.2 KB!) saves ~16 KB RAM, -75% VRAM & -45% GPU tris per level!
    bpp: 4,
    yawDeg,
    brighten: 1.18,
    maxVerts: 76,
    maxFaces: 104,
  });
  return {
    hash: nsHash(hashName),
    hashName,
    texs: [{ name: hashName + '_t', ...built.tex }],
    buildMesh: (texIndices) => {
      for (const f of built.mb.faces) f.ti = texIndices[0];
      return built.mb.buildBuffer({ bboxDiv: 1 });
    },
  };
}

function buildSecretColoredGemSpec(hashName, colorPreset = 'emerald') {
  // Faceted 3D Crash 3 Colored Gem with PS1 hardware additive ABR=1 starlight aura (fl=0x10C3, gpu=0x2e!)
  const palettes = {
    emerald: [[20, 232, 82],  [14, 130, 42],  [185, 255, 210]],
    ruby:    [[245, 36, 52],  [145, 14, 28],  [255, 195, 205]],
    jade:    [[38, 224, 152], [18, 120, 82],  [195, 255, 235]],
    cyan:    [[32, 215, 252], [16, 108, 175], [200, 248, 255]],
    sapphire:[[48, 118, 255], [18, 52, 165],  [195, 225, 255]],
    alien:   [[125, 255, 38], [42, 155, 16],  [225, 255, 185]],
    gold:    [[252, 206, 36], [165, 112, 14], [255, 248, 190]],
    purple:  [[215, 58, 255], [108, 18, 172], [248, 205, 255]],
  };
  const [cMid, cDark, cHi] = palettes[colorPreset] || palettes.emerald;

  // 32x32 4bpp gem facet texture
  const gRgba = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const o = (y * 32 + x) * 4;
    const u = x / 31, v = y / 31;
    const glint = Math.pow(clamp(1 - Math.abs((u - 0.32) + (v - 0.32)) * 1.25, 0, 1), 2.2);
    const sh = lerp(0.55, 1.0, 1 - v * 0.6);
    gRgba[o + 0] = clamp(Math.round(lerp(cDark[0], cMid[0], sh) + glint * (cHi[0] - cMid[0])), 14, 255);
    gRgba[o + 1] = clamp(Math.round(lerp(cDark[1], cMid[1], sh) + glint * (cHi[1] - cMid[1])), 14, 255);
    gRgba[o + 2] = clamp(Math.round(lerp(cDark[2], cMid[2], sh) + glint * (cHi[2] - cMid[2])), 14, 255);
    gRgba[o + 3] = 255;
  }
  const gemTex = make4BitTex(32, 32, gRgba, false);

  // 32x32 4bpp radial additive starlight aura (pal[0] = 0x7C1F transparent!)
  const aRgba = Buffer.alloc(32 * 32 * 4, 0);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const dx = (x - 15.5) / 14.5, dy = (y - 15.5) / 14.5;
    const d = Math.hypot(dx, dy);
    const o = (y * 32 + x) * 4;
    if (d < 0.92) {
      const k = Math.pow(clamp(1 - d / 0.92, 0, 1), 1.8) * 0.72;
      if (k > 0.08) {
        aRgba[o + 0] = clamp(Math.round(cHi[0] * k), 14, 235);
        aRgba[o + 1] = clamp(Math.round(cHi[1] * k), 14, 235);
        aRgba[o + 2] = clamp(Math.round(cHi[2] * k), 14, 235);
        aRgba[o + 3] = 255;
      }
    }
  }
  const auraTex = make4BitTex(32, 32, aRgba, true);

  return {
    hash: nsHash(hashName),
    hashName,
    texs: [
      { name: hashName + '_g', ...gemTex },
      { name: hashName + '_a', ...auraTex },
    ],
    buildMesh: (texIndices) => {
      const [tiGem, tiAura] = texIndices;
      const mb = new PsxMeshBuilder();
      // Iconic octagonal brilliant-cut Crash 3 Gem (height ~132u, width ~108u)
      const SEGS = 8;
      const vTopC = mb.addV(0, -68, 0);
      const vBot  = mb.addV(0,  70, 0);
      const topV = [], girdV = [];
      for (let s = 0; s < SEGS; s++) {
        const a = (s / SEGS) * Math.PI * 2;
        topV.push(mb.addV(Math.cos(a) * 34, -52, Math.sin(a) * 34));
        girdV.push(mb.addV(Math.cos(a) * 56, -12, Math.sin(a) * 56));
      }
      for (let s = 0; s < SEGS; s++) {
        const s2 = (s + 1) % SEGS;
        const a = ((s + 0.5) / SEGS) * Math.PI * 2;
        mb.tri(vTopC, topV[s], topV[s2], tiGem, [15, 2], [2, 6], [29, 6], { outNormal: [0, -1, 0], rgb: [168, 168, 168] });
        const sh1 = clamp(Math.round(138 + 34 * Math.cos(a * 2)), 98, 178);
        const sh2 = clamp(Math.round(128 - 28 * Math.sin(a * 2)), 92, 168);
        mb.tri(topV[s], girdV[s], topV[s2], tiGem, [2, 2], [15, 16], [29, 2], { outNormal: [Math.cos(a), -0.65, Math.sin(a)], rgb: [sh1, sh1, sh1] });
        mb.tri(topV[s2], girdV[s], girdV[s2], tiGem, [15, 4], [2, 16], [29, 16], { outNormal: [Math.cos(a), -0.45, Math.sin(a)], rgb: [sh2, sh2, sh2] });
        mb.tri(girdV[s], vBot, girdV[s2], tiGem, [2, 16], [15, 30], [29, 16], { outNormal: [Math.cos(a), 0.7, Math.sin(a)], rgb: [120, 120, 120] });
      }
      // Crossed PS1 ABR=1 additive glow cards (fl=0x10C3, gpu=0x2e — NEVER 0x18C3!)
      const R = 82;
      const a0 = mb.addV(-R, -R, 0), a1 = mb.addV(R, -R, 0), a2 = mb.addV(-R, R, 0), a3 = mb.addV(R, R, 0);
      mb.quad(a0, a1, a2, a3, tiAura, [1, 1], [30, 1], [1, 30], [30, 30], { fl: 0x10C3, gpu: 0x2e, rgb: [120, 120, 120], doubleSided: true, outNormal: [0, 0, 1] });
      const b0 = mb.addV(0, -R, -R), b1 = mb.addV(0, -R, R), b2 = mb.addV(0, R, -R), b3 = mb.addV(0, R, R);
      mb.quad(b0, b1, b2, b3, tiAura, [1, 1], [30, 1], [1, 30], [30, 30], { fl: 0x10C3, gpu: 0x2e, rgb: [120, 120, 120], doubleSided: true, outNormal: [1, 0, 0] });
      return mb.buildBuffer({ bboxDiv: 1 });
    },
  };
}

function sampleSkyStops(skyStops, t) {
  const v = clamp(t, 0, 1);
  for (let s = 0; s < skyStops.length - 1; s++) {
    if (v <= skyStops[s + 1][0]) {
      const u = (v - skyStops[s][0]) / Math.max(1e-4, skyStops[s + 1][0] - skyStops[s][0]);
      return [
        lerp(skyStops[s][1][0], skyStops[s + 1][1][0], u),
        lerp(skyStops[s][1][1], skyStops[s + 1][1][1], u),
        lerp(skyStops[s][1][2], skyStops[s + 1][1][2], u),
      ];
    }
  }
  return skyStops[skyStops.length - 1][1];
}

function injectModelsAndSkyIntoObjPsx(origBuf, { appendModels = [], replaceSkyTexMap = null, harmonizeSkyMeshes = null } = {}) {
  const info = psxLib.parsePsxStructure(origBuf);
  const origNumObjs = info.objs.length;
  const origNumMeshes = info.numMeshes;

  // Parse meta tags individually so we can cleanly expand RGBs when harmonizing Sky Dome vertex colors!
  let mp = info.ptrMeta;
  const metaTags = [];
  let rgbsTagIdx = -1;
  while (mp + 4 <= origBuf.length) {
    const tag = origBuf.readUInt32LE(mp); mp += 4;
    if (tag === 0xFFFFFFFF) break;
    const len = origBuf.readUInt32LE(mp); mp += 4;
    const data = Buffer.from(origBuf.subarray(mp, mp + len));
    if (tag === 0x73424752) rgbsTagIdx = metaTags.length;
    metaTags.push({ tag, data });
    mp += len;
  }
  const meshHashes = info.meshHashes.slice();
  mp += origNumMeshes * 4;

  const numTexRefs = origBuf.readUInt32LE(mp); mp += 4;
  const texHashes = Array.from({ length: numTexRefs }, (_, i) => origBuf.readUInt32LE(mp + i * 4));
  mp += numTexRefs * 4;

  const numPal16 = origBuf.readUInt32LE(mp); mp += 4;
  const pal16List = [];
  for (let i = 0; i < numPal16; i++) {
    pal16List.push({ palId: origBuf.readUInt32LE(mp), bytes: Buffer.from(origBuf.subarray(mp + 4, mp + 36)) });
    mp += 36;
  }
  const numPal256 = origBuf.readUInt32LE(mp); mp += 4;
  const pal256List = [];
  for (let i = 0; i < numPal256; i++) {
    pal256List.push({ palId: origBuf.readUInt32LE(mp), bytes: Buffer.from(origBuf.subarray(mp + 4, mp + 516)) });
    mp += 516;
  }
  const numTex = origBuf.readUInt32LE(mp); mp += 4;
  const origTexOffs = Array.from({ length: numTex }, (_, i) => origBuf.readUInt32LE(mp + i * 4));
  const texBlocks = [];
  for (let i = 0; i < numTex; i++) {
    const start = origTexOffs[i];
    const end = (i + 1 < numTex) ? origTexOffs[i + 1] : origBuf.length;
    texBlocks.push(Buffer.from(origBuf.subarray(start, end)));
  }

  // Optional: replace sky dome textures stored inside _o.psx (reuses exclusive palette IN-PLACE -> 0 VRAM CLUT waste!)
  let nextPalId = 0xC3D00001;
  if (replaceSkyTexMap && replaceSkyTexMap.size > 0) {
    const palUseCount = new Map();
    for (const tb of texBlocks) {
      const k = `${tb.readUInt32LE(4)}:${tb.readUInt32LE(8)}`;
      palUseCount.set(k, (palUseCount.get(k) || 0) + 1);
    }
    for (let bi = 0; bi < texBlocks.length; bi++) {
      const tb = texBlocks[bi];
      const ti = tb.readUInt32LE(12);
      if (!replaceSkyTexMap.has(ti)) continue;
      const w = tb.readUInt16LE(16), h = tb.readUInt16LE(18);
      const palSize = tb.readUInt32LE(4);
      const oldPalId = tb.readUInt32LE(8);
      const rgba = replaceSkyTexMap.get(ti)(w, h);
      const qt = (palSize === 256) ? make8BitTex(w, h, rgba, false, true) : make4BitTex(w, h, rgba, false, true);
      const k = `${palSize}:${oldPalId}`;
      let usePalId = oldPalId;
      const list = (palSize === 256) ? pal256List : pal16List;
      const existingPal = (palUseCount.get(k) === 1) ? list.find(p => p.palId === oldPalId) : null;
      if (existingPal) {
        existingPal.bytes = qt.palBytes;
      } else {
        usePalId = (nextPalId++) >>> 0;
        list.push({ palId: usePalId, bytes: qt.palBytes });
      }
      const th = Buffer.from(tb.subarray(0, 20));
      th.writeUInt32LE(usePalId >>> 0, 8);
      const padLen = (4 - ((20 + qt.pxBytes.length) % 4)) % 4;
      texBlocks[bi] = padLen ? Buffer.concat([th, qt.pxBytes, Buffer.alloc(padLen, 0)]) : Buffer.concat([th, qt.pxBytes]);
    }
  }

  const meshBufs = [];
  for (let mi = 0; mi < origNumMeshes; mi++) {
    const s = info.meshOffs[mi];
    const e = (mi + 1 < origNumMeshes) ? info.meshOffs[mi + 1] : info.ptrMeta;
    meshBufs.push(Buffer.from(origBuf.subarray(s, e)));
  }

  // Optional: harmonize Sky Dome mesh vertex colors in _o.psx!
  //   - Textured sky faces: neutral [128,128,128] so Marseille purple / NY pitch-black / Chopper dark vertex tint NEVER stains our Crash 3 sky!
  //   - Untextured Gouraud zenith sky polys (e.g. skven_o o[2]): graded cleanly from theme.skyStops by vertex Y!
  if (harmonizeSkyMeshes && harmonizeSkyMeshes.meshIndices && harmonizeSkyMeshes.meshIndices.length > 0 && harmonizeSkyMeshes.skyStops) {
    const { meshIndices, skyStops } = harmonizeSkyMeshes;
    let rgbsArr = [];
    if (rgbsTagIdx >= 0) {
      const d = metaTags[rgbsTagIdx].data;
      for (let i = 0; i + 4 <= d.length; i += 4) rgbsArr.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    }
    const pushRgb = (r, g, b) => {
      if (rgbsArr.length >= 255) return rgbsArr.length - 1;
      rgbsArr.push([clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255), 0]);
      return rgbsArr.length - 1;
    };
    const neutralIdx = (rgbsTagIdx >= 0) ? pushRgb(128, 128, 128) : -1;
    const gradIdxs = [];
    const N_GRAD = 8;
    if (rgbsTagIdx >= 0) {
      for (let k = 0; k < N_GRAD; k++) {
        const c = sampleSkyStops(skyStops, k / (N_GRAD - 1));
        gradIdxs.push(pushRgb(c[0], c[1], c[2]));
      }
    }
    for (const mi of meshIndices) {
      if (mi < 0 || mi >= meshBufs.length) continue;
      const mb = meshBufs[mi];
      const nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
      const ys = [];
      let minY = 1e9, maxY = -1e9;
      for (let vi = 0; vi < nv; vi++) {
        const y = mb.readInt16LE(28 + vi * 8 + 2);
        ys.push(y);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const spanY = Math.max(1, maxY - minY);
      let fp = 28 + nv * 8 + nn * 8;
      for (let fi = 0; fi < nf; fi++) {
        const fl = mb.readUInt16LE(fp), fsz = mb.readUInt16LE(fp + 2);
        const isTextured = (fl & 3) !== 0;
        const isGouraud = (fl & 0x0800) !== 0;
        const isSemiTrans = (fl & 0x0040) !== 0; // preserve additive nebula/cloud cards in skhvn!
        if (!isSemiTrans) {
          if (isTextured) {
            if (isGouraud && neutralIdx >= 0) {
              mb[fp + 8] = neutralIdx; mb[fp + 9] = neutralIdx;
              mb[fp + 10] = neutralIdx; mb[fp + 11] = neutralIdx;
            } else if (!isGouraud) {
              mb[fp + 8] = 128; mb[fp + 9] = 128; mb[fp + 10] = 128;
            }
          } else {
            // Untextured sky dome cap/zenith polygon -> paint with exact Crash 3 skyStops vertical gradient!
            const isTri = (fl & 0x0010) !== 0;
            const vc = isTri ? 3 : 4;
            if (isGouraud && gradIdxs.length === N_GRAD) {
              for (let k = 0; k < vc; k++) {
                const vi = mb[fp + 4 + k];
                const t = clamp(((ys[vi] ?? minY) - minY) / spanY, 0, 1);
                mb[fp + 8 + k] = gradIdxs[clamp(Math.round(t * (N_GRAD - 1)), 0, N_GRAD - 1)];
              }
            } else if (!isGouraud) {
              let avgY = 0;
              for (let k = 0; k < vc; k++) avgY += (ys[mb[fp + 4 + k]] ?? minY);
              const c = sampleSkyStops(skyStops, clamp((avgY / vc - minY) / spanY, 0, 1));
              mb[fp + 8] = clamp(Math.round(c[0]), 0, 255);
              mb[fp + 9] = clamp(Math.round(c[1]), 0, 255);
              mb[fp + 10] = clamp(Math.round(c[2]), 0, 255);
            }
          }
        }
        fp += fsz;
      }
    }
    if (rgbsTagIdx >= 0) {
      const newRgbs = Buffer.alloc(rgbsArr.length * 4);
      for (let i = 0; i < rgbsArr.length; i++) {
        newRgbs[i * 4 + 0] = rgbsArr[i][0];
        newRgbs[i * 4 + 1] = rgbsArr[i][1];
        newRgbs[i * 4 + 2] = rgbsArr[i][2];
        newRgbs[i * 4 + 3] = rgbsArr[i][3];
      }
      metaTags[rgbsTagIdx].data = newRgbs;
    }
  }

  // Rebuild metaTagsRaw and record exact RGBs payload offset relative to ptrMeta
  const metaChunks = [];
  let newRgbsRelOff = -1;
  let relCur = 0;
  for (let i = 0; i < metaTags.length; i++) {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(metaTags[i].tag >>> 0, 0);
    h.writeUInt32LE(metaTags[i].data.length >>> 0, 4);
    if (i === rgbsTagIdx) newRgbsRelOff = relCur + 8;
    metaChunks.push(h, metaTags[i].data);
    relCur += 8 + metaTags[i].data.length;
  }
  const endTagBuf = Buffer.alloc(4); endTagBuf.writeUInt32LE(0xFFFFFFFF, 0);
  metaChunks.push(endTagBuf);
  const metaTagsRaw = Buffer.concat(metaChunks);

  const objBufs = [];
  for (let oi = 0; oi < origNumObjs; oi++) {
    objBufs.push(Buffer.from(origBuf.subarray(12 + oi * 36, 12 + (oi + 1) * 36)));
  }

  // Append custom 3D Crash 3 models (G4 Evil Villain, G5 Spinning Villain, G8 Secret Gem)
  for (const spec of appendModels) {
    const existingMi = meshHashes.indexOf(spec.hash);
    const newTexIds = [];
    for (const nt of spec.texs) {
      const ti = texHashes.length;
      texHashes.push(nsHash(nt.name));
      const palId = (nextPalId++) >>> 0;
      if (nt.palSize === 256) pal256List.push({ palId, bytes: nt.palBytes });
      else pal16List.push({ palId, bytes: nt.palBytes });
      const th = Buffer.alloc(20, 0);
      th.writeUInt32LE(0, 0);
      th.writeUInt32LE(nt.palSize, 4);
      th.writeUInt32LE(palId, 8);
      th.writeUInt32LE(ti, 12);
      th.writeUInt16LE(nt.w, 16);
      th.writeUInt16LE(nt.h, 18);
      const padLen = (4 - ((20 + nt.pxBytes.length) % 4)) % 4;
      texBlocks.push(padLen ? Buffer.concat([th, nt.pxBytes, Buffer.alloc(padLen, 0)]) : Buffer.concat([th, nt.pxBytes]));
      newTexIds.push(ti);
    }
    const builtMesh = spec.buildMesh(newTexIds);
    if (existingMi >= 0) {
      meshBufs[existingMi] = builtMesh;
    } else {
      const newMi = meshBufs.length;
      meshBufs.push(builtMesh);
      meshHashes.push(spec.hash >>> 0);
      const ob = Buffer.alloc(36, 0);
      ob.writeUInt16LE(newMi, 22); // meshIdx
      objBufs.push(ob);
    }
  }

  const numObjs = objBufs.length;
  const numMeshes = meshBufs.length;
  const hdrSize = 12 + numObjs * 36 + 4 + numMeshes * 4;
  const topHdr = Buffer.alloc(hdrSize, 0);
  origBuf.copy(topHdr, 0, 0, 12);
  topHdr.writeUInt32LE(numObjs, 8);
  for (let i = 0; i < numObjs; i++) objBufs[i].copy(topHdr, 12 + i * 36);
  topHdr.writeUInt32LE(numMeshes, 12 + numObjs * 36);

  let cur = hdrSize;
  for (let i = 0; i < numMeshes; i++) {
    topHdr.writeUInt32LE(cur, 12 + numObjs * 36 + 4 + i * 4);
    cur += meshBufs[i].length;
  }
  const ptrMeta = cur;
  topHdr.writeUInt32LE(ptrMeta, 4);

  const deltaMeta = ptrMeta - info.ptrMeta;
  if (deltaMeta !== 0) {
    for (let i = 0; i < origNumObjs; i++) {
      const rgbOffField = 12 + i * 36 + 32;
      const oldRgbOff = objBufs[i].readUInt32LE(32);
      if (oldRgbOff >= info.ptrMeta) {
        topHdr.writeUInt32LE((oldRgbOff + deltaMeta) >>> 0, rgbOffField);
      }
    }
  }

  const mhBuf = Buffer.alloc(numMeshes * 4);
  meshHashes.forEach((h, i) => mhBuf.writeUInt32LE(h >>> 0, i * 4));
  const thBuf = Buffer.alloc(4 + texHashes.length * 4);
  thBuf.writeUInt32LE(texHashes.length, 0);
  texHashes.forEach((h, i) => thBuf.writeUInt32LE(h >>> 0, 4 + i * 4));
  const p16Buf = Buffer.alloc(4 + pal16List.length * 36);
  p16Buf.writeUInt32LE(pal16List.length, 0);
  pal16List.forEach((p, i) => { p16Buf.writeUInt32LE(p.palId >>> 0, 4 + i * 36); p.bytes.copy(p16Buf, 4 + i * 36 + 4); });
  const p256Buf = Buffer.alloc(4 + pal256List.length * 516);
  p256Buf.writeUInt32LE(pal256List.length, 0);
  pal256List.forEach((p, i) => { p256Buf.writeUInt32LE(p.palId >>> 0, 4 + i * 516); p.bytes.copy(p256Buf, 4 + i * 516 + 4); });

  const preTexLen = metaTagsRaw.length + mhBuf.length + thBuf.length + p16Buf.length + p256Buf.length;
  const texTblBuf = Buffer.alloc(4 + texBlocks.length * 4);
  texTblBuf.writeUInt32LE(texBlocks.length, 0);
  let tCur = ptrMeta + preTexLen + texTblBuf.length;
  for (let i = 0; i < texBlocks.length; i++) {
    texTblBuf.writeUInt32LE(tCur, 4 + i * 4);
    tCur += texBlocks[i].length;
  }
  return Buffer.concat([topHdr, ...meshBufs, metaTagsRaw, mhBuf, thBuf, p16Buf, p256Buf, texTblBuf, ...texBlocks]);
}

// ============================================================================
// 7. Authentic Crash 3 TPAG Swatch Extractor & 60-30-10 World Reskinner (sk*_l.psx)
// ============================================================================
let _sheetFilesCache = null;
function loadCrash3TpagSwatches(prefixes, count = 8) {
  if (!_sheetFilesCache) _sheetFilesCache = fs.readdirSync(SHEETS_DIR).filter(f => f.endsWith('.png')).sort();
  const matching = _sheetFilesCache.filter(f => prefixes.some(p => f.startsWith(p)));
  const candidates = [];
  // Sample deterministic high-variety sheets (max 18 PNGs per world for fast builds!)
  const stride = Math.max(1, Math.floor(matching.length / 18));
  for (let i = 0; i < matching.length && candidates.length < 48; i += stride) {
    const pngPath = path.join(SHEETS_DIR, matching[i]);
    const img = decodePngRgba(pngPath);
    // Split 256x256 sheet into 4x4 64x64 tiles and score each tile for richness/coverage
    const stepX = Math.max(32, Math.floor(img.w / 4));
    const stepY = Math.max(32, Math.floor(img.h / 4));
    for (let ty = 0; ty + stepY <= img.h; ty += stepY) {
      for (let tx = 0; tx + stepX <= img.w; tx += stepX) {
        let opaque = 0, rS = 0, gS = 0, bS = 0, lum2 = 0, lumS = 0, n = 0;
        for (let y = ty; y < ty + stepY; y += 4) {
          for (let x = tx; x < tx + stepX; x += 4) {
            const o = (y * img.w + x) * 4;
            n++;
            if (img.rgba[o + 3] < 200) continue;
            const r = img.rgba[o], g = img.rgba[o + 1], b = img.rgba[o + 2];
            if (r + g + b < 18) continue; // ignore black padding
            opaque++;
            rS += r; gS += g; bS += b;
            const l = 0.299 * r + 0.587 * g + 0.114 * b;
            lumS += l; lum2 += l * l;
          }
        }
        if (opaque < n * 0.88) continue;
        const meanL = lumS / opaque;
        const stdL = Math.sqrt(Math.max(0, lum2 / opaque - meanL * meanL));
        if (stdL < 12 || meanL < 28 || meanL > 225) continue;
        const avgR = rS / opaque, avgG = gS / opaque, avgB = bS / opaque;
        const sat = Math.max(avgR, avgG, avgB) - Math.min(avgR, avgG, avgB);
        candidates.push({ img, tx, ty, sw: stepX, sh: stepY, meanL, stdL, sat, avg: [avgR, avgG, avgB], score: stdL * 1.4 + sat * 0.9 });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of candidates) {
    // Keep color-diverse tiles
    const tooClose = picked.some(p =>
      Math.hypot(p.avg[0] - c.avg[0], p.avg[1] - c.avg[1], p.avg[2] - c.avg[2]) < 26
    );
    if (tooClose && picked.length < count - 2) continue;
    const raw64 = makeSeamlessBlend(cropResizeRgba(c.img, c.tx, c.ty, c.sw, c.sh, 64, 64), 64, 64);
    picked.push({ ...c, rgba64: raw64 });
    if (picked.length >= count) break;
  }
  if (picked.length === 0) throw new Error(`Nenhum swatch Crash 3 valido encontrado para ${prefixes.join(',')}`);
  return picked;
}

function makePanoramicSkySliceRgba(w, h, skyStops, opts = {}, band = null) {
  // Renders a 100% SEAMLESS Sky Dome panel slice [v0..v1] of the Crash 3 panoramic sky!
  //   - Horizontally strictly periodic across EVERY panel edge (x=0 === x=w-1 -> ZERO vertical panel borders!)
  //   - Vertically continuous across all elevation rings [v0..v1] (with automatic flipV -> ZERO horizontal ring seams!)
  const { stars = false, sunGlow = null, horizonSil = null } = opts || {};
  const vStart = band ? clamp(band.v0, 0, 1) : 0;
  const vEnd   = band ? clamp(band.v1, 0, 1) : 1;
  const multiRing = !!(band && band.multiRing);
  const flipV  = !!(band && band.flipV);
  const out = Buffer.alloc(w * h * 4);

  for (let y = 0; y < h; y++) {
    const ty = y / Math.max(1, h - 1);
    const v = lerp(vStart, vEnd, flipV ? (1 - ty) : ty);
    const base = sampleSkyStops(skyStops, v);
    // Smooth cloud fade: zero at zenith & horizon, gentle mid-sky wisps
    const cloudFade = smooth(clamp((0.86 - v) / 0.28, 0, 1)) * smooth(clamp(v / 0.16, 0, 1));
    for (let x = 0; x < w; x++) {
      // Strictly periodic angle phi in [0, 2*PI) so left edge x=0 matches right edge x=w-1 bit-for-bit!
      const tx = x / Math.max(1, w);
      let [r, g, b] = base;
      const wave = (Math.sin(tx * Math.PI * 2 + v * 4.5) * 0.55 + Math.cos(tx * Math.PI * 4 - v * 3.0) * 0.45) * cloudFade;
      r += wave * 9; g += wave * 8; b += wave * 10;

      // Subtle atmospheric glow only on 4-panel/single-ring domes (keeps multi-ring 28/32-panel domes 100% uniform!)
      if (sunGlow && !multiRing) {
        let du = Math.abs(tx - 0.5);
        const d = Math.hypot(du * 1.6, v - sunGlow.v);
        const gl = Math.exp(-d * d * sunGlow.falloff) * 0.65;
        r += gl * sunGlow.rgb[0]; g += gl * sunGlow.rgb[1]; b += gl * sunGlow.rgb[2];
      }
      if (stars && v < 0.66) {
        const hash = (Math.imul(x + 17, 73856093) ^ Math.imul(y + 31, 19349663)) >>> 0;
        if ((hash % 97) === 0 && x > 1 && x < w - 2) {
          const br = 85 + (hash % 130);
          r = Math.min(252, r + br); g = Math.min(252, g + br); b = Math.min(252, b + br);
        }
      }
      // Horizon silhouette ONLY on single-ring domes (multi-ring levels like skmar/skbul already have real 3D hills/walls!)
      if (horizonSil && !multiRing && v > 0.72) {
        const ridge = 0.79 + 0.08 * Math.cos(tx * Math.PI * 2) + 0.04 * Math.cos(tx * Math.PI * 4);
        if (v > ridge && v < 0.94) {
          const silFade = smooth(clamp((0.95 - v) / 0.10, 0, 1)) * 0.68;
          r = lerp(r, horizonSil[0], silFade);
          g = lerp(g, horizonSil[1], silFade);
          b = lerp(b, horizonSil[2], silFade);
        }
      }
      const o = (y * w + x) * 4;
      out[o + 0] = clamp(Math.round(r), 12, 250);
      out[o + 1] = clamp(Math.round(g), 12, 250);
      out[o + 2] = clamp(Math.round(b), 12, 250);
      out[o + 3] = 255;
    }
  }
  return out;
}

function makePanoramicSkyRgba(w, h, skyStops, opts = {}) {
  return makePanoramicSkySliceRgba(w, h, skyStops, opts, null);
}

/**
 * Automatically detects 100% of real Sky Dome meshes & texture indices (both _l.psx and embedded _o.psx),
 * computes each panel's exact vertical elevation band [v0..v1], azimuth [u0..uSpan], and UV flipV orientation,
 * and strictly EXCLUDES any texture referenced by playable world geometry (origGeoPsx) -> ZERO floor overwrites!
 */
function detectSkyDomeMapping(origObjPsx, origLPsx, origGeoPsx, { extraSkyMeshes = null } = {}) {
  const oInfo = psxLib.parsePsxStructure(origObjPsx);
  const lInfo = origLPsx ? psxLib.parsePsxStructure(origLPsx) : null;
  const geoStats = origGeoPsx ? classifyGeoTextures(origGeoPsx) : new Map();

  // Build hash -> L texture index map
  const lHashToIdx = new Map();
  if (origLPsx && lInfo) {
    let lmp = lInfo.ptrMeta;
    while (lmp + 4 <= origLPsx.length) {
      const t = origLPsx.readUInt32LE(lmp); lmp += 4;
      if (t === 0xFFFFFFFF) break;
      lmp += 4 + origLPsx.readUInt32LE(lmp);
    }
    lmp += lInfo.numMeshes * 4;
    const lNRefs = origLPsx.readUInt32LE(lmp); lmp += 4;
    const lHashes = Array.from({ length: lNRefs }, (_, i) => origLPsx.readUInt32LE(lmp + i * 4));
    for (let i = 0; i < lInfo.textures.length; i++) {
      const ti = lInfo.textures[i].texIdx;
      if (ti < lHashes.length) lHashToIdx.set(lHashes[ti], i);
    }
  }

  // Parse origObjPsx texHashes + embedded tex ti set
  let omp = oInfo.ptrMeta;
  while (omp + 4 <= origObjPsx.length) {
    const t = origObjPsx.readUInt32LE(omp); omp += 4;
    if (t === 0xFFFFFFFF) break;
    omp += 4 + origObjPsx.readUInt32LE(omp);
  }
  omp += oInfo.numMeshes * 4;
  const oNRefs = (omp + 4 <= origObjPsx.length) ? origObjPsx.readUInt32LE(omp) : 0; omp += 4;
  const oHashes = Array.from({ length: oNRefs }, (_, i) => origObjPsx.readUInt32LE(omp + i * 4));
  const oEmbTis = new Set(oInfo.textures.map(t => t.texIdx));

  const skyMeshes = [];
  const skyLSpecs = new Map(); // lIdx -> { v0, v1, u0, uSpan, flipV, hash }
  const skyOSpecs = new Map(); // oTi  -> { v0, v1, u0, uSpan, flipV, hash }

  for (let mi = 0; mi < oInfo.numMeshes; mi++) {
    const mo = oInfo.meshOffs[mi];
    const nv = origObjPsx.readUInt16LE(mo + 2);
    const nn = origObjPsx.readUInt16LE(mo + 4);
    const nf = origObjPsx.readUInt16LE(mo + 6);
    const rad = origObjPsx.readUInt32LE(mo + 8);
    // True THPS2 Sky Domes have huge bounding radius (rad >= 8,000,000 fixed-pt, i.e., >= ~1950 units) and >= 12 faces
    const isSkyMesh = (extraSkyMeshes && extraSkyMeshes.includes(mi)) || (rad >= 8000000 && nf >= 12);
    if (!isSkyMesh) continue;
    skyMeshes.push(mi);

    const vs = [];
    let domeMinY = 1e9, domeMaxY = -1e9;
    for (let vi = 0; vi < nv; vi++) {
      const vx = origObjPsx.readInt16LE(mo + 28 + vi * 8);
      const vy = origObjPsx.readInt16LE(mo + 28 + vi * 8 + 2);
      const vz = origObjPsx.readInt16LE(mo + 28 + vi * 8 + 4);
      vs.push([vx, vy, vz]);
      if (vy < domeMinY) domeMinY = vy;
      if (vy > domeMaxY) domeMaxY = vy;
    }
    // Use visible sky dome vertical span (exclude deep below-horizon skirt if y > +400)
    const horizonY = Math.min(domeMaxY, Math.max(domeMinY + 500, 400));
    const spanY = Math.max(1, horizonY - domeMinY);

    const perTex = new Map();
    let fp = mo + 28 + nv * 8 + nn * 8;
    for (let fi = 0; fi < nf; fi++) {
      const fl = origObjPsx.readUInt16LE(fp), fsz = origObjPsx.readUInt16LE(fp + 2);
      if ((fl & 3) && fsz >= 28) {
        const ti = origObjPsx.readUInt32LE(fp + 16);
        const h = oHashes[ti] || 0;
        const isTri = (fl & 0x10) !== 0;
        const vc = isTri ? 3 : 4;
        const vIdxs = [origObjPsx[fp + 4], origObjPsx[fp + 5], origObjPsx[fp + 6], origObjPsx[fp + 7]];
        const uvs = [
          [origObjPsx[fp + 20], origObjPsx[fp + 21]],
          [origObjPsx[fp + 22], origObjPsx[fp + 23]],
          [origObjPsx[fp + 24], origObjPsx[fp + 25]],
          [origObjPsx[fp + 26], origObjPsx[fp + 27]],
        ];
        const key = oEmbTis.has(ti) ? `O:${ti}` : `H:${h}`;
        let acc = perTex.get(key);
        if (!acc) {
          acc = { isEmb: oEmbTis.has(ti), ti, hash: h, minY: 1e9, maxY: -1e9, sinSum: 0, cosSum: 0, nPts: 0, flipVotes: 0, normVotes: 0 };
          perTex.set(key, acc);
        }
        // Check vertical UV polarity on this face: compare V at highest vertex (lowest Y) vs lowest vertex (highest Y)
        let hiIdx = 0, loIdx = 0;
        for (let k = 0; k < vc; k++) {
          const p = vs[vIdxs[k]];
          if (!p) continue;
          if (p[1] < acc.minY) acc.minY = p[1];
          if (p[1] > acc.maxY) acc.maxY = p[1];
          const ang = Math.atan2(p[0], p[2]);
          acc.sinSum += Math.sin(ang); acc.cosSum += Math.cos(ang); acc.nPts++;
          if (p[1] < (vs[vIdxs[hiIdx]] ? vs[vIdxs[hiIdx]][1] : 1e9)) hiIdx = k;
          if (p[1] > (vs[vIdxs[loIdx]] ? vs[vIdxs[loIdx]][1] : -1e9)) loIdx = k;
        }
        if (uvs[hiIdx][1] > uvs[loIdx][1] + 2) acc.flipVotes++;
        else if (uvs[loIdx][1] > uvs[hiIdx][1] + 2) acc.normVotes++;
      }
      fp += fsz;
    }

    for (const acc of perTex.values()) {
      // NEVER treat a texture used by playable floor/ramp/wall world geometry as a Sky Dome texture!
      const gst = geoStats.get(acc.hash);
      if (!acc.isEmb && gst && (gst.floor + gst.ramp + gst.wall) > 0) continue;
      const v0 = clamp((acc.minY - domeMinY) / spanY, 0, 0.96);
      const v1 = clamp((acc.maxY - domeMinY) / spanY, v0 + 0.04, 1.0);
      const meanAng = Math.atan2(acc.sinSum, acc.cosSum);
      const uCenter = (((meanAng / (Math.PI * 2)) % 1) + 1) % 1;
      const uSpan = (perTex.size <= 4) ? (1.0 / Math.max(1, perTex.size)) : 0.16;
      const band = {
        v0, v1,
        u0: (((uCenter - uSpan * 0.5) % 1) + 1) % 1,
        uSpan,
        multiRing: perTex.size > 4,
        flipV: acc.flipVotes > acc.normVotes,
        hash: acc.hash,
      };
      if (acc.isEmb) {
        skyOSpecs.set(acc.ti, band);
      } else if (lHashToIdx.has(acc.hash)) {
        skyLSpecs.set(lHashToIdx.get(acc.hash), band);
      }
    }
  }

  return { skyMeshes, skyLSpecs, skyOSpecs };
}

/**
 * 100% Lossless 3-Stage PS1 Level Geometry RAM Optimizer (generalized from School II):
 *   Stage 1: Per-mesh vertex + normal dedup (strictly skipping pad!=0 special GTE vertices & TAG 0x06 meshes)
 *   Stage 2: 2D XZ Static-Sector Merging (CELL_XZ=2400, <=254 verts) ONLY on unique non-TRG static sectors
 *            sharing identical (obj36+24 regionVisMask, obj36+32 flags)
 *   Stage 3: Exact-duplicate mesh instancing + TAG 0x06 objOff remapping + 20x20 TAG 0x0A CWorldGrid rebuild
 *            + embedded texture offset relocation (deltaTail) for files like skb1.psx / skh51.psx!
 */
function optimizeLevelPsxLossless(origBuf, origTrgBuf = null, { pinnedOiList = [], cellXZ = 2400 } = {}) {
  const origMetaOff = origBuf.readUInt32LE(4);
  const origNumObjs = origBuf.readUInt32LE(8);
  const origHdrMeshTbl = 12 + origNumObjs * 36;
  const origNumMeshes = origBuf.readUInt32LE(origHdrMeshTbl);

  const allObjs = [];
  for (let i = 0; i < origNumObjs; i++) {
    allObjs.push(Buffer.from(origBuf.subarray(12 + i * 36, 12 + (i + 1) * 36)));
  }
  const origMeshOffs = [];
  for (let i = 0; i < origNumMeshes; i++) {
    origMeshOffs.push(origBuf.readUInt32LE(origHdrMeshTbl + 4 + i * 4));
  }
  const allMeshBufs = [];
  for (let i = 0; i < origNumMeshes; i++) {
    const s = origMeshOffs[i];
    const e = (i + 1 < origNumMeshes) ? origMeshOffs[i + 1] : origMetaOff;
    allMeshBufs.push(Buffer.from(origBuf.subarray(s, e)));
  }

  // Parse all metadata tags (preserving unknown tags & TAG 0x07 verbatim!)
  let mp = origMetaOff;
  const otherTags = [];
  let rgbsTagData = null, tag06Data = null;
  while (mp + 4 <= origBuf.length) {
    const tag = origBuf.readUInt32LE(mp); mp += 4;
    if (tag === 0xFFFFFFFF) break;
    const len = origBuf.readUInt32LE(mp); mp += 4;
    const data = Buffer.from(origBuf.subarray(mp, mp + len));
    if (tag === 0x73424752) rgbsTagData = data;
    else if (tag === 0x00000006) tag06Data = data;
    else if (tag === 0x0000000A) { /* rebuilt fresh below */ }
    else otherTags.push({ tag, data });
    mp += len;
  }

  const allMeshHashes = [];
  for (let i = 0; i < origNumMeshes; i++) {
    allMeshHashes.push(origBuf.readUInt32LE(mp + i * 4));
  }
  const oldTailStart = mp + origNumMeshes * 4;
  const texRefsTail = Buffer.from(origBuf.subarray(oldTailStart));

  const trgU32 = new Set();
  const visBoxes = [];
  if (origTrgBuf) {
    for (let o = 0; o + 4 <= origTrgBuf.length; o += 2) trgU32.add(origTrgBuf.readUInt32LE(o));
    // Extract ALL unique 0x008D SetRegionVis AABB culling boxes so spatial merging NEVER crosses a visibility portal!
    if (origTrgBuf.length >= 16) {
      const nn = origTrgBuf.readUInt32LE(8);
      const seenB = new Set();
      for (let ni = 0; ni < nn; ni++) {
        const s = origTrgBuf.readUInt32LE(12 + ni * 4);
        const e = (ni + 1 < nn) ? origTrgBuf.readUInt32LE(12 + (ni + 1) * 4) : origTrgBuf.length;
        const nb = origTrgBuf.subarray(s, e);
        for (let p = 2; p + 6 <= nb.length; p += 2) {
          if (nb.readUInt16LE(p) === 0x008D && (nb.readUInt16LE(p + 2) === 0 || nb.readUInt16LE(p + 2) === 1) && nb.readUInt16LE(p + 4) === 1) {
            let q = p + 6;
            if (((s + q) & 3) !== 0) q += 2;
            while (q + 24 <= nb.length && nb.readUInt16LE(q) !== 0x00FF) {
              const b = [
                nb.readInt32LE(q), nb.readInt32LE(q + 4), nb.readInt32LE(q + 8),
                nb.readInt32LE(q + 12), nb.readInt32LE(q + 16), nb.readInt32LE(q + 20),
              ];
              const k = b.join(',');
              if (!seenB.has(k)) { seenB.add(k); visBoxes.push(b); }
              q += 24;
            }
            if (q + 2 <= nb.length && nb.readUInt16LE(q) === 0x00FF) p = q;
          }
        }
      }
    }
  }
  const calcVisSig = (px, py, pz, x0, y0, z0, x1, y1, z1) => {
    if (visBoxes.length === 0) return '';
    let cSig = '', bSig = '';
    for (let i = 0; i < visBoxes.length; i++) {
      const b = visBoxes[i];
      if (px >= b[0] && px <= b[3] && py >= b[1] && py <= b[4] && pz >= b[2] && pz <= b[5]) cSig += i + ',';
      if (x1 >= b[0] - 16 && x0 <= b[3] + 16 && y1 >= b[1] - 16 && y0 <= b[4] + 16 && z1 >= b[2] - 16 && z0 <= b[5] + 16) bSig += i + ',';
    }
    return cSig + '|' + bSig;
  };
  const pinnedOi = new Set(pinnedOiList);

  // Parse & pin TAG 0x06 animated UV records
  const tag06Recs = [];
  if (tag06Data) {
    let o = 0;
    while (o + 16 <= tag06Data.length) {
      const objOff = tag06Data.readUInt32LE(o);
      const cnt = tag06Data.readUInt32LE(o + 12);
      if (objOff === 0 && cnt === 0) break;
      const origOi = Math.round((objOff - 12) / 36);
      if (12 + origOi * 36 !== objOff || origOi < 0 || origOi >= origNumObjs) {
        throw new Error(`optimizeLevelPsxLossless: TAG 0x06 invalid objOff=0x${objOff.toString(16)}`);
      }
      pinnedOi.add(origOi);
      tag06Recs.push({ recOff: o, origOi, cnt });
      o += 16 + cnt * 16;
    }
  }

  const hasSpecialVerts = (mb) => {
    const nv = mb.readUInt16LE(2);
    for (let i = 0; i < nv; i++) {
      if (mb.readUInt16LE(28 + i * 8 + 6) !== 0) return true;
    }
    return false;
  };

  // Stage 1: Per-mesh vertex + normal dedup
  const dedupMesh = (mb) => {
    if (mb.readUInt16LE(0) !== 8 || hasSpecialVerts(mb)) return mb;
    const nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
    const vOff = 28, nOff = vOff + nv * 8, fOff = nOff + nn * 8;
    const uniqV = [], vMap = new Map(), vRemap = new Uint8Array(nv);
    for (let i = 0; i < nv; i++) {
      const sl = mb.subarray(vOff + i * 8, vOff + (i + 1) * 8);
      const k = sl.toString('hex');
      if (!vMap.has(k)) { vMap.set(k, uniqV.length); uniqV.push(Buffer.from(sl)); }
      vRemap[i] = vMap.get(k);
    }
    const uniqN = [], nMap = new Map(), nRemap = new Uint16Array(nn);
    for (let i = 0; i < nn; i++) {
      const sl = mb.subarray(nOff + i * 8, nOff + (i + 1) * 8);
      const k = sl.toString('hex');
      if (!nMap.has(k)) { nMap.set(k, uniqN.length); uniqN.push(Buffer.from(sl)); }
      nRemap[i] = nMap.get(k);
    }
    if (uniqV.length === nv && uniqN.length === nn) return mb;
    const facesBuf = Buffer.from(mb.subarray(fOff));
    let fp = 0;
    for (let fi = 0; fi < nf; fi++) {
      const fl = facesBuf.readUInt16LE(fp), fsz = facesBuf.readUInt16LE(fp + 2);
      facesBuf[fp + 4] = vRemap[facesBuf[fp + 4]];
      facesBuf[fp + 5] = vRemap[facesBuf[fp + 5]];
      facesBuf[fp + 6] = vRemap[facesBuf[fp + 6]];
      if ((fl & 0x0010) === 0) facesBuf[fp + 7] = vRemap[facesBuf[fp + 7]];
      const oldNi = facesBuf.readUInt16LE(fp + 12);
      if (oldNi < nn) facesBuf.writeUInt16LE(nRemap[oldNi], fp + 12);
      fp += fsz;
    }
    const hdr = Buffer.from(mb.subarray(0, 28));
    hdr.writeUInt16LE(uniqV.length, 2);
    hdr.writeUInt16LE(uniqN.length, 4);
    return Buffer.concat([hdr, ...uniqV, ...uniqN, facesBuf]);
  };

  const hexFreq = new Map();
  const preMeshes = new Array(origNumObjs);
  const preHex = new Array(origNumObjs);
  for (let oi = 0; oi < origNumObjs; oi++) {
    const mi = allObjs[oi].readUInt16LE(22);
    const mb = !pinnedOi.has(oi) ? dedupMesh(allMeshBufs[mi]) : allMeshBufs[mi];
    const hx = mb.toString('hex');
    preMeshes[oi] = mb;
    preHex[oi] = hx;
    if (!pinnedOi.has(oi) && !trgU32.has(allMeshHashes[mi])) {
      hexFreq.set(hx, (hexFreq.get(hx) || 0) + 1);
    }
  }

  // Stage 2: 2D XZ Static-Sector Merging ONLY on unique static sectors with matching regionVisMask, 0x008D visibility & flags
  const buckets = new Map();
  const keepSingle = [];
  for (let oi = 0; oi < origNumObjs; oi++) {
    const o = allObjs[oi];
    const mi = o.readUInt16LE(22);
    const mb = preMeshes[oi];
    const h = allMeshHashes[mi];
    const fl0 = mb.readUInt16LE(0), nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
    const f0 = o.readUInt32LE(0);
    const ox = o.readInt32LE(4) >> 12, oy = o.readInt32LE(8) >> 12, oz = o.readInt32LE(12) >> 12;
    const f24 = o.readUInt32LE(24), f28 = o.readUInt32LE(28), f32 = o.readUInt32LE(32);
    const xm = mb.readInt16LE(12), xn = mb.readInt16LE(14), ym = mb.readInt16LE(16), yn = mb.readInt16LE(18), zm = mb.readInt16LE(20), zn = mb.readInt16LE(22);
    const spanXZ = Math.max(xm - xn, zm - zn);
    const visSig = calcVisSig(ox, oy, oz, ox + xn, oy + yn, oz + zn, ox + xm, oy + ym, oz + zm);
    const isDup = (hexFreq.get(preHex[oi]) || 0) > 1;
    let fPos = 28 + nv * 8 + nn * 8, facesOk = (nv > 0 && nf > 0);
    for (let fi = 0; fi < nf && facesOk; fi++) {
      if (fPos + 4 > mb.length) { facesOk = false; break; }
      const fsz = mb.readUInt16LE(fPos + 2);
      if (fsz < 12 || fPos + fsz > mb.length) { facesOk = false; break; }
      fPos += fsz;
    }
    if (fPos !== mb.length) facesOk = false;
    if (pinnedOi.has(oi) || trgU32.has(h) || f0 !== 0) {
      // STRICT PIN: TAG 0x06 animated objects, TRG-referenced meshes, and f0!=0 (0x2000 hidden/toggle) NEVER merge or alias!
      keepSingle.push({ origOi: oi, obj36: o, meshBuf: mb, meshHash: h, pinned: true });
    } else if (isDup) {
      keepSingle.push({ origOi: oi, obj36: o, meshBuf: mb, meshHash: h, pinned: false });
    } else if (!facesOk || fl0 !== 8 || hasSpecialVerts(mb) || nv > 210 || spanXZ > 2800) {
      keepSingle.push({ origOi: oi, obj36: o, meshBuf: mb, meshHash: h, pinned: true });
    } else {
      const key = `${f0}_${f24}_${f28}_${f32}_${visSig}_${Math.floor(ox / cellXZ)}_${Math.floor(oz / cellXZ)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ oi, obj36: o, meshBuf: mb, meshHash: h, ox, oy, oz, nv, nn, nf, visSig });
    }
  }

  const mergedRecords = [...keepSingle];
  let mergedGroupIdx = 0;
  const compileMergedGroup = (group) => {
    if (group.length === 1) {
      return { origOi: group[0].oi, obj36: group[0].obj36, meshBuf: group[0].meshBuf, meshHash: group[0].meshHash, pinned: false };
    }
    let wMinX = 1e9, wMaxX = -1e9, wMinY = 1e9, wMaxY = -1e9, wMinZ = 1e9, wMaxZ = -1e9;
    for (const it of group) {
      const mb = it.meshBuf;
      for (let vi = 0; vi < it.nv; vi++) {
        const wx = it.ox + mb.readInt16LE(28 + vi * 8);
        const wy = it.oy + mb.readInt16LE(28 + vi * 8 + 2);
        const wz = it.oz + mb.readInt16LE(28 + vi * 8 + 4);
        if (wx < wMinX) wMinX = wx; if (wx > wMaxX) wMaxX = wx;
        if (wy < wMinY) wMinY = wy; if (wy > wMaxY) wMaxY = wy;
        if (wz < wMinZ) wMinZ = wz; if (wz > wMaxZ) wMaxZ = wz;
      }
    }
    const cx = Math.round((wMinX + wMaxX) * 0.5);
    const cy = Math.round((wMinY + wMaxY) * 0.5);
    const cz = Math.round((wMinZ + wMaxZ) * 0.5);
    // CRITICAL 0x008D SetRegionVis invariant: merged object MUST preserve exact visibility-box membership!
    if (calcVisSig(cx, cy, cz, wMinX, wMinY, wMinZ, wMaxX, wMaxY, wMaxZ) !== group[0].visSig) {
      return null;
    }
    const uniqV = [], vMap = new Map();
    const uniqN = [], nMap = new Map();
    const faceChunks = [];
    let totalFaces = 0;
    for (const it of group) {
      const mb = it.meshBuf, nv = it.nv, nn = it.nn, nf = it.nf;
      const vRemap = new Uint8Array(nv);
      for (let vi = 0; vi < nv; vi++) {
        const vo = 28 + vi * 8;
        const lx = it.ox + mb.readInt16LE(vo) - cx;
        const ly = it.oy + mb.readInt16LE(vo + 2) - cy;
        const lz = it.oz + mb.readInt16LE(vo + 4) - cz;
        const vf = mb.readUInt16LE(vo + 6);
        if (lx < -32760 || lx > 32760 || ly < -32760 || ly > 32760 || lz < -32760 || lz > 32760) return null;
        const k = `${lx},${ly},${lz},${vf}`;
        if (!vMap.has(k)) {
          if (uniqV.length >= 254) return null;
          vMap.set(k, uniqV.length);
          const vb = Buffer.alloc(8);
          vb.writeInt16LE(lx, 0); vb.writeInt16LE(ly, 2); vb.writeInt16LE(lz, 4); vb.writeUInt16LE(vf, 6);
          uniqV.push(vb);
        }
        vRemap[vi] = vMap.get(k);
      }
      const nOff = 28 + nv * 8;
      const nRemap = new Uint16Array(nn);
      for (let ni = 0; ni < nn; ni++) {
        const sl = mb.subarray(nOff + ni * 8, nOff + (ni + 1) * 8);
        const k = sl.toString('hex');
        if (!nMap.has(k)) { nMap.set(k, uniqN.length); uniqN.push(Buffer.from(sl)); }
        nRemap[ni] = nMap.get(k);
      }
      const fBuf = Buffer.from(mb.subarray(nOff + nn * 8));
      let fp = 0;
      for (let fi = 0; fi < nf; fi++) {
        const fl = fBuf.readUInt16LE(fp), fsz = fBuf.readUInt16LE(fp + 2);
        fBuf[fp + 4] = vRemap[fBuf[fp + 4]];
        fBuf[fp + 5] = vRemap[fBuf[fp + 5]];
        fBuf[fp + 6] = vRemap[fBuf[fp + 6]];
        if ((fl & 0x0010) === 0) fBuf[fp + 7] = vRemap[fBuf[fp + 7]];
        const oldNi = fBuf.readUInt16LE(fp + 12);
        if (oldNi < nn) fBuf.writeUInt16LE(nRemap[oldNi], fp + 12);
        fp += fsz;
      }
      faceChunks.push(fBuf);
      totalFaces += nf;
    }
    const xmax = wMaxX - cx, xmin = wMinX - cx, ymax = wMaxY - cy, ymin = wMinY - cy, zmax = wMaxZ - cz, zmin = wMinZ - cz;
    let maxR = 0;
    for (const vb of uniqV) maxR = Math.max(maxR, Math.ceil(Math.hypot(vb.readInt16LE(0), vb.readInt16LE(2), vb.readInt16LE(4))));
    const bboxCornerR = Math.ceil(Math.hypot(Math.max(Math.abs(xmin), Math.abs(xmax)), Math.max(Math.abs(ymin), Math.abs(ymax)), Math.max(Math.abs(zmin), Math.abs(zmax))));
    const finalR = Math.max(maxR, bboxCornerR) + 64;
    const hdr = Buffer.alloc(28);
    hdr.writeUInt16LE(0x0008, 0);
    hdr.writeUInt16LE(uniqV.length, 2);
    hdr.writeUInt16LE(uniqN.length, 4);
    hdr.writeUInt16LE(totalFaces, 6);
    hdr.writeUInt32LE((finalR << 12) >>> 0, 8);
    hdr.writeInt16LE(xmax, 12); hdr.writeInt16LE(xmin, 14);
    hdr.writeInt16LE(ymax, 16); hdr.writeInt16LE(ymin, 18);
    hdr.writeInt16LE(zmax, 20); hdr.writeInt16LE(zmin, 22);
    hdr.writeUInt32LE(0xFFFF7FFF, 24); // CRITICAL: maxDist=+32767, no-LOD (-1)! Writing 0 causes distance=0 culling!
    const obj36 = Buffer.from(group[0].obj36);
    obj36.writeInt32LE((cx << 12) | 0, 4);
    obj36.writeInt32LE((cy << 12) | 0, 8);
    obj36.writeInt32LE((cz << 12) | 0, 12);
    return {
      origOi: -1,
      obj36,
      meshBuf: Buffer.concat([hdr, ...uniqV, ...uniqN, ...faceChunks]),
      meshHash: nsHash(`c3opt_grp_${mergedGroupIdx++}`),
      pinned: false,
    };
  };

  for (const list of buckets.values()) {
    list.sort((a, b) => (a.ox - b.ox) || (a.oz - b.oz));
    let cur = [], curV = 0;
    for (const it of list) {
      if (cur.length > 0 && curV + it.nv > 235) {
        const res = compileMergedGroup(cur);
        if (res) mergedRecords.push(res);
        else for (const x of cur) mergedRecords.push({ origOi: x.oi, obj36: x.obj36, meshBuf: x.meshBuf, meshHash: x.meshHash, pinned: false });
        cur = []; curV = 0;
      }
      cur.push(it); curV += it.nv;
    }
    if (cur.length > 0) {
      const res = compileMergedGroup(cur);
      if (res) mergedRecords.push(res);
      else for (const x of cur) mergedRecords.push({ origOi: x.oi, obj36: x.obj36, meshBuf: x.meshBuf, meshHash: x.meshHash, pinned: false });
    }
  }

  // Stage 3: Exact-duplicate mesh instancing + TAG 0x06 objOff remapping
  const finalObjs = [];
  const finalMeshBufs = [];
  const finalMeshHashes = [];
  const finalObjBounds = [];
  const meshContentMap = new Map();
  const origOiToNewOi = new Map();

  for (const rec of mergedRecords) {
    const o36 = Buffer.from(rec.obj36);
    // Normalize meshHdr+24 LOD field to 0xFFFF7FFF so compacted mesh tables NEVER hold stale LOD target indices!
    const mb = Buffer.from(rec.meshBuf);
    if (mb.length >= 28 && mb.readUInt32LE(24) !== 0xFFFF7FFF) {
      mb.writeUInt32LE(0xFFFF7FFF, 24);
    }
    let newMi;
    if (!rec.pinned) {
      const hx = mb.toString('hex');
      if (meshContentMap.has(hx)) {
        newMi = meshContentMap.get(hx);
      } else {
        newMi = finalMeshBufs.length;
        finalMeshBufs.push(mb);
        finalMeshHashes.push(rec.meshHash >>> 0);
        meshContentMap.set(hx, newMi);
      }
    } else {
      newMi = finalMeshBufs.length;
      finalMeshBufs.push(mb);
      finalMeshHashes.push(rec.meshHash >>> 0);
    }
    o36.writeUInt16LE(newMi, 22);
    const newOi = finalObjs.length;
    if (rec.origOi >= 0) origOiToNewOi.set(rec.origOi, newOi);
    finalObjs.push(o36);
    const ox = o36.readInt32LE(4) >> 12;
    const oz = o36.readInt32LE(12) >> 12;
    finalObjBounds.push({
      minX: ox + mb.readInt16LE(14), maxX: ox + mb.readInt16LE(12),
      minZ: oz + mb.readInt16LE(22), maxZ: oz + mb.readInt16LE(20),
    });
  }

  if (tag06Data && tag06Recs.length > 0) {
    for (const r of tag06Recs) {
      const newOi = origOiToNewOi.get(r.origOi);
      if (newOi === undefined) throw new Error(`optimizeLevelPsxLossless: TAG 0x06 origOi=${r.origOi} lost!`);
      const newMi = finalObjs[newOi].readUInt16LE(22);
      const nf = finalMeshBufs[newMi].readUInt16LE(6);
      if (nf !== r.cnt) throw new Error(`optimizeLevelPsxLossless: TAG 0x06 faceCount mismatch ${nf} != ${r.cnt}!`);
      tag06Data.writeUInt32LE((12 + newOi * 36) >>> 0, r.recOff);
    }
  }

  // Rebuild square 20x20 TAG 0x0A CWorldGrid
  let gMinX = 1e9, gMaxX = -1e9, gMinZ = 1e9, gMaxZ = -1e9;
  for (const b of finalObjBounds) {
    if (b.minX < gMinX) gMinX = b.minX; if (b.maxX > gMaxX) gMaxX = b.maxX;
    if (b.minZ < gMinZ) gMinZ = b.minZ; if (b.maxZ > gMaxZ) gMaxZ = b.maxZ;
  }
  const pad = 512;
  gMinX = Math.floor(gMinX - pad); gMaxX = Math.ceil(gMaxX + pad);
  gMinZ = Math.floor(gMinZ - pad); gMaxZ = Math.ceil(gMaxZ + pad);
  const span = Math.max(gMaxX - gMinX, gMaxZ - gMinZ, 1024);
  gMaxX = gMinX + span; gMaxZ = gMinZ + span;

  const NX = 20, NZ = 20;
  const cells = Array.from({ length: NX * NZ }, () => []);
  const cellW = span / NX, margin = 128;
  for (let oi = 0; oi < finalObjBounds.length; oi++) {
    const b = finalObjBounds[oi];
    const ix0 = clamp(Math.floor((b.minX - margin - gMinX) / cellW), 0, NX - 1);
    const ix1 = clamp(Math.floor((b.maxX + margin - gMinX) / cellW), 0, NX - 1);
    const iz0 = clamp(Math.floor((b.minZ - margin - gMinZ) / cellW), 0, NZ - 1);
    const iz1 = clamp(Math.floor((b.maxZ + margin - gMinZ) / cellW), 0, NZ - 1);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) cells[iz * NX + ix].push(oi);
    }
  }
  let gridU32 = 5;
  for (const lst of cells) gridU32 += 4 + lst.length;
  const tag0AData = Buffer.alloc(gridU32 * 4);
  tag0AData.writeInt32LE(gMinX << 12, 0); tag0AData.writeInt32LE(gMinZ << 12, 4);
  tag0AData.writeInt32LE(gMaxX << 12, 8); tag0AData.writeInt32LE(gMaxZ << 12, 12);
  tag0AData.writeUInt16LE(NX, 16); tag0AData.writeUInt16LE(NZ, 18);
  let gp = 20;
  for (const lst of cells) {
    tag0AData.writeUInt32LE(0, gp); gp += 4;
    tag0AData.writeUInt32LE(0, gp); gp += 4;
    tag0AData.writeUInt32LE(lst.length, gp); gp += 4;
    for (const oi of lst) { tag0AData.writeUInt32LE(oi, gp); gp += 4; }
    tag0AData.writeUInt32LE(0, gp); gp += 4;
  }

  const totalObjs = finalObjs.length, totalMeshes = finalMeshBufs.length;
  const headerSize = 12 + totalObjs * 36 + 4 + totalMeshes * 4;
  const meshOffs = [];
  let curOff = headerSize;
  for (const mb of finalMeshBufs) { meshOffs.push(curOff); curOff += mb.length; }
  const newMetaOff = curOff;

  const metaParts = [];
  const pushTag = (tagId, data) => {
    const h = Buffer.alloc(8); h.writeUInt32LE(tagId >>> 0, 0); h.writeUInt32LE(data.length, 4);
    metaParts.push(h, data);
  };
  if (rgbsTagData) pushTag(0x73424752, rgbsTagData);
  pushTag(0x0000000A, tag0AData);
  if (tag06Data) pushTag(0x00000006, tag06Data);
  for (const ot of otherTags) pushTag(ot.tag, ot.data);
  const endTag = Buffer.alloc(4); endTag.writeUInt32LE(0xFFFFFFFF, 0);
  metaParts.push(endTag);

  const hashesBuf = Buffer.alloc(totalMeshes * 4);
  for (let i = 0; i < totalMeshes; i++) hashesBuf.writeUInt32LE(finalMeshHashes[i] >>> 0, i * 4);

  const headerBuf = Buffer.alloc(headerSize);
  headerBuf.writeUInt32LE(0x00020004, 0);
  headerBuf.writeUInt32LE(newMetaOff, 4);
  headerBuf.writeUInt32LE(totalObjs, 8);
  const rgbPayloadOff = rgbsTagData ? ((newMetaOff + 8) >>> 0) : 0;
  for (let i = 0; i < totalObjs; i++) {
    if (rgbsTagData && finalObjs[i].readUInt32LE(32) !== 0) {
      finalObjs[i].writeUInt32LE(rgbPayloadOff, 32);
    }
    finalObjs[i].copy(headerBuf, 12 + i * 36);
  }
  headerBuf.writeUInt32LE(totalMeshes, 12 + totalObjs * 36);
  for (let i = 0; i < totalMeshes; i++) headerBuf.writeUInt32LE(meshOffs[i], 12 + totalObjs * 36 + 4 + i * 4);

  const prefixBuf = Buffer.concat([headerBuf, ...finalMeshBufs, ...metaParts, hashesBuf]);
  const deltaTail = prefixBuf.length - oldTailStart;
  if (deltaTail !== 0 && texRefsTail.length >= 16) {
    // Relocate embedded texture table offsets inside tail by exact deltaTail (critical for skb1/skh51.psx!)
    let tp = 0;
    const ntRefs = texRefsTail.readUInt32LE(tp); tp += 4 + ntRefs * 4;
    if (tp + 4 <= texRefsTail.length) {
      const p4 = texRefsTail.readUInt32LE(tp); tp += 4 + p4 * 36;
      if (tp + 4 <= texRefsTail.length) {
        const p8 = texRefsTail.readUInt32LE(tp); tp += 4 + p8 * 516;
        if (tp + 4 <= texRefsTail.length) {
          const nTex = texRefsTail.readUInt32LE(tp); tp += 4;
          for (let i = 0; i < nTex && tp + 4 <= texRefsTail.length; i++) {
            const oldOff = texRefsTail.readUInt32LE(tp);
            texRefsTail.writeUInt32LE((oldOff + deltaTail) >>> 0, tp);
            tp += 4;
          }
        }
      }
    }
  }

  const outBuf = Buffer.concat([prefixBuf, texRefsTail]);
  return {
    buf: outBuf,
    origBytes: origBuf.length,
    newBytes: outBuf.length,
    savedBytes: origBuf.length - outBuf.length,
    origObjs: origNumObjs,
    newObjs: totalObjs,
    origMeshes: origNumMeshes,
    newMeshes: totalMeshes,
  };
}

function classifyGeoTextures(geoPsxBuf) {
  // Maps texture hash -> { floor: count, ramp: count, wall: count }
  const info = psxLib.parsePsxStructure(geoPsxBuf);
  let mp = info.ptrMeta;
  while (mp + 4 <= geoPsxBuf.length) {
    const t = geoPsxBuf.readUInt32LE(mp); mp += 4;
    if (t === 0xFFFFFFFF) break;
    mp += 4 + geoPsxBuf.readUInt32LE(mp);
  }
  mp += info.numMeshes * 4;
  const numTexRefs = (mp + 4 <= geoPsxBuf.length) ? geoPsxBuf.readUInt32LE(mp) : 0;
  mp += 4;
  const texHashes = [];
  for (let i = 0; i < numTexRefs && mp + 4 <= geoPsxBuf.length; i++) {
    texHashes.push(geoPsxBuf.readUInt32LE(mp)); mp += 4;
  }

  const statsByHash = new Map();
  for (let mi = 0; mi < info.numMeshes; mi++) {
    const p = info.meshOffs[mi];
    const vc = geoPsxBuf.readUInt16LE(p + 2);
    const nc = geoPsxBuf.readUInt16LE(p + 4);
    const fc = geoPsxBuf.readUInt16LE(p + 6);
    const nOff = p + 28 + vc * 8;
    let fp = nOff + nc * 8;
    for (let fi = 0; fi < fc; fi++) {
      const fl = geoPsxBuf.readUInt16LE(fp);
      const flen = geoPsxBuf.readUInt16LE(fp + 2);
      if ((fl & 3) && flen >= 20) {
        const ni = geoPsxBuf.readUInt16LE(fp + 12);
        const ti = geoPsxBuf.readUInt32LE(fp + 16);
        if (ti < texHashes.length && ni < nc) {
          const ny = Math.abs(geoPsxBuf.readInt16LE(nOff + ni * 8 + 2)) / 4096;
          const h = texHashes[ti];
          let st = statsByHash.get(h);
          if (!st) { st = { floor: 0, ramp: 0, wall: 0 }; statsByHash.set(h, st); }
          if (ny > 0.78) st.floor++;
          else if (ny > 0.25) st.ramp++;
          else st.wall++;
        }
      }
      fp += flen;
    }
  }
  return statsByHash;
}

function gradeRgbWithTheme(r, g, b, roleGrade) {
  const { tint = [1, 1, 1], sat = 1.0, bias = [0, 0, 0], targetTint = null, blend = 0.0 } = roleGrade;
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  let nr = (l + (r - l) * sat) * tint[0] + bias[0];
  let ng = (l + (g - l) * sat) * tint[1] + bias[1];
  let nb = (l + (b - l) * sat) * tint[2] + bias[2];
  if (targetTint && blend > 0) {
    const ln = clamp(l / 205, 0.22, 1.18);
    nr = lerp(nr, targetTint[0] * ln, blend);
    ng = lerp(ng, targetTint[1] * ln, blend);
    nb = lerp(nb, targetTint[2] * ln, blend);
  }
  return [clamp(Math.round(nr), 12, 248), clamp(Math.round(ng), 12, 248), clamp(Math.round(nb), 12, 248)];
}

function reskinLevelPsx(origLPsx, origGeoPsx, theme, { skyLSpecs = null, worldId = null } = {}) {
  // AAA Crash Bandicoot 3 In-Place World & Floor Reskinner for sk*_l.psx / sk*_l2.psx / embedded .psx!
  //   - Exact same file size, texture dimensions, bit depths, and palette layout -> ZERO VRAM bloat!
  //   - True pixel-level cutout detection (never falsely skips solid floors due to unused 0x0000 CLUT slots!)
  //   - Full shared-palette (pm.refs > 1) support via joint perceptual palette quantization!
  //     -> Transforms ALL 28 Toad Village Sky panels, ALL 32 Colosseum Sky panels, AND Toad Village's
  //        740 main courtyard floor faces (L[4,12,1,3]) + Future Frenzy's main street with ZERO extra CLUTs!
  //   - 100% U+V 2D-seamless AAA Crash 3 floor materials faithful to each Crash 3 stage + authentic micro-grain!
  //   - STRICT ZERO opaque 0x0000 guarantee across every 4bpp and 8bpp palette entry!
  const buf = Buffer.from(origLPsx);
  const info = psxLib.parsePsxStructure(buf);
  let mp = info.ptrMeta;
  while (mp + 4 <= buf.length) {
    const t = buf.readUInt32LE(mp); mp += 4;
    if (t === 0xFFFFFFFF) break;
    mp += 4 + buf.readUInt32LE(mp);
  }
  mp += info.numMeshes * 4;
  const numTexRefs = buf.readUInt32LE(mp); mp += 4;
  const texHashes = Array.from({ length: numTexRefs }, (_, i) => buf.readUInt32LE(mp + i * 4));
  mp += numTexRefs * 4;

  const numPal16 = buf.readUInt32LE(mp); mp += 4;
  const pal16Map = new Map();
  for (let i = 0; i < numPal16; i++) {
    const pid = buf.readUInt32LE(mp);
    pal16Map.set(pid, { off: mp + 4, palSize: 16, refs: 0, members: [], hasRealCutout: false });
    mp += 36;
  }
  const numPal256 = buf.readUInt32LE(mp); mp += 4;
  const pal256Map = new Map();
  for (let i = 0; i < numPal256; i++) {
    const pid = buf.readUInt32LE(mp);
    pal256Map.set(pid, { off: mp + 4, palSize: 256, refs: 0, members: [], hasRealCutout: false });
    mp += 516;
  }
  const numTex = buf.readUInt32LE(mp); mp += 4;
  const texOffs = Array.from({ length: numTex }, (_, i) => buf.readUInt32LE(mp + i * 4));

  const geoStats = classifyGeoTextures(origGeoPsx);
  const swatches = loadCrash3TpagSwatches(theme.tpagPrefixes, 8);
  const microGrain = floorMats.buildCleanMicroGrain(swatches);
  const resolvedWorldId = worldId ?? theme.worldId ?? 22;
  const fallbackSkySet = new Set(theme.skyLIndices || []);

  // Pass 1: Decode original texture stats + TRUE pixel-level cutout detection (fixes unused-CLUT false positives!)
  const texMeta = [];
  for (let i = 0; i < numTex; i++) {
    const to = texOffs[i];
    const palSize = buf.readUInt32LE(to + 4);
    const palId = buf.readUInt32LE(to + 8);
    const ti = buf.readUInt32LE(to + 12);
    const w = buf.readUInt16LE(to + 16);
    const h = buf.readUInt16LE(to + 18);
    const pm = (palSize === 256) ? pal256Map.get(palId) : pal16Map.get(palId);
    const stride = (palSize === 256) ? ((w + 3) & ~3) : ((Math.ceil(w / 2) + 3) & ~3);

    let hasRealCutout = false;
    let rS = 0, gS = 0, bS = 0, opCnt = 0;
    const origRgb = Buffer.alloc(w * h * 4);
    if (pm) {
      for (let y = 0; y < h; y++) {
        const rowOff = to + 20 + y * stride;
        for (let x = 0; x < w; x++) {
          let ci;
          if (palSize === 256) ci = buf[rowOff + x];
          else {
            const b = buf[rowOff + (x >> 1)];
            ci = (x & 1) ? ((b >> 4) & 0xF) : (b & 0xF);
          }
          const v = buf.readUInt16LE(pm.off + ci * 2);
          const di = (y * w + x) * 4;
          if (v === 0x7C1F || v === 0x0000) {
            hasRealCutout = true;
            origRgb[di + 3] = 0;
          } else {
            const [r, g, bl] = bgr555ToRgb(v);
            origRgb[di] = r; origRgb[di + 1] = g; origRgb[di + 2] = bl; origRgb[di + 3] = 255;
            rS += r; gS += g; bS += bl; opCnt++;
          }
        }
      }
      pm.refs++;
      if (hasRealCutout) pm.hasRealCutout = true;
    }

    const hash = texHashes[ti] || 0;
    const st = geoStats.get(hash) || { floor: 0, ramp: 0, wall: 0 };
    const totalUse = st.floor + st.ramp + st.wall;
    // Detect Sky Dome texture strictly WITHOUT colliding with playable world geometry!
    const skyBand = skyLSpecs ? (skyLSpecs.get(i) || null) : null;
    const isSky = skyLSpecs
      ? (skyBand !== null)
      : (totalUse === 0 && (fallbackSkySet.has(i) || fallbackSkySet.has(ti)));

    let role = 'wall';
    if (isSky) role = 'sky';
    else if (st.floor >= st.wall && st.floor >= st.ramp && st.floor > 0) role = 'floor';
    else if (st.ramp >= st.wall && st.ramp > 0) role = 'ramp';

    const avgR = opCnt > 0 ? rS / opCnt : 128;
    const avgG = opCnt > 0 ? gS / opCnt : 128;
    const avgB = opCnt > 0 ? bS / opCnt : 128;
    const isGreenish = (avgG > avgR + 12) && (avgG > avgB + 12) && avgG > 55;

    const tm = {
      i, to, palSize, palId, ti, w, h, stride, pm,
      hasRealCutout, hash, st, totalUse, isSky, skyBand, role,
      avgRgb: [avgR, avgG, avgB], isGreenish, origRgb, subRole: null,
    };
    if (pm) pm.members.push(tm);
    texMeta.push(tm);
  }

  // Pass 2: Rank opaque floor textures by face coverage so primary/secondary/grass/accent hierarchy is rock-solid!
  const floorList = texMeta
    .filter(tm => tm.role === 'floor' && !tm.hasRealCutout && tm.w >= 16 && tm.h >= 16)
    .sort((a, b) => b.st.floor - a.st.floor);
  let primAssigned = 0;
  for (const tm of floorList) {
    if (tm.isGreenish) {
      tm.subRole = 'floor_grass';
    } else if (primAssigned < Math.max(2, Math.ceil(floorList.length * 0.42))) {
      tm.subRole = 'floor_primary';
      primAssigned++;
    } else if ((tm.i % 3) === 0) {
      tm.subRole = 'floor_accent';
    } else {
      tm.subRole = 'floor_secondary';
    }
  }
  for (const tm of texMeta) {
    if (tm.subRole) continue;
    if (tm.role === 'ramp') tm.subRole = (tm.i % 4 === 0 && floorMats.WORLD_MATERIAL_PROFILES[resolvedWorldId]?.ramp_secondary) ? 'ramp_secondary' : 'ramp_primary';
    else if (tm.role === 'wall') tm.subRole = 'wall_primary';
    else if (tm.role === 'floor') tm.subRole = 'floor_primary';
  }

  // Helper: build desired RGBA for a single opaque texture
  const renderTexRgba = (tm) => {
    if (tm.isSky) {
      return makePanoramicSkySliceRgba(tm.w, tm.h, theme.skyStops, theme.skyOpts || {}, tm.skyBand);
    }
    if (tm.role === 'floor') {
      // 100% pure AAA 2D-seamless Crash 3 floor material (ZERO muddy THPS2 asphalt double-exposure!)
      return floorMats.synthesizeCrash3Material(resolvedWorldId, tm.subRole || 'floor_primary', tm.w, tm.h, tm.i + 1, microGrain);
    }
    if (tm.role === 'ramp') {
      // 85% AAA Crash 3 ramp material + 15% subtle original structural value cue so copings/lip lines stay ultra-readable!
      const mat = floorMats.synthesizeCrash3Material(resolvedWorldId, tm.subRole || 'ramp_primary', tm.w, tm.h, tm.i + 1, microGrain);
      const out = Buffer.alloc(tm.w * tm.h * 4);
      for (let p = 0; p < tm.w * tm.h * 4; p += 4) {
        const ol = (0.299 * tm.origRgb[p] + 0.587 * tm.origRgb[p + 1] + 0.114 * tm.origRgb[p + 2]) / 128;
        const cue = clamp(lerp(1.0, ol, 0.18), 0.78, 1.20);
        out[p + 0] = clamp(Math.round(mat[p + 0] * cue), 14, 246);
        out[p + 1] = clamp(Math.round(mat[p + 1] * cue), 14, 246);
        out[p + 2] = clamp(Math.round(mat[p + 2] * cue), 14, 246);
        out[p + 3] = 255;
      }
      return out;
    }
    // Walls: 70% AAA Crash 3 masonry + 30% original architectural detail (windows/arches/doors stay crisp!)
    const mat = floorMats.synthesizeCrash3Material(resolvedWorldId, 'wall_primary', tm.w, tm.h, tm.i + 1, microGrain);
    const out = Buffer.alloc(tm.w * tm.h * 4);
    for (let p = 0; p < tm.w * tm.h * 4; p += 4) {
      const [gr, gg, gb] = gradeRgbWithTheme(tm.origRgb[p], tm.origRgb[p + 1], tm.origRgb[p + 2], theme.wallGrade);
      out[p + 0] = clamp(Math.round(lerp(gr, mat[p + 0], 0.68)), 14, 246);
      out[p + 1] = clamp(Math.round(lerp(gg, mat[p + 1], 0.68)), 14, 246);
      out[p + 2] = clamp(Math.round(lerp(gb, mat[p + 2], 0.68)), 14, 246);
      out[p + 3] = 255;
    }
    return out;
  };

  // Pass 3: Process every palette group (BOTH exclusive pm.refs===1 AND shared pm.refs>1 -> 0 extra VRAM CLUTs!)
  const allPals = [...pal16Map.values(), ...pal256Map.values()];
  let replacedSky = 0, replacedFloor = 0, replacedTpag = 0, gradedOnly = 0;

  for (const pm of allPals) {
    if (pm.members.length === 0) continue;
    const allSky = pm.members.every(m => m.isSky);
    const anyCutout = pm.hasRealCutout;
    const anyEligibleGeo = pm.members.some(m => !m.isSky && m.totalUse >= 1 && m.w >= 16 && m.h >= 16);
    const allEligibleOpaque = !anyCutout && pm.members.every(m => m.w >= 16 && m.h >= 16);

    if (allSky) {
      // Jointly quantize ALL Sky Dome panels sharing this palette (handles 1-ref, multi-ref rings, AND skhvn black-space 0x0000 sky!)
      const items = pm.members.map(m => ({ w: m.w, h: m.h, rgba: renderTexRgba(m) }));
      const qt = makeJointIndexedTex(items, pm.palSize, false, true);
      qt.palBytes.copy(buf, pm.off);
      for (let k = 0; k < pm.members.length; k++) {
        qt.pxList[k].copy(buf, pm.members[k].to + 20);
        replacedSky++;
      }
      continue;
    }

    if (allEligibleOpaque && anyEligibleGeo) {
      // Check if group has mixed Sky + World (rare safety guard): keep Sky slices consistent too!
      const items = pm.members.map(m => ({ w: m.w, h: m.h, rgba: renderTexRgba(m) }));
      const qt = makeJointIndexedTex(items, pm.palSize, false, true);
      qt.palBytes.copy(buf, pm.off);
      for (let k = 0; k < pm.members.length; k++) {
        const m = pm.members[k];
        qt.pxList[k].copy(buf, m.to + 20);
        if (m.isSky) replacedSky++;
        else if (m.role === 'floor') { replacedFloor++; replacedTpag++; }
        else replacedTpag++;
      }
      continue;
    }

    // Cutout / decal / tiny UI-strip palette group: preserve 100% of pixel-used 0x7C1F/0x0000 cutouts,
    // harmoniously color-grade all opaque entries, and purge any unused 0x0000 slots!
    const usedCutoutSlots = new Set();
    for (const m of pm.members) {
      for (let y = 0; y < m.h; y++) {
        const rowOff = m.to + 20 + y * m.stride;
        for (let x = 0; x < m.w; x++) {
          const ci = (m.palSize === 256) ? buf[rowOff + x] : ((x & 1) ? ((buf[rowOff + (x >> 1)] >> 4) & 0xF) : (buf[rowOff + (x >> 1)] & 0xF));
          const v = buf.readUInt16LE(pm.off + ci * 2);
          if (v === 0x7C1F || v === 0x0000) usedCutoutSlots.add(ci);
        }
      }
    }
    const domRole = pm.members.some(m => m.role === 'floor') ? 'floor' : (pm.members.some(m => m.role === 'ramp') ? 'ramp' : 'wall');
    const g = (domRole === 'floor') ? theme.floorGrade : (domRole === 'ramp') ? theme.rampGrade : theme.wallGrade;
    const nCols = pm.palSize;
    for (let c = 0; c < nCols; c++) {
      const v = buf.readUInt16LE(pm.off + c * 2);
      if (usedCutoutSlots.has(c)) continue; // keep genuine pixel-referenced transparency intact!
      if (v === 0x7C1F) continue;
      if (v === 0x0000) {
        buf.writeUInt16LE(0x0421, pm.off + c * 2); // purge unused 0x0000 slot!
        continue;
      }
      const [r, gr, bl] = bgr555ToRgb(v);
      const [nr, ng, nb] = gradeRgbWithTheme(r, gr, bl, g);
      buf.writeUInt16LE(rgbToPs1Bgr555Opaque(nr, ng, nb), pm.off + c * 2);
    }
    gradedOnly += pm.members.length;
  }

  return { buf, replacedSky, replacedFloor, replacedTpag, gradedOnly, totalTex: numTex };
}

/**
 * Surgical In-Place AAA Crash 3 Floor Polish for bespoke worlds (ID 20 Tomb Time & ID 21 Flaming Passion):
 * Upgrades ONLY opaque skateable floor palettes (while preserving 100% of bespoke hero textures, skies,
 * carpets, mosaics, statues, false wall, cutouts, exact byte length, and exact palette layout)!
 */
function polishSpecialFloorsInPlace(origLPsx, origGeoPsx, worldId, { skipLIndices = [], tpagPrefixes = [] } = {}) {
  const buf = Buffer.from(origLPsx);
  const info = psxLib.parsePsxStructure(buf);
  let mp = info.ptrMeta;
  while (mp + 4 <= buf.length) {
    const t = buf.readUInt32LE(mp); mp += 4;
    if (t === 0xFFFFFFFF) break;
    mp += 4 + buf.readUInt32LE(mp);
  }
  mp += info.numMeshes * 4;
  const numTexRefs = buf.readUInt32LE(mp); mp += 4;
  const texHashes = Array.from({ length: numTexRefs }, (_, i) => buf.readUInt32LE(mp + i * 4));
  mp += numTexRefs * 4;

  const numPal16 = buf.readUInt32LE(mp); mp += 4;
  const pal16Map = new Map();
  for (let i = 0; i < numPal16; i++) {
    const pid = buf.readUInt32LE(mp);
    pal16Map.set(pid, { off: mp + 4, palSize: 16, members: [], hasRealCutout: false });
    mp += 36;
  }
  const numPal256 = buf.readUInt32LE(mp); mp += 4;
  const pal256Map = new Map();
  for (let i = 0; i < numPal256; i++) {
    const pid = buf.readUInt32LE(mp);
    pal256Map.set(pid, { off: mp + 4, palSize: 256, members: [], hasRealCutout: false });
    mp += 516;
  }
  const numTex = buf.readUInt32LE(mp); mp += 4;
  const texOffs = Array.from({ length: numTex }, (_, i) => buf.readUInt32LE(mp + i * 4));

  const geoStats = classifyGeoTextures(origGeoPsx);
  const swatches = tpagPrefixes.length ? loadCrash3TpagSwatches(tpagPrefixes, 6) : [];
  const microGrain = floorMats.buildCleanMicroGrain(swatches);
  const skipSet = new Set(skipLIndices);

  const floorCandidates = [];
  for (let i = 0; i < numTex; i++) {
    const to = texOffs[i];
    const palSize = buf.readUInt32LE(to + 4);
    const palId = buf.readUInt32LE(to + 8);
    const ti = buf.readUInt32LE(to + 12);
    const w = buf.readUInt16LE(to + 16), h = buf.readUInt16LE(to + 18);
    const pm = (palSize === 256) ? pal256Map.get(palId) : pal16Map.get(palId);
    if (!pm) continue;
    const stride = (palSize === 256) ? ((w + 3) & ~3) : ((Math.ceil(w / 2) + 3) & ~3);
    let hasRealCutout = false, rS = 0, gS = 0, bS = 0, op = 0;
    for (let y = 0; y < h; y++) {
      const rowOff = to + 20 + y * stride;
      for (let x = 0; x < w; x++) {
        const ci = (palSize === 256) ? buf[rowOff + x] : ((x & 1) ? ((buf[rowOff + (x >> 1)] >> 4) & 0xF) : (buf[rowOff + (x >> 1)] & 0xF));
        const v = buf.readUInt16LE(pm.off + ci * 2);
        if (v === 0x7C1F || v === 0x0000) hasRealCutout = true;
        else { const [r, g, b] = bgr555ToRgb(v); rS += r; gS += g; bS += b; op++; }
      }
    }
    if (hasRealCutout) pm.hasRealCutout = true;
    const hash = texHashes[ti] || 0;
    const st = geoStats.get(hash) || { floor: 0, ramp: 0, wall: 0 };
    const isFloor = (st.floor >= st.wall && st.floor >= st.ramp && st.floor >= 8);
    const isGreenish = op > 0 && (gS / op > rS / op + 12) && (gS / op > bS / op + 12) && (gS / op > 55);
    const tm = { i, to, palSize, w, h, pm, st, isFloor, isGreenish, skipped: skipSet.has(i) };
    pm.members.push(tm);
    if (isFloor && !hasRealCutout && !tm.skipped && w >= 16 && h >= 16) floorCandidates.push(tm);
  }
  floorCandidates.sort((a, b) => b.st.floor - a.st.floor);
  let primCnt = 0;
  for (const tm of floorCandidates) {
    if (tm.isGreenish) tm.subRole = 'floor_grass';
    else if (primCnt < Math.max(2, Math.ceil(floorCandidates.length * 0.48))) { tm.subRole = 'floor_primary'; primCnt++; }
    else if (tm.i % 4 === 0) tm.subRole = 'floor_accent';
    else tm.subRole = 'floor_secondary';
  }

  let polished = 0;
  for (const pm of [...pal16Map.values(), ...pal256Map.values()]) {
    if (pm.members.length === 0 || pm.hasRealCutout) continue;
    // Only replace palette group if EVERY member is a non-skipped floor (or majority floor with no skipped hero texture!)
    if (pm.members.some(m => m.skipped || m.w < 16 || m.h < 16)) continue;
    if (!pm.members.every(m => m.isFloor)) continue;
    const items = pm.members.map(m => ({
      w: m.w, h: m.h,
      rgba: floorMats.synthesizeCrash3Material(worldId, m.subRole || 'floor_primary', m.w, m.h, m.i + 1, microGrain),
    }));
    const qt = makeJointIndexedTex(items, pm.palSize, false, true);
    qt.palBytes.copy(buf, pm.off);
    for (let k = 0; k < pm.members.length; k++) {
      qt.pxList[k].copy(buf, pm.members[k].to + 20);
      polished++;
    }
  }
  return { buf, polished };
}

// ============================================================================
// 8. Exact 3D Mesh Vertical Floor Raycaster (findFloorYAt) on Real sk*.psx Geometry
// ============================================================================
function extractFloorTriangles(geoPsxBuf) {
  const info = psxLib.parsePsxStructure(geoPsxBuf);
  const tris = [];
  for (let oi = 0; oi < info.objs.length; oi++) {
    const oBase = 12 + oi * 36;
    const ox = geoPsxBuf.readInt32LE(oBase + 4) >> 12;
    const oy = geoPsxBuf.readInt32LE(oBase + 8) >> 12;
    const oz = geoPsxBuf.readInt32LE(oBase + 12) >> 12;
    const meshIdx = geoPsxBuf.readUInt16LE(oBase + 22);
    if (meshIdx >= info.numMeshes) continue;
    const p = info.meshOffs[meshIdx];
    const vc = geoPsxBuf.readUInt16LE(p + 2);
    const nc = geoPsxBuf.readUInt16LE(p + 4);
    const fc = geoPsxBuf.readUInt16LE(p + 6);
    const vOff = p + 28;
    const nOff = vOff + vc * 8;
    let fp = nOff + nc * 8;

    const getV = (idx) => [
      ox + geoPsxBuf.readInt16LE(vOff + idx * 8),
      oy + geoPsxBuf.readInt16LE(vOff + idx * 8 + 2),
      oz + geoPsxBuf.readInt16LE(vOff + idx * 8 + 4),
    ];

    for (let fi = 0; fi < fc; fi++) {
      const fl = geoPsxBuf.readUInt16LE(fp);
      const flen = geoPsxBuf.readUInt16LE(fp + 2);
      const ni = geoPsxBuf.readUInt16LE(fp + 12);
      const sf = geoPsxBuf.readUInt16LE(fp + 14);
      // ONLY true solid visible skateable floors:
      //   - exclude invisible bounds/triggers (fl & 0x0080)
      //   - exclude non-collidable deco/water planes (sf & 1) and kill/trigger planes (sf & 2)
      //   - require upward-facing normal (ny <= -0.65 in THPS2 -Y-up space; excludes ceilings & vertical walls!)
      if ((fl & 0x0080) === 0 && (sf & 0x0003) === 0 && ni < nc) {
        const ny = geoPsxBuf.readInt16LE(nOff + ni * 8 + 2) / 4096;
        if (ny <= -0.65) {
          const i0 = geoPsxBuf[fp + 4], i1 = geoPsxBuf[fp + 5], i2 = geoPsxBuf[fp + 6], i3 = geoPsxBuf[fp + 7];
          const a = getV(i0), b = getV(i1), c = getV(i2);
          tris.push([a, b, c]);
          if (i3 !== i2 && i3 !== i0 && i3 !== i1) {
            const d = getV(i3);
            tris.push([b, d, c]);
          }
        }
      }
      fp += flen;
    }
  }
  return tris;
}

function findFloorYStrict(floorTris, x, z, refY, maxVerticalDelta = 650, label = '') {
  let bestY = null, bestErr = 1e12;
  for (let i = 0; i < floorTris.length; i++) {
    const [a, b, c] = floorTris[i];
    const minX = Math.min(a[0], b[0], c[0]), maxX = Math.max(a[0], b[0], c[0]);
    if (x < minX || x > maxX) continue;
    const minZ = Math.min(a[2], b[2], c[2]), maxZ = Math.max(a[2], b[2], c[2]);
    if (z < minZ || z > maxZ) continue;
    const denom = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(denom) < 1e-4) continue;
    const w0 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denom;
    const w1 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denom;
    const w2 = 1 - w0 - w1;
    if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
    const y = w0 * a[1] + w1 * b[1] + w2 * c[1];
    const err = Math.abs(y - refY);
    if (err <= maxVerticalDelta && err < bestErr) {
      bestErr = err;
      bestY = Math.round(y);
    }
  }
  if (bestY === null) {
    throw new Error(`findFloorYStrict MISS ${label ? `[${label}] ` : ''}em (${x}, ${z}) refY=${refY} +/-${maxVerticalDelta} — sem piso solido skateavel!`);
  }
  return bestY;
}

function findFloorYAt(floorTris, x, z, refY, maxVerticalDelta = 900) {
  let bestY = null, bestErr = 1e12;
  for (let i = 0; i < floorTris.length; i++) {
    const [a, b, c] = floorTris[i];
    const minX = Math.min(a[0], b[0], c[0]), maxX = Math.max(a[0], b[0], c[0]);
    if (x < minX || x > maxX) continue;
    const minZ = Math.min(a[2], b[2], c[2]), maxZ = Math.max(a[2], b[2], c[2]);
    if (z < minZ || z > maxZ) continue;
    const denom = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(denom) < 1e-4) continue;
    const w0 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denom;
    const w1 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denom;
    const w2 = 1 - w0 - w1;
    if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
    const y = w0 * a[1] + w1 * b[1] + w2 * c[1];
    const err = Math.abs(y - refY);
    if (err <= maxVerticalDelta && err < bestErr) {
      bestErr = err;
      bestY = Math.round(y);
    }
  }
  if (bestY !== null) return bestY;
  // Nearest triangle centroid fallback
  let nearY = Math.round(refY), nearD = 1e18;
  for (let i = 0; i < floorTris.length; i++) {
    const [a, b, c] = floorTris[i];
    const mx = (a[0] + b[0] + c[0]) / 3, my = (a[1] + b[1] + c[1]) / 3, mz = (a[2] + b[2] + c[2]) / 3;
    const d = (mx - x) ** 2 + (mz - z) ** 2 + ((my - refY) * 2) ** 2;
    if (d < nearD) { nearD = d; nearY = Math.round(my); }
  }
  return nearY;
}

// ============================================================================
// 9. Universal .TRG v2.0 Upgrader (Walking Crash 3 NPCs + G4/G5 Evil Villains + Full 10 Goals!)
// ============================================================================
function parseTrg(buf) {
  const n = buf.readUInt32LE(8);
  const offs = [];
  for (let i = 0; i < n; i++) offs.push(buf.readUInt32LE(12 + i * 4));
  const nodes = [];
  for (let i = 0; i < n; i++) {
    const s = offs[i], e = (i + 1 < n) ? offs[i + 1] : buf.length;
    nodes.push(Buffer.from(buf.subarray(s, e)));
  }
  return { hdr8: Buffer.from(buf.subarray(0, 8)), origOffs: offs, nodes };
}

function encodeEvenCString(str) {
  // THPS2 TRG script strings are null-terminated and padded to 2-byte alignment
  const raw = Buffer.from(str + '\0', 'ascii');
  return (raw.length & 1) ? Buffer.concat([raw, Buffer.from([0])]) : raw;
}

function rebuildType4Preloads(t4Buf, { oldPrefix, newPrefix, stripCars = true, extraPreloads = [], fogBgr = null } = {}) {
  // Parse existing Type 4 script opcodes cleanly & rewrite prefix + 0x007E preloads!
  const outParts = [Buffer.from([0x04, 0x00])];
  let p = 2;
  const oldLo = oldPrefix.toLowerCase();
  const replacePfx = (s) => {
    const sl = s.toLowerCase();
    if (sl.startsWith(oldLo)) return newPrefix + s.slice(oldPrefix.length);
    return s;
  };
  const readStr = () => {
    const start = p;
    while (p < t4Buf.length && t4Buf[p] !== 0) p++;
    const s = t4Buf.subarray(start, p).toString('ascii');
    p++; // skip NUL
    if (p & 1) p++; // 2-byte pad
    return s;
  };

  while (p + 2 <= t4Buf.length) {
    const op = t4Buf.readUInt16LE(p); p += 2;
    if (op === 0xFFFF) break;
    if (op === 0x00C8) {
      // FogColor: 4 bytes (high16, low16)
      const hi = t4Buf.readUInt16LE(p), lo = t4Buf.readUInt16LE(p + 2); p += 4;
      const b = Buffer.alloc(6);
      b.writeUInt16LE(0x00C8, 0);
      if (fogBgr !== null) {
        b.writeUInt16LE((fogBgr >>> 16) & 0xFFFF, 2);
        b.writeUInt16LE(fogBgr & 0xFFFF, 4);
      } else {
        b.writeUInt16LE(hi, 2); b.writeUInt16LE(lo, 4);
      }
      outParts.push(b);
    } else if (op === 0x00CA) {
      const b = Buffer.alloc(6);
      b.writeUInt16LE(0x00CA, 0);
      b.writeUInt16LE(t4Buf.readUInt16LE(p), 2);
      b.writeUInt16LE(t4Buf.readUInt16LE(p + 2), 4);
      p += 4;
      outParts.push(b);
    } else if (op === 0x008C || op === 0x00B2 || op === 0x008E) {
      const s = readStr();
      const ns = (op === 0x008E) ? replacePfx(s) : s;
      const opB = Buffer.alloc(2); opB.writeUInt16LE(op, 0);
      outParts.push(opB, encodeEvenCString(ns));
    } else if (op === 0x007E) {
      const s = readStr();
      if (stripCars && /^c_/i.test(s)) continue; // free retail car RAM/VRAM for Crash 3 walkers!
      const ns = replacePfx(s);
      const opB = Buffer.alloc(2); opB.writeUInt16LE(0x007E, 0);
      outParts.push(opB, encodeEvenCString(ns));
    } else if (op === 0x0093 || op === 0x009D) {
      const v = t4Buf.readUInt16LE(p); p += 2;
      const b = Buffer.alloc(4); b.writeUInt16LE(op, 0); b.writeUInt16LE(v, 2);
      outParts.push(b);
    } else {
      // Preserve any unknown 2-byte word verbatim
      const b = Buffer.alloc(2); b.writeUInt16LE(op, 0);
      outParts.push(b);
    }
  }
  // Append 0x007E preloads for all walking Crash 3 characters!
  for (const name of extraPreloads) {
    const opB = Buffer.alloc(2); opB.writeUInt16LE(0x007E, 0);
    outParts.push(opB, encodeEvenCString(name));
  }
  outParts.push(Buffer.from([0xFF, 0xFF]));
  return Buffer.concat(outParts);
}

function rebuildType15Prefix(t15Buf, oldPrefix, newPrefix, stripCars = true, { keepL2 = false, keepO2 = false } = {}) {
  // Rewrite Type 15 (2P AutoExec): preserves lightweight _L2 / _O2 when present so 2P Split-Screen
  // matches exact vanilla 2P Heap[1] RAM budget (ZERO OOM panic in 2P Split-Screen!).
  const outParts = [Buffer.from([0x0F, 0x00])];
  let p = 2;
  const oldLo = oldPrefix.toLowerCase();
  const readStr = () => {
    const start = p;
    while (p < t15Buf.length && t15Buf[p] !== 0) p++;
    const s = t15Buf.subarray(start, p).toString('ascii');
    p++; if (p & 1) p++;
    return s;
  };
  while (p + 2 <= t15Buf.length) {
    const op = t15Buf.readUInt16LE(p); p += 2;
    if (op === 0xFFFF) break;
    if (op === 0x00C8 || op === 0x00CA) {
      const b = Buffer.alloc(6); b.writeUInt16LE(op, 0);
      b.writeUInt16LE(t15Buf.readUInt16LE(p), 2); b.writeUInt16LE(t15Buf.readUInt16LE(p + 2), 4);
      p += 4; outParts.push(b);
    } else if (op === 0x008C || op === 0x00B2 || op === 0x007E || op === 0x008E) {
      let s = readStr();
      if (op === 0x007E && stripCars && /^c_/i.test(s)) continue;
      if ((op === 0x007E || op === 0x008E) && s.toLowerCase().startsWith(oldLo)) {
        let suf = s.slice(oldPrefix.length);
        const sufLo = suf.toLowerCase();
        if (sufLo === '_l2') suf = keepL2 ? '_L2' : '_L';
        else if (sufLo === '_o2') suf = keepO2 ? '_O2' : '_O';
        s = newPrefix + suf;
      }
      const opB = Buffer.alloc(2); opB.writeUInt16LE(op, 0);
      outParts.push(opB, encodeEvenCString(s));
    } else if (op === 0x0093 || op === 0x009D) {
      const v = t15Buf.readUInt16LE(p); p += 2;
      const b = Buffer.alloc(4); b.writeUInt16LE(op, 0); b.writeUInt16LE(v, 2);
      outParts.push(b);
    } else {
      const b = Buffer.alloc(2); b.writeUInt16LE(op, 0);
      outParts.push(b);
    }
  }
  outParts.push(Buffer.from([0xFF, 0xFF]));
  return Buffer.concat(outParts);
}

function getType8OwnName(restartBuf, origParity) {
  const nl = restartBuf.readUInt16LE(2);
  const pre = 4 + nl * 2;
  const pad = ((origParity + pre) & 3) ? 2 : 0;
  const nameOff = pre + pad + 18; // after 12B pos + 6B rot
  let e = nameOff;
  while (e < restartBuf.length && restartBuf[e] !== 0) e++;
  return { name: restartBuf.subarray(nameOff, e).toString('ascii'), nameOff };
}

function rewriteType8LevelPrefix(restartBuf, origParity, oldPrefix, newPrefix) {
  // Rewrite exact opcode 0x0080 <oldPrefix> -> <newPrefix> and <oldPrefix>_2 -> <newPrefix>_2
  // inside Type 8 Restart nodes so 1P & 2P load our reskinned SkTod/SkBon/SkOri/SkFut/SkAtl/SkH51/SkCol/SkCtx.psx!
  const oldLo = oldPrefix.toLowerCase();
  if (oldLo === newPrefix.toLowerCase()) return restartBuf;
  const { nameOff } = getType8OwnName(restartBuf, origParity);
  // Skip ownName (null-terminated, padded to even)
  let p = nameOff;
  while (p < restartBuf.length && restartBuf[p] !== 0) p++;
  p++; if (p & 1) p++;

  const parts = [];
  let lastCopy = 0;
  let changed = false;
  while (p + 4 <= restartBuf.length) {
    if (restartBuf.readUInt16LE(p) === 0x0080) {
      const sStart = p + 2;
      if (sStart < restartBuf.length && restartBuf[sStart] >= 65 && restartBuf[sStart] <= 122) {
        let sEnd = sStart;
        while (sEnd < restartBuf.length && restartBuf[sEnd] !== 0) sEnd++;
        const str = restartBuf.subarray(sStart, sEnd).toString('ascii');
        const strLo = str.toLowerCase();
        if (strLo === oldLo || strLo === oldLo + '_2') {
          const rep = (strLo === oldLo) ? newPrefix : (newPrefix + '_2');
          let nextEven = sEnd + 1;
          if (nextEven & 1) nextEven++;
          parts.push(restartBuf.subarray(lastCopy, sStart), encodeEvenCString(rep));
          lastCopy = nextEven;
          p = nextEven;
          changed = true;
          continue;
        }
      }
    }
    p += 2;
  }
  if (!changed) return restartBuf;
  parts.push(restartBuf.subarray(lastCopy));
  return Buffer.concat(parts);
}

function appendLinkToRestartNode(restartBuf, origParity, newNodeIdx) {
  // Type 8 Restart node: [u16 8, u16 nl, u16 links[nl], pad-to-abs-4, i32 x,y,z, i16 rx,ry,rz, script...]
  // CRITICAL: adding 1 link (+2 B) toggles alignment parity of `pos`! We preserve exact abs-4 alignment of `pos`!
  const oldNl = restartBuf.readUInt16LE(2);
  const oldPre = 4 + oldNl * 2;
  const oldPad = ((origParity + oldPre) & 3) ? 2 : 0;
  const tail = restartBuf.subarray(oldPre + oldPad);

  const newNl = oldNl + 1;
  const newPre = 4 + newNl * 2;
  const newPad = ((origParity + newPre) & 3) ? 2 : 0;

  const head = Buffer.alloc(newPre + newPad, 0);
  restartBuf.copy(head, 0, 0, oldPre);
  head.writeUInt16LE(newNl, 2);
  head.writeUInt16LE(newNodeIdx, oldPre);
  return Buffer.concat([head, tail]);
}

function byteSwap24(v) {
  return (((v & 0xFF) << 16) | (v & 0xFF00) | ((v >>> 16) & 0xFF)) >>> 0;
}

function patchEnvInRestartOrT4(nodes, origOffs, { drawDist = null, fogBgr = null, clearRgb = null, patchBlackRestarts = false } = {}) {
  // True sequential .TRG script bytecode parser for Type 4, Type 6, and ALL Type 8 Restart nodes!
  //   - Advances exact opcode widths (+8 for 0x0068, +6 for 0x00C8/0x00CA, skips even-padded strings)
  //     so operand bytes (e.g. clearRgb high-word 0x00C8 in Colosseum Chaos!) are NEVER misread as opcodes!
  //   - Patches ALL outdoor Type 8 Restart nodes (1P Career, Free Skate, 2P, Secondary Restarts)
  //     AND outdoor Type 6 env restore triggers (e.g. skmar n656) while preserving indoor dark room triggers (Fog=0,Clr=0)!
  if (fogBgr !== null && clearRgb !== null) {
    const expClear = byteSwap24(fogBgr);
    if ((clearRgb >>> 0) !== expClear) {
      throw new Error(`Env color mismatch: clearRgb=0x${(clearRgb >>> 0).toString(16)} != byteSwap24(fogBgr)=0x${expClear.toString(16)}!`);
    }
  }
  const skipEvenStr = (nb, pos) => {
    while (pos < nb.length && nb[pos] !== 0) pos++;
    pos++; // NUL
    if (pos & 1) pos++;
    return pos;
  };
  let patched = 0;
  for (let ni = 0; ni < nodes.length; ni++) {
    const nb = nodes[ni];
    const t = nb.readUInt16LE(0);
    if (t !== 8 && t !== 4 && t !== 6) continue;
    let p = 2;
    if (t === 8) {
      const nl = nb.readUInt16LE(2);
      const pre = 4 + nl * 2;
      const absBase = origOffs ? origOffs[ni] : 0;
      const pad = ((absBase + pre) & 3) ? 2 : 0;
      p = skipEvenStr(nb, pre + pad + 18); // skip pos(12) + rot(6) + ownName
    } else if (t === 6) {
      if (nb.length > 64) continue; // only small environment trigger nodes (e.g. skmar n653/n656)
      const nl = nb.readUInt16LE(2);
      p = 4 + nl * 2;
    }

    // Check if this node is an intentional indoor pitch-black room trigger (Fog==0 && Clear==0)
    let isDarkNode = false;
    if ((t === 6 || (t === 8 && !patchBlackRestarts))) {
      let hasZeroFog = false, hasZeroClr = false;
      let q = p;
      while (q + 2 <= nb.length) {
        const op = nb.readUInt16LE(q);
        if (op === 0xFFFF) break;
        if (op === 0x0002) {
          q += 2;
          while (q + 2 <= nb.length && nb.readUInt16LE(q) !== 0) q = skipEvenStr(nb, q);
          if (q + 2 <= nb.length) q += 2;
        } else if (op === 0x007E || op === 0x0080 || op === 0x008C || op === 0x008E || op === 0x00B2) {
          q = skipEvenStr(nb, q + 2);
        } else if (op === 0x008D) {
          // SetRegionVis box list: contains negative i32 high-words 0xFFFF and terminates at 0x00FF!
          q += 2;
          while (q + 2 <= nb.length && nb.readUInt16LE(q) !== 0x00FF) q += 2;
          if (q + 2 <= nb.length) q += 2;
        } else if (op === 0x0068 && q + 8 <= nb.length && nb.readUInt16LE(q + 2) === 10) {
          q += 8;
        } else if (op === 0x00C8 && q + 6 <= nb.length) {
          const val = ((nb.readUInt16LE(q + 2) << 16) | nb.readUInt16LE(q + 4)) >>> 0;
          if (val === 0) hasZeroFog = true;
          q += 6;
        } else if (op === 0x00CA && q + 6 <= nb.length) {
          const val = ((nb.readUInt16LE(q + 2) << 16) | nb.readUInt16LE(q + 4)) >>> 0;
          if (val === 0) hasZeroClr = true;
          q += 6;
        } else if (op === 0x0093 || op === 0x009D || op === 0x00A6 || op === 0x00A9 || op === 0x0083 || op === 0x0084 || op === 0x0086) {
          q += 4;
        } else {
          q += 2;
        }
      }
      if (hasZeroFog && hasZeroClr) isDarkNode = true;
    }
    if (isDarkNode) continue;

    while (p + 2 <= nb.length) {
      const op = nb.readUInt16LE(p);
      if (op === 0xFFFF) break;
      if (op === 0x0002) {
        p += 2;
        while (p + 2 <= nb.length && nb.readUInt16LE(p) !== 0) p = skipEvenStr(nb, p);
        if (p + 2 <= nb.length) p += 2;
      } else if (op === 0x007E || op === 0x0080 || op === 0x008C || op === 0x008E || op === 0x00B2) {
        p = skipEvenStr(nb, p + 2);
      } else if (op === 0x008D) {
        // SetRegionVis box list: contains negative i32 high-words 0xFFFF and terminates at 0x00FF!
        p += 2;
        while (p + 2 <= nb.length && nb.readUInt16LE(p) !== 0x00FF) p += 2;
        if (p + 2 <= nb.length) p += 2;
      } else if (op === 0x0068 && p + 8 <= nb.length && nb.readUInt16LE(p + 2) === 10) {
        if (drawDist) {
          nb.writeUInt16LE(drawDist.far, p + 4);
          nb.writeUInt16LE(drawDist.fogRange, p + 6);
          patched++;
        }
        p += 8;
      } else if (op === 0x00C8 && p + 6 <= nb.length) {
        if (fogBgr !== null) {
          nb.writeUInt16LE((fogBgr >>> 16) & 0xFFFF, p + 2);
          nb.writeUInt16LE(fogBgr & 0xFFFF, p + 4);
          patched++;
        }
        p += 6;
      } else if (op === 0x00CA && p + 6 <= nb.length) {
        if (clearRgb !== null) {
          nb.writeUInt16LE((clearRgb >>> 16) & 0xFFFF, p + 2);
          nb.writeUInt16LE(clearRgb & 0xFFFF, p + 4);
          patched++;
        }
        p += 6;
      } else if (op === 0x0093 || op === 0x009D || op === 0x00A6 || op === 0x00A9 || op === 0x0083 || op === 0x0084 || op === 0x0086) {
        p += 4;
      } else {
        p += 2;
      }
    }
  }
  return patched;
}

function upgradeTrgForSpecialLevel(origTrgBuf, spec) {
  const {
    oldPrefix, newPrefix,
    walkerPreloads = [],
    stripOldCars = true,
    stripVanillaShatter5 = true,
    disableTriggerHashes = [],
    keepL2 = false,
    keepO2 = false,
    walkerLoops = [],
    g4Villains = [],
    extraPickups = [],
    replaceExistingT5 = false,
    gapRemap = null,
    extraRailChains = [],
    drawDist = null,
    fogBgr = null,
    clearRgb = null,
    patchBlackRestarts = false,
    primaryRestartIdx = null,
  } = spec;

  const { hdr8, origOffs, nodes } = parseTrg(origTrgBuf);
  const origCount = nodes.length;
  const termIdx = origCount - 1;
  if (nodes[termIdx].readUInt16LE(0) !== 255) {
    throw new Error(`TRG nao termina em Type 255 no no ${termIdx}!`);
  }

  let primaryRestartName = null;
  // Valid 4-byte-aligned no-op Type 6 stub (NEVER 8 bytes — an 8-byte stub consumes its own 0xFFFF as u32 hash
  // and causes Trigger_Execute to fall straight into adjacent TRG nodes like skatl node 690's 0x008D HIDE B10!)
  const makeNoopType6 = (par) => (par & 3) === 2
    ? Buffer.from([0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF])
    : Buffer.from([0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF]);

  for (let i = 0; i < termIdx; i++) {
    const t = nodes[i].readUInt16LE(0);
    if (t === 4) {
      for (let p = 2; p + 4 <= nodes[i].length; p += 2) {
        if (nodes[i].readUInt16LE(p) === 0x008C) {
          let e = p + 2;
          while (e < nodes[i].length && nodes[i][e] !== 0) e++;
          primaryRestartName = nodes[i].subarray(p + 2, e).toString('ascii');
          break;
        }
      }
      nodes[i] = rebuildType4Preloads(nodes[i], { oldPrefix, newPrefix, stripCars: stripOldCars, extraPreloads: walkerPreloads, fogBgr });
    } else if (t === 15) {
      nodes[i] = rebuildType15Prefix(nodes[i], oldPrefix, newPrefix, stripOldCars, { keepL2, keepO2 });
    } else if (t === 8) {
      nodes[i] = rewriteType8LevelPrefix(nodes[i], origOffs[i] & 3, oldPrefix, newPrefix);
    } else if (t === 6 && disableTriggerHashes.length > 0) {
      // Neuter unwanted vanilla level boundary teleport triggers (e.g. Chopper Drop Dock End wall 0x5060165a!)
      let matched = false;
      for (const h of disableTriggerHashes) {
        const hb = Buffer.alloc(4); hb.writeUInt32LE(h >>> 0, 0);
        if (nodes[i].indexOf(hb) >= 0) { matched = true; break; }
      }
      if (matched) {
        nodes[i] = makeNoopType6(origOffs[i] & 3);
      }
    }
  }

  patchEnvInRestartOrT4(nodes, origOffs, { drawDist, fogBgr, clearRgb, patchBlackRestarts });

  // Strip pre-existing vanilla shatterType=5 (0x4309 0x0005 -> 0x4309 0x0001) BEFORE appending our 5 Evil Villains
  // so EVERY special world has strictly exact G4 = 5/5 Evil Villains (prevents skven's 2 vanilla shatter=5 props!)
  if (stripVanillaShatter5) {
    for (let i = 0; i < termIdx; i++) {
      if (nodes[i].readUInt16LE(0) === 1) {
        const nl = nodes[i].readUInt16LE(6);
        const posRel = ((origOffs[i] + 12 + nl * 2 + 3) & ~3) - origOffs[i];
        const scStart = posRel + 18;
        if (scStart >= 30) {
          for (let p = scStart; p + 4 <= nodes[i].length; p += 2) {
            if (nodes[i].readUInt16LE(p) === 0x4309 && nodes[i].readUInt16LE(p + 2) === 0x0005) {
              nodes[i].writeUInt16LE(0x0001, p + 2);
            }
          }
        }
      }
    }
  }

  let gapPatched = 0;
  if (gapRemap && gapRemap.size > 0) {
    for (let i = 0; i < termIdx; i++) {
      const nb = nodes[i];
      for (let p = 2; p + 10 <= nb.length; p += 2) {
        if (nb.readUInt16LE(p) === 201 && nb.readUInt16LE(p + 2) === 0) {
          const oldId = nb.readUInt16LE(p + 8);
          if (gapRemap.has(oldId)) {
            nb.writeUInt16LE(gapRemap.get(oldId), p + 8);
            gapPatched++;
          }
        }
      }
    }
  }

  if (stripOldCars) {
    for (let i = 0; i < termIdx; i++) {
      if (nodes[i].readUInt16LE(0) === 1) {
        const sub = nodes[i].readUInt16LE(2);
        if (sub >= 213 && sub <= 220) {
          nodes[i] = makeNoopType6(origOffs[i] & 3);
        }
      }
    }
  }

  if (replaceExistingT5 && extraPickups.length > 0) {
    const newSubs = new Set(extraPickups.map(p => p.sub));
    for (let i = 0; i < termIdx; i++) {
      if (nodes[i].readUInt16LE(0) === 5 && newSubs.has(nodes[i].readUInt16LE(2))) {
        nodes[i] = makeNoopType6(origOffs[i] & 3);
      }
    }
  }

  let rIdx = primaryRestartIdx;
  if (rIdx === null || rIdx === undefined) {
    const wantLo = primaryRestartName ? primaryRestartName.toLowerCase() : null;
    for (let i = 0; i < termIdx; i++) {
      if (nodes[i].readUInt16LE(0) !== 8) continue;
      if (rIdx === null || rIdx === undefined) rIdx = i;
      if (wantLo) {
        const own = getType8OwnName(nodes[i], origOffs[i] & 3).name.toLowerCase();
        if (own === wantLo) { rIdx = i; break; }
      }
    }
  }
  if (rIdx === null || rIdx === undefined) throw new Error(`Nenhum Restart Type 8 encontrado em ${newPrefix}!`);

  // Reserve dedicated Type 6 Frame-1 AutoSpawner at index = termIdx (exact retail 00000000 8600 0100 0300 ffff!)
  const spawnerIdx = termIdx;
  const appended = [{ spawner: true }];
  const spawnTargets = [];
  let nextIdx = termIdx + 1;

  // Walking Crash 3 Characters (Type 1 sub=213..216 + Type 1000 closed patrol loops)
  for (const loop of walkerLoops) {
    if (!loop.pts || loop.pts.length < 2) continue;
    const carIdx = nextIdx++;
    const wpBaseIdx = nextIdx;
    nextIdx += loop.pts.length;
    spawnTargets.push(carIdx);

    const p0 = loop.pts[0];
    const carBuf = Buffer.alloc(34, 0);
    carBuf.writeUInt16LE(1, 0);
    carBuf.writeUInt16LE(loop.sub, 2);
    carBuf.writeUInt16LE(0x1001, 4);
    carBuf.writeUInt16LE(1, 6);
    carBuf.writeUInt16LE(wpBaseIdx, 8);
    carBuf.writeUInt16LE(0x0200, 10);
    carBuf.writeUInt16LE(0xFF04, 12);
    carBuf.writeUInt16LE(0x0000, 14);
    carBuf.writeInt32LE(Math.round(p0[0]), 16);
    carBuf.writeInt32LE(Math.round(p0[1]), 20);
    carBuf.writeInt32LE(Math.round(p0[2]), 24);
    appended.push({ par: 0, buf: carBuf });

    for (let k = 0; k < loop.pts.length; k++) {
      const nextWp = wpBaseIdx + ((k + 1) % loop.pts.length);
      const pt = loop.pts[k];
      const wpBuf = Buffer.alloc(28, 0);
      wpBuf.writeUInt16LE(1000, 0);
      wpBuf.writeUInt16LE(1, 2);
      wpBuf.writeUInt16LE(nextWp, 4);
      wpBuf.writeUInt16LE(0, 6);
      wpBuf.writeInt32LE(Math.round(pt[0]), 8);
      wpBuf.writeInt32LE(Math.round(pt[1]), 12);
      wpBuf.writeInt32LE(Math.round(pt[2]), 16);
      wpBuf.writeUInt16LE(0x4100, 26);
      appended.push({ par: 0, buf: wpBuf });
    }
  }

  // Physical Knockdown Evil Crash 3 Villains (Type 1 sub=402, shatterType=5 -> Goal G4 5/5!)
  for (const v of g4Villains) {
    const vIdx = nextIdx++;
    spawnTargets.push(vIdx);
    const vb = Buffer.alloc(46, 0);
    vb.writeUInt16LE(1, 0);
    vb.writeUInt16LE(402, 2);
    vb.writeUInt16LE(0x1000, 4);
    vb.writeUInt16LE(0, 6);
    vb.writeUInt16LE(0x0200, 8);
    vb.writeUInt16LE(0xFF04, 10);
    vb.writeInt32LE(Math.round(v.pos[0]), 12);
    vb.writeInt32LE(Math.round(v.pos[1]), 16);
    vb.writeInt32LE(Math.round(v.pos[2]), 20);
    vb.writeInt16LE(0, 24);
    vb.writeInt16LE(v.ry || 0, 26);
    vb.writeInt16LE(0, 28);
    vb.writeUInt16LE(0x4105, 30);
    vb.writeUInt16LE(0x212F, 32);
    vb.writeUInt16LE(0x0000, 34);
    vb.writeUInt32LE(v.hash >>> 0, 36);
    vb.writeUInt16LE(0x4309, 40);
    vb.writeUInt16LE(0x0005, 42); // shatterType = 5 -> Entry_SpecialKnockDownG4!
    vb.writeUInt16LE(0x4100, 44);
    appended.push({ par: 0, buf: vb });
  }

  // Type 5 Pickups (C-R-A-S-H, Spinning G5 Evil Villains sub=33, Secret Gem sub=16, Cash)
  for (const pk of extraPickups) {
    const pIdx = nextIdx++;
    spawnTargets.push(pIdx);
    const pb = Buffer.alloc(24, 0);
    pb.writeUInt16LE(5, 0);
    pb.writeUInt16LE(pk.sub, 2);
    pb.writeUInt16LE(0, 4);
    pb.writeInt32LE(Math.round(pk.pos[0]), 6);
    pb.writeInt32LE(Math.round(pk.pos[1]), 10);
    pb.writeInt32LE(Math.round(pk.pos[2]), 14);
    pb.writeUInt16LE(0x0000, 18);
    pb.writeUInt16LE(0x0001, 20);
    pb.writeUInt16LE(0xFFFF, 22);
    appended.push({ par: 2, buf: pb });
  }

  // Optional Type 10 Grind Rails
  for (const chain of extraRailChains) {
    const baseIdx = nextIdx;
    for (let k = 0; k < chain.length; k++) {
      nextIdx++;
      const links = (k + 1 < chain.length) ? [baseIdx + k + 1] : [];
      appended.push({ par: -1, railSpec: { pos: chain[k], links } });
    }
  }

  // Link our single Master AutoSpawner (spawnerIdx) into primary Restart[0] (Type 8), keeping exact abs-4 `pos` alignment!
  nodes[rIdx] = appendLinkToRestartNode(nodes[rIdx], origOffs[rIdx] & 3, spawnerIdx);

  // Serialize entire TRG preserving exact node parities & Type 255 strictly last!
  const totalNodes = origCount + appended.length;
  let curOff = 12 + totalNodes * 4;
  const finalOffs = [];
  const finalBufs = [];
  const padToParity = (wantPar) => {
    const pad = (wantPar - (curOff & 3) + 4) & 3;
    if (pad) { finalBufs.push(Buffer.alloc(pad, 0)); curOff += pad; }
  };

  for (let i = 0; i < termIdx; i++) {
    padToParity(origOffs[i] & 3);
    finalOffs.push(curOff);
    finalBufs.push(nodes[i]);
    curOff += nodes[i].length;
  }

  for (const ap of appended) {
    if (ap.spawner) {
      // Exact retail Type 6 Frame-1 AutoSpawner (skhan[238], skhan[540], sksl2[217], skph[762], skny[7])
      if (curOff & 1) { finalBufs.push(Buffer.alloc(1, 0)); curOff += 1; }
      const nl = spawnTargets.length;
      const preLen = 4 + nl * 2;
      const padBytes = ((curOff + preLen) & 3) ? 2 : 0;
      const tail = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x86, 0x00, 0x01, 0x00, 0x03, 0x00, 0xFF, 0xFF]);
      const sb = Buffer.alloc(preLen + padBytes + tail.length, 0);
      sb.writeUInt16LE(6, 0);
      sb.writeUInt16LE(nl, 2);
      for (let k = 0; k < nl; k++) sb.writeUInt16LE(spawnTargets[k], 4 + k * 2);
      tail.copy(sb, preLen + padBytes);
      finalOffs.push(curOff);
      finalBufs.push(sb);
      curOff += sb.length;
    } else if (ap.railSpec) {
      if (curOff & 1) { finalBufs.push(Buffer.alloc(1, 0)); curOff += 1; }
      const nl = ap.railSpec.links.length;
      const preLen = 4 + nl * 2;
      const padBytes = ((curOff + preLen) & 3) ? 2 : 0;
      const nb = Buffer.alloc(preLen + padBytes + 14, 0);
      nb.writeUInt16LE(10, 0);
      nb.writeUInt16LE(nl, 2);
      for (let k = 0; k < nl; k++) nb.writeUInt16LE(ap.railSpec.links[k], 4 + k * 2);
      const p = preLen + padBytes;
      nb.writeInt32LE(Math.round(ap.railSpec.pos[0]), p);
      nb.writeInt32LE(Math.round(ap.railSpec.pos[1]), p + 4);
      nb.writeInt32LE(Math.round(ap.railSpec.pos[2]), p + 8);
      nb.writeUInt16LE(0x0010, p + 12);
      finalOffs.push(curOff);
      finalBufs.push(nb);
      curOff += nb.length;
    } else {
      padToParity(ap.par);
      finalOffs.push(curOff);
      finalBufs.push(ap.buf);
      curOff += ap.buf.length;
    }
  }

  // Strictly emit Type 255 terminator last!
  padToParity(origOffs[termIdx] & 3);
  finalOffs.push(curOff);
  finalBufs.push(nodes[termIdx]);
  curOff += nodes[termIdx].length;

  const hdr = Buffer.alloc(12 + totalNodes * 4);
  hdr8.copy(hdr, 0, 0, 8);
  hdr.writeUInt32LE(totalNodes, 8);
  for (let i = 0; i < totalNodes; i++) hdr.writeUInt32LE(finalOffs[i], 12 + i * 4);
  return {
    buf: Buffer.concat([hdr, ...finalBufs]),
    origCount,
    totalNodes,
    spawnCount: spawnTargets.length,
    gapPatched,
  };
}

// ============================================================================
// 10. 8bpp Level Select Preview BMPs (176x48 t1rendXX.bmp & 212x52 t1levlXX.bmp)
// ============================================================================
function buildBmp8bpp(rgba, w, h, outPath) {
  const pixels = [];
  for (let i = 0; i < w * h; i++) pixels.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
  const pal = psxLib.medianCutPalette(pixels, 256);
  const rowStride = (w + 3) & ~3;
  const out = Buffer.alloc(54 + 1024 + rowStride * h, 0);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(1078, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(w, 18);
  out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(8, 28);
  out.writeUInt32LE(rowStride * h, 34);
  out.writeUInt32LE(256, 46);
  for (let c = 0; c < 256; c++) {
    const col = pal[Math.min(c, pal.length - 1)] || [0, 0, 0];
    out[54 + c * 4] = col[2]; out[54 + c * 4 + 1] = col[1]; out[54 + c * 4 + 2] = col[0]; out[54 + c * 4 + 3] = 0;
  }
  const nearest = (r, g, b) => {
    let best = 0, bestD = 1e12;
    for (let c = 0; c < pal.length; c++) {
      const dr = r - pal[c][0], dg = g - pal[c][1], db = b - pal[c][2];
      const d = dr * dr * 2 + dg * dg * 4 + db * db;
      if (d < bestD) { bestD = d; best = c; if (d === 0) break; }
    }
    return best;
  };
  for (let y = 0; y < h; y++) {
    const dstRow = 1078 + (h - 1 - y) * rowStride;
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      out[dstRow + x] = nearest(rgba[si], rgba[si + 1], rgba[si + 2]);
    }
  }
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, out);
  }
  return out;
}

function decodePsxTexturesByHash(psxBuf, targetMap = new Map()) {
  const info = psxLib.parsePsxStructure(psxBuf);
  let mp = info.ptrMeta;
  while (mp + 4 <= psxBuf.length) {
    const t = psxBuf.readUInt32LE(mp); mp += 4;
    if (t === 0xFFFFFFFF) break;
    mp += 4 + psxBuf.readUInt32LE(mp);
  }
  mp += info.numMeshes * 4;
  if (mp + 4 > psxBuf.length) return targetMap;
  const numTexRefs = psxBuf.readUInt32LE(mp); mp += 4;
  const texHashes = [];
  for (let i = 0; i < numTexRefs && mp + 4 <= psxBuf.length; i++) {
    texHashes.push(psxBuf.readUInt32LE(mp)); mp += 4;
  }
  if (mp + 4 > psxBuf.length) return targetMap;
  const numPal16 = psxBuf.readUInt32LE(mp); mp += 4;
  const pal16 = new Map();
  for (let i = 0; i < numPal16 && mp + 36 <= psxBuf.length; i++) {
    pal16.set(psxBuf.readUInt32LE(mp), mp + 4); mp += 36;
  }
  if (mp + 4 > psxBuf.length) return targetMap;
  const numPal256 = psxBuf.readUInt32LE(mp); mp += 4;
  const pal256 = new Map();
  for (let i = 0; i < numPal256 && mp + 516 <= psxBuf.length; i++) {
    pal256.set(psxBuf.readUInt32LE(mp), mp + 4); mp += 516;
  }
  if (mp + 4 > psxBuf.length) return targetMap;
  const numTex = psxBuf.readUInt32LE(mp); mp += 4;
  const texOffs = [];
  for (let i = 0; i < numTex && mp + 4 <= psxBuf.length; i++) {
    texOffs.push(psxBuf.readUInt32LE(mp)); mp += 4;
  }
  for (let i = 0; i < texOffs.length; i++) {
    const to = texOffs[i];
    if (to + 20 > psxBuf.length) continue;
    const palSize = psxBuf.readUInt32LE(to + 4);
    const palId = psxBuf.readUInt32LE(to + 8);
    const ti = psxBuf.readUInt32LE(to + 12);
    const w = psxBuf.readUInt16LE(to + 16), h = psxBuf.readUInt16LE(to + 18);
    const pOff = (palSize === 256) ? pal256.get(palId) : pal16.get(palId);
    if (pOff === undefined || w === 0 || h === 0) continue;
    const stride = (palSize === 256) ? ((w + 3) & ~3) : ((Math.ceil(w / 2) + 3) & ~3);
    const rgba = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      const rOff = to + 20 + y * stride;
      for (let x = 0; x < w; x++) {
        let ci = 0;
        if (palSize === 256) ci = psxBuf[rOff + x];
        else {
          const b = psxBuf[rOff + (x >> 1)];
          ci = (x & 1) ? ((b >> 4) & 0xF) : (b & 0xF);
        }
        const v = psxBuf.readUInt16LE(pOff + ci * 2);
        const di = (y * w + x) * 4;
        if (v === 0x7C1F || v === 0x0000) {
          rgba[di + 3] = 0;
        } else {
          const [r, g, b] = bgr555ToRgb(v);
          rgba[di] = r; rgba[di + 1] = g; rgba[di + 2] = b; rgba[di + 3] = 255;
        }
      }
    }
    const hash = texHashes[ti] || 0;
    if (hash) targetMap.set(hash, { w, h, rgba });
  }
  return targetMap;
}

function parseLevelForRender(levelBuf, texByHash) {
  const metaOff = levelBuf.readUInt32LE(4);
  const numObjs = levelBuf.readUInt32LE(8);
  const objs = [];
  let p = 12;
  for (let i = 0; i < numObjs; i++) {
    objs.push({
      x: levelBuf.readInt32LE(p + 4) >> 12,
      y: levelBuf.readInt32LE(p + 8) >> 12,
      z: levelBuf.readInt32LE(p + 12) >> 12,
      meshIdx: levelBuf.readUInt16LE(p + 22),
    });
    p += 36;
  }
  const numMeshes = levelBuf.readUInt32LE(p); p += 4;
  const meshOffs = [];
  for (let i = 0; i < numMeshes; i++) { meshOffs.push(levelBuf.readUInt32LE(p)); p += 4; }

  let mp = metaOff;
  const rgbs = [];
  while (mp + 4 <= levelBuf.length) {
    const tag = levelBuf.readUInt32LE(mp);
    if (tag === 0xFFFFFFFF) { mp += 4; break; }
    const len = levelBuf.readUInt32LE(mp + 4);
    if (tag === 0x73424752) {
      for (let i = 0; i < (len >> 2); i++) {
        rgbs.push([levelBuf[mp + 8 + i * 4], levelBuf[mp + 8 + i * 4 + 1], levelBuf[mp + 8 + i * 4 + 2]]);
      }
    }
    mp += 8 + len;
  }
  mp += numMeshes * 4;
  const nRefs = (mp + 4 <= levelBuf.length) ? levelBuf.readUInt32LE(mp) : 0; mp += 4;
  const texList = [];
  for (let i = 0; i < nRefs && mp + 4 <= levelBuf.length; i++) {
    texList.push(texByHash.get(levelBuf.readUInt32LE(mp)) || null);
    mp += 4;
  }

  const meshes = [];
  for (const obj of objs) {
    if (obj.meshIdx >= numMeshes) continue;
    let o = meshOffs[obj.meshIdx];
    const nv = levelBuf.readUInt16LE(o + 2), nn = levelBuf.readUInt16LE(o + 4), np = levelBuf.readUInt16LE(o + 6);
    o += 28;
    const verts = [];
    for (let i = 0; i < nv; i++) {
      verts.push([obj.x + levelBuf.readInt16LE(o), obj.y + levelBuf.readInt16LE(o + 2), obj.z + levelBuf.readInt16LE(o + 4)]);
      o += 8;
    }
    o += nn * 8;
    const faces = [];
    for (let i = 0; i < np; i++) {
      const fl = levelBuf.readUInt16LE(o), sz = levelBuf.readUInt16LE(o + 2);
      if ((fl & 0x0080) === 0 && (fl & 0x0001) && sz >= 28) {
        const isTri = (fl & 0x0010) !== 0;
        const v = [levelBuf[o + 4], levelBuf[o + 5], levelBuf[o + 6], levelBuf[o + 7]];
        const c = [levelBuf[o + 8], levelBuf[o + 9], levelBuf[o + 10], levelBuf[o + 11]];
        const ti = levelBuf.readUInt32LE(o + 16);
        const uv = [
          levelBuf[o + 20], levelBuf[o + 21], levelBuf[o + 22], levelBuf[o + 23],
          levelBuf[o + 24], levelBuf[o + 25], levelBuf[o + 26], levelBuf[o + 27],
        ];
        faces.push({ isTri, v, c, ti, uv });
      }
      o += sz;
    }
    meshes.push({ verts, faces });
  }
  return { meshes, texList, rgbs };
}

function renderPsxView(scene, theme, camPos, lookAt, width, height, fovDeg = 78) {
  const rgba = makePanoramicSkyRgba(width, height, theme.skyStops, theme.skyOpts || {});
  const zbuf = new Float32Array(width * height).fill(1e9);
  const fogRgb = theme.skyStops[theme.skyStops.length - 1][1];
  const fogFar = (theme.drawDist && theme.drawDist.far) ? Math.max(7500, theme.drawDist.far * 1.15) : 9500;

  let fx = lookAt[0] - camPos[0], fy = lookAt[1] - camPos[1], fz = lookAt[2] - camPos[2];
  const flen = Math.hypot(fx, fy, fz) || 1;
  fx /= flen; fy /= flen; fz /= flen;
  const up = [0, -1, 0];
  let rx = up[1] * fz - up[2] * fy, ry = up[2] * fx - up[0] * fz, rz = up[0] * fy - up[1] * fx;
  const rlen = Math.hypot(rx, ry, rz) || 1;
  rx /= rlen; ry /= rlen; rz /= rlen;
  const ux = fy * rz - fz * ry, uy = fz * rx - fx * rz, uz = fx * ry - fy * rx;
  const focal = (width * 0.5) / Math.tan((fovDeg * Math.PI) / 360);

  const toCam = (p) => {
    const dx = p[0] - camPos[0], dy = p[1] - camPos[1], dz = p[2] - camPos[2];
    return [dx * rx + dy * ry + dz * rz, dx * ux + dy * uy + dz * uz, dx * fx + dy * fy + dz * fz];
  };
  const proj = (c) => [width * 0.5 + (c[0] * focal) / c[2], height * 0.5 - (c[1] * focal) / c[2], c[2]];

  const rasterTri = (p0, p1, p2, uv0, uv1, uv2, tex, lit) => {
    const c0 = toCam(p0), c1 = toCam(p1), c2 = toCam(p2);
    if (c0[2] < 32 || c1[2] < 32 || c2[2] < 32) return;
    if (c0[2] > fogFar * 1.6 && c1[2] > fogFar * 1.6 && c2[2] > fogFar * 1.6) return;
    const s0 = proj(c0), s1 = proj(c1), s2 = proj(c2);
    const minX = Math.max(0, Math.floor(Math.min(s0[0], s1[0], s2[0])));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(s0[0], s1[0], s2[0])));
    const minY = Math.max(0, Math.floor(Math.min(s0[1], s1[1], s2[1])));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(s0[1], s1[1], s2[1])));
    if (minX > maxX || minY > maxY) return;
    const area = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
    if (Math.abs(area) < 0.25) return;
    const invA = 1 / area;
    const iz0 = 1 / s0[2], iz1 = 1 / s1[2], iz2 = 1 / s2[2];
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((s1[0] - px) * (s2[1] - py) - (s2[0] - px) * (s1[1] - py)) * invA;
        const w1 = ((s2[0] - px) * (s0[1] - py) - (s0[0] - px) * (s2[1] - py)) * invA;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const iz = w0 * iz0 + w1 * iz1 + w2 * iz2;
        if (iz <= 0) continue;
        const z = 1 / iz;
        const pi = y * width + x;
        if (z >= zbuf[pi]) continue;
        const u = clamp(Math.floor((w0 * uv0[0] * iz0 + w1 * uv1[0] * iz1 + w2 * uv2[0] * iz2) * z), 0, tex.w - 1);
        const v = clamp(Math.floor((w0 * uv0[1] * iz0 + w1 * uv1[1] * iz1 + w2 * uv2[1] * iz2) * z), 0, tex.h - 1);
        const ti = (v * tex.w + u) * 4;
        if (tex.rgba[ti + 3] < 128) continue;
        zbuf[pi] = z;
        const fogK = clamp((z - fogFar * 0.48) / (fogFar * 0.85), 0, 0.55);
        const r = clamp(tex.rgba[ti] * lit[0], 0, 255);
        const g = clamp(tex.rgba[ti + 1] * lit[1], 0, 255);
        const b = clamp(tex.rgba[ti + 2] * lit[2], 0, 255);
        const di = pi * 4;
        rgba[di]     = clamp(Math.round(lerp(r, fogRgb[0], fogK)), 0, 255);
        rgba[di + 1] = clamp(Math.round(lerp(g, fogRgb[1], fogK)), 0, 255);
        rgba[di + 2] = clamp(Math.round(lerp(b, fogRgb[2], fogK)), 0, 255);
        rgba[di + 3] = 255;
      }
    }
  };

  for (const m of scene.meshes) {
    for (const f of m.faces) {
      const tex = scene.texList[f.ti];
      if (!tex) continue;
      const cRgb = scene.rgbs[f.c[0]] || [142, 138, 132];
      const lit = [clamp(cRgb[0] / 118, 0.45, 1.38), clamp(cRgb[1] / 118, 0.45, 1.38), clamp(cRgb[2] / 118, 0.45, 1.38)];
      const p0 = m.verts[f.v[0]], p1 = m.verts[f.v[1]], p2 = m.verts[f.v[2]];
      if (!p0 || !p1 || !p2) continue;
      rasterTri(p0, p1, p2, [f.uv[0], f.uv[1]], [f.uv[2], f.uv[3]], [f.uv[4], f.uv[5]], tex, lit);
      if (!f.isTri) {
        const p3 = m.verts[f.v[3]];
        if (p3) rasterTri(p1, p3, p2, [f.uv[2], f.uv[3]], [f.uv[6], f.uv[7]], [f.uv[4], f.uv[5]], tex, lit);
      }
    }
  }
  return rgba;
}

function buildThps2BmpFromRgba(rgba, srcW, srcH, outBmpPath, width, height) {
  fs.mkdirSync(path.dirname(outBmpPath), { recursive: true });
  const srcPng = outBmpPath + '.src.png';
  const palPng = outBmpPath + '.pal.png';
  const rawBmp = outBmpPath + '.raw.bmp';
  psxLib.writePng(srcPng, srcW, srcH, rgba);
  const vfBase = `scale=${width}:${height}:flags=lanczos,drawbox=x=0:y=0:w=${width}:h=${height}:color=0x101018:t=1`;
  const r1 = spawnSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-i', srcPng,
    '-vf', `${vfBase},palettegen=max_colors=256:reserve_transparent=0:stats_mode=single`,
    palPng,
  ]);
  if (r1.status !== 0) throw new Error(`ffmpeg palettegen failed: ${r1.stderr?.toString()}`);
  const r2 = spawnSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-i', srcPng, '-i', palPng,
    '-lavfi', `${vfBase} [x]; [x][1:v] paletteuse=dither=floyd_steinberg`,
    '-pix_fmt', 'pal8', '-f', 'image2', rawBmp,
  ]);
  if (r2.status !== 0) throw new Error(`ffmpeg paletteuse failed: ${r2.stderr?.toString()}`);

  const b = fs.readFileSync(rawBmp);
  const offBits = b.readUInt32LE(10);
  const w = b.readInt32LE(18), h = b.readInt32LE(22), bpp = b.readUInt16LE(28);
  if (w !== width || Math.abs(h) !== height || bpp !== 8) {
    throw new Error(`BMP verify failed for ${outBmpPath}: got ${w}x${h} ${bpp}bpp`);
  }
  const stride = (width + 3) & ~3;
  const imgSize = stride * height;
  const out = Buffer.alloc(1078 + imgSize);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(1078, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(8, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(imgSize, 34);
  out.writeUInt32LE(256, 46);
  b.copy(out, 54, 54, 54 + Math.min(1024, offBits - 54));
  if (h > 0) {
    b.copy(out, 1078, offBits, offBits + imgSize);
  } else {
    for (let y = 0; y < height; y++) {
      b.copy(out, 1078 + y * stride, offBits + (height - 1 - y) * stride, offBits + (height - y) * stride);
    }
  }
  fs.writeFileSync(outBmpPath, out);
  for (const tmp of [srcPng, palPng, rawBmp]) { try { fs.unlinkSync(tmp); } catch {} }
  return out;
}

function renderLevelPreviewBmpPair(geoBuf, lPsxBuf, theme, camRend, camLevl, rendOutPath, levlOutPath) {
  const texByHash = decodePsxTexturesByHash(lPsxBuf, new Map());
  decodePsxTexturesByHash(geoBuf, texByHash); // also include embedded textures (skh51.psx!)
  const scene = parseLevelForRender(geoBuf, texByHash);
  const rgbaRend = renderPsxView(scene, theme, camRend.pos, camRend.look, 352, 96, camRend.fov || 78);
  const rgbaLevl = renderPsxView(scene, theme, camLevl.pos, camLevl.look, 424, 104, camLevl.fov || 80);
  return {
    rendBmp: buildThps2BmpFromRgba(rgbaRend, 352, 96, rendOutPath, 176, 48),
    levlBmp: buildThps2BmpFromRgba(rgbaLevl, 424, 104, levlOutPath, 212, 52),
  };
}

function buildSpecialLevelBmpPair(theme, rendOutPath, levlOutPath) {
  const swatches = loadCrash3TpagSwatches(theme.tpagPrefixes, 4);
  const accentSw = swatches[0].rgba64;
  const makeCard = (w, h, withBorderBand) => {
    const out = makePanoramicSkyRgba(w, h, theme.skyStops, theme.skyOpts || {});
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
          out[i] = 24; out[i + 1] = 20; out[i + 2] = 38;
        } else if (withBorderBand && y >= h - 8 && y < h - 1) {
          const si = ((y % 64) * 64 + (x % 64)) * 4;
          out[i]     = Math.round(lerp(out[i],     accentSw[si],     0.72));
          out[i + 1] = Math.round(lerp(out[i + 1], accentSw[si + 1], 0.72));
          out[i + 2] = Math.round(lerp(out[i + 2], accentSw[si + 2], 0.72));
        }
      }
    }
    return out;
  };
  return {
    rendBmp: buildBmp8bpp(makeCard(176, 48, false), 176, 48, rendOutPath),
    levlBmp: buildBmp8bpp(makeCard(212, 52, true),  212, 52, levlOutPath),
  };
}

module.exports = {
  ROOT, C3_BASE, SHEETS_DIR, OBJ_DIR, BACKUP_DIR,
  clamp, lerp, smooth, nsHash, byteSwap24,
  getOriginalWadFile, decodePngRgba, resizeRgba, cropResizeRgba, makeSeamlessBlend, dilateOpaqueRgba,
  rgbToPs1Bgr555Opaque, bgr555ToRgb, make4BitTex, make8BitTex, makeJointIndexedTex,
  PsxMeshBuilder, loadCrash3ObjByPrefix, weldVerticesToLimit,
  compileCrash3WalkingCharPsx, buildCollectibleEvilVillainSpec, buildSecretColoredGemSpec,
  injectModelsAndSkyIntoObjPsx, loadCrash3TpagSwatches, makePanoramicSkyRgba, makePanoramicSkySliceRgba,
  detectSkyDomeMapping, optimizeLevelPsxLossless, classifyGeoTextures, reskinLevelPsx, polishSpecialFloorsInPlace,
  extractFloorTriangles, findFloorYAt, findFloorYStrict, upgradeTrgForSpecialLevel, patchEnvInRestartOrT4,
  decodePsxTexturesByHash, parseLevelForRender, renderPsxView, buildThps2BmpFromRgba, renderLevelPreviewBmpPair,
  buildBmp8bpp, buildSpecialLevelBmpPair,
};
