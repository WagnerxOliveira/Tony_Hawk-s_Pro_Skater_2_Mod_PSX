#!/usr/bin/env node
'use strict';

/**
 * Crash Bandicoot 3: Warped — AAA PS1 2D-Seamless Floor & World Material Engine
 *
 * Generates hardware-native PS1 (32x32 / 64x64 / 64x32 / 32x64) 100% U+V torus-periodic
 * architectural & terrain textures strictly faithful to each Crash Bandicoot 3 stage's
 * authentic Naughty Dog art direction, color harmony, and micro-texture grain:
 *
 *   20: Tomb Time          — Sunlit Egyptian sandstone flagstones, ochre dust & lapis-gold trim
 *   21: Flaming Passion    — Moonlit Arabian sandstone courtyard, limestone & royal crimson/gold carpet
 *   22: Toad Village       — Medieval rounded cobblestones, lush emerald meadow grass, warm village dirt & castle stone
 *   23: Bone Yard          — Prehistoric cracked ochre mud, volcanic dark basalt w/ amber fissures & jungle fern moss
 *   24: Orient Express     — Great Wall weathered grey-buff flagstones, mossy cobbles & imperial vermilion-gold masonry
 *   25: Future Frenzy      — Gunmetal & slate-blue riveted sci-fi deck plates, industrial hex grating & cyan-lime neon trims
 *   26: Under Pressure     — Atlantis carved turquoise temple flagstones w/ water caustics, coral limestone & antique gold inlays
 *   27: Hog Ride 51        — Route 51 sun-weathered desert asphalt, red-ochre canyon sandstone & Area 51 alien deck plating
 *   28: Colosseum Chaos    — Sunlit golden Roman arena sand w/ windswept ripples, cream travertine marble & imperial crimson-gold
 *   29: Cortex Warp Finale — Time Twister indigo-violet geometric tiles w/ brass inlays & Cortex riveted fortress tech plates
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp  = (a, b, t) => a + (b - a) * t;

// Deterministic fast 2D periodic integer hash -> [0, 1)
function hash2(ix, iy, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

// Smoothstep
function smooth(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

// True 2D torus-periodic value noise with integer period (px, py)
function periodicNoise(u, v, px, py, seed) {
  const fx = ((u % 1) + 1) % 1 * px;
  const fy = ((v % 1) + 1) % 1 * py;
  const x0 = Math.floor(fx) % px;
  const y0 = Math.floor(fy) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const tx = smooth(fx - Math.floor(fx));
  const ty = smooth(fy - Math.floor(fy));
  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);
  return lerp(lerp(n00, n10, tx), lerp(n01, n11, tx), ty);
}

// 3-octave torus-periodic fBm -> [0, 1]
function periodicFbm(u, v, baseFreq, seed) {
  const f1 = Math.max(2, Math.round(baseFreq));
  const f2 = f1 * 2;
  const f3 = f1 * 4;
  return (
    periodicNoise(u, v, f1, f1, seed) * 0.56 +
    periodicNoise(u, v, f2, f2, seed + 17) * 0.30 +
    periodicNoise(u, v, f3, f3, seed + 53) * 0.14
  );
}

// Torus-wrapped Voronoi cellular distance (F1, F2, cellId, relDx, relDy) -> 100% seamless U & V!
function periodicVoronoi(u, v, gx, gy, jitter, seed) {
  const fx = ((u % 1) + 1) % 1 * gx;
  const fy = ((v % 1) + 1) % 1 * gy;
  const cx = Math.floor(fx);
  const cy = Math.floor(fy);
  let d1 = 1e9, d2 = 1e9, bestId = 0, bDx = 0, bDy = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const nx = ((cx + ox) % gx + gx) % gx;
      const ny = ((cy + oy) % gy + gy) % gy;
      const rx = 0.5 + (hash2(nx, ny, seed + 11) - 0.5) * jitter;
      const ry = 0.5 + (hash2(nx, ny, seed + 37) - 0.5) * jitter;
      const px = cx + ox + rx;
      const py = cy + oy + ry;
      const dx = fx - px;
      const dy = fy - py;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestId = hash2(nx, ny, seed + 91);
        bDx = dx;
        bDy = dy;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { d1, d2, edge: d2 - d1, cellId: bestId, dx: bDx, dy: bDy };
}

function mixRgb(a, b, t) {
  return [
    lerp(a[0], b[0], t),
    lerp(a[1], b[1], t),
    lerp(a[2], b[2], t),
  ];
}

function scaleRgb(c, s) {
  return [c[0] * s, c[1] * s, c[2] * s];
}

/**
 * Extract clean high-pass zero-mean micro-grain (64x64 float [-1..+1]) from authentic Crash 3 TPAG sheets
 * ONLY from fully opaque, non-cluttered uniform regions (never sprites or cutouts!).
 */
function buildCleanMicroGrain(tpagSwatches) {
  const G = 64;
  const grain = new Float32Array(G * G);
  if (!tpagSwatches || tpagSwatches.length === 0) return grain;
  // Pick swatch with cleanest moderate variance (stdL 14..38, not noisy sprites)
  let best = tpagSwatches[0];
  let bestScore = -1e9;
  for (const sw of tpagSwatches) {
    const sc = -Math.abs((sw.stdL || 24) - 22);
    if (sc > bestScore) { bestScore = sc; best = sw; }
  }
  const src = best.rgba64;
  if (!src || src.length !== G * G * 4) return grain;
  // Convert to luminance & make 2D periodic via box-blur high-pass subtraction
  const lum = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    const o = i * 4;
    lum[i] = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
  }
  // 2D torus edge-blend on lum so grain itself never shows U or V seams
  const smoothLum = new Float32Array(G * G);
  const bw = 6;
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      let v = lum[y * G + x];
      if (x < bw) v = lerp(lum[y * G + (G - 1 - x)], v, 0.5 + 0.5 * (x / bw));
      else if (x >= G - bw) v = lerp(lum[y * G + (G - 1 - x)], v, 0.5 + 0.5 * ((G - 1 - x) / bw));
      smoothLum[y * G + x] = v;
    }
  }
  const periodicLum = new Float32Array(G * G);
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      let v = smoothLum[y * G + x];
      if (y < bw) v = lerp(smoothLum[(G - 1 - y) * G + x], v, 0.5 + 0.5 * (y / bw));
      else if (y >= G - bw) v = lerp(smoothLum[(G - 1 - y) * G + x], v, 0.5 + 0.5 * ((G - 1 - y) / bw));
      periodicLum[y * G + x] = v;
    }
  }
  // Subtract 5x5 local average -> pure zero-mean high-pass Crash 3 stone/surface grain!
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = (y + dy + G) % G;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = (x + dx + G) % G;
          sum += periodicLum[yy * G + xx];
        }
      }
      const hp = (periodicLum[y * G + x] - sum / 25) / 38.0;
      grain[y * G + x] = clamp(hp, -1, 1);
    }
  }
  return grain;
}

