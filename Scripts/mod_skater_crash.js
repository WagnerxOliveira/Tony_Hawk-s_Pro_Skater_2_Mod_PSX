#!/usr/bin/env node
'use strict';

/**
 * THPS2 PS1 (SLUS-01066) — Crash Bandicoot ("Crash B.", Slot 20) Asset Compiler
 *
 * Reproducibly compiles ALL authentic Crash Bandicoot 3: Warped (PS1) assets into native
 * Neversoft THPS2 PS1 binary formats:
 *
 *   1. Native 19-part .PSX + .PSH Skater Models (with burnq2.psx M[16..18] skateboard/wheels
 *      and exact single-pass w=1/w=2 seam stitching across all 145 Cr10G seam pairs):
 *        - crash.psx / crash_L.psx   + .psh : Style A — Classic Crash 3 (Cr10G)
 *        - crashb.psx / crashb_L.psx + .psh : Style B — Warped Moto Biker Crash (black leather
 *                                              jacket, silver zipper, dark shades & flame trim!)
 *   2. Exact 4,088-byte 62x47 8bpp PlaySel Portrait (s2face20.bmp) rendered from Cr10G 3D head
 *      inside THPS2's native metallic bezel.
 *   3. 8 Authentic Crash 3 Custom Skate Shop Decks (s2dCR01c..08c.bmp, 64x256 8bpp, 17,464 B)
 *      + 8 matching 3D Skateboard Bottom Textures (s2gCR01c..08c.bmp, 32x64 8bpp, 3,128 B)
 *      featuring real Naughty Dog Crash 3 3D artifact renders (Wumpa, Aku Aku WD10G,
 *      Power Crystal Cry1G, Time Relic Rel1G, TNT/Nitro Crates BT10G, Color Gems Ge10G/Ge30G,
 *      Uka Uka Uk17G, and Crash Warped 98 Cr10G)!
 */

const fs = require('fs');
const path = require('path');
const psxLib = require('./psx_skater_lib');

const ROOT = psxLib.rootDir;
const CRASH_ROOT = path.join(ROOT, 'crash_3_psx', 'crash3_thps2_master');
const SKATER_READY = path.join(CRASH_ROOT, '01_crash_thps2_skater_ready');
const OBJ_3D_ROOT = path.join(CRASH_ROOT, '02_extracted_crash3_complete', '04_models_3d_objects');
const OUT_DIR = path.join(ROOT, 'build', 'crash_assets');
fs.mkdirSync(OUT_DIR, { recursive: true });

const clamp = psxLib.clamp;
const lerp = psxLib.lerp;

// Exact THPS2 16 body-part order matching burnq2.psx / burnq2.psh M[0..15]
const THPS2_BODY_PARTS = [
  'pelvis',    // 0
  'foot_r',    // 1 (right_shoe)
  'shin_r',    // 2 (right_shin)
  'thigh_r',   // 3 (right_thigh)
  'foot_l',    // 4 (left_shoe)
  'shin_l',    // 5 (left_shin)
  'thigh_l',   // 6 (left_thigh)
  'stomach',   // 7
  'torso',     // 8 (chest)
  'hand_l',    // 9 (left_hand)
  'forearm_l', // 10 (left_forearm)
  'bicep_l',   // 11 (left_bicep)
  'hand_r',    // 12 (right_hand)
  'forearm_r', // 13 (right_forearm)
  'bicep_r',   // 14 (right_bicep)
  'head',      // 15
];

// ============================================================================
// OBJ + MTL Loader (handles both local_pivot_parts & 04_models_3d_objects)
// ============================================================================
function parseObjFile(objPath) {
  const dir = path.dirname(objPath);
  const txt = fs.readFileSync(objPath, 'utf8');
  const verts = [], vcols = [], uvs = [], faces = [];
  let curMat = null;
  const mtlFiles = [];
  for (const rawLine of txt.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s || s.startsWith('#')) continue;
    const p = s.split(/\s+/);
    if (p[0] === 'mtllib') mtlFiles.push(p.slice(1).join(' '));
    else if (p[0] === 'usemtl') curMat = p[1];
    else if (p[0] === 'v') {
      verts.push([+p[1], +p[2], +p[3]]);
      vcols.push(p.length >= 7 ? [+p[4], +p[5], +p[6]] : [1, 1, 1]);
    } else if (p[0] === 'vt') {
      uvs.push([+p[1], +p[2]]);
    } else if (p[0] === 'f') {
      const idx = p.slice(1).map(tok => {
        const sp = tok.split('/');
        return { v: parseInt(sp[0], 10) - 1, vt: sp[1] ? parseInt(sp[1], 10) - 1 : -1 };
      });
      for (let i = 1; i + 1 < idx.length; i++) {
        faces.push({ a: idx[0], b: idx[i], c: idx[i + 1], mat: curMat });
      }
    }
  }
  const matTex = {};
  for (const mf of mtlFiles) {
    const mp = path.join(dir, mf);
    if (!fs.existsSync(mp)) continue;
    let cm = null;
    for (const rawLine of fs.readFileSync(mp, 'utf8').split(/\r?\n/)) {
      const s = rawLine.trim();
      if (s.startsWith('newmtl ')) cm = s.slice(7).trim();
      else if (s.startsWith('map_Kd ') && cm) {
        const tp = path.join(dir, s.slice(7).trim());
        if (fs.existsSync(tp)) {
          const { w, h } = psxLib.probeDims(tp);
          matTex[cm] = { w, h, rgba: psxLib.loadRgba(tp), path: tp };
        }
      }
    }
  }
  return { verts, vcols, uvs, faces, matTex };
}

// ============================================================================
// Surgical Crash Bandicoot 3D Model v3 (100% Identical to crash_personagem.webm!)
// Builds DIRECTLY from Naughty Dog's UNMODIFIED Cr10V[0] + Cr10G + Cr10T assets:
//   1. ZERO vertex deformation: exact 305-vert / 574-tri Cr10V[0] geometry
//      (iconic snout, cheeky closed-lip grin, green-eyed gaze, mohawk, ears,
//      hunched shoulders, fingerless gloves, boxy shorts & chunky sneakers!)
//   2. EXACT uniform 1:1:1 scale (S = 4.00) with ZERO Slenderman vertical
//      stretching — driven at runtime in PlaySel & Gameplay by native PS1 GTE
//      Forward Kinematics (Crash_RetargetPose @ 0x800EB500) reading our
//      embedded "CRSH" FK rig trailer inside the RGBs chunk!
//   3. NATIVE PS1 HARDWARE POLY_G3 (fl=0x0810) + POLY_GT3 (fl=0x0813) using
//      THPS2's native RGBs chunk (100% lossless 90-color exact 3-corner
//      Gouraud shading!) + ONE single 128x64 8bpp lossless Cr10T texture
//      (all 7 authentic Naughty Dog patches at 1:1 native pixel resolution,
//      preserving exact 0x0000 curved eyebrow cutouts & 0x8000 black pupils!)
//   4. Exact Cr10G/item_01.bin per-triangle cull flags (only the exact 18
//      thin mohawk/eyebrow/ear triangles get double-sided fl |= 0x0200!).
// ============================================================================
const CR10G_MASTER_JSON = path.join(CRASH_ROOT, '00_especificacoes_cirurgicas_txt', 'crash_cr10g_surgical_master_data.json');
const THPS2_HIER_JSON   = path.join(SKATER_READY, '02_thps2_rigid_16_body_parts', 'thps2_hierarchy.json');
const CR10T_TPAG_PATH   = path.join(SKATER_READY, '03_textures_psx_and_modern', 'Cr10T_raw_64kb.tpag');
const NSF_INDEX_JSON    = path.join(CRASH_ROOT, '02_extracted_crash3_complete', '02_nsf_chunks_and_entries_raw', 'all_entries_index.json');

// Uniform 1:1:1 Crash 3 -> THPS2 scale & placement (ZERO aspect distortion!)
const CRASH_UNIFORM_SCALE = 4.00; // height = 738.6 * 4.00 = 2,954 u (91% of burnq2 3,253 u, huge heroic silhouette!)
const CRASH_SOLE_Y        = 418;  // exact burnq2.psx sneaker sole Y flush on skateboard griptape!
const CRASH_Z_OFFSET      = 40;   // centers Crash's sneakers cleanly on skateboard!
const CRASH_FOOT_PIVOT_RY = 76;   // natural ankle hinge right inside sneaker collar (instead of mid-shin 127.6!)

// Exact sk2anim.psh / anims_fe.psh topological FK parent-before-child order (15 bones):
// CRITICAL: differs from burnq2.psh on legs (1=thigh_r, 3=shin_r, 2=foot_r; 4=thigh_l, 6=shin_l, 5=foot_l)!
const SK2ANIM_FK_TOPOLOGY = [
  ['thigh_r',   'pelvis',     1,  0],
  ['shin_r',    'thigh_r',    3,  1],
  ['foot_r',    'shin_r',     2,  3],
  ['thigh_l',   'pelvis',     4,  0],
  ['shin_l',    'thigh_l',    6,  4],
  ['foot_l',    'shin_l',     5,  6],
  ['stomach',   'pelvis',     7,  0],
  ['torso',     'stomach',    8,  7],
  ['bicep_l',   'torso',     11,  8],
  ['forearm_l', 'bicep_l',   10, 11],
  ['hand_l',    'forearm_l',  9, 10],
  ['bicep_r',   'torso',     14,  8],
  ['forearm_r', 'bicep_r',   13, 14],
  ['hand_r',    'forearm_r', 12, 13],
  ['head',      'torso',     15,  8],
];

// Surgical THPS2 HIER-compliant boundary triangle reassignments (eliminates ALL 32 illegal
// cross-bone head<->bicep/forearm/stomach, pelvis<->torso & pelvis<->shin seams so sk2anim
// NEVER rips spikes across shoulders/neck/hips!)
const CR10G_TRI_PART_OVERRIDE = {
  // Pelvis -> Thigh (so pelvis never skips thigh to touch shin!)
  315: 'thigh_l', 343: 'thigh_l',
  368: 'thigh_r', 369: 'thigh_r',
  // Low waist Torso -> Stomach (so torso never skips stomach to touch pelvis!)
  89: 'stomach', 94: 'stomach', 308: 'stomach',
  // Upper chest Stomach -> Torso (reaches up to Y=457 under chin!)
  98: 'torso', 300: 'torso',
  // Misclassified Head triangles that are anatomically Torso (golden back glow, chest, trapezius)!
  21: 'torso', 87: 'torso',
  97: 'torso', 99: 'torso', 299: 'torso',
  25: 'torso', 305: 'torso',
  26: 'torso', 44: 'torso', 48: 'torso', 53: 'torso', 54: 'torso', 153: 'torso', 154: 'torso',
  82: 'torso', 84: 'torso', 395: 'torso', 396: 'torso', 400: 'torso', 401: 'torso', 476: 'torso',
  // Misclassified Head triangles that are anatomically outer Bicep / Armpit!
  27: 'bicep_r', 52: 'bicep_r', 155: 'bicep_r', 481: 'bicep_r',
  391: 'bicep_l', 394: 'bicep_l', 402: 'bicep_l', 475: 'bicep_l',
};

const THPS2_LEGAL_HIER_EDGES = new Set([
  'foot_r|shin_r', 'shin_r|thigh_r', 'pelvis|thigh_r',
  'foot_l|shin_l', 'shin_l|thigh_l', 'pelvis|thigh_l',
  'thigh_l|thigh_r',
  'pelvis|stomach', 'stomach|torso', 'head|torso',
  'bicep_l|torso', 'bicep_l|forearm_l', 'forearm_l|hand_l',
  'bicep_r|torso', 'bicep_r|forearm_r', 'forearm_r|hand_r',
]);

function getCleanTriPart(tri) {
  return CR10G_TRI_PART_OVERRIDE[tri.index] || tri.part;
}

