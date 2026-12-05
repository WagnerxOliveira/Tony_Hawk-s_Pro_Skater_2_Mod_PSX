#!/usr/bin/env node
'use strict';

/**
 * Tony Hawk's Pro Skater 3 (PS1 / SLUS-01419) -> THPS2 PS1 Mod (SLUS-01066)
 * Surgical 39-Level Engine Integration Add-On (MIPS R3000A)
 *
 * Cleanly, deterministically, and non-destructively upgrades ANY 30-level THPS2 Mod build
 * (SLUS_010.66 + VOICES.DAT + THPS3.WAD + THPS3MUS.XA) into a unified 39-level engine:
 *   - 0..10  : THPS2 (11 levels, unchanged)
 *   - 11..19 : THPS1 (9 levels, unchanged)
 *   - 20..29 : Crash 3 Special Worlds (10 levels, unchanged)
 *   - 30..38 : ALL 9 THPS3 Playable Levels (Foundry, Los Angeles, Rio De Janeiro, Suburbia,
 *              Airport, Skater Island, Canada, Tokyo, Downhill)
 *
 * Key Invariants Guaranteed:
 *   1. ZERO modifications to CD.HED, CD.WAD, THPS1.WAD, CRASHMUS.XA, or existing voice clip offsets in VOICES.DAT!
 *   2. Exact 4-Tier Vertical Level Select Hierarchy:
 *        UP (Cat 1)        : THPS1 (11..19)
 *        DEFAULT (Cat 0)   : THPS2 (0..9 Career / 0..10 Free/2P)
 *        DOWN (Cat 3)      : THPS3 (30..38)  <-- BELOW THPS2!
 *        DOWN x2 (Cat 2)   : FASES ESPECIAIS (20..29) <-- BELOW THPS3!
 *   3. Authentic THPS3 Hardware CD-XA Music Engine (\THPS3MUS.XA;1, 12 licensed tracks, 18.9 kHz Stereo 16-Ch):
 *        - Starts playing immediately upon entering the THPS3 Level Select tier (from THPS2 or from Specials).
 *        - Picks a fresh non-repeating RANDOM THPS3 track (0..11 != lastTrack) via XorShift32 + live VSync/hardware
 *          timer entropy on EVERY SINGLE Left/Right level change inside the THPS3 tier!
 *        - Seamlessly transitions between THPS2 frontend music, THPS3MUS.XA, and CRASHMUS.XA with zero pop or bleed.
 *   4. 100% Authentic THPS3 Collectibles Guarantee:
 *        - Redirects items.psx -> thps3_it.psx (pristine original THPS3 items.psx in THPS3.WAD) on levels 30..38
 *          for ALL 21 skaters (bypassing Crash B. crash_it.psx, Lulao CASHART, Lulao T-A-X-A-S letter swap,
 *          and Crash pickup/gem SFX overrides!).
 *        - Preserves ALL 87 authentic THPS3 collectibles (S-K-A-T-E, Secret Tape, Decks, Stat Points) & level props.
 *   5. ALL 237 Authentic THPS3 Gaps live via Hook_SetGapList, plus authentic THPS3 Lighting/Shadow/VAB/SFX/Goals!
 *
 * Resident Memory Map (10 extra sectors appended cleanly at EOF of VOICES.DAT -> RAM 0x800F1800..0x800F67FF):
 *   - 0x800EE000..0x800F18AB (14,508 B): g_ExtLevelTable[39] (0..29 preserved + 30..38 THPS3!)
 *   - 0x800F18B0..0x800F209B ( 2,028 B): g_ExtLightTable39[39] (stride 52)
 *   - 0x800F209C..0x800F279B ( 1,792 B): g_ExtSkyTable39[28] (HighScore for levels 11..38)
 *   - 0x800F279C..0x800F2C4F ( 1,204 B): g_Thps3Hed[100+1] (THPS3.WAD 100-file index incl. t3comp0..2 & t3dnhl)
 *   - 0x800F2C50..0x800F3777 ( 2,856 B): g_Thps3GapList[238] (ALL 237 authentic THPS3 Gaps + sentinel)
 *   - 0x800F3778..0x800F4A77 ( 4,864 B): THPS3_CODE (4-tier LevelSel, Dual-XA, 11 isolation/safety/splash guards)
 *   - 0x800F4A78..0x800F67FF ( 7,560 B): g_Thps3Strings (relocated Thps1StringsSpill4 + THPS3 Level/Goal/Gap strings)
 *   - Freed 0x800E715C..0x800E7F24 (3,528 B inside Sectors 7..17):
 *       * 0x800E715C..0x800E7A37 (2,268 B): g_Thps3Career[9][21]
 *       * 0x800E7A38..0x800E7AD3 (  156 B): g_DisplayOrderWords39[39]
 *       * 0x800E7AD4..0x800E7AFB (   40 B): g_SlotOfLevel39[39]
 *       * 0x800E7AFC..0x800E7B97 (  156 B): g_LevelBmpSecTable39[39]
 *       * 0x800E7B98..0x800E7E07 (  624 B): g_ExtShadowTable39[39]
 *       * 0x800E7E08..0x800E7E7F (  120 B): g_Thps3MusTable[12] + g_Thps3MusExtState + LevelSelPromptCfg4[5]
 *       * 0x800E7E80..0x800E7F23 (  164 B): Thps3AuxStrings (t3comp0..2, t3dnhl, THPS3 HUD & prompt strings)
 *   - NewHeapStart = 0x800F6800 (+20 KB, compensated by primBufDelta -> ZERO net Heap[1] loss!)
 */

const fs = require('fs');
const path = require('path');
const { nsHash } = require('./port_thps3_levels');

const ROOT = path.resolve(__dirname, '..');
const THPS3_MANIFEST_PATH = path.join(ROOT, 'build', 'thps3_manifest.json');
const THPS3_MUS_MANIFEST_PATH = path.join(ROOT, 'build', 'thps3_music_manifest.json');
const THPS1_MUS_MANIFEST_PATH = path.join(ROOT, 'build', 'thps1_music_manifest.json');
const CAMPAIGN_VIDEOS_MANIFEST_PATH = path.join(ROOT, 'build', 'campaign_videos_manifest.json');

const SLUS_BASE = 0x80010000;
const SLUS_HDR = 0x800;
const VOICES_RAM_BASE = 0x800E2800;

const THPS3_ADDR = {
  // Boot loader stub in verified MODCODE free gap (0x800E2E98..0x800E2F80 = 232 B free!)
  BootLoadThps3Ext:        0x800E2EA0, // <= 128 B

  // Reused freed region inside Sectors 7..17 (previously ExtLight/Shadow/Sky/DisplayOrder/Slot/BmpSec @ 0x800E715C..0x800E7F24 = 3,528 B)
  Thps3Career:             0x800E715C, // 9 * 21 * 12 = 2,268 B -> 0x800E7A38
  DisplayOrderWords39:     0x800E7A38, // 39 * 4      =   156 B -> 0x800E7AD4
  SlotOfLevel39:           0x800E7AD4, // 39 B (pad40)=    40 B -> 0x800E7AFC
  LevelBmpSecTable39:      0x800E7AFC, // 39 * 4      =   156 B -> 0x800E7B98
  ExtShadowTable39:        0x800E7B98, // 39 * 16     =   624 B -> 0x800E7E08
  Thps3MusTable:           0x800E7E08, // 12 * 4      =    48 B -> 0x800E7E38
  Thps3MusExtState:        0x800E7E38, // 32 B (+0 thps3BaseLba, +4 thps3MusBaseLba, +8 thps3LastTrack, +12 thps3PickCount, +16 savedThps3Lv) -> 0x800E7E58
  LevelSelPromptCfg4:      0x800E7E58, // 5 * 8       =    40 B -> 0x800E7E80
  Thps3AuxStringsBase:     0x800E7E80, // 164 B spare -> 0x800E7F24 (t3comp0..2 + NEW DECK / STAT POINT / ALL STATS!)
  Thps3AuxStringsEnd:      0x800E7F24,

  // Extended 15-sector resident region appended cleanly at EOF of VOICES.DAT (0x800F1800..0x800F8FFF = 30,720 B)
  ExtBase:                 0x800F1800,
  ExtSectors:              15,
  ExtBytes:                15 * 2048,  // 30,720 B
  NewHeapStart:            0x800F9000,

  ExtLevelTable:           0x800EE000, // 39 * 0x174 = 14,508 B -> 0x800F18AC (0..29 in Sec 23..29, 30..38 spans 0x800F0B98..0x800F18AB!)
  ExtLightTable39:         0x800F18B0, // 39 * 52    =  2,028 B -> 0x800F209C
  ExtSkyTable39:           0x800F209C, // 28 * 64    =  1,792 B -> 0x800F279C (levels 11..38!)

  // Isolated Campaign / Medal Tab / Credits / Per-Game Cash State (inside freed 1,204 B gap 0x800F279C..0x800F2C50!)
  CampaignStateBase:       0x800F279C,
  g_CampaignVidUnlocks:    0x800F279C, // 24 B -> 0x800F27B4: bit0=T1PROS, bit1=T1BAILS, bit2=T3PROS, bit3=T3BAILS, bit4=CrashThps2
  g_PlaySelMedalTab:       0x800F27B4, //  4 B -> 0x800F27B8: 0=THPS1, 1=THPS2, 2=THPS3
  g_ActiveCreditsGame:     0x800F27B8, //  4 B -> 0x800F27BC: 0=THPS2, 1=THPS1, 3=THPS3
  g_TabLabelBuf:           0x800F27BC, // 16 B -> 0x800F27CC: "THPS1 0/3\0"
  g_CampaignTelemetry:     0x800F27CC, // 16 B -> 0x800F27DC: +0 l1Cnt, +4 r1Cnt, +8 lastMovie, +12 creditsCnt
  g_GameCash:              0x800F27DC, // 3 * 24 * 4 = 288 B -> 0x800F28FC ([0]=THPS1, [1]=THPS2, [2]=THPS3 per skater 0..20!)
  CampaignStateEnd:        0x800F28FC,

  Thps3GapList:            0x800F2C50, // 238 * 12   =  2,856 B -> 0x800F3778 (already 8-byte aligned!)

  CodeBase:                0x800F3778, // 12,040 B code -> 0x800F6680
  CodeEnd:                 0x800F6680,

  Thps3Hed:                0x800F6680, // 105 * 12+4 =  1,264 B -> 0x800F6B70 (104 THPS3.WAD files incl. t1/t3 cred/music!)
  ExtMovieTable:           0x800F6B70, // 40 * 36    =  1,440 B -> 0x800F7110 (0..34 THPS2 + 35..38 T1/T3 PROS/BAILS + 39 term!)
  StringsBase:             0x800F7110, // 7,920 B -> 0x800F9000 (0x800F7110..0x800F7AA7 = Spill4 2,456 B; 0x800F7AA8..0x800F8FFF = 5,464 B THPS3 strings!)
  Spill4RelocBase:         0x800F7110,
  Thps3StringsStart:       0x800F7AA8,

  // Fixed Entry Jump Table @ 0x800F3778 (8 B per entry)
  Entry_BootInit:                0x800F3778,
  Entry_CdWadFallback39:         0x800F3780,
  Entry_CdWadItemsGuard:         0x800F3788,
  Entry_LevelSelUpDown4:         0x800F3790,
  Entry_LevelSelMoveCursor4:     0x800F3798,
  Entry_MusicEnterThps3:         0x800F37A0,
  Entry_MusicEnterSpecial:       0x800F37A8,
  Entry_MusicTickDual:           0x800F37B0,
  Entry_EnsureLevelBmps39:       0x800F37B8,
  Entry_SpecialCareerPtr39:      0x800F37C0,
  Entry_CareerResetAux39:        0x800F37C8,
  Entry_SetGapList39:            0x800F37D0,
  Entry_UpdatePrompt4:           0x800F37D8,
  Entry_LevelSelFastRend39:      0x800F37E0,
  Entry_LevelSelFastMap39:       0x800F37E8,
  Entry_SpawnLetterGuard:        0x800F37F0,
  Entry_PsxUploadGuard:          0x800F37F8,
  Entry_CrashGoalPickupGuard:    0x800F3800,
  Entry_SecretGemCollectGuard:   0x800F3808,
  Entry_CompLoadBmp39:           0x800F3810,
  Entry_CollectCashGuard:        0x800F3818,
  Entry_SyncStringsGameplay39:   0x800F3820,
  Entry_CompVisitedGuard:        0x800F3828,
  Entry_ReplaySnap39:            0x800F3830,
  Entry_GoalListBonus39:         0x800F3838,
  Entry_FrontEndJukeboxStart:    0x800F3840, // Hooks SLUS 0x800839C0: mutes SFX #157 & starts 37-track random XA jukebox!
  Entry_MusicEnterMenuRandom:    0x800F3848, // Picks non-repeating random track from {THPS1[10]+THPS2[15]+THPS3[12]} = 37 songs!
  Entry_LevelSelDrawHeader:      0x800F3850, // Hooks levelsel.bin +0x0CAC: draws centered dynamic top game header!
  Entry_HookRunMainMenu:         0x800F3858, // Hooks SLUS 0x800829B8: starts random 37-track song on Main Menu Wheel!
  Entry_MusicEnterThps1:         0x800F3860, // Starts non-repeating random THPS1 track (0..9) from \THPS1MUS.XA;1!
  Entry_MusicLeaveQuad:          0x800F3868, // Installed @ 0x800ED810: stops Quad-XA ($a0=0) or switches to 37-track menu random ($a0!=0)!
  Entry_Voice23KeyOnDuck:        0x800F3870, // Called from AsyncVoice_Tick: SpuSetKey(1, 1<<23) + sets g_InPlaySel|=4 + XA_UpdateVolume!

  // New Isolated Campaign, Video, PlaySel L1/R1, LevelSel & Credits Jump Table Entries @ 0x800F3878..0x800F393F
  Entry_OptionsIsMovieUnlocked:     0x800F3878, // Hooks options.bin +0x64F0
  Entry_PlaySelHandleL1R1:          0x800F3880, // Hooks playsel.bin +0x0F8C
  Entry_PlaySelDrawMedalsAndTab:    0x800F3888, // Hooks playsel.bin +0x634C
  Entry_PlaySelGetTabCash:          0x800F3890, // Hooks playsel.bin +0x6494
  Entry_LevelSelDrawMedals:         0x800F3898, // Hooks levelsel.bin +0x4614
  Entry_LevelSelGetEarnedCash:      0x800F38A0, // Hooks levelsel.bin +0x475C
  Entry_HookRunPlaySelTabInit:      0x800F38A8, // Hooks SLUS 0x80082B80 (resets PlaySel tab = 0 THPS1!)
  Entry_AddCashGoal:                0x800F38B0, // Hooks SLUS 0x80024488
  Entry_AddCashPickup:              0x800F38B8, // Hooks SLUS 0x80024FA8
  Entry_AddCashComp:                0x800F38C0, // Hooks SLUS 0x8007FC6C
  Entry_CompCountMedalsCtx:         0x800F38C8, // Hooks SLUS 0x8007C9C0
  Entry_CompCountGoldsCtx:          0x800F38D0, // Hooks SLUS 0x8007CA40
  Entry_PodiumOn3GoldsOpen:         0x800F38D8, // Hooks SLUS 0x8007DB10
  Entry_PodiumSchedule3GoldsMovie:  0x800F38E0, // Hooks SLUS 0x8007D9E8
  Entry_PodiumSchedule3MedalsMovie: 0x800F38E8, // Hooks SLUS 0x8007DFA8
  Entry_PodiumPopulateMedals:       0x800F38F0, // Hooks SLUS 0x8007DD50
  Entry_PostRunPreMovie:            0x800F38F8, // Hooks SLUS 0x8003CC44
  Entry_PostRunAfterMovie:          0x800F3900, // Hooks SLUS 0x8003CC84
  Entry_PostRunUnlocksGuard:        0x800F3908, // Hooks SLUS 0x80034900
  Entry_PlayMovieGuard:             0x800F3910, // Hooks SLUS 0x8007A838
  Entry_HookCreditsLoadPre:         0x800F3918, // Hooks SLUS 0x80083400
  Entry_HookCreditsRun:             0x800F3920, // Hooks SLUS 0x80083414
  Entry_SelectSkaterDeckGuard:      0x800F3928, // Hooks SLUS 0x8008A5B8
  Entry_ResetSingleSkaterAux:       0x800F3930, // Hooks SLUS 0x80026F34
  Entry_CareerLevelIsOpenIn39:      0x800F3938, // Installed @ 0x800EA010

  // Existing fixed addresses in 30-level engine (verified in SLUS_010.66 & VOICES.DAT!)
  Old_SpecialCareer:          0x800E6000,
  Old_Thps1Hed:               0x800E69D8,
  Old_SpecialLevelMusic:      0x800E7F4C,
  Old_g_LevelSelSlotOwner:    0x800E7F60,
  Old_Thps1GapList:           0x800E8000,
  Old_g_Thps1BaseLba:         0x800E96E0,
  Old_g_Thps1Inited:          0x800E96E4,
  Old_g_Thps1ScratchOff:      0x800E96E8,
  Old_ExtCareer:              0x800E9700,
  Old_Entry_BurstFree:        0x800E9F48,
  Old_Entry_SpecialCareerPtr: 0x800E9F98,
  Old_g_LevelSelState:        0x800EB2C0,
  Old_g_TurboState:           0x800EB2E0,
  Old_Entry_CrashMusOnCdBusy: 0x800EB780,
  Old_g_CrashMusTable:        0x800EDE98,
  Old_g_CrashMusState:        0x800EDF08,
  Old_g_LevelSelCatState:     0x800EDF48,
  Old_CrashMusPathStr:        0x800EDF88, // "\CRASHMUS.XA;1"
  Old_Entry_CrashMusLeave:    0x800ED810,
  Old_Entry_CareerIsOpenMode: 0x800EA018,
};

// Globe map coordinates (lon, lat) for the 9 THPS3 locations on THPS2's 3D world map
const THPS3_GLOBE_COORDS = [
  { lon: 2920, lat: -14 }, // 30 Foundry (Industrial USA)
  { lon: 2668, lat: -6  }, // 31 Los Angeles, CA
  { lon: 3560, lat: 16  }, // 32 Rio De Janeiro, Brazil
  { lon: 2980, lat: -10 }, // 33 Suburbia, USA
  { lon: 2800, lat: -18 }, // 34 Airport
  { lon: 3260, lat: -22 }, // 35 Skater Island, Rhode Island
  { lon: 2740, lat: -36 }, // 36 Canada
  { lon: 1420, lat: -12 }, // 37 Tokyo, Japan
  { lon: 2700, lat: -8  }, // 38 Downhill
];

// ============================================================================
// Self-Verifying MIPS I (R3000A) Assembler
// ============================================================================
const R = {
  zero:0, at:1, v0:2, v1:3, a0:4, a1:5, a2:6, a3:7,
  t0:8, t1:9, t2:10, t3:11, t4:12, t5:13, t6:14, t7:15,
  s0:16, s1:17, s2:18, s3:19, s4:20, s5:21, s6:22, s7:23,
  t8:24, t9:25, k0:26, k1:27, gp:28, sp:29, fp:30, ra:31,
};

function splitHiLo(addr) {
  const hi = ((addr + 0x8000) >>> 16) & 0xFFFF;
  const lo = addr & 0xFFFF;
  return { hi, lo };
}