function sampleGrain(grain, u, v) {
  if (!grain) return 0;
  const x = Math.floor((((u % 1) + 1) % 1) * 64) & 63;
  const y = Math.floor((((v % 1) + 1) % 1) * 64) & 63;
  return grain[y * 64 + x];
}

// ============================================================================
// PER-ARCHETYPE 2D-SEAMLESS AAA PS1 PIXEL-ART SYNTHESIZERS
// ============================================================================

function evalCobblestone(u, v, p, seed) {
  // Authentic Crash 3 Toad Village / Medieval rounded cobblestones set in earthy/mossy mortar
  const gx = p.gx || 4, gy = p.gy || 4;
  const vor = periodicVoronoi(u, v, gx, gy, p.jitter ?? 0.62, seed);
  const fbm = periodicFbm(u, v, 8, seed + 101);
  const fine = periodicNoise(u, v, 16, 16, seed + 211);
  const mortarW = p.mortarW ?? 0.14;

  // Slightly warp edge distance with noise for hand-carved organic stones
  const edgeD = vor.edge + (fbm - 0.5) * 0.06;
  if (edgeD < mortarW) {
    // Deep recessed mortar crevice with optional moss pockets
    const mossMix = p.moss ? smooth((periodicFbm(u, v, 4, seed + 307) - 0.52) * 3.2) * (p.mossAmt ?? 0.55) : 0;
    let mCol = mixRgb(p.mortarDark, p.mortar, smooth(edgeD / mortarW));
    if (mossMix > 0) mCol = mixRgb(mCol, p.moss, mossMix);
    return scaleRgb(mCol, 0.88 + fine * 0.22);
  }

  // Inside cobblestone: rounded dome profile + top-left sunlit bevel highlight + bottom-right shadow
  const bevel = smooth((edgeD - mortarW) / 0.18);
  const stonePick = vor.cellId;
  let base;
  if (stonePick < 0.35) base = mixRgb(p.stoneA, p.stoneB, stonePick / 0.35);
  else if (stonePick < 0.72) base = mixRgb(p.stoneB, p.stoneC, (stonePick - 0.35) / 0.37);
  else base = mixRgb(p.stoneC, p.stoneA, (stonePick - 0.72) / 0.28);

  // Directional bevel lighting from top-left (-dx - dy)
  const dirLight = clamp((-vor.dx * 0.7 - vor.dy * 0.85) * 0.55, -0.24, 0.24);
  const dome = 0.80 + bevel * 0.22 + dirLight * (0.45 + 0.55 * (1 - bevel));
  const speckle = (fbm - 0.5) * 0.18 + (fine - 0.5) * 0.10;
  return scaleRgb(base, clamp(dome + speckle, 0.58, 1.24));
}

function evalFlagstone(u, v, p, seed) {
  // Running-bond or ashlar carved stone flagstones (Egypt, Arabia, Great Wall, Atlantis, Colosseum, Castle!)
  const rows = p.rows || 4;
  const cols = p.cols || 2;
  const fbm = periodicFbm(u, v, 8, seed + 13);
  const micro = periodicNoise(u, v, 16, 16, seed + 59);
  const warpU = u + (fbm - 0.5) * (p.warp ?? 0.012);
  const warpV = v + (periodicFbm(u, v, 8, seed + 71) - 0.5) * (p.warp ?? 0.012);

  const fy = (((warpV % 1) + 1) % 1) * rows;
  const row = Math.floor(fy) % rows;
  const ly = fy - Math.floor(fy);

  const rowShift = (row & 1) ? (p.stagger ?? 0.5) : 0.0;
  const fx = ((((warpU % 1) + 1) % 1) * cols + rowShift) % cols;
  const col = Math.floor(fx) % cols;
  const lx = fx - Math.floor(fx);

  const gY = p.groutY ?? 0.085;
  const gX = p.groutX ?? (gY * (cols / rows));
  const inMortar = (ly < gY || ly > 1 - gY || lx < gX || lx > 1 - gX);

  if (inMortar) {
    let mc = mixRgb(p.mortarDark, p.mortar, 0.45 + micro * 0.4);
    if (p.moss) {
      const m = smooth((periodicFbm(u, v, 4, seed + 409) - 0.54) * 3.5) * (p.mossAmt ?? 0.45);
      mc = mixRgb(mc, p.moss, m);
    }
    return mc;
  }

  // Per-slab palette variation
  const id = hash2(col, row, seed + 19);
  let base = id < 0.5 ? mixRgb(p.stoneA, p.stoneB, id * 2) : mixRgb(p.stoneB, p.stoneC, (id - 0.5) * 2);

  // Crisp PS1 top/left sunlit chisel highlight & bottom/right drop shadow
  let shade = 1.0;
  const bevY = gY + 0.09, bevX = gX + 0.09 * (cols / rows);
  if (ly < bevY || lx < bevX) shade += 0.14;
  else if (ly > 1 - bevY || lx > 1 - bevX) shade -= 0.15;

  // Optional decorative inlay border / accent line (Atlantis gold, Orient jade, Cortex brass!)
  if (p.inlay) {
    const inBandY = (ly > 0.18 && ly < 0.27) || (ly > 0.73 && ly < 0.82);
    const inBandX = (lx > 0.12 && lx < 0.18) || (lx > 0.82 && lx < 0.88);
    if ((inBandY && lx > 0.12 && lx < 0.88) || (inBandX && ly > 0.18 && ly < 0.82)) {
      base = mixRgb(base, p.inlay, p.inlayAmt ?? 0.75);
    }
  }

  // Optional underwater caustic shimmer (Under Pressure Atlantis!)
  if (p.caustic) {
    const c1 = Math.sin((u * 2 + v * 1) * Math.PI * 2 + fbm * 4.5);
    const c2 = Math.cos((u * 1 - v * 2) * Math.PI * 2 + fbm * 3.8);
    const caus = Math.pow(clamp(1 - Math.abs(c1 + c2) * 0.65, 0, 1), 3.0);
    base = mixRgb(base, p.caustic, caus * 0.42);
  }

  // Subtle hairline weathered crack on occasional slabs
  const crack = Math.abs(periodicFbm(u, v, 6, seed + 173) - 0.5);
  if (crack < 0.016 && id > 0.45) shade -= 0.14;

  const grain = (fbm - 0.5) * 0.18 + (micro - 0.5) * 0.09;
  return scaleRgb(base, clamp(shade + grain, 0.58, 1.24));
}