// Parse exact raw Cr10G/item_01.bin + item_03.bin + item_04.bin per-triangle cull & TexInfo metadata!
function parseRawCr10gTriMeta(expectedCount) {
  const nsfIdx = JSON.parse(fs.readFileSync(NSF_INDEX_JSON, 'utf8'));
  const cr10gRec = nsfIdx.entries.find(e => e.ename === 'Cr10G');
  if (!cr10gRec) throw new Error('Entrada Cr10G nao encontrada em all_entries_index.json!');
  const cr10gDir = path.join(CRASH_ROOT, '02_extracted_crash3_complete', cr10gRec.rel_dir);
  const item1 = fs.readFileSync(path.join(cr10gDir, 'item_01.bin'));
  const item3 = fs.readFileSync(path.join(cr10gDir, 'item_03.bin'));
  const item4 = fs.readFileSync(path.join(cr10gDir, 'item_04.bin'));

  const out = [];
  let pos = 4;
  while (pos < item1.length) {
    const t0 = item1.readUInt32LE(pos); pos += 4;
    if (t0 === 0xFFFFFFFF) break;
    if (t0 & 0x80000000) pos += 8;
    else if ((t0 >>> 16) === 0) continue;

    const cull = !!(t0 & (1 << 28));
    const texRaw = t0 & 0x1FF;
    const texIdx = texRaw === 0 ? 0 : (texRaw < 256 ? texRaw : (item4.readUInt32LE((texRaw & 0xFF) * 4) & 0x7FF));
    let subpage = -1, clutX = -1, clutY = -1, bpp = -1;
    if (texIdx > 0) {
      const o = (texIdx - 1) * 12;
      const clut = item3.readUInt16LE(o + 2);
      const tpage = item3.readUInt16LE(o + 6);
      bpp = (tpage >> 7) & 3;
      subpage = tpage & 3;
      clutX = (clut & 0xF) * 32;
      clutY = (clut >> 6) & 0x7F;
    }
    out.push({ cull, textured: texIdx > 0, subpage, clutX, clutY, bpp });
  }
  if (out.length !== expectedCount) {
    throw new Error(`Cr10G item_01.bin contagem divergente: ${out.length} vs ${expectedCount}`);
  }
  return out;
}

// ============================================================================
// Build Exact Uniform 1:1:1 Crash Rig (ZERO Vertex Deformation, Exact Pivots!)
// ============================================================================
function buildAuthenticCrashRig() {
  const master = JSON.parse(fs.readFileSync(CR10G_MASTER_JSON, 'utf8'));
  const hier   = JSON.parse(fs.readFileSync(THPS2_HIER_JSON, 'utf8'));
  const rawMeta = parseRawCr10gTriMeta(master.triangles.length);

  // 100% UNMODIFIED Naughty Dog Cr10V[0] vertex coordinates (+X left, +Y up, +Z forward)!
  const rawPos = master.vertices.map(v => v.raw_pos.slice());

  // Verify rawMeta matches master.triangles 1:1
  for (let i = 0; i < master.triangles.length; i++) {
    if (rawMeta[i].textured !== master.triangles[i].textured) {
      throw new Error(`Divergencia textured em Cr10G tri #${i}`);
    }
  }

  // Exact uniform 1:1:1 scale transform: Crash3 (+X left, +Y up, +Z fwd) -> THPS2 (+X left, +Y down, -Z fwd)
  const S = CRASH_UNIFORM_SCALE;
  const toThps2 = ([rx, ry, rz]) => [
    Math.round(rx * S),
    Math.round(CRASH_SOLE_Y - ry * S),
    Math.round(CRASH_Z_OFFSET - rz * S),
  ];

  // Exact Crash bone pivots T_crash[0..15] from thps2_hierarchy.json (with natural ankle hinge at ry=76!)
  const pivotByName = {};
  for (const b of hier.bones) {
    if (b.name === 'root' || b.name === 'board') continue;
    const p = b.world_pivot_raw_crash3.slice();
    if (b.name === 'foot_r' || b.name === 'foot_l') p[1] = CRASH_FOOT_PIVOT_RY;
    pivotByName[b.name] = toThps2(p);
  }
  const T = THPS2_BODY_PARTS.map(name => {
    if (!pivotByName[name]) throw new Error(`Pivot ausente para ${name} em thps2_hierarchy.json`);
    return pivotByName[name];
  });

  // Verify mathematically: ZERO illegal cross-bone seams across all 305 vertices!
  const vertParts = Array.from({ length: master.vertices.length }, () => new Set());
  for (const tri of master.triangles) {
    const p = getCleanTriPart(tri);
    for (const vi of tri.verts) vertParts[vi].add(p);
  }
  for (let vi = 0; vi < vertParts.length; vi++) {
    const ps = [...vertParts[vi]].sort();
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const k = ps[i] + '|' + ps[j];
      if (!THPS2_LEGAL_HIER_EDGES.has(k)) {
        throw new Error(`Seam ilegal fora da arvore HIER em V[${vi}]: ${k}`);
      }
    }
  }

  // Transform ALL 305 Cr10V[0] vertices with EXACT uniform 1:1:1 scale!
  const worldPos = rawPos.map(toThps2);

  // Split 574 master triangles into exact 16 HIER-clean THPS2 rigid body parts M[0..15]
  const partNameToMi = new Map(THPS2_BODY_PARTS.map((n, i) => [n, i]));
  const partTris = Array.from({ length: 16 }, () => []);
  for (const tri of master.triangles) {
    const cleanPart = getCleanTriPart(tri);
    const mi = partNameToMi.get(cleanPart);
    if (mi === undefined) throw new Error(`Parte desconhecida em CR10G: ${cleanPart}`);
    partTris[mi].push({ tri, raw: rawMeta[tri.index] });
  }

  // Build per-part local vertex lists & map master vertex -> all (mi, localVi) occurrences!
  const masterToPartVerts = Array.from({ length: master.vertices.length }, () => []);
  const parts = [];
  for (let mi = 0; mi < 16; mi++) {
    const partName = THPS2_BODY_PARTS[mi];
    const items = partTris[mi];
    const localMap = new Map();
    const localMasterIds = [];
    const verts = [];
    const faces = [];

    for (const { tri, raw } of items) {
      const lv = tri.verts.map(mvi => {
        if (!localMap.has(mvi)) {
          const lvi = verts.length;
          localMap.set(mvi, lvi);
          localMasterIds.push(mvi);
          const wp = worldPos[mvi];
          const o = T[mi];
          verts.push({ x: wp[0] - o[0], y: wp[1] - o[1], z: wp[2] - o[2], w: 0, mvi });
          masterToPartVerts[mvi].push({ mi, lvi });
        }
        return localMap.get(mvi);
      });
      faces.push({
        a: { v: lv[0] }, b: { v: lv[1] }, c: { v: lv[2] },
        tri,
        raw, // exact cull, textured, subpage, clutX, clutY from Cr10G/item_01.bin + item_03.bin!
      });
    }
    parts.push({ mi, partName, verts, faces, localMasterIds });
  }

  // Compute exact maxFootLocalY across both sneakers BEFORE seam-consumer substitution!
  let maxFootLocalY = -99999;
  for (const mi of [1, 4]) {
    for (const v of parts[mi].verts) {
      if (v.y > maxFootLocalY) maxFootLocalY = v.y;
    }
  }
  // burnq2.psx foot max local Y = +146 (sole at foot.ty + 146) -> Crash footSoleDelta aligns sneaker soles 1:1!
  const footSoleDelta = 146 - maxFootLocalY;

  // Build exact 15-bone FK local offset records in topological sk2anim order!
  const fkRecords = SK2ANIM_FK_TOPOLOGY.map(([childName, parentName, childAnimIdx, parentAnimIdx]) => {
    const c = pivotByName[childName];
    const p = pivotByName[parentName];
    return {
      childName, parentName, childAnimIdx, parentAnimIdx,
      dx: c[0] - p[0], dy: c[1] - p[1], dz: c[2] - p[2],
    };
  });

  // Exact single-pass THPS2 seam stitching (w=1 producer on lowest mi, w=2 consumer on higher mi)
  const producerMap = new Map();
  for (let mvi = 0; mvi < masterToPartVerts.length; mvi++) {
    const occ = masterToPartVerts[mvi];
    if (occ.length < 2) continue;
    occ.sort((a, b) => a.mi - b.mi);
    const prod = occ[0];
    parts[prod.mi].verts[prod.lvi].w = 1;
    producerMap.set(`${prod.mi}:${prod.lvi}`, mvi);
  }
  const mviToStitchIdx = new Map();
  let nextStitchIdx = 0;
  for (let mi = 0; mi < 16; mi++) {
    for (let lvi = 0; lvi < parts[mi].verts.length; lvi++) {
      if (parts[mi].verts[lvi].w === 1) {
        const mvi = producerMap.get(`${mi}:${lvi}`);
        mviToStitchIdx.set(mvi, nextStitchIdx++);
      }
    }
  }
  let totalStitchedConsumers = 0;
  for (let mvi = 0; mvi < masterToPartVerts.length; mvi++) {
    const occ = masterToPartVerts[mvi];
    if (occ.length < 2) continue;
    const stitchIdx = mviToStitchIdx.get(mvi);
    for (let k = 1; k < occ.length; k++) {
      const c = occ[k];
      parts[c.mi].verts[c.lvi] = { x: 0, y: stitchIdx, z: 0, w: 2, mvi };
      totalStitchedConsumers++;
    }
  }
  const stitchW = new Array(nextStitchIdx);
  let sc = 0;
  for (let mi = 0; mi < 16; mi++) {
    const o = T[mi];
    for (const v of parts[mi].verts) {
      if (v.w === 1) stitchW[sc++] = [v.x + o[0], v.y + o[1], v.z + o[2]];
    }
  }

  let yMin = 99999, yMax = -99999, xMin = 99999, xMax = -99999;
  for (const [x, y] of worldPos) {
    if (y < yMin) yMin = y; if (y > yMax) yMax = y;
    if (x < xMin) xMin = x; if (x > xMax) xMax = x;
  }
  const noCullCnt = rawMeta.filter(r => !r.cull).length;
  console.log(`  [Crash v3 Rig] 305 UNMODIFIED Cr10V[0] verts @ 1:1:1 S=${S.toFixed(2)}: Y=[${yMin}..${yMax}] (H=${yMax - yMin}u), W=${xMax - xMin}u, footSoleDelta=${footSoleDelta}`);
  console.log(`  [Crash v3 Rig] ${nextStitchIdx} w=1 producers, ${totalStitchedConsumers} w=2 seams, ${noCullCnt}/574 double-sided (0x0200) tris`);
  return { parts, rawPos, worldPos, stitchW, T, master, rawMeta, footSoleDelta, fkRecords };
}

// ============================================================================
// Exact Lossless Native-Resolution 128x64 8bpp Cr10T Texture Compiler (texIdx=0)
// Decodes ALL 7 authentic Naughty Dog patches directly from Cr10T_raw_64kb.tpag
// with ZERO lossy quantization (62 exact BGR555 colors in 256-entry CLUT!),
// preserving 0x0000 curved eyebrow cutouts & 0x8000 pure jet-black pupils!
// ============================================================================
function bgr555ToRgba(c16) {
  if (c16 === 0) return [0, 0, 0, 0];
  return [
    ((c16 & 31) * 255 / 31) | 0,
    (((c16 >> 5) & 31) * 255 / 31) | 0,
    (((c16 >> 10) & 31) * 255 / 31) | 0,
    255,
  ];
}

function rgbToBgr555Exact(r, g, b) {
  const r5 = (clamp(Math.round(r), 0, 255) >> 3) & 31;
  const g5 = (clamp(Math.round(g), 0, 255) >> 3) & 31;
  const b5 = (clamp(Math.round(b), 0, 255) >> 3) & 31;
  const v = r5 | (g5 << 5) | (b5 << 10);
  return v === 0 ? 0x8000 : (v | 0x8000); // opaque PS1 pixel (0x8000 = pure jet-black, never transparent 0x0000!)
}

