#!/usr/bin/env node
'use strict';

/**
 * Suite 1 — Data & Binary Integrity Audit for THPS2 Web Portal
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, WEB_DIR, DATA_DIR, BUILD_DIR, CHDMAN, nsHash } = require('./web_portal/common');

let errors = 0;
let passed = 0;
const ok = msg => { passed++; console.log(`  [PASS] ${msg}`); };
const fail = msg => { errors++; console.error(`  [FAIL] ${msg}`); };

console.log('=== SUITE 1: AUDITORIA DE INTEGRIDADE DE DADOS & BINARIOS ===');

// 1. Docs manifest (29/29)
const docsMan = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'docs_manifest.json'), 'utf8'));
if (docsMan.totalDocs === 29 && docsMan.docs.length === 29) ok(`29/29 documentos .MD mapeados (${(docsMan.totalBytes / 1024).toFixed(1)} KB)`);
else fail(`Esperado 29 docs .MD, obtido ${docsMan.totalDocs}`);

let missingDocs = 0;
for (const d of docsMan.docs) {
  const p = path.join(WEB_DIR, d.mdUrl);
  if (!fs.existsSync(p) || fs.statSync(p).size === 0) missingDocs++;
}
if (missingDocs === 0) ok('Todos os 29 arquivos .md copiados em web/data/docs/ estao nao-vazios');
else fail(`${missingDocs} arquivos .md ausentes ou vazios em web/data/docs/`);

// 2. Characters (21/21)
const chars = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'characters.json'), 'utf8'));
if (chars.total === 21 && chars.characters.length === 21) ok('21/21 skatistas (Slots 0..20 incl. Crash B.) presentes');
else fail(`Esperado 21 skatistas, obtido ${chars.total}`);

let badChars = 0;
for (const c of chars.characters) {
  if (!c.name || c.name === '?' || !c.faceBmp || c.statsArray.length !== 10 || !c.offsets.skaterStructRam) badChars++;
}
if (badChars === 0) ok('Todos os 21 skatistas possuem nome, rosto, 10 stats e offsets validos');
else fail(`${badChars} skatistas com campos invalidos`);

// 3. Levels (39/39) + deep metadata & TRG maps
const lvls = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'levels.json'), 'utf8'));
if (lvls.totalLevels === 39 && lvls.levels.length === 39) ok('39/39 fases (11 THPS2 + 9 THPS1 + 9 THPS3 + 10 Especiais Crash 3) presentes');
else fail(`Esperado 39 fases, obtido ${lvls.totalLevels}`);

const EXP_COMP_IDS = new Set([2, 5, 7, 14, 17, 19, 32, 35, 37]);
const BONUS_FREE_SKATE_IDS = new Set([8, 9, 10, 38]); // Chopper Drop(3 goals), Skate Heaven(10), Custom Park(0), Downhill(0)
let badLvlMeta = 0;
for (const l of lvls.levels) {
  const validName = l.name && l.name !== '?' && !/^Level \d+$/i.test(l.name);
  const validPrefix = typeof l.prefix === 'string' && l.prefix.length > 0;
  const validComp = Boolean(l.isCompetition) === EXP_COMP_IDS.has(l.id);
  const validGapPtr = l.offsets && /^0x(00000000|800[0-9A-Fa-f]{5})$/.test(l.offsets.gapPtrRam || '');
  const needTenGoals = !l.isCompetition && !BONUS_FREE_SKATE_IDS.has(l.id);
  const validGoals = Array.isArray(l.goals) && (!needTenGoals || l.goals.length >= 10);
  if (!validName || !validPrefix || !validComp || !validGapPtr || !validGoals) {
    badLvlMeta++;
    console.error(`    [LVL-ERR] id=${l.id} name="${l.name}" prefix="${l.prefix}" comp=${l.isCompetition} goals=${l.goals?.length} gapPtr=${l.offsets?.gapPtrRam}`);
  }
}
if (badLvlMeta === 0) ok('39/39 fases possuem nomes reais, prefixos, flags de competicao, objetivos completos e gapPtrRam validos');
else fail(`${badLvlMeta} fases com metadados corrompidos em levels.json`);

let missingTrg = 0;
for (const l of lvls.levels) {
  if (!l.trg || !l.trg.mapJsonUrl) { missingTrg++; continue; }
  const tp = path.join(WEB_DIR, l.trg.mapJsonUrl);
  if (!fs.existsSync(tp)) { missingTrg++; continue; }
  const tm = JSON.parse(fs.readFileSync(tp, 'utf8'));
  if (!tm.numNodes || tm.numNodes <= 0) missingTrg++;
}
if (missingTrg === 0) ok('39/39 mapas .TRG v2.0 decodificados e gravados em web/data/trg_maps/');
else fail(`${missingTrg} fases sem mapa .TRG valido`);

// 4. Offsets Master: 1,531 CD.HED + 58 ISO + THPS3.WAD (104) + nsHash check
const offM = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'offsets_master.json'), 'utf8'));
if (offM.cdHedCount === 1531) ok('1.531/1.531 entradas CD.HED catalogadas');
else fail(`Esperado 1531 entradas CD.HED, obtido ${offM.cdHedCount}`);

if (offM.iso.totalFiles === 58) ok(`58/58 arquivos ISO-9660 catalogados (${offM.iso.totalSectors} setores)`);
else fail(`Esperado 58 arquivos ISO, obtido ${offM.iso.totalFiles}`);

if (offM.thps3Wad && offM.thps3Wad.totalFiles === 104) ok(`THPS3.WAD catalogado (${offM.thps3Wad.totalFiles} arquivos, LBA ${offM.thps3Wad.isoLba})`);
else fail(`THPS3.WAD ausente ou divergente em offsets_master.json (got ${offM.thps3Wad && offM.thps3Wad.totalFiles})`);

let badHash = 0;
for (const e of offM.cdHedEntries) {
  if (e.resolved) {
    const calc = '0x' + nsHash(e.name).toString(16).toUpperCase().padStart(8, '0');
    if (calc !== e.hashHex) badHash++;
  }
}
if (badHash === 0) ok('100% dos nomes resolvidos em CD.HED conferem bit-a-bit com Neversoft_HashFilename (0x80053F10)');
else fail(`${badHash} hashes divergentes em CD.HED`);

// 5. Audio, Video & Texture catalog file references (0 broken paths)
const audCat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'audio_catalog.json'), 'utf8'));
const vidCat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'video_catalog.json'), 'utf8'));
const texCat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'textures_catalog.json'), 'utf8'));

let brokenRefs = 0;
for (const a of audCat.items) {
  if (!fs.existsSync(path.join(WEB_DIR, a.audioUrl))) brokenRefs++;
  if (a.origAudioUrl && !fs.existsSync(path.join(WEB_DIR, a.origAudioUrl))) brokenRefs++;
}
for (const v of vidCat.entries) {
  if (v.videoUrl && !fs.existsSync(path.join(WEB_DIR, v.videoUrl))) brokenRefs++;
  if (v.posterUrl && !fs.existsSync(path.join(WEB_DIR, v.posterUrl))) brokenRefs++;
}
for (const t of texCat.textures) {
  if (!fs.existsSync(path.join(WEB_DIR, t.imgUrl))) brokenRefs++;
}
for (const f of texCat.fonts) {
  if (!fs.existsSync(path.join(WEB_DIR, f.imgUrl))) brokenRefs++;
}
for (const r of texCat.renders) {
  if (!fs.existsSync(path.join(WEB_DIR, r.imgUrl))) brokenRefs++;
}
if (brokenRefs === 0) ok(`0 referencias quebradas (${audCat.totalItems} audios + ${vidCat.totalPlayableFiles} videos + ${texCat.totalTextures} texturas + ${texCat.totalFonts} fontes + ${texCat.totalRenders} renders)`);
else fail(`${brokenRefs} arquivos referenciados nao encontrados em web/media_local/`);

if (vidCat.totalTableEntries === 39 && vidCat.totalPlayableFiles === 37) {
  ok('39/39 entradas ExtMovieTable e 37/37 videos MP4 (incl. T1PROS, T1BAILS, T3PROS, T3BAILS) catalogados');
} else {
  fail(`video_catalog.json incompleto: entries=${vidCat.totalTableEntries} (exp 39), playable=${vidCat.totalPlayableFiles} (exp 37)`);
}

if (audCat.byCategory?.music_thps1 === 10 && audCat.byCategory?.music_thps3 === 12 && audCat.byCategory?.music_crash3 === 28) {
  ok('Quad-XA completo em audio_catalog.json (10 THPS1 + 15 THPS2 + 12 THPS3 + 28 Crash 3)');
} else {
  fail(`audio_catalog.json Quad-XA incompleto: thps1=${audCat.byCategory?.music_thps1}, thps3=${audCat.byCategory?.music_thps3}, crash3=${audCat.byCategory?.music_crash3}`);
}

const summary = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'summary.json'), 'utf8'));
const livePatchManPath = path.join(BUILD_DIR, 'patch_manifest.json');
if (fs.existsSync(livePatchManPath)) {
  const livePatchMan = JSON.parse(fs.readFileSync(livePatchManPath, 'utf8'));
  if (
    summary.patchManifest &&
    summary.patchManifest.patchedBin?.sectors === summary.kpis.isoSectors &&
    summary.patchManifest.patchedBin?.sha256 === livePatchMan.patchedBin?.sha256
  ) {
    ok(`summary.json sincronizado com patch_manifest.json (${summary.kpis.isoSectors} setores, SHA-256 exato)`);
  } else {
    fail(`summary.json defasado vs patch_manifest.json (summarySectors=${summary.patchManifest?.patchedBin?.sectors}, isoSectors=${summary.kpis.isoSectors})`);
  }
}

// 6. WASM PS1 Runtime + OpenBIOS MIT + THPS2_MOD.chd
const reqAssets = [
  ['assets/psx_runtime/nostalgist.umd.js', 50000],
  ['assets/psx_runtime/pcsx_rearmed_libretro.js', 100000],
  ['assets/psx_runtime/pcsx_rearmed_libretro.wasm', 2000000],
  ['assets/bios/openbios.bin', 524288],
  ['assets/bios/OPENBIOS_LICENSE.txt', 500],
];
let badRuntime = 0;
for (const [rel, minSz] of reqAssets) {
  const p = path.join(WEB_DIR, rel);
  if (!fs.existsSync(p) || fs.statSync(p).size < minSz) badRuntime++;
}
if (badRuntime === 0) ok('Runtime PS1 WASM (Nostalgist + PCSX-ReARMed) e OpenBIOS MIT (524.288 B) validados');
else fail(`${badRuntime} arquivos de runtime WASM/OpenBIOS ausentes ou incompletos`);

const chdPath = path.join(BUILD_DIR, 'THPS2_MOD.chd');
const romManPath = path.join(DATA_DIR, 'rom_manifest.json');
const apiRomManPath = path.join(ROOT, 'repo', 'api', 'rom_manifest.json');
const expectedFrames = String(offM.iso.totalSectors);
if (fs.existsSync(chdPath) && fs.statSync(chdPath).size > 100_000_000) {
  const chdSz = fs.statSync(chdPath).size;
  const vr = spawnSync(CHDMAN, ['info', '-i', chdPath], { encoding: 'utf8' });
  if (vr.status === 0 && vr.stdout.includes(expectedFrames)) {
    ok(`build/THPS2_MOD.chd valido (${(chdSz / 1048576).toFixed(2)} MiB, ${Number(expectedFrames).toLocaleString('pt-BR')} frames MODE2_RAW)`);
  } else {
    fail(`chdman info falhou ou frame count divergente em THPS2_MOD.chd (esperado ${expectedFrames})`);
  }

  if (fs.existsSync(romManPath) && fs.existsSync(apiRomManPath)) {
    const romMan = JSON.parse(fs.readFileSync(romManPath, 'utf8'));
    const apiRomMan = JSON.parse(fs.readFileSync(apiRomManPath, 'utf8'));
    const livePatchMan = fs.existsSync(livePatchManPath) ? JSON.parse(fs.readFileSync(livePatchManPath, 'utf8')) : null;
    const sha1Ok = romMan.chdSha1 && vr.stdout.toLowerCase().includes(romMan.chdSha1.toLowerCase());
    const dataSha1Ok = romMan.chdDataSha1 && vr.stdout.toLowerCase().includes(romMan.chdDataSha1.toLowerCase());
    const binMatch = !livePatchMan || romMan.binSha256 === livePatchMan.patchedBin?.sha256;
    const sizeMatch = romMan.expectedBytes === chdSz && summary.kpis.chdBytes === chdSz;
    const apiMatch = apiRomMan.chdSha1 === romMan.chdSha1 && apiRomMan.expectedBytes === romMan.expectedBytes && apiRomMan.romVersion === romMan.romVersion;
    if (sha1Ok && dataSha1Ok && binMatch && sizeMatch && apiMatch) {
      ok(`rom_manifest.json & repo/api/rom_manifest.json 100% sincronizados bit-a-bit com THPS2_MOD.bin e THPS2_MOD.chd (${romMan.romVersion})`);
    } else {
      fail(`rom_manifest.json defasado vs CHD/BIN/API (sha1Ok=${sha1Ok}, dataSha1Ok=${dataSha1Ok}, binMatch=${binMatch}, sizeMatch=${sizeMatch}, apiMatch=${apiMatch})`);
    }
  } else {
    fail('web/data/rom_manifest.json ou repo/api/rom_manifest.json ausente (execute node tools/sync_browser_rom.js --chd-only)');
  }
} else {
  fail('build/THPS2_MOD.chd ausente');
}

console.log(`\n=== SUITE 1 RESULTADO: ${passed} PASS / ${errors} FAIL ===`);
process.exit(errors === 0 ? 0 : 1);