function evalMeadowGrass(u, v, p, seed) {
  // Authentic Crash 3 Toad Village vibrant emerald-lime painterly grass with crisp fine blade tufts
  const f1 = periodicFbm(u, v, 4, seed + 5);
  const f2 = periodicFbm(u, v, 8, seed + 41);
  // Layered crisp fine grass blades (high-freq 32x16 + 16x16 so large lawns never band!)
  const blades = periodicNoise(u, v, 32, 16, seed + 97);
  const blades2 = periodicNoise(u + 0.04, v + 0.07, 16, 32, seed + 149);
  const tuft = blades * 0.55 + blades2 * 0.45;

  let col = mixRgb(p.grassDark, p.grassMid, 0.25 + smooth(f1 * 0.65 + f2 * 0.35) * 0.75);
  const tip = smooth((tuft - 0.42) * 2.6);
  col = mixRgb(col, p.grassLight, tip * 0.68);

  // Subtle earthy/mossy depth pockets (gentle so large meadows stay velvety)
  if (f1 < 0.30) {
    col = mixRgb(col, p.soilTint || p.grassDark, (0.30 - f1) * 0.9);
  }
  // Tiny sunlit clover/wildflower highlight specks (restrained & crisp)
  if (p.speck && blades > 0.92 && f2 > 0.68) {
    col = mixRgb(col, p.speck, 0.48);
  }
  return col;
}

function evalPackedDirt(u, v, p, seed) {
  // Compacted village dirt / prehistoric trail / desert earth with embedded smooth pebbles
  const f1 = periodicFbm(u, v, 4, seed + 23);
  const f2 = periodicFbm(u, v, 8, seed + 67);
  const fine = periodicNoise(u, v, 16, 16, seed + 131);
  let col = mixRgb(p.dirtDark, p.dirtMid, smooth(f1));
  col = mixRgb(col, p.dirtLight, smooth((f2 - 0.45) * 1.9) * 0.55);

  // Embedded small pebbles (periodic Voronoi)
  const vor = periodicVoronoi(u, v, 6, 6, 0.85, seed + 229);
  if (vor.cellId > 0.72 && vor.d1 < 0.22) {
    const pb = mixRgb(p.pebbleDark || p.dirtDark, p.pebbleLight || p.dirtLight, smooth(1 - vor.d1 / 0.22));
    const lit = clamp(1.0 + (-vor.dx - vor.dy) * 0.9, 0.72, 1.24);
    col = mixRgb(col, scaleRgb(pb, lit), 0.78);
  }
  return scaleRgb(col, 0.90 + fine * 0.20);
}

function evalVolcanicMud(u, v, p, seed) {
  // Crash 3 Bone Yard cracked volcanic ochre mud & dark basalt plates with warm magma crevices
  const vor = periodicVoronoi(u, v, p.gx || 4, p.gy || 4, 0.78, seed);
  const fbm = periodicFbm(u, v, 6, seed + 31);
  const fine = periodicNoise(u, v, 16, 16, seed + 89);
  const crackD = vor.edge + (fbm - 0.5) * 0.08;
  const crackW = p.crackW ?? 0.10;

  if (crackD < crackW) {
    const core = smooth(1 - crackD / crackW);
    return mixRgb(p.crackEdge, p.crackCore, core * (p.glowAmt ?? 0.85));
  }
  const bev = smooth((crackD - crackW) / 0.16);
  let base = mixRgb(p.plateDark, p.plateMid, vor.cellId * 0.65 + fbm * 0.35);
  base = mixRgb(base, p.plateLight, smooth((fbm - 0.52) * 2.2) * 0.55);
  const dir = clamp((-vor.dx * 0.6 - vor.dy * 0.75) * 0.45, -0.18, 0.18);
  return scaleRgb(base, clamp(0.82 + bev * 0.20 + dir + (fine - 0.5) * 0.12, 0.58, 1.22));
}