function jalW(tgt) { return (0x0C000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0; }
function jW(tgt)   { return (0x08000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0; }
function r2f(ram)  { return (ram - SLUS_BASE) + SLUS_HDR; }

class MipsAsm {
  constructor(baseAddr) {
    this.base = baseAddr >>> 0;
    this.bytesList = [];
    this.labels = new Map();
    this.fixups = [];
  }
  pc() { return (this.base + this.bytesList.length) >>> 0; }
  label(name) {
    if (this.labels.has(name)) throw new Error(`Duplicate label: ${name}`);
    this.labels.set(name, this.pc());
  }
  align(n) { while (this.bytesList.length % n !== 0) this.bytesList.push(0); }
  padTo(addr) {
    const need = (addr >>> 0) - this.base;
    if (need < this.bytesList.length) {
      throw new Error(`padTo(0x${addr.toString(16)}) overflow (cur=0x${this.pc().toString(16)})`);
    }
    while (this.bytesList.length < need) this.bytesList.push(0);
  }
  word(w) {
    const v = w >>> 0;
    this.bytesList.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF);
  }
  bytes(buf) { for (let i = 0; i < buf.length; i++) this.bytesList.push(buf[i]); }
  r(fn, rs, rt, rd, sh = 0) {
    this.word(((rs & 31) << 21) | ((rt & 31) << 16) | ((rd & 31) << 11) | ((sh & 31) << 6) | (fn & 63));
  }
  i(op, rs, rt, imm) {
    this.word(((op & 63) << 26) | ((rs & 31) << 21) | ((rt & 31) << 16) | (imm & 0xFFFF));
  }
  jOp(op, target) {
    if (typeof target === 'string') {
      this.fixups.push({ type: 'J', off: this.bytesList.length, op, target });
      this.word(0);
    } else {
      this.word(((op & 63) << 26) | ((target >>> 2) & 0x03FFFFFF));
    }
  }
  br(op, rs, rt, target) {
    if (typeof target === 'string') {
      this.fixups.push({ type: 'B', off: this.bytesList.length, op, rs, rt, target });
      this.word(0);
    } else {
      const rel = (((target >>> 0) - (this.pc() + 4)) >> 2) & 0xFFFF;
      this.i(op, rs, rt, rel);
    }
  }
  nop() { this.word(0); }
  sll(rd, rt, sh)  { this.r(0x00, 0, rt, rd, sh); }
  srl(rd, rt, sh)  { this.r(0x02, 0, rt, rd, sh); }
  sllv(rd, rt, rs) { this.r(0x04, rs, rt, rd, 0); }
  srlv(rd, rt, rs) { this.r(0x06, rs, rt, rd, 0); }
  srav(rd, rt, rs) { this.r(0x07, rs, rt, rd, 0); }
  jr(rs)           { this.r(0x08, rs, 0, 0); }
  jalr(rd, rs)     { this.r(0x09, rs, 0, rd); }
  mfhi(rd)         { this.r(0x10, 0, 0, rd); }
  mflo(rd)         { this.r(0x12, 0, 0, rd); }
  divu(rs, rt)     { this.r(0x1B, rs, rt, 0); }
  addu(rd, rs, rt) { this.r(0x21, rs, rt, rd); }
  subu(rd, rs, rt) { this.r(0x23, rs, rt, rd); }
  and(rd, rs, rt)  { this.r(0x24, rs, rt, rd); }
  or(rd, rs, rt)   { this.r(0x25, rs, rt, rd); }
  xor(rd, rs, rt)  { this.r(0x26, rs, rt, rd); }
  slt(rd, rs, rt)  { this.r(0x2A, rs, rt, rd); }
  sltu(rd, rs, rt) { this.r(0x2B, rs, rt, rd); }
  move(rd, rs)     { this.addu(rd, rs, R.zero); }
  j(t)             { this.jOp(0x02, t); }
  jal(t)           { this.jOp(0x03, t); }
  beq(rs, rt, t)   { this.br(0x04, rs, rt, t); }
  bne(rs, rt, t)   { this.br(0x05, rs, rt, t); }
  blez(rs, t)      { this.br(0x06, rs, 0, t); }
  bgtz(rs, t)      { this.br(0x07, rs, 0, t); }
  bltz(rs, t)      { this.br(0x01, rs, 0, t); }
  bgez(rs, t)      { this.br(0x01, rs, 1, t); }
  addiu(rt, rs, imm) { this.i(0x09, rs, rt, imm); }
  slti(rt, rs, imm)  { this.i(0x0A, rs, rt, imm); }
  sltiu(rt, rs, imm) { this.i(0x0B, rs, rt, imm); }
  andi(rt, rs, imm)  { this.i(0x0C, rs, rt, imm); }
  ori(rt, rs, imm)   { this.i(0x0D, rs, rt, imm); }
  xori(rt, rs, imm)  { this.i(0x0E, rs, rt, imm); }
  lui(rt, imm)       { this.i(0x0F, 0, rt, imm); }
  lw(rt, imm, rs)    { this.i(0x23, rs, rt, imm); }
  lbu(rt, imm, rs)   { this.i(0x24, rs, rt, imm); }
  lhu(rt, imm, rs)   { this.i(0x25, rs, rt, imm); }
  sb(rt, imm, rs)    { this.i(0x28, rs, rt, imm); }
  sh(rt, imm, rs)    { this.i(0x29, rs, rt, imm); }
  sw(rt, imm, rs)    { this.i(0x2B, rs, rt, imm); }
  li(rt, val) {
    const v = val >>> 0;
    this.lui(rt, (v >>> 16) & 0xFFFF);
    this.ori(rt, rt, v & 0xFFFF);
  }
  la(rt, target) {
    if (typeof target === 'string') {
      this.fixups.push({ type: 'LA', off: this.bytesList.length, rt, target });
      this.word(0); this.word(0);
    } else {
      const { hi, lo } = splitHiLo(target >>> 0);
      this.lui(rt, hi);
      this.addiu(rt, rt, lo);
    }
  }
  emit() {
    const buf = Buffer.from(this.bytesList);
    for (const f of this.fixups) {
      if (!this.labels.has(f.target)) throw new Error(`Unresolved label: ${f.target}`);
      const tgt = this.labels.get(f.target);
      const curPc = (this.base + f.off) >>> 0;
      if (f.type === 'J') {
        buf.writeUInt32LE((((f.op & 63) << 26) | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0, f.off);
      } else if (f.type === 'B') {
        const rel = (tgt - (curPc + 4)) >> 2;
        if (rel < -32768 || rel > 32767) throw new Error(`Branch out of range to ${f.target}`);
        buf.writeUInt32LE((((f.op & 63) << 26) | ((f.rs & 31) << 21) | ((f.rt & 31) << 16) | (rel & 0xFFFF)) >>> 0, f.off);
      } else if (f.type === 'LA') {
        const { hi, lo } = splitHiLo(tgt);
        buf.writeUInt32LE(((0x0F << 26) | ((f.rt & 31) << 16) | hi) >>> 0, f.off);
        buf.writeUInt32LE(((0x09 << 26) | ((f.rt & 31) << 21) | ((f.rt & 31) << 16) | lo) >>> 0, f.off + 4);
      }
    }
    return buf;
  }
}

function decodeJumpTarget(word) {
  const op = word >>> 26;
  if (op !== 2 && op !== 3) throw new Error(`Expected J/JAL instruction, got 0x${word.toString(16)}`);
  return (0x80000000 | ((word & 0x03FFFFFF) << 2)) >>> 0;
}

// ============================================================================
// 1. Assemble BootLoadThps3Ext @ 0x800E2EA0 (<= 128 B in MODCODE free gap!)
//    Called from Mod_BootInit @ 0x800E2710 (replacing `jal FlushCache`).
//    Reads 11 sectors from EOF of VOICES.DAT (g_VoicesBaseLba + extStartSec)
//    to RAM 0x800F1800..0x800F6FFF, calls BIOS FlushCache(), then calls
//    Thps3_BootInit (0x800F39E0) to cache \THPS3.WAD;1 and \THPS3MUS.XA;1 LBAs!
// ============================================================================
function assembleBootLoadThps3Ext(extStartSec) {
  const a = new MipsAsm(THPS3_ADDR.BootLoadThps3Ext);
  const SYM = {
    CdControl:  0x800A08C4,
    CdIntToPos: 0x800A1698,
    VSync:      0x800A38C4,
    CdRead:     0x800A5B30,
    CdReadSync: 0x800A5CCC,
    FlushCache: 0x800AF500,
  };

  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  // lba = g_VoicesBaseLba (0x800E27C4) + extStartSec
  a.lui(R.t0, 0x800E);
  a.lw(R.a0, 0x27C4, R.t0);
  a.nop();
  a.addiu(R.a0, R.a0, extStartSec);
  a.jal(SYM.CdIntToPos);
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);        // CdlSetloc
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.move(R.a2, R.zero);
  a.addiu(R.a0, R.zero, THPS3_ADDR.ExtSectors);
  a.la(R.a1, THPS3_ADDR.ExtBase);  // 0x800F1800
  a.jal(SYM.CdRead);
  a.addiu(R.a2, R.zero, 0x80);

  a.label('blt3_wait');
  a.addiu(R.a0, R.zero, 1);
  a.jal(SYM.CdReadSync);
  a.move(R.a1, R.zero);
  a.blez(R.v0, 'blt3_done');
  a.move(R.a0, R.zero);
  a.jal(SYM.VSync);
  a.nop();
  a.j('blt3_wait');
  a.nop();

  a.label('blt3_done');
  a.jal(SYM.FlushCache);           // Flush I-cache & D-cache for ALL 0x800E2800..0x800F6FFF!
  a.nop();
  a.jal(THPS3_ADDR.Entry_BootInit);// Resolve & cache \THPS3.WAD;1 + \THPS3MUS.XA;1 LBAs once at boot!
  a.nop();
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  const used = a.pc() - THPS3_ADDR.BootLoadThps3Ext;
  if (used > 200) throw new Error(`BootLoadThps3Ext overflow: ${used} B > 200 B`);
  console.log(`  [ASM] BOOT_THPS3  : 0x${THPS3_ADDR.BootLoadThps3Ext.toString(16)}..0x${a.pc().toString(16)} (${used} B / 200 B)`);
  return a.emit();
}

// ============================================================================
// 2. Assemble THPS3_CODE @ 0x800F39E0..0x800F467F (3,232 B)
// ============================================================================
function assembleThps3Code(cfg) {
  const {
    origTargets,
    strAddrs,
    thps3MusManifest,
    thps1MusManifest,
  } = cfg;

  const SYM = {
    CDWAD_LoadToNew:         0x800231A4,
    Overlay_Run:             0x80023418,
    Career_GiveGoal:         0x80024524,
    Career_CollectCash:      0x80024F1C,
    Career_GetSkaterProg:    0x8002600C,
    THPS2_CountGolds:        0x80026250,
    THPS2_CountMedals:       0x800262A8,
    XA_SetMode:              0x800387A8,
    XA_UpdateVolume:         0x80038804,
    XA_Pause:                0x80038D60,
    Display_PostMovieSync:   0x800501E8,
    SFX_Play:                0x800526B4,
    SFX_SetVoiceVol:         0x80052EA0,
    SFX_StopVoiceMask:       0x8005311C,
    nsHashFn:                0x80053F00,
    CDWAD_WaitIdle:          0x800544C4,
    Mem_Alloc:               0x8005515C,
    Mem_Free:                0x800551A8,
    CFont_DrawString:        0x8005B17C,
    CSprite_SetLockedTint:   0x8005E39C,
    Mesh_FindByHash:         0x800667BC,
    PSX_ParseAndUploadTex:   0x80067F2C,
    Movie_Open:              0x8007AD64,
    Movie_Stop:              0x8007AFE4,
    FrontEnd_StartMenuMusic: 0x800839C0,
    LevelSel_DrawSub:        0x8008807C,
    CButtonPrompt_UpdateLay: 0x80088124,
    CButtonPrompt_SetText:   0x800887E4,
    GetSelectedSkaterIdx:    0x8008A3A8,
    CdControl:               0x800A08C4,
    CdControlF:              0x800A0A00,
    CdControlB:              0x800A0B34,
    CdSearchFile:            0x800A0D28,
    CdIntToPos:              0x800A1698,
    CdPosToInt:              0x800A179C,
    VSync:                   0x800A38C4,
    SpuSetKey:               0x800A4CA4,
    CdRead:                  0x800A5B30,
    CdReadSync:              0x800A5CCC,
    g_XATrackLengths:        0x800BA4F4,
    g_MovieTableOrig:        0x800C1CB4,
    g_Career:                0x800C2958,
    Entry_GetLevelFlags:     0x800EA060,
    MenuPreloadAbortCd:      0x800ECA68,
  };

  const a = new MipsAsm(THPS3_ADDR.CodeBase);

  // Fixed Entry Jump Table @ 0x800F3778..0x800F393F
  const entries = [
    [THPS3_ADDR.Entry_BootInit,                   'Thps3_BootInit'],
    [THPS3_ADDR.Entry_CdWadFallback39,            'Thps3_CdWadFallback39'],
    [THPS3_ADDR.Entry_CdWadItemsGuard,            'Thps3_CdWadItemsGuard'],
    [THPS3_ADDR.Entry_LevelSelUpDown4,            'Thps3_LevelSelUpDown4'],
    [THPS3_ADDR.Entry_LevelSelMoveCursor4,        'Thps3_LevelSelMoveCursor4'],
    [THPS3_ADDR.Entry_MusicEnterThps3,            'Thps3_MusicEnterThps3'],
    [THPS3_ADDR.Entry_MusicEnterSpecial,          'Thps3_MusicEnterSpecial'],
    [THPS3_ADDR.Entry_MusicTickDual,              'Thps3_MusicTickDual'],
    [THPS3_ADDR.Entry_EnsureLevelBmps39,          'Thps3_EnsureLevelBmps39'],
    [THPS3_ADDR.Entry_SpecialCareerPtr39,         'Thps3_SpecialCareerPtr39'],
    [THPS3_ADDR.Entry_CareerResetAux39,           'Thps3_CareerResetAux39'],
    [THPS3_ADDR.Entry_SetGapList39,               'Thps3_SetGapList39'],
    [THPS3_ADDR.Entry_UpdatePrompt4,              'Thps3_UpdatePrompt4'],
    [THPS3_ADDR.Entry_LevelSelFastRend39,         'Thps3_LevelSelFastRend39'],
    [THPS3_ADDR.Entry_LevelSelFastMap39,          'Thps3_LevelSelFastMap39'],
    [THPS3_ADDR.Entry_SpawnLetterGuard,           'Thps3_SpawnLetterGuard'],
    [THPS3_ADDR.Entry_PsxUploadGuard,             'Thps3_PsxUploadGuard'],
    [THPS3_ADDR.Entry_CrashGoalPickupGuard,       'Thps3_CrashGoalPickupGuard'],
    [THPS3_ADDR.Entry_SecretGemCollectGuard,      'Thps3_SecretGemCollectGuard'],
    [THPS3_ADDR.Entry_CompLoadBmp39,              'Thps3_CompLoadBmp39'],
    [THPS3_ADDR.Entry_CollectCashGuard,           'Thps3_CollectCashGuard'],
    [THPS3_ADDR.Entry_SyncStringsGameplay39,      'Thps3_SyncStringsGameplay39'],
    [THPS3_ADDR.Entry_CompVisitedGuard,           'Thps3_CompVisitedGuard'],
    [THPS3_ADDR.Entry_ReplaySnap39,               'Thps3_ReplaySnap39'],
    [THPS3_ADDR.Entry_GoalListBonus39,            'Thps3_GoalListBonus39'],
    [THPS3_ADDR.Entry_FrontEndJukeboxStart,       'Thps3_FrontEndJukeboxStart'],
    [THPS3_ADDR.Entry_MusicEnterMenuRandom,       'Thps3_MusicEnterMenuRandom'],
    [THPS3_ADDR.Entry_LevelSelDrawHeader,         'Thps3_LevelSelDrawHeader'],
    [THPS3_ADDR.Entry_HookRunMainMenu,            'Thps3_HookRunMainMenu'],
    [THPS3_ADDR.Entry_MusicEnterThps1,            'Thps3_MusicEnterThps1'],
    [THPS3_ADDR.Entry_MusicLeaveQuad,             'Thps3_MusicLeaveQuad'],
    [THPS3_ADDR.Entry_Voice23KeyOnDuck,           'Thps3_Voice23KeyOnDuck'],
    [THPS3_ADDR.Entry_OptionsIsMovieUnlocked,     'Thps3_OptionsIsMovieUnlocked'],
    [THPS3_ADDR.Entry_PlaySelHandleL1R1,          'Thps3_PlaySelHandleL1R1'],
    [THPS3_ADDR.Entry_PlaySelDrawMedalsAndTab,    'Thps3_PlaySelDrawMedalsAndTab'],
    [THPS3_ADDR.Entry_PlaySelGetTabCash,          'Thps3_PlaySelGetTabCash'],
    [THPS3_ADDR.Entry_LevelSelDrawMedals,         'Thps3_LevelSelDrawMedals'],
    [THPS3_ADDR.Entry_LevelSelGetEarnedCash,      'Thps3_LevelSelGetEarnedCash'],
    [THPS3_ADDR.Entry_HookRunPlaySelTabInit,      'Thps3_HookRunPlaySelTabInit'],
    [THPS3_ADDR.Entry_AddCashGoal,                'Thps3_AddCashGoal'],
    [THPS3_ADDR.Entry_AddCashPickup,              'Thps3_AddCashPickup'],
    [THPS3_ADDR.Entry_AddCashComp,                'Thps3_AddCashComp'],
    [THPS3_ADDR.Entry_CompCountMedalsCtx,         'Thps3_CompCountMedalsCtx'],
    [THPS3_ADDR.Entry_CompCountGoldsCtx,          'Thps3_CompCountGoldsCtx'],
    [THPS3_ADDR.Entry_PodiumOn3GoldsOpen,         'Thps3_PodiumOn3GoldsOpen'],
    [THPS3_ADDR.Entry_PodiumSchedule3GoldsMovie,  'Thps3_PodiumSchedule3GoldsMovie'],
    [THPS3_ADDR.Entry_PodiumSchedule3MedalsMovie, 'Thps3_PodiumSchedule3MedalsMovie'],
    [THPS3_ADDR.Entry_PodiumPopulateMedals,       'Thps3_PodiumPopulateMedals'],
    [THPS3_ADDR.Entry_PostRunPreMovie,            'Thps3_PostRunPreMovie'],
    [THPS3_ADDR.Entry_PostRunAfterMovie,          'Thps3_PostRunAfterMovie'],
    [THPS3_ADDR.Entry_PostRunUnlocksGuard,        'Thps3_PostRunUnlocksGuard'],
    [THPS3_ADDR.Entry_PlayMovieGuard,             'Thps3_PlayMovieGuard'],
    [THPS3_ADDR.Entry_HookCreditsLoadPre,         'Thps3_HookCreditsLoadPre'],
    [THPS3_ADDR.Entry_HookCreditsRun,             'Thps3_HookCreditsRun'],
    [THPS3_ADDR.Entry_SelectSkaterDeckGuard,      'Thps3_SelectSkaterDeckGuard'],
    [THPS3_ADDR.Entry_ResetSingleSkaterAux,       'Thps3_ResetSingleSkaterAux'],
    [THPS3_ADDR.Entry_CareerLevelIsOpenIn39,      'Thps3_CareerLevelIsOpenIn39'],
  ];
  for (const [addr, lbl] of entries) {
    a.padTo(addr);
    a.j(lbl);
    a.nop();
  }

  // --------------------------------------------------------------------------
  // 1. Thps3_BootInit() — Resolves WAD/XA LBAs, populates ExtMovieTable[0..39]
  //    (copying LBA-resolved [0..34] from 0x800C1CB4 + resolving [35..38]),
  //    publishes g_MovieTablePtr @ 0x800D8014, and initializes PlaySel tab label!
  // --------------------------------------------------------------------------
  a.label('Thps3_BootInit');
  a.addiu(R.sp, R.sp, -48);
  a.sw(R.ra, 44, R.sp);
  a.sw(R.s0, 40, R.sp);
  a.sw(R.s1, 36, R.sp);
  a.sw(R.s2, 32, R.sp);
  a.la(R.s0, THPS3_ADDR.Thps3MusExtState);

  a.la(R.a1, strAddrs.thps3WadPath);
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 't3bi_mus');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 0, R.s0);             // thps3BaseLba

  a.label('t3bi_mus');
  a.la(R.a1, strAddrs.thps3MusPath);
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 't3bi_t1mus');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 4, R.s0);             // thps3MusBaseLba

  a.label('t3bi_t1mus');
  a.la(R.a1, 'Str_Thps1MusPath');
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 't3bi_movies');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 20, R.s0);            // thps1MusBaseLba (+20)

  // Copy 35 * 36 = 1,260 B (LBA-resolved THPS2 entries [0..34]) from 0x800C1CB4 -> ExtMovieTable[0..34]!
  a.label('t3bi_movies');
  a.la(R.t0, SYM.g_MovieTableOrig);
  a.la(R.s1, THPS3_ADDR.ExtMovieTable);
  a.addiu(R.t1, R.s1, 35 * 36);
  a.move(R.t2, R.s1);
  a.label('t3bi_cp_mv');
  a.lw(R.t3, 0, R.t0);
  a.addiu(R.t0, R.t0, 4);
  a.sw(R.t3, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t1, 't3bi_cp_mv');
  a.nop();

  // Resolve startLba (+28 = 0x1C) for ExtMovieTable[35..38] (T1PROS, T1BAILS, T3PROS, T3BAILS)!
  a.addiu(R.s1, R.s1, 35 * 36);    // s1 = &ExtMovieTable[35]
  a.addiu(R.s2, R.zero, 4);
  a.label('t3bi_mv_lp');
  a.lw(R.a1, 0, R.s1);             // filePathPtr ("\T1PROS.STR;1", etc.)
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdSearchFile);
  a.nop();
  a.beq(R.v0, R.zero, 't3bi_mv_nx');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 28, R.s1);            // entry->startLba (+0x1C)!
  a.label('t3bi_mv_nx');
  a.addiu(R.s2, R.s2, -1);
  a.bne(R.s2, R.zero, 't3bi_mv_lp');
  a.addiu(R.s1, R.s1, 36);

  // Publish g_MovieTablePtr @ 0x800D8014 -> ExtMovieTable (options.bin CMoviesMenu & BootRand_PlaySlot)!
  a.la(R.t1, THPS3_ADDR.ExtMovieTable);
  a.lui(R.t0, 0x800E);
  a.sw(R.t1, -32748, R.t0);

  a.lw(R.s2, 32, R.sp);
  a.lw(R.s1, 36, R.sp);
  a.lw(R.s0, 40, R.sp);
  a.lw(R.ra, 44, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 48);

  // --------------------------------------------------------------------------
  // 2. Thps3_CdWadFallback39 (replaces Entry_CdWadFallback @ 0x800EA000)
  //    First scans g_Thps3Hed (104 THPS3.WAD files incl. t1/t3 cred/music) in <3 us!
  //    If hit: computes effectiveOffset = ((thps3BaseLba - cdWadLba) << 11) + relOffset,
  //    evicts burst cache, and jumps directly to 0x800541F4!
  //    Otherwise: tail-jumps straight to original Hook_CdWadFallback (THPS1 + Crash + CD.WAD)!
  //    Preserves $a0..$a3, $s0..$s3, $ra, $sp! (Clobbers only $t0..$t5!)
  // --------------------------------------------------------------------------
  a.label('Thps3_CdWadFallback39');
  a.la(R.t0, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t2, 0, R.t0);             // t2 = thps3BaseLba
  a.la(R.t0, THPS3_ADDR.Thps3Hed); // fills lw t2 delay!
  a.beq(R.t2, R.zero, 't3cw_orig');
  a.nop();

  a.label('t3cw_lp');
  a.lw(R.t1, 0, R.t0);             // entry.hash
  a.nop();
  a.beq(R.t1, R.zero, 't3cw_orig');
  a.nop();
  a.beq(R.t1, R.a1, 't3cw_hit');
  a.nop();
  a.j('t3cw_lp');
  a.addiu(R.t0, R.t0, 12);

  a.label('t3cw_hit');
  a.addiu(R.s0, R.sp, 16);         // execute original CDWAD_Open delay slot!
  a.lw(R.t4, 4, R.t0);             // entry.relOffset
  a.lw(R.t5, 8, R.t0);             // entry.size
  a.la(R.s1, THPS3_ADDR.Old_g_Thps1ScratchOff);
  a.lw(R.t1, 24440, R.gp);         // CD.WAD start LBA (455)
  a.nop();                         // R3000A load-delay slot for t1!
  a.subu(R.t2, R.t2, R.t1);        // delta sectors (positive ~355k)
  a.sll(R.t2, R.t2, 11);           // delta bytes (~727 MB, safely < 2 GB!)
  a.addu(R.t2, R.t2, R.t4);        // effectiveOffset
  a.sw(R.t2, 0, R.s1);
  a.sw(R.t5, 4, R.s1);
  a.jal(THPS3_ADDR.Old_Entry_BurstFree);
  a.nop();
  a.jal(THPS3_ADDR.Old_Entry_CrashMusOnCdBusy);
  a.nop();
  a.j(0x800541F4);
  a.nop();

  a.label('t3cw_orig');
  a.j(origTargets.cdWadFallback);
  a.nop();

  // --------------------------------------------------------------------------
  // 3. Thps3_CdWadItemsGuard (replaces Entry_CdWadCrashIntercept @ 0x800B8A08)
  //    - When g_ActiveCreditsGame != 0 (1 = THPS1, 3 = THPS3):
  //        Redirects "credits.txt" -> t1cred.txt / t3cred.txt and "music.txt" -> t1music.txt / t3music.txt!
  //    - On THPS3 levels (g_CurrentLevel >= 30):
  //        Redirects "items.psx" -> thps3_it.psx for ALL 21 skaters!
  //    - Otherwise (g_ActiveCreditsGame == 0 && g_CurrentLevel < 30):
  //        Zero-overhead jump to original Hook_CdWadCrashIntercept!
  // --------------------------------------------------------------------------
  const HASH_ITEMS_PSX   = nsHash('items.psx');
  const HASH_THPS3_ITEMS = nsHash('thps3_it.psx');
  const HASH_CREDITS_TXT = nsHash('credits.txt');
  const HASH_MUSIC_TXT   = nsHash('music.txt');
  const HASH_T1CRED_TXT  = nsHash('t1cred.txt');
  const HASH_T1MUSIC_TXT = nsHash('t1music.txt');
  const HASH_T3CRED_TXT  = nsHash('t3cred.txt');
  const HASH_T3MUSIC_TXT = nsHash('t3music.txt');

  a.label('Thps3_CdWadItemsGuard');
  a.la(R.t3, THPS3_ADDR.g_ActiveCreditsGame);
  a.lw(R.t3, 0, R.t3);
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 25200, R.t0);         // g_CurrentLevel (0x800D6270)
  a.bne(R.t3, R.zero, 't3ig_enter');
  a.sltiu(R.t2, R.t1, 30);         // fills lw t1 delay? Wait: lw t1 -> bne uses t3 -> sltiu uses t1 (1 instruction gap = SAFE!)
  a.bne(R.t2, R.zero, 't3ig_orig');
  a.nop();

  a.label('t3ig_enter');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.a0, 8, R.sp);
  a.jal(SYM.MenuPreloadAbortCd);
  a.nop();
  a.lw(R.a0, 8, R.sp);
  a.nop();
  a.jal(SYM.nsHashFn);             // v0 = nsHash(filename)
  a.nop();

  a.la(R.t3, THPS3_ADDR.g_ActiveCreditsGame);
  a.lw(R.t3, 0, R.t3);
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 25200, R.t0);
  a.beq(R.t3, R.zero, 't3ig_chk_items');
  a.addiu(R.t4, R.zero, 1);

  a.li(R.t2, HASH_CREDITS_TXT);
  a.bne(R.v0, R.t2, 't3ig_chk_mus');
  a.nop();
  a.beq(R.t3, R.t4, 't3ig_t1c');
  a.nop();
  a.li(R.v0, HASH_T3CRED_TXT);
  a.j('t3ig_ret');
  a.nop();
  a.label('t3ig_t1c');
  a.li(R.v0, HASH_T1CRED_TXT);
  a.j('t3ig_ret');
  a.nop();

  a.label('t3ig_chk_mus');
  a.li(R.t2, HASH_MUSIC_TXT);
  a.bne(R.v0, R.t2, 't3ig_chk_items');
  a.nop();
  a.beq(R.t3, R.t4, 't3ig_t1m');
  a.nop();
  a.li(R.v0, HASH_T3MUSIC_TXT);
  a.j('t3ig_ret');
  a.nop();
  a.label('t3ig_t1m');
  a.li(R.v0, HASH_T1MUSIC_TXT);
  a.j('t3ig_ret');
  a.nop();

  a.label('t3ig_chk_items');
  a.sltiu(R.t2, R.t1, 30);
  a.bne(R.t2, R.zero, 't3ig_ret');
  a.nop();
  a.li(R.t0, HASH_ITEMS_PSX);
  a.bne(R.v0, R.t0, 't3ig_ret');
  a.nop();
  a.li(R.v0, HASH_THPS3_ITEMS);    // Authentic pristine THPS3 items.psx!
  a.label('t3ig_ret');
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  a.label('t3ig_orig');
  a.j(origTargets.cdWadCrashIntercept);
  a.nop();

  // --------------------------------------------------------------------------
  // 4. Thps3_LevelSelUpDown4 (4-Tier Vertical Navigation!)
  //    Exact Vertical Hierarchy:
  //      Cat 1 (THPS1: 11..19)     <-- UP / DOWN -->
  //      Cat 0 (THPS2: 0..10)      <-- UP / DOWN -->   [DEFAULT ON ENTRY!]
  //      Cat 3 (THPS3: 30..38)     <-- UP / DOWN -->   [THPS3 RANDOM MUSIC!]
  //      Cat 2 (ESPECIAIS: 20..29)                     [CRASH 3 MUSIC!]
  //    musicAction in $t7: 0=none, 1=EnterSpecial, 2=LeaveCustom(restore=1), 3=EnterThps3(random)!
  // --------------------------------------------------------------------------
  a.label('Thps3_LevelSelUpDown4');
  a.lbu(R.t2, 161, R.v1);          // P1 PAD_UP
  a.lbu(R.t3, 525, R.v1);          // P2 PAD_UP
  a.lbu(R.t8, 177, R.v1);          // P1 PAD_DOWN
  a.lbu(R.t9, 541, R.v1);          // P2 PAD_DOWN
  a.sb(R.zero, 161, R.v1);         // ALWAYS clear all 4 vertical edge latches (zero bounce!)
  a.sb(R.zero, 525, R.v1);
  a.sb(R.zero, 177, R.v1);
  a.sb(R.zero, 541, R.v1);
  a.or(R.t2, R.t2, R.t3);          // t2 = any UP
  a.or(R.t8, R.t8, R.t9);          // t8 = any DOWN
  a.or(R.t3, R.t2, R.t8);
  a.beq(R.t3, R.zero, 'ud4_fast_ret');
  a.lui(R.t4, 0x800E);             // delay slot: -32136(t4)=g_SelectedLevel, -31844(t4)=g_GameMode

  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelCatState);
  a.lw(R.t1, 0, R.t0);             // t1 = category (0=THPS2, 1=THPS1, 2=ESPECIAIS, 3=THPS3)
  a.lw(R.t5, -32136, R.t4);        // t5 = cur g_SelectedLevel
  a.move(R.t7, R.zero);            // musicAction = 0

  // --- Branch by current category ---
  a.bne(R.t1, R.zero, 'ud4_not_c0');
  a.addiu(R.t3, R.zero, 1);

  // [Cat 0 = THPS2]: UP -> Cat 1 (THPS1 + EnterThps1Music!), DOWN -> Cat 3 (THPS3 + EnterThps3Music!)
  a.sltiu(R.t9, R.t5, 11);
  a.beq(R.t9, R.zero, 'ud4_c0_ns');
  a.nop();
  a.sw(R.t5, 4, R.t0);             // save savedThps2Lv
  a.label('ud4_c0_ns');
  a.beq(R.t2, R.zero, 'ud4_go_c3'); // DOWN -> THPS3!
  a.nop();
  // UP -> Cat 1 (THPS1 + musicAction = 4 -> THPS1MUS.XA!)
  a.sw(R.t3, 0, R.t0);             // category = 1
  a.lw(R.t6, 8, R.t0);             // savedThps1Lv
  a.addiu(R.t7, R.zero, 4);        // musicAction = 4 (ENTER THPS1 RANDOM MUSIC!)
  a.addiu(R.t9, R.t6, -11);
  a.sltiu(R.t9, R.t9, 9);
  a.bne(R.t9, R.zero, 'ud4_set_lv');
  a.nop();
  a.j('ud4_set_lv');
  a.addiu(R.t6, R.zero, 11);       // default Warehouse (11)

  a.label('ud4_not_c0');
  a.bne(R.t1, R.t3, 'ud4_not_c1'); // t3 == 1
  a.addiu(R.t3, R.zero, 2);

  // [Cat 1 = THPS1]: UP = clamped, DOWN -> Cat 0 (THPS2 + LeaveQuad(1) -> 37-track menu random!)
  a.beq(R.t8, R.zero, 'ud4_fast_ret');
  a.addiu(R.t7, R.zero, 2);        // musicAction = 2 (return to Cat 0 37-track menu random!)
  a.addiu(R.t9, R.t5, -11);
  a.sltiu(R.t9, R.t9, 9);
  a.beq(R.t9, R.zero, 'ud4_go_c0');
  a.nop();
  a.j('ud4_go_c0');
  a.sw(R.t5, 8, R.t0);             // save savedThps1Lv

  a.label('ud4_not_c1');
  a.bne(R.t1, R.t3, 'ud4_cat3');   // t3 == 2
  a.nop();

  // [Cat 2 = ESPECIAIS]: UP -> Cat 3 (THPS3 + EnterThps3Music!), DOWN = clamped!
  a.beq(R.t2, R.zero, 'ud4_fast_ret');
  a.addiu(R.t9, R.t5, -20);
  a.sltiu(R.t9, R.t9, 10);
  a.beq(R.t9, R.zero, 'ud4_go_c3');
  a.nop();
  a.j('ud4_go_c3');
  a.sw(R.t5, 12, R.t0);            // save savedSpecLv

  // [Cat 3 = THPS3]: UP -> Cat 0 (THPS2 + LeaveCustom!), DOWN -> Cat 2 (ESPECIAIS + EnterSpecial!)
  a.label('ud4_cat3');
  a.addiu(R.t9, R.t5, -30);
  a.sltiu(R.t9, R.t9, 9);
  a.beq(R.t9, R.zero, 'ud4_c3_ns');
  a.nop();
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.sw(R.t5, 16, R.t9);            // save savedThps3Lv
  a.label('ud4_c3_ns');
  a.beq(R.t2, R.zero, 'ud4_go_c2'); // DOWN -> ESPECIAIS!
  a.addiu(R.t7, R.zero, 2);        // UP -> LeaveCustom(restore=1)!
  a.j('ud4_go_c0');
  a.nop();

  // Shared target: enter Cat 3 (THPS3, 30..38) + musicAction = 3 (EnterThps3 random!)
  a.label('ud4_go_c3');
  a.addiu(R.t3, R.zero, 3);
  a.sw(R.t3, 0, R.t0);             // category = 3 (THPS3)
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t6, 16, R.t9);            // savedThps3Lv
  a.addiu(R.t7, R.zero, 3);        // musicAction = 3 (ENTER THPS3 RANDOM MUSIC!)
  a.addiu(R.t9, R.t6, -30);
  a.sltiu(R.t9, R.t9, 9);
  a.bne(R.t9, R.zero, 'ud4_set_lv');
  a.nop();
  a.j('ud4_set_lv');
  a.addiu(R.t6, R.zero, 30);       // default Foundry (30)

  // Shared target: enter Cat 2 (ESPECIAIS, 20..29) + musicAction = 1 (EnterSpecial!)
  a.label('ud4_go_c2');
  a.addiu(R.t3, R.zero, 2);
  a.sw(R.t3, 0, R.t0);             // category = 2 (ESPECIAIS)
  a.lw(R.t6, 12, R.t0);            // savedSpecLv
  a.addiu(R.t7, R.zero, 1);        // musicAction = 1 (ENTER SPECIAL!)
  a.addiu(R.t9, R.t6, -20);
  a.sltiu(R.t9, R.t9, 10);
  a.bne(R.t9, R.zero, 'ud4_set_lv');
  a.nop();
  a.j('ud4_set_lv');
  a.addiu(R.t6, R.zero, 20);       // default Tomb Time (20)

  // Shared target: return to Cat 0 (THPS2); preserves $t7 (musicAction)!
  a.label('ud4_go_c0');
  a.sw(R.zero, 0, R.t0);
  a.lw(R.t6, 4, R.t0);             // savedThps2Lv
  a.lw(R.t3, -31844, R.t4);        // g_GameMode
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t3, R.t2, 'ud4_c0_mok');
  a.addiu(R.t5, R.zero, 10);       // Career: 0..9
  a.addiu(R.t5, R.zero, 11);       // Free/Single/2P: 0..10
  a.label('ud4_c0_mok');
  a.sltu(R.t2, R.t6, R.t5);
  a.bne(R.t2, R.zero, 'ud4_set_lv');
  a.nop();
  a.move(R.t6, R.zero);            // default Hangar (0)

  a.label('ud4_set_lv');
  a.sw(R.t6, -32136, R.t4);        // store new g_SelectedLevel!

  // Apply musicAction ($t7): 1=EnterSpecial, 2=LeaveQuad(1)->MenuRandom, 3=EnterThps3, 4=EnterThps1
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t7, R.t2, 'ud4_m_spec');
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.t7, R.t2, 'ud4_m_leave');
  a.addiu(R.t2, R.zero, 3);
  a.beq(R.t7, R.t2, 'ud4_m_t3');
  a.addiu(R.t2, R.zero, 4);
  a.bne(R.t7, R.t2, 'ud4_sfx');
  a.nop();
  a.jal('Thps3_MusicEnterThps1');
  a.nop();
  a.j('ud4_sfx');
  a.nop();
  a.label('ud4_m_t3');
  a.jal('Thps3_MusicEnterThps3');
  a.nop();
  a.j('ud4_sfx');
  a.nop();
  a.label('ud4_m_spec');
  a.jal('Thps3_MusicEnterSpecial');
  a.nop();
  a.j('ud4_sfx');
  a.nop();
  a.label('ud4_m_leave');
  a.jal('Thps3_MusicLeaveQuad');
  a.addiu(R.a0, R.zero, 1);        // restoreMenuMusic = 1 -> 37-track menu random!

  a.label('ud4_sfx');
  a.addiu(R.a0, R.zero, 234);
  a.addiu(R.a1, R.zero, 8192);
  a.jal(SYM.SFX_Play);
  a.move(R.a2, R.zero);
  a.lw(R.t9, 28, R.sp);
  a.move(R.a0, R.s2);
  a.addiu(R.t9, R.t9, 0x048C);     // levelselBase + 0x1284 = CLevelSel::MoveCursor
  a.jalr(R.ra, R.t9);
  a.move(R.a1, R.zero);
  a.lw(R.ra, 28, R.sp);
  a.addiu(R.sp, R.sp, 32);
  a.addiu(R.v1, R.s0, 2300);

  a.label('ud4_fast_ret');
  a.jr(R.ra);
  a.lbu(R.v0, 49, R.v1);

  // --------------------------------------------------------------------------
  // 5. Thps3_LevelSelMoveCursor4 (4-Tier Left/Right Carousel!)
  //    $s1 = CLevelSel* this, $s2 = delta (-1, 0, +1)
  //    - Cat 0 (THPS2):     0..9 (Career) / 0..10 (Free/2P)
  //    - Cat 1 (THPS1):     11..19
  //    - Cat 2 (ESPECIAIS): 20..29 (on delta != 0 -> thematic Crash 3 track!)
  //    - Cat 3 (THPS3):     30..38 (on delta != 0 -> RANDOM THPS3 track != last!)
  // --------------------------------------------------------------------------
  a.label('Thps3_LevelSelMoveCursor4');
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, -32136, R.t0);        // t1 = cur g_SelectedLevel
  a.lw(R.t2, -31844, R.t0);        // t2 = g_GameMode (1=Career)
  a.la(R.t6, THPS3_ADDR.Old_g_LevelSelCatState);
  a.bne(R.s2, R.zero, 'mc4_rd_cat');
  a.sltiu(R.t5, R.t1, 30);         // < 30?
  a.beq(R.t5, R.zero, 'mc4_sync_c');
  a.addiu(R.t7, R.zero, 3);        // >= 30 -> Cat 3 (THPS3!)
  a.sltiu(R.t5, R.t1, 20);
  a.beq(R.t5, R.zero, 'mc4_sync_c');
  a.addiu(R.t7, R.zero, 2);        // 20..29 -> Cat 2 (ESPECIAIS!)
  a.sltiu(R.t5, R.t1, 11);
  a.xori(R.t7, R.t5, 1);           // 0..10 -> 0 (THPS2), 11..19 -> 1 (THPS1)
  a.label('mc4_sync_c');
  a.j('mc4_bounds');
  a.sw(R.t7, 0, R.t6);

  a.label('mc4_rd_cat');
  a.lw(R.t7, 0, R.t6);
  a.nop();

  a.label('mc4_bounds');
  a.bne(R.t7, R.zero, 'mc4_chk_c1');
  a.addiu(R.t5, R.zero, 1);
  // Cat 0 (THPS2)
  a.move(R.t3, R.zero);
  a.beq(R.t2, R.t5, 'mc4_step');
  a.addiu(R.t4, R.zero, 9);
  a.j('mc4_step');
  a.addiu(R.t4, R.zero, 10);

  a.label('mc4_chk_c1');
  a.bne(R.t7, R.t5, 'mc4_chk_c2'); // t5 == 1
  a.addiu(R.t5, R.zero, 2);
  // Cat 1 (THPS1)
  a.addiu(R.t3, R.zero, 11);
  a.j('mc4_step');
  a.addiu(R.t4, R.zero, 19);

  a.label('mc4_chk_c2');
  a.bne(R.t7, R.t5, 'mc4_c3');     // t5 == 2
  a.nop();
  // Cat 2 (ESPECIAIS)
  a.addiu(R.t3, R.zero, 20);
  a.j('mc4_step');
  a.addiu(R.t4, R.zero, 29);

  a.label('mc4_c3');
  // Cat 3 (THPS3)
  a.addiu(R.t3, R.zero, 30);
  a.addiu(R.t4, R.zero, 38);

  a.label('mc4_step');
  a.addu(R.v0, R.t1, R.s2);
  a.slt(R.t5, R.v0, R.t3);
  a.bne(R.t5, R.zero, 'mc4_st_max');
  a.slt(R.t5, R.t4, R.v0);
  a.beq(R.t5, R.zero, 'mc4_store');
  a.nop();
  a.j('mc4_store');
  a.move(R.v0, R.t3);
  a.label('mc4_st_max');
  a.move(R.v0, R.t4);

  a.label('mc4_store');
  a.sw(R.v0, -32136, R.t0);        // g_SelectedLevel = v0
  // Save per-category remembered level!
  a.addiu(R.t5, R.zero, 3);
  a.beq(R.t7, R.t5, 'mc4_save_t3');
  a.sll(R.t5, R.t7, 2);
  a.addu(R.t5, R.t6, R.t5);
  a.j('mc4_bmps');
  a.sw(R.v0, 4, R.t5);             // savedThps2Lv / savedThps1Lv / savedSpecLv
  a.label('mc4_save_t3');
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.sw(R.v0, 16, R.t5);            // savedThps3Lv

  a.label('mc4_bmps');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.v0, 8, R.sp);
  a.jal('Thps3_EnsureLevelBmps39');
  a.move(R.a0, R.v0);

  // On Left/Right level change ($s2 != 0):
  //   - If newLv >= 30 (THPS3):     play a FRESH RANDOM THPS3 TRACK!
  //   - If 20 <= newLv < 30 (SPEC): play that Special World's Crash 3 theme!
  //   - If 11 <= newLv < 20 (THPS1):play a FRESH RANDOM THPS1 TRACK!
  a.beq(R.s2, R.zero, 'mc4_prompt');
  a.lw(R.t8, 8, R.sp);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.beq(R.t9, R.zero, 'mc4_mus_t3');
  a.sltiu(R.t9, R.t8, 20);
  a.beq(R.t9, R.zero, 'mc4_mus_sp');
  a.sltiu(R.t9, R.t8, 11);
  a.bne(R.t9, R.zero, 'mc4_prompt');
  a.nop();
  a.jal('Thps3_MusicEnterThps1');
  a.nop();
  a.j('mc4_prompt');
  a.nop();
  a.label('mc4_mus_sp');
  a.jal('Thps3_MusicEnterSpecial');
  a.nop();
  a.j('mc4_prompt');
  a.nop();
  a.label('mc4_mus_t3');
  a.jal('Thps3_MusicEnterThps3');
  a.nop();

  a.label('mc4_prompt');
  a.lw(R.a0, 196, R.s1);
  a.jal('Thps3_UpdatePrompt4');
  a.move(R.a1, R.zero);
  a.lw(R.v0, 8, R.sp);
  a.lw(R.ra, 12, R.sp);
  a.move(R.s0, R.zero);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // --------------------------------------------------------------------------
  // 6. Unified Dual-XA Music Enter Helpers:
  //      - Helper_StopFrontendForXa($s0 = &g_CrashMusState):
  //        If active == 0: immediately silences shell.vab #157 + Movie_Stop + XA_Pause, saves savedFlags!
  //        If active != 0: preserves savedFlags UNTOUCHED (clean THPS3 <-> Special switching!)
  //      - Thps3_MusicEnterThps3(): stops frontend if needed, picks RANDOM THPS3 track (0..11 != last), arms active=2, state=1!
  //      - Thps3_MusicEnterSpecial(): stops frontend if needed, picks Special World's Crash 3 track, arms active=1, state=1!
  // --------------------------------------------------------------------------
  a.label('Helper_StopFrontendForXa');
  a.lw(R.t0, 0, R.s0);             // active
  a.move(R.s1, R.zero);
  a.bne(R.t0, R.zero, 'sfe_ret');  // already streaming Crash3 or THPS3 XA -> KEEP savedFlags!
  a.lw(R.a0, 23108, R.gp);         // g_MenuMusicVoiceMask (shell.vab #157)

  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.addiu(R.t1, R.zero, -1);
  a.beq(R.a0, R.t1, 'sfe_chk_mov');
  a.sw(R.zero, 23456, R.gp);       // g_MenuMusicFadeCur = 0
  a.sw(R.zero, 23460, R.gp);       // g_MenuMusicFadeTarget = 0
  a.sw(R.t1, 23108, R.gp);         // g_MenuMusicVoiceMask = -1
  a.sw(R.a0, 16, R.sp);
  a.move(R.a1, R.zero);
  a.jal(SYM.SFX_SetVoiceVol);
  a.move(R.a2, R.zero);
  a.lw(R.a0, 16, R.sp);
  a.ori(R.s1, R.s1, 2);            // bit 1 = savedMenuMusic
  a.jal(SYM.SFX_StopVoiceMask);
  a.nop();

  a.label('sfe_chk_mov');
  a.jal(SYM.Movie_Stop);
  a.nop();
  a.lw(R.t0, 14704, R.gp);         // g_XaPlaying
  a.lw(R.t1, 14728, R.gp);         // g_XaRetry
  a.lw(R.t2, 14732, R.gp);         // g_XaSeeking
  a.lw(R.t3, 14712, R.gp);         // g_XaPaused
  a.or(R.t4, R.t0, R.t1);
  a.or(R.t4, R.t4, R.t2);
  a.beq(R.t4, R.zero, 'sfe_save_xa');
  a.sw(R.zero, 14728, R.gp);
  a.ori(R.s1, R.s1, 1);            // bit 0 = savedXaPlaying
  a.bne(R.t3, R.zero, 'sfe_save_xa');
  a.sw(R.zero, 14732, R.gp);
  a.jal(SYM.XA_Pause);
  a.addiu(R.a0, R.zero, 1);

  a.label('sfe_save_xa');
  a.lw(R.t1, 14724, R.gp);
  a.lw(R.t2, 14764, R.gp);
  a.la(R.t3, THPS3_ADDR.Old_g_TurboState);
  a.sw(R.s1, 40, R.s0);            // savedFlags
  a.sw(R.t1, 44, R.s0);
  a.sw(R.t2, 48, R.s0);
  a.sw(R.zero, 20, R.t3);          // g_BurstXaSaved = 0
  a.sw(R.zero, 14704, R.gp);       // g_XaPlaying = 0
  a.sw(R.zero, 14732, R.gp);       // g_XaSeeking = 0
  a.addiu(R.t3, R.zero, 1);
  a.sw(R.t3, 14712, R.gp);         // g_XaPaused = 1
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.addiu(R.sp, R.sp, 24);
  a.label('sfe_ret');
  a.jr(R.ra);
  a.nop();

  // ---- Shared Entropy Generator: Helper_NextRng($s0 = &g_CrashMusState) -> $v0 = non-zero 32-bit RNG ----
  a.label('Helper_NextRng');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal(SYM.VSync);                // live VBlank frame counter!
  a.addiu(R.a0, R.zero, -1);
  a.lui(R.t0, 0xBF80);             // PS1 KSEG1 hardware root counters 0 & 1 (0xBF801100 / 0x1110)
  a.lhu(R.t1, 0x1100, R.t0);
  a.lhu(R.t4, 0x1110, R.t0);
  a.lw(R.t2, 36, R.s0);            // rngState
  a.xor(R.t2, R.t2, R.v0);
  a.sll(R.t3, R.t1, 7);
  a.xor(R.t2, R.t2, R.t3);
  a.sll(R.t3, R.t4, 19);
  a.xor(R.t2, R.t2, R.t3);
  a.bne(R.t2, R.zero, 'hnr_nz');
  a.nop();
  a.li(R.t2, 0x3377A5C1);
  a.label('hnr_nz');
  a.sll(R.t3, R.t2, 13);
  a.xor(R.t2, R.t2, R.t3);
  a.srl(R.t3, R.t2, 17);
  a.xor(R.t2, R.t2, R.t3);
  a.sll(R.t3, R.t2, 5);
  a.xor(R.v0, R.t2, R.t3);
  a.sw(R.v0, 36, R.s0);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Helper_PickRandomThps3Track($s0 = &g_CrashMusState) -> $v0 = 0..11 != thps3LastTrack ----
  a.label('Helper_PickRandomThps3Track');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal('Helper_NextRng');
  a.nop();
  a.move(R.t2, R.v0);
  a.addiu(R.t4, R.zero, 12);
  a.divu(R.t2, R.t4);
  a.mfhi(R.v0);                    // v0 = 0..11
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t6, 8, R.t5);             // thps3LastTrack (-1 on first pick)
  a.lw(R.t7, 12, R.t5);            // thps3PickCount
  a.bne(R.v0, R.t6, 'pr3_ok');
  a.addiu(R.t7, R.t7, 1);
  a.andi(R.t3, R.t2, 3);
  a.addiu(R.t3, R.t3, 1);          // step 1..4
  a.addu(R.v0, R.v0, R.t3);
  a.sltiu(R.t3, R.v0, 12);
  a.bne(R.t3, R.zero, 'pr3_ok');
  a.nop();
  a.addiu(R.v0, R.v0, -12);
  a.label('pr3_ok');
  a.sw(R.v0, 8, R.t5);             // thps3LastTrack = v0
  a.sw(R.t7, 12, R.t5);            // thps3PickCount++
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Helper_PickRandomThps1Track($s0 = &g_CrashMusState) -> $v0 = 0..9 != thps1LastTrack ----
  a.label('Helper_PickRandomThps1Track');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal('Helper_NextRng');
  a.nop();
  a.move(R.t2, R.v0);
  a.addiu(R.t4, R.zero, 10);
  a.divu(R.t2, R.t4);
  a.mfhi(R.v0);                    // v0 = 0..9
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t6, 24, R.t5);            // thps1LastTrack (-1 on first pick)
  a.nop();
  a.bne(R.v0, R.t6, 'pr1_ok');
  a.andi(R.t3, R.t2, 3);
  a.addiu(R.t3, R.t3, 1);          // step 1..4
  a.addu(R.v0, R.v0, R.t3);
  a.sltiu(R.t3, R.v0, 10);
  a.bne(R.t3, R.zero, 'pr1_ok');
  a.nop();
  a.addiu(R.v0, R.v0, -10);
  a.label('pr1_ok');
  a.sw(R.v0, 24, R.t5);            // thps1LastTrack = v0
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Thps3_MusicEnterThps3() [Tier-Specific Cat 3: 12 THPS3 Songs] ----
  a.label('Thps3_MusicEnterThps3');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.sb(R.zero, 28, R.t5);          // jukeboxPoolMode = 0 (tier-specific!)
  a.la(R.s0, THPS3_ADDR.Old_g_CrashMusState);
  a.jal('Helper_StopFrontendForXa');
  a.nop();
  a.jal('Helper_PickRandomThps3Track');
  a.nop();
  a.lw(R.t2, 52, R.s0);            // enterCount
  a.sw(R.v0, 8, R.s0);             // trackIdx = 0..11
  a.sw(R.v0, 12, R.s0);            // lastTrack
  a.addiu(R.t2, R.t2, 1);
  a.sw(R.t2, 52, R.s0);
  a.addiu(R.t1, R.zero, 2);
  a.sw(R.t1, 0, R.s0);             // active = 2 (THPS3MUS.XA!)
  a.addiu(R.t1, R.zero, 1);
  a.sw(R.t1, 4, R.s0);             // state = 1 (kick!)
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_MusicEnterThps1() [Tier-Specific Cat 1: 10 THPS1 Songs] ----
  a.label('Thps3_MusicEnterThps1');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.sb(R.zero, 28, R.t5);          // jukeboxPoolMode = 0 (tier-specific!)
  a.la(R.s0, THPS3_ADDR.Old_g_CrashMusState);
  a.jal('Helper_StopFrontendForXa');
  a.nop();
  a.jal('Helper_PickRandomThps1Track');
  a.nop();
  a.lw(R.t2, 52, R.s0);            // enterCount
  a.sw(R.v0, 8, R.s0);             // trackIdx = 0..9
  a.sw(R.v0, 12, R.s0);            // lastTrack
  a.addiu(R.t2, R.t2, 1);
  a.sw(R.t2, 52, R.s0);
  a.addiu(R.t1, R.zero, 3);
  a.sw(R.t1, 0, R.s0);             // active = 3 (THPS1MUS.XA!)
  a.addiu(R.t1, R.zero, 1);
  a.sw(R.t1, 4, R.s0);             // state = 1 (kick!)
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_MusicEnterSpecial() [Tier-Specific Cat 2: Crash Bandicoot 3] ----
  a.label('Thps3_MusicEnterSpecial');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.sb(R.zero, 28, R.t5);          // jukeboxPoolMode = 0 (tier-specific!)
  a.la(R.s0, THPS3_ADDR.Old_g_CrashMusState);
  a.jal('Helper_StopFrontendForXa');
  a.nop();
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, -32136, R.t0);        // g_SelectedLevel
  a.lw(R.t2, 52, R.s0);            // enterCount
  a.addiu(R.t1, R.t1, -20);
  a.sltiu(R.t3, R.t1, 10);
  a.beq(R.t3, R.zero, 'mes_def');
  a.addiu(R.t2, R.t2, 1);
  a.la(R.t4, THPS3_ADDR.Old_SpecialLevelMusic);
  a.addu(R.t4, R.t4, R.t1);
  a.lbu(R.t6, 0, R.t4);
  a.j('mes_ok');
  a.nop();
  a.label('mes_def');
  a.addiu(R.t6, R.zero, 12);
  a.label('mes_ok');
  a.sw(R.t6, 8, R.s0);             // trackIdx (0..27)
  a.sw(R.t6, 12, R.s0);
  a.sw(R.t2, 52, R.s0);
  a.addiu(R.t1, R.zero, 1);
  a.sw(R.t1, 0, R.s0);             // active = 1 (CRASHMUS.XA!)
  a.sw(R.t1, 4, R.s0);             // state = 1 (kick!)
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_MusicEnterMenuRandom() [Unified 37-Track Random Menu Jukebox: THPS1(10) + THPS2(15) + THPS3(12)!] ----
  a.label('Thps3_MusicEnterMenuRandom');
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.la(R.t0, THPS3_ADDR.Old_g_CrashMusState);
  a.lbu(R.t1, 28, R.t5);           // jukeboxPoolMode
  a.lw(R.t2, 0, R.t0);             // active
  a.lw(R.t3, 4, R.t0);             // state
  a.beq(R.t1, R.zero, 'memr_go');
  a.addiu(R.t4, R.zero, 1);
  a.beq(R.t2, R.zero, 'memr_go');
  a.nop();
  a.bne(R.t3, R.t4, 'memr_go');    // if state == 1 (just armed <2f ago!), don't double-pick!
  a.nop();
  a.jr(R.ra);
  a.nop();

  a.label('memr_go');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.move(R.s0, R.t0);              // s0 = &g_CrashMusState
  a.jal('Helper_StopFrontendForXa');
  a.nop();
  a.jal('Helper_NextRng');
  a.nop();
  a.move(R.t2, R.v0);
  a.addiu(R.t4, R.zero, 37);
  a.divu(R.t2, R.t4);
  a.mfhi(R.v0);                    // v0 = 0..36
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.i(0x20, R.t5, R.t6, 29);       // lb t6, 29(t5) = menuLastIdx (-1..36)
  a.lhu(R.t7, 30, R.t5);           // menuPickCount
  a.bne(R.v0, R.t6, 'memr_ok');
  a.addiu(R.t7, R.t7, 1);
  a.andi(R.t3, R.t2, 7);
  a.addiu(R.t3, R.t3, 1);          // step 1..8
  a.addu(R.v0, R.v0, R.t3);
  a.sltiu(R.t3, R.v0, 37);
  a.bne(R.t3, R.zero, 'memr_ok');
  a.nop();
  a.addiu(R.v0, R.v0, -37);
  a.label('memr_ok');
  a.addiu(R.t1, R.zero, 1);
  a.sb(R.t1, 28, R.t5);            // jukeboxPoolMode = 1 (37-track menu random!)
  a.sb(R.v0, 29, R.t5);            // menuLastIdx = v0
  a.sh(R.t7, 30, R.t5);            // menuPickCount++

  // Map 0..36 -> { 0..9: THPS1 (active=3), 10..24: THPS2 COMPILED.XA (active=4), 25..36: THPS3 (active=2) }
  a.sltiu(R.t3, R.v0, 10);
  a.beq(R.t3, R.zero, 'memr_not_t1');
  a.addiu(R.t1, R.zero, 3);        // active = 3 (THPS1MUS.XA)
  a.sw(R.v0, 24, R.t5);            // sync thps1LastTrack
  a.j('memr_arm');
  a.move(R.t4, R.v0);              // trackIdx = 0..9

  a.label('memr_not_t1');
  a.sltiu(R.t3, R.v0, 25);
  a.beq(R.t3, R.zero, 'memr_t3');
  a.addiu(R.t1, R.zero, 4);        // active = 4 (THPS2 COMPILED.XA slots 16..30!)
  a.j('memr_arm');
  a.addiu(R.t4, R.v0, -10);        // trackIdx = 0..14

  a.label('memr_t3');
  a.addiu(R.t1, R.zero, 2);        // active = 2 (THPS3MUS.XA)
  a.addiu(R.t4, R.v0, -25);        // trackIdx = 0..11
  a.sw(R.t4, 8, R.t5);             // sync thps3LastTrack

  a.label('memr_arm');
  a.lw(R.t2, 52, R.s0);
  a.sw(R.t4, 8, R.s0);             // trackIdx
  a.sw(R.t4, 12, R.s0);            // lastTrack
  a.addiu(R.t2, R.t2, 1);
  a.sw(R.t2, 52, R.s0);
  a.sw(R.t1, 0, R.s0);             // active = 2, 3, or 4
  a.addiu(R.t1, R.zero, 1);
  a.sw(R.t1, 4, R.s0);             // state = 1 (kick!)
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_MusicLeaveQuad($a0 = restoreMenuMusic) [Installed @ 0x800ED810] ----
  //      - $a0 != 0 (staying in Frontend menus / returning to Cat 0 THPS2): switches to 37-track menu random!
  //      - $a0 == 0 (launching Gameplay or Full-Screen FMV): stops Quad-XA cleanly (CdlMute + CdlPause, active=0)!
  a.label('Thps3_MusicLeaveQuad');
  a.beq(R.a0, R.zero, 'mlq_stop');
  a.nop();
  a.j('Thps3_MusicEnterMenuRandom');
  a.nop();

  a.label('mlq_stop');
  a.la(R.t5, THPS3_ADDR.Thps3MusExtState);
  a.la(R.t0, THPS3_ADDR.Old_g_CrashMusState);
  a.sb(R.zero, 28, R.t5);          // jukeboxPoolMode = 0
  a.lw(R.t1, 0, R.t0);
  a.nop();
  a.beq(R.t1, R.zero, 'mlq_ret');
  a.nop();
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.zero, 0, R.t0);           // active = 0
  a.sw(R.zero, 4, R.t0);           // state = 0
  a.addiu(R.a0, R.zero, 11);       // CdlMute
  a.jal(SYM.CdControlF);
  a.move(R.a1, R.zero);
  a.addiu(R.a0, R.zero, 9);        // CdlPause
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControlB);
  a.move(R.a2, R.zero);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.addiu(R.sp, R.sp, 24);
  a.label('mlq_ret');
  a.jr(R.ra);
  a.move(R.v0, R.zero);

  // ---- Thps3_FrontEndJukeboxStart() [Hooks SLUS 0x800839C0 FrontEnd_StartMenuMusic] ----
  //      Permanently silences shell.vab SFX #157; starts 37-track random XA if idle, or updates live XA vol in Options!
  a.label('Thps3_FrontEndJukeboxStart');
  a.lw(R.a0, 23108, R.gp);         // g_MenuMusicVoiceMask (SFX #157)
  a.addiu(R.t1, R.zero, -1);
  a.sw(R.zero, 23456, R.gp);       // g_MenuMusicFadeCur = 0
  a.beq(R.a0, R.t1, 'fejs_chk_xa');
  a.sw(R.zero, 23460, R.gp);       // g_MenuMusicFadeTarget = 0
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.a0, 16, R.sp);
  a.sw(R.t1, 23108, R.gp);         // g_MenuMusicVoiceMask = -1
  a.move(R.a1, R.zero);
  a.jal(SYM.SFX_SetVoiceVol);
  a.move(R.a2, R.zero);
  a.lw(R.a0, 16, R.sp);
  a.nop();
  a.jal(SYM.SFX_StopVoiceMask);
  a.nop();
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.addiu(R.sp, R.sp, 24);
  a.label('fejs_chk_xa');
  a.la(R.t0, THPS3_ADDR.Old_g_CrashMusState);
  a.lw(R.t1, 0, R.t0);             // active
  a.nop();
  a.beq(R.t1, R.zero, 'Thps3_MusicEnterMenuRandom');
  a.nop();
  a.j(SYM.XA_UpdateVolume);        // already streaming (e.g. Options Music Volume slider!) -> smooth live vol update!
  a.nop();

  // ---- Thps3_HookRunMainMenu(a0, a1, a2, a3) [Hooks SLUS 0x800829B8 Overlay_Run("mainmenu")] ----
  //      Guarantees a non-repeating random {THPS1 + THPS2 + THPS3} song on EVERY visit to the Main Menu Wheel!
  a.label('Thps3_HookRunMainMenu');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.sw(R.s3, 12, R.sp);
  a.move(R.s0, R.a0);
  a.move(R.s1, R.a1);
  a.move(R.s2, R.a2);
  a.jal('Thps3_MusicEnterMenuRandom');
  a.move(R.s3, R.a3);
  a.move(R.a0, R.s0);
  a.move(R.a1, R.s1);
  a.move(R.a2, R.s2);
  a.jal(SYM.Overlay_Run);
  a.move(R.a3, R.s3);
  a.jal(THPS3_ADDR.Old_Entry_BurstFree); // Evict stale menu g_BurstBuf so Create-A-Skater/Editor always get full 865 KB contiguous Heap[1]!
  a.move(R.s0, R.v0);
  a.move(R.v0, R.s0);
  a.lw(R.ra, 28, R.sp);
  a.lw(R.s3, 12, R.sp);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_Voice23KeyOnDuck(a0=1, a1=0x00800000) [0-byte ASYNC_VOICE wrapper] ----
  a.label('Thps3_Voice23KeyOnDuck');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal(SYM.SpuSetKey);
  a.nop();
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, 0x27DC, R.t0);
  a.nop();
  a.ori(R.t1, R.t1, 4);            // bit 2 = PlaySelMenuVoice active (-12 dB XA ducking!)
  a.jal(SYM.XA_UpdateVolume);
  a.sw(R.t1, 0x27DC, R.t0);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Thps3_LevelSelDrawHeader() [Hooks levelsel.bin +0x0CAC inside CLevelSel::Draw, $s2 = CLevelSel* this] ----
  //      Renders centered top game header via s2font1.fnt (this + 900) at (x=256, y=14, z=0):
  //        Cat 1 -> "Tony Hawk's Pro Skater"
  //        Cat 0 -> "Tony Hawk's Pro Skater 2"
  //        Cat 3 -> "Tony Hawk's Pro Skater 3"
  //        Cat 2 -> "Especial: Crash Warped"
  a.label('Thps3_LevelSelDrawHeader');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.jal(SYM.LevelSel_DrawSub);     // displaced call: 0x8008807C(this, a1, 0)
  a.move(R.s0, R.s2);              // preserve CLevelSel* this in s0!

  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelCatState);
  a.lw(R.t1, 0, R.t0);             // category (0..3)
  a.addiu(R.s0, R.s0, 900);        // s0 = &this->font1 (s2font1.fnt, H=11)
  a.andi(R.t1, R.t1, 3);
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t1, R.zero, 'lsdh_c0');
  a.nop();
  a.beq(R.t1, R.t2, 'lsdh_c1');
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.t1, R.t2, 'lsdh_c2');
  a.nop();
  a.la(R.a3, 'Str_HdrThps3');      // Cat 3: "Tony Hawk's Pro Skater 3"
  a.j('lsdh_draw');
  a.nop();
  a.label('lsdh_c0');
  a.la(R.a3, 'Str_HdrThps2');      // Cat 0: "Tony Hawk's Pro Skater 2"
  a.j('lsdh_draw');
  a.nop();
  a.label('lsdh_c1');
  a.la(R.a3, 'Str_HdrThps1');      // Cat 1: "Tony Hawk's Pro Skater"
  a.j('lsdh_draw');
  a.nop();
  a.label('lsdh_c2');
  a.la(R.a3, 'Str_HdrCrash');      // Cat 2: "Especial: Crash Warped"

  a.label('lsdh_draw');
  a.lw(R.t2, 4, R.s0);             // save old font->hAlign
  a.addiu(R.t3, R.zero, 1);        // 1 = HORIZONTAL CENTER ALIGNMENT!
  a.sw(R.t2, 20, R.sp);
  a.sw(R.t3, 4, R.s0);
  a.sw(R.zero, 16, R.sp);          // 5th arg z = 0 (foreground OT slot in front of s2bgd3.bmp!)
  a.move(R.a0, R.s0);              // font = s2 + 900
  a.addiu(R.a1, R.zero, 256);      // x = 256 (exact horizontal center of 512px screen)
  a.jal(SYM.CFont_DrawString);
  a.addiu(R.a2, R.zero, 14);       // y = 14 (clean top header band above y=35 UI panels)
  a.lw(R.t2, 20, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.sw(R.t2, 4, R.s0);             // restore font->hAlign
  a.lw(R.s0, 24, R.sp);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // --------------------------------------------------------------------------
  // 7. Thps3_MusicTickDual() — 60 Hz Unified Hardware Quad-XA Ticker!
  //    Handles ALL 4 CD-XA sources seamlessly:
  //      - active == 1 : \CRASHMUS.XA;1  (28 Crash 3 tracks, 18.9 kHz Stereo)
  //      - active == 2 : \THPS3MUS.XA;1  (12 THPS3 tracks,   18.9 kHz Stereo)
  //      - active == 3 : \THPS1MUS.XA;1  (10 THPS1 tracks,   18.9 kHz Stereo)
  //      - active == 4 : \COMPILED.XA;1  (15 THPS2 tracks,   37.8 kHz Stereo)
  //    Plus automatic Voice 23 SPU_ENDX unducking in PlaySel!
  // --------------------------------------------------------------------------
  a.label('Thps3_MusicTickDual');
  // Auto-restore 100% XA volume as soon as PlaySel Voice 23 finishes speaking (SPU_ENDX bit 7 @ 0xBF801D9E)!
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, 0x27DC, R.t0);        // g_InPlaySel
  a.lw(R.t2, 0x33E0, R.t0);        // g_VoiceAsyncState
  a.andi(R.t3, R.t1, 4);           // bit 2 = PlaySelMenuVoice active?
  a.beq(R.t3, R.zero, 'mtd_chk_xa');
  a.lui(R.t4, 0xBF80);
  a.bne(R.t2, R.zero, 'mtd_chk_xa');
  a.lhu(R.t4, 0x1D9E, R.t4);       // SPU_ENDX voices 16..23 (bit 7 = 0x0080 = Voice 23!)
  a.nop();
  a.andi(R.t4, R.t4, 0x0080);
  a.beq(R.t4, R.zero, 'mtd_chk_xa');
  a.andi(R.t1, R.t1, 0xFFFB);      // clear bit 2!
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal(SYM.XA_UpdateVolume);
  a.sw(R.t1, 0x27DC, R.t0);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.addiu(R.sp, R.sp, 24);

  a.label('mtd_chk_xa');
  a.la(R.t0, THPS3_ADDR.Old_g_CrashMusState);
  a.lw(R.t1, 0, R.t0);             // active (0, 1=Crash3, 2=THPS3, 3=THPS1, 4=THPS2 COMPILED.XA)
  a.lw(R.t2, 18928, R.gp);         // g_CdState
  a.bne(R.t1, R.zero, 'mtd_act');
  a.lw(R.t3, 18936, R.gp);         // g_FileOpen
  a.jr(R.ra);
  a.move(R.v0, R.zero);

  a.label('mtd_act');
  a.lw(R.t4, 21852, R.gp);         // g_MovieActive
  a.lui(R.t5, 0x800E);
  a.lw(R.t5, 0x33E0, R.t5);        // g_VoiceAsyncState (2 = AsyncVoice CdRead active!)
  a.lui(R.t6, 0x800F);
  a.lw(R.t6, -10304, R.t6);        // FastMenuState.state (0x800ED7C0: 2 = MenuPreload CdRead active!)
  a.or(R.t2, R.t2, R.t3);          // g_CdState | g_FileOpen
  a.or(R.t2, R.t2, R.t4);          // | g_MovieActive
  a.addiu(R.t7, R.zero, 2);
  a.beq(R.t5, R.t7, 'mtd_busy_ret');// AsyncVoice CdRead in flight -> hold XA!
  a.addiu(R.v0, R.zero, 1);
  a.beq(R.t6, R.t7, 'mtd_busy_ret');// MenuPreload CdRead in flight -> hold XA!
  a.nop();
  a.beq(R.t2, R.zero, 'mtd_go');
  a.nop();
  a.label('mtd_busy_ret');
  a.jr(R.ra);
  a.nop();

  a.label('mtd_go');
  a.addiu(R.sp, R.sp, -56);
  a.sw(R.ra, 48, R.sp);
  a.sw(R.s0, 44, R.sp);
  a.sw(R.s1, 40, R.sp);
  a.sw(R.s2, 36, R.sp);
  a.move(R.s0, R.t0);              // s0 = &g_CrashMusState
  a.move(R.s2, R.t1);              // s2 = active mode (1..4)
  a.lw(R.s1, 4, R.s0);             // s1 = state (1=start, 2=streaming, 3=resume)
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.s1, R.t2, 'mtd_poll');
  a.nop();
  a.beq(R.s1, R.zero, 'mtd_ret1');
  a.nop();

  // Dispatch by active mode: 1=CRASHMUS, 2=THPS3MUS, 3=THPS1MUS, 4=COMPILED.XA!
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.s2, R.t2, 'mtd_t3_setup');
  a.addiu(R.t2, R.zero, 3);
  a.beq(R.s2, R.t2, 'mtd_t1_setup');
  a.addiu(R.t2, R.zero, 4);
  a.beq(R.s2, R.t2, 'mtd_t2_setup');
  a.nop();

  // --- Mode 1: CRASHMUS.XA (28 tracks, 11-bit pack [ch:4@22 | end:11@11 | start:11@0]) ---
  a.lw(R.t3, 16, R.s0);            // crashBaseLba
  a.nop();
  a.bne(R.t3, R.zero, 'mtd_cr_lba');
  a.nop();
  a.la(R.a1, THPS3_ADDR.Old_CrashMusPathStr);
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 'mtd_ret1');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 16, R.s0);
  a.move(R.t3, R.v0);
  a.label('mtd_cr_lba');
  a.lw(R.t4, 8, R.s0);             // trackIdx 0..27
  a.la(R.t5, THPS3_ADDR.Old_g_CrashMusTable);
  a.sll(R.t4, R.t4, 2);
  a.addu(R.t5, R.t5, R.t4);
  a.lw(R.t4, 0, R.t5);
  a.nop();
  a.andi(R.t6, R.t4, 0x7FF);
  a.sll(R.t6, R.t6, 4);
  a.srl(R.t7, R.t4, 11);
  a.andi(R.t7, R.t7, 0x7FF);
  a.sll(R.t7, R.t7, 4);
  a.j('mtd_have_span');
  a.srl(R.t8, R.t4, 22);           // ch (0..15)

  // --- Mode 2: THPS3MUS.XA (12 tracks, 12-bit pack [ch:4@24 | end:12@12 | start:12@0]) ---
  a.label('mtd_t3_setup');
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t3, 4, R.t9);             // thps3MusBaseLba
  a.nop();
  a.bne(R.t3, R.zero, 'mtd_t3_lba');
  a.nop();
  a.la(R.a1, strAddrs.thps3MusPath);
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 'mtd_ret1');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.sw(R.v0, 4, R.t9);
  a.move(R.t3, R.v0);
  a.label('mtd_t3_lba');
  a.lw(R.t4, 8, R.s0);             // trackIdx 0..11
  a.la(R.t5, THPS3_ADDR.Thps3MusTable);
  a.j('mtd_unpack12');
  a.sll(R.t4, R.t4, 2);

  // --- Mode 3: THPS1MUS.XA (10 tracks, 12-bit pack [ch:4@24 | end:12@12 | start:12@0]) ---
  a.label('mtd_t1_setup');
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t3, 20, R.t9);            // thps1MusBaseLba
  a.nop();
  a.bne(R.t3, R.zero, 'mtd_t1_lba');
  a.nop();
  a.la(R.a1, 'Str_Thps1MusPath');
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 'mtd_ret1');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.la(R.t9, THPS3_ADDR.Thps3MusExtState);
  a.sw(R.v0, 20, R.t9);
  a.move(R.t3, R.v0);
  a.label('mtd_t1_lba');
  a.lw(R.t4, 8, R.s0);             // trackIdx 0..9
  a.la(R.t5, 'Thps1MusTable');
  a.sll(R.t4, R.t4, 2);

  a.label('mtd_unpack12');
  a.addu(R.t5, R.t5, R.t4);
  a.lw(R.t4, 0, R.t5);
  a.nop();
  a.andi(R.t6, R.t4, 0xFFF);
  a.sll(R.t6, R.t6, 4);            // startOff
  a.srl(R.t7, R.t4, 12);
  a.andi(R.t7, R.t7, 0xFFF);
  a.sll(R.t7, R.t7, 4);            // endOff
  a.j('mtd_have_span');
  a.srl(R.t8, R.t4, 24);           // ch (0..15)

  // --- Mode 4: THPS2 COMPILED.XA (15 licensed songs = slots 16..30, exact XA_PlayTrack @ 0x80038AC0 math!) ---
  a.label('mtd_t2_setup');
  a.lw(R.t3, 14696, R.gp);         // g_CompiledXaBaseLba
  a.lw(R.t4, 8, R.s0);             // trackIdx 0..14
  a.beq(R.t3, R.zero, 'mtd_ret1');
  a.addiu(R.t4, R.t4, 16);         // slot = 16..30 (Group 2: 16..23, Group 3: 24..30)
  a.srl(R.t5, R.t4, 3);            // group = 2 or 3
  a.andi(R.t8, R.t4, 7);           // ch = 0..7
  a.sll(R.t5, R.t5, 2);
  a.addu(R.t5, R.gp, R.t5);
  a.lw(R.t6, 14680, R.t5);         // g_XaGroupStart[group] (4502 or 8904)
  a.la(R.t7, SYM.g_XATrackLengths);// 0x800BA4F4 (fills lw t6 delay!)
  a.sll(R.t4, R.t4, 2);
  a.addu(R.t7, R.t7, R.t4);
  a.lw(R.t7, 0, R.t7);             // len (2635..4402)
  a.sll(R.t6, R.t6, 3);            // startOff = groupStart * 8 (fills lw t7 delay!)
  a.sll(R.t7, R.t7, 3);            // len * 8
  a.addu(R.t7, R.t6, R.t7);
  a.addiu(R.t7, R.t7, -131);       // endOff = startOff + len*8 - 131 (exact 0x80038B1C!)

  a.label('mtd_have_span');
  a.addu(R.t6, R.t3, R.t6);        // curStartLba
  a.addu(R.t7, R.t3, R.t7);        // curEndLba
  a.sw(R.t6, 20, R.s0);
  a.sw(R.t7, 24, R.s0);
  a.sw(R.t8, 28, R.s0);

  a.addiu(R.t2, R.zero, 3);
  a.bne(R.s1, R.t2, 'mtd_from_start');
  a.move(R.s1, R.t6);
  a.lw(R.t9, 60, R.s0);            // lastPollLba
  a.addiu(R.t2, R.t7, -64);
  a.sltu(R.t4, R.t9, R.t6);
  a.bne(R.t4, R.zero, 'mtd_kick');
  a.sltu(R.t4, R.t9, R.t2);
  a.beq(R.t4, R.zero, 'mtd_kick');
  a.nop();
  a.j('mtd_kick');
  a.move(R.s1, R.t9);

  a.label('mtd_from_start');
  a.sw(R.zero, 60, R.s0);

  a.label('mtd_kick');
  a.addiu(R.a0, R.zero, 9);        // CdlPause (sync)
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControlB);
  a.move(R.a2, R.zero);
  a.jal(SYM.XA_SetMode);
  a.nop();
  a.lw(R.t8, 28, R.s0);            // ch
  a.addiu(R.t2, R.zero, 1);
  a.sb(R.t2, 16, R.sp);            // File = 1
  a.sb(R.t8, 17, R.sp);            // Ch = 0..15
  a.addiu(R.a0, R.zero, 13);       // CdlSetfilter
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 24);
  a.move(R.a0, R.s1);              // start LBA
  a.jal(SYM.CdIntToPos);
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);        // CdlSetloc
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.move(R.a2, R.zero);
  a.addiu(R.a0, R.zero, 27);       // CdlReadS
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 24);
  a.beq(R.v0, R.zero, 'mtd_ret1');
  a.addiu(R.a0, R.zero, 12);       // CdlDemute
  a.jal(SYM.CdControlF);
  a.move(R.a1, R.zero);
  a.addiu(R.t2, R.zero, 255);
  a.sw(R.t2, 14736, R.gp);
  a.sw(R.zero, 14740, R.gp);
  a.jal(SYM.XA_UpdateVolume);
  a.nop();
  a.addiu(R.t2, R.zero, 2);
  a.sw(R.t2, 4, R.s0);             // state = 2 (streaming)
  a.addiu(R.t2, R.zero, 45);
  a.j('mtd_ret1');
  a.sw(R.t2, 32, R.s0);            // pollCooldown = 45 frames

  a.label('mtd_poll');
  a.lw(R.t2, 32, R.s0);
  a.nop();
  a.addiu(R.t2, R.t2, -1);
  a.bgtz(R.t2, 'mtd_ret1');
  a.sw(R.t2, 32, R.s0);
  a.addiu(R.t2, R.zero, 15);
  a.sw(R.t2, 32, R.s0);
  a.addiu(R.a0, R.zero, 17);       // CdlGetlocP
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 16);
  a.beq(R.v0, R.zero, 'mtd_ret1');
  a.addiu(R.a0, R.sp, 21);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.lw(R.t3, 20, R.s0);            // curStartLba
  a.lw(R.t1, 24, R.s0);            // curEndLba
  a.sw(R.v0, 60, R.s0);            // lastPollLba
  // Watchdog: if drive drifted before curStartLba, re-kick!
  a.sltu(R.t2, R.v0, R.t3);
  a.beq(R.t2, R.zero, 'mtd_chk_end');
  a.addiu(R.t2, R.zero, 1);
  a.j('mtd_ret1');
  a.sw(R.t2, 4, R.s0);

  a.label('mtd_chk_end');
  a.sltu(R.t2, R.v0, R.t1);
  a.bne(R.t2, R.zero, 'mtd_ret1');
  a.addiu(R.t3, R.t1, 4096);
  a.sltu(R.t2, R.v0, R.t3);
  a.beq(R.t2, R.zero, 'mtd_ret1');
  a.nop();

  // Natural track end! Check jukeboxPoolMode first (1 = 37-track menu random!):
  a.la(R.t6, THPS3_ADDR.Thps3MusExtState);
  a.lbu(R.t2, 28, R.t6);
  a.lw(R.t5, 56, R.s0);            // loopAdvanceCount
  a.beq(R.t2, R.zero, 'mtd_adv_tier');
  a.addiu(R.t5, R.t5, 1);
  a.sw(R.t5, 56, R.s0);
  a.sw(R.zero, 4, R.s0);           // clear state=2 so Thps3_MusicEnterMenuRandom picks fresh!
  a.jal('Thps3_MusicEnterMenuRandom');
  a.nop();
  a.j('mtd_ret1');
  a.nop();

  a.label('mtd_adv_tier');
  a.addiu(R.t2, R.zero, 3);
  a.beq(R.s2, R.t2, 'mtd_adv_t1');
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.s2, R.t2, 'mtd_adv_t3');
  a.nop();
  // Crash 3 wrap 0..27
  a.lw(R.t4, 8, R.s0);
  a.addiu(R.t6, R.zero, 28);
  a.addiu(R.t4, R.t4, 1);
  a.bne(R.t4, R.t6, 'mtd_adv_st');
  a.nop();
  a.j('mtd_adv_st');
  a.move(R.t4, R.zero);

  a.label('mtd_adv_t1');
  a.jal('Helper_PickRandomThps1Track');
  a.nop();
  a.move(R.t4, R.v0);
  a.lw(R.t5, 56, R.s0);
  a.nop();
  a.j('mtd_adv_st');
  a.addiu(R.t5, R.t5, 1);

  // THPS3 natural track end: pick another RANDOM THPS3 track != last!
  a.label('mtd_adv_t3');
  a.jal('Helper_PickRandomThps3Track');
  a.nop();
  a.move(R.t4, R.v0);
  a.lw(R.t5, 56, R.s0);
  a.nop();
  a.addiu(R.t5, R.t5, 1);

  a.label('mtd_adv_st');
  a.sw(R.t4, 8, R.s0);
  a.sw(R.t4, 12, R.s0);
  a.sw(R.t5, 56, R.s0);
  a.addiu(R.t2, R.zero, 1);
  a.sw(R.t2, 4, R.s0);             // state = 1 -> kick next track!

  a.label('mtd_ret1');
  a.lw(R.s2, 36, R.sp);
  a.lw(R.s1, 40, R.sp);
  a.lw(R.s0, 44, R.sp);
  a.lw(R.ra, 48, R.sp);
  a.addiu(R.v0, R.zero, 1);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 56);

  // Embedded 10-entry THPS1 Music Table (40 B: [ch:4@24 | endAudioSec:12@12 | startAudioSec:12@0])
  // + Embedded Quad-XA Path & 4 Dynamic LevelSel Header Strings (108 B inside generous THPS3_CODE slack!)
  a.align(4);
  a.label('Thps1MusTable');
  for (let i = 0; i < 10; i++) {
    a.word(thps1MusManifest.tracks[i].packedU32 >>> 0);
  }
  a.label('Str_Thps1MusPath'); a.bytes(Buffer.from('\\THPS1MUS.XA;1\0', 'latin1'));
  a.label('Str_HdrThps1');     a.bytes(Buffer.from("Tony Hawk's Pro Skater\0", 'latin1'));
  a.label('Str_HdrThps2');     a.bytes(Buffer.from("Tony Hawk's Pro Skater 2\0", 'latin1'));
  a.label('Str_HdrThps3');     a.bytes(Buffer.from("Tony Hawk's Pro Skater 3\0", 'latin1'));
  a.label('Str_HdrCrash');     a.bytes(Buffer.from('Especial: Crash Warped\0', 'latin1'));
  a.align(4);

  // --------------------------------------------------------------------------
  // 8. Thps3_EnsureLevelBmps39($a0 = levelId 0..38)
  //    Supports ALL 39 levels across CD.WAD (0x0000), THPS1.WAD (0x8000), & THPS3.WAD (0xC000)!
  //    Note: levelId % 13 for 0..38 needs at most TWO `-13` subtractions (3*13 - 1 = 38!).
  // --------------------------------------------------------------------------
  a.label('Thps3_EnsureLevelBmps39');
  a.sltiu(R.t0, R.a0, 39);
  a.beq(R.t0, R.zero, 'elb39_fast_ret');
  a.move(R.t2, R.a0);
  a.sltiu(R.t3, R.t2, 13);
  a.bne(R.t3, R.zero, 'elb39_s1');
  a.nop();
  a.addiu(R.t2, R.t2, -13);
  a.sltiu(R.t3, R.t2, 13);
  a.bne(R.t3, R.zero, 'elb39_s1');
  a.nop();
  a.addiu(R.t2, R.t2, -13);
  a.label('elb39_s1');
  a.la(R.t3, THPS3_ADDR.Old_g_LevelSelSlotOwner);
  a.addu(R.t3, R.t3, R.t2);
  a.lbu(R.t4, 0, R.t3);
  a.la(R.t1, THPS3_ADDR.Old_g_LevelSelState);
  a.beq(R.t4, R.a0, 'elb39_fast_ret');
  a.nop();
  a.lw(R.t4, 0, R.t1);             // g_SavedRendSprites
  a.lw(R.t5, 4, R.t1);             // g_SavedMapSprites
  a.nop();
  a.beq(R.t4, R.zero, 'elb39_fast_ret');
  a.nop();
  a.bne(R.t5, R.zero, 'elb39_slow');
  a.nop();
  a.label('elb39_fast_ret');
  a.jr(R.ra);
  a.nop();

  a.label('elb39_slow');
  a.addiu(R.sp, R.sp, -48);
  a.sw(R.ra, 40, R.sp);
  a.sw(R.s4, 36, R.sp);
  a.sw(R.s3, 32, R.sp);
  a.sw(R.s2, 28, R.sp);
  a.sw(R.s1, 24, R.sp);
  a.sw(R.s0, 20, R.sp);
  a.move(R.s0, R.a0);              // s0 = levelId (0..38)
  a.move(R.s1, R.t1);              // s1 = &g_LevelSelState

  a.jal(SYM.Movie_Stop);
  a.nop();
  a.jal(SYM.CDWAD_WaitIdle);
  a.nop();
  a.jal(THPS3_ADDR.Old_Entry_BurstFree);
  a.nop();
  a.li(R.a0, 12288);
  a.addiu(R.a1, R.zero, 1);
  a.addiu(R.a2, R.zero, 1);
  a.jal(SYM.Mem_Alloc);
  a.move(R.a3, R.zero);
  a.beq(R.v0, R.zero, 'elb39_epil');
  a.move(R.s2, R.v0);

  a.jal(THPS3_ADDR.Old_Entry_CrashMusOnCdBusy);
  a.nop();
  a.lw(R.t0, 14704, R.gp);
  a.lw(R.t1, 14712, R.gp);
  a.nop();
  a.beq(R.t0, R.zero, 'elb39_read');
  a.nop();
  a.bne(R.t1, R.zero, 'elb39_read');
  a.nop();
  a.la(R.t2, THPS3_ADDR.Old_g_TurboState);
  a.addiu(R.t3, R.zero, 1);
  a.sw(R.t3, 20, R.t2);
  a.jal(SYM.XA_Pause);
  a.addiu(R.a0, R.zero, 1);

  a.label('elb39_read');
  a.la(R.s3, THPS3_ADDR.LevelBmpSecTable39);
  a.sll(R.t0, R.s0, 2);
  a.addu(R.s3, R.s3, R.t0);
  a.move(R.s4, R.zero);            // phase 0 = rend (5s), phase 1 = levl (6s)

  a.label('elb39_ph');
  a.sll(R.t2, R.s4, 1);
  a.addu(R.t2, R.s3, R.t2);
  a.lhu(R.t1, 0, R.t2);            // bit15..14: 00=CD.WAD, 10=THPS1.WAD, 11=THPS3.WAD!
  a.lw(R.t0, 24440, R.gp);         // default CD.WAD LBA (455)
  a.andi(R.t3, R.t1, 0x8000);
  a.beq(R.t3, R.zero, 'elb39_lba_ok');
  a.andi(R.t3, R.t1, 0x4000);      // delay slot: bit 14 = THPS3.WAD!
  a.bne(R.t3, R.zero, 'elb39_t3wad');
  a.andi(R.t1, R.t1, 0x3FFF);      // strip bits 14..15!
  // Bit15=1, Bit14=0 -> THPS1.WAD
  a.lui(R.t3, 0x800E);
  a.lw(R.t0, 0x27C4, R.t3);        // g_VoicesBaseLba
  a.la(R.t2, THPS3_ADDR.Old_g_Thps1Inited);
  a.lw(R.t2, 0, R.t2);             // g_VoicesTotalSectors
  a.nop();
  a.j('elb39_lba_ok');
  a.addu(R.t0, R.t0, R.t2);

  // Bit15=1, Bit14=1 -> THPS3.WAD!
  a.label('elb39_t3wad');
  a.la(R.t2, THPS3_ADDR.Thps3MusExtState);
  a.lw(R.t0, 0, R.t2);             // thps3BaseLba (cached at boot!)
  a.nop();

  a.label('elb39_lba_ok');
  a.addu(R.a0, R.t0, R.t1);
  a.jal(SYM.CdIntToPos);
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.move(R.a2, R.zero);
  a.addiu(R.a0, R.s4, 5);          // 5s rend or 6s levl
  a.move(R.a1, R.s2);
  a.jal(SYM.CdRead);
  a.addiu(R.a2, R.zero, 0x80);
  a.label('elb39_wt');
  a.addiu(R.a0, R.zero, 1);
  a.jal(SYM.CdReadSync);
  a.move(R.a1, R.zero);
  a.bgtz(R.v0, 'elb39_wt');
  a.nop();

  a.sll(R.t0, R.s4, 2);
  a.addu(R.t0, R.s1, R.t0);
  a.lw(R.t0, 0, R.t0);             // sprArr
  a.sll(R.t1, R.s0, 2);
  a.addu(R.t0, R.t0, R.t1);
  a.lw(R.a0, 0, R.t0);
  a.nop();
  a.beq(R.a0, R.zero, 'elb39_next');
  a.nop();
  a.lw(R.v1, 0, R.a0);
  a.sw(R.a0, 44, R.sp);
  a.lw(R.v0, 16, R.v1);            // CSprite::LoadBmp
  a.nop();
  a.jalr(R.ra, R.v0);
  a.move(R.a1, R.s2);

  a.beq(R.s4, R.zero, 'elb39_next');
  a.lw(R.t8, 8, R.s1);
  a.addiu(R.t0, R.zero, 10);
  a.bltz(R.t8, 'elb39_next');
  a.nop();
  a.bne(R.s0, R.t0, 'elb39_chk_op');
  a.addiu(R.t0, R.zero, 1);
  a.bne(R.t8, R.t0, 'elb39_next');
  a.nop();
  a.j('elb39_lock');
  a.nop();
  a.label('elb39_chk_op');
  a.move(R.a0, R.s0);
  a.jal(THPS3_ADDR.Old_Entry_CareerIsOpenMode);
  a.move(R.a1, R.t8);
  a.bne(R.v0, R.zero, 'elb39_next');
  a.nop();
  a.label('elb39_lock');
  a.lw(R.a0, 44, R.sp);
  a.nop();
  a.jal(SYM.CSprite_SetLockedTint);
  a.nop();

  a.label('elb39_next');
  a.beq(R.s4, R.zero, 'elb39_ph');
  a.addiu(R.s4, R.s4, 1);

  // Update g_LevelSelSlotOwner[s0 % 13] = s0
  a.move(R.t0, R.s0);
  a.sltiu(R.t1, R.t0, 13);
  a.bne(R.t1, R.zero, 'elb39_ow');
  a.nop();
  a.addiu(R.t0, R.t0, -13);
  a.sltiu(R.t1, R.t0, 13);
  a.bne(R.t1, R.zero, 'elb39_ow');
  a.nop();
  a.addiu(R.t0, R.t0, -13);
  a.label('elb39_ow');
  a.la(R.t1, THPS3_ADDR.Old_g_LevelSelSlotOwner);
  a.addu(R.t1, R.t1, R.t0);
  a.sb(R.s0, 0, R.t1);

  a.jal(SYM.Mem_Free);
  a.move(R.a0, R.s2);

  a.label('elb39_epil');
  a.lw(R.s0, 20, R.sp);
  a.lw(R.s1, 24, R.sp);
  a.lw(R.s2, 28, R.sp);
  a.lw(R.s3, 32, R.sp);
  a.lw(R.s4, 36, R.sp);
  a.lw(R.ra, 40, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 48);

  // --------------------------------------------------------------------------
  // 9. Thps3_SpecialCareerPtr39(SCareerSkater* $a0, int levelId $a1) -> $v0
  //    Leaf resolver:
  //      - 20..29 -> &SpecialCareer[lv-20][skaterIdx]  (0x800E6000)
  //      - 30..38 -> &Thps3Career[lv-30][skaterIdx]    (0x800E715C)
  //    Clobbers ONLY $v0, $t8, $t9!
  // --------------------------------------------------------------------------
  a.label('Thps3_SpecialCareerPtr39');
  a.la(R.t8, 0x800B85C4);          // Crash B. Slot 20
  a.beq(R.a0, R.t8, 'scp39_sk_ok');
  a.addiu(R.v0, R.zero, 20);
  a.la(R.t8, 0x800BA78C);
  a.subu(R.v0, R.a0, R.t8);
  a.addiu(R.t9, R.zero, 228);
  a.divu(R.v0, R.t9);
  a.mflo(R.v0);
  a.sltiu(R.t8, R.v0, 20);
  a.bne(R.t8, R.zero, 'scp39_sk_ok');
  a.nop();
  a.move(R.v0, R.zero);
  a.label('scp39_sk_ok');
  a.sll(R.t8, R.v0, 3);
  a.sll(R.t9, R.v0, 2);
  a.addu(R.v0, R.t8, R.t9);        // skaterIdx * 12

  a.sltiu(R.t8, R.a1, 30);
  a.bne(R.t8, R.zero, 'scp39_spec');
  a.nop();
  // THPS3 levels (30..38)
  a.la(R.t8, THPS3_ADDR.Thps3Career);
  a.addu(R.v0, R.v0, R.t8);
  a.addiu(R.t9, R.a1, -30);
  a.sltiu(R.t8, R.t9, 9);
  a.beq(R.t8, R.zero, 'scp39_ret');
  a.sll(R.t8, R.t9, 8);
  a.sll(R.t9, R.t9, 2);
  a.subu(R.t8, R.t8, R.t9);        // (lv - 30) * 252
  a.jr(R.ra);
  a.addu(R.v0, R.v0, R.t8);

  a.label('scp39_spec');
  a.la(R.t8, THPS3_ADDR.Old_SpecialCareer);
  a.addu(R.v0, R.v0, R.t8);
  a.addiu(R.t9, R.a1, -20);
  a.sltiu(R.t8, R.t9, 10);
  a.beq(R.t8, R.zero, 'scp39_ret');
  a.sll(R.t8, R.t9, 8);
  a.sll(R.t9, R.t9, 2);
  a.subu(R.t8, R.t8, R.t9);        // (lv - 20) * 252
  a.addu(R.v0, R.v0, R.t8);
  a.label('scp39_ret');
  a.jr(R.ra);
  a.nop();

  // --------------------------------------------------------------------------
  // 10. Thps3_CareerResetAux39 — atomically zeroes Thps3Career[9][21] (2,268 B),
  //     CampaignState (g_CampaignVidUnlocks, g_PlaySelMedalTab, g_ActiveCreditsGame,
  //     g_GameCash), g_BailsThps2Flag (0x800D55EC), Crash Slot 20 Career+ExtCareer,
  //     then chains to orig CareerResetAux (ExtCareer + SpecialCareer)!
  // --------------------------------------------------------------------------
  a.label('Thps3_CareerResetAux39');
  a.la(R.t8, THPS3_ADDR.Thps3Career);
  a.addiu(R.t9, R.t8, 2268);
  a.label('cra39_lp');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cra39_lp');
  a.nop();

  a.la(R.t8, THPS3_ADDR.CampaignStateBase);
  a.la(R.t9, THPS3_ADDR.CampaignStateEnd);
  a.label('cra39_cs');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cra39_cs');
  a.nop();

  // Clear g_BailsThps2Flag @ 0x800D55EC
  a.lui(R.t8, 0x800D);
  a.sw(R.zero, 0x55EC, R.t8);

  // Clear Crash B. Slot 20 g_CrashCareerData (228 B @ 0x800B85C4) + g_CrashExtCareer (100 B @ 0x800B86D8)
  a.la(R.t8, 0x800B85C4);
  a.addiu(R.t9, R.t8, 228);
  a.label('cra39_cr1');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cra39_cr1');
  a.nop();
  a.la(R.t8, 0x800B86D8);
  a.addiu(R.t9, R.t8, 100);
  a.label('cra39_cr2');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cra39_cr2');
  a.nop();

  a.j(origTargets.careerResetAux);
  a.nop();

  // --------------------------------------------------------------------------
  // 11. Thps3_SetGapList39 ($s1 = levelId 0..38) -> $v0 = active GapList ptr
  //     Also stops any active menu Quad-XA cleanly before Game_StartLevel loads the level!
  // --------------------------------------------------------------------------
  a.label('Thps3_SetGapList39');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.jal('Thps3_MusicLeaveQuad');
  a.move(R.a0, R.zero);
  a.lw(R.ra, 20, R.sp);
  a.addiu(R.sp, R.sp, 24);
  a.sltiu(R.t8, R.s1, 11);
  a.bne(R.t8, R.zero, 'sgl39_t2');
  a.sltiu(R.t8, R.s1, 30);
  a.bne(R.t8, R.zero, 'sgl39_t1');
  a.nop();
  a.la(R.v0, THPS3_ADDR.Thps3GapList); // ALL 237 authentic THPS3 Gaps!
  a.jr(R.ra);
  a.nop();
  a.label('sgl39_t1');
  a.la(R.v0, THPS3_ADDR.Old_Thps1GapList);
  a.jr(R.ra);
  a.nop();
  a.label('sgl39_t2');
  a.lui(R.v0, 0x800C);
  a.jr(R.ra);
  a.addiu(R.v0, R.v0, -15060);     // 0x800BC52C (THPS2 vanilla GapList)

  // --------------------------------------------------------------------------
  // 12. Thps3_UpdatePrompt4 ($a0 = CButtonPrompt*, $a1 = 0 auto | 1..5 mode)
  //     Mode 1=THPS2 (Cat 0), 2=THPS1 (Cat 1), 3=ESPECIAIS (Cat 2), 4=CAP, 5=THPS3 (Cat 3)!
  // --------------------------------------------------------------------------
  a.label('Thps3_UpdatePrompt4');
  a.beq(R.a0, R.zero, 'up4_fast');
  a.nop();
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.move(R.s0, R.a0);
  a.la(R.s2, THPS3_ADDR.Old_g_LevelSelCatState);
  a.bne(R.a1, R.zero, 'up4_have_m');
  a.move(R.s1, R.a1);
  a.lw(R.t0, 0, R.s2);             // category: 0=THPS2, 1=THPS1, 2=ESPECIAIS, 3=THPS3
  a.addiu(R.t1, R.zero, 3);
  a.beq(R.t0, R.t1, 'up4_have_m');
  a.addiu(R.s1, R.zero, 5);        // Cat 3 -> Mode 5 (THPS3!)
  a.addiu(R.s1, R.t0, 1);          // Cat 0/1/2 -> Mode 1/2/3!

  a.label('up4_have_m');
  a.addiu(R.t0, R.s1, -1);
  a.sll(R.t0, R.t0, 3);
  a.la(R.t1, THPS3_ADDR.LevelSelPromptCfg4);
  a.addu(R.t1, R.t1, R.t0);
  a.lhu(R.t2, 0, R.t1);            // x
  a.lhu(R.t3, 2, R.t1);            // y
  a.lw(R.a1, 4, R.t1);             // strPtr
  a.lw(R.t4, 16, R.s2);            // promptState
  a.sw(R.t2, 4, R.s0);
  a.beq(R.t4, R.s1, 'up4_lay');
  a.sw(R.t3, 8, R.s0);
  a.sw(R.s1, 16, R.s2);
  a.jal(SYM.CButtonPrompt_SetText);
  a.move(R.a0, R.s0);

  a.label('up4_lay');
  a.move(R.a0, R.s0);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.j(SYM.CButtonPrompt_UpdateLay);
  a.addiu(R.sp, R.sp, 32);

  a.label('up4_fast');
  a.jr(R.ra);
  a.nop();

  // --------------------------------------------------------------------------
  // 13. Thps3_LevelSelFastRend39 & Thps3_LevelSelFastMap39
  //     Mirror 13 physical CSprites across ALL 39 slots (0..38 -> 26 copies!)
  // --------------------------------------------------------------------------
  a.label('Thps3_LevelSelFastRend39');
  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelState);
  a.addiu(R.t1, R.s1, 300);        // &CLevelRend->sprites[0]
  a.sw(R.t1, 0, R.t0);
  a.sw(R.zero, 4, R.t0);
  a.sw(R.zero, 24, R.t0);
  a.sw(R.zero, 12, R.t0);
  a.addiu(R.t2, R.t1, 0);
  a.addiu(R.t3, R.t1, 26 * 4);     // 13..38 = 26 mirrored slots!
  a.label('fr39_lp');
  a.lw(R.t4, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t3, 'fr39_lp');
  a.sw(R.t4, 12 * 4, R.t2);
  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelSlotOwner);
  a.addiu(R.t1, R.zero, -1);
  a.sw(R.t1, 0, R.t0);
  a.sw(R.t1, 4, R.t0);
  a.sw(R.t1, 8, R.t0);
  a.sw(R.t1, 12, R.t0);
  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelCatState);
  a.jr(R.ra);
  a.sw(R.zero, 16, R.t0);

  a.label('Thps3_LevelSelFastMap39');
  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelState);
  a.addiu(R.t1, R.s2, 624);        // &CLevelMap->sprites[0]
  a.lw(R.t2, 36, R.s2);
  a.lw(R.a0, 472, R.s2);
  a.sw(R.t1, 28, R.t0);
  a.sw(R.t2, 8, R.t0);
  a.sw(R.zero, 12, R.t0);
  a.addiu(R.t2, R.t1, 0);
  a.addiu(R.t3, R.t1, 26 * 4);     // 13..38 = 26 mirrored slots!
  a.label('fm39_lp');
  a.lw(R.t4, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t3, 'fm39_lp');
  a.sw(R.t4, 12 * 4, R.t2);
  a.sltiu(R.t3, R.a0, 39);
  a.bne(R.t3, R.zero, 'fm39_ok');
  a.nop();
  a.move(R.a0, R.zero);
  a.label('fm39_ok');
  a.jr(R.ra);
  a.sw(R.a0, 20, R.t0);

  // --------------------------------------------------------------------------
  // 14. Authentic THPS3 Collectibles Guards (Levels 30..38 ALWAYS bypass THPS2 Mod overrides!)
  // --------------------------------------------------------------------------
  // 14a. Bypass Lulao S-K-A-T-E -> T-A-X-A-S swap (SLUS 0x80035D68)
  a.label('Thps3_SpawnLetterGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.bne(R.t9, R.zero, 'slg_orig');
  a.nop();
  a.j(SYM.Mesh_FindByHash);
  a.nop();
  a.label('slg_orig');
  a.j(origTargets.spawnLetter);
  a.nop();

  // 14b. Bypass Lulao CASHART items.psx texture stamping (SLUS 0x8006833C/394/944/AA0)
  a.label('Thps3_PsxUploadGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.bne(R.t9, R.zero, 'pug_orig');
  a.nop();
  a.j(origTargets.psxParseAndUpload);
  a.nop();
  a.label('pug_orig');
  a.j(origTargets.psxUpload);
  a.nop();

  // 14c. Bypass Crash B. Wumpa/Crystal/Diamond/Aku-Aku pickup SFX (SLUS 0x80036858)
  a.label('Thps3_CrashGoalPickupGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.bne(R.t9, R.zero, 'cgpg_orig');
  a.nop();
  a.j(SYM.SFX_Play);
  a.nop();
  a.label('cgpg_orig');
  a.j(origTargets.crashGoalPickup);
  a.nop();

  // 14d. Bypass Crash B. Secret Gem Fanfare SFX on THPS3 Secret Tape (SLUS 0x800367E4)
  a.label('Thps3_SecretGemCollectGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.bne(R.t9, R.zero, 'sgcg_orig');
  a.nop();
  a.j(SYM.Career_GiveGoal);
  a.nop();
  a.label('sgcg_orig');
  a.j(origTargets.secretGemCollect);
  a.nop();

  // 15. Thps3_CompLoadBmp39 (replaces Entry_CompLoadBmp @ 0x800EA068 -> SLUS 0x80022E2C)
  //     Loads authentic THPS3 512x240 8bpp Competition Invitation screens for Rio (32),
  //     Skater Island (35), and Tokyo (37); chains original Hook_CompLoadBmp for THPS1 (14/17/19) & fallback!
  a.label('Thps3_CompLoadBmp39');
  a.addiu(R.v0, R.zero, 32);       // Rio De Janeiro
  a.beq(R.a1, R.v0, 'clb39_rio');
  a.addiu(R.v0, R.zero, 35);       // Skater Island
  a.beq(R.a1, R.v0, 'clb39_skil');
  a.addiu(R.v0, R.zero, 37);       // Tokyo
  a.beq(R.a1, R.v0, 'clb39_tok');
  a.nop();
  a.j(origTargets.compLoadBmp);
  a.nop();
  a.label('clb39_rio');
  a.la(R.a0, strAddrs.t3comp0);
  a.j(0x80022E50);
  a.nop();
  a.label('clb39_skil');
  a.la(R.a0, strAddrs.t3comp1);
  a.j(0x80022E50);
  a.nop();
  a.label('clb39_tok');
  a.la(R.a0, strAddrs.t3comp2);
  a.j(0x80022E50);
  a.nop();

  // 16. Thps3_CollectCashGuard (replaces Entry_CollectCash @ 0x800E3810 -> SLUS 0x800368D4/914/954)
  //     On THPS3 levels (30..38), bypasses Lulao cash-stealing voice trigger (g_PendingVoiceMode = 1)
  //     and calls native Career_CollectCash directly so THPS3 Decks (sub=24) & Stat Points (sub=26) have ZERO voice leak!
  a.label('Thps3_CollectCashGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 30);
  a.bne(R.t9, R.zero, 'ccg_orig');
  a.nop();
  a.j(SYM.Career_CollectCash);
  a.nop();
  a.label('ccg_orig');
  a.j(origTargets.collectCash);
  a.nop();

  // 17. Thps3_SyncStringsGameplay39 (replaces Entry_SyncStringsGameplay @ 0x800E3878)
  //     Called from Hook_GoalListAsync & Hook_GameplayStart!
  //     Runs Lulao_SyncStrings first (backs up pristine originals once + handles levels 0..29).
  //     On THPS3 levels (30..38), restores 100% of pristine THPS2 strings for ALL 21 skaters
  //     (wiping Lulao T-A-X-A-S/cash/podium AND Crash C-R-A-S-H/Wumpa overrides completely!)
  //     and installs authentic THPS3 HUD collectible banners ("NEW DECK!!!", "STAT POINT!!!", "ALL STATS & DECK!").
  a.label('Thps3_SyncStringsGameplay39');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.jal(origTargets.lulaoSyncStrings);
  a.nop();
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 25200, R.t0);         // g_CurrentLevel (0x800D6270)
  a.nop();
  a.sltiu(R.t2, R.t1, 30);
  a.bne(R.t2, R.zero, 'ssg39_ret');
  a.nop();

  // Restore ALL original pointers from LulaoStrDataBase & Crash StrMapBase!
  a.la(R.s0, 0x800E5000);          // ADDR.LulaoStrDataBase
  a.la(R.s1, 0x800E5300);          // ADDR.LulaoOrigBackup
  a.label('ssg39_lp1');
  a.lw(R.t0, 0, R.s0);
  a.lw(R.t1, 0, R.s1);
  a.beq(R.t0, R.zero, 'ssg39_cr');
  a.addiu(R.s0, R.s0, 8);
  a.sw(R.t1, 0, R.t0);
  a.j('ssg39_lp1');
  a.addiu(R.s1, R.s1, 4);

  a.label('ssg39_cr');
  a.la(R.s0, 0x800B8F30);          // CRASH_ADDR.StrMapBase
  a.la(R.s1, 0x800B90C8);          // CRASH_ADDR.StrOrigBackup
  a.label('ssg39_lp2');
  a.lw(R.t0, 0, R.s0);
  a.lw(R.t1, 0, R.s1);
  a.beq(R.t0, R.zero, 'ssg39_hud');
  a.addiu(R.s0, R.s0, 8);
  a.sw(R.t1, 0, R.t0);
  a.j('ssg39_lp2');
  a.addiu(R.s1, R.s1, 4);

  // Apply authentic THPS3 HUD pickup strings (ALL 21 skaters!)
  a.label('ssg39_hud');
  a.lui(R.t0, 0x800C);
  a.la(R.t1, strAddrs.t3NewDeck);   // "NEW DECK!!!" (sub=24 -> 0x800C030C)
  a.sw(R.t1, 0x030C, R.t0);
  a.la(R.t1, strAddrs.t3StatPoint); // "STAT POINT!!!" (sub=26 -> 0x800C0314)
  a.sw(R.t1, 0x0314, R.t0);
  a.la(R.t1, strAddrs.t3AllStats);  // "ALL STATS & DECK!" (all cleared -> 0x800C01D4)
  a.sw(R.t1, 0x01D4, R.t0);

  a.label('ssg39_ret');
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // 18. Thps3_CompVisitedGuard [j @ SLUS 0x8007D84C, nop @ 0x8007D850]
  //     Inputs: $a0 = skaterIdx (0..20), $a1 = g_CurrentLevel (0..38), $v0 = 0x800BBDD8, $v1 = 1, ra/s0 popped, sp needs +24.
  //     Guards against BOTH:
  //       (a) Crash B. Slot 20 ($a0 == 20) writing OOB into 0x800BBE28 (g_Career + 5792, persisted to Memory Card!), AND
  //       (b) THPS3 levels ($a1 >= 30, esp. comps 32/35/37) wrapping MIPS sllv modulo 32 into THPS2 bits (1<<0, 1<<3, 1<<5)!
  a.label('Thps3_CompVisitedGuard');
  a.sltiu(R.t8, R.a0, 20);
  a.beq(R.t8, R.zero, 'cvg_skip');
  a.sltiu(R.t9, R.a1, 30);
  a.beq(R.t9, R.zero, 'cvg_skip');
  a.sll(R.a0, R.a0, 2);
  a.addu(R.a0, R.a0, R.v0);
  a.lw(R.v0, 0, R.a0);
  a.sllv(R.v1, R.v1, R.a1);
  a.or(R.v0, R.v0, R.v1);
  a.sw(R.v0, 0, R.a0);
  a.label('cvg_skip');
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // 19. Thps3_ReplaySnap39 [j @ SLUS 0x8003B894, delay slot 0x8003B898: lw v1, 14980(gp)]
  //     Replaces Replay_StartRecord's raw skaterProg+32+lv / skaterProg+60+lv*8 OOB read (which read past the
  //     228-byte SCareerSkater struct for ALL extended levels 11..38 & into CRASH_CODE for Slot 20 Crash B.!).
  //     Inputs: $v0 = skaterProg, $v1 = g_CurrentLevel (1-cycle load delay!), $a3 = 0x800D64B8, 16($sp) = parent $ra.
  a.label('Thps3_ReplaySnap39');
  a.move(R.a0, R.v0);              // fills lw v1 load delay! a0 = skaterProg
  a.sltiu(R.t8, R.v1, 11);         // vanilla THPS2 (0..10)?
  a.beq(R.t8, R.zero, 'rs39_ext');
  a.move(R.a1, R.v1);              // delay slot: a1 = g_CurrentLevel
  // Vanilla THPS2 (0..10): exact original snapshot copy
  a.addu(R.t0, R.a0, R.a1);
  a.lbu(R.t1, 32, R.t0);
  a.sll(R.t2, R.a1, 3);            // fills lbu delay!
  a.sb(R.t1, 15561, R.gp);
  a.addu(R.t2, R.a0, R.t2);
  a.lw(R.t0, 60, R.t2);
  a.lw(R.t1, 64, R.t2);
  a.nop();
  a.sw(R.t0, 0, R.a3);
  a.j(0x8003B92C);
  a.sw(R.t1, 4, R.a3);

  a.label('rs39_ext');
  a.sltiu(R.t8, R.a1, 20);         // 11..19 (THPS1) vs 20..38 (Specials/THPS3)
  a.bne(R.t8, R.zero, 'rs39_t1');
  a.nop();
  // Specials (20..29) & THPS3 (30..38): leaf Entry_SpecialCareerPtr39 returns &entry (+2 secret, +4/+8 cashLo/Hi), preserves $a3!
  a.jal(THPS3_ADDR.Entry_SpecialCareerPtr39);
  a.nop();
  a.lbu(R.t0, 2, R.v0);
  a.lw(R.t1, 4, R.v0);
  a.lw(R.t2, 8, R.v0);
  a.sb(R.t0, 15561, R.gp);
  a.sw(R.t1, 0, R.a3);
  a.j(0x8003B92C);
  a.sw(R.t2, 4, R.a3);

  a.label('rs39_t1');
  // THPS1 (11..19): Entry_SecretFlagGet returns extBase + 18 + (lv-11); cashBits live at extBase + 28 + 8*(lv-11) = v0 + 10 + 7*(lv-11)!
  a.jal(0x800EA098);               // THPS1_ADDR.Entry_SecretFlagGet (preserves a1 & a3!)
  a.nop();
  a.lbu(R.t0, 0, R.v0);
  a.addiu(R.t8, R.a1, -11);        // fills lbu delay!
  a.sb(R.t0, 15561, R.gp);
  a.sll(R.t9, R.t8, 3);
  a.subu(R.t9, R.t9, R.t8);        // 7*(lv-11)
  a.addu(R.v0, R.v0, R.t9);
  a.lw(R.t1, 10, R.v0);
  a.lw(R.t2, 14, R.v0);
  a.nop();
  a.sw(R.t1, 0, R.a3);
  a.j(0x8003B92C);
  a.sw(R.t2, 4, R.a3);

  // 20. Thps3_GoalListBonus39 [j @ SLUS 0x80022F50, nop @ 0x80022F54]
  //     Extends THPS2's Chopper Drop (8) / Skate Heaven (9) bonus splash gate to THPS3 Downhill (38)
  //     so Career Mode displays authentic THPS3 Lev2Dwn2.bmp ("t3dnhl.bmp": Partido em Declive - Rio de Janeiro)
  //     instead of a broken blank "$1000..$1007" notebook checklist!
  a.label('Thps3_GoalListBonus39');
  a.beq(R.a1, R.v0, 'glb39_hvn');  // v0 == 9 (Skate Heaven)
  a.addiu(R.v0, R.zero, 38);
  a.beq(R.a1, R.v0, 'glb39_dnhl'); // level == 38 (THPS3 Downhill!)
  a.nop();
  a.j(0x80022F70);                 // Regular career level -> render 10-goal notebook checklist
  a.nop();
  a.label('glb39_hvn');
  a.lui(R.a0, 0x800D);
  a.j(0x80022F5C);
  a.addiu(R.a0, R.a0, 10932);      // "s2bgd11.bmp"
  a.label('glb39_dnhl');
  a.la(R.a0, strAddrs.t3dnhl);     // "t3dnhl.bmp" (authentic THPS3 Lev2Dwn2.bmp!)
  a.j(0x80022F5C);
  a.nop();

  // ==========================================================================
  // 21..45. Isolated Campaigns (THPS1 / THPS2 / THPS3), Per-Game Earned Cash,
  //         Independent Videos, PlaySel L1/R1 Medal Tabs, LevelSel Medals/Cash,
  //         Post-3rd-Medal Ending -> Game-Specific Credits -> Ferris Wheel!
  // ==========================================================================

  // Embedded Competition Level Lookup Table (3 games x 4 bytes) + UI Strings
  a.align(4);
  a.label('CompLevelsByGame');
  a.bytes(Buffer.from([14, 17, 19, 0])); // game 0 = THPS1 (Chicago, Burnside, Roswell)
  a.bytes(Buffer.from([2,  5,  7,  0])); // game 1 = THPS2 (Marseille, SkateStreet, Bullring)
  a.bytes(Buffer.from([32, 35, 37, 0])); // game 2 = THPS3 (Rio, Skater Island, Tokyo)
  a.label('Str_L1Hint');
  a.bytes(Buffer.from('L1\0', 'latin1'));
  a.label('Str_R1Hint');
  a.bytes(Buffer.from('R1\0', 'latin1'));
  a.align(4);

  // ---- Leaf Helper: Helper_SkaterIdxFromProg($a0 = skaterProg) -> $v0 = 0..20 ----
  //      Clobbers ONLY $v0, $t8, $t9!
  a.label('Helper_SkaterIdxFromProg');
  a.la(R.t8, 0x800B85C4);          // Crash B. Slot 20
  a.beq(R.a0, R.t8, 'sip_ret');
  a.addiu(R.v0, R.zero, 20);
  a.la(R.t8, 0x800BA78C);
  a.subu(R.v0, R.a0, R.t8);
  a.addiu(R.t9, R.zero, 228);
  a.divu(R.v0, R.t9);
  a.mflo(R.v0);
  a.sltiu(R.t8, R.v0, 20);
  a.bne(R.t8, R.zero, 'sip_ret');
  a.nop();
  a.move(R.v0, R.zero);
  a.label('sip_ret');
  a.jr(R.ra);
  a.nop();

  // ---- Leaf Helper: Helper_GameIdxFromLevel($a0 = levelId) -> $v0 = 0(T1)|1(T2)|2(T3)|-1 ----
  //      Clobbers ONLY $v0, $t8!
  a.label('Helper_GameIdxFromLevel');
  a.sltiu(R.t8, R.a0, 10);         // 0..9 -> THPS2 (1)
  a.bne(R.t8, R.zero, 'gifl_ret');
  a.addiu(R.v0, R.zero, 1);
  a.addiu(R.t8, R.a0, -11);
  a.sltiu(R.t8, R.t8, 9);          // 11..19 -> THPS1 (0)
  a.bne(R.t8, R.zero, 'gifl_ret');
  a.move(R.v0, R.zero);
  a.addiu(R.t8, R.a0, -30);
  a.sltiu(R.t8, R.t8, 9);          // 30..38 -> THPS3 (2)
  a.bne(R.t8, R.zero, 'gifl_ret');
  a.addiu(R.v0, R.zero, 2);
  a.addiu(R.v0, R.zero, -1);       // 10 or 20..29 -> independent (-1)
  a.label('gifl_ret');
  a.jr(R.ra);
  a.nop();

  // ---- Helper_AddEarnedCashImpl($a0 = skaterProg, $a1 = amount) ----
  //      Updates 4(skaterProg) ONLY on THPS2 (0..9), and records exact earned cash
  //      in g_GameCash[game][skaterIdx] for THPS1 (0), THPS2 (1), and THPS3 (2)!
  a.label('Helper_AddEarnedCashImpl');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.sw(R.s1, 12, R.sp);
  a.move(R.s0, R.a0);              // skaterProg
  a.move(R.s1, R.a1);              // amount
  a.lui(R.t0, 0x800D);
  a.lw(R.a0, 25200, R.t0);         // g_CurrentLevel
  a.nop();
  a.jal('Helper_GameIdxFromLevel');
  a.nop();
  a.bltz(R.v0, 'aeci_done');       // Custom Park (10) or Crash Specials (20..29) -> skip!
  a.move(R.t4, R.v0);              // t4 = gameIdx (0, 1, 2)

  // Only update 4(skaterProg) when gameIdx == 1 (THPS2 0..9)!
  a.addiu(R.t5, R.zero, 1);
  a.bne(R.t4, R.t5, 'aeci_gc');
  a.nop();
  a.lw(R.t0, 4, R.s0);
  a.nop();
  a.addu(R.t0, R.t0, R.s1);
  a.sw(R.t0, 4, R.s0);

  a.label('aeci_gc');
  a.jal('Helper_SkaterIdxFromProg');
  a.move(R.a0, R.s0);              // v0 = skaterIdx (0..20); t4 preserved by leaf!
  // offset = (gameIdx * 24 + skaterIdx) * 4
  a.sll(R.t0, R.t4, 4);            // * 16
  a.sll(R.t1, R.t4, 3);            // * 8
  a.addu(R.t0, R.t0, R.t1);        // gameIdx * 24
  a.addu(R.t0, R.t0, R.v0);        // + skaterIdx
  a.sll(R.t0, R.t0, 2);            // * 4
  a.la(R.t1, THPS3_ADDR.g_GameCash);
  a.addu(R.t1, R.t1, R.t0);
  a.lw(R.t2, 0, R.t1);
  a.nop();
  a.addu(R.t2, R.t2, R.s1);
  a.sw(R.t2, 0, R.t1);

  a.label('aeci_done');
  a.lw(R.s1, 12, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // [0x80024488: j Entry_AddCashGoal; nop] — s2=skaterProg, a0=amount, v1=8(s2) -> j 0x80024494
  a.label('Thps3_AddCashGoal');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.a0, 16, R.sp);
  a.sw(R.v1, 12, R.sp);
  a.move(R.a1, R.a0);
  a.jal('Helper_AddEarnedCashImpl');
  a.move(R.a0, R.s2);
  a.lw(R.v1, 12, R.sp);
  a.lw(R.a0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.j(0x80024494);
  a.addiu(R.sp, R.sp, 24);

  // [0x80024FA4: nop; 0x80024FA8: jal Entry_AddCashPickup; sw v1, 8(s0)] — s0=skaterProg, s1=amount -> j 0x8002454C
  a.label('Thps3_AddCashPickup');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.move(R.a0, R.s0);
  a.jal('Helper_AddEarnedCashImpl');
  a.move(R.a1, R.s1);
  a.lw(R.ra, 12, R.sp);
  a.j(0x8002454C);
  a.addiu(R.sp, R.sp, 16);

  // [0x8007FC6C: j Entry_AddCashComp; nop] — v0=skaterProg, s4=prize, a0=8(v0)+s4 -> j 0x8007FC74
  a.label('Thps3_AddCashComp');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.v0, 16, R.sp);
  a.sw(R.a0, 12, R.sp);
  a.move(R.a0, R.v0);
  a.jal('Helper_AddEarnedCashImpl');
  a.move(R.a1, R.s4);
  a.lw(R.a0, 12, R.sp);
  a.lw(R.v0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.addiu(R.v1, R.zero, 1);
  a.j(0x8007FC74);
  a.addiu(R.sp, R.sp, 24);

  // ---- Helper_CountGameMedals($a0 = skaterProg, $a1 = gameIdx 0..2, $a2 = mask) -> $v0 = 0..3 ----
  a.label('Helper_CountGameMedals');
  a.sltiu(R.t0, R.a1, 3);
  a.bne(R.t0, R.zero, 'cgm_go');
  a.nop();
  a.jr(R.ra);
  a.move(R.v0, R.zero);
  a.label('cgm_go');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.sw(R.s3, 12, R.sp);
  a.sw(R.s4, 8, R.sp);
  a.move(R.s0, R.a0);              // skaterProg
  a.move(R.s2, R.a2);              // mask (0x1C00 any medal | 0x0400 gold)
  a.move(R.s3, R.zero);            // count = 0
  a.addiu(R.s4, R.zero, 3);        // 3 comps
  a.sll(R.t0, R.a1, 2);
  a.la(R.s1, 'CompLevelsByGame');
  a.addu(R.s1, R.s1, R.t0);
  a.label('cgm_lp');
  a.lbu(R.a1, 0, R.s1);
  a.move(R.a0, R.s0);
  a.jal(SYM.Entry_GetLevelFlags);
  a.addiu(R.s1, R.s1, 1);
  a.and(R.t0, R.v0, R.s2);
  a.beq(R.t0, R.zero, 'cgm_nx');
  a.addiu(R.s4, R.s4, -1);
  a.addiu(R.s3, R.s3, 1);
  a.label('cgm_nx');
  a.bne(R.s4, R.zero, 'cgm_lp');
  a.nop();
  a.move(R.v0, R.s3);
  a.lw(R.s4, 8, R.sp);
  a.lw(R.s3, 12, R.sp);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Helper_GetGameEarnedCash($a0 = skaterProg, $a1 = gameIdx 0..2) -> $v0 = cash ----
  //      Returns max(g_GameCash[gameIdx][sk] (and 4(skaterProg) on THPS2), deterministicFloorFromGoalsAndMedals)!
  a.label('Helper_GetGameEarnedCash');
  a.sltiu(R.t0, R.a1, 3);
  a.bne(R.t0, R.zero, 'ggec_go');
  a.nop();
  a.jr(R.ra);
  a.move(R.v0, R.zero);
  a.label('ggec_go');
  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s2, 24, R.sp);
  a.sw(R.s3, 20, R.sp);
  a.sw(R.s4, 16, R.sp);
  a.sw(R.s5, 12, R.sp);
  a.move(R.s0, R.a0);              // skaterProg
  a.move(R.s1, R.a1);              // gameIdx (0=THPS1, 1=THPS2, 2=THPS3)

  a.jal('Helper_SkaterIdxFromProg');
  a.nop();
  a.sll(R.t0, R.s1, 4);
  a.sll(R.t1, R.s1, 3);
  a.addu(R.t0, R.t0, R.t1);
  a.addu(R.t0, R.t0, R.v0);
  a.sll(R.t0, R.t0, 2);
  a.la(R.t1, THPS3_ADDR.g_GameCash);
  a.addu(R.t1, R.t1, R.t0);
  a.lw(R.s2, 0, R.t1);             // s2 = recordedCash
  a.addiu(R.t2, R.zero, 1);
  a.bne(R.s1, R.t2, 'ggec_rng');
  a.nop();
  // On THPS2 (gameIdx == 1), 4(skaterProg) is also pure THPS2 earned cash (persisted on Memory Card!)
  a.lw(R.t3, 4, R.s0);
  a.nop();
  a.sltu(R.t4, R.s2, R.t3);
  a.beq(R.t4, R.zero, 'ggec_rng');
  a.nop();
  a.move(R.s2, R.t3);

  // Level range [s3..s4] for deterministic floor: 0->[11..19], 1->[0..7], 2->[30..37]
  a.label('ggec_rng');
  a.bne(R.s1, R.zero, 'ggec_r1');
  a.addiu(R.t2, R.zero, 1);
  a.addiu(R.s3, R.zero, 11);
  a.j('ggec_sum_init');
  a.addiu(R.s4, R.zero, 19);
  a.label('ggec_r1');
  a.bne(R.s1, R.t2, 'ggec_r2');
  a.move(R.s3, R.zero);
  a.j('ggec_sum_init');
  a.addiu(R.s4, R.zero, 7);
  a.label('ggec_r2');
  a.addiu(R.s3, R.zero, 30);
  a.addiu(R.s4, R.zero, 37);

  a.label('ggec_sum_init');
  a.move(R.s5, R.zero);            // s5 = computedFloor
  a.label('ggec_lv_lp');
  a.move(R.a0, R.s0);
  a.jal(SYM.Entry_GetLevelFlags);
  a.move(R.a1, R.s3);              // v0 = flags
  // entry = &ExtLevelTable[s3] (s3 * 372 = s3 * (3*31*4))
  a.sll(R.t0, R.s3, 1);
  a.addu(R.t0, R.t0, R.s3);        // * 3
  a.sll(R.t1, R.t0, 5);
  a.subu(R.t0, R.t1, R.t0);        // * 93
  a.sll(R.t0, R.t0, 2);            // * 372
  a.la(R.t1, THPS3_ADDR.ExtLevelTable);
  a.addu(R.t1, R.t1, R.t0);        // t1 = &ExtLevelTable[s3]
  a.lw(R.t2, 0x0C, R.t1);          // isComp
  a.nop();
  a.beq(R.t2, R.zero, 'ggec_reg');
  a.nop();
  // Competition level: award highest medal prize (+0x24 Gold, +0x28 Silver, +0x2C Bronze)
  a.andi(R.t3, R.v0, 0x0400);
  a.beq(R.t3, R.zero, 'ggec_sil');
  a.andi(R.t3, R.v0, 0x0800);
  a.lw(R.t4, 0x24, R.t1);
  a.nop();
  a.j('ggec_nx_lv');
  a.addu(R.s5, R.s5, R.t4);
  a.label('ggec_sil');
  a.beq(R.t3, R.zero, 'ggec_brz');
  a.andi(R.t3, R.v0, 0x1000);
  a.lw(R.t4, 0x28, R.t1);
  a.nop();
  a.j('ggec_nx_lv');
  a.addu(R.s5, R.s5, R.t4);
  a.label('ggec_brz');
  a.beq(R.t3, R.zero, 'ggec_nx_lv');
  a.nop();
  a.lw(R.t4, 0x2C, R.t1);
  a.nop();
  a.j('ggec_nx_lv');
  a.addu(R.s5, R.s5, R.t4);

  // Regular level: sum rewards (+0x8C + g*24) for completed goal bits 0..9
  a.label('ggec_reg');
  a.addiu(R.t2, R.t1, 0x8C);       // &goals[0].reward
  a.move(R.t3, R.zero);            // g = 0..9
  a.addiu(R.t6, R.zero, 10);
  a.label('ggec_g_lp');
  a.srav(R.t4, R.v0, R.t3);
  a.andi(R.t4, R.t4, 1);
  a.beq(R.t4, R.zero, 'ggec_g_nx');
  a.addiu(R.t3, R.t3, 1);
  a.lw(R.t5, 0, R.t2);
  a.nop();
  a.addu(R.s5, R.s5, R.t5);
  a.label('ggec_g_nx');
  a.bne(R.t3, R.t6, 'ggec_g_lp');
  a.addiu(R.t2, R.t2, 24);

  a.label('ggec_nx_lv');
  a.slt(R.t0, R.s3, R.s4);
  a.bne(R.t0, R.zero, 'ggec_lv_lp');
  a.addiu(R.s3, R.s3, 1);

  // Return max(s2, s5)
  a.sltu(R.t0, R.s2, R.s5);
  a.beq(R.t0, R.zero, 'ggec_ret');
  a.move(R.v0, R.s2);
  a.move(R.v0, R.s5);
  a.label('ggec_ret');
  a.lw(R.s5, 12, R.sp);
  a.lw(R.s4, 16, R.sp);
  a.lw(R.s3, 20, R.sp);
  a.lw(R.s2, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.ra, 36, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  // ---- Thps3_CareerLevelIsOpenIn39($a0 = levelId, $a1 = skaterProg) -> $v0 = 0 | 1 ----
  //      Installed @ 0x800EA010: 100% isolated progression for THPS1 (11..19), THPS2 (0..9), THPS3 (30..38)!
  a.label('Thps3_CareerLevelIsOpenIn39');
  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s2, 24, R.sp);
  a.sw(R.s3, 20, R.sp);
  a.sw(R.s4, 16, R.sp);
  a.move(R.s1, R.a0);              // target levelId
  a.move(R.s0, R.a1);              // skaterProg

  // g_AllLevelsCheat @ 0x800D6344
  a.lui(R.t0, 0x800D);
  a.lw(R.t0, 25412, R.t0);
  a.nop();
  a.bne(R.t0, R.zero, 'clio39_open');
  a.nop();

  a.bltz(R.s1, 'clio39_open');
  a.slti(R.t0, R.s1, 39);
  a.beq(R.t0, R.zero, 'clio39_closed');
  a.addiu(R.t0, R.zero, 10);
  a.beq(R.s1, R.t0, 'clio39_open'); // Custom Park (10) always open
  a.addiu(R.t0, R.s1, -20);
  a.sltiu(R.t0, R.t0, 10);
  a.bne(R.t0, R.zero, 'clio39_open'); // Crash Warped Specials (20..29) always open!
  a.nop();

  // THPS2 Bonus 8: Chopper Drop -> *(0x800BC048)&0x08 OR 3 THPS2 Golds!
  a.addiu(R.t0, R.zero, 8);
  a.bne(R.s1, R.t0, 'clio39_chk9');
  a.lui(R.t1, 0x800C);
  a.lw(R.t1, -16312, R.t1);        // 0x800BC048
  a.nop();
  a.andi(R.t1, R.t1, 0x08);
  a.bne(R.t1, R.zero, 'clio39_open');
  a.move(R.a0, R.s0);
  a.addiu(R.a1, R.zero, 1);        // gameIdx = 1 (THPS2)
  a.jal('Helper_CountGameMedals');
  a.addiu(R.a2, R.zero, 0x0400);   // Golds only
  a.slti(R.t0, R.v0, 3);
  a.beq(R.t0, R.zero, 'clio39_open');
  a.nop();
  a.j('clio39_closed');
  a.nop();

  // THPS2 Bonus 9: Skate Heaven -> *(0x800BC048)&0x10 OR 100% THPS2 (3 Golds + all 50 goals + comp all-cash)!
  a.label('clio39_chk9');
  a.addiu(R.t0, R.zero, 9);
  a.bne(R.s1, R.t0, 'clio39_tier');
  a.lui(R.t1, 0x800C);
  a.lw(R.t1, -16312, R.t1);        // 0x800BC048
  a.nop();
  a.andi(R.t1, R.t1, 0x10);
  a.bne(R.t1, R.zero, 'clio39_open');
  a.move(R.a0, R.s0);
  a.addiu(R.a1, R.zero, 1);
  a.jal('Helper_CountGameMedals');
  a.addiu(R.a2, R.zero, 0x0400);
  a.slti(R.t0, R.v0, 3);
  a.bne(R.t0, R.zero, 'clio39_closed');
  a.move(R.t2, R.zero);            // lv = 0..7 in THPS2 SCareerSkater+12
  a.label('clio39_hvn_lp');
  a.sll(R.t3, R.t2, 1);
  a.addu(R.t3, R.s0, R.t3);
  a.lhu(R.t4, 12, R.t3);           // flags[lv]
  a.addiu(R.t5, R.zero, 2);
  a.beq(R.t2, R.t5, 'clio39_hvn_c');
  a.addiu(R.t5, R.zero, 5);
  a.beq(R.t2, R.t5, 'clio39_hvn_c');
  a.addiu(R.t5, R.zero, 7);
  a.beq(R.t2, R.t5, 'clio39_hvn_c');
  a.andi(R.t6, R.t4, 0x03FF);      // regular level: all 10 goals (0x03FF)
  a.addiu(R.t5, R.zero, 0x03FF);
  a.bne(R.t6, R.t5, 'clio39_closed');
  a.nop();
  a.j('clio39_hvn_nx');
  a.nop();
  a.label('clio39_hvn_c');
  a.andi(R.t6, R.t4, 0x8000);      // comp level: all cash (0x8000)
  a.beq(R.t6, R.zero, 'clio39_closed');
  a.nop();
  a.label('clio39_hvn_nx');
  a.addiu(R.t2, R.t2, 1);
  a.slti(R.t5, R.t2, 8);
  a.bne(R.t5, R.zero, 'clio39_hvn_lp');
  a.nop();
  a.j('clio39_open');
  a.nop();

  // Standard sequential per-game progression: THPS2 (0..7), THPS1 (11..19), THPS3 (30..38)
  a.label('clio39_tier');
  a.jal('Helper_GameIdxFromLevel');
  a.move(R.a0, R.s1);
  a.bltz(R.v0, 'clio39_open');
  a.move(R.s2, R.v0);              // s2 = gameIdx (0, 1, 2)
  // Compute startLv in s3: 0->11, 1->0, 2->30
  a.bne(R.s2, R.zero, 'clio39_s1');
  a.addiu(R.t0, R.zero, 1);
  a.j('clio39_walk_init');
  a.addiu(R.s3, R.zero, 11);
  a.label('clio39_s1');
  a.bne(R.s2, R.t0, 'clio39_s2');
  a.move(R.s3, R.zero);
  a.j('clio39_walk_init');
  a.nop();
  a.label('clio39_s2');
  a.addiu(R.s3, R.zero, 30);

  a.label('clio39_walk_init');
  a.move(R.a0, R.s0);
  a.jal('Helper_GetGameEarnedCash');
  a.move(R.a1, R.s2);
  a.move(R.s4, R.v0);              // s4 = gameEarnedCash
  a.move(R.a0, R.s0);
  a.move(R.a1, R.s2);
  a.jal('Helper_CountGameMedals');
  a.addiu(R.a2, R.zero, 0x1C00);   // v0 = gameMedals (0..3)

  a.label('clio39_walk');
  a.sll(R.t0, R.s3, 1);
  a.addu(R.t0, R.t0, R.s3);
  a.sll(R.t1, R.t0, 5);
  a.subu(R.t0, R.t1, R.t0);
  a.sll(R.t0, R.t0, 2);
  a.la(R.t1, THPS3_ADDR.ExtLevelTable);
  a.addu(R.t1, R.t1, R.t0);
  a.lw(R.t2, 0x48, R.t1);          // medalsReq
  a.lw(R.t3, 0x44, R.t1);          // cashReq
  a.nop();
  a.beq(R.t2, R.zero, 'clio39_chk_cash');
  a.slt(R.t4, R.v0, R.t2);         // medals < medalsReq?
  a.bne(R.t4, R.zero, 'clio39_closed');
  a.nop();
  a.j('clio39_walk_nx');
  a.nop();
  a.label('clio39_chk_cash');
  a.sltu(R.t4, R.s4, R.t3);        // cash < cashReq?
  a.bne(R.t4, R.zero, 'clio39_closed');
  a.nop();
  a.label('clio39_walk_nx');
  a.slt(R.t4, R.s3, R.s1);
  a.bne(R.t4, R.zero, 'clio39_walk');
  a.addiu(R.s3, R.s3, 1);

  a.label('clio39_open');
  a.addiu(R.v0, R.zero, 1);
  a.j('clio39_ret');
  a.nop();
  a.label('clio39_closed');
  a.move(R.v0, R.zero);
  a.label('clio39_ret');
  a.lw(R.s4, 16, R.sp);
  a.lw(R.s3, 20, R.sp);
  a.lw(R.s2, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.ra, 36, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  // ---- Context-Sensitive Competition Medal / Gold Counters (SLUS 0x8007C9C0 & 0x8007CA40) ----
  a.label('Thps3_CompCountMedalsCtx');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.move(R.s0, R.a0);
  a.lui(R.t0, 0x800D);
  a.lw(R.a0, 25200, R.t0);
  a.nop();
  a.jal('Helper_GameIdxFromLevel');
  a.nop();
  a.move(R.a1, R.v0);
  a.move(R.a0, R.s0);
  a.jal('Helper_CountGameMedals');
  a.addiu(R.a2, R.zero, 0x1C00);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  a.label('Thps3_CompCountGoldsCtx');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.move(R.s0, R.a0);
  a.lui(R.t0, 0x800D);
  a.lw(R.a0, 25200, R.t0);
  a.nop();
  a.jal('Helper_GameIdxFromLevel');
  a.nop();
  a.move(R.a1, R.v0);
  a.move(R.a0, R.s0);
  a.jal('Helper_CountGameMedals');
  a.addiu(R.a2, R.zero, 0x0400);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Thps3_PodiumPopulateMedals [j @ 0x8007DD50, delay: addiu a0, sp, 24] ----
  //      v0 = skaterProg, a0 = &stackMedals[0]; populates ONLY current game's 1..3 medals -> j 0x8007DDB4!
  a.label('Thps3_PodiumPopulateMedals');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s2, 20, R.sp);
  a.sw(R.s3, 16, R.sp);
  a.sw(R.s4, 12, R.sp);
  a.move(R.s0, R.v0);              // skaterProg
  a.move(R.s2, R.a0);              // outPtr (caller sp+24)
  a.lui(R.t0, 0x800D);
  a.lw(R.a0, 25200, R.t0);
  a.nop();
  a.jal('Helper_GameIdxFromLevel');
  a.nop();
  a.bgez(R.v0, 'ppm_ok');
  a.nop();
  a.addiu(R.v0, R.zero, 1);
  a.label('ppm_ok');
  a.sll(R.t0, R.v0, 2);
  a.la(R.s3, 'CompLevelsByGame');
  a.addu(R.s3, R.s3, R.t0);
  a.addiu(R.s4, R.zero, 3);
  a.label('ppm_lp');
  a.lbu(R.a1, 0, R.s3);
  a.move(R.a0, R.s0);
  a.jal(SYM.Entry_GetLevelFlags);
  a.addiu(R.s3, R.s3, 1);
  a.andi(R.t0, R.v0, 0x0400);
  a.beq(R.t0, R.zero, 'ppm_s');
  a.addiu(R.t1, R.zero, 10);       // 10 = Gold
  a.sw(R.t1, 0, R.s2);
  a.j('ppm_nx');
  a.addiu(R.s2, R.s2, 4);
  a.label('ppm_s');
  a.andi(R.t0, R.v0, 0x0800);
  a.beq(R.t0, R.zero, 'ppm_b');
  a.addiu(R.t1, R.zero, 11);       // 11 = Silver
  a.sw(R.t1, 0, R.s2);
  a.j('ppm_nx');
  a.addiu(R.s2, R.s2, 4);
  a.label('ppm_b');
  a.andi(R.t0, R.v0, 0x1000);
  a.beq(R.t0, R.zero, 'ppm_nx');
  a.addiu(R.t1, R.zero, 12);       // 12 = Bronze
  a.sw(R.t1, 0, R.s2);
  a.addiu(R.s2, R.s2, 4);
  a.label('ppm_nx');
  a.addiu(R.s4, R.s4, -1);
  a.bne(R.s4, R.zero, 'ppm_lp');
  a.nop();
  a.lw(R.s4, 12, R.sp);
  a.lw(R.s3, 16, R.sp);
  a.lw(R.s2, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.j(0x8007DDB4);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_PodiumOn3GoldsOpen [jal @ 0x8007DB10, nop @ 0x8007DB14] ----
  //      MUST preserve a0=32, a1=0, v0=7, v1=1!
  //      Guards displaced *(0x800D55EC)=1 so ONLY THPS2 (<10) sets Bails THPS2; video unlocks & credits game are set in ps3_unified!
  a.label('Thps3_PodiumOn3GoldsOpen');
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 25200, R.t0);         // g_CurrentLevel
  a.nop();
  a.sltiu(R.t2, R.t1, 10);
  a.beq(R.t2, R.zero, 'p3go_ret');
  a.nop();
  a.sw(R.v1, 0x55EC, R.t0);        // THPS2 only: *(0x800D55EC) = 1
  a.label('p3go_ret');
  a.jr(R.ra);
  a.nop();

  // ---- Unified 3rd-Medal & 3-Golds Podium Movie + Credits Dispatcher ----
  //      - Thps3_PodiumSchedule3GoldsMovie  [j @ 0x8007D9E8, nop @ 0x8007D9EC]: exitState* in $s1, returns to 0x8007DB68
  //      - Thps3_PodiumSchedule3MedalsMovie [j @ 0x8007DFA8, nop @ 0x8007DFAC]: exitState* in $s2, returns to 0x8007E07C
  a.label('Thps3_PodiumSchedule3GoldsMovie');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.s5, 28, R.sp);
  a.sw(R.s2, 12, R.sp);
  a.move(R.s2, R.s1);
  a.j('ps3_unified');
  a.addiu(R.s5, R.zero, 1);        // s5 = 1 -> force 3-Golds & return to 0x8007DB68

  a.label('Thps3_PodiumSchedule3MedalsMovie');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.s5, 28, R.sp);
  a.sw(R.s2, 12, R.sp);
  a.move(R.s5, R.zero);            // s5 = 0 -> evaluate Thps3_CompCountGoldsCtx & return to 0x8007E07C

  a.label('ps3_unified');
  a.sw(R.s0, 16, R.sp);
  a.sw(R.s3, 20, R.sp);
  a.sw(R.s4, 24, R.sp);
  a.lui(R.t0, 0x800D);
  a.lw(R.s0, 25200, R.t0);         // s0 = g_CurrentLevel
  a.lw(R.s3, 25836, R.t0);         // *(0x800D64EC)
  a.nop();
  a.lw(R.s3, 5476, R.s3);          // s3 = skaterIdx (0..20)
  a.nop();
  a.sltiu(R.t3, R.s3, 21);
  a.bne(R.t3, R.zero, 'ps3m_sk_ok');
  a.nop();
  a.move(R.s3, R.zero);
  a.label('ps3m_sk_ok');
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.s3);
  a.move(R.s4, R.v0);              // s4 = skaterProg
  a.bne(R.s5, R.zero, 'ps3m_chk_done');
  a.addiu(R.v0, R.zero, 3);
  a.jal('Thps3_CompCountGoldsCtx');
  a.move(R.a0, R.s4);              // v0 = current game Gold count (0..3)

  a.label('ps3m_chk_done');
  a.lui(R.t0, 0x800D);
  a.la(R.t6, THPS3_ADDR.g_CampaignVidUnlocks);
  a.addu(R.t5, R.t6, R.s3);        // t5 = &g_CampaignVidUnlocks[skaterIdx]
  a.lbu(R.t7, 0, R.t5);
  a.addiu(R.t6, R.t6, 28);         // t6 = &g_ActiveCreditsGame (0x800F27B8)
  a.addiu(R.t3, R.zero, 3);
  a.beq(R.v0, R.t3, 'ps3m_3golds');
  a.sltiu(R.t3, R.s0, 10);         // shared test for both 3-Golds & Bails!

  // ---- < 3 Golds (e.g. 2G+1S): unlock ONLY Bails & schedule Bails movie! ----
  a.bne(R.t3, R.zero, 'ps3m_bails_t2');
  a.sltiu(R.t3, R.s0, 30);
  a.bne(R.t3, R.zero, 'ps3m_bails_t1');
  a.addiu(R.t4, R.zero, 3);
  // THPS3 Bails: bit 0x08 (T3BAILS only), ~38 = -39, g_ActiveCreditsGame = 3
  a.ori(R.t7, R.t7, 0x08);
  a.sb(R.t7, 0, R.t5);
  a.sw(R.t4, 0, R.t6);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -39);

  a.label('ps3m_bails_t1');
  // THPS1 Bails: bit 0x02 (T1BAILS only), ~36 = -37, g_ActiveCreditsGame = 1
  a.ori(R.t7, R.t7, 0x02);
  a.sb(R.t7, 0, R.t5);
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 0, R.t6);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -37);

  a.label('ps3m_bails_t2');
  // THPS2 Bails: g_BailsThps2Flag = 1, ~16 = -17 (BAILS02.STR), g_ActiveCreditsGame = 0
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 0x55EC, R.t0);
  a.sw(R.zero, 0, R.t6);
  a.addiu(R.t3, R.zero, 20);
  a.bne(R.s3, R.t3, 'ps3m_bails_t2_go');
  a.ori(R.t7, R.t7, 0x10);
  a.sb(R.t7, 0, R.t5);
  a.label('ps3m_bails_t2_go');
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -17);

  // ---- 3 Golds in Current Campaign: unlock Pros+Bails & schedule Pros / Skater movie! ----
  a.label('ps3m_3golds');
  a.bne(R.t3, R.zero, 'ps3m_golds_t2');
  a.sltiu(R.t3, R.s0, 30);
  a.bne(R.t3, R.zero, 'ps3m_golds_t1');
  a.addiu(R.t4, R.zero, 3);
  // THPS3 3 Golds: bits 0x0C (T3PROS|T3BAILS), ~37 = -38 (T3PROS.STR), g_ActiveCreditsGame = 3
  a.ori(R.t7, R.t7, 0x0C);
  a.sb(R.t7, 0, R.t5);
  a.sw(R.t4, 0, R.t6);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -38);

  a.label('ps3m_golds_t1');
  // THPS1 3 Golds: bits 0x03 (T1PROS|T1BAILS), ~35 = -36 (T1PROS.STR), g_ActiveCreditsGame = 1
  a.ori(R.t7, R.t7, 0x03);
  a.sb(R.t7, 0, R.t5);
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 0, R.t6);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -36);

  a.label('ps3m_golds_t2');
  // THPS2 3 Golds: g_BailsThps2Flag = 1, g_ActiveCreditsGame = 0, unlock skater movie & lookup g_SkaterTable[s3].movieIdx!
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 0x55EC, R.t0);
  a.sw(R.zero, 0, R.t6);
  a.sltiu(R.t3, R.s3, 20);
  a.bne(R.t3, R.zero, 'ps3m_golds_t2_std');
  a.ori(R.t7, R.t7, 0x10);
  // Slot 20 (Crash Bandicoot): bit 0x10 & BAILS02.STR (-17)
  a.sb(R.t7, 0, R.t5);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -17);

  a.label('ps3m_golds_t2_std');
  // Check 80's Tony (Slot 0 Tony Hawk + Style C outfit == 2 @ 0x8008A3CC(0x800C2958)):
  // unlocks bit 0x40 (uType 5 in Options -> Movies) & schedules X\MS.STR (-35)!
  a.lbu(R.t1, 1, R.s4);
  a.bne(R.s3, R.zero, 'ps3m_golds_t2_pro');
  a.lui(R.a0, 0x800C);
  a.jal(0x8008A3CC);               // GetSelectedOutfit(0x800C2958) -> v0 (clobbers only a0,v0,v1,ra!)
  a.addiu(R.a0, R.a0, 0x2958);
  a.addiu(R.v1, R.zero, 2);
  a.bne(R.v0, R.v1, 'ps3m_golds_t2_pro');
  a.ori(R.t2, R.t1, 0x40);
  a.sb(R.t2, 1, R.s4);
  a.j('ps3m_commit');
  a.addiu(R.v0, R.zero, -35);

  a.label('ps3m_golds_t2_pro');
  // Slots 0..19 standard Pro movie: unlock 1(skaterProg) |= 0x01 & read g_SkaterTable[s3].movieIdx (+332)
  a.ori(R.t1, R.t1, 0x01);
  a.sb(R.t1, 1, R.s4);
  a.sll(R.t2, R.s3, 2);
  a.addu(R.t2, R.t2, R.s3);        // s3 * 5
  a.sll(R.t3, R.t2, 4);
  a.addu(R.t2, R.t2, R.t3);        // s3 * 85
  a.sll(R.t2, R.t2, 2);            // s3 * 340
  a.lui(R.t3, 0x800B);
  a.addiu(R.t3, R.t3, 26676);      // 0x800B6834 = g_SkaterTable
  a.addu(R.t3, R.t3, R.t2);
  a.lw(R.v0, 332, R.t3);           // movieField (e.g. -20 = ~19 for Lulao Slot 2!)
  a.nop();

  a.label('ps3m_commit');
  a.sw(R.v0, 25600, R.t0);         // *(0x800D6400) = pendingEndingMovie
  a.addiu(R.v1, R.zero, 7);
  a.sw(R.v1, 25604, R.t0);         // *(0x800D6404) = 7
  a.sw(R.v1, 0x5770, R.t0);        // *(0x800D5770) = 7 (-> State 18 Credits!)
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 23168, R.gp);         // g_PendingCredits = 1
  a.sw(R.t4, 23088, R.gp);         // g_CreditsReturnToWheel = 1
  a.addiu(R.v0, R.zero, 48);
  a.sw(R.v0, 0, R.s2);             // *exitState = 48
  a.move(R.t1, R.s5);
  a.lw(R.s5, 28, R.sp);
  a.lw(R.s4, 24, R.sp);
  a.lw(R.s3, 20, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.s2, 12, R.sp);
  a.bne(R.t1, R.zero, 'ps3m_ret_g');
  a.addiu(R.sp, R.sp, 32);
  a.j(0x8007E07C);
  a.nop();
  a.label('ps3m_ret_g');
  a.j(0x8007DB68);
  a.nop();

  // ---- Thps3_PostRunPreMovie [j @ 0x8003CC44, nop @ 0x8003CC48] ----
  //      Frees Lulao/Crash SPU cache if exiting to Credits & unloads g_LevelPsx on ALL levels (not just 2/5/7)!
  a.label('Thps3_PostRunPreMovie');
  a.lw(R.t0, 23168, R.gp);         // g_PendingCredits
  a.nop();
  a.beq(R.t0, R.zero, 'prpm_unld');
  a.nop();
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  // Decode Hook_GameplayExit @ 0x800E3840 -> +16 (`jal LulaoCache_Free`) to free Heap[0] SPU cache early!
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, 0x3840, R.t0);
  a.nop();
  a.sll(R.t1, R.t1, 6);
  a.srl(R.t1, R.t1, 4);
  a.lui(R.t2, 0x8000);
  a.or(R.t1, R.t1, R.t2);          // &Hook_GameplayExit
  a.lw(R.t3, 16, R.t1);            // jal LulaoCache_Free
  a.nop();
  a.srl(R.t4, R.t3, 26);
  a.addiu(R.t5, R.zero, 3);        // opcode 3 == jal
  a.bne(R.t4, R.t5, 'prpm_pop');
  a.sll(R.t3, R.t3, 6);
  a.srl(R.t3, R.t3, 4);
  a.or(R.t9, R.t3, R.t2);
  a.jalr(R.ra, R.t9);              // idempotent LulaoCache_Free()!
  a.nop();
  a.label('prpm_pop');
  a.lw(R.ra, 12, R.sp);
  a.addiu(R.sp, R.sp, 16);
  a.label('prpm_unld');
  a.j(0x8003CC64);                 // PSX_UnloadSlot(*(0x800D77B4), 1, 0) -> PlayFullScreenMovie!
  a.nop();

  // ---- Thps3_PostRunAfterMovie [j @ 0x8003CC84, nop @ 0x8003CC88] ----
  //      When 23168($gp) != 0 (or g_CurrentLevel >= 11), skips mar/ss/bullring reload and exits Gameplay_MainLoop cleanly!
  a.label('Thps3_PostRunAfterMovie');
  a.lw(R.t0, 23168, R.gp);         // g_PendingCredits
  a.lw(R.t1, 14980, R.gp);         // g_CurrentLevel
  a.bne(R.t0, R.zero, 'pram_exit');
  a.sltiu(R.t2, R.t1, 11);
  a.beq(R.t2, R.zero, 'pram_exit');
  a.nop();
  a.lw(R.v1, 14976, R.gp);         // displaced 0x8003CC84
  a.j(0x8003CC8C);
  a.addiu(R.v0, R.zero, 1);        // displaced 0x8003CC88
  a.label('pram_exit');
  a.move(R.a0, R.zero);
  a.move(R.a1, R.zero);
  a.addiu(R.a2, R.zero, 1);
  a.jal(SYM.Display_PostMovieSync);// 0x800501E8(0, 0, 1, 0)
  a.move(R.a3, R.zero);
  a.sw(R.zero, 15380, R.gp);       // g_PendingEndingMovie = 0
  a.addiu(R.t0, R.zero, 7);
  a.lui(R.t1, 0x800D);
  a.sw(R.t0, 0x5600, R.t1);        // *(0x800D5600) = 7
  a.addiu(R.t0, R.zero, 8);
  a.sw(R.t0, 15156, R.gp);         // g_LoopExitCode = 8 (!= 7 and != 0 -> exits BOTH 0x8003CD84 and 0x8003D418 to Frontend!)
  a.addiu(R.v0, R.zero, 48);
  a.j(0x8003CD70);
  a.nop();

  // ---- Thps3_PostRunUnlocksGuard [j @ 0x80034900, delay: sw a0, 12256(gp)] ----
  //      Prevents THPS2 unlock popups / Skate Heaven checks from running on THPS1, THPS3, or Crash Specials!
  a.label('Thps3_PostRunUnlocksGuard');
  a.lw(R.t0, 14980, R.gp);         // g_CurrentLevel
  a.nop();
  a.sltiu(R.t1, R.t0, 10);
  a.bne(R.t1, R.zero, 'prug_t2');
  a.nop();
  a.jr(R.ra);
  a.move(R.v0, R.zero);
  a.label('prug_t2');
  a.addiu(R.sp, R.sp, -56);        // displaced 0x80034900
  a.j(0x80034908);
  a.nop();

  // ---- Thps3_PlayMovieGuard [j @ 0x8007A838, nop @ 0x8007A83C] ----
  //      Cleanly stops Quad-XA & frees g_BurstBuf BEFORE Movie_Open($s4), records telemetry!
  a.label('Thps3_PlayMovieGuard');
  a.la(R.t0, THPS3_ADDR.g_CampaignTelemetry);
  a.sw(R.s4, 8, R.t0);             // telemetry.lastMovie = s4
  a.jal('Thps3_MusicLeaveQuad');
  a.move(R.a0, R.zero);
  a.jal(THPS3_ADDR.Old_Entry_BurstFree);
  a.nop();
  a.jal(SYM.Movie_Open);           // displaced 0x8007AD64(s4)
  a.move(R.a0, R.s4);
  a.j(0x8007A840);
  a.nop();

  // ---- Thps3_OptionsIsMovieUnlocked [jal @ options.bin +0x64F0, delay: andi v1, a1, 0xffff] ----
  //      Stack on entry: sp shifted -24, 20(sp) = caller_ra, 16(sp) = caller_s0, $ra = optionsBase + 0x64F8!
  a.label('Thps3_OptionsIsMovieUnlocked');
  a.sltiu(R.t0, R.v1, 7);
  a.beq(R.t0, R.zero, 'oimu_ext');
  a.addiu(R.t1, R.zero, 6);
  // For uType == 6 (THPS2 Bails), also check g_BailsThps2Flag (0x800D55EC) & Crash B. Slot 20!
  a.bne(R.v1, R.t1, 'oimu_std');
  a.lui(R.t0, 0x800D);
  a.lw(R.t0, 0x55EC, R.t0);
  a.la(R.t2, THPS3_ADDR.g_CampaignVidUnlocks);
  a.bne(R.t0, R.zero, 'oimu_ret1_direct');
  a.lbu(R.t2, 20, R.t2);
  a.nop();
  a.andi(R.t2, R.t2, 0x10);
  a.bne(R.t2, R.zero, 'oimu_ret1_direct');
  a.nop();
  a.label('oimu_std');
  // Return v0 = 1 to optionsBase + 0x64F8 (`beq v0, zero, +0x6678`), which falls right into vanilla uType 0..6 switch!
  a.jr(R.ra);
  a.addiu(R.v0, R.zero, 1);

  // Extended campaign movies: 7=T1PROS, 8=T1BAILS, 9=T3PROS, 10=T3BAILS
  a.label('oimu_ext');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s2, 24, R.sp);
  a.sw(R.s3, 20, R.sp);
  a.sw(R.s4, 16, R.sp);
  // Map v1 (7..10) -> s1 = unlockBitMask (1,2,4,8), s2 = gameIdx (0 for 7/8, 2 for 9/10), s4 = medalMask (0x0400 Pros, 0x1C00 Bails)
  a.addiu(R.t0, R.v1, -7);
  a.sltiu(R.t1, R.t0, 4);
  a.beq(R.t1, R.zero, 'oimu_ext_no');
  a.addiu(R.s1, R.zero, 1);
  a.sllv(R.s1, R.s1, R.t0);        // bitmask = 1 << (uType - 7)
  a.andi(R.t2, R.t0, 1);
  a.beq(R.t2, R.zero, 'oimu_ext_mask_set');
  a.addiu(R.s4, R.zero, 0x0400);   // even (7=T1PROS, 9=T3PROS) -> 3 Golds mask (0x0400)
  a.addiu(R.s4, R.zero, 0x1C00);   // odd  (8=T1BAILS, 10=T3BAILS) -> 3 Any-Medals mask (0x1C00)
  a.label('oimu_ext_mask_set');
  a.sltiu(R.t1, R.t0, 2);
  a.bne(R.t1, R.zero, 'oimu_ext_lp_init');
  a.move(R.s2, R.zero);            // gameIdx = 0 (THPS1)
  a.addiu(R.s2, R.zero, 2);        // gameIdx = 2 (THPS3)

  a.label('oimu_ext_lp_init');
  a.la(R.s0, THPS3_ADDR.g_CampaignVidUnlocks);
  a.move(R.s3, R.zero);            // sk = 0..20
  a.label('oimu_ext_lp');
  a.addu(R.t0, R.s0, R.s3);
  a.lbu(R.t1, 0, R.t0);
  a.move(R.a0, R.s3);
  a.and(R.t1, R.t1, R.s1);
  a.bne(R.t1, R.zero, 'oimu_ext_yes');
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.nop();
  a.move(R.a0, R.v0);
  a.move(R.a1, R.s2);
  a.jal('Helper_CountGameMedals');
  a.move(R.a2, R.s4);
  a.slti(R.t0, R.v0, 3);
  a.beq(R.t0, R.zero, 'oimu_ext_yes');
  a.addiu(R.s3, R.s3, 1);
  a.slti(R.t0, R.s3, 21);
  a.bne(R.t0, R.zero, 'oimu_ext_lp');
  a.nop();

  a.label('oimu_ext_no');
  a.j('oimu_ext_epil');
  a.move(R.v0, R.zero);
  a.label('oimu_ext_yes');
  a.addiu(R.v0, R.zero, 1);
  a.label('oimu_ext_epil');
  a.lw(R.s4, 16, R.sp);
  a.lw(R.s3, 20, R.sp);
  a.lw(R.s2, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.addiu(R.sp, R.sp, 32);
  // Return directly to CMoviesMenu caller (+0x609C) by popping options.bin's 24B frame!
  a.lw(R.ra, 20, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  a.label('oimu_ret1_direct');
  a.lw(R.ra, 20, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.addiu(R.v0, R.zero, 1);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // ---- Thps3_HookRunPlaySelTabInit [jal @ 0x80082B80] ----
  //      Initializes g_PlaySelMedalTab = 0 (THPS1) on every entry to playsel.bin (1P & 2P)!
  a.label('Thps3_HookRunPlaySelTabInit');
  a.la(R.t0, THPS3_ADDR.g_PlaySelMedalTab);
  a.sw(R.zero, 0, R.t0);
  a.j(origTargets.runPlaySel);
  a.nop();

  // ---- Thps3_PlaySelHandleL1R1 [jal @ playsel.bin +0x0F8C] ----
  //      On entry: $v0 = padBase (0x800C08FC + activePlayerIdx * 364), MUST preserve $v0 & return PAD_CROSS in $v1!
  a.label('Thps3_PlaySelHandleL1R1');
  a.lbu(R.t0, 65, R.v0);           // PAD_L1 edge-pressed latch
  a.lbu(R.t1, 97, R.v0);           // PAD_R1 edge-pressed latch
  a.nop();
  a.or(R.t2, R.t0, R.t1);
  a.beq(R.t2, R.zero, 'pslr_done');
  a.sb(R.zero, 65, R.v0);          // clear both latches immediately (zero bounce!)
  a.sb(R.zero, 97, R.v0);

  a.la(R.t3, THPS3_ADDR.g_PlaySelMedalTab);
  a.lw(R.t4, 0, R.t3);
  a.addiu(R.t5, R.t3, 24);         // &g_CampaignTelemetry (0x800F27CC)
  a.beq(R.t1, R.zero, 'pslr_l1');
  a.addiu(R.t6, R.zero, 3);
  // R1: (tab + 1) % 3 -> THPS1(0) -> THPS2(1) -> THPS3(2) -> THPS1(0)
  a.lw(R.t7, 4, R.t5);
  a.addiu(R.t4, R.t4, 1);
  a.addiu(R.t7, R.t7, 1);
  a.sw(R.t7, 4, R.t5);
  a.slt(R.t8, R.t4, R.t6);
  a.bne(R.t8, R.zero, 'pslr_st');
  a.nop();
  a.j('pslr_st');
  a.move(R.t4, R.zero);

  // L1: (tab + 2) % 3 -> THPS1(0) -> THPS3(2) -> THPS2(1) -> THPS1(0)
  a.label('pslr_l1');
  a.lw(R.t7, 0, R.t5);
  a.addiu(R.t4, R.t4, 2);
  a.addiu(R.t7, R.t7, 1);
  a.sw(R.t7, 0, R.t5);
  a.slt(R.t8, R.t4, R.t6);
  a.bne(R.t8, R.zero, 'pslr_st');
  a.nop();
  a.addiu(R.t4, R.t4, -3);

  a.label('pslr_st');
  a.sw(R.t4, 0, R.t3);
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.v0, 16, R.sp);            // preserve padBase in v0!
  a.addiu(R.a0, R.zero, 144);
  a.addiu(R.a1, R.zero, 8192);
  a.jal(SYM.SFX_Play);
  a.move(R.a2, R.zero);
  a.lw(R.v0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.addiu(R.sp, R.sp, 24);

  a.label('pslr_done');
  a.lbu(R.v1, 49, R.v0);           // displaced lbu v1, 49(v0) (PAD_CROSS)
  a.nop();
  a.jr(R.ra);
  a.nop();

  // ---- Shared Helper: Helper_DrawThreeMedals($s2 = CMedalBox*, $s6 = offX, $s5 = offY, $a0 = gameIdx 0..2) -> $v0 = count ----
  a.label('Helper_DrawThreeMedals');
  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s3, 24, R.sp);
  a.sw(R.s4, 20, R.sp);
  a.sw(R.s7, 16, R.sp);
  a.move(R.s4, R.a0);              // gameIdx (0=THPS1, 1=THPS2, 2=THPS3)
  a.la(R.a0, SYM.g_Career);
  a.jal(SYM.GetSelectedSkaterIdx);
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.v0);
  a.move(R.s0, R.v0);              // skaterProg

  a.sll(R.t0, R.s4, 2);
  a.la(R.s3, 'CompLevelsByGame');
  a.addu(R.s3, R.s3, R.t0);
  a.move(R.s1, R.zero);            // slotOffX = 0, 68, 136
  a.move(R.s7, R.zero);            // earnedCount = 0
  a.addiu(R.t9, R.zero, 3);
  a.sw(R.t9, 12, R.sp);            // rem = 3

  a.label('dtm_lp');
  a.lbu(R.a1, 0, R.s3);
  a.move(R.a0, R.s0);
  a.jal(SYM.Entry_GetLevelFlags);
  a.addiu(R.s3, R.s3, 1);
  a.andi(R.t0, R.v0, 0x0400);
  a.beq(R.t0, R.zero, 'dtm_sil');
  a.andi(R.t0, R.v0, 0x0800);
  a.lw(R.a3, 168, R.s2);           // Gold sprite
  a.j('dtm_draw');
  a.addiu(R.s7, R.s7, 1);
  a.label('dtm_sil');
  a.beq(R.t0, R.zero, 'dtm_brz');
  a.andi(R.t0, R.v0, 0x1000);
  a.lw(R.a3, 172, R.s2);           // Silver sprite
  a.j('dtm_draw');
  a.addiu(R.s7, R.s7, 1);
  a.label('dtm_brz');
  a.beq(R.t0, R.zero, 'dtm_nx');
  a.nop();
  a.lw(R.a3, 176, R.s2);           // Bronze sprite
  a.addiu(R.s7, R.s7, 1);

  a.label('dtm_draw');
  a.beq(R.a3, R.zero, 'dtm_nx');
  a.lw(R.a1, 28, R.s2);
  a.lw(R.a2, 32, R.s2);
  a.move(R.a0, R.a3);
  a.addu(R.a1, R.a1, R.s6);
  a.lw(R.t0, 0, R.a3);
  a.addu(R.a1, R.a1, R.s1);
  a.lw(R.t9, 16, R.t0);            // vtable[4] = CSprite::Draw
  a.nop();
  a.jalr(R.ra, R.t9);
  a.addu(R.a2, R.a2, R.s5);

  a.label('dtm_nx');
  a.lw(R.t9, 12, R.sp);
  a.addiu(R.s1, R.s1, 68);
  a.addiu(R.t9, R.t9, -1);
  a.bne(R.t9, R.zero, 'dtm_lp');
  a.sw(R.t9, 12, R.sp);

  a.move(R.v0, R.s7);
  a.lw(R.s7, 16, R.sp);
  a.lw(R.s4, 20, R.sp);
  a.lw(R.s3, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.ra, 36, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  // ---- Thps3_PlaySelDrawMedalsAndTab [jal @ playsel.bin +0x634C] ----
  //      Draws the 3 real medals of g_PlaySelMedalTab + crisp unscaled s2font2.fnt labels:
  //      - "THPS1" / "THPS2" / "THPS3" centered in MEDALS header bar (x_rel=99, y_rel=25)
  //      - "0/3".."3/3" centered in recessed badge under "MEDALS" (x_rel=24, y_rel=49)
  //      - "L1" & "R1" centered directly above "MEDALS" (x_rel=28, y_rel=8 & 16)
  a.label('Thps3_PlaySelDrawMedalsAndTab');
  a.addiu(R.sp, R.sp, -48);
  a.sw(R.ra, 44, R.sp);
  a.sw(R.s0, 40, R.sp);
  a.sw(R.s1, 36, R.sp);
  a.la(R.t0, THPS3_ADDR.g_PlaySelMedalTab);
  a.lw(R.s1, 0, R.t0);             // tab (0=THPS1, 1=THPS2, 2=THPS3)
  a.nop();
  a.sltiu(R.t1, R.s1, 3);
  a.bne(R.t1, R.zero, 'psdmt_ok');
  a.nop();
  a.move(R.s1, R.zero);
  a.label('psdmt_ok');
  a.jal('Helper_DrawThreeMedals');
  a.move(R.a0, R.s1);              // returns v0 = earnedCount (0..3)

  // Format g_TabLabelBuf = "THPS1 0/3\0" + stack strings sp+20="THPS1\0", sp+28="0/3\0"
  a.la(R.t0, THPS3_ADDR.g_TabLabelBuf);
  a.addiu(R.t1, R.zero, 0x54);     // 'T'
  a.sb(R.t1, 0, R.t0);
  a.sb(R.t1, 20, R.sp);
  a.addiu(R.t1, R.zero, 0x48);     // 'H'
  a.sb(R.t1, 1, R.t0);
  a.sb(R.t1, 21, R.sp);
  a.addiu(R.t1, R.zero, 0x50);     // 'P'
  a.sb(R.t1, 2, R.t0);
  a.sb(R.t1, 22, R.sp);
  a.addiu(R.t1, R.zero, 0x53);     // 'S'
  a.sb(R.t1, 3, R.t0);
  a.sb(R.t1, 23, R.sp);
  a.addiu(R.t1, R.s1, 0x31);       // '1' + tab
  a.sb(R.t1, 4, R.t0);
  a.sb(R.t1, 24, R.sp);
  a.sb(R.zero, 25, R.sp);
  a.addiu(R.t1, R.zero, 0x20);     // ' '
  a.sb(R.t1, 5, R.t0);
  a.addiu(R.t1, R.v0, 0x30);       // '0' + earnedCount
  a.sb(R.t1, 6, R.t0);
  a.sb(R.t1, 28, R.sp);
  a.addiu(R.t1, R.zero, 0x2F);     // '/'
  a.sb(R.t1, 7, R.t0);
  a.sb(R.t1, 29, R.sp);
  a.addiu(R.t1, R.zero, 0x33);     // '3'
  a.sb(R.t1, 8, R.t0);
  a.sb(R.t1, 30, R.sp);
  a.sb(R.zero, 9, R.t0);
  a.sb(R.zero, 31, R.sp);

  // Resolve CPlaySel->font0 (s2font2.fnt) = *( *(s2 + 36) + 0xB4 ) - 0x2A0
  a.lw(R.t2, 36, R.s2);
  a.nop();
  a.beq(R.t2, R.zero, 'psdmt_ret');
  a.nop();
  a.lw(R.s0, 0xB4, R.t2);          // &CPlaySel->font2 (s2font3)
  a.nop();
  a.beq(R.s0, R.zero, 'psdmt_ret');
  a.addiu(R.s0, R.s0, -0x2A0);     // &CPlaySel->font0 (s2font2.fnt!)

  a.lw(R.t3, 4, R.s0);             // save old font->hAlign
  a.addiu(R.t4, R.zero, 1);        // 1 = center align
  a.sw(R.t3, 32, R.sp);
  a.sw(R.t4, 4, R.s0);

  // 1. "THPS1" / "THPS2" / "THPS3" centered in MEDALS header bar black slot (x_rel=99, y_rel=25)
  a.sw(R.zero, 16, R.sp);
  a.lw(R.a1, 28, R.s2);
  a.lw(R.a2, 32, R.s2);
  a.move(R.a0, R.s0);
  a.addu(R.a1, R.a1, R.s6);
  a.addu(R.a2, R.a2, R.s5);
  a.addiu(R.a1, R.a1, 99);
  a.addiu(R.a3, R.sp, 20);
  a.jal(SYM.CFont_DrawString);
  a.addiu(R.a2, R.a2, 25);

  // 2. "0/3".."3/3" centered in recessed black badge under "MEDALS" (x_rel=24, y_rel=49)
  a.sw(R.zero, 16, R.sp);
  a.lw(R.a1, 28, R.s2);
  a.lw(R.a2, 32, R.s2);
  a.move(R.a0, R.s0);
  a.addu(R.a1, R.a1, R.s6);
  a.addu(R.a2, R.a2, R.s5);
  a.addiu(R.a1, R.a1, 24);
  a.addiu(R.a3, R.sp, 28);
  a.jal(SYM.CFont_DrawString);
  a.addiu(R.a2, R.a2, 49);

  // 3. "L1" & "R1" centered directly above "MEDALS" (x_rel=28, y_rel=8 & 16)
  a.sw(R.zero, 16, R.sp);
  a.lw(R.a1, 28, R.s2);
  a.lw(R.a2, 32, R.s2);
  a.move(R.a0, R.s0);
  a.addu(R.a1, R.a1, R.s6);
  a.addu(R.a2, R.a2, R.s5);
  a.addiu(R.a1, R.a1, 28);
  a.la(R.a3, 'Str_L1Hint');
  a.jal(SYM.CFont_DrawString);
  a.addiu(R.a2, R.a2, 8);

  a.sw(R.zero, 16, R.sp);
  a.lw(R.a1, 28, R.s2);
  a.lw(R.a2, 32, R.s2);
  a.move(R.a0, R.s0);
  a.addu(R.a1, R.a1, R.s6);
  a.addu(R.a2, R.a2, R.s5);
  a.addiu(R.a1, R.a1, 28);
  a.la(R.a3, 'Str_R1Hint');
  a.jal(SYM.CFont_DrawString);
  a.addiu(R.a2, R.a2, 16);

  a.lw(R.t3, 32, R.sp);
  a.nop();
  a.sw(R.t3, 4, R.s0);

  a.label('psdmt_ret');
  a.lw(R.s1, 36, R.sp);
  a.lw(R.s0, 40, R.sp);
  a.lw(R.ra, 44, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 48);

  // ---- Thps3_PlaySelGetTabCash [jal @ playsel.bin +0x6494, delay: move s1, v0] ----
  //      On entry: $s1 = skaterProg; sets $a1 = tabEarnedCash, preserves $s0 & $s1!
  a.label('Thps3_PlaySelGetTabCash');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.la(R.t0, THPS3_ADDR.g_PlaySelMedalTab);
  a.lw(R.a1, 0, R.t0);
  a.move(R.a0, R.s1);
  a.jal('Helper_GetGameEarnedCash');
  a.nop();
  a.move(R.a1, R.v0);
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // ---- Helper_LevelSelActiveGame() -> $v0 = 0(THPS1) | 1(THPS2) | 2(THPS3) | -1(Crash Specials) ----
  a.label('Helper_LevelSelActiveGame');
  a.la(R.t0, THPS3_ADDR.Old_g_LevelSelCatState);
  a.lw(R.t1, 0, R.t0);             // 0=THPS2, 1=THPS1, 2=Crash, 3=THPS3
  a.nop();
  a.beq(R.t1, R.zero, 'lsag_ret');
  a.addiu(R.v0, R.zero, 1);        // Cat 0 -> game 1 (THPS2)
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t1, R.t2, 'lsag_ret');
  a.move(R.v0, R.zero);            // Cat 1 -> game 0 (THPS1)
  a.addiu(R.t2, R.zero, 3);
  a.beq(R.t1, R.t2, 'lsag_ret');
  a.addiu(R.v0, R.zero, 2);        // Cat 3 -> game 2 (THPS3)
  a.addiu(R.v0, R.zero, -1);       // Cat 2 -> Crash Specials (-1)
  a.label('lsag_ret');
  a.jr(R.ra);
  a.nop();

  // ---- Thps3_LevelSelDrawMedals [jal @ levelsel.bin +0x4614] ----
  a.label('Thps3_LevelSelDrawMedals');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.jal('Helper_LevelSelActiveGame');
  a.nop();
  a.bltz(R.v0, 'lsdm_ret');        // Crash Specials -> 0 medals!
  a.move(R.a0, R.v0);
  a.jal('Helper_DrawThreeMedals');
  a.nop();
  a.label('lsdm_ret');
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // ---- Thps3_LevelSelGetEarnedCash [jal @ levelsel.bin +0x475C, delay: move s1, v0] ----
  a.label('Thps3_LevelSelGetEarnedCash');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.jal('Helper_LevelSelActiveGame');
  a.nop();
  a.bltz(R.v0, 'lsgec_zero');
  a.move(R.a1, R.v0);
  a.jal('Helper_GetGameEarnedCash');
  a.move(R.a0, R.s1);
  a.j('lsgec_ret');
  a.move(R.a1, R.v0);
  a.label('lsgec_zero');
  a.move(R.a1, R.zero);
  a.label('lsgec_ret');
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // ---- Thps3_HookCreditsLoadPre [jal @ 0x80083400, delay: addiu a1, zero, 1] ----
  a.label('Thps3_HookCreditsLoadPre');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.a0, 16, R.sp);
  a.sw(R.a1, 12, R.sp);
  a.jal('Thps3_MusicLeaveQuad');
  a.move(R.a0, R.zero);
  a.jal(THPS3_ADDR.Old_Entry_BurstFree);
  a.nop();
  a.lw(R.a1, 12, R.sp);
  a.lw(R.a0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.j(SYM.CDWAD_LoadToNew);
  a.addiu(R.sp, R.sp, 24);

  // ---- Thps3_HookCreditsRun [jal @ 0x80083414, delay: move a3, zero] ----
  //      Starts THPS1 / THPS3 music when g_ActiveCreditsGame == 1 / 3 (leaves native @M COMPILED.XA for 0),
  //      runs credits.bin, and cleans up Quad-XA + BurstBuf + g_ActiveCreditsGame + g_PendingCredits on exit!
  a.label('Thps3_HookCreditsRun');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.a0, 24, R.sp);
  a.sw(R.a1, 20, R.sp);
  a.sw(R.a2, 16, R.sp);
  a.sw(R.a3, 12, R.sp);

  a.la(R.t0, THPS3_ADDR.g_CampaignTelemetry);
  a.lw(R.t1, 12, R.t0);
  a.la(R.t2, THPS3_ADDR.g_ActiveCreditsGame);
  a.addiu(R.t1, R.t1, 1);
  a.sw(R.t1, 12, R.t0);
  a.lw(R.t2, 0, R.t2);
  a.addiu(R.t3, R.zero, 1);
  a.beq(R.t2, R.zero, 'hcr_run');  // 0 = THPS2 -> native @M COMPILED.XA!
  a.addiu(R.t4, R.zero, 3);
  a.beq(R.t2, R.t3, 'hcr_m1');
  a.nop();
  a.bne(R.t2, R.t4, 'hcr_run');
  a.nop();
  a.jal('Thps3_MusicEnterThps3');
  a.nop();
  a.j('hcr_run');
  a.nop();
  a.label('hcr_m1');
  a.jal('Thps3_MusicEnterThps1');
  a.nop();

  a.label('hcr_run');
  a.lw(R.a3, 12, R.sp);
  a.lw(R.a2, 16, R.sp);
  a.lw(R.a1, 20, R.sp);
  a.lw(R.a0, 24, R.sp);
  a.jal(SYM.Overlay_Run);
  a.nop();

  a.jal('Thps3_MusicLeaveQuad');
  a.move(R.a0, R.zero);
  a.jal(THPS3_ADDR.Old_Entry_BurstFree);
  a.nop();
  a.la(R.t0, THPS3_ADDR.g_ActiveCreditsGame);
  a.sw(R.zero, 0, R.t0);
  a.sw(R.zero, 23168, R.gp);       // clear g_PendingCredits!

  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // ---- Thps3_SelectSkaterDeckGuard [jal @ 0x8008A5B8, delay: addu v1, s2, a1] ----
  //      Prevents 20-slot defaultDeck[s1] OOB read at 104(g_Career + s1*4) when Crash B. (s1 == 20) is selected!
  a.label('Thps3_SelectSkaterDeckGuard');
  a.sltiu(R.t8, R.s1, 20);
  a.beq(R.t8, R.zero, 'ssdg_cr');
  a.move(R.a0, R.zero);
  a.lw(R.a0, 104, R.v0);
  a.nop();
  a.label('ssdg_cr');
  a.jr(R.ra);
  a.nop();

  // ---- Thps3_ResetSingleSkaterAux [jal @ 0x80026F34, delay: sw a1, 60(sp)] ----
  //      When Career_ResetSkater($a0 = $s3 = skaterIdx) runs, clears that skater's ExtCareer,
  //      SpecialCareer, Thps3Career, g_CampaignVidUnlocks & g_GameCash, then tail-calls Career_GetSkaterProg!
  a.label('Thps3_ResetSingleSkaterAux');
  a.sltiu(R.t0, R.s3, 21);
  a.beq(R.t0, R.zero, 'rssa_tail');
  a.move(R.t1, R.s3);
  // Clear g_CampaignVidUnlocks[s3] & g_GameCash[0..2][s3]
  a.la(R.t2, THPS3_ADDR.g_CampaignVidUnlocks);
  a.addu(R.t2, R.t2, R.t1);
  a.sb(R.zero, 0, R.t2);
  a.sll(R.t3, R.t1, 2);
  a.la(R.t2, THPS3_ADDR.g_GameCash);
  a.addu(R.t2, R.t2, R.t3);
  a.sw(R.zero, 0, R.t2);           // THPS1 cash
  a.sw(R.zero, 96, R.t2);          // THPS2 cash (+24*4)
  a.sw(R.zero, 192, R.t2);         // THPS3 cash (+48*4)

  // Clear ExtCareer[s3] (100 B) or g_CrashExtCareer (0x800B86D8) for Slot 20
  a.addiu(R.t4, R.zero, 20);
  a.beq(R.t1, R.t4, 'rssa_cr_ext');
  a.nop();
  a.sll(R.t5, R.t1, 4);
  a.sll(R.t6, R.t1, 3);
  a.addu(R.t5, R.t5, R.t6);
  a.addu(R.t5, R.t5, R.t1);
  a.sll(R.t5, R.t5, 2);            // s3 * 100
  a.la(R.t2, THPS3_ADDR.Old_ExtCareer);
  a.j('rssa_clr_ext');
  a.addu(R.t2, R.t2, R.t5);
  a.label('rssa_cr_ext');
  a.la(R.t2, 0x800B86D8);
  a.label('rssa_clr_ext');
  a.addiu(R.t3, R.t2, 100);
  a.label('rssa_ext_lp');
  a.sw(R.zero, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t3, 'rssa_ext_lp');
  a.nop();

  // Clear SpecialCareer[0..9][s3] (stride 252 B) & Thps3Career[0..8][s3] (stride 252 B)
  a.sll(R.t5, R.t1, 3);
  a.sll(R.t6, R.t1, 2);
  a.addu(R.t5, R.t5, R.t6);        // s3 * 12
  a.la(R.t2, THPS3_ADDR.Old_SpecialCareer);
  a.addu(R.t2, R.t2, R.t5);
  a.addiu(R.t3, R.zero, 10);
  a.label('rssa_sp_lp');
  a.sw(R.zero, 0, R.t2);
  a.sw(R.zero, 4, R.t2);
  a.sw(R.zero, 8, R.t2);
  a.addiu(R.t3, R.t3, -1);
  a.bne(R.t3, R.zero, 'rssa_sp_lp');
  a.addiu(R.t2, R.t2, 252);

  a.la(R.t2, THPS3_ADDR.Thps3Career);
  a.addu(R.t2, R.t2, R.t5);
  a.addiu(R.t3, R.zero, 9);
  a.label('rssa_t3_lp');
  a.sw(R.zero, 0, R.t2);
  a.sw(R.zero, 4, R.t2);
  a.sw(R.zero, 8, R.t2);
  a.addiu(R.t3, R.t3, -1);
  a.bne(R.t3, R.zero, 'rssa_t3_lp');
  a.addiu(R.t2, R.t2, 252);

  a.label('rssa_tail');
  a.j(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.s3);

  const codeUsed = a.pc() - THPS3_ADDR.CodeBase;
  const codeMax = THPS3_ADDR.CodeEnd - THPS3_ADDR.CodeBase;
  if (codeUsed > codeMax) {
    throw new Error(`THPS3_CODE overflow: ${codeUsed} B > ${codeMax} B!`);
  }
  console.log(`  [ASM] THPS3_CODE  : 0x${THPS3_ADDR.CodeBase.toString(16)}..0x${a.pc().toString(16)} (${codeUsed} B / ${codeMax} B, livre: ${codeMax - codeUsed} B)`);
  a.padTo(THPS3_ADDR.CodeEnd);
  return a.emit();
}

