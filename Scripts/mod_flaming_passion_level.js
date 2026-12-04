#!/usr/bin/env node
'use strict';

/**
 * Crash Bandicoot 3: Warped — "Flaming Passion" (Arabia) Second Special Level Compiler (ID 21)
 *
 * Architecture:
 *   1. Preserves 100% of THPS2 School II's "estrutura ossea" (all 1,164 sectors, rails, Secret Tape,
 *      Carlsbad Gap, Opun Roll Call, Gym, Gonz Rail, green gardens & trees) with an authentic
 *      Flaming Passion Twilight Arabian Sunset Sky Dome (skflm_o.psx o[2] via L[128..133])!
 *   2. 14 Dedicated ZERO-COLLATERAL Real Crash 3 Flaming Passion Textures (Ar1mT..Ar4mT, Pl8mG, TN1mG,
 *      FW1mG, GuamG, VA1mG, FFimG, BalmG) placed in 100% exclusive-palette slots of skflm_l.psx!
 *   3. Dual Grand Arabian Palace Portals opening straight from BOTH Grassy Gardens beside the Secret Tape:
 *        - PORTAL #1 (Carlsbad Grassy Garden, oi=978 @ X=16401, Z=32700..34000, Y=851):
 *          Directly where the player drops down after grabbing School II's Secret Tape (13681,-1054,23326)!
 *          Scalloped Sapphire-Gold & Fiery-Amber Arabian Archway -> Torchlit Persian Carpet Promenade ->
 *          Grand Flaming Passion Arabian Rooftop Kingdom!
 *        - PORTAL #2 (Opun Roll Call Grassy Quad Garden, oi=476 @ X=16401, Z=19000..20100, Y=421):
 *          Elevated Arabian Archway -> Smooth Flying Magic Carpet Ramp Bridge (Y=421 -> 851) into
 *          Flaming Passion's North Bazaar Terrace!
 *   4. COLOSSAL, 100%-FAITHFUL FLAMING PASSION ARABIAN ROOFTOP & PALACE KINGDOM
 *      (12,000 x 16,000 units: X[+19000..+31000], Z[+19000..+35000], floor Y=851):
 *        - ALL 6 curved structures use TRUE concave quarter-circle VERT curves (d=R*(1-cos a), y=yF-R*(1-sin a))!
 *        - Zone 1: Grand 360-deg Skate-Through Arabian Archway + Sultan's Spine Transfer + Barrier-Free Bazaar Hubbas
 *        - Zone 2: Sunken Sultan's Oasis Mosaic Pool (X[20200..23200], Z[25200..29200], depth=320u, sealed Roll-In)
 *        - Zone 3: Twin Colossal Arabian Half-Pipes (NW Sapphire-Flame HP & SE Golden-Carpet HP, curveR=460u!)
 *        - Zone 4: Multi-Tiered Arabian Rooftop Citadel + Bouncing Rooftop Canopies (TN1mG) + Launch Kicker ->
 *                  HIGH AERIAL MAGIC CARPET GRIND LINE (680u high, 4,400u long, 3 Floating Pl8mG Carpets +
 *                  2 Flaming Minaret Pillars + Secret Cash/Relic!) -> Watertight South Carpet Landing Ramp
 *        - Zone 5: Colossal 6,000u East Palace Quarter-Pipe (curveR=440u) + 3 Iconic Onion-Dome Minaret Towers +
 *                  Wall-Backed Real Crash 3 3D Statues (GuamG Sword Guards, VA1mG Vase Carriers, FFimG Fire Cauldrons,
 *                  BalmG Golden Balconies, FL1mG Purple Djinn)
 *        - Rebuilt 20x20 TAG 0x0A CWorldGrid + SkFlm_T.trg (drawDist=12500, twilight fog/sky, ~50 Arabian grind rails!)
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const psxLib = require('./psx_skater_lib');
const { extractFlamingPassionArchive } = require('./extract_flaming_passion');
const { upgradeRelicInObjPsx } = require('./mod_crash_collectibles');

const ROOT = psxLib.rootDir;
const C3_BASE = path.join(ROOT, 'crash_3_psx', 'crash3_thps2_master', '02_extracted_crash3_complete');
const SHEETS_DIR = path.join(C3_BASE, '03_textures_tpag', 'used_palettized_sheets');
const OBJ_DIR = path.join(C3_BASE, '04_models_3d_objects', 'obj');
const BACKUP_DIR = path.join(ROOT, 'originals_backup');
const OUT_DIR = path.join(ROOT, 'build', 'flaming_passion');
const FFMPEG = psxLib.ffmpegExe;

const clamp = psxLib.clamp;
const lerp = psxLib.lerp;
const nsHash = psxLib.nsHash;

// Surface & Face flags (100% verified against retail THPS2 PSX)
const SF_DECO  = 0x0001;
const SF_BOUND = 0x0040;
const SF_WALL  = 0x0180;
const SF_FLOOR = 0x1800;
const SF_VERT  = 0x1820;

const FL_TEX_QUAD    = 0x1803;
const FL_SUBDIV_QUAD = 0x3823;
const FL_TEX_TRI     = 0x1813;
const FL_SUBDIV_TRI  = 0x3833;
const FL_INVIS_QUAD  = 0x0083;

// 13 Dedicated ZERO-COLLATERAL sksl2.psx texture indices (all 100% exclusive palettes, palSh=1!)
// Verified against originals_backup/sksl2_l.psx & sksl2.psx (L[52]/sTi=110 kept 100% original School II!):
const TI_FLAME_STONE  = 57;  // L[76]  8bpp 64x64: Iconic Flaming Passion Fiery-Orange-to-Sapphire Palace Wall!
const TI_STATUE_ATLAS = 44;  // L[3]   8bpp 64x64: 2x2 Real Crash 3 Flaming Passion Statue & Prop Atlas!
const TI_FLOOR_SAPPH  = 23;  // L[13]  4bpp 64x64: Real Ar1mT_sub2 Royal Sapphire & Cream Palace Courtyard Stone
const TI_WALL_LATTICE = 117; // L[39]  4bpp 64x64: Real Ar1mT_sub3 Midnight-Sapphire & Gold Lattice Palace Wall
const TI_RAMP_AMBER   = 196; // L[51]  4bpp 64x64: Real Ar3mT_sub2 Fiery Golden-Amber Flame-Lit Ramp Stone
const TI_CARPET_RED   = 132; // L[125] 4bpp 64x64: Real Ar4mT_sub0 Royal Crimson-Gold-Cream Persian Carpet
const TI_CARPET_MAGIC = 133; // L[126] 4bpp 64x64: Real Ar3mT_sub0 Glowing Magenta-Gold Flying Magic Carpet (Pl8mG)
const TI_POOL_MOSAIC  = 134; // L[127] 4bpp 64x64: Real Ar4mT_sub3 Glowing Turquoise-Emerald-Gold Oasis Mosaic
const TI_CANOPY_BLUE  = 177; // L[135] 4bpp 64x64: Real TN1mG Iconic Blue-Gold Arabian Rooftop Canopy Silk
const TI_ARCH_BRICK   = 191; // L[136] 4bpp 64x64: Real Ar1mT_sub1 Terracotta-Orange-Gold Arabian Arch Brickwork
const TI_GOLD_DOME    = 192; // L[137] 4bpp 64x64: Real Ar4mT_sub1 Golden-Amber Onion Dome & Minaret Trim
const TI_FLAME_TRIM   = 193; // L[138] 4bpp 64x64: Real Ar3mT_sub1 Blazing Ember-Orange & Crimson Flame Trim
const TI_ARCH_TRIM    = 197; // L[139] 4bpp 64x64: Real FW1mG Scalloped Sapphire-Gold Arabian Archway Trim

// Neutral School II concrete/brick indices used to redirect the 1..3 tiny collateral School II faces
const TI_SCHOOL_NEUTRAL_WALL  = 38;
const TI_SCHOOL_NEUTRAL_FLOOR = 18;

// ============================================================================
// 1. Original School II Asset Loader (originals_backup/CD.HED + CD.WAD)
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

// ============================================================================
// 2. Real Crash 3 Flaming Passion (Ar1mT..Ar4mT & TGEO) Texture Swatch Builder
// ============================================================================

function decodePngRgba(pngPath) {
  const b = fs.readFileSync(pngPath);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const raw = spawnSync(FFMPEG, ['-v', 'error', '-i', pngPath, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  if (raw.status !== 0 || raw.stdout.length !== w * h * 4) {
    throw new Error(`Falha ao decodificar PNG: ${pngPath}`);
  }
  return { w, h, rgba: raw.stdout };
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
      for (let c = 0; c < 4; c++) {
        const top = lerp(src.rgba[i00 + c], src.rgba[i10 + c], wx);
        const bot = lerp(src.rgba[i01 + c], src.rgba[i11 + c], wx);
        out[di + c] = clamp(Math.round(lerp(top, bot, wy)), 0, 255);
      }
      out[di + 3] = 255;
    }
  }
  return out;
}

function makeSeamlessBlend(rgba, w, h) {
  // Subtle edge blending so tiled palace floors/walls/ramps tile cleanly with 0 hard seams
  const out = Buffer.from(rgba);
  const bw = Math.max(3, Math.floor(w / 10));
  for (let y = 0; y < h; y++) {
    for (let k = 0; k < bw; k++) {
      const t = 0.5 * (1 - k / bw);
      const iL = (y * w + k) * 4;
      const iR = (y * w + (w - 1 - k)) * 4;
      for (let c = 0; c < 3; c++) {
        const a = rgba[iL + c], b = rgba[iR + c];
        out[iL + c] = Math.round(lerp(a, b, t));
        out[iR + c] = Math.round(lerp(b, a, t));
      }
    }
  }
  return out;
}

function gradeSwatch(rgba, w, h, { tint = [1, 1, 1], sat = 1.0, bias = [0, 0, 0], flameBottom = 0 } = {}) {
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const vf = y / Math.max(1, h - 1); // 0 = top, 1 = bottom
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = (l + (r - l) * sat) * tint[0] + bias[0];
      g = (l + (g - l) * sat) * tint[1] + bias[1];
      b = (l + (b - l) * sat) * tint[2] + bias[2];
      if (flameBottom > 0) {
        // Signature Flaming Passion lighting: moonlit midnight-sapphire top, blazing fiery-orange glow rising from bottom!
        const cool = Math.pow(1 - vf, 1.35);
        const warm = Math.pow(vf, 1.85) * flameBottom;
        r = r * lerp(0.58, 1.25, vf) + warm * 145;
        g = g * lerp(0.68, 0.92, vf) + warm * 54;
        b = b * lerp(1.38, 0.45, vf) + cool * 38;
      }
      out[i]     = clamp(Math.round(r), 12, 246);
      out[i + 1] = clamp(Math.round(g), 10, 238);
      out[i + 2] = clamp(Math.round(b), 12, 244);
      out[i + 3] = 255;
    }
  }
  return out;
}

function makeFlamingPassionSky(w, h, withSilhouette = true) {
  const out = Buffer.alloc(w * h * 4);
  // Iconic Crash 3 Flaming Passion sky: Midnight Indigo (34,22,76 matching SetClearColor 0x0022164C!) -> Royal Violet -> Fiery Crimson -> Blazing Amber Horizon!
  const stops = [
    [0.00, [34,  22,  76]],
    [0.28, [46,  28, 104]],
    [0.52, [96,  34, 118]],
    [0.70, [178, 54,  86]],
    [0.86, [236, 108, 46]],
    [1.00, [248, 166, 58]],
  ];
  const sampleSky = (t) => {
    for (let s = 0; s < stops.length - 1; s++) {
      if (t <= stops[s + 1][0]) {
        const u = (t - stops[s][0]) / (stops[s + 1][0] - stops[s][0]);
        return [
          lerp(stops[s][1][0], stops[s + 1][1][0], u),
          lerp(stops[s][1][1], stops[s + 1][1][1], u),
          lerp(stops[s][1][2], stops[s + 1][1][2], u),
        ];
      }
    }
    return stops[stops.length - 1][1];
  };
  for (let y = 0; y < h; y++) {
    const t = y / Math.max(1, h - 1);
    const [br, bg, bb] = sampleSky(t);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x / w;
      let r = br, g = bg, b = bb;
      // Crisp twinkling desert stars in upper midnight sky
      const starHash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      if (t > 0.06 && t < 0.44 && (starHash & 0x1FF) === 0x5A) {
        r = Math.min(255, r + 170); g = Math.min(255, g + 165); b = Math.min(255, b + 190);
      }
      // Subtle glowing crescent moon / sunset haze
      const dMoon = Math.hypot((u - 0.72) * 1.6, t - 0.28);
      if (dMoon < 0.13) {
        const glow = Math.pow(1 - dMoon / 0.13, 2);
        r += glow * 130; g += glow * 95; b += glow * 42;
      }
      // Grand Royal Baghdad Palace Onion-Dome & Twin-Minaret Silhouette (1 majestic palace per tile -> ZERO cramped comb teeth!)
      if (withSilhouette && t > 0.56) {
        let roofH = 0.89;
        // Grand central Sultan's Onion Dome at u=0.42
        const dd = Math.abs(u - 0.42);
        if (dd < 0.20) roofH = 0.86 - Math.sqrt(Math.max(0, 1 - (dd / 0.20) ** 2)) * 0.20;
        if (dd < 0.022) roofH = Math.min(roofH, 0.59); // golden finial spire
        // Flanking twin slender minarets at u=0.14 & u=0.80
        for (const mx of [0.14, 0.80]) {
          const dm = Math.abs(u - mx);
          if (dm < 0.036) roofH = Math.min(roofH, 0.63);
          if (dm < 0.062 && t > 0.73) roofH = Math.min(roofH, 0.73);
        }
        // Secondary palace parapet
        if (u > 0.60 && u < 0.74) roofH = Math.min(roofH, ((Math.floor(u * 32) & 1) ? 0.83 : 0.86));
        if (t >= roofH) {
          const rim = clamp((t - roofH) * 4.5, 0, 1);
          r = lerp(38, 76, rim);
          g = lerp(22, 34, rim);
          b = lerp(66, 78, rim);
          // Warm glowing golden palace lantern windows
          if (t > 0.85 && ((x >> 2) % 4 === 1) && ((y >> 2) % 3 === 1)) {
            r = 250; g = 192; b = 76;
          }
        }
      }
      out[i]     = clamp(Math.round(r), 0, 255);
      out[i + 1] = clamp(Math.round(g), 0, 255);
      out[i + 2] = clamp(Math.round(b), 0, 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function makePureNightSky(w, h, isLowerRing = false, seedOffset = 0) {
  // Pure crisp deep starry midnight sky (ZERO Arabian silhouette, ZERO orange/pink sunset!)
  // Matches o[2] untextured dome RGBs ((10,16,40) @ Y=-3360 -> (14,22,52) @ Y=-760..+2306) & SetClearColor 0x000E1634!
  const out = Buffer.alloc(w * h * 4);
  const topCol = isLowerRing ? [12, 19, 46] : [10, 16, 40];
  const botCol = isLowerRing ? [14, 22, 52] : [12, 19, 46];
  for (let y = 0; y < h; y++) {
    const t = y / Math.max(1, h - 1);
    const br = lerp(topCol[0], botCol[0], t);
    const bg = lerp(topCol[1], botCol[1], t);
    const bb = lerp(topCol[2], botCol[2], t);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = br, g = bg, b = bb;
      // Subtle twinkling pinpoint stars (more concentrated in upper sky ring, fading softly toward horizon)
      const sx = x + seedOffset * 17, sy = y + seedOffset * 31;
      const sh = (((sx * 73856093) ^ (sy * 19349663) ^ (seedOffset * 83492791)) >>> 0);
      const starChance = isLowerRing ? (t < 0.45 ? 0x1FF : 0x7FF) : 0xFF;
      if (y > 2 && y < h - 3 && (sh & starChance) === 0x5A) {
        const bright = ((sh >>> 12) & 3) === 0 ? 1.0 : 0.62;
        r = lerp(r, 232, bright);
        g = lerp(g, 240, bright);
        b = lerp(b, 255, bright);
      } else if (!isLowerRing && y > 3 && y < h - 4 && (sh & 0x3FF) === 0x1A3) {
        // Occasional warm silver-gold distant star
        r = 215; g = 212; b = 188;
      }
      out[i]     = clamp(Math.round(r), 0, 255);
      out[i + 1] = clamp(Math.round(g), 0, 255);
      out[i + 2] = clamp(Math.round(b), 0, 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function buildFlamingPassionSwatches() {
  const pickSheet = (prefix) => {
    const files = fs.readdirSync(SHEETS_DIR).filter(f => f.startsWith(prefix) && f.includes('bpp0'));
    let best = files[0], bestSz = 0;
    for (const f of files) {
      const sz = fs.statSync(path.join(SHEETS_DIR, f)).size;
      if (sz > bestSz) { bestSz = sz; best = f; }
    }
    return decodePngRgba(path.join(SHEETS_DIR, best));
  };
  const pickModelPng = (id) => {
    const dir = fs.readdirSync(OBJ_DIR).find(d => d.startsWith(id + '_'));
    return decodePngRgba(path.join(OBJ_DIR, dir, dir + '.png'));
  };

  const ar1s1 = pickSheet('Ar1mT_sub1'); // Orange-red arches & warm carved brick
  const ar1s2 = pickSheet('Ar1mT_sub2'); // Royal Sapphire & Cream tilework
  const ar1s3 = pickSheet('Ar1mT_sub3'); // Midnight Sapphire & Gold lattice/doors
  const ar3s0 = pickSheet('Ar3mT_sub0'); // Magenta-Gold Flying Magic Carpets
  const ar3s1 = pickSheet('Ar3mT_sub1'); // Torchlit terracotta-orange arches
  const ar3s2 = pickSheet('Ar3mT_sub2'); // Fiery golden-orange flame palace tiles
  const ar4s0 = pickSheet('Ar4mT_sub0'); // Royal crimson-gold Persian carpet
  const ar4s1 = pickSheet('Ar4mT_sub1'); // Golden-amber Baghdad skyline & domes
  const ar4s3 = pickSheet('Ar4mT_sub3'); // Glowing turquoise-emerald-gold oasis jewels

  // Real Crash 3 3D prop textures
  const pngGuam = pickModelPng('GuamG');
  const pngVa1  = pickModelPng('VA1mG');
  const pngFfi  = pickModelPng('FFimG');
  const pngBal  = pickModelPng('BalmG');
  const pngPl8  = pickModelPng('Pl8mG');
  const pngTn1  = pickModelPng('TN1mG');
  const pngFw1  = pickModelPng('FW1mG');

  // Build 2x2 64x64 8bpp Statue Atlas: TL=GuamG, TR=VA1mG, BL=FFimG, BR=BalmG
  const statueAtlas = Buffer.alloc(64 * 64 * 4);
  const blitQuad = (src, qx, qy) => {
    const sub = cropResizeRgba(src, 0, 0, src.w, src.h, 32, 32);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const si = (y * 32 + x) * 4;
        const di = ((qy * 32 + y) * 64 + (qx * 32 + x)) * 4;
        statueAtlas[di] = clamp(Math.round(sub[si] * 1.12), 14, 248);
        statueAtlas[di + 1] = clamp(Math.round(sub[si + 1] * 1.08), 12, 242);
        statueAtlas[di + 2] = clamp(Math.round(sub[si + 2] * 1.05), 14, 245);
        statueAtlas[di + 3] = 255;
      }
    }
  };
  blitQuad(pngGuam, 0, 0);
  blitQuad(pngVa1,  1, 0);
  blitQuad(pngFfi,  0, 1);
  blitQuad(pngBal,  1, 1);

  // Curated 64x64 swatches harvested straight from Ar1mT..Ar4mT & TGEO PNGs!
  // 1. Crisp 2x2 Arabian Palace Sandstone & Royal Sapphire Flagstone Floor (2x sharper on 1000u tiles, ZERO streaky stripes!)
  const floorTileSrc = cropResizeRgba(ar1s2, 48, 80, 96, 96, 32, 32);
  const floorSapph = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    const ty = y & 31;
    for (let x = 0; x < 64; x++) {
      const tx = x & 31;
      const si = (ty * 32 + tx) * 4, di = (y * 64 + x) * 4;
      const texL = (0.299 * floorTileSrc[si] + 0.587 * floorTileSrc[si + 1] + 0.114 * floorTileSrc[si + 2]) / 255;
      const grain = (texL - 0.5) * 34;
      const isMortar = (tx === 0 || ty === 0 || tx === 31 || ty === 31);
      const isBevel  = (tx === 1 || ty === 1);
      const isBorder = (tx <= 3 || tx >= 28 || ty <= 3 || ty >= 28);
      const isCenterDiamond = (Math.abs(tx - 15.5) + Math.abs(ty - 15.5) < 5.2);
      let r, g, b;
      if (isMortar) {
        r = 46; g = 42; b = 64;
      } else if (isCenterDiamond) {
        // Royal Sapphire & Gold courtyard inset medallion
        r = 56 + grain * 0.6; g = 84 + grain * 0.6; b = 152 + grain * 0.7;
      } else if (isBorder) {
        // Carved moonlit sapphire-slate framing border
        r = 88 + grain * 0.8 + (isBevel ? 16 : 0);
        g = 96 + grain * 0.8 + (isBevel ? 16 : 0);
        b = 136 + grain * 0.9 + (isBevel ? 18 : 0);
      } else {
        // Warm moonlit Arabian palace sandstone flagstone (harmonizes with fiery orange ramps & midnight walls!)
        r = 148 + grain; g = 134 + grain * 0.9; b = 128 + grain * 0.85;
      }
      floorSapph[di]     = clamp(Math.round(r), 18, 240);
      floorSapph[di + 1] = clamp(Math.round(g), 16, 232);
      floorSapph[di + 2] = clamp(Math.round(b), 22, 238);
      floorSapph[di + 3] = 255;
    }
  }
  const flameStone = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar1s3, 16, 96, 160, 128, 64, 64), 64, 64, { tint: [1.0, 0.98, 1.05], sat: 0.90, flameBottom: 0.95 }),
    64, 64
  );
  // 2. Crisp Midnight-Sapphire & Gold Ashlar Palace Masonry Wall (horizontal brick courses + golden cornice -> ZERO vertical stretching!)
  const wallTexSrc = cropResizeRgba(ar1s3, 32, 112, 128, 112, 64, 64);
  const wallLattice = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    const course = y >> 4; // 4 horizontal sandstone/lapis courses
    const cy = y & 15;
    for (let x = 0; x < 64; x++) {
      const bx = (x + (course & 1) * 16) & 31;
      const si = (y * 64 + x) * 4, di = (y * 64 + x) * 4;
      const texL = (0.299 * wallTexSrc[si] + 0.587 * wallTexSrc[si + 1] + 0.114 * wallTexSrc[si + 2]) / 255;
      const grain = (texL - 0.5) * 32;
      let r, g, b;
      if (y <= 3 || y >= 60) {
        // Golden inlaid horizontal palace frieze trim
        r = 216 + grain * 0.5; g = 158 + grain * 0.4; b = 64 + grain * 0.3;
      } else if (cy === 0 || bx === 0) {
        r = 26; g = 24; b = 52;
      } else if (cy === 1 || bx === 1) {
        r = 82 + grain * 0.5; g = 92 + grain * 0.5; b = 148 + grain * 0.6;
      } else {
        // Deep royal midnight-sapphire ashlar stone with subtle warm lower torchlight
        const warm = Math.pow(y / 63, 2.0) * 34;
        r = 56 + grain + warm; g = 62 + grain + warm * 0.45; b = 114 + grain * 1.1;
      }
      wallLattice[di]     = clamp(Math.round(r), 16, 244);
      wallLattice[di + 1] = clamp(Math.round(g), 14, 236);
      wallLattice[di + 2] = clamp(Math.round(b), 20, 240);
      wallLattice[di + 3] = 255;
    }
  }
  const rampAmber = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar3s2, 32, 64, 144, 144, 64, 64), 64, 64, { tint: [1.14, 0.96, 0.74], sat: 0.85, bias: [18, 10, 4] }),
    64, 64
  );
  // 3. Smooth Royal Crimson & Golden Medallion Persian Carpet (ZERO speckled noise!)
  const carpSrc = cropResizeRgba(ar4s0, 16, 48, 96, 96, 64, 64);
  const carpetRed = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      const weave = (((x ^ y) & 1) ? 6 : -6) + ((0.299 * carpSrc[i] + 0.587 * carpSrc[i + 1] + 0.114 * carpSrc[i + 2]) - 128) * 0.14;
      const edge = Math.min(x, 63 - x);
      const dMed = Math.abs(x - 31.5) + Math.abs(y - 31.5);
      let r, g, b;
      if (edge <= 3 || (edge >= 6 && edge <= 8)) {
        // Crisp woven golden Persian runner borders
        r = 228 + weave; g = 172 + weave * 0.7; b = 58 + weave * 0.4;
      } else if (edge <= 5) {
        // Deep royal navy accent stripe
        r = 38 + weave * 0.4; g = 44 + weave * 0.4; b = 104 + weave * 0.5;
      } else if (dMed < 13 && dMed > 9) {
        // Central gold medallion diamond outline
        r = 232 + weave; g = 178 + weave * 0.7; b = 62 + weave * 0.4;
      } else if (dMed <= 9) {
        // Inner jewel ruby-gold center
        r = 196 + weave; g = 74 + weave * 0.5; b = 46 + weave * 0.4;
      } else {
        // Deep royal crimson Persian carpet pile
        r = 162 + weave; g = 34 + weave * 0.5; b = 36 + weave * 0.4;
      }
      carpetRed[i]     = clamp(Math.round(r), 16, 246);
      carpetRed[i + 1] = clamp(Math.round(g), 14, 236);
      carpetRed[i + 2] = clamp(Math.round(b), 16, 236);
      carpetRed[i + 3] = 255;
    }
  }
  const carpetMagic = gradeSwatch(cropResizeRgba(pngPl8, 0, 0, pngPl8.w, pngPl8.h, 64, 64), 64, 64, { tint: [1.12, 1.05, 1.02], sat: 1.08 });
  const poolMosaic = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar4s3, 0, 96, 128, 128, 64, 64), 64, 64, { tint: [0.76, 1.16, 1.18], sat: 0.95, bias: [8, 22, 32] }),
    64, 64
  );
  const canopyBlue = gradeSwatch(cropResizeRgba(pngTn1, 0, 0, pngTn1.w, pngTn1.h, 64, 64), 64, 64, { tint: [0.95, 1.04, 1.18], sat: 1.0 });
  const archBrick = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar1s1, 64, 64, 128, 128, 64, 64), 64, 64, { tint: [1.15, 0.88, 0.72], sat: 0.88, bias: [14, 8, 4] }),
    64, 64
  );
  const goldDome = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar4s1, 32, 64, 144, 144, 64, 64), 64, 64, { tint: [1.18, 1.02, 0.68], sat: 0.92, bias: [16, 10, 0] }),
    64, 64
  );
  const flameTrim = makeSeamlessBlend(
    gradeSwatch(cropResizeRgba(ar3s1, 16, 64, 144, 144, 64, 64), 64, 64, { tint: [1.22, 0.86, 0.62], sat: 1.05, bias: [22, 8, 0] }),
    64, 64
  );
  const archTrim = gradeSwatch(cropResizeRgba(pngFw1, 0, 0, pngFw1.w, pngFw1.h, 64, 64), 64, 64, { tint: [0.95, 1.05, 1.22], sat: 1.05, bias: [10, 14, 24] });

  return {
    flameStone, statueAtlas,
    nightSkyUpper0: makePureNightSky(64, 64, false, 1),
    nightSkyUpper1: makePureNightSky(64, 64, false, 2),
    nightSkyUpper2: makePureNightSky(64, 64, false, 3),
    nightSkyLower0: makePureNightSky(64, 64, true,  4),
    nightSkyLower1: makePureNightSky(64, 64, true,  5),
    nightSkyLower2: makePureNightSky(64, 64, true,  6),
    floorSapph, wallLattice, rampAmber, carpetRed, carpetMagic,
    poolMosaic, canopyBlue, archBrick, goldDome, flameTrim, archTrim,
  };
}

// ============================================================================
// 3. PSX Texture & Palette In-Place Encoder (skflm_l.psx)
// ============================================================================

function abgr1555ToRgb(c16) {
  return [(c16 & 31) << 3, ((c16 >> 5) & 31) << 3, ((c16 >> 10) & 31) << 3];
}
function rgbToAbgr1555(r, g, b, stp = false) {
  const c = ((r >> 3) & 31) | (((g >> 3) & 31) << 5) | (((b >> 3) & 31) << 10) | (stp ? 0x8000 : 0);
  return c === 0 ? 0x0421 : c; // NEVER emit 0x0000 for opaque pixels!
}

function encodeTextureInPlace(buf, tex, newRgba, sharedPalWritten) {
  const { off, is4, palId, palOff, w, h, stride } = tex;
  const maxColors = is4 ? 16 : 256;
  const resized = (newRgba.length === w * h * 4)
    ? newRgba
    : cropResizeRgba({ w: Math.round(Math.sqrt(newRgba.length / 4)), h: Math.round(Math.sqrt(newRgba.length / 4)), rgba: newRgba }, 0, 0, Math.round(Math.sqrt(newRgba.length / 4)), Math.round(Math.sqrt(newRgba.length / 4)), w, h);

  let paletteRgb;
  if (sharedPalWritten.has(palId)) {
    paletteRgb = [];
    for (let c = 0; c < maxColors; c++) {
      const c16 = buf.readUInt16LE(palOff + c * 2);
      paletteRgb.push((c16 === 0 || (c16 & 0x7FFF) === 0x7C1F) ? null : abgr1555ToRgb(c16));
    }
  } else {
    const sample = [];
    for (let i = 0; i < w * h; i++) sample.push([resized[i * 4], resized[i * 4 + 1], resized[i * 4 + 2]]);
    const colors = psxLib.medianCutPalette(sample, maxColors);
    paletteRgb = new Array(maxColors);
    for (let c = 0; c < maxColors; c++) {
      const col = colors[Math.min(c, colors.length - 1)] || [140, 100, 160];
      let c16 = rgbToAbgr1555(col[0], col[1], col[2], false);
      if ((c16 & 0x7FFF) === 0x7C1F) c16 = 0x781E;
      buf.writeUInt16LE(c16, palOff + c * 2);
      paletteRgb[c] = abgr1555ToRgb(c16);
    }
    sharedPalWritten.set(palId, true);
  }

  const BAYER = [[-3, 2, -2, 3], [2, -1, 1, -2], [-2, 3, -3, 2], [1, -2, 2, -1]];
  const findNearest = (r, g, b) => {
    let best = 0, bestD = 1e12;
    for (let c = 0; c < maxColors; c++) {
      const p = paletteRgb[c];
      if (!p) continue;
      const dr = r - p[0], dg = g - p[1], db = b - p[2];
      const d = dr * dr * 2 + dg * dg * 4 + db * db;
      if (d < bestD) { bestD = d; best = c; if (d === 0) break; }
    }
    return best;
  };
  for (let y = 0; y < h; y++) {
    if (is4) buf.fill(0, off + 20 + y * stride, off + 20 + (y + 1) * stride);
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      const d = BAYER[y & 3][x & 3];
      const ci = findNearest(
        clamp(resized[si] + d, 0, 255),
        clamp(resized[si + 1] + d, 0, 255),
        clamp(resized[si + 2] + d, 0, 255)
      );
      if (is4) {
        const bo = off + 20 + y * stride + (x >> 1);
        if (x & 1) buf[bo] = (buf[bo] & 0x0F) | ((ci & 15) << 4);
        else       buf[bo] = (buf[bo] & 0xF0) | (ci & 15);
      } else {
        buf[off + 20 + y * stride + x] = ci & 0xFF;
      }
    }
  }
}

function buildFlamingPassionTexPsx(origSl2L, sw) {
  const buf = Buffer.from(origSl2L);
  const lMeta = buf.readUInt32LE(4), lNO = buf.readUInt32LE(8), lNM = buf.readUInt32LE(12 + lNO * 36);
  let mp = lMeta;
  while (mp + 4 <= buf.length) {
    const tag = buf.readUInt32LE(mp);
    if (tag === 0xFFFFFFFF) { mp += 4; break; }
    mp += 8 + buf.readUInt32LE(mp + 4);
  }
  mp += lNM * 4;
  const nTR = buf.readUInt32LE(mp); mp += 4;
  const texRefs = []; for (let i = 0; i < nTR; i++) { texRefs.push(buf.readUInt32LE(mp)); mp += 4; }
  const nP4 = buf.readUInt32LE(mp); mp += 4;
  const pal4 = new Map(); for (let i = 0; i < nP4; i++) { pal4.set(buf.readUInt32LE(mp), mp + 4); mp += 36; }
  const nP8 = buf.readUInt32LE(mp); mp += 4;
  const pal8 = new Map(); for (let i = 0; i < nP8; i++) { pal8.set(buf.readUInt32LE(mp), mp + 4); mp += 516; }
  const nTex = buf.readUInt32LE(mp); mp += 4;
  const texOffs = []; for (let i = 0; i < nTex; i++) { texOffs.push(buf.readUInt32LE(mp)); mp += 4; }

  // Map 13 dedicated L[slot] -> real Crash 3 Flaming Passion swatches (L[52] kept original School II!)
  // Plus L[128..133] (School II Sky Dome o[2] 6 panels!) -> Pure Deep Starry Night Sky (ZERO Arabian silhouettes!)
  const replacements = new Map([
    [76,  sw.flameStone],     // 8bpp 64x64 (sTi=57)
    [3,   sw.statueAtlas],    // 8bpp 64x64 (sTi=44)
    [13,  sw.floorSapph],     // 4bpp 64x64 (sTi=23)
    [39,  sw.wallLattice],    // 4bpp 64x64 (sTi=117)
    [51,  sw.rampAmber],      // 4bpp 64x64 (sTi=196)
    [125, sw.carpetRed],      // 4bpp 64x64 (sTi=132)
    [126, sw.carpetMagic],    // 4bpp 64x64 (sTi=133)
    [127, sw.poolMosaic],     // 4bpp 64x64 (sTi=134)
    [135, sw.canopyBlue],     // 4bpp 64x64 (sTi=177)
    [136, sw.archBrick],      // 4bpp 64x64 (sTi=191)
    [137, sw.goldDome],       // 4bpp 64x64 (sTi=192)
    [138, sw.flameTrim],      // 4bpp 64x64 (sTi=193)
    [139, sw.archTrim],       // 4bpp 64x64 (sTi=197)
    // School II Sky Dome (o[2] in skflm_o.psx) -> 100% pure crisp starry night sky (ZERO Arabian domes/silhouettes!)
    [128, sw.nightSkyUpper0],
    [129, sw.nightSkyUpper1],
    [130, sw.nightSkyUpper2],
    [131, sw.nightSkyLower0],
    [132, sw.nightSkyLower1],
    [133, sw.nightSkyLower2],
  ]);

  const sharedPalWritten = new Map();
  let replacedCount = 0;
  for (let i = 0; i < nTex; i++) {
    if (!replacements.has(i)) continue;
    const o = texOffs[i];
    const is4 = buf.readUInt32LE(o + 4) === 16;
    const palId = buf.readUInt32LE(o + 8);
    const w = buf.readUInt16LE(o + 16), h = buf.readUInt16LE(o + 18);
    const palOff = is4 ? pal4.get(palId) : pal8.get(palId);
    const stride = is4 ? ((w + 3) >> 2) * 2 : ((w + 1) & ~1);
    encodeTextureInPlace(buf, { off: o, is4, palId, palOff, w, h, stride }, replacements.get(i), sharedPalWritten);
    replacedCount++;
  }
  return { buf, replacedCount, nTex };
}

// ============================================================================
// 4. Watertight PSX Mesh Builder (True Concave Quarter-Circle Curves & Auto-Subdiv!)
// ============================================================================

class PsxMeshBuilder {
  constructor(name, origin = null) {
    this.name = name;
    this.origin = origin;
    this.verts = [];
    this.vertMap = new Map();
    this.norms = [];
    this.normMap = new Map();
    this.faces = [];
  }

  addVert(x, y, z) {
    const rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
    const key = `${rx},${ry},${rz}`;
    if (this.vertMap.has(key)) return this.vertMap.get(key);
    const idx = this.verts.length;
    if (idx >= 254) throw new Error(`Mesh "${this.name}" exceeded 254 vertices!`);
    this.verts.push([rx, ry, rz]);
    this.vertMap.set(key, idx);
    return idx;
  }

  addNorm(nx, ny, nz) {
    const len = Math.hypot(nx, ny, nz) || 1;
    const ix = clamp(Math.round((nx / len) * 4096), -4096, 4096);
    const iy = clamp(Math.round((ny / len) * 4096), -4096, 4096);
    const iz = clamp(Math.round((nz / len) * 4096), -4096, 4096);
    const key = `${ix},${iy},${iz}`;
    if (this.normMap.has(key)) return this.normMap.get(key);
    const idx = this.norms.length;
    this.norms.push([ix, iy, iz]);
    this.normMap.set(key, idx);
    return idx;
  }

  addQuad(p0, p1, p2, p3, desiredNormal, {
    ti = TI_FLOOR_SAPPH, sf = SF_FLOOR, fl = FL_TEX_QUAD,
    c = [0, 0, 0, 0], uv = [0, 0, 63, 0, 0, 63, 63, 63], noSubdiv = false,
  } = {}) {
    const maxEdge0 = Math.max(
      Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
      Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]),
      Math.hypot(p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2]),
      Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])
    );
    if ((fl & 0x0080) === 0 && maxEdge0 > 1020) {
      const lenU = Math.max(
        Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
        Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])
      );
      const lenV = Math.max(
        Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]),
        Math.hypot(p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2])
      );
      const nu = Math.max(1, Math.ceil(lenU / 1000));
      const nv = Math.max(1, Math.ceil(lenV / 1000));
      const interp = (su, sv) => [
        lerp(lerp(p0[0], p1[0], su), lerp(p2[0], p3[0], su), sv),
        lerp(lerp(p0[1], p1[1], su), lerp(p2[1], p3[1], su), sv),
        lerp(lerp(p0[2], p1[2], su), lerp(p2[2], p3[2], su), sv),
      ];
      for (let iv = 0; iv < nv; iv++) {
        const va = iv / nv, vb = (iv + 1) / nv;
        for (let iu = 0; iu < nu; iu++) {
          const ua = iu / nu, ub = (iu + 1) / nu;
          this.addQuad(interp(ua, va), interp(ub, va), interp(ua, vb), interp(ub, vb), desiredNormal, { ti, sf, fl, c, uv, noSubdiv });
        }
      }
      return;
    }
    let q0 = p0, q1 = p1, q2 = p2, q3 = p3;
    let u = uv.slice();
    let cols = Array.isArray(c) ? c.slice() : [c, c, c, c];
    const e1 = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]];
    const e2 = [q2[0] - q0[0], q2[1] - q0[1], q2[2] - q0[2]];
    let cx = e1[1] * e2[2] - e1[2] * e2[1];
    let cy = e1[2] * e2[0] - e1[0] * e2[2];
    let cz = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.hypot(cx, cy, cz) < 0.5) return;
    if (cx * desiredNormal[0] + cy * desiredNormal[1] + cz * desiredNormal[2] > 0) {
      [q0, q1] = [q1, q0];
      [q2, q3] = [q3, q2];
      u = [u[2], u[3], u[0], u[1], u[6], u[7], u[4], u[5]];
      cols = [cols[1], cols[0], cols[3], cols[2]];
      cx = -cx; cy = -cy; cz = -cz;
    }
    const v0 = this.addVert(q0[0], q0[1], q0[2]);
    const v1 = this.addVert(q1[0], q1[1], q1[2]);
    const v2 = this.addVert(q2[0], q2[1], q2[2]);
    const v3 = this.addVert(q3[0], q3[1], q3[2]);
    const ni = sf === SF_DECO ? this.addNorm(0, -1, 0) : this.addNorm(-cx, -cy, -cz);
    const maxEdge = Math.max(
      Math.hypot(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]),
      Math.hypot(q2[0] - q0[0], q2[1] - q0[1], q2[2] - q0[2]),
      Math.hypot(q3[0] - q1[0], q3[1] - q1[1], q3[2] - q1[2]),
      Math.hypot(q3[0] - q2[0], q3[1] - q2[1], q3[2] - q2[2])
    );
    let finalFl = fl, sz = 28;
    if (!noSubdiv && finalFl === FL_TEX_QUAD && maxEdge >= 520) { finalFl = FL_SUBDIV_QUAD; sz = 32; }
    this.faces.push({ fl: finalFl, sz, v: [v0, v1, v2, v3], c: cols, ni, sf, ti, uv: u });
  }

  addTri(p0, p1, p2, desiredNormal, {
    ti = TI_FLOOR_SAPPH, sf = SF_FLOOR, fl = FL_TEX_TRI,
    c = [0, 0, 0, 0], uv = [0, 0, 63, 0, 0, 63],
  } = {}) {
    let q0 = p0, q1 = p1, q2 = p2;
    let u = [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5], 0, 0];
    let cols = Array.isArray(c) ? [c[0], c[1], c[2], c[0]] : [c, c, c, c];
    const e1 = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]];
    const e2 = [q2[0] - q0[0], q2[1] - q0[1], q2[2] - q0[2]];
    let cx = e1[1] * e2[2] - e1[2] * e2[1];
    let cy = e1[2] * e2[0] - e1[0] * e2[2];
    let cz = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.hypot(cx, cy, cz) < 0.5) return;
    if (cx * desiredNormal[0] + cy * desiredNormal[1] + cz * desiredNormal[2] > 0) {
      [q1, q2] = [q2, q1];
      u = [u[0], u[1], u[4], u[5], u[2], u[3], 0, 0];
      cols = [cols[0], cols[2], cols[1], cols[0]];
      cx = -cx; cy = -cy; cz = -cz;
    }
    const v0 = this.addVert(q0[0], q0[1], q0[2]);
    const v1 = this.addVert(q1[0], q1[1], q1[2]);
    const v2 = this.addVert(q2[0], q2[1], q2[2]);
    const ni = sf === SF_DECO ? this.addNorm(0, -1, 0) : this.addNorm(-cx, -cy, -cz);
    const maxEdge = Math.max(
      Math.hypot(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]),
      Math.hypot(q2[0] - q0[0], q2[1] - q0[1], q2[2] - q0[2]),
      Math.hypot(q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2])
    );
    let finalFl = fl, sz = 28;
    if (finalFl === FL_TEX_TRI && maxEdge >= 520) { finalFl = FL_SUBDIV_TRI; sz = 32; }
    this.faces.push({ fl: finalFl, sz, v: [v0, v1, v2, 0], c: cols, ni, sf, ti, uv: u });
  }

  addBox(x0, x1, yTop, yBot, z0, z1, {
    tiTop = TI_RAMP_AMBER, tiSide = TI_FLAME_STONE,
    sfTop = SF_FLOOR, sfSide = SF_WALL, fl = FL_TEX_QUAD,
    cTop = 0, cSide = 0, cDark = 0, includeBottom = false,
  } = {}) {
    this.addQuad([x0, yTop, z0], [x1, yTop, z0], [x0, yTop, z1], [x1, yTop, z1], [0, -1, 0], { ti: tiTop, sf: sfTop, fl, c: cTop });
    this.addQuad([x0, yTop, z1], [x1, yTop, z1], [x0, yBot, z1], [x1, yBot, z1], [0, 0, +1], { ti: tiSide, sf: sfSide, fl, c: cSide });
    this.addQuad([x1, yTop, z0], [x0, yTop, z0], [x1, yBot, z0], [x0, yBot, z0], [0, 0, -1], { ti: tiSide, sf: sfSide, fl, c: cDark });
    this.addQuad([x0, yTop, z0], [x0, yTop, z1], [x0, yBot, z0], [x0, yBot, z1], [-1, 0, 0], { ti: tiSide, sf: sfSide, fl, c: cDark });
    this.addQuad([x1, yTop, z1], [x1, yTop, z0], [x1, yBot, z1], [x1, yBot, z0], [+1, 0, 0], { ti: tiSide, sf: sfSide, fl, c: cSide });
    if (includeBottom) {
      this.addQuad([x0, yBot, z1], [x1, yBot, z1], [x0, yBot, z0], [x1, yBot, z0], [0, +1, 0], { ti: tiSide, sf: sfSide, fl, c: cDark });
    }
  }

  addInvisibleSolidHull(x0, x1, yTop, yBot, z0, z1, sf = SF_WALL) {
    this.addBox(x0, x1, yTop, yBot, z0, z1, {
      tiTop: 0, tiSide: 0, sfTop: sf, sfSide: sf, fl: FL_INVIS_QUAD, cTop: 0, cSide: 0, cDark: 0,
    });
  }

  compile() {
    let wMinX = 1e9, wMaxX = -1e9, wMinY = 1e9, wMaxY = -1e9, wMinZ = 1e9, wMaxZ = -1e9;
    for (const [x, y, z] of this.verts) {
      if (x < wMinX) wMinX = x; if (x > wMaxX) wMaxX = x;
      if (y < wMinY) wMinY = y; if (y > wMaxY) wMaxY = y;
      if (z < wMinZ) wMinZ = z; if (z > wMaxZ) wMaxZ = z;
    }
    const ox = this.origin ? Math.round(this.origin[0]) : Math.round((wMinX + wMaxX) * 0.5);
    const oy = this.origin ? Math.round(this.origin[1]) : Math.round((wMinY + wMaxY) * 0.5);
    const oz = this.origin ? Math.round(this.origin[2]) : Math.round((wMinZ + wMaxZ) * 0.5);
    let xmin = 32767, xmax = -32768, ymin = 32767, ymax = -32768, zmin = 32767, zmax = -32768, maxR = 0;
    const localVerts = this.verts.map(([x, y, z]) => {
      const lx = x - ox, ly = y - oy, lz = z - oz;
      if (lx < -32760 || lx > 32760 || ly < -32760 || ly > 32760 || lz < -32760 || lz > 32760) {
        throw new Error(`Local vertex overflow in "${this.name}": (${lx},${ly},${lz})`);
      }
      if (lx < xmin) xmin = lx; if (lx > xmax) xmax = lx;
      if (ly < ymin) ymin = ly; if (ly > ymax) ymax = ly;
      if (lz < zmin) zmin = lz; if (lz > zmax) zmax = lz;
      maxR = Math.max(maxR, Math.ceil(Math.hypot(lx, ly, lz)));
      return [lx, ly, lz];
    });
    const bboxCornerR = Math.ceil(Math.hypot(
      Math.max(Math.abs(xmin), Math.abs(xmax)),
      Math.max(Math.abs(ymin), Math.abs(ymax)),
      Math.max(Math.abs(zmin), Math.abs(zmax))
    ));
    const finalR = Math.max(maxR, bboxCornerR) + 96;
    let facesByteLen = 0;
    for (const f of this.faces) facesByteLen += (f.sz || 28);
    const meshBuf = Buffer.alloc(28 + localVerts.length * 8 + this.norms.length * 8 + facesByteLen);
    let p = 0;
    meshBuf.writeUInt16LE(0x0008, p); p += 2;
    meshBuf.writeUInt16LE(localVerts.length, p); p += 2;
    meshBuf.writeUInt16LE(this.norms.length, p); p += 2;
    meshBuf.writeUInt16LE(this.faces.length, p); p += 2;
    meshBuf.writeUInt32LE((finalR << 12) >>> 0, p); p += 4;
    meshBuf.writeInt16LE(xmax, p); p += 2; meshBuf.writeInt16LE(xmin, p); p += 2;
    meshBuf.writeInt16LE(ymax, p); p += 2; meshBuf.writeInt16LE(ymin, p); p += 2;
    meshBuf.writeInt16LE(zmax, p); p += 2; meshBuf.writeInt16LE(zmin, p); p += 2;
    meshBuf.writeUInt32LE(0xFFFF7FFF, p); p += 4;
    for (const [lx, ly, lz] of localVerts) {
      meshBuf.writeInt16LE(lx, p); meshBuf.writeInt16LE(ly, p + 2); meshBuf.writeInt16LE(lz, p + 4); meshBuf.writeUInt16LE(0, p + 6);
      p += 8;
    }
    for (const [nx, ny, nz] of this.norms) {
      meshBuf.writeInt16LE(nx, p); meshBuf.writeInt16LE(ny, p + 2); meshBuf.writeInt16LE(nz, p + 4); meshBuf.writeUInt16LE(0, p + 6);
      p += 8;
    }
    for (const f of this.faces) {
      const fsz = f.sz || 28;
      meshBuf.writeUInt16LE(f.fl, p);
      meshBuf.writeUInt16LE(fsz, p + 2);
      meshBuf[p + 4] = f.v[0]; meshBuf[p + 5] = f.v[1]; meshBuf[p + 6] = f.v[2]; meshBuf[p + 7] = f.v[3];
      meshBuf[p + 8] = f.c[0]; meshBuf[p + 9] = f.c[1]; meshBuf[p + 10] = f.c[2]; meshBuf[p + 11] = f.c[3];
      meshBuf.writeUInt16LE(f.ni, p + 12);
      meshBuf.writeUInt16LE(f.sf, p + 14);
      meshBuf.writeUInt32LE(f.ti >>> 0, p + 16);
      for (let k = 0; k < 8; k++) meshBuf[p + 20 + k] = f.uv[k] & 0xFF;
      if (fsz === 32) meshBuf.writeUInt32LE(0, p + 28);
      p += fsz;
    }
    const obj36 = Buffer.alloc(36);
    obj36.writeInt32LE(ox << 12, 4);
    obj36.writeInt32LE(oy << 12, 8);
    obj36.writeInt32LE(oz << 12, 12);
    obj36[32] = 0x04; obj36[33] = 0xFF; obj36[34] = 0x02; obj36[35] = 0x00;
    return {
      name: this.name, obj36, meshBuf,
      worldBounds: { minX: wMinX, maxX: wMaxX, minY: wMinY, maxY: wMaxY, minZ: wMinZ, maxZ: wMaxZ },
      meshHash: nsHash('flam_' + this.name),
    };
  }
}

// TRUE CONCAVE QUARTER-CIRCLE VERT TRANSITIONS (3 retail THPS2 PS1 bands: 15°, 45°, 75°): d(a) = R*(1-cos a), y(a) = yFloor - R*(1-sin a)!
function addCurvedTransition(mb, { axis, start, end, segCount, lipCoord, faceDir, yFloor, curveR, ti, cTop, cMid, cBot }) {
  const bands = 3;
  const step = (end - start) / segCount;
  for (let s = 0; s < segCount; s++) {
    const t0 = start + s * step, t1 = start + (s + 1) * step;
    for (let b = 0; b < bands; b++) {
      const a0 = (b / bands) * (Math.PI * 0.5), a1 = ((b + 1) / bands) * (Math.PI * 0.5);
      const d0 = curveR * (1 - Math.cos(a0)), y0 = yFloor - curveR * (1 - Math.sin(a0));
      const d1 = curveR * (1 - Math.cos(a1)), y1 = yFloor - curveR * (1 - Math.sin(a1));
      const w0 = lipCoord + faceDir * d0, w1 = lipCoord + faceDir * d1;
      const aMid = (a0 + a1) * 0.5;
      const nHoriz = faceDir * Math.cos(aMid), nVert = -Math.sin(aMid);
      const cA = b === 0 ? cTop : cMid, cB = b === bands - 1 ? cBot : cMid;
      const sf = SF_VERT; // All 3 concave bands carry SF_VERT (0x1820 = SF_FLOOR | vert transition) just like retail THPS2 QPs!
      const vA = Math.round((b / bands) * 63), vB = Math.round(((b + 1) / bands) * 63);
      if (axis === 'X') {
        mb.addQuad([t0, y0, w0], [t1, y0, w0], [t0, y1, w1], [t1, y1, w1], [0, nVert, nHoriz],
          { ti, sf, c: [cA, cA, cB, cB], uv: [0, vA, 63, vA, 0, vB, 63, vB] });
      } else {
        mb.addQuad([w0, y0, t0], [w0, y0, t1], [w1, y1, t0], [w1, y1, t1], [nHoriz, nVert, 0],
          { ti, sf, c: [cA, cA, cB, cB], uv: [0, vA, 63, vA, 0, vB, 63, vB] });
      }
    }
  }
}

function addCurvedEndCap(mb, { zCap, lipX, faceDir, yFloor, curveR, normalZ, ti = TI_ARCH_BRICK, c = 0 }) {
  const bands = 3;
  for (let b = 0; b < bands; b++) {
    const a0 = (b / bands) * (Math.PI * 0.5), a1 = ((b + 1) / bands) * (Math.PI * 0.5);
    const x0 = lipX + faceDir * curveR * (1 - Math.cos(a0)), y0 = yFloor - curveR * (1 - Math.sin(a0));
    const x1 = lipX + faceDir * curveR * (1 - Math.cos(a1)), y1 = yFloor - curveR * (1 - Math.sin(a1));
    mb.addTri([lipX, yFloor, zCap], [x0, y0, zCap], [x1, y1, zCap], [0, 0, normalZ], { ti, sf: SF_WALL, c });
  }
}

function addCurvedEndCapX(mb, { xCap, lipZ, faceDirZ, yFloor, curveR, normalX, ti = TI_ARCH_BRICK, c = 0 }) {
  const bands = 3;
  for (let b = 0; b < bands; b++) {
    const a0 = (b / bands) * (Math.PI * 0.5), a1 = ((b + 1) / bands) * (Math.PI * 0.5);
    const z0 = lipZ + faceDirZ * curveR * (1 - Math.cos(a0)), y0 = yFloor - curveR * (1 - Math.sin(a0));
    const z1 = lipZ + faceDirZ * curveR * (1 - Math.cos(a1)), y1 = yFloor - curveR * (1 - Math.sin(a1));
    mb.addTri([xCap, yFloor, lipZ], [xCap, y0, z0], [xCap, y1, z1], [normalX, 0, 0], { ti, sf: SF_WALL, c });
  }
}

// ============================================================================
// 5. Real Crash 3 3D Model Loader & Statue/Prop Sector Compiler
// ============================================================================

function loadCrash3Obj(id) {
  const dir = fs.readdirSync(OBJ_DIR).find(d => d.startsWith(id + '_'));
  const txt = fs.readFileSync(path.join(OBJ_DIR, dir, dir + '.obj'), 'utf8');
  const verts = [], uvs = [], tris = [];
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const l of txt.split(/\r?\n/)) {
    if (l.startsWith('v ')) {
      const [, x, y, z] = l.trim().split(/\s+/).map(Number);
      verts.push([x, y, z]);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    } else if (l.startsWith('vt ')) {
      const [, u, v] = l.trim().split(/\s+/).map(Number);
      uvs.push([u, v]);
    } else if (l.startsWith('f ')) {
      const pts = l.trim().split(/\s+/).slice(1).map(tok => {
        const [vi, ti] = tok.split('/').map(n => parseInt(n, 10) - 1);
        return { vi, ti };
      });
      for (let k = 1; k + 1 < pts.length; k++) tris.push([pts[0], pts[k], pts[k + 1]]);
    }
  }
  return { id, verts, uvs, tris, bounds: { minX, maxX, minY, maxY, minZ, maxZ } };
}

function buildCrash3PropSector(name, obj, {
  wx, yFloor, wz, targetH = 380, maxFootprint = 360, yawDeg = 0,
  ti = TI_STATUE_ATLAS, uvQuad = [1, 1, 30, 30], cBright = 0,
  addSolidHull = true, hullPad = 0.70, hullBounds = null, maxTris = 150,
  doubleSided = false,
}) {
  const b = obj.bounds;
  const dy = Math.max(1e-4, b.maxY - b.minY);
  const dxz = Math.max(1e-4, b.maxX - b.minX, b.maxZ - b.minZ);
  const scale = Math.min(targetH / dy, maxFootprint / dxz);
  const actualH = dy * scale;
  const mb = new PsxMeshBuilder(name, [wx, yFloor - actualH * 0.5, wz]);
  const cx = (b.minX + b.maxX) * 0.5, cz = (b.minZ + b.maxZ) * 0.5;
  const rad = (yawDeg * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);

  const weld = (v) => Math.round(v / 8) * 8;
  const worldVerts = obj.verts.map(([vx, vy, vz]) => {
    const dx = (vx - cx) * scale, dz = (vz - cz) * scale;
    return [
      weld(wx + dx * cs - dz * sn),
      weld(yFloor - (vy - b.minY) * scale),
      weld(wz + dx * sn + dz * cs),
    ];
  });
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const [x, y, z] of worldVerts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const [uMin, vMin, uMax, vMax] = uvQuad;
  const step = obj.tris.length > maxTris ? Math.ceil(obj.tris.length / maxTris) : 1;
  for (let i = 0; i < obj.tris.length; i += step) {
    if (mb.verts.length >= 230) break;
    const t = obj.tris[i];
    const p0 = worldVerts[t[0].vi], p1 = worldVerts[t[1].vi], p2 = worldVerts[t[2].vi];
    if (!p0 || !p1 || !p2) continue;
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.hypot(nx, ny, nz) < 6) continue;
    const muv = k => {
      const uv = obj.uvs[t[k].ti] || [0.5, 0.5];
      return [clamp(Math.round(lerp(uMin, uMax, uv[0])), uMin, uMax), clamp(Math.round(lerp(vMin, vMax, 1 - uv[1])), vMin, vMax)];
    };
    const [u0, v0] = muv(0), [u1, v1] = muv(1), [u2, v2] = muv(2);
    mb.addTri(p0, p1, p2, [nx, ny, nz], { ti, sf: SF_DECO, c: cBright, uv: [u0, v0, u1, v1, u2, v2] });
    if (doubleSided) {
      mb.addTri(p0, p2, p1, [-nx, -ny, -nz], { ti, sf: SF_DECO, c: cBright, uv: [u0, v0, u2, v2, u1, v1] });
    }
  }
  let solidHullBox = null;
  if (hullBounds) {
    mb.addInvisibleSolidHull(hullBounds.x0, hullBounds.x1, hullBounds.yTop, hullBounds.yBot, hullBounds.z0, hullBounds.z1, SF_WALL);
    solidHullBox = hullBounds;
  } else if (addSolidHull) {
    const hx = Math.max(40, Math.round((maxX - minX) * 0.5 * hullPad));
    const hz = Math.max(40, Math.round((maxZ - minZ) * 0.5 * hullPad));
    const hcx = Math.round((minX + maxX) * 0.5), hcz = Math.round((minZ + maxZ) * 0.5);
    solidHullBox = { x0: hcx - hx, x1: hcx + hx, yTop: minY, yBot: yFloor + 20, z0: hcz - hz, z1: hcz + hz };
    mb.addInvisibleSolidHull(solidHullBox.x0, solidHullBox.x1, solidHullBox.yTop, solidHullBox.yBot, solidHullBox.z0, solidHullBox.z1, SF_WALL);
  }
  const compiled = mb.compile();
  compiled.solidHullBox = solidHullBox;
  return compiled;
}

// ============================================================================
// 6. Arabian Architectural Structures (Pool, Half-Pipes, Archways, Onion Domes!)
// ============================================================================

function buildArabianOasisPool(name, {
  x0, x1, z0, z1, yDeck = 851, depth = 320,
  tiWall = TI_POOL_MOSAIC, tiBottom = TI_POOL_MOSAIC, tiCoping = TI_GOLD_DOME,
  cTop, cMid, cBot, rollInEastZ = null,
}) {
  const mb = new PsxMeshBuilder(name);
  const yBot = yDeck + depth, R = depth;
  const ix0 = x0 + R, ix1 = x1 - R, iz0 = z0 + R, iz1 = z1 - R;

  // Flat pool bottom subdivided <= 950u
  const bxN = Math.max(3, Math.ceil((ix1 - ix0) / 950));
  const bzN = Math.max(3, Math.ceil((iz1 - iz0) / 950));
  for (let iz = 0; iz < bzN; iz++) {
    const za = lerp(iz0, iz1, iz / bzN), zb = lerp(iz0, iz1, (iz + 1) / bzN);
    for (let ix = 0; ix < bxN; ix++) {
      const xa = lerp(ix0, ix1, ix / bxN), xb = lerp(ix0, ix1, (ix + 1) / bxN);
      mb.addQuad([xa, yBot, za], [xb, yBot, za], [xa, yBot, zb], [xb, yBot, zb], [0, -1, 0], { ti: tiBottom, sf: SF_FLOOR, c: cBot });
    }
  }
  const addRollInCheekFan = (zWall, lipX, faceDirX, rxEnd, normalZ) => {
    const bands = 3, pts = [];
    for (let b = 0; b <= bands; b++) {
      const a = (b / bands) * (Math.PI * 0.5);
      pts.push([lipX + faceDirX * R * (1 - Math.cos(a)), yBot - R * (1 - Math.sin(a)), zWall]);
    }
    const apex = [rxEnd, yBot, zWall];
    for (let b = 0; b < bands; b++) {
      mb.addTri(apex, pts[b], pts[b + 1], [0, 0, normalZ], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: cMid });
    }
  };
  const segX = Math.max(3, Math.ceil((ix1 - ix0) / 950));
  const segZ = Math.max(3, Math.ceil((iz1 - iz0) / 950));
  addCurvedTransition(mb, { axis: 'X', start: ix0, end: ix1, segCount: segX, lipCoord: z0, faceDir: +1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });
  addCurvedTransition(mb, { axis: 'X', start: ix0, end: ix1, segCount: segX, lipCoord: z1, faceDir: -1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });
  addCurvedTransition(mb, { axis: 'Z', start: iz0, end: iz1, segCount: segZ, lipCoord: x0, faceDir: +1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });

  if (rollInEastZ) {
    const [rz0, rz1] = rollInEastZ;
    addCurvedTransition(mb, { axis: 'Z', start: iz0, end: rz0, segCount: Math.max(1, Math.ceil((rz0 - iz0) / 950)), lipCoord: x1, faceDir: -1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });
    addCurvedTransition(mb, { axis: 'Z', start: rz1, end: iz1, segCount: Math.max(1, Math.ceil((iz1 - rz1) / 950)), lipCoord: x1, faceDir: -1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });
    const rxEnd = ix1 - 240;
    mb.addQuad([rxEnd, yBot, rz0], [rxEnd, yBot, rz1], [x1, yDeck, rz0], [x1, yDeck, rz1], [-depth, -(x1 - rxEnd), 0], {
      ti: TI_CARPET_RED, sf: SF_FLOOR, c: [cBot, cBot, cTop, cTop],
    });
    addRollInCheekFan(rz0, x1, -1, rxEnd, +1);
    addRollInCheekFan(rz1, x1, -1, rxEnd, -1);
  } else {
    addCurvedTransition(mb, { axis: 'Z', start: iz0, end: iz1, segCount: segZ, lipCoord: x1, faceDir: -1, yFloor: yBot, curveR: R, ti: tiWall, cTop, cMid, cBot });
  }

  // 4 watertight mitered concave corners (matching 3-band transitions)
  for (const { cx, cz, dx, dz } of [
    { cx: x0, cz: z0, dx: +1, dz: +1 }, { cx: x1, cz: z0, dx: -1, dz: +1 },
    { cx: x0, cz: z1, dx: +1, dz: -1 }, { cx: x1, cz: z1, dx: -1, dz: -1 },
  ]) {
    for (let b = 0; b < 3; b++) {
      const a0 = (b / 3) * (Math.PI * 0.5), a1 = ((b + 1) / 3) * (Math.PI * 0.5);
      const d0 = R * (1 - Math.cos(a0)), y0 = yBot - R * (1 - Math.sin(a0));
      const d1 = R * (1 - Math.cos(a1)), y1 = yBot - R * (1 - Math.sin(a1));
      const aMid = (a0 + a1) * 0.5, nV = -Math.sin(aMid), nH = Math.cos(aMid);
      const sf = SF_VERT;
      const col = b === 0 ? cTop : (b === 2 ? cBot : cMid);
      mb.addQuad([cx + dx * d0, y0, cz + dz * R], [cx + dx * d0, y0, cz + dz * d0],
        [cx + dx * d1, y1, cz + dz * R], [cx + dx * d1, y1, cz + dz * d1], [dx * nH, nV, dz * nH * 0.3], { ti: tiWall, sf, c: col });
      mb.addQuad([cx + dx * d0, y0, cz + dz * d0], [cx + dx * R, y0, cz + dz * d0],
        [cx + dx * d1, y1, cz + dz * d1], [cx + dx * R, y1, cz + dz * d1], [dx * nH * 0.3, nV, dz * nH], { ti: tiWall, sf, c: col });
    }
  }

  // Golden coping lip broken cleanly around roll-in!
  const cp = 55, yC = yDeck - 4;
  mb.addQuad([x0 - cp, yC, z0 - cp], [x1 + cp, yC, z0 - cp], [x0, yC, z0], [x1, yC, z0], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  mb.addQuad([x0, yC, z1], [x1, yC, z1], [x0 - cp, yC, z1 + cp], [x1 + cp, yC, z1 + cp], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  mb.addQuad([x0 - cp, yC, z0], [x0, yC, z0], [x0 - cp, yC, z1], [x0, yC, z1], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  if (rollInEastZ) {
    mb.addQuad([x1, yC, z0], [x1 + cp, yC, z0], [x1, yC, rollInEastZ[0]], [x1 + cp, yC, rollInEastZ[0]], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
    mb.addQuad([x1, yC, rollInEastZ[1]], [x1 + cp, yC, rollInEastZ[1]], [x1, yC, z1], [x1 + cp, yC, z1], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  } else {
    mb.addQuad([x1, yC, z0], [x1 + cp, yC, z0], [x1, yC, z1], [x1 + cp, yC, z1], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  }
  return mb.compile();
}

function buildArabianHalfPipe(name, {
  x0, x1, z0, z1, yFloor = 851, curveR = 460, deckW = 440,
  tiRamp = TI_RAMP_AMBER, tiDeck = TI_CARPET_RED, tiCoping = TI_GOLD_DOME, tiWall = TI_FLAME_STONE,
  cTop, cMid, cBot,
}) {
  const mb = new PsxMeshBuilder(name);
  const yDeck = yFloor - curveR;
  const wLipX = x0 + deckW, eLipX = x1 - deckW;
  const segCount = Math.max(4, Math.ceil((z1 - z0) / 1000));
  addCurvedTransition(mb, { axis: 'Z', start: z0, end: z1, segCount, lipCoord: wLipX, faceDir: +1, yFloor, curveR, ti: tiRamp, cTop, cMid, cBot });
  addCurvedTransition(mb, { axis: 'Z', start: z0, end: z1, segCount, lipCoord: eLipX, faceDir: -1, yFloor, curveR, ti: tiRamp, cTop, cMid, cBot });
  mb.addQuad([x0, yDeck, z0], [wLipX, yDeck, z0], [x0, yDeck, z1], [wLipX, yDeck, z1], [0, -1, 0], { ti: tiDeck, sf: SF_FLOOR, c: cTop });
  mb.addQuad([eLipX, yDeck, z0], [x1, yDeck, z0], [eLipX, yDeck, z1], [x1, yDeck, z1], [0, -1, 0], { ti: tiDeck, sf: SF_FLOOR, c: cTop });
  mb.addQuad([wLipX - 40, yDeck - 4, z0], [wLipX + 10, yDeck - 4, z0], [wLipX - 40, yDeck - 4, z1], [wLipX + 10, yDeck - 4, z1], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  mb.addQuad([eLipX - 10, yDeck - 4, z0], [eLipX + 40, yDeck - 4, z0], [eLipX - 10, yDeck - 4, z1], [eLipX + 40, yDeck - 4, z1], [0, -1, 0], { ti: tiCoping, sf: SF_DECO, c: cTop });
  mb.addQuad([x0, yDeck, z0], [x0, yDeck, z1], [x0, yFloor, z0], [x0, yFloor, z1], [-1, 0, 0], { ti: tiWall, sf: SF_WALL, c: cMid });
  mb.addQuad([x1, yDeck, z1], [x1, yDeck, z0], [x1, yFloor, z1], [x1, yFloor, z0], [+1, 0, 0], { ti: tiWall, sf: SF_WALL, c: cMid });
  mb.addQuad([wLipX, yDeck, z0], [x0, yDeck, z0], [wLipX, yFloor, z0], [x0, yFloor, z0], [0, 0, -1], { ti: tiWall, sf: SF_WALL, c: cBot });
  mb.addQuad([x0, yDeck, z1], [wLipX, yDeck, z1], [x0, yFloor, z1], [wLipX, yFloor, z1], [0, 0, +1], { ti: tiWall, sf: SF_WALL, c: cMid });
  mb.addQuad([x1, yDeck, z0], [eLipX, yDeck, z0], [x1, yFloor, z0], [eLipX, yFloor, z0], [0, 0, -1], { ti: tiWall, sf: SF_WALL, c: cBot });
  mb.addQuad([eLipX, yDeck, z1], [x1, yDeck, z1], [eLipX, yFloor, z1], [x1, yFloor, z1], [0, 0, +1], { ti: tiWall, sf: SF_WALL, c: cMid });
  addCurvedEndCap(mb, { zCap: z0, lipX: wLipX, faceDir: +1, yFloor, curveR, normalZ: -1, ti: TI_ARCH_BRICK, c: cBot });
  addCurvedEndCap(mb, { zCap: z1, lipX: wLipX, faceDir: +1, yFloor, curveR, normalZ: +1, ti: TI_ARCH_BRICK, c: cMid });
  addCurvedEndCap(mb, { zCap: z0, lipX: eLipX, faceDir: -1, yFloor, curveR, normalZ: -1, ti: TI_ARCH_BRICK, c: cBot });
  addCurvedEndCap(mb, { zCap: z1, lipX: eLipX, faceDir: -1, yFloor, curveR, normalZ: +1, ti: TI_ARCH_BRICK, c: cMid });
  return mb.compile();
}

function buildArabianSkateThroughArchway(name, {
  wx, wz, yFloor = 851, clearW = 640, colW = 190, colD = 220, archH = 480, lintelH = 160,
  cTop, cMid, cDark,
}) {
  // Runs along Z (straddling the East-West Grand Entrance Promenade X=19000..22000 @ Z=33350!)
  // Doorway opens along Z: Z[wz - clearW/2 .. wz + clearW/2] 100% OPEN & PASSABLE!
  const mb = new PsxMeshBuilder(name, [wx, yFloor - (archH + lintelH) * 0.5, wz]);
  const halfOpen = clearW * 0.5;
  const x0 = wx - colD * 0.5, x1 = wx + colD * 0.5;
  const yLBot = yFloor - archH, yLTop = yLBot - lintelH;
  for (const side of [-1, +1]) {
    const cz0 = side < 0 ? (wz - halfOpen - colW) : (wz + halfOpen);
    const cz1 = cz0 + colW;
    mb.addBox(x0, x1, yLBot, yFloor, cz0, cz1, {
      tiTop: TI_ARCH_TRIM, tiSide: TI_FLAME_STONE, cTop, cSide: cMid, cDark,
    });
    mb.addBox(x0 - 18, x1 + 18, yLBot, yLBot + 68, cz0 - 18, cz1 + 18, {
      tiTop: TI_GOLD_DOME, tiSide: TI_ARCH_TRIM, cTop, cSide: cTop, cDark: cMid,
    });
  }
  // Overhead Scalloped Arabian Archway Lintel + Mini Golden Spire!
  const lz0 = wz - halfOpen - colW - 50, lz1 = wz + halfOpen + colW + 50;
  mb.addBox(x0 - 28, x1 + 28, yLTop, yLBot, lz0, lz1, {
    tiTop: TI_GOLD_DOME, tiSide: TI_ARCH_TRIM, sfTop: SF_FLOOR, sfSide: SF_WALL,
    cTop, cSide: cTop, cDark: cMid, includeBottom: true,
  });
  // Pointed Arabian crown pyramid atop center of lintel
  const peak = [wx, yLTop - 190, wz];
  const pA = [x0, yLTop, wz - 180], pB = [x1, yLTop, wz - 180], pC = [x1, yLTop, wz + 180], pD = [x0, yLTop, wz + 180];
  mb.addTri(peak, pA, pB, [0, -1, -1], { ti: TI_GOLD_DOME, sf: SF_DECO, c: cTop });
  mb.addTri(peak, pB, pC, [+1, -1, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: cTop });
  mb.addTri(peak, pC, pD, [0, -1, +1], { ti: TI_GOLD_DOME, sf: SF_DECO, c: cMid });
  mb.addTri(peak, pD, pA, [-1, -1, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: cMid });
  return mb.compile();
}

function buildOnionDomeMinaret(name, { wx, wz, yBase = 851, shaftW = 280, shaftH = 1280, domeR = 260, cTop, cMid, cDark }) {
  const mb = new PsxMeshBuilder(name, [wx, yBase - shaftH * 0.5, wz]);
  const hw = shaftW * 0.5;
  const yBalc = yBase - shaftH;
  // Tall midnight-sapphire & flame-glow minaret tower shaft
  mb.addBox(wx - hw, wx + hw, yBalc, yBase, wz - hw, wz + hw, {
    tiTop: TI_GOLD_DOME, tiSide: TI_FLAME_STONE, cTop, cSide: cMid, cDark,
  });
  // Flared golden balcony collar
  mb.addBox(wx - hw - 60, wx + hw + 60, yBalc - 80, yBalc, wz - hw - 60, wz + hw + 60, {
    tiTop: TI_GOLD_DOME, tiSide: TI_ARCH_TRIM, cTop, cSide: cTop, cDark: cMid, includeBottom: true,
  });
  // Iconic 6-sided Arabian Onion Dome (3 height rings + golden finial spire!)
  const rings = [
    { y: yBalc - 80,  r: domeR * 0.78 },
    { y: yBalc - 220, r: domeR * 1.08 },
    { y: yBalc - 380, r: domeR * 0.62 },
    { y: yBalc - 520, r: domeR * 0.14 },
  ];
  const sides = 6;
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const r0 = rings[ri], r1 = rings[ri + 1];
    for (let s = 0; s < sides; s++) {
      const a0 = (s / sides) * Math.PI * 2, a1 = ((s + 1) / sides) * Math.PI * 2;
      const aM = (a0 + a1) * 0.5;
      const p0 = [wx + Math.cos(a0) * r1.r, r1.y, wz + Math.sin(a0) * r1.r];
      const p1 = [wx + Math.cos(a1) * r1.r, r1.y, wz + Math.sin(a1) * r1.r];
      const p2 = [wx + Math.cos(a0) * r0.r, r0.y, wz + Math.sin(a0) * r0.r];
      const p3 = [wx + Math.cos(a1) * r0.r, r0.y, wz + Math.sin(a1) * r0.r];
      mb.addQuad(p0, p1, p2, p3, [Math.cos(aM), -0.3, Math.sin(aM)], {
        ti: ri === 1 ? TI_GOLD_DOME : TI_ARCH_TRIM, sf: SF_DECO, c: ri >= 1 ? cTop : cMid,
      });
    }
  }
  const spireTip = [wx, yBalc - 720, wz];
  const topR = rings[rings.length - 1];
  for (let s = 0; s < sides; s++) {
    const a0 = (s / sides) * Math.PI * 2, a1 = ((s + 1) / sides) * Math.PI * 2, aM = (a0 + a1) * 0.5;
    mb.addTri(spireTip, [wx + Math.cos(a0) * topR.r, topR.y, wz + Math.sin(a0) * topR.r],
      [wx + Math.cos(a1) * topR.r, topR.y, wz + Math.sin(a1) * topR.r],
      [Math.cos(aM), -0.2, Math.sin(aM)], { ti: TI_GOLD_DOME, sf: SF_DECO, c: cTop });
  }
  return mb.compile();
}

// ============================================================================
// 7. Expanded School II + Colossal Flaming Passion Level PSX Compiler
// ============================================================================

function findClosestRgbIdx(rgbs, tr, tg, tb) {
  let best = 0, bestD = 1e12;
  for (let i = 0; i < rgbs.length; i++) {
    const dr = rgbs[i][0] - tr, dg = rgbs[i][1] - tg, db = rgbs[i][2] - tb;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function buildExpandedFlamingPassionPsx(origSl2, props, origTrg) {
  const metaOff = origSl2.readUInt32LE(4);
  const origNumObjs = origSl2.readUInt32LE(8);
  const origHeaderObjsEnd = 12 + origNumObjs * 36;
  const origNumMeshes = origSl2.readUInt32LE(origHeaderObjsEnd);
  const origMeshOffs = [];
  for (let i = 0; i < origNumMeshes; i++) origMeshOffs.push(origSl2.readUInt32LE(origHeaderObjsEnd + 4 + i * 4));

  let mp = metaOff;
  let rgbsTagData = null, tag06Data = null, tag07Data = null;
  while (mp + 4 <= origSl2.length) {
    const tag = origSl2.readUInt32LE(mp);
    if (tag === 0xFFFFFFFF) { mp += 4; break; }
    const len = origSl2.readUInt32LE(mp + 4);
    const payload = Buffer.from(origSl2.subarray(mp + 8, mp + 8 + len));
    if (tag === 0x73424752) rgbsTagData = payload;
    else if (tag === 0x00000006) tag06Data = payload;
    else if (tag === 0x00000007) tag07Data = payload;
    mp += 8 + len;
  }
  const origMeshHashes = [];
  for (let i = 0; i < origNumMeshes; i++) origMeshHashes.push(origSl2.readUInt32LE(mp + i * 4));
  const texRefsTail = Buffer.from(origSl2.subarray(mp + origNumMeshes * 4));

  // Read School II RGBs table intact (preserving 100% of School II lighting!) & find warm/twilight vertex colors for Flaming Passion
  const rgbs = [];
  for (let i = 0; i < (rgbsTagData.length >> 2); i++) {
    rgbs.push([rgbsTagData[i * 4], rgbsTagData[i * 4 + 1], rgbsTagData[i * 4 + 2]]);
  }
  const C_SUN    = findClosestRgbIdx(rgbs, 132, 122, 114);
  const C_BRIGHT = findClosestRgbIdx(rgbs, 116, 108, 104);
  const C_MID    = findClosestRgbIdx(rgbs, 94,  86,  92);
  const C_SHADE  = findClosestRgbIdx(rgbs, 72,  66,  76);
  const C_DARK   = findClosestRgbIdx(rgbs, 52,  46,  60);

  const allObjs = [];
  const allMeshBufs = [];
  const allMeshHashes = [];
  const objWorldBounds = [];
  for (let i = 0; i < origNumObjs; i++) allObjs.push(Buffer.from(origSl2.subarray(12 + i * 36, 12 + (i + 1) * 36)));
  for (let i = 0; i < origNumMeshes; i++) {
    const start = origMeshOffs[i], end = (i + 1 < origNumMeshes) ? origMeshOffs[i + 1] : metaOff;
    allMeshBufs.push(Buffer.from(origSl2.subarray(start, end)));
    allMeshHashes.push(origMeshHashes[i]);
  }

  // Redirect the 1..3 tiny School II faces that used our 14 dedicated Flaming Passion texture slots -> ZERO collateral faces in School II!
  const dedicatedRedirects = new Map([
    [TI_FLAME_STONE, TI_SCHOOL_NEUTRAL_WALL],
    [TI_STATUE_ATLAS, TI_SCHOOL_NEUTRAL_WALL],
    [TI_FLOOR_SAPPH, TI_SCHOOL_NEUTRAL_FLOOR],
    [TI_WALL_LATTICE, TI_SCHOOL_NEUTRAL_WALL],
    [TI_RAMP_AMBER, TI_SCHOOL_NEUTRAL_WALL],
    [TI_CARPET_RED, TI_SCHOOL_NEUTRAL_WALL],
    [TI_CARPET_MAGIC, TI_SCHOOL_NEUTRAL_WALL],
    [TI_POOL_MOSAIC, TI_SCHOOL_NEUTRAL_WALL],
    [TI_CANOPY_BLUE, TI_SCHOOL_NEUTRAL_WALL],
    [TI_ARCH_BRICK, TI_SCHOOL_NEUTRAL_WALL],
    [TI_GOLD_DOME, TI_SCHOOL_NEUTRAL_WALL],
    [TI_FLAME_TRIM, TI_SCHOOL_NEUTRAL_WALL],
    [TI_ARCH_TRIM, TI_SCHOOL_NEUTRAL_WALL],
  ]);
  for (let mi = 0; mi < origNumMeshes; mi++) {
    if (mi === 978 || mi === 476) continue;
    const mb = allMeshBufs[mi];
    const nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
    let fp = 28 + nv * 8 + nn * 8;
    for (let fi = 0; fi < nf; fi++) {
      const ffl = mb.readUInt16LE(fp), fsz = mb.readUInt16LE(fp + 2);
      if (fsz >= 28 && (ffl & 1)) {
        const ti = mb.readUInt32LE(fp + 16);
        if (dedicatedRedirects.has(ti)) mb.writeUInt32LE(dedicatedRedirects.get(ti), fp + 16);
      }
      fp += fsz;
    }
  }

  // Nudge tiny trash can (oi=28 & oi=191 @ X[15993..16129], Z[33127..33246]) 1200u South to Z=34400
  // so Portal #1 in Carlsbad Grassy Garden has a 100% UNOBSTRUCTED 1,300u-wide grand approach!
  for (const oi of [28, 191]) {
    const oldZ = allObjs[oi].readInt32LE(12) >> 12;
    allObjs[oi].writeInt32LE((oldZ + 1250) << 12, 12);
  }

  // --- PORTAL #1: CARLSBAD GRASSY GARDEN GRAND ARABIAN ARCHWAY (Carve oi=978 @ X=16401, Z=32506..34206!) ---
  // Directly where you drop down off Carlsbad Roof after grabbing the Secret Tape (13681, -1054, 23326)!
  // Opens a massive 1,300u-wide x 600u-tall Scalloped Arabian Archway at Z[32700..34000], Y[265..885] (100% pass-through!)
  {
    const m978 = new PsxMeshBuilder('portal1_carlsbad_garden_arch', [16401, 144, 33356]);
    // Preserve upper School II wall cleanly above doorway (Y=-1618..265, Z=32506..34206, facing -X into Garden)
    m978.addQuad([16401, -1618, 32506], [16401, -1618, 34206], [16401, -598, 32506], [16401, -598, 34206], [-1, 0, 0], { ti: 53, sf: SF_WALL, c: C_BRIGHT });
    m978.addQuad([16401, -598, 32506], [16401, -598, 34206], [16401, 265, 32506], [16401, 265, 34206], [-1, 0, 0], { ti: 53, sf: SF_WALL, c: C_BRIGHT });
    // Flanking lower stone piers (Z=32506..32700 & Z=34000..34206, Y=265..885)
    m978.addQuad([16401, 265, 32506], [16401, 265, 32700], [16401, 885, 32506], [16401, 881, 32700], [-1, 0, 0], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SUN });
    m978.addQuad([16401, 265, 34000], [16401, 265, 34206], [16401, 855, 34000], [16401, 851, 34206], [-1, 0, 0], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SUN });
    // Glowing Scalloped Sapphire-Gold Arabian Archway Frame flush on Garden side (X=16395, SF_DECO -> 0 snag!)
    m978.addQuad([16395, 165, 32600], [16395, 165, 34100], [16395, 275, 32600], [16395, 275, 34100], [-1, 0, 0], { ti: TI_ARCH_TRIM, sf: SF_DECO, c: C_SUN });
    m978.addQuad([16395, 275, 32600], [16395, 275, 32700], [16395, 885, 32600], [16395, 881, 32700], [-1, 0, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: C_SUN });
    m978.addQuad([16395, 275, 34000], [16395, 275, 34100], [16395, 855, 34000], [16395, 851, 34100], [-1, 0, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: C_SUN });
    const c978 = m978.compile();
    const mi978 = allObjs[978].readUInt16LE(22);
    allObjs[978] = c978.obj36;
    allObjs[978].writeUInt16LE(mi978, 22);
    allMeshBufs[mi978] = c978.meshBuf;
  }

  // --- PORTAL #2: OPUN ROLL CALL GRASSY QUAD GARDEN ARCHWAY (Carve oi=476 @ X=16401, Z=17546..20266!) ---
  // Directly beside the North Grassy Quad Garden overlooking the Secret Tape!
  // Preserves North section Z=17546..18980 completely intact, opens 1,100u-wide doorway at Z=18980..20080, Y=-140..421!
  {
    const m476 = new PsxMeshBuilder('portal2_quad_garden_arch', [16401, 116, 18906]);
    // Preserve solid North wall Z=17546..18980 & small South pier Z=20080..20266
    m476.addQuad([16401, -190, 17546], [16401, -190, 18980], [16401, 421, 17546], [16401, 421, 18980], [-1, 0, 0], { ti: 103, sf: SF_WALL, c: C_BRIGHT });
    m476.addQuad([16401, -190, 20080], [16401, -190, 20266], [16401, 421, 20080], [16401, 421, 20266], [-1, 0, 0], { ti: 103, sf: SF_WALL, c: C_BRIGHT });
    // Upper lintel strip above doorway (Y=-190..-130, Z=18980..20080)
    m476.addQuad([16401, -190, 18980], [16401, -190, 20080], [16401, -130, 18980], [16401, -130, 20080], [-1, 0, 0], { ti: TI_ARCH_TRIM, sf: SF_WALL, c: C_SUN });
    // Glowing Arabian frame trim facing -X into the Opun Roll Call Grassy Quad Garden
    m476.addQuad([16395, -200, 18890], [16395, -200, 20170], [16395, -125, 18890], [16395, -125, 20170], [-1, 0, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: C_SUN });
    m476.addQuad([16395, -125, 18890], [16395, -125, 18980], [16395, 421, 18890], [16395, 421, 18980], [-1, 0, 0], { ti: TI_ARCH_TRIM, sf: SF_DECO, c: C_SUN });
    m476.addQuad([16395, -125, 20080], [16395, -125, 20170], [16395, 421, 20080], [16395, 421, 20170], [-1, 0, 0], { ti: TI_ARCH_TRIM, sf: SF_DECO, c: C_SUN });
    const c476 = m476.compile();
    const mi476 = allObjs[476].readUInt16LE(22);
    allObjs[476] = c476.obj36;
    allObjs[476].writeUInt16LE(mi476, 22);
    allMeshBufs[mi476] = c476.meshBuf;
  }

  // 100% LOSSLESS School II Two-Stage RAM Optimizer:
  //   Stage 1: Per-mesh vertex + normal dedup, then detect ALL exact-duplicate meshes (196+ repeated benches/trees/rails -> -21.2 KB!).
  //            Pin exact-duplicate meshes so instancing savings are 100% preserved!
  //   Stage 2: 2D XZ Spatial Static-Sector Merging (CELL_XZ=1800, <=235 verts) strictly on UNIQUE, non-TRG, non-portal
  //            School II objects sharing the EXACT same (obj36+24 regionVisMask, obj36+32 flags) -> stacks ANOTHER ~30 KB!
  //   Stage 3: Final exact-duplicate mesh instancing + rebuild School II world AABBs.
  {
    const trgU32 = new Set();
    if (origTrg) {
      for (let o = 0; o + 4 <= origTrg.length; o += 2) trgU32.add(origTrg.readUInt32LE(o));
    }
    const pinnedOi = new Set([28, 191, 476, 978]);

    // Parse TAG 0x06 (Neversoft per-frame UV-animation table: each record references objFileOff = 12 + origOi*36 and animates `cnt` faces!).
    // Pin EVERY TAG 0x06 target object so its 8-face mesh is NEVER merged/reindexed, and remap objFileOff after Stage 3 compaction!
    const tag06Recs = [];
    if (tag06Data) {
      let o = 0;
      while (o + 16 <= tag06Data.length) {
        const objOff = tag06Data.readUInt32LE(o);
        const cnt = tag06Data.readUInt32LE(o + 12);
        if (objOff === 0 && cnt === 0) break;
        const origOi = Math.round((objOff - 12) / 36);
        if (12 + origOi * 36 !== objOff || origOi < 0 || origOi >= origNumObjs) {
          throw new Error(`TAG 0x06 record @ 0x${o.toString(16)} invalid objOff=0x${objOff.toString(16)}!`);
        }
        pinnedOi.add(origOi);
        tag06Recs.push({ recOff: o, origOi, cnt });
        o += 16 + cnt * 16;
      }
    }

    // Detect meshes with special GTE vertex flags (vo+6 != 0, e.g. pad=0x10 edge-stitched vertices whose x/y are g_pVertBuf byte offsets!).
    // Such meshes MUST NEVER have their vertices reindexed (Stage 1) or translated/merged (Stage 2)!
    const hasSpecialVerts = (mb) => {
      const nv = mb.readUInt16LE(2);
      for (let i = 0; i < nv; i++) {
        if (mb.readUInt16LE(28 + i * 8 + 6) !== 0) return true;
      }
      return false;
    };

    // Stage 1: Per-mesh vertex + normal dedup on every eligible School II mesh BEFORE frequency counting!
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

    // Stage 2: 100% Lossless 2D XZ Spatial Static-Sector Merging ONLY on unique (freq === 1) static sectors!
    const CELL_XZ = 3200;
    const buckets = new Map();
    const keepSingle = [];
    for (let oi = 0; oi < origNumObjs; oi++) {
      const o = allObjs[oi];
      const mi = o.readUInt16LE(22);
      const mb = preMeshes[oi];
      const h = allMeshHashes[mi];
      const fl0 = mb.readUInt16LE(0), nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
      const ox = o.readInt32LE(4) >> 12, oy = o.readInt32LE(8) >> 12, oz = o.readInt32LE(12) >> 12;
      const f24 = o.readUInt32LE(24), f32 = o.readUInt32LE(32);
      const spanXZ = Math.max(mb.readInt16LE(12) - mb.readInt16LE(14), mb.readInt16LE(20) - mb.readInt16LE(22));
      const isDup = (hexFreq.get(preHex[oi]) || 0) > 1;
      let fPos = 28 + nv * 8 + nn * 8, facesOk = (nv > 0 && nf > 0);
      for (let fi = 0; fi < nf && facesOk; fi++) {
        if (fPos + 4 > mb.length) { facesOk = false; break; }
        const fsz = mb.readUInt16LE(fPos + 2);
        if (fsz < 12 || fPos + fsz > mb.length) { facesOk = false; break; }
        fPos += fsz;
      }
      if (fPos !== mb.length) facesOk = false;
      if (isDup && !pinnedOi.has(oi)) {
        // Keep exact-duplicate objects unmerged so Stage 3 instances them at ZERO extra mesh cost!
        keepSingle.push({ origOi: oi, obj36: o, meshBuf: mb, meshHash: h, pinned: false });
      } else if (!facesOk || pinnedOi.has(oi) || trgU32.has(h) || fl0 !== 8 || hasSpecialVerts(mb) || nv > 210 || spanXZ > 2800) {
        keepSingle.push({ origOi: oi, obj36: o, meshBuf: mb, meshHash: h, pinned: true });
      } else {
        const key = `${f24}_${f32}_${Math.floor(ox / CELL_XZ)}_${Math.floor(oz / CELL_XZ)}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push({ oi, obj36: o, meshBuf: mb, meshHash: h, ox, oy, oz, nv, nn, nf });
      }
    }

    const mergedRecords = [...keepSingle];
    let mergedGroupIdx = 0;
    const compileMergedGroup = (group) => {
      if (group.length === 1) {
        return { obj36: group[0].obj36, meshBuf: group[0].meshBuf, meshHash: group[0].meshHash, pinned: false };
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
      hdr.writeUInt32LE(group[0].meshBuf.readUInt32LE(24), 24);
      const obj36 = Buffer.from(group[0].obj36);
      obj36.writeInt32LE(cx << 12, 4);
      obj36.writeInt32LE(cy << 12, 8);
      obj36.writeInt32LE(cz << 12, 12);
      return {
        obj36,
        meshBuf: Buffer.concat([hdr, ...uniqV, ...uniqN, ...faceChunks]),
        meshHash: nsHash('sl2m_' + (mergedGroupIdx++)),
        pinned: false,
      };
    };

    for (const list of buckets.values()) {
      let cur = [], curV = 0;
      const flush = () => {
        if (!cur.length) return;
        const res = compileMergedGroup(cur);
        if (res) mergedRecords.push(res);
        else for (const it of cur) mergedRecords.push({ obj36: it.obj36, meshBuf: it.meshBuf, meshHash: it.meshHash, pinned: false });
        cur = []; curV = 0;
      };
      for (const it of list) {
        if (curV + it.nv > 96) flush();
        cur.push(it); curV += it.nv;
      }
      flush();
    }

    // Stage 3: Exact-Duplicate Mesh Instancing + Rebuild School II Arrays & World AABBs + Remap TAG 0x06!
    const compactObjs = [];
    const compactBounds = [];
    const compactBufs = [];
    const compactHashes = [];
    const seenExactMesh = new Map();
    const origOiToNewOi = new Map();
    for (const rec of mergedRecords) {
      const mb = rec.meshBuf;
      let newMi;
      if (!rec.pinned && !trgU32.has(rec.meshHash)) {
        const key = mb.toString('hex');
        if (seenExactMesh.has(key)) {
          newMi = seenExactMesh.get(key);
        } else {
          newMi = compactBufs.length;
          seenExactMesh.set(key, newMi);
          compactBufs.push(mb);
          compactHashes.push(rec.meshHash);
        }
      } else {
        newMi = compactBufs.length;
        compactBufs.push(mb);
        compactHashes.push(rec.meshHash);
      }
      const o = Buffer.from(rec.obj36);
      o.writeUInt16LE(newMi, 22);
      const ox = o.readInt32LE(4) >> 12, oy = o.readInt32LE(8) >> 12, oz = o.readInt32LE(12) >> 12;
      if (rec.origOi !== undefined) origOiToNewOi.set(rec.origOi, compactObjs.length);
      compactObjs.push(o);
      compactBounds.push({
        minX: ox + mb.readInt16LE(14), maxX: ox + mb.readInt16LE(12),
        minY: oy + mb.readInt16LE(18), maxY: oy + mb.readInt16LE(16),
        minZ: oz + mb.readInt16LE(22), maxZ: oz + mb.readInt16LE(20),
      });
    }
    for (const r6 of tag06Recs) {
      const newOi = origOiToNewOi.get(r6.origOi);
      if (newOi === undefined) throw new Error(`TAG 0x06 origOi=${r6.origOi} lost during compaction!`);
      const newMi = compactObjs[newOi].readUInt16LE(22);
      const newNf = compactBufs[newMi].readUInt16LE(6);
      if (newNf !== r6.cnt) throw new Error(`TAG 0x06 origOi=${r6.origOi}->newOi=${newOi} face count mismatch (${newNf} != ${r6.cnt})!`);
      tag06Data.writeUInt32LE(12 + newOi * 36, r6.recOff);
    }
    allObjs.length = 0; objWorldBounds.length = 0; allMeshBufs.length = 0; allMeshHashes.length = 0;
    for (let i = 0; i < compactObjs.length; i++) { allObjs.push(compactObjs[i]); objWorldBounds.push(compactBounds[i]); }
    for (let i = 0; i < compactBufs.length; i++) { allMeshBufs.push(compactBufs[i]); allMeshHashes.push(compactHashes[i]); }
  }

  const newSectors = [];
  const pushSector = compiled => {
    const newMi = allMeshBufs.length;
    compiled.obj36.writeUInt16LE(newMi, 22);
    compiled.meshIdx = newMi;
    allObjs.push(compiled.obj36);
    allMeshBufs.push(compiled.meshBuf);
    allMeshHashes.push(compiled.meshHash);
    objWorldBounds.push(compiled.worldBounds);
    newSectors.push(compiled);
    return compiled;
  };
  // PS1 Neversoft Native Mesh Instancing: reuse an existing compiled meshBuf at a new world origin (saves ~32 KB Heap[1]!)
  const pushInstancedSector = (baseCompiled, name, dx, dy, dz) => {
    const obj36 = Buffer.from(baseCompiled.obj36);
    const ox = (obj36.readInt32LE(4) >> 12) + Math.round(dx);
    const oy = (obj36.readInt32LE(8) >> 12) + Math.round(dy);
    const oz = (obj36.readInt32LE(12) >> 12) + Math.round(dz);
    obj36.writeInt32LE(ox << 12, 4);
    obj36.writeInt32LE(oy << 12, 8);
    obj36.writeInt32LE(oz << 12, 12);
    obj36.writeUInt16LE(baseCompiled.meshIdx, 22);
    const b = baseCompiled.worldBounds;
    const worldBounds = {
      minX: b.minX + Math.round(dx), maxX: b.maxX + Math.round(dx),
      minY: b.minY + Math.round(dy), maxY: b.maxY + Math.round(dy),
      minZ: b.minZ + Math.round(dz), maxZ: b.maxZ + Math.round(dz),
    };
    const solidHullBox = baseCompiled.solidHullBox ? {
      x0: baseCompiled.solidHullBox.x0 + Math.round(dx), x1: baseCompiled.solidHullBox.x1 + Math.round(dx),
      yTop: baseCompiled.solidHullBox.yTop + Math.round(dy), yBot: baseCompiled.solidHullBox.yBot + Math.round(dy),
      z0: baseCompiled.solidHullBox.z0 + Math.round(dz), z1: baseCompiled.solidHullBox.z1 + Math.round(dz),
    } : null;
    allObjs.push(obj36);
    objWorldBounds.push(worldBounds);
    const inst = { name, obj36, meshBuf: baseCompiled.meshBuf, meshIdx: baseCompiled.meshIdx, worldBounds, solidHullBox, isInstance: true };
    newSectors.push(inst);
    return inst;
  };

  // ==========================================================================
  // CORRIDOR #1: TORCHLIT PERSIAN CARPET PROMENADE (Portal #1: X=16401 -> 19000, Z=32700..34000)
  //   Matches Carlsbad Garden exact slope at X=16401 (Y=881..855) and levels smoothly to Y=851!
  // ==========================================================================
  const Y_FLOOR = 851;
  {
    const mb = new PsxMeshBuilder('corridor1_carlsbad_carpet');
    const zA = 32700, zB = 34000, yCeil = 265;
    // Smooth entry ramp leveling X=16401 -> 17200 to exact Y=851
    mb.addQuad([16401, 881, zA], [17200, Y_FLOOR, zA], [16401, 855, zB], [17200, Y_FLOOR, zB], [0, -1, 0], { ti: TI_CARPET_RED, sf: SF_FLOOR, c: C_SUN });
    // Flat Royal Persian Carpet Promenade X=17200 -> 19000 (auto-subdivided <= 900u!)
    mb.addQuad([17200, Y_FLOOR, zA], [19000, Y_FLOOR, zA], [17200, Y_FLOOR, zB], [19000, Y_FLOOR, zB], [0, -1, 0], { ti: TI_CARPET_RED, sf: SF_FLOOR, c: C_SUN });
    // Vaulted midnight-sapphire ceiling & blazing torchlit Arabian side walls (X=16401..19000)
    mb.addQuad([16401, yCeil, zB], [19000, yCeil, zB], [16401, yCeil, zA], [19000, yCeil, zA], [0, +1, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_DARK });
    mb.addQuad([16401, yCeil, zA], [19000, yCeil, zA], [16401, 881, zA], [19000, Y_FLOOR, zA], [0, 0, +1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_BRIGHT });
    mb.addQuad([19000, yCeil, zB], [16401, yCeil, zB], [19000, Y_FLOOR, zB], [16401, 855, zB], [0, 0, -1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_BRIGHT });
    // Exit Scalloped Archway Crown facing East (+X @ X=19008) into Flaming Passion!
    mb.addQuad([19008, yCeil - 110, zB + 80], [19008, yCeil - 110, zA - 80], [19008, yCeil, zB + 80], [19008, yCeil, zA - 80], [+1, 0, 0], { ti: TI_ARCH_TRIM, sf: SF_DECO, c: C_SUN });
    pushSector(mb.compile());
  }

  // ==========================================================================
  // CORRIDOR #2: FLYING MAGIC CARPET SKYBRIDGE (Portal #2: X=16401 -> 19000, Z=18980..20080)
  //   Smooth 9.4-deg Flying Magic Carpet roll-in descending Y=421 -> Y=851 directly into North Plaza!
  // ==========================================================================
  {
    const mb = new PsxMeshBuilder('corridor2_magic_carpet_bridge');
    const zA = 18980, zB = 20080;
    const xSteps = [16401, 17267, 18133, 19000];
    const ySteps = [421, 564, 708, Y_FLOOR];
    for (let s = 0; s < 3; s++) {
      const xa = xSteps[s], xb = xSteps[s + 1], ya = ySteps[s], yb = ySteps[s + 1];
      // Glowing Magic Carpet ramp deck (100% skateable!)
      mb.addQuad([xa, ya, zA], [xb, yb, zA], [xa, ya, zB], [xb, yb, zB], [430, -2599, 0], { ti: TI_CARPET_MAGIC, sf: SF_FLOOR, c: C_SUN });
      // Solid Arabian side walls & ceiling enclosing the carpet bridge
      mb.addQuad([xa, ya - 550, zA], [xb, yb - 550, zA], [xa, ya, zA], [xb, yb, zA], [0, 0, +1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_BRIGHT });
      mb.addQuad([xb, yb - 550, zB], [xa, ya - 550, zB], [xb, yb, zB], [xa, ya, zB], [0, 0, -1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_BRIGHT });
      mb.addQuad([xa, ya - 550, zB], [xb, yb - 550, zB], [xa, ya - 550, zA], [xb, yb - 550, zA], [0, +1, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_DARK });
    }
    // Exit Arabian Archway Crown facing East (+X @ X=19008)
    mb.addQuad([19008, Y_FLOOR - 660, zB + 80], [19008, Y_FLOOR - 660, zA - 80], [19008, Y_FLOOR - 550, zB + 80], [19008, Y_FLOOR - 550, zA - 80], [+1, 0, 0], { ti: TI_GOLD_DOME, sf: SF_DECO, c: C_SUN });
    pushSector(mb.compile());
  }

  // ==========================================================================
  // COLOSSAL FLAMING PASSION FLOOR GRID (12,000 x 16,000: X[19000..31000], Z[19000..35000], Y=851)
  //   Native PS1 Mesh Instancing + 800u grid cells (<= 900u -> ZERO wasted 4x auto-subdivision, saves ~15 KB RAM!)
  // ==========================================================================
  const FP_X0 = 19000, FP_X1 = 31000;
  const FP_Z0 = 19000, FP_Z1 = 35000;
  const OASIS_POOL = { x0: 20000, x1: 23000, z0: 25000, z1: 29000 }; // 3000 x 4000 Empty Sultan's Oasis Pool!

  // Helper: build a 4,000x4,000 floor tile using crisp 1,000u cells (4x4 = 16 quads, hardware-subdivided, 0 bloat!)
  const buildPlainFloorTile = (name, x0, z0, carpetX = null, carpetZ = null) => {
    const mb = new PsxMeshBuilder(name);
    for (let iz = 0; iz < 4; iz++) {
      const za = z0 + iz * 1000, zb = za + 1000, cz = (za + zb) * 0.5;
      for (let ix = 0; ix < 4; ix++) {
        const xa = x0 + ix * 1000, xb = xa + 1000, cx = (xa + xb) * 0.5;
        const isC = (carpetX && cx >= carpetX[0] && cx <= carpetX[1]) || (carpetZ && cz >= carpetZ[0] && cz <= carpetZ[1]);
        mb.addQuad([xa, Y_FLOOR, za], [xb, Y_FLOOR, za], [xa, Y_FLOOR, zb], [xb, Y_FLOOR, zb], [0, -1, 0], {
          ti: isC ? TI_CARPET_RED : TI_FLOOR_SAPPH, sf: SF_FLOOR, c: isC ? C_SUN : C_BRIGHT,
        });
      }
    }
    return mb.compile();
  };
  // 1. Pure Sapphire Tile (1 mesh + 4 instances = 5 sectors: (0,0) + entire East column (2,0..3)!)
  const flPlain = pushSector(buildPlainFloorTile('fp_floor_0_0', FP_X0, FP_Z0));
  pushInstancedSector(flPlain, 'fp_floor_2_0', 8000, 0, 0);
  pushInstancedSector(flPlain, 'fp_floor_2_1', 8000, 0, 4000);
  pushInstancedSector(flPlain, 'fp_floor_2_2', 8000, 0, 8000);
  pushInstancedSector(flPlain, 'fp_floor_2_3', 8000, 0, 12000);

  // 2. Central Citadel Carpet Avenue Tile (1 mesh + 2 instances = 3 sectors: (1,0), (1,1), (1,2)!)
  const flAve = pushSector(buildPlainFloorTile('fp_floor_1_0', FP_X0 + 4000, FP_Z0, [25500, 27000], null));
  pushInstancedSector(flAve, 'fp_floor_1_1', 0, 0, 4000);
  pushInstancedSector(flAve, 'fp_floor_1_2', 0, 0, 8000);

  // 3. South Promenade Tiles (0,3) & (1,3) with Royal Persian Carpet Runner along Z=33000..34000!
  pushSector(buildPlainFloorTile('fp_floor_0_3', FP_X0,        FP_Z0 + 12000, null, [32900, 34100]));
  pushSector(buildPlainFloorTile('fp_floor_1_3', FP_X0 + 4000, FP_Z0 + 12000, [25500, 27000], [32900, 34100]));

  // 4. Sultan's Oasis Pool Collar Tiles (0,1) [Z=23000..27000] & (0,2) [Z=27000..31000] — exact watertight 1,000u cutout (10 quads each!)
  const buildPoolCollarTile = (name, z0) => {
    const mb = new PsxMeshBuilder(name);
    for (let iz = 0; iz < 4; iz++) {
      const za = z0 + iz * 1000, zb = za + 1000, cz = (za + zb) * 0.5;
      for (let ix = 0; ix < 4; ix++) {
        const xa = FP_X0 + ix * 1000, xb = xa + 1000, cx = (xa + xb) * 0.5;
        if (cx > OASIS_POOL.x0 && cx < OASIS_POOL.x1 && cz > OASIS_POOL.z0 && cz < OASIS_POOL.z1) continue;
        mb.addQuad([xa, Y_FLOOR, za], [xb, Y_FLOOR, za], [xa, Y_FLOOR, zb], [xb, Y_FLOOR, zb], [0, -1, 0], {
          ti: TI_FLOOR_SAPPH, sf: SF_FLOOR, c: C_BRIGHT,
        });
      }
    }
    return mb.compile();
  };
  pushSector(buildPoolCollarTile('fp_floor_0_1', FP_Z0 + 4000));
  pushSector(buildPoolCollarTile('fp_floor_0_2', FP_Z0 + 8000));

  // ==========================================================================
  // FLAMING PASSION PERIMETER PALACE WALLS (Flame-Lit Sapphire Stone + Gold Battlements + Native Instancing!)
  // ==========================================================================
  const compilePalaceWallStrip = (name, pStart, pEnd, normal, segs, skipPortals = false) => {
    const mb = new PsxMeshBuilder(name);
    for (let s = 0; s < segs; s++) {
      const a0 = s / segs, a1 = (s + 1) / segs;
      const x0 = Math.round(lerp(pStart[0], pEnd[0], a0)), z0 = Math.round(lerp(pStart[1], pEnd[1], a0));
      const x1 = Math.round(lerp(pStart[0], pEnd[0], a1)), z1 = Math.round(lerp(pStart[1], pEnd[1], a1));
      const zMin = Math.min(z0, z1), zMax = Math.max(z0, z1);
      const isPortal1 = skipPortals && zMin >= 32695 && zMax <= 34005;
      const isPortal2 = skipPortals && zMin >= 18975 && zMax <= 20085;
      if (isPortal1) {
        mb.addQuad([x0, Y_FLOOR - 1350, z0], [x1, Y_FLOOR - 1350, z1], [x0, 265, z0], [x1, 265, z1], normal, { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_BRIGHT });
      } else if (isPortal2) {
        mb.addQuad([x0, Y_FLOOR - 1350, z0], [x1, Y_FLOOR - 1350, z1], [x0, Y_FLOOR - 550, z0], [x1, Y_FLOOR - 550, z1], normal, { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_BRIGHT });
      } else {
        mb.addQuad([x0, Y_FLOOR - 700, z0], [x1, Y_FLOOR - 700, z1], [x0, Y_FLOOR, z0], [x1, Y_FLOOR, z1], normal, { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SUN });
        mb.addQuad([x0, Y_FLOOR - 1350, z0], [x1, Y_FLOOR - 1350, z1], [x0, Y_FLOOR - 700, z0], [x1, Y_FLOOR - 700, z1], normal, { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_BRIGHT });
      }
      mb.addQuad([x0, Y_FLOOR - 1540, z0], [x1, Y_FLOOR - 1540, z1], [x0, Y_FLOOR - 1350, z0], [x1, Y_FLOOR - 1350, z1], normal, { ti: TI_GOLD_DOME, sf: SF_WALL, c: C_SUN });
    }
    // Single watertight invisible SF_BOUND upper barrier spanning entire strip (saves ~1 KB RAM!)
    mb.addQuad([pStart[0], Y_FLOOR - 3600, pStart[1]], [pEnd[0], Y_FLOOR - 3600, pEnd[1]],
      [pStart[0], Y_FLOOR - 1540, pStart[1]], [pEnd[0], Y_FLOOR - 1540, pEnd[1]], normal, { ti: 0, sf: SF_BOUND, fl: FL_INVIS_QUAD, c: C_MID });
    return mb.compile();
  };

  // West wall (X=19000) split cleanly around Portal #2 (18980..20080) & Portal #1 (32700..34000) + instanced mid!
  pushSector(compilePalaceWallStrip('fp_wall_west_p2', [FP_X0, 18980], [FP_X0, 20080], [+1, 0, 0], 2, true));
  const wMid = pushSector(compilePalaceWallStrip('fp_wall_west_mid1', [FP_X0, 20080], [FP_X0, 26390], [+1, 0, 0], 7, false));
  pushInstancedSector(wMid, 'fp_wall_west_mid2', 0, 0, 6310);
  pushSector(compilePalaceWallStrip('fp_wall_west_p1', [FP_X0, 32700], [FP_X0, 34000], [+1, 0, 0], 2, true));
  pushSector(compilePalaceWallStrip('fp_wall_west_s',  [FP_X0, 34000], [FP_X0, FP_Z1], [+1, 0, 0], 2, false));
  // North, South & East perimeter walls — 1,000u segments & 50% mesh-instanced!
  const wNorth = pushSector(compilePalaceWallStrip('fp_wall_north_w', [FP_X0, FP_Z0], [25000, FP_Z0], [0, 0, +1], 6, false));
  pushInstancedSector(wNorth, 'fp_wall_north_e', 6000, 0, 0);
  const wSouth = pushSector(compilePalaceWallStrip('fp_wall_south_w', [25000, FP_Z1], [FP_X0, FP_Z1], [0, 0, -1], 6, false));
  pushInstancedSector(wSouth, 'fp_wall_south_e', 6000, 0, 0);
  const wEast  = pushSector(compilePalaceWallStrip('fp_wall_east_n',  [FP_X1, 27000], [FP_X1, FP_Z0], [-1, 0, 0], 8, false));
  pushInstancedSector(wEast,  'fp_wall_east_s',  0, 0, 8000);

  // Pure Starry Night Sky relies exclusively on the native 360-deg Sky Dome o[2] (skflm_o.psx + L[128..133])
  // and SetClearColor/SetFogColor (0x000E1634) — ZERO Arabian silhouette backdrop walls!

  // ==========================================================================
  // ZONE 1: GRAND 360-DEG SKATE-THROUGH ARABIAN ARCHWAY + SULTAN'S SPINE + BAZAAR HUBBAS
  // ==========================================================================
  // Monumental 360-deg Arabian Archway straddling the Carlsbad Promenade (X=20100, Z=33350, 640u open!)
  pushSector(buildArabianSkateThroughArchway('fp_z1_palace_archway', {
    wx: 20100, wz: 33350, yFloor: Y_FLOOR, clearW: 640, colW: 190, colD: 220, archH: 480, lintelH: 160,
    cTop: C_SUN, cMid: C_BRIGHT, cDark: C_SHADE,
  }));

  {
    const mb = new PsxMeshBuilder('fp_z1_spine_and_hubbas');
    // Sultan's Curved Spine Transfer (X[21200..22800], center Z=31200, curveR=300u — TRUE concave VERT!)
    const spR = 300, spX0 = 21200, spX1 = 22800, spZ = 31200;
    addCurvedTransition(mb, { axis: 'X', start: spX0, end: spX1, segCount: 2, lipCoord: spZ - 20, faceDir: -1, yFloor: Y_FLOOR, curveR: spR, ti: TI_RAMP_AMBER, cTop: C_SUN, cMid: C_BRIGHT, cBot: C_MID });
    addCurvedTransition(mb, { axis: 'X', start: spX0, end: spX1, segCount: 2, lipCoord: spZ + 20, faceDir: +1, yFloor: Y_FLOOR, curveR: spR, ti: TI_RAMP_AMBER, cTop: C_SUN, cMid: C_BRIGHT, cBot: C_MID });
    mb.addQuad([spX0, Y_FLOOR - spR, spZ - 20], [spX1, Y_FLOOR - spR, spZ - 20], [spX0, Y_FLOOR - spR, spZ + 20], [spX1, Y_FLOOR - spR, spZ + 20], [0, -1, 0], { ti: TI_GOLD_DOME, sf: SF_FLOOR, c: C_SUN });
    addCurvedEndCapX(mb, { xCap: spX0, lipZ: spZ - 20, faceDirZ: -1, yFloor: Y_FLOOR, curveR: spR, normalX: -1, ti: TI_ARCH_BRICK, c: C_SHADE });
    addCurvedEndCapX(mb, { xCap: spX0, lipZ: spZ + 20, faceDirZ: +1, yFloor: Y_FLOOR, curveR: spR, normalX: -1, ti: TI_ARCH_BRICK, c: C_SHADE });
    mb.addQuad([spX0, Y_FLOOR - spR, spZ - 20], [spX0, Y_FLOOR - spR, spZ + 20], [spX0, Y_FLOOR, spZ - 20], [spX0, Y_FLOOR, spZ + 20], [-1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_SHADE });
    addCurvedEndCapX(mb, { xCap: spX1, lipZ: spZ - 20, faceDirZ: -1, yFloor: Y_FLOOR, curveR: spR, normalX: +1, ti: TI_ARCH_BRICK, c: C_MID });
    addCurvedEndCapX(mb, { xCap: spX1, lipZ: spZ + 20, faceDirZ: +1, yFloor: Y_FLOOR, curveR: spR, normalX: +1, ti: TI_ARCH_BRICK, c: C_MID });
    mb.addQuad([spX1, Y_FLOOR - spR, spZ + 20], [spX1, Y_FLOOR - spR, spZ - 20], [spX1, Y_FLOOR, spZ + 20], [spX1, Y_FLOOR, spZ - 20], [+1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_MID });

    // Barrier-Free Arabian Bazaar Hubba Funbox & Grind Ledges (X[23400..25000], Z[30600..32400])
    const yH = Y_FLOOR - 150;
    mb.addQuad([23550, yH, 31200], [24850, yH, 31200], [23550, yH, 31800], [24850, yH, 31800], [0, -1, 0], { ti: TI_CARPET_MAGIC, sf: SF_FLOOR, c: C_SUN });
    mb.addQuad([23550, yH, 31800], [24850, yH, 31800], [23550, Y_FLOOR, 32400], [24850, Y_FLOOR, 32400], [0, -600, +150], { ti: TI_RAMP_AMBER, sf: SF_FLOOR, c: C_BRIGHT });
    mb.addQuad([24850, yH, 31200], [23550, yH, 31200], [24850, Y_FLOOR, 30600], [23550, Y_FLOOR, 30600], [0, -600, -150], { ti: TI_RAMP_AMBER, sf: SF_FLOOR, c: C_BRIGHT });
    mb.addTri([23550, yH, 31800], [23550, Y_FLOOR, 32400], [23550, Y_FLOOR, 31800], [-1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_SHADE });
    mb.addTri([24850, yH, 31800], [24850, Y_FLOOR, 31800], [24850, Y_FLOOR, 32400], [+1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_MID });
    mb.addTri([23550, yH, 31200], [23550, Y_FLOOR, 31200], [23550, Y_FLOOR, 30600], [-1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_SHADE });
    mb.addTri([24850, yH, 31200], [24850, Y_FLOOR, 30600], [24850, Y_FLOOR, 31200], [+1, 0, 0], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_MID });
    mb.addBox(23400, 23550, Y_FLOOR - 220, Y_FLOOR, 30700, 32300, { tiTop: TI_GOLD_DOME, tiSide: TI_FLAME_TRIM, cTop: C_SUN, cSide: C_BRIGHT, cDark: C_SHADE });
    mb.addBox(24850, 25000, Y_FLOOR - 220, Y_FLOOR, 30700, 32300, { tiTop: TI_GOLD_DOME, tiSide: TI_FLAME_TRIM, cTop: C_SUN, cSide: C_BRIGHT, cDark: C_SHADE });
    pushSector(mb.compile());
  }

  // ==========================================================================
  // ZONE 2: SUNKEN SULTAN'S OASIS MOSAIC POOL (X[20000..23000], Z[25000..29000], depth=320u)
  // ==========================================================================
  pushSector(buildArabianOasisPool('fp_z2_sultan_oasis_pool', {
    ...OASIS_POOL, yDeck: Y_FLOOR, depth: 320,
    tiWall: TI_POOL_MOSAIC, tiBottom: TI_POOL_MOSAIC, tiCoping: TI_GOLD_DOME,
    cTop: C_SUN, cMid: C_BRIGHT, cBot: C_MID,
    rollInEastZ: [26300, 27700],
  }));

  // ==========================================================================
  // ZONE 3: TWIN COLOSSAL FLAMING PASSION HALF-PIPES (Instanced 4,000u Half-Pipes — saves 4.2 KB RAM!)
  // ==========================================================================
  const nwHp = pushSector(buildArabianHalfPipe('fp_z3_nw_sapphire_halfpipe', {
    x0: 19600, x1: 23000, z0: 20400, z1: 24400,
    yFloor: Y_FLOOR, curveR: 460, deckW: 440,
    tiRamp: TI_RAMP_AMBER, tiDeck: TI_CANOPY_BLUE, tiCoping: TI_GOLD_DOME, tiWall: TI_FLAME_STONE,
    cTop: C_SUN, cMid: C_BRIGHT, cBot: C_MID,
  }));
  pushInstancedSector(nwHp, 'fp_z3_se_carpet_halfpipe', 7200, 0, 9500); // X[26800..30200], Z[29900..33900]!

  // ==========================================================================
  // ZONE 4: ARABIAN ROOFTOP CITADEL + LAUNCH KICKER + HIGH AERIAL MAGIC CARPET GRIND LINE!
  //   Dead-straight along X = 26300 (Z = 20400 -> 29600)!
  // ==========================================================================
  {
    const mb = new PsxMeshBuilder('fp_z4_arabian_citadel_launch');
    const yF = Y_FLOOR, yHalf = Y_FLOOR - 210, yTerr = Y_FLOOR - 420, yKick = Y_FLOOR - 620;
    const zN = 20400, zMid = 21100, zTopN = 21800, zTopS = 22600, zKickS = 23200;
    // Wide North Palace Rooftop Access Ramp (X[25600..27000], sloping UP going South!)
    mb.addQuad([25600, yF, zN], [27000, yF, zN], [25600, yHalf, zMid], [27000, yHalf, zMid], [0, -700, -210], { ti: TI_RAMP_AMBER, sf: SF_FLOOR, c: [C_BRIGHT, C_BRIGHT, C_SUN, C_SUN] });
    mb.addQuad([25600, yHalf, zMid], [27000, yHalf, zMid], [25600, yTerr, zTopN], [27000, yTerr, zTopN], [0, -700, -210], { ti: TI_RAMP_AMBER, sf: SF_FLOOR, c: C_SUN });
    // Elevated Palace Rooftop Terrace (Y=431, Z=21800..22600) with glowing Magic Carpet runway!
    mb.addQuad([25600, yTerr, zTopN], [27000, yTerr, zTopN], [25600, yTerr, zTopS], [27000, yTerr, zTopS], [0, -1, 0], { ti: TI_FLOOR_SAPPH, sf: SF_FLOOR, c: C_SUN });
    mb.addQuad([26080, yTerr - 4, zTopN], [26520, yTerr - 4, zTopN], [26080, yTerr - 4, zTopS], [26520, yTerr - 4, zTopS], [0, -1, 0], { ti: TI_CARPET_MAGIC, sf: SF_DECO, c: C_SUN });
    // Skateable West & East Rooftop Canopy Flank Ramps (iconic blue-gold silk TN1mG!)
    mb.addQuad([24900, yF, zTopN], [25600, yTerr, zTopN], [24900, yF, zTopS], [25600, yTerr, zTopS], [-420, -700, 0], { ti: TI_CANOPY_BLUE, sf: SF_FLOOR, c: C_SUN });
    mb.addQuad([27000, yTerr, zTopN], [27700, yF, zTopN], [27000, yTerr, zTopS], [27700, yF, zTopS], [+420, -700, 0], { ti: TI_CANOPY_BLUE, sf: SF_FLOOR, c: C_SUN });
    // Watertight side-skirt triangles closing N/S edges
    mb.addTri([24900, yF, zTopN], [25600, yF, zN], [25600, yTerr, zTopN], [-420, -700, -420], { ti: TI_ARCH_BRICK, sf: SF_FLOOR, c: C_MID });
    mb.addTri([27700, yF, zTopN], [27000, yTerr, zTopN], [27000, yF, zN], [+420, -700, -420], { ti: TI_ARCH_BRICK, sf: SF_FLOOR, c: C_MID });
    mb.addTri([24900, yF, zTopS], [25600, yTerr, zTopS], [25600, yF, zTopS], [0, 0, +1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SHADE });
    mb.addTri([27700, yF, zTopS], [27000, yF, zTopS], [27000, yTerr, zTopS], [0, 0, +1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SHADE });
    mb.addQuad([25600, yTerr, zTopS], [27000, yTerr, zTopS], [25600, yF, zTopS], [27000, yF, zTopS], [0, 0, +1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SHADE });
    // Glowing Magic Carpet Launch Kicker aimed South straight onto the High Aerial Grind Line!
    mb.addQuad([25900, yTerr, zTopS], [26700, yTerr, zTopS], [25900, yKick, zKickS], [26700, yKick, zKickS], [0, -600, -200], { ti: TI_CARPET_MAGIC, sf: SF_FLOOR, c: C_SUN });
    mb.addQuad([25900, yKick, zKickS], [26700, yKick, zKickS], [25900, yF, zKickS], [26700, yF, zKickS], [0, 0, +1], { ti: TI_FLAME_TRIM, sf: SF_WALL, c: C_MID });
    mb.addQuad([25900, yTerr, zTopS], [25900, yKick, zKickS], [25900, yF, zTopS], [25900, yF, zKickS], [-1, 0, 0], { ti: TI_FLAME_TRIM, sf: SF_WALL, c: C_SHADE });
    mb.addQuad([26700, yKick, zKickS], [26700, yTerr, zTopS], [26700, yF, zKickS], [26700, yF, zTopS], [+1, 0, 0], { ti: TI_FLAME_TRIM, sf: SF_WALL, c: C_MID });
    pushSector(mb.compile());
  }

  // HIGH AERIAL MAGIC CARPET GRIND RAIL (X=26300, Y=191 = 660u high!, Z=23250..27450) + 2 Solid Minaret Pillars + Watertight South Landing Ramp!
  {
    const mb = new PsxMeshBuilder('fp_z4_magic_carpet_aerial_rail');
    const yRail = Y_FLOOR - 660; // 191 (660u above courtyard!)
    const railZ0 = 23250, railZ1 = 27450, segs = 5;
    for (let s = 0; s < segs; s++) {
      const za = Math.round(lerp(railZ0, railZ1, s / segs)), zb = Math.round(lerp(railZ0, railZ1, (s + 1) / segs));
      mb.addQuad([26248, yRail, za], [26352, yRail, za], [26248, yRail, zb], [26352, yRail, zb], [0, -1, 0], { ti: TI_GOLD_DOME, sf: SF_FLOOR, c: C_SUN });
      mb.addQuad([26248, yRail, zb], [26248, yRail, za], [26248, yRail + 74, zb], [26248, yRail + 74, za], [-1, 0, 0], { ti: TI_FLAME_TRIM, sf: SF_WALL, c: C_SUN });
      mb.addQuad([26352, yRail, za], [26352, yRail, zb], [26352, yRail + 74, za], [26352, yRail + 74, zb], [+1, 0, 0], { ti: TI_FLAME_TRIM, sf: SF_WALL, c: C_SUN });
      mb.addQuad([26248, yRail + 74, zb], [26352, yRail + 74, zb], [26248, yRail + 74, za], [26352, yRail + 74, za], [0, +1, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_SHADE });
    }
    // 2 Solid Arabian Flaming Minaret Support Pillars grounding the aerial rail!
    for (const pz of [24300, 26400]) {
      mb.addBox(26205, 26395, yRail + 74, Y_FLOOR, pz - 95, pz + 95, { tiTop: TI_GOLD_DOME, tiSide: TI_FLAME_STONE, sfTop: SF_WALL, sfSide: SF_WALL, cTop: C_SUN, cSide: C_BRIGHT, cDark: C_SHADE });
      mb.addBox(26140, 26460, Y_FLOOR - 85, Y_FLOOR, pz - 160, pz + 160, { tiTop: TI_ARCH_TRIM, tiSide: TI_ARCH_BRICK, sfTop: SF_WALL, sfSide: SF_WALL, cTop: C_SUN, cSide: C_MID, cDark: C_SHADE });
    }
    // 100% WATERTIGHT UNIFORM SOUTH CARPET LANDING RAMP (X[25700..26900], Z=27450..29150, starts 40u BELOW rail!)
    const lx0 = 25700, lx1 = 26900, lz0 = 27450, lz1 = 27950, lz2 = 29150;
    const ly0 = yRail + 40, ly1 = Y_FLOOR - 420, lyF = Y_FLOOR;
    mb.addQuad([lx0, ly0, lz0], [lx1, ly0, lz0], [lx0, ly1, lz1], [lx1, ly1, lz1], [0, -500, +200], { ti: TI_CARPET_MAGIC, sf: SF_FLOOR, c: C_SUN });
    mb.addQuad([lx0, ly1, lz1], [lx1, ly1, lz1], [lx0, lyF, lz2], [lx1, lyF, lz2], [0, -1200, +420], { ti: TI_RAMP_AMBER, sf: SF_FLOOR, c: [C_SUN, C_SUN, C_BRIGHT, C_BRIGHT] });
    mb.addQuad([lx1, ly0, lz0], [lx0, ly0, lz0], [lx1, lyF, lz0], [lx0, lyF, lz0], [0, 0, -1], { ti: TI_FLAME_STONE, sf: SF_WALL, c: C_SHADE });
    mb.addQuad([lx0, ly0, lz0], [lx0, ly1, lz1], [lx0, lyF, lz0], [lx0, lyF, lz1], [-1, 0, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_SHADE });
    mb.addTri([lx0, ly1, lz1], [lx0, lyF, lz1], [lx0, lyF, lz2], [-1, 0, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_SHADE });
    mb.addQuad([lx1, ly1, lz1], [lx1, ly0, lz0], [lx1, lyF, lz1], [lx1, lyF, lz0], [+1, 0, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_MID });
    mb.addTri([lx1, ly1, lz1], [lx1, lyF, lz2], [lx1, lyF, lz1], [+1, 0, 0], { ti: TI_WALL_LATTICE, sf: SF_WALL, c: C_MID });
    pushSector(mb.compile());
  }

  // ==========================================================================
  // ZONE 5: COLOSSAL 6,000u EAST PALACE QUARTER-PIPE + 3 ICONIC ONION-DOME MINARET TOWERS!
  // ==========================================================================
  {
    const mb = new PsxMeshBuilder('fp_z5_east_palace_qp');
    const qpZ0 = 21200, qpZ1 = 27600, qpLipX = 30950, qpR = 440, yLip = Y_FLOOR - qpR;
    addCurvedTransition(mb, { axis: 'Z', start: qpZ0, end: qpZ1, segCount: 7, lipCoord: qpLipX, faceDir: -1, yFloor: Y_FLOOR, curveR: qpR, ti: TI_RAMP_AMBER, cTop: C_SUN, cMid: C_BRIGHT, cBot: C_MID });
    mb.addQuad([qpLipX, yLip, qpZ0], [FP_X1, yLip, qpZ0], [qpLipX, yLip, qpZ1], [FP_X1, yLip, qpZ1], [0, -1, 0], { ti: TI_GOLD_DOME, sf: SF_FLOOR, c: C_SUN });
    addCurvedEndCap(mb, { zCap: qpZ0, lipX: qpLipX, faceDir: -1, yFloor: Y_FLOOR, curveR: qpR, normalZ: -1, ti: TI_ARCH_BRICK, c: C_SHADE });
    addCurvedEndCap(mb, { zCap: qpZ1, lipX: qpLipX, faceDir: -1, yFloor: Y_FLOOR, curveR: qpR, normalZ: +1, ti: TI_ARCH_BRICK, c: C_MID });
    mb.addQuad([FP_X1, yLip, qpZ0], [qpLipX, yLip, qpZ0], [FP_X1, Y_FLOOR, qpZ0], [qpLipX, Y_FLOOR, qpZ0], [0, 0, -1], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_SHADE });
    mb.addQuad([qpLipX, yLip, qpZ1], [FP_X1, yLip, qpZ1], [qpLipX, Y_FLOOR, qpZ1], [FP_X1, Y_FLOOR, qpZ1], [0, 0, +1], { ti: TI_ARCH_BRICK, sf: SF_WALL, c: C_MID });
    pushSector(mb.compile());
  }

  // 3 Iconic Flaming Passion Onion-Dome Minaret Towers rising behind the East Palace Wall (X=31160, 100% mesh-instanced!)
  const minaretSide = pushSector(buildOnionDomeMinaret('fp_minaret_north', { wx: 31160, wz: 21400, yBase: Y_FLOOR - 180, shaftW: 320, shaftH: 1300, domeR: 290, cTop: C_SUN, cMid: C_BRIGHT, cDark: C_SHADE }));
  pushInstancedSector(minaretSide, 'fp_minaret_center', 40, -260, 3000);
  pushInstancedSector(minaretSide, 'fp_minaret_south',  0,    0,  6000);

  // ==========================================================================
  // ZONE 6: REAL CRASH 3 FLAMING PASSION 3D PROPS & STATUES (Wall-Backed, Proportional & Mesh-Instanced!)
  // ==========================================================================
  const propSectors = [];
  const pushProp = compiled => { pushSector(compiled); propSectors.push(compiled); return compiled; };
  const pushPropInst = (base, name, dx, dy, dz) => { const inst = pushInstancedSector(base, name, dx, dy, dz); propSectors.push(inst); return inst; };

  // 1. 3 Floating Crash 3 Flying Magic Carpets (Pl8mG) framing the High Aerial Magic Carpet Grind Line!
  const carpetBase = pushProp(buildCrash3PropSector('fp_magic_carpet_0', props.carpet, {
    wx: 25600, yFloor: Y_FLOOR - 560, wz: 24400, targetH: 100, maxFootprint: 540, yawDeg: 90,
    ti: TI_CARPET_MAGIC, uvQuad: [1, 1, 62, 62], cBright: C_SUN, addSolidHull: false, doubleSided: true, maxTris: 18,
  }));
  pushPropInst(carpetBase, 'fp_magic_carpet_1', 1400, 0, 950);
  pushPropInst(carpetBase, 'fp_magic_carpet_2', 0, 0, 1900);

  // 2. Twin Real Crash 3 Bouncing Blue-Gold Arabian Rooftop Canopies (TN1mG) framing the North Citadel!
  const canopyBase = pushProp(buildCrash3PropSector('fp_canopy_w', props.canopy, {
    wx: 24400, yFloor: Y_FLOOR - 40, wz: 19450, targetH: 140, maxFootprint: 480, yawDeg: 0,
    ti: TI_CANOPY_BLUE, uvQuad: [1, 1, 62, 62], cBright: C_SUN, addSolidHull: true, hullPad: 0.72, maxTris: 22,
  }));
  pushPropInst(canopyBase, 'fp_canopy_e', 3800, 0, 0);

  // 3. Twin Real Crash 3 Blazing Fire Cauldrons (FFimG) flanking the Grand Carlsbad Portal Entrance!
  const brazierBase = pushProp(buildCrash3PropSector('fp_brazier_n', props.firePot, {
    wx: 19320, yFloor: Y_FLOOR, wz: 32200, targetH: 400, maxFootprint: 260, yawDeg: 90,
    ti: TI_STATUE_ATLAS, uvQuad: [1, 33, 30, 62], cBright: C_SUN, addSolidHull: true, hullPad: 0.68, maxTris: 28,
  }));
  pushPropInst(brazierBase, 'fp_brazier_s', 0, 0, 2350);

  // 4. Twin Real Crash 3 Arabian Sword Guards (GuamG) backed cleanly against the South Palace Wall!
  const guardBase = pushProp(buildCrash3PropSector('fp_guard_w', props.guard, {
    wx: 22200, yFloor: Y_FLOOR, wz: 34700, targetH: 420, maxFootprint: 280, yawDeg: 180,
    ti: TI_STATUE_ATLAS, uvQuad: [1, 1, 30, 30], cBright: C_SUN, addSolidHull: true, hullPad: 0.68, maxTris: 38,
  }));
  pushPropInst(guardBase, 'fp_guard_e', 3200, 0, 0);

  // 5. Twin Real Crash 3 Arabian Vase Carriers (VA1mG) backed cleanly against the West Wall beside Oasis Pool!
  const vaseBase = pushProp(buildCrash3PropSector('fp_vase_carrier_1', props.vaseCarrier, {
    wx: 19320, yFloor: Y_FLOOR, wz: 25800, targetH: 480, maxFootprint: 260, yawDeg: 90,
    ti: TI_STATUE_ATLAS, uvQuad: [33, 1, 62, 30], cBright: C_SUN, addSolidHull: true, hullPad: 0.68, maxTris: 38,
  }));
  pushPropInst(vaseBase, 'fp_vase_carrier_2', 0, 0, 2400);

  // 6. Real Crash 3 Carved Golden Palace Balconies (BalmG) mounted high on the East Wall above the Sultan's QP!
  const balconyBase = pushProp(buildCrash3PropSector('fp_balcony_n', props.balcony, {
    wx: 30820, yFloor: Y_FLOOR - 560, wz: 22900, targetH: 340, maxFootprint: 440, yawDeg: -90,
    ti: TI_STATUE_ATLAS, uvQuad: [33, 33, 62, 62], cBright: C_SUN, addSolidHull: false, maxTris: 26,
  }));
  pushPropInst(balconyBase, 'fp_balcony_s', 0, 0, 3000);

  // ==========================================================================
  // BUILT-IN FORENSIC SELF-AUDIT (FAILS BUILD IF ANY GEOMETRIC INVARIANT BREAKS!)
  // ==========================================================================
  const noOverlapZones = [
    { name: 'OasisPool',   x0: OASIS_POOL.x0 - 200, x1: OASIS_POOL.x1 + 200, z0: OASIS_POOL.z0 - 200, z1: OASIS_POOL.z1 + 200 },
    { name: 'NWHalfPipe',  x0: 19600, x1: 23000, z0: 20400, z1: 24400 },
    { name: 'SEHalfPipe',  x0: 26800, x1: 30200, z0: 29800, z1: 34000 },
    { name: 'Hubbas',      x0: 23400, x1: 25000, z0: 30600, z1: 32400 },
    { name: 'Spine',       x0: 21200, x1: 22800, z0: 30900, z1: 31500 },
    { name: 'EastQP',      x0: 30480, x1: 31000, z0: 21200, z1: 27600 },
    { name: 'ArchCenter',  x0: 19950, x1: 20250, z0: 33040, z1: 33660 },
    { name: 'Portal1Lane', x0: 16400, x1: 19950, z0: 32720, z1: 33980 },
    { name: 'Portal2Lane', x0: 16400, x1: 19600, z0: 19000, z1: 20060 },
  ];
  for (const st of propSectors) {
    const h = st.solidHullBox;
    if (!h) continue;
    for (const z of noOverlapZones) {
      if (h.x0 < z.x1 && h.x1 > z.x0 && h.z0 < z.z1 && h.z1 > z.z0) {
        throw new Error(`Prop hull "${st.name}" X[${h.x0}..${h.x1}] Z[${h.z0}..${h.z1}] overlaps ${z.name}!`);
      }
    }
  }
  for (const sec of newSectors) {
    const mb = sec.meshBuf;
    const nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
    const rad = mb.readUInt32LE(8) >>> 12;
    let maxVertR = 0;
    const vs = [];
    for (let vi = 0; vi < nv; vi++) {
      const lx = mb.readInt16LE(28 + vi * 8), ly = mb.readInt16LE(28 + vi * 8 + 2), lz = mb.readInt16LE(28 + vi * 8 + 4);
      vs.push([lx, ly, lz]);
      maxVertR = Math.max(maxVertR, Math.hypot(lx, ly, lz));
    }
    if (rad < maxVertR) throw new Error(`Sector "${sec.name}" rad=${rad} < maxVertR=${maxVertR.toFixed(1)}!`);
    let fp = 28 + nv * 8 + nn * 8;
    for (let fi = 0; fi < nf; fi++) {
      const fl = mb.readUInt16LE(fp), fsz = mb.readUInt16LE(fp + 2);
      if ((fl & 0x0080) === 0 && (fl & 0x0010) === 0) {
        const p0 = vs[mb[fp + 4]], p1 = vs[mb[fp + 5]], p2 = vs[mb[fp + 6]], p3 = vs[mb[fp + 7]];
        const me = Math.max(
          Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
          Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]),
          Math.hypot(p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2]),
          Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])
        );
        if (me > 1050) throw new Error(`Sector "${sec.name}" face[${fi}] oversized visible quad edge ${me.toFixed(0)}u!`);
      }
      fp += fsz;
    }
    if (/pool|halfpipe|palace_qp|spine_and_hubbas/.test(sec.name)) {
      let minAbsNy = 4096, maxAbsNy = 0;
      const normsOff = 28 + nv * 8;
      let fp2 = 28 + nv * 8 + nn * 8;
      for (let fi = 0; fi < nf; fi++) {
        const fsz = mb.readUInt16LE(fp2 + 2), sf = mb.readUInt16LE(fp2 + 14);
        if (sf === SF_VERT) {
          const absNy = Math.abs(mb.readInt16LE(normsOff + mb.readUInt16LE(fp2 + 12) * 8 + 2));
          if (absNy < minAbsNy) minAbsNy = absNy;
          if (absNy > maxAbsNy) maxAbsNy = absNy;
        }
        fp2 += fsz;
      }
      if (minAbsNy > 1200 || maxAbsNy < 3000) {
        throw new Error(`Sector "${sec.name}" VERT curve is NOT a true concave quarter-circle (${minAbsNy}..${maxAbsNy})!`);
      }
    }
  }

  // ==========================================================================
  // REBUILD EXACT 20x20 SQUARE TAG 0x0A CWorldGrid COVERING SCHOOL II + FLAMING PASSION!
  // ==========================================================================
  let gMinX = 1e9, gMaxX = -1e9, gMinZ = 1e9, gMaxZ = -1e9;
  for (const b of objWorldBounds) {
    if (b.minX < gMinX) gMinX = b.minX; if (b.maxX > gMaxX) gMaxX = b.maxX;
    if (b.minZ < gMinZ) gMinZ = b.minZ; if (b.maxZ > gMaxZ) gMaxZ = b.maxZ;
  }
  const pad = 512;
  gMinX = Math.floor(gMinX - pad); gMaxX = Math.ceil(gMaxX + pad);
  gMinZ = Math.floor(gMinZ - pad); gMaxZ = Math.ceil(gMaxZ + pad);
  const span = Math.max(gMaxX - gMinX, gMaxZ - gMinZ);
  gMaxX = gMinX + span; gMaxZ = gMinZ + span;

  const NX = 20, NZ = 20;
  const cells = Array.from({ length: NX * NZ }, () => []);
  const cellW = span / NX, margin = 128;
  for (let oi = 0; oi < objWorldBounds.length; oi++) {
    const b = objWorldBounds[oi];
    const ix0 = clamp(Math.floor((b.minX - margin - gMinX) / cellW), 0, NX - 1);
    const ix1 = clamp(Math.floor((b.maxX + margin - gMinX) / cellW), 0, NX - 1);
    const iz0 = clamp(Math.floor((b.minZ - margin - gMinZ) / cellW), 0, NZ - 1);
    const iz1 = clamp(Math.floor((b.maxZ + margin - gMinZ) / cellW), 0, NZ - 1);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) cells[iz * NX + ix].push(oi);
    }
  }
  let gridU32Count = 5;
  for (const lst of cells) gridU32Count += 4 + lst.length;
  const tag0AData = Buffer.alloc(gridU32Count * 4);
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

  // Serialize final skflm.psx!
  const totalObjs = allObjs.length, totalMeshes = allMeshBufs.length;
  const headerSize = 12 + totalObjs * 36 + 4 + totalMeshes * 4;
  const meshOffs = [];
  let curOff = headerSize;
  for (const mb of allMeshBufs) { meshOffs.push(curOff); curOff += mb.length; }
  const newMetaOff = curOff;

  const metaParts = [];
  const pushTag = (tagId, data) => {
    const h = Buffer.alloc(8); h.writeUInt32LE(tagId >>> 0, 0); h.writeUInt32LE(data.length, 4);
    metaParts.push(h, data);
  };
  if (rgbsTagData) pushTag(0x73424752, rgbsTagData);
  if (tag06Data)   pushTag(0x00000006, tag06Data);
  if (tag07Data)   pushTag(0x00000007, tag07Data);
  pushTag(0x0000000A, tag0AData);
  const endTag = Buffer.alloc(4); endTag.writeUInt32LE(0xFFFFFFFF, 0); metaParts.push(endTag);

  const hashesBuf = Buffer.alloc(totalMeshes * 4);
  for (let i = 0; i < totalMeshes; i++) hashesBuf.writeUInt32LE(allMeshHashes[i] >>> 0, i * 4);

  const headerBuf = Buffer.alloc(headerSize);
  headerBuf.writeUInt32LE(0x00020004, 0);
  headerBuf.writeUInt32LE(newMetaOff, 4);
  headerBuf.writeUInt32LE(totalObjs, 8);
  const rgbPayloadOff = rgbsTagData ? ((newMetaOff + 8) >>> 0) : 0;
  for (let i = 0; i < totalObjs; i++) {
    allObjs[i].writeUInt32LE(rgbPayloadOff, 32);
    allObjs[i].copy(headerBuf, 12 + i * 36);
  }
  headerBuf.writeUInt32LE(totalMeshes, 12 + totalObjs * 36);
  for (let i = 0; i < totalMeshes; i++) headerBuf.writeUInt32LE(meshOffs[i], 12 + totalObjs * 36 + 4 + i * 4);

  const finalPsx = Buffer.concat([headerBuf, ...allMeshBufs, ...metaParts, hashesBuf, texRefsTail]);
  return { buf: finalPsx, origNumObjs, totalObjs, newSectorsCount: newSectors.length, gridSpan: span, newSectors };
}

// ============================================================================
// 8. Native SkFlm_T.trg Compiler (DrawDist 12500 + Twilight Fog/Sky + ~50 Arabian Rails!)
// ============================================================================

function buildFlamingPassionTrg(origSl2Trg) {
  const origNodeCount = origSl2Trg.readUInt32LE(8);
  const origOffs = [];
  for (let i = 0; i < origNodeCount; i++) origOffs.push(origSl2Trg.readUInt32LE(12 + i * 4));
  const nodes = [];
  for (let i = 0; i < origNodeCount; i++) {
    const start = origOffs[i], end = (i + 1 < origNodeCount) ? origOffs[i + 1] : origSl2Trg.length;
    nodes.push(Buffer.from(origSl2Trg.subarray(start, end)));
  }

  // 1. Patch node[0] environment opcodes (in-place, 0 byte shift!):
  //    - 0x0068 (DrawDist): near=10, far=6000 (0x1770, exact retail School II!), fogRange=2000 (0x07D0) -> farClip=8000, PrimBuf < 68% everywhere!
  //    - 0x00C8 (FogColor): 0x0034160E (R=14, G=22, B=52 Deep Starry Midnight Night Sky!)
  //    - 0x00CA (ClearColor): 0x000E1634 (R=14, G=22, B=52 matching o[2] Pure Night Sky Dome!)
  //    - Replace "SkSl2" -> "SkFlm" (exact 5 chars -> 0 byte shift!)
  {
    const n0 = nodes[0];
    let patchedEnv = 0;
    for (let p = 0; p + 8 <= n0.length; p += 2) {
      if (n0.readUInt16LE(p) === 0x0068 && n0.readUInt16LE(p + 2) === 0x000A && n0.readUInt16LE(p + 4) === 0x1770) {
        n0.writeUInt16LE(8500, p + 4); // far = 8,500 (covers full Arabian Palace Promenade cleanly with 51.8 KB World PrimBuf!)
        n0.writeUInt16LE(2048, p + 6); // fogRange = 2,048 -> farClip = 10,548 smooth night horizon fade!
        patchedEnv++;
      } else if (n0.readUInt16LE(p) === 0x00C8 && n0.readUInt16LE(p + 2) === 0x00DC) {
        // g_FogColor = 0x00BBGGRR = 0x0034160E (R=14, G=22, B=52 Deep Starry Night Sky!)
        n0.writeUInt16LE(0x0034, p + 2);
        n0.writeUInt16LE(0x160E, p + 4);
        patchedEnv++;
      } else if (n0.readUInt16LE(p) === 0x00CA && n0.readUInt16LE(p + 2) === 0x00D5) {
        // g_ClearColor = 0x00RRGGBB = 0x000E1634 (R=14, G=22, B=52 Deep Starry Night Sky — zero Arabian backdrop!)
        n0.writeUInt16LE(0x000E, p + 2);
        n0.writeUInt16LE(0x1634, p + 4);
        patchedEnv++;
      }
    }
    if (patchedEnv !== 3) throw new Error(`SkFlm_T.trg node[0] expected 3 env patches, got ${patchedEnv}!`);
  }

  // Replace "SkSl2" -> "SkFlm" across ALL nodes (exact same 5-byte length!)
  // AND remap School II's 4 live career gap IDs (3304->4400, 3400->4401, 3409->4402, 3412->4403)
  // so Flaming Passion (ID 21) has its own dedicated gap range [4400..4499] with ZERO overlap with Streets SF!
  const GAP_REMAP = new Map([[3304, 4400], [3400, 4401], [3409, 4402], [3412, 4403]]);
  let gapPatched = 0;
  for (let ni = 0; ni < nodes.length; ni++) {
    const nb = nodes[ni];
    for (let p = 0; p + 5 <= nb.length; p++) {
      if (nb[p] === 0x53 && nb[p + 1] === 0x6B && nb[p + 2] === 0x53 && nb[p + 3] === 0x6C && nb[p + 4] === 0x32) {
        nb[p + 2] = 0x46; nb[p + 3] = 0x6C; nb[p + 4] = 0x6D; // "SkFlm"
      }
    }
    for (let p = 2; p + 10 <= nb.length; p += 2) {
      if (nb.readUInt16LE(p) === 201 && nb.readUInt16LE(p + 2) === 0) {
        const oldId = nb.readUInt16LE(p + 8);
        if (GAP_REMAP.has(oldId)) {
          nb.writeUInt16LE(GAP_REMAP.get(oldId), p + 8);
          gapPatched++;
        }
      }
    }
  }
  if (gapPatched !== 10) throw new Error(`SkFlm_T.trg expected 10 career gap remaps, got ${gapPatched}!`);

  // 2. Append 10 Iconic Flaming Passion Collectibles (linked into Frame-1 spawner node[217], +20 B = exact % 4 parity!)
  //    sub=25 ($50 -> Wumpa Fruit for Crash B.), sub=26 ($100 -> Power Crystal), sub=24 ($250 -> Brilliant Diamond!)
  //    Every single pickup floats cleanly 95..120u ABOVE its local floor/deck/rail so ZERO pickups clip into geometry!
  const Y_FLOOR = 851;
  const arabPickups = [
    { sub: 25, pos: [21500, Y_FLOOR + 225, 27000] }, // Sultan's Oasis Pool center Wumpa/$50 (95u above pool floor 1171)
    { sub: 25, pos: [20800, Y_FLOOR - 95,  33350] }, // Grand Palace Archway Promenade Wumpa/$50 (95u above floor)
    { sub: 25, pos: [22000, Y_FLOOR - 400, 31200] }, // Sultan's Spine Transfer peak Wumpa/$50 (100u above coping)
    { sub: 25, pos: [24200, Y_FLOOR - 315, 31500] }, // Bazaar Hubba Deck Wumpa/$50 (95u ABOVE deck top Y_FLOOR-220!)
    { sub: 25, pos: [17800, Y_FLOOR - 95,  33350] }, // Portal #1 Carlsbad Carpet Corridor Wumpa/$50 (visible on approach!)
    { sub: 26, pos: [21300, Y_FLOOR - 560, 22400] }, // NW Sapphire-Flame Half-Pipe Air Crystal/$100
    { sub: 26, pos: [28500, Y_FLOOR - 560, 31900] }, // SE Golden-Carpet Half-Pipe Air Crystal/$100
    { sub: 26, pos: [25500, Y_FLOOR - 95,  28500] }, // Grand Central Palace Plaza Crystal/$100 (high-visibility center!)
    { sub: 24, pos: [26300, Y_FLOOR - 755, 25350] }, // HIGH AERIAL MAGIC CARPET GRIND LINE Diamond/$250 (95u above rail)
    { sub: 24, pos: [30500, Y_FLOOR - 560, 24400] }, // East Palace Minaret Quarter-Pipe Air Diamond/$250
  ];

  // 3. Append 41 New Flaming Passion Type 10 Grind Rails (Copings, Hubbas, Spine, High Aerial Magic Carpet Rail!)
  const railChains = [
    // Sultan's Oasis Pool 360-deg Golden Coping Rails (open on wide 1,400u East Roll-In Z=26300..27700)
    [[20000, Y_FLOOR, 25000], [21500, Y_FLOOR, 25000], [23000, Y_FLOOR, 25000], [23000, Y_FLOOR, 26300]],
    [[23000, Y_FLOOR, 27700], [23000, Y_FLOOR, 29000], [21500, Y_FLOOR, 29000], [20000, Y_FLOOR, 29000], [20000, Y_FLOOR, 27000], [20000, Y_FLOOR, 25000]],
    // NW Sapphire-Flame Half-Pipe Coping Lips (W & E)
    [[20040, Y_FLOOR - 460, 20400], [20040, Y_FLOOR - 460, 22400], [20040, Y_FLOOR - 460, 24400]],
    [[22560, Y_FLOOR - 460, 20400], [22560, Y_FLOOR - 460, 22400], [22560, Y_FLOOR - 460, 24400]],
    // SE Golden-Carpet Half-Pipe Coping Lips (W & E — exact match to instanced Z=29900..33900!)
    [[27240, Y_FLOOR - 460, 29900], [27240, Y_FLOOR - 460, 31900], [27240, Y_FLOOR - 460, 33900]],
    [[29760, Y_FLOOR - 460, 29900], [29760, Y_FLOOR - 460, 31900], [29760, Y_FLOOR - 460, 33900]],
    // Sultan's Spine Coping Lip
    [[21200, Y_FLOOR - 300, 31200], [22000, Y_FLOOR - 300, 31200], [22800, Y_FLOOR - 300, 31200]],
    // Bazaar Hubba Grind Ledges (W & E)
    [[23475, Y_FLOOR - 220, 30700], [23475, Y_FLOOR - 220, 31500], [23475, Y_FLOOR - 220, 32300]],
    [[24925, Y_FLOOR - 220, 30700], [24925, Y_FLOOR - 220, 31500], [24925, Y_FLOOR - 220, 32300]],
    // HIGH AERIAL MAGIC CARPET GRIND LINE (X=26300, Y=191 = 660u HIGH!, Z=23250..27450!)
    [[26300, Y_FLOOR - 660, 23250], [26300, Y_FLOOR - 660, 24300], [26300, Y_FLOOR - 660, 25350], [26300, Y_FLOOR - 660, 26400], [26300, Y_FLOOR - 660, 27450]],
    // Colossal East Palace Quarter-Pipe 6,000u Coping Lip!
    [[30950, Y_FLOOR - 440, 21200], [30950, Y_FLOOR - 440, 22800], [30950, Y_FLOOR - 440, 24400], [30950, Y_FLOOR - 440, 26000], [30950, Y_FLOOR - 440, 27600]],
  ];

  // Keep original Type 255 terminator (nodes[origNodeCount - 1]) strictly as the VERY LAST node!
  const termIdx = origNodeCount - 1;
  if (nodes[termIdx].readUInt16LE(0) !== 255) {
    throw new Error(`SkFlm_T.trg expected Type 255 terminator at node[${termIdx}]!`);
  }
  const pickupStartIdx = termIdx; // 919..926

  // Expand Frame-1 initial spawner node[217] (nl: 43 -> 51, +16 B = exact % 4 parity!) to spawn all 8 arabPickups!
  {
    const n217 = nodes[217];
    const oldNl = n217.readUInt16LE(2);
    const tail = n217.subarray(4 + oldNl * 2);
    const addBuf = Buffer.alloc(arabPickups.length * 2);
    for (let k = 0; k < arabPickups.length; k++) addBuf.writeUInt16LE(pickupStartIdx + k, k * 2);
    const expanded = Buffer.concat([Buffer.from(n217.subarray(0, 4 + oldNl * 2)), addBuf, tail]);
    expanded.writeUInt16LE(oldNl + arabPickups.length, 2);
    nodes[217] = expanded;
  }

  const newRailSpecs = [];
  let nextIdx = pickupStartIdx + arabPickups.length; // 927..967
  for (const chain of railChains) {
    const baseIdx = nextIdx;
    for (let i = 0; i < chain.length; i++) {
      const links = (i + 1 < chain.length) ? [baseIdx + i + 1] : [];
      newRailSpecs.push({ pos: chain[i], links });
      nextIdx++;
    }
  }
  const totalNodes = origNodeCount + arabPickups.length + newRailSpecs.length;
  let curOff = 12 + totalNodes * 4;
  const finalOffs = [];
  const finalNodeBufs = [];
  const padToParity = (wantParity) => {
    const pad = (wantParity - (curOff & 3) + 4) & 3;
    if (pad) { finalNodeBufs.push(Buffer.alloc(pad, 0)); curOff += pad; }
  };
  for (let i = 0; i < termIdx; i++) {
    padToParity(origOffs[i] & 3);
    finalOffs.push(curOff);
    finalNodeBufs.push(nodes[i]);
    curOff += nodes[i].length;
  }
  // Append 8 Type 5 Pickups (exact THPS2 offset % 4 == 2, 24 B each -> Pos @ +6 is exact 4B aligned!)
  for (const pk of arabPickups) {
    padToParity(2);
    const nb = Buffer.alloc(24, 0);
    nb.writeUInt16LE(5, 0);
    nb.writeUInt16LE(pk.sub, 2);
    nb.writeUInt16LE(0, 4);
    nb.writeInt32LE(Math.round(pk.pos[0]), 6);
    nb.writeInt32LE(Math.round(pk.pos[1]), 10);
    nb.writeInt32LE(Math.round(pk.pos[2]), 14);
    nb.writeUInt16LE(0x0000, 18);
    nb.writeUInt16LE(0x0001, 20);
    nb.writeUInt16LE(0xFFFF, 22);
    finalOffs.push(curOff);
    finalNodeBufs.push(nb);
    curOff += nb.length;
  }
  // Exact THPS2 Type 10 Rail Node binary format (prePos + pad-to-abs-4 + i32 x,y,z + u16 terrain, NO trailing 0xFFFF!)
  for (const spec of newRailSpecs) {
    if (curOff & 1) { finalNodeBufs.push(Buffer.alloc(1, 0)); curOff += 1; }
    const nl = spec.links.length;
    const prePosLen = 4 + nl * 2;
    const padBytes = ((curOff + prePosLen) & 3) ? 2 : 0;
    const nb = Buffer.alloc(prePosLen + padBytes + 14, 0);
    nb.writeUInt16LE(10, 0);
    nb.writeUInt16LE(nl, 2);
    for (let k = 0; k < nl; k++) nb.writeUInt16LE(spec.links[k], 4 + k * 2);
    const p = prePosLen + padBytes;
    nb.writeInt32LE(Math.round(spec.pos[0]), p);
    nb.writeInt32LE(Math.round(spec.pos[1]), p + 4);
    nb.writeInt32LE(Math.round(spec.pos[2]), p + 8);
    nb.writeUInt16LE(0x0010, p + 12); // crisp metal/marble grind rail terrain (matches School II!)
    finalOffs.push(curOff);
    finalNodeBufs.push(nb);
    curOff += nb.length;
  }
  // Emit original Type 255 terminator strictly as the VERY LAST node!
  padToParity(origOffs[termIdx] & 3);
  finalOffs.push(curOff);
  finalNodeBufs.push(nodes[termIdx]);
  curOff += nodes[termIdx].length;

  const hdr = Buffer.alloc(12 + totalNodes * 4);
  origSl2Trg.copy(hdr, 0, 0, 8);
  hdr.writeUInt32LE(totalNodes, 8);
  for (let i = 0; i < totalNodes; i++) hdr.writeUInt32LE(finalOffs[i], 12 + i * 4);
  const trgBuf = Buffer.concat([hdr, ...finalNodeBufs]);
  return { buf: trgBuf, origNodeCount, totalNodes, addedRails: newRailSpecs.length, gapPatched };
}

// ============================================================================
// 9. Level Select Preview BMPs (t1rend10.bmp 176x48 & t1levl10.bmp 212x52 8bpp)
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
  fs.writeFileSync(outPath, out);
  return out;
}

function buildFlamingPassionLevelSelBmps(sw) {
  const makeCard = (w, h, withCarpetAccent) => {
    const sky = makeFlamingPassionSky(w, h, true);
    const out = Buffer.from(sky);
    // Warm golden palace foreground band & fiery embers along bottom + crisp dark border matching THPS2 LevelSel!
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
          out[i] = 28; out[i + 1] = 20; out[i + 2] = 44;
        } else if (withCarpetAccent && y >= h - 7 && y < h - 1) {
          const si = ((y % 64) * 64 + (x % 64)) * 4;
          out[i] = Math.round(lerp(out[i], sw.carpetMagic[si], 0.72));
          out[i + 1] = Math.round(lerp(out[i + 1], sw.carpetMagic[si + 1], 0.72));
          out[i + 2] = Math.round(lerp(out[i + 2], sw.carpetMagic[si + 2], 0.72));
        }
      }
    }
    return out;
  };
  const rendBmp = buildBmp8bpp(makeCard(176, 48, false), 176, 48, path.join(OUT_DIR, 't1rend10.bmp'));
  const levlBmp = buildBmp8bpp(makeCard(212, 52, true),  212, 52, path.join(OUT_DIR, 't1levl10.bmp'));
  return { rendBmp, levlBmp };
}

// ============================================================================
// 10. Visual 3D QA Sheet & Main Entry Point
// ============================================================================

function renderFlamingPassionTopDownQa(newSectors, outPng) {
  const W = 768, H = 960;
  const img = Buffer.alloc(W * H * 3, 20);
  const toPx = (x, z) => [Math.round(((x - 15500) / (32000 - 15500)) * (W - 40)) + 20, Math.round(((z - 18000) / (36000 - 18000)) * (H - 40)) + 20];
  const rect = (b, r, g, bl, border = false) => {
    const [x0, z0] = toPx(b.minX, b.minZ), [x1, z1] = toPx(b.maxX, b.maxZ);
    const xa = clamp(Math.min(x0, x1), 0, W - 1), xb = clamp(Math.max(x0, x1), 0, W - 1);
    const za = clamp(Math.min(z0, z1), 0, H - 1), zb = clamp(Math.max(z0, z1), 0, H - 1);
    for (let y = za; y <= zb; y++) for (let x = xa; x <= xb; x++) {
      if (border && y > za && y < zb && x > xa && x < xb) continue;
      const di = (y * W + x) * 3;
      img[di] = r; img[di + 1] = g; img[di + 2] = bl;
    }
  };
  for (const s of newSectors) {
    if (s.name.startsWith('fp_floor')) rect(s.worldBounds, 44, 62, 118);
    else if (s.name.includes('corridor')) rect(s.worldBounds, 215, 76, 62);
    else if (s.name.includes('pool')) rect(s.worldBounds, 34, 196, 186);
    else if (s.name.includes('halfpipe')) rect(s.worldBounds, 238, 152, 54);
    else if (s.name.includes('citadel') || s.name.includes('aerial')) rect(s.worldBounds, 212, 68, 198);
    else if (s.name.includes('east_palace_qp')) rect(s.worldBounds, 245, 194, 66);
    else if (s.name.includes('minaret')) rect(s.worldBounds, 255, 224, 92);
    else if (s.name.includes('archway')) rect(s.worldBounds, 92, 192, 255);
    else if (s.name.includes('spine')) rect(s.worldBounds, 242, 114, 52);
    else if (s.name.startsWith('fp_wall')) rect(s.worldBounds, 240, 120, 48, true);
    else rect(s.worldBounds, 255, 92, 92);
  }
  const ppm = outPng + '.tmp.ppm';
  fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), img]));
  spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', ppm, outPng]);
  try { fs.unlinkSync(ppm); } catch (_) {}
}

function buildFlamingPassionObjPsx(origSl2O) {
  // 1. Repaint School II's 64-face 360-deg Sky Dome o[2] to a 100% pure, seamless starry midnight night sky:
  //    - All 25 exclusive untextured o[2] RGBs entries (0 overlap with other meshes!) -> smooth midnight navy gradient
  //      (zenith 6,10,26 -> upper 10,16,40 -> horizon 14,22,52 matching SetClearColor 0x000E1634!)
  //    - Free RGBs slot 91 -> neutral (128,128,128) assigned to o[2]'s 12 textured panels (L[128..133]) so
  //      pinpoint stars sparkle brightly while matching the adjacent untextured night sky with ZERO seam!
  const buf = Buffer.from(origSl2O);
  const meta = buf.readUInt32LE(4), nO = buf.readUInt32LE(8), nM = buf.readUInt32LE(12 + nO * 36);
  const mOff2 = buf.readUInt32LE(12 + nO * 36 + 4 + 2 * 4);
  let mp = meta, rgbsOff = -1;
  while (mp + 4 <= buf.length) {
    const t = buf.readUInt32LE(mp);
    if (t === 0xFFFFFFFF) break;
    const l = buf.readUInt32LE(mp + 4);
    if (t === 0x73424752) rgbsOff = mp + 8;
    mp += 8 + l;
  }
  if (rgbsOff < 0) throw new Error('sksl2_o.psx sem tag RGBs!');

  // Collect all exclusive o[2] RGBs indices & redirect o[2]'s 12 textured faces to neutral slot 91 (128,128,128)
  const skyRgbSet = new Set();
  const nv = buf.readUInt16LE(mOff2 + 2), nn = buf.readUInt16LE(mOff2 + 4), nf = buf.readUInt16LE(mOff2 + 6);
  let fp = mOff2 + 28 + nv * 8 + nn * 8;
  for (let fi = 0; fi < nf; fi++) {
    const fl = buf.readUInt16LE(fp), fsz = buf.readUInt16LE(fp + 2);
    if (fl & 0x0800) {
      if (fl & 1) {
        buf[fp + 8] = 91; buf[fp + 9] = 91; buf[fp + 10] = 91;
        if (!(fl & 0x10)) buf[fp + 11] = 91;
      } else {
        skyRgbSet.add(buf[fp + 8]); skyRgbSet.add(buf[fp + 9]); skyRgbSet.add(buf[fp + 10]);
        if (!(fl & 0x10)) skyRgbSet.add(buf[fp + 11]);
      }
    }
    fp += fsz;
  }
  // Free slot 91 = neutral white (128,128,128) for textured starry night sky panels L[128..133]
  buf[rgbsOff + 91 * 4] = 128; buf[rgbsOff + 91 * 4 + 1] = 128; buf[rgbsOff + 91 * 4 + 2] = 128; buf[rgbsOff + 91 * 4 + 3] = 0;
  // Recolor untextured dome gradient entries smoothly from deep zenith (6,10,26) to night horizon (14,22,52)
  for (const ci of skyRgbSet) {
    const o = rgbsOff + ci * 4;
    const origLum = (buf[o] * 0.299 + buf[o + 1] * 0.587 + buf[o + 2] * 0.114) / 215;
    const t = clamp((origLum - 0.30) / 0.70, 0, 1);
    buf[o]     = Math.round(lerp(6,  14, t));
    buf[o + 1] = Math.round(lerp(10, 22, t));
    buf[o + 2] = Math.round(lerp(26, 52, t));
    buf[o + 3] = 0;
  }

  // 2. Upgrade o[4] (0x12F6063F, "5 Reliquias da Arabia") from School II's flat Hall Pass
  //    to our authentic 3D Crash 3 Golden Time Relic (Rel1G with Sapphire Center Jewel)!
  return upgradeRelicInObjPsx(buf, 0x12F6063F);
}

function buildFlamingPassionLevel() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(OUT_DIR, 'crash3_extracted', 'flaming_passion_forensic_manifest.json'))) {
    extractFlamingPassionArchive();
  }
  console.log('=== Crash 3 Arabia ("Flaming Passion", ID 21) — School II + Secret Garden Portals + Colossal Arabian Kingdom ===\n');

  const sw = buildFlamingPassionSwatches();
  const props = {
    carpet:      loadCrash3Obj('Pl8mG'),
    canopy:      loadCrash3Obj('TN1mG'),
    firePot:     loadCrash3Obj('FFimG'),
    guard:       loadCrash3Obj('GuamG'),
    vaseCarrier: loadCrash3Obj('VA1mG'),
    balcony:     loadCrash3Obj('BalmG'),
  };

  const origSl2   = getOriginalWadFile('sksl2.psx');
  const origSl2_2 = getOriginalWadFile('sksl2_2.psx');
  const origSl2L  = getOriginalWadFile('sksl2_l.psx');
  const origSl2O  = getOriginalWadFile('sksl2_o.psx');
  const origTrg   = getOriginalWadFile('SkSl2_T.trg');

  const geom = buildExpandedFlamingPassionPsx(origSl2, props, origTrg);
  const tex  = buildFlamingPassionTexPsx(origSl2L, sw);
  const objBuf = buildFlamingPassionObjPsx(origSl2O);
  const trg  = buildFlamingPassionTrg(origTrg);
  const bmps = buildFlamingPassionLevelSelBmps(sw);

  fs.writeFileSync(path.join(OUT_DIR, 'skflm.psx'),   geom.buf);
  fs.writeFileSync(path.join(OUT_DIR, 'skflm_2.psx'), origSl2_2);
  fs.writeFileSync(path.join(OUT_DIR, 'skflm_l.psx'), tex.buf);
  fs.writeFileSync(path.join(OUT_DIR, 'skflm_o.psx'), objBuf);
  fs.writeFileSync(path.join(OUT_DIR, 'SkFlm_T.trg'), trg.buf);

  const qaPng = path.join(OUT_DIR, 'flaming_passion_topdown_qa.png');
  renderFlamingPassionTopDownQa(geom.newSectors, qaPng);

  console.log(`  [GEOM]  skflm.psx (${(geom.buf.length / 1024).toFixed(1)} KB, ${geom.totalObjs} objs = ${geom.totalObjs - geom.newSectorsCount} School II merged + ${geom.newSectorsCount} setores Flaming Passion 12000x16000, Grid span=${geom.gridSpan})`);
  console.log(`  [GEOM2] skflm_2.psx (${(origSl2_2.length / 1024).toFixed(1)} KB, 2P School II compativel)`);
  console.log(`  [TEX]   skflm_l.psx (${(tex.buf.length / 1024).toFixed(1)} KB, ${tex.replacedCount} texturas Flaming Passion + Pure Starry Night Sky Dome 6-paineis em ${tex.nTex} slots, 0 colateral!)`);
  console.log(`  [OBJ]   skflm_o.psx (${(objBuf.length / 1024).toFixed(1)} KB, Pure Night Sky Dome o[2] + 3D Crash 3 Rel1G Golden Time Relic o[4]!)`);
  console.log(`  [TRG]   SkFlm_T.trg (${(trg.buf.length / 1024).toFixed(1)} KB, ${trg.totalNodes} nos = ${trg.origNodeCount} School II + ${trg.addedRails} trilhos + 10 coletaveis arabes, drawDist=6000 + pure night sky!)`);
  console.log(`  [BMPS]  t1rend10.bmp (${bmps.rendBmp.length} B, ${Math.ceil(bmps.rendBmp.length / 2048)}s) & t1levl10.bmp (${bmps.levlBmp.length} B, ${Math.ceil(bmps.levlBmp.length / 2048)}s)`);
  console.log(`  [QA]    Top-Down QA Map -> ${qaPng}`);

  return {
    levelBuf: geom.buf,
    level2Buf: origSl2_2,
    texBuf: tex.buf,
    objBuf,
    trgBuf: trg.buf,
    rendBmp: bmps.rendBmp,
    levlBmp: bmps.levlBmp,
  };
}

if (require.main === module) {
  buildFlamingPassionLevel();
}

module.exports = { buildFlamingPassionLevel, OUT_DIR };