function evalCyberDeck(u, v, p, seed) {
  // Crash 3 Future Frenzy / Cortex Tech: crisp riveted metallic deck plates & glowing neon trim
  const gx = p.gx || 2, gy = p.gy || 2;
  const fx = (((u % 1) + 1) % 1) * gx;
  const fy = (((v % 1) + 1) % 1) * gy;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const lx = fx - ix, ly = fy - iy;

  const seam = 0.055;
  const inSeam = (lx < seam || lx > 1 - seam || ly < seam || ly > 1 - seam);
  const fine = periodicNoise(u, v, 16, 16, seed + 17);
  // Subtle brushed metal anisotropy
  const brush = periodicNoise(u, v, 4, 16, seed + 43) * 0.09 + (fine - 0.5) * 0.06;

  if (inSeam) {
    // Recessed dark seam or glowing cyber seam
    if (p.neonSeam && (lx < seam * 0.48 || ly < seam * 0.48)) return p.neon;
    return p.seamDark;
  }

  const panelId = hash2(ix, iy, seed + 7);
  let base = mixRgb(p.metalDark, p.metalMid, 0.35 + panelId * 0.55);

  // Sharp metallic chamfer bevel (top/left specular, bottom/right shadow)
  let shade = 1.0 + brush;
  if (lx < seam + 0.06 || ly < seam + 0.06) shade += 0.18;
  else if (lx > 1 - seam - 0.06 || ly > 1 - seam - 0.06) shade -= 0.18;

  // Inner recessed sub-panel diamond or tech plate frame
  const inFrameX = (lx > 0.18 && lx < 0.23) || (lx > 0.77 && lx < 0.82);
  const inFrameY = (ly > 0.18 && ly < 0.23) || (ly > 0.77 && ly < 0.82);
  if ((inFrameX && ly > 0.18 && ly < 0.82) || (inFrameY && lx > 0.18 && lx < 0.82)) {
    base = p.neon ? mixRgb(base, p.neon, p.neonAmt ?? 0.65) : scaleRgb(base, 0.78);
  }

  // Optional diagonal hazard / tread ribs
  if (p.tread) {
    const diag = ((lx * 4 + ly * 4) % 1);
    if (diag < 0.22 && lx > 0.25 && lx < 0.75 && ly > 0.25 && ly < 0.75) {
      shade += 0.12;
    }
  }

  // Corner bolts / rivets
  const cx = lx < 0.5 ? 0.12 : 0.88;
  const cy = ly < 0.5 ? 0.12 : 0.88;
  const rDist = Math.hypot(lx - cx, ly - cy);
  if (rDist < 0.042) {
    return scaleRgb(p.rivet || p.metalLight, rDist < 0.022 ? 1.15 : 0.68);
  }

  return scaleRgb(base, clamp(shade, 0.58, 1.26));
}

function evalHighwayAsphalt(u, v, p, seed) {
  // Authentic Crash 3 Hog Ride / Route 51 warm sun-baked desert asphalt with crisp aggregate grain
  const f1 = periodicFbm(u, v, 4, seed + 11);
  const f2 = periodicFbm(u, v, 8, seed + 47);
  const agg = periodicNoise(u, v, 32, 32, seed + 83);
  const grit = periodicNoise(u, v, 16, 16, seed + 127);

  let col = mixRgb(p.asphDark, p.asphMid, 0.35 + f1 * 0.55);
  // Crisp sunlit salt-and-pepper road aggregate
  if (agg > 0.72) col = mixRgb(col, p.asphLight, (agg - 0.72) * 1.9);
  else if (agg < 0.24) col = scaleRgb(col, 0.84);

  // Subtle warm red-ochre desert sand dust drifting in patches
  if (p.dust) {
    const dm = smooth((f2 - 0.58) * 2.8) * (p.dustAmt ?? 0.32);
    col = mixRgb(col, p.dust, dm);
  }
  // Subtle weathered hairline road crack
  const cr = Math.abs(periodicFbm(u, v, 4, seed + 199) - 0.5);
  if (cr < 0.014) col = scaleRgb(col, 0.74);

  // Optional weathered yellow highway paint stripe on accent variant
  if (p.stripe) {
    const inStripe = (u > 0.44 && u < 0.56) && (v > 0.10 && v < 0.88);
    if (inStripe) {
      const wear = 0.72 + grit * 0.28;
      col = mixRgb(col, p.stripe, wear * 0.85);
    }
  }
  return col;
}

function evalArenaSand(u, v, p, seed) {
  // Crash 3 Tiny Tiger Colosseum sunlit compacted golden Roman arena sand w/ wind ripples & stone grit
  const f1 = periodicFbm(u, v, 4, seed + 9);
  const f2 = periodicFbm(u, v, 8, seed + 53);
  const grit = periodicNoise(u, v, 32, 32, seed + 109);
  // Seamless windswept sand ripples (periodic wave + organic fBm warp)
  const wave = Math.sin((v * 5 + u * 1 + f1 * 0.75) * Math.PI * 2);
  const ripple = 0.5 + 0.5 * wave;

  let col = mixRgb(p.sandDark, p.sandMid, smooth(ripple * 0.62 + f1 * 0.38));
  col = mixRgb(col, p.sandLight, smooth((ripple - 0.55) * 2.1) * 0.55);
  // Fine glittering sand grains & tiny pebbles
  if (grit > 0.78) col = mixRgb(col, p.sandLight, 0.35);
  else if (grit < 0.18) col = mixRgb(col, p.sandDark, 0.35);
  return scaleRgb(col, 0.94 + (f2 - 0.5) * 0.14);
}

function evalWarpTile(u, v, p, seed) {
  // Crash 3 Time Twister Warp Room ornate geometric royal indigo-violet stone tiles w/ antique brass inlays
  const gx = p.gx || 2, gy = p.gy || 2;
  const fx = (((u % 1) + 1) % 1) * gx;
  const fy = (((v % 1) + 1) % 1) * gy;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const lx = fx - ix, ly = fy - iy;
  const fbm = periodicFbm(u, v, 8, seed + 31);
  const micro = periodicNoise(u, v, 16, 16, seed + 89);

  const seam = 0.055;
  if (lx < seam || lx > 1 - seam || ly < seam || ly > 1 - seam) {
    return p.mortarDark;
  }

  // Ornate central diamond medallion inside each tile (iconic Time Twister floor!)
  const dx = Math.abs(lx - 0.5);
  const dy = Math.abs(ly - 0.5);
  const manh = dx + dy;
  const checker = (ix + iy) & 1;

  let base = checker ? p.tileB : p.tileA;
  // Subtle marble veining
  base = mixRgb(base, p.tileVein, smooth((fbm - 0.45) * 2.2) * 0.35);

  let shade = 1.0 + (micro - 0.5) * 0.10;
  if (lx < seam + 0.06 || ly < seam + 0.06) shade += 0.15;
  else if (lx > 1 - seam - 0.06 || ly > 1 - seam - 0.06) shade -= 0.15;

  // Gold/brass geometric ring + diamond inlay
  if ((manh > 0.28 && manh < 0.35) || (dx > 0.36 && dx < 0.41 && dy < 0.41) || (dy > 0.36 && dy < 0.41 && dx < 0.41)) {
    const goldLit = 0.88 + (0.5 - lx + 0.5 - ly) * 0.22;
    return scaleRgb(p.brass, clamp(goldLit, 0.72, 1.24));
  }
  if (manh <= 0.28) {
    base = mixRgb(p.centerCol, p.tileA, manh / 0.28 * 0.45);
  }
  return scaleRgb(base, clamp(shade, 0.60, 1.24));
}