function buildLosslessCr10tTexture(styleB = false) {
  const W = 128, H = 64;
  const tpag = fs.readFileSync(CR10T_TPAG_PATH);

  // Store exact PS1 16-bit BGR555 pixels (0x0000 = transparent, non-zero = exact opaque color!)
  const grid16 = new Uint16Array(W * H);
  // Fill unused spare pixels with warm Crash orange (or dark leather in Style B)
  grid16.fill(styleB ? rgbToBgr555Exact(32, 34, 42) : rgbToBgr555Exact(216, 76, 8));

  function readCr10tPixel(sub, clutX, clutY, u, v) {
    const clutOff = clutY * 512 + clutX;
    const pageX = sub * 128;
    const b = tpag[v * 512 + ((pageX + (u >> 1)) & 0x1FF)];
    const idx = (b >> ((u & 1) * 4)) & 0xF;
    return tpag.readUInt16LE((clutOff + idx * 2) & 0xFFFF);
  }

  function blitPatch(sub, clutX, clutY, u0, u1, v0, v1, dstX, dstY, xform = null) {
    const pw = u1 - u0 + 1, ph = v1 - v0 + 1;
    for (let dy = 0; dy < ph; dy++) {
      for (let dx = 0; dx < pw; dx++) {
        let c16 = readCr10tPixel(sub, clutX, clutY, u0 + dx, v0 + dy);
        if (xform) c16 = xform(c16, dx, dy, pw, ph);
        grid16[(dstY + dy) * W + (dstX + dx)] = c16;
      }
    }
  }

  if (!styleB) {
    // STYLE A: 100.000% BIT-EXACT NAUGHTY DOG Cr10T PIXELS (ALL 7 PATCHES, 62 EXACT BGR555 COLORS!)
    // [0..63,   0..31]: back_hi  (sub=1, clut=(32,0),  UV=[192..255, 32..63])
    blitPatch(1,  32, 0, 192, 255, 32,  63,   0,  0);
    // [64..95,  0..63]: back_lo  (sub=2, clut=(32,0),  UV=[0..31, 64..127])
    blitPatch(2,  32, 0,   0,  31, 64, 127,  64,  0);
    // [96..111, 0..15]: eye_iris (sub=3, clut=(128,0), UV=[64..79, 16..31]) — EMERALD GREEN IRIS + GLINT!
    blitPatch(3, 128, 0,  64,  79, 16,  31,  96,  0);
    // [112..127,0..15]: eye_wht  (sub=3, clut=(384,7), UV=[240..247, 24..31] -> full 16x16 pure 0xFFFF!)
    for (let y = 0; y < 16; y++) for (let x = 112; x < 128; x++) grid16[y * W + x] = 0xFFFF;
    // [96..111,16..31]: eyebrow  (sub=3, clut=(96,0),  UV=[48..63, 16..31] — preserves 79 exact 0x0000 cutouts!)
    blitPatch(3,  96, 0,  48,  63, 16,  31,  96, 16);
    // [112..127,16..31]: belly   (sub=3, clut=(64,0),  UV=[32..47, 16..31] — iconic diamond bellybutton!)
    blitPatch(3,  64, 0,  32,  47, 16,  31, 112, 16);
    // [96..127,32..47]: laces    (sub=3, clut=(160,0), UV=[80..111, 16..31] — white laces & maroon strap!)
    blitPatch(3, 160, 0,  80, 111, 16,  31,  96, 32);
  } else {
    // STYLE B: WARPED MOTO BIKER CRASH (same authentic silhouette & geometry — black leather jacket with
    // golden-amber back flame, sleek glossy biker shades, silver jacket zipper, authentic eyebrows & dark boots!)
    const leatherFlameXform = (c16) => {
      const [r, g, b] = bgr555ToRgba(c16);
      // Bright yellow-gold central mottled fur pixels stay fiery golden-amber flame; outer orange -> black leather!
      if (g >= 145) return rgbToBgr555Exact(248, 176, 24);
      if (g >= 110) return rgbToBgr555Exact(214, 96, 14);
      const lum = Math.round(28 + (r / 255) * 34);
      return rgbToBgr555Exact(lum, lum + 2, lum + 8);
    };
    blitPatch(1,  32, 0, 192, 255, 32,  63,   0,  0, leatherFlameXform);
    blitPatch(2,  32, 0,   0,  31, 64, 127,  64,  0, leatherFlameXform);
    // Sleek glossy jet-black Warped Moto shades on eye_iris & eye_wht!
    for (let dy = 0; dy < 16; dy++) for (let dx = 0; dx < 16; dx++) {
      const diag = (dx + dy) - 11;
      const shadeCol = (diag >= 0 && diag <= 2) ? rgbToBgr555Exact(168, 204, 240) : rgbToBgr555Exact(16, 18, 28);
      grid16[dy * W + (96 + dx)] = shadeCol;
      grid16[dy * W + (112 + dx)] = rgbToBgr555Exact(18, 20, 30);
    }
    // Authentic eyebrows (exact 0x0000 transparent cutouts preserved!)
    blitPatch(3,  96, 0,  48,  63, 16,  31,  96, 16);
    // Metallic silver zipper on dark biker shirt for belly patch
    for (let dy = 0; dy < 16; dy++) for (let dx = 0; dx < 16; dx++) {
      const isZip = Math.abs(dx - 8) <= 1;
      grid16[(16 + dy) * W + (112 + dx)] = isZip
        ? ((dy & 1) ? rgbToBgr555Exact(216, 224, 240) : rgbToBgr555Exact(136, 144, 160))
        : rgbToBgr555Exact(52, 56, 68);
    }
    // Authentic sneaker laces (slightly darker crimson-black moto boot tint on maroon parts)
    blitPatch(3, 160, 0,  80, 111, 16,  31,  96, 32, (c16) => {
      const [r, g, b] = bgr555ToRgba(c16);
      if (r > g + 30 && g < 60) return rgbToBgr555Exact(Math.round(r * 0.55), Math.round(g * 0.55), Math.round(b * 0.65));
      return c16;
    });
  }

  // Build 100% LOSSLESS 256-color CLUT (slot 0 = 0x0000 transparent, slots 1..N = exact unique BGR555 colors!)
  const palBgr555 = new Uint16Array(256);
  palBgr555[0] = 0x0000;
  const colToIdx = new Map([[0, 0]]);
  let nextSlot = 1;
  const indices = Buffer.alloc(W * H);
  const rgba = Buffer.alloc(W * H * 4);

  for (let i = 0; i < W * H; i++) {
    const c16 = grid16[i];
    let ci = colToIdx.get(c16);
    if (ci === undefined) {
      if (nextSlot >= 256) throw new Error(`Cr10T CLUT estourou 256 cores em styleB=${styleB}!`);
      ci = nextSlot++;
      colToIdx.set(c16, ci);
      palBgr555[ci] = c16;
    }
    indices[i] = ci;
    const [r, g, b, a] = bgr555ToRgba(c16);
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a;
  }
  const palBuf = Buffer.alloc(512);
  for (let i = 0; i < 256; i++) palBuf.writeUInt16LE(palBgr555[i], i * 2);

  console.log(`  [Cr10T ${styleB ? 'Style B' : 'Style A'}] 128x64 8bpp 100% lossless: ${nextSlot}/256 cores BGR555 (0 dithering, 0x0000 eyebrow cutouts preservados!)`);
  return { w: W, h: H, indices, palBuf, palBgr555, rgba };
}

// Exact 1:1 pixel UV remap from raw Cr10G (subpage, clutX, raw_uv) into our 128x64 Cr10T sheet!
function mapCr10tUv(rawMetaEntry, rawUv) {
  const { subpage, clutX } = rawMetaEntry;
  const [u, v] = rawUv;
  if (clutX === 32 && subpage === 1) return [clamp(u - 192, 0, 63), clamp(v - 32, 0, 31)];       // back_hi
  if (clutX === 32 && subpage === 2) return [clamp(64 + u, 64, 95), clamp(v - 64, 0, 63)];       // back_lo
  if (clutX === 128)                 return [clamp(96 + (u - 64), 96, 111), clamp(v - 16, 0, 15)]; // eye_iris
  if (clutX === 384)                 return [clamp(116 + (u - 240), 112, 127), clamp(4 + (v - 24), 0, 15)]; // eye_wht (centered in 16x16 white!)
  if (clutX === 96)                  return [clamp(96 + (u - 48), 96, 111), clamp(16 + (v - 16), 16, 31)]; // eyebrow
  if (clutX === 64)                  return [clamp(112 + (u - 32), 112, 127), clamp(16 + (v - 16), 16, 31)]; // belly
  if (clutX === 160)                 return [clamp(96 + (u - 80), 96, 127), clamp(32 + (v - 16), 32, 47)]; // laces
  throw new Error(`Grupo Cr10T inesperado: sub=${subpage}, clutX=${clutX}, uv=[${u},${v}]`);
}

// Per-corner RGB resolver:
//   - Style A: 100.000% UNMODIFIED Naughty Dog psx_rgb_corners (exact crash_personagem.webm colors!)
//   - Style B: transforms torso/arm fur -> sleek black biker leather jacket, belly -> silver tee,
//              gloves -> black leather, shorts -> midnight denim, keeping Crash's iconic face/head/hands!
function resolveCrashCornerRgb(rgb, partName, textured, styleB) {
  const [r0, g0, b0] = rgb;
  if (!styleB) return [r0, g0, b0];
  if (partName === 'head') return [r0, g0, b0]; // keep Crash's face, snout, mohawk, ears 100% authentic!
  if (textured) {
    // Keep neutral bright modulation on leather flame back & laces; brighten silver zipper belly!
    if (partName === 'pelvis' || partName === 'stomach') return [128, 128, 134];
    return [r0, g0, b0];
  }
  const isBlueShorts = (b0 > r0 + 20 && b0 > g0 + 8);
  const isYellowBelly = (r0 >= 120 && g0 >= 55 && b0 <= 25 && (partName === 'torso' || partName === 'stomach' || partName === 'pelvis'));
  const isOrangeJacket = (r0 >= 70 && r0 > g0 * 1.35 && b0 <= 30 &&
    (partName === 'torso' || partName === 'stomach' || partName === 'bicep_l' || partName === 'bicep_r' || partName === 'forearm_l' || partName === 'forearm_r'));
  const isGlove = ((partName === 'hand_l' || partName === 'hand_r') && r0 <= 88 && g0 <= 28 && b0 <= 24);
  const isMaroonShoe = ((partName === 'foot_l' || partName === 'foot_r') && r0 >= 16 && r0 <= 125 && g0 <= 24 && b0 <= 24);

  if (isOrangeJacket) {
    const lum = clamp(Math.round(14 + (r0 / 255) * 44), 12, 62);
    return [lum, lum + 2, lum + 10]; // glossy black leather moto jacket!
  }
  if (isYellowBelly) {
    return [clamp(Math.round(r0 * 0.72), 40, 175), clamp(Math.round(r0 * 0.75), 42, 182), clamp(Math.round(r0 * 0.82), 48, 196)];
  }
  if (isGlove) return [18, 18, 24];
  if (isBlueShorts) return [Math.round(r0 * 0.55), Math.round(g0 * 0.52), Math.round(b0 * 0.62)];
  if (isMaroonShoe) return [Math.round(r0 * 0.65), Math.round(g0 * 0.50), Math.round(b0 * 0.60)];
  return [r0, g0, b0];
}

