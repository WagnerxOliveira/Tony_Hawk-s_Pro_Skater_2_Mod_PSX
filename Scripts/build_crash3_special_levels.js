#!/usr/bin/env node
'use strict';

/**
 * THPS2 PS1 (SLUS-01066) — 10 Crash Bandicoot 3 Special Worlds Master Compiler (IDs 20..29)
 *
 * Parity 1:1 with THPS2's 10 Normal Levels (IDs 0..9):
 *   20: Tomb Time         (Egito — base skhan + Pyramid Tomb Kingdom v2 + 4 Walking NPCs + Evil Villains)
 *   21: Flaming Passion   (Arabia — base sksl2 + Arabian Rooftop Kingdom v2 + 4 Walking NPCs + Evil Villains)
 *   22: Toad Village      (Medieval — base skmar + Md*bT reskin + 4 Walking NPCs + Evil Villains)
 *   23: Bone Yard         (Pre-Historia — base skven + Pr*cT reskin + 4 Walking NPCs + Evil Villains)
 *   24: Orient Express    (Muralha China — base skph + Ch*aT reskin + 4 Walking NPCs + Evil Villains)
 *   25: Future Frenzy     (Futuro — base skny + Ft*rT reskin + 4 Walking NPCs + Evil Villains)
 *   26: Under Pressure    (Atlantida — base skss + At*eT reskin + 4 Walking NPCs + Evil Villains)
 *   27: Hog Ride 51       (Estrada & Area 51 — base skb1 + Bespoke Area 51 Desert Skatepark + 4 Walking NPCs + Evil Villains)
 *   28: Colosseum Chaos   (Coliseu dos Chefes: Tiny Tiger, Dingodile, N. Tropy, Lion — base skbul)
 *   29: Cortex Warp Finale(Time Twister & Fortaleza Cortex: Cortex, N. Gin, Uka Uka, Lab Asst — base skhvn)
 */

const fs = require('fs');
const path = require('path');
const kit = require('./lib/crash3_level_kit');

const { ROOT, clamp, lerp, nsHash } = kit;
const OUT_DIR = path.join(ROOT, 'build', 'crash3_specials');
const WALKERS_DIR = path.join(OUT_DIR, 'walkers');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(WALKERS_DIR, { recursive: true });