// ============================================================================
// 3. Apply Surgical 39-Level THPS3 Add-On to Buffers (slusBuf, voicesBuf)
//    Note: ZERO changes required to CD.HED, CD.WAD, THPS1.WAD, or CRASHMUS.XA!
// ============================================================================
function applyThps3EngineAddon(slusBuf, voicesBuf, opts = {}) {
  const thps3Manifest = JSON.parse(fs.readFileSync(THPS3_MANIFEST_PATH, 'utf8'));
  const thps3MusManifest = JSON.parse(fs.readFileSync(THPS3_MUS_MANIFEST_PATH, 'utf8'));
  const thps1MusManifest = JSON.parse(fs.readFileSync(THPS1_MUS_MANIFEST_PATH, 'utf8'));
  const campaignVidsManifest = JSON.parse(fs.readFileSync(CAMPAIGN_VIDEOS_MANIFEST_PATH, 'utf8'));

  if (!Array.isArray(thps3Manifest.levels) || thps3Manifest.levels.length !== 9) {
    throw new Error(`thps3_manifest.json invalido: esperadas 9 fases`);
  }
  if (!Array.isArray(thps3MusManifest.tracks) || thps3MusManifest.tracks.length !== 12) {
    throw new Error(`thps3_music_manifest.json invalido: esperadas 12 faixas`);
  }
  if (!Array.isArray(thps1MusManifest.tracks) || thps1MusManifest.tracks.length !== 10) {
    throw new Error(`thps1_music_manifest.json invalido: esperadas 10 faixas`);
  }
  if (!Array.isArray(campaignVidsManifest.videos) || campaignVidsManifest.videos.length !== 4) {
    throw new Error(`campaign_videos_manifest.json invalido: esperados 4 videos`);
  }
  if (voicesBuf.length % 2048 !== 0) {
    throw new Error(`VOICES.DAT nao e multiplo de 2048 B (${voicesBuf.length})`);
  }

  // Guard against double-application (check HeapStartPtr @ 0x800E2674)
  const curHeapStart = slusBuf.readUInt32LE(r2f(0x800E2674));
  if (curHeapStart === THPS3_ADDR.NewHeapStart) {
    throw new Error(`SLUS_010.66 ja possui THPS3 Add-On aplicado (HeapStart=0x${curHeapStart.toString(16)})! Parta de um build 30-fases limpo.`);
  }
  if (curHeapStart !== 0x800F1800) {
    throw new Error(`HeapStartPtr inesperado @ 0x800E2674: 0x${curHeapStart.toString(16)} (esperado 0x800F1800)`);
  }

  const slusOut = Buffer.from(slusBuf);
  const oldVoicesSectors = voicesBuf.length / 2048;
  const extBuf = Buffer.alloc(THPS3_ADDR.ExtBytes, 0); // 14 sectors -> RAM 0x800F1800..0x800F87FF
  const voicesBoot = Buffer.from(voicesBuf.subarray(0, 30 * 2048)); // RAM 0x800E2800..0x800F17FF

  const vOff = ram => ram - VOICES_RAM_BASE;
  const eOff = ram => ram - THPS3_ADDR.ExtBase;

  function writeUnified(ram, srcBuf) {
    for (let i = 0; i < srcBuf.length; i++) {
      const a = ram + i;
      if (a >= VOICES_RAM_BASE && a < 0x800F1800) {
        voicesBoot[a - VOICES_RAM_BASE] = srcBuf[i];
      } else if (a >= THPS3_ADDR.ExtBase && a < THPS3_ADDR.NewHeapStart) {
        extBuf[a - THPS3_ADDR.ExtBase] = srcBuf[i];
      } else {
        throw new Error(`writeUnified out of bounds: 0x${a.toString(16)}`);
      }
    }
  }

  // --- Capture original targets BEFORE patching trampolines ---
  const origPsxUploadCall = decodeJumpTarget(slusOut.readUInt32LE(r2f(0x8006833C)));
  const origTargets = {
    cdWadFallback:       decodeJumpTarget(voicesBoot.readUInt32LE(vOff(0x800EA000))),
    cdWadCrashIntercept: decodeJumpTarget(slusOut.readUInt32LE(r2f(0x800B8A08))),
    careerResetAux:      decodeJumpTarget(voicesBoot.readUInt32LE(vOff(0x800EA0C8))),
    compLoadBmp:         decodeJumpTarget(voicesBoot.readUInt32LE(vOff(0x800EA068))),
    collectCash:         decodeJumpTarget(voicesBoot.readUInt32LE(vOff(0x800E3810))),
    lulaoSyncStrings:    decodeJumpTarget(voicesBoot.readUInt32LE(vOff(0x800E3800))),
    spawnLetter:         decodeJumpTarget(slusOut.readUInt32LE(r2f(0x80035D68))),
    psxUpload:           origPsxUploadCall,
    psxParseAndUpload:   0x80067F2C,
    crashGoalPickup:     decodeJumpTarget(slusOut.readUInt32LE(r2f(0x80036858))),
    secretGemCollect:    decodeJumpTarget(slusOut.readUInt32LE(r2f(0x800367E4))),
    runPlaySel:          decodeJumpTarget(slusOut.readUInt32LE(r2f(0x80082B80))),
  };
  const origSlusPath = path.join(ROOT, 'originals_backup', 'SLUS_010.66');
  if (fs.existsSync(origSlusPath)) {
    const origSlus = fs.readFileSync(origSlusPath);
    origTargets.psxParseAndUpload = decodeJumpTarget(origSlus.readUInt32LE(r2f(0x8006833C)));
  }

  console.log('\n=== Aplicando THPS3 39-Level Engine Add-On + Isolamento Absoluto de Campanhas (MIPS R3000A) ===');
  console.log(`  [INFO] Orig targets: CdWadFb=0x${origTargets.cdWadFallback.toString(16)} CrashInt=0x${origTargets.cdWadCrashIntercept.toString(16)} RunPlaySel=0x${origTargets.runPlaySel.toString(16)}`);

  // --- Step 1: Relocate Thps1StringsSpill4 (trimmed non-zero bytes -> Spill4RelocBase) ---
  const SPILL4_OLD = 0x800F0B98;
  const SPILL4_RAW = voicesBoot.subarray(vOff(SPILL4_OLD), vOff(0x800F1800));
  let spillLastNz = SPILL4_RAW.length - 1;
  while (spillLastNz > 0 && SPILL4_RAW[spillLastNz] === 0) spillLastNz--;
  const spillUsedLen = Math.min(SPILL4_RAW.length, spillLastNz + 2); // include trailing NUL
  const spillCap = THPS3_ADDR.Thps3StringsStart - THPS3_ADDR.Spill4RelocBase;
  if (spillUsedLen > spillCap) {
    throw new Error(`Thps1StringsSpill4 overflow: ${spillUsedLen} B > ${spillCap} B!`);
  }
  const SPILL4_DELTA = (THPS3_ADDR.Spill4RelocBase - SPILL4_OLD) >>> 0;
  SPILL4_RAW.copy(extBuf, eOff(THPS3_ADDR.Spill4RelocBase), 0, spillUsedLen);
  voicesBoot.fill(0, vOff(SPILL4_OLD), vOff(0x800F1800));

  let spillRelocs = 0;
  const relocRegions = [
    [0x800E8000, 0x800E84A0], // Thps1GapList + SpecialNpcModelTable
    [0x800EB300, 0x800EB318], // LevelSelPromptCfg
    [0x800EE000, 0x800F0B98], // ExtLevelTable[0..29]
  ];
  for (const [rs, re] of relocRegions) {
    for (let ram = rs; ram < re; ram += 4) {
      const val = voicesBoot.readUInt32LE(vOff(ram));
      if (val >= SPILL4_OLD && val < SPILL4_OLD + spillUsedLen) {
        voicesBoot.writeUInt32LE((val + SPILL4_DELTA) >>> 0, vOff(ram));
        spillRelocs++;
      } else if (val >= SPILL4_OLD + spillUsedLen && val < 0x800F1800) {
        throw new Error(`Spill4 ptr points into trimmed zero zone: 0x${val.toString(16)} @ 0x${ram.toString(16)}`);
      }
    }
  }
  console.log(`  [RELOC] Thps1StringsSpill4 (${spillUsedLen}/${spillCap} B -> 0x${THPS3_ADDR.Spill4RelocBase.toString(16)}): ${spillRelocs} ponteiros relocados!`);

  // --- Step 2: String Interner inside g_Thps3Strings (0x800F7128..0x800F87FF = 5,848 B) ---
  const strMap = new Map();
  let strCursor = THPS3_ADDR.Thps3StringsStart;
  function internStr(s) {
    if (s === null || s === undefined) return 0;
    if (strMap.has(s)) return strMap.get(s);
    const raw = Buffer.from(s + '\0', 'latin1');
    if (strCursor + raw.length > THPS3_ADDR.NewHeapStart) {
      throw new Error(`THPS3 string pool overflow at "${s}" (cur=0x${strCursor.toString(16)})`);
    }
    const addr = strCursor;
    raw.copy(extBuf, eOff(addr));
    strCursor += raw.length;
    strMap.set(s, addr);
    return addr;
  }

  const strAddrs = {
    thps3WadPath: internStr('\\THPS3.WAD;1'),
    thps3MusPath: internStr('\\THPS3MUS.XA;1'),
    pThps2:       internStr('CIMA: THPS1 - BAIXO: THPS3'),
    pThps1:       internStr('THPS1 - BAIXO: FASES THPS2'),
    pCap:         internStr('SELECT'),
    empty:        internStr(''),
  };

  // --- Step 3: Populate ExtLevelTable[30..38] with Isolated THPS3 Progression & Authentic Comp Prizes! ---
  const tplNormal = Buffer.from(voicesBoot.subarray(vOff(THPS3_ADDR.ExtLevelTable + 0 * 0x174), vOff(THPS3_ADDR.ExtLevelTable + 1 * 0x174)));
  const tplComp   = Buffer.from(voicesBoot.subarray(vOff(THPS3_ADDR.ExtLevelTable + 2 * 0x174), vOff(THPS3_ADDR.ExtLevelTable + 3 * 0x174)));

  const THPS3_TUNE = [
    { p1: -24000, p2: -36000, f24: [16500, 5800, 2500], cashReq: 0,    medalsReq: 0 }, // 30 Foundry (UNLOCKED AT START!)
    { p1: -32000, p2: -38000, f24: [13500, 4800, 2200], cashReq: 600,  medalsReq: 0 }, // 31 Los Angeles ($600 THPS3 cash)
    { p1: -32000, p2: -36000, f24: [1500,  1000,  500], cashReq: 1800, medalsReq: 0 }, // 32 Rio [Comp 1: Gold $1500, Silver $1000, Bronze $500]
    { p1: -30000, p2: -38000, f24: [16500, 5800, 2500], cashReq: 0,    medalsReq: 1 }, // 33 Suburbia (1 THPS3 Medal)
    { p1: -36000, p2: -38000, f24: [14500, 5200, 2400], cashReq: 3800, medalsReq: 0 }, // 34 Airport ($3,800 THPS3 cash)
    { p1: -28000, p2: -36000, f24: [2500,  1500, 1000], cashReq: 5400, medalsReq: 0 }, // 35 Skater Island [Comp 2: $2500/$1500/$1000]
    { p1: -34000, p2: -38000, f24: [15000, 5400, 2400], cashReq: 0,    medalsReq: 2 }, // 36 Canada (2 THPS3 Medals)
    { p1: -28000, p2: -36000, f24: [5000,  3000, 2000], cashReq: 7500, medalsReq: 0 }, // 37 Tokyo [Comp 3: $5000/$3000/$2000]
    { p1: -24000, p2: -36000, f24: [16500, 5800, 2500], cashReq: 0,    medalsReq: 3 }, // 38 Downhill Bonus (3 THPS3 Medals!)
  ];

  for (const lv of thps3Manifest.levels) {
    const d = lv.def;
    const entry = Buffer.from(lv.isComp ? tplComp : tplNormal);
    const globe = THPS3_GLOBE_COORDS[lv.idx];
    const tune = THPS3_TUNE[lv.idx];

    entry.writeUInt32LE(internStr(d.name) >>> 0,       0x00);
    entry.writeUInt32LE(internStr(d.city) >>> 0,       0x04);
    entry.writeUInt32LE(internStr(d.shortName) >>> 0,  0x08);
    entry.writeUInt32LE(d.isComp >>> 0,                0x0C);
    entry.writeUInt32LE(0,                             0x10);
    entry.writeUInt32LE(internStr(d.trgBase) >>> 0,    0x14);
    entry.writeUInt32LE(d.scores[0] >>> 0,             0x18);
    entry.writeUInt32LE(d.scores[1] >>> 0,             0x1C);
    entry.writeUInt32LE(d.scores[2] >>> 0,             0x20);
    entry.writeUInt32LE(tune.f24[0] >>> 0,             0x24);
    entry.writeUInt32LE(tune.f24[1] >>> 0,             0x28);
    entry.writeUInt32LE(tune.f24[2] >>> 0,             0x2C);
    entry.writeUInt32LE(internStr(lv.rendBmp) >>> 0,   0x30);
    entry.writeUInt32LE(0,                             0x34); // videoSlot = 0 (static instant t3rend BMP, NEVER 250!)
    entry.writeUInt32LE(globe.lon >>> 0,               0x38);
    entry.writeInt32LE(globe.lat,                      0x3C);
    entry.writeUInt32LE(internStr(lv.levlBmp) >>> 0,   0x40);
    entry.writeUInt32LE(tune.cashReq >>> 0,            0x44); // isolated THPS3 cashReq
    entry.writeUInt32LE(tune.medalsReq >>> 0,          0x48); // isolated THPS3 medalsReq (0..3)
    entry.writeUInt32LE(d.isComp ? 1 : 0,              0x4C);
    entry.writeInt32LE(tune.p1,                        0x50);
    entry.writeInt32LE(tune.p2,                        0x54); // safe 2P primBufDelta
    entry.writeUInt32LE(0,                             0x58);
    entry.writeUInt32LE(0,                             0x5C);
    entry.writeInt32LE(-18,                            0x60);
    entry.writeUInt32LE(0,                             0x64);
    entry.writeUInt32LE(0,                             0x68);
    entry.writeUInt32LE(0,                             0x6C);
    entry.writeUInt32LE(0,                             0x70);
    entry.writeUInt32LE(0,                             0x74);
    entry.writeUInt32LE(d.gapMin >>> 0,                0x78);
    entry.writeUInt32LE(d.gapMax >>> 0,                0x7C);
    entry.writeUInt32LE(0x800BA174,                    0x170); // valid THPS2 tip string array!

    for (let g = 0; g < 10; g++) {
      const gf = 0x80 + g * 24;
      const gd = d.goals[g];
      if (!d.isComp && gd) {
        entry.writeUInt32LE(gd.type >>> 0, gf + 0);
        entry.writeUInt32LE(gd.param >>> 0, gf + 4);
        entry.writeUInt32LE((gd.str1 ? internStr(gd.str1) : 0) >>> 0, gf + 8);
        entry.writeUInt32LE(gd.reward >>> 0, gf + 12);
        entry.writeUInt32LE(internStr(gd.desc || '') >>> 0, gf + 16);
        entry.writeUInt32LE(0, gf + 20);
      } else {
        entry.writeUInt32LE(0, gf + 0);
        entry.writeUInt32LE(10000000, gf + 4);
        entry.writeUInt32LE(0, gf + 8);
        entry.writeUInt32LE(1000, gf + 12);
        entry.writeUInt32LE(strAddrs.empty >>> 0, gf + 16);
        entry.writeUInt32LE(0, gf + 20);
      }
    }

    writeUnified(THPS3_ADDR.ExtLevelTable + lv.id2 * 0x174, entry);
  }

  // --- Step 4: Extended Light[39] & HighScore[28] (11..38) in extBuf; save oldShadow[30] for Step 5 ---
  voicesBoot.copy(extBuf, eOff(THPS3_ADDR.ExtLightTable39), vOff(0x800E715C), vOff(0x800E715C + 30 * 52));
  const oldShadow = Buffer.from(voicesBoot.subarray(vOff(0x800E7774), vOff(0x800E7774 + 30 * 16)));
  voicesBoot.copy(extBuf, eOff(THPS3_ADDR.ExtSkyTable39),   vOff(0x800E7954), vOff(0x800E7954 + 19 * 64));

  for (const lv of thps3Manifest.levels) {
    const lBuf = Buffer.from(lv.def.lightHex, 'hex');
    lBuf.copy(extBuf, eOff(THPS3_ADDR.ExtLightTable39 + lv.id2 * 52));
    const hsBase = eOff(THPS3_ADDR.ExtSkyTable39 + (lv.id2 - 11) * 64);
    for (let r = 0; r < 8; r++) {
      extBuf[hsBase + r * 8 + 0] = 0x4E; // 'N'
      extBuf[hsBase + r * 8 + 1] = 0x45; // 'E'
      extBuf[hsBase + r * 8 + 2] = 0x56; // 'V'
      extBuf[hsBase + r * 8 + 3] = 0x00;
      extBuf.writeUInt32LE((8 - r) * 1000, hsBase + r * 8 + 4);
    }
  }

  // --- Step 5: Reuse Freed 0x800E715C..0x800E7F23 for Thps3Career[9][21], DisplayOrder39, SlotOfLevel39,
  //             LevelBmpSecTable39, ExtShadowTable39, Thps3MusTable[12], Thps3MusExtState, LevelSelPromptCfg4 ---
  const oldBmpSec = Buffer.from(voicesBoot.subarray(vOff(0x800E7EAC), vOff(0x800E7EAC + 30 * 4)));
  const oldDisp   = Buffer.from(voicesBoot.subarray(vOff(0x800E7E14), vOff(0x800E7E14 + 30 * 4)));
  const oldSlot   = Buffer.from(voicesBoot.subarray(vOff(0x800E7E8C), vOff(0x800E7E8C + 30)));
  voicesBoot.fill(0, vOff(0x800E715C), vOff(0x800E7F24)); // clean slate (zeroes Thps3Career[9][21] too!)

  oldDisp.copy(voicesBoot, vOff(THPS3_ADDR.DisplayOrderWords39));
  oldSlot.copy(voicesBoot, vOff(THPS3_ADDR.SlotOfLevel39));
  oldBmpSec.copy(voicesBoot, vOff(THPS3_ADDR.LevelBmpSecTable39));
  oldShadow.copy(voicesBoot, vOff(THPS3_ADDR.ExtShadowTable39));
  for (let i = 0; i < 9; i++) {
    const id = 30 + i;
    voicesBoot.writeUInt32LE(id >>> 0, vOff(THPS3_ADDR.DisplayOrderWords39 + id * 4));
    voicesBoot.writeUInt8(id & 0xFF,   vOff(THPS3_ADDR.SlotOfLevel39 + id));
    const lv = thps3Manifest.levels[i];
    const sBuf = Buffer.from(lv.def.shadowHex, 'hex');
    sBuf.copy(voicesBoot, vOff(THPS3_ADDR.ExtShadowTable39 + id * 16));
    const rEnt = thps3Manifest.entries.find(e => e.name === lv.rendBmp);
    const lEnt = thps3Manifest.entries.find(e => e.name === lv.levlBmp);
    if (!rEnt || !lEnt || rEnt.relSector >= 16384 || lEnt.relSector >= 16384) {
      throw new Error(`THPS3 BMP relSector invalido para ${lv.name}`);
    }
    voicesBoot.writeUInt16LE((0xC000 | rEnt.relSector) & 0xFFFF, vOff(THPS3_ADDR.LevelBmpSecTable39 + id * 4 + 0));
    voicesBoot.writeUInt16LE((0xC000 | lEnt.relSector) & 0xFFFF, vOff(THPS3_ADDR.LevelBmpSecTable39 + id * 4 + 2));
  }

  // Write Thps3MusTable[12], Thps3MusExtState (32 B), LevelSelPromptCfg4[5] (40 B) into freed 0x800E7E08..0x800E7E7F!
  for (let i = 0; i < 12; i++) {
    voicesBoot.writeUInt32LE(thps3MusManifest.tracks[i].packedU32 >>> 0, vOff(THPS3_ADDR.Thps3MusTable + i * 4));
  }
  voicesBoot.writeUInt32LE(0,  vOff(THPS3_ADDR.Thps3MusExtState + 0));  // thps3BaseLba (set at boot)
  voicesBoot.writeUInt32LE(0,  vOff(THPS3_ADDR.Thps3MusExtState + 4));  // thps3MusBaseLba (set at boot)
  voicesBoot.writeInt32LE(-1,  vOff(THPS3_ADDR.Thps3MusExtState + 8));  // thps3LastTrack = -1
  voicesBoot.writeUInt32LE(0,  vOff(THPS3_ADDR.Thps3MusExtState + 12)); // thps3PickCount = 0
  voicesBoot.writeUInt32LE(30, vOff(THPS3_ADDR.Thps3MusExtState + 16)); // savedThps3Lv = 30 (Foundry!)
  voicesBoot.writeUInt32LE(0,  vOff(THPS3_ADDR.Thps3MusExtState + 20)); // thps1MusBaseLba (set at boot)
  voicesBoot.writeInt32LE(-1,  vOff(THPS3_ADDR.Thps3MusExtState + 24)); // thps1LastTrack = -1
  voicesBoot.writeUInt8(0,     vOff(THPS3_ADDR.Thps3MusExtState + 28)); // jukeboxPoolMode = 0
  voicesBoot.writeInt8(-1,     vOff(THPS3_ADDR.Thps3MusExtState + 29)); // menuLastIdx = -1
  voicesBoot.writeUInt16LE(0,  vOff(THPS3_ADDR.Thps3MusExtState + 30)); // menuPickCount = 0

  // Place compact THPS3 Competition, Downhill Splash, HUD & long Prompt strings into freed 164 B slack @ 0x800E7E80..0x800E7F24!
  let auxCur = THPS3_ADDR.Thps3AuxStringsBase;
  function putAuxStr(s) {
    const raw = Buffer.from(s + '\0', 'latin1');
    if (auxCur + raw.length > THPS3_ADDR.Thps3AuxStringsEnd) {
      throw new Error(`Thps3AuxStrings overflow at "${s}" (cur=0x${auxCur.toString(16)})`);
    }
    const addr = auxCur;
    raw.copy(voicesBoot, vOff(addr));
    auxCur += raw.length;
    return addr;
  }
  strAddrs.t3comp0     = putAuxStr('t3comp0.bmp');
  strAddrs.t3comp1     = putAuxStr('t3comp1.bmp');
  strAddrs.t3comp2     = putAuxStr('t3comp2.bmp');
  strAddrs.t3dnhl      = putAuxStr('t3dnhl.bmp');
  strAddrs.t3NewDeck   = putAuxStr('NEW DECK!!!');
  strAddrs.t3StatPoint = putAuxStr('STAT POINT!!!');
  strAddrs.t3AllStats  = putAuxStr('ALL STATS & DECK!');
  strAddrs.pSpec       = putAuxStr('ESPECIAIS - CIMA: FASES THPS3');
  strAddrs.pThps3      = putAuxStr('THPS3 - CIMA:THPS2 - BAIXO:ESPEC.');

  const pOff = vOff(THPS3_ADDR.LevelSelPromptCfg4);
  voicesBoot.writeUInt32LE(((201 << 16) | 150) >>> 0, pOff + 0);  voicesBoot.writeUInt32LE(strAddrs.pThps2 >>> 0, pOff + 4);
  voicesBoot.writeUInt32LE(((201 << 16) | 158) >>> 0, pOff + 8);  voicesBoot.writeUInt32LE(strAddrs.pThps1 >>> 0, pOff + 12);
  voicesBoot.writeUInt32LE(((201 << 16) | 146) >>> 0, pOff + 16); voicesBoot.writeUInt32LE(strAddrs.pSpec  >>> 0, pOff + 20);
  voicesBoot.writeUInt32LE(((220 << 16) | 67)  >>> 0, pOff + 24); voicesBoot.writeUInt32LE(strAddrs.pCap   >>> 0, pOff + 28);
  voicesBoot.writeUInt32LE(((201 << 16) | 124) >>> 0, pOff + 32); voicesBoot.writeUInt32LE(strAddrs.pThps3 >>> 0, pOff + 36);

  // --- Step 6: Populate g_Thps3Hed (104 THPS3.WAD entries + 0 terminator) & ExtMovieTable[0..39] ---
  let hOff = eOff(THPS3_ADDR.Thps3Hed);
  const hedMaxEnd = eOff(THPS3_ADDR.ExtMovieTable);
  if (hOff + thps3Manifest.entries.length * 12 + 4 > hedMaxEnd) {
    throw new Error(`g_Thps3Hed overflow: ${thps3Manifest.entries.length} entries > capacity ${(hedMaxEnd - hOff - 4) / 12}`);
  }
  for (const e of thps3Manifest.entries) {
    extBuf.writeUInt32LE(e.hash >>> 0, hOff + 0);
    extBuf.writeUInt32LE(e.relOffset >>> 0, hOff + 4);
    extBuf.writeUInt32LE(e.size >>> 0, hOff + 8);
    hOff += 12;
  }
  extBuf.writeUInt32LE(0, hOff);

  // Pre-seed ExtMovieTable[0..34] from SLUS 0x800C1CB4 (Thps3_BootInit overwrites [0..34] after Movies_Init resolves LBAs!)
  // and build ExtMovieTable[35..38] (T1PROS=35, T1BAILS=36, T3PROS=37, T3BAILS=38) + [39] zero terminator!
  slusOut.copy(extBuf, eOff(THPS3_ADDR.ExtMovieTable), r2f(0x800C1CB4), r2f(0x800C1CB4 + 35 * 36));
  const NEW_MOVIE_SPECS = [
    { idx: 35, name: 'T1PROS.STR',  path: '\\T1PROS.STR;1',  title: 'THPS 1: Pros',  uType: 7  },
    { idx: 36, name: 'T1BAILS.STR', path: '\\T1BAILS.STR;1', title: 'THPS 1: Bails', uType: 8  },
    { idx: 37, name: 'T3PROS.STR',  path: '\\T3PROS.STR;1',  title: 'THPS 3: Pros',  uType: 9  },
    { idx: 38, name: 'T3BAILS.STR', path: '\\T3BAILS.STR;1', title: 'THPS 3: Bails', uType: 10 },
  ];
  for (const mv of NEW_MOVIE_SPECS) {
    const vInfo = campaignVidsManifest.videos.find(v => v.name === mv.name);
    if (!vInfo || vInfo.encodedFrames < vInfo.slusFrames) {
      throw new Error(`Video ausente ou invalido em campaign_videos_manifest.json: ${mv.name}`);
    }
    const mOff = eOff(THPS3_ADDR.ExtMovieTable + mv.idx * 36);
    extBuf.writeUInt32LE(internStr(mv.path) >>> 0,  mOff + 0x00); // filePathPtr
    extBuf.writeUInt32LE(internStr(mv.title) >>> 0, mOff + 0x04); // titlePtr (Options -> Movies!)
    extBuf.writeUInt16LE(mv.uType & 0xFFFF,         mOff + 0x08); // uType (7..10)
    extBuf.writeUInt16LE(320,                       mOff + 0x0A); // width = 320
    extBuf.writeUInt16LE(240,                       mOff + 0x0C); // height = 240
    extBuf.writeUInt16LE(vInfo.slusFrames & 0xFFFF, mOff + 0x0E); // num_frames (<= encodedFrames!)
    extBuf.writeUInt32LE(0x00025800,                mOff + 0x10); // vlcBufSize = 153,600 B
    extBuf.writeUInt32LE(0x00000030,                mOff + 0x14); // field14 = 48
    extBuf.writeUInt32LE(0x00000001,                mOff + 0x18); // file/chan = 1
    extBuf.writeUInt32LE(0x00000001,                mOff + 0x1C); // startLba (resolved at boot by Thps3_BootInit!)
    extBuf.writeUInt32LE(0x00000080,                mOff + 0x20); // ringSec = 128
  }
  extBuf.fill(0, eOff(THPS3_ADDR.ExtMovieTable + 39 * 36), eOff(THPS3_ADDR.ExtMovieTable + 40 * 36));

  // --- Step 7: Populate g_Thps3GapList (ALL 237 authentic THPS3 Gaps + sentinel -1) ---
  let gOff = eOff(THPS3_ADDR.Thps3GapList);
  for (const g of thps3Manifest.gaps) {
    extBuf.writeUInt16LE(g.f0 & 0xFFFF,  gOff + 0);
    extBuf.writeUInt16LE(g.gt & 0xFFFF,  gOff + 2);
    extBuf.writeInt16LE(g.gapId,         gOff + 4);
    extBuf.writeUInt16LE(g.pts & 0xFFFF, gOff + 6);
    extBuf.writeUInt32LE(internStr(g.name) >>> 0, gOff + 8);
    gOff += 12;
  }
  extBuf.writeUInt16LE(0, gOff + 0);
  extBuf.writeUInt16LE(0, gOff + 2);
  extBuf.writeInt16LE(-1, gOff + 4);
  extBuf.writeUInt16LE(0, gOff + 6);
  extBuf.writeUInt32LE(0, gOff + 8);

  // --- Step 8: Assemble THPS3_CODE & BootLoadThps3Ext ---
  const thps3CodeBuf = assembleThps3Code({ origTargets, strAddrs, thps3MusManifest, thps1MusManifest });
  thps3CodeBuf.copy(extBuf, eOff(THPS3_ADDR.CodeBase));

  const bootStubBuf = assembleBootLoadThps3Ext(oldVoicesSectors);
  bootStubBuf.copy(voicesBoot, vOff(THPS3_ADDR.BootLoadThps3Ext));

  // --- Step 9: Patch SLUS_010.66 Trampolines, Relocated Light/Shadow/MovieTable/HeapStart & Frontend primBufSize ---
  slusOut.writeUInt32LE(THPS3_ADDR.NewHeapStart >>> 0, r2f(0x800E2674));
  {
    const { hi, lo } = splitHiLo(THPS3_ADDR.NewHeapStart);
    slusOut.writeUInt32LE(((0x3C040000 | hi) >>> 0), r2f(0x800A294C)); // PsyQ InitHeap lui
    slusOut.writeUInt32LE(((0x24840000 | lo) >>> 0), r2f(0x800A2950)); // PsyQ InitHeap addiu -> 0x800F8800!
  }
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.BootLoadThps3Ext), r2f(0x800E2710));

  // Frontend primBufSize: 40,000 / 60,000 (State 18 Credits @ 0x800833E8!) -> 28,000!
  for (const fePrimAddr of [0x800828C0, 0x800830A4, 0x800833E8, 0x80083424, 0x80083938]) {
    const cur = slusOut.readUInt32LE(r2f(fePrimAddr));
    if (cur !== 0x34049C40 && cur !== 0x3404EA60 && cur !== 0x34046D60) {
      throw new Error(`Frontend primBufSize inesperado @ 0x${fePrimAddr.toString(16)}: 0x${cur.toString(16)}`);
    }
    slusOut.writeUInt32LE(0x34046D60, r2f(fePrimAddr)); // ori a0, zero, 28000
  }

  // LightTable39, ShadowTable39, & ExtMovieTable Runtime Relocations
  {
    const { hi, lo } = splitHiLo(THPS3_ADDR.ExtLightTable39);
    slusOut.writeUInt32LE(((0x3C040000 | hi) >>> 0), r2f(0x800484AC));
    slusOut.writeUInt32LE(((0x24840000 | lo) >>> 0), r2f(0x800484B8));
  }
  {
    const { hi, lo } = splitHiLo(THPS3_ADDR.ExtShadowTable39);
    slusOut.writeUInt32LE(((0x3C090000 | hi) >>> 0), r2f(0x8004907C));
    slusOut.writeUInt32LE(((0x25230000 | lo) >>> 0), r2f(0x80049088));
    slusOut.writeUInt32LE(((0x25240000 | lo) >>> 0), r2f(0x800490E0));
  }
  {
    const { hi: mHi, lo: mLo } = splitHiLo(THPS3_ADDR.ExtMovieTable);
    slusOut.writeUInt32LE(((0x3C030000 | mHi) >>> 0), r2f(0x8007A8B0));
    slusOut.writeUInt32LE(((0x24630000 | mLo) >>> 0), r2f(0x8007A8B4));
    slusOut.writeUInt32LE(((0x3C060000 | mHi) >>> 0), r2f(0x8007AD80));
    slusOut.writeUInt32LE(((0x3C060000 | mHi) >>> 0), r2f(0x8007AD9C));
    slusOut.writeUInt32LE(((0x24C80000 | mLo) >>> 0), r2f(0x8007ADA0));
    slusOut.writeUInt32LE(((0x24C30000 | mLo) >>> 0), r2f(0x8007ADF0));
    slusOut.writeUInt32LE(((0x24C30000 | mLo) >>> 0), r2f(0x8007ADFC));
    slusOut.writeUInt32LE(((0x3C040000 | mHi) >>> 0), r2f(0x8007AE90));
    slusOut.writeUInt32LE(((0x24840000 | mLo) >>> 0), r2f(0x8007AE98));
  }

  // Authentic THPS3 Collectibles & LevelSel 4-Tier Hooks in SLUS_010.66
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_CdWadItemsGuard),              r2f(0x800B8A08));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_LevelSelUpDown4),              r2f(0x800B92C0));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_UpdatePrompt4),                r2f(0x800B93A0));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_SpawnLetterGuard),           r2f(0x80035D68));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_PsxUploadGuard),             r2f(0x8006833C));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_PsxUploadGuard),             r2f(0x80068394));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_PsxUploadGuard),             r2f(0x80068944));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_PsxUploadGuard),             r2f(0x80068AA0));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_CrashGoalPickupGuard),       r2f(0x80036858));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_SecretGemCollectGuard),      r2f(0x800367E4));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_CompVisitedGuard),             r2f(0x8007D84C));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007D850));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_ReplaySnap39),                 r2f(0x8003B894));
  slusOut.writeUInt32LE(0x8F833A84,                                        r2f(0x8003B898));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_GoalListBonus39),              r2f(0x80022F50));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x80022F54));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_FrontEndJukeboxStart),         r2f(0x800839C0));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x800839C4));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_HookRunMainMenu),            r2f(0x800829B8));

  // Campaign Isolation, Earned Cash, Context Medals, Podium, PostRun Movie, Credits & Slot 20 Hooks
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_HookRunPlaySelTabInit),      r2f(0x80082B80));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_AddCashGoal),                  r2f(0x80024488));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8002448C));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x80024FA4));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_AddCashPickup),              r2f(0x80024FA8));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_AddCashComp),                  r2f(0x8007FC6C));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007FC70));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_CompCountMedalsCtx),         r2f(0x8007C9C0));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_CompCountGoldsCtx),          r2f(0x8007CA40));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_PodiumOn3GoldsOpen),         r2f(0x8007DB10));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007DB14));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PodiumSchedule3GoldsMovie),    r2f(0x8007D9E8));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007D9EC));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PodiumSchedule3MedalsMovie),   r2f(0x8007DFA8));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007DFAC));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PodiumPopulateMedals),         r2f(0x8007DD50));
  slusOut.writeUInt32LE(0x27A40018,                                        r2f(0x8007DD54)); // addiu a0, sp, 24
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PostRunPreMovie),              r2f(0x8003CC44));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8003CC48));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PostRunAfterMovie),            r2f(0x8003CC84));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8003CC88));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PostRunUnlocksGuard),          r2f(0x80034900));
  slusOut.writeUInt32LE(jW(THPS3_ADDR.Entry_PlayMovieGuard),               r2f(0x8007A838));
  slusOut.writeUInt32LE(0x00000000,                                        r2f(0x8007A83C));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_HookCreditsLoadPre),         r2f(0x80083400));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_HookCreditsRun),             r2f(0x80083414));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_SelectSkaterDeckGuard),      r2f(0x8008A5B8));
  slusOut.writeUInt32LE(jalW(THPS3_ADDR.Entry_ResetSingleSkaterAux),       r2f(0x80026F34));

  // --- Step 10: Patch Fixed Entry Jump Tables & 30->39 Constants in VOICES.DAT Sectors 0..22 ---
  const voiceEntries = [
    [0x800E3810, THPS3_ADDR.Entry_CollectCashGuard],
    [0x800E3878, THPS3_ADDR.Entry_SyncStringsGameplay39],
    [0x800EA000, THPS3_ADDR.Entry_CdWadFallback39],
    [0x800EA010, THPS3_ADDR.Entry_CareerLevelIsOpenIn39],
    [0x800EA068, THPS3_ADDR.Entry_CompLoadBmp39],
    [0x800EA078, THPS3_ADDR.Entry_LevelSelMoveCursor4],
    [0x800EA0C8, THPS3_ADDR.Entry_CareerResetAux39],
    [0x800EA108, THPS3_ADDR.Entry_LevelSelFastRend39],
    [0x800EA110, THPS3_ADDR.Entry_LevelSelFastMap39],
    [0x800EA118, THPS3_ADDR.Entry_SetGapList39],
    [0x800EA128, THPS3_ADDR.Entry_EnsureLevelBmps39],
    [0x800E9F98, THPS3_ADDR.Entry_SpecialCareerPtr39],
    [0x800ED800, THPS3_ADDR.Entry_LevelSelUpDown4],
    [0x800ED808, THPS3_ADDR.Entry_MusicEnterSpecial],
    [0x800ED810, THPS3_ADDR.Entry_MusicLeaveQuad],
    [0x800ED818, THPS3_ADDR.Entry_MusicTickDual],
  ];
  for (const [at, tgt] of voiceEntries) {
    voicesBoot.writeUInt32LE(jW(tgt), vOff(at));
  }

  // Scan THPS1_CODE (0x800EA000..0x800EAFFF) dynamically for 30->39 bounds, HS_DELTA, & DisplayOrder/SlotOfLevel!
  const newHsDelta = (THPS3_ADDR.ExtSkyTable39 - 0x800BB95C) >>> 0;
  const newHsHi = (newHsDelta >>> 16) & 0xFFFF;
  const newHsLo = newHsDelta & 0xFFFF;
  let n30 = 0, nHs = 0, nDisp = 0, nSlot = 0;

  for (let ram = 0x800EA000; ram < 0x800EB000; ram += 4) {
    const o = vOff(ram);
    const w = voicesBoot.readUInt32LE(o);
    const op = w >>> 26;
    const imm = w & 0xFFFF;
    if ((op === 10 || op === 11) && imm === 30) {
      voicesBoot.writeUInt32LE(((w & 0xFFFF0000) | 39) >>> 0, o);
      n30++;
    } else if (op === 15 && imm === 0x0002 && ram + 4 < 0x800EB000) {
      const w2 = voicesBoot.readUInt32LE(o + 4);
      if ((w2 >>> 26) === 13 && (w2 & 0xFFFF) === 0xBFF8) {
        voicesBoot.writeUInt32LE(((w & 0xFFFF0000) | newHsHi) >>> 0, o);
        voicesBoot.writeUInt32LE(((w2 & 0xFFFF0000) | newHsLo) >>> 0, o + 4);
        nHs++;
      }
    } else if (op === 15 && imm === 0x800E && ram + 4 < 0x800EB000) {
      const w2 = voicesBoot.readUInt32LE(o + 4);
      if ((w2 >>> 26) === 9 && (w2 & 0xFFFF) === 0x7E8C) {
        const { hi, lo } = splitHiLo(THPS3_ADDR.SlotOfLevel39);
        voicesBoot.writeUInt32LE(((w & 0xFFFF0000) | hi) >>> 0, o);
        voicesBoot.writeUInt32LE(((w2 & 0xFFFF0000) | lo) >>> 0, o + 4);
        nSlot++;
      } else if ((w2 >>> 26) === 9 && (w2 & 0xFFFF) === 0x7E14) {
        const { hi, lo } = splitHiLo(THPS3_ADDR.DisplayOrderWords39);
        voicesBoot.writeUInt32LE(((w & 0xFFFF0000) | hi) >>> 0, o);
        voicesBoot.writeUInt32LE(((w2 & 0xFFFF0000) | lo) >>> 0, o + 4);
        nDisp++;
      }
    }
  }
  if (n30 < 1 || nHs !== 5 || nSlot !== 1 || nDisp !== 1) {
    throw new Error(`THPS1_CODE scan mismatch: n30=${n30} nHs=${nHs} nSlot=${nSlot} nDisp=${nDisp}`);
  }

  // Update g_VoicesTotalSectors (+14 sectors appended at EOF -> keeps THPS1.WAD contiguous right after VOICES.DAT!)
  const oldTotalSec = voicesBoot.readUInt32LE(vOff(THPS3_ADDR.Old_g_Thps1Inited));
  if (oldTotalSec !== oldVoicesSectors) {
    throw new Error(`g_VoicesTotalSectors mismatch: 0x800E96E4=${oldTotalSec} != file=${oldVoicesSectors}`);
  }
  const newTotalSec = oldVoicesSectors + THPS3_ADDR.ExtSectors;
  voicesBoot.writeUInt32LE(newTotalSec >>> 0, vOff(THPS3_ADDR.Old_g_Thps1Inited));

  // Assemble final VOICES.DAT: [patched boot 0..29] + [untouched voices 30..EOF] + [14-sector THPS3 ext!]
  const voicesOut = Buffer.concat([
    voicesBoot,
    voicesBuf.subarray(30 * 2048),
    extBuf,
  ]);

  const strUsed = strCursor - THPS3_ADDR.Thps3StringsStart;
  const strCap = THPS3_ADDR.NewHeapStart - THPS3_ADDR.Thps3StringsStart;
  console.log(`  [PATCH] THPS1_CODE: bounds=${n30}, HiScore=${nHs}, Slot=${nSlot}, Disp=${nDisp}`);
  console.log(`  [STR]   THPS3 Pool: ${strUsed} B / ${strCap} B (livre: ${strCap - strUsed} B)`);
  console.log(`  [VOICES] ${oldVoicesSectors} -> ${newTotalSec} setores (+${THPS3_ADDR.ExtSectors} THPS3 ext @ +${oldVoicesSectors}, NewHeapStart=0x${THPS3_ADDR.NewHeapStart.toString(16)})`);

  return {
    slusBuf: slusOut,
    voicesBuf: voicesOut,
    extStartSec: oldVoicesSectors,
    newTotalSec,
    stats: { spillRelocs, strUsed, strCap, n30, nHs, nSlot, nDisp },
  };
}