// ============================================================================
// Native THPS2 0x00020004 .PSX Compiler (19-part Skater with RGBs + "CRSH" FK!)
// ============================================================================
function extractBurnqBoardAndMeta(burnqBuf) {
  const info = psxLib.parsePsxStructure(burnqBuf);
  // Extract raw M[16], M[17], M[18] mesh bytes and remap their texIds from [7,8,9,10] -> [1,2,3,4]!
  // (Crash v3 uses ONLY ONE 128x64 texture texIdx=0, so board/wheels sit at texIdx 1..4!)
  const boardMeshRaw = [];
  const texIdMap = new Map([[7, 1], [8, 2], [9, 3], [10, 4]]);
  for (const mi of [16, 17, 18]) {
    const start = info.meshOffs[mi];
    const end = (mi + 1 < info.numMeshes) ? info.meshOffs[mi + 1] : info.ptrMeta;
    const raw = Buffer.from(burnqBuf.subarray(start, end));
    const nV = raw.readUInt16LE(2), nN = raw.readUInt16LE(4), nF = raw.readUInt16LE(6);
    let fp = 28 + nV * 8 + nN * 8;
    for (let fi = 0; fi < nF && fp + 4 <= raw.length; fi++) {
      const fl = raw.readUInt16LE(fp), sz = raw.readUInt16LE(fp + 2);
      if ((fl & 1) && sz >= 28) {
        const oldTid = raw.readUInt32LE(fp + 16);
        if (texIdMap.has(oldTid)) raw.writeUInt32LE(texIdMap.get(oldTid), fp + 16);
      }
      fp += sz;
    }
    boardMeshRaw.push(raw);
  }

  // Extract individual metadata chunks (0x2a and HIER) separately so we can update 0x2a pivots
  // and append our native RGBs + "CRSH" FK chunk cleanly BEFORE 0xFFFFFFFF!
  let mp = info.ptrMeta;
  const origTags = [];
  while (mp + 4 <= burnqBuf.length) {
    const tag = burnqBuf.readUInt32LE(mp); mp += 4;
    if (tag === 0xFFFFFFFF) break;
    const len = burnqBuf.readUInt32LE(mp); mp += 4;
    origTags.push({ tag, data: Buffer.from(burnqBuf.subarray(mp, mp + len)) });
    mp += len;
  }

  // Extract original meshHashes[0..18] and texHashes for [7,8,9,10] (board bottom hash preserved 100%!)
  const meshHashes = info.meshHashes.slice();
  const numTexRefs = burnqBuf.readUInt32LE(mp + info.numMeshes * 4);
  const origTexHashes = [];
  for (let i = 0; i < numTexRefs; i++) {
    origTexHashes.push(burnqBuf.readUInt32LE(mp + info.numMeshes * 4 + 4 + i * 4));
  }

  // Extract the 4 board/wheel textures & palettes (texIdx 7, 8, 9, 10 -> 1, 2, 3, 4)
  const boardTexEntries = [7, 8, 9, 10].map((origIdx, k) => {
    const t = info.textures.find(x => x.texIdx === origIdx);
    const palBytes = Buffer.from(burnqBuf.subarray(t.palInfo.offset, t.palInfo.offset + t.palSize * 2));
    const pxBytes = Buffer.from(burnqBuf.subarray(t.dataOff, t.dataOff + t.dataLen));
    return {
      newTexIdx: 1 + k,
      hash: origTexHashes[origIdx],
      palSize: t.palSize,
      palId: t.palId,
      w: t.w, h: t.h,
      palBytes, pxBytes,
    };
  });

  // Extract 19 object headers (36 B each) verbatim from burnq2.psx
  const objHeadersRaw = Buffer.from(burnqBuf.subarray(12, 12 + 19 * 36));
  const psxMagicVer = Buffer.from(burnqBuf.subarray(0, 4)); // 0x00020004

  return { psxMagicVer, objHeadersRaw, boardMeshRaw, origTags, meshHashes, boardTexEntries };
}