// ============================================================================
// SINGLE SOURCE OF TRUTH: 10 CRASH BANDICOOT 3 SPECIAL WORLDS (IDs 20..29)
// ============================================================================
const SPECIAL_WORLDS_CATALOG = [
  {
    id: 20, name: 'Tomb Time', shortName: 'Tomb Time', prefix: 'skegyp', trgPrefix: 'SkEgyp', base: 'skhan',
    builtBy: 'mod_egypt_level',
    musicTrack: 12, // Sn0iM (Tomb Time Egypt)
    rendBmp: 't1rend09.bmp', levlBmp: 't1levl09.bmp',
    primBufDelta: -24000, primBufDelta2P: -32000,
    keepL2: true, keepO2: true,
    env: { fogBgr: 0x006C9CC4, clearRgb: 0x00C49C6C, drawDist: { far: 15000, fogRange: 2048 } },
    skipFloorLIndices: [6, 12, 28, 55, 64, 68, 97, 101],
    g6Trick: '50-50',
    gapBase: 4300,
    gaps: [
      { id: 4300, name: 'Grind da Tumba Real',   pts: 2500, f0: 25 }, // orig 2702 HALFPIPE GRIND (Grind)
      { id: 4301, name: 'Salto da Esfinge',      pts: 3000, f0: 23 }, // orig 2701 HIGH FLYIN (Hangtime)
      { id: 4302, name: 'Voo do Farao',          pts: 3500, f0: 19 }, // orig 2709 (Air)
      { id: 4303, name: 'Transferencia Anubis',  pts: 5000, f0: 19 }, // orig 2710 (Air)
    ],
    walkers: [
      { model: 'c_cr20a', obj: 'Mu1iG', label: 'Mumia Egipcia',      height: 2350 },
      { model: 'c_cr20b', obj: 'CroiG', label: 'Crocodilo do Nilo',  height: 1950 },
      { model: 'c_cr20c', obj: 'CbriG', label: 'Naja do Farao',      height: 2150 },
      { model: 'c_cr20d', obj: 'SwAiG', label: 'Guarda do Farao',    height: 2450 },
    ],
    g4Villain: { obj: 'Mu1iG', hashName: 'cr20_g4_mummy',  label: 'Derrube 5 Mumias do Farao', short: '5 Mumias' },
    g5Villain: { obj: 'Sc1mG', hashName: 'cr20_g5_cobra',  label: 'Capture 5 Escaravelhos',    short: '5 Escarav.' },
    secretGem: { preset: 'gold', hashName: 'cr20_sec_relic', label: 'Reliquia Dourada do Egito', short: 'Reliquia' },
    scores: [25000, 75000, 150000],
    ambient: { r: 78, g: 58, b: 38 },
    theme2P: {
      tpagPrefixes: ['Eg1iT', 'Eg2iT', 'Eg3iT', 'Eg4iT'],
      skyLIndices: [],
      skyStops: [[0.0, [36, 48, 128]], [0.45, [196, 114, 52]], [1.0, [248, 206, 112]]],
      floorGrade: { tint: [1.15, 0.98, 0.72], sat: 1.18, targetTint: [198, 156, 94], blend: 0.34 },
      rampGrade:  { tint: [1.18, 0.96, 0.68], sat: 1.20, targetTint: [214, 168, 92], blend: 0.34 },
      wallGrade:  { tint: [1.14, 0.94, 0.70], sat: 1.16, targetTint: [182, 134, 82], blend: 0.34 },
    },
  },
  {
    id: 21, name: 'Flaming Passion', shortName: 'Arabia', prefix: 'skflm', trgPrefix: 'SkFlm', base: 'sksl2',
    builtBy: 'mod_flaming_passion_level',
    musicTrack: 15, // Sn0mM (Flaming Passion Arabia)
    rendBmp: 't1rend10.bmp', levlBmp: 't1levl10.bmp',
    primBufDelta: -48000, primBufDelta2P: -28000, // 48.1 KB/f 1P (sfx=1, Heap1>=18K + MIPS PrimGuard) & 67.7 KB/f 2P!
    keepL2: false, keepO2: true,
    env: { fogBgr: 0x0034160E, clearRgb: 0x000E1634, drawDist: { far: 6000, fogRange: 1024 } },
    skipFloorLIndices: [3, 13, 39, 51, 76, 125, 126, 127, 135, 136, 137, 138, 139],
    tpagPrefixes: ['Ar1mT', 'Ar2mT', 'Ar3mT', 'Ar4mT'],
    g6Trick: 'Kickflip',
    gapBase: 4400,
    gaps: [
      { id: 4400, name: 'Salto do Tapete Magico', pts: 2500, f0: 19 }, // orig 3304 TC'S ROOF GAP (Air!)
      { id: 4401, name: 'Grind da Torre Arabe',   pts: 3000, f0: 25 }, // orig 3400 ROLL CALL RAIL (Grind!)
      { id: 4402, name: 'Arco do Sultao',         pts: 3500, f0: 25 }, // orig 3409 ROLL CALL RAIL (Grind!)
      { id: 4403, name: 'Voo do Oasis Dourado',   pts: 5000, f0: 25 }, // orig 3412 ROLL CALL RAIL (Grind!)
    ],
    walkers: [
      { model: 'c_cr21a', obj: 'GuamG', label: 'Guarda Arabe',       height: 2450 },
      { model: 'c_cr21b', obj: 'VA1mG', label: 'Carregador de Vasos',height: 2400 },
      { model: 'c_cr21c', obj: 'ScomG', label: 'Escorpiao Arabe',    height: 1850 },
      { model: 'c_cr21d', obj: 'FL1mG', label: 'Genio da Lampada',   height: 2450 },
    ],
    g4Villain: { obj: 'GuamG', hashName: 'cr21_g4_guard',  label: 'Derrube 5 Guardas Arabes',     short: '5 Guardas' },
    g5Villain: { obj: 'ScomG', hashName: 'cr21_g5_scorp',  label: 'Capture 5 Escorpioes',         short: '5 Escorpioes' },
    secretGem: { preset: 'sapphire', hashName: 'cr21_sec_gem', label: 'Reliquia Safira da Arabia', short: 'Reliquia' },
    scores: [35000, 95000, 180000],
    ambient: { r: 62, g: 52, b: 84 },
  },
  {
    id: 22, name: 'Toad Village', shortName: 'Toad Vill', prefix: 'sktod', trgPrefix: 'SkTod', base: 'skmar',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 8, // Sn0bM (Medieval Toad Village)
    rendBmp: 't1rend11.bmp', levlBmp: 't1levl11.bmp',
    primBufDelta: 6000, primBufDelta2P: -24000,
    keepL2: true, keepO2: false,
    g6Trick: 'Kickflip',
    gapBase: 4500,
    origGapIds: [3014, 3005, 3102, 3006],
    gaps: [
      { id: 4500, name: 'Salto da Ponte Medieval', pts: 2000, f0: 19 }, // orig 3014 (Air)
      { id: 4501, name: 'Voo do Caldeirao',        pts: 2500, f0: 19 }, // orig 3005 (Air)
      { id: 4502, name: 'Grind da Muralha Real',   pts: 3000, f0: 25 }, // orig 3102 (Grind)
      { id: 4503, name: 'Voo do Castelo do Sapo',  pts: 4500, f0: 19 }, // orig 3006 (Air)
    ],
    walkers: [
      { model: 'c_cr22a', obj: 'GiabG', label: 'Gigante Medieval',   height: 2850 },
      { model: 'c_cr22b', obj: 'FrobG', label: 'Sapo da Vila',       height: 1850 },
      { model: 'c_cr22c', obj: 'Kn10G', label: 'Cavaleiro Negro',    height: 2450 },
      { model: 'c_cr22d', obj: 'Goa0G', label: 'Cabra da Vila',      height: 1950 },
    ],
    g4Villain: { obj: 'Kn10G', hashName: 'cr22_g4_knight', label: 'Derrube 5 Cavaleiros Negros', short: '5 Cavaleiros' },
    g5Villain: { obj: 'Fr2bG', hashName: 'cr22_g5_frog',   label: 'Capture 5 Sapos Principes',   short: '5 Sapos' },
    secretGem: { preset: 'emerald', hashName: 'cr22_sec_gem', label: 'Gema Esmeralda Medieval',  short: 'Gema Esmeralda' },
    scores: [30000, 80000, 160000],
    ambient: { r: 64, g: 76, b: 58 },
    previewCams: {
      rend: { pos: [4100, -1050, -350],  look: [-1800, -100, 3800], fov: 80 },
      levl: { pos: [-5400, -950, 7400],  look: [1800, -150, 2200],  fov: 82 },
    },
    theme: {
      worldId: 22,
      tpagPrefixes: ['Md1bT', 'Md2bT', 'Md4bT', 'Md5bT'],
      skyLIndices: [63, 64, 65, 66, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147],
      skyStops: [[0.0, [32, 102, 198]], [0.42, [76, 158, 232]], [0.78, [142, 202, 240]], [1.0, [140, 200, 240]]],
      skyOpts: { sunGlow: { u: 0.72, v: 0.35, falloff: 14, rgb: [85, 78, 32] }, horizonSil: [52, 92, 54] },
      floorGrade: { tint: [0.92, 1.06, 0.86], sat: 1.15, targetTint: [110, 152, 92], blend: 0.28 },
      rampGrade:  { tint: [1.05, 1.00, 0.88], sat: 1.12, targetTint: [164, 148, 118], blend: 0.25 },
      wallGrade:  { tint: [1.04, 0.96, 0.88], sat: 1.12, targetTint: [148, 126, 104], blend: 0.30 },
      fogBgr: 0x00F0C88C, clearRgb: 0x008CC8F0, drawDist: { far: 6400, fogRange: 1024 },
    },
  },
  {
    id: 23, name: 'Bone Yard', shortName: 'Bone Yard', prefix: 'skbon', trgPrefix: 'SkBon', base: 'skven',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 9, // Sn0cM (Prehistoric Bone Yard)
    rendBmp: 't1rend12.bmp', levlBmp: 't1levl12.bmp',
    primBufDelta: -36000, primBufDelta2P: -32000,
    keepL2: true, keepO2: false,
    g6Trick: 'Kickflip',
    gapBase: 4600,
    origGapIds: [3601, 3615, 3614, 3703],
    gaps: [
      { id: 4600, name: 'Salto do T-Rex',          pts: 2500, f0: 19 }, // orig 3601 (Air)
      { id: 4601, name: 'Voo da Lava Jurassica',   pts: 3000, f0: 19 }, // orig 3615 (Air)
      { id: 4602, name: 'Voo do Pterodactilo',     pts: 3500, f0: 19 }, // orig 3614 (Air)
      { id: 4603, name: 'Grind da Cratera',        pts: 5000, f0: 25 }, // orig 3703 (Grind)
    ],
    walkers: [
      { model: 'c_cr23a', obj: 'Cd1cG', label: 'Crash no Bebe T-Rex',height: 2550 },
      { model: 'c_cr23b', obj: 'Dc1cG', label: 'Dino Bebe T-Rex',    height: 2050 },
      { model: 'c_cr23c', obj: 'Pt1cG', label: 'Pterodactilo',       height: 2150 },
      { model: 'c_cr23d', obj: 'TctcG', label: 'Triceratops',        height: 2350 },
    ],
    g4Villain: { obj: 'TctcG', hashName: 'cr23_g4_totem',  label: 'Derrube 5 Triceratops',       short: '5 Dinos' },
    g5Villain: { obj: 'Pt1cG', hashName: 'cr23_g5_ptero',  label: 'Capture 5 Pterodactilos',     short: '5 Pteros' },
    secretGem: { preset: 'ruby', hashName: 'cr23_sec_gem', label: 'Gema Rubi Pre-Historica',     short: 'Gema Rubi' },
    scores: [40000, 100000, 200000],
    ambient: { r: 84, g: 56, b: 36 },
    previewCams: {
      rend: { pos: [31500, -1200, 7400], look: [27500, -150, 400],   fov: 80 },
      levl: { pos: [19500, -1100, -4200],look: [31000, -120, 1800],  fov: 82 },
    },
    theme: {
      worldId: 23,
      tpagPrefixes: ['Pr1cT', 'Pr2cT', 'Pr3cT', 'Pr4cT', 'Pr5cT'],
      skyLIndices: [98, 99, 100, 101],
      skyStops: [[0.0, [58, 22, 34]], [0.38, [148, 52, 28]], [0.76, [218, 108, 38]], [1.0, [184, 88, 38]]],
      skyOpts: { sunGlow: { u: 0.35, v: 0.55, falloff: 10, rgb: [110, 62, 18] }, horizonSil: [64, 28, 20] },
      floorGrade: { tint: [1.14, 0.90, 0.72], sat: 1.22, targetTint: [164, 108, 64], blend: 0.32 },
      rampGrade:  { tint: [1.22, 0.86, 0.62], sat: 1.28, targetTint: [204, 118, 52], blend: 0.32 },
      wallGrade:  { tint: [0.92, 1.02, 0.76], sat: 1.18, targetTint: [98, 128, 66],  blend: 0.28 },
      fogBgr: 0x002658B8, clearRgb: 0x00B85826, drawDist: { far: 6400, fogRange: 1024 },
    },
  },
  {
    id: 24, name: 'Orient Express', shortName: 'Orient Exp', prefix: 'skori', trgPrefix: 'SkOri', base: 'skph',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 7, // Sn0aM (Great Wall Orient Express)
    rendBmp: 't1rend13.bmp', levlBmp: 't1levl13.bmp',
    primBufDelta: -36000, primBufDelta2P: -34000,
    keepL2: true, keepO2: true,
    g6Trick: 'Kickflip',
    gapBase: 4700,
    origGapIds: [2504, 2512, 2515, 12507],
    gaps: [
      { id: 4700, name: 'Salto da Grande Muralha', pts: 2500, f0: 19 }, // orig 2504 (Air)
      { id: 4701, name: 'Telhado de Jade',         pts: 3000, f0: 19 }, // orig 2512 (Air)
      { id: 4702, name: 'Voo do Tigre Pura',       pts: 4000, f0: 19 }, // orig 2515 (Air)
      { id: 4703, name: 'Grind do Dragao Imperial',pts: 5500, f0: 25 }, // orig 12507 (Grind)
    ],
    walkers: [
      { model: 'c_cr24a', obj: 'Gu1aG', label: 'Guarda Imperial',    height: 2400 },
      { model: 'c_cr24b', obj: 'St1aG', label: 'Coco no Tigre Pura', height: 2450 },
      { model: 'c_cr24c', obj: 'StaaG', label: 'Construtor Muralha', height: 2400 },
      { model: 'c_cr24d', obj: 'Ti1aG', label: 'Tigre Pura',         height: 2150 },
    ],
    g4Villain: { obj: 'Gu1aG', hashName: 'cr24_g4_guard',  label: 'Derrube 5 Guardas da Muralha', short: '5 Guardas' },
    g5Villain: { obj: 'StuaG', hashName: 'cr24_g5_dragon', label: 'Capture 5 Dragoes Imperiais',  short: '5 Dragoes' },
    secretGem: { preset: 'jade', hashName: 'cr24_sec_gem', label: 'Gema Jade da Muralha',         short: 'Gema Jade' },
    scores: [45000, 115000, 220000],
    ambient: { r: 80, g: 58, b: 50 },
    previewCams: {
      rend: { pos: [7200, -1400, 8800],  look: [3800, -350, 1200],  fov: 80 },
      levl: { pos: [-3800, -1100, -6400],look: [4800, -300, 1200],  fov: 82 },
    },
    theme: {
      worldId: 24,
      tpagPrefixes: ['Ch1aT', 'Ch2aT', 'Ch3aT', 'Ch4aT', 'Ch5aT'],
      skyObjIndices: [5, 6, 7, 8], // skph_o.psx o[4] sky dome!
      skyStops: [[0.0, [32, 56, 108]], [0.40, [104, 82, 132]], [0.76, [216, 124, 96]], [1.0, [216, 128, 100]]],
      skyOpts: { sunGlow: { u: 0.65, v: 0.62, falloff: 12, rgb: [92, 54, 24] }, horizonSil: [58, 32, 34] },
      floorGrade: { tint: [1.08, 0.96, 0.86], sat: 1.15, targetTint: [164, 146, 124], blend: 0.28 },
      rampGrade:  { tint: [1.20, 0.82, 0.72], sat: 1.30, targetTint: [198, 66, 52],   blend: 0.34 },
      wallGrade:  { tint: [0.92, 1.08, 0.92], sat: 1.20, targetTint: [78, 152, 118],  blend: 0.28 },
      fogBgr: 0x006480D8, clearRgb: 0x00D88064, drawDist: { far: 6400, fogRange: 1024 },
    },
  },
  {
    id: 25, name: 'Future Frenzy', shortName: 'Future Fr', prefix: 'skfut', trgPrefix: 'SkFut', base: 'skny',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 17, // Sn0rM (Future Frenzy)
    rendBmp: 't1rend14.bmp', levlBmp: 't1levl14.bmp',
    primBufDelta: -38000, primBufDelta2P: -32000,
    keepL2: true, keepO2: true,
    g6Trick: '50-50',
    gapBase: 4800,
    origGapIds: [22400, 22420, 22423, 22418],
    gaps: [
      { id: 4800, name: 'Grind Neon Cibernetico',  pts: 3000, f0: 25 }, // orig 22400 (Grind)
      { id: 4801, name: 'Manual Hiperespacial',    pts: 3500, f0: 17 }, // orig 22420 (Ground/Manual)
      { id: 4802, name: 'Grind da Ponte Hover',    pts: 4500, f0: 25 }, // orig 22423 (Grind)
      { id: 4803, name: 'Voo da Torre Laser',      pts: 6000, f0: 19 }, // orig 22418 (Air)
    ],
    walkers: [
      { model: 'c_cr25a', obj: 'Me3rG', label: 'Robo Mecha Cyber',   height: 2550 },
      { model: 'c_cr25b', obj: 'Me1rG', label: 'Androide Patrulha',  height: 2400 },
      { model: 'c_cr25c', obj: 'Ju1rG', label: 'Torreta Hover Cyber',height: 2250 },
      { model: 'c_cr25d', obj: 'Uf1rG', label: 'Disco Alien Futur.', height: 2150 },
    ],
    g4Villain: { obj: 'Me3rG', hashName: 'cr25_g4_mech',   label: 'Derrube 5 Robos Ciberneticos', short: '5 Robos' },
    g5Villain: { obj: 'Me2rG', hashName: 'cr25_g5_drone',  label: 'Capture 5 Drones Laser',       short: '5 Drones' },
    secretGem: { preset: 'cyan', hashName: 'cr25_sec_gem', label: 'Cristal Ciano do Futuro',      short: 'Cristal Ciano' },
    scores: [50000, 125000, 250000],
    ambient: { r: 42, g: 64, b: 92 },
    previewCams: {
      rend: { pos: [-66000, -1400, 28500], look: [-59000, -250, 18500], fov: 80 },
      levl: { pos: [-59200, -1450, 14800], look: [-63200, -150, 24500], fov: 82 },
    },
    theme: {
      worldId: 25,
      tpagPrefixes: ['Ft1rT', 'Ft2rT', 'Ft3rT', 'Ft4rT', 'Ft5rT'],
      skyObjIndices: [6, 7], // skny_o.psx o[4] sky dome!
      skyStops: [[0.0, [14, 20, 56]], [0.42, [24, 42, 114]], [0.76, [26, 92, 152]], [1.0, [18, 40, 108]]],
      skyOpts: { stars: true, sunGlow: { u: 0.5, v: 0.68, falloff: 10, rgb: [24, 115, 165] }, horizonSil: [18, 28, 64] },
      floorGrade: { tint: [0.80, 1.02, 1.24], sat: 1.22, targetTint: [78, 124, 178], blend: 0.34 },
      rampGrade:  { tint: [0.76, 1.18, 1.32], sat: 1.32, targetTint: [52, 198, 232], blend: 0.36 },
      wallGrade:  { tint: [0.92, 0.84, 1.28], sat: 1.28, targetTint: [108, 76, 186], blend: 0.34 },
      fogBgr: 0x006C2812, clearRgb: 0x0012286C, drawDist: { far: 6200, fogRange: 1024 },
    },
  },
  {
    id: 26, name: 'Under Pressure', shortName: 'Atlantis', prefix: 'skatl', trgPrefix: 'SkAtl', base: 'skss',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 11, // Sn0eM (Atlantis Underwater)
    rendBmp: 't1rend15.bmp', levlBmp: 't1levl15.bmp',
    primBufDelta: -8000, primBufDelta2P: -32000,
    keepL2: true, keepO2: true,
    g6Trick: '50-50',
    gapBase: 4900,
    origGapIds: [22103, 22109, 2119, 2103],
    gaps: [
      { id: 4900, name: 'Grind do Coral Submerso', pts: 2500, f0: 25 }, // orig 22103 (Grind)
      { id: 4901, name: 'Grind de Atlantida',      pts: 3000, f0: 25 }, // orig 22109 (Grind)
      { id: 4902, name: 'Onda do Tubarao',         pts: 4000, f0: 19 }, // orig 2119 (Air)
      { id: 4903, name: 'Templo Abissal Dourado',  pts: 5500, f0: 19 }, // orig 2103 (Air)
    ],
    walkers: [
      { model: 'c_cr26a', obj: 'ShaeG', label: 'Tubarao Atlantida',  height: 2250 },
      { model: 'c_cr26b', obj: 'PufeG', label: 'Baiacu Gigante',     height: 1950 },
      { model: 'c_cr26c', obj: 'CdKeG', label: 'Crash Mergulhador',  height: 2350 },
      { model: 'c_cr26d', obj: 'Su2eG', label: 'Submarino Cortex',   height: 2350 },
    ],
    g4Villain: { obj: 'ShaeG', hashName: 'cr26_g4_shark',  label: 'Derrube 5 Tubaroes Abissais', short: '5 Tubaroes' },
    g5Villain: { obj: 'PufeG', hashName: 'cr26_g5_puffer', label: 'Capture 5 Baiacus Espinhosos',short: '5 Baiacus' },
    secretGem: { preset: 'sapphire', hashName: 'cr26_sec_gem', label: 'Gema Safira de Atlantida',short: 'Gema Safira' },
    scores: [55000, 135000, 260000],
    ambient: { r: 34, g: 76, b: 92 },
    previewCams: {
      rend: { pos: [-59000, -4400, 17500], look: [-53500, -3100, 25500], fov: 80 },
      levl: { pos: [-51000, -4300, 29000], look: [-59500, -3100, 21500], fov: 82 },
    },
    theme: {
      worldId: 26,
      tpagPrefixes: ['At1eT', 'At2eT', 'At3eT', 'At4eT'],
      skyLIndices: [],
      skyObjIndices: [4, 5, 6], // skss_o.psx o[2] sky dome (all 3 embedded textures!)
      skyStops: [[0.0, [12, 48, 86]], [0.40, [18, 104, 142]], [0.76, [30, 148, 168]], [1.0, [20, 98, 136]]],
      skyOpts: { sunGlow: { u: 0.5, v: 0.18, falloff: 8, rgb: [45, 118, 128] }, horizonSil: [16, 62, 82] },
      floorGrade: { tint: [0.76, 1.12, 1.16], sat: 1.24, targetTint: [54, 158, 168], blend: 0.34 },
      rampGrade:  { tint: [1.14, 1.08, 0.80], sat: 1.24, targetTint: [194, 172, 92], blend: 0.30 },
      wallGrade:  { tint: [0.72, 1.04, 1.22], sat: 1.22, targetTint: [44, 128, 168], blend: 0.34 },
      fogBgr: 0x00886214, clearRgb: 0x00146288, drawDist: { far: 8200, fogRange: 1024 },
    },
  },
  {
    id: 27, name: 'Hog Ride 51', shortName: 'Hog Ride 51', prefix: 'skh51', trgPrefix: 'SkH51', base: 'skb1',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 14, // Sn0lM (Area 51 / Highway)
    rendBmp: 't1rend16.bmp', levlBmp: 't1levl16.bmp',
    primBufDelta: -10000, primBufDelta2P: -20000,
    keepL2: false, keepO2: false,
    g6Trick: 'Kickflip',
    gapBase: 5000,
    origGapIds: [1100, 1105, 1300, 1202],
    gaps: [
      { id: 5000, name: 'Salto da Rota 51',        pts: 3000, f0: 19 }, // orig 1100 (Air)
      { id: 5001, name: 'Voo do Disco Voador',     pts: 4000, f0: 19 }, // orig 1105 (Air)
      { id: 5002, name: 'Grind Alienigena',        pts: 5000, f0: 25 }, // orig 1300 (Grind)
      { id: 5003, name: 'Trilho da Area 51',       pts: 6500, f0: 25 }, // orig 1202 (Grind)
    ],
    walkers: [
      { model: 'c_cr27a', obj: 'Cp1kG', label: 'Policia Rota 51',    height: 2250 },
      { model: 'c_cr27b', obj: 'HR1kG', label: 'Motoqueiro Hot Rod', height: 2250 },
      { model: 'c_cr27c', obj: 'HR4kG', label: 'Hot Rod Azul Rival', height: 2250 },
      { model: 'c_cr27d', obj: 'UF1BG', label: 'OVNI Area 51',       height: 2050 },
    ],
    g4Villain: { obj: 'HR1kG', hashName: 'cr27_g4_biker',  label: 'Derrube 5 Motoqueiros',       short: '5 Motoqueiros' },
    g5Villain: { obj: 'UF1BG', hashName: 'cr27_g5_ufo',    label: 'Capture 5 OVNIs Area 51',     short: '5 OVNIs' },
    secretGem: { preset: 'alien', hashName: 'cr27_sec_gem',label: 'Gema Alienigena Area 51',     short: 'Gema Alien' },
    scores: [60000, 150000, 280000],
    ambient: { r: 58, g: 72, b: 56 },
    previewCams: {
      rend: { pos: [2400, -450, 7600],   look: [0, 250, 12600],     fov: 80 },
      levl: { pos: [-2200, -1400, 2800], look: [800, -400, -800],   fov: 80 },
    },
    theme: {
      worldId: 27,
      tpagPrefixes: ['Hi1kT', 'Hi2kT', 'Hi3kT', 'Hi2lT', 'Hi3lT'],
      skyObjIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], // skb1_o.psx o[0] sky dome (all 12 panels!)
      skyStops: [[0.0, [14, 12, 38]], [0.38, [34, 24, 74]], [0.74, [96, 46, 68]], [1.0, [34, 24, 72]]],
      skyOpts: { stars: true, sunGlow: { u: 0.75, v: 0.32, falloff: 14, rgb: [42, 145, 58] }, horizonSil: [48, 22, 24] },
      floorGrade: { tint: [1.02, 0.96, 0.88], sat: 1.14, targetTint: [118, 108, 102], blend: 0.25 },
      rampGrade:  { tint: [0.84, 1.24, 0.82], sat: 1.32, targetTint: [78, 188, 72],   blend: 0.32 },
      wallGrade:  { tint: [1.18, 0.86, 0.72], sat: 1.24, targetTint: [176, 92, 58],   blend: 0.32 },
      fogBgr: 0x00481822, clearRgb: 0x00221848, drawDist: { far: 14000, fogRange: 2048 },
    },
  },
  {
    id: 28, name: 'Colosseum Chaos', shortName: 'Colosseum', prefix: 'skcol', trgPrefix: 'SkCol', base: 'skbul',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 5, // Sn06M (Tiny Tiger Colosseum Boss!)
    rendBmp: 't1rend17.bmp', levlBmp: 't1levl17.bmp',
    primBufDelta: -30000, primBufDelta2P: -30000,
    keepL2: true, keepO2: false,
    g6Trick: '50-50',
    gapBase: 5100,
    origGapIds: [24500, 24501, 4503, 24512],
    gaps: [
      { id: 5100, name: 'Grind do Tiny Tiger',     pts: 3500, f0: 25 }, // orig 24500 (Grind)
      { id: 5101, name: 'Arena do Dingodile',      pts: 4000, f0: 25 }, // orig 24501 (Grind)
      { id: 5102, name: 'Salto do Dr. N. Tropy',   pts: 5000, f0: 19 }, // orig 4503 (Air)
      { id: 5103, name: 'Coroa do Coliseu',        pts: 7500, f0: 25 }, // orig 24512 (Grind)
    ],
    walkers: [
      { model: 'c_cr28a', obj: 'TT26G', label: 'Tiny Tiger Chefe',   height: 2950 },
      { model: 'c_cr28b', obj: 'Di13G', label: 'Dingodile Chefe',    height: 2700 },
      { model: 'c_cr28c', obj: 'NT14G', label: 'Dr. N. Tropy Chefe', height: 2750 },
      { model: 'c_cr28d', obj: 'TSw6G', label: 'Leao do Coliseu',    height: 2250 },
    ],
    g4Villain: { obj: 'TSw6G', hashName: 'cr28_g4_lion',   label: 'Derrube 5 Leoes do Tiny',     short: '5 Leoes' },
    g5Villain: { obj: 'TT16G', hashName: 'cr28_g5_trident',label: 'Capture 5 Trofeus do Tiny',   short: '5 Tinys' },
    secretGem: { preset: 'gold', hashName: 'cr28_sec_gem', label: 'Reliquia Dourada do Coliseu', short: 'Reliquia Ouro' },
    scores: [70000, 175000, 320000],
    ambient: { r: 88, g: 64, b: 42 },
    previewCams: {
      rend: { pos: [4800, -1800, 4800],  look: [-1400, -200, -1400], fov: 80 },
      levl: { pos: [-5400, -1600, -4200],look: [1200, -350, 1200],   fov: 82 },
    },
    theme: {
      worldId: 28,
      tpagPrefixes: ['Tin1T', 'Tin2T', 'Tin3T', 'Din1T', 'Din2T'],
      skyLIndices: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 76, 77, 78, 79, 80, 81, 82, 83],
      skyStops: [[0.0, [52, 26, 68]], [0.38, [144, 52, 58]], [0.76, [224, 124, 56]], [1.0, [200, 104, 52]]],
      skyOpts: { sunGlow: { u: 0.52, v: 0.58, falloff: 9, rgb: [110, 72, 28] }, horizonSil: [74, 38, 28] },
      floorGrade: { tint: [1.16, 1.00, 0.76], sat: 1.20, targetTint: [208, 168, 108], blend: 0.32 },
      rampGrade:  { tint: [1.22, 0.84, 0.72], sat: 1.28, targetTint: [194, 68, 52],   blend: 0.30 },
      wallGrade:  { tint: [1.12, 0.98, 0.82], sat: 1.18, targetTint: [184, 148, 102], blend: 0.32 },
      fogBgr: 0x003468C8, clearRgb: 0x00C86834, drawDist: { far: 6400, fogRange: 1024 },
    },
  },
  {
    id: 29, name: 'Cortex Warp Finale', shortName: 'Cortex Warp', prefix: 'skctx', trgPrefix: 'SkCtx', base: 'skhvn',
    builtBy: 'build_crash3_special_levels',
    musicTrack: 6, // Sn07M (Dr. Neo Cortex Final Boss!)
    rendBmp: 't1rend18.bmp', levlBmp: 't1levl18.bmp',
    primBufDelta: -42000, primBufDelta2P: -32000,
    keepL2: true, keepO2: true,
    g6Trick: 'Kickflip',
    gapBase: 5200,
    origGapIds: [4017, 4018, 24000, 4026], // FIXED: 24000 ([RADRAMP 2 SNAKERUN], f0=25) is a real retail gap (24032 was missing!)
    gaps: [
      { id: 5200, name: 'Portal Time Twister',     pts: 4000, f0: 19 }, // orig 4017 (Air)
      { id: 5201, name: 'Vortice do Dr. Cortex',   pts: 5000, f0: 19 }, // orig 4018 (Air)
      { id: 5202, name: 'Grind do N. Gin',         pts: 6000, f0: 25 }, // orig 24000 (Grind)
      { id: 5203, name: 'Salto Supremo Uka Uka',   pts: 10000,f0: 19 }, // orig 4026 (Air)
    ],
    walkers: [
      { model: 'c_cr29a', obj: 'CT17G', label: 'Dr. Neo Cortex',     height: 2550 },
      { model: 'c_cr29b', obj: 'Ne55G', label: 'Dr. N. Gin Chefe',   height: 2550 },
      { model: 'c_cr29c', obj: 'UC17G', label: 'Uka Uka Supremo',    height: 2350 },
      { model: 'c_cr29d', obj: 'Ns15G', label: 'Mecha do Dr. N. Gin',height: 2750 },
    ],
    g4Villain: { obj: 'CF17G', hashName: 'cr29_g4_sci',    label: 'Derrube 5 Clones do Cortex', short: '5 Cortex' },
    g5Villain: { obj: 'UC17G', hashName: 'cr29_g5_uka',    label: 'Capture 5 Mascaras Uka Uka', short: '5 Uka Ukas' },
    secretGem: { preset: 'purple', hashName: 'cr29_sec_gem', label: 'Cristal Mestre do Cortex', short: 'Cristal Mestre' },
    scores: [85000, 200000, 400000],
    ambient: { r: 74, g: 44, b: 96 },
    previewCams: {
      rend: { pos: [-1600, -1350, 4600], look: [5200, -100, -1400],  fov: 80 },
      levl: { pos: [7400, -1400, -3200], look: [8200, 500, 6200],    fov: 82 },
    },
    theme: {
      worldId: 29,
      tpagPrefixes: ['Wrp0T', 'Wrp1T', 'Wrp2T', 'Wrp3T', 'Neo1T', 'Ngn1T'],
      skyLIndices: [18, 19, 55],
      skyStops: [[0.0, [20, 10, 48]], [0.38, [68, 22, 122]], [0.74, [132, 36, 152]], [1.0, [66, 24, 116]]],
      skyOpts: { stars: true, sunGlow: { u: 0.5, v: 0.42, falloff: 7, rgb: [120, 45, 165] }, horizonSil: [32, 14, 52] },
      floorGrade: { tint: [1.04, 0.82, 1.24], sat: 1.26, targetTint: [128, 72, 178], blend: 0.34 },
      rampGrade:  { tint: [1.24, 1.04, 0.72], sat: 1.32, targetTint: [228, 172, 54], blend: 0.34 },
      wallGrade:  { tint: [0.96, 0.76, 1.26], sat: 1.28, targetTint: [108, 46, 164], blend: 0.36 },
      fogBgr: 0x00741842, clearRgb: 0x00421874, drawDist: { far: 6400, fogRange: 1024 },
    },
  },
];

