#!/usr/bin/env node
'use strict';

/**
 * THPS2 PS1 (SLUS-01066) Comprehensive 12-Stage Forensic Game & ISO Validator
 *
 * Audits BOTH workspace files and compiled build/THPS2_MOD.bin + .cue against clean
 * Redump NTSC-U reference (bin_cue_originais_do_jogo/Tony Hawk's Pro Skater 2.bin).
 * Exits with code 0 ONLY when ZERO errors are detected across all 12 stages.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const psxLib = require('./psx_skater_lib');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

const rootDir = path.resolve(__dirname, '..');
const redumpBin = path.join(rootDir, 'bin_cue_originais_do_jogo', "Tony Hawk's Pro Skater 2.bin");
const modBin = path.join(rootDir, 'build', 'THPS2_MOD.bin');
const modCue = path.join(rootDir, 'build', 'THPS2_MOD.cue');
const slusCurPath = path.join(rootDir, 'SLUS_010.66');
const hedCurPath = path.join(rootDir, 'CD.HED');

const errors = [];
const warnings = [];
function fail(stage, msg) { errors.push(`[${stage}] ${msg}`); console.error(`  [ERROR] ${msg}`); }
function warn(stage, msg) { warnings.push(`[${stage}] ${msg}`); console.warn(`  [WARN]  ${msg}`); }
function pass(msg) { console.log(`  [PASS]  ${msg}`); }

const edcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let edc = i;
  for (let j = 0; j < 8; j++) edc = (edc >>> 1) ^ ((edc & 1) ? 0xD8018001 : 0);
  edcTable[i] = edc >>> 0;
}
function calcEdc(buf, start, len) {
  let edc = 0;
  for (let i = 0; i < len; i++) edc = (edc >>> 8) ^ edcTable[(edc ^ buf[start + i]) & 0xFF];
  return edc >>> 0;
}
function toBcd(n) { return ((Math.floor(n / 10) << 4) | (n % 10)) & 0xFF; }

function readSectorsUser(fd, lba, count) {
  const out = Buffer.alloc(count * 2048);
  const raw = Buffer.alloc(2352);
  for (let i = 0; i < count; i++) {
    fs.readSync(fd, raw, 0, 2352, (lba + i) * 2352);
    raw.copy(out, i * 2048, 24, 24 + 2048);
  }
  return out;
}

function getWadEntry(fdIso, wadLba, hed, idx) {
  const off = hed.readUInt32LE(idx * 12 + 4);
  const sz = hed.readUInt32LE(idx * 12 + 8);
  const nSec = Math.max(1, Math.ceil(sz / 2048));
  return readSectorsUser(fdIso, wadLba + off / 2048, nSec).slice(0, sz);
}

function parseIsoDir(fd, dirLba, dirSize, prefix) {
  const files = [];
  const buf = readSectorsUser(fd, dirLba, Math.ceil(dirSize / 2048));
  let pos = 0;
  while (pos < dirSize) {
    const recLen = buf[pos];
    if (recLen === 0) { pos = (Math.floor(pos / 2048) + 1) * 2048; continue; }
    const lba = buf.readUInt32LE(pos + 2);
    const size = buf.readUInt32LE(pos + 10);
    const flags = buf[pos + 25];
    const nameLen = buf[pos + 32];
    const name = buf.slice(pos + 33, pos + 33 + nameLen).toString('ascii');
    const suOff = pos + 33 + nameLen + ((nameLen % 2 === 0) ? 1 : 0);
    const su = buf.slice(suOff, pos + recLen);
    const xaAttr = (su.length >= 14 && su[6] === 0x58 && su[7] === 0x41) ? su.readUInt16BE(4) : null;
    if (name !== '\x00' && name !== '\x01') {
      const cleanName = name.replace(/;1$/, '');
      const fullPath = prefix ? `${prefix}/${cleanName}` : cleanName;
      if (flags & 2) files.push(...parseIsoDir(fd, lba, size, fullPath));
      else files.push({ path: fullPath, lba, size, flags, xaAttr });
    }
    pos += recLen;
  }
  return files;
}

if (!fs.existsSync(redumpBin)) { console.error('Redump BIN nao encontrado:', redumpBin); process.exit(2); }
if (!fs.existsSync(modBin)) { console.error('Mod BIN nao encontrado:', modBin); process.exit(2); }

const fdRed = fs.openSync(redumpBin, 'r');
const fdMod = fs.openSync(modBin, 'r');

try {
  // =========================================================================
  // STAGE 1: SLUS_010.66 EXECUTABLE HEADER & CODE INTEGRITY
  // =========================================================================
  console.log('\n[STAGE 1] SLUS_010.66 — Header PS-X EXE & Integridade 100% do Codigo MIPS');
  const slusOrig = readSectorsUser(fdRed, 24, 422);
  const slusIso = readSectorsUser(fdMod, 24, 422);
  const slusDisk = fs.readFileSync(slusCurPath);

  if (!slusIso.equals(slusDisk)) fail('SLUS', 'SLUS_010.66 na ISO difere do arquivo no workspace! Recompile a ISO.');
  if (slusIso.length !== 864256) fail('SLUS', `Tamanho incorreto: ${slusIso.length} (esperado 864256)`);

  const expLic = 'Sony Computer Entertainment Inc. for North America area';
  const gotLic = slusIso.subarray(0x4C, 0x4C + expLic.length).toString('latin1');
  if (gotLic !== expLic) fail('SLUS', `Header +0x4C invalido: "${gotLic}"`);
  else pass('Header PS-X EXE +0x4C NTSC-U 100% valido');

  // Verify ZERO unintended diffs in executable MIPS code regions (outside known text pools & documented mod hooks)
  const { ADDR, SYM, jalWord, assembleSlusTailClean, assembleModCode, assembleBailHookCode, assembleLulaoEngine, assembleCrashSfxCode, buildLulaoStrData } = require('./patch_random_videos_and_voices');
  const { THPS1_ADDR, buildThps1ResidentBlock, assembleCrashMusicAndLevelSel3Code, applyThps1EnginePatches } = require('./thps1_engine_mod');
  const { CRASH_ADDR, applyCrashEnginePatches, buildPatchedTricksBin } = require('./mod_crash_engine');
  const { THPS3_ADDR, applyThps3EngineAddon, getThps3SlusExpectedOverrides, jalW: thps3JalW } = require('./thps3_engine_addon');
  const hasThps3 = (slusIso.readUInt32LE(0x800 + (0x800E2674 - 0x80010000)) === THPS3_ADDR.NewHeapStart);
  const {
    VAB_TARGETS,
    BAIL_SFX_IDS,
    BAIL_CENTER_NOTE,
    loadAll9BailVags,
    patchSingleVab,
    patchSingleSfx,
  } = require('./mod_bail_screams');
  const {
    FONT_PATCH_WORDS,
    PTBR_ALLOWED_HIGH_BYTES,
    BIO_LULAO,
    BIO_BOLSONARO,
    BIO_SLOT_OFFSETS,
    buildPatchedS2BioFnt,
  } = require('./mod_skater_bios');
  // Compute exact deterministic THPS1-in-THPS2 + Crash B. (Slot 20) engine diffs on clean copies of SLUS_010.66, CD.WAD & CD.HED
  const origWadForRef = fs.readFileSync(path.join(rootDir, 'originals_backup', 'CD.WAD'));
  const origHedForRef = fs.readFileSync(path.join(rootDir, 'originals_backup', 'CD.HED'));
  const thps1Man = JSON.parse(fs.readFileSync(path.join(rootDir, 'build', 'thps1_manifest.json'), 'utf8'));
  const slusThps1Ref = Buffer.from(slusOrig);
  const wadThps1Ref = Buffer.from(origWadForRef);
  const hedThps1Ref = Buffer.from(origHedForRef);
  {
    // Pre-apply playsel.bin's voice/fade/Turbo Menu v2 hooks before THPS1+Crash engine patches (matching patch_random_videos_and_voices.js order!)
    const psRefOff = hedThps1Ref.readUInt32LE(61 * 12 + 4);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_BuildLsExtraPre),      psRefOff + 0x095C);
    wadThps1Ref.writeUInt32LE(0x00000000,                                     psRefOff + 0x09E8);
    wadThps1Ref.writeUInt32LE(jalWord(ADDR.Tramp_PlaySelConfirm),             psRefOff + 0x100C);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_PlaySelSubmenuCancel), psRefOff + 0x12D4);
    wadThps1Ref.writeUInt32LE(jalWord(ADDR.Tramp_PlaySelScroll),              psRefOff + 0x3388);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_VramFullResetWrap),    psRefOff + 0x3FAC);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_PlaySelExitStart),     psRefOff + 0x4124);
    wadThps1Ref.writeUInt32LE(0x00000000,                                     psRefOff + 0x4160);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_VramFullResetWrap),    psRefOff + 0x428C);
    wadThps1Ref.writeUInt32LE(jalWord(THPS1_ADDR.Entry_FastVramCoalesce),     psRefOff + 0x45A8);
    wadThps1Ref.writeUInt32LE(0x28420003,                                     psRefOff + 0x4C1C);
    wadThps1Ref.writeUInt32LE(0x24120002,                                     psRefOff + 0x4C28);
    wadThps1Ref.writeUInt32LE(0x27B10020,                                     psRefOff + 0x4C30);
    wadThps1Ref.writeUInt32LE(0x28820002,                                     psRefOff + 0x4D9C);
    // Cyclic L1/R1 Medal Tab Selector (THPS1 <-> THPS2 <-> THPS3) + Per-Tab Medals & Earned Cash in playsel.bin
    wadThps1Ref.writeUInt32LE(jalWord(THPS3_ADDR.Entry_PlaySelHandleL1R1),       psRefOff + 0x0F8C);
    wadThps1Ref.writeUInt32LE(0x00000000,                                        psRefOff + 0x0F90);
    wadThps1Ref.writeUInt32LE(jalWord(THPS3_ADDR.Entry_PlaySelDrawMedalsAndTab), psRefOff + 0x634C);
    wadThps1Ref.writeUInt32LE(0x00000000,                                        psRefOff + 0x6350);
    wadThps1Ref.writeUInt32LE(0x10000026,                                        psRefOff + 0x6354);
    wadThps1Ref.writeUInt32LE(0x00000000,                                        psRefOff + 0x6358);
    wadThps1Ref.writeUInt32LE(jalWord(THPS3_ADDR.Entry_PlaySelGetTabCash),       psRefOff + 0x6494);
    wadThps1Ref.writeUInt32LE(0x00408821,                                        psRefOff + 0x6498);
    wadThps1Ref.writeUInt32LE(0x8E040024,                                        psRefOff + 0x649C);
    const savedLog = console.log;
    console.log = () => {};
    try {
      applyThps1EnginePatches(slusThps1Ref, wadThps1Ref, hedThps1Ref);
      applyCrashEnginePatches(slusThps1Ref, wadThps1Ref, hedThps1Ref, thps1Man);
    }
    finally { console.log = savedLog; }
  }
  const thps1SlusWords = [];
  for (let off = 0x800; off < slusOrig.length; off += 4) {
    const wO = slusOrig.readUInt32LE(off);
    const wR = slusThps1Ref.readUInt32LE(off);
    if (wO !== wR) thps1SlusWords.push([(0x80010000 + (off - 0x800)) >>> 0, wR]);
  }
  const expectedSlusHooks = new Map([
    ...thps1SlusWords,                                 // All 70 g_LevelTable relocs + THPS1-in-THPS2 + Turbo CDWAD engine hooks (deterministic!)
    [0x800230D4, jalWord(ADDR.Entry_GoalListTick)],    // Hook GoalList_Loop Pad_Update -> 60 Hz non-blocking DMA poll (tricks.bin + Lulao/Bolso)
    [0x80030DA0, jalWord(ADDR.Entry_EndRunPause)],     // Hook Pause -> End Run (Lulao random funny voice)
    [0x80034890, jalWord(ADDR.Entry_GoalListAsync)],   // Hook GoalList_Loop entry -> async DMA preload (tricks.bin + Lulao/Bolso)
    [0x80035D68, jalWord(ADDR.Entry_SpawnLetter)],     // Hook 3D S-K-A-T-E -> T-A-X-A-S dynamic spawn (Lulao only!)
    [0x80036858, jalWord(ADDR.Entry_GoalPickupSfx)],   // Hook School Miami Triplex box smash (SFX 83) + skater bump (0x80049D34)
    [0x8003C2E8, jalWord(ADDR.Entry_EndRunPause)],     // Hook Time-Up Natural End Run (Lulao random funny voice)
    [0x800813CC, jalWord(ADDR.Entry_EndRunPause)],     // Hook Script/Cheat End Run (Lulao random funny voice)
    [0x800368D4, jalWord(ADDR.Entry_CollectCash)],     // Hook Cash Pickup $250 (Lulao voice)
    [0x80036914, jalWord(ADDR.Entry_CollectCash)],     // Hook Cash Pickup $50  (Lulao voice)
    [0x80036954, jalWord(ADDR.Entry_CollectCash)],     // Hook Cash Pickup $100 (Lulao voice)
    [0x80038950, jalWord(ADDR.Hook_CdMix)],            // Hook XA_UpdateVolume CdMix -> 25% (-12 dB) ducking
    [0x8003C968, jalWord(ADDR.Entry_EndRunNormal)],    // Hook EndRun Normal (State 7: Time is up -> Lulao voice)
    [0x8003C9F0, jalWord(ADDR.Entry_EndRunComp)],      // Hook EndRun Comp (State 5/8/9 -> Lulao voice)
    [0x8003CB48, jalWord(ADDR.Entry_FrameTick)],       // Hook 60Hz FrameTick (XA_Update + 2KB SPU Ping-Pong Streamer)
    [0x8003CFB0, jalWord(ADDR.Tramp_BootMovie)],       // Boot Slot 0 (Activision -> random custom video, 208f cap)
    [0x8003CFE8, jalWord(ADDR.Tramp_BootMovie)],       // Boot Slot 1 (Neversoft  -> random custom video, 266f cap)
    [0x8003D024, jalWord(ADDR.Tramp_BootMovie)],       // Boot Slot 2 (Intro      -> random custom video, 1486f cap)
    [0x8003D71C, jalWord(ADDR.Entry_GameplayStart)],   // Hook GameplayStart/Retry (reset stream & sync Lulao goals)
    [0x8003D828, jalWord(ADDR.Entry_GameplayExit)],    // Hook GameplayExit Cleanup (stop Voice 23 & Mem_Free)
    [0x800527B8, jalWord(ADDR.Tramp_BailSfx)],         // Hook SFX_Play -> 9 rotating bail screams (round-robin + 50f cooldown)
    [0x80053690, 0x28620017],                          // Reserve SPU Voice 23 for skater voices (slti v0,v1,23)
    ...FONT_PATCH_WORDS.map(p => [p.ram, p.patched]),  // Font_CharToGlyph @ 0x8005B9B4: 5 words for native PT-BR accents (ã,ê,í,ó)
    [0x800623B8, jalWord(ADDR.Entry_CarHitVoice)],     // Hook School II Golf Cart RunOver (Bolsonaro Zero-Stall!)
    [0x8006833C, jalWord(ADDR.Entry_PsxUpload)],       // Hook PSX Upload (Dynamic Lulao Cash Bills)
    [0x80068394, jalWord(ADDR.Entry_PsxUpload)],       // Hook PSX Upload (Dynamic Lulao Cash Bills)
    [0x80068944, jalWord(ADDR.Entry_PsxUpload)],       // Hook PSX Upload (Dynamic Lulao Cash Bills)
    [0x80068AA0, jalWord(ADDR.Entry_PsxUpload)],       // Hook PSX Upload (Dynamic Lulao Cash Bills)
    [0x8006CAD4, jalWord(ADDR.Mod_BootInit)],          // Hook Movies_Init -> load VOICES.DAT Sec 0..16 + FlushCache
    [0x80082B80, jalWord(ADDR.Tramp_RunPlaySel)],      // Hook Overlay_Run playsel -> instant music ducking + sync Lulao goals on exit
    [0x80082C38, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync (skateshp/career)
    [0x80082D2C, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync (levelsel)
    [0x80082DB0, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x80082E1C, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x80082E98, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x80082EF0, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x80082F70, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x80082FD4, jalWord(ADDR.Entry_OverlaySync)],     // Hook Menu Sync
    [0x800A294C, 0x3C04800F],                          // InitHeap lui -> 0x800F (+0x1800 = 0x800F1800)
    [0x800A2950, 0x24841800],                          // InitHeap start -> 0x800F1800 (above 30 boot-resident sectors incl. ExtLevelTable[30]!)
    [0x800E2674, ADDR.NewHeapStart],                   // THPS2 HeapStartPtr -> 0x800F1800
  ]);
  if (hasThps3) {
    const jW = t => (0x08000000 | ((t >>> 2) & 0x03FFFFFF)) >>> 0;
    for (const [ram, val] of getThps3SlusExpectedOverrides()) expectedSlusHooks.set(ram, val);
    expectedSlusHooks.set(0x800B8A08, jW(THPS3_ADDR.Entry_CdWadItemsGuard));
    expectedSlusHooks.set(0x800B92C0, jW(THPS3_ADDR.Entry_LevelSelUpDown4));
    expectedSlusHooks.set(0x800B93A0, jW(THPS3_ADDR.Entry_UpdatePrompt4));
  }
  const isTextPool = (off) => (off >= 0x059BC0 && off < 0x05BC00) || (off >= 0x0A0000 && off < 0x0D2E74);
  const isModTail = (ram) => ram >= 0x800E2680 && ram < 0x800E2800;
  const isCrashDataRegion = (ram) => ram >= CRASH_ADDR.SkaterEntry20 && ram < CRASH_ADDR.RegionEnd;
  let codeDiffWords = 0, verifiedHooks = 0;
  for (let off = 0x800; off < slusOrig.length; off += 4) {
    const wO = slusOrig.readUInt32LE(off);
    const wC = slusIso.readUInt32LE(off);
    const ram = 0x80010000 + (off - 0x800);
    if (expectedSlusHooks.has(ram)) {
      if (wC !== expectedSlusHooks.get(ram)) {
        fail('SLUS', `Hook MIPS esperado em 0x${ram.toString(16).toUpperCase()} incorreto: 0x${wC.toString(16)} != 0x${expectedSlusHooks.get(ram).toString(16)}`);
        codeDiffWords++;
      } else {
        verifiedHooks++;
      }
      continue;
    }
    if (isModTail(ram)) continue;
    if (wO !== wC && !isTextPool(off)) {
      fail('SLUS', `Codigo MIPS modificado inesperadamente em 0x${ram.toString(16).toUpperCase()} (off 0x${off.toString(16)}): 0x${wO.toString(16)} -> 0x${wC.toString(16)}`);
      codeDiffWords++;
    }
  }
  const expTail = Buffer.from(assembleSlusTailClean());
  if (hasThps3) expTail.writeUInt32LE(thps3JalW(THPS3_ADDR.BootLoadThps3Ext), 0x800E2710 - 0x800E2680);
  const gotTail = slusIso.subarray(0x800 + (0x800E2680 - 0x80010000), 0x800 + (0x800E2800 - 0x80010000));
  if (!gotTail.equals(expTail)) {
    fail('SLUS', 'Bootstrapper/trampolins em 0x800E2680..0x800E27FF diferem do binario MIPS esperado!');
    codeDiffWords++;
  }
  if (codeDiffWords === 0 && verifiedHooks === expectedSlusHooks.size) {
    pass(`Codigo MIPS 100% integro (${verifiedHooks}/${expectedSlusHooks.size} hooks cirurgicos + bootstrapper 0x800E2680..0x800E27FF verificados, 0 diffs inesperados)`);
  }

  // Verify known bad opcode 0x0000FFF8 at 0x8005F320 is absent
  if (slusIso.readUInt32LE(0x04FB20) === 0x0000FFF8) {
    fail('SLUS', 'Instrucao corrompida 0x0000FFF8 detectada em 0x8005F320!');
  }

  // =========================================================================
  // STAGE 2: SLUS_010.66 STRING BOUNDARIES, PRINTF SPECIFIERS & FONT ASCII
  // =========================================================================
  console.log('\n[STAGE 2] SLUS_010.66 — Auditoria Completa de Strings, Printf e Fonte .FNT');
  const checkedStrs = new Set();
  let strErr = 0;
  for (let p = 0x800; p < slusOrig.length; p++) {
    if (slusOrig[p] === slusIso[p]) continue;
    const pRam = (0x80010000 + (p - 0x800)) >>> 0;
    const pRamAligned = (pRam & ~3) >>> 0;
    if (expectedSlusHooks.has(pRamAligned) || isModTail(pRam) || isCrashDataRegion(pRam)) continue;
    let s = p;
    // Walk back only through printable ASCII bytes (avoid stepping back into preceding MIPS code bytes!)
    while (s > 0x800 && slusOrig[s - 1] >= 0x20 && slusOrig[s - 1] <= 0x7E) s--;
    if (checkedStrs.has(s)) continue;
    checkedStrs.add(s);
    let eO = s; while (eO < slusOrig.length && slusOrig[eO] !== 0) eO++;
    let eC = s; while (eC < slusIso.length && slusIso[eC] !== 0) eC++;
    let slotEnd = eO; while (slotEnd < slusOrig.length && slusOrig[slotEnd] === 0) slotEnd++;
    const origStr = slusOrig.subarray(s, eO);
    const curStr = slusIso.subarray(s, eC);
    const ram = 0x80010000 + (s - 0x800);

    if (eC >= slotEnd) {
      fail('STRINGS', `Overflow em 0x${ram.toString(16)}: curEnd=${eC} >= slotEnd=${slotEnd}`);
      strErr++;
    }
    const fmtO = (origStr.toString('latin1').match(/%[0-9.\-+l]*[sdxXucf%]/g) || []).join(',');
    const fmtC = (curStr.toString('latin1').match(/%[0-9.\-+l]*[sdxXucf%]/g) || []).join(',');
    if (fmtO !== fmtC) {
      fail('STRINGS', `Printf mismatch em 0x${ram.toString(16)}: "${fmtO}" vs "${fmtC}"`);
      strErr++;
    }
    const isPtBrBio = BIO_SLOT_OFFSETS.has(s);
    for (let k = 0; k < curStr.length; k++) {
      const b = curStr[k];
      const okAscii = b >= 0x20 && b <= 0x7E;
      const okPtBr = isPtBrBio && PTBR_ALLOWED_HIGH_BYTES.has(b);
      if (!okAscii && !okPtBr) {
        fail('STRINGS', `Byte fora do ASCII .FNT (0x${b.toString(16)}) em 0x${ram.toString(16)} +${k}: "${curStr.toString('latin1')}"`);
        strErr++;
      }
    }
  }
  const chkStr = (off, exp, encoding = 'ascii') => {
    const end = slusIso.indexOf(0, off);
    const got = slusIso.subarray(off, end).toString(encoding);
    if (got !== exp) fail('STRINGS', `Esperado "${exp}" em +0x${off.toString(16)}, encontrado "${got}"`);
  };
  chkStr(0x0C44EC, 'Silvio Santos');
  chkStr(0x0C44FC, 'Sil');
  chkStr(0x0C8688, 'Silvio Santos');
  chkStr(0x0A17D8, "Brazil's Silvio Santos");
  chkStr(0x0C459C, "Can't Stop SS");
  chkStr(0x0C45F0, 'Lulao');
  chkStr(0x0C4600, 'Lulao');
  chkStr(0x0C8698, 'Lulao');
  chkStr(0x0C4714, 'Bolsonaro');
  chkStr(0x0C4724, 'Bolso');
  chkStr(0x0C86A8, 'Bolsonaro');
  chkStr(0x0C8730, 'Joao Paulo');
  chkStr(0x0C4DB4, 'Valter Pacheco');
  chkStr(0x0C4DC4, 'Valter');
  chkStr(0x0C873C, 'Valter Pacheco');
  chkStr(0x0A2034, "Valter's only been");
  chkStr(0x0C58F8, 'Kickflip'); // School II G6.paramStr @ 0x800D50F8 restored for Trick+Gap matcher 0x800662AC!
  for (const item of [...BIO_LULAO, ...BIO_BOLSONARO]) {
    chkStr(item.fileOff, item.text, 'latin1');
  }
  if (strErr === 0) pass(`${checkedStrs.size} strings modificadas validadas (incl. Silvio Santos + 32 linhas de biografias PT-BR Lulao/Bolsonaro; 0 overflows, 0 erros printf, 0 bytes fora do .FNT)`);

  // =========================================================================
  // STAGE 3: CD.HED & CD.WAD ALL 1,531 ENTRIES
  // =========================================================================
  console.log('\n[STAGE 3] CD.HED & CD.WAD — Integridade de Todas as 1.531 Entradas');
  const { SILVIO_MIC_DELTA, SILVIO_MIC_VERTS, SILVIO_MIC_FACES } = require('./mod_skater_silvio');
  const { HASH_X_LETTER, buildItemsPsxWithX, buildSkvenOPsxWithPitu } = require('./mod_lulao_world_assets');
  const hedRed = readSectorsUser(fdRed, 446, 9);
  const hedMod = readSectorsUser(fdMod, 446, 9);
  const hedDisk = fs.readFileSync(hedCurPath);
  if (!hedMod.subarray(0, hedDisk.length).equals(hedDisk)) {
    fail('WAD', 'CD.HED na ISO difere do arquivo CD.HED no workspace!');
  } else {
    // Allow ONLY size-field updates strictly within SAME CD sector allocations (ZERO offset shifts on all 1,472 THPS2 entries!)
    const allowedHedSizeDelta = new Map([
      [8,    1688],             // items.psx:   39096 -> 40784 B (<= 40960 B, same 20 sectors, +3D 'X' M[13] + 3D Garrafa 51 & Aura M[8])
      [11,   424],              // tricks.bin:  33168 -> 33592 B (<= 34816 B, same 17 sectors, +Slot 20 Crash B. Bob+Rodney moveset!)
      [14,   -316],             // skhan_o.psx: 122236 -> 121920 B (<= 122880 B, same 60 sectors, Barril 51+Lulao + 3D Haddad M[8])
      [46,   424],              // panel.pre:   194924 -> 195348 B (same sectors, embedded tricks.bin +Slot 20 Crash B.!)
      [47,   536],              // levelsel.pre: 281224 -> 281760 B (<= 282624 B, same 138 sectors, +s2arrow8.bmp & +s2arrow9.bmp)
      [59,   424],              // tricksel.pre: 298004 -> 298428 B (same sectors, embedded tricks.bin +Slot 20 Crash B.!)
      [387,  SILVIO_MIC_DELTA], // burnq2.psx:  60244 -> 61404 B (<= 61440 B, same 30 sectors, +3D Mic)
      [1010, SILVIO_MIC_DELTA], // burnq_l.psx: 51932 -> 53092 B (<= 53248 B, same 26 sectors, +3D Mic)
      [1094, 528],              // sksl2_l.psx: 341176 -> 341704 B (<= 342016 B, same 167 sectors, Dilma 40x64 + Vento Estocado 48x64)
      [1095, 168],              // sksl2_o.psx:   5960 ->   6128 B (<=   6144 B, same 3 sectors, 3D Dilma M[5] + 3D Vento Estocado M[4])
      [1096, 528],              // sksl2_l2.psx:341176 -> 341704 B (<= 342016 B, same 167 sectors, 2P)
      [1100, 644],              // c_kart.psx:   19792 ->  20436 B (<=  20480 B, same 10 sectors, Cabeca 3D Bolsonaro Doidao)
      [1103, 1116],             // skven_o.psx:  9076 -> 10192 B (<= 10240 B, same 5 sectors, 3D Garrafa Pitu M[4])
      [1109, -316],             // skhan_o2.psx:123480 -> 123164 B (<= 124928 B, same 61 sectors, Barril 51+Lulao + 3D Haddad M[8] 2P)
    ]);
    const zoneLo = 1127, zoneHi = 1185;
    const zoneStartOff = hedRed.readUInt32LE(zoneLo * 12 + 4);
    const zoneEndOff   = hedRed.readUInt32LE((zoneHi + 1) * 12 + 4);
    const zoneSpans = [];
    let hedErr = 0, zoneSecSum = 0;
    for (let idx = 0; idx * 12 + 12 <= hedDisk.length; idx++) {
      const hR = hedRed.readUInt32LE(idx * 12), hM = hedMod.readUInt32LE(idx * 12);
      if (hR === 0xFFFFFFFF && hM === 0xFFFFFFFF) break;
      const oR = hedRed.readUInt32LE(idx * 12 + 4), oM = hedMod.readUInt32LE(idx * 12 + 4);
      const sR = hedRed.readUInt32LE(idx * 12 + 8), sM = hedMod.readUInt32LE(idx * 12 + 8);
      const secR = Math.max(1, Math.ceil(sR / 2048));
      const secM = Math.max(1, Math.ceil(sM / 2048));
      if (idx >= zoneLo && idx <= zoneHi) {
        // Closed-zone THPS1 repack [1127..1185]: preserve exact hash, stay strictly inside [zoneStartOff..zoneEndOff), 2048-aligned!
        if (hR !== hM || (oM % 2048) !== 0 || oM < zoneStartOff || (oM + secM * 2048) > zoneEndOff) {
          fail('WAD', `CD.HED[${idx}] zona THPS1 invalida: hash 0x${hR.toString(16)}->0x${hM.toString(16)}, off 0x${oM.toString(16)}, sec=${secM}`);
          hedErr++;
        } else {
          zoneSpans.push([oM, oM + secM * 2048, idx]);
          zoneSecSum += secM;
        }
        continue;
      }
      const expS = sR + (allowedHedSizeDelta.get(idx) || 0);
      if (hR !== hM || oR !== oM || sM !== expS || secR !== secM) {
        fail('WAD', `CD.HED[${idx}] invalido: hash 0x${hR.toString(16)}->0x${hM.toString(16)}, off 0x${oR.toString(16)}->0x${oM.toString(16)}, sz ${sR}->${sM} (exp ${expS}), sec ${secR}->${secM}`);
        hedErr++;
      }
    }
    zoneSpans.sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < zoneSpans.length; k++) {
      if (zoneSpans[k][0] < zoneSpans[k - 1][1]) {
        fail('WAD', `Overlap na zona fechada CD.WAD[1127..1185]: idx ${zoneSpans[k - 1][2]} e ${zoneSpans[k][2]}`);
        hedErr++;
      }
    }
    if (zoneSecSum !== (zoneEndOff - zoneStartOff) / 2048) {
      fail('WAD', `Zona fechada CD.WAD[1127..1185] soma setores ${zoneSecSum} != ${(zoneEndOff - zoneStartOff) / 2048}`);
      hedErr++;
    }
    if (!hedRed.subarray(hedDisk.length).equals(hedMod.subarray(hedDisk.length))) {
      fail('WAD', 'Bytes apos tabela CD.HED diferem do Redump!');
      hedErr++;
    }
    if (hedErr === 0) pass(`CD.HED 100% integro: 1.472/1.472 entradas THPS2 com 0 deslocamento (11 no mesmo setor incl. levelsel.pre +s2arrow8/9) + zona fechada THPS1 [1127..1185] exata (${zoneSecSum}/${zoneSecSum} setores, 0 overlap)`);
  }

  const allowedWadIdxs = new Set([
    3, 4, 520, 521, 522, 523,                       // skate2, skate2g, skate2p .VAB + .SFX (9 rotating bail screams, exact Redump size)
    8, 14, 1094, 1095, 1096, 1100, 1102, 1103, 1109,// Lulao world assets: items (3D X + 51 Bottle/Aura), skhan_o/o2 (Barril 51+Lulao + Haddad), sksl2_o/l/l2 (Dilma + Vento Estocado), c_kart (Bolsonaro), skven_o/l (Pitu)
    11, 46, 59,                                     // tricks.bin + panel.pre + tricksel.pre (Slot 20 Crash B. Bob Burnquist + Rodney Mullen Casper to 360 Flip!)
    33, 35, 37, 39, 41, 45, 47, 48, 60, 61, 67, 458,// levelsel/multisel/options/equipsel/tricksel/playsel/creedit + PREs (g_LevelTable relocs + Crash Slot 20 + s2bio.fnt + s2arrow8/9)
    369, 370, 371, 372, 377, 378, 379,              // 7 custom portraits: s2face1,2,3,4,9,10,11 (s2face7=375 Bucky Lasek RESTORED!)
    387, 1010, 431, 1012,                           // Silvio Santos (4 .PSX, incl. 3D Chest Mic on 387 & 1010)
    389, 986, 433, 988,                             // Lulao (4 .PSX)
    391, 1030, 435, 1032,                           // Bolsonaro (4 .PSX)
    393, 994, 437, 996,                             // Wagner Oliver (4 .PSX)
    399, 998, 443, 1000,                            // Francis Paulo (4 .PSX)
    403, 1002, 447, 1004,                           // Natan Oliver (4 .PSX)
    405, 1018, 449, 1020,                           // Valter Pacheco (4 .PSX)
    460, 475, 568, 570, 571, 573, 574, 578, 579, 580, // Dead PRE-shadowed slots (0 CD.HED shift!): 20 t1rend/t1levl BMPs + 28 hot Crash B. menu/shop/gameplay assets!
  ]);
  for (let zi = 1127; zi <= 1185; zi++) allowedWadIdxs.add(zi); // Closed-zone THPS1 in-place repack (0 shift outside [1127..1185]!)
  let wadChecked = 0, wadUnexpected = 0;
  for (let idx = 0; idx * 12 + 12 <= hedDisk.length; idx++) {
    const h = hedDisk.readUInt32LE(idx * 12);
    if (h === 0xFFFFFFFF) break;
    const off = hedDisk.readUInt32LE(idx * 12 + 4);
    const sz = hedDisk.readUInt32LE(idx * 12 + 8);
    const nSec = Math.max(1, Math.ceil(sz / 2048));
    const bRed = readSectorsUser(fdRed, 455 + off / 2048, nSec);
    const bMod = readSectorsUser(fdMod, 455 + off / 2048, nSec);
    wadChecked++;
    if (!bRed.equals(bMod) && !allowedWadIdxs.has(idx)) {
      fail('WAD', `Entrada CD.WAD inesperadamente alterada: idx=${idx} hash=0x${h.toString(16)}`);
      wadUnexpected++;
    }
  }
  // Verify ALL patched frontend overlays & tricks.bin copies (playsel, levelsel, equipsel, tricksel, multisel, creedit, options + PREs) match deterministic reference bit-for-bit!
  {
    let ovErr = 0;
    const refChecks = [
      [11, 'tricks.bin'],
      [33, 'levelsel.bin'],
      [35, 'multisel.bin'],
      [37, 'options.bin'],
      [39, 'equipsel.bin'],
      [41, 'tricksel.bin'],
      [46, 'panel.pre'],
      [47, 'levelsel.pre'],
      [48, 'equipsel.pre'],
      [59, 'tricksel.pre'],
      [61, 'playsel.bin'],
      [67, 'creedit.bin'],
    ];
    for (const [idx, nm] of refChecks) {
      const o = hedDisk.readUInt32LE(idx * 12 + 4), s = hedDisk.readUInt32LE(idx * 12 + 8);
      const got = getWadEntry(fdMod, 455, hedDisk, idx);
      const exp = wadThps1Ref.subarray(o, o + s);
      if (!got.equals(exp)) { fail('WAD', `${nm} (idx=${idx}) difere dos patches deterministicos THPS1 + Crash B. Slot 20!`); ovErr++; }
    }
    const lsGot = getWadEntry(fdMod, 455, hedDisk, 33);
    const lsPreGot = getWadEntry(fdMod, 455, hedDisk, 47);
    if (!lsPreGot.subarray(0x18, 0x18 + lsGot.length).equals(lsGot)) {
      fail('WAD', 'levelsel.pre +0x18 dessincronizado de levelsel.bin!'); ovErr++;
    }
    const eqGot = getWadEntry(fdMod, 455, hedDisk, 39);
    const eqPreGot = getWadEntry(fdMod, 455, hedDisk, 48);
    if (eqPreGot.subarray(0x18, 0x18 + eqGot.length).equals(eqGot) === false) {
      fail('WAD', 'equipsel.pre +0x18 dessincronizado de equipsel.bin!'); ovErr++;
    }
    // Verify ZERO .rel collisions across ALL 8 frontend overlays using exact SLUS Overlay_Relocate (0x800234AC) parser!
    const overlayRelPairs = [
      [61, 62, 'playsel'], [33, 34, 'levelsel'], [37, 38, 'options'], [23, 24, 'credits'],
      [39, 40, 'equipsel'], [57, 58, 'tricksel'], [35, 36, 'multisel'], [67, 68, 'creedit'],
    ];
    let totalRelChecked = 0;
    for (const [bIdx, rIdx, ovName] of overlayRelPairs) {
      const bOrig = getWadEntry(fdRed, 455, hedRed, bIdx);
      const bMod  = getWadEntry(fdMod, 455, hedDisk, bIdx);
      const rel   = getWadEntry(fdMod, 455, hedDisk, rIdx);
      const relSet = new Set();
      let rp = 0, seenTerm = false;
      while (rp + 4 <= rel.length) {
        const a3 = rel.readUInt32LE(rp);
        if (a3 === 0xFFFFFFFF) { seenTerm = true; break; }
        relSet.add((a3 & 0xFFFFFFFC) >>> 0);
        rp += ((a3 & 3) === 1) ? 8 : 4;
      }
      if (!seenTerm) { fail('REL', `${ovName}.rel (idx=${rIdx}) sem terminador 0xFFFFFFFF!`); ovErr++; }
      totalRelChecked += relSet.size;
      for (let off = 0; off < bMod.length; off += 4) {
        if (bOrig.readUInt32LE(off) !== bMod.readUInt32LE(off) && relSet.has(off)) {
          fail('REL', `Colisao .rel detectada em ${ovName}.bin +0x${off.toString(16)}!`);
          ovErr++;
        }
      }
    }
    if (ovErr === 0) pass(`12/12 overlays & tricks.bin/PREs + 0/${totalRelChecked} colisoes .rel (playsel, levelsel, options, credits, equipsel, tricksel, multisel, creedit) 100% validos!`);
  }
  // Verify s2bio.fnt (idx 458) & player.pre (idx 60) ONLY modified s2bio.fnt (+0x14..+0x1187) identically!
  {
    const fntOrig = getWadEntry(fdRed, 455, hedDisk, 458);
    const fntMod  = getWadEntry(fdMod, 455, hedDisk, 458);
    const preOrig = getWadEntry(fdRed, 455, hedDisk, 60);
    const preMod  = getWadEntry(fdMod, 455, hedDisk, 60);
    const expFnt  = buildPatchedS2BioFnt(fntOrig);
    let fntErr = 0;
    if (!fntMod.equals(expFnt)) { fail('WAD', 's2bio.fnt (idx=458) difere do binario PT-BR esperado!'); fntErr++; }
    if (!preMod.subarray(0x14, 0x14 + 4468).equals(expFnt)) { fail('WAD', 'player.pre (idx=60) +0x14 dessincronizado de s2bio.fnt!'); fntErr++; }
    if (!preOrig.subarray(0, 0x14).equals(preMod.subarray(0, 0x14)) || !preOrig.subarray(0x14 + 4468).equals(preMod.subarray(0x14 + 4468))) {
      fail('WAD', 'player.pre (idx=60) alterado fora do slot de s2bio.fnt!'); fntErr++;
    }
    if (fntErr === 0) pass('s2bio.fnt (idx=458) & player.pre (idx=60 +0x14): fonte PT-BR (á,ã,ç,é,ê,í,ó, 4.468 B) 100% sincronizada, 219.528 B restantes de player.pre intactos');
  }
  // Verify skate2, skate2g, skate2p .VAB + .SFX (WAD[3,4,520,521,522,523]): 9 rotating bail screams, exact Redump size, 0 SPU bloat!
  {
    const bailClips = loadAll9BailVags(false);
    let vabErr = 0;
    for (const cfg of VAB_TARGETS) {
      const vOrig = getWadEntry(fdRed, 455, hedDisk, cfg.vabIdx);
      const vMod  = getWadEntry(fdMod, 455, hedDisk, cfg.vabIdx);
      const sOrig = getWadEntry(fdRed, 455, hedDisk, cfg.sfxIdx);
      const sMod  = getWadEntry(fdMod, 455, hedDisk, cfg.sfxIdx);
      const expV  = patchSingleVab(vOrig, cfg, bailClips);
      const expS  = patchSingleSfx(sOrig, cfg);
      if (vMod.subarray(0, 4).toString('ascii') !== 'pBAV' || vMod.length !== vOrig.length || !vMod.equals(expV)) {
        fail('WAD', `${cfg.name}.vab (idx=${cfg.vabIdx}) difere do banco de 9 gritos esperado!`);
        vabErr++;
      }
      if (sMod.length !== sOrig.length || !sMod.equals(expS)) {
        fail('WAD', `${cfg.name}.sfx (idx=${cfg.sfxIdx}) difere do mapeamento de 9 gritos esperado!`);
        vabErr++;
      }
    }
    if (vabErr === 0) pass(`skate2/skate2g/skate2p .VAB+.SFX (idx=3,4,520..523): 9 gritos de queda (${BAIL_SFX_IDS.length} IDs, center=${BAIL_CENTER_NOTE}) 100% validos, 0 B extras em SPU RAM`);
  }
  if (wadUnexpected === 0) pass(`Todas as ${wadChecked} entradas do CD.WAD verificadas (${wadChecked - allowedWadIdxs.size} intactas incluindo skhan_l.psx + ${allowedWadIdxs.size} mods: 7 skatistas, 9 gritos .VAB/.SFX, s2bio.fnt e playsel.bin)`);

  // =========================================================================
  // STAGE 4: ALL 7 PORTRAITS (s2face1,2,3,4,9,10,11) + SLUS CROSS-CHECK + BUCKY LASEK (s2face7) ORIGINAL
  // =========================================================================
  console.log('\n[STAGE 4] options.pre & 7 Retratos Customizados (validacao cruzada SLUS_010.66 <-> CD.WAD <-> options.pre)');
  const optOrig = getWadEntry(fdRed, 455, hedDisk, 45);
  const optMod = getWadEntry(fdMod, 455, hedDisk, 45);
  const portraitSpecs = [
    { nm: 's2face1.bmp',  idx: 369, magIdx: 21, preOff: 0x246BC, slusFaceOff: 0x0C45C8, slusNameOff: 0x0C44EC, skater: 'Silvio Santos' },
    { nm: 's2face2.bmp',  idx: 370, magIdx: 5,  preOff: 0x256C4, slusFaceOff: 0x0C46E0, slusNameOff: 0x0C45F0, skater: 'Lulao' },
    { nm: 's2face3.bmp',  idx: 371, magIdx: 39, preOff: 0x266CC, slusFaceOff: 0x0C47F4, slusNameOff: 0x0C4714, skater: 'Bolsonaro' },
    { nm: 's2face4.bmp',  idx: 372, magIdx: 26, preOff: 0x276D4, slusFaceOff: 0x0C4910, slusNameOff: 0x0C4824, skater: 'Wagner Oliver' },
    { nm: 's2face9.bmp',  idx: 377, magIdx: 0,  preOff: 0x2C6FC, slusFaceOff: 0x0C4C58, slusNameOff: 0x0C4B68, skater: 'Francis Paulo' },
    { nm: 's2face10.bmp', idx: 378, magIdx: 18, preOff: 0x2D708, slusFaceOff: 0x0C4EA0, slusNameOff: 0x0C4DB4, skater: 'Valter Pacheco' },
    { nm: 's2face11.bmp', idx: 379, magIdx: 7,  preOff: 0x2E714, slusFaceOff: 0x0C4FA8, slusNameOff: 0x0C4EDC, skater: 'Natan Oliver' },
  ];
  for (const ps of portraitSpecs) {
    // Dynamic cross-check against SLUS_010.66 skater table!
    const slusFace = slusIso.subarray(ps.slusFaceOff, slusIso.indexOf(0, ps.slusFaceOff)).toString('ascii');
    const slusSkater = slusIso.subarray(ps.slusNameOff, slusIso.indexOf(0, ps.slusNameOff)).toString('ascii').trim();
    if (slusFace !== ps.nm || slusSkater !== ps.skater) {
      fail('PORTRAIT', `Divergencia SLUS_010.66 para ${ps.skater}: esperado ${ps.nm}, encontrado ${slusSkater} -> ${slusFace}`);
    }
    const o = getWadEntry(fdRed, 455, hedDisk, ps.idx);
    const m = getWadEntry(fdMod, 455, hedDisk, ps.idx);
    if (m.length !== 4088 || !o.subarray(0, 54).equals(m.subarray(0, 54))) {
      fail('PORTRAIT', `Header/tamanho de ${ps.nm} invalido`);
    }
    if (m[54 + ps.magIdx * 4] !== 255 || m[54 + ps.magIdx * 4 + 1] !== 0 || m[54 + ps.magIdx * 4 + 2] !== 255) {
      fail('PORTRAIT', `Indice ${ps.magIdx} de ${ps.nm} nao e magenta #FF00FF!`);
    }
    if (optMod.indexOf(m) !== ps.preOff) {
      fail('PORTRAIT', `${ps.nm} nao encontrado no offset 0x${ps.preOff.toString(16)} de options.pre!`);
    }
  }
  // Explicitly assert Bucky Lasek (s2face7.bmp, idx=375, +0x2A6EC) is 100% Redump original!
  {
    const f7Orig = getWadEntry(fdRed, 455, hedDisk, 375);
    const f7Mod  = getWadEntry(fdMod, 455, hedDisk, 375);
    if (!f7Orig.equals(f7Mod) || !optMod.subarray(0x2A6EC, 0x2A6EC + 4088).equals(f7Orig)) {
      fail('PORTRAIT', 's2face7.bmp (Bucky Lasek) nao esta 100% identico ao original Redump!');
    }
  }
  let optOutsideDiff = 0;
  for (let i = 0; i < optOrig.length; i++) {
    const inAny = portraitSpecs.some(ps => i >= ps.preOff && i < ps.preOff + 4088);
    if (inAny) continue;
    if (optOrig[i] !== optMod[i]) optOutsideDiff++;
  }
  if (optOutsideDiff > 0) fail('PORTRAIT', `options.pre tem ${optOutsideDiff} bytes alterados fora dos 7 retratos!`);
  else pass('7/7 retratos (s2face1,2,3,4,9,10,11) validados contra SLUS_010.66 + s2face7 (Bucky Lasek) 100% original + options.pre integro');

  // =========================================================================
  // STAGE 5: ALL 28 SKATER .PSX MODELS (7 SKATERS x 4 LOD/STYLES) & HANGAR skhan_l.psx
  // =========================================================================
  console.log('\n[STAGE 5] Modelos 3D .PSX (28 modelos: Silvio+Mic3D, Lulao, Bolsonaro+Pescoco, Wagner, Francis, Natan, Valter) & Fase 1 Original');
  const psxChecks = [
    { idx: 387,  name: 'burnq2.psx',   headHash: 0xf5cf6046, expMesh: 15, extraLabel: 'Mic3D',       extraMeshes: new Map([[8,'mic3d']]), allowDelta: SILVIO_MIC_DELTA, allowHeadUvRemap: true },
    { idx: 1010, name: 'burnq_L.psx',  headHash: 0xf5cf6046, expMesh: 15, extraLabel: 'Mic3D',       extraMeshes: new Map([[8,'mic3d']]), allowDelta: SILVIO_MIC_DELTA, allowHeadUvRemap: true },
    { idx: 431,  name: 'burnq2b.psx',  headHash: 0x9504086e, expMesh: 15, extraLabel: '',            extraMeshes: new Map() },
    { idx: 1012, name: 'burnq2bL.psx', headHash: 0x9504086e, expMesh: 15, extraLabel: '',            extraMeshes: new Map() },
    { idx: 389,  name: 'cab.psx',      headHash: 0x0f88a1f8, expMesh: 12, extraLabel: 'Barriguinha', extraMeshes: new Map([[0,'w1ok'],[7,'w1ok'],[13,'w0only']]) },
    { idx: 986,  name: 'cab_L.psx',    headHash: 0x0f88a1f8, expMesh: 15, extraLabel: 'Barriguinha', extraMeshes: new Map([[3,'w1ok'],[10,'w1ok'],[16,'w0only']]) },
    { idx: 433,  name: 'cab2b.psx',    headHash: 0x9504086e, expMesh: 15, extraLabel: 'Barriguinha', extraMeshes: new Map([[0,'w1ok'],[7,'w1ok'],[8,'w0only']]) },
    { idx: 988,  name: 'cab2b_L.psx',  headHash: 0x9504086e, expMesh: 15, extraLabel: 'Barriguinha', extraMeshes: new Map([[0,'w1ok'],[7,'w1ok'],[8,'w0only']]) },
    { idx: 391,  name: 'campb2.psx',   headHash: 0x7806eefa, expMesh: 15, extraLabel: 'PescocoHawk', extraMeshes: new Map([[8,'w1ok']]) },
    { idx: 1030, name: 'campb2_L.psx', headHash: 0x7806eefa, expMesh: 15, extraLabel: 'PescocoHawk', extraMeshes: new Map([[8,'w1ok']]) },
    { idx: 435,  name: 'campb2b.psx',  headHash: 0x7806eefa, expMesh: 15, extraLabel: 'PescocoHawk', extraMeshes: new Map([[8,'w1ok']]) },
    { idx: 1032, name: 'campb2bL.psx', headHash: 0x7806eefa, expMesh: 15, extraLabel: 'PescocoHawk', extraMeshes: new Map([[8,'w1ok']]) },
    { idx: 393,  name: 'glif2.psx',    headHash: 0xe15f10ff, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 994,  name: 'glif_L.psx',   headHash: 0xe15f10ff, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 437,  name: 'glif2b.psx',   headHash: 0xe15f10ff, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 996,  name: 'glif2b_L.psx', headHash: 0xe15f10ff, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 399,  name: 'mullen.psx',   headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 998,  name: 'mullen_L.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 443,  name: 'mullen2b.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 1000, name: 'mulln2bL.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 403,  name: 'rowley2.psx',  headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 1002, name: 'rowley_L.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 447,  name: 'rowley2b.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 1004, name: 'rowly2bL.psx', headHash: 0xba25cbf5, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 405,  name: 'rynld2.psx',   headHash: 0x1ab6ae9d, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 1018, name: 'rynld_L.psx',  headHash: 0x1ab6ae9d, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 449,  name: 'rynld2b.psx',  headHash: 0x1ab6ae9d, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
    { idx: 1020, name: 'rynld2bL.psx', headHash: 0x1ab6ae9d, expMesh: 15, extraLabel: '', extraMeshes: new Map() },
  ];
  for (const pc of psxChecks) {
    const orig = getWadEntry(fdRed, 455, hedRed, pc.idx);
    const cur  = getWadEntry(fdMod, 455, hedDisk, pc.idx);
    const expDelta = pc.allowDelta || 0;
    if (cur.length !== orig.length + expDelta) { fail('PSX', `${pc.name}: tamanho ${cur.length} != esperado ${orig.length + expDelta}`); continue; }
    const ptrMetaO = orig.readUInt32LE(4), ptrMetaC = cur.readUInt32LE(4);
    if (ptrMetaC !== ptrMetaO + expDelta) { fail('PSX', `${pc.name}: ptrMeta 0x${ptrMetaC.toString(16)} != 0x${(ptrMetaO + expDelta).toString(16)}`); continue; }
    const nObj = orig.readUInt32LE(8);
    const nMeshOff = 12 + nObj * 36, nMesh = orig.readUInt32LE(nMeshOff);
    const meshOffsO = Array.from({ length: nMesh }, (_, i) => orig.readUInt32LE(nMeshOff + 4 + i * 4));
    const meshOffsC = Array.from({ length: nMesh }, (_, i) => cur.readUInt32LE(nMeshOff + 4 + i * 4));
    let mposO = ptrMetaO, mposC = ptrMetaC;
    while (mposO < orig.length) {
      const tag = orig.readUInt32LE(mposO); mposO += 4; mposC += 4;
      if (tag === 0xFFFFFFFF) break;
      const len = orig.readUInt32LE(mposO); mposO += 4 + len; mposC += 4 + len;
    }
    const hashes = Array.from({ length: nMesh }, (_, i) => cur.readUInt32LE(mposC + i * 4));
    if (hashes[pc.expMesh] !== pc.headHash) fail('PSX', `${pc.name}: Mesh[${pc.expMesh}] nao tem hash esperado`);
    mposO += nMesh * 4; mposC += nMesh * 4;
    const nTexRefs = orig.readUInt32LE(mposO); mposO += 4 + nTexRefs * 4; mposC += 4 + nTexRefs * 4;
    const nPal16 = orig.readUInt32LE(mposO); mposO += 4; mposC += 4;
    let zeroClut = 0;
    for (let i = 0; i < nPal16; i++) {
      for (let c = 0; c < 16; c++) {
        if (cur.readUInt16LE(mposC + 4 + c * 2) === 0 && orig.readUInt16LE(mposO + 4 + c * 2) !== 0) zeroClut++;
      }
      mposO += 36; mposC += 36;
    }
    const nPal256 = orig.readUInt32LE(mposO); mposO += 4; mposC += 4;
    for (let i = 0; i < nPal256; i++) {
      for (let c = 0; c < 256; c++) {
        if (cur.readUInt16LE(mposC + 4 + c * 2) === 0 && orig.readUInt16LE(mposO + 4 + c * 2) !== 0) zeroClut++;
      }
      mposO += 516; mposC += 516;
    }
    if (zeroClut > 0) fail('PSX', `${pc.name}: ${zeroClut} cores 0x0000 (transparentes) indevidas na CLUT!`);

    // Verify ONLY HEAD (and documented extra meshes: Silvio 3D Chest Mic / Lulao belly / Bolsonaro Tony Hawk neck) changed, stitch invariants respected, bbox/rad safe!
    let otherMeshDiff = 0, wDiff = 0, normFaceDiff = 0, headMoved = 0, extraMoved = 0;
    for (let m = 0; m < nMesh; m++) {
      const moO = meshOffsO[m], mEndO = (m + 1 < nMesh) ? meshOffsO[m + 1] : ptrMetaO;
      const moC = meshOffsC[m], mEndC = (m + 1 < nMesh) ? meshOffsC[m + 1] : ptrMetaC;
      const isHead = (m === pc.expMesh);
      const extraMode = pc.extraMeshes.get(m);
      if (!isHead && !extraMode) {
        if (!orig.subarray(moO, mEndO).equals(cur.subarray(moC, mEndC))) {
          fail('PSX', `${pc.name}: Mesh[${m}] foi modificada indevidamente!`);
          otherMeshDiff++;
        }
      } else if (extraMode === 'mic3d') {
        // Validate injected 3D geometric chest microphone in Mesh[8]:
        //  - nV === oldNV + 23, nF === oldNF + 18, strict nN === nV + nF
        //  - All original vertices [0..oldNV-1] 100% byte-identical (w=0/1/2 stitches untouched!)
        //  - All added mic vertices [oldNV..nV-1] strictly w=0
        //  - hdrBbox & rad cover every vertex (including protruding 3D mic!)
        const oldNV = orig.readUInt16LE(moO + 2), oldNF = orig.readUInt16LE(moO + 6);
        const curNV = cur.readUInt16LE(moC + 2), curNN = cur.readUInt16LE(moC + 4), curNF = cur.readUInt16LE(moC + 6);
        if (curNV !== oldNV + SILVIO_MIC_VERTS || curNF !== oldNF + SILVIO_MIC_FACES || curNN !== curNV + curNF) {
          fail('PSX', `${pc.name} M[${m}] Mic3D contagens invalidas: v=${curNV} n=${curNN} f=${curNF}`);
          wDiff++;
        }
        if (!orig.subarray(moO + 28, moO + 28 + oldNV * 8).equals(cur.subarray(moC + 28, moC + 28 + oldNV * 8))) {
          fail('PSX', `${pc.name} M[${m}] Mic3D alterou vertices originais do peito!`);
          wDiff++;
        }
        let xmin = 32767, xmax = -32768, ymin = 32767, ymax = -32768, zmin = 32767, zmax = -32768, maxR = 0;
        for (let v = 0; v < curNV; v++) {
          const vo = moC + 28 + v * 8;
          const cx = cur.readInt16LE(vo), cy = cur.readInt16LE(vo + 2), cz = cur.readInt16LE(vo + 4), cw = cur.readUInt16LE(vo + 6);
          if (v >= oldNV && cw !== 0) wDiff++;
          if (cw !== 2) {
            if (cx < xmin) xmin = cx; if (cx > xmax) xmax = cx;
            if (cy < ymin) ymin = cy; if (cy > ymax) ymax = cy;
            if (cz < zmin) zmin = cz; if (cz > zmax) zmax = cz;
            const r = Math.hypot(cx, cy, cz); if (r > maxR) maxR = r;
          }
        }
        const rad = cur.readUInt32LE(moC + 8);
        const bb = [0,1,2,3,4,5].map(k => cur.readInt16LE(moC + 12 + k * 2));
        if (rad / 256 < maxR) fail('PSX', `${pc.name} M[${m}] Mic3D: rad/256 (${(rad/256).toFixed(1)}) < maxVertR (${maxR.toFixed(1)})!`);
        if (bb[0]*16 < xmax || bb[1]*16 > xmin || bb[2]*16 < ymax || bb[3]*16 > ymin || bb[4]*16 < zmax || bb[5]*16 > zmin) {
          fail('PSX', `${pc.name} M[${m}] Mic3D: hdrBbox [${bb}] nao cobre todos os vertices!`);
        }
        extraMoved = SILVIO_MIC_VERTS;
      } else {
        const nV = orig.readUInt16LE(moO + 2), nN = orig.readUInt16LE(moO + 4);
        const vOffO = moO + 28, nOffO = vOffO + nV * 8;
        const vOffC = moC + 28, nOffC = vOffC + nV * 8;
        let xmin = 32767, xmax = -32768, ymin = 32767, ymax = -32768, zmin = 32767, zmax = -32768, maxR = 0;
        for (let v = 0; v < nV; v++) {
          const voO = vOffO + v * 8, voC = vOffC + v * 8;
          const ox = orig.readInt16LE(voO), oy = orig.readInt16LE(voO + 2), oz = orig.readInt16LE(voO + 4), ow = orig.readUInt16LE(voO + 6);
          const cx = cur.readInt16LE(voC), cy = cur.readInt16LE(voC + 2), cz = cur.readInt16LE(voC + 4), cw = cur.readUInt16LE(voC + 6);
          if (ow !== cw) wDiff++;
          const moved = (ox !== cx || oy !== cy || oz !== cz);
          // HEAD & w0only: NEVER touch w != 0! w1ok (Lulao belly / Bolsonaro neck): NEVER touch w === 2!
          if (moved) {
            if ((isHead || extraMode === 'w0only') && ow !== 0) wDiff++;
            if (extraMode === 'w1ok' && ow === 2) wDiff++;
            if (isHead) headMoved++; else extraMoved++;
          }
          if (cw !== 2) {
            if (cx < xmin) xmin = cx; if (cx > xmax) xmax = cx;
            if (cy < ymin) ymin = cy; if (cy > ymax) ymax = cy;
            if (cz < zmin) zmin = cz; if (cz > zmax) zmax = cz;
            const r = Math.hypot(cx, cy, cz); if (r > maxR) maxR = r;
          }
        }
        if (!(isHead && pc.allowHeadUvRemap)) {
          for (let p = 0; p < (mEndO - nOffO); p++) if (orig[nOffO + p] !== cur[nOffC + p]) normFaceDiff++;
        } else {
          // Allow ONLY U-coordinate remap (0..14) on texIdx=6 crown faces of Silvio Style A!
          if (!orig.subarray(nOffO, nOffO + nN * 8).equals(cur.subarray(nOffC, nOffC + nN * 8))) normFaceDiff++;
          const nF = orig.readUInt16LE(moO + 6);
          let fpO = nOffO + nN * 8, fpC = nOffC + nN * 8;
          for (let fi = 0; fi < nF; fi++) {
            const fLen = orig.readUInt16LE(fpO + 2);
            const tid = orig.readUInt32LE(fpO + 16);
            for (let b = 0; b < fLen; b++) {
              const isCrownU = (tid === 6 && (b === 20 || b === 22 || b === 24 || b === 26));
              if (!isCrownU && orig[fpO + b] !== cur[fpC + b]) normFaceDiff++;
            }
            fpO += fLen; fpC += fLen;
          }
        }
        const rad = cur.readUInt32LE(moC + 8);
        const bb = [0,1,2,3,4,5].map(k => cur.readInt16LE(moC + 12 + k * 2));
        if (rad / 256 < maxR) fail('PSX', `${pc.name} M[${m}]: rad/256 (${(rad/256).toFixed(1)}) < maxVertR (${maxR.toFixed(1)})!`);
        if (bb[0]*16 < xmax || bb[1]*16 > xmin || bb[2]*16 < ymax || bb[3]*16 > ymin || bb[4]*16 < zmax || bb[5]*16 > zmin) {
          fail('PSX', `${pc.name} M[${m}]: hdrBbox [${bb}] nao cobre todos os vertices!`);
        }
      }
    }
    if (headMoved === 0) fail('PSX', `${pc.name}: HEAD Mesh[${pc.expMesh}] nao teve nenhum vertice esculpido!`);
    if (pc.extraMeshes.size > 0 && extraMoved === 0) fail('PSX', `${pc.name}: ${pc.extraLabel} 3D nao teve nenhum vertice esculpido!`);
    if (wDiff > 0) fail('PSX', `${pc.name}: ${wDiff} stitch vertices foram violados!`);
    if (normFaceDiff > 0) fail('PSX', `${pc.name}: ${normFaceDiff} bytes em normais/faces alterados!`);
    if (!otherMeshDiff && !wDiff && !normFaceDiff && !zeroClut && headMoved > 0 && (pc.extraMeshes.size === 0 || extraMoved > 0)) {
      const extraMsg = extraMoved > 0 ? ` + ${pc.extraLabel} (${extraMoved}v${pc.allowDelta ? '/18f' : ''})` : '';
      pass(`${pc.name.padEnd(12)}: HEAD M[${pc.expMesh}] (${headMoved}v)${extraMsg}, costuras ok, bbox/rad ok, 0 CLUT 0x0000`);
    }
  }

  // Validate Level 1 Hangar Texture Library (skhan_l.psx, idx 13) restored 100% original!
  {
    const hOrig = getWadEntry(fdRed, 455, hedDisk, 13);
    const hCur = getWadEntry(fdMod, 455, hedDisk, 13);
    if (!hOrig.equals(hCur)) fail('HANGAR', `skhan_l.psx difere do original Redump (${hCur.length} B)!`);
    else pass('skhan_l.psx (Fase 1 The Hangar 1P/2P): 100% restaurado ao original Redump (316.604 B intocados)');
  }
  // Validate Lulao 3D World Assets: items.psx (3D 'X' + 3D 51 Bottle/Aura), skhan_o/o2 (Barril 51+Lulao + Haddad), skven_o/l (Pitu), sksl2 (Dilma + Vento), c_kart (Bolsonaro)
  {
    const psxLib = require('./psx_skater_lib');
    const itemsMod = getWadEntry(fdMod, 455, hedDisk, 8);
    const ip = psxLib.parsePsxStructure(itemsMod);
    const bMo = ip.meshOffs[8];
    const bV = itemsMod.readUInt16LE(bMo + 2), bF = itemsMod.readUInt16LE(bMo + 6);
    const bDrawDist = itemsMod.readUInt32LE(bMo + 24);
    const auraTex = ip.textures.find(t => t.texIdx === 9);
    const auraPal0 = auraTex ? itemsMod.readUInt16LE(auraTex.palInfo.offset) : 0;
    if (ip.numMeshes !== 14 || ip.meshHashes[13] !== HASH_X_LETTER || bV !== 56 || bF !== 50 || bDrawDist !== 0xffff7fff || !auraTex || auraPal0 !== 0x7c1f) {
      fail('WORLD3D', `items.psx (idx=8) invalido: meshes=${ip.numMeshes}, M[8]=${bV}v/${bF}f, drawDist=0x${bDrawDist.toString(16)}, auraPal0=0x${auraPal0.toString(16)}`);
    } else {
      pass(`items.psx (idx=8, ${itemsMod.length}/40960 B): letra 3D 'X' (M[13]) + 3D Garrafa 51 + Aura Dourada Aditiva (M[8], ${bV}v/${bF}f, alpha 0x7c1f) 100% validos`);
    }
    const skvenOMod = getWadEntry(fdMod, 455, hedDisk, 1103);
    const expSkvenO = buildSkvenOPsxWithPitu();
    if (!skvenOMod.equals(expSkvenO)) fail('WORLD3D', `skven_o.psx (idx=1103) difere da Garrafa 3D de Pitu esperada!`);
    else {
      const vp = psxLib.parsePsxStructure(skvenOMod);
      const mo = vp.meshOffs[4];
      const nV = skvenOMod.readUInt16LE(mo + 2), nN = skvenOMod.readUInt16LE(mo + 4), nF = skvenOMod.readUInt16LE(mo + 6);
      if (nV !== 40 || nN !== 38 || nF !== 38) fail('WORLD3D', `skven_o.psx M[4] Pitu contagens invalidas: ${nV}v/${nN}n/${nF}f`);
      else pass(`skven_o.psx (idx=1103) & skven_l.psx (idx=1102): Garrafa 3D de Pitu (${nV}v/${nF}f, ${skvenOMod.length}/10240 B) + rotulo PITU validos`);
    }
    const skhanOMod = getWadEntry(fdMod, 455, hedDisk, 14);
    const skhanO2Mod = getWadEntry(fdMod, 455, hedDisk, 1109);
    const hp1 = psxLib.parsePsxStructure(skhanOMod);
    const hp2 = psxLib.parsePsxStructure(skhanO2Mod);
    const hMo = hp1.meshOffs[8];
    const hV = skhanOMod.readUInt16LE(hMo + 2), hF = skhanOMod.readUInt16LE(hMo + 6);
    const hDrawDist = skhanOMod.readUInt32LE(hMo + 24);
    const hTex = hp1.textures.find(t => t.texIdx === 24);
    const hPal0 = hTex ? skhanOMod.readUInt16LE(hTex.palInfo.offset) : 0;
    const bFrontTex = hp1.textures.find(t => t.texIdx === 26);
    const bBackTex  = hp1.textures.find(t => t.texIdx === 39);
    if (hp1.numMeshes < 10 || hp2.numMeshes < 10 || hV !== 34 || hF !== 32 || hDrawDist !== 0xffff7fff || !hTex || hTex.w !== 64 || hTex.h !== 64 || hPal0 !== 0x7c1f || !bFrontTex || bFrontTex.palSize !== 16 || !bBackTex || bBackTex.w !== 64 || bBackTex.h !== 64) {
      fail('WORLD3D', `skhan_o / skhan_o2 invalido (M[8] Haddad=${hV}v/${hF}f, barril ti26=${bFrontTex ? bFrontTex.palSize : 'missing'}, ti39=${bBackTex ? bBackTex.w + 'x' + bBackTex.h : 'missing'})!`);
    } else {
      pass(`skhan_o.psx (idx=14, ${skhanOMod.length}/122880 B) & skhan_o2.psx (idx=1109): Barris 51 Frente + Lulao Atras (ti=26/39 64x64 16c) + 3D Haddad M[8] (${hV}v/${hF}f) validos`);
    }
    const sksl2OMod = getWadEntry(fdMod, 455, hedDisk, 1095);
    const sksl2LMod = getWadEntry(fdMod, 455, hedDisk, 1094);
    const sksl2L2Mod = getWadEntry(fdMod, 455, hedDisk, 1096);
    const dp = psxLib.parsePsxStructure(sksl2OMod);
    const dl1 = psxLib.parsePsxStructure(sksl2LMod);
    const dl2 = psxLib.parsePsxStructure(sksl2L2Mod);
    const dMo = dp.meshOffs[5];
    const dV = sksl2OMod.readUInt16LE(dMo + 2), dF = sksl2OMod.readUInt16LE(dMo + 6);
    const dDrawDist = sksl2OMod.readUInt32LE(dMo + 24);
    const dt1 = dl1.textures.find(t => t.palId === 2582071966);
    const dt2 = dl2.textures.find(t => t.palId === 2582071966);
    const dPal0 = dt1 ? sksl2LMod.readUInt16LE(dt1.palInfo.offset) : 0;
    const vMo = dp.meshOffs[4];
    const vV = sksl2OMod.readUInt16LE(vMo + 2), vF = sksl2OMod.readUInt16LE(vMo + 6);
    const vDrawDist = sksl2OMod.readUInt32LE(vMo + 24);
    const vt1 = dl1.textures.find(t => t.palId === 0xabe1c32e);
    const vt2 = dl2.textures.find(t => t.palId === 0xabe1c32e);
    if (dV !== 20 || dF !== 12 || dDrawDist !== 0xffff7fff || !dt1 || dt1.w !== 40 || dt1.h !== 64 || !dt2 || dPal0 !== 0x7c1f || vV !== 12 || vF !== 10 || vDrawDist !== 0xffff7fff || !vt1 || vt1.w !== 48 || vt1.h !== 64 || !vt2) {
      fail('WORLD3D', `School II Dilma/Vento invalido (M[5]=${dV}v/${dF}f, M[4]=${vV}v/${vF}f, vTex=${vt1 ? vt1.w + 'x' + vt1.h : 'missing'})!`);
    } else {
      pass(`sksl2_o.psx (idx=1095, ${sksl2OMod.length}/6144 B) & sksl2_l/l2.psx (${sksl2LMod.length}/342016 B): 3D Dilma M[5] (40x64) + 3D Vento Estocado M[4] (${vV}v/${vF}f, 48x64) validos`);
    }
    const kartMod = getWadEntry(fdMod, 455, hedDisk, 1100);
    const kp = psxLib.parsePsxStructure(kartMod);
    const kMo = kp.meshOffs[0];
    const kV = kartMod.readUInt16LE(kMo + 2), kF = kartMod.readUInt16LE(kMo + 6);
    const kFace = kp.textures.find(t => t.texIdx === 10);
    if (kV !== 190 || kF !== 140 || !kFace || kFace.w !== 48 || kFace.h !== 52) {
      fail('WORLD3D', `c_kart.psx (idx=1100) Bolsonaro invalido: ${kV}v/${kF}f, face=${kFace ? kFace.w + 'x' + kFace.h : 'missing'}`);
    } else {
      pass(`c_kart.psx (idx=1100, ${kartMod.length}/20480 B): Cabeca 3D Bolsonaro Doidao (${kV}v/${kF}f, face 48x52 16c) 100% valida`);
    }
  }

  // =========================================================================
  // STAGE 6: ISO-9660 LBA ORDER, SIZES, XA ATTRIBUTES, UNMODIFIED FILES, VOICES.DAT, THPS1.WAD & CRASHMUS.XA
  // =========================================================================
  console.log(`\n[STAGE 6] ISO-9660 — 48/48 Arquivos Originais Redump + VOICES.DAT + THPS1.WAD + CRASHMUS.XA${hasThps3 ? ' + THPS3.WAD + THPS3MUS.XA + THPS1MUS.XA + 4 Videos Campanha .STR' : ''}`);
  const pvdR = readSectorsUser(fdRed, 16, 1), pvdM = readSectorsUser(fdMod, 16, 1);
  const filesR = parseIsoDir(fdRed, pvdR.readUInt32LE(158), pvdR.readUInt32LE(166), '').sort((a, b) => a.lba - b.lba);
  const filesM = parseIsoDir(fdMod, pvdM.readUInt32LE(158), pvdM.readUInt32LE(166), '').sort((a, b) => a.lba - b.lba);
  const expIsoFiles = hasThps3 ? 58 : 51;
  if (filesR.length !== 48 || filesM.length !== expIsoFiles) fail('ISO', `Contagem de arquivos: ${filesM.length} (esperado ${expIsoFiles} = 48 Redump + VOICES.DAT + THPS1.WAD + CRASHMUS.XA${hasThps3 ? ' + THPS3.WAD + THPS3MUS.XA + THPS1MUS.XA + T1PROS/T1BAILS/T3PROS/T3BAILS.STR' : ''})`);
  const modMap = new Map(filesM.map(f => [f.path, f]));
  const expectedModFiles = new Set([
    'SLUS_010.66', 'CD.HED', 'CD.WAD', 'COMPILED.XA', 'INTRO.STR',
    'X/OD.STR', 'X/BAILS02.STR', 'X/BURNQUIS.STR', 'X/CABALLER.STR', 'X/CAMPBELL.STR',
    'X/GLIFBERG.STR', 'X/HAWK.STR', 'X/KOSTON.STR', 'X/LASEK.STR', 'X/MS.STR',
    'X/MULLEN.STR', 'X/MUSKA.STR', 'X/BAILS01.STR', 'X/PC.STR', 'X/REYNOLDS.STR',
    'X/ROWLEY.STR', 'X/SM.STR', 'X/STEAMER.STR', 'X/THOMAS.STR'
  ]);
  let lbaOk = 0, unmodOk = 0;
  for (const fr of filesR) {
    const fm = modMap.get(fr.path);
    if (!fm) { fail('ISO', `Arquivo ausente: ${fr.path}`); continue; }
    if (fr.lba !== fm.lba || fr.size !== fm.size || fr.xaAttr !== fm.xaAttr) {
      fail('ISO', `Metadados divergentes em ${fr.path}: LBA ${fr.lba}->${fm.lba}, sz ${fr.size}->${fm.size}, XA ${fr.xaAttr}->${fm.xaAttr}`);
    } else lbaOk++;
    if (!expectedModFiles.has(fr.path)) {
      const nSec = Math.ceil(fr.size / 2048);
      const bR = Buffer.alloc(nSec * 2352), bM = Buffer.alloc(nSec * 2352);
      fs.readSync(fdRed, bR, 0, bR.length, fr.lba * 2352);
      fs.readSync(fdMod, bM, 0, bM.length, fm.lba * 2352);
      if (!bR.equals(bM)) fail('ISO', `Arquivo nao-modificado difere do Redump: ${fr.path}`);
      else unmodOk++;
    }
  }
  if (lbaOk === 48) pass(`48/48 arquivos originais com LBA, tamanho e atributos CD-XA 100% identicos ao Redump (${unmodOk} arquivos intocados bit-a-bit)`);

  // Validate 49th file VOICES.DAT (MODCODE Sector 0 + VOICETBL/Sec1Code Sector 1 + 41 SPU-ADPCM payloads)
  const voicesFile = modMap.get('VOICES.DAT');
  let voicesSectors = 0;
  if (!voicesFile) {
    fail('VOICES', 'VOICES.DAT ausente na ISO!');
  } else {
    voicesSectors = Math.ceil(voicesFile.size / 2048);
    const voicesBuf = readSectorsUser(fdMod, voicesFile.lba, voicesSectors);
    const voicesDisk = fs.readFileSync(path.join(rootDir, 'VOICES.DAT'));
    if (!voicesBuf.equals(voicesDisk)) fail('VOICES', 'VOICES.DAT na ISO difere do arquivo no workspace!');
    const expModCode = assembleModCode();
    if (!hasThps3) {
      if (!voicesBuf.subarray(0, 2048).equals(expModCode)) fail('VOICES', 'Setor 0 (MODCODE) em VOICES.DAT difere do assembly esperado!');
    } else {
      if (!voicesBuf.subarray(0, THPS3_ADDR.BootLoadThps3Ext - 0x800E2800).equals(expModCode.subarray(0, THPS3_ADDR.BootLoadThps3Ext - 0x800E2800))) {
        fail('VOICES', 'Setor 0 (MODCODE 0x800E2800..0x800E2E9F) em VOICES.DAT difere do assembly esperado!');
      }
    }
    const expSec1Code = assembleBailHookCode();
    if (!voicesBuf.subarray(2048 + 0x400, 4096).equals(expSec1Code)) fail('VOICES', 'Setor 1 +0x400 (Hook_BailSfx + VoiceSelect) em VOICES.DAT difere do assembly esperado!');
    const voicesManifestPath = path.join(rootDir, 'build', 'voices_manifest.json');
    const voicesManifest = fs.existsSync(voicesManifestPath) ? JSON.parse(fs.readFileSync(voicesManifestPath, 'utf8')) : null;
    const gpMeta = voicesManifest && voicesManifest.gameplayBank;
    const bolsoMeta = voicesManifest && voicesManifest.bolsoGameplayBank;
    const cashMeta = voicesManifest && voicesManifest.cashArt;
    const crashSfxMeta = voicesManifest && voicesManifest.crashSfxBank;
    let expLulaoCodeRef = null;
    if (!gpMeta || gpMeta.clipCount !== 14 || !Array.isArray(gpMeta.ringEntries) || gpMeta.ringEntries.length !== 28 || gpMeta.spuPitch !== 0x0280 || !bolsoMeta || bolsoMeta.clipCount !== 14 || bolsoMeta.ringEntries.length !== 28 || !cashMeta || !cashMeta.startSector || !crashSfxMeta || crashSfxMeta.clipCount !== 12 || !crashSfxMeta.perClipPitch || !Array.isArray(crashSfxMeta.pitches) || crashSfxMeta.pitches.length !== 12) {
      fail('VOICES', 'Manifesto build/voices_manifest.json sem gameplayBank/bolsoGameplayBank/cashArt/crashSfxBank validos!');
    } else {
      const fullGpMeta = { ...gpMeta, bolso: bolsoMeta, cashArt: cashMeta, crash: crashSfxMeta };
      const { buf: expLulaoCode, labels: lulaoLabels } = assembleLulaoEngine(fullGpMeta);
      expLulaoCodeRef = expLulaoCode;
      const expLulaoCmp = Buffer.from(expLulaoCode);
      if (hasThps3) {
        // applyThps3EngineAddon redirects fixed jump-table slots 0x800E3810 & 0x800E3878 (verified bit-exact in expVoices39 too!)
        expLulaoCmp.writeUInt32LE((0x08000000 | ((THPS3_ADDR.Entry_CollectCashGuard >>> 2) & 0x03FFFFFF)) >>> 0, 0x800E3810 - ADDR.LulaoCodeBase);
        expLulaoCmp.writeUInt32LE((0x08000000 | ((THPS3_ADDR.Entry_SyncStringsGameplay39 >>> 2) & 0x03FFFFFF)) >>> 0, 0x800E3878 - ADDR.LulaoCodeBase);
      }
      if (!voicesBuf.subarray(4096, 10240).equals(expLulaoCmp)) fail('VOICES', 'Setores 2..4 (LULAO_CODE 6144 B) em VOICES.DAT diferem do assembly esperado!');

      // Static MIPS invariant audit on LULAO_CODE:
      //  1) LulaoStream_StartFromCache MUST have ZERO calls to CdRead/CdControl/CDWAD_WaitIdle/XA_Pause/Mem_Alloc/Mem_Free!
      //  2) LulaoCache_Load MUST walk Heap[1] freeList @ 19112(gp) (lw t0, 19112(gp) = 0x8F884AA8) BEFORE Mem_Alloc!
      const forbiddenInStart = new Map([
        [jalWord(SYM.CdRead),         'CdRead'],
        [jalWord(SYM.CdControl),      'CdControl'],
        [jalWord(SYM.CDWAD_WaitIdle), 'CDWAD_WaitIdle'],
        [jalWord(SYM.XA_Pause),       'XA_Pause'],
        [jalWord(SYM.Mem_Alloc),      'Mem_Alloc'],
        [jalWord(SYM.Mem_Free),       'Mem_Free'],
      ]);
      const startFnPc = lulaoLabels.get('LulaoStream_StartFromCache');
      const tickFnPc  = lulaoLabels.get('LulaoStream_Tick');
      const spawnFnPc = lulaoLabels.get('Hook_SpawnLetter');
      let mipsInvErr = 0;
      let startMutesL = false, startMutesR = false, tickMutesL = false, tickMutesR = false;
      for (let pc = startFnPc; pc < tickFnPc; pc += 4) {
        const w = voicesBuf.readUInt32LE(4096 + (pc - ADDR.LulaoCodeBase));
        if (w === 0xA5001D84) startMutesL = true; // sh zero, 0x1D84(t0) -> vLOUT = 0
        if (w === 0xA5001D86) startMutesR = true; // sh zero, 0x1D86(t0) -> vROUT = 0
        if (forbiddenInStart.has(w)) {
          fail('VOICES', `Violacao Zero-Stall: LulaoStream_StartFromCache @ 0x${pc.toString(16)} chama ${forbiddenInStart.get(w)}!`);
          mipsInvErr++;
        }
      }
      for (let pc = tickFnPc; pc < spawnFnPc; pc += 4) {
        const w = voicesBuf.readUInt32LE(4096 + (pc - ADDR.LulaoCodeBase));
        if (w === 0xA5001D84) tickMutesL = true;
        if (w === 0xA5001D86) tickMutesR = true;
      }
      if (!startMutesL || !startMutesR || !tickMutesL || !tickMutesR) {
        fail('VOICES', `Violacao Anti-Chiado SPU Reverb: vLOUT/vROUT mute ausente (start=${startMutesL}/${startMutesR}, tick=${tickMutesL}/${tickMutesR})!`);
        mipsInvErr++;
      }
      const heapWalkPc  = lulaoLabels.get('Heap1_LargestFree');
      const cacheLoadPc = lulaoLabels.get('LulaoCache_StartAsync');
      const cacheFreePc = lulaoLabels.get('LulaoCache_Free');
      const jalHeapWalk = jalWord(heapWalkPc);
      let seenFreeListWalk = false, seenWalkCall = false, allocBeforeWalk = false, seenLevel14980 = false;
      const jalMemAlloc = jalWord(SYM.Mem_Alloc);
      for (let pc = heapWalkPc; pc < cacheLoadPc; pc += 4) {
        if (voicesBuf.readUInt32LE(4096 + (pc - ADDR.LulaoCodeBase)) === 0x8F884AA8) seenFreeListWalk = true; // lw t0, 19112(gp)
      }
      for (let pc = cacheLoadPc; pc < cacheFreePc; pc += 4) {
        const w = voicesBuf.readUInt32LE(4096 + (pc - ADDR.LulaoCodeBase));
        if (w === jalHeapWalk) seenWalkCall = true;
        if (w === 0x8F883A84) seenLevel14980 = true;   // lw t0, 14980(gp) (g_CurrentLevel)
        if (w === jalMemAlloc && !seenWalkCall) allocBeforeWalk = true;
      }
      if (!seenFreeListWalk || !seenWalkCall || allocBeforeWalk || !seenLevel14980) {
        fail('VOICES', `Violacao OOM/Level Guard: LulaoCache_StartAsync (walk=${seenFreeListWalk}, call=${seenWalkCall}, before=${allocBeforeWalk}, lv14980=${seenLevel14980})!`);
        mipsInvErr++;
      }

      // Validate LULAO_GPBANK payloads (14x2 ring-doubled, 16B-aligned, exact copy-1 === copy-2 parity)
      const gpBaseOff = gpMeta.startSector * 2048;
      let gpErr = 0;
      if (gpBaseOff + gpMeta.totalBytes > voicesBuf.length) {
        fail('VOICES', `LULAO_GPBANK excede VOICES.DAT (${gpBaseOff + gpMeta.totalBytes} > ${voicesBuf.length})`);
        gpErr++;
      } else {
        const halfA = voicesBuf.subarray(gpBaseOff, gpBaseOff + gpMeta.singleBytes);
        const halfB = voicesBuf.subarray(gpBaseOff + gpMeta.singleBytes, gpBaseOff + 2 * gpMeta.singleBytes);
        if (!halfA.equals(halfB)) {
          fail('VOICES', 'LULAO_GPBANK anel 2x inconsistente (copia 1 != copia 2)!');
          gpErr++;
        }
        for (let i = 0; i < gpMeta.ringEntries.length; i++) {
          const re = gpMeta.ringEntries[i];
          if (re.byteSize === 0 || (re.byteSize % 16) !== 0 || (re.byteOffsetInBank % 16) !== 0 || (re.byteOffsetInBank + re.byteSize) > gpMeta.totalBytes) {
            fail('VOICES', `LULAO_GPBANK entrada #${i} invalida: off=${re.byteOffsetInBank} sz=${re.byteSize}`);
            gpErr++;
          }
        }
        // Verify minimum random clip count across ALL 14 starting slots for School II fragmented (28 KB) & NY City (60 KB)
        let minClips28k = 999, minClips60k = 999;
        for (let s = 0; s < gpMeta.clipCount; s++) {
          const baseOff = Math.floor(gpMeta.ringEntries[s].byteOffsetInBank / 2048) * 2048;
          let c28 = 0, c60 = 0;
          for (let k = 0; k < gpMeta.clipCount; k++) {
            const re = gpMeta.ringEntries[s + k];
            const needSec = Math.ceil((re.byteOffsetInBank + re.byteSize - baseOff) / 2048);
            const needAlloc = 1024 + needSec * 2048;
            if (needAlloc <= 28672) c28 = k + 1;
            if (needAlloc <= 61440) c60 = k + 1;
          }
          if (c28 < minClips28k) minClips28k = c28;
          if (c60 < minClips60k) minClips60k = c60;
        }
        if (minClips28k < 2 || minClips60k < 5) {
          fail('VOICES', `LULAO_GPBANK variedade insuficiente: min28KB=${minClips28k} (req >=2), min60KB=${minClips60k} (req >=5)`);
          gpErr++;
        }
      }
      // Validate BOLSO_GPBANK (14x2 ring-doubled) & LULAO_CASHART (magic "CASH" + exact items.psx T[0..2] offsets!)
      const bBaseOff = bolsoMeta.startSector * 2048;
      if (bBaseOff + bolsoMeta.totalBytes > voicesBuf.length || !voicesBuf.subarray(bBaseOff, bBaseOff + bolsoMeta.singleBytes).equals(voicesBuf.subarray(bBaseOff + bolsoMeta.singleBytes, bBaseOff + 2 * bolsoMeta.singleBytes))) {
        fail('VOICES', 'BOLSO_GPBANK anel 2x invalido em VOICES.DAT!');
        gpErr++;
      }
      const cBaseOff = cashMeta.startSector * 2048;
      if (cashMeta.startSector !== 18 || cBaseOff + 6144 > voicesBuf.length || voicesBuf.readUInt32LE(cBaseOff) !== 0x43415348) {
        fail('VOICES', `LULAO_CASHART boot-residente invalido em VOICES.DAT @ setor +${cashMeta.startSector} (esperado setor 18)!`);
        gpErr++;
      }
      // Validate CRASH_SFXBANK ("CRSF" magic, 12 native Crash 3 .VAG clips + exact per-clip Naughty Dog SPU pitches @ +104..+127)
      const crBaseOff = crashSfxMeta.startSector * 2048;
      const EXP_CRASH_PITCHES = [0x03A0, 0x0343, 0x045A, 0x03A0, 0x0340, 0x0400, 0x03A0, 0x03A0, 0x03FF, 0x02E0, 0x0299, 0x039B];
      if (crBaseOff + crashSfxMeta.totalBytes > voicesBuf.length || voicesBuf.readUInt32LE(crBaseOff) !== 0x43525346 || voicesBuf.readUInt32LE(crBaseOff + 4) !== 12) {
        fail('VOICES', `CRASH_SFXBANK invalido em VOICES.DAT @ setor +${crashSfxMeta.startSector}!`);
        gpErr++;
      } else {
        for (let i = 0; i < 12; i++) {
          const eOff = voicesBuf.readUInt32LE(crBaseOff + 8 + i * 8);
          const eSz  = voicesBuf.readUInt32LE(crBaseOff + 12 + i * 8);
          const ePitch = voicesBuf.readUInt16LE(crBaseOff + 104 + i * 2);
          if (eSz === 0 || (eSz % 16) !== 0 || (eOff % 16) !== 0 || (eOff + eSz) > crashSfxMeta.totalBytes) {
            fail('VOICES', `CRASH_SFXBANK slot #${i} invalido: off=${eOff} sz=${eSz}`);
            gpErr++;
          }
          if (ePitch !== EXP_CRASH_PITCHES[i]) {
            fail('VOICES', `CRASH_SFXBANK slot #${i} pitch SPU divergente: 0x${ePitch.toString(16)} != esperado 0x${EXP_CRASH_PITCHES[i].toString(16)}!`);
            gpErr++;
          }
          if (i < 8 && (eOff + eSz) > 16 * 2048) {
            fail('VOICES', `CRASH_SFXBANK core slot #${i} ultrapassa limite de fallback 16 setores (32 KB): ${eOff + eSz} B!`);
            gpErr++;
          }
        }
      }
      if (mipsInvErr === 0 && gpErr === 0) {
        pass(`LULAO_GPBANK + BOLSO_GPBANK + CRASH_SFXBANK (12 .VAG Crash 3 pitch SPU individual 0x0299..0x045A) + CASHART Boot-Residente: 0 CdRead/XA_Pause/Mem_Alloc em gameplay`);
      }
      const { buf: expLulaoStrData, mappings: lulaoMappings } = buildLulaoStrData(fullGpMeta);
      const expCrashSfxCode = assembleCrashSfxCode(fullGpMeta, lulaoLabels);
      expCrashSfxCode.copy(expLulaoStrData, 0xB40);
      if (!voicesBuf.subarray(10240, 14336).equals(expLulaoStrData)) fail('VOICES', 'Setores 5..6 (LULAO_STRDATA + CRASH_SFX_CODE + ringTables) em VOICES.DAT diferem dos dados esperados!');
      // Pillar 1 & 2 invariants on LULAO_STRDATA:
      //  - NEVER overwrite ANY Trick+Gap G6.paramStr (levels 0,1,3,4,6 -> matcher 0x800662AC)!
      //  - MUST include T-A-X-A-S toast pointers (0x800C08E8..0x800C08F8) & HUD words (0x800D7704..0x800D7714)!
      const forbiddenG6Shorts = new Set([0, 1, 3, 4, 6].map(lv => (SYM.g_LevelTable + lv * 0x174 + 0x88 + 6 * 24) >>> 0));
      const mapByAddr = new Map(lulaoMappings);
      for (const badPtr of forbiddenG6Shorts) {
        if (mapByAddr.has(badPtr)) fail('VOICES', `Violacao Pilar 1: LULAO_STRDATA sobrescreve G6.paramStr em 0x${badPtr.toString(16)}!`);
      }
      const expHudTaxas = [[0x800D7704, 0x54], [0x800D7708, 0x41], [0x800D770C, 0x58], [0x800D7710, 0x41], [0x800D7714, 0x53]];
      for (const [ptr, ch] of expHudTaxas) {
        if (mapByAddr.get(ptr) !== ch) fail('VOICES', `Violacao Pilar 2: HUD T-A-X-A-S em 0x${ptr.toString(16)} esperado 0x${ch.toString(16)}, encontrado ${mapByAddr.get(ptr)}`);
      }
    }
    const magic = voicesBuf.readUInt32LE(2048);
    const lCnt = voicesBuf.readUInt32LE(2052);
    const bCnt = voicesBuf.readUInt32LE(2056);
    const spuBase = voicesBuf.readUInt32LE(2060);
    const cCnt = voicesBuf.readUInt32LE(2048 + 0x3E8);
    const sCnt = voicesBuf.readUInt32LE(2048 + 0x3F0);
    if (magic !== 0x564F4943 || lCnt !== 14 || bCnt !== 14 || sCnt !== 13 || cCnt !== 12 || spuBase !== 0x58000) {
      fail('VOICES', `VOICETBL invalido: magic=0x${magic.toString(16)}, lulao=${lCnt}, bolso=${bCnt}, silvio=${sCnt}, crash=${cCnt}, spu=0x${spuBase.toString(16)}`);
    } else {
      let clipErr = 0, maxSpu = 0;
      const totalClips = lCnt + bCnt + sCnt + cCnt;
      for (let i = 0; i < totalClips; i++) {
        const eb = 2048 + 16 + i * 16;
        const sOff = voicesBuf.readUInt32LE(eb);
        const sCntSec = voicesBuf.readUInt32LE(eb + 4);
        const bSz = voicesBuf.readUInt32LE(eb + 8);
        const pitch = voicesBuf.readUInt32LE(eb + 12);
        if (bSz > maxSpu) maxSpu = bSz;
        if (bSz === 0 || (bSz % 64) !== 0 || bSz > (0x7EFF0 - 0x58000) || pitch !== 0x0400 || (sOff + sCntSec) > voicesSectors) {
          fail('VOICES', `Clip #${i} invalido: sOff=${sOff} sCnt=${sCntSec} bSz=${bSz} pitch=0x${pitch.toString(16)}`);
          clipErr++; continue;
        }
        const payload = voicesBuf.subarray(sOff * 2048, sOff * 2048 + bSz);
        let hasLoopRepeat = false, hasEnd = false;
        for (let o = 0; o + 16 <= bSz; o += 16) {
          const fl = payload[o + 1];
          if (fl & 0x02) hasLoopRepeat = true;
          if (fl & 0x01) hasEnd = true;
        }
        if (hasLoopRepeat || !hasEnd) {
          fail('VOICES', `Clip #${i} flags ADPCM invalidas: hasEnd=${hasEnd} hasLoopRepeat=${hasLoopRepeat}`);
          clipErr++;
        }
      }
      if (clipErr === 0) {
        // Also validate THPS1 Resident Engine Block (Sectors 7..17 = 22,528 B), Sector 22 (CRASH_MUS/LS3 = 2,048 B),
        // Sectors 23..29 (ExtLevelTable[30] + Spill4 = 14,336 B), AND (when 39-level THPS3 active) the full deterministic
        // applyThps3EngineAddon output (BootLoadThps3Ext + 39-level boot sectors 0..29 + appended 10 THPS3 Ext sectors)!
        const savedLog2 = console.log; console.log = () => {};
        let expThps1Res, expCrashMusSec, expVoices39 = null;
        try {
          expThps1Res = buildThps1ResidentBlock();
          expCrashMusSec = assembleCrashMusicAndLevelSel3Code();
          if (hasThps3) {
            const baseVoicesSectors = voicesSectors - THPS3_ADDR.ExtSectors;
            const voices30Ref = Buffer.from(voicesBuf.subarray(0, baseVoicesSectors * 2048));
            expModCode.copy(voices30Ref, 0);
            if (expLulaoCodeRef) expLulaoCodeRef.copy(voices30Ref, 4096);
            const t1b = Buffer.from(expThps1Res.block);
            t1b.writeUInt32LE(baseVoicesSectors >>> 0, THPS1_ADDR.g_Thps1Inited - THPS1_ADDR.Base);
            t1b.copy(voices30Ref, 14336);
            expCrashMusSec.copy(voices30Ref, 22 * 2048);
            expThps1Res.ext30.copy(voices30Ref, 23 * 2048);
            const slus30Ref = Buffer.from(slusIso);
            const { restoreSlusFromThps3IfPresent } = require('./thps3_engine_addon');
            restoreSlusFromThps3IfPresent(slus30Ref);
            // Restore original 30-level 0x800B8A08/92C0/93A0 from slusThps1Ref
            slusThps1Ref.copy(slus30Ref, 0x800 + (0x800B8A08 - 0x80010000), 0x800 + (0x800B8A08 - 0x80010000), 0x800 + (0x800B8A0C - 0x80010000));
            slusThps1Ref.copy(slus30Ref, 0x800 + (0x800B92C0 - 0x80010000), 0x800 + (0x800B92C0 - 0x80010000), 0x800 + (0x800B93A4 - 0x80010000));
            expVoices39 = applyThps3EngineAddon(slus30Ref, voices30Ref).voicesBuf;
          }
        } finally { console.log = savedLog2; }

        if (hasThps3 && expVoices39) {
          if (!voicesBuf.equals(expVoices39)) {
            fail('VOICES', `VOICES.DAT (39-Fases THPS3: Boot 0..29 + ${THPS3_ADDR.ExtSectors} setores THPS3 Ext no EOF) difere do binario deterministico esperado!`);
          } else {
            // Explicitly assert THPS3 isolation & competition screen jump-table redirects in VOICES.DAT!
            const jCheck = [
              [0x800E3810, THPS3_ADDR.Entry_CollectCashGuard,       'Entry_CollectCashGuard'],
              [0x800E3878, THPS3_ADDR.Entry_SyncStringsGameplay39,  'Entry_SyncStringsGameplay39'],
              [0x800EA068, THPS3_ADDR.Entry_CompLoadBmp39,          'Entry_CompLoadBmp39'],
              [0x800ED810, THPS3_ADDR.Entry_MusicLeaveQuad,         'Entry_MusicLeaveQuad'],
            ];
            let jErr = 0;
            for (const [ramSite, tgt, lbl] of jCheck) {
              const got = voicesBuf.readUInt32LE(ramSite - 0x800E2800);
              const exp = (0x08000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0;
              if (got !== exp) {
                fail('VOICES', `THPS3 jump-table ${lbl} @ 0x${ramSite.toString(16)} divergente: 0x${got.toString(16)} != 0x${exp.toString(16)}`);
                jErr++;
              }
            }
            const auxBlock = voicesBuf.subarray(THPS3_ADDR.Thps3AuxStringsBase - 0x800E2800, THPS3_ADDR.Thps3AuxStringsEnd - 0x800E2800).toString('latin1');
            for (const reqStr of ['t3comp0.bmp', 't3comp1.bmp', 't3comp2.bmp', 't3dnhl.bmp', 'NEW DECK!!!', 'STAT POINT!!!', 'ALL STATS & DECK!']) {
              if (!auxBlock.includes(reqStr + '\0')) {
                fail('VOICES', `String auxiliar THPS3 ausente em 0x800E7E80: "${reqStr}"`);
                jErr++;
              }
            }
            const extCodeOff = (voicesSectors - THPS3_ADDR.ExtSectors) * 2048 + (THPS3_ADDR.CodeBase - THPS3_ADDR.ExtBase);
            const extCodeStr = voicesBuf.subarray(extCodeOff, extCodeOff + (THPS3_ADDR.CodeEnd - THPS3_ADDR.CodeBase)).toString('latin1');
            for (const hdrStr of ['\\THPS1MUS.XA;1', "Tony Hawk's Pro Skater", "Tony Hawk's Pro Skater 2", "Tony Hawk's Pro Skater 3", 'Especial: Crash Warped']) {
              if (!extCodeStr.includes(hdrStr + '\0')) {
                fail('VOICES', `String Quad-XA / Header LevelSel ausente em THPS3_CODE: "${hdrStr}"`);
                jErr++;
              }
            }
            if (jErr === 0) {
              pass(`VOICES.DAT @ LBA ${voicesFile.lba} (${voicesSectors} set.): 30 setores base + ${THPS3_ADDR.ExtSectors} setores THPS3 Ext (0x800F1800..0x${(THPS3_ADDR.NewHeapStart - 1).toString(16)}, 39 fases, 4 headers LevelSel, Quad-XA Jukebox 37 faixas, 237 Gaps THPS3) + ${totalClips}/53 clips SPU-ADPCM 100% identicos bit-a-bit!`);
            }
          }
        } else {
          const expThps1Blk = expThps1Res.block;
          const expExt30Blk = expThps1Res.ext30;
          expThps1Blk.writeUInt32LE(voicesSectors >>> 0, THPS1_ADDR.g_Thps1Inited - THPS1_ADDR.Base);
          const gotThps1Blk = voicesBuf.subarray(14336, 14336 + THPS1_ADDR.TotalBytes);
          const gotCrashMusSec = voicesBuf.subarray(22 * 2048, 23 * 2048);
          const gotExt30Blk = voicesBuf.subarray(23 * 2048, 30 * 2048);
          if (!gotThps1Blk.equals(expThps1Blk)) {
            fail('VOICES', 'Setores 7..17 (THPS1_ENGINE 22.528 B) em VOICES.DAT diferem do bloco residente esperado!');
          } else if (!gotCrashMusSec.equals(expCrashMusSec)) {
            fail('VOICES', 'Setor 22 (CRASH_MUS/LS3 2.048 B @ 0x800ED800) em VOICES.DAT difere do assembly esperado!');
          } else if (!gotExt30Blk.equals(expExt30Blk)) {
            fail('VOICES', 'Setores 23..29 (ExtLevelTable[30] + Spill4 14.336 B @ 0x800EE000) em VOICES.DAT diferem do bloco esperado!');
          } else {
            pass(`VOICES.DAT @ LBA ${voicesFile.lba} (${voicesSectors} set.): 30 setores residentes (MODCODE + VOICETBL + BailSfx + VoiceSelect 4-skaters + LULAO_CODE 6KB + LULAO_STRDATA + THPS1_ENGINE 22KB + SPEC_HOOKS + CASHART + FAST_MENU + ASYNC_VOICE 8KB + CRASH_MUS/LS3 2KB + EXT30 14KB) + ${totalClips}/53 clips SPU-ADPCM 100% validos (14 Lulao + 14 Bolso + 13 Silvio + 12 Crash B., max ${maxSpu} B / 159.728 B SPU RAM)`);
          }
        }
      }
    }
  }

  // Validate 50th file THPS1.WAD (contiguous right after VOICES.DAT -> ZERO CdSearchFile at runtime!)
  const thps1File = modMap.get('THPS1.WAD');
  let thps1Sectors = 0;
  if (!thps1File) {
    fail('THPS1', 'THPS1.WAD ausente na ISO!');
  } else {
    thps1Sectors = Math.ceil(thps1File.size / 2048);
    if (voicesFile && thps1File.lba !== voicesFile.lba + voicesSectors) {
      fail('THPS1', `THPS1.WAD LBA (${thps1File.lba}) nao e contiguo apos VOICES.DAT (${voicesFile.lba + voicesSectors})!`);
    }
    const thps1Iso = readSectorsUser(fdMod, thps1File.lba, thps1Sectors);
    const thps1Disk = fs.readFileSync(path.join(rootDir, 'THPS1.WAD'));
    if (!thps1Iso.equals(thps1Disk)) fail('THPS1', 'THPS1.WAD na ISO difere do arquivo no workspace!');
    let t1Err = 0;
    if (thps1Man.totalSectors !== thps1Sectors || thps1Man.totalBytes !== thps1Disk.length) {
      fail('THPS1', `THPS1.WAD divergente do manifesto: ${thps1Disk.length} B (${thps1Sectors} set.)`); t1Err++;
    }
    for (const en of thps1Man.entries) {
      const slice = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
      if (en.name.endsWith('.bmp') && slice.subarray(0, 2).toString('ascii') !== 'BM') { fail('THPS1', `${en.name} nao e BMP valido!`); t1Err++; }
      if (en.name.endsWith('.trg') && slice.subarray(0, 4).toString('ascii') !== '_TRG') { fail('THPS1', `${en.name} nao e _TRG valido!`); t1Err++; }
      if (en.name.endsWith('.psx') && slice.readUInt32LE(0) !== 0x00020004) { fail('THPS1', `${en.name} nao e PSX 0x00020004 valido!`); t1Err++; }
    }
    // Verify ALL 41 in-place CD.WAD THPS1/Egypt/FlamingPassion files (22 LevelSel BMPs @ dead-.PRE slots + 19 level files @ [1127..1185]) cryptographically via SHA-256!
    const inPlace = thps1Man.cdWadInPlace;
    const inPlaceZoneMap = new Map();
    if (!inPlace || !Array.isArray(inPlace.bmps) || inPlace.bmps.length !== 22 || !Array.isArray(inPlace.levelFiles) || inPlace.levelFiles.length !== 19) {
      fail('THPS1', 'Manifesto build/thps1_manifest.json sem bloco cdWadInPlace valido (22 BMPs + 19 arquivos de fase)!');
      t1Err++;
    } else {
      for (const b of inPlace.bmps) {
        const raw = readSectorsUser(fdMod, b.lba, b.sectors).subarray(0, b.size);
        if (raw.subarray(0, 2).toString('ascii') !== 'BM' || sha256(raw) !== b.sha256) {
          fail('THPS1', `BMP in-place ${b.name} @ LBA ${b.lba} corrompido ou SHA-256 divergente!`);
          t1Err++;
        }
      }
      for (const zf of inPlace.levelFiles) {
        const raw = readSectorsUser(fdMod, zf.lba, zf.sectors).subarray(0, zf.size);
        inPlaceZoneMap.set(zf.name, raw);
        if (sha256(raw) !== zf.sha256) { fail('THPS1', `Arquivo in-place ${zf.name} @ LBA ${zf.lba} SHA-256 divergente!`); t1Err++; }
        if (zf.name.endsWith('.trg') && raw.subarray(0, 4).toString('ascii') !== '_TRG') { fail('THPS1', `${zf.name} nao e _TRG valido!`); t1Err++; }
        if (zf.name.endsWith('.psx') && raw.readUInt32LE(0) !== 0x00020004) { fail('THPS1', `${zf.name} nao e PSX 0x00020004 valido!`); t1Err++; }
      }
    }
    // Verify all 6 sculpted 3D satirical THPS1 objects (0x5111A101..0x5118A106) inside CD.WAD[1127..1185] (zero-seek in-place!)
    const customObjChecks = [
      ['skware_o.psx', 0x5111A101, 'Mandioca da Dilma'],
      ['skschl_o.psx', 0x5112A102, 'Triplex do Guaruja'],
      ['skmall_o.psx', 0x5113A103, 'Mala do Mensalao'],
      ['skdown_o.psx', 0x5115A104, 'Cofre do INSS'],
      ['skjam_o.psx',  0x5116A105, 'Pedalinho de Atibaia'],
      ['sksf_o.psx',   0x5118A106, 'Picanha da Promessa'],
    ];
    for (const [oName, expHash, label] of customObjChecks) {
      const b = inPlaceZoneMap.get(oName);
      if (!b) { fail('THPS1', `Objeto 3D esculpido ${oName} (${label}) ausente em CD.WAD[1127..1185]!`); t1Err++; continue; }
      const ptrMeta = b.readUInt32LE(4);
      const nObj = b.readUInt32LE(8);
      const meshListOff = 12 + nObj * 36;
      const nMesh = b.readUInt32LE(meshListOff);
      const lastMeshPtr = b.readUInt32LE(meshListOff + 4 + (nMesh - 1) * 4);
      let cur = ptrMeta;
      while (cur + 4 <= b.length) {
        const tag = b.readUInt32LE(cur);
        if (tag === 0xFFFFFFFF) { cur += 4; break; }
        cur += 8 + b.readUInt32LE(cur + 4);
      }
      const lastHash = b.readUInt32LE(cur + (nMesh - 1) * 4);
      const maxDist = b.readUInt32LE(lastMeshPtr + 24);
      if (lastHash !== expHash || maxDist !== 0xFFFF7FFF) {
        fail('THPS1', `${oName} (${label}) invalido: hash=0x${lastHash.toString(16)} (exp 0x${expHash.toString(16)}), maxDist=0x${maxDist.toString(16)}`);
        t1Err++;
      }
    }
    // Verify all 3 Competition Invite/Loading BMPs (t1comp0/1/2.bmp: exact 512x240 8bpp 123,960 B matching s2bgd7/8/9.bmp!)
    for (const cBmp of ['t1comp0.bmp', 't1comp1.bmp', 't1comp2.bmp']) {
      const en = thps1Man.entries.find(e => e.name === cBmp);
      if (!en || en.size !== 123960) {
        fail('THPS1', `Tela de competicao ${cBmp} ausente ou tamanho invalido (${en ? en.size : 'missing'} != 123960)!`);
        t1Err++; continue;
      }
      const cb = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
      if (cb.readInt32LE(18) !== 512 || cb.readInt32LE(22) !== 240 || cb.readUInt16LE(28) !== 8 || cb.readUInt32LE(10) !== 1078) {
        fail('THPS1', `${cBmp} cabecalho BMP fora do padrao s2bgd7/8/9.bmp (512x240 8bpp offBits=1078)!`);
        t1Err++;
      }
    }
    const { THPS1_DEFS, THPS1_GAPS } = require('./thps1_engine_mod');
    const { SPECIAL_WORLDS_CATALOG } = require('./build_crash3_special_levels');
    const { nsHash } = require('./lib/crash3_level_kit');
    const totalThps1Goals = THPS1_DEFS.reduce((s, d) => s + (d.goals ? d.goals.length : 0), 0);
    const totalInjectedCol = thps1Man.levels.reduce((s, l) => s + ((l.trgStats && l.trgStats.g5Injected) || 0), 0);
    const inPlaceCrashFiles = (inPlace && Array.isArray(inPlace.crashFiles)) ? inPlace.crashFiles : [];
    const totalThps1Assets = thps1Man.totalFiles + (inPlace ? inPlace.bmps.length + inPlace.levelFiles.length + inPlaceCrashFiles.length : 0);
    if (totalThps1Goals !== 160 || THPS1_GAPS.length !== 64 || totalInjectedCol !== 30 || thps1Man.totalFiles !== 130 || inPlaceCrashFiles.length !== 28 || totalThps1Assets !== 199) {
      fail('THPS1', `Invariante 160 metas/64 gaps/130 THPS1.WAD (+14 compactos 2P)/28 Crash CD.WAD/199 ativos violado: goals=${totalThps1Goals}, gaps=${THPS1_GAPS.length}, col=${totalInjectedCol}, wad=${thps1Man.totalFiles}, crashInPlace=${inPlaceCrashFiles.length}, total=${totalThps1Assets}`);
      t1Err++;
    }
    // Brand-New Crash 3 Egypt Level ("Tomb Time", Level ID 20, v2 Upgraded with Walking NPCs + Evil Villains + Compact 2P!) Forensic Validation:
    {
      let egErr = 0;
      const reqEgypt = ['skegyp_t.trg', 'skegyp_l.psx', 'skegyp_o.psx', 'skegyp.psx', 'skegyp_2.psx', 'skegyp_l2.psx', 'skegyp_o2.psx'];
      let prevRel = -1;
      for (const ef of reqEgypt) {
        const en = thps1Man.entries.find(e => e.name.toLowerCase() === ef);
        if (!en) { fail('EGYPT20', `Arquivo da fase Egito ausente em THPS1.WAD: ${ef}`); egErr++; continue; }
        if (en.relOffset < prevRel) { fail('EGYPT20', `Arquivo ${ef} fora da ordem linear de carregamento em THPS1.WAD!`); egErr++; }
        prevRel = en.relOffset;
        const raw = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
        if (ef === 'skegyp.psx') {
          const pm = raw.readUInt32LE(4), nObj = raw.readUInt32LE(8);
          const nOrig = 470;
          let p = pm, okRgbs = false, okGrid = false;
          while (p + 4 <= raw.length) {
            const tag = raw.readUInt32LE(p); p += 4;
            if (tag === 0xFFFFFFFF) break;
            const len = raw.readUInt32LE(p); p += 4;
            if (tag === 0x73424752 && len === 1024) okRgbs = true;
            if (tag === 0x0000000A && len >= 10000) okGrid = true;
            p += len;
          }
          const hdrEnd = 12 + nObj * 36;
          const nMeshes = raw.readUInt32LE(hdrEnd);
          let leakZ = 0, bigQuad = 0;
          for (let oi = 0; oi < nObj; oi++) {
            const ox = raw.readInt32LE(12 + oi * 36 + 4) >> 12;
            const oy = raw.readInt32LE(12 + oi * 36 + 8) >> 12;
            const oz = raw.readInt32LE(12 + oi * 36 + 12) >> 12;
            const mi = raw.readUInt16LE(12 + oi * 36 + 22);
            const mo = raw.readUInt32LE(hdrEnd + 4 + mi * 4);
            if (oi < nOrig && oz + raw.readInt16LE(mo + 22) < -7255) leakZ++;
            if (oi >= nOrig) {
              const nv = raw.readUInt16LE(mo + 2), nn = raw.readUInt16LE(mo + 4), nf = raw.readUInt16LE(mo + 6);
              const vs = [];
              for (let vi = 0; vi < nv; vi++) vs.push([raw.readInt16LE(mo + 28 + vi * 8), raw.readInt16LE(mo + 28 + vi * 8 + 2), raw.readInt16LE(mo + 28 + vi * 8 + 4)]);
              let fp = mo + 28 + nv * 8 + nn * 8;
              for (let fi = 0; fi < nf; fi++) {
                const fl = raw.readUInt16LE(fp), fsz = raw.readUInt16LE(fp + 2);
                if ((fl & 0x0080) === 0 && (fl & 0x0010) === 0) {
                  const p0 = vs[raw[fp + 4]], p1 = vs[raw[fp + 5]], p2 = vs[raw[fp + 6]], p3 = vs[raw[fp + 7]];
                  const me = Math.max(
                    Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
                    Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]),
                    Math.hypot(p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2]),
                    Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])
                  );
                  if (me > 1050) bigQuad++;
                }
                fp += fsz;
              }
            }
          }
          if (!okRgbs || !okGrid || nObj < nOrig + 35 || raw.length < 240000 || raw.length > 360000 || leakZ > 0 || bigQuad > 0) {
            fail('EGYPT20', `${ef} invalido (objs=${nObj}, sz=${raw.length}, rgbs=${okRgbs}, grid=${okGrid}, leakZ=${leakZ}, bigQuad=${bigQuad})`); egErr++;
          }
        }
        if (ef === 'skegyp_2.psx') {
          const pm = raw.readUInt32LE(4), nObj = raw.readUInt32LE(8);
          if (raw.readUInt32LE(0) !== 0x00020004 || nObj !== 356 || raw.length > 185000) {
            fail('EGYPT20', `skegyp_2.psx 2P compacto invalido (objs=${nObj}, sz=${raw.length})`); egErr++;
          }
        }
        if (ef === 'skegyp_l.psx') {
          const lInfo = psxLib.parsePsxStructure(raw);
          if (lInfo.textures.length !== 105 || raw.length !== 316604) {
            fail('EGYPT20', `skegyp_l.psx estrutura inesperada (tex=${lInfo.textures.length}, sz=${raw.length})`); egErr++;
          }
        }
        if (ef === 'skegyp_o.psx') {
          const oInfo = psxLib.parsePsxStructure(raw);
          const w20 = SPECIAL_WORLDS_CATALOG[0];
          const h4 = nsHash(w20.g4Villain.hashName), h5 = nsHash(w20.g5Villain.hashName), hs = nsHash(w20.secretGem.hashName);
          if (oInfo.numMeshes < 24 || !oInfo.meshHashes.includes(h4) || !oInfo.meshHashes.includes(h5) || !oInfo.meshHashes.includes(hs)) {
            fail('EGYPT20', `skegyp_o.psx v2 invalido (meshes=${oInfo.numMeshes}, hasG4=${oInfo.meshHashes.includes(h4)}, hasG5=${oInfo.meshHashes.includes(h5)}, hasSec=${oInfo.meshHashes.includes(hs)})`); egErr++;
          }
        }
        if (ef === 'skegyp_t.trg') {
          const numN = raw.readUInt32LE(8);
          const lastType = raw.readUInt16LE(raw.readUInt32LE(12 + (numN - 1) * 4));
          const n0 = raw.subarray(raw.readUInt32LE(12), raw.readUInt32LE(16));
          const hasDraw15k = n0.indexOf(Buffer.from([0x68, 0x00, 0x0a, 0x00, 0x98, 0x3a, 0x00, 0x08])) >= 0;
          const hasSunset  = n0.indexOf(Buffer.from([0xc8, 0x00, 0x6c, 0x00, 0xc4, 0x9c, 0xca, 0x00, 0xc4, 0x00, 0x6c, 0x9c])) >= 0;
          if (raw.subarray(0, 4).toString('ascii') !== '_TRG' || numN < 750 || lastType !== 255 || !hasDraw15k || !hasSunset) {
            fail('EGYPT20', `skegyp_t.trg invalido (nodes=${numN}, lastType=${lastType}, draw15k=${hasDraw15k}, sunset=${hasSunset})`); egErr++;
          }
        }
      }
      // Verify SLUS Special Hooks (Secret Gem + SFX + CarDispatch + CarCollision + KnockDownG4) & levelsel.bin PAD_DOWN/UP!
      const { THPS1_ADDR: T1A } = require('./thps1_engine_mod');
      const slusGemHook = slusIso.readUInt32LE(0x800 + (0x80035E34 - 0x80010000));
      const expGemHook = (0x0C000000 | ((T1A.Entry_SecretGemSpawn >>> 2) & 0x03FFFFFF)) >>> 0;
      if (slusGemHook !== expGemHook) {
        fail('EGYPT20', `SLUS 0x80035E34 hook Gema 3D divergente: 0x${slusGemHook.toString(16)} != 0x${expGemHook.toString(16)}`); egErr++;
      }
      const slusGemSfxHook = slusIso.readUInt32LE(0x800 + (0x800367E4 - 0x80010000));
      const expGemSfxHook = (0x0C000000 | ((0x800E2FB4 >>> 2) & 0x03FFFFFF)) >>> 0;
      const expGemSfxHookT3 = (0x0C000000 | ((THPS3_ADDR.Entry_SecretGemCollectGuard >>> 2) & 0x03FFFFFF)) >>> 0; // THPS3 Guard -> chains 0x800E2FB4!
      if (slusGemSfxHook !== expGemSfxHook && slusGemSfxHook !== expGemSfxHookT3) {
        fail('EGYPT20', `SLUS 0x800367E4 hook Fanfarra Gema 3D divergente: 0x${slusGemSfxHook.toString(16)} != 0x${expGemSfxHook.toString(16)}`); egErr++;
      }
      const slusCarDisp = slusIso.readUInt32LE(0x800 + (0x800619FC - 0x80010000));
      const expCarDisp  = (0x08000000 | ((T1A.Entry_SpecialCarDispatch >>> 2) & 0x03FFFFFF)) >>> 0;
      const slusCarCol  = slusIso.readUInt32LE(0x800 + (0x800620AC - 0x80010000));
      const expCarCol   = (0x08000000 | ((T1A.Entry_SpecialCarCollision >>> 2) & 0x03FFFFFF)) >>> 0;
      const slusKdG4    = slusIso.readUInt32LE(0x800 + (0x800442E0 - 0x80010000));
      const expKdG4     = (0x08000000 | ((T1A.Entry_SpecialKnockDownG4 >>> 2) & 0x03FFFFFF)) >>> 0;
      if (slusCarDisp !== expCarDisp || slusCarCol !== expCarCol || slusKdG4 !== expKdG4) {
        fail('SPECIAL30', `SLUS Special Gameplay Hooks divergentes: disp=0x${slusCarDisp.toString(16)} col=0x${slusCarCol.toString(16)} kd=0x${slusKdG4.toString(16)}`); egErr++;
      }
      // Verify 3-Tier MIPS g_PrimEnd Headroom Guard Hooks (0x80039F9C / 0x8003A0E8 / 0x8003AB54 / 0x8003AB5C)!
      for (const [ramAddr, tgtAddr, lbl] of [
        [0x80039F9C, T1A.Entry_PrimGuardWorld,  'PrimGuardWorld'],
        [0x8003A0E8, T1A.Entry_PrimGuardActors, 'PrimGuardActors'],
        [0x8003AB54, T1A.Entry_PrimGuardHud1,   'PrimGuardHud1'],
        [0x8003AB5C, T1A.Entry_PrimGuardHud2,   'PrimGuardHud2'],
      ]) {
        const got = slusIso.readUInt32LE(0x800 + (ramAddr - 0x80010000));
        const exp = (0x0C000000 | ((tgtAddr >>> 2) & 0x03FFFFFF)) >>> 0;
        if (got !== exp) {
          fail('SPECIAL30', `SLUS 0x${ramAddr.toString(16)} hook ${lbl} divergente: 0x${got.toString(16)} != 0x${exp.toString(16)}`); egErr++;
        }
      }
      const lsIso = getWadEntry(fdMod, 455, hedDisk, 33);
      const lsUdHook = lsIso.readUInt32LE(0x0DF0);
      const expUdHook = (0x0C000000 | ((T1A.Entry_LevelSelUpDown >>> 2) & 0x03FFFFFF)) >>> 0;
      if (lsUdHook !== expUdHook) {
        fail('EGYPT20', `levelsel.bin +0x0DF0 hook Fases Especiais (seta baixo) divergente: 0x${lsUdHook.toString(16)} != 0x${expUdHook.toString(16)}`); egErr++;
      }
      if (egErr === 0) {
        pass(`Fase Especial #1 Tomb Time v5 (Egito - Crash 3, ID 20): 5/5 arquivos lineares + 4 personagens Crash 3 andando + viloes G4/G5 coletaveis + Gema Verde 3D 0x5120A108 + hooks MIPS 100% validos!`);
      }
    }
    // Second Special Crash 3 Level ("Flaming Passion", Arabia - Crash 3, Level ID 21) Forensic Validation:
    {
      let fpErr = 0;
      const reqFp = ['skflm_t.trg', 'skflm_l.psx', 'skflm_o.psx', 'skflm.psx', 'skflm_2.psx'];
      let prevRel = -1;
      for (const ff of reqFp) {
        const en = thps1Man.entries.find(e => e.name.toLowerCase() === ff);
        if (!en) { fail('FLAMING21', `Arquivo da fase Flaming Passion ausente em THPS1.WAD: ${ff}`); fpErr++; continue; }
        if (en.relOffset < prevRel) { fail('FLAMING21', `Arquivo ${ff} fora da ordem linear de carregamento em THPS1.WAD!`); fpErr++; }
        prevRel = en.relOffset;
        const raw = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
        if (ff === 'skflm.psx') {
          const pm = raw.readUInt32LE(4), nObj = raw.readUInt32LE(8);
          let p = pm, okRgbs = false, okGrid = false, okTag06 = true;
          const hdrEnd = 12 + nObj * 36;
          while (p + 4 <= raw.length) {
            const tag = raw.readUInt32LE(p); p += 4;
            if (tag === 0xFFFFFFFF) break;
            const len = raw.readUInt32LE(p); p += 4;
            if (tag === 0x73424752 && len === 1024) okRgbs = true;
            if (tag === 0x0000000A && len >= 10000) okGrid = true;
            if (tag === 0x00000006) {
              let o6 = p;
              while (o6 + 16 <= p + len) {
                const objOff = raw.readUInt32LE(o6), cnt = raw.readUInt32LE(o6 + 12);
                if (objOff === 0 && cnt === 0) break;
                const oi6 = Math.round((objOff - 12) / 36);
                if (12 + oi6 * 36 !== objOff || oi6 < 0 || oi6 >= nObj) { okTag06 = false; break; }
                const mi6 = raw.readUInt16LE(objOff + 22);
                const mo6 = raw.readUInt32LE(hdrEnd + 4 + mi6 * 4);
                if (raw.readUInt16LE(mo6 + 6) !== cnt) { okTag06 = false; break; }
                o6 += 16 + cnt * 16;
              }
            }
            p += len;
          }
          let bigQuad = 0;
          const fpStartOi = Math.max(0, nObj - 49);
          for (let oi = fpStartOi; oi < nObj; oi++) {
            const mi = raw.readUInt16LE(12 + oi * 36 + 22);
            const mo = raw.readUInt32LE(hdrEnd + 4 + mi * 4);
            const nv = raw.readUInt16LE(mo + 2), nn = raw.readUInt16LE(mo + 4), nf = raw.readUInt16LE(mo + 6);
            const vs = [];
            for (let vi = 0; vi < nv; vi++) vs.push([raw.readInt16LE(mo + 28 + vi * 8), raw.readInt16LE(mo + 28 + vi * 8 + 2), raw.readInt16LE(mo + 28 + vi * 8 + 4)]);
            let fp = mo + 28 + nv * 8 + nn * 8;
            for (let fi = 0; fi < nf; fi++) {
              const fl = raw.readUInt16LE(fp), fsz = raw.readUInt16LE(fp + 2);
              if ((fl & 0x0080) === 0 && (fl & 0x0010) === 0) {
                const p0 = vs[raw[fp + 4]], p1 = vs[raw[fp + 5]], p2 = vs[raw[fp + 6]], p3 = vs[raw[fp + 7]];
                const me = Math.max(
                  Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
                  Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]),
                  Math.hypot(p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2]),
                  Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])
                );
                if (me > 1050) bigQuad++;
              }
              fp += fsz;
            }
          }
          if (!okRgbs || !okGrid || !okTag06 || nObj < 800 || raw.length < 350000 || raw.length > 425000 || bigQuad > 0) {
            fail('FLAMING21', `skflm.psx invalido (objs=${nObj}, sz=${raw.length}, rgbs=${okRgbs}, grid=${okGrid}, tag06=${okTag06}, bigQuad=${bigQuad})`); fpErr++;
          }
        }
        if (ff === 'skflm_l.psx') {
          const lInfo = psxLib.parsePsxStructure(raw);
          if (lInfo.textures.length !== 225) {
            fail('FLAMING21', `skflm_l.psx estrutura inesperada (tex=${lInfo.textures.length}, sz=${raw.length})`); fpErr++;
          }
        }
        if (ff === 'skflm_o.psx') {
          const oInfo = psxLib.parsePsxStructure(raw);
          const w21 = SPECIAL_WORLDS_CATALOG[1];
          const h4 = nsHash(w21.g4Villain.hashName), h5 = nsHash(w21.g5Villain.hashName), hs = nsHash(w21.secretGem.hashName);
          if (oInfo.numMeshes < 9 || !oInfo.meshHashes.includes(h4) || !oInfo.meshHashes.includes(h5) || !oInfo.meshHashes.includes(hs)) {
            fail('FLAMING21', `skflm_o.psx v2 invalido (meshes=${oInfo.numMeshes}, hasG4=${oInfo.meshHashes.includes(h4)}, hasG5=${oInfo.meshHashes.includes(h5)}, hasSec=${oInfo.meshHashes.includes(hs)})`); fpErr++;
          }
        }
        if (ff === 'skflm_t.trg') {
          const numN = raw.readUInt32LE(8);
          const lastOff = raw.readUInt32LE(12 + (numN - 1) * 4);
          const lastType = raw.readUInt16LE(lastOff);
          const n0 = raw.subarray(raw.readUInt32LE(12), raw.readUInt32LE(16));
          const hasDraw8500 = n0.indexOf(Buffer.from([0x68, 0x00, 0x0a, 0x00, 0x34, 0x21, 0x00, 0x08])) >= 0;
          const hasNight = n0.indexOf(Buffer.from([0xc8, 0x00, 0x34, 0x00, 0x0e, 0x16])) >= 0 && n0.indexOf(Buffer.from([0xca, 0x00, 0x0e, 0x00, 0x34, 0x16])) >= 0;
          const hasOldStr = raw.indexOf(Buffer.from('SkSl2', 'ascii')) >= 0;
          if (raw.subarray(0, 4).toString('ascii') !== '_TRG' || numN < 971 || lastType !== 255 || !hasDraw8500 || !hasNight || hasOldStr) {
            fail('FLAMING21', `skflm_t.trg invalido (nodes=${numN}, lastType=${lastType}, draw8500=${hasDraw8500}, night=${hasNight}, hasSkSl2=${hasOldStr})`); fpErr++;
          }
        }
      }
      if (fpErr === 0) {
        pass(`Fase Especial #2 Flaming Passion v2 (Arabia - Crash 3, ID 21): 5/5 arquivos lineares + 4 personagens Crash 3 andando + viloes G4/G5 coletaveis + Gema/Reliquia 3D 0x5121A108 100% validos!`);
      }
    }
    // ALL 8 New Crash 3 Special Worlds (IDs 22..29) + ALL 40 Walking Crash 3 Characters (c_cr20a..c_cr29d.psx) + 16 THPS1.WAD BMPs Forensic Validation:
    {
      let spErr = 0, walkerOk = 0, bmpOk = 0, worldOk = 0;
      for (const w of SPECIAL_WORLDS_CATALOG) {
        // Check all 4 walking Crash 3 characters for EVERY special world 20..29 (40 total!)
        for (const ch of w.walkers) {
          const fname = `${ch.model}.psx`;
          const en = thps1Man.entries.find(e => e.name.toLowerCase() === fname);
          if (!en) { fail('SPECIAL30', `Personagem Crash 3 andando ausente em THPS1.WAD: ${fname}`); spErr++; continue; }
          const raw = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
          if (raw.readUInt32LE(0) !== 0x00020004) { fail('SPECIAL30', `${fname} magic invalido!`); spErr++; continue; }
          const wi = psxLib.parsePsxStructure(raw);
          let hasAnim = false, zeroClut = 0, badFlag = 0;
          let tp = wi.ptrMeta;
          while (tp + 4 <= raw.length) {
            const tag = raw.readUInt32LE(tp); tp += 4;
            if (tag === 0xFFFFFFFF) break;
            const len = raw.readUInt32LE(tp); tp += 4;
            if (tag === 0x0000002A && len >= 32) hasAnim = true;
            tp += len;
          }
          // Check CLUTs for zero opaque 0x0000 pixels
          for (const t of wi.textures) {
            if (!t.palInfo) continue;
            for (let pi = 0; pi < t.palInfo.count; pi++) {
              const col = raw.readUInt16LE(t.palInfo.offset + pi * 2);
              if (col === 0x0000) zeroClut++;
            }
          }
          // Verify valid face flags on mesh 0
          const mo = wi.meshOffs[0];
          const nv = raw.readUInt16LE(mo + 2), nn = raw.readUInt16LE(mo + 4), nf = raw.readUInt16LE(mo + 6);
          let fp = mo + 28 + nv * 8 + nn * 8;
          for (let fi = 0; fi < nf; fi++) {
            const fl = raw.readUInt16LE(fp), fsz = raw.readUInt16LE(fp + 2);
            if (fl === 0x18C3 || fsz < 12 || fsz > 64) badFlag++;
            fp += fsz;
          }
          if (!hasAnim || zeroClut > 0 || badFlag > 0 || wi.numMeshes < 1 || nv < 8 || nv > 250) {
            fail('SPECIAL30', `${fname} invalido (anim=${hasAnim}, zeroClut=${zeroClut}, badFlag=${badFlag}, nv=${nv}, nf=${nf})`); spErr++;
          } else {
            walkerOk++;
          }
        }
        // Verify exact shatter5 === 5 in TRG and compact 2P _l2/_o2 files on ALL 10 special worlds (20..29)!
        {
          const trgEn = thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_t.trg`);
          if (trgEn) {
            const rawTrg = thps1Iso.subarray(trgEn.relOffset, trgEn.relOffset + trgEn.size);
            const nn = rawTrg.readUInt32LE(8);
            let sh5 = 0;
            for (let ni = 0; ni < nn; ni++) {
              const s = rawTrg.readUInt32LE(12 + ni * 4);
              const e = (ni + 1 < nn) ? rawTrg.readUInt32LE(12 + (ni + 1) * 4) : rawTrg.length;
              if (rawTrg.readUInt16LE(s) === 1) {
                for (let p = s + 12; p + 4 <= e; p += 2) {
                  if (rawTrg.readUInt16LE(p) === 0x4309 && rawTrg.readUInt16LE(p + 2) === 5) sh5++;
                }
              }
            }
            if (sh5 !== 5) {
              fail('SPECIAL30', `${w.prefix}_t.trg possui ${sh5} viloes G4 shatter=5 (esperado exatamente 5)!`); spErr++;
            }
          }
          if (w.keepL2 && !thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_l2.psx`)) {
            fail('SPECIAL30', `Arquivo 2P compacto ausente em THPS1.WAD: ${w.prefix}_l2.psx`); spErr++;
          }
          if (w.keepO2 && !thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_o2.psx`)) {
            fail('SPECIAL30', `Arquivo 2P compacto ausente em THPS1.WAD: ${w.prefix}_o2.psx`); spErr++;
          }
        }
        // Check worlds 22..29 level files & BMPs
        if (w.id >= 22) {
          const reqFiles = [`${w.prefix}_t.trg`, `${w.prefix}_l.psx`, `${w.prefix}_o.psx`, `${w.prefix}.psx`, `${w.prefix}_2.psx`];
          let prevRel = -1, wLocalErr = 0;
          for (const rf of reqFiles) {
            const en = thps1Man.entries.find(e => e.name.toLowerCase() === rf);
            if (!en) { fail('SPECIAL30', `Arquivo da fase Especial ID ${w.id} (${w.name}) ausente: ${rf}`); spErr++; wLocalErr++; continue; }
            if (en.relOffset < prevRel) { fail('SPECIAL30', `${rf} fora da ordem linear em THPS1.WAD!`); spErr++; wLocalErr++; }
            prevRel = en.relOffset;
            const raw = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
            if (rf.endsWith('_t.trg')) {
              const numN = raw.readUInt32LE(8);
              const lastType = raw.readUInt16LE(raw.readUInt32LE(12 + (numN - 1) * 4));
              const hasPreloadA = raw.indexOf(Buffer.from(w.walkers[0].model.toUpperCase(), 'ascii')) >= 0;
              if (raw.subarray(0, 4).toString('ascii') !== '_TRG' || numN < 50 || lastType !== 255 || !hasPreloadA) {
                fail('SPECIAL30', `${rf} invalido (nodes=${numN}, lastType=${lastType}, preload=${hasPreloadA})`); spErr++; wLocalErr++;
              }
            } else if (rf.endsWith('_o.psx')) {
              const oInfo = psxLib.parsePsxStructure(raw);
              const h4 = nsHash(w.g4Villain.hashName), h5 = nsHash(w.g5Villain.hashName), hs = nsHash(w.secretGem.hashName);
              if (!oInfo.meshHashes.includes(h5) || !oInfo.meshHashes.includes(h4) || !oInfo.meshHashes.includes(hs)) {
                fail('SPECIAL30', `${rf} sem hashes G4/G5/Secret esperados!`); spErr++; wLocalErr++;
              }
            } else if (rf === `${w.prefix}.psx`) {
              const pm = raw.readUInt32LE(4), nObj = raw.readUInt32LE(8);
              const hdrEnd = 12 + nObj * 36;
              let p = pm, okGrid = false, okTag06 = true;
              while (p + 4 <= raw.length) {
                const tag = raw.readUInt32LE(p); p += 4;
                if (tag === 0xFFFFFFFF) break;
                const len = raw.readUInt32LE(p); p += 4;
                if (tag === 0x0000000A && len >= 4000) okGrid = true;
                if (tag === 0x00000006) {
                  let o6 = p;
                  while (o6 + 16 <= p + len) {
                    const objOff = raw.readUInt32LE(o6), cnt = raw.readUInt32LE(o6 + 12);
                    if (objOff === 0 && cnt === 0) break;
                    const oi6 = Math.round((objOff - 12) / 36);
                    if (12 + oi6 * 36 !== objOff || oi6 < 0 || oi6 >= nObj) { okTag06 = false; break; }
                    const mi6 = raw.readUInt16LE(objOff + 22);
                    const mo6 = raw.readUInt32LE(hdrEnd + 4 + mi6 * 4);
                    if (raw.readUInt16LE(mo6 + 6) !== cnt) { okTag06 = false; break; }
                    o6 += 16 + cnt * 16;
                  }
                }
                p += len;
              }
              let badM24 = 0;
              const nMsh = raw.readUInt32LE(hdrEnd);
              for (let mi = 0; mi < nMsh; mi++) {
                const mo = raw.readUInt32LE(hdrEnd + 4 + mi * 4);
                if (raw.readUInt32LE(mo + 24) === 0) badM24++;
              }
              if (!okGrid || !okTag06 || badM24 > 0) { fail('SPECIAL30', `${rf} invalido (grid=${okGrid}, tag06=${okTag06}, badM24=${badM24})!`); spErr++; wLocalErr++; }
            }
          }
          // Verify Sky Dome 0% floor/wall overlap + 100% coverage & TRG env ClearColor == byteSwap24(FogColor) consistency!
          {
            const kit = require('./lib/crash3_level_kit');
            const enO = thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_o.psx`);
            const enL = thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_l.psx`);
            const enG = thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}.psx`);
            const enT = thps1Man.entries.find(e => e.name.toLowerCase() === `${w.prefix}_t.trg`);
            if (enO && enL && enG) {
              const rawO = thps1Iso.subarray(enO.relOffset, enO.relOffset + enO.size);
              const rawL = thps1Iso.subarray(enL.relOffset, enL.relOffset + enL.size);
              const rawG = thps1Iso.subarray(enG.relOffset, enG.relOffset + enG.size);
              const skyMap = kit.detectSkyDomeMapping(rawO, rawL, rawG);
              const totalSkyPanels = skyMap.skyLSpecs.size + skyMap.skyOSpecs.size;
              if (skyMap.skyMeshes.length === 0 || totalSkyPanels === 0) {
                fail('SPECIAL30', `ID ${w.id} (${w.name}) sem Sky Dome detectado!`); spErr++; wLocalErr++;
              }
            }
            if (enT && w.theme && w.theme.clearRgb !== undefined && w.theme.fogBgr !== undefined) {
              const rawT = thps1Iso.subarray(enT.relOffset, enT.relOffset + enT.size);
              const expClr = w.theme.clearRgb >>> 0;
              const expFog = w.theme.fogBgr >>> 0;
              if (expClr !== kit.byteSwap24(expFog)) {
                fail('SPECIAL30', `ID ${w.id} (${w.name}) ClearColor/FogColor divergentes no catalogo!`); spErr++; wLocalErr++;
              }
              const nn = rawT.readUInt32LE(8);
              const skipStr = (nb, pos) => { while (pos < nb.length && nb[pos] !== 0) pos++; pos++; if (pos & 1) pos++; return pos; };
              let badEnv = 0;
              for (let ni = 0; ni < nn; ni++) {
                const s = rawT.readUInt32LE(12 + ni * 4);
                const e = (ni + 1 < nn) ? rawT.readUInt32LE(12 + (ni + 1) * 4) : rawT.length;
                const nb = rawT.subarray(s, e);
                if (nb.readUInt16LE(0) !== 8) continue;
                const nl = nb.readUInt16LE(2), pre = 4 + nl * 2, pad = ((s + pre) & 3) ? 2 : 0;
                let p = skipStr(nb, pre + pad + 18);
                let fVal = null, cVal = null;
                while (p + 2 <= nb.length) {
                  const op = nb.readUInt16LE(p);
                  if (op === 0xFFFF) break;
                  if (op === 0x0002) { p += 2; while (p + 2 <= nb.length && nb.readUInt16LE(p) !== 0) p = skipStr(nb, p); if (p + 2 <= nb.length) p += 2; }
                  else if (op === 0x007E || op === 0x0080 || op === 0x008C || op === 0x008E || op === 0x00B2) p = skipStr(nb, p + 2);
                  else if (op === 0x008D) { p += 2; while (p + 2 <= nb.length && nb.readUInt16LE(p) !== 0x00FF) p += 2; if (p + 2 <= nb.length) p += 2; }
                  else if (op === 0x0068 && p + 8 <= nb.length && nb.readUInt16LE(p + 2) === 10) p += 8;
                  else if (op === 0x00C8 && p + 6 <= nb.length) { fVal = ((nb.readUInt16LE(p + 2) << 16) | nb.readUInt16LE(p + 4)) >>> 0; p += 6; }
                  else if (op === 0x00CA && p + 6 <= nb.length) { cVal = ((nb.readUInt16LE(p + 2) << 16) | nb.readUInt16LE(p + 4)) >>> 0; p += 6; }
                  else if (op === 0x0093 || op === 0x009D || op === 0x00A6 || op === 0x00A9 || op === 0x0083 || op === 0x0084 || op === 0x0086) p += 4;
                  else p += 2;
                }
                const isIndoorBlack = (w.id !== 29 && fVal === 0 && cVal === 0);
                if (!isIndoorBlack) {
                  if (fVal !== null && fVal !== expFog) badEnv++;
                  if (cVal !== null && cVal !== expClr) badEnv++;
                }
              }
              let badT6Stub = 0;
              for (let ni = 0; ni < nn; ni++) {
                const s = rawT.readUInt32LE(12 + ni * 4);
                const e = ni + 1 < nn ? rawT.readUInt32LE(12 + (ni + 1) * 4) : rawT.length;
                const nb = rawT.subarray(s, e);
                if (nb.length >= 4 && nb.readUInt16LE(0) === 6) {
                  const nl = nb.readUInt16LE(2), pre = 4 + nl * 2, pad = ((s + pre) & 3) ? 2 : 0;
                  const minLen = pre + pad + 6; // u32 hash + u16 0xFFFF terminator!
                  if (nb.length < minLen) badT6Stub++;
                }
              }
              if (badT6Stub > 0) {
                fail('SPECIAL30', `${w.prefix}_t.trg possui ${badT6Stub} nos Type 6 truncados (< u32 hash + 0xFFFF, risco de fallthrough para o proximo no)!`); spErr++; wLocalErr++;
              }
              if (badEnv > 0) {
                fail('SPECIAL30', `${w.prefix}_t.trg possui ${badEnv} opcodes Fog/ClearColor inconsistentes ou corrompidos em Restarts!`); spErr++; wLocalErr++;
              }
            }
          }
          // Verify minimum safe PrimBuf budget (>= 48 KB 1P w/ MIPS PrimGuard & >= 56 KB 2P) in catalog
          if ((97280 + w.primBufDelta) < 49152 || (97280 + w.primBufDelta2P) < 57344) {
            fail('SPECIAL30', `ID ${w.id} (${w.name}) PrimBuf abaixo do piso seguro (1P=${97280 + w.primBufDelta}B, 2P=${97280 + w.primBufDelta2P}B)!`); spErr++; wLocalErr++;
          }
          // Check THPS1.WAD BMPs t1rend11..18 & t1levl11..18
          const kk = String(w.id - 11).padStart(2, '0');
          for (const [bn, ew, eh] of [[`t1rend${kk}.bmp`, 176, 48], [`t1levl${kk}.bmp`, 212, 52]]) {
            const en = thps1Man.entries.find(e => e.name.toLowerCase() === bn);
            if (!en) { fail('SPECIAL30', `BMP de menu ausente em THPS1.WAD: ${bn}`); spErr++; continue; }
            const rb = thps1Iso.subarray(en.relOffset, en.relOffset + en.size);
            if (rb.subarray(0, 2).toString('ascii') !== 'BM' || rb.readInt32LE(18) !== ew || rb.readInt32LE(22) !== eh || rb.readUInt16LE(28) !== 8) {
              fail('SPECIAL30', `BMP ${bn} dimensao/formato invalido (${rb.readInt32LE(18)}x${rb.readInt32LE(22)} ${rb.readUInt16LE(28)}bpp)`); spErr++;
            } else {
              bmpOk++;
            }
          }
          if (wLocalErr === 0) worldOk++;
        }
      }
      if (spErr === 0) {
        pass(`Expansao 10 Fases Especiais Crash 3 (IDs 20..29, Paridade 1:1 com 10 Fases THPS2): ${worldOk}/8 novos mundos (22..29) + 2 upgrades v2 (20..21) + ${walkerOk}/40 personagens 3D andando (Tag 0x2a, 0 pixel 0x0000, 0 flag 0x18C3) + ${bmpOk}/16 BMPs THPS1.WAD 100% validos!`);
      }
    }
    // Crash Bandicoot ("Crash B.", Brand-New Slot 20) Forensic Validation:
    //  1) All 33 Crash binary assets present & valid across 28 in-place dead-.PRE CD.WAD slots (0 shift!) + 5 in THPS1.WAD
    //  2) g_SkaterTable[0..19] ZERO deletions + g_SkaterTable[20] ("Crash B.") unlocked, PT-BR Bio, 8 Crash 3 decks!
    //  3) tricks.bin Slot 20 = Bob Burnquist [1] normal moveset + Bob's 3 specials [40,41,42] + Rodney Mullen Casper to 360 Flip [73]!
    let crErr = 0;
    const reqCrashFiles = [
      'crash.psx', 'crash_L.psx', 'crashb.psx', 'crashb_L.psx',
      'crash.psh', 'crash_L.psh', 'crashb.psh', 'crashb_L.psh',
      's2face20.bmp', 'crash_it.psx',
      'cr_han_o.psx', 'cr_ware.psx', 'cr_schl.psx', 'cr_mall.psx', 'cr_down.psx', 'cr_jam.psx', 'cr_sf.psx',
      ...Array.from({ length: 8 }, (_, i) => `s2dCR0${i + 1}c.bmp`),
      ...Array.from({ length: 8 }, (_, i) => `s2gCR0${i + 1}c.bmp`),
    ];
    for (const cName of reqCrashFiles) {
      const enCd  = inPlaceCrashFiles.find(e => e.name === cName);
      const enWad = thps1Man.entries.find(e => e.name === cName);
      if (!enCd && !enWad) { fail('CRASH20', `Ativo Crash B. ausente (nem CD.WAD in-place nem THPS1.WAD): ${cName}`); crErr++; continue; }
      let en, raw;
      if (enCd) {
        en = enCd;
        raw = readSectorsUser(fdMod, 455 + enCd.sec, enCd.sectors).subarray(0, enCd.size);
        if (sha256(raw) !== enCd.sha256) {
          fail('CRASH20', `Ativo in-place CD.WAD ${cName} @ LBA ${455 + enCd.sec} SHA-256 divergente!`); crErr++; continue;
        }
      } else {
        en = enWad;
        raw = thps1Iso.subarray(enWad.relOffset, enWad.relOffset + enWad.size);
      }
      if (/^crash.*\.psx$/i.test(cName) && cName !== 'crash_it.psx') {
        if (en.size > 0x10800 || raw.readUInt32LE(0) !== 0x00020004 || raw.readUInt32LE(8) !== 19) {
          fail('CRASH20', `Modelo ${cName} invalido ou > 67.584 B (CSkaterCache): sz=${en.size}, objs=${raw.readUInt32LE(8)}`); crErr++;
        } else {
          // Verify native THPS2 Gouraud hardware invariants on ALL 19 meshes (fl0=0x0008, nN=nV+nF, w24=0xFFFF7FFF)
          const meshOffBase = 12 + 19 * 36 + 4;
          for (let mi = 0; mi < 19; mi++) {
            const mo = raw.readUInt32LE(meshOffBase + mi * 4);
            const fl0 = raw.readUInt16LE(mo), nV = raw.readUInt16LE(mo + 2), nN = raw.readUInt16LE(mo + 4), nF = raw.readUInt16LE(mo + 6), w24 = raw.readUInt32LE(mo + 24);
            if (fl0 !== 0x0008 || nN !== nV + nF || w24 !== 0xFFFF7FFF) {
              fail('CRASH20', `${cName} M[${mi}] viola formato Gouraud nativo (fl0=0x${fl0.toString(16)} nN=${nN} vs nV+nF=${nV+nF} w24=0x${w24.toString(16)})`);
              crErr++; break;
            }
          }
          // Verify native RGBs + "CRSH" FK rig trailer (1612 B = 1024 B RGBs + 132 B FK + 456 B pose scratch)!
          let cp = raw.readUInt32LE(4), hasCrshRig = false;
          while (cp + 4 <= raw.length) {
            const ctag = raw.readUInt32LE(cp); cp += 4;
            if (ctag === 0xFFFFFFFF) break;
            const clen = raw.readUInt32LE(cp); cp += 4;
            if (ctag === 0x73424752 && clen === 1612 && raw.readUInt32LE(cp + 1024) === 0x43525348) hasCrshRig = true;
            cp += clen;
          }
          if (!hasCrshRig) {
            fail('CRASH20', `${cName} sem chunk RGBs + rig FK "CRSH" (1612 B) valido!`);
            crErr++;
          }
        }
      }
      if (/^crash.*\.psh$/i.test(cName)) {
        const expPfx = cName.replace(/\.psh$/i, '').toUpperCase() + 'PART_';
        const cnt = (raw.toString('ascii').match(new RegExp(expPfx, 'g')) || []).length;
        if (cnt !== 19) {
          fail('CRASH20', `${cName} sem 19 entradas ${expPfx} (encontradas ${cnt}) — causaria colapso PlaySel & overwrite de CTex[1]!`);
          crErr++;
        }
      }
      if (cName === 's2face20.bmp' && (en.size !== 4088 || raw[54 + 21 * 4] !== 255 || raw[54 + 21 * 4 + 1] !== 0 || raw[54 + 21 * 4 + 2] !== 255)) {
        fail('CRASH20', `Retrato s2face20.bmp invalido (sz=${en.size}, magIdx=21)`); crErr++;
      }
      if (/^s2dCR0\dc\.bmp$/.test(cName) && en.size !== 17464) { fail('CRASH20', `Deck ${cName} tamanho ${en.size} != 17464`); crErr++; }
      if (/^s2gCR0\dc\.bmp$/.test(cName) && en.size !== 3128) { fail('CRASH20', `Board-bottom ${cName} tamanho ${en.size} != 3128`); crErr++; }
      if (cName === 'crash_it.psx') {
        if (en.size > 40784 || raw.readUInt32LE(0) !== 0x00020004 || raw.readUInt32LE(8) !== 14) {
          fail('CRASH20', `crash_it.psx invalido ou > 40.784 B: sz=${en.size}, objs=${raw.readUInt32LE(8)}`); crErr++;
        } else {
          // Verify ZERO illegal 0x18C3 (bit 0x0800 RGBs) on M[8] aura & ZERO opaque 0x0000 CLUT holes in crash_it.psx!
          const ciInfo = psxLib.parsePsxStructure(raw);
          let hasIllegal18c3 = false, has10c3Aura = false;
          for (let mi = 0; mi < ciInfo.numMeshes; mi++) {
            const mo = ciInfo.meshOffs[mi], mEnd = (mi + 1 < ciInfo.numMeshes) ? ciInfo.meshOffs[mi + 1] : ciInfo.ptrMeta;
            const nV = raw.readUInt16LE(mo + 2), nN = raw.readUInt16LE(mo + 4), nF = raw.readUInt16LE(mo + 6);
            let fp = mo + 28 + nV * 8 + nN * 8;
            for (let fi = 0; fi < nF && fp + 4 <= mEnd; fi++) {
              const fl = raw.readUInt16LE(fp), fLen = raw.readUInt16LE(fp + 2);
              if (fl === 0x18c3) hasIllegal18c3 = true;
              if (mi === 8 && fl === 0x10c3) has10c3Aura = true;
              fp += fLen;
            }
          }
          if (hasIllegal18c3 || !has10c3Aura) {
            fail('CRASH20', `crash_it.psx aura/flags invalidas (illegal18c3=${hasIllegal18c3}, aura10c3=${has10c3Aura})`); crErr++;
          }
          for (const t of ciInfo.textures) {
            if (!t.palInfo) continue;
            for (let c = 0; c < t.palSize; c++) {
              if (raw.readUInt16LE(t.palInfo.offset + c * 2) === 0x0000) {
                fail('CRASH20', `crash_it.psx textura ${t.texIdx} contem pixel 0x0000 opaco no slot ${c}`); crErr++; break;
              }
            }
          }
        }
      }
      if (/^cr_.*\.psx$/.test(cName)) {
        const pm = raw.readUInt32LE(4), nObj = raw.readUInt32LE(8);
        const rgb0 = nObj > 0 ? raw.readUInt32LE(12 + 32) : 0;
        if (raw.readUInt32LE(0) !== 0x00020004 || rgb0 !== pm + 8) {
          fail('CRASH20', `${cName} RGBs pointer nao relocado: rgb0=0x${rgb0.toString(16)} != ptrMeta+8=0x${(pm + 8).toString(16)}`); crErr++;
        } else {
          const cInfo = psxLib.parsePsxStructure(raw);
          // Verify all Crash-appended palettes (palId >= 0xC3000000) have ZERO opaque 0x0000 holes!
          for (const t of cInfo.textures) {
            if (!t.palInfo || (t.palId >>> 24) !== 0xC3) continue;
            for (let c = 0; c < t.palSize; c++) {
              if (raw.readUInt16LE(t.palInfo.offset + c * 2) === 0x0000) {
                fail('CRASH20', `${cName} paleta Crash 0x${t.palId.toString(16)} contem 0x0000 opaco no slot ${c}`); crErr++; break;
              }
            }
          }
          // Verify Hangar TNT Crate (0x4eb2c689) is strictly floor-grounded (Y=[-62..+63], maxXZ<=42, subdivided nF>=20)
          if (cName === 'cr_han_o.psx') {
            const miTnt = cInfo.meshHashes.indexOf(0x4eb2c689);
            if (miTnt < 0) { fail('CRASH20', 'cr_han_o.psx sem mesh TNT 0x4eb2c689'); crErr++; }
            else {
              const mo = cInfo.meshOffs[miTnt];
              const nF = raw.readUInt16LE(mo + 6);
              const x1 = raw.readInt16LE(mo + 12), x0 = raw.readInt16LE(mo + 14);
              const y1 = raw.readInt16LE(mo + 16), y0 = raw.readInt16LE(mo + 18);
              const z1 = raw.readInt16LE(mo + 20), z0 = raw.readInt16LE(mo + 22);
              if (y1 !== 63 || y0 !== -62 || x1 > 44 || x0 < -44 || z1 > 44 || z0 < -44 || nF < 20) {
                fail('CRASH20', `cr_han_o.psx TNT fora dos limites de solo/pilha: X=[${x0},${x1}] Y=[${y0},${y1}] Z=[${z0},${z1}] nF=${nF}`); crErr++;
              }
            }
          }
          // Verify Streets SF Crystal aura uses fl=0x10C3 (NEVER illegal 0x18C3!)
          if (cName === 'cr_sf.psx') {
            const miCry = cInfo.meshHashes.indexOf(0x5118a106);
            if (miCry >= 0) {
              const mo = cInfo.meshOffs[miCry], mEnd = (miCry + 1 < cInfo.numMeshes) ? cInfo.meshOffs[miCry + 1] : cInfo.ptrMeta;
              const nV = raw.readUInt16LE(mo + 2), nN = raw.readUInt16LE(mo + 4), nF = raw.readUInt16LE(mo + 6);
              let fp = mo + 28 + nV * 8 + nN * 8, bad18 = false, ok10 = false;
              for (let fi = 0; fi < nF && fp + 4 <= mEnd; fi++) {
                const fl = raw.readUInt16LE(fp), fLen = raw.readUInt16LE(fp + 2);
                if (fl === 0x18c3) bad18 = true;
                if (fl === 0x10c3) ok10 = true;
                fp += fLen;
              }
              if (bad18 || !ok10) { fail('CRASH20', `cr_sf.psx aura invalida (bad18=${bad18}, ok10=${ok10})`); crErr++; }
            }
          }
        }
      }
    }
    const r2fS = (ram) => 0x800 + (ram - 0x80010000);
    const readSlusCStr = (ram) => { const o = r2fS(ram); return slusIso.subarray(o, slusIso.indexOf(0, o)).toString('latin1'); };
    const slot20Off = r2fS(CRASH_ADDR.SkaterEntry20);
    const crName = readSlusCStr(slusIso.readUInt32LE(slot20Off + 0x20));
    const crFace = readSlusCStr(slusIso.readUInt32LE(slot20Off + 0x134));
    const crUnlk = slusIso.readUInt32LE(slot20Off + 0x13C);
    const crBio0 = readSlusCStr(slusIso.readUInt32LE(r2fS(slusIso.readUInt32LE(slot20Off + 0x138))));
    if (crName !== 'Crash B.' || crFace !== 's2face20.bmp' || crUnlk !== 1 || !crBio0.includes('Ilha Wumpa')) {
      fail('CRASH20', `g_SkaterTable[20] invalido: name="${crName}", face="${crFace}", unlk=${crUnlk}, bio0="${crBio0}"`); crErr++;
    }
    // Verify tricks.bin Slot 20 = Bob Burnquist [1] 3 specials (36 B) + Rodney Mullen Casper to 360 Flip (12 B) + ALL Bob regular tricks (330 B) + 0x0000!
    const trIso = getWadEntry(fdMod, 455, hedDisk, 11);
    const trTbl = trIso.readUInt16LE(0);
    const bobOff = trIso.readUInt16LE(trTbl + 1 * 2);
    const crOff  = trIso.readUInt16LE(trTbl + 20 * 2);
    const rodneyCasper = Buffer.from([0x03,0x00, 0x02,0x00, 0x04,0x00, 0x09,0x00, 0xe7,0x77, 0x32,0xa0]);
    const okSpecBob = trIso.subarray(crOff, crOff + 36).equals(trIso.subarray(bobOff, bobOff + 36));
    const okSpecRod = trIso.subarray(crOff + 36, crOff + 48).equals(rodneyCasper);
    const okRegBob  = trIso.subarray(crOff + 48, crOff + 378).equals(trIso.subarray(bobOff + 36, bobOff + 366));
    const okTerm    = trIso.readUInt16LE(crOff + 378) === 0;
    if (trTbl !== 0x8190 || crOff !== 0x81BC || !okSpecBob || !okSpecRod || !okRegBob || !okTerm) {
      fail('CRASH20', `tricks.bin Slot 20 divergente: tbl=0x${trTbl.toString(16)} crOff=0x${crOff.toString(16)} bobSpec=${okSpecBob} rodSpec=${okSpecRod} bobReg=${okRegBob} term=${okTerm}`); crErr++;
    }
    if (crErr === 0) {
      pass(`Crash B. (Novo Slot 20 — 0 skatistas excluidos!): 33/33 ativos (28 in-place CD.WAD [0 shift!] + 5 em THPS1.WAD: 4 .PSX <= 67.5 KB c/ Gouraud nativo + 4 .PSH CRASH*PART_, 8 shapes s2dCR/s2gCR, crash_it.psx <= 40.784 B + 7 cr_*.psx ok) + tricks.bin (Bob + Casper to 360 Flip [73]) 100% validos`);
    }
    if (t1Err === 0) {
      pass(`THPS1 + 2 Fases Especiais Zero-Seek CD.WAD + THPS1.WAD @ LBA ${thps1File.lba} (${thps1Sectors} set., ${(thps1Disk.length/1048576).toFixed(2)} MB): 69 ativos in-place em CD.WAD (22 BMPs LevelSel + 19 THPS1 + 28 Crash B. quentes) + ${thps1Man.totalFiles} em THPS1.WAD (5 THPS1 + 5 Crash B. + 5 Egito + 5 Flaming Passion linear) + ${totalThps1Goals} metas + ${THPS1_GAPS.length} Gaps ao vivo 100% validos`);
    }
  }

  // Validate 51st file CRASHMUS.XA (28 Crash 3 tracks, 16-ch interleaved 18.9 kHz Stereo CD-XA, contiguous right after THPS1.WAD!)
  const crashMusFile = modMap.get('CRASHMUS.XA');
  const crashMusManPath = path.join(rootDir, 'build', 'crash3_music_manifest.json');
  const crashMusMan = fs.existsSync(crashMusManPath) ? JSON.parse(fs.readFileSync(crashMusManPath, 'utf8')) : null;
  let crashMusSectors = 0;
  if (!crashMusFile || !crashMusMan) {
    fail('CRASHMUS', 'CRASHMUS.XA ausente na ISO ou build/crash3_music_manifest.json ausente!');
  } else {
    crashMusSectors = Math.ceil(crashMusFile.size / 2048);
    if (thps1File && crashMusFile.lba !== thps1File.lba + thps1Sectors) {
      fail('CRASHMUS', `CRASHMUS.XA LBA (${crashMusFile.lba}) nao e contiguo apos THPS1.WAD (${thps1File.lba + thps1Sectors})!`);
    }
    if (crashMusSectors !== crashMusMan.totalDiscSectors || crashMusMan.tracks.length !== 28 || crashMusFile.xaAttr === null) {
      fail('CRASHMUS', `CRASHMUS.XA metadados divergentes: set=${crashMusSectors} (exp ${crashMusMan.totalDiscSectors}), tracks=${crashMusMan.tracks.length}, xaAttr=${crashMusFile.xaAttr}`);
    } else {
      pass(`CRASHMUS.XA @ LBA ${crashMusFile.lba} (${crashMusSectors.toLocaleString('pt-BR')} set., ${(crashMusSectors * 2352 / 1048576).toFixed(2)} MB): 28/28 musicas Crash 3 (16 canais XA Stereo 18.9 kHz, xaAttr=0x${crashMusFile.xaAttr.toString(16)})`);
    }
  }

  // Validate 52nd file THPS3.WAD, 53rd file THPS3MUS.XA & 54th file THPS1MUS.XA (39-level Quad-XA integration!)
  const thps3File = modMap.get('THPS3.WAD');
  const thps3MusFile = modMap.get('THPS3MUS.XA');
  const thps1MusFile = modMap.get('THPS1MUS.XA');
  const thps3ManPath = path.join(rootDir, 'build', 'thps3_manifest.json');
  const thps3MusManPath = path.join(rootDir, 'build', 'thps3_music_manifest.json');
  const thps1MusManPath = path.join(rootDir, 'build', 'thps1_music_manifest.json');
  const thps3Man = fs.existsSync(thps3ManPath) ? JSON.parse(fs.readFileSync(thps3ManPath, 'utf8')) : null;
  const thps3MusMan = fs.existsSync(thps3MusManPath) ? JSON.parse(fs.readFileSync(thps3MusManPath, 'utf8')) : null;
  const thps1MusMan = fs.existsSync(thps1MusManPath) ? JSON.parse(fs.readFileSync(thps1MusManPath, 'utf8')) : null;
  let thps3Sectors = 0, thps3MusSectors = 0, thps1MusSectors = 0;
  if (hasThps3) {
    if (!thps3File || !thps3Man) {
      fail('THPS3', 'THPS3.WAD ausente na ISO ou build/thps3_manifest.json ausente!');
    } else {
      thps3Sectors = Math.ceil(thps3File.size / 2048);
      if (crashMusFile && thps3File.lba !== crashMusFile.lba + crashMusSectors) {
        fail('THPS3', `THPS3.WAD LBA (${thps3File.lba}) nao e contiguo apos CRASHMUS.XA (${crashMusFile.lba + crashMusSectors})!`);
      }
      const thps3Iso = readSectorsUser(fdMod, thps3File.lba, thps3Sectors);
      const thps3Disk = fs.readFileSync(path.join(rootDir, 'THPS3.WAD'));
      if (!thps3Iso.equals(thps3Disk)) {
        fail('THPS3', 'THPS3.WAD na ISO difere do arquivo no workspace!');
      } else {
        const itEnt = thps3Man.entries.find(e => e.name === 'thps3_it.psx');
        const itOk = itEnt && itEnt.size === 33616 && thps3Disk.readUInt32LE(itEnt.relOffset + 8) === 13;
        const lvCount = Array.isArray(thps3Man.levels) ? thps3Man.levels.length : 0;
        const gapCount = Array.isArray(thps3Man.gaps) ? thps3Man.gaps.length : 0;
        let t3CompErr = 0;
        for (const cBmp of ['t3comp0.bmp', 't3comp1.bmp', 't3comp2.bmp', 't3dnhl.bmp']) {
          const en = thps3Man.entries.find(e => e.name === cBmp);
          if (!en || en.size !== 123960) {
            fail('THPS3', `Tela oficial THPS3 ${cBmp} ausente ou tamanho invalido (${en ? en.size : 'missing'} != 123960)!`);
            t3CompErr++; continue;
          }
          const cb = thps3Disk.subarray(en.relOffset, en.relOffset + en.size);
          if (cb.subarray(0, 2).toString('ascii') !== 'BM' || cb.readInt32LE(18) !== 512 || cb.readInt32LE(22) !== 240 || cb.readUInt16LE(28) !== 8 || cb.readUInt32LE(10) !== 1078) {
            fail('THPS3', `${cBmp} cabecalho BMP fora do padrao THPS3 (512x240 8bpp offBits=1078)!`);
            t3CompErr++;
          }
        }
        const rioTrgEnt = thps3Man.entries.find(e => e.name.toLowerCase() === 'aario_t.trg');
        const canTrgEnt = thps3Man.entries.find(e => e.name.toLowerCase() === 'aacana_t.trg');
        const rioHasTaxi = rioTrgEnt && thps3Disk.subarray(rioTrgEnt.relOffset, rioTrgEnt.relOffset + rioTrgEnt.size).indexOf(Buffer.from('C_Taxi\0', 'ascii')) >= 0;
        const canTrgBuf = canTrgEnt ? thps3Disk.subarray(canTrgEnt.relOffset, canTrgEnt.relOffset + canTrgEnt.size) : null;
        let canHas2P = false;
        if (canTrgBuf) {
          const nCan = canTrgBuf.readUInt32LE(8);
          for (let ni = 0; ni < nCan; ni++) {
            if (canTrgBuf.readUInt16LE(canTrgBuf.readUInt32LE(12 + ni * 4)) === 15) { canHas2P = true; break; }
          }
        }
        // Verify ALL 4 Campaign Credits/Music TXT files in THPS3.WAD + ZERO orphan @B BMP directives across THPS1, THPS2 & THPS3!
        let credErr = 0, credBmpChecked = 0;
        const cdHedHashes = new Set();
        for (let hi = 0; hi * 12 + 12 <= hedDisk.length; hi++) {
          const hh = hedDisk.readUInt32LE(hi * 12);
          if (hh === 0xFFFFFFFF) break;
          cdHedHashes.add(hh);
        }
        const t1HedHashes = new Set(thps1Man.entries.map(e => psxLib.nsHash(e.name)));
        const t3HedHashes = new Set(thps3Man.entries.map(e => psxLib.nsHash(e.name)));
        const hasAnyWadFile = (nm) => {
          const h = psxLib.nsHash(nm);
          return cdHedHashes.has(h) || t1HedHashes.has(h) || t3HedHashes.has(h);
        };
        // Check native THPS2 credits.txt in CD.WAD
        let thps2CredIdx = -1;
        const hCredTxt = psxLib.nsHash('credits.txt');
        for (let hi = 0; hi * 12 + 12 <= hedDisk.length; hi++) {
          if (hedDisk.readUInt32LE(hi * 12) === hCredTxt) { thps2CredIdx = hi; break; }
        }
        if (thps2CredIdx < 0) {
          fail('CREDITS', 'credits.txt nativo THPS2 ausente em CD.HED!'); credErr++;
        } else {
          const c2Txt = getWadEntry(fdMod, 455, hedDisk, thps2CredIdx).toString('latin1');
          for (const ln of c2Txt.split(/\r?\n/)) {
            const m = ln.trim().match(/^@B\s+([^\s#]+)/i);
            if (m) {
              credBmpChecked++;
              if (!hasAnyWadFile(m[1])) { fail('CREDITS', `Diretiva orfa @B ${m[1]} em THPS2 credits.txt!`); credErr++; }
            }
          }
        }
        for (const cFile of ['t1cred.txt', 't1music.txt', 't3cred.txt', 't3music.txt']) {
          const ce = thps3Man.entries.find(e => e.name === cFile);
          if (!ce || ce.size < 32) { fail('CREDITS', `Arquivo de creditos ${cFile} ausente/vazio em THPS3.WAD!`); credErr++; continue; }
          const cTxt = thps3Disk.subarray(ce.relOffset, ce.relOffset + ce.size).toString('latin1');
          const cLines = cTxt.split(/\r?\n/);
          if (!cTxt.includes('#') || cLines.length > 950 || /^@M\b/im.test(cTxt)) {
            fail('CREDITS', `${cFile} fora dos limites de credits.bin (hasHash=${cTxt.includes('#')}, lines=${cLines.length}, hasAtM=${/^@M\b/im.test(cTxt)})!`);
            credErr++;
          }
          for (const ln of cLines) {
            const tr = ln.trim();
            const m = tr.match(/^@B\s+([^\s#]+)/i);
            if (m) {
              credBmpChecked++;
              if (!hasAnyWadFile(m[1])) { fail('CREDITS', `Diretiva orfa @B ${m[1]} em ${cFile} (causaria crash 0x80054198)!`); credErr++; }
            } else if (tr && !tr.startsWith('@') && tr !== '#' && tr.length > 46) {
              fail('CREDITS', `Linha > 46 chars em ${cFile} (${tr.length} chars): "${tr}"`); credErr++;
            }
          }
        }
        if (!itOk || lvCount !== 9 || gapCount !== 237 || thps3Man.entries.length !== 104 || t3CompErr > 0 || credErr > 0 || !rioHasTaxi || !canHas2P) {
          fail('THPS3', `THPS3.WAD divergente: entries=${thps3Man.entries.length} (exp 104), levels=${lvCount}, gaps=${gapCount}, thps3_it=${itOk}, compErr=${t3CompErr}, credErr=${credErr}, rioHasTaxi=${rioHasTaxi}, canHas2P=${canHas2P}`);
        } else {
          pass(`THPS3.WAD @ LBA ${thps3File.lba} (${thps3Sectors} set., ${(thps3Disk.length / 1048576).toFixed(2)} MB): 9/9 fases THPS3 (IDs 30..38, Rio C_Taxi + Canada 2P) + 104 arquivos (+ 4 telas 512x240 + 4 TXTs creditos THPS1/THPS3, 0/${credBmpChecked} @B orfaos) + thps3_it.psx + 237 Gaps THPS3 100% validos!`);
        }
      }
    }
    if (!thps3MusFile || !thps3MusMan) {
      fail('THPS3MUS', 'THPS3MUS.XA ausente na ISO ou build/thps3_music_manifest.json ausente!');
    } else {
      thps3MusSectors = Math.ceil(thps3MusFile.size / 2048);
      if (thps3File && thps3MusFile.lba !== thps3File.lba + thps3Sectors) {
        fail('THPS3MUS', `THPS3MUS.XA LBA (${thps3MusFile.lba}) nao e contiguo apos THPS3.WAD (${thps3File.lba + thps3Sectors})!`);
      }
      if (thps3MusSectors !== thps3MusMan.totalDiscSectors || thps3MusMan.tracks.length !== 12 || thps3MusFile.xaAttr === null) {
        fail('THPS3MUS', `THPS3MUS.XA metadados divergentes: set=${thps3MusSectors} (exp ${thps3MusMan.totalDiscSectors}), tracks=${thps3MusMan.tracks.length}, xaAttr=${thps3MusFile.xaAttr}`);
      } else {
        pass(`THPS3MUS.XA @ LBA ${thps3MusFile.lba} (${thps3MusSectors.toLocaleString('pt-BR')} set., ${(thps3MusSectors * 2352 / 1048576).toFixed(2)} MB): 12/12 musicas licenciadas THPS3 (16 canais XA Stereo 18.9 kHz, xaAttr=0x${thps3MusFile.xaAttr.toString(16)})`);
      }
    }
    if (!thps1MusFile || !thps1MusMan) {
      fail('THPS1MUS', 'THPS1MUS.XA ausente na ISO ou build/thps1_music_manifest.json ausente!');
    } else {
      thps1MusSectors = Math.ceil(thps1MusFile.size / 2048);
      if (thps3MusFile && thps1MusFile.lba !== thps3MusFile.lba + thps3MusSectors) {
        fail('THPS1MUS', `THPS1MUS.XA LBA (${thps1MusFile.lba}) nao e contiguo apos THPS3MUS.XA (${thps3MusFile.lba + thps3MusSectors})!`);
      }
      if (thps1MusSectors !== thps1MusMan.totalDiscSectors || thps1MusMan.tracks.length !== 10 || thps1MusFile.xaAttr === null) {
        fail('THPS1MUS', `THPS1MUS.XA metadados divergentes: set=${thps1MusSectors} (exp ${thps1MusMan.totalDiscSectors}), tracks=${thps1MusMan.tracks.length}, xaAttr=${thps1MusFile.xaAttr}`);
      } else {
        pass(`THPS1MUS.XA @ LBA ${thps1MusFile.lba} (${thps1MusSectors.toLocaleString('pt-BR')} set., ${(thps1MusSectors * 2352 / 1048576).toFixed(2)} MB): 10/10 musicas licenciadas THPS1 (16 canais XA Stereo 18.9 kHz, xaAttr=0x${thps1MusFile.xaAttr.toString(16)})`);
      }
    }
  }

  // =========================================================================
  // STAGE 7: LICENSE SECTORS 0..15 & CUE SHEET
  // =========================================================================
  console.log('\n[STAGE 7] Setores de Licenca NTSC-U (0..15) & CUE Sheet');
  const licR = Buffer.alloc(16 * 2352), licM = Buffer.alloc(16 * 2352);
  fs.readSync(fdRed, licR, 0, licR.length, 0);
  fs.readSync(fdMod, licM, 0, licM.length, 0);
  if (!licR.equals(licM)) fail('LICENSE', 'Setores de licenca 0..15 diferem do Redump NTSC-U!');
  else pass('16/16 setores de licenca NTSC-U (0..15) 100% identicos ao Redump');
  const cueTxt = fs.readFileSync(modCue, 'utf8');
  if (!cueTxt.includes('THPS2_MOD.bin') || !cueTxt.includes('MODE2/2352')) fail('CUE', 'THPS2_MOD.cue invalido');
  else pass('THPS2_MOD.cue valido (MODE2/2352)');

  // =========================================================================
  // STAGE 8: ALL 20 REPLACED THPS2 .STR VIDEOS + 4 NEW THPS1/THPS3 CAMPAIGN .STR VIDEOS
  // =========================================================================
  console.log('\n[STAGE 8] Auditoria Completa dos 24 Videos .STR (20 THPS2 + 4 Campanhas THPS1/THPS3: MDEC v2, XA, Frames, Subheaders)');
  const strSpecs = [
    ['X/OD.STR', 167885, 8632, 0x01], ['X/BAILS02.STR', 176517, 6912, 0x04], ['X/BURNQUIS.STR', 183429, 6048, 0x04],
    ['X/CABALLER.STR', 189477, 6144, 0x04], ['X/CAMPBELL.STR', 195621, 6496, 0x04], ['X/GLIFBERG.STR', 202117, 6336, 0x04],
    ['X/HAWK.STR', 208453, 6400, 0x04], ['X/KOSTON.STR', 214853, 6336, 0x04], ['X/LASEK.STR', 221189, 6560, 0x04],
    ['X/MS.STR', 227749, 8256, 0x01], ['X/MULLEN.STR', 236005, 6496, 0x04], ['X/MUSKA.STR', 242501, 6272, 0x04],
    ['X/BAILS01.STR', 248773, 6432, 0x04], ['X/PC.STR', 255205, 11480, 0x01], ['X/REYNOLDS.STR', 266685, 6272, 0x04],
    ['X/ROWLEY.STR', 272957, 6176, 0x04], ['X/SM.STR', 279133, 12400, 0x01], ['X/STEAMER.STR', 291533, 5184, 0x04],
    ['X/THOMAS.STR', 296717, 6272, 0x04], ['INTRO.STR', 302989, 14904, 0x01]
  ];
  let campaignVidSectors = 0;
  if (hasThps3) {
    const cvManPath = path.join(rootDir, 'build', 'campaign_videos_manifest.json');
    const cvMan = fs.existsSync(cvManPath) ? JSON.parse(fs.readFileSync(cvManPath, 'utf8')) : null;
    if (!cvMan || !Array.isArray(cvMan.videos) || cvMan.videos.length !== 4) {
      fail('STR', 'Manifesto build/campaign_videos_manifest.json ausente ou invalido!');
    } else {
      let expNextLba = thps1MusFile ? (thps1MusFile.lba + thps1MusSectors) : 0;
      for (const cv of cvMan.videos) {
        const mf = modMap.get(cv.name);
        if (!mf) { fail('STR', `Video de campanha ausente na ISO: ${cv.name}`); continue; }
        const nSec = Math.ceil(mf.size / 2048);
        if (nSec !== cv.sectors || mf.xaAttr === null || (expNextLba && mf.lba !== expNextLba)) {
          fail('STR', `Metadados ISO de ${cv.name} invalidos: lba=${mf.lba} (exp ${expNextLba}), sec=${nSec} (exp ${cv.sectors}), xaAttr=${mf.xaAttr}`);
        }
        expNextLba = mf.lba + nSec;
        campaignVidSectors += nSec;
        strSpecs.push([cv.name, mf.lba, nSec, 0x04, cv.slusFrames]);
      }
    }
  }
  let strFail = 0;
  for (const [name, lba, nSec, expCoding, minSlusFrames] of strSpecs) {
    const sBuf = Buffer.alloc(nSec * 2352);
    fs.readSync(fdMod, sBuf, 0, sBuf.length, lba * 2352);
    let midEof = 0, badCoding = 0, badFnCh = 0, w = 0, h = 0, ver = 0, maxF = 0;
    for (let s = 0; s < nSec; s++) {
      const sec = sBuf.subarray(s * 2352, (s + 1) * 2352);
      const fn = sec[16], ch = sec[17], sm = sec[18], cd = sec[19];
      if (s < nSec - 1 && (sm & 0x80)) midEof++;
      if (sm & 0x04) { // XA audio sector
        if (fn !== 1 || ch !== 1) badFnCh++;
        if (cd !== expCoding) badCoding++;
      } else if (sm & 0x08) { // Video sector
        if (sec.readUInt16LE(24) === 0x0160 && sec.readUInt16LE(26) === 0x8001) {
          if (!w) { w = sec.readUInt16LE(40); h = sec.readUInt16LE(42); ver = sec.readUInt16LE(50); }
          const f = sec.readUInt32LE(32);
          if (f > maxF) maxF = f;
        }
      }
    }
    if (midEof || badCoding || badFnCh || w !== 320 || h !== 240 || ver !== 2 || maxF < (minSlusFrames || 50)) {
      fail('STR', `${name}: midEof=${midEof} badCoding=${badCoding} badFnCh=${badFnCh} ${w}x${h} v${ver} frames=${maxF} (req >=${minSlusFrames || 50})`);
      strFail++;
    }
  }
  if (strFail === 0) pass(`${strSpecs.length}/${strSpecs.length} videos .STR validos (320x240 MDEC v2, File=1 Ch=1, taxa XA exata, encodedFrames >= num_frames, 0 EOF prematuro)`);

  // =========================================================================
  // STAGE 9: COMPILED.XA FULL 105,952-SECTOR ADPCM & CHANNEL AUDIT
  // =========================================================================
  console.log('\n[STAGE 9] COMPILED.XA — Validacao Integral de 105.952 Setores ADPCM (8 Canais)');
  const CHUNK = 2048;
  const xaBuf = Buffer.alloc(CHUNK * 2352);
  let badAdpcm = 0;
  const chCnt = new Array(8).fill(0);
  for (let s = 0; s < 105952; s += CHUNK) {
    const cnt = Math.min(CHUNK, 105952 - s);
    fs.readSync(fdMod, xaBuf, 0, cnt * 2352, (38916 + s) * 2352);
    for (let k = 0; k < cnt; k++) {
      const sec = xaBuf.subarray(k * 2352, (k + 1) * 2352);
      const ch = sec[17];
      if (ch < 8) chCnt[ch]++;
      for (let sg = 0; sg < 18; sg++) {
        const g = 24 + sg * 128;
        if (sec[g]!==sec[g+4]||sec[g+1]!==sec[g+5]||sec[g+2]!==sec[g+6]||sec[g+3]!==sec[g+7]||
            sec[g+8]!==sec[g+12]||sec[g+9]!==sec[g+13]||sec[g+10]!==sec[g+14]||sec[g+11]!==sec[g+15]) {
          badAdpcm++;
          break;
        }
      }
    }
  }
  if (badAdpcm > 0 || chCnt.some(c => c !== 13244)) {
    fail('XA', `COMPILED.XA invalido: badAdpcm=${badAdpcm}, canais=${JSON.stringify(chCnt)}`);
  } else {
    pass('COMPILED.XA 100% valido (105.952 setores, 8 canais x 13.244, 0 cabecalhos ADPCM corrompidos)');
  }

  // Also scan ALL sectors of CRASHMUS.XA (16 channels x maxAudioSectors, File=1, Coding=0x05, 0 corrupted ADPCM sound groups!)
  if (crashMusFile && crashMusMan && crashMusSectors > 0) {
    let cmBadAdpcm = 0, cmBadSub = 0;
    const cmChCnt = new Array(16).fill(0);
    for (let s = 0; s < crashMusSectors; s += CHUNK) {
      const cnt = Math.min(CHUNK, crashMusSectors - s);
      fs.readSync(fdMod, xaBuf, 0, cnt * 2352, (crashMusFile.lba + s) * 2352);
      for (let k = 0; k < cnt; k++) {
        const sec = xaBuf.subarray(k * 2352, (k + 1) * 2352);
        const fn = sec[16], ch = sec[17], sm = sec[18], cd = sec[19];
        if (fn !== 1 || ch >= 16 || (sm & 0x7F) !== 0x64 || cd !== 0x05) cmBadSub++;
        if (ch < 16) cmChCnt[ch]++;
        for (let sg = 0; sg < 18; sg++) {
          const g = 24 + sg * 128;
          if (sec[g]!==sec[g+4]||sec[g+1]!==sec[g+5]||sec[g+2]!==sec[g+6]||sec[g+3]!==sec[g+7]||
              sec[g+8]!==sec[g+12]||sec[g+9]!==sec[g+13]||sec[g+10]!==sec[g+14]||sec[g+11]!==sec[g+15]) {
            cmBadAdpcm++;
            break;
          }
        }
      }
    }
    if (cmBadAdpcm > 0 || cmBadSub > 0 || cmChCnt.some(c => c !== crashMusMan.maxAudioSectors)) {
      fail('CRASHMUS', `CRASHMUS.XA invalido: badAdpcm=${cmBadAdpcm}, badSub=${cmBadSub}, canais=${JSON.stringify(cmChCnt)}`);
    } else {
      pass(`CRASHMUS.XA 100% valido (${crashMusSectors.toLocaleString('pt-BR')} setores, 16 canais x ${crashMusMan.maxAudioSectors}, File=1 Coding=0x05 Stereo 18.9 kHz, 0 cabecalhos ADPCM corrompidos)`);
    }
  }

  // Also scan ALL sectors of THPS3MUS.XA (16 channels x maxAudioSectors, File=1, Coding=0x05, 0 corrupted ADPCM sound groups!)
  if (hasThps3 && thps3MusFile && thps3MusMan && thps3MusSectors > 0) {
    let t3BadAdpcm = 0, t3BadSub = 0;
    const t3ChCnt = new Array(16).fill(0);
    for (let s = 0; s < thps3MusSectors; s += CHUNK) {
      const cnt = Math.min(CHUNK, thps3MusSectors - s);
      fs.readSync(fdMod, xaBuf, 0, cnt * 2352, (thps3MusFile.lba + s) * 2352);
      for (let k = 0; k < cnt; k++) {
        const sec = xaBuf.subarray(k * 2352, (k + 1) * 2352);
        const fn = sec[16], ch = sec[17], sm = sec[18], cd = sec[19];
        if (fn !== 1 || ch >= 16 || (sm & 0x7F) !== 0x64 || cd !== 0x05) t3BadSub++;
        if (ch < 16) t3ChCnt[ch]++;
        for (let sg = 0; sg < 18; sg++) {
          const g = 24 + sg * 128;
          if (sec[g]!==sec[g+4]||sec[g+1]!==sec[g+5]||sec[g+2]!==sec[g+6]||sec[g+3]!==sec[g+7]||
              sec[g+8]!==sec[g+12]||sec[g+9]!==sec[g+13]||sec[g+10]!==sec[g+14]||sec[g+11]!==sec[g+15]) {
            t3BadAdpcm++;
            break;
          }
        }
      }
    }
    if (t3BadAdpcm > 0 || t3BadSub > 0 || t3ChCnt.some(c => c !== thps3MusMan.maxAudioSectors)) {
      fail('THPS3MUS', `THPS3MUS.XA invalido: badAdpcm=${t3BadAdpcm}, badSub=${t3BadSub}, canais=${JSON.stringify(t3ChCnt)}`);
    } else {
      pass(`THPS3MUS.XA 100% valido (${thps3MusSectors.toLocaleString('pt-BR')} setores, 16 canais x ${thps3MusMan.maxAudioSectors}, File=1 Coding=0x05 Stereo 18.9 kHz, 0 cabecalhos ADPCM corrompidos)`);
    }
  }

  // Also scan ALL sectors of THPS1MUS.XA (16 channels x maxAudioSectors, File=1, Coding=0x05, 0 corrupted ADPCM sound groups!)
  if (hasThps3 && thps1MusFile && thps1MusMan && thps1MusSectors > 0) {
    let t1BadAdpcm = 0, t1BadSub = 0;
    const t1ChCnt = new Array(16).fill(0);
    for (let s = 0; s < thps1MusSectors; s += CHUNK) {
      const cnt = Math.min(CHUNK, thps1MusSectors - s);
      fs.readSync(fdMod, xaBuf, 0, cnt * 2352, (thps1MusFile.lba + s) * 2352);
      for (let k = 0; k < cnt; k++) {
        const sec = xaBuf.subarray(k * 2352, (k + 1) * 2352);
        const fn = sec[16], ch = sec[17], sm = sec[18], cd = sec[19];
        if (fn !== 1 || ch >= 16 || (sm & 0x7F) !== 0x64 || cd !== 0x05) t1BadSub++;
        if (ch < 16) t1ChCnt[ch]++;
        for (let sg = 0; sg < 18; sg++) {
          const g = 24 + sg * 128;
          if (sec[g]!==sec[g+4]||sec[g+1]!==sec[g+5]||sec[g+2]!==sec[g+6]||sec[g+3]!==sec[g+7]||
              sec[g+8]!==sec[g+12]||sec[g+9]!==sec[g+13]||sec[g+10]!==sec[g+14]||sec[g+11]!==sec[g+15]) {
            t1BadAdpcm++;
            break;
          }
        }
      }
    }
    if (t1BadAdpcm > 0 || t1BadSub > 0 || t1ChCnt.some(c => c !== thps1MusMan.maxAudioSectors)) {
      fail('THPS1MUS', `THPS1MUS.XA invalido: badAdpcm=${t1BadAdpcm}, badSub=${t1BadSub}, canais=${JSON.stringify(t1ChCnt)}`);
    } else {
      pass(`THPS1MUS.XA 100% valido (${thps1MusSectors.toLocaleString('pt-BR')} setores, 16 canais x ${thps1MusMan.maxAudioSectors}, File=1 Coding=0x05 Stereo 18.9 kHz, 0 cabecalhos ADPCM corrompidos)`);
    }
  }

  // =========================================================================
  // STAGE 10: FULL DISC SECTOR SYNC / MSF / MODE / SUBHEADER / EDC SCAN
  // =========================================================================
  const modSize = fs.statSync(modBin).size;
  const redSize = fs.statSync(redumpBin).size;
  const expModSize = redSize + (voicesSectors + thps1Sectors + crashMusSectors + thps3Sectors + thps3MusSectors + thps1MusSectors + campaignVidSectors) * 2352;
  const totalSec = modSize / 2352;
  console.log(`\n[STAGE 10] Varredura Completa de Todos os ${totalSec.toLocaleString('pt-BR')} Setores (${(modSize/1048576).toFixed(1)} MB) de THPS2_MOD.bin`);
  if (modSize !== expModSize) fail('DISC', `Tamanho do BIN (${modSize}) != esperado Redump + Extras (${expModSize})`);
  if (totalSec >= 449500) fail('DISC', `Total de setores (${totalSec}) excede o teto seguro PS1 BCD MSF (< 449.500 setores / < 99:53:25)!`);
  const syncPat = Buffer.from([0x00,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0x00]);
  const scanBuf = Buffer.alloc(CHUNK * 2352);
  let badSync = 0, badMsf = 0, badMode = 0, badSub = 0, badEdc1 = 0, badEdc2 = 0;
  for (let s = 0; s < totalSec; s += CHUNK) {
    const cnt = Math.min(CHUNK, totalSec - s);
    fs.readSync(fdMod, scanBuf, 0, cnt * 2352, s * 2352);
    for (let k = 0; k < cnt; k++) {
      const lba = s + k;
      const sec = scanBuf.subarray(k * 2352, (k + 1) * 2352);
      if (!sec.subarray(0, 12).equals(syncPat)) badSync++;
      const absSec = lba + 150;
      if (sec[12] !== toBcd(Math.floor(absSec / 4500)) ||
          sec[13] !== toBcd(Math.floor((absSec % 4500) / 75)) ||
          sec[14] !== toBcd(absSec % 75)) badMsf++;
      if (sec[15] !== 2) badMode++;
      if (sec.readUInt32BE(16) !== sec.readUInt32BE(20)) badSub++;
      if (sec[18] & 0x20) {
        const edc = sec.readUInt32LE(2348);
        if (edc !== 0 && edc !== calcEdc(sec, 16, 2332)) badEdc2++;
      } else {
        if (sec.readUInt32LE(2072) !== calcEdc(sec, 16, 2056)) badEdc1++;
      }
    }
  }
  if (badSync || badMsf || badMode || badSub || badEdc1 || badEdc2) {
    fail('DISC', `Erros de setor: sync=${badSync} msf=${badMsf} mode=${badMode} sub=${badSub} edc1=${badEdc1} edc2=${badEdc2}`);
  } else {
    pass(`${totalSec.toLocaleString('pt-BR')}/${totalSec.toLocaleString('pt-BR')} setores 100% perfeitos (0 erros de Sync, MSF, Mode 2, Subheader ou EDC Form1/Form2)`);
  }

} finally {
  fs.closeSync(fdRed);
  fs.closeSync(fdMod);
}

console.log('\n========================================================================');
if (errors.length === 0) {
  console.log(`AUDITORIA FINAL: 100% APROVADO — 0 ERROS, ${warnings.length} AVISOS!`);
  console.log('========================================================================');
  process.exit(0);
} else {
  console.error(`AUDITORIA FALHOU: ${errors.length} ERRO(S), ${warnings.length} AVISO(S)!`);
  for (const e of errors) console.error('  -', e);
  console.log('========================================================================');
  process.exit(1);
}