// Reverts ALL THPS3-specific SLUS words back to exact 30-level values so re-running
// patch_random_videos_and_voices.js on an already-39-level SLUS_010.66 is 100% idempotent!
function restoreSlusFromThps3IfPresent(slusBuf) {
  const curHs = slusBuf.readUInt32LE(r2f(0x800E2674));
  if (curHs !== THPS3_ADDR.NewHeapStart && curHs !== 0x800F7000 && curHs !== 0x800F6800) return false;
  slusBuf.writeUInt32LE(0x800F1800, r2f(0x800E2674));
  slusBuf.writeUInt32LE(0x3C04800F, r2f(0x800A294C));
  slusBuf.writeUInt32LE(0x24841800, r2f(0x800A2950));
  for (const a of [0x800828C0, 0x800830A4, 0x80083424, 0x80083938]) {
    slusBuf.writeUInt32LE(0x34049C40, r2f(a));
  }
  slusBuf.writeUInt32LE(0x3404EA60, r2f(0x800833E8));
  slusBuf.writeUInt32LE(0x3C04800E, r2f(0x800484AC));
  slusBuf.writeUInt32LE(0x2484715C, r2f(0x800484B8));
  slusBuf.writeUInt32LE(0x3C09800E, r2f(0x8004907C));
  slusBuf.writeUInt32LE(0x25237774, r2f(0x80049088));
  slusBuf.writeUInt32LE(0x25247774, r2f(0x800490E0));
  slusBuf.writeUInt32LE(0x3C03800C, r2f(0x8007A8B0));
  slusBuf.writeUInt32LE(0x24631CB4, r2f(0x8007A8B4));
  slusBuf.writeUInt32LE(0x3C06800C, r2f(0x8007AD80));
  slusBuf.writeUInt32LE(0x3C06800C, r2f(0x8007AD9C));
  slusBuf.writeUInt32LE(0x24C81CB4, r2f(0x8007ADA0));
  slusBuf.writeUInt32LE(0x24C31CB4, r2f(0x8007ADF0));
  slusBuf.writeUInt32LE(0x24C31CB4, r2f(0x8007ADFC));
  slusBuf.writeUInt32LE(0x3C04800C, r2f(0x8007AE90));
  slusBuf.writeUInt32LE(0x24841CB4, r2f(0x8007AE98));
  slusBuf.writeUInt32LE(0x0C038E12, r2f(0x80035D68));
  for (const a of [0x8006833C, 0x80068394, 0x80068944, 0x80068AA0]) {
    slusBuf.writeUInt32LE(0x0C038E16, r2f(a));
  }
  slusBuf.writeUInt32LE(0x0C038E18, r2f(0x80036858));
  slusBuf.writeUInt32LE(0x0C038BED, r2f(0x800367E4));
  slusBuf.writeUInt32LE(0x00042080, r2f(0x8007D84C));
  slusBuf.writeUInt32LE(0x00822021, r2f(0x8007D850));
  slusBuf.writeUInt32LE(0x8F833A84, r2f(0x8003B894));
  slusBuf.writeUInt32LE(0x2408FFFF, r2f(0x8003B898));
  slusBuf.writeUInt32LE(0x14A20007, r2f(0x80022F50));
  slusBuf.writeUInt32LE(0x3C04800D, r2f(0x80022F54));
  slusBuf.writeUInt32LE(0x8F825BA0, r2f(0x800839C0));
  slusBuf.writeUInt32LE(0x3C03800D, r2f(0x800839C4));
  slusBuf.writeUInt32LE(0x0C008D06, r2f(0x800829B8));
  slusBuf.writeUInt32LE(0x0C0389D9, r2f(0x80082B80)); // 30-level Tramp_RunPlaySel (0x800E2764)
  slusBuf.writeUInt32LE(0xAE420004, r2f(0x80024488));
  slusBuf.writeUInt32LE(0x8CA40000, r2f(0x8002448C));
  slusBuf.writeUInt32LE(0xAE020004, r2f(0x80024FA4));
  slusBuf.writeUInt32LE(0x0C009153, r2f(0x80024FA8));
  slusBuf.writeUInt32LE(0xAC430004, r2f(0x8007FC6C));
  slusBuf.writeUInt32LE(0x24030001, r2f(0x8007FC70));
  slusBuf.writeUInt32LE(0x00002821, r2f(0x8007C9C0));
  slusBuf.writeUInt32LE(0x00002821, r2f(0x8007CA40));
  slusBuf.writeUInt32LE(0x3C01800D, r2f(0x8007DB10));
  slusBuf.writeUInt32LE(0xAC2355EC, r2f(0x8007DB14));
  slusBuf.writeUInt32LE(0x3C02800C, r2f(0x8007D9E8));
  slusBuf.writeUInt32LE(0x24502958, r2f(0x8007D9EC));
  slusBuf.writeUInt32LE(0x2402FFEF, r2f(0x8007DFA8));
  slusBuf.writeUInt32LE(0x24030024, r2f(0x8007DFAC));
  slusBuf.writeUInt32LE(0x00003021, r2f(0x8007DD50));
  slusBuf.writeUInt32LE(0x2409000A, r2f(0x8007DD54));
  slusBuf.writeUInt32LE(0x8F833A84, r2f(0x8003CC44));
  slusBuf.writeUInt32LE(0x24020002, r2f(0x8003CC48));
  slusBuf.writeUInt32LE(0x8F833A80, r2f(0x8003CC84));
  slusBuf.writeUInt32LE(0x24020001, r2f(0x8003CC88));
  slusBuf.writeUInt32LE(0x27BDFFC8, r2f(0x80034900));
  slusBuf.writeUInt32LE(0x0C01EB59, r2f(0x8007A838));
  slusBuf.writeUInt32LE(0x00000000, r2f(0x8007A83C));
  slusBuf.writeUInt32LE(0x0C008C69, r2f(0x80083400));
  slusBuf.writeUInt32LE(0x0C008D06, r2f(0x80083414));
  slusBuf.writeUInt32LE(0x8C440068, r2f(0x8008A5B8));
  slusBuf.writeUInt32LE(0x0C009803, r2f(0x80026F34));
  return true;
}