// ============================================================================
// VERIFIED ARENA COORDINATE LAYOUTS (EVERY POINT FLOOR-RAYCASTED AGAINST REAL sk*.psx!)
// ============================================================================
// Format: { loops: [ [[x,z,refY], ...], ... ], g4: [[x,z,refY], ...],
//           g5: [[x,z,refY,airLift,exactY?], ...], crash: [[x,z,refY,airLift,exactY?], ...],
//           secret: [x,z,refY,airLift,exactY?], cash: [[sub,x,z,refY,airLift,exactY?], ...] }
const WORLD_PLACEMENTS = {
  // 20: Tomb Time (Egypt Hangar + Colossal Egyptian Tomb Kingdom!)
  20: {
    loops: [
      [[-2400, -1800, -100], [1600, -1800, -100], [1600, -4800, -100], [-2400, -4800, -100]], // Mummy patrolling Main Hangar Floor
      [[3000, -1500, -100], [5400, -1500, -100], [5400, -5200, -100], [3000, -5200, -100]],   // Crocodile patrolling East Hangar Floor
      [[-4500, -1800, -100], [-3000, -1800, -100], [-3000, -5200, -100], [-4500, -5200, -100]],// Royal Cobra patrolling West Hangar (100% inside walls!)
      [[-3200, -12500, -100], [2800, -12500, -100], [2800, -15500, -100], [-3200, -15500, -100]], // Pharaoh Guard inside Tomb Chamber!
    ],
    g4: [
      [-1000, -1200, -100], [2200, -3200, -100], [-4200, -3400, -100], [4500, -4200, -100], [0, -13500, -100],
    ],
    g5: null, // Tomb Time already has 5 sub=33 pickups! We inject Giant Scarab model in skegyp_o.psx!
  },
  // 21: Flaming Passion (School II + Colossal Arabian Rooftop Kingdom!)
  21: {
    loops: [
      [[1000, 7200, 421], [3800, 8200, 350], [4000, 12400, 421], [1000, 12500, 421]],         // Arabian Sword Guard in Front Courtyard (100% solid floor!)
      [[20500, 32800, 851], [26800, 32800, 851], [26800, 29500, 851], [20500, 29500, 851]],   // Vase Carrier in Arabian Palace Promenade!
      [[24000, 22500, 851], [28500, 22500, 851], [28500, 27500, 851], [24000, 27500, 851]],   // Desert Scorpion in Central Arabian Plaza!
      [[-2400, 24000, 1349], [3400, 24200, 1349], [3400, 30500, 1264], [-2400, 30500, 1349]], // Purple Djinn patrolling Gym Plaza (100% solid floor!)
    ],
    g4: [
      [2100, 8400, 421], [8260, 10740, 225], [21800, 33350, 851], [25500, 26500, 851], [28200, 23200, 851],
    ],
    g5: null, // Flaming Passion already has 5 sub=33 pickups! We inject Desert Scorpion model & point goals[5].p1 to it!
  },
  // 22: Toad Village (Medieval — base skmar)
  22: {
    loops: [
      [[1200, 1200, -267], [4600, 1200, -267], [4600, 5600, -267], [1200, 5600, -267]],       // Medieval Giant on Main Plaza
      [[-5600, 1600, -267], [-1800, 1600, -267], [-1800, 6200, -267], [-5600, 6200, -267]],   // Village Frog near Bowls/Dumpster
      [[5200, 400, -267], [7050, 1230, -211], [7400, 6200, -98], [5200, 6200, -98]],           // Black Knight on Castle Outer Road (100% solid floor!)
      [[-2800, 1400, 0], [400, 1400, 0], [400, 4800, 0], [-2800, 4800, 0]],                   // Village Goat inside Central Bowl Arena
    ],
    g4: [
      [3400, 1400, -267], [2800, 5200, -267], [-4400, 2200, -267], [-5600, 7400, -267], [6000, 4600, -98],
    ],
    g5: [
      [3600, 2800, -267, 110], [-1400, 3200, 0, 120], [625, -1389, -1287, 110, true], [-5000, 4200, 144, 130], [2989, 6840, -267, 120],
    ],
    crash: [
      [3872, 1100, -267, 100], [1800, 4800, -267, 110], [-2638, 3028, -30, 110], [-4900, 3605, 144, 120], [-6038, 8366, -267, 110],
    ],
    secret: [-1822, -1389, -1287, 130, true], // High Castle Rail Secret Emerald Gem (exact rail Y)!
    cash: [
      [25, 3200, 600, -267, 95], [25, 2200, 2600, -267, 95], [25, -1200, 1800, 0, 95], [25, -4200, 1200, -267, 95],
      [26, -3400, 5200, -267, 110], [26, 4800, 5800, -98, 110], [26, 500, 6200, -267, 110],
      [24, 625, -1200, -1287, 110, true], [24, -7649, 7369, -386, 115], [24, 6204, 6505, -98, 110],
    ],
  },
  // 23: Bone Yard (Prehistory — base skven)
  23: {
    loops: [
      [[27500, 1800, 0], [31540, 3460, 0], [33800, 5600, -85], [27500, 5600, 0]],              // Crash on Baby T-Rex in Main Funbox Plaza
      [[20500, -4500, 0], [27500, -4500, 0], [27500, 1200, 0], [20500, 1200, 0]],             // Baby T-Rex on West/Table Plaza
      [[34500, -4200, 0], [40500, -4200, 0], [39800, 2900, 186], [34500, 3600, 0]],           // Pterodactyl sweeping East Beach/Venice Ledge
      [[16800, -3200, -170], [19800, -3200, 0], [19800, 3200, 0], [16800, 3200, 0]],          // Triceratops patrolling West Pit
    ],
    g4: [
      [30800, 5600, 0], [28509, 2595, 0], [34011, -710, 0], [24501, -3993, 0], [18568, -1071, 0],
    ],
    g5: null, // skven already has 5 sub=33 + SKATE + Secret + Cash! We swap its G5 model to Pterodactyl & Secret to Ruby Gem!
  },
  // 24: Orient Express (Great Wall China — base skph)
  24: {
    loops: [
      [[2600, 3200, -448], [8400, 3200, -448], [8400, 8800, -448], [2600, 8800, -448]],       // Great Wall Guard in Main Funbox Square
      [[-4800, -6800, 1], [1200, -6800, 1], [1200, -1800, 1], [-4800, -1800, 1]],             // Coco riding Pura in Park Courtyard
      [[1600, 1500, -448], [9400, 1500, -448], [9400, 5200, -448], [1600, 5200, -448]],         // Wall Builder patrolling Main Plaza (avoids n557 x=18734 portal!)
      [[1600, -4500, -448], [9400, -4500, -448], [9400, 1200, -448], [1600, 1200, -448]],     // Pura Tiger along Central Avenue
    ],
    g4: [
      [6446, 7182, -448], [4380, 3468, -448], [423, -5131, -223], [-4256, -3816, -28], [20399, 780, -336],
    ],
    g5: null, // skph already has 5 sub=33 + SKATE + Secret + Cash! We swap G5 to Chinese Dragon & Secret to Jade Gem!
  },
  // 25: Future Frenzy (Cyber City — base skny)
  25: {
    loops: [
      [[-66500, 16500, 25], [-55500, 16500, 25], [-55500, 27500, 25], [-66500, 27500, 25]],   // Cyber Mech Walker around Central Avenue
      [[-64200, 20500, -20], [-61500, 20500, -20], [-61500, 25500, -20], [-64200, 25500, -20]],// Patrol Droid inside The Pit!
      [[-62500, 4500, 25], [-56500, 4500, 25], [-56500, 15200, -4], [-62600, 14100, 29]],     // Hover Turret Droid at Brooklyn Banks!
      [[-69500, 17500, 25], [-65500, 17500, 25], [-65500, 31000, 25], [-69500, 31000, 25]],   // Alien UFO on West Neon Strip!
    ],
    g4: [
      [-60613, 27200, 25], [-62400, 22400, -20], [-54229, 24394, 413], [-59707, 14018, 29], [-69356, 16197, 25],
    ],
    g5: null, // skny already has 5 sub=33 + SKATE + Secret + Cash! We swap G5 to Laser Drone & Secret to Cyan Crystal!
  },
  // 26: Under Pressure (Atlantis — base skss)
  26: {
    loops: [
      [[-61500, 17500, -2705], [-54600, 17700, -2705], [-54600, 26500, -2705], [-61500, 26500, -2705]], // Atlantean Shark circling Main Floor (avoids bowl n439 x>=-53621!)
      [[-56800, 15900, -3458], [-51200, 16800, -3570], [-51200, 20200, -3457], [-56200, 20200, -3277]], // Pufferfish near Waterfall & Bowl
      [[-62800, 21680, -2705], [-58500, 21500, -2705], [-59300, 27600, -2908], [-61300, 27600, -2908]], // Scuba Diver Enemy by Wave Wall (strictly indoor!)
      [[-54500, 24500, -2908], [-50200, 24500, -2908], [-50200, 27800, -2908], [-54500, 27800, -2908]], // Cortex Submarine by Sticker Ramp (avoids n462/n690 z>=29696 portals!)
    ],
    g4: [
      [-55451, 22200, -2705], [-54800, 20748, -2860], [-60412, 16014, -2967], [-57635, 23793, -2908], [-50848, 28891, -3038],
    ],
    g5: [
      [-55191, 16162, -2705, 115], [-49360, 19947, -3783, 120], [-62642, 24793, -3424, 125], [-53900, 22949, -3424, 120], [-54412, 27719, -2903, 120],
    ],
    crash: [
      [-55800, 21050, -3037, 100], [-52475, 20748, -3305, 110], [-57635, 23793, -2908, 110], [-60412, 16014, -2967, 115], [-50848, 28891, -3038, 115],
    ],
    secret: [-62681, 25738, -4154, 130], // Top of Wave Wall Secret Sapphire Gem!
    cash: [
      [25, -55000, 19500, -3457, 95], [25, -53400, 22000, -3073, 95], [25, -59500, 22500, -2705, 95], [25, -56000, 26000, -2903, 95],
      [26, -49299, 20251, -3783, 110], [26, -62808, 25555, -4154, 115], [26, -68224, 23394, -3066, 110],
      [24, -55191, 17800, -2705, 110], [24, -51000, 27500, -2903, 110], [24, -60500, 18500, -2967, 110],
    ],
  },
  // 27: Hog Ride 51 (Chopper Drop + Seamless Watertight Area 51 Desert Skatepark @ Y=+509, Z=7990..15790!)
  27: {
    loops: [
      [[-2200, 9400, 509], [2600, 9400, 509], [2600, 11000, 509], [-2200, 11000, 509]],       // Highway Cop Car cruising North Area 51!
      [[-2000, 12600, 509], [2400, 12600, 509], [2400, 15000, 509], [-2000, 15000, 509]],     // Flame Hot Rod tearing across South Area 51!
      [[1900, 4400, 509], [2850, 4400, 509], [2850, 7700, 509], [1900, 7700, 509]],           // Blue Hot Rod patrolling SOLID Dry Ship Dock (X[1700..3060])!
      [[-1800, 9800, 509], [1800, 13600, 509], [1800, 9800, 509], [-1800, 13600, 509]],       // Classic Area 51 UFO patrolling figure-8!
    ],
    g4: [
      [2380, 6200, 509], [1800, 9000, 509], [-1600, 10800, 509], [1800, 13200, 509], [-1800, 14800, 509],
    ],
    g5: [
      [2380, 4800, 509, 120], [0, 11600, 509 - 280, 110, true], [-2650, 11800, 509 - 420, 110, true], [2650, 11800, 509 - 420, 110, true], [0, 15200, 509, 125],
    ],
    crash: [
      [2380, 5400, 509, 105], [2380, 7000, 509, 105], [0, 9000, 509, 160], [0, 11600, 509 - 280, 110, true], [0, 13200, 509 - 560, 110, true],
    ],
    secret: [0, 11800, 509 - 560, 120, true], // High Aerial UFO Tractor-Beam Catwalk Secret Alien Gem!
    cash: [
      [25, 2380, 6600, 509, 95], [25, 2380, 8400, 509, 95], [25, -1400, 9800, 509, 95], [25, 1400, 9800, 509, 95],
      [26, -2650, 11800, 509 - 420, 110, true], [26, 2650, 11800, 509 - 420, 110, true], [26, 0, 15000, 509, 110],
      [24, 0, 10600, 509 - 560, 105, true], [24, 0, 13000, 509 - 560, 105, true], [24, 2549, -1452, -2048, 120, true],
    ],
  },
  // 28: Colosseum Chaos (Boss Colosseum — base skbul)
  28: {
    loops: [
      [[-3400, -3400, 0], [3400, -3400, 0], [3400, 3400, 0], [-3400, 3400, 0]],               // TINY TIGER stalking inner Colosseum Ring!
      [[0, -5200, 0], [5200, 0, 0], [0, 5200, 0], [-5200, 0, 0]],                             // DINGODILE patrolling outer Arena Diamond!
      [[-4400, 4400, 0], [-4400, -4400, 0], [4400, -4400, 0], [4400, 4400, 0]],               // DR. N. TROPY orbiting counter-clockwise!
      [[-2400, 0, 0], [0, -2400, 0], [2400, 0, 0], [0, 2400, 0]],                             // Colosseum Gladiator Lion sprinting center!
    ],
    g4: [
      [0, 3800, 0], [3800, 0, 0], [0, -3800, 0], [-3800, 0, 0], [0, 0, 0],
    ],
    g5: [
      [0, 6141, -880, 120], [5835, 0, -1081, 120], [0, -5903, -1258, 120], [-5903, 0, -1081, 120], [1847, -6896, -1019, 120],
    ],
    crash: [
      [0, 2400, 0, 105], [0, 4800, 0, 110], [4800, 0, 0, 110], [0, -4800, 0, 110], [-4800, 0, 0, 110],
    ],
    secret: [0, -8163, -2088, 135, true], // Top Colosseum Crown Rail Secret Gold Relic (exact rail Y)!
    cash: [
      [25, 2200, 2200, 0, 95], [25, -2200, 2200, 0, 95], [25, -2200, -2200, 0, 95], [25, 2200, -2200, 0, 95],
      [26, 3705, 5291, -646, 110], [26, -5845, -1566, -272, 110], [26, 822, -5908, -612, 110],
      [24, -8159, -3, -2088, 120, true], [24, 8159, -3, -2088, 120, true], [24, 0, 8156, -2088, 120, true],
    ],
  },
  // 29: Cortex Warp Finale (Time Twister & Cortex Fortress — base skhvn)
  29: {
    loops: [
      [[200, -1600, -275], [5200, -1600, 398], [4800, 6200, 249], [-1800, 5600, 0]],          // DR. NEO CORTEX hovering main Warp Deck (100% solid floor!)
      [[3400, -4400, 0], [10500, -3800, 313], [7075, 2280, 378], [3400, 500, 0]],             // DR. N. GIN patrolling Combi Bowl Terrace!
      [[7300, 3200, 476], [13200, 3200, 109], [13200, 9400, 1198], [8400, 9400, 1198]],       // UKA UKA patrolling SadLands & Tony Ramp!
      [[-2400, 2400, 0], [876, 2783, 4], [1800, 6800, 0], [-2400, 6800, 0]],                  // Dr. N. Gin Battle Mech guarding Wallows Warp!
    ],
    g4: [
      [-600, 1200, 0], [1128, 6302, 0], [7667, -2702, 0], [12026, -64, 143], [9238, 8229, 1249],
    ],
    g5: [
      [-2576, 2371, -857, 120], [4296, -2769, 0, 120], [6931, -2699, 65, 120], [12032, -222, 109, 120], [18297, 6796, 842, 120],
    ],
    crash: [
      [-1087, 1400, 0, 100], [1128, 6302, 0, 110], [4296, -2769, 0, 115], [7667, -2702, 0, 115], [12026, -64, 143, 120],
    ],
    secret: [-3187, 4786, -857, 135], // High Cosmic Time Twister Rail Secret Master Cortex Crystal!
    cash: [
      [25, -400, 3200, 0, 95], [25, 1091, 3259, -65, 95], [25, 4800, -800, 0, 95], [25, 6800, -1800, 0, 95],
      [26, 10583, -1324, 313, 110], [26, 9200, 6200, 1100, 110], [26, -2823, 5770, -857, 115],
      [24, 18297, 6796, 842, 115], [24, 28769, 10869, 1223, 115], [24, -3088, 3628, -857, 115],
    ],
  },
};