function evalArabiaCarpet(u, v, p, seed) {
  // Woven Arabian royal crimson-gold & turquoise palace carpet runner / ornate courtyard tile
  const fx = ((u % 1) + 1) % 1;
  const fy = ((v % 1) + 1) % 1;
  const weave = ((Math.floor(fx * 32) + Math.floor(fy * 32)) & 1) ? 1.05 : 0.94;
  const fine = periodicNoise(u, v, 16, 16, seed + 19);

  // Ornate border frame + geometric diamond center
  const bx = Math.min(fx, 1 - fx);
  const by = Math.min(fy, 1 - fy);
  const border = Math.min(bx, by);
  let col = p.body;
  if (border < 0.07) col = p.trimDark;
  else if (border < 0.13) col = p.gold;
  else if (border < 0.18) col = p.accent;
  else {
    const d = Math.abs(fx - 0.5) + Math.abs(fy - 0.5);
    if (d > 0.20 && d < 0.27) col = p.gold;
    else if (d <= 0.20) col = p.accent;
  }
  return scaleRgb(col, clamp(weave + (fine - 0.5) * 0.10, 0.72, 1.18));
}

function evalWoodPlanks(u, v, p, seed) {
  // Medieval castle deck / bridge / Arabian bazaar timber planks (100% 2D periodic)
  const planks = p.planks || 4;
  const fy = (((v % 1) + 1) % 1) * planks;
  const row = Math.floor(fy) % planks;
  const ly = fy - Math.floor(fy);
  const jointU = ((((u % 1) + 1) % 1) + (row * 0.37)) % 1;

  if (ly < 0.08 || ly > 0.92 || jointU < 0.025 || jointU > 0.975) {
    return p.seamDark;
  }
  const grain = periodicNoise(u, v, 4, 32, seed + 19) * 0.55 + periodicNoise(u, v, 8, 16, seed + 61) * 0.45;
  const id = hash2(row, 1, seed + 13);
  let base = mixRgb(p.woodDark, p.woodMid, id * 0.5 + grain * 0.5);
  base = mixRgb(base, p.woodLight, smooth((grain - 0.58) * 2.5) * 0.45);
  let sh = 1.0;
  if (ly < 0.17) sh += 0.12;
  else if (ly > 0.83) sh -= 0.14;
  return scaleRgb(base, sh);
}