function compileCrashSkaterPsx(rig, burnqMeta, cr10tTex, styleB = false) {
  // 1. Build 100% LOSSLESS RGBs color palette (<= 256 entries across all 574 triangles!)
  const rgbList = [];
  const rgbKeyToIdx = new Map();
  function internRgb(rgb) {
    const r = clamp(Math.round(rgb[0]), 0, 255);
    const g = clamp(Math.round(rgb[1]), 0, 255);
    const b = clamp(Math.round(rgb[2]), 0, 255);
    const k = `${r},${g},${b}`;
    let idx = rgbKeyToIdx.get(k);
    if (idx === undefined) {
      if (rgbList.length >= 256) {
        // Fallback to nearest existing color (never happens on Crash: ~90 unique colors!)
        let bestD = 1e18; idx = 0;
        for (let i = 0; i < rgbList.length; i++) {
          const c = rgbList[i];
          const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
          if (d < bestD) { bestD = d; idx = i; }
        }
        return idx;
      }
      idx = rgbList.length;
      rgbList.push([r, g, b]);
      rgbKeyToIdx.set(k, idx);
    }
    return idx;
  }

  // Pre-compute unified smooth area-weighted outward vertex normals across ALL 305 Cr10V master
  // vertices (preserves THPS2 Gouraud/PSX_PostLoadFixup nN == nV + nF invariant!)
  const masterVNorm = Array.from({ length: rig.master.vertices.length }, () => [0, 0, 0]);
  for (const tri of rig.master.triangles) {
    const p0 = rig.worldPos[tri.verts[0]];
    const p1 = rig.worldPos[tri.verts[1]];
    const p2 = rig.worldPos[tri.verts[2]];
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    for (const mvi of tri.verts) {
      masterVNorm[mvi][0] += nx;
      masterVNorm[mvi][1] += ny;
      masterVNorm[mvi][2] += nz;
    }
  }
  const unitMasterVNorm = masterVNorm.map(([nx, ny, nz]) => {
    const len = Math.hypot(nx, ny, nz) || 1;
    return [
      clamp(Math.round((nx / len) * 4096), -4096, 4096),
      clamp(Math.round((ny / len) * 4096), -4096, 4096),
      clamp(Math.round((nz / len) * 4096), -4096, 4096),
    ];
  });

  // 2. Compile meshes M[0..15] using NATIVE PS1 HARDWARE POLY_G3 (0x0810, 16 B) & POLY_GT3 (0x0813, 28 B)!
  //    Preserves ALL PSX_PostLoadFixup & audit_game.js invariants: fl0=0x0008, nN=nV+nF, w24=0xFFFF7FFF!
  const compiledMeshes = [];
  let cntG3 = 0, cntGT3 = 0, cntDbl = 0;
  for (let mi = 0; mi < 16; mi++) {
    const part = rig.parts[mi];
    const verts = part.verts;
    const nV = verts.length;
    const faces = part.faces;
    const nF = faces.length;
    const oPos = rig.T[mi];
    const worldV = verts.map(v => v.w === 2 ? (rig.stitchW[v.y] || [0, 0, 0]) : [v.x + oPos[0], v.y + oPos[1], v.z + oPos[2]]);

    // Normals [0..nV-1] vertex + [nV..nV+nF-1] face
    const norms = [];
    for (let vi = 0; vi < nV; vi++) norms.push(unitMasterVNorm[part.localMasterIds[vi]]);
    for (let fi = 0; fi < nF; fi++) {
      const f = faces[fi];
      const p0 = worldV[f.a.v], p1 = worldV[f.b.v], p2 = worldV[f.c.v];
      const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
      const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const nx = e1[1] * e2[2] - e1[2] * e2[1];
      const ny = e1[2] * e2[0] - e1[0] * e2[2];
      const nz = e1[0] * e2[1] - e1[1] * e2[0];
      const len = Math.hypot(nx, ny, nz) || 1;
      norms.push([
        clamp(Math.round((nx / len) * 4096), -4096, 4096),
        clamp(Math.round((ny / len) * 4096), -4096, 4096),
        clamp(Math.round((nz / len) * 4096), -4096, 4096),
      ]);
    }
    const nN = norms.length;

    // Pre-calculate exact face section byte size (16 B per untextured POLY_G3, 28 B per textured POLY_GT3!)
    let facesBytes = 0;
    for (const f of faces) facesBytes += f.raw.textured ? 28 : 16;

    const meshSize = 28 + nV * 8 + nN * 8 + facesBytes;
    const mb = Buffer.alloc(meshSize);
    mb.writeUInt16LE(0x0008, 0);        // HAS_VERTEX_NORMALS (exact burnq2.psx!)
    mb.writeUInt16LE(nV, 2);
    mb.writeUInt16LE(nN, 4);            // nV + nF (exact PSX_PostLoadFixup invariant!)
    mb.writeUInt16LE(nF, 6);
    mb.writeUInt32LE(0x00000000, 8);
    mb.writeUInt32LE(0xFFFF7FFF, 24);   // exact burnq2.psx maxDrawDist = 32767!

    let vp = 28;
    for (let vi = 0; vi < nV; vi++) {
      const v = verts[vi];
      mb.writeInt16LE(clamp(v.x, -32768, 32767), vp);
      mb.writeInt16LE(clamp(v.y, -32768, 32767), vp + 2);
      mb.writeInt16LE(clamp(v.z, -32768, 32767), vp + 4);
      mb.writeUInt16LE(v.w, vp + 6);
      vp += 8;
    }
    for (let ni = 0; ni < nN; ni++) {
      mb.writeInt16LE(norms[ni][0], vp);
      mb.writeInt16LE(norms[ni][1], vp + 2);
      mb.writeInt16LE(norms[ni][2], vp + 4);
      mb.writeInt16LE(0, vp + 6);
      vp += 8;
    }

    // Emit faces in THPS2 verified GTE front-facing order [a, c, b] with matching RGBs & UVs!
    for (let fi = 0; fi < nF; fi++) {
      const f = faces[fi];
      const t = f.tri;
      const dblBit = f.raw.cull ? 0x0000 : 0x0200; // REAL M3dAsm double-sided bit @ 0x80096124!
      if (dblBit) cntDbl++;

      const cA = internRgb(resolveCrashCornerRgb(t.psx_rgb_corners[0], part.partName, f.raw.textured, styleB));
      const cB = internRgb(resolveCrashCornerRgb(t.psx_rgb_corners[1], part.partName, f.raw.textured, styleB));
      const cC = internRgb(resolveCrashCornerRgb(t.psx_rgb_corners[2], part.partName, f.raw.textured, styleB));

      if (f.raw.textured) {
        // Textured Gouraud POLY_GT3 (0x34): MUST have (fl & 3) == 3 so PSX_PostLoadFixup fixes UVs/CLUT/TPage!
        const fl = 0x0813 | dblBit;
        const uvA = mapCr10tUv(f.raw, t.raw_uv[0]);
        const uvB = mapCr10tUv(f.raw, t.raw_uv[1]);
        const uvC = mapCr10tUv(f.raw, t.raw_uv[2]);
        mb.writeUInt16LE(fl, vp + 0);
        mb.writeUInt16LE(28, vp + 2);
        mb[vp + 4] = f.a.v;
        mb[vp + 5] = f.c.v;
        mb[vp + 6] = f.b.v;
        mb[vp + 7] = f.b.v;
        mb[vp + 8] = cA;
        mb[vp + 9] = cC;
        mb[vp + 10] = cB;
        mb[vp + 11] = 0;
        mb.writeUInt16LE(nV + fi, vp + 12);
        mb.writeUInt16LE(0, vp + 14);
        mb.writeUInt32LE(0, vp + 16); // texIdx 0 = exact lossless 128x64 Cr10T!
        mb[vp + 20] = uvA[0]; mb[vp + 21] = uvA[1];
        mb[vp + 22] = uvC[0]; mb[vp + 23] = uvC[1];
        mb[vp + 24] = uvB[0]; mb[vp + 25] = uvB[1];
        mb[vp + 26] = 0;      mb[vp + 27] = 0;
        vp += 28;
        cntGT3++;
      } else {
        // Untextured Gouraud POLY_G3 (0x30): pure smooth 3-corner Naughty Dog PS1 vertex shading!
        const fl = 0x0810 | dblBit;
        mb.writeUInt16LE(fl, vp + 0);
        mb.writeUInt16LE(16, vp + 2);
        mb[vp + 4] = f.a.v;
        mb[vp + 5] = f.c.v;
        mb[vp + 6] = f.b.v;
        mb[vp + 7] = f.b.v;
        mb[vp + 8] = cA;
        mb[vp + 9] = cC;
        mb[vp + 10] = cB;
        mb[vp + 11] = 0;
        mb.writeUInt16LE(nV + fi, vp + 12);
        mb.writeUInt16LE(0, vp + 14);
        vp += 16;
        cntG3++;
      }
    }

    psxLib.recomputeMeshBounds(mb, 0, 128);
    const curRad = mb.readUInt32LE(8);
    mb.writeUInt32LE(Math.max(curRad, 0x00024000), 8);
    compiledMeshes.push(mb);
  }
  console.log(`  [PSX ${styleB ? 'Style B' : 'Style A'}] ${cntG3} POLY_G3 + ${cntGT3} POLY_GT3 (${cntDbl} double-sided 0x0200), ${rgbList.length}/256 RGBs lossless!`);

  // Append burnq2.psx's verbatim skateboard + wheels M[16..18] (remapped to texIdx 1..4)!
  for (const bm of burnqMeta.boardMeshRaw) compiledMeshes.push(bm);

  // 3. Build Crash-pivoted SObject[0..18] headers (update M[0..15] to T_crash, keep M[16..18] board intact!)
  const objHeadersBuf = Buffer.from(burnqMeta.objHeadersRaw);
  for (let mi = 0; mi < 16; mi++) {
    const o = mi * 36;
    objHeadersBuf.writeInt32LE(Math.round(rig.T[mi][0] * 256), o + 4);
    objHeadersBuf.writeInt32LE(Math.round(rig.T[mi][1] * 256), o + 8);
    objHeadersBuf.writeInt32LE(Math.round(rig.T[mi][2] * 256), o + 12);
  }

  // 4. Build metadata tags: updated Tag 0x2a (with Crash rest pivots!) + HIER + RGBs (1024 B + 132 B "CRSH" FK trailer) + 0xFFFFFFFF!
  const tagBuffers = [];
  for (const origTag of burnqMeta.origTags) {
    const data = Buffer.from(origTag.data);
    if (origTag.tag === 0x2a && data.length >= 12 + 19 * 24) {
      // Update rest-pose bone positions [0..15] on all frames in Tag 0x2a!
      const nFrames = Math.floor((data.length - 12) / (19 * 24));
      for (let fr = 0; fr < nFrames; fr++) {
        for (let mi = 0; mi < 16; mi++) {
          const bo = 12 + (fr * 19 + mi) * 24;
          data.writeInt16LE(rig.T[mi][0], bo + 18);
          data.writeInt16LE(rig.T[mi][1], bo + 20);
          data.writeInt16LE(rig.T[mi][2], bo + 22);
        }
      }
    }
    const hdr = Buffer.alloc(8);
    hdr.writeUInt32LE(origTag.tag, 0);
    hdr.writeUInt32LE(data.length, 4);
    tagBuffers.push(hdr, data);
  }

  // Build RGBs chunk (tag 0x73424752, len = 1612 B):
  //   +0..1023    : 256 x [R, G, B, 0] lossless PS1 vertex colors!
  //   +1024..1027 : uint32 magic 0x43525348 ("CRSH") -> triggers Crash_RetargetPose FK engine!
  //   +1028..1029 : int16 footSoleDelta (exact alignment of Crash sneaker sole to skateboard griptape!)
  //   +1030..1035 : int16 pelvisZBias(0), pad0(0), pad1(0)
  //   +1036..1155 : 15 x 8 B topological FK records { i16 dx, i16 dy, i16 dz, u8 childAnim, u8 parentAnim }!
  //   +1156..1611 : 456 B (19 x 24 B) per-model writable FK pose scratch buffer (0 resident RAM cost!)
  const rgbsPayload = Buffer.alloc(1024 + 12 + 15 * 8 + 19 * 24, 0);
  for (let i = 0; i < rgbList.length; i++) {
    rgbsPayload[i * 4 + 0] = rgbList[i][0];
    rgbsPayload[i * 4 + 1] = rgbList[i][1];
    rgbsPayload[i * 4 + 2] = rgbList[i][2];
    rgbsPayload[i * 4 + 3] = 0;
  }
  rgbsPayload.writeUInt32LE(0x43525348, 1024);            // "CRSH" magic!
  rgbsPayload.writeInt16LE(rig.footSoleDelta, 1028);      // footSoleDelta (-158 @ S=4.00)
  rgbsPayload.writeInt16LE(0, 1030);
  rgbsPayload.writeInt16LE(0, 1032);
  rgbsPayload.writeInt16LE(0, 1034);
  for (let i = 0; i < rig.fkRecords.length; i++) {
    const rec = rig.fkRecords[i];
    const ro = 1036 + i * 8;
    rgbsPayload.writeInt16LE(rec.dx, ro + 0);
    rgbsPayload.writeInt16LE(rec.dy, ro + 2);
    rgbsPayload.writeInt16LE(rec.dz, ro + 4);
    rgbsPayload[ro + 6] = rec.childAnimIdx;
    rgbsPayload[ro + 7] = rec.parentAnimIdx;
  }
  const rgbsHdr = Buffer.alloc(8);
  rgbsHdr.writeUInt32LE(0x73424752, 0); // "RGBs"
  rgbsHdr.writeUInt32LE(rgbsPayload.length, 4);
  const tagEnd = Buffer.alloc(4);
  tagEnd.writeUInt32LE(0xFFFFFFFF, 0);
  tagBuffers.push(rgbsHdr, rgbsPayload, tagEnd);

  // 5. Assemble full .PSX file!
  const numObjs = 19;
  const numMeshes = 19;
  const hdrBase = 12 + numObjs * 36 + 4 + numMeshes * 4;
  const meshOffs = [];
  let cursor = hdrBase;
  for (let i = 0; i < numMeshes; i++) {
    meshOffs.push(cursor);
    cursor += compiledMeshes[i].length;
  }
  const ptrMeta = cursor;
  if ((ptrMeta & 3) !== 0) throw new Error(`ptrMeta nao alinhado a 4 bytes: 0x${ptrMeta.toString(16)}`);

  // Textures list:
  //   texIdx 0    = Lossless 128x64 8bpp Cr10T (all 7 authentic Crash 3 patches!)
  //   texIdx 1..4 = burnq2 board & wheels (exact hashes preserved for Skater_FindDeckTex!)
  const pal16List = [];
  const pal256List = [{ palId: 0xC8A50001, bytes: cr10tTex.palBuf }];
  const texList = [
    { texIdx: 0, hash: psxLib.nsHash('cr10t'), palSize: 256, palId: 0xC8A50001, w: cr10tTex.w, h: cr10tTex.h, pxBytes: cr10tTex.indices },
  ];
  for (const bt of burnqMeta.boardTexEntries) {
    if (bt.palSize === 16) pal16List.push({ palId: bt.palId, bytes: bt.palBytes });
    else pal256List.push({ palId: bt.palId, bytes: bt.palBytes });
    texList.push({
      texIdx: bt.newTexIdx, hash: bt.hash, palSize: bt.palSize, palId: bt.palId,
      w: bt.w, h: bt.h, pxBytes: bt.pxBytes,
    });
  }

  const metaChunks = [...tagBuffers];

  // Mesh hashes (19 * 4)
  const mhBuf = Buffer.alloc(numMeshes * 4);
  for (let i = 0; i < numMeshes; i++) mhBuf.writeUInt32LE(burnqMeta.meshHashes[i], i * 4);
  metaChunks.push(mhBuf);

  // Texture reference hashes (numTexRefs + hashes[5])
  const thBuf = Buffer.alloc(4 + texList.length * 4);
  thBuf.writeUInt32LE(texList.length, 0);
  for (let i = 0; i < texList.length; i++) thBuf.writeUInt32LE(texList[i].hash, 4 + i * 4);
  metaChunks.push(thBuf);

  // 16-color palettes
  const p16Buf = Buffer.alloc(4 + pal16List.length * 36);
  p16Buf.writeUInt32LE(pal16List.length, 0);
  pal16List.forEach((p, i) => {
    p16Buf.writeUInt32LE(p.palId, 4 + i * 36);
    p.bytes.copy(p16Buf, 4 + i * 36 + 4);
  });
  metaChunks.push(p16Buf);

  // 256-color palettes
  const p256Buf = Buffer.alloc(4 + pal256List.length * 516);
  p256Buf.writeUInt32LE(pal256List.length, 0);
  pal256List.forEach((p, i) => {
    p256Buf.writeUInt32LE(p.palId, 4 + i * 516);
    p.bytes.copy(p256Buf, 4 + i * 516 + 4);
  });
  metaChunks.push(p256Buf);

  // Texture pointer table + texture payloads
  const metaPreTexLen = metaChunks.reduce((s, b) => s + b.length, 0);
  const texTableStart = ptrMeta + metaPreTexLen;
  const texDataStart = texTableStart + 4 + texList.length * 4;
  const texTableBuf = Buffer.alloc(4 + texList.length * 4);
  texTableBuf.writeUInt32LE(texList.length, 0);
  let tCur = texDataStart;
  const texPayloads = [];
  for (let i = 0; i < texList.length; i++) {
    const t = texList[i];
    texTableBuf.writeUInt32LE(tCur, 4 + i * 4);
    const thdr = Buffer.alloc(20);
    thdr.writeUInt32LE(0, 0);
    thdr.writeUInt32LE(t.palSize, 4);
    thdr.writeUInt32LE(t.palId, 8);
    thdr.writeUInt32LE(t.texIdx, 12);
    thdr.writeUInt16LE(t.w, 16);
    thdr.writeUInt16LE(t.h, 18);
    const blk = Buffer.concat([thdr, t.pxBytes]);
    texPayloads.push(blk);
    tCur += blk.length;
  }

  // Assemble top header
  const topHdr = Buffer.alloc(hdrBase);
  burnqMeta.psxMagicVer.copy(topHdr, 0);
  topHdr.writeUInt32LE(ptrMeta, 4);
  topHdr.writeUInt32LE(numObjs, 8);
  objHeadersBuf.copy(topHdr, 12);
  topHdr.writeUInt32LE(numMeshes, 12 + numObjs * 36);
  for (let i = 0; i < numMeshes; i++) topHdr.writeUInt32LE(meshOffs[i], 12 + numObjs * 36 + 4 + i * 4);

  return Buffer.concat([topHdr, ...compiledMeshes, ...metaChunks, texTableBuf, ...texPayloads]);
}

// ============================================================================
// Software 3D Renderer for Crash 3 Models (used for Portrait & 8 Custom Decks!)
// ============================================================================
function renderObjToRgba(obj, W, H, opts = {}) {
  const { yaw = 0.35, pitch = 0.12, zoom = 0.80, bgFn = null, tintFn = null, shiftY = 0 } = opts;
  const img = Buffer.alloc(W * H * 4);
  if (bgFn) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [r, g, b, a = 255] = bgFn(x, y, W, H);
      const o = (y * W + x) * 4;
      img[o] = r; img[o + 1] = g; img[o + 2] = b; img[o + 3] = a;
    }
  }
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const v of obj.verts) {
    if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-4);
  const sc = (Math.min(W, H) * zoom) / span;
  const ox = W * 0.5, oy = H * 0.5 + shiftY;
  const zbuf = new Float32Array(W * H).fill(1e9);
  const cY = Math.cos(yaw), sY = Math.sin(yaw), cP = Math.cos(pitch), sP = Math.sin(pitch);

  const proj = vi => {
    const v = obj.verts[vi];
    const dx = v[0] - cx, dy = v[1] - cy, dz = v[2] - cz;
    const rx = dx * cY + dz * sY, rz0 = -dx * sY + dz * cY;
    const ry = dy * cP - rz0 * sP, rz = dy * sP + rz0 * cP;
    return { sx: ox + rx * sc, sy: oy - ry * sc, sz: rz };
  };

  for (const f of obj.faces) {
    const p0 = proj(f.a.v), p1 = proj(f.b.v), p2 = proj(f.c.v);
    const tex = obj.matTex[f.mat] || null;
    const uv0 = f.a.vt >= 0 ? obj.uvs[f.a.vt] : null;
    const uv1 = f.b.vt >= 0 ? obj.uvs[f.b.vt] : null;
    const uv2 = f.c.vt >= 0 ? obj.uvs[f.c.vt] : null;
    const vc0 = obj.vcols[f.a.v], vc1 = obj.vcols[f.b.v], vc2 = obj.vcols[f.c.v];
    // Simple directional lighting
    const e1x = p1.sx - p0.sx, e1y = p1.sy - p0.sy, e1z = p1.sz - p0.sz;
    const e2x = p2.sx - p0.sx, e2y = p2.sy - p0.sy, e2z = p2.sz - p0.sz;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const nlen = Math.hypot(nx, ny, nz) || 1;
    const light = 0.78 + 0.28 * Math.abs(nz / nlen);

    const minPx = Math.max(0, Math.floor(Math.min(p0.sx, p1.sx, p2.sx)));
    const maxPx = Math.min(W - 1, Math.ceil(Math.max(p0.sx, p1.sx, p2.sx)));
    const minPy = Math.max(0, Math.floor(Math.min(p0.sy, p1.sy, p2.sy)));
    const maxPy = Math.min(H - 1, Math.ceil(Math.max(p0.sy, p1.sy, p2.sy)));
    const area = (p1.sx - p0.sx) * (p2.sy - p0.sy) - (p2.sx - p0.sx) * (p1.sy - p0.sy);
    if (Math.abs(area) < 0.01) continue;

    for (let y = minPy; y <= maxPy; y++) for (let x = minPx; x <= maxPx; x++) {
      const w0 = ((p1.sx - x) * (p2.sy - y) - (p2.sx - x) * (p1.sy - y)) / area;
      const w1 = ((p2.sx - x) * (p0.sy - y) - (p0.sx - x) * (p2.sy - y)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
      const z = w0 * p0.sz + w1 * p1.sz + w2 * p2.sz;
      const zi = y * W + x;
      if (z < zbuf[zi]) {
        let r = (w0 * vc0[0] + w1 * vc1[0] + w2 * vc2[0]) * 255;
        let g = (w0 * vc0[1] + w1 * vc1[1] + w2 * vc2[1]) * 255;
        let b = (w0 * vc0[2] + w1 * vc1[2] + w2 * vc2[2]) * 255;
        if (tex && uv0 && uv1 && uv2) {
          const u = clamp(w0 * uv0[0] + w1 * uv1[0] + w2 * uv2[0], 0, 0.9999);
          const v = clamp(1 - (w0 * uv0[1] + w1 * uv1[1] + w2 * uv2[1]), 0, 0.9999);
          const to = (Math.floor(v * tex.h) * tex.w + Math.floor(u * tex.w)) * 4;
          if (tex.rgba[to + 3] < 128) continue;
          r = tex.rgba[to] * (r / 255);
          g = tex.rgba[to + 1] * (g / 255);
          b = tex.rgba[to + 2] * (b / 255);
        }
        if (tintFn) [r, g, b] = tintFn(r, g, b, light);
        else { r *= light; g *= light; b *= light; }
        zbuf[zi] = z;
        const o = zi * 4;
        img[o] = clamp(Math.round(r), 0, 255);
        img[o + 1] = clamp(Math.round(g), 0, 255);
        img[o + 2] = clamp(Math.round(b), 0, 255);
        img[o + 3] = 255;
      }
    }
  }
  return img;
}