// ============================================================================
// BESPOKE WATERTIGHT ROUTE 51 & AREA 51 DESERT SKATEPARK EXTENSION FOR ID 27 (skb1 -> skh51)
// ============================================================================
function buildArea51GeometryExtension(origGeoPsx) {
  // Appends a 100% WATERTIGHT Route 51 Desert Highway & Area 51 Alien Skatepark flush with Chopper Drop's Dock (Y=509, Z=7990..15790)!
  // Critical fixes vs v1:
  //   - Neutralizes skb1 obj[185] (0x5060165a @ Z=7445, sf=0x2 -> sf=0x1 non-collidable deco) so skating through the Dock arch enters Area 51 seamlessly!
  //   - Flush Z=7990 seam with Dock obj[10] (X[1700..3060], Z[3910..7990], Y=509) — ZERO Z-fighting overlap!
  //   - Solid North canyon walls + invisible sky bounds along Z=7990 (X[-3200..1700] & X[3060..3200]) — ZERO ocean fall-off!
  //   - Watertight side end-caps, back walls, and support pillars on EVERY Area 51 Quarter-Pipe, Spine, Kicker, and High Aerial UFO Catwalk!
  //   - Perspective-subdivided FL_SUBDIV_QUAD (0x3823) floor quads + rebuilt 20x20 TAG 0x0A CWorldGrid!
  const psxLib = require('./psx_skater_lib');
  const SF_FLOOR = 0x1800, SF_VERT = 0x1820, SF_WALL = 0x0180, SF_BOUND = 0x0040;
  const FL_TEX_QUAD = 0x1803, FL_SUBDIV_QUAD = 0x3823, FL_TEX_TRI = 0x1813, FL_INVIS_QUAD = 0x0083;
  const YF = 509;
  const Z_SEAM = 7990;
  const Z_END  = 15790;

  const info = psxLib.parsePsxStructure(origGeoPsx);
  const origNumObjs = info.objs.length;
  const origNumMeshes = info.numMeshes;

  const allObjs = [];
  const objWorldBounds = [];
  for (let oi = 0; oi < origNumObjs; oi++) {
    const ob = Buffer.from(origGeoPsx.subarray(12 + oi * 36, 12 + (oi + 1) * 36));
    allObjs.push(ob);
    const ox = ob.readInt32LE(4) >> 12, oy = ob.readInt32LE(8) >> 12, oz = ob.readInt32LE(12) >> 12;
    const mi = ob.readUInt16LE(22);
    const mp = info.meshOffs[mi];
    objWorldBounds.push({
      minX: ox + origGeoPsx.readInt16LE(mp + 14), maxX: ox + origGeoPsx.readInt16LE(mp + 12),
      minZ: oz + origGeoPsx.readInt16LE(mp + 22), maxZ: oz + origGeoPsx.readInt16LE(mp + 20),
    });
  }

  const allMeshBufs = [];
  for (let mi = 0; mi < origNumMeshes; mi++) {
    const s = info.meshOffs[mi];
    const e = (mi + 1 < origNumMeshes) ? info.meshOffs[mi + 1] : info.ptrMeta;
    const mb = Buffer.from(origGeoPsx.subarray(s, e));
    // Neutralize Dock-End Teleport Wall mesh 0x5060165a (obj[185] @ Z=7445) -> sf = 0x0001 (non-collidable deco!)
    if ((info.meshHashes[mi] >>> 0) === 0x5060165a) {
      const nv = mb.readUInt16LE(2), nn = mb.readUInt16LE(4), nf = mb.readUInt16LE(6);
      let fp = 28 + nv * 8 + nn * 8;
      for (let fi = 0; fi < nf && fp + 16 <= mb.length; fi++) {
        mb.writeUInt16LE(0x0001, fp + 14);
        fp += mb.readUInt16LE(fp + 2);
      }
    }
    allMeshBufs.push(mb);
  }
  const allMeshHashes = info.meshHashes.slice();

  // Extract existing meta tags (preserve RGBs, Tag 0x06, Tag 0x07; rebuild Tag 0x0A!)
  let mp = info.ptrMeta;
  let rgbsTagData = null, tag06Data = null, tag07Data = null;
  while (mp + 4 <= origGeoPsx.length) {
    const tag = origGeoPsx.readUInt32LE(mp); mp += 4;
    if (tag === 0xFFFFFFFF) break;
    const len = origGeoPsx.readUInt32LE(mp); mp += 4;
    const payload = Buffer.from(origGeoPsx.subarray(mp, mp + len));
    if (tag === 0x73424752) rgbsTagData = payload;
    else if (tag === 0x00000006) tag06Data = payload;
    else if (tag === 0x00000007) tag07Data = payload;
    mp += len;
  }
  const oldTailStart = mp + origNumMeshes * 4;
  const texRefsTail = Buffer.from(origGeoPsx.subarray(oldTailStart));
  const TI_ROAD = 2, TI_RAMP = 8, TI_WALL = 1, TI_NEON = 3;
  const texMaxUV = (ti) => {
    const t = info.textures[ti];
    return t ? [Math.min(63, t.w - 1), Math.min(63, t.h - 1)] : [63, 63];
  };

  class SectorBuilder {
    constructor(name) { this.name = name; this.verts = []; this.norms = []; this.faces = []; }
    addV(p) {
      const rx = Math.round(p[0]), ry = Math.round(p[1]), rz = Math.round(p[2]);
      for (let i = 0; i < this.verts.length; i++) {
        const v = this.verts[i];
        if (v[0] === rx && v[1] === ry && v[2] === rz) return i;
      }
      this.verts.push([rx, ry, rz]);
      return this.verts.length - 1;
    }
    addN(n) {
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      const fx = clamp(Math.round((n[0] / len) * 4095), -4095, 4095);
      const fy = clamp(Math.round((n[1] / len) * 4095), -4095, 4095);
      const fz = clamp(Math.round((n[2] / len) * 4095), -4095, 4095);
      for (let i = 0; i < this.norms.length; i++) {
        const q = this.norms[i];
        if (Math.abs(q[0] - fx) < 48 && Math.abs(q[1] - fy) < 48 && Math.abs(q[2] - fz) < 48) return i;
      }
      this.norms.push([fx, fy, fz]);
      return this.norms.length - 1;
    }
    addQuad(p0, p1, p2, p3, outN, { ti = TI_ROAD, sf = SF_FLOOR, fl = FL_TEX_QUAD, rgbIdx = 0 } = {}) {
      let q = [this.addV(p0), this.addV(p1), this.addV(p2), this.addV(p3)];
      const a = this.verts[q[0]], b = this.verts[q[1]], c = this.verts[q[2]];
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (nx * outN[0] + ny * outN[1] + nz * outN[2] >= 0) q = [q[1], q[0], q[3], q[2]];
      const ni = this.addN(outN);
      const sz = (fl === FL_SUBDIV_QUAD) ? 32 : 28;
      this.faces.push({ fl, sz, q, ni, sf, ti, rgbIdx });
    }
    addTri(p0, p1, p2, outN, { ti = TI_WALL, sf = SF_WALL, fl = FL_TEX_TRI, rgbIdx = 0 } = {}) {
      let q = [this.addV(p0), this.addV(p1), this.addV(p2)];
      if (q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) return;
      const a = this.verts[q[0]], b = this.verts[q[1]], c = this.verts[q[2]];
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (nx * outN[0] + ny * outN[1] + nz * outN[2] >= 0) q = [q[1], q[0], q[2]];
      const ni = this.addN(outN);
      this.faces.push({ fl, sz: 28, q: [q[0], q[1], q[2], q[2]], ni, sf, ti, rgbIdx });
    }
    compile() {
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
      for (const v of this.verts) {
        if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
        if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
        if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
      }
      const ox = Math.round((minX + maxX) / 2), oy = Math.round((minY + maxY) / 2), oz = Math.round((minZ + maxZ) / 2);
      const lv = this.verts.map(v => [v[0] - ox, v[1] - oy, v[2] - oz]);
      let maxR = 0;
      for (const v of lv) maxR = Math.max(maxR, Math.hypot(v[0], v[1], v[2]));
      const rad = Math.ceil(maxR + 96) << 12;
      const nV = lv.length, nN = this.norms.length, nF = this.faces.length;
      if (nV > 255) throw new Error(`Area51 sector ${this.name} > 255 verts: ${nV}`);
      const faceBytes = this.faces.reduce((s, f) => s + f.sz, 0);
      const mb = Buffer.alloc(28 + nV * 8 + nN * 8 + faceBytes, 0);
      mb.writeUInt16LE(0x0008, 0);
      mb.writeUInt16LE(nV, 2); mb.writeUInt16LE(nN, 4); mb.writeUInt16LE(nF, 6);
      mb.writeUInt32LE(rad >>> 0, 8);
      mb.writeInt16LE(maxX - ox, 12); mb.writeInt16LE(minX - ox, 14);
      mb.writeInt16LE(maxY - oy, 16); mb.writeInt16LE(minY - oy, 18);
      mb.writeInt16LE(maxZ - oz, 20); mb.writeInt16LE(minZ - oz, 22);
      mb.writeUInt32LE(0xFFFF7FFF, 24);
      let off = 28;
      for (const v of lv) { mb.writeInt16LE(v[0], off); mb.writeInt16LE(v[1], off + 2); mb.writeInt16LE(v[2], off + 4); off += 8; }
      for (const n of this.norms) { mb.writeInt16LE(n[0], off); mb.writeInt16LE(n[1], off + 2); mb.writeInt16LE(n[2], off + 4); off += 8; }
      for (const f of this.faces) {
        const isInvis = (f.fl === FL_INVIS_QUAD);
        mb.writeUInt16LE(f.fl, off);
        mb.writeUInt16LE(f.sz, off + 2);
        mb[off + 4] = f.q[0]; mb[off + 5] = f.q[1]; mb[off + 6] = f.q[2]; mb[off + 7] = f.q[3];
        mb[off + 8] = f.rgbIdx; mb[off + 9] = f.rgbIdx; mb[off + 10] = f.rgbIdx; mb[off + 11] = f.rgbIdx;
        mb.writeUInt16LE(f.ni, off + 12);
        mb.writeUInt16LE(f.sf, off + 14);
        if (isInvis) {
          mb.writeUInt32LE(0, off + 16);
        } else {
          const [maxU, maxV] = texMaxUV(f.ti);
          mb.writeUInt32LE(f.ti, off + 16);
          mb[off + 20] = 0; mb[off + 21] = 0; mb[off + 22] = maxU; mb[off + 23] = 0;
          mb[off + 24] = 0; mb[off + 25] = maxV; mb[off + 26] = maxU; mb[off + 27] = maxV;
        }
        if (f.sz === 32) mb.writeUInt32LE(0, off + 28);
        off += f.sz;
      }
      return { name: this.name, ox, oy, oz, minX, maxX, minZ, maxZ, meshBuf: mb };
    }
  }

  const pushSector = (sec) => {
    const mi = allMeshBufs.length;
    allMeshBufs.push(sec.meshBuf);
    allMeshHashes.push(nsHash(sec.name));
    const ob = Buffer.alloc(36, 0);
    ob.writeInt32LE(sec.ox << 12, 4);
    ob.writeInt32LE(sec.oy << 12, 8);
    ob.writeInt32LE(sec.oz << 12, 12);
    ob.writeUInt16LE(mi, 22);
    allObjs.push(ob);
    objWorldBounds.push({ minX: sec.minX, maxX: sec.maxX, minZ: sec.minZ, maxZ: sec.maxZ });
  };

  // 1. Flush Route 51 Desert Highway & Area 51 Skatepark Floor (X[-3200..+3200], Z[7990..15790], Y=509, FL_SUBDIV_QUAD!)
  for (let iz = 0; iz < 2; iz++) {
    const zStart = Z_SEAM + iz * 3900;
    const sb = new SectorBuilder(`a51_floor_${iz}`);
    for (let kz = 0; kz < 4; kz++) {
      const za = Math.round(zStart + kz * 975), zb = Math.round(za + 975);
      for (let kx = 0; kx < 8; kx++) {
        const xa = -3200 + kx * 800, xb = xa + 800;
        sb.addQuad([xa, YF, za], [xb, YF, za], [xa, YF, zb], [xb, YF, zb], [0, -1, 0], { ti: TI_ROAD, sf: SF_FLOOR, fl: FL_SUBDIV_QUAD });
      }
    }
    pushSector(sb.compile());
  }

  // 2. Watertight Perimeter Desert Canyon Walls (West, East, South, AND North sealing Ocean outside Dock X[1700..3060]!)
  {
    const sb = new SectorBuilder('a51_walls');
    const wallH = 650;
    for (let kz = 0; kz < 8; kz++) {
      const za = Math.round(Z_SEAM + kz * 975), zb = Math.round(za + 975);
      sb.addQuad([-3200, YF - wallH, za], [-3200, YF - wallH, zb], [-3200, YF, za], [-3200, YF, zb], [+1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
      sb.addQuad([+3200, YF - wallH, zb], [+3200, YF - wallH, za], [+3200, YF, zb], [+3200, YF, za], [-1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
    }
    for (let kx = 0; kx < 8; kx++) {
      const xa = -3200 + kx * 800, xb = xa + 800;
      sb.addQuad([xb, YF - wallH, Z_END], [xa, YF - wallH, Z_END], [xb, YF, Z_END], [xa, YF, Z_END], [0, 0, -1], { ti: TI_WALL, sf: SF_WALL });
    }
    // North Ocean Safety Canyon Wall @ Z=Z_SEAM: X[-3200..+1700] (6 segs) + X[+3060..+3200] (1 seg), leaving Dock [1700..3060] 100% open!
    const nSegs = [[-3200, -2400], [-2400, -1600], [-1600, -800], [-800, 0], [0, 850], [850, 1700], [3060, 3200]];
    for (const [xa, xb] of nSegs) {
      sb.addQuad([xa, YF - wallH, Z_SEAM], [xb, YF - wallH, Z_SEAM], [xa, YF, Z_SEAM], [xb, YF, Z_SEAM], [0, 0, +1], { ti: TI_WALL, sf: SF_WALL });
    }
    // Invisible upper sky bounds (all 4 perimeter sides, leaving Dock opening clear)
    sb.addQuad([-3200, YF - 2400, Z_SEAM], [-3200, YF - 2400, Z_END], [-3200, YF - wallH, Z_SEAM], [-3200, YF - wallH, Z_END], [+1, 0, 0], { fl: FL_INVIS_QUAD, sf: SF_BOUND });
    sb.addQuad([+3200, YF - 2400, Z_END], [+3200, YF - 2400, Z_SEAM], [+3200, YF - wallH, Z_END], [+3200, YF - wallH, Z_SEAM], [-1, 0, 0], { fl: FL_INVIS_QUAD, sf: SF_BOUND });
    sb.addQuad([+3200, YF - 2400, Z_END], [-3200, YF - 2400, Z_END], [+3200, YF - wallH, Z_END], [-3200, YF - wallH, Z_END], [0, 0, -1], { fl: FL_INVIS_QUAD, sf: SF_BOUND });
    sb.addQuad([-3200, YF - 2400, Z_SEAM], [1700, YF - 2400, Z_SEAM], [-3200, YF - wallH, Z_SEAM], [1700, YF - wallH, Z_SEAM], [0, 0, +1], { fl: FL_INVIS_QUAD, sf: SF_BOUND });
    sb.addQuad([3060, YF - 2400, Z_SEAM], [3200, YF - 2400, Z_SEAM], [3060, YF - wallH, Z_SEAM], [3200, YF - wallH, Z_SEAM], [0, 0, +1], { fl: FL_INVIS_QUAD, sf: SF_BOUND });
    pushSector(sb.compile());
  }

  // 3. Twin Watertight Concave Quarter-Circle VERT Area 51 Half-Pipe QPs (West X=-2650 & East X=+2650, Z=9800..13800, R=420u!)
  const buildArea51QP = (name, lipX, faceDirX) => {
    const sb = new SectorBuilder(name);
    const R = 420, NANG = 6, ZSEGS = 4, z0 = 9800, z1 = 13800;
    const wallX = lipX - faceDirX * 550;
    const prof = [];
    for (let k = 0; k <= NANG; k++) {
      const a = (k / NANG) * (Math.PI / 2);
      prof.push([lipX + faceDirX * R * (1 - Math.cos(a)), YF - R * (1 - Math.sin(a))]);
    }
    for (let iz = 0; iz < ZSEGS; iz++) {
      const za = z0 + iz * ((z1 - z0) / ZSEGS), zb = z0 + (iz + 1) * ((z1 - z0) / ZSEGS);
      for (let k = 0; k < NANG; k++) {
        const am = ((k + 0.5) / NANG) * (Math.PI / 2);
        const nx = faceDirX * Math.cos(am), ny = -Math.sin(am);
        sb.addQuad([prof[k][0], prof[k][1], za], [prof[k][0], prof[k][1], zb], [prof[k + 1][0], prof[k + 1][1], za], [prof[k + 1][0], prof[k + 1][1], zb], [nx, ny, 0], { ti: TI_RAMP, sf: SF_VERT });
      }
      // Top coping deck flush to perimeter canyon wall
      sb.addQuad([lipX, YF - R, za], [wallX, YF - R, za], [lipX, YF - R, zb], [wallX, YF - R, zb], [0, -1, 0], { ti: TI_NEON, sf: SF_FLOOR });
    }
    // Watertight North (z0) & South (z1) side end-caps!
    for (const [ze, outZ] of [[z0, -1], [z1, +1]]) {
      sb.addQuad([wallX, YF - R, ze], [lipX, YF - R, ze], [wallX, YF, ze], [lipX, YF, ze], [0, 0, outZ], { ti: TI_WALL, sf: SF_WALL });
      for (let k = 0; k < NANG; k++) {
        sb.addTri([lipX, YF, ze], [prof[k][0], prof[k][1], ze], [prof[k + 1][0], prof[k + 1][1], ze], [0, 0, outZ], { ti: TI_WALL, sf: SF_WALL });
      }
    }
    pushSector(sb.compile());
  };
  buildArea51QP('a51_qp_west', -2650, +1);
  buildArea51QP('a51_qp_east', +2650, -1);

  // 4. Central Watertight Glowing Area 51 Alien Spine Transfer (X[-1000..+1000], Z=11600, R=280u true concave VERT!)
  {
    const sb = new SectorBuilder('a51_ufo_spine');
    const R = 280, NANG = 5, x0 = -1000, x1 = 1000, zC = 11600;
    for (const dir of [-1, +1]) {
      const lipZ = zC + dir * 24;
      const prof = [];
      for (let k = 0; k <= NANG; k++) {
        const a = (k / NANG) * (Math.PI / 2);
        prof.push([lipZ + dir * R * (1 - Math.cos(a)), YF - R * (1 - Math.sin(a))]);
      }
      for (let ix = 0; ix < 3; ix++) {
        const xa = Math.round(lerp(x0, x1, ix / 3)), xb = Math.round(lerp(x0, x1, (ix + 1) / 3));
        for (let k = 0; k < NANG; k++) {
          const am = ((k + 0.5) / NANG) * (Math.PI / 2);
          sb.addQuad([xa, prof[k][1], prof[k][0]], [xb, prof[k][1], prof[k][0]], [xa, prof[k + 1][1], prof[k + 1][0]], [xb, prof[k + 1][1], prof[k + 1][0]], [0, -Math.sin(am), dir * Math.cos(am)], { ti: TI_NEON, sf: SF_VERT });
        }
      }
      // Watertight West (x0) & East (x1) spine side end-caps!
      for (const [xe, outX] of [[x0, -1], [x1, +1]]) {
        for (let k = 0; k < NANG; k++) {
          sb.addTri([xe, YF, zC], [xe, prof[k][1], prof[k][0]], [xe, prof[k + 1][1], prof[k + 1][0]], [outX, 0, 0], { ti: TI_WALL, sf: SF_WALL });
        }
      }
    }
    sb.addQuad([x0, YF - R, zC - 24], [x1, YF - R, zC - 24], [x0, YF - R, zC + 24], [x1, YF - R, zC + 24], [0, -1, 0], { ti: TI_RAMP, sf: SF_FLOOR });
    for (const [xe, outX] of [[x0, -1], [x1, +1]]) {
      sb.addQuad([xe, YF - R, zC - 24], [xe, YF - R, zC + 24], [xe, YF, zC - 24], [xe, YF, zC + 24], [outX, 0, 0], { ti: TI_WALL, sf: SF_WALL });
    }
    pushSector(sb.compile());
  }

  // 5. Watertight Twin Launch Kickers + High Aerial UFO Tractor-Beam Catwalk & Support Pillars (Z=8600..14800!)
  {
    const sb = new SectorBuilder('a51_ufo_beam_deck');
    // North launch kicker (Z=8600..9400, rising YF -> YF-320) — sealed top, back, & both side triangles!
    sb.addQuad([-420, YF - 320, 9400], [420, YF - 320, 9400], [-420, YF, 8600], [420, YF, 8600], [0, -0.92, -0.38], { ti: TI_RAMP, sf: SF_FLOOR });
    sb.addQuad([-420, YF - 320, 9400], [420, YF - 320, 9400], [-420, YF, 9400], [420, YF, 9400], [0, 0, +1], { ti: TI_WALL, sf: SF_WALL });
    sb.addTri([-420, YF, 8600], [-420, YF - 320, 9400], [-420, YF, 9400], [-1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
    sb.addTri([+420, YF, 8600], [+420, YF - 320, 9400], [+420, YF, 9400], [+1, 0, 0], { ti: TI_WALL, sf: SF_WALL });

    // South return launch kicker (Z=14000..14800, rising YF -> YF-320) — sealed top, back, & both side triangles!
    sb.addQuad([-420, YF - 320, 14000], [420, YF - 320, 14000], [-420, YF, 14800], [420, YF, 14800], [0, -0.92, +0.38], { ti: TI_RAMP, sf: SF_FLOOR });
    sb.addQuad([-420, YF - 320, 14000], [420, YF - 320, 14000], [-420, YF, 14000], [420, YF, 14000], [0, 0, -1], { ti: TI_WALL, sf: SF_WALL });
    sb.addTri([-420, YF, 14800], [-420, YF - 320, 14000], [-420, YF, 14000], [-1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
    sb.addTri([+420, YF, 14800], [+420, YF - 320, 14000], [+420, YF, 14000], [+1, 0, 0], { ti: TI_WALL, sf: SF_WALL });

    // Elevated Glowing Alien Rail Catwalk (Z=9800..13600, Y=YF-560=-51, solid 64u thick beam + end-caps!)
    const yTop = YF - 560, yBot = yTop + 64;
    for (let k = 0; k < 4; k++) {
      const za = 9800 + k * 950, zb = za + 950;
      sb.addQuad([-240, yTop, za], [240, yTop, za], [-240, yTop, zb], [240, yTop, zb], [0, -1, 0], { ti: TI_NEON, sf: SF_FLOOR });
      sb.addQuad([-240, yBot, zb], [240, yBot, zb], [-240, yBot, za], [240, yBot, za], [0, +1, 0], { ti: TI_WALL, sf: SF_WALL });
      sb.addQuad([-240, yTop, za], [-240, yTop, zb], [-240, yBot, za], [-240, yBot, zb], [-1, 0, 0], { ti: TI_NEON, sf: SF_WALL });
      sb.addQuad([+240, yTop, zb], [+240, yTop, za], [+240, yBot, zb], [+240, yBot, za], [+1, 0, 0], { ti: TI_NEON, sf: SF_WALL });
    }
    sb.addQuad([-240, yTop, 9800], [240, yTop, 9800], [-240, yBot, 9800], [240, yBot, 9800], [0, 0, -1], { ti: TI_NEON, sf: SF_WALL });
    sb.addQuad([240, yTop, 13600], [-240, yTop, 13600], [240, yBot, 13600], [-240, yBot, 13600], [0, 0, +1], { ti: TI_NEON, sf: SF_WALL });

    // Twin Watertight Alien Support Pillars grounding the catwalk to the floor (Z=10000 & Z=13400)
    for (const zP of [10050, 13350]) {
      const px0 = -100, px1 = 100, pz0 = zP - 100, pz1 = zP + 100;
      sb.addQuad([px0, yBot, pz0], [px1, yBot, pz0], [px0, YF, pz0], [px1, YF, pz0], [0, 0, -1], { ti: TI_WALL, sf: SF_WALL });
      sb.addQuad([px1, yBot, pz1], [px0, yBot, pz1], [px1, YF, pz1], [px0, YF, pz1], [0, 0, +1], { ti: TI_WALL, sf: SF_WALL });
      sb.addQuad([px0, yBot, pz1], [px0, yBot, pz0], [px0, YF, pz1], [px0, YF, pz0], [-1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
      sb.addQuad([px1, yBot, pz0], [px1, yBot, pz1], [px1, YF, pz0], [px1, YF, pz1], [+1, 0, 0], { ti: TI_WALL, sf: SF_WALL });
    }
    pushSector(sb.compile());
  }

  // Rebuild 20x20 TAG 0x0A CWorldGrid covering ALL original skb1 + Area 51 sectors!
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
  pushTag(0x0000000A, tag0AData);
  if (tag06Data)   pushTag(0x00000006, tag06Data);
  if (tag07Data)   pushTag(0x00000007, tag07Data);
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

  const prefixBuf = Buffer.concat([headerBuf, ...allMeshBufs, ...metaParts, hashesBuf]);
  const deltaTail = prefixBuf.length - oldTailStart;
  if (deltaTail !== 0 && texRefsTail.length >= 16) {
    // Relocate embedded texture table offsets inside skb1.psx tail by exact deltaTail!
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

  const extraRails = [
    [[-2650, YF - 420, 9800], [-2650, YF - 420, 11800], [-2650, YF - 420, 13800]], // West Alien QP Coping
    [[+2650, YF - 420, 9800], [+2650, YF - 420, 11800], [+2650, YF - 420, 13800]], // East Alien QP Coping
    [[-1000, YF - 280, 11600], [0, YF - 280, 11600], [+1000, YF - 280, 11600]],    // UFO Spine Coping
    [[0, YF - 560, 9800], [0, YF - 560, 11800], [0, YF - 560, 13800]],             // High Aerial UFO Tractor-Beam Rail!
  ];

  return { buf: Buffer.concat([prefixBuf, texRefsTail]), extraRails };
}

// ============================================================================
// MAIN COMPILER DRIVER (40 WALKING NPCs + UPGRADE 20..21 + BUILD 22..29)
// ============================================================================
function buildAllSpecialWorlds() {
  console.log('=== Compilando TODAS as 10 Fases Especiais do Crash Bandicoot 3 (IDs 20..29) ===');
  const report = { walkers: [], levels: [] };

  // 1. Compile ALL 40 Authentic Walking Crash 3 Character .PSX Models (c_cr20a..c_cr29d.psx, 48x48 perceptual 4bpp, hole-free!)
  console.log('\n[1/3] Compilando 40 Personagens Andando em 3D Fiel do Crash 3 (48x48 4bpp perceptual, 16 frames Tag 0x2a)...');
  let totalWalkerBytes = 0;
  for (const w of SPECIAL_WORLDS_CATALOG) {
    for (const wk of w.walkers) {
      const outPath = path.join(WALKERS_DIR, `${wk.model}.psx`);
      const res = kit.compileCrash3WalkingCharPsx(wk.obj, wk.model, outPath, {
        targetHeight: wk.height,
        bounceAmp: wk.height > 2600 ? 85 : 105,
        rollDeg: 4.5,
        texW: 48,
        texH: 48,
        bpp: 4,
        maxVerts: 72,
        maxFaces: 96,
      });
      totalWalkerBytes += res.size;
      report.walkers.push({ id: w.id, model: wk.model, obj: wk.obj, label: wk.label, size: res.size, v: res.outVerts, origV: res.origVerts, f: res.outFaces });
    }
  }
  console.log(`  OK: ${report.walkers.length} personagens 3D compilados (${(totalWalkerBytes / 1024).toFixed(1)} KB total, media ${(totalWalkerBytes / report.walkers.length / 1024).toFixed(1)} KB/char)!`);

  // 2. Post-process v2 upgrade on ID 20 (Tomb Time) & ID 21 (Flaming Passion) + AAA Floor Polish + Compact 2P Assets!
  console.log('\n[2/3] Atualizando ID 20 (Tomb Time) & ID 21 (Flaming Passion) (4 NPCs 4bpp + Viloes G4/G5 + Chao AAA + TRG Env + 2P)...');
  for (const w of SPECIAL_WORLDS_CATALOG.filter(x => x.id === 20 || x.id === 21)) {
    const dir = (w.id === 20) ? path.join(ROOT, 'build', 'egypt') : path.join(ROOT, 'build', 'flaming_passion');
    const geoPath = path.join(dir, `${w.prefix}.psx`);
    const texPath = path.join(dir, `${w.prefix}_l.psx`);
    const objPath = path.join(dir, `${w.prefix}_o.psx`);
    const trgPath = path.join(dir, `${w.prefix}_t.trg`);
    if (!fs.existsSync(geoPath) || !fs.existsSync(texPath) || !fs.existsSync(objPath) || !fs.existsSync(trgPath)) {
      throw new Error(`Arquivos base de ${w.name} ausentes em ${dir} — rode mod_egypt_level.js / mod_flaming_passion_level.js primeiro!`);
    }
    const geoBuf = fs.readFileSync(geoPath);
    const floorTris = kit.extractFloorTriangles(geoBuf);
    const pl = WORLD_PLACEMENTS[w.id];

    // Polish opaque skateable floor slots with 2D-seamless AAA Crash 3 flagstones (preserving 100% of bespoke hero textures!)
    const floorPol = kit.polishSpecialFloorsInPlace(fs.readFileSync(texPath), geoBuf, w.id, {
      skipLIndices: w.skipFloorLIndices || [],
      tpagPrefixes: w.tpagPrefixes || (w.theme2P && w.theme2P.tpagPrefixes) || [],
    });
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_l.psx`), floorPol.buf);

    // Inject G4 Knockdown Evil Villain + G5 Spinning Evil Villain + G8 Secret Relic/Gem into _o.psx!
    const g4Spec = kit.buildCollectibleEvilVillainSpec(w.g4Villain.obj, w.g4Villain.hashName, { mode: 'g4', targetHeight: 168 });
    const g5Spec = kit.buildCollectibleEvilVillainSpec(w.g5Villain.obj, w.g5Villain.hashName, { mode: 'g5', targetHeight: 148 });
    const secSpec = kit.buildSecretColoredGemSpec(w.secretGem.hashName, w.secretGem.preset);
    const upgradedObj = kit.injectModelsAndSkyIntoObjPsx(fs.readFileSync(objPath), {
      appendModels: [g4Spec, g5Spec, secSpec],
    });
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_o.psx`), upgradedObj);

    // Compact 2P Split-Screen files matching exact vanilla 2P RAM budget (ZERO OOM panic in 2P!)
    if (w.id === 20) {
      const origP2 = kit.getOriginalWadFile('skhan_2.psx');
      const origL2 = kit.getOriginalWadFile('skhan_l2.psx');
      const origO2 = kit.getOriginalWadFile('skhan_o2.psx');
      const reskinL2 = kit.reskinLevelPsx(origL2, origP2, w.theme2P, { worldId: 20 });
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_2.psx`),  origP2);       // 173.7 KB exact vanilla 2P size (-96 KB vs Tomb!)
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_l2.psx`), reskinL2.buf); // 286.1 KB Egypt-reskinned 2P textures!
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_o2.psx`), origO2);       // 120.6 KB exact vanilla 2P objects!
    } else if (w.id === 21) {
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_o2.psx`), kit.getOriginalWadFile('sksl2_o2.psx')); // 1.4 KB exact vanilla 2P!
    }

    // Upgrade .TRG with 4 walking NPC loops + 5 G4 knockdown Evil Villains + consistent ALL-Restart env colors!
    const walkerLoops = pl.loops.map((pts, idx) => ({
      sub: 213 + idx,
      pts: pts.map(([x, z, refY], pi) => [x, kit.findFloorYStrict(floorTris, x, z, refY, 600, `ID${w.id}.loop${idx}[${pi}]`), z]),
    }));
    const g4Villains = pl.g4.map(([x, z, refY], gi) => ({
      pos: [x, kit.findFloorYStrict(floorTris, x, z, refY, 600, `ID${w.id}.g4[${gi}]`) - 62, z],
      hash: g4Spec.hash,
    }));
    const upgradedTrg = kit.upgradeTrgForSpecialLevel(fs.readFileSync(trgPath), {
      oldPrefix: w.trgPrefix,
      newPrefix: w.trgPrefix,
      walkerPreloads: w.walkers.map(wk => wk.model.toUpperCase()),
      stripOldCars: true,
      stripVanillaShatter5: true,
      keepL2: !!w.keepL2,
      keepO2: !!w.keepO2,
      walkerLoops,
      g4Villains,
      extraPickups: [],
      drawDist: w.env ? w.env.drawDist : null,
      fogBgr:   w.env ? w.env.fogBgr   : null,
      clearRgb: w.env ? w.env.clearRgb : null,
    });
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_t.trg`), upgradedTrg.buf);
    console.log(`  [${w.id}] ${w.name.padEnd(18)} v3: floorPol=${floorPol.polished} _o=${(upgradedObj.length / 1024).toFixed(1)}KB _t=${upgradedTrg.totalNodes}n (+4 NPCs 4bpp, +5 G4, 2P=${w.keepL2 ? 'L2+' : ''}${w.keepO2 ? 'O2' : 'std'})`);
    report.levels.push({ id: w.id, name: w.name, prefix: w.prefix, upgraded: true, floorPol: floorPol.polished });
  }

  // 3. Compile ALL 8 CRASH 3 SPECIAL WORLDS (IDs 22..29): Lossless Geo Opt + Exact Sky Domes + AAA Floors + Clean TRG!
  console.log('\n[3/3] Compilando 8 Fases Especiais do Crash 3 (IDs 22..29: GeoOpt + SkyDome 360 + Chao AAA + TRG Env + 3D BMPs)...');
  for (const w of SPECIAL_WORLDS_CATALOG.filter(x => x.id >= 22)) {
    const origL   = kit.getOriginalWadFile(`${w.base}_l.psx`);
    const origO   = kit.getOriginalWadFile(`${w.base}_o.psx`);
    const origGeo = kit.getOriginalWadFile(`${w.base}.psx`);
    const origP2  = kit.getOriginalWadFile(`${w.base}_2.psx`);
    const origTrg = kit.getOriginalWadFile(`${w.base}_t.trg`);

    // Stage A: 100% Lossless 3-Stage Geometry RAM Optimization (reclaims 9..50 KB Main RAM per level -> PrimBuf headroom!)
    const optGeo = kit.optimizeLevelPsxLossless(origGeo, origTrg);
    let finalGeo = optGeo.buf;
    let finalP2  = origP2;
    let extraRails = [];
    if (w.id === 27) {
      const ext = buildArea51GeometryExtension(optGeo.buf);
      const geoReskin = kit.reskinLevelPsx(ext.buf, ext.buf, w.theme, { worldId: w.id });
      finalGeo = geoReskin.buf;
      const p2Reskin = kit.reskinLevelPsx(origP2, origP2, w.theme, { worldId: w.id });
      finalP2 = p2Reskin.buf;
      extraRails = ext.extraRails;
      console.log(`  [27-GEO] skh51.psx Area 51 watertight + opt(-${(optGeo.savedBytes / 1024).toFixed(1)}KB) + embedded AAA: flr=${geoReskin.replacedFloor}, tpag=${geoReskin.replacedTpag}, grd=${geoReskin.gradedOnly}`);
    }

    // Stage B: Exact Automatic Sky Dome Detection (100% real Sky panels, 0 floor/wall overlap, vertical elevation bands!)
    const skyMap = kit.detectSkyDomeMapping(origO, origL, origGeo);

    // Stage C: AAA Crash 3 2D-Seamless Floor/World & Multi-Ring Sky Dome Reskin of _l.psx (1P) AND _l2.psx (2P)!
    const reskin = kit.reskinLevelPsx(origL, origGeo, w.theme, { skyLSpecs: skyMap.skyLSpecs, worldId: w.id });
    if (w.keepL2) {
      const origL2 = kit.getOriginalWadFile(`${w.base}_l2.psx`);
      const skyMapL2 = kit.detectSkyDomeMapping(origO, origL2, origP2);
      const reskinL2 = kit.reskinLevelPsx(origL2, origP2, w.theme, { skyLSpecs: skyMapL2.skyLSpecs, worldId: w.id });
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_l2.psx`), reskinL2.buf);
    }

    // Stage D: Replace embedded _o.psx Sky Dome panels with exact elevation slices + harmonize Sky Dome vertex RGBs!
    const skyTexMap = new Map();
    for (const [ti, band] of skyMap.skyOSpecs.entries()) {
      skyTexMap.set(ti, (tw, th) => kit.makePanoramicSkySliceRgba(tw, th, w.theme.skyStops, w.theme.skyOpts || {}, band));
    }
    const harmOpts = skyMap.skyMeshes.length ? { meshIndices: skyMap.skyMeshes, skyStops: w.theme.skyStops } : null;
    if (w.keepO2) {
      const origO2 = kit.getOriginalWadFile(`${w.base}_o2.psx`);
      const skyMapO2 = kit.detectSkyDomeMapping(origO2, origL, origP2);
      const skyTexMapO2 = new Map();
      for (const [ti, band] of skyMapO2.skyOSpecs.entries()) {
        skyTexMapO2.set(ti, (tw, th) => kit.makePanoramicSkySliceRgba(tw, th, w.theme.skyStops, w.theme.skyOpts || {}, band));
      }
      const harmO2 = skyMapO2.skyMeshes.length ? { meshIndices: skyMapO2.skyMeshes, skyStops: w.theme.skyStops } : null;
      const finalO2 = (skyTexMapO2.size || harmO2)
        ? kit.injectModelsAndSkyIntoObjPsx(origO2, { appendModels: [], replaceSkyTexMap: skyTexMapO2.size ? skyTexMapO2 : null, harmonizeSkyMeshes: harmO2 })
        : origO2;
      fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_o2.psx`), finalO2);
    }

    // Build Evil Crash 3 Villains (G4 Knockdown + G5 Spinning, 48x48 4bpp) & Faceted 3D Secret Colored Gem (G8)!
    const g4Spec  = kit.buildCollectibleEvilVillainSpec(w.g4Villain.obj, w.g4Villain.hashName, { mode: 'g4', targetHeight: 168 });
    const g5Spec  = kit.buildCollectibleEvilVillainSpec(w.g5Villain.obj, w.g5Villain.hashName, { mode: 'g5', targetHeight: 148 });
    const secSpec = kit.buildSecretColoredGemSpec(w.secretGem.hashName, w.secretGem.preset);
    const finalO  = kit.injectModelsAndSkyIntoObjPsx(origO, {
      appendModels: [g4Spec, g5Spec, secSpec],
      replaceSkyTexMap: skyTexMap.size ? skyTexMap : null,
      harmonizeSkyMeshes: harmOpts,
    });

    // STRICT solid-floor raycast for ALL grounded coordinates (throws immediately on any miss!)
    const floorTris = kit.extractFloorTriangles(finalGeo);
    const pl = WORLD_PLACEMENTS[w.id];
    const resolveY = (x, z, refY, exactY, label) =>
      exactY ? Math.round(refY) : kit.findFloorYStrict(floorTris, x, z, refY, 650, label);

    const walkerLoops = pl.loops.map((pts, idx) => ({
      sub: 213 + idx,
      pts: pts.map(([x, z, refY], pi) => [x, kit.findFloorYStrict(floorTris, x, z, refY, 650, `ID${w.id}.loop${idx}[${pi}]`), z]),
    }));
    const g4Villains = pl.g4.map(([x, z, refY], gi) => ({
      pos: [x, kit.findFloorYStrict(floorTris, x, z, refY, 650, `ID${w.id}.g4[${gi}]`) - 62, z],
      hash: g4Spec.hash,
    }));

    const extraPickups = [];
    let replaceT5 = false;
    if (pl.g5) {
      replaceT5 = true;
      pl.g5.forEach(([x, z, refY, lift, exactY], gi) => {
        const fy = resolveY(x, z, refY, exactY, `ID${w.id}.g5[${gi}]`);
        extraPickups.push({ sub: 33, pos: [x, fy - lift, z] });
      });
    }
    if (pl.crash) {
      const CRASH_SUBS = [4, 5, 6, 10, 15]; // S-K-A-T-E -> C-R-A-S-H for Crash B.!
      for (let k = 0; k < 5; k++) {
        const [x, z, refY, lift, exactY] = pl.crash[k];
        const fy = resolveY(x, z, refY, exactY, `ID${w.id}.crash[${k}]`);
        extraPickups.push({ sub: CRASH_SUBS[k], pos: [x, fy - lift, z] });
      }
    }
    if (pl.secret) {
      const [x, z, refY, lift, exactY] = pl.secret;
      const fy = resolveY(x, z, refY, exactY, `ID${w.id}.secret`);
      extraPickups.push({ sub: 16, pos: [x, fy - lift, z] });
    }
    if (pl.cash) {
      pl.cash.forEach(([sub, x, z, refY, lift, exactY], ci) => {
        const fy = resolveY(x, z, refY, exactY, `ID${w.id}.cash[${ci}]`);
        extraPickups.push({ sub, pos: [x, fy - lift, z] });
      });
    }

    // Gap ID remaps (4 live career gaps per world!)
    const gapRemap = new Map();
    if (w.origGapIds) {
      for (let k = 0; k < 4; k++) gapRemap.set(w.origGapIds[k], w.gapBase + k);
    }

    const oldTrgPfx = w.base === 'skph' ? 'SkPH' : w.base === 'skny' ? 'SkNY' : w.base === 'skss' ? 'SkSS' :
                      w.base === 'skb1' ? 'SkB1' : w.base === 'skmar' ? 'SkMar' : w.base === 'skven' ? 'SkVen' :
                      w.base === 'skbul' ? 'SkBul' : 'SkHvn';

    const finalTrg = kit.upgradeTrgForSpecialLevel(origTrg, {
      oldPrefix: oldTrgPfx,
      newPrefix: w.trgPrefix,
      walkerPreloads: w.walkers.map(wk => wk.model.toUpperCase()),
      stripOldCars: true,
      stripVanillaShatter5: true,
      disableTriggerHashes: w.id === 27 ? [0x5060165a] : [],
      keepL2: !!w.keepL2,
      keepO2: !!w.keepO2,
      walkerLoops,
      g4Villains,
      extraPickups,
      replaceExistingT5: replaceT5,
      gapRemap,
      extraRailChains: extraRails,
      drawDist: w.theme.drawDist,
      fogBgr: w.theme.fogBgr,
      clearRgb: w.theme.clearRgb,
      patchBlackRestarts: w.id === 29,
    });

    // Write compiled level files
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_t.trg`), finalTrg.buf);
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_l.psx`), reskin.buf);
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_o.psx`), finalO);
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}.psx`),   finalGeo);
    fs.writeFileSync(path.join(OUT_DIR, `${w.prefix}_2.psx`), finalP2);

    // Render genuine 3D Level Select 8bpp preview BMPs (176x48 + 212x52) from actual reskinned geometry!
    kit.renderLevelPreviewBmpPair(
      finalGeo,
      reskin.buf,
      w.theme,
      w.previewCams.rend,
      w.previewCams.levl,
      path.join(OUT_DIR, w.rendBmp),
      path.join(OUT_DIR, w.levlBmp)
    );

    console.log(`  [${w.id}] ${w.name.padEnd(18)} (${w.prefix}<-${w.base}): opt(-${(optGeo.savedBytes / 1024).toFixed(1)}KB) sky=${reskin.replacedSky}+${skyTexMap.size} flr=${reskin.replacedFloor} totTex=${reskin.replacedTpag} grd=${reskin.gradedOnly} _o=${(finalO.length / 1024).toFixed(1)}KB geo=${(finalGeo.length / 1024).toFixed(1)}KB trg=${finalTrg.totalNodes}n`);
    report.levels.push({ id: w.id, name: w.name, prefix: w.prefix, reskin, optSaved: optGeo.savedBytes, trgNodes: finalTrg.totalNodes, gaps: finalTrg.gapPatched });
  }

  console.log('\n=== COMPILACAO DAS 10 FASES ESPECIAIS CONCLUIDA COM SUCESSO ===');
  return report;
}

if (require.main === module) {
  buildAllSpecialWorlds();
}

module.exports = { SPECIAL_WORLDS_CATALOG, buildAllSpecialWorlds, OUT_DIR, WALKERS_DIR };