// ============================================================================
// ART-DIRECTED CRASH BANDICOOT 3 WORLD MATERIAL PROFILES (ALL 10 WORLDS 20..29)
// ============================================================================
const WORLD_MATERIAL_PROFILES = {
  // ID 20: Tomb Time (Egypt)
  20: {
    floor_primary:   { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [194, 152, 92], stoneB: [178, 134, 78], stoneC: [208, 168, 108], mortar: [112, 80, 44], mortarDark: [72, 48, 26] },
    floor_secondary: { type: 'flagstone', rows: 4, cols: 4, groutY: 0.09, stoneA: [172, 128, 76], stoneB: [158, 114, 66], stoneC: [188, 144, 88], mortar: [96, 66, 36], mortarDark: [62, 40, 22], inlay: [52, 96, 158], inlayAmt: 0.35 },
    floor_grass:     { type: 'packed_dirt', dirtDark: [132, 94, 52], dirtMid: [168, 124, 70], dirtLight: [202, 162, 102], pebbleDark: [112, 82, 48], pebbleLight: [186, 152, 98] },
    floor_accent:    { type: 'flagstone', rows: 2, cols: 2, groutY: 0.07, stoneA: [198, 162, 94], stoneB: [182, 144, 80], stoneC: [212, 176, 106], mortar: [86, 62, 34], mortarDark: [56, 38, 22], inlay: [42, 118, 162], inlayAmt: 0.65 },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.07, stoneA: [206, 162, 96], stoneB: [190, 144, 82], stoneC: [218, 178, 112], mortar: [118, 82, 44], mortarDark: [76, 50, 28] },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.09, stoneA: [176, 130, 78], stoneB: [158, 112, 66], stoneC: [190, 142, 88], mortar: [92, 62, 36], mortarDark: [58, 38, 22] },
  },
  // ID 21: Flaming Passion (Arabia)
  21: {
    floor_primary:   { type: 'flagstone', rows: 4, cols: 2, groutY: 0.085, stoneA: [182, 156, 114], stoneB: [166, 140, 102], stoneC: [196, 172, 128], mortar: [92, 76, 68], mortarDark: [56, 46, 52] },
    floor_secondary: { type: 'flagstone', rows: 4, cols: 4, groutY: 0.09, stoneA: [160, 134, 98], stoneB: [146, 122, 92], stoneC: [176, 150, 110], mortar: [78, 66, 64], mortarDark: [48, 40, 48], inlay: [198, 146, 56], inlayAmt: 0.42 },
    floor_grass:     { type: 'packed_dirt', dirtDark: [122, 96, 66], dirtMid: [156, 128, 90], dirtLight: [186, 158, 114], pebbleDark: [96, 76, 56], pebbleLight: [176, 152, 112] },
    floor_accent:    { type: 'arabia_carpet', body: [156, 42, 48], accent: [34, 116, 128], gold: [216, 174, 72], trimDark: [78, 24, 34] },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.075, stoneA: [194, 158, 106], stoneB: [178, 142, 92], stoneC: [208, 172, 118], mortar: [96, 74, 58], mortarDark: [60, 46, 42], inlay: [176, 56, 54], inlayAmt: 0.35 },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.09, stoneA: [154, 128, 98], stoneB: [138, 114, 88], stoneC: [168, 142, 110], mortar: [76, 64, 62], mortarDark: [48, 40, 46] },
  },
  // ID 22: Toad Village (Medieval — Iconic Crash 3 rounded cobblestones + lush emerald meadow grass!)
  22: {
    floor_primary:   { type: 'cobblestone', gx: 4, gy: 4, jitter: 0.58, mortarW: 0.13, stoneA: [168, 148, 112], stoneB: [148, 134, 106], stoneC: [182, 158, 118], mortar: [92, 82, 54], mortarDark: [56, 50, 34], moss: [72, 124, 52], mossAmt: 0.58 },
    floor_secondary: { type: 'packed_dirt', dirtDark: [112, 86, 52], dirtMid: [148, 116, 72], dirtLight: [178, 146, 94], pebbleDark: [104, 96, 78], pebbleLight: [166, 154, 126] },
    floor_grass:     { type: 'meadow_grass', grassDark: [44, 104, 38], grassMid: [72, 146, 48], grassLight: [122, 186, 62], soilTint: [92, 82, 46], speck: [212, 206, 112] },
    floor_accent:    { type: 'cobblestone', gx: 3, gy: 3, jitter: 0.45, mortarW: 0.12, stoneA: [152, 146, 130], stoneB: [134, 128, 114], stoneC: [168, 158, 136], mortar: [74, 72, 52], mortarDark: [46, 46, 34], moss: [64, 118, 48], mossAmt: 0.65 },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [164, 152, 126], stoneB: [146, 136, 114], stoneC: [178, 166, 138], mortar: [82, 78, 58], mortarDark: [52, 48, 38], moss: [68, 118, 48], mossAmt: 0.40 },
    ramp_secondary:  { type: 'wood_planks', planks: 4, woodDark: [112, 76, 42], woodMid: [148, 104, 58], woodLight: [178, 132, 78], seamDark: [56, 38, 22] },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.095, stoneA: [154, 142, 118], stoneB: [136, 124, 104], stoneC: [168, 154, 128], mortar: [78, 72, 56], mortarDark: [48, 44, 36], moss: [62, 108, 46], mossAmt: 0.45 },
  },
  // ID 23: Bone Yard (Prehistoric — Cracked volcanic ochre mud, basalt stone & prehistoric jungle moss!)
  23: {
    floor_primary:   { type: 'volcanic_mud', gx: 4, gy: 4, crackW: 0.095, plateDark: [132, 82, 44], plateMid: [166, 108, 56], plateLight: [194, 138, 74], crackEdge: [94, 46, 24], crackCore: [56, 26, 16], glowAmt: 0.80 },
    floor_secondary: { type: 'volcanic_mud', gx: 3, gy: 3, crackW: 0.105, plateDark: [78, 66, 62], plateMid: [104, 88, 78], plateLight: [132, 112, 94], crackEdge: [164, 72, 26], crackCore: [224, 122, 34], glowAmt: 0.88 },
    floor_grass:     { type: 'meadow_grass', grassDark: [48, 86, 34], grassMid: [78, 122, 44], grassLight: [122, 156, 56], soilTint: [112, 74, 40], speck: [184, 168, 68] },
    floor_accent:    { type: 'packed_dirt', dirtDark: [118, 68, 36], dirtMid: [156, 96, 48], dirtLight: [188, 128, 68], pebbleDark: [84, 58, 44], pebbleLight: [182, 158, 118] },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.09, stoneA: [176, 116, 60], stoneB: [154, 96, 48], stoneC: [194, 136, 74], mortar: [96, 52, 28], mortarDark: [58, 30, 18] },
    wall_primary:    { type: 'flagstone', rows: 5, cols: 3, groutY: 0.095, stoneA: [134, 94, 62], stoneB: [114, 78, 52], stoneC: [152, 110, 74], mortar: [68, 46, 32], mortarDark: [44, 28, 20], moss: [72, 112, 44], mossAmt: 0.45 },
  },
  // ID 24: Orient Express (Great Wall of China — Weathered grey-buff flagstones, jade moss & crimson-gold ramps!)
  24: {
    floor_primary:   { type: 'flagstone', rows: 4, cols: 2, groutY: 0.085, stoneA: [158, 148, 128], stoneB: [140, 130, 112], stoneC: [174, 162, 140], mortar: [82, 76, 64], mortarDark: [52, 48, 40], moss: [66, 108, 76], mossAmt: 0.35 },
    floor_secondary: { type: 'cobblestone', gx: 4, gy: 4, jitter: 0.38, mortarW: 0.11, stoneA: [144, 134, 116], stoneB: [128, 118, 102], stoneC: [162, 150, 128], mortar: [74, 68, 56], mortarDark: [46, 42, 36], moss: [58, 104, 76], mossAmt: 0.48 },
    floor_grass:     { type: 'meadow_grass', grassDark: [44, 94, 64], grassMid: [66, 132, 86], grassLight: [106, 168, 108], soilTint: [102, 92, 68] },
    floor_accent:    { type: 'flagstone', rows: 2, cols: 2, groutY: 0.08, stoneA: [152, 140, 122], stoneB: [138, 126, 108], stoneC: [166, 154, 134], mortar: [78, 70, 58], mortarDark: [48, 44, 38], inlay: [184, 58, 48], inlayAmt: 0.55 },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [176, 72, 56], stoneB: [154, 58, 46], stoneC: [192, 88, 66], mortar: [96, 44, 36], mortarDark: [62, 28, 24], inlay: [216, 176, 78], inlayAmt: 0.45 },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.09, stoneA: [148, 138, 120], stoneB: [130, 120, 104], stoneC: [162, 150, 132], mortar: [76, 70, 58], mortarDark: [48, 44, 38] },
  },
  // ID 25: Future Frenzy (Cyber City — Sleek gunmetal/slate-blue riveted metallic deck plates & electric cyan trims!)
  25: {
    floor_primary:   { type: 'cyber_deck', gx: 2, gy: 2, metalDark: [64, 82, 114], metalMid: [88, 112, 152], metalLight: [142, 174, 214], seamDark: [28, 38, 58], rivet: [168, 198, 228], neon: [52, 196, 228], neonAmt: 0.42 },
    floor_secondary: { type: 'cyber_deck', gx: 2, gy: 2, tread: true, metalDark: [52, 66, 94], metalMid: [74, 94, 130], metalLight: [128, 156, 196], seamDark: [24, 32, 48], rivet: [152, 184, 218], neon: [132, 216, 68], neonAmt: 0.38 },
    floor_grass:     { type: 'cyber_deck', gx: 4, gy: 4, metalDark: [44, 78, 96], metalMid: [62, 108, 128], metalLight: [108, 168, 188], seamDark: [22, 42, 54], rivet: [136, 212, 224], neon: [56, 218, 228], neonAmt: 0.55 },
    floor_accent:    { type: 'cyber_deck', gx: 2, gy: 2, neonSeam: true, metalDark: [58, 72, 108], metalMid: [80, 98, 144], metalLight: [136, 162, 208], seamDark: [24, 30, 52], rivet: [182, 224, 242], neon: [56, 222, 244], neonAmt: 0.72 },
    ramp_primary:    { type: 'cyber_deck', gx: 2, gy: 2, tread: true, metalDark: [52, 104, 138], metalMid: [72, 142, 182], metalLight: [128, 204, 232], seamDark: [24, 48, 72], rivet: [176, 234, 248], neon: [88, 236, 248], neonAmt: 0.65 },
    wall_primary:    { type: 'cyber_deck', gx: 2, gy: 4, metalDark: [68, 62, 114], metalMid: [94, 84, 148], metalLight: [148, 138, 198], seamDark: [32, 28, 58], rivet: [164, 156, 212], neon: [74, 186, 234], neonAmt: 0.35 },
  },
  // ID 26: Under Pressure (Atlantis — Carved turquoise temple flagstones w/ water caustics, gold inlays & coral sand!)
  26: {
    floor_primary:   { type: 'flagstone', rows: 4, cols: 2, groutY: 0.085, stoneA: [58, 146, 152], stoneB: [46, 128, 138], stoneC: [76, 166, 168], mortar: [26, 76, 88], mortarDark: [18, 50, 62], caustic: [148, 238, 234] },
    floor_secondary: { type: 'flagstone', rows: 4, cols: 4, groutY: 0.085, stoneA: [72, 154, 148], stoneB: [58, 136, 134], stoneC: [90, 170, 162], mortar: [32, 82, 86], mortarDark: [22, 54, 62], inlay: [208, 178, 86], inlayAmt: 0.55, caustic: [148, 234, 228] },
    floor_grass:     { type: 'packed_dirt', dirtDark: [96, 122, 104], dirtMid: [132, 158, 126], dirtLight: [172, 194, 148], pebbleDark: [64, 108, 106], pebbleLight: [168, 198, 178] },
    floor_accent:    { type: 'flagstone', rows: 2, cols: 2, groutY: 0.08, stoneA: [52, 132, 146], stoneB: [44, 118, 134], stoneC: [68, 150, 162], mortar: [24, 68, 82], mortarDark: [16, 46, 58], inlay: [224, 192, 92], inlayAmt: 0.72, caustic: [158, 242, 236] },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [176, 156, 92], stoneB: [156, 136, 78], stoneC: [194, 174, 108], mortar: [86, 82, 52], mortarDark: [52, 52, 36], inlay: [58, 178, 184], inlayAmt: 0.52 },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.09, stoneA: [48, 118, 144], stoneB: [38, 102, 128], stoneC: [64, 136, 160], mortar: [22, 60, 80], mortarDark: [16, 42, 58], caustic: [122, 212, 226] },
  },
  // ID 27: Hog Ride 51 (Highway / Area 51 — Route 51 desert asphalt, red canyon sandstone & alien tech ramps!)
  27: {
    floor_primary:   { type: 'highway_asphalt', asphDark: [66, 62, 64], asphMid: [92, 86, 86], asphLight: [134, 124, 116], dust: [168, 102, 64], dustAmt: 0.24 },
    floor_secondary: { type: 'packed_dirt', dirtDark: [128, 72, 46], dirtMid: [166, 98, 62], dirtLight: [198, 132, 86], pebbleDark: [94, 56, 40], pebbleLight: [178, 136, 98] },
    floor_grass:     { type: 'packed_dirt', dirtDark: [116, 66, 44], dirtMid: [154, 92, 58], dirtLight: [186, 124, 82], pebbleDark: [86, 54, 38], pebbleLight: [168, 128, 92] },
    floor_accent:    { type: 'flagstone', rows: 2, cols: 2, groutY: 0.08, stoneA: [122, 108, 96], stoneB: [108, 96, 86], stoneC: [138, 122, 106], mortar: [64, 56, 52], mortarDark: [42, 38, 36], inlay: [212, 174, 58], inlayAmt: 0.36 },
    ramp_primary:    { type: 'cyber_deck', gx: 2, gy: 2, tread: true, metalDark: [56, 92, 58], metalMid: [78, 126, 76], metalLight: [124, 182, 112], seamDark: [28, 46, 30], rivet: [158, 218, 136], neon: [116, 228, 72], neonAmt: 0.52 },
    wall_primary:    { type: 'flagstone', rows: 5, cols: 2, groutY: 0.085, stoneA: [164, 92, 60], stoneB: [142, 76, 50], stoneC: [182, 110, 74], mortar: [88, 48, 34], mortarDark: [56, 30, 22] },
  },
  // ID 28: Colosseum Chaos (Tiny Tiger Boss Arena — Sunlit golden Roman arena sand, travertine marble & imperial crimson!)
  28: {
    floor_primary:   { type: 'arena_sand', sandDark: [158, 122, 74], sandMid: [194, 154, 96], sandLight: [222, 186, 124] },
    floor_secondary: { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [196, 174, 134], stoneB: [180, 158, 118], stoneC: [212, 190, 148], mortar: [112, 92, 64], mortarDark: [74, 58, 40] },
    floor_grass:     { type: 'arena_sand', sandDark: [148, 112, 68], sandMid: [184, 144, 88], sandLight: [212, 174, 114] },
    floor_accent:    { type: 'flagstone', rows: 2, cols: 2, groutY: 0.075, stoneA: [192, 168, 126], stoneB: [176, 152, 112], stoneC: [208, 184, 140], mortar: [104, 84, 58], mortarDark: [68, 52, 36], inlay: [176, 52, 46], inlayAmt: 0.60 },
    ramp_primary:    { type: 'flagstone', rows: 4, cols: 2, groutY: 0.08, stoneA: [176, 68, 54], stoneB: [156, 56, 44], stoneC: [194, 84, 66], mortar: [96, 42, 34], mortarDark: [62, 26, 22], inlay: [218, 178, 82], inlayAmt: 0.45 },
    wall_primary:    { type: 'flagstone', rows: 6, cols: 3, groutY: 0.09, stoneA: [184, 156, 114], stoneB: [166, 138, 98], stoneC: [198, 170, 126], mortar: [102, 82, 56], mortarDark: [66, 52, 36] },
  },
  // ID 29: Cortex Warp Finale (Time Twister Warp Room — Royal indigo-violet ornate tiles w/ brass inlays & Cortex tech!)
  29: {
    floor_primary:   { type: 'warp_tile', gx: 2, gy: 2, tileA: [96, 68, 138], tileB: [82, 58, 122], tileVein: [128, 96, 168], centerCol: [114, 78, 158], brass: [188, 154, 78], mortarDark: [44, 30, 68] },
    floor_secondary: { type: 'cyber_deck', gx: 2, gy: 2, metalDark: [72, 54, 108], metalMid: [96, 74, 142], metalLight: [148, 122, 192], seamDark: [32, 22, 54], rivet: [218, 182, 86], neon: [194, 82, 228], neonAmt: 0.45 },
    floor_grass:     { type: 'warp_tile', gx: 2, gy: 2, tileA: [82, 58, 122], tileB: [68, 46, 104], tileVein: [118, 84, 158], centerCol: [134, 86, 174], brass: [206, 164, 64], mortarDark: [32, 20, 52] },
    floor_accent:    { type: 'warp_tile', gx: 1, gy: 1, tileA: [106, 68, 148], tileB: [88, 56, 128], tileVein: [142, 98, 184], centerCol: [152, 86, 186], brass: [228, 188, 76], mortarDark: [38, 22, 62] },
    ramp_primary:    { type: 'cyber_deck', gx: 2, gy: 2, tread: true, metalDark: [138, 102, 42], metalMid: [178, 134, 54], metalLight: [224, 184, 84], seamDark: [62, 42, 20], rivet: [242, 212, 122], neon: [238, 194, 72], neonAmt: 0.58 },
    wall_primary:    { type: 'flagstone', rows: 5, cols: 2, groutY: 0.085, stoneA: [88, 56, 126], stoneB: [72, 44, 108], stoneC: [106, 70, 144], mortar: [42, 24, 64], mortarDark: [26, 16, 44], inlay: [204, 162, 64], inlayAmt: 0.32 },
  },
};