function compositeAlpha(dst, dw, dh, src, sw, sh, dx, dy) {
  for (let y = 0; y < sh; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dh) continue;
    for (let x = 0; x < sw; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dw) continue;
      const so = (y * sw + x) * 4;
      const a = src[so + 3] / 255;
      if (a <= 0.01) continue;
      const doff = (ty * dw + tx) * 4;
      dst[doff]     = Math.round(dst[doff]     * (1 - a) + src[so]     * a);
      dst[doff + 1] = Math.round(dst[doff + 1] * (1 - a) + src[so + 1] * a);
      dst[doff + 2] = Math.round(dst[doff + 2] * (1 - a) + src[so + 2] * a);
      dst[doff + 3] = 255;
    }
  }
}

// Procedural glowing 3D-shaded Wumpa Fruit sprite for Deck 1!
function renderWumpaSprite(S) {
  const img = Buffer.alloc(S * S * 4);
  const cx = S * 0.5, cy = S * 0.56, rx = S * 0.36, ry = S * 0.36;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const nx = (x - cx) / rx, ny = (y - cy) / ry;
    // Slight peach/mango heart shape (wider on top, slightly tapered bottom)
    const taper = 1 + 0.14 * ny;
    const d = (nx * taper) * (nx * taper) + ny * ny;
    const o = (y * S + x) * 4;
    if (d <= 1.0) {
      const nz = Math.sqrt(Math.max(0, 1 - d));
      const spec = Math.pow(Math.max(0, -nx * 0.35 - ny * 0.45 + nz * 0.82), 8) * 145;
      const tGrad = clamp((ny + 1) * 0.5, 0, 1);
      // Iconic Crash 3 Wumpa gradient: sunny yellow-orange top -> crimson-orange middle -> magenta-red bottom!
      let r = lerp(255, 225, tGrad);
      let g = lerp(215, 38, Math.pow(tGrad, 0.85));
      let b = lerp(18, 52, tGrad);
      const shade = 0.52 + 0.55 * nz;
      img[o]     = clamp(Math.round(r * shade + spec), 0, 255);
      img[o + 1] = clamp(Math.round(g * shade + spec * 0.85), 0, 255);
      img[o + 2] = clamp(Math.round(b * shade + spec * 0.5), 0, 255);
      img[o + 3] = 255;
    }
    // Brown stem at top
    if (Math.abs(x - cx) <= S * 0.045 && y >= S * 0.08 && y <= S * 0.24) {
      img[o] = 110; img[o + 1] = 62; img[o + 2] = 22; img[o + 3] = 255;
    }
    // Vibrant curled green Wumpa leaf on upper-right!
    const lx = (x - (cx + S * 0.16)) / (S * 0.22);
    const ly = (y - (S * 0.18 + lx * S * 0.08)) / (S * 0.09);
    if (lx * lx + ly * ly <= 1.0 && x >= cx) {
      const vein = Math.abs(ly) < 0.22 ? 40 : 0;
      img[o] = clamp(42 + vein, 0, 255);
      img[o + 1] = clamp(200 + vein, 0, 255);
      img[o + 2] = clamp(45, 0, 255);
      img[o + 3] = 255;
    }
  }
  return img;
}

// ============================================================================
// Exact 8bpp Windows BMP Writers for s2d* (64x256, 17464 B) & s2g* (32x64, 3128 B)
// ============================================================================
function write8bppBmpFromTemplate(templateBmp, rgba, w, h) {
  const offBits = templateBmp.readUInt32LE(10);
  const out = Buffer.from(templateBmp);
  // Quantize to 256 colors (preserve opaque pixels)
  const q = psxLib.quantizeImageForPsx(rgba, w, h, 256, -1, 0.42);
  // Extract RGB palette back from BGR555 (ensures 100% PS1 hardware match!)
  for (let i = 0; i < 256; i++) {
    const v = q.palBgr555[i];
    const r = Math.round(((v & 0x1F) * 255) / 31);
    const g = Math.round((((v >> 5) & 0x1F) * 255) / 31);
    const b = Math.round((((v >> 10) & 0x1F) * 255) / 31);
    out[54 + i * 4 + 0] = b;
    out[54 + i * 4 + 1] = g;
    out[54 + i * 4 + 2] = r;
    out[54 + i * 4 + 3] = 0;
  }
  // Windows BMP stores bottom-up rows!
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w;
    q.indices.copy(out, offBits + y * w, srcRow, srcRow + w);
  }
  return { bmp: out, previewRgba: q.outRgba };
}