// Single-source-of-truth SLUS hook overrides for tools/audit_game.js (39-level THPS3 build)
function getThps3SlusExpectedOverrides() {
  const { hi: hHi, lo: hLo } = splitHiLo(THPS3_ADDR.NewHeapStart);
  const { hi: lHi, lo: lLo } = splitHiLo(THPS3_ADDR.ExtLightTable39);
  const { hi: sHi, lo: sLo } = splitHiLo(THPS3_ADDR.ExtShadowTable39);
  const { hi: mHi, lo: mLo } = splitHiLo(THPS3_ADDR.ExtMovieTable);
  return [
    [0x800E2674, THPS3_ADDR.NewHeapStart >>> 0],
    [0x800A294C, (0x3C040000 | hHi) >>> 0],
    [0x800A2950, (0x24840000 | hLo) >>> 0],
    [0x800484AC, (0x3C040000 | lHi) >>> 0],
    [0x800484B8, (0x24840000 | lLo) >>> 0],
    [0x8004907C, (0x3C090000 | sHi) >>> 0],
    [0x80049088, (0x25230000 | sLo) >>> 0],
    [0x800490E0, (0x25240000 | sLo) >>> 0],
    [0x8007A8B0, (0x3C030000 | mHi) >>> 0],
    [0x8007A8B4, (0x24630000 | mLo) >>> 0],
    [0x8007AD80, (0x3C060000 | mHi) >>> 0],
    [0x8007AD9C, (0x3C060000 | mHi) >>> 0],
    [0x8007ADA0, (0x24C80000 | mLo) >>> 0],
    [0x8007ADF0, (0x24C30000 | mLo) >>> 0],
    [0x8007ADFC, (0x24C30000 | mLo) >>> 0],
    [0x8007AE90, (0x3C040000 | mHi) >>> 0],
    [0x8007AE98, (0x24840000 | mLo) >>> 0],
    [0x800828C0, 0x34046D60],
    [0x800830A4, 0x34046D60],
    [0x800833E8, 0x34046D60],
    [0x80083424, 0x34046D60],
    [0x80083938, 0x34046D60],
    [0x80035D68, jalW(THPS3_ADDR.Entry_SpawnLetterGuard)],
    [0x8006833C, jalW(THPS3_ADDR.Entry_PsxUploadGuard)],
    [0x80068394, jalW(THPS3_ADDR.Entry_PsxUploadGuard)],
    [0x80068944, jalW(THPS3_ADDR.Entry_PsxUploadGuard)],
    [0x80068AA0, jalW(THPS3_ADDR.Entry_PsxUploadGuard)],
    [0x80036858, jalW(THPS3_ADDR.Entry_CrashGoalPickupGuard)],
    [0x800367E4, jalW(THPS3_ADDR.Entry_SecretGemCollectGuard)],
    [0x8007D84C, jW(THPS3_ADDR.Entry_CompVisitedGuard)],
    [0x8007D850, 0x00000000],
    [0x8003B894, jW(THPS3_ADDR.Entry_ReplaySnap39)],
    [0x8003B898, 0x8F833A84],
    [0x80022F50, jW(THPS3_ADDR.Entry_GoalListBonus39)],
    [0x80022F54, 0x00000000],
    [0x800839C0, jW(THPS3_ADDR.Entry_FrontEndJukeboxStart)],
    [0x800839C4, 0x00000000],
    [0x800829B8, jalW(THPS3_ADDR.Entry_HookRunMainMenu)],
    [0x80082B80, jalW(THPS3_ADDR.Entry_HookRunPlaySelTabInit)],
    [0x80024488, jW(THPS3_ADDR.Entry_AddCashGoal)],
    [0x8002448C, 0x00000000],
    [0x80024FA4, 0x00000000],
    [0x80024FA8, jalW(THPS3_ADDR.Entry_AddCashPickup)],
    [0x8007FC6C, jW(THPS3_ADDR.Entry_AddCashComp)],
    [0x8007FC70, 0x00000000],
    [0x8007C9C0, jalW(THPS3_ADDR.Entry_CompCountMedalsCtx)],
    [0x8007CA40, jalW(THPS3_ADDR.Entry_CompCountGoldsCtx)],
    [0x8007DB10, jalW(THPS3_ADDR.Entry_PodiumOn3GoldsOpen)],
    [0x8007DB14, 0x00000000],
    [0x8007D9E8, jW(THPS3_ADDR.Entry_PodiumSchedule3GoldsMovie)],
    [0x8007D9EC, 0x00000000],
    [0x8007DFA8, jW(THPS3_ADDR.Entry_PodiumSchedule3MedalsMovie)],
    [0x8007DFAC, 0x00000000],
    [0x8007DD50, jW(THPS3_ADDR.Entry_PodiumPopulateMedals)],
    [0x8007DD54, 0x27A40018],
    [0x8003CC44, jW(THPS3_ADDR.Entry_PostRunPreMovie)],
    [0x8003CC48, 0x00000000],
    [0x8003CC84, jW(THPS3_ADDR.Entry_PostRunAfterMovie)],
    [0x8003CC88, 0x00000000],
    [0x80034900, jW(THPS3_ADDR.Entry_PostRunUnlocksGuard)],
    [0x8007A838, jW(THPS3_ADDR.Entry_PlayMovieGuard)],
    [0x8007A83C, 0x00000000],
    [0x80083400, jalW(THPS3_ADDR.Entry_HookCreditsLoadPre)],
    [0x80083414, jalW(THPS3_ADDR.Entry_HookCreditsRun)],
    [0x8008A5B8, jalW(THPS3_ADDR.Entry_SelectSkaterDeckGuard)],
    [0x80026F34, jalW(THPS3_ADDR.Entry_ResetSingleSkaterAux)],
  ];
}

module.exports = {
  THPS3_ADDR,
  applyThps3EngineAddon,
  restoreSlusFromThps3IfPresent,
  getThps3SlusExpectedOverrides,
  jalW,
};