const EVALUATORS = {
  cobblestone:     evalCobblestone,
  flagstone:       evalFlagstone,
  meadow_grass:    evalMeadowGrass,
  packed_dirt:     evalPackedDirt,
  volcanic_mud:    evalVolcanicMud,
  cyber_deck:      evalCyberDeck,
  highway_asphalt: evalHighwayAsphalt,
  arena_sand:      evalArenaSand,
  warp_tile:       evalWarpTile,
  arabia_carpet:   evalArabiaCarpet,
  wood_planks:     evalWoodPlanks,
};

/**
 * Synthesize a 100% U+V 2D-seamless native PS1 texture (w x h RGBA) for a Crash 3 world & surface sub-role.
 * Injects subtle authentic Crash 3 micro-grain (12-16%) without blur, seams, or opaque 0x0000 pixels.
 */
function synthesizeCrash3Material(worldId, subRole, w, h, variantSeed = 1, microGrain = null) {
  const prof = WORLD_MATERIAL_PROFILES[worldId] || WORLD_MATERIAL_PROFILES[22];
  const spec = prof[subRole] || prof.floor_primary;
  const evalFn = EVALUATORS[spec.type] || evalFlagstone;

  // Aspect-aware tile repeat count so rectangular 64x32 or 32x64 textures keep natural stone proportions!
  const aspectSpec = { ...spec };
  if (w >= h * 2) {
    if (aspectSpec.gx) aspectSpec.gx = Math.max(2, Math.round(aspectSpec.gx * 1.5));
    if (aspectSpec.cols) aspectSpec.cols = Math.max(2, Math.round(aspectSpec.cols * 1.5));
  } else if (h >= w * 2) {
    if (aspectSpec.gy) aspectSpec.gy = Math.max(2, Math.round(aspectSpec.gy * 1.5));
    if (aspectSpec.rows) aspectSpec.rows = Math.max(2, Math.round(aspectSpec.rows * 1.5));
  }

  // Slight deterministic per-variant warmth/value shift (+/- 6%) so adjacent floor zones have rich natural variety
  const vHash = hash2(variantSeed, worldId, 777);
  const valShift = 0.94 + vHash * 0.12;
  const warmShift = (hash2(variantSeed + 19, worldId, 991) - 0.5) * 10;

  const out = Buffer.alloc(w * h * 4);
  const grainGain = (spec.type === 'cyber_deck' || spec.type === 'arabia_carpet') ? 6.5 : 11.5;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const rgb = evalFn(u, v, aspectSpec, variantSeed * 31 + worldId * 13);
      const gr = sampleGrain(microGrain, u, v) * grainGain;
      const o = (y * w + x) * 4;
      out[o + 0] = clamp(Math.round(rgb[0] * valShift + warmShift + gr), 16, 246);
      out[o + 1] = clamp(Math.round(rgb[1] * valShift + gr),             16, 246);
      out[o + 2] = clamp(Math.round(rgb[2] * valShift - warmShift + gr), 16, 246);
      out[o + 3] = 255;
    }
  }
  return out;
}

module.exports = {
  WORLD_MATERIAL_PROFILES,
  buildCleanMicroGrain,
  synthesizeCrash3Material,
};