function build8CrashDecks() {
  const tmplS2d = psxLib.getOrigWadSlice('s2dFi01b.bmp'); // 64x256, 17,464 B
  const tmplS2g = psxLib.getOrigWadSlice('s2gFi01b.bmp'); // 32x64,  3,128 B

  // Decode template s2dFi01b.bmp to extract EXACT maple-wood board silhouette & truck screw bolts!
  const decodeBmp = b => {
    const w = b.readInt32LE(18), h = b.readInt32LE(22), off = b.readUInt32LE(10);
    const rgba = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ci = b[off + (h - 1 - y) * w + x], po = 54 + ci * 4, d = (y * w + x) * 4;
      rgba[d] = b[po + 2]; rgba[d + 1] = b[po + 1]; rgba[d + 2] = b[po]; rgba[d + 3] = 255;
    }
    return { w, h, rgba };
  };
  const baseS2d = decodeBmp(tmplS2d);
  const baseS2g = decodeBmp(tmplS2g);

  // Inside skateboard mask on 64x256: non-maple pixels (maple border is bright tan R>160,G>130,B>95)
  const insideDeckMask = (x, y) => {
    // Clean geometric stadium / skateboard outline matching s2dFi01b.bmp
    const cx = 31.5, rx = 29.0;
    if (y < 32) {
      const dx = (x - cx) / rx, dy = (y - 32) / 30.5;
      return dx * dx + dy * dy <= 1.0;
    }
    if (y > 223) {
      const dx = (x - cx) / rx, dy = (y - 223) / 30.5;
      return dx * dx + dy * dy <= 1.0;
    }
    return x >= 2 && x <= 61;
  };

  // Load real Crash 3 3D models from 04_models_3d_objects for authentic deck artwork!
  const manifest = JSON.parse(fs.readFileSync(path.join(OBJ_3D_ROOT, 'tgeo_models_manifest.json'), 'utf8'));
  const loadCrash3Obj = ename => {
    const e = manifest.find(x => x.ename === ename);
    if (!e) throw new Error(`Modelo Crash 3 nao encontrado: ${ename}`);
    return parseObjFile(path.join(OBJ_3D_ROOT, e.obj));
  };

  const headObj = parseObjFile(path.join(SKATER_READY, '02_thps2_rigid_16_body_parts', 'local_pivot_parts', 'head.obj'));
  const objCry  = loadCrash3Obj('Cry1G');
  const objRel  = loadCrash3Obj('Rel1G');
  const objGem  = loadCrash3Obj('Ge10G');
  const objGem2 = loadCrash3Obj('Ge30G');
  const objAku  = loadCrash3Obj('WD10G');
  const objUka  = loadCrash3Obj('Uk17G');
  const objTnt  = loadCrash3Obj('BT10G');
  const objChk  = loadCrash3Obj('BC10G');

  // Render crisp art pieces from the REAL Crash 3 3D models (FRONT-FACING yaw + Math.PI!)
  const artWumpa = renderWumpaSprite(54);
  const artAku   = renderObjToRgba(objAku, 56, 62, { yaw: Math.PI + 0.20, pitch: 0.04, zoom: 0.90 });
  const artCry   = renderObjToRgba(objCry, 54, 72, {
    yaw: 0.4, pitch: 0.1, zoom: 0.85,
    tintFn: (r, g, b, l) => [clamp(180 + r * 0.45 * l, 110, 255), clamp(30 + g * 0.35 * l, 20, 175), clamp(220 + b * 0.3 * l, 160, 255)],
  });
  const artRel   = renderObjToRgba(objRel, 56, 68, {
    yaw: 0.22, pitch: 0.08, zoom: 0.86,
    tintFn: (r, g, b, l) => {
      const m = (r + g + b) / (3 * 255);
      return [clamp(210 * l + m * 55, 110, 255), clamp(165 * l + m * 45, 75, 235), clamp(28 * l + m * 30, 14, 95)];
    },
  });
  const artTnt   = renderObjToRgba(objTnt, 52, 52, { yaw: 0.6, pitch: 0.35, zoom: 0.80 });
  const artChk   = renderObjToRgba(objChk, 52, 52, { yaw: -0.55, pitch: 0.35, zoom: 0.80 });
  const artGem1  = renderObjToRgba(objGem, 54, 54, {
    yaw: 0.4, pitch: 0.28, zoom: 0.84,
    tintFn: (r, g, b, l) => [clamp(60 + r * 0.5 * l, 40, 230), clamp(205 + g * 0.35 * l, 150, 255), clamp(130 + b * 0.45 * l, 90, 255)],
  });
  const artGem2  = renderObjToRgba(objGem2, 54, 48, {
    yaw: 0.3, pitch: 0.32, zoom: 0.86,
    tintFn: (r, g, b, l) => [clamp(220 + r * 0.25 * l, 150, 255), clamp(40 + g * 0.3 * l, 30, 140), clamp(80 + b * 0.4 * l, 50, 190)],
  });
  const artUka   = renderObjToRgba(objUka, 56, 62, { yaw: Math.PI - 0.20, pitch: 0.06, zoom: 0.90 });
  const artCrash = renderObjToRgba(headObj, 58, 64, { yaw: Math.PI + 0.24, pitch: 0.06, zoom: 0.90 });

  // Crisp full A-Z bold 4x5 arcade bitmap font with black shadow (unmirrored!)
  const FONT45 = {
    A:['0110','1001','1111','1001','1001'], B:['1110','1001','1110','1001','1110'],
    C:['0111','1000','1000','1000','0111'], D:['1110','1001','1001','1001','1110'],
    E:['1111','1000','1110','1000','1111'], F:['1111','1000','1110','1000','1000'],
    G:['0111','1000','1011','1001','0111'], H:['1001','1001','1111','1001','1001'],
    I:['1110','0100','0100','0100','1110'], J:['0011','0001','0001','1001','0110'],
    K:['1001','1010','1100','1010','1001'], L:['1000','1000','1000','1000','1111'],
    M:['1001','1111','1111','1001','1001'], N:['1001','1101','1011','1001','1001'],
    O:['0110','1001','1001','1001','0110'], P:['1110','1001','1110','1000','1000'],
    Q:['0110','1001','1001','1010','0101'], R:['1110','1001','1110','1010','1001'],
    S:['0111','1000','0110','0001','1110'], T:['1111','0110','0110','0110','0110'],
    U:['1001','1001','1001','1001','0110'], V:['1001','1001','1001','0110','0110'],
    W:['1001','1001','1111','1111','1001'], X:['1001','0110','0110','0110','1001'],
    Y:['1001','1001','0110','0110','0110'], Z:['1111','0010','0100','1000','1111'],
    ' ':['0000','0000','0000','0000','0000'],
  };
  function drawDeckLabel(buf, W, H, text, cy, col) {
    const sc = text.length >= 7 ? 1 : 2;
    const scY = 2;
    const gap = text.length >= 6 ? 1 : 2;
    const chW = 4 * sc;
    const totalW = text.length * chW + (text.length - 1) * gap;
    const x0 = Math.round((W - totalW) / 2);
    const putPx = (px, py, c) => {
      if (px < 0 || px >= W || py < 0 || py >= H) return;
      const o = (py * W + px) * 4;
      buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = 255;
    };
    for (let pass = 0; pass < 2; pass++) {
      const c = pass === 0 ? [12, 10, 14] : col;
      const ox = pass === 0 ? 1 : 0, oy = pass === 0 ? 1 : 0;
      for (let i = 0; i < text.length; i++) {
        const g = FONT45[text[i].toUpperCase()] || FONT45[' '];
        for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 4; gx++) {
          if (g[gy][gx] !== '1') continue;
          for (let sy = 0; sy < scY; sy++) for (let sx = 0; sx < sc; sx++) {
            const px = x0 + i * (chW + gap) + gx * sc + sx;
            const py = cy + gy * scY + sy;
            if (pass === 0) {
              putPx(px - 1, py, c); putPx(px + 1, py, c);
              putPx(px, py - 1, c); putPx(px, py + 1, c);
              putPx(px + ox, py + oy, c);
            } else {
              putPx(px, py, c);
            }
          }
        }
      }
    }
  }

  const DECK_SPECS = [
    {
      code: '01', name: 'Wumpa Blast', titleTop: 'WUMPA', titleBot: 'BLAST',
      bg: (x, y) => {
        const rad = Math.hypot((x - 32) / 28, (y - 128) / 110);
        const ang = Math.atan2(y - 128, x - 32);
        const ray = Math.sin(ang * 10) > 0 ? 1 : 0;
        return ray ? [245, clamp(Math.round(135 - rad * 45), 60, 180), 16] : [185, 42, 18];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artWumpa, 54, 54, 5, 58);
        compositeAlpha(buf, 64, 256, artWumpa, 54, 54, 5, 144);
      },
    },
    {
      code: '02', name: 'Aku Aku Spirit', titleTop: 'AKU', titleBot: 'AKU',
      bg: (x, y) => {
        const wave = Math.sin(y * 0.14 + Math.abs(x - 32) * 0.18) > 0.25;
        return wave ? [22, 138, 62] : [14, 72, 38];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artAku, 56, 60, 4, 96);
      },
    },
    {
      code: '03', name: 'Power Crystal', titleTop: 'POWER', titleBot: 'CRYSTAL',
      bg: (x, y) => {
        const d = Math.hypot((x - 32) * 1.3, (y - 128) * 0.45);
        const ring = Math.sin(d * 0.25) * 0.5 + 0.5;
        return [clamp(Math.round(45 + ring * 95), 25, 155), clamp(Math.round(12 + ring * 25), 10, 50), clamp(Math.round(110 + ring * 125), 80, 245)];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artCry, 54, 72, 5, 92);
      },
    },
    {
      code: '04', name: 'Time Relic', titleTop: 'TIME', titleBot: 'RELIC',
      bg: (x, y) => {
        const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) & 1) === 0;
        const glow = Math.max(0, 1 - Math.abs(y - 128) / 110);
        return checker
          ? [clamp(Math.round(24 + glow * 45), 18, 90), clamp(Math.round(52 + glow * 75), 35, 145), clamp(Math.round(145 + glow * 85), 110, 240)]
          : [clamp(Math.round(14 + glow * 25), 10, 55), clamp(Math.round(32 + glow * 48), 22, 95), clamp(Math.round(98 + glow * 65), 75, 185)];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artRel, 56, 68, 4, 94);
      },
    },
    {
      code: '05', name: 'TNT & Nitro', titleTop: 'TNT', titleBot: 'NITRO',
      bg: (x, y) => {
        const diag = ((x + y) % 24) < 12;
        if (y < 128) return diag ? [195, 28, 20] : [95, 14, 12];
        return diag ? [38, 195, 42] : [18, 92, 22];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artTnt, 52, 52, 6, 56);
        compositeAlpha(buf, 64, 256, artChk, 52, 52, 6, 148);
      },
    },
    {
      code: '06', name: 'Gem Collector', titleTop: 'WARP', titleBot: 'GEMS',
      bg: (x, y) => {
        const t = y / 255;
        return [clamp(Math.round(25 + Math.sin(t * 9) * 30), 15, 70), clamp(Math.round(85 + Math.cos(t * 7) * 55), 35, 165), clamp(Math.round(165 + Math.sin(x * 0.15) * 45), 110, 235)];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artGem1, 54, 54, 5, 62);
        compositeAlpha(buf, 64, 256, artGem2, 54, 48, 5, 144);
      },
    },
    {
      code: '07', name: 'Uka Uka Fury', titleTop: 'UKA', titleBot: 'UKA',
      bg: (x, y) => {
        const flame = Math.sin(x * 0.22 + y * 0.09) * 0.5 + 0.5;
        return [clamp(Math.round(115 + flame * 125), 80, 245), clamp(Math.round(18 + flame * 55), 12, 95), clamp(Math.round(14 + flame * 18), 10, 42)];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artUka, 56, 60, 4, 96);
      },
    },
    {
      code: '08', name: 'Crash Warped 98', titleTop: 'CRASH', titleBot: 'WARPED',
      bg: (x, y) => {
        const ang = Math.atan2(y - 128, x - 32);
        const rad = Math.hypot(x - 32, (y - 128) * 0.5);
        const swirl = Math.sin(ang * 5 + rad * 0.14) * 0.5 + 0.5;
        return [clamp(Math.round(25 + swirl * 215), 20, 245), clamp(Math.round(45 + (1 - swirl) * 145), 30, 200), clamp(Math.round(195 - swirl * 135), 40, 235)];
      },
      draw: buf => {
        compositeAlpha(buf, 64, 256, artCrash, 58, 62, 3, 94);
        compositeAlpha(buf, 64, 256, artCry, 54, 72, 5, 166);
      },
    },
  ];

  // Visual preview contact sheet of all 8 Crash 3 decks (64*8 = 512 x 256)
  const sheet = Buffer.alloc(512 * 256 * 4, 24);
  for (let i = 0; i < 512 * 256; i++) sheet[i * 4 + 3] = 255;

  const builtDecks = [];
  DECK_SPECS.forEach((spec, idx) => {
    const rgba64 = Buffer.from(baseS2d.rgba); // keeps exact authentic maple wood edge!
    for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
      if (!insideDeckMask(x, y)) continue;
      const [r, g, b] = spec.bg(x, y);
      // Subtle 3D deck concave edge shading
      const edge = 1.0 - 0.28 * Math.pow(Math.abs(x - 31.5) / 30, 2.2);
      const o = (y * 64 + x) * 4;
      rgba64[o]     = clamp(Math.round(r * edge), 12, 255);
      rgba64[o + 1] = clamp(Math.round(g * edge), 12, 255);
      rgba64[o + 2] = clamp(Math.round(b * edge), 12, 255);
      rgba64[o + 3] = 255;
    }
    // Crisp dark border line + Crash 3 3D art + bold arcade title
    spec.draw(rgba64);
    drawDeckLabel(rgba64, 64, 256, spec.titleTop, 26, [255, 240, 64]);
    drawDeckLabel(rgba64, 64, 256, spec.titleBot, 218, [255, 240, 64]);
    // Keep 4 subtle screw bolts at nose & tail like authentic s2d*.bmp
    for (const [bx, by] of [[24, 46], [39, 46], [24, 66], [39, 66], [24, 188], [39, 188], [24, 208], [39, 208]]) {
      const o = (by * 64 + bx) * 4;
      rgba64[o] = 55; rgba64[o + 1] = 55; rgba64[o + 2] = 60;
    }

    const s2dName = `s2dCR${spec.code}c.bmp`;
    const s2gName = `s2gCR${spec.code}c.bmp`;
    const resS2d = write8bppBmpFromTemplate(tmplS2d, rgba64, 64, 256);

    // Build matching 32x64 3D skateboard bottom texture (180 deg rotated + metallic truck baseplates!)
    const rgba32 = Buffer.from(baseS2g.rgba);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
      // Sample 180-deg rotated from rgba64 (matches s2gFi01b.bmp exact orientation!)
      const sx = (31 - x) * 2 + 0.5;
      const sy = (63 - y) * 4 + 1.5;
      const dx = (x - 15.5) / 14.5;
      const inBoard = (y >= 4 && y <= 59) ? (Math.abs(dx) <= 0.96) : (dx * dx + Math.pow((y < 4 ? (4 - y) : (y - 59)) / 4.5, 2) <= 1.0);
      if (!inBoard) continue;
      // Preserve metallic silver truck mounting plates at y=8..15 & y=48..55, x=11..20!
      const isTruckPlate = (x >= 11 && x <= 20) && ((y >= 8 && y <= 15) || (y >= 48 && y <= 55));
      if (isTruckPlate) continue;
      const px = psxLib.sampleBilinear(rgba64, 64, 256, sx, sy);
      const o = (y * 32 + x) * 4;
      rgba32[o] = px[0]; rgba32[o + 1] = px[1]; rgba32[o + 2] = px[2]; rgba32[o + 3] = 255;
    }
    const resS2g = write8bppBmpFromTemplate(tmplS2g, rgba32, 32, 64);

    fs.writeFileSync(path.join(OUT_DIR, s2dName), resS2d.bmp);
    fs.writeFileSync(path.join(OUT_DIR, s2gName), resS2g.bmp);
    builtDecks.push({ s2dName, s2gName, name: spec.name });

    // Paste into contact sheet
    for (let y = 0; y < 256; y++) {
      resS2d.previewRgba.copy(sheet, (y * 512 + idx * 64) * 4, y * 64 * 4, (y + 1) * 64 * 4);
    }
  });

  psxLib.writePng(path.join(OUT_DIR, 'preview_crash_8decks.png'), 512, 256, sheet);
  console.log(`  [Decks] 8 Crash 3 Skate Shop decks (s2dCR01c..08c.bmp + s2gCR01c..08c.bmp) gerados!`);
  return builtDecks;
}

// ============================================================================
// Build Crash B. PlaySel Portrait (s2face20.bmp — exact 4,088 B 62x47 8bpp!)
// Rendered directly from UNMODIFIED Cr10V[0] head with exact PS1 POLY_G3/GT3
// (RGBs + Cr10T) shading — 100% identical to crash_personagem.webm!
// ============================================================================
function buildCrashPortrait(rig, cr10tTexA) {
  const tmplFace = psxLib.getOrigWadSlice('s2face1.bmp'); // 4,088 B metallic bezel template!
  let magIdx = 0;
  for (let i = 0; i < 256; i++) {
    if (tmplFace[54 + i * 4 + 2] === 255 && tmplFace[54 + i * 4 + 1] === 0 && tmplFace[54 + i * 4 + 0] === 255) {
      magIdx = i; break;
    }
  }

  // Software PS1 POLY_G3 + POLY_GT3 rasterizer for Crash's authentic Cr10V[0] head at 4x supersample!
  const hiW = 184, hiH = 144;
  const hiRgba = Buffer.alloc(hiW * hiH * 4);
  for (let y = 0; y < hiH; y++) for (let x = 0; x < hiW; x++) {
    const dx = (x - hiW * 0.5) / (hiW * 0.55), dy = (y - hiH * 0.52) / (hiH * 0.55);
    const r = Math.hypot(dx, dy);
    const swirl = Math.sin(Math.atan2(dy, dx) * 8 + r * 5) * 0.5 + 0.5;
    const o = (y * hiW + x) * 4;
    hiRgba[o]     = clamp(Math.round(18 + swirl * 42 + (1 - r) * 40), 14, 130);
    hiRgba[o + 1] = clamp(Math.round(58 + swirl * 62 + (1 - r) * 55), 32, 185);
    hiRgba[o + 2] = clamp(Math.round(155 + (1 - r) * 85), 90, 250);
    hiRgba[o + 3] = 255;
  }

  const headPart = rig.parts[15];
  const hVerts = headPart.localMasterIds.map(mvi => rig.rawPos[mvi]);
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const v of hVerts) {
    if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
  }
  const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5 - 6, cz = (minZ + maxZ) * 0.5;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  const sc = (Math.min(hiW, hiH) * 1.06) / span;
  const ox = hiW * 0.5, oy = hiH * 0.5 + 8;
  const yaw = Math.PI + 0.22, pitch = 0.05;
  const cY = Math.cos(yaw), sY = Math.sin(yaw), cP = Math.cos(pitch), sP = Math.sin(pitch);
  const zbuf = new Float32Array(hiW * hiH).fill(1e9);

  const proj = lvi => {
    const v = hVerts[lvi];
    const dx = v[0] - cx, dy = v[1] - cy, dz = v[2] - cz;
    const rx = dx * cY + dz * sY, rz0 = -dx * sY + dz * cY;
    const ry = dy * cP - rz0 * sP, rz = dy * sP + rz0 * cP;
    return { sx: ox + rx * sc, sy: oy - ry * sc, sz: rz };
  };

  for (const f of headPart.faces) {
    const p0 = proj(f.a.v), p1 = proj(f.b.v), p2 = proj(f.c.v);
    const minPx = Math.max(0, Math.floor(Math.min(p0.sx, p1.sx, p2.sx)));
    const maxPx = Math.min(hiW - 1, Math.ceil(Math.max(p0.sx, p1.sx, p2.sx)));
    const minPy = Math.max(0, Math.floor(Math.min(p0.sy, p1.sy, p2.sy)));
    const maxPy = Math.min(hiH - 1, Math.ceil(Math.max(p0.sy, p1.sy, p2.sy)));
    const area = (p1.sx - p0.sx) * (p2.sy - p0.sy) - (p2.sx - p0.sx) * (p1.sy - p0.sy);
    if (Math.abs(area) < 0.01) continue;

    const c0 = f.tri.psx_rgb_corners[0], c1 = f.tri.psx_rgb_corners[1], c2 = f.tri.psx_rgb_corners[2];
    const uvs = f.raw.textured ? f.tri.raw_uv.map(u => mapCr10tUv(f.raw, u)) : null;

    for (let y = minPy; y <= maxPy; y++) for (let x = minPx; x <= maxPx; x++) {
      const w0 = ((p1.sx - x) * (p2.sy - y) - (p2.sx - x) * (p1.sy - y)) / area;
      const w1 = ((p2.sx - x) * (p0.sy - y) - (p0.sx - x) * (p2.sy - y)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
      const z = w0 * p0.sz + w1 * p1.sz + w2 * p2.sz;
      const zi = y * hiW + x;
      if (z < zbuf[zi]) {
        let r = w0 * c0[0] + w1 * c1[0] + w2 * c2[0];
        let g = w0 * c0[1] + w1 * c1[1] + w2 * c2[1];
        let b = w0 * c0[2] + w1 * c1[2] + w2 * c2[2];
        if (uvs) {
          const u = clamp(Math.round(w0 * uvs[0][0] + w1 * uvs[1][0] + w2 * uvs[2][0]), 0, cr10tTexA.w - 1);
          const vv = clamp(Math.round(w0 * uvs[0][1] + w1 * uvs[1][1] + w2 * uvs[2][1]), 0, cr10tTexA.h - 1);
          const to = (vv * cr10tTexA.w + u) * 4;
          if (cr10tTexA.rgba[to + 3] === 0) continue; // exact 0x0000 eyebrow cutout!
          r = cr10tTexA.rgba[to]     * (r / 128);
          g = cr10tTexA.rgba[to + 1] * (g / 128);
          b = cr10tTexA.rgba[to + 2] * (b / 128);
        }
        zbuf[zi] = z;
        const o = zi * 4;
        hiRgba[o]     = clamp(Math.round(r), 0, 255);
        hiRgba[o + 1] = clamp(Math.round(g), 0, 255);
        hiRgba[o + 2] = clamp(Math.round(b), 0, 255);
        hiRgba[o + 3] = 255;
      }
    }
  }

  const inner = Buffer.alloc(46 * 36 * 4);
  for (let y = 0; y < 36; y++) for (let x = 0; x < 46; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
      const o = ((y * 4 + dy) * hiW + (x * 4 + dx)) * 4;
      r += hiRgba[o]; g += hiRgba[o + 1]; b += hiRgba[o + 2];
    }
    const d = (y * 46 + x) * 4;
    inner[d] = Math.round(r / 16); inner[d + 1] = Math.round(g / 16); inner[d + 2] = Math.round(b / 16); inner[d + 3] = 255;
  }

  const { outBmp, previewRgba } = psxLib.buildPortraitBmpFromInner46x36(tmplFace, inner, magIdx);
  if (outBmp.length !== 4088) throw new Error(`s2face20.bmp tamanho invalido: ${outBmp.length}`);
  fs.writeFileSync(path.join(OUT_DIR, 's2face20.bmp'), outBmp);
  psxLib.writePng(path.join(OUT_DIR, 'preview_crash_portrait.png'), 62, 47, previewRgba);
  console.log(`  [Portrait] s2face20.bmp (${outBmp.length} B, magIdx=${magIdx}) gerado do Cr10V[0] autentico!`);
  return outBmp;
}

// ============================================================================
// Main Builder
// ============================================================================
function buildAllCrashSkaterAssets() {
  console.log('=== [mod_skater_crash] Compilando Crash Bandicoot v3 — 100% Fiel a crash_personagem.webm ("Crash B.", Slot 20) ===');
  const burnqBuf = psxLib.getOrigWadSlice('burnq2.psx');
  const burnqPsh = psxLib.getOrigWadSlice('burnq2.psh');
  const burnqMeta = extractBurnqBoardAndMeta(burnqBuf);

  // 1. Build 100% UNMODIFIED Cr10V[0] uniform 1:1:1 Crash rig + exact FK topology!
  const rig = buildAuthenticCrashRig();

  // 2. Build 100% LOSSLESS native-resolution 128x64 Cr10T textures + POLY_G3/POLY_GT3 .PSX models!
  const cr10tA = buildLosslessCr10tTexture(false);
  const crashPsxA = compileCrashSkaterPsx(rig, burnqMeta, cr10tA, false);

  const cr10tB = buildLosslessCr10tTexture(true);
  const crashPsxB = compileCrashSkaterPsx(rig, burnqMeta, cr10tB, true);

  // Enforce playsel.bin CSkaterCache hardcoded 0x10800 (67,584 B) safety ceiling!
  if (crashPsxA.length > 67584 || crashPsxB.length > 67584) {
    throw new Error(`CRASH PSX excede 67584 B (Style A=${crashPsxA.length}, Style B=${crashPsxB.length})!`);
  }

  // Save texture debug sheets for QA verification
  psxLib.writePng(path.join(OUT_DIR, 'preview_crash_cr10t_A.png'), cr10tA.w, cr10tA.h, cr10tA.rgba);
  psxLib.writePng(path.join(OUT_DIR, 'preview_crash_cr10t_B.png'), cr10tB.w, cr10tB.h, cr10tB.rgba);

  // Write .PSX + .PSH files (Hi-LOD & Lo-LOD for both Style A & Style B)
  // CRITICAL PS1 ENGINE INVARIANT: PSH_Parse (SLUS 0x80068BB4) searches for "<prefix>part_"
  // (e.g. "crashpart_", "crash_lpart_", "crashbpart_", "crashb_lpart_"). Using "burnq2part_"
  // causes PSH_Parse to return 0 bones (collapsing PlaySel to bone 0 & making Skater_FindDeckTex
  // overwrite Crash's texture CTex[0] with s2gCR01c.bmp!).
  fs.writeFileSync(path.join(OUT_DIR, 'crash.psx'), crashPsxA);
  fs.writeFileSync(path.join(OUT_DIR, 'crash_L.psx'), crashPsxA);
  fs.writeFileSync(path.join(OUT_DIR, 'crashb.psx'), crashPsxB);
  fs.writeFileSync(path.join(OUT_DIR, 'crashb_L.psx'), crashPsxB);
  const burnqPshStr = burnqPsh.toString('ascii');
  for (const [pshName, pfx] of [
    ['crash.psh',    'CRASH'],
    ['crash_L.psh',  'CRASH_L'],
    ['crashb.psh',   'CRASHB'],
    ['crashb_L.psh', 'CRASHB_L'],
  ]) {
    const fixedPsh = burnqPshStr
      .replace(/_BURNQ2_PSH/g, `_${pfx}_PSH`)
      .replace(/BURNQ2PART_/g, `${pfx}PART_`);
    const matchCnt = (fixedPsh.match(new RegExp(`${pfx}PART_`, 'g')) || []).length;
    if (matchCnt !== 19) throw new Error(`${pshName} gerou ${matchCnt}/19 entradas ${pfx}PART_!`);
    fs.writeFileSync(path.join(OUT_DIR, pshName), fixedPsh, 'ascii');
  }
  console.log(`  [Models] crash.psx (${crashPsxA.length} B, ${Math.ceil(crashPsxA.length/2048)} set.), crashb.psx (${crashPsxB.length} B, ${Math.ceil(crashPsxB.length/2048)} set.) + 4 .PSH CRASH*/CRASHB* OK!`);

  // Render REAL PS1 GTE multi-angle previews (Front, 3/4, Side Profile, Back, Close-up Head!)
  const allMeshes = Array.from({ length: 19 }, (_, i) => i);
  const views = [{ yaw: 0 }, { yaw: 35 }, { yaw: 90 }, { yaw: 180 }, { yaw: -35 }];
  psxLib.renderPs1SkaterPreview(crashPsxA, allMeshes, views, 220, 280, 0.062, -160, path.join(OUT_DIR, 'preview_crash_styleA.png'));
  psxLib.renderPs1SkaterPreview(crashPsxB, allMeshes, views, 220, 280, 0.062, -160, path.join(OUT_DIR, 'preview_crash_styleB.png'));
  psxLib.renderPs1SkaterPreview(crashPsxA, [15], [{ yaw: 0 }, { yaw: 30 }, { yaw: 90 }, { yaw: 180 }], 180, 180, 0.088, 120, path.join(OUT_DIR, 'preview_crash_head_closeup.png'));

  // 3. Portrait (rendered from exact unmodified Cr10V[0] head!)
  buildCrashPortrait(rig, cr10tA);

  // 4. 8 Custom Crash 3 Skate Shop Decks (s2d + s2g)
  const decks = build8CrashDecks();

  console.log('=== [mod_skater_crash] Concluido com sucesso! ===');
  return { crashPsxA, crashPsxB, decks };
}

if (require.main === module) {
  buildAllCrashSkaterAssets();
}

module.exports = { buildAllCrashSkaterAssets, parseObjFile, renderObjToRgba, renderWumpaSprite };
