#!/usr/bin/env node
'use strict';

/**
 * THPS1-in-THPS2 Complete Interleaved 19-Level Engine Mod (SLUS-01066)
 *
 * Resident Memory Map (loaded into RAM 0x800E6000..0x800EBFFF from VOICES.DAT Sectors 7..18 = 24,576 B):
 *   - 0x800E6000..0x800E7D0F (7,440 B): g_ExtLevelTable[20] (0..10 = THPS2 intact, 11..19 = ALL 9 THPS1 levels!)
 *   - 0x800E7D20..0x800E7D6F (   80 B): g_DisplayOrderWords[20] (interleaved THPS2 <-> THPS1 order)
 *   - 0x800E7D70..0x800E7D83 (   20 B): g_SlotOfLevel[20] (inverse map levelId -> displaySlot)
 *   - 0x800E8000..0x800E840F (1,040 B): g_ExtLightTable[20]  (expanded 0x800B961C, stride 52)
 *   - 0x800E8410..0x800E854F (  320 B): g_ExtShadowTable[20] (expanded 0x800B9824, stride 16)
 *   - 0x800E8550..0x800E8A4F (1,280 B): g_ExtSkyTable[20]    (expanded 0x800BB95C, stride 64)
 *   - 0x800E8A50..0x800E8F5F (1,296 B): g_Thps1Hed[]         (76+1 entries for THPS1.WAD fallback loader)
 *   - 0x800E9000..0x800E96DF (1,760 B): g_Thps1Strings       (level names, cities, TRGs, BMPs, THPS1 goals, "\THPS1.WAD;1")
 *   - 0x800E96E0..0x800E96FF (   32 B): Runtime state (g_Thps1BaseLba, g_Thps1Inited, g_Thps1ScratchOff, g_Thps1ScratchSz)
 *   - 0x800E9700..0x800E9ECF (2,000 B): g_ExtCareer[20]      (per-skater progress for THPS1 levels 11..19)
 *   - 0x800EA000..0x800EBFFF (8,192 B): THPS1_CODE           (MIPS R3000A runtime hooks)
 *
 * Interleaved Progression Order (19 playable levels + Custom Park sked):
 *   Slot  0: [ 0] The Hangar       (THPS2 #1)       -> Unlocked at start ($0)
 *   Slot  1: [11] Warehouse        (THPS1 #1)       -> Unlocks at $1,000
 *   Slot  2: [ 1] School II        (THPS2 #2)       -> Unlocks at $2,000
 *   Slot  3: [12] School           (THPS1 #2)       -> Unlocks at $3,500
 *   Slot  4: [ 2] Marseille        (THPS2 #3 Comp)  -> Unlocks at $5,500
 *   Slot  5: [13] Mall             (THPS1 #3)       -> Unlocks with 1 Medal
 *   Slot  6: [ 3] NY City          (THPS2 #4)       -> Unlocks at $9,500
 *   Slot  7: [14] Skate Park       (THPS1 #4 Comp)  -> Unlocks at $13,500
 *   Slot  8: [ 4] Venice Beach     (THPS2 #5)       -> Unlocks with 2 Medals
 *   Slot  9: [15] Downtown         (THPS1 #5)       -> Unlocks at $21,000
 *   Slot 10: [ 5] SkateStreet      (THPS2 #6 Comp)  -> Unlocks at $25,000
 *   Slot 11: [16] Downhill Jam     (THPS1 #6)       -> Unlocks with 3 Medals
 *   Slot 12: [ 6] Philadelphia     (THPS2 #7)       -> Unlocks at $34,000
 *   Slot 13: [17] Burnside         (THPS1 #7 Comp)  -> Unlocks at $42,000
 *   Slot 14: [ 7] The Bullring     (THPS2 #8 Comp)  -> Unlocks with 4 Medals
 *   Slot 15: [18] Streets          (THPS1 #8)       -> Unlocks with 5 Medals
 *   Slot 16: [ 8] Chopper Drop     (THPS2 Bonus 1)  -> Unlocks at $55,000
 *   Slot 17: [19] Roswell          (THPS1 #9 Comp)  -> Unlocks at $60,000
 *   Slot 18: [ 9] Skate Heaven     (THPS2 Bonus 2)  -> Unlocks with 6 Medals
 *   Slot 19: [10] Custom Park      (THPS2 sked)     -> Free Skate / Single Session
 */

const fs = require('fs');
const path = require('path');
const { nsHash } = require('./psx_skater_lib');
const { SPECIAL_WORLDS_CATALOG } = require('./build_crash3_special_levels');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'build', 'thps1_manifest.json');
const CRASH_MUS_MANIFEST_PATH = path.join(ROOT, 'build', 'crash3_music_manifest.json');
const ORIG_SLUS_PATH = path.join(ROOT, 'originals_backup', 'SLUS_010.66');
const ORIG_WAD_PATH = path.join(ROOT, 'originals_backup', 'CD.WAD');
const ORIG_HED_PATH = path.join(ROOT, 'originals_backup', 'CD.HED');

const SLUS_BASE = 0x80010000;
const SLUS_HDR = 0x800;

const THPS1_ADDR = {
  Base:              0x800E6000,
  TotalBytes:        11 * 2048, // 22,528 B (0x800E6000..0x800EB7FF = VOICES.DAT Sectors 7..17!)
  Ext30Base:         0x800EE000, // 7 * 2048 = 14,336 B (0x800EE000..0x800F17FF = VOICES.DAT Sectors 23..29!)
  Ext30Bytes:        7 * 2048,
  NewHeapStart:      0x800F1800, // Heap begins right after 30 boot-resident sectors (0x800E2800..0x800F17FF)!

  // Relocated 30-level ExtLevelTable inside Sectors 23..29 (0x800EE000..0x800F17FF):
  ExtLevelTable:      0x800EE000, // 30 * 0x174 = 11,160 B -> 0x800F0B98 (0..10 THPS2, 11..19 THPS1, 20..29 ALL 10 Crash 3 Specials!)
  Thps1StringsSpill4: 0x800F0B98, // 3,176 B overflow string pool -> 0x800F1800!

  // Freed 0x800E6000..0x800E7FFF (8,192 B): SpecialCareer[10][21] + Thps1Hed[160] + Light/Shadow/Sky/Order/BMP/Special tables!
  SpecialCareer:           0x800E6000, // 10 special levels (20..29) * 21 skaters * 12 B = 2,520 B -> 0x800E69D8
  Thps1Hed:                0x800E69D8, // 160 * 12 + 4 = 1,924 B -> 0x800E715C (28 in-place Crash + 116 THPS1.WAD = 144 used!)
  ExtLightTable:           0x800E715C, // 30 * 52 = 1,560 B -> 0x800E7774
  ExtShadowTable:          0x800E7774, // 30 * 16 =   480 B -> 0x800E7954
  ExtSkyTable:             0x800E7954, // 19 * 64 = 1,216 B -> 0x800E7E14 (HighScore for levels 11..29!)
  DisplayOrderWords:       0x800E7E14, // 30 * 4  =   120 B -> 0x800E7E8C
  SlotOfLevel:             0x800E7E8C, // 30 B (padded 32 B) -> 0x800E7EAC
  LevelBmpSecTable:        0x800E7EAC, // 30 * 4  =   120 B -> 0x800E7F24 ({ u16 rendSec, u16 levlSec }; bit15=THPS1.WAD!)
  SpecialSecretHashTable:  0x800E7F24, // 10 * 4  =    40 B -> 0x800E7F4C (3D Secret Gem/Relic mesh hash for levels 20..29!)
  SpecialLevelMusic:       0x800E7F4C, // 10 B (padded 12 B) -> 0x800E7F58 (Crash 3 XA track idx 0..27 per Special World 20..29!)
  g_SpecialCarCool:        0x800E7F58, //  8 B -> 0x800E7F60 (frame cooldown for friendly walking NPC bump SFX)
  g_LevelSelSlotOwner:     0x800E7F60, // 16 B -> 0x800E7F70 (13-slot modulo-13 sprite pool owner levelId [0..29 | 0xFF]!)

  // Resident Special Levels Code inside freed SLUS g_LevelTable tail (0x800B92C0..0x800B943F = 384 B, ZERO Heap shift!)
  LevelSelSpecialBase:        0x800B92C0,
  Entry_SecretGemSpawn:       0x800E2F80, //   8 B forwarder inside MODCODE -> Entry_SpecialSecretGemSpawn (0x800E84B8)!
  Entry_LevelSelUpDown:       0x800B92C0, //   8 B forwarder -> Entry_LevelSelUpDown3 (0x800ED800)
  Entry_LevelSelResetImpl:    0x800B92C8, // 216 B -> 0x800B93A0: Leaf THPS2-default resetter on every LevelSel open!
  Entry_LevelSelUpdatePrompt: 0x800B93A0, // 160 B -> 0x800B9440: 4-mode CButtonPrompt updater (1=THPS2, 2=THPS1, 3=ESPECIAIS, 4=CAP)!
  LevelSelSpecialEnd:         0x800B9440,

  // 0x800E8000..0x800E8A23 (2,596 B): Expanded GapList[72] + SpecialNpcModelTable[10][8] + SpecialHooksCode!
  Thps1GapList:                0x800E8000, // 71+1 * 12 B = 864 B -> 0x800E8360 (24 THPS1 + 40 Special + 1 sentinel = 65 used!)
  SpecialNpcModelTable:        0x800E8360, // 10 * 8 * 4 B = 320 B -> 0x800E84A0 (8 CCar walking char string ptrs per Special World!)
  SpecialHooksBase:            0x800E84A0, // 1,412 B -> 0x800E8A24 (Special Gameplay + PrimEnd Headroom Guard Hooks!)
  Entry_SpecialCarDispatch:    0x800E84A0, // Hooks SLUS 0x800619FC (CCar::CCar model dispatch for Crash 3 walking NPCs!)
  Entry_SpecialCarCollision:   0x800E84A8, // Hooks SLUS 0x800620AC (CCar::CheckCollision friendly zero-bail interaction!)
  Entry_SpecialKnockDownG4:    0x800E84B0, // Hooks SLUS 0x800442E0 (CModel::KnockDown shatter=5 -> Evil Villain G4 5/5 + Crash SFX!)
  Entry_SpecialSecretGemSpawn: 0x800E84B8, // Forwarded from 0x800E2F80 (PowerUp_Spawn sub=16 -> 10 Special 3D Gems/Relics!)
  Entry_PrimGuardWorld:        0x800E84E8, // Hooks SLUS 0x80039F9C (RenderViewport: reserve 14KB 1P / 10KB 2P before Static World!)
  Entry_PrimGuardActors:       0x800E84F0, // Hooks SLUS 0x8003A0E8 (RenderSkater: unlock +8.5KB for Crash/Walkers/Sky, keep 5.5KB for HUD+Pause!)
  Entry_PrimGuardHud1:         0x800E84F8, // Hooks SLUS 0x8003AB54 (HUD draw: unlock full 100% real g_PrimEnd!)
  Entry_PrimGuardHud2:         0x800E8500, // Hooks SLUS 0x8003AB5C (Panel/PauseMenu draw: unlock full 100% real g_PrimEnd!)

  CareerResetAux:    0x800E8A24, // 68 B -> 0x800E8A68: Entry_CareerResetAux (zeroes ExtCareer 2000B + SpecialCareer 2520B!)
  TurboBurstBase:    0x800E8A68, // 608 B -> 0x800E8CC8: Entry_BurstCdOpen (contiguous CD-ROM streaming cache + 24KB PlaySel margin!)
  Thps1StringsSpill: 0x800E8CC8, // 824 B overflow string pool -> 0x800E9000

  Thps1Strings:      0x800E9000, // 1,760 B primary string pool -> 0x800E96E0
  g_Thps1BaseLba:    0x800E96E0,
  g_Thps1Inited:     0x800E96E4,
  g_Thps1ScratchOff: 0x800E96E8,
  g_Thps1ScratchSz:  0x800E96EC,
  g_Thps1StrPathPtr: 0x800E96F0,
  g_SavedRendSprites:0x800E96F4, // CLevelRend->spritesBase for unified ascending FastMap burst!
  g_FastBurstXaSaved:0x800E96F8, // XA paused state across FastMap!

  ExtCareer:         0x800E9700, // 20 skaters * 100 B = 2,000 B -> 0x800E9ED0
  TurboAuxBase:      0x800E9ED0, // 304 B -> 0x800EA000: LoadingBarThrottle, CdPollPadThrottle, BurstFree, SpecialCareerPtr!
  TurboClusterTable: 0x800E3700, // 256 B in VOICES.DAT Sector 1 free tail: { u16 triggerSec, i8 startDelta, u8 nSec }[<=63] + 0xFFFF!
  Entry_BurstCdOpen:        0x800E8A68,
  Entry_LoadingBarThrottle: 0x800E9ED0,
  Entry_CdPollPadThrottle:  0x800E9F10,
  Entry_BurstFree:          0x800E9F48,
  Entry_SpecialCareerPtr:   0x800E9F98,

  CodeBase:          0x800EA000, // 4,096 B -> 0x800EAFFF

  // 11th Resident THPS1_ENGINE Sector (0x800EB000..0x800EB7FF = 2,048 B):
  Thps1StringsSpill3:0x800EB000, // 704 B tertiary overflow string pool -> 0x800EB2C0!
  g_LevelSelState:   0x800EB2C0, // 32 B -> 0x800EB2E0: +0 RendSpr, +4 MapSpr, +8 Mode, +12 LoadedMask, +16 SpecialMode, +20 SavedNormLv, +24 PromptState, +28 SavedSpecLv!
  g_TurboState:      0x800EB2E0, // 32 B -> 0x800EB300: LastBarFrame(+0), LastPadFrame(+4), BurstBuf(+8), StartSec(+12), EndSec(+16), XaSaved(+20)
  LevelSelPromptCfg: 0x800EB300, // 24 B -> 0x800EB318: 3 x { u16 x, u16 y, u32 strPtr } for Entry_LevelSelUpdatePrompt!
  Thps1StringsSpill2:0x800EB318, // 488 B secondary overflow string pool -> 0x800EB500!
  CrashFkBase:                0x800EB500, // 768 B -> 0x800EB800: Native PS1 GTE Forward Kinematics Engine for Crash B. 1:1:1 rig!
  Entry_CrashRetargetPose1:   0x800EB500, // Hooks AnimRender #1 @ SLUS 0x80092DFC (PlaySel + Gameplay 1P/2P)
  Entry_CrashRetargetPose2:   0x800EB520, // Hooks AnimRender #2 @ SLUS 0x800935A4 (PlaySel + Gameplay 1P/2P)
  Entry_CrashMusOnCdBusy:     0x800EB780, // 128 B tail -> 0x800EB800: Suspends Crash 3 XA cleanly across first-visit Special BMP CdRead!
  Entry_CdWadFallback:        0x800EA000,
  Entry_CareerCountMedals:    0x800EA008,
  Entry_CareerLevelIsOpenIn:  0x800EA010,
  Entry_CareerLevelIsOpenMod: 0x800EA018,
  Entry_CareerHasGoal:        0x800EA020,
  Entry_CareerCountLvlGoals:  0x800EA028,
  Entry_CareerCountCash:      0x800EA030,
  Entry_CareerHasCashNode:    0x800EA038,
  Entry_CareerCollectCashBit: 0x800EA040,
  Entry_CareerGiveGoalBit:    0x800EA048,
  Entry_CareerSetMedal:       0x800EA050,
  Entry_CareerSetAllGoals:    0x800EA058,
  Entry_GetLevelFlags:        0x800EA060,
  Entry_CompLoadBmp:          0x800EA068,
  Entry_ShowGoalsBtn:         0x800EA070,
  Entry_LevelSelMoveCursor:   0x800EA078,
  Entry_LevelSelPct:          0x800EA080,
  Entry_LevelSelShowPct:      0x800EA088,
  Entry_SecretFlagSet:        0x800EA090,
  Entry_SecretFlagGet:        0x800EA098,
  Entry_TrigHasGoal:          0x800EA0A0,
  Entry_CompInitPodium:       0x800EA0A8,
  Entry_CompPrizeAB:          0x800EA0B0,
  Entry_CompPrizeC:           0x800EA0B8,
  Entry_CareerCountGolds:     0x800EA0C0,
  Entry_CareerResetExt:       0x800EA0C8,
  Entry_HiScore_s7_s2:        0x800EA0D0,
  Entry_HiScore_v1_s2:        0x800EA0D8,
  Entry_HiScore_t3_v0:        0x800EA0E0,
  Entry_HiScore_a0_s1:        0x800EA0E8,
  Entry_HiScore_v1_a0:        0x800EA0F0,
  Entry_Car215_SetModel:      0x800EA0F8,
  Entry_Car216_SetModel:      0x800EA100,
  Entry_LevelSelFastRend:     0x800EA108,
  Entry_LevelSelFastMap:      0x800EA110,
  Entry_SetGapList:           0x800EA118,
  Entry_GapChecklistGuard:    0x800EA120,
  Entry_EnsureLevelBmps:      0x800EA128,

  // Boot-Resident Turbo Menu Engine v2 @ 0x800ECA20..0x800ED7FF (3,552 B contiguous right after CASHART 4,640 B!):
  //   - 0x800ECA20..0x800ED3FF (2,528 B): FAST_MENU (VRAM accelerator, CarSel/PlaySel async preloader, ls_x.pre RAM builder, shared helpers)
  //   - 0x800ED400..0x800ED7B7 (  952 B): ASYNC_VOICE (60 Hz non-blocking Skater Select voice streamer)
  //   - 0x800ED7B8..0x800ED7FF (   72 B): Fixed FastMenuState (44 B) + "ls_x.pre" (12 B) + "carsel.pre" (12 B)
  FastMenuBase:               0x800ECA20,
  FastMenuCodeEnd:            0x800ED430, // 2,576 B for FAST_MENU code
  AsyncVoiceTickBase:         0x800ED430, //   900 B for AsyncVoice_Tick -> 0x800ED7B4
  AsyncVoiceTickEnd:          0x800ED7B4,
  FastMenuHoldXaFrame:        0x800ED7B4, //     4 B: self-healing XA hold target frame across CarSel->PlaySel & PlaySel->LevelSel!
  FastMenuState:              0x800ED7B8, //    44 B fixed state (+0..+40) -> 0x800ED7E3
  FastMenuStrLsExtra:         0x800ED7E4, // "ls_x.pre\0\0\0\0" (12 B)
  FastMenuStrCarSel:          0x800ED7F0, // "carsel.pre\0\0" (12 B)
  FastMenuTotalBytes:         3552,       // 0x800ECA20..0x800ED7FF

  Entry_FastVramCoalesce:     0x800ECA20, // <0.5ms coalesce loop (replaces 29f VRAM_RebuildFreeList on PlaySel skater scroll!)
  Entry_VramCoalesceGuard:    0x800ECA28, // Skips 12f Font_Unload VRAM_Coalesce right before VRAM_FullReset on PlaySel exit!
  Entry_PlaySelExitStart:     0x800ECA30, // Hooks playsel +0x4124: aborts async voice & sets g_SkipVramCoalesce = 1
  Entry_VramFullResetWrap:    0x800ECA38, // Hooks playsel +0x3fac / +0x428c: clears g_SkipVramCoalesce = 0 & calls VRAM_FullReset
  Entry_HookRunCarSel:        0x800ECA40, // Hooks SLUS 0x80082B18: non-blocking CarSel idle preload of 2400..2536 (274 KB)!
  Entry_HookLevelSelPre:      0x800ECA48, // Hooks SLUS 0x80082C10: PreMgr_Load("levelsel.pre") + mounts 27 KB ls_x.pre in slot 1!
  Entry_HookLevelSelUnload:   0x800ECA50, // Hooks SLUS 0x80082C50: defensively unloads ls_x.pre + PreMgr_Unload("levelsel.pre")
  Entry_LevelSelInitDone:     0x800ECA58, // Hooks levelsel +0x0154: unloads 27 KB ls_x.pre BEFORE Frame 1 / preview FMV!
  Entry_MenuPreloadTick:      0x800ECA60, // 60 Hz non-blocking preloader ticker (CarSel 2400..2536 & PlaySel Submenu 1568..1705)
  Entry_MenuPreloadAbortCd:   0x800ECA68, // 7-cycle fast-path CDWAD_Open guard: aborts in-flight background CdRead in <1ms!
  Entry_MenuPreloadAbortAll:  0x800ECA70, // Full cancel (aborts armed/in-flight/committed preload + frees buffer)
  Entry_MenuPreloadFinish:    0x800ECA78, // Drains remaining sectors of in-flight preload & commits g_BurstBuf!
  Entry_PlaySelSubmenuEnter:  0x800ECA80, // Aborts pending voice, arms PlaySel Submenu levelsel.pre preload & evicts off-screen neighbors!
  Entry_PlaySelSubmenuCancel: 0x800ECA88, // Hooks playsel +0x12d4: cancels levelsel.pre preload on Triangle & tail-jumps SFX_Play!
  Entry_BuildLsExtraPre:      0x800ECA90, // Hooks playsel +0x095c: copies 27 KB (s2font3 + s2win4 + s2medal1..3) from player.pre in RAM!
  Entry_FreeLsExtraPre:       0x800ECA98, // Frees g_LsExtraPreBuf if PlaySel exited to non-LevelSel screen!
  Entry_MenuPreloadBusy:      0x800ECAA0, // Leaf: returns v0 = 1 if MenuPreload CdRead is currently in flight (state == 2), else 0
  Entry_FastHeap1LargestFree: 0x800ECAA8, // Shared leaf helper: returns $v0 = largest contiguous free block in Heap[1]
  Entry_FastCdKick:           0x800ECAB0, // Shared helper: ($a0=absLba, $a1=nSec, $a2=buf) pauses XA if active + kicks non-blocking CdRead!

  // Boot-Resident Sector 22 (0x800ED800..0x800EDFFF = 2,048 B): 3-Tier LevelSel (THPS1 [UP] <-> THPS2 [DEFAULT] <-> SPECIAL [DOWN])
  // + Hardware 28-Track Crash Bandicoot 3 CD-XA Music Engine (\CRASHMUS.XA;1, 18.9 kHz Stereo 16-Ch, Loop + Random on Re-Entry!)
  CrashMusBase:               0x800ED800,
  CrashMusTotalBytes:         2048,
  Entry_LevelSelResetThps2:   0x800B92C8, // Direct leaf in SLUS @ 0x800B92C8: forces Category 0 (THPS2) on every LevelSel open!
  Entry_LevelSelUpDown3:      0x800ED800, // 3-tier vertical D-pad handler (THPS1 <-> THPS2 <-> FASES ESPECIAIS)!
  Entry_CrashMusEnterSpecial: 0x800ED808, // Stops THPS2 menu music (shell.vab #157) + COMPILED.XA, picks random Crash 3 track (0..27 != last), arms CD-XA!
  Entry_CrashMusLeaveSpecial: 0x800ED810, // Stops CRASHMUS.XA; if $a0!=0 restores THPS2 menu music (#157) + COMPILED.XA cleanly!
  Entry_CrashMusTick:         0x800ED818, // 60 Hz ticker (Entry_BurstXaResume): streams, polls CdlGetlocP & loops 28 tracks!
  g_CrashMusTable:            0x800EDE98, // 28 x 4 B = 112 B -> 0x800EDF07 (packed u32: [ch:4@22 | endAudioSec:11@11 | startAudioSec:11@0])
  g_CrashMusState:            0x800EDF08, //  64 B -> 0x800EDF47
  g_LevelSelCatState:         0x800EDF48, //  32 B -> 0x800EDF67
  LevelSelPromptCfg3:         0x800EDF68, //  32 B -> 0x800EDF87 (4 x { u16 x, u16 y, u32 strPtr })
  CrashMusStrBase:            0x800EDF88, // 120 B -> 0x800EDFFF ("\CRASHMUS.XA;1" + 4 prompt strings)
};

// Sequential per-game Display/Progression Order (0..9 THPS2, 10 Custom Park, 11..19 THPS1, 20..29 Crash 3 Specials).
// Each campaign (THPS1, THPS2, THPS3) uses strictly isolated progression, medals (0..3), earned cash, and ending flows!
const DISPLAY_ORDER = Array.from({ length: 30 }, (_, i) => i);
const SLOT_OF_LEVEL = new Array(30).fill(0);
for (let s = 0; s < DISPLAY_ORDER.length; s++) SLOT_OF_LEVEL[DISPLAY_ORDER[s]] = s;

// Per-game isolated Career unlock requirements (cashRequired @ +0x44, medalsRequired @ +0x48) keyed by internal levelId (0..29)
const UNLOCK_REQS = {
  // THPS2 Campaign (IDs 0..9: 5 regular + 3 comps {2,5,7} + Bonus 8 Chopper Drop [3 Golds] & 9 Skate Heaven [100% THPS2])
  0:  { cash: 0,        medals: 0 }, // THPS2 #1: The Hangar (UNLOCKED AT START!)
  1:  { cash: 1000,     medals: 0 }, // THPS2 #2: School II
  2:  { cash: 3000,     medals: 0 }, // THPS2 #3: Marseille (Comp 1)
  3:  { cash: 0,        medals: 1 }, // THPS2 #4: NY City (1 THPS2 Medal)
  4:  { cash: 15000,    medals: 0 }, // THPS2 #5: Venice Beach
  5:  { cash: 25000,    medals: 0 }, // THPS2 #6: SkateStreet (Comp 2)
  6:  { cash: 0,        medals: 2 }, // THPS2 #7: Philadelphia (2 THPS2 Medals)
  7:  { cash: 50000,    medals: 0 }, // THPS2 #8: The Bullring (Comp 3)
  8:  { cash: 50000000, medals: 0 }, // THPS2 Bonus 1: Chopper Drop (3 THPS2 Golds — checked in Hook_CareerLevelIsOpenIn39!)
  9:  { cash: 50000000, medals: 0 }, // THPS2 Bonus 2: Skate Heaven (100% THPS2 — checked in Hook_CareerLevelIsOpenIn39!)
  10: { cash: 0,        medals: 0 }, // Custom Park (Free Skate / Create-A-Park)

  // THPS1 Campaign (IDs 11..19: 6 regular + 3 comps {14,17,19})
  11: { cash: 0,        medals: 0 }, // THPS1 #1: Warehouse (UNLOCKED AT START!)
  12: { cash: 1000,     medals: 0 }, // THPS1 #2: School
  13: { cash: 3000,     medals: 0 }, // THPS1 #3: Mall
  14: { cash: 6000,     medals: 0 }, // THPS1 #4: Skate Park Chicago (Comp 1)
  15: { cash: 0,        medals: 1 }, // THPS1 #5: Downtown (1 THPS1 Medal)
  16: { cash: 10500,    medals: 0 }, // THPS1 #6: Downhill Jam
  17: { cash: 16000,    medals: 0 }, // THPS1 #7: Burnside (Comp 2)
  18: { cash: 0,        medals: 2 }, // THPS1 #8: Streets SF (2 THPS1 Medals)
  19: { cash: 24000,    medals: 0 }, // THPS1 #9: Roswell (Comp 3)

  // Special Crash Warped Worlds (IDs 20..29 — independent, unlocked at start!)
  20: { cash: 0,     medals: 0 }, // Special #1:  Tomb Time (Egito)
  21: { cash: 0,     medals: 0 }, // Special #2:  Flaming Passion (Arabia)
  22: { cash: 0,     medals: 0 }, // Special #3:  Toad Village (Medieval)
  23: { cash: 0,     medals: 0 }, // Special #4:  Bone Yard (Pre-Historia)
  24: { cash: 0,     medals: 0 }, // Special #5:  Orient Express (China)
  25: { cash: 0,     medals: 0 }, // Special #6:  Future Frenzy (Futuro)
  26: { cash: 0,     medals: 0 }, // Special #7:  Under Pressure (Atlantida)
  27: { cash: 0,     medals: 0 }, // Special #8:  Hog Ride 51 (Area 51)
  28: { cash: 0,     medals: 0 }, // Special #9:  Colosseum Chaos (Coliseu)
  29: { cash: 0,     medals: 0 }, // Special #10: Cortex Warp Finale (Warp)
};

// All 9 THPS1 Level Definitions:
// - ALL 6 regular career THPS1 levels have FULL 10-goal checklists (G0..G9 = 10 x 10% = 100%, identical to THPS2!),
//   with creative satirical names matching our 6 custom sculpted 3D objects (G5, subtype 33) and live THPS1 Gaps (G6/G7)!
// - All 3 competition THPS1 levels (14, 17, 19) preserve native Medal Competition mode (isComp = 1).
const THPS1_DEFS = [
  {
    id: 11, name: 'Warehouse', loc: 'Woodland Hills', vab: 'hangar', isComp: 0, trg: 'SkWare_T',
    rend: 't1rend00.bmp', levl: 't1levl00.bmp', globeLon: 2668, globeLat: -6, lightFrom: 0, primBufDelta: -10000, primBufDelta2P: -24000,
    gapMin: 1000, gapMax: 1099,
    scores: [5000, 15000, 35000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 5000,       p2: 0,             text: 'Nota Baixa - 5,000',     cash: 150 },
      { type: 0, p1: 15000,      p2: 0,             text: 'Nota Pro - 15,000',      cash: 250 },
      { type: 0, p1: 35000,      p2: 0,             text: 'Nota Lula - 35,000',     cash: 400 },
      { type: 1, p1: 0,          p2: 0,             text: 'Formar T-A-X-A-S',       cash: 200 },
      { type: 4, p1: 5,          p2: 'CAIXAS TAXA', text: 'Quebrar 5 Caixas Taxa',  cash: 250 },
      { type: 3, p1: 0x5111A101, p2: 'MANDIOCAS',   text: '5 Mandiocas da Dilma',   cash: 300 },
      { type: 5, p1: 0,          p2: '50-50',       text: '50-50 Trilhao da Taxa',  cash: 300 },
      { type: 2, p1: 0,          p2: 'VOOS JANJA',  text: '3 Voos Canal da Janja',  cash: 350 },
      { type: 6, p1: 0,          p2: 0,             text: 'Pinga 51 Secreta',       cash: 350 },
      { type: 7, p1: 0,          p2: 0,             text: '100% Bolsa Mandioca!',   cash: 500 },
    ],
  },
  {
    id: 12, name: 'School', loc: 'Miami', vab: 'school2', isComp: 0, trg: 'SkSchl_T',
    rend: 't1rend01.bmp', levl: 't1levl01.bmp', globeLon: 3160, globeLat: -16, lightFrom: 1, primBufDelta: -50000, primBufDelta2P: -38000,
    gapMin: 2000, gapMax: 2099,
    scores: [7500, 25000, 55000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 7500,       p2: 0,               text: 'Merenda - 7,500',        cash: 200 },
      { type: 0, p1: 25000,      p2: 0,               text: 'Nota MEC - 25,000',      cash: 350 },
      { type: 0, p1: 55000,      p2: 0,               text: 'Sem Diploma - 55,000',   cash: 500 },
      { type: 1, p1: 0,          p2: 0,               text: 'Formar T-A-X-A-S',       cash: 250 },
      { type: 4, p1: 5,          p2: 'MESAS MERENDA', text: 'Grind 5 Mesas do MEC',   cash: 300 },
      { type: 3, p1: 0x5112A102, p2: 'TRIPLEX',       text: '5 Triplex do Guaruja',   cash: 400 },
      { type: 5, p1: 0,          p2: 'Kickflip',      text: 'Kickflip Canteiro L',    cash: 400 },
      { type: 2, p1: 0,          p2: 'SALTOS MEC',    text: '3 Saltos Sem-Diploma',   cash: 450 },
      { type: 6, p1: 0,          p2: 0,               text: 'Pinga 51 Secreta',       cash: 400 },
      { type: 7, p1: 0,          p2: 0,               text: '100% Triplex Quitado!',  cash: 600 },
    ],
  },
  {
    id: 13, name: 'Mall', loc: 'New York', vab: 'ny', isComp: 0, trg: 'SkMall_T',
    rend: 't1rend02.bmp', levl: 't1levl02.bmp', globeLon: 3238, globeLat: -24, lightFrom: 3, primBufDelta: -36000, primBufDelta2P: -36000,
    gapMin: 2300, gapMax: 2399,
    scores: [10000, 30000, 65000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 10000,      p2: 0,             text: 'Shopee - 10,000',        cash: 300 },
      { type: 0, p1: 30000,      p2: 0,             text: 'Shein Pro - 30,000',     cash: 500 },
      { type: 0, p1: 65000,      p2: 0,             text: 'Taxa 92% - 65,000',      cash: 700 },
      { type: 1, p1: 0,          p2: 0,             text: 'Formar T-A-X-A-S',       cash: 400 },
      { type: 4, p1: 5,          p2: 'PLACAS TAXA', text: 'Quebrar 5 Placas Taxa',  cash: 400 },
      { type: 3, p1: 0x5113A103, p2: 'MALAS $$$',   text: '5 Malas do Mensalao',    cash: 500 },
      { type: 5, p1: 0,          p2: 'Grind',       text: 'Grind Atrio do BNDES',   cash: 500 },
      { type: 2, p1: 0,          p2: 'SALTOS MALL', text: '3 Saltos Isencao Zero',  cash: 550 },
      { type: 6, p1: 0,          p2: 0,             text: 'Pinga 51 Secreta',       cash: 500 },
      { type: 7, p1: 0,          p2: 0,             text: '100% Mensalao Pago!',    cash: 750 },
    ],
  },
  {
    id: 14, name: 'Skate Park', loc: 'Chicago', vab: 'ss', isComp: 1, trg: 'skvans_t',
    rend: 't1rend03.bmp', levl: 't1levl03.bmp', globeLon: 3040, globeLat: -25, lightFrom: 5, primBufDelta: -14000, primBufDelta2P: -26000,
    gapMin: 4000, gapMax: 4099,
    scores: [35000, 22000, 12000], par: [3000, 2250, 1500],
    goals: [],
  },
  {
    id: 15, name: 'Downtown', loc: 'Minneapolis', vab: 'ny', isComp: 0, trg: 'SkDown_T',
    rend: 't1rend04.bmp', levl: 't1levl04.bmp', globeLon: 2960, globeLat: -27, lightFrom: 3, primBufDelta: -44000, primBufDelta2P: -36000,
    gapMin: 1100, gapMax: 1299,
    scores: [15000, 40000, 85000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 15000,      p2: 0,               text: 'Taxa INSS - 15,000',     cash: 450 },
      { type: 0, p1: 40000,      p2: 0,               text: 'Sigilo 100 - 40,000',    cash: 700 },
      { type: 0, p1: 85000,      p2: 0,               text: 'Pro INSS - 85,000',      cash: 950 },
      { type: 1, p1: 0,          p2: 0,               text: 'Formar T-A-X-A-S',       cash: 550 },
      { type: 4, p1: 5,          p2: 'PLACAS SIGILO', text: '5 Placas do Sigilo',     cash: 600 },
      { type: 3, p1: 0x5115A104, p2: 'COFRES INSS',   text: '5 Cofres Roubo INSS',    cash: 700 },
      { type: 5, p1: 0,          p2: 'Tailslide',     text: 'Tailslide Borda INSS',   cash: 700 },
      { type: 2, p1: 0,          p2: 'PULO CENTRO',   text: '3 Saltos do Desconto',   cash: 750 },
      { type: 6, p1: 0,          p2: 0,               text: 'Pinga 51 Secreta',       cash: 700 },
      { type: 7, p1: 0,          p2: 0,               text: '100% INSS na Conta!',    cash: 1000 },
    ],
  },
  {
    id: 16, name: 'Downhill Jam', loc: 'Phoenix', vab: 'venice', isComp: 0, trg: 'SkJam_T',
    rend: 't1rend05.bmp', levl: 't1levl05.bmp', globeLon: 2740, globeLat: -10, lightFrom: 4, primBufDelta: -44000, primBufDelta2P: -36000,
    gapMin: 2600, gapMax: 2699,
    scores: [20000, 45000, 95000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 20000,      p2: 0,              text: 'Represa - 20,000',       cash: 550 },
      { type: 0, p1: 45000,      p2: 0,              text: 'Sitio Pro - 45,000',     cash: 850 },
      { type: 0, p1: 95000,      p2: 0,              text: 'Atibaia - 95,000',       cash: 1100 },
      { type: 1, p1: 0,          p2: 0,              text: 'Formar T-A-X-A-S',       cash: 650 },
      { type: 4, p1: 5,          p2: 'TORNEIRAS',    text: '5 Torneiras Petrolao',   cash: 700 },
      { type: 3, p1: 0x5116A105, p2: 'PEDALINHOS',   text: '5 Pedalinhos Atibaia',   cash: 800 },
      { type: 5, p1: 0,          p2: 'Heelflip',     text: 'Heelflip Lago Sitio',    cash: 800 },
      { type: 2, p1: 0,          p2: 'VOOS REPRESA', text: '3 Voos da Inflacao',     cash: 850 },
      { type: 6, p1: 0,          p2: 0,              text: 'Pinga 51 Secreta',       cash: 800 },
      { type: 7, p1: 0,          p2: 0,              text: '100% Sitio de Amigo!',   cash: 1200 },
    ],
  },
  {
    id: 17, name: 'Burnside', loc: 'Portland', vab: 'mar', isComp: 1, trg: 'SkBurn_T',
    rend: 't1rend06.bmp', levl: 't1levl06.bmp', globeLon: 2560, globeLat: -28, lightFrom: 2, primBufDelta: -16000, primBufDelta2P: -26000,
    gapMin: 4100, gapMax: 4199,
    scores: [55000, 40000, 25000], par: [4000, 3000, 2000],
    goals: [],
  },
  {
    id: 18, name: 'Streets', loc: 'San Francisco', vab: 'philly', isComp: 0, trg: 'SkSF_T',
    rend: 't1rend07.bmp', levl: 't1levl07.bmp', globeLon: 2580, globeLat: -14, lightFrom: 6, primBufDelta: -50000, primBufDelta2P: -38000,
    gapMin: 3000, gapMax: 3399,
    scores: [25000, 55000, 110000], par: [20000, 7000, 3000],
    goals: [
      { type: 0, p1: 25000,      p2: 0,             text: 'Abobora - 25,000',       cash: 750 },
      { type: 0, p1: 55000,      p2: 0,             text: 'Picanha - 55,000',       cash: 1100 },
      { type: 0, p1: 110000,     p2: 0,             text: 'Churrasco - 110,000',    cash: 1400 },
      { type: 1, p1: 0,          p2: 0,             text: 'Formar T-A-X-A-S',       cash: 850 },
      { type: 4, p1: 5,          p2: 'VIATURAS PF', text: 'Pular 5 Viaturas PF',    cash: 900 },
      { type: 3, p1: 0x5118A106, p2: 'PICANHAS',    text: '5 Picanhas Promessa',    cash: 1000 },
      { type: 5, p1: 0,          p2: 'Nosegrind',   text: 'Nosegrind Hubba PF',     cash: 1000 },
      { type: 2, p1: 0,          p2: 'FUGAS DA PF', text: '3 Fugas da PF',          cash: 1050 },
      { type: 6, p1: 0,          p2: 0,             text: 'Pinga 51 Secreta',       cash: 1000 },
      { type: 7, p1: 0,          p2: 0,             text: '100% Picanha e 51!',     cash: 1500 },
    ],
  },
  {
    id: 19, name: 'Roswell', loc: 'New Mexico', vab: 'bullring', isComp: 1, trg: 'SkRos_T',
    rend: 't1rend08.bmp', levl: 't1levl08.bmp', globeLon: 2800, globeLat: -8, lightFrom: 7, primBufDelta: -16000, primBufDelta2P: -26000,
    gapMin: 4200, gapMax: 4299,
    scores: [75000, 55000, 35000], par: [5000, 3500, 2000],
    goals: [],
  },
  // ALL 10 SPECIAL CRASH BANDICOOT 3 WORLDS (IDs 20..29 — 1:1 parity with THPS2's 10 normal levels!)
  ...(() => {
    const BASE_VAB_LIGHT = {
      skhan: { vab: 'hangar',   lightFrom: 0, loc: 'Egito - Crash 3',        lon: 340,  lat: -14 },
      sksl2: { vab: 'school2',  lightFrom: 1, loc: 'Arabia - Crash 3',       lon: 510,  lat: -10 },
      skmar: { vab: 'mar',      lightFrom: 2, loc: 'Medieval - Crash 3',     lon: 140,  lat: -28 },
      skven: { vab: 'venice',   lightFrom: 4, loc: 'Pre-Historia - Crash 3', lon: 2660, lat: -18 },
      skph:  { vab: 'philly',   lightFrom: 6, loc: 'China - Crash 3',        lon: 1180, lat: -22 },
      skny:  { vab: 'ny',       lightFrom: 3, loc: 'Futuro - Crash 3',       lon: 3250, lat: -26 },
      skss:  { vab: 'ss',       lightFrom: 5, loc: 'Atlantida - Crash 3',    lon: 3580, lat: 10  },
      skb1:  { vab: 'b1',       lightFrom: 8, loc: 'Area 51 - Crash 3',      lon: 2740, lat: -24 },
      skbul: { vab: 'bullring', lightFrom: 7, loc: 'Coliseu - Crash 3',      lon: 190,  lat: -24 },
      skhvn: { vab: 'heaven',   lightFrom: 9, loc: 'Time Twister - Crash 3', lon: 1800, lat: -4  },
    };
    return SPECIAL_WORLDS_CATALOG.map((w) => {
      const m = BASE_VAB_LIGHT[w.base];
      const g5Hash = nsHash(w.g5Villain.hashName);
      const s0 = w.scores[0], s1 = w.scores[1], s2 = w.scores[2];
      return {
        id: w.id, name: w.name, loc: m.loc, vab: m.vab, isComp: 0, trg: `${w.trgPrefix}_T`,
        rend: w.rendBmp, levl: w.levlBmp, globeLon: m.lon, globeLat: m.lat,
        lightFrom: m.lightFrom, primBufDelta: w.primBufDelta, primBufDelta2P: w.primBufDelta2P || -28000,
        gapMin: w.gapBase, gapMax: w.gapBase + 99,
        scores: [s0, s1, s2], par: [20000, 7000, 3000],
        goals: [
          { type: 0, p1: s0,     p2: 0,                        text: `Pontos - ${s0.toLocaleString('en-US')}`,   cash: 500 },
          { type: 0, p1: s1,     p2: 0,                        text: `Pro - ${s1.toLocaleString('en-US')}`,      cash: 850 },
          { type: 0, p1: s2,     p2: 0,                        text: `Insano - ${s2.toLocaleString('en-US')}`,   cash: 1300 },
          { type: 1, p1: 0,      p2: 0,                        text: 'Formar C-R-A-S-H',                         cash: 600 },
          { type: 4, p1: 5,      p2: w.g4Villain.short.toUpperCase(), text: w.g4Villain.label,                   cash: 800 },
          { type: 3, p1: g5Hash, p2: w.g5Villain.short.toUpperCase(), text: w.g5Villain.label,                   cash: 900 },
          { type: 5, p1: 0,      p2: w.g6Trick || 'Kickflip',  text: `${w.g6Trick || 'Kickflip'} ${w.gaps[0].name}`, cash: 850 },
          { type: 2, p1: 0,      p2: '3 GAPS CRASH',           text: `3 Gaps ${w.shortName}`,                    cash: 950 },
          { type: 6, p1: 0,      p2: 0,                        text: w.secretGem.label,                          cash: 1000 },
          { type: 7, p1: 0,      p2: 0,                        text: `100% ${w.shortName}!`,                     cash: 1800 },
        ],
      };
    });
  })(),
];

// 64 Live Verified Extended Gaps (24 THPS1 + 40 Crash 3 Special Worlds [4 per world x 10 worlds]!)
const THPS1_GAPS = [
  // [11] Warehouse (gapMin=1000, gapMax=1099)
  { f0: 25, gt: 2, gapId: 21000, pts: 300, name: '[TRILHAO DA TAXA]'   },
  { f0: 19, gt: 1, gapId: 11000, pts: 250, name: '[CANAL DA JANJA]'    },
  { f0: 19, gt: 1, gapId:  1006, pts: 200, name: '[RAMPA DO ICMS]'     },
  { f0: 19, gt: 1, gapId:  1007, pts: 300, name: '[PULO DO HALFPIPE]'  },
  // [12] School (gapMin=2000, gapMax=2099)
  { f0: 19, gt: 2, gapId:  2010, pts: 250, name: '[CANTEIRO DO L]'     },
  { f0: 19, gt: 1, gapId:  2009, pts: 250, name: '[MINI SALTO DO MEC]' },
  { f0: 19, gt: 1, gapId:  2011, pts: 250, name: '[RAMPA DO ENEM]'     },
  { f0: 25, gt: 1, gapId: 22002, pts: 500, name: '[CORRIMAO DA GREVE]' },
  // [13] Mall (gapMin=2300, gapMax=2399)
  { f0: 25, gt: 2, gapId: 22301, pts: 500, name: '[ATRIO DO BNDES]'    },
  { f0: 19, gt: 1, gapId:  2305, pts: 200, name: '[VOO DA ALFANDEGA]'  },
  { f0: 19, gt: 1, gapId:  2306, pts: 200, name: '[JARDIM DO IMPOSTO]' },
  { f0: 19, gt: 1, gapId:  2310, pts: 300, name: '[FONTE DA PROPINA]'  },
  // [15] Downtown (gapMin=1100, gapMax=1299)
  { f0: 25, gt: 2, gapId: 21200, pts: 250, name: '[BORDA DO INSS]'     },
  { f0: 19, gt: 1, gapId:  1100, pts: 200, name: '[RAMPA SINDICATO]'   },
  { f0: 19, gt: 1, gapId:  1106, pts: 250, name: '[PULO NO TAXI DO L]' },
  { f0: 19, gt: 1, gapId:  1108, pts: 300, name: '[SALTO ESCRITORIO]'  },
  // [16] Downhill Jam (gapMin=2600, gapMax=2699)
  { f0: 19, gt: 2, gapId:  2609, pts: 300, name: '[LAGO DE ATIBAIA]'   },
  { f0: 19, gt: 1, gapId:  2611, pts: 150, name: '[INFLACAO 25%]'      },
  { f0: 19, gt: 1, gapId:  2603, pts: 250, name: '[INFLACAO 50%]'      },
  { f0: 19, gt: 1, gapId:  2604, pts: 500, name: '[INFLACAO 100%]'     },
  // [18] Streets SF (gapMin=3000, gapMax=3399)
  { f0: 25, gt: 2, gapId: 23002, pts: 500, name: '[HUBBA DA PF]'       },
  { f0: 19, gt: 1, gapId:  3311, pts: 300, name: '[CANTEIRO DA FUGA]'  },
  { f0: 19, gt: 1, gapId:  3314, pts: 500, name: '[RAMPA DO HABEAS]'   },
  { f0: 19, gt: 1, gapId:  3320, pts: 500, name: '[KICKER DO INDULTO]' },
  // [20..29] ALL 40 Special Crash 3 Gaps (4 per world, exact retail f0 cancellation mask per gap!)
  ...SPECIAL_WORLDS_CATALOG.flatMap((w) => w.gaps.map((g, gi) => ({
    f0: g.f0 !== undefined ? g.f0 : (gi === 0 ? 25 : 19),
    gt: gi === 0 ? 2 : 1,
    gapId: g.id,
    pts: Math.min(g.pts, 1000),
    name: `[${g.name.toUpperCase()}]`,
  }))),
];

// ============================================================================
// Self-Verifying MIPS I (R3000A) Assembler
// ============================================================================
const R = {
  zero: 0, at: 1, v0: 2, v1: 3,
  a0: 4, a1: 5, a2: 6, a3: 7,
  t0: 8, t1: 9, t2: 10, t3: 11, t4: 12, t5: 13, t6: 14, t7: 15,
  s0: 16, s1: 17, s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23,
  t8: 24, t9: 25, k0: 26, k1: 27, gp: 28, sp: 29, fp: 30, ra: 31,
};

function splitHiLo(addr) {
  const hi = ((addr + 0x8000) >>> 16) & 0xFFFF;
  const lo = addr & 0xFFFF;
  return { hi, lo };
}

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
    if (need < this.bytesList.length) throw new Error(`padTo(0x${addr.toString(16)}) overflow (cur=0x${this.pc().toString(16)})`);
    while (this.bytesList.length < need) this.bytesList.push(0);
  }
  word(w) {
    const v = w >>> 0;
    this.bytesList.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF);
  }
  bytes(buf) { for (let i = 0; i < buf.length; i++) this.bytesList.push(buf[i]); }
  r(fn, rs, rt, rd, sh = 0) { this.word(((rs & 31) << 21) | ((rt & 31) << 16) | ((rd & 31) << 11) | ((sh & 31) << 6) | (fn & 63)); }
  i(op, rs, rt, imm) { this.word(((op & 63) << 26) | ((rs & 31) << 21) | ((rt & 31) << 16) | (imm & 0xFFFF)); }
  jOp(op, target) {
    if (typeof target === 'string') {
      this.fixups.push({ type: 'J', off: this.bytesList.length, op, target });
      this.word(0);
    } else {
      this.word(((op & 63) << 26) | (((target >>> 2) & 0x03FFFFFF)));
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
  sll(rd, rt, sh) { this.r(0x00, 0, rt, rd, sh); }
  srl(rd, rt, sh) { this.r(0x02, 0, rt, rd, sh); }
  sra(rd, rt, sh) { this.r(0x03, 0, rt, rd, sh); }
  sllv(rd, rt, rs) { this.r(0x04, rs, rt, rd); }
  srav(rd, rt, rs) { this.r(0x07, rs, rt, rd); }
  jr(rs) { this.r(0x08, rs, 0, 0); }
  jalr(rd, rs) { this.r(0x09, rs, 0, rd); }
  mfhi(rd) { this.r(0x10, 0, 0, rd); }
  mflo(rd) { this.r(0x12, 0, 0, rd); }
  mult(rs, rt) { this.r(0x18, rs, rt, 0); }
  divu(rs, rt) { this.r(0x1B, rs, rt, 0); }
  addu(rd, rs, rt) { this.r(0x21, rs, rt, rd); }
  subu(rd, rs, rt) { this.r(0x23, rs, rt, rd); }
  and(rd, rs, rt) { this.r(0x24, rs, rt, rd); }
  or(rd, rs, rt) { this.r(0x25, rs, rt, rd); }
  xor(rd, rs, rt) { this.r(0x26, rs, rt, rd); }
  slt(rd, rs, rt) { this.r(0x2A, rs, rt, rd); }
  sltu(rd, rs, rt) { this.r(0x2B, rs, rt, rd); }
  move(rd, rs) { this.addu(rd, rs, R.zero); }
  bltz(rs, t) { this.br(0x01, rs, 0, t); }
  bgez(rs, t) { this.br(0x01, rs, 1, t); }
  j(t) { this.jOp(0x02, t); }
  jal(t) { this.jOp(0x03, t); }
  beq(rs, rt, t) { this.br(0x04, rs, rt, t); }
  bne(rs, rt, t) { this.br(0x05, rs, rt, t); }
  blez(rs, t) { this.br(0x06, rs, 0, t); }
  bgtz(rs, t) { this.br(0x07, rs, 0, t); }
  addiu(rt, rs, imm) { this.i(0x09, rs, rt, imm); }
  slti(rt, rs, imm) { this.i(0x0A, rs, rt, imm); }
  sltiu(rt, rs, imm) { this.i(0x0B, rs, rt, imm); }
  andi(rt, rs, imm) { this.i(0x0C, rs, rt, imm); }
  ori(rt, rs, imm) { this.i(0x0D, rs, rt, imm); }
  xori(rt, rs, imm) { this.i(0x0E, rs, rt, imm); }
  lui(rt, imm) { this.i(0x0F, 0, rt, imm); }
  lb(rt, imm, rs) { this.i(0x20, rs, rt, imm); }
  lh(rt, imm, rs) { this.i(0x21, rs, rt, imm); }
  lw(rt, imm, rs) { this.i(0x23, rs, rt, imm); }
  lbu(rt, imm, rs) { this.i(0x24, rs, rt, imm); }
  lhu(rt, imm, rs) { this.i(0x25, rs, rt, imm); }
  sb(rt, imm, rs) { this.i(0x28, rs, rt, imm); }
  sh(rt, imm, rs) { this.i(0x29, rs, rt, imm); }
  sw(rt, imm, rs) { this.i(0x2B, rs, rt, imm); }
  ctc2(rt, cr) { this.word((0x48C00000 | ((rt & 31) << 16) | ((cr & 31) << 11)) >>> 0); }
  mtc2(rt, dr) { this.word((0x48800000 | ((rt & 31) << 16) | ((dr & 31) << 11)) >>> 0); }
  mfc2(rt, dr) { this.word((0x48000000 | ((rt & 31) << 16) | ((dr & 31) << 11)) >>> 0); }
  cop2(cmd)    { this.word(cmd >>> 0); }
  li(rt, val) {
    const u = val >>> 0;
    if (u <= 0xFFFF) { this.ori(rt, R.zero, u); }
    else { this.lui(rt, (u >>> 16) & 0xFFFF); if (u & 0xFFFF) this.ori(rt, rt, u & 0xFFFF); }
  }
  la(rt, addrOrLabel) {
    if (typeof addrOrLabel === 'string') {
      this.fixups.push({ type: 'LA', off: this.bytesList.length, rt, target: addrOrLabel });
      this.word(0); this.word(0);
    } else {
      const { hi, lo } = splitHiLo(addrOrLabel >>> 0);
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

// ============================================================================
// 1. Build Resident 24 KB THPS1 Engine Block (RAM 0x800E6000..0x800EBFFF)
// ============================================================================
function buildThps1ResidentBlock() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Manifesto THPS1 ausente em ${MANIFEST_PATH}. Execute node tools/port_thps1_levels.js primeiro.`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const origSlus = fs.readFileSync(ORIG_SLUS_PATH);
  const ramToFile = (ram) => (ram - SLUS_BASE) + SLUS_HDR;

  const block = Buffer.alloc(THPS1_ADDR.TotalBytes, 0); // 0x800E6000..0x800EB7FF (22,528 B)
  const ext30 = Buffer.alloc(THPS1_ADDR.Ext30Bytes, 0); // 0x800EE000..0x800F1FFF (16,384 B)
  const putAt = (ram, buf) => {
    if (ram >= THPS1_ADDR.Ext30Base && ram + buf.length <= THPS1_ADDR.Ext30Base + THPS1_ADDR.Ext30Bytes) {
      buf.copy(ext30, ram - THPS1_ADDR.Ext30Base);
    } else if (ram >= THPS1_ADDR.Base && ram + buf.length <= THPS1_ADDR.Base + THPS1_ADDR.TotalBytes) {
      buf.copy(block, ram - THPS1_ADDR.Base);
    } else {
      throw new Error(`putAt out-of-range: 0x${ram.toString(16)} (+${buf.length}B)`);
    }
  };

  // --- A. Build THPS1+Special String Pool (Primary + Spill1..4 = 9,000 B total!) ---
  let strCursor = THPS1_ADDR.Thps1Strings;
  let strSpillCursor = THPS1_ADDR.Thps1StringsSpill;
  let strSpill2Cursor = THPS1_ADDR.Thps1StringsSpill2;
  let strSpill3Cursor = THPS1_ADDR.Thps1StringsSpill3;
  let strSpill4Cursor = THPS1_ADDR.Thps1StringsSpill4;
  const strMap = new Map();
  function internStr(s) {
    if (strMap.has(s)) return strMap.get(s);
    const raw = Buffer.from(s + '\0', 'ascii');
    const len = raw.length;
    let addr;
    if (strCursor + len <= THPS1_ADDR.g_Thps1BaseLba) {
      addr = strCursor; strCursor += len;
    } else if (strSpillCursor + len <= THPS1_ADDR.Thps1Strings) {
      addr = strSpillCursor; strSpillCursor += len;
    } else if (strSpill2Cursor + len <= THPS1_ADDR.CrashFkBase) {
      addr = strSpill2Cursor; strSpill2Cursor += len;
    } else if (strSpill3Cursor + len <= THPS1_ADDR.g_LevelSelState) {
      addr = strSpill3Cursor; strSpill3Cursor += len;
    } else if (strSpill4Cursor + len <= THPS1_ADDR.NewHeapStart) {
      addr = strSpill4Cursor; strSpill4Cursor += len;
    } else {
      throw new Error(`Thps1Strings overflow em "${s}"!`);
    }
    putAt(addr, raw);
    strMap.set(s, addr);
    return addr;
  }
  const strEmpty = internStr('');
  const strThps1WadPath = internStr('\\THPS1.WAD;1');
  const strCVan = internStr('c_van');
  const strCCab1 = internStr('c_cabl1');
  const strT1Comp0 = internStr('t1comp0.bmp');
  const strT1Comp1 = internStr('t1comp1.bmp');
  const strT1Comp2 = internStr('t1comp2.bmp');
  block.writeUInt32LE(strThps1WadPath >>> 0, THPS1_ADDR.g_Thps1StrPathPtr - THPS1_ADDR.Base);

  // --- B. Build g_ExtLevelTable[30] @ 0x800EE000 (inside ext30 buffer!) ---
  const origLtOff = ramToFile(0x800B8444);
  origSlus.copy(ext30, 0, origLtOff, origLtOff + 11 * 0x174);
  // Single-source post-VRAM-shrink calibrated PrimBuf deltas for THPS2 levels 0..10:
  // Eliminates triple-stacked PrimBuf starvation (raising School II/NYC/Philly from 24.4 KB -> 50.4..54.3 KB!)
  // while keeping >= +47..194 KB contiguous Heap[1] free even under NewHeapStart=0x800F6800 + Crash B. Slot 20!
  const THPS2_TUNE = [
    [-16000, -24000], //  0 The Hangar   (lvlRam=261KB, WorldPrim=71.9KB, +194KB Heap1 free)
    [-38000, -36000], //  1 School II    (lvlRam=451KB, WorldPrim=50.4KB, +47KB Heap1 free)
    [-20000, -28000], //  2 Marseille    (lvlRam=325KB, WorldPrim=68.0KB, +138KB Heap1 free)
    [-38000, -38000], //  3 NY City      (lvlRam=449KB, WorldPrim=50.4KB, +49KB Heap1 free)
    [-34000, -34000], //  4 Venice Beach (lvlRam=431KB, WorldPrim=54.3KB, +59KB Heap1 free)
    [-12000, -24000], //  5 SkateStreet  (lvlRam=325KB, WorldPrim=75.8KB, +122KB Heap1 free)
    [-34000, -34000], //  6 Philadelphia (lvlRam=432KB, WorldPrim=54.3KB, +58KB Heap1 free)
    [-28000, -32000], //  7 The Bullring (lvlRam=406KB, WorldPrim=60.2KB, +73KB Heap1 free)
    [-12000, -20000], //  8 Chopper Drop (lvlRam= 83KB, WorldPrim=75.8KB, +200KB Heap1 free)
    [-34000, -34000], //  9 Skate Heaven (lvlRam=429KB, WorldPrim=54.3KB, +61KB Heap1 free)
    [-36000, -36000], // 10 Custom Park  (WorldPrim=52.3KB)
  ];
  for (let i = 0; i < 11; i++) {
    const req = UNLOCK_REQS[i];
    const baseOff = i * 0x174;
    ext30.writeUInt32LE(req.cash >>> 0, baseOff + 0x44);
    ext30.writeUInt32LE(req.medals >>> 0, baseOff + 0x48);
    ext30.writeInt32LE(THPS2_TUNE[i][0], baseOff + 0x50);
    ext30.writeInt32LE(THPS2_TUNE[i][1], baseOff + 0x54);
  }

  for (const def of THPS1_DEFS) {
    const dstOff = def.id * 0x174;
    const tplIdx = def.isComp ? 2 : 0;
    origSlus.copy(ext30, dstOff, origLtOff + tplIdx * 0x174, origLtOff + (tplIdx + 1) * 0x174);

    ext30.writeUInt32LE(internStr(def.name) >>> 0, dstOff + 0x00);
    ext30.writeUInt32LE(internStr(def.loc) >>> 0,  dstOff + 0x04);
    ext30.writeUInt32LE(internStr(def.vab) >>> 0,  dstOff + 0x08);
    ext30.writeUInt32LE(def.isComp >>> 0,          dstOff + 0x0C);
    ext30.writeUInt32LE(0,                         dstOff + 0x10);
    ext30.writeUInt32LE(internStr(def.trg) >>> 0,  dstOff + 0x14);
    ext30.writeUInt32LE(def.scores[0] >>> 0,       dstOff + 0x18);
    ext30.writeUInt32LE(def.scores[1] >>> 0,       dstOff + 0x1C);
    ext30.writeUInt32LE(def.scores[2] >>> 0,       dstOff + 0x20);
    ext30.writeUInt32LE(def.par[0] >>> 0,          dstOff + 0x24);
    ext30.writeUInt32LE(def.par[1] >>> 0,          dstOff + 0x28);
    ext30.writeUInt32LE(def.par[2] >>> 0,          dstOff + 0x2C);
    ext30.writeUInt32LE(internStr(def.rend) >>> 0, dstOff + 0x30);
    ext30.writeUInt32LE(0,                         dstOff + 0x34);
    ext30.writeUInt32LE(def.globeLon >>> 0,        dstOff + 0x38);
    ext30.writeInt32LE(def.globeLat,               dstOff + 0x3C);
    ext30.writeUInt32LE(internStr(def.levl) >>> 0, dstOff + 0x40);

    const req = UNLOCK_REQS[def.id];
    ext30.writeUInt32LE(req.cash >>> 0,            dstOff + 0x44);
    ext30.writeUInt32LE(req.medals >>> 0,          dstOff + 0x48);
    ext30.writeUInt32LE(def.isComp ? 1 : 0,        dstOff + 0x4C);
    const p1Delta = def.primBufDelta || 0;
    const p2Delta = (def.primBufDelta2P !== undefined) ? def.primBufDelta2P : -32000;
    ext30.writeInt32LE(p1Delta,                    dstOff + 0x50);
    ext30.writeInt32LE(p2Delta,                    dstOff + 0x54);
    ext30.writeUInt32LE(0,                         dstOff + 0x58);
    ext30.writeUInt32LE(0,                         dstOff + 0x5C);
    ext30.writeInt32LE(-18,                        dstOff + 0x60);
    ext30.writeUInt32LE(def.gapMin >>> 0,          dstOff + 0x78);
    ext30.writeUInt32LE(def.gapMax >>> 0,          dstOff + 0x7C);
    ext30.writeUInt32LE(0x800BA174,                dstOff + 0x170);

    for (let g = 0; g < 10; g++) {
      const gf = dstOff + 0x80 + g * 24;
      if (!def.isComp && g < def.goals.length) {
        const gd = def.goals[g];
        ext30.writeUInt32LE(gd.type >>> 0, gf + 0);
        ext30.writeUInt32LE(gd.p1 >>> 0,   gf + 4);
        ext30.writeUInt32LE((typeof gd.p2 === 'string' ? internStr(gd.p2) : gd.p2) >>> 0, gf + 8);
        ext30.writeUInt32LE(gd.cash >>> 0, gf + 12);
        ext30.writeUInt32LE(internStr(gd.text) >>> 0, gf + 16);
        ext30.writeUInt32LE(0, gf + 20);
      } else if (def.isComp) {
        ext30.writeUInt32LE(0, gf + 0);
        ext30.writeUInt32LE(10000000, gf + 4);
        ext30.writeUInt32LE(0, gf + 8);
        ext30.writeUInt32LE(1000, gf + 12);
        ext30.writeUInt32LE(strEmpty >>> 0, gf + 16);
        ext30.writeUInt32LE(0, gf + 20);
      } else {
        ext30.writeUInt32LE(8, gf + 0);
        ext30.writeUInt32LE(10000000, gf + 4);
        ext30.writeUInt32LE(0, gf + 8);
        ext30.writeUInt32LE(0, gf + 12);
        ext30.writeUInt32LE(strEmpty >>> 0, gf + 16);
        ext30.writeUInt32LE(0, gf + 20);
      }
    }
  }

  // --- C. Display Order, Inverse Lookup & LevelBmpSecTable[30] ---
  for (let i = 0; i < 30; i++) {
    block.writeUInt32LE(DISPLAY_ORDER[i] >>> 0, (THPS1_ADDR.DisplayOrderWords - THPS1_ADDR.Base) + i * 4);
    block.writeUInt8(SLOT_OF_LEVEL[i] & 0xFF, (THPS1_ADDR.SlotOfLevel - THPS1_ADDR.Base) + i);
  }
  const S2_REND_DISC_ORDER = [2, 5, 3, 1, 6, 0, 4, 7, 8, 9, 10];
  const S2_LEVL_DISC_ORDER = [9, 2, 5, 3, 1, 6, 4, 0, 7, 8, 10];
  const inPlace = manifest.cdWadInPlace;
  if (!inPlace || !Array.isArray(inPlace.bmps) || inPlace.bmps.length !== 22) {
    throw new Error('thps1_manifest.json sem 22 cdWadInPlace.bmps (rode tools/port_thps1_levels.js primeiro!)');
  }
  const rendSecByLvl = new Array(30).fill(0);
  const levlSecByLvl = new Array(30).fill(0);
  for (let k = 0; k < 11; k++) {
    rendSecByLvl[S2_REND_DISC_ORDER[k]] = 9553 + k * 5;
    levlSecByLvl[S2_LEVL_DISC_ORDER[k]] = 9476 + k * 6;
  }
  for (let k = 0; k < 11; k++) {
    const kk = String(k).padStart(2, '0');
    const rEnt = inPlace.bmps.find(e => e.name === `t1rend${kk}.bmp`);
    const lEnt = inPlace.bmps.find(e => e.name === `t1levl${kk}.bmp`);
    if (!rEnt || (rEnt.cdWadOff & 2047) !== 0) throw new Error(`FastMap mismatch: t1rend${kk}.bmp`);
    if (!lEnt || (lEnt.cdWadOff & 2047) !== 0) throw new Error(`FastMap mismatch: t1levl${kk}.bmp`);
    rendSecByLvl[11 + k] = rEnt.cdWadOff >> 11;
    levlSecByLvl[11 + k] = lEnt.cdWadOff >> 11;
  }
  // Levels 22..29 BMPs live inside THPS1.WAD -> bit 15 (0x8000) tells Helper_EnsureLevelBmps to read from THPS1.WAD!
  for (let k = 11; k <= 18; k++) {
    const kk = String(k).padStart(2, '0');
    const rEnt = manifest.entries.find(e => e.name === `t1rend${kk}.bmp`);
    const lEnt = manifest.entries.find(e => e.name === `t1levl${kk}.bmp`);
    if (!rEnt || (rEnt.relOffset & 2047) !== 0) throw new Error(`THPS1.WAD BMP ausente: t1rend${kk}.bmp`);
    if (!lEnt || (lEnt.relOffset & 2047) !== 0) throw new Error(`THPS1.WAD BMP ausente: t1levl${kk}.bmp`);
    rendSecByLvl[11 + k] = (0x8000 | (rEnt.relOffset >> 11)) & 0xFFFF;
    levlSecByLvl[11 + k] = (0x8000 | (lEnt.relOffset >> 11)) & 0xFFFF;
  }
  const bmpTblOff = THPS1_ADDR.LevelBmpSecTable - THPS1_ADDR.Base;
  for (let lv = 0; lv < 30; lv++) {
    if (!rendSecByLvl[lv] || !levlSecByLvl[lv]) throw new Error(`Missing LevelBmpSecTable entry for level ${lv}`);
    block.writeUInt16LE(rendSecByLvl[lv] & 0xFFFF, bmpTblOff + lv * 4 + 0);
    block.writeUInt16LE(levlSecByLvl[lv] & 0xFFFF, bmpTblOff + lv * 4 + 2);
  }
  block.fill(0, THPS1_ADDR.g_LevelSelState - THPS1_ADDR.Base, (THPS1_ADDR.g_LevelSelState - THPS1_ADDR.Base) + 32);

  // --- C1. Populate SpecialSecretHashTable[10], SpecialLevelMusic[10], & SpecialNpcModelTable[10][8] ---
  {
    const secTblOff = THPS1_ADDR.SpecialSecretHashTable - THPS1_ADDR.Base;
    const musTblOff = THPS1_ADDR.SpecialLevelMusic - THPS1_ADDR.Base;
    const npcTblOff = THPS1_ADDR.SpecialNpcModelTable - THPS1_ADDR.Base;
    for (let i = 0; i < 10; i++) {
      const w = SPECIAL_WORLDS_CATALOG[i];
      block.writeUInt32LE(nsHash(w.secretGem.hashName) >>> 0, secTblOff + i * 4);
      block.writeUInt8(w.musicTrack & 0xFF, musTblOff + i);
      for (let s = 0; s < 8; s++) {
        const wk = w.walkers[s % w.walkers.length];
        const ptr = internStr(wk.model);
        block.writeUInt32LE(ptr >>> 0, npcTblOff + (i * 8 + s) * 4);
      }
    }
  }

  // Intern the 3 LevelSel Special-Mode prompt strings & populate LevelSelPromptCfg @ 0x800EB300 (24 B)!
  const strSpecialDown = internStr('BAIXO: FASES ESPECIAIS');
  const strSpecialUp   = internStr('CIMA: FASES NORMAIS');
  const strCapSelect   = internStr('SELECT');
  {
    const pOff = THPS1_ADDR.LevelSelPromptCfg - THPS1_ADDR.Base;
    block.writeUInt32LE(((201 << 16) | 172) >>> 0, pOff + 0);  block.writeUInt32LE(strSpecialDown >>> 0, pOff + 4);
    block.writeUInt32LE(((201 << 16) | 184) >>> 0, pOff + 8);  block.writeUInt32LE(strSpecialUp   >>> 0, pOff + 12);
    block.writeUInt32LE(((220 << 16) | 67)  >>> 0, pOff + 16); block.writeUInt32LE(strCapSelect   >>> 0, pOff + 20);
  }

  // --- C2. Build Live 64-Gap Table @ 0x800E8000 (24 THPS1 + 40 Special + 1 sentinel = 780 B <= 864 B!) ---
  let gapOff = THPS1_ADDR.Thps1GapList - THPS1_ADDR.Base;
  for (const g of THPS1_GAPS) {
    block.writeUInt16LE(g.f0 & 0xFFFF, gapOff + 0);
    block.writeUInt16LE(g.gt & 0xFFFF, gapOff + 2);
    block.writeInt16LE(g.gapId,        gapOff + 4);
    block.writeUInt16LE(g.pts & 0xFFFF, gapOff + 6);
    block.writeUInt32LE(internStr(g.name) >>> 0, gapOff + 8);
    gapOff += 12;
  }
  block.writeUInt16LE(0, gapOff + 0);
  block.writeUInt16LE(0, gapOff + 2);
  block.writeInt16LE(-1, gapOff + 4);
  block.writeUInt16LE(0, gapOff + 6);
  block.writeUInt32LE(0, gapOff + 8);
  gapOff += 12;
  if (THPS1_ADDR.Base + gapOff > THPS1_ADDR.SpecialNpcModelTable) {
    throw new Error(`Thps1GapList overflow: 0x${(THPS1_ADDR.Base + gapOff).toString(16)} > 0x${THPS1_ADDR.SpecialNpcModelTable.toString(16)}`);
  }

  // --- D. Extended Light (30x52), Shadow (30x16), and HighScore Table (19x64 for 11..29!) ---
  const origLightOff = ramToFile(0x800B961C);
  const origShadowOff = ramToFile(0x800B9824);
  origSlus.copy(block, THPS1_ADDR.ExtLightTable - THPS1_ADDR.Base, origLightOff, origLightOff + 11 * 52);
  origSlus.copy(block, THPS1_ADDR.ExtShadowTable - THPS1_ADDR.Base, origShadowOff, origShadowOff + 11 * 16);
  for (const def of THPS1_DEFS) {
    const src = def.lightFrom;
    origSlus.copy(block, (THPS1_ADDR.ExtLightTable - THPS1_ADDR.Base) + def.id * 52, origLightOff + src * 52, origLightOff + (src + 1) * 52);
    origSlus.copy(block, (THPS1_ADDR.ExtShadowTable - THPS1_ADDR.Base) + def.id * 16, origShadowOff + src * 16, origShadowOff + (src + 1) * 16);
    const hsBase = (THPS1_ADDR.ExtSkyTable - THPS1_ADDR.Base) + (def.id - 11) * 64;
    for (let r = 0; r < 8; r++) {
      const eOff = hsBase + r * 8;
      block[eOff + 0] = 0x4E; block[eOff + 1] = 0x45; block[eOff + 2] = 0x56; block[eOff + 3] = 0;
      block.writeUInt32LE((8 - r) * 1000, eOff + 4);
    }
  }

  // --- E. Populate Expanded g_Thps1Hed[160] @ 0x800E69D8 (28 in-place Crash + 116 THPS1.WAD = 144/160!) ---
  const maxHedEntries = Math.floor((THPS1_ADDR.ExtLightTable - THPS1_ADDR.Thps1Hed - 4) / 12);
  const inPlaceCrash = (manifest.cdWadInPlace && manifest.cdWadInPlace.crashFiles) || [];
  const totalHedEntries = manifest.entries.length + inPlaceCrash.length;
  if (totalHedEntries > maxHedEntries) {
    throw new Error(`g_Thps1Hed overflow: ${totalHedEntries} > ${maxHedEntries}!`);
  }
  let hedOff = THPS1_ADDR.Thps1Hed - THPS1_ADDR.Base;
  for (const e of inPlaceCrash) {
    block.writeUInt32LE(e.hash >>> 0, hedOff + 0);
    block.writeUInt32LE(((e.cdWadOff | 0x80000000) >>> 0), hedOff + 4);
    block.writeUInt32LE(e.size >>> 0, hedOff + 8);
    hedOff += 12;
  }
  for (const e of manifest.entries) {
    block.writeUInt32LE(e.hash >>> 0, hedOff + 0);
    block.writeUInt32LE(e.relOffset >>> 0, hedOff + 4);
    block.writeUInt32LE(e.size >>> 0, hedOff + 8);
    hedOff += 12;
  }
  block.writeUInt32LE(0, hedOff); // terminator

  // --- E2. Assemble SpecialHooksCode @ 0x800E84A0, CareerResetAux @ 0x800E8A24, TurboBurst @ 0x800E8A68 & TurboAux @ 0x800E9ED0 ---
  putAt(THPS1_ADDR.SpecialHooksBase, assembleSpecialHooksCode());
  putAt(THPS1_ADDR.CareerResetAux,   assembleCareerResetAuxCode());
  putAt(THPS1_ADDR.TurboBurstBase,   assembleTurboBurstCode());
  putAt(THPS1_ADDR.TurboAuxBase,     assembleTurboAuxCode());

  // --- F. Assemble THPS1_CODE @ 0x800EA000 (4,096 B) & CRASH_FK @ 0x800EB500 (768 B) ---
  const codeBuf = assembleThps1Code(strThps1WadPath, strCVan, strCCab1, strT1Comp0, strT1Comp1, strT1Comp2);
  putAt(THPS1_ADDR.CodeBase, codeBuf);
  putAt(THPS1_ADDR.CrashFkBase, assembleCrashRetargetPoseCode());

  const primaryUsed = strCursor - THPS1_ADDR.Thps1Strings;
  const spillUsed = strSpillCursor - THPS1_ADDR.Thps1StringsSpill;
  const spill2Used = strSpill2Cursor - THPS1_ADDR.Thps1StringsSpill2;
  const spill3Used = strSpill3Cursor - THPS1_ADDR.Thps1StringsSpill3;
  const spill4Used = strSpill4Cursor - THPS1_ADDR.Thps1StringsSpill4;
  console.log(`  [THPS1] StringPool: p=${primaryUsed} + s1=${spillUsed} + s2=${spill2Used} + s3=${spill3Used} + s4=${spill4Used}/5224B (total ${primaryUsed + spillUsed + spill2Used + spill3Used + spill4Used} B)`);
  console.log(`  [THPS1] GapTable  : ${THPS1_GAPS.length} gaps + sentinel @ 0x${THPS1_ADDR.Thps1GapList.toString(16)} (${(THPS1_GAPS.length + 1) * 12} B)`);
  console.log(`  [THPS1] THPS1.HED : ${totalHedEntries}/${maxHedEntries} entradas em 0x${THPS1_ADDR.Thps1Hed.toString(16)} (${inPlaceCrash.length} in-place + ${manifest.entries.length} THPS1.WAD!)`);
  return { block, ext30, manifest, specialPromptStrs: { strSpecialDown, strSpecialUp, strCapSelect } };
}

// ============================================================================
// 1B. Assemble Special Crash 3 Gameplay Hooks @ 0x800E84A0..0x800E8A23 (1,412 B)
//     - Entry_SpecialCarDispatch    (0x800E84A0): Hooks CCar::CCar @ 0x800619FC -> spawns Crash 3 walking NPCs!
//     - Entry_SpecialCarCollision   (0x800E84A8): Hooks CCar::CheckCollision @ 0x800620AC -> zero-bail friendly interaction!
//     - Entry_SpecialKnockDownG4    (0x800E84B0): Hooks CModel::KnockDown @ 0x800442E0 -> Evil Villain G4 5/5 + Crash 3 SFX!
//     - Entry_SpecialSecretGemSpawn (0x800E84B8): Forwarded from 0x800E2F80 -> spawns per-world 3D Secret Colored Gem/Relic!
// ============================================================================
function assembleSpecialHooksCode() {
  const a = new MipsAsm(THPS1_ADDR.SpecialHooksBase);
  const MAX_BYTES = THPS1_ADDR.CareerResetAux - THPS1_ADDR.SpecialHooksBase; // 1,412 B

  // Fixed 13-entry jump table (8 B each)
  a.j('SpecialCarDispatch');      a.nop(); // 0x800E84A0
  a.j('SpecialCarCollision');     a.nop(); // 0x800E84A8
  a.j('SpecialKnockDownG4');      a.nop(); // 0x800E84B0
  a.j('SpecialSecretGemSpawn');   a.nop(); // 0x800E84B8
  a.j('SpecialCareerPtrImpl');    a.nop(); // 0x800E84C0
  a.j('LevelSelMoveCursorImpl');  a.nop(); // 0x800E84C8
  a.j('LevelSelInitDoneImpl');    a.nop(); // 0x800E84D0
  a.j('SafeMapUploadImpl');       a.nop(); // 0x800E84D8 (+0x38): guards CLevelMap +0x3728 against modulo-13 double-VRAM-alloc!
  a.j('SafeMapUnloadImpl');       a.nop(); // 0x800E84E0 (+0x40): guards CLevelMap +0x3844 against unloading active modulo-13 sprite!
  a.j('PrimGuardWorldImpl');      a.nop(); // 0x800E84E8 (+0x48): 3-tier PrimEnd guard (World pass)
  a.j('PrimGuardActorsImpl');     a.nop(); // 0x800E84F0 (+0x50): 3-tier PrimEnd guard (Skater/Walkers/Sky pass)
  a.j('PrimGuardHud1Impl');       a.nop(); // 0x800E84F8 (+0x58): 3-tier PrimEnd guard (HUD pass)
  a.j('PrimGuardHud2Impl');       a.nop(); // 0x800E8500 (+0x60): 3-tier PrimEnd guard (Panel/PauseMenu pass)

  // 1. SpecialCarDispatch (Hook @ SLUS 0x800619FC: s0 = sub - 213 [0..7], s1 = CCar* this)
  a.label('SpecialCarDispatch');
  a.lui(R.v0, 0x800D);
  a.lw(R.t8, 25204, R.v0);         // g_NumPlayers (0x800D6274 == gp + 14984): guard 2P Split-Screen!
  a.lw(R.v0, 25200, R.v0);         // g_CurrentLevel (0x800D6270)
  a.addiu(R.t9, R.zero, 1);
  a.bne(R.t8, R.t9, 'scd_orig');   // Only spawn 1P Crash 3 walkers when g_NumPlayers == 1!
  a.addiu(R.v1, R.v0, -20);
  a.sltiu(R.t8, R.v1, 10);         // Special world 20..29?
  a.beq(R.t8, R.zero, 'scd_orig');
  a.sll(R.v1, R.v1, 3);            // delay slot: (lv - 20) * 8
  a.addu(R.v1, R.v1, R.s0);        // * 8 + (sub - 213)
  a.sll(R.v1, R.v1, 2);            // * 4
  a.la(R.t8, THPS1_ADDR.SpecialNpcModelTable);
  a.addu(R.t8, R.t8, R.v1);
  a.lw(R.a1, 0, R.t8);             // a1 = modelNamePtr ("c_cr20a".."c_cr29d")
  a.nop();
  a.beq(R.a1, R.zero, 'scd_orig');
  a.sw(R.zero, 464, R.s1);         // delay slot: silence car engine SFX loop (matches c_bull @ 0x80061A34!)
  a.sw(R.zero, 460, R.s1);         // silence engine voice handle
  a.jal(0x80049EA4);               // CBody::SetModel(s1, modelNamePtr)
  a.move(R.a0, R.s1);
  a.j(0x80061AEC);                 // resume CCar::CCar cleanly (starts 16-frame Tag 0x2a walking loop!)
  a.nop();
  a.label('scd_orig');
  a.lui(R.v0, 0x800B);
  a.j(0x80061A04);
  a.addiu(R.v0, R.v0, 16824);

  // 2. SpecialCarCollision (Hook @ SLUS 0x800620AC; delay slot already ran `lhu v1, 56(s4)`)
  a.label('SpecialCarCollision');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);         // g_CurrentLevel (0x800D6270)
  a.nop();
  a.addiu(R.t8, R.t8, -20);
  a.sltiu(R.t9, R.t8, 10);         // strictly Special Worlds 20..29 (NEVER THPS3 30..38 e.g. Rio cars!)
  a.beq(R.t9, R.zero, 'scc_orig');
  a.nop();
  // Special World: friendly interaction with walking Crash 3 character (ZERO bail, ZERO wipeout, 45-frame SFX cooldown!)
  a.jal(0x800A38C4);               // VSync(-1)
  a.addiu(R.a0, R.zero, -1);
  a.la(R.t8, THPS1_ADDR.g_SpecialCarCool);
  a.lw(R.t9, 0, R.t8);
  a.nop();
  a.subu(R.t0, R.v0, R.t9);
  a.sltiu(R.t1, R.t0, 45);
  a.bne(R.t1, R.zero, 'scc_done');
  a.nop();
  a.sw(R.v0, 0, R.t8);             // update cooldown frame
  a.lui(R.t8, 0x800E);
  a.lw(R.t9, 0x5FC0, R.t8);        // g_CrashSfxActive
  a.addiu(R.t0, R.zero, 4);        // mode 4 = Wumpa pop/boop SFX!
  a.beq(R.t9, R.zero, 'scc_done');
  a.nop();
  a.sw(R.t0, 0x5FE0, R.t8);        // g_CrashPendingMode = 4
  a.label('scc_done');
  a.j(0x800623C0);                 // jump straight to CCar::CheckCollision clean epilogue (ZERO bail!)
  a.nop();
  a.label('scc_orig');
  a.j(0x800620B4);
  a.addiu(R.v0, R.zero, 215);      // replay original 0x800620B0 instruction!

  // 3. SpecialKnockDownG4 (Hook @ SLUS 0x800442E0; delay slot already ran `addiu v1, a0, -1`)
  //    On Special Worlds (20..29) when shatterType == 5 (a0 == 5, v1 == 4):
  //    Increments Goal G4 (5/5) via Career_IncrementG4Counter(0) + fires Crash 3 Smash SFX + routes to shatter=3 tumble!
  a.label('SpecialKnockDownG4');
  a.addiu(R.t8, R.zero, 5);
  a.bne(R.a0, R.t8, 'skd_orig');
  a.lui(R.t9, 0x800D);
  a.lw(R.t9, 25200, R.t9);         // g_CurrentLevel (0x800D6270)
  a.nop();
  a.addiu(R.t9, R.t9, -20);
  a.sltiu(R.t8, R.t9, 10);         // strictly Special Worlds 20..29 (NEVER THPS3 30..38 props!)
  a.beq(R.t8, R.zero, 'skd_orig');
  a.nop();
  // Save ra on tiny 24B stack frame (s0=CModel*, s1=CSkater* preserved by callees!)
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  // Fire Crash 3 Villain Smash SFX (mode 7 = Aku Aku / Villain Knockdown!) unconditionally in all modes!
  a.lui(R.t8, 0x800E);
  a.lw(R.t9, 0x5FC0, R.t8);        // g_CrashSfxActive
  a.addiu(R.t0, R.zero, 7);
  a.beq(R.t9, R.zero, 'skd_chk_career');
  a.nop();
  a.sw(R.t0, 0x5FE0, R.t8);        // g_CrashPendingMode = 7
  a.label('skd_chk_career');
  // Exact retail Career G4 check (matching 0x80046C6C..0x80046CA8!):
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25196, R.t8);         // g_GameMode (0x800D626C) == 1 (Career)?
  a.addiu(R.t9, R.zero, 1);
  a.bne(R.t8, R.t9, 'skd_pop');
  a.nop();
  a.jal(0x8002461C);               // Career_GoalAlreadyDone(4)
  a.addiu(R.a0, R.zero, 4);
  a.bne(R.v0, R.zero, 'skd_pop');
  a.nop();
  a.jal(0x8006198C);               // Career_IsFreeSkate()
  a.nop();
  a.bne(R.v0, R.zero, 'skd_pop');
  a.nop();
  a.jal(0x80065534);               // Career_IncrementG4Counter(0) -> increments 1/5..5/5 & completes Goal G4!
  a.move(R.a0, R.zero);
  a.label('skd_pop');
  a.lw(R.ra, 20, R.sp);
  a.addiu(R.sp, R.sp, 24);
  a.addiu(R.v1, R.zero, 4);        // route to shatter=5 @ 0x800443B0->0x800443EC (flying knockdown tumble, zero bail, no competing THPS2 SFX!)
  a.label('skd_orig');
  a.j(0x800442E8);
  a.sltiu(R.v0, R.v1, 5);          // replay original 0x800442E4 instruction!

  // 4. SpecialSecretGemSpawn (Forwarded from 0x800E2F80 -> SLUS 0x80035E34 PowerUp_Spawn sub=16)
  //    Swaps Secret Tape mesh -> per-world 3D Colored Crash 3 Gem / Relic in sk*_o.psx for ALL 10 Special Worlds (20..29)!
  a.label('SpecialSecretGemSpawn');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);         // g_CurrentLevel (0x800D6270)
  a.nop();
  a.addiu(R.t8, R.t8, -20);
  a.sltiu(R.t9, R.t8, 10);         // 20..29?
  a.beq(R.t9, R.zero, 'ssg_orig');
  a.sll(R.t8, R.t8, 2);            // delay slot: idx * 4
  a.la(R.t9, THPS1_ADDR.SpecialSecretHashTable);
  a.addu(R.t9, R.t9, R.t8);
  a.lw(R.t8, 0, R.t9);             // secretMeshHash
  a.nop();
  a.beq(R.t8, R.zero, 'ssg_orig');
  a.lui(R.a1, 0x800D);             // delay slot
  a.move(R.a0, R.t8);
  a.lbu(R.a1, 28845, R.a1);        // g_LevelObjBankIdx (0x800D70AD)
  a.nop();
  a.sb(R.a1, 27, R.s4);            // obj->bankIdx = g_LevelObjBankIdx!
  a.label('ssg_orig');
  a.j(0x800667BC);                 // tail-call Mesh_FindByHash(a0, a1)
  a.nop();

  // 5. SpecialCareerPtrImpl (Forwarded from Entry_SpecialCareerPtr @ 0x800E9F98)
  //    Leaf skaterIdx*12 + (levelId-20)*252 resolver for ALL 10 Special Worlds (20..29)! Clobbers ONLY $v0, $t8, $t9!
  a.label('SpecialCareerPtrImpl');
  a.la(R.t8, 0x800B85C4);
  a.beq(R.a0, R.t8, 'spcp_ok');
  a.addiu(R.v0, R.zero, 20);       // delay slot: Slot 20 = Crash B.!
  a.la(R.t8, 0x800BA78C);
  a.subu(R.v0, R.a0, R.t8);
  a.addiu(R.t9, R.zero, 228);
  a.divu(R.v0, R.t9);
  a.mflo(R.v0);
  a.sltiu(R.t8, R.v0, 20);
  a.bne(R.t8, R.zero, 'spcp_ok');
  a.nop();
  a.move(R.v0, R.zero);
  a.label('spcp_ok');
  a.sll(R.t8, R.v0, 3);
  a.sll(R.t9, R.v0, 2);
  a.addu(R.v0, R.t8, R.t9);        // skaterIdx * 12
  a.la(R.t8, THPS1_ADDR.SpecialCareer);
  a.addu(R.v0, R.v0, R.t8);        // &SpecialCareer[0][skaterIdx]
  a.addiu(R.t9, R.a1, -20);        // specialIdx = levelId - 20 (0..9)
  a.sltiu(R.t8, R.t9, 10);
  a.beq(R.t8, R.zero, 'spcp_ret');
  a.sll(R.t8, R.t9, 8);            // delay slot: specialIdx * 256
  a.sll(R.t9, R.t9, 2);            // specialIdx * 4
  a.subu(R.t8, R.t8, R.t9);        // specialIdx * 252 (21 skaters * 12 B)!
  a.addu(R.v0, R.v0, R.t8);        // &SpecialCareer[specialIdx][skaterIdx]!
  a.label('spcp_ret');
  a.jr(R.ra);
  a.nop();

  // 6. LevelSelMoveCursorImpl (Forwarded from Entry_LevelSelMoveCursor @ 0x800EA078)
  //    Clean 3-tier per-category Left/Right carousel ($s1=this, $s2=delta):
  //      Cat 0 (THPS2):     0..9 (Career) / 0..10 (Free/Single/2P)
  //      Cat 1 (THPS1):     11..19 (ALL 9 THPS1 levels!)
  //      Cat 2 (ESPECIAIS): 20..29 (ALL 10 Crash 3 Special Worlds + thematic XA switch!)
  a.label('LevelSelMoveCursorImpl');
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, -32136, R.t0);        // t1 = cur g_SelectedLevel
  a.lw(R.t2, -31844, R.t0);        // t2 = g_GameMode (1=Career)
  a.la(R.t6, THPS1_ADDR.g_LevelSelCatState);
  a.bne(R.s2, R.zero, 'mc3_rd_cat');
  a.sltiu(R.t5, R.t1, 20);
  a.beq(R.t5, R.zero, 'mc3_sync_c');
  a.addiu(R.t7, R.zero, 2);
  a.sltiu(R.t5, R.t1, 11);
  a.xori(R.t7, R.t5, 1);
  a.label('mc3_sync_c');
  a.j('mc3_bounds');
  a.sw(R.t7, 0, R.t6);
  a.label('mc3_rd_cat');
  a.lw(R.t7, 0, R.t6);
  a.nop();
  a.label('mc3_bounds');
  a.bne(R.t7, R.zero, 'mc3_chk_c1');
  a.addiu(R.t5, R.zero, 1);
  a.move(R.t3, R.zero);
  a.beq(R.t2, R.t5, 'mc3_step');
  a.addiu(R.t4, R.zero, 9);        // Career THPS2: 0..9
  a.j('mc3_step');
  a.addiu(R.t4, R.zero, 10);       // Free/Single/2P THPS2: 0..10
  a.label('mc3_chk_c1');
  a.bne(R.t7, R.t5, 'mc3_c2');
  a.addiu(R.t3, R.zero, 11);       // THPS1: 11..19
  a.j('mc3_step');
  a.addiu(R.t4, R.zero, 19);
  a.label('mc3_c2');
  a.addiu(R.t3, R.zero, 20);       // ESPECIAIS: 20..29 (ALL 10 Crash 3 Worlds!)
  a.addiu(R.t4, R.zero, 29);
  a.label('mc3_step');
  a.addu(R.v0, R.t1, R.s2);
  a.slt(R.t5, R.v0, R.t3);
  a.bne(R.t5, R.zero, 'mc3_st_max');
  a.slt(R.t5, R.t4, R.v0);
  a.beq(R.t5, R.zero, 'mc3_store');
  a.nop();
  a.j('mc3_store');
  a.move(R.v0, R.t3);
  a.label('mc3_st_max');
  a.move(R.v0, R.t4);
  a.label('mc3_store');
  a.sw(R.v0, -32136, R.t0);
  a.sll(R.t5, R.t7, 2);
  a.addu(R.t5, R.t6, R.t5);
  a.sw(R.v0, 4, R.t5);             // save savedThps2Lv / savedThps1Lv / savedSpecLv
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.v0, 8, R.sp);
  a.jal(THPS1_ADDR.Entry_EnsureLevelBmps);
  a.move(R.a0, R.v0);
  // If scrolling Left/Right inside ESPECIAIS (20..29), switch Crash 3 XA music to that world's exact theme!
  a.beq(R.s2, R.zero, 'mc3_prompt');
  a.lw(R.t8, 8, R.sp);
  a.nop();
  a.sltiu(R.t9, R.t8, 20);
  a.bne(R.t9, R.zero, 'mc3_prompt');
  a.nop();
  a.jal(THPS1_ADDR.Entry_CrashMusEnterSpecial);
  a.nop();
  a.label('mc3_prompt');
  a.lw(R.a0, 196, R.s1);
  a.jal(THPS1_ADDR.Entry_LevelSelUpdatePrompt);
  a.move(R.a1, R.zero);
  a.lw(R.v0, 8, R.sp);
  a.lw(R.ra, 12, R.sp);
  a.move(R.s0, R.zero);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // 7. LevelSelInitDoneImpl (Forwarded from Entry_LevelSelInitDone @ 0x800ECA58, hooks levelsel +0x0154)
  //    Unloads 27 KB ls_x.pre FIRST -> unlocks +27 KB contiguous Heap[1], THEN publishes g_SavedMapSprites
  //    and loads initial active level's rend+levl BMPs BEFORE Frame 1 (ZERO OOM, 0.00f Frame-1 render!)
  a.label('LevelSelInitDoneImpl');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.move(R.s0, R.a0);
  a.lui(R.a1, 0x800F);
  a.sw(R.zero, -10316, R.a1);      // Release XA transition hold (0x800ED7B4) right before LevelSel Frame 1!
  a.lui(R.a0, 0x800D);
  a.lw(R.a0, 29968, R.a0);         // g_PreMgr
  a.nop();
  a.jal(0x8005A968);               // PreMgr_Unload(g_PreMgr, "ls_x.pre") -> frees +27 KB Heap[1]!
  a.addiu(R.a1, R.a1, -10268);     // 0x800ED7E4 = FastMenuStrLsExtra ("ls_x.pre")
  // Publish deferred g_SavedMapSprites (+28 -> +4) and load initial active level's BMPs with +50 KB Heap[1] free!
  a.la(R.t0, THPS1_ADDR.g_LevelSelState);
  a.lw(R.t1, 28, R.t0);            // pending mapSprites
  a.lw(R.a0, 20, R.t0);            // initial active levelId (0..29)
  a.sw(R.t1, 4, R.t0);             // g_SavedMapSprites = pending
  a.jal(THPS1_ADDR.Entry_EnsureLevelBmps);
  a.nop();
  // Start non-repeating random {THPS1 + THPS2 + THPS3} track on LevelSel entry (Cat 0 THPS2 default) when 39-level engine active!
  a.lui(R.t0, 0x800E);
  a.lhu(R.t0, 0x2674, R.t0);       // 0x1800 on 30-lv vs >0x1800 (0x7000) on 39-lv!
  a.addiu(R.t1, R.zero, 0x1800);
  a.beq(R.t0, R.t1, 'lsid_pad');
  a.nop();
  a.jal(0x800F3848);               // THPS3_ADDR.Entry_MusicEnterMenuRandom
  a.nop();
  a.label('lsid_pad');
  a.move(R.a0, R.s0);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.j(0x8006B398);                 // tail-call Pad_Clear
  a.addiu(R.sp, R.sp, 24);

  // 8. SafeMapUploadImpl (0x800E84D8, hooks levelsel +0x3728):
  //    If CLevelMap transitions oldLv -> newLv sharing the same physical modulo-13 CSprite (e.g. 0 -> 26),
  //    sprites[newLv]->inVram (+33) is ALREADY 1! Unload its old 4 VRAM_AllocNodes FIRST so ZERO 16B nodes leak mid-Heap[1]!
  a.label('SafeMapUploadImpl');
  a.lbu(R.t0, 33, R.a0);           // spr->inVram
  a.nop();
  a.beq(R.t0, R.zero, 'smup_go');
  a.nop();
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.jal(0x8005DA94);               // CSprite::UnloadFromVram(spr) -> frees old 4x 16B VRAM_AllocNodes cleanly!
  a.move(R.s0, R.a0);
  a.move(R.a0, R.s0);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.addiu(R.sp, R.sp, 24);
  a.label('smup_go');
  a.j(0x8005D884);                 // tail-call CSprite::UploadToVram(spr)
  a.nop();

  // 9. SafeMapUnloadImpl (0x800E84E0, hooks levelsel +0x3844):
  //    When CLevelMap finishes cross-fading oldLv -> curLv and sprites[oldLv] === sprites[curLv] (same modulo-13 slot),
  //    do NOT unload the active map sprite — keep it visible and let CLevelMap::dtor free it cleanly!
  a.label('SafeMapUnloadImpl');
  a.lw(R.t0, 472, R.s4);           // CLevelMap->curLv
  a.addiu(R.t1, R.s4, 624);        // &CLevelMap->sprites[0] (fills lw delay!)
  a.sll(R.t0, R.t0, 2);
  a.addu(R.t1, R.t1, R.t0);
  a.lw(R.t2, 0, R.t1);             // sprites[curLv]
  a.nop();
  a.beq(R.a0, R.t2, 'smun_skip');
  a.nop();
  a.j(0x8005DA94);                 // different physical sprite -> normal UnloadFromVram!
  a.nop();
  a.label('smun_skip');
  a.jr(R.ra);
  a.nop();

  // 10. Adaptive 3-Tier g_PrimEnd Headroom Guard (0x800E84E8..0x800E8507, 0 B Heap shift!):
  //     - Special Worlds 20..29 (1P: 4 Crash 3 Walkers + SkyDome + Crash B.): reserve 12,288 B (12.0 KB)
  //     - All THPS2 (0..10), THPS1 (11..19), THPS3 (30..38) & 2P Split-Screen: reserve 7,680 B (7.5 KB),
  //       unlocking +6.5 KB extra World PrimBuf at ZERO Heap cost while keeping Skater/Cars & HUD/Pause 100% protected!
  a.label('PrimGuardWorldImpl');
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 25204, R.t0);          // g_NumPlayers (0x800D6274)
  a.lw(R.t3, 25200, R.t0);          // g_CurrentLevel (0x800D6270)
  a.la(R.t5, 0x800267A8);           // original target (2 instrs -> fills lw delays!)
  a.addiu(R.t2, R.zero, 1);
  a.bne(R.t1, R.t2, 'PrimGuardCommon');
  a.addiu(R.t4, R.zero, 7680);      // delay slot: default 7.5 KB (3.0 KB Skaters/Cars + 4.5 KB HUD/CPauseMenu)
  a.addiu(R.t3, R.t3, -20);
  a.sltiu(R.t2, R.t3, 10);          // Special Worlds 20..29?
  a.beq(R.t2, R.zero, 'PrimGuardCommon');
  a.nop();
  a.j('PrimGuardCommon');
  a.addiu(R.t4, R.zero, 12288);     // 1P Special Worlds: 12.0 KB (7.5 KB Crash+4 Walkers+SkyDome + 4.5 KB HUD/Pause)

  a.label('PrimGuardActorsImpl');
  a.la(R.t5, 0x800100BC);           // RenderSkater(g_Skaters[0]) @ 0x8003A0E8
  a.j('PrimGuardCommon');
  a.addiu(R.t4, R.zero, 4608);      // Unlock Actors/Cars/Sky; keep 4.5 KB strictly reserved for HUD + CPauseMenu!

  a.label('PrimGuardHud1Impl');
  a.la(R.t5, 0x80064E80);           // Gameplay HUD draw
  a.j('PrimGuardCommon');
  a.move(R.t4, R.zero);             // Unlock full 100% real g_PrimEnd!

  a.label('PrimGuardHud2Impl');
  a.la(R.t5, 0x8006BF0C);           // Panel + CPauseMenu pass (runs even when HUD hidden)
  a.j('PrimGuardCommon');
  a.move(R.t4, R.zero);             // Unlock full 100% real g_PrimEnd!

  a.label('PrimGuardCommon');
  a.lui(R.t0, 0x800D);
  a.lw(R.t1, 28968, R.t0);          // g_CurDb (0x800D7128)
  a.lw(R.t2, 28952, R.t0);          // g_PrimBufSize (0x800D7118)
  a.lui(R.t3, 0x7FFF);              // fills lw delay for t1!
  a.lw(R.t1, 168, R.t1);            // g_CurDb->primBuf
  a.ori(R.t3, R.t3, 0xFFFF);        // t3 = 0x7FFFFFFF (fills lw delay for t1!)
  a.addu(R.t1, R.t1, R.t2);         // primBuf + g_PrimBufSize
  a.addiu(R.t1, R.t1, -256);        // realEnd (matches 0x8003938C)
  a.subu(R.t1, R.t1, R.t4);         // realEnd - reserve
  a.and(R.t1, R.t1, R.t3);          // & 0x7FFFFFFF
  a.sw(R.t1, 15492, R.gp);          // g_PrimEnd (0x800D6470) = guardedEnd!
  a.jr(R.t5);
  a.nop();

  const used = a.pc() - THPS1_ADDR.SpecialHooksBase;
  if (used > MAX_BYTES) throw new Error(`SPECIAL_HOOKS exceeds ${MAX_BYTES} B (${used} B)!`);
  console.log(`  [ASM] SPEC_HOOKS  : 0x${THPS1_ADDR.SpecialHooksBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${MAX_BYTES} B, livre: ${MAX_BYTES - used} B)`);
  a.padTo(THPS1_ADDR.SpecialHooksBase + MAX_BYTES);
  return a.emit();
}

// ============================================================================
// 2. Assemble MIPS R3000A Resident Runtime Hooks (0x800EA000..0x800EAFFF)
// ============================================================================
function assembleThps1Code(strThps1WadPath, strCVan, strCCab1, strT1Comp0, strT1Comp1, strT1Comp2) {
  const a = new MipsAsm(THPS1_ADDR.CodeBase);

  const SYM = {
    GetSelectedSkaterIdx: 0x8008A3A8,
    Career_GetSkaterProg: 0x8002600C,
    Career_IsFreeSkate:   0x8006198C,
    CdSearchFile:         0x800A0D28,
    CdPosToInt:           0x800A179C,
    g_Career:             0x800C2958,
    g_SkaterProgBase:     0x800BA78C, // stride 228 B (0xE4)
  };

  // Fixed 8-byte jump table @ 0x800EA000
  const entries = [
    [THPS1_ADDR.Entry_CdWadFallback,        'Hook_CdWadFallback'],
    [THPS1_ADDR.Entry_CareerCountMedals,    'Hook_CareerCountMedals'],
    [THPS1_ADDR.Entry_CareerLevelIsOpenIn,  'Hook_CareerLevelIsOpenInner'],
    [THPS1_ADDR.Entry_CareerLevelIsOpenMod, 'Hook_CareerLevelIsOpenMode'],
    [THPS1_ADDR.Entry_CareerHasGoal,        'Hook_CareerHasGoal'],
    [THPS1_ADDR.Entry_CareerCountLvlGoals,  'Hook_CareerCountLvlGoals'],
    [THPS1_ADDR.Entry_CareerCountCash,      'Hook_CareerCountCash'],
    [THPS1_ADDR.Entry_CareerHasCashNode,    'Hook_CareerHasCashNode'],
    [THPS1_ADDR.Entry_CareerCollectCashBit, 'Hook_CareerCollectCashBit'],
    [THPS1_ADDR.Entry_CareerGiveGoalBit,    'Hook_CareerGiveGoalBit'],
    [THPS1_ADDR.Entry_CareerSetMedal,       'Hook_CareerSetMedal'],
    [THPS1_ADDR.Entry_CareerSetAllGoals,    'Hook_CareerSetAllGoals'],
    [THPS1_ADDR.Entry_GetLevelFlags,        'Helper_GetLevelFlags'],
    [THPS1_ADDR.Entry_CompLoadBmp,          'Hook_CompLoadBmp'],
    [THPS1_ADDR.Entry_ShowGoalsBtn,         'Hook_ShowGoalsBtn'],
    [THPS1_ADDR.Entry_LevelSelMoveCursor,   'Hook_LevelSelMoveCursor'],
    [THPS1_ADDR.Entry_LevelSelPct,          'Hook_LevelSelPct'],
    [THPS1_ADDR.Entry_LevelSelShowPct,      'Hook_LevelSelShowPct'],
    [THPS1_ADDR.Entry_SecretFlagSet,        'Hook_SecretFlagSet'],
    [THPS1_ADDR.Entry_SecretFlagGet,        'Hook_SecretFlagSet'],
    [THPS1_ADDR.Entry_TrigHasGoal,          'Helper_GetLevelFlags'],
    [THPS1_ADDR.Entry_CompInitPodium,       'Hook_CompInitPodium'],
    [THPS1_ADDR.Entry_CompPrizeAB,          'Hook_CompPrizeAB'],
    [THPS1_ADDR.Entry_CompPrizeC,           'Hook_CompPrizeC'],
    [THPS1_ADDR.Entry_CareerCountGolds,     'Hook_CareerCountGolds'],
    [THPS1_ADDR.Entry_CareerResetExt,       THPS1_ADDR.CareerResetAux],
    [THPS1_ADDR.Entry_HiScore_s7_s2,        'Hook_HiScore_s7_s2'],
    [THPS1_ADDR.Entry_HiScore_v1_s2,        'Hook_HiScore_v1_s2'],
    [THPS1_ADDR.Entry_HiScore_t3_v0,        'Hook_HiScore_t3_v0'],
    [THPS1_ADDR.Entry_HiScore_a0_s1,        'Hook_HiScore_a0_s1'],
    [THPS1_ADDR.Entry_HiScore_v1_a0,        'Hook_HiScore_v1_a0'],
    [THPS1_ADDR.Entry_Car215_SetModel,      'Hook_Car215_SetModel'],
    [THPS1_ADDR.Entry_Car216_SetModel,      'Hook_Car216_SetModel'],
    [THPS1_ADDR.Entry_LevelSelFastRend,     'Hook_LevelSelFastRend'],
    [THPS1_ADDR.Entry_LevelSelFastMap,      'Hook_LevelSelFastMap'],
    [THPS1_ADDR.Entry_SetGapList,           'Hook_SetGapList'],
    [THPS1_ADDR.Entry_GapChecklistGuard,    'Hook_GapChecklistGuard'],
    [THPS1_ADDR.Entry_EnsureLevelBmps,      'Helper_EnsureLevelBmps'],
  ];
  for (const [addr, lbl] of entries) {
    a.padTo(addr);
    a.j(lbl);
    a.nop();
  }

  // --------------------------------------------------------------------------
  // Leaf Helper: Helper_ExtCareerPtr(SCareerSkater* $a0) -> $v0 = &g_ExtCareer[skaterIdx]
  //   For Slot 20 Crash B. ($a0 == 0x800B85C4), returns dedicated g_CrashExtCareer (0x800B86D8)!
  //   For Slots 0..19, computes skaterIdx = ($a0 - 0x800BA78C) / 228 (exact integer division, 0..19).
  //   Clobbers: $v0, $v1, $t8, $t9 (preserves $a0..$a3, $t0..$t7, $s0..$s7, $ra!)
  // --------------------------------------------------------------------------
  a.label('Helper_ExtCareerPtr');
  a.la(R.t8, 0x800B85C4);          // g_CrashCareerData (Slot 20 Crash B.!)
  a.bne(R.a0, R.t8, 'ecp_std');
  a.nop();
  a.la(R.v0, 0x800B86D8);          // g_CrashExtCareer (100 B in freed SLUS RAM!)
  a.jr(R.ra);
  a.nop();
  a.label('ecp_std');
  a.la(R.t8, SYM.g_SkaterProgBase);
  a.subu(R.v0, R.a0, R.t8);
  a.addiu(R.t9, R.zero, 228);
  a.divu(R.v0, R.t9);
  a.mflo(R.v0);                    // v0 = skaterIdx (0..19)
  a.sltiu(R.t8, R.v0, 20);
  a.bne(R.t8, R.zero, 'ecp_ok');
  a.nop();
  a.move(R.v0, R.zero);
  a.label('ecp_ok');
  // v0 = skaterIdx * 100 = (skaterIdx * 25) * 4
  a.sll(R.t8, R.v0, 4);            // * 16
  a.sll(R.t9, R.v0, 3);            // * 8
  a.addu(R.t8, R.t8, R.t9);        // * 24
  a.addu(R.t8, R.t8, R.v0);        // * 25
  a.sll(R.v0, R.t8, 2);            // * 100
  a.la(R.t8, THPS1_ADDR.ExtCareer);
  a.jr(R.ra);
  a.addu(R.v0, R.v0, R.t8);

  // --------------------------------------------------------------------------
  // Helper_GetLevelFlagsPtr(SCareerSkater* $a0, int levelId in $a1) -> $v0 = uint16*
  //   For levelId < 11: returns $a0 + 12 + levelId*2
  //   For levelId == 20 (Tomb Time Egypt): jumps to Entry_EgyptCareerPtr @ 0x800E9F98 (+0)
  //   For levelId 11..19: returns &g_ExtCareer[skaterIdx].levelFlags[levelId - 11]
  //   Preserves $a0, $a1, $a2, $a3, $t0..$t7, $s0..$s7!
  // --------------------------------------------------------------------------
  a.label('Helper_GetLevelFlagsPtr');
  a.slti(R.t8, R.a1, 11);
  a.beq(R.t8, R.zero, 'glfp_ext');
  a.nop();
  a.sll(R.v0, R.a1, 1);
  a.addu(R.v0, R.a0, R.v0);
  a.jr(R.ra);
  a.addiu(R.v0, R.v0, 12);
  a.label('glfp_ext');
  a.slti(R.t8, R.a1, 20);
  a.bne(R.t8, R.zero, 'glfp_t1');
  a.nop();
  a.j(THPS1_ADDR.Entry_SpecialCareerPtr);
  a.nop();
  a.label('glfp_t1');
  a.addiu(R.sp, R.sp, -8);
  a.sw(R.ra, 0, R.sp);
  a.jal('Helper_ExtCareerPtr');
  a.nop();
  a.addiu(R.t8, R.a1, -11);
  a.sll(R.t8, R.t8, 1);
  a.addu(R.v0, R.v0, R.t8);
  a.lw(R.ra, 0, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 8);

  // --------------------------------------------------------------------------
  // Helper_GetLevelFlags(SCareerSkater* $a0, int levelId in $a1) -> $v0 = uint16
  // --------------------------------------------------------------------------
  a.label('Helper_GetLevelFlags');
  a.addiu(R.sp, R.sp, -8);
  a.sw(R.ra, 0, R.sp);
  a.jal('Helper_GetLevelFlagsPtr');
  a.nop();
  a.lhu(R.v0, 0, R.v0);
  a.lw(R.ra, 0, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 8);

  // --------------------------------------------------------------------------
  // Helper_GetCashBitsPtr(SCareerSkater* $a0, int levelId in $a1) -> $v0 = uint32[2]*
  //   For levelId < 11: returns $a0 + 60 + levelId*8
  //   For levelId == 20 (Tomb Time Egypt): returns &g_EgyptCareer[skaterIdx].cashBits (+4)
  //   For levelId 11..19: returns &g_ExtCareer[skaterIdx].cashBits[levelId - 11] (+28 + (lvl-11)*8)
  // --------------------------------------------------------------------------
  a.label('Helper_GetCashBitsPtr');
  a.slti(R.t8, R.a1, 11);
  a.beq(R.t8, R.zero, 'gcbp_ext');
  a.nop();
  a.sll(R.v0, R.a1, 3);
  a.addu(R.v0, R.a0, R.v0);
  a.jr(R.ra);
  a.addiu(R.v0, R.v0, 60);
  a.label('gcbp_ext');
  a.addiu(R.sp, R.sp, -8);
  a.sw(R.ra, 0, R.sp);
  a.slti(R.t8, R.a1, 20);
  a.bne(R.t8, R.zero, 'gcbp_t1');
  a.nop();
  a.jal(THPS1_ADDR.Entry_SpecialCareerPtr);
  a.nop();
  a.j('gcbp_done');
  a.addiu(R.v0, R.v0, 4);
  a.label('gcbp_t1');
  a.jal('Helper_ExtCareerPtr');
  a.nop();
  a.addiu(R.t8, R.a1, -11);
  a.sll(R.t8, R.t8, 3);
  a.addu(R.v0, R.v0, R.t8);
  a.addiu(R.v0, R.v0, 28);
  a.label('gcbp_done');
  a.lw(R.ra, 0, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 8);

  // --------------------------------------------------------------------------
  // 1. Hook_CdWadFallback [hooked @ 0x80054190 inside CDWAD_Open]
  //    On entry: $s1 = entryPtr (from CD.HED, or 0 if absent), $a1 = file hash, $sp untouched!
  //    PRIORITY OVERRIDE: Scans g_Thps1Hed (33 entries, <2 us!) FIRST so ALL 9 converted THPS1 .TRG
  //    files (THPS2 rails + $100 Cash coins), retail .PSX deltas, c_cabl1.psx, and 18 Level Select BMPs
  //    always override Neversoft's unconverted THPS1 leftovers inside retail CD.WAD[1127..1183]!
  //    ZERO CdSearchFile at runtime: thps1BaseLba = g_VoicesBaseLba + g_VoicesTotalSectors!
  // --------------------------------------------------------------------------
  a.label('Hook_CdWadFallback');
  a.addiu(R.s0, R.sp, 16);        // execute original delay slot unconditionally!

  // Leaf lookup (clobbers only $t0..$t5 — preserves $a0..$a3, $s0..$s3, $ra, $sp!)
  a.lui(R.t0, 0x800E);
  a.lw(R.t2, 0x27C4, R.t0);       // t2 = g_VoicesBaseLba (resolved once at boot in Mod_BootInit!)
  a.la(R.t1, THPS1_ADDR.g_Thps1Inited);
  a.lw(R.t3, 0, R.t1);            // t3 = g_VoicesTotalSectors (stamped by build_skater_voices.js!)
  a.beq(R.t2, R.zero, 'cw_not_in_thps1');
  a.nop();
  a.beq(R.t3, R.zero, 'cw_not_in_thps1');
  a.addu(R.t2, R.t2, R.t3);       // t2 = exact THPS1.WAD base LBA!
  a.la(R.t1, THPS1_ADDR.g_Thps1BaseLba);
  a.sw(R.t2, 0, R.t1);            // publish for diagnostics

  a.la(R.t0, THPS1_ADDR.Thps1Hed);
  a.label('cw_loop');
  a.lw(R.t1, 0, R.t0);            // entry.hash
  a.nop();
  a.beq(R.t1, R.zero, 'cw_not_in_thps1');
  a.nop();
  a.beq(R.t1, R.a1, 'cw_hit');
  a.nop();
  a.j('cw_loop');
  a.addiu(R.t0, R.t0, 12);

  a.label('cw_hit');
  // Check bit 31 of entry.relOffset:
  //   bit31 == 1 -> direct CD.WAD byte offset (26 hot Crash B. files in-place in dead .PRE slots! ZERO Min-71 seek + Burst!)
  //   bit31 == 0 -> THPS1.WAD relative byte offset (effectiveOffset = ((thps1BaseLba - cdWadLba) << 11) + relOffset)
  a.lw(R.t4, 4, R.t0);            // entry.relOffset (or 0x80000000 | cdWadOff)
  a.lw(R.t5, 8, R.t0);            // entry.size
  a.la(R.s1, THPS1_ADDR.g_Thps1ScratchOff);
  a.bltz(R.t4, 'cw_cdwad_direct');
  a.lw(R.t1, 24440, R.gp);        // delay slot: CD.WAD start LBA
  a.nop();                        // CRITICAL R3000A load-delay slot for $t1 before subu!
  a.subu(R.t2, R.t2, R.t1);       // delta sectors
  a.sll(R.t2, R.t2, 11);          // delta bytes
  a.addu(R.t2, R.t2, R.t4);       // effectiveOffset
  a.sw(R.t2, 0, R.s1);
  a.sw(R.t5, 4, R.s1);
  a.jal(THPS1_ADDR.Entry_BurstFree); // auto-evict any active CD.WAD burst cache before THPS1.WAD read!
  a.nop();
  a.jal(THPS1_ADDR.Entry_CrashMusOnCdBusy); // cleanly suspend Quad-XA (state 2 -> 3) before THPS1.WAD CdRead!
  a.nop();
  a.j(0x800541F4);
  a.nop();

  a.label('cw_cdwad_direct');
  a.sll(R.t4, R.t4, 1);           // clear bit 31 -> exact CD.WAD byte offset!
  a.srl(R.t4, R.t4, 1);
  a.sw(R.t4, 0, R.s1);
  a.sw(R.t5, 4, R.s1);
  a.j('cw_found_orig');           // route straight into Entry_BurstCdOpen (bursts crash.psh+crash.psx+s2face20 in 1 read!)
  a.nop();

  a.label('cw_not_in_thps1');
  a.bne(R.s1, R.zero, 'cw_found_orig');
  a.nop();
  a.j(0x80054198);                // original missing-file error handler
  a.nop();

  a.label('cw_found_orig');
  // Contiguous CD-ROM Burst Streaming Cache: serves hot clusters in 0.00f from RAM via native PreMgr memcpy!
  a.jal(THPS1_ADDR.Entry_BurstCdOpen);
  a.nop();
  a.bne(R.v0, R.zero, 'cw_burst_hit');
  a.nop();
  a.j(0x800541F4);
  a.nop();
  a.label('cw_burst_hit');
  a.j(0x80054244);                // CDWAD_Open epilogue (v0 = fileSize, g_IsPreFile=1!)
  a.nop();

  // --------------------------------------------------------------------------
  // 2. Hook_CareerCountMedals(SCareerSkater* $a0) [replaces 0x80025848]
  //    Counts medals across ALL 6 competition levels: THPS2 (2,5,7) + THPS1 (14,17,19)
  // --------------------------------------------------------------------------
  a.label('Hook_CareerCountMedals');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.sw(R.s1, 12, R.sp);
  a.sw(R.s2, 8, R.sp);
  a.move(R.s0, R.a0);             // s0 = skaterProg
  a.move(R.s1, R.zero);           // s1 = medalCount
  a.move(R.s2, R.zero);           // s2 = idx 0..19

  a.label('ccm_loop');
  // Check g_ExtLevelTable[s2].isComp (+0x0C)
  a.sll(R.v1, R.s2, 1);
  a.addu(R.v1, R.v1, R.s2);
  a.sll(R.v0, R.v1, 5);
  a.subu(R.v0, R.v0, R.v1);
  a.sll(R.v0, R.v0, 2);
  a.la(R.t0, THPS1_ADDR.ExtLevelTable);
  a.addu(R.t0, R.t0, R.v0);
  a.lw(R.v0, 12, R.t0);
  a.nop();
  a.beq(R.v0, R.zero, 'ccm_next');
  a.nop();
  a.move(R.a0, R.s0);
  a.jal('Helper_GetLevelFlags');
  a.move(R.a1, R.s2);
  a.andi(R.v0, R.v0, 0x1C00);     // Gold | Silver | Bronze
  a.beq(R.v0, R.zero, 'ccm_next');
  a.nop();
  a.addiu(R.s1, R.s1, 1);

  a.label('ccm_next');
  a.addiu(R.s2, R.s2, 1);
  a.slti(R.v0, R.s2, 10);         // STRICTLY THPS2 levels 0..9 ({2, 5, 7} = 0..3)!
  a.bne(R.v0, R.zero, 'ccm_loop');
  a.nop();

  a.move(R.v0, R.s1);
  a.lw(R.s2, 8, R.sp);
  a.lw(R.s1, 12, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // --------------------------------------------------------------------------
  // 3. Hook_CareerLevelIsOpenInner(int levelId $a0, SCareerSkater* $a1) [replaces 0x800258A0]
  //    Walks DisplayOrder[0..slot(levelId)] checking cash (+0x44) & medals (+0x48)!
  //    Only Hangar (slot 0) starts unlocked; every subsequent interleaved level unlocks in order!
  // --------------------------------------------------------------------------
  a.label('Hook_CareerLevelIsOpenInner');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.sw(R.s3, 12, R.sp);

  // Check g_AllLevelsCheat @ 0x800D6344 (0x800D0000 + 25412)
  a.lui(R.v0, 0x800D);
  a.lw(R.v0, 25412, R.v0);
  a.nop();
  a.bne(R.v0, R.zero, 'clio_open');
  a.nop();

  a.bltz(R.a0, 'clio_open');
  a.slti(R.v0, R.a0, 30);
  a.beq(R.v0, R.zero, 'clio_closed');
  a.nop();
  // Custom park (id=10) AND ALL 10 Special Crash 3 Levels (20..29) are ALWAYS open right away!
  a.addiu(R.v0, R.zero, 10);
  a.beq(R.a0, R.v0, 'clio_open');
  a.slti(R.v0, R.a0, 20);
  a.beq(R.v0, R.zero, 'clio_open');
  a.nop();

  a.move(R.s0, R.a1);             // s0 = skaterProg
  // targetSlot = SlotOfLevel[levelId]
  a.la(R.t0, THPS1_ADDR.SlotOfLevel);
  a.addu(R.t0, R.t0, R.a0);
  a.lbu(R.s1, 0, R.t0);           // s1 = targetSlot (0..18)
  a.move(R.s2, R.zero);           // s2 = curSlot (0..targetSlot)

  a.label('clio_loop');
  a.sll(R.t0, R.s2, 2);
  a.la(R.t1, THPS1_ADDR.DisplayOrderWords);
  a.addu(R.t1, R.t1, R.t0);
  a.lw(R.s3, 0, R.t1);            // s3 = curLevelId = DisplayOrder[curSlot]
  a.nop();

  // entry = &g_ExtLevelTable[s3]
  a.sll(R.v1, R.s3, 1);
  a.addu(R.v1, R.v1, R.s3);
  a.sll(R.v0, R.v1, 5);
  a.subu(R.v0, R.v0, R.v1);
  a.sll(R.v0, R.v0, 2);
  a.la(R.t0, THPS1_ADDR.ExtLevelTable);
  a.addu(R.t0, R.t0, R.v0);

  a.lw(R.t1, 0x48, R.t0);         // medalsRequired
  a.lw(R.t2, 0x44, R.t0);         // cashRequired
  a.bne(R.t1, R.zero, 'clio_chk_medals');
  a.nop();

  // Check totalCashEarned (skaterProg+4) >= cashRequired
  a.lw(R.v0, 4, R.s0);
  a.nop();
  a.slt(R.v0, R.v0, R.t2);
  a.bne(R.v0, R.zero, 'clio_closed');
  a.nop();
  a.j('clio_next');
  a.nop();

  a.label('clio_chk_medals');
  a.sw(R.t1, 8, R.sp);            // save medalsRequired across jal
  a.jal('Hook_CareerCountMedals');
  a.move(R.a0, R.s0);
  a.lw(R.t1, 8, R.sp);
  a.nop();
  a.slt(R.v0, R.v0, R.t1);
  a.bne(R.v0, R.zero, 'clio_closed');
  a.nop();

  a.label('clio_next');
  a.addiu(R.s2, R.s2, 1);
  a.slt(R.v0, R.s1, R.s2);        // stop once curSlot > targetSlot
  a.beq(R.v0, R.zero, 'clio_loop');
  a.nop();

  a.label('clio_open');
  a.addiu(R.v0, R.zero, 1);
  a.j('clio_ret');
  a.nop();

  a.label('clio_closed');
  a.move(R.v0, R.zero);

  a.label('clio_ret');
  a.lw(R.s3, 12, R.sp);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // --------------------------------------------------------------------------
  // 4. Hook_CareerLevelIsOpenMode(int levelId $a0, int mode $a1) [replaces 0x8002597C]
  //    Mode 1 (Career): check CURRENT skater via Hook_CareerLevelIsOpenInner
  //    Mode 2..4 (Single/Free/2P): open if ANY skater unlocked it (same as vanilla THPS2!)
  // --------------------------------------------------------------------------
  a.label('Hook_CareerLevelIsOpenMode');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.move(R.s1, R.a0);             // s1 = levelId
  a.move(R.s2, R.a1);             // s2 = mode

  // Cheat all-levels-open check @ 0x800D6344
  a.lui(R.v0, 0x800D);
  a.lw(R.v0, 25412, R.v0);
  a.nop();
  a.bne(R.v0, R.zero, 'cliom_yes');
  a.nop();

  // If mode == 1 (Career): check current skater
  a.addiu(R.v0, R.zero, 1);
  a.bne(R.s2, R.v0, 'cliom_other_modes');
  a.nop();
  a.la(R.a0, SYM.g_Career);
  a.jal(SYM.GetSelectedSkaterIdx);
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.v0);
  a.move(R.a0, R.s1);
  a.jal(THPS1_ADDR.Entry_CareerLevelIsOpenIn);
  a.move(R.a1, R.v0);
  a.j('cliom_ret');
  a.nop();

  // Non-Career modes (Free Skate / Single Session / 2P): open if ANY skater (0..20) has unlocked it!
  a.label('cliom_other_modes');
  a.move(R.s0, R.zero);
  a.label('cliom_any_loop');
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.s0);
  a.move(R.a0, R.s1);
  a.jal(THPS1_ADDR.Entry_CareerLevelIsOpenIn);
  a.move(R.a1, R.v0);
  a.bne(R.v0, R.zero, 'cliom_yes');
  a.addiu(R.s0, R.s0, 1);
  a.slti(R.v0, R.s0, 21);
  a.bne(R.v0, R.zero, 'cliom_any_loop');
  a.nop();
  a.move(R.v0, R.zero);
  a.j('cliom_ret');
  a.nop();

  a.label('cliom_yes');
  a.addiu(R.v0, R.zero, 1);

  a.label('cliom_ret');
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // --------------------------------------------------------------------------
  // 5. Hook_CareerHasGoal(int goalIdx $a0) [replaces 0x800240D4]
  // --------------------------------------------------------------------------
  a.label('Hook_CareerHasGoal');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.move(R.s0, R.a0);
  a.la(R.a0, SYM.g_Career);
  a.jal(SYM.GetSelectedSkaterIdx);
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.v0);
  a.lui(R.a1, 0x800D);
  a.lw(R.a1, 25200, R.a1);        // g_CurrentLevel
  a.move(R.a0, R.v0);
  a.jal('Helper_GetLevelFlags');
  a.nop();
  a.srav(R.v0, R.v0, R.s0);
  a.andi(R.v0, R.v0, 1);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // --------------------------------------------------------------------------
  // 6. Hook_CareerCountLvlGoals(SCareerSkater* $a0, int levelId $a1) [replaces 0x8002413C]
  //    ALL regular career levels (both THPS2 0..9 AND THPS1 11..19) now have FULL 10 goals (bits 0..9)!
  // --------------------------------------------------------------------------
  a.label('Hook_CareerCountLvlGoals');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.jal('Helper_GetLevelFlags');
  a.nop();
  a.move(R.a2, R.zero);           // count
  a.move(R.v1, R.zero);           // bit 0..9
  a.addiu(R.t1, R.zero, 10);

  a.label('cclg_loop');
  a.srav(R.t0, R.v0, R.v1);
  a.andi(R.t0, R.t0, 1);
  a.addu(R.a2, R.a2, R.t0);
  a.addiu(R.v1, R.v1, 1);
  a.slt(R.t0, R.v1, R.t1);
  a.bne(R.t0, R.zero, 'cclg_loop');
  a.nop();

  a.move(R.v0, R.a2);
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // --------------------------------------------------------------------------
  // 7. Hook_CareerCountCash() [replaces 0x800241BC]
  // --------------------------------------------------------------------------
  a.label('Hook_CareerCountCash');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 16, R.sp);
  a.la(R.a0, SYM.g_Career);
  a.jal(SYM.GetSelectedSkaterIdx);
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.v0);
  a.lui(R.a1, 0x800D);
  a.lw(R.a1, 25200, R.a1);
  a.move(R.a0, R.v0);
  a.jal('Helper_GetCashBitsPtr');
  a.nop();
  // Count set bits across 2 uint32 words at 0(v0) and 4(v0)
  a.move(R.v1, R.v0);
  a.move(R.a2, R.zero);
  a.move(R.a3, R.zero);
  a.label('ccc_w');
  a.lw(R.a1, 0, R.v1);
  a.move(R.a0, R.zero);
  a.label('ccc_b');
  a.srav(R.v0, R.a1, R.a0);
  a.andi(R.v0, R.v0, 1);
  a.addu(R.a2, R.a2, R.v0);
  a.addiu(R.a0, R.a0, 1);
  a.slti(R.v0, R.a0, 32);
  a.bne(R.v0, R.zero, 'ccc_b');
  a.nop();
  a.addiu(R.a3, R.a3, 1);
  a.slti(R.v0, R.a3, 2);
  a.bne(R.v0, R.zero, 'ccc_w');
  a.addiu(R.v1, R.v1, 4);
  a.move(R.v0, R.a2);
  a.lw(R.ra, 16, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // --------------------------------------------------------------------------
  // 8. Hook_CareerHasCashNode [hooked @ 0x80024EE0 inside Career_HasCashNode]
  //    On entry: $v0 = skaterProg, $s0 = bitIndex (0..63), returns to 0x80024F04 with $v1 = word, $v0 = bitIndex & 31!
  // --------------------------------------------------------------------------
  a.label('Hook_CareerHasCashNode');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.lui(R.a1, 0x800D);
  a.lw(R.a1, 25200, R.a1);
  a.move(R.a0, R.v0);
  a.jal('Helper_GetCashBitsPtr');
  a.nop();
  a.sra(R.a1, R.s0, 5);
  a.sll(R.a1, R.a1, 2);
  a.addu(R.v0, R.v0, R.a1);
  a.lw(R.v1, 0, R.v0);
  a.andi(R.v0, R.s0, 0x1F);
  a.lw(R.ra, 12, R.sp);
  a.addiu(R.sp, R.sp, 16);
  a.j(0x80024F04);
  a.nop();

  // --------------------------------------------------------------------------
  // 9. Hook_CareerCollectCashBit [hooked @ 0x80024F5C inside Career_CollectCash]
  //    On entry: $s0 = skaterProg, $v0 = bitIndex (0..63), $s1 = amount ($50/$100/$250)
  //    Sets the cash bit in skaterProg+60 (<10) or g_ExtCareer (>=11), then jumps to 0x80024F94
  //    where THPS2 natively adds $s1 to BOTH totalCashEarned (+4) AND currentCashSpendable (+8) for Stats!
  // --------------------------------------------------------------------------
  a.label('Hook_CareerCollectCashBit');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.v0, 8, R.sp);            // save bitIndex
  a.lui(R.a1, 0x800D);
  a.lw(R.a1, 25200, R.a1);
  a.move(R.a0, R.s0);
  a.jal('Helper_GetCashBitsPtr');
  a.nop();
  a.lw(R.t0, 8, R.sp);            // t0 = bitIndex
  a.nop();
  a.sra(R.a0, R.t0, 5);
  a.sll(R.a0, R.a0, 2);
  a.addu(R.a1, R.v0, R.a0);       // a1 = &word
  a.andi(R.v0, R.t0, 0x1F);
  a.addiu(R.v1, R.zero, 1);
  a.sllv(R.v1, R.v1, R.v0);
  a.lw(R.a0, 0, R.a1);
  a.nop();
  a.or(R.a0, R.a0, R.v1);
  a.sw(R.a0, 0, R.a1);
  a.lw(R.ra, 12, R.sp);
  a.addiu(R.sp, R.sp, 16);
  a.j(0x80024F94);                // continues natively: totalCash += amount; spendableCash += amount!
  a.nop();

  // --------------------------------------------------------------------------
  // 10. Hook_CareerGiveGoalBit [hooked @ 0x800243A4 inside Career_GiveGoal]
  //     On entry: $s2 = skaterProg, $s0 = g_CurrentLevel, $s3 = goalIdx, $s1 = g_ExtLevelTable
  //     Sets goal bit in 1096($gp) AND in levelFlags[g_CurrentLevel] (<10 or >=11),
  //     then jumps to 0x8002442C (skipping the 0..9 total-goals loop or recounting cleanly!).
  // --------------------------------------------------------------------------
  a.label('Hook_CareerGiveGoalBit');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.move(R.a0, R.s2);             // skaterProg
  a.jal('Helper_GetLevelFlagsPtr');
  a.move(R.a1, R.s0);             // levelId
  a.addiu(R.a0, R.zero, 1);
  a.sllv(R.a0, R.a0, R.s3);       // mask = 1 << goalIdx
  a.lw(R.t0, 1096, R.gp);
  a.lhu(R.t1, 0, R.v0);
  a.or(R.t0, R.t0, R.a0);
  a.or(R.t1, R.t1, R.a0);
  a.sw(R.t0, 1096, R.gp);
  a.sh(R.t1, 0, R.v0);

  // Recount total goals across THPS2 levels 0..9 (matching vanilla a3 -> sb a3, 0(s2))
  a.move(R.a3, R.zero);
  a.move(R.t0, R.zero);
  a.addiu(R.a2, R.s2, 12);
  a.addiu(R.s1, R.s1, 12);
  a.lw(R.ra, 12, R.sp);
  a.addiu(R.sp, R.sp, 16);
  a.j(0x800243D8);
  a.nop();

  // --------------------------------------------------------------------------
  // 11. Hook_CareerSetMedal(int levelId $a0, int medalBit $a1) [replaces 0x8002465C]
  // --------------------------------------------------------------------------
  a.label('Hook_CareerSetMedal');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.move(R.s0, R.a0);             // levelId
  a.move(R.s1, R.a1);             // bit (10=Gold, 11=Silver, 12=Bronze)
  a.la(R.a0, SYM.g_Career);
  a.jal(SYM.GetSelectedSkaterIdx);
  a.nop();
  a.jal(SYM.Career_GetSkaterProg);
  a.move(R.a0, R.v0);
  a.move(R.s2, R.v0);             // s2 = skaterProg
  a.move(R.a0, R.s2);
  a.jal('Helper_GetLevelFlagsPtr');
  a.move(R.a1, R.s0);
  a.addiu(R.t0, R.zero, 1);
  a.sllv(R.t0, R.t0, R.s1);
  a.lhu(R.t1, 0, R.v0);
  a.nop();
  a.or(R.t1, R.t1, R.t0);
  a.sh(R.t1, 0, R.v0);

  // Recount gold medals (bit 0x400) across all 20 levels via Hook_CareerCountGolds -> sb v0, 3(s2)
  a.jal('Hook_CareerCountGolds');
  a.move(R.a0, R.s2);
  a.sb(R.v0, 3, R.s2);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // --------------------------------------------------------------------------
  // 12. Hook_CareerSetAllGoals [hooked @ 0x800245B8]
  //     On entry: $v0 = skaterProg, sets bit 0x8000 on levelFlags[g_CurrentLevel], jumps to 0x8002460C!
  // --------------------------------------------------------------------------
  a.label('Hook_CareerSetAllGoals');
  a.lui(R.a1, 0x800D);
  a.lw(R.a1, 25200, R.a1);
  a.move(R.a0, R.v0);
  a.jal('Helper_GetLevelFlagsPtr');
  a.nop();
  a.lhu(R.v1, 0, R.v0);
  a.nop();
  a.ori(R.v1, R.v1, 0x8000);
  a.sh(R.v1, 0, R.v0);
  a.j(0x8002460C);
  a.nop();

  // --------------------------------------------------------------------------
  // 13. Hook_CompLoadBmp [j @ 0x80022E2C inside GoalList_Open]
  //     Fixes black pre-level Competition screen on THPS1 Competitions (Chicago=14, Burnside=17, Roswell=19)!
  //     On entry: $a1 = levelId, $a0 = 13.
  //     Loads t1comp0.bmp (Chicago), t1comp1.bmp (Burnside), or t1comp2.bmp (Roswell) via 0x80022E50;
  //     falls back bit-exact to 0x80022F98 with $a1 = 210 for any other level!
  // --------------------------------------------------------------------------
  a.label('Hook_CompLoadBmp');
  a.addiu(R.v0, R.zero, 14);       // Skate Park Chicago
  a.beq(R.a1, R.v0, 'clb_chi');
  a.addiu(R.v0, R.zero, 17);       // Burnside Portland
  a.beq(R.a1, R.v0, 'clb_bur');
  a.addiu(R.v0, R.zero, 19);       // Roswell New Mexico
  a.beq(R.a1, R.v0, 'clb_ros');
  a.nop();
  a.j(0x80022F98);
  a.addiu(R.a1, R.zero, 210);      // original delay slot @ 0x80022E30!
  a.label('clb_chi');
  a.la(R.a0, strT1Comp0);
  a.j('clb_go');
  a.nop();
  a.label('clb_bur');
  a.la(R.a0, strT1Comp1);
  a.j('clb_go');
  a.nop();
  a.label('clb_ros');
  a.la(R.a0, strT1Comp2);
  a.label('clb_go');
  a.j(0x80022E50);
  a.nop();

  // --------------------------------------------------------------------------
  // 14. Hook_ShowGoalsBtn [jal @ 0x8002D904 in Pause Menu]
  //     Original: `slti v0, v0, 8`. Returns v0 = 1 if level < 8 || (11 <= level <= 37)!
  //     Excludes Chopper Drop (8), Skate Heaven (9), Custom Park (10), AND THPS3 Downhill (38)
  //     so bonus free-skate levels with 0 career goals never display a blank "View Goals" checklist!
  // --------------------------------------------------------------------------
  a.label('Hook_ShowGoalsBtn');
  a.slti(R.t0, R.v0, 8);
  a.addiu(R.t1, R.v0, -11);
  a.sltiu(R.t1, R.t1, 27);         // 11..37 -> 1; excludes 38 (THPS3 Downhill bonus level!)
  a.jr(R.ra);
  a.or(R.v0, R.t0, R.t1);

  // --------------------------------------------------------------------------
  // 15. Hook_LevelSelMoveCursor [jal @ levelsel.bin +0x12A8]
  //     Forwarded to LevelSelMoveCursorImpl @ 0x800E84C8 (in SPEC_HOOKS)!
  // --------------------------------------------------------------------------
  a.label('Hook_LevelSelMoveCursor');
  a.j(THPS1_ADDR.SpecialHooksBase + 0x28);
  a.nop();

  // --------------------------------------------------------------------------
  // 16. Hook_LevelSelPct(SCareerSkater* $a0, int levelId $a1, int isComp $a2) -> $v0 = pct (0..100)
  //     Called from levelsel.bin +0x13F8!
  // --------------------------------------------------------------------------
  a.label('Hook_LevelSelPct');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.sw(R.s1, 12, R.sp);
  a.move(R.s0, R.a0);             // skaterProg
  a.move(R.s1, R.a1);             // levelId
  a.beq(R.a2, R.zero, 'lsp_normal');
  a.nop();

  // Competition level: Gold=90, Silver=60, Bronze=30, +10 if 0x8000 (All Cash)
  a.jal('Helper_GetLevelFlags');
  a.nop();
  a.move(R.t0, R.zero);
  a.andi(R.t1, R.v0, 0x0400);
  a.bne(R.t1, R.zero, 'lsp_cash10');
  a.addiu(R.t0, R.zero, 90);
  a.andi(R.t1, R.v0, 0x0800);
  a.bne(R.t1, R.zero, 'lsp_cash10');
  a.addiu(R.t0, R.zero, 60);
  a.andi(R.t1, R.v0, 0x1000);
  a.bne(R.t1, R.zero, 'lsp_cash10');
  a.addiu(R.t0, R.zero, 30);
  a.move(R.t0, R.zero);
  a.label('lsp_cash10');
  a.andi(R.t1, R.v0, 0x8000);
  a.beq(R.t1, R.zero, 'lsp_done_comp');
  a.nop();
  a.addiu(R.t0, R.t0, 10);
  a.label('lsp_done_comp');
  a.j('lsp_ret');
  a.move(R.v0, R.t0);

  a.label('lsp_normal');
  a.jal('Hook_CareerCountLvlGoals');
  a.nop();
  // ALL regular career levels (THPS2 + THPS1): 10 goals * 10% = 100%!
  a.sll(R.t1, R.v0, 2);
  a.addu(R.t1, R.t1, R.v0);
  a.sll(R.v0, R.t1, 1);

  a.label('lsp_ret');
  a.lw(R.s1, 12, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  // --------------------------------------------------------------------------
  // 17. Hook_LevelSelShowPct [jal @ levelsel.bin +0x121C, nop @ +0x1220]
  //     Original: `slti v0, v0, 8; xori v0, v0, 1; sw v0, 16(v1)` where 16(v1) = isHidden (0=SHOW %, 1=HIDE %)!
  //     Show % (return 0) for ALL 19 career/bonus levels (0..9 and 11..19), hide (return 1) ONLY for Custom Park (10)!
  // --------------------------------------------------------------------------
  a.label('Hook_LevelSelShowPct');
  a.addiu(R.t0, R.zero, 10);
  a.beq(R.v0, R.t0, 'lssp_ret');
  a.addiu(R.v0, R.zero, 1);        // delay slot: 1 = HIDE % (Custom Park 10)
  a.move(R.v0, R.zero);            // 0 = SHOW % (all other 20 levels!)
  a.label('lssp_ret');
  a.jr(R.ra);
  a.nop();

  // --------------------------------------------------------------------------
  // 18. SecretFlagSet / SecretFlagGet (SCareerSkater+32 + levelId for op 0xCB / 0xCC)
  //     Helper_GetSecretFlagPtr($a0 = skaterProg, $a1 = levelId) -> $v0 = uint8*
  // --------------------------------------------------------------------------
  a.label('Hook_SecretFlagSet');
  a.slti(R.t8, R.a1, 11);
  a.beq(R.t8, R.zero, 'sfs_ext');
  a.nop();
  a.addu(R.v0, R.a0, R.a1);
  a.jr(R.ra);
  a.addiu(R.v0, R.v0, 32);
  a.label('sfs_ext');
  a.addiu(R.sp, R.sp, -8);
  a.sw(R.ra, 0, R.sp);
  a.slti(R.t8, R.a1, 20);
  a.bne(R.t8, R.zero, 'sfs_t1');
  a.nop();
  a.jal(THPS1_ADDR.Entry_SpecialCareerPtr);
  a.nop();
  a.j('sfs_done');
  a.addiu(R.v0, R.v0, 2);         // secretFlag @ SpecialCareer + 2
  a.label('sfs_t1');
  a.jal('Helper_ExtCareerPtr');
  a.nop();
  a.addiu(R.t8, R.a1, -11);
  a.addu(R.v0, R.v0, R.t8);
  a.addiu(R.v0, R.v0, 18);        // secretFlags @ ExtCareer + 18
  a.label('sfs_done');
  a.lw(R.ra, 0, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 8);

  // --------------------------------------------------------------------------
  // 20. Hook_CompInitPodium [jal @ 0x8007E58C]
  //     On entry: $v0 = skaterProg, $a1 = g_CurrentLevel (unshifted!), returns $v1 = uint16 levelFlags
  // --------------------------------------------------------------------------
  a.label('Hook_CompInitPodium');
  a.addiu(R.sp, R.sp, -8);
  a.sw(R.ra, 0, R.sp);
  a.jal('Helper_GetLevelFlags');
  a.move(R.a0, R.v0);
  a.move(R.v1, R.v0);
  a.lw(R.ra, 0, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 8);

  // --------------------------------------------------------------------------
  // 21. Hook_CompPrizeAB [jal @ 0x8007D628 and 0x8007D674]
  //     Preserves $t0, $a0, $a1, $a2, $s0, $s1; returns $v0 = levelFlags(t0, a2)
  // --------------------------------------------------------------------------
  a.label('Hook_CompPrizeAB');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.a0, 8, R.sp);
  a.sw(R.a1, 4, R.sp);
  a.move(R.a0, R.t0);
  a.jal('Helper_GetLevelFlags');
  a.move(R.a1, R.a2);
  a.lw(R.a1, 4, R.sp);
  a.lw(R.a0, 8, R.sp);
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // --------------------------------------------------------------------------
  // 22. Hook_CompPrizeC [jal @ 0x8007D6D4]
  //     Preserves $t0, $a1, $a2, $a3, $s0, $s1; returns $a0 = levelFlags(t0, a3)
  // --------------------------------------------------------------------------
  a.label('Hook_CompPrizeC');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.sw(R.a1, 4, R.sp);
  a.move(R.a0, R.t0);
  a.jal('Helper_GetLevelFlags');
  a.move(R.a1, R.a3);
  a.move(R.a0, R.v0);
  a.lw(R.a1, 4, R.sp);
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  // --------------------------------------------------------------------------
  // 23. Hook_CareerCountGolds($a0 = skaterProg) -> $v0 = count of Gold medals (0x400) across levels 0..19
  // --------------------------------------------------------------------------
  a.label('Hook_CareerCountGolds');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.sw(R.s3, 12, R.sp);
  a.move(R.s0, R.a0);              // skaterProg
  a.move(R.s1, R.zero);            // levelId = 0..19
  a.move(R.s2, R.zero);            // count = 0
  a.la(R.s3, THPS1_ADDR.ExtLevelTable + 12); // &entry[0].isComp
  a.label('ccg_loop');
  a.lw(R.t0, 0, R.s3);
  a.nop();
  a.beq(R.t0, R.zero, 'ccg_next');
  a.nop();
  a.move(R.a0, R.s0);
  a.jal('Helper_GetLevelFlags');
  a.move(R.a1, R.s1);
  a.andi(R.t0, R.v0, 0x0400);      // Gold medal bit only
  a.beq(R.t0, R.zero, 'ccg_next');
  a.nop();
  a.addiu(R.s2, R.s2, 1);
  a.label('ccg_next');
  a.addiu(R.s3, R.s3, 0x174);
  a.addiu(R.s1, R.s1, 1);
  a.slti(R.t0, R.s1, 10);          // STRICTLY THPS2 levels 0..9 ({2, 5, 7} -> 3(skaterProg) = 0..3 THPS2 Golds!)
  a.bne(R.t0, R.zero, 'ccg_loop');
  a.nop();
  a.move(R.v0, R.s2);
  a.lw(R.s3, 12, R.sp);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // 24. Hook_CareerResetExt lives cleanly in CareerResetAux @ 0x800E8A6C (zeroes ExtCareer + EgyptCareer!)

  // --------------------------------------------------------------------------
  // 25. High Score Table Safe Offset Helpers (levels 0..10 -> 0x800BB95C, levels 11..19 -> 0x800E8550)
  //     Leaf stubs clobbering ONLY $t8, $t9 + target register, with delay-slot instructions absorbed cleanly!
  //     Delta = 0x800E8550 - 0x800BB95C = 0x0002CBF4 (works identically across +4564 and +4568 base adds!)
  // --------------------------------------------------------------------------
  const HS_DELTA = (THPS1_ADDR.ExtSkyTable - 0x800BB95C) >>> 0;
  function emitHiScoreStub(lbl, dstReg, srcReg, epilogueFn = null) {
    a.label(lbl);
    a.sltiu(R.t8, srcReg, 11);
    a.bne(R.t8, R.zero, lbl + '_orig');
    a.sll(dstReg, srcReg, 6);
    a.addiu(R.t8, srcReg, -11);
    a.sll(R.t8, R.t8, 6);
    a.li(R.t9, HS_DELTA);
    a.addu(dstReg, R.t8, R.t9);
    a.label(lbl + '_orig');
    if (epilogueFn) {
      a.jr(R.ra);
      epilogueFn();
    } else {
      a.jr(R.ra);
      a.nop();
    }
  }
  emitHiScoreStub('Hook_HiScore_s7_s2', R.s7, R.s2);
  emitHiScoreStub('Hook_HiScore_v1_s2', R.v1, R.s2, () => a.addu(R.v0, R.v0, R.v1)); // absorbs 0x8002F09C
  emitHiScoreStub('Hook_HiScore_t3_v0', R.t3, R.v0, () => a.addu(R.v0, R.t6, R.t3)); // absorbs 0x8003003C
  emitHiScoreStub('Hook_HiScore_a0_s1', R.a0, R.s1);
  emitHiScoreStub('Hook_HiScore_v1_a0', R.v1, R.a0, () => a.lui(R.a0, 0x800C));      // absorbs 0x80033070

  // --------------------------------------------------------------------------
  // 26. Hook_Car215_SetModel [jal @ 0x80061A58] & Hook_Car216_SetModel [jal @ 0x80061A70]
  //     Shared compact tail (saves 28 B in THPS1_CODE with 100% identical behavior!)
  // --------------------------------------------------------------------------
  a.label('Hook_Car215_SetModel');
  a.la(R.t7, strCVan);
  a.j('car_thps1_chk');
  a.nop();
  a.label('Hook_Car216_SetModel');
  a.la(R.t7, strCCab1);
  a.label('car_thps1_chk');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);         // t8 = g_CurrentLevel (0x800D6270)
  a.nop();
  a.addiu(R.t8, R.t8, -11);
  a.sltiu(R.t9, R.t8, 9);          // strictly THPS1 levels 11..19 (NEVER Special Worlds 20..29 or THPS3 30..38!)
  a.beq(R.t9, R.zero, 'car_orig');
  a.nop();
  a.move(R.a1, R.t7);              // THPS1: 215 -> "c_van", 216 -> "c_cabl1"!
  a.label('car_orig');
  a.j(0x80049EA4);                 // tail-call CBody::SetModel(this, modelName)
  a.nop();

  // --------------------------------------------------------------------------
  // 27. Instant On-Demand Single-Level LevelSel BMP Loader (ZERO Minute-71 Seeks, -2.35s Startup!)
  //     - Hook_LevelSelFastRend: saves CLevelRend->spritesBase and resets LoadedLevelMask = 0 (0 frames!).
  //     - Hook_LevelSelFastMap: saves CLevelMap->spritesBase & gameMode, then loads ONLY the initial active
  //       level (11 sectors = 0.07s, 12 KB temp buffer!) instead of blocking 2.42s for all 42 BMPs!
  //     - Hook_LevelSelMoveCursor calls Helper_EnsureLevelBmps(newLevel) on Left/Right (0.00ms if cached,
  //       0.07s on first visit, cleanly calling Movie_Stop first so preview FMV never collides!).
  // --------------------------------------------------------------------------
  a.label('Hook_LevelSelFastRend');
  a.la(R.t0, THPS1_ADDR.g_LevelSelState);
  a.addiu(R.t1, R.s1, 300);        // &CLevelRend->sprites[0]
  a.sw(R.t1, 0, R.t0);             // g_SavedRendSprites
  a.sw(R.zero, 4, R.t0);           // defer g_SavedMapSprites until LevelSelInitDone
  a.sw(R.zero, 24, R.t0);          // g_PromptTextState = 0
  a.sw(R.zero, 12, R.t0);          // g_LoadedLevelMask = 0
  // Mirror 13 physical CSprites across all 30 slots: sprites[13..29] = sprites[i % 13] (+331 KB Heap[1] & VRAM saved!)
  a.addiu(R.t2, R.t1, 0);
  a.addiu(R.t3, R.t1, 17 * 4);
  a.label('lsfr_mir');
  a.lw(R.t4, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);          // fills lw delay!
  a.bne(R.t2, R.t3, 'lsfr_mir');
  a.sw(R.t4, 12 * 4, R.t2);        // (t2 - 4) + 13*4 = t2 + 12*4!
  // Reset 13-slot owner table to 0xFF (all empty)
  a.la(R.t0, THPS1_ADDR.g_LevelSelSlotOwner);
  a.addiu(R.t1, R.zero, -1);
  a.sw(R.t1, 0, R.t0);
  a.sw(R.t1, 4, R.t0);
  a.sw(R.t1, 8, R.t0);
  a.sw(R.t1, 12, R.t0);
  a.la(R.t0, THPS1_ADDR.g_LevelSelCatState);
  a.jr(R.ra);
  a.sw(R.zero, 16, R.t0);          // g_LevelSelCatState.promptState = 0 (force fresh 3-tier prompt label!)

  a.label('Hook_LevelSelFastMap');
  a.la(R.t0, THPS1_ADDR.g_LevelSelState);
  a.addiu(R.t1, R.s2, 624);        // &CLevelMap->sprites[0]
  a.lw(R.t2, 36, R.s2);            // CLevelMap->gameMode
  a.lw(R.a0, 472, R.s2);           // initial active levelId (exact level drawn on Frame 1!)
  a.sw(R.t1, 28, R.t0);            // stash pending mapSprites -> published by LevelSelInitDone!
  a.sw(R.t2, 8, R.t0);             // g_SavedMapMode
  a.sw(R.zero, 12, R.t0);          // g_LoadedLevelMask = 0
  // Mirror 13 physical CLevelMap CSprites across all 30 slots: sprites[13..29] = sprites[i % 13]!
  a.addiu(R.t2, R.t1, 0);
  a.addiu(R.t3, R.t1, 17 * 4);
  a.label('lsfm_mir');
  a.lw(R.t4, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t3, 'lsfm_mir');
  a.sw(R.t4, 12 * 4, R.t2);
  a.sltiu(R.t3, R.a0, 30);
  a.bne(R.t3, R.zero, 'lsfm_ok');
  a.nop();
  a.move(R.a0, R.zero);
  a.label('lsfm_ok');
  a.jr(R.ra);
  a.sw(R.a0, 20, R.t0);            // save initial active levelId for LevelSelInitDone!

  // Helper_EnsureLevelBmps($a0 = levelId 0..29)
  // Fast path (<12 CPU cycles): returns immediately if g_LevelSelSlotOwner[levelId % 13] == levelId!
  // Slow path (~0.06s): loads rend (5s) + levl (6s) into shared physical slot sprites[levelId % 13] & updates owner!
  a.label('Helper_EnsureLevelBmps');
  a.sltiu(R.t0, R.a0, 30);
  a.beq(R.t0, R.zero, 'elb_fast_ret');
  a.move(R.t2, R.a0);              // t2 = slot = levelId % 13
  a.sltiu(R.t3, R.t2, 13);
  a.bne(R.t3, R.zero, 'elb_s1');
  a.nop();
  a.addiu(R.t2, R.t2, -13);
  a.sltiu(R.t3, R.t2, 13);
  a.bne(R.t3, R.zero, 'elb_s1');
  a.nop();
  a.addiu(R.t2, R.t2, -13);
  a.label('elb_s1');
  a.la(R.t3, THPS1_ADDR.g_LevelSelSlotOwner);
  a.addu(R.t3, R.t3, R.t2);
  a.lbu(R.t4, 0, R.t3);            // current owner of physical slot (0..29 or 0xFF)
  a.la(R.t1, THPS1_ADDR.g_LevelSelState); // fills lbu delay!
  a.beq(R.t4, R.a0, 'elb_fast_ret');
  a.nop();
  a.lw(R.t4, 0, R.t1);             // g_SavedRendSprites
  a.lw(R.t5, 4, R.t1);             // g_SavedMapSprites
  a.nop();
  a.beq(R.t4, R.zero, 'elb_fast_ret');
  a.nop();
  a.bne(R.t5, R.zero, 'elb_slow');
  a.nop();
  a.label('elb_fast_ret');
  a.jr(R.ra);
  a.nop();

  // Stack frame (48 B): 0..15=argSave, 16..19=CdlLOC, 20=s0, 24=s1, 28=s2, 32=s3, 36=s4, 40=ra
  a.label('elb_slow');
  a.addiu(R.sp, R.sp, -48);
  a.sw(R.ra, 40, R.sp);
  a.sw(R.s4, 36, R.sp);
  a.sw(R.s3, 32, R.sp);
  a.sw(R.s2, 28, R.sp);
  a.sw(R.s1, 24, R.sp);
  a.sw(R.s0, 20, R.sp);
  a.move(R.s0, R.a0);              // s0 = levelId (0..20)
  a.move(R.s1, R.t1);              // s1 = &g_LevelSelState

  // Stop any active LevelSel preview FMV FIRST (frees ~69 KB Heap[1] BEFORE allocating 12 KB temp buffer!),
  // wait CDWAD idle, free lingering burst buffer, then allocate tiny 12,288 B temp buffer top-down in Heap[1]!
  a.jal(0x8007AFE4);               // Movie_Stop
  a.nop();
  a.jal(0x800544C4);               // CDWAD_WaitIdle
  a.nop();
  a.jal(THPS1_ADDR.Entry_BurstFree);
  a.nop();
  a.li(R.a0, 12288);
  a.addiu(R.a1, R.zero, 1);
  a.addiu(R.a2, R.zero, 1);
  a.jal(0x8005515C);               // Mem_Alloc(12288, 1, 1, 0)
  a.move(R.a3, R.zero);
  a.beq(R.v0, R.zero, 'elb_epilogue');
  a.move(R.s2, R.v0);              // s2 = buf (12 KB)

  // Suspend Crash 3 XA if streaming, and pause THPS2 XA once!
  a.jal(THPS1_ADDR.Entry_CrashMusOnCdBusy); // Suspend Crash 3 XA cleanly (state 2 -> 3) during first-visit Special BMP CdRead!
  a.nop();
  a.lw(R.t0, 14704, R.gp);         // xaActive
  a.lw(R.t1, 14712, R.gp);         // xaPaused
  a.nop();
  a.beq(R.t0, R.zero, 'elb_read_rend');
  a.nop();
  a.bne(R.t1, R.zero, 'elb_read_rend');
  a.nop();
  a.la(R.t2, THPS1_ADDR.g_TurboState);
  a.addiu(R.t3, R.zero, 1);
  a.sw(R.t3, 20, R.t2);            // g_BurstXaSaved = 1 -> Entry_BurstXaResume resumes XA cleanly on next VSync!
  a.jal(0x80038D60);               // XA_Pause(1)
  a.addiu(R.a0, R.zero, 1);

  // s3 = &LevelBmpSecTable[levelId], s4 = phase (0 = rend 5s, 1 = levl 6s + lock tint)
  a.label('elb_read_rend');
  a.la(R.s3, THPS1_ADDR.LevelBmpSecTable);
  a.sll(R.t0, R.s0, 2);
  a.addu(R.s3, R.s3, R.t0);
  a.move(R.s4, R.zero);            // phase = 0 (rend)

  a.label('elb_phase_lp');
  a.sll(R.t2, R.s4, 1);            // 0 or 2
  a.addu(R.t2, R.s3, R.t2);
  a.lhu(R.t1, 0, R.t2);            // rendSec (phase 0) or levlSec (phase 1); bit 15 = THPS1.WAD!
  a.lw(R.t0, 24440, R.gp);         // default base LBA = CD.WAD start LBA (455)
  a.andi(R.t3, R.t1, 0x8000);
  a.beq(R.t3, R.zero, 'elb_lba_ok');
  a.andi(R.t1, R.t1, 0x7FFF);      // strip bit 15 in delay slot!
  // Bit 15 set -> read directly from THPS1.WAD (base LBA = g_VoicesBaseLba + g_VoicesTotalSectors!)
  a.lui(R.t3, 0x800E);
  a.lw(R.t0, 0x27C4, R.t3);        // g_VoicesBaseLba
  a.la(R.t2, THPS1_ADDR.g_Thps1Inited);
  a.lw(R.t2, 0, R.t2);             // g_VoicesTotalSectors
  a.nop();
  a.addu(R.t0, R.t0, R.t2);        // exact THPS1.WAD base LBA!
  a.label('elb_lba_ok');
  a.addu(R.a0, R.t0, R.t1);
  a.jal(0x800A1698);               // CdIntToPos(lba, &loc @ 16(sp))
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);        // CdlSetloc
  a.addiu(R.a1, R.sp, 16);
  a.jal(0x800A08C4);               // CdControl
  a.move(R.a2, R.zero);
  a.addiu(R.a0, R.s4, 5);          // nSec = 5 (rend) or 6 (levl)!
  a.move(R.a1, R.s2);
  a.jal(0x800A5B30);               // CdRead(nSec, buf, 0x80)
  a.addiu(R.a2, R.zero, 0x80);
  a.label('elb_wait');
  a.addiu(R.a0, R.zero, 1);
  a.jal(0x800A5CCC);               // CdReadSync(1, 0)
  a.move(R.a1, R.zero);
  a.bgtz(R.v0, 'elb_wait');
  a.nop();

  // Upload to sprArr[levelId] (sprArr = s1[phase*4]: +0 SavedRendSprites, +4 SavedMapSprites)
  a.sll(R.t0, R.s4, 2);
  a.addu(R.t0, R.s1, R.t0);
  a.lw(R.t0, 0, R.t0);             // sprArr
  a.sll(R.t1, R.s0, 2);            // fills $t0 load delay!
  a.addu(R.t0, R.t0, R.t1);
  a.lw(R.a0, 0, R.t0);             // spr = sprArr[levelId]
  a.nop();
  a.beq(R.a0, R.zero, 'elb_phase_next');
  a.nop();
  a.lw(R.v1, 0, R.a0);
  a.sw(R.a0, 44, R.sp);            // save spr in 44(sp) (also fills $v1 load delay!)
  a.lw(R.v0, 16, R.v1);            // CSprite::LoadBmp
  a.nop();
  a.jalr(R.ra, R.v0);
  a.move(R.a1, R.s2);

  // On phase 1 (CLevelMap), apply lock tint (0x8005E39C) if level is locked in g_SavedMapMode
  a.beq(R.s4, R.zero, 'elb_phase_next');
  a.lw(R.t8, 8, R.s1);             // t8 = gameMode
  a.addiu(R.t0, R.zero, 10);       // fills $t8 load delay!
  a.bltz(R.t8, 'elb_phase_next');
  a.nop();
  a.bne(R.s0, R.t0, 'elb_chk_open');
  a.addiu(R.t0, R.zero, 1);
  a.bne(R.t8, R.t0, 'elb_phase_next'); // lv==10 & mode!=1 -> UNLOCKED
  a.nop();
  a.j('elb_do_lock');              // lv==10 & mode==1 (Career) -> LOCKED
  a.nop();
  a.label('elb_chk_open');
  a.move(R.a0, R.s0);
  a.jal('Hook_CareerLevelIsOpenMode');
  a.move(R.a1, R.t8);
  a.bne(R.v0, R.zero, 'elb_phase_next');
  a.nop();
  a.label('elb_do_lock');
  a.lw(R.a0, 44, R.sp);            // saved mapSpr
  a.nop();
  a.jal(0x8005E39C);               // CSprite::SetLockedTint(mapSpr)
  a.nop();

  a.label('elb_phase_next');
  a.beq(R.s4, R.zero, 'elb_phase_lp');
  a.addiu(R.s4, R.s4, 1);

  // Update 13-slot owner g_LevelSelSlotOwner[levelId % 13] = levelId & mark bit (1 << levelId) in g_LoadedLevelMask
  a.move(R.t0, R.s0);
  a.sltiu(R.t1, R.t0, 13);
  a.bne(R.t1, R.zero, 'elb_ow1');
  a.nop();
  a.addiu(R.t0, R.t0, -13);
  a.sltiu(R.t1, R.t0, 13);
  a.bne(R.t1, R.zero, 'elb_ow1');
  a.nop();
  a.addiu(R.t0, R.t0, -13);
  a.label('elb_ow1');
  a.la(R.t1, THPS1_ADDR.g_LevelSelSlotOwner);
  a.addu(R.t1, R.t1, R.t0);
  a.sb(R.s0, 0, R.t1);

  a.lw(R.t2, 12, R.s1);
  a.addiu(R.t3, R.zero, 1);
  a.sllv(R.t3, R.t3, R.s0);        // fills $t2 load delay!
  a.or(R.t2, R.t2, R.t3);
  a.sw(R.t2, 12, R.s1);

  a.jal(0x800551A8);               // Mem_Free(buf)
  a.move(R.a0, R.s2);

  a.label('elb_epilogue');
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
  // 28. Hook_SetGapList [jal @ 0x80083848 inside Game_StartLevel, $s1 = new levelId 0..19]
  //     Returns $v0 = g_Thps1GapList (0x800E7E60) for THPS1 levels (11..19), or vanilla 0x800BC52C for THPS2!
  // --------------------------------------------------------------------------
  a.label('Hook_SetGapList');
  a.sltiu(R.t8, R.s1, 11);
  a.bne(R.t8, R.zero, 'sgl_thps2');
  a.nop();
  a.la(R.v0, THPS1_ADDR.Thps1GapList);
  a.jr(R.ra);
  a.nop();
  a.label('sgl_thps2');
  a.lui(R.v0, 0x800C);
  a.jr(R.ra);
  a.addiu(R.v0, R.v0, -15060); // 0x800BC52C (vanilla THPS2 g_GapList!)

  // --------------------------------------------------------------------------
  // 29. Hook_GapChecklistGuard [jal @ 0x80024CD4 inside Career_GapAward_Start]
  //     Prevents 0x80024AE4 from indexing g_Career+5268 + g_CurrentLevel*12 past level 10!
  //     For THPS2 levels (0..10), tail-jumps to original 0x80024AE4; for THPS1 (11..19), returns cleanly
  //     while in-run G6/G7 goal bitmasks (1084(gp) & 1088(gp)) continue tracking 100% natively!
  // --------------------------------------------------------------------------
  a.label('Hook_GapChecklistGuard');
  a.lui(R.t8, 0x800D);
  a.lw(R.t8, 25200, R.t8);
  a.nop();
  a.sltiu(R.t9, R.t8, 11);
  a.beq(R.t9, R.zero, 'gcg_skip');
  a.nop();
  a.j(0x80024AE4);
  a.nop();
  a.label('gcg_skip');
  a.jr(R.ra);
  a.nop();

  const used = a.pc() - THPS1_ADDR.CodeBase;
  if (used > 4096) throw new Error(`THPS1_CODE exceeds 4096 B (${used} B)!`);
  console.log(`  [ASM] THPS1_CODE  : 0x${THPS1_ADDR.CodeBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / 4096 B, livre: ${4096 - used} B)`);
  a.padTo(THPS1_ADDR.CodeBase + 4096);
  return a.emit();
}

// ============================================================================
// 2B. Assemble Turbo CD-ROM Contiguous Streaming Cache @ 0x800E8AB0 (464 B)
//     Called from Hook_CdWadFallback (cw_found_orig) with $s1 = &hedEntry.offset.
//     Serves hot contiguous clusters in ONE single CdRead (0.00f RAM memcpy via PreMgr!):
//       - sec 0    (s2bgd6..skate2.sfx, 147s = 301 KB) on EVERY regular level load!
//       - sec 61   (s2_scrib..skate2.sfx, 86s = 176 KB) on EVERY competition level load!
//       - sec 347  (items.psx + bits.psx, 25s = 51 KB) on EVERY level load!
//       - sec 4569 (s2win4 + s2medal1..3 + s2arrow9/8, 24s = 49 KB) in LevelSel (survives s2face*.bmp <= 3s)!
// ============================================================================
function assembleTurboBurstCode() {
  const a = new MipsAsm(THPS1_ADDR.TurboBurstBase);
  const MAX_BYTES = THPS1_ADDR.Thps1StringsSpill - THPS1_ADDR.TurboBurstBase; // 464 B

  a.label('Entry_BurstCdOpen');
  a.addiu(R.sp, R.sp, -56);
  a.sw(R.ra, 52, R.sp);
  a.sw(R.s7, 48, R.sp);
  a.sw(R.s6, 44, R.sp);
  a.sw(R.s5, 40, R.sp);
  a.sw(R.s4, 36, R.sp);
  a.sw(R.s0, 32, R.sp);

  // Note: 0x80054274 in CDWAD_Read is NOPped so 18968($gp) (g_IsPreFile) works even when no .PRE is loaded!
  a.lw(R.t1, 0, R.s1);             // byteOff
  a.lw(R.s4, 4, R.s1);             // s4 = fileSize
  a.nop();
  a.srl(R.s5, R.t1, 11);           // s5 = fileSec
  a.addiu(R.t2, R.s4, 2047);
  a.srl(R.s6, R.t2, 11);           // s6 = fileSecs
  a.bne(R.s6, R.zero, 'bco_chk_act');
  a.nop();
  a.addiu(R.s6, R.zero, 1);

  a.label('bco_chk_act');
  a.la(R.s0, THPS1_ADDR.g_TurboState);
  a.lw(R.t0, 8, R.s0);             // g_BurstBuf
  a.nop();
  a.beq(R.t0, R.zero, 'bco_try_pre');
  a.lw(R.t1, 12, R.s0);            // g_BurstStartSec
  a.lw(R.t2, 16, R.s0);            // g_BurstEndSec
  a.sltu(R.t3, R.s5, R.t1);        // fileSec < StartSec ?
  a.bne(R.t3, R.zero, 'bco_evict');
  a.addu(R.t4, R.s5, R.s6);        // fileEndSec
  a.sltu(R.t3, R.t2, R.t4);        // EndSec < fileEndSec ?
  a.beq(R.t3, R.zero, 'bco_hit');
  a.nop();

  a.label('bco_evict');
  // Immediately evict & free g_BurstBuf on first miss -> ZERO Heap[1] fragmentation!
  a.jal(THPS1_ADDR.Entry_BurstFree);
  a.nop();

  a.label('bco_try_pre');
  // Suspend active Quad-XA (state 2 -> 3) on EVERY g_BurstBuf miss BEFORE either bco_cd_go OR bco_miss0 -> 0x800541F4!
  a.jal(THPS1_ADDR.Entry_CrashMusOnCdBusy);
  a.nop();
  a.lw(R.t0, 18928, R.gp);         // g_CdState: only prefetch when idle!
  a.la(R.t1, THPS1_ADDR.TurboClusterTable); // 0x800E3700 (fills load delay!)
  a.bne(R.t0, R.zero, 'bco_miss0');
  a.ori(R.t3, R.zero, 0xFFFF);     // delay slot: sentinel 0xFFFF

  // Table-driven universal cluster scan: { u16 triggerSec, i8 startDelta, u8 nSec }[<=63] + 0xFFFF
  // Covers ALL menus (MainMenu, CarSel, PlaySel, LevelSel, Options, Stats, Tricks, Create-A-Skater),
  // Crash B. in-place CD.WAD[460] (crash.psh+crash.psx+s2face20), ALL 15 contiguous skaters (.psx+.psh),
  // AND level-load core clusters (s2bgd6..s2pressx, items+bits)!
  a.label('bco_tbl_lp');
  a.lhu(R.t2, 0, R.t1);            // entry.triggerSec
  a.nop();
  a.beq(R.t2, R.t3, 'bco_miss0');
  a.nop();
  a.beq(R.t2, R.s5, 'bco_tbl_hit');
  a.nop();
  a.j('bco_tbl_lp');
  a.addiu(R.t1, R.t1, 4);

  a.label('bco_tbl_hit');
  a.lb(R.t3, 2, R.t1);             // signed startDelta (0 = forward, <0 = backward-inclusive .psx+.psh!)
  a.lbu(R.s6, 3, R.t1);            // nSec
  a.nop();
  a.addu(R.t4, R.s5, R.t3);        // burstStartSec = fileSec + startDelta
  a.sw(R.t4, 24, R.sp);            // persist burstStartSec across Mem_Alloc / CdRead!
  a.sll(R.t5, R.s6, 11);           // allocBytes = nSec * 2048
  a.lui(R.t0, 0x800E);
  a.lw(R.t0, 0x27DC, R.t0);        // g_InPlaySel (bit 0 = inside Skater Select)
  a.lui(R.t2, 0x0003);             // 196,608 B (192 KB) gameplay safety margin -> zero late-load fragmentation!
  a.andi(R.t0, R.t0, 1);
  a.beq(R.t0, R.zero, 'bco_m_ok');
  a.nop();
  a.ori(R.t2, R.zero, 24576);      // PlaySel menu: 24 KB margin -> ALL 21 skaters hit single-read burst even with 3 cached!
  a.label('bco_m_ok');
  a.addu(R.t5, R.t5, R.t2);        // minFree = allocBytes + safetyMargin

  a.label('bco_alloc');
  // Walk Heap[1] freeList @ 19112(gp) -> t6 = largestFree (100% OOM-proof!)
  a.lw(R.t0, 19112, R.gp);
  a.move(R.t6, R.zero);
  a.label('bco_fl');
  a.beq(R.t0, R.zero, 'bco_fl_done');
  a.nop();
  a.lw(R.t1, 0, R.t0);
  a.lw(R.t0, 4, R.t0);
  a.srl(R.t1, R.t1, 4);
  a.sltu(R.t2, R.t6, R.t1);
  a.beq(R.t2, R.zero, 'bco_fl');
  a.nop();
  a.j('bco_fl');
  a.move(R.t6, R.t1);

  a.label('bco_fl_done');
  a.sltu(R.t2, R.t6, R.t5);
  a.bne(R.t2, R.zero, 'bco_miss0');
  a.sll(R.a0, R.s6, 11);           // allocBytes = nSec * 2048
  a.move(R.a1, R.zero);            // HIGH-END allocation (top-down) -> ZERO trapped 18KB+ low-end Heap[1] holes!
  a.addiu(R.a2, R.zero, 1);
  a.jal(0x8005515C);               // Mem_Alloc(bytes, 0=HIGH, 1, 0)
  a.move(R.a3, R.zero);
  a.beq(R.v0, R.zero, 'bco_miss0');
  a.move(R.s7, R.v0);              // s7 = buf

  // Stop active FMV & pause XA ONCE if playing (NEVER resume mid-load -> Hook_FrameTick resumes ONCE on Frame 1!)
  a.jal(0x8007AFE4);               // Movie_Stop
  a.nop();
  a.lw(R.t0, 14704, R.gp);         // xaActive
  a.lw(R.t1, 14712, R.gp);         // xaPaused
  a.nop();
  a.beq(R.t0, R.zero, 'bco_cd_go');
  a.nop();
  a.bne(R.t1, R.zero, 'bco_cd_go');
  a.nop();
  a.addiu(R.t2, R.zero, 1);
  a.sw(R.t2, 20, R.s0);            // g_BurstXaSaved = 1 (never clobbered by subsequent bursts!)
  a.jal(0x80038D60);               // XA_Pause(1)
  a.addiu(R.a0, R.zero, 1);

  a.label('bco_cd_go');
  a.lw(R.t0, 24440, R.gp);         // CD.WAD base LBA
  a.lw(R.t1, 24, R.sp);            // burstStartSec
  a.nop();
  a.addu(R.a0, R.t0, R.t1);        // absLba = cdWadBase + burstStartSec
  a.jal(0x800A1698);               // CdIntToPos(absLba, sp+16)
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);        // CdlSetloc
  a.addiu(R.a1, R.sp, 16);
  a.jal(0x800A08C4);               // CdControl
  a.move(R.a2, R.zero);
  a.move(R.a0, R.s6);              // nSec
  a.move(R.a1, R.s7);              // buf
  a.jal(0x800A5B30);               // CdRead(nSec, buf, 0x80)
  a.addiu(R.a2, R.zero, 0x80);

  a.label('bco_wait');
  a.addiu(R.a0, R.zero, 1);
  a.jal(0x800A5CCC);               // CdReadSync(1, 0)
  a.move(R.a1, R.zero);
  a.blez(R.v0, 'bco_commit');
  a.nop();
  a.jal(THPS1_ADDR.Entry_LoadingBarThrottle);
  a.nop();
  a.j('bco_wait');
  a.nop();

  a.label('bco_commit');
  a.lw(R.t1, 24, R.sp);            // burstStartSec
  a.sw(R.s7, 8, R.s0);             // g_BurstBuf = buf
  a.sw(R.t1, 12, R.s0);            // g_BurstStartSec = burstStartSec
  a.addu(R.t2, R.t1, R.s6);
  a.sw(R.t2, 16, R.s0);            // g_BurstEndSec = burstStartSec + nSec

  a.label('bco_hit');
  a.lw(R.t0, 8, R.s0);             // g_BurstBuf
  a.lw(R.t1, 12, R.s0);            // g_BurstStartSec
  a.addiu(R.t3, R.zero, 1);
  a.subu(R.t2, R.s5, R.t1);        // relSec
  a.sll(R.t2, R.t2, 11);
  a.addu(R.t2, R.t0, R.t2);        // dataPtr
  a.sw(R.t3, 18968, R.gp);         // g_IsPreFile = 1
  a.sw(R.t2, 18972, R.gp);         // g_PreDataPtr = dataPtr
  a.sw(R.s4, 18976, R.gp);         // g_PreDataSize = fileSize
  a.sw(R.t3, 18936, R.gp);         // g_FileOpen = 1
  a.sw(R.s4, 19012, R.gp);         // g_FileSize = fileSize
  a.j('bco_ret');
  a.move(R.v0, R.s4);

  a.label('bco_miss0');
  a.move(R.v0, R.zero);

  a.label('bco_ret');
  a.lw(R.s0, 32, R.sp);
  a.lw(R.s4, 36, R.sp);
  a.lw(R.s5, 40, R.sp);
  a.lw(R.s6, 44, R.sp);
  a.lw(R.s7, 48, R.sp);
  a.lw(R.ra, 52, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 56);

  const used = a.pc() - THPS1_ADDR.TurboBurstBase;
  if (used > MAX_BYTES) throw new Error(`TURBO_BURST exceeds ${MAX_BYTES} B (${used} B)!`);
  console.log(`  [ASM] TURBO_BURST : 0x${THPS1_ADDR.TurboBurstBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${MAX_BYTES} B, livre: ${MAX_BYTES - used} B)`);
  a.padTo(THPS1_ADDR.TurboBurstBase + MAX_BYTES);
  return a.emit();
}

// ============================================================================
// 2C. Assemble Turbo CD Throttle & Free Helpers @ 0x800E9ED0 (304 B)
//     - Entry_LoadingBarThrottle (0x800E9ED0): 60 Hz GPU ClearImage throttle on LoadingBar_Draw
//     - Entry_CdPollPadThrottle  (0x800E9F10): 60 Hz SIO Pad_Update throttle inside CDWAD_Poll
//     - Entry_BurstFree          (0x800E9F48): Safe Mem_Free(g_BurstBuf) preserving all $s* regs
// ============================================================================
function assembleTurboAuxCode() {
  const a = new MipsAsm(THPS1_ADDR.TurboAuxBase);
  const MAX_BYTES = THPS1_ADDR.CodeBase - THPS1_ADDR.TurboAuxBase; // 304 B

  a.padTo(THPS1_ADDR.Entry_LoadingBarThrottle);
  a.lui(R.t1, 0x800D);
  a.lw(R.t2, 28872, R.t1);         // g_FrameCounter (0x800D70C8)
  a.la(R.t3, THPS1_ADDR.g_TurboState);
  a.lw(R.t4, 0, R.t3);             // g_LastBarFrame
  a.nop();
  a.beq(R.t2, R.t4, 'lbt_skip');
  a.nop();
  a.sw(R.t2, 0, R.t3);
  a.j(0x80022AB4);                 // continue original LoadingBar_Draw (0x80022AB4 is addiu sp,-32 -> fills load delay!)
  a.lw(R.v0, 22380, R.t1);         // replay original 0x80022AB0 in delay slot!
  a.label('lbt_skip');
  a.jr(R.ra);
  a.nop();

  a.padTo(THPS1_ADDR.Entry_CdPollPadThrottle);
  a.lui(R.t1, 0x800D);
  a.lw(R.t2, 28872, R.t1);         // g_FrameCounter
  a.la(R.t3, THPS1_ADDR.g_TurboState);
  a.lw(R.t4, 4, R.t3);             // g_LastPadFrame
  a.nop();
  a.beq(R.t2, R.t4, 'cppt_skip');
  a.nop();
  a.sw(R.t2, 4, R.t3);
  a.j(0x8006B978);                 // tail-call Pad_Update once per VBlank!
  a.nop();
  a.label('cppt_skip');
  a.jr(R.ra);
  a.nop();

  a.padTo(THPS1_ADDR.Entry_BurstFree);
  a.la(R.t0, THPS1_ADDR.g_TurboState);
  a.lw(R.a0, 8, R.t0);             // g_BurstBuf
  a.nop();
  a.beq(R.a0, R.zero, 'bf_ret');
  a.nop();
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.zero, 8, R.t0);           // clear g_BurstBuf BEFORE Mem_Free!
  a.sw(R.zero, 12, R.t0);
  a.sw(R.zero, 16, R.t0);
  a.jal(0x800551A8);               // Mem_Free(a0)
  a.nop();
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);
  a.label('bf_ret');
  a.jr(R.ra);
  a.nop();

  // Entry_SpecialCareerPtr @ 0x800E9F98: 8 B forwarder -> SpecialCareerPtrImpl @ 0x800E84C0 (all 10 Special Worlds 20..29)!
  a.padTo(THPS1_ADDR.Entry_SpecialCareerPtr);
  a.j(THPS1_ADDR.SpecialHooksBase + 0x20);
  a.nop();

  const used = a.pc() - THPS1_ADDR.TurboAuxBase;
  if (used > MAX_BYTES) throw new Error(`TURBO_AUX exceeds ${MAX_BYTES} B (${used} B)!`);
  console.log(`  [ASM] TURBO_AUX   : 0x${THPS1_ADDR.TurboAuxBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${MAX_BYTES} B, livre: ${MAX_BYTES - used} B)`);
  a.padTo(THPS1_ADDR.TurboAuxBase + MAX_BYTES);
  return a.emit();
}

// ============================================================================
// 2D. Assemble CareerResetAux @ 0x800E8A24 (68 B): zeroes ExtCareer[2000B] + SpecialCareer[2520B]
// ============================================================================
function assembleCareerResetAuxCode() {
  const a = new MipsAsm(THPS1_ADDR.CareerResetAux);
  const MAX_BYTES = THPS1_ADDR.TurboBurstBase - THPS1_ADDR.CareerResetAux; // 68 B
  a.la(R.t8, THPS1_ADDR.ExtCareer);
  a.addiu(R.t9, R.t8, 2000);
  a.label('cre_loop');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cre_loop');
  a.nop();
  a.la(R.t8, THPS1_ADDR.SpecialCareer);
  a.addiu(R.t9, R.t8, 2520);
  a.label('cre_eg_loop');
  a.sw(R.zero, 0, R.t8);
  a.addiu(R.t8, R.t8, 4);
  a.bne(R.t8, R.t9, 'cre_eg_loop');
  a.nop();
  a.j(0x800B8A10);                 // Hook_CrashCareerReset (CRASH_ADDR.Entry_CrashCareerReset) -> resets Crash B. Slot 20 & tail-jumps to 0x8002C4D8!
  a.nop();
  const used = a.pc() - THPS1_ADDR.CareerResetAux;
  if (used > MAX_BYTES) throw new Error(`CAREER_RESET_AUX exceeds ${MAX_BYTES} B (${used} B)!`);
  console.log(`  [ASM] RESET_AUX   : 0x${THPS1_ADDR.CareerResetAux.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${MAX_BYTES} B, livre: ${MAX_BYTES - used} B)`);
  a.padTo(THPS1_ADDR.CareerResetAux + MAX_BYTES);
  return a.emit();
}

// ============================================================================
// 2E. Assemble Resident 3-Tier LevelSel Helpers @ 0x800B92C0..0x800B943F (384 B in SLUS_010.66!)
//     - Entry_LevelSelUpDown       (0x800B92C0): 8 B forwarder -> Entry_LevelSelUpDown3 (0x800ED808)
//     - Entry_LevelSelResetImpl    (0x800B92C8): Pure leaf THPS2-default resetter called on EVERY LevelSel open!
//     - Entry_LevelSelUpdatePrompt (0x800B93A0): 4-mode CButtonPrompt updater via LevelSelPromptCfg3 (0x800EDF68)!
// ============================================================================
function assembleLevelSelSpecialCode() {
  const a = new MipsAsm(THPS1_ADDR.LevelSelSpecialBase);
  const MAX_BYTES = THPS1_ADDR.LevelSelSpecialEnd - THPS1_ADDR.LevelSelSpecialBase; // 384 B

  // --- 1. Entry_LevelSelUpDown @ 0x800B92C0 -> forward to Sector 22 Entry_LevelSelUpDown3 ---
  a.padTo(THPS1_ADDR.Entry_LevelSelUpDown);
  a.j(THPS1_ADDR.Entry_LevelSelUpDown3);
  a.nop();

  // --- 2. Entry_LevelSelResetImpl @ 0x800B92C8 (PURE LEAF: touches ONLY $t0..$t5, preserves $a0..$a3, $s0..$s7, $v0..$v1!) ---
  //     Forces Category 0 (THPS2) on EVERY LevelSel open so THPS2 levels ALWAYS appear first!
  a.padTo(THPS1_ADDR.Entry_LevelSelResetImpl);
  a.la(R.t0, THPS1_ADDR.g_LevelSelCatState);
  a.sw(R.zero, 0, R.t0);           // category = 0 (THPS2)
  a.sw(R.zero, 16, R.t0);          // promptState = 0 (force fresh label)
  a.lw(R.t1, 20, R.t0);            // resetCount
  a.lui(R.t5, 0x800E);             // fills lw delay!
  a.addiu(R.t1, R.t1, 1);
  a.sw(R.t1, 20, R.t0);            // resetCount++
  a.lw(R.t2, -32136, R.t5);        // t2 = g_SelectedLevel (0x800D8278)
  a.lw(R.t3, -31844, R.t5);        // t3 = g_GameMode (0x800D839C, 1=Career)
  a.addiu(R.t1, R.zero, 1);        // fills lw t3 delay!
  a.addiu(R.t4, R.zero, 11);       // maxThps2 = 11 (0..10 incl. Custom Park in Free/Single/2P)
  a.bne(R.t3, R.t1, 'lsr_max_ok');
  a.nop();
  a.addiu(R.t4, R.zero, 10);       // Career mode: maxThps2 = 10 (0..9, excludes Custom Park 10!)
  a.label('lsr_max_ok');
  a.sltu(R.t1, R.t2, R.t4);        // is current g_SelectedLevel already a valid THPS2 level?
  a.beq(R.t1, R.zero, 'lsr_restore');
  a.nop();
  a.j('lsr_sync_leg');
  a.sw(R.t2, 4, R.t0);             // remember current THPS2 level in savedThps2Lv!
  a.label('lsr_restore');
  a.lw(R.t2, 4, R.t0);             // load savedThps2Lv
  a.nop();
  a.sltu(R.t1, R.t2, R.t4);        // validate savedThps2Lv < maxThps2
  a.bne(R.t1, R.zero, 'lsr_st');
  a.nop();
  a.move(R.t2, R.zero);            // fallback to 0 (The Hangar)
  a.label('lsr_st');
  a.sw(R.t2, -32136, R.t5);        // g_SelectedLevel = valid THPS2 level!
  a.label('lsr_sync_leg');
  a.la(R.t5, THPS1_ADDR.g_LevelSelState);
  a.sw(R.zero, 16, R.t5);          // legacy SpecialMode = 0
  a.jr(R.ra);
  a.sw(R.zero, 24, R.t5);          // legacy PromptState = 0

  // --- 3. Entry_LevelSelUpdatePrompt @ 0x800B93A0 ---
  //     ($a0 = CButtonPrompt* 196(this), $a1 = modeOverride: 0=auto from category, 1=THPS2, 2=THPS1, 3=ESPECIAIS, 4=CAP SELECT)
  a.padTo(THPS1_ADDR.Entry_LevelSelUpdatePrompt);
  a.beq(R.a0, R.zero, 'lsup_fast');
  a.nop();
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.sw(R.s2, 16, R.sp);
  a.move(R.s0, R.a0);
  a.la(R.s2, THPS1_ADDR.g_LevelSelCatState);
  a.bne(R.a1, R.zero, 'lsup_have_m');
  a.move(R.s1, R.a1);
  a.lw(R.t0, 0, R.s2);             // category: strictly 0=THPS2, 1=THPS1, 2=ESPECIAIS!
  a.nop();
  a.addiu(R.s1, R.t0, 1);          // mode = 1 (THPS2), 2 (THPS1), 3 (ESPECIAIS)!

  a.label('lsup_have_m');
  a.addiu(R.t0, R.s1, -1);
  a.sll(R.t0, R.t0, 3);
  a.la(R.t1, THPS1_ADDR.LevelSelPromptCfg3);
  a.addu(R.t1, R.t1, R.t0);
  a.lhu(R.t2, 0, R.t1);            // x
  a.lhu(R.t3, 2, R.t1);            // y
  a.lw(R.a1, 4, R.t1);             // strPtr
  a.lw(R.t4, 16, R.s2);            // g_LevelSelCatState.promptState
  a.sw(R.t2, 4, R.s0);             // prompt->x
  a.beq(R.t4, R.s1, 'lsup_layout');
  a.sw(R.t3, 8, R.s0);             // delay slot: prompt->y (executes on BOTH paths!)
  a.sw(R.s1, 16, R.s2);
  a.jal(0x800887E4);               // CButtonPrompt::SetText(s0, a1)
  a.move(R.a0, R.s0);

  a.label('lsup_layout');
  a.move(R.a0, R.s0);
  a.lw(R.s2, 16, R.sp);
  a.lw(R.s1, 20, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.ra, 28, R.sp);
  a.j(0x80088124);                 // tail-call CButtonPrompt::UpdateLayout(a0)!
  a.addiu(R.sp, R.sp, 32);

  a.label('lsup_fast');
  a.jr(R.ra);
  a.nop();

  const used = a.pc() - THPS1_ADDR.LevelSelSpecialBase;
  if (used > MAX_BYTES) throw new Error(`LEVELSEL_SPECIAL exceeds ${MAX_BYTES} B (${used} B)!`);
  console.log(`  [ASM] LS_SPECIAL  : 0x${THPS1_ADDR.LevelSelSpecialBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${MAX_BYTES} B, livre: ${MAX_BYTES - used} B)`);
  a.padTo(THPS1_ADDR.LevelSelSpecialBase + MAX_BYTES);
  return a.emit();
}

// ============================================================================
// 2F. Assemble Boot-Resident Turbo Menu Engine v2 @ 0x800ECA20..0x800ED7FF (3,552 B contiguous right after CASHART!)
//       - 0x800ECA20..0x800ED3FF (2,528 B): FAST_MENU (VRAM accelerator, CarSel/PlaySel async preloader, ls_x.pre RAM builder, shared helpers)
//       - 0x800ED400..0x800ED7B7 (  952 B): ASYNC_VOICE (injected via optional asyncVoiceBuf parameter)
//       - 0x800ED7B8..0x800ED7FF (   72 B): Fixed FastMenuState (44 B) + "ls_x.pre" (12 B) + "carsel.pre" (12 B)
// ============================================================================
function assembleFastMenuCode(asyncVoiceBuf = null) {
  const a = new MipsAsm(THPS1_ADDR.FastMenuBase);
  const FMS_OFF = -10312; // 0x800F0000 - 10312 = 0x800ED7B8 (THPS1_ADDR.FastMenuState)

  // Fixed Entry Jump Table @ 0x800ECA20 (19 entries x 8 B = 152 B)
  a.j('FastVramCoalesce');      a.nop(); // 0x800ECA20
  a.j('VramCoalesceGuard');     a.nop(); // 0x800ECA28
  a.j('PlaySelExitStart');      a.nop(); // 0x800ECA30
  a.j('VramFullResetWrap');     a.nop(); // 0x800ECA38
  a.j('HookRunCarSel');         a.nop(); // 0x800ECA40
  a.j('HookLevelSelPre');       a.nop(); // 0x800ECA48
  a.j('HookLevelSelUnload');    a.nop(); // 0x800ECA50
  a.j('LevelSelInitDone');      a.nop(); // 0x800ECA58
  a.j('MenuPreloadTick');       a.nop(); // 0x800ECA60
  a.j('MenuPreloadAbortCd');    a.nop(); // 0x800ECA68
  a.j('MenuPreloadAbortAll');   a.nop(); // 0x800ECA70
  a.j('MenuPreloadFinish');     a.nop(); // 0x800ECA78
  a.j('PlaySelSubmenuEnter');   a.nop(); // 0x800ECA80
  a.j('PlaySelSubmenuCancel');  a.nop(); // 0x800ECA88
  a.j('BuildLsExtraPre');       a.nop(); // 0x800ECA90
  a.j('FreeLsExtraPre');        a.nop(); // 0x800ECA98
  a.j('MenuPreloadBusy');       a.nop(); // 0x800ECAA0
  a.j('Fast_Heap1LargestFree'); a.nop(); // 0x800ECAA8
  a.j('Fast_CdKick');           a.nop(); // 0x800ECAB0

  // ---- Shared Helper A: Fast_Heap1LargestFree() -> $v0 = largest contiguous free block in Heap[1] ----
  a.label('Fast_Heap1LargestFree');
  a.lw(R.t0, 19112, R.gp);
  a.move(R.v0, R.zero);
  a.label('fhlf_lp');
  a.beq(R.t0, R.zero, 'fhlf_r');
  a.nop();
  a.lw(R.t1, 0, R.t0);
  a.lw(R.t0, 4, R.t0);
  a.srl(R.t1, R.t1, 4);
  a.sltu(R.t2, R.v0, R.t1);
  a.beq(R.t2, R.zero, 'fhlf_lp');
  a.nop();
  a.j('fhlf_lp');
  a.move(R.v0, R.t1);
  a.label('fhlf_r');
  a.jr(R.ra);
  a.nop();

  // ---- Shared Helper B: Fast_CdKick($a0=absLba, $a1=nSec, $a2=buf) ----
  a.label('Fast_CdKick');
  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s2, 24, R.sp);
  a.move(R.s0, R.a0);
  a.move(R.s1, R.a1);
  a.move(R.s2, R.a2);
  a.jal(THPS1_ADDR.Entry_CrashMusOnCdBusy); // Suspend active Quad-XA (state 2 -> 3) across MenuPreload & AsyncVoice!
  a.nop();
  a.lw(R.t0, 14704, R.gp);
  a.lw(R.t1, 14712, R.gp);
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t0, R.zero, 'fck_cd');
  a.nop();
  a.bne(R.t1, R.zero, 'fck_cd');
  a.lui(R.t3, 0x800F);             // 0x800EB2E0 = 0x800F0000 - 19744 (1-insn!)
  a.sw(R.t2, -19724, R.t3);        // g_BurstXaSaved (0x800EB2F4 = 0x800F0000 - 19724)!
  a.jal(0x80038D60);
  a.addiu(R.a0, R.zero, 1);
  a.label('fck_cd');
  a.move(R.a0, R.s0);
  a.jal(0x800A1698);               // CdIntToPos(absLba, sp+16)
  a.addiu(R.a1, R.sp, 16);
  a.addiu(R.a0, R.zero, 2);        // CdlSetloc
  a.addiu(R.a1, R.sp, 16);
  a.jal(0x800A08C4);               // CdControl
  a.move(R.a2, R.zero);
  a.move(R.a0, R.s1);
  a.move(R.a1, R.s2);
  a.jal(0x800A5B30);               // CdRead(nSec, buf, 0x80)
  a.addiu(R.a2, R.zero, 0x80);
  a.lw(R.s2, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.ra, 36, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  // ---- Internal Helper C & D: Preload_CancelActive / Preload_CommitBuf ($s0 = &FastMenuState) ----
  a.label('Preload_CancelActive');
  a.addiu(R.sp, R.sp, -16);
  a.sw(R.ra, 12, R.sp);
  a.jal(0x800E2830);               // Entry_VoiceCdCancel
  a.sw(R.zero, 8, R.s0);
  a.lw(R.a0, 20, R.s0);
  a.sw(R.zero, 20, R.s0);
  a.beq(R.a0, R.zero, 'pca_r');
  a.nop();
  a.jal(0x800551A8);
  a.nop();
  a.label('pca_r');
  a.lw(R.ra, 12, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 16);

  a.label('Preload_CommitBuf');
  a.lui(R.t0, 0x800F);             // g_TurboState = 0x800EB2E0 = 0x800F0000 - 19744!
  a.lw(R.t1, 20, R.s0);
  a.lw(R.t2, 24, R.s0);
  a.lw(R.t3, 28, R.s0);
  a.sw(R.zero, 20, R.s0);
  a.sw(R.t1, -19736, R.t0);        // +8 g_BurstBuf
  a.sw(R.t2, -19732, R.t0);        // +12 g_BurstStartSec
  a.addu(R.t3, R.t2, R.t3);
  a.jr(R.ra);
  a.sw(R.t3, -19728, R.t0);        // +16 g_BurstEndSec

  // ---- 1..4. VRAM Accelerator: FastVramCoalesce / VramCoalesceGuard / PlaySelExitStart / VramFullResetWrap ----
  a.label('FastVramCoalesce');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s1, 16, R.sp);
  a.sw(R.s0, 12, R.sp);
  a.label('fvc_out');
  a.lw(R.s0, 18768, R.gp);
  a.move(R.s1, R.zero);
  a.beq(R.s0, R.zero, 'fvc_dn');
  a.nop();
  a.label('fvc_in');
  a.jal(0x800514DC);               // VRAM_Coalesce(s0)
  a.move(R.a0, R.s0);
  a.lw(R.s0, 8, R.s0);
  a.or(R.s1, R.s1, R.v0);
  a.bne(R.s0, R.zero, 'fvc_in');
  a.nop();
  a.bne(R.s1, R.zero, 'fvc_out');
  a.nop();
  a.label('fvc_dn');
  a.lw(R.s0, 12, R.sp);
  a.lw(R.s1, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  a.label('VramCoalesceGuard');
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF, R.t0);       // g_SkipVramCoalesce
  a.nop();
  a.bne(R.t1, R.zero, 'flep_r');   // shared `jr ra; nop`!
  a.nop();
  a.j(0x800514DC);
  a.nop();

  a.label('PlaySelExitStart');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.a0, 16, R.sp);
  a.lui(R.t0, 0x800F);
  a.addiu(R.t1, R.zero, 1);
  a.jal(0x800E2828);               // Entry_AsyncVoiceAbort
  a.sw(R.t1, FMS_OFF, R.t0);       // g_SkipVramCoalesce = 1
  a.lw(R.a0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.j(0x80074BF0);
  a.addiu(R.sp, R.sp, 24);

  a.label('VramFullResetWrap');
  a.lui(R.t0, 0x800F);
  a.j(0x80051B70);
  a.sw(R.zero, FMS_OFF, R.t0);     // g_SkipVramCoalesce = 0

  // ---- 5. HookRunCarSel (SLUS 0x80082B18) ----
  a.label('HookRunCarSel');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.move(R.s0, R.a3);
  a.lui(R.t0, 0x800F);
  a.lui(R.t1, 0x800D);
  a.lw(R.t1, 28872, R.t1);
  a.addiu(R.t2, R.zero, 1);
  a.addiu(R.t1, R.t1, 6);
  a.sw(R.t2, FMS_OFF + 8, R.t0);   // state = 1
  a.sw(R.t2, FMS_OFF + 12, R.t0);  // kind = 1 (CarSel)
  a.sw(R.t1, FMS_OFF + 16, R.t0);  // readyFrame
  a.addiu(R.t2, R.zero, 2400);
  a.sw(R.t2, FMS_OFF + 24, R.t0);  // startSec = 2400
  a.addiu(R.t2, R.zero, 137);
  a.jal(0x80023418);               // Overlay_Run("carsel", 0, 0, &exitCode)
  a.sw(R.t2, FMS_OFF + 28, R.t0);  // nSec = 137
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, 0, R.s0);             // exitCode
  a.addiu(R.t2, R.zero, -1);
  a.sw(R.zero, FMS_OFF, R.t0);
  a.beq(R.t1, R.t2, 'hrc_ab');
  a.nop();
  a.jal('MenuPreloadFinish');
  a.nop();
  a.j('mpac_r');
  a.nop();
  a.label('hrc_ab');
  a.jal('MenuPreloadAbortAll');
  a.nop();
  a.j('mpac_r');
  a.nop();

  // ---- 6..9. RAM ls_x.pre disabled under 30-level layout (gives +27 KB Heap[1] peak headroom in CLevelSelect::ctor!) ----
  a.label('BuildLsExtraPre');
  a.j(0x8005A968);                 // tail-call PreMgr_Unload(g_PreMgr, "player.pre") directly (+27 KB Heap[1] free!)
  a.nop();

  a.label('FreeLsExtraPre');
  a.lui(R.t0, 0x800F);
  a.lw(R.a0, FMS_OFF + 4, R.t0);
  a.nop();
  a.beq(R.a0, R.zero, 'flep_r');
  a.sw(R.zero, FMS_OFF + 4, R.t0);
  a.j(0x800551A8);
  a.nop();
  a.label('flep_r');
  a.jr(R.ra);
  a.nop();

  // Helper: PreMgr_MountBuf($s0=g_PreMgr, $a0=bufPtr, $a1=nameStr) — zero-copy mount into first free PreMgr slot!
  a.label('PreMgr_MountBuf');
  a.move(R.t2, R.zero);
  a.addiu(R.t3, R.s0, 4);
  a.label('pmm_lp');
  a.lw(R.t4, 0, R.t3);
  a.addiu(R.t3, R.t3, 4);          // fills lw delay!
  a.beq(R.t4, R.zero, 'pmm_put');
  a.addiu(R.t2, R.t2, 1);
  a.sltiu(R.t4, R.t2, 16);
  a.bne(R.t4, R.zero, 'pmm_lp');
  a.nop();
  a.jr(R.ra);
  a.nop();
  a.label('pmm_put');
  a.sw(R.a0, -4, R.t3);            // g_PreMgr->ptrs[slot] = bufPtr
  a.addiu(R.t2, R.t2, -1);         // undo post-inc
  a.sll(R.t2, R.t2, 4);
  a.addu(R.t2, R.s0, R.t2);
  a.addiu(R.t2, R.t2, 68);         // &g_PreMgr->names[slot][0]
  a.label('pmm_cp');
  a.lbu(R.t4, 0, R.a1);
  a.addiu(R.a1, R.a1, 1);
  a.sb(R.t4, 0, R.t2);
  a.bne(R.t4, R.zero, 'pmm_cp');
  a.addiu(R.t2, R.t2, 1);
  a.jr(R.ra);
  a.nop();

  a.label('HookLevelSelPre');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.jal(THPS1_ADDR.Entry_LevelSelResetThps2); // Pure leaf: ALWAYS resets LevelSel to Category 0 (THPS2) on entry!
  a.move(R.s0, R.a0);                         // delay slot: preserves $a0/$a1/$a2!
  // ZERO-COPY FAST PATH: if g_BurstBuf holds levelsel.pre (startSec == 1568), transfer DIRECTLY into PreMgr slot 0!
  a.lui(R.t0, 0x800F);             // g_TurboState = 0x800EB2E0 = 0x800F0000 - 19744!
  a.lw(R.t1, -19736, R.t0);        // g_BurstBuf
  a.lw(R.t2, -19732, R.t0);        // g_BurstStartSec (fills lw t1 load delay!)
  a.beq(R.t1, R.zero, 'hlsp_fb');
  a.addiu(R.t4, R.zero, 1568);     // delay slot (fills lw t2 load delay!)
  a.bne(R.t2, R.t4, 'hlsp_fb');
  a.nop();
  a.sw(R.zero, -19736, R.t0);
  a.sw(R.zero, -19732, R.t0);
  a.sw(R.zero, -19728, R.t0);
  a.jal('PreMgr_MountBuf');
  a.move(R.a0, R.t1);
  a.j('hlsp_lsx');
  a.nop();
  a.label('hlsp_fb');
  a.jal(0x8005A87C);
  a.nop();
  a.jal(THPS1_ADDR.Entry_BurstFree);
  a.nop();
  a.label('hlsp_lsx');
  a.lui(R.t0, 0x800F);
  a.lw(R.a0, FMS_OFF + 4, R.t0);
  a.nop();
  a.beq(R.a0, R.zero, 'mpac_r');
  a.sw(R.zero, FMS_OFF + 4, R.t0);
  a.jal('PreMgr_MountBuf');
  a.addiu(R.a1, R.t0, FMS_OFF + 44);
  a.j('mpac_r');
  a.nop();

  a.label('HookLevelSelUnload');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.sw(R.s1, 12, R.sp);
  a.move(R.s0, R.a0);
  a.lw(R.a0, 80, R.sp);            // caller's outSelectedLevel (56 + 24): -1 on TRIANGLE (frontend), >=0 on X (launch level!)
  a.move(R.s1, R.a1);              // fills lw a0 load delay!
  a.addiu(R.a0, R.a0, 1);          // -1 -> 0, >=0 -> >=1
  a.jal(THPS1_ADDR.Entry_CrashMusLeaveSpecial); // Stop CRASHMUS.XA; restore THPS2 menu music ONLY when returning to frontend ($a0=1)!
  a.sltiu(R.a0, R.a0, 1);          // delay slot: $a0 = (outSelectedLevel == -1)
  a.move(R.a0, R.s0);
  a.lui(R.a1, 0x800F);
  a.jal(0x8005A968);               // PreMgr_Unload(g_PreMgr, "ls_x.pre")
  a.addiu(R.a1, R.a1, FMS_OFF + 44);
  a.move(R.a0, R.s0);
  a.jal(0x8005A968);               // PreMgr_Unload(g_PreMgr, "levelsel.pre")
  a.move(R.a1, R.s1);
  // Launching a level (outSelectedLevel >= 0): reset VRAM free-list (0x80051B70) so ZERO 16B VRAM_FreeNode islands
  // from CLevelMap remain stranded mid-Heap[1] when returning Level -> LevelSel -> Level (guarantees ~880KB contiguous for 605KB sk2anim!)
  a.lw(R.t0, 80, R.sp);
  a.nop();
  a.bltz(R.t0, 'hlsu_ret');
  a.nop();
  a.jal(0x80051B70);               // VRAM_FullReset()
  a.nop();
  a.label('hlsu_ret');
  a.lw(R.s1, 12, R.sp);
  a.lw(R.s0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  a.label('LevelSelInitDone');
  a.j(THPS1_ADDR.SpecialHooksBase + 0x30); // Forward -> LevelSelInitDoneImpl (frees 27 KB ls_x.pre THEN loads initial LevelSel BMPs!)
  a.nop();

  // ---- 10..11. PlaySelSubmenuEnter / Cancel & MenuPreloadBusy ----
  a.label('PlaySelSubmenuEnter');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.jal(0x800E2828);               // Entry_AsyncVoiceAbort
  a.move(R.s0, R.a0);
  a.lui(R.t0, 0x800F);
  a.sw(R.zero, FMS_OFF + 32, R.t0);
  a.beq(R.s0, R.zero, 'psse_a');
  a.nop();
  a.lw(R.t1, 1192, R.s0);          // CSkaterPreview*
  a.nop();
  a.beq(R.t1, R.zero, 'psse_a');
  a.addiu(R.t1, R.t1, 5216);       // CSkaterCache*
  a.sw(R.t1, FMS_OFF + 32, R.t0);
  a.label('psse_a');
  a.lui(R.t1, 0x800D);
  a.lw(R.t1, 28872, R.t1);
  a.addiu(R.t2, R.zero, 1);
  a.addiu(R.t1, R.t1, 2);
  a.sw(R.t2, FMS_OFF + 8, R.t0);   // state = 1
  a.addiu(R.t2, R.zero, 2);
  a.sw(R.t2, FMS_OFF + 12, R.t0);  // kind = 2
  a.sw(R.t1, FMS_OFF + 16, R.t0);
  a.addiu(R.t2, R.zero, 1568);
  a.sw(R.t2, FMS_OFF + 24, R.t0);  // startSec = 1568
  a.addiu(R.t2, R.zero, 138);
  a.j('mpac_r');
  a.sw(R.t2, FMS_OFF + 28, R.t0);  // nSec = 138

  a.label('PlaySelSubmenuCancel');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.a0, 16, R.sp);
  a.sw(R.a1, 12, R.sp);
  a.sw(R.a2, 8, R.sp);
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF + 36, R.t0);
  a.lw(R.t2, FMS_OFF + 40, R.t0);
  a.sw(R.zero, FMS_OFF + 36, R.t0);
  a.beq(R.t1, R.zero, 'pssc_ab');
  a.addiu(R.t3, R.t1, 1696);
  a.addiu(R.t4, R.zero, 21);
  a.label('pssc_lp');
  a.andi(R.t5, R.t2, 1);
  a.bne(R.t5, R.zero, 'pssc_nx');
  a.srl(R.t2, R.t2, 1);
  a.sw(R.zero, 0, R.t3);
  a.label('pssc_nx');
  a.addiu(R.t4, R.t4, -1);
  a.bne(R.t4, R.zero, 'pssc_lp');
  a.addiu(R.t3, R.t3, 4);
  a.label('pssc_ab');
  a.jal('MenuPreloadAbortAll');
  a.nop();
  a.lw(R.a2, 8, R.sp);
  a.lw(R.a1, 12, R.sp);
  a.lw(R.a0, 16, R.sp);
  a.lw(R.ra, 20, R.sp);
  a.j(0x800526B4);                 // tail-call SFX_Play
  a.addiu(R.sp, R.sp, 24);

  a.label('MenuPreloadBusy');
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF + 8, R.t0);
  a.nop();
  a.xori(R.t1, R.t1, 2);
  a.jr(R.ra);
  a.sltiu(R.v0, R.t1, 1);

  // ---- 12..14. MenuPreloadAbortCd / MenuPreloadAbortAll / MenuPreloadFinish ----
  a.label('MenuPreloadAbortCd');
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF + 8, R.t0);
  a.lui(R.t3, 0x800E);
  a.lw(R.t2, 0x33E0, R.t3);
  a.addiu(R.t4, R.zero, 2);
  a.beq(R.t1, R.t4, 'mpac_sl');
  a.nop();
  a.bne(R.t2, R.t4, 'flep_r');     // shared `jr ra; nop`!
  a.nop();
  a.label('mpac_sl');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.addiu(R.s0, R.t0, FMS_OFF);
  a.bne(R.t1, R.t4, 'mpac_v');
  a.nop();
  a.jal('Preload_CancelActive');
  a.nop();
  a.label('mpac_v');
  a.lui(R.t3, 0x800E);
  a.lw(R.t2, 0x33E0, R.t3);
  a.addiu(R.t4, R.zero, 2);
  a.bne(R.t2, R.t4, 'mpac_r');
  a.nop();
  a.jal(0x800E2828);
  a.nop();
  a.label('mpac_r');
  a.lw(R.ra, 20, R.sp);
  a.lw(R.s0, 16, R.sp);            // fills lw ra load delay!
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);

  a.label('MenuPreloadAbortAll');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.lui(R.s0, 0x800F);
  a.addiu(R.s0, R.s0, FMS_OFF);
  a.lw(R.t1, 8, R.s0);
  a.sw(R.zero, -4, R.s0);          // release g_HoldXaUntilFrame
  a.sw(R.zero, 32, R.s0);
  a.sw(R.zero, 36, R.s0);
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.t1, R.t2, 'mpaa_rd');
  a.sw(R.zero, 8, R.s0);
  a.addiu(R.t2, R.zero, 3);
  a.bne(R.t1, R.t2, 'mpac_r');
  a.nop();
  a.jal(THPS1_ADDR.Entry_BurstFree);
  a.nop();
  a.j('mpac_r');
  a.nop();
  a.label('mpaa_rd');
  a.jal('Preload_CancelActive');
  a.nop();
  a.j('mpac_r');
  a.nop();

  a.label('MenuPreloadFinish');
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF + 8, R.t0);
  a.lui(R.t3, 0x800D);
  a.lw(R.t3, 28872, R.t3);         // g_FrameCounter
  a.sw(R.zero, FMS_OFF + 32, R.t0);
  a.sw(R.zero, FMS_OFF + 36, R.t0);
  a.addiu(R.t3, R.t3, 90);         // Hold XA paused up to 90f (1.5s max failsafe) -> ZERO COMPILED.XA seek mid-transition!
  a.sw(R.t3, FMS_OFF - 4, R.t0);
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.t1, R.t2, 'mpf_dr');
  a.sw(R.zero, FMS_OFF + 8, R.t0);
  a.jr(R.ra);
  a.nop();
  a.label('mpf_dr');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.addiu(R.s0, R.t0, FMS_OFF);
  a.move(R.a0, R.zero);
  a.jal(0x800A5CCC);
  a.move(R.a1, R.zero);
  a.jal('Preload_CommitBuf');
  a.nop();
  a.j('mpac_r');
  a.sw(R.zero, 8, R.s0);

  // ---- 15. MenuPreloadTick (60 Hz non-blocking preloader, returns v0 = (state == 2 || XA transition hold active)) ----
  a.label('MenuPreloadTick');
  a.lui(R.t0, 0x800F);
  a.lw(R.t1, FMS_OFF + 8, R.t0);
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t1, R.t2, 'mpt_arm');
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.t1, R.t2, 'mpt_pol');
  a.lw(R.t3, FMS_OFF - 4, R.t0);   // delay slot: g_HoldXaUntilFrame
  a.lui(R.t4, 0x800D);             // fills lw delay!
  a.beq(R.t3, R.zero, 'mpt_no');
  a.lw(R.t4, 28872, R.t4);         // g_FrameCounter
  a.nop();
  a.subu(R.t4, R.t4, R.t3);
  a.bltz(R.t4, 'mpt_hold');        // Keep XA paused across CarSel->PlaySel & PlaySel->LevelSel load!
  a.nop();
  a.sw(R.zero, FMS_OFF - 4, R.t0); // Failsafe expired -> release XA!
  a.jr(R.ra);
  a.move(R.v0, R.zero);
  a.label('mpt_hold');
  a.jr(R.ra);
  a.addiu(R.v0, R.zero, 1);

  a.label('mpt_pol');
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.s0, 16, R.sp);
  a.addiu(R.s0, R.t0, FMS_OFF);
  a.addiu(R.a0, R.zero, 1);
  a.jal(0x800A5CCC);
  a.move(R.a1, R.zero);
  a.bgtz(R.v0, 'mpt_pb');
  a.nop();
  a.jal('Preload_CommitBuf');
  a.nop();
  a.addiu(R.t1, R.zero, 3);
  a.sw(R.t1, 8, R.s0);
  a.j('mpac_r');
  a.move(R.v0, R.zero);
  a.label('mpt_pb');
  a.j('mpac_r');
  a.addiu(R.v0, R.zero, 1);

  a.label('mpt_arm');
  a.lw(R.t2, 18928, R.gp);
  a.lw(R.t3, 18936, R.gp);
  a.lui(R.t4, 0x800E);
  a.or(R.t2, R.t2, R.t3);
  a.lw(R.t3, 0x33E0, R.t4);
  a.lui(R.t4, 0x800D);
  a.or(R.t2, R.t2, R.t3);
  a.lw(R.t3, 29184, R.t4);
  a.lw(R.t5, 29924, R.t4);
  a.or(R.t2, R.t2, R.t3);
  a.bne(R.t2, R.zero, 'mpt_no');
  a.nop();
  a.beq(R.t5, R.zero, 'mpt_cf');
  a.nop();
  a.lw(R.t2, 2572, R.t5);
  a.nop();
  a.bne(R.t2, R.zero, 'mpt_no');
  a.label('mpt_cf');
  a.lw(R.t2, 28872, R.t4);
  a.lw(R.t3, FMS_OFF + 16, R.t0);
  a.nop();
  a.subu(R.t2, R.t2, R.t3);
  a.bltz(R.t2, 'mpt_no');
  a.nop();

  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.sw(R.s2, 24, R.sp);
  a.sw(R.s3, 20, R.sp);
  a.sw(R.s4, 16, R.sp);
  a.addiu(R.s0, R.t0, FMS_OFF);
  a.lw(R.t1, 12, R.s0);
  a.addiu(R.t2, R.zero, 1);
  a.bne(R.t1, R.t2, 'mpt_k2');
  a.nop();

  // Kind 1 (CarSel): wait until carsel.pre unloaded!
  a.lui(R.a0, 0x800D);
  a.lw(R.a0, 29968, R.a0);
  a.addiu(R.a1, R.s0, 56);         // "carsel.pre"
  a.jal(0x8005AB8C);
  a.nop();
  a.bne(R.v0, R.zero, 'mpt_rt');
  a.nop();
  a.j('mpt_al');
  a.nop();

  // Kind 2 (PlaySel Submenu): free off-screen neighbor psxBuf[i] & pause QueueNext via isLoaded[0..20]=1!
  a.label('mpt_k2');
  a.lui(R.t1, 0x800E);
  a.lw(R.t1, 0x27DC, R.t1);
  a.lw(R.s2, 32, R.s0);
  a.andi(R.t1, R.t1, 1);
  a.beq(R.t1, R.zero, 'mpt_gu');
  a.nop();
  a.beq(R.s2, R.zero, 'mpt_al');
  a.sw(R.zero, 32, R.s0);
  a.la(R.a0, 0x800C2958);
  a.jal(0x8008A3A8);
  a.nop();
  a.move(R.s4, R.v0);
  a.sw(R.s2, 36, R.s0);
  a.sw(R.zero, 40, R.s0);
  a.move(R.s3, R.zero);
  a.label('mpt_ev');
  a.sll(R.t1, R.s3, 2);
  a.addu(R.s1, R.s2, R.t1);
  a.lw(R.t2, 1696, R.s1);
  a.addiu(R.t3, R.zero, 1);
  a.sw(R.t3, 1696, R.s1);
  a.beq(R.s3, R.s4, 'mpt_ek');
  a.lw(R.a0, 0, R.s1);             // delay slot (safe on both branches!)
  a.nop();
  a.beq(R.a0, R.zero, 'mpt_ek');
  a.nop();
  a.jal(0x800551A8);
  a.sw(R.zero, 0, R.s1);           // delay slot!
  a.j('mpt_en');
  a.nop();
  a.label('mpt_ek');
  a.beq(R.t2, R.zero, 'mpt_en');
  a.addiu(R.t3, R.zero, 1);
  a.sllv(R.t3, R.t3, R.s3);
  a.lw(R.t4, 40, R.s0);
  a.nop();
  a.or(R.t4, R.t4, R.t3);
  a.sw(R.t4, 40, R.s0);
  a.label('mpt_en');
  a.addiu(R.s3, R.s3, 1);
  a.sltiu(R.t0, R.s3, 21);
  a.bne(R.t0, R.zero, 'mpt_ev');
  a.nop();

  a.label('mpt_al');
  a.jal(THPS1_ADDR.Entry_BurstFree);
  a.nop();
  a.jal('Fast_Heap1LargestFree');
  a.nop();
  a.lw(R.s1, 28, R.s0);            // nSec
  a.ori(R.t1, R.zero, 4096);       // +4 KB safety margin (588 KB total free across other blocks -> 100% OOM-proof!)
  a.sll(R.s2, R.s1, 11);           // allocBytes
  a.addu(R.t1, R.s2, R.t1);
  a.sltu(R.t2, R.v0, R.t1);
  a.bne(R.t2, R.zero, 'mpt_gu');
  a.move(R.a0, R.s2);
  a.addiu(R.a1, R.zero, 1);
  a.addiu(R.a2, R.zero, 1);
  a.jal(0x8005515C);
  a.move(R.a3, R.zero);
  a.beq(R.v0, R.zero, 'mpt_gu');
  a.move(R.s3, R.v0);
  a.lw(R.t0, 24440, R.gp);
  a.lw(R.t1, 24, R.s0);
  a.move(R.a1, R.s1);
  a.addu(R.a0, R.t0, R.t1);
  a.jal('Fast_CdKick');
  a.move(R.a2, R.s3);
  a.sw(R.s3, 20, R.s0);
  a.addiu(R.t1, R.zero, 2);
  a.j('mpt_rt');
  a.sw(R.t1, 8, R.s0);

  a.label('mpt_gu');
  a.sw(R.zero, 8, R.s0);
  a.label('mpt_rt');
  a.lw(R.t1, 8, R.s0);
  a.lw(R.s4, 16, R.sp);
  a.lw(R.s3, 20, R.sp);
  a.lw(R.s2, 24, R.sp);
  a.lw(R.s1, 28, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.ra, 36, R.sp);
  a.xori(R.t1, R.t1, 2);
  a.sltiu(R.v0, R.t1, 1);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  a.label('mpt_no');
  a.jr(R.ra);
  a.move(R.v0, R.zero);

  const codeUsed = a.pc() - THPS1_ADDR.FastMenuBase;
  const codeMax = THPS1_ADDR.FastMenuCodeEnd - THPS1_ADDR.FastMenuBase; // 2,528 B
  if (codeUsed > codeMax) throw new Error(`FAST_MENU code exceeds ${codeMax} B (${codeUsed} B)!`);
  console.log(`  [ASM] FAST_MENU   : 0x${THPS1_ADDR.FastMenuBase.toString(16)}..0x${a.pc().toString(16)} (${codeUsed} B / ${codeMax} B, livre: ${codeMax - codeUsed} B)`);

  // Embed AsyncVoice_Tick @ 0x800ED400..0x800ED7B7 (952 B) + Fixed State & Strings @ 0x800ED7B8..0x800ED7FF (72 B)
  a.padTo(THPS1_ADDR.AsyncVoiceTickBase);
  if (asyncVoiceBuf) {
    const maxAv = THPS1_ADDR.AsyncVoiceTickEnd - THPS1_ADDR.AsyncVoiceTickBase;
    if (asyncVoiceBuf.length > maxAv) throw new Error(`asyncVoiceBuf (${asyncVoiceBuf.length} B) exceeds ${maxAv} B!`);
    a.bytes(asyncVoiceBuf);
  }
  a.padTo(THPS1_ADDR.FastMenuState);
  for (let i = 0; i < 11; i++) a.word(0);             // +0..+40 (44 B @ 0x800ED7B8)
  a.bytes(Buffer.from('ls_x.pre\0\0\0\0', 'ascii'));  // 0x800ED7E4
  a.bytes(Buffer.from('carsel.pre\0\0', 'ascii'));    // 0x800ED7F0
  a.padTo(THPS1_ADDR.FastMenuBase + THPS1_ADDR.FastMenuTotalBytes);
  return a.emit();
}

// ============================================================================
// 2G. Native PS1 GTE Forward Kinematics Engine (CRASH_FK @ 0x800EB500..0x800EB7FF)
//     Retargets THPS2's tall human sk2anim/anims_fe poses onto Crash B.'s exact
//     uniform 1:1:1 Cr10V[0] proportions (ZERO Slenderman vertical stretching,
//     ZERO Heap cost — 456 B pose scratch buffer lives inside crash.psx RGBs+1156!)
//     100% LEAF (preserves $a3, $t0, $t9, $s0..$s7, $fp, $sp, $gp; 7-cycle fast
//     exit for all non-Crash models!).
// ============================================================================
function assembleCrashRetargetPoseCode() {
  const a = new MipsAsm(THPS1_ADDR.CrashFkBase);

  // Entry #1 @ 0x800EB500 (hooked from AnimRender #1 @ SLUS 0x80092DFC: jal + move a0, s0)
  a.padTo(THPS1_ADDR.Entry_CrashRetargetPose1);
  a.move(R.t9, R.ra);
  a.lw(R.t8, 328, R.s3);           // 0 if internal Tag 0x2a (already Crash rest pose!)
  a.lbu(R.v1, 27, R.s3);           // model->psxSlot
  a.jal('Crash_RetargetPose');
  a.lw(R.a3, 60, R.s3);            // delay slot: displaced `lw a3, 60(s3)`!
  a.move(R.s0, R.v0);
  a.jr(R.t9);
  a.sw(R.v0, 160, R.sp);

  // Entry #2 @ 0x800EB520 (hooked from AnimRender #2 @ SLUS 0x800935A4: jal + move a0, s1)
  a.padTo(THPS1_ADDR.Entry_CrashRetargetPose2);
  a.move(R.t9, R.ra);
  a.lw(R.t8, 328, R.s2);           // 0 if internal Tag 0x2a
  a.lbu(R.v1, 27, R.s2);           // model->psxSlot
  a.jal('Crash_RetargetPose');
  a.lw(R.t0, 60, R.s2);            // delay slot: displaced `lw t0, 60(s2)`!
  a.move(R.s1, R.v0);
  a.jr(R.t9);
  a.sw(R.v0, 164, R.sp);

  // Shared 100% Leaf GTE FK Retargeter: (a0=poseIn, v1=psxSlot, t8=hasExtAnim) -> v0=poseOut
  a.label('Crash_RetargetPose');
  a.move(R.v0, R.a0);              // default: untouched poseIn!
  a.beq(R.t8, R.zero, 'cr_ret');
  a.sll(R.v1, R.v1, 6);            // delay slot: psxSlot * 64
  a.la(R.t1, 0x800BF434);          // g_PsxSlots base
  a.addu(R.t1, R.t1, R.v1);
  a.lw(R.t1, 36, R.t1);            // t1 = g_PsxSlots[slot].rgbPtr
  a.nop();                         // R3000A load delay for t1
  a.beq(R.t1, R.zero, 'cr_ret');
  a.nop();
  a.lw(R.t2, 1024, R.t1);          // magic at rgbPtr + 1024
  a.li(R.t3, 0x43525348);          // "CRSH" (2 ops fill load delay for t2!)
  a.bne(R.t2, R.t3, 'cr_ret');
  a.nop();

  // Copy all 19 bones (456 B) from poseIn (a0) -> per-model scratch buffer out (a1 = rgbPtr + 1156)
  a.addiu(R.a1, R.t1, 1156);
  a.move(R.t2, R.a1);
  a.move(R.t3, R.a0);
  a.addiu(R.t4, R.a1, 456);
  a.label('cr_cp');
  a.lw(R.t5, 0, R.t3);
  a.addiu(R.t3, R.t3, 4);          // fills load delay for t5!
  a.sw(R.t5, 0, R.t2);
  a.addiu(R.t2, R.t2, 4);
  a.bne(R.t2, R.t4, 'cr_cp');
  a.nop();

  // Root bone 0 (pelvis) starts at local (0, 0, 0) before foot-anchored shift
  a.sh(R.zero, 18, R.a1);
  a.sh(R.zero, 20, R.a1);
  a.sh(R.zero, 22, R.a1);

  // Topological FK loop over 15 records at rgbPtr + 1036..1155:
  //   { i16 dx(+0), i16 dy(+2), i16 dz(+4), u8 childAnim(+6), u8 parentAnim(+7) }
  a.addiu(R.t2, R.t1, 1036);
  a.addiu(R.t3, R.t1, 1156);
  a.label('cr_fk');
  a.lbu(R.t4, 7, R.t2);            // parentAnimIdx
  a.lbu(R.t5, 6, R.t2);            // childAnimIdx
  a.lw(R.t6, 0, R.t2);             // [dx, dy] packed for GTE VXY0!
  a.lh(R.t7, 4, R.t2);             // dz for GTE VZ0!
  // t4 = &out[parent]
  a.sll(R.v1, R.t4, 1);
  a.addu(R.v1, R.v1, R.t4);
  a.sll(R.v1, R.v1, 3);
  a.addu(R.t4, R.a1, R.v1);
  // t5 = &out[child]
  a.sll(R.v1, R.t5, 1);
  a.addu(R.v1, R.v1, R.t5);
  a.sll(R.v1, R.v1, 3);
  a.addu(R.t5, R.a1, R.v1);
  // Load V0 = (dx, dy, dz) and RT = out[parent].rot (0..17)
  a.mtc2(R.t6, 0);                 // VXY0
  a.mtc2(R.t7, 1);                 // VZ0
  a.lw(R.t6, 0, R.t4);
  a.lw(R.t7, 4, R.t4);
  a.lw(R.t8, 8, R.t4);
  a.ctc2(R.t6, 0);                 // RT11..12
  a.ctc2(R.t7, 1);                 // RT13..21
  a.ctc2(R.t8, 2);                 // RT22..23
  a.lw(R.t6, 12, R.t4);
  a.lhu(R.t7, 16, R.t4);
  a.nop();                         // load delay for t7!
  a.ctc2(R.t6, 3);                 // RT31..32
  a.ctc2(R.t7, 4);                 // RT33
  a.lh(R.t6, 18, R.t4);            // parent.tx (1st cycle of GTE ctc2 delay!)
  a.lh(R.t7, 20, R.t4);            // parent.ty (2nd cycle of GTE ctc2 delay!)
  a.cop2(0x4A486012);              // MVMVA(sf=1 >>12, mx=RT, v=V0, cv=none, lm=0)
  a.lh(R.t8, 22, R.t4);            // parent.tz
  a.mfc2(R.v1, 9);                 // IR1 = rot_dx
  a.mfc2(R.a2, 10);                // IR2 = rot_dy
  a.mfc2(R.v0, 11);                // IR3 = rot_dz
  a.addu(R.t6, R.t6, R.v1);        // child.tx (2 cycles after mfc2 v1!)
  a.addu(R.t7, R.t7, R.a2);        // child.ty (2 cycles after mfc2 a2!)
  a.addu(R.t8, R.t8, R.v0);        // child.tz (2 cycles after mfc2 v0!)
  a.sh(R.t6, 18, R.t5);
  a.sh(R.t7, 20, R.t5);
  a.sh(R.t8, 22, R.t5);
  a.addiu(R.t2, R.t2, 8);
  a.bne(R.t2, R.t3, 'cr_fk');
  a.nop();

  // 3D Foot-Anchored Sole Alignment: soleOff = out[2].rot * (0, footSoleDelta, 0)
  // Locks Crash's sneakers flush on skateboard griptape across PlaySel, riding, crouch, ollie & 360 flips!
  a.lh(R.t2, 1028, R.t1);          // footSoleDelta (-158 @ S=4.00)
  a.addiu(R.t4, R.a1, 48);         // &out[2] (foot_r) — fills load delay for t2!
  a.sll(R.t2, R.t2, 16);           // VXY0 = [0, footSoleDelta]
  a.mtc2(R.t2, 0);
  a.mtc2(R.zero, 1);
  a.lw(R.t5, 0, R.t4);
  a.lw(R.t6, 4, R.t4);
  a.lw(R.t7, 8, R.t4);
  a.ctc2(R.t5, 0);
  a.ctc2(R.t6, 1);
  a.ctc2(R.t7, 2);
  a.lw(R.t5, 12, R.t4);
  a.lhu(R.t6, 16, R.t4);
  a.nop();
  a.ctc2(R.t5, 3);
  a.ctc2(R.t6, 4);
  a.lh(R.t2, 66, R.a0);            // poseIn[2].tx (1st ctc2 delay!)
  a.lh(R.t3, 138, R.a0);           // poseIn[5].tx (2nd ctc2 delay!)
  a.cop2(0x4A486012);              // MVMVA: IR1..3 = soleOff (x, y, z)

  // shiftX (t2) = avgFootX_hum - avgFootX_out + soleX
  a.addu(R.t2, R.t2, R.t3);
  a.lh(R.t4, 66, R.a1);
  a.lh(R.t7, 138, R.a1);
  a.sra(R.t2, R.t2, 1);
  a.addu(R.t4, R.t4, R.t7);
  a.sra(R.t4, R.t4, 1);
  a.mfc2(R.t8, 9);
  a.subu(R.t2, R.t2, R.t4);        // fills mfc2 load delay!
  a.addu(R.t2, R.t2, R.t8);

  // shiftY (t5) = avgFootY_hum - avgFootY_out + soleY
  a.lh(R.t5, 68, R.a0);
  a.lh(R.t3, 140, R.a0);
  a.lh(R.t4, 68, R.a1);
  a.lh(R.t7, 140, R.a1);
  a.addu(R.t5, R.t5, R.t3);
  a.sra(R.t5, R.t5, 1);
  a.addu(R.t4, R.t4, R.t7);
  a.sra(R.t4, R.t4, 1);
  a.mfc2(R.t8, 10);
  a.subu(R.t5, R.t5, R.t4);        // fills mfc2 load delay!
  a.addu(R.t5, R.t5, R.t8);

  // shiftZ (t6) = avgFootZ_hum - avgFootZ_out + soleZ
  a.lh(R.t6, 70, R.a0);
  a.lh(R.t3, 142, R.a0);
  a.lh(R.t4, 70, R.a1);
  a.lh(R.t7, 142, R.a1);
  a.addu(R.t6, R.t6, R.t3);
  a.sra(R.t6, R.t6, 1);
  a.addu(R.t4, R.t4, R.t7);
  a.sra(R.t4, R.t4, 1);
  a.mfc2(R.t8, 11);
  a.subu(R.t6, R.t6, R.t4);        // fills mfc2 load delay!
  a.addu(R.t6, R.t6, R.t8);

  // Apply (shiftX=t2, shiftY=t5, shiftZ=t6) to Crash body bones 0..15 (board/wheels 16..18 untouched!)
  a.move(R.t3, R.a1);
  a.addiu(R.t4, R.a1, 384);        // 16 * 24 = 384
  a.label('cr_sh');
  a.lh(R.v1, 18, R.t3);
  a.lh(R.a2, 20, R.t3);
  a.lh(R.t8, 22, R.t3);
  a.addu(R.v1, R.v1, R.t2);
  a.addu(R.a2, R.a2, R.t5);
  a.addu(R.t8, R.t8, R.t6);
  a.sh(R.v1, 18, R.t3);
  a.sh(R.a2, 20, R.t3);
  a.sh(R.t8, 22, R.t3);
  a.addiu(R.t3, R.t3, 24);
  a.bne(R.t3, R.t4, 'cr_sh');
  a.nop();

  a.move(R.v0, R.a1);              // return &out[0] (rgbPtr + 1156)!
  a.label('cr_ret');
  a.jr(R.ra);
  a.nop();

  // Entry_CrashMusOnCdBusy @ 0x800EB780 (128 B slot inside CRASH_FK free tail -> 0x800EB800)
  // Cleanly suspends Crash 3 CD-XA (state 2 -> 3) during first-visit Special Level BMP CdRead!
  a.padTo(THPS1_ADDR.Entry_CrashMusOnCdBusy);
  a.la(R.t0, THPS1_ADDR.g_CrashMusState);
  a.lw(R.t1, 0, R.t0);             // active
  a.lw(R.t2, 4, R.t0);             // state
  a.addiu(R.t3, R.zero, 2);        // fills lw t2 delay!
  a.beq(R.t1, R.zero, 'cmb_ret');
  a.nop();
  a.bne(R.t2, R.t3, 'cmb_ret');
  a.addiu(R.t3, R.zero, 3);        // delay slot: state = 3 (suspended)
  a.addiu(R.sp, R.sp, -24);
  a.sw(R.ra, 20, R.sp);
  a.sw(R.t3, 4, R.t0);
  a.addiu(R.a0, R.zero, 11);       // CdlMute
  a.jal(0x800A0A00);               // CdControlF
  a.move(R.a1, R.zero);
  a.addiu(R.a0, R.zero, 9);        // CdlPause
  a.move(R.a1, R.zero);
  a.jal(0x800A0B34);               // CdControlB
  a.move(R.a2, R.zero);
  a.lw(R.ra, 20, R.sp);
  a.nop();
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 24);
  a.label('cmb_ret');
  a.jr(R.ra);
  a.nop();

  const used = a.pc() - THPS1_ADDR.CrashFkBase;
  const maxSz = (THPS1_ADDR.Base + THPS1_ADDR.TotalBytes) - THPS1_ADDR.CrashFkBase; // 768 B
  if (used > maxSz) throw new Error(`CRASH_FK exceeds ${maxSz} B (${used} B)!`);
  console.log(`  [ASM] CRASH_FK+CB : 0x${THPS1_ADDR.CrashFkBase.toString(16)}..0x${a.pc().toString(16)} (${used} B / ${maxSz} B, livre: ${maxSz - used} B)`);
  return a.emit();
}

// ============================================================================
// 2H. Assemble Boot-Resident Sector 22 @ 0x800ED800..0x800EDFFF (2,048 B)
//     1) Clean 3-Tier LevelSel Navigation:
//        - DEFAULT (Category 0): ALL THPS2 levels (0..9 Career / 0..10 Free), ALWAYS shown first on entry!
//        - UP      (Category 1): ALL 9 THPS1 levels (11..19, starting on Warehouse unlocked at $0!)
//        - DOWN    (Category 2): FASES ESPECIAIS (20 Tomb Time Egypt & 21 Flaming Passion Arabia)
//     2) Hardware 28-Track Crash Bandicoot 3 CD-XA Music Engine (\CRASHMUS.XA;1, 18.9 kHz Stereo 16-Ch):
//        - Plays seamlessly whenever in Category 2 (FASES ESPECIAIS), auto-advancing 0..27 -> loop 27->0!
//        - On every UP -> DOWN re-entry into Special Levels, picks a fresh random track (0..27 != lastTrack)!
//        - Cleanly suspends/resumes across first-visit BMP loads & restores THPS2 COMPILED.XA on exit!
// ============================================================================
function assembleCrashMusicAndLevelSel3Code() {
  if (!fs.existsSync(CRASH_MUS_MANIFEST_PATH)) {
    throw new Error(`Manifesto Crash 3 XA ausente em ${CRASH_MUS_MANIFEST_PATH}. Execute node tools/build_crash3_music_xa.js primeiro.`);
  }
  const cmMan = JSON.parse(fs.readFileSync(CRASH_MUS_MANIFEST_PATH, 'utf8'));
  if (!Array.isArray(cmMan.tracks) || cmMan.tracks.length !== 28) {
    throw new Error(`crash3_music_manifest.json deve conter 28 faixas (encontradas ${cmMan.tracks ? cmMan.tracks.length : 0})`);
  }

  // Pre-layout strings in CrashMusStrBase (0x800EDF88..0x800EDFFF = 120 B)
  const strDefs = [
    ['path', '\\CRASHMUS.XA;1'],
    ['m1',   'CIMA: THPS1 - BAIXO: ESPECIAIS'],
    ['m2',   'THPS1 - BAIXO: FASES THPS2'],
    ['m3',   'ESPECIAIS - CIMA: FASES THPS2'],
    ['m4',   'SELECT'],
  ];
  const strAddrs = {};
  const strBufParts = [];
  let sCur = THPS1_ADDR.CrashMusStrBase;
  for (const [k, s] of strDefs) {
    const raw = Buffer.from(s + '\0', 'ascii');
    strAddrs[k] = sCur;
    sCur += raw.length;
    strBufParts.push(raw);
  }
  const strPoolBuf = Buffer.concat(strBufParts);
  const strPoolCap = (THPS1_ADDR.CrashMusBase + THPS1_ADDR.CrashMusTotalBytes) - THPS1_ADDR.CrashMusStrBase;
  if (strPoolBuf.length > strPoolCap) {
    throw new Error(`CrashMusStrBase overflow: ${strPoolBuf.length} B > ${strPoolCap} B`);
  }

  const a = new MipsAsm(THPS1_ADDR.CrashMusBase);
  const SYM = {
    XA_SetMode:              0x800387A8,
    XA_UpdateVolume:         0x80038804,
    XA_Pause:                0x80038D60,
    SFX_Play:                0x800526B4,
    SFX_SetVoiceVol:         0x80052EA0, // (voiceMask, volL, volR) -> instant SPU voice volume!
    SFX_StopVoiceMask:       0x8005311C, // (voiceMask) -> leaf SPU voice key-off & mask clear!
    Movie_Stop:              0x8007AFE4,
    FrontEnd_StartMenuMusic: 0x800839C0, // Starts shell.vab SFX #157 respecting g_MusicVolume -> 23108($gp)!
    CdControl:               0x800A08C4,
    CdControlF:              0x800A0A00,
    CdControlB:              0x800A0B34,
    CdSearchFile:            0x800A0D28,
    CdIntToPos:              0x800A1698,
    CdPosToInt:              0x800A179C,
    VSync:                   0x800A38C4,
  };

  // Fixed 8-byte Entry Jump Table @ 0x800ED800..0x800ED81F (32 B)
  a.padTo(THPS1_ADDR.Entry_LevelSelUpDown3);      a.j('LevelSelUpDown3');      a.nop();
  a.padTo(THPS1_ADDR.Entry_CrashMusEnterSpecial); a.j('CrashMusEnterSpecial'); a.nop();
  a.padTo(THPS1_ADDR.Entry_CrashMusLeaveSpecial); a.j('CrashMusLeaveSpecial'); a.nop();
  a.padTo(THPS1_ADDR.Entry_CrashMusTick);         a.j('CrashMusTick');         a.nop();

  // --------------------------------------------------------------------------
  // 1. LevelSelUpDown3 (reached from levelsel +0x0DF0 -> 0x800B92C0)
  //    $v1 = 0x800C08FC (pad struct), $s0 = 0x800C0000, $s2 = CLevelSel* this
  //    Vertical 3-tier hierarchy:
  //      Cat 1 (THPS1, UP)  <--UP / DOWN-->  Cat 0 (THPS2, DEFAULT)  <--DOWN / UP-->  Cat 2 (ESPECIAIS, DOWN)
  //    Unconditionally clears P1/P2 UP & DOWN edge latches on entry so clamped presses NEVER bounce!
  // --------------------------------------------------------------------------
  a.label('LevelSelUpDown3');
  a.lbu(R.t2, 161, R.v1);          // P1 PAD_UP
  a.lbu(R.t3, 525, R.v1);          // P2 PAD_UP
  a.lbu(R.t8, 177, R.v1);          // P1 PAD_DOWN
  a.lbu(R.t9, 541, R.v1);          // P2 PAD_DOWN
  a.sb(R.zero, 161, R.v1);         // ALWAYS clear all 4 vertical edge latches (ZERO bounce on clamped UP/DOWN!)
  a.sb(R.zero, 525, R.v1);
  a.sb(R.zero, 177, R.v1);
  a.sb(R.zero, 541, R.v1);
  a.or(R.t2, R.t2, R.t3);          // t2 = any UP
  a.or(R.t8, R.t8, R.t9);          // t8 = any DOWN
  a.or(R.t3, R.t2, R.t8);
  a.beq(R.t3, R.zero, 'ud3_fast_ret');
  a.lui(R.t4, 0x800E);             // delay slot: -32136(t4)=g_SelectedLevel, -31844(t4)=g_GameMode

  a.la(R.t0, THPS1_ADDR.g_LevelSelCatState);
  a.lw(R.t1, 0, R.t0);             // t1 = category (0=THPS2, 1=THPS1, 2=ESPECIAIS)
  a.lw(R.t5, -32136, R.t4);        // t5 = cur g_SelectedLevel (fills lw t1 delay!)
  a.bne(R.t1, R.zero, 'ud3_not_t2');
  a.addiu(R.t3, R.zero, 1);        // delay slot: t3 = 1

  // --- Cat 0 (THPS2): UP -> THPS1 (1), DOWN -> ESPECIAIS (2) ---
  a.beq(R.t2, R.zero, 'ud3_t2_dn');
  a.sltiu(R.t9, R.t5, 11);         // delay slot: valid THPS2 level?
  a.beq(R.t9, R.zero, 'ud3_t2_t1s');
  a.sw(R.t3, 0, R.t0);             // category = 1 (THPS1)
  a.sw(R.t5, 4, R.t0);             // savedThps2Lv
  a.label('ud3_t2_t1s');
  a.lw(R.t6, 8, R.t0);             // savedThps1Lv
  a.move(R.t7, R.zero);            // musicAction = 0
  a.addiu(R.t9, R.t6, -11);
  a.sltiu(R.t9, R.t9, 9);
  a.bne(R.t9, R.zero, 'ud3_t1_ok');
  a.nop();
  a.addiu(R.t6, R.zero, 11);       // default Warehouse (11)
  a.label('ud3_t1_ok');
  a.j('ud3_apply');
  a.sw(R.t6, -32136, R.t4);

  a.label('ud3_t2_dn');
  a.addiu(R.t3, R.zero, 2);
  a.beq(R.t9, R.zero, 'ud3_t2_sps');
  a.sw(R.t3, 0, R.t0);             // category = 2 (ESPECIAIS)
  a.sw(R.t5, 4, R.t0);             // savedThps2Lv
  a.label('ud3_t2_sps');
  a.lw(R.t6, 12, R.t0);            // savedSpecLv (20..29)
  a.addiu(R.t7, R.zero, 1);        // musicAction = 1 (ENTER SPECIAL!)
  a.addiu(R.t9, R.t6, -20);
  a.sltiu(R.t9, R.t9, 10);
  a.bne(R.t9, R.zero, 'ud3_sp_ok');
  a.nop();
  a.addiu(R.t6, R.zero, 20);       // default Tomb Time (20)
  a.label('ud3_sp_ok');
  a.j('ud3_apply');
  a.sw(R.t6, -32136, R.t4);

  // --- Cat 1 (THPS1): DOWN -> THPS2 (0); Cat 2 (ESPECIAIS): UP -> THPS2 (0) + Leave Crash 3 Music! ---
  a.label('ud3_not_t2');
  a.bne(R.t1, R.t3, 'ud3_cat2');   // t3 == 1
  a.move(R.t7, R.zero);            // musicAction = 0
  a.beq(R.t8, R.zero, 'ud3_fast_ret'); // Cat 1: only DOWN leaves THPS1 (UP already cleared above!)
  a.addiu(R.t9, R.t5, -11);
  a.sltiu(R.t9, R.t9, 9);
  a.beq(R.t9, R.zero, 'ud3_to_thps2');
  a.nop();
  a.j('ud3_to_thps2');
  a.sw(R.t5, 8, R.t0);             // savedThps1Lv

  a.label('ud3_cat2');
  a.beq(R.t2, R.zero, 'ud3_fast_ret'); // Cat 2: only UP leaves ESPECIAIS (DOWN already cleared above!)
  a.addiu(R.t7, R.zero, 2);        // musicAction = 2 (LEAVE SPECIAL!)
  a.addiu(R.t9, R.t5, -20);
  a.sltiu(R.t9, R.t9, 10);
  a.beq(R.t9, R.zero, 'ud3_to_thps2');
  a.nop();
  a.sw(R.t5, 12, R.t0);            // savedSpecLv

  // Shared return to THPS2 (Cat 0); preserves $t7 (musicAction)!
  a.label('ud3_to_thps2');
  a.sw(R.zero, 0, R.t0);
  a.lw(R.t6, 4, R.t0);             // savedThps2Lv
  a.lw(R.t3, -31844, R.t4);        // g_GameMode
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t3, R.t2, 'ud3_t2_mok');
  a.addiu(R.t5, R.zero, 10);       // Career: 0..9
  a.addiu(R.t5, R.zero, 11);       // Free/Single/2P: 0..10
  a.label('ud3_t2_mok');
  a.sltu(R.t2, R.t6, R.t5);
  a.bne(R.t2, R.zero, 'ud3_t2_lok');
  a.nop();
  a.move(R.t6, R.zero);
  a.label('ud3_t2_lok');
  a.sw(R.t6, -32136, R.t4);

  a.label('ud3_apply');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.addiu(R.t2, R.zero, 1);
  a.beq(R.t7, R.t2, 'ud3_mus_ent');
  a.addiu(R.t2, R.zero, 2);
  a.bne(R.t7, R.t2, 'ud3_sfx');
  a.nop();
  a.jal('CrashMusLeaveSpecial');
  a.addiu(R.a0, R.zero, 1);        // delay slot: restoreMenuMusic = 1 (staying in LevelSel -> THPS2!)
  a.j('ud3_sfx');
  a.nop();
  a.label('ud3_mus_ent');
  a.jal('CrashMusEnterSpecial');
  a.nop();

  a.label('ud3_sfx');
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

  a.label('ud3_fast_ret');
  a.jr(R.ra);
  a.lbu(R.v0, 49, R.v1);

  // --------------------------------------------------------------------------
  // 2. CrashMusEnterSpecial() — IMMEDIATELY stops THPS2 frontend menu music (shell.vab SFX #157)
  //    AND any preview FMV / COMPILED.XA, picks random Crash 3 track (0..27 != last), arms CD-XA!
  // --------------------------------------------------------------------------
  a.label('CrashMusEnterSpecial');
  a.addiu(R.sp, R.sp, -32);
  a.sw(R.ra, 28, R.sp);
  a.sw(R.s0, 24, R.sp);
  a.sw(R.s1, 20, R.sp);
  a.la(R.s0, THPS1_ADDR.g_CrashMusState);
  a.lw(R.t0, 0, R.s0);             // active
  a.move(R.s1, R.zero);            // savedFlags: bit 0 = savedXaPlaying, bit 1 = savedMenuMusic (fills lw delay!)
  a.bne(R.t0, R.zero, 'cme_pick');
  a.lw(R.a0, 23108, R.gp);         // delay slot: g_MenuMusicVoiceMask (0x800D8230, shell.vab SFX #157)

  // Step A: Stop THPS2 Frontend Menu Music (shell.vab VAG[1] / SFX #157) IMMEDIATELY (zero bleed / zero pop)!
  a.addiu(R.t1, R.zero, -1);       // fills lw a0 load delay!
  a.beq(R.a0, R.t1, 'cme_chk_mov');
  a.sw(R.zero, 23456, R.gp);       // delay slot: g_MenuMusicFadeCur = 0
  a.sw(R.zero, 23460, R.gp);       // g_MenuMusicFadeTarget = 0
  a.sw(R.t1, 23108, R.gp);         // g_MenuMusicVoiceMask = -1 (levelsel +0x3C90 skips voice!)
  a.sw(R.a0, 16, R.sp);            // preserve vMask across SFX_SetVoiceVol
  a.move(R.a1, R.zero);
  a.jal(SYM.SFX_SetVoiceVol);      // Instant hardware SPU vol = 0 (ZERO ADSR tail bleed!)
  a.move(R.a2, R.zero);
  a.lw(R.a0, 16, R.sp);
  a.ori(R.s1, R.s1, 2);            // bit 1 = savedMenuMusic (fills lw a0 delay!)
  a.jal(SYM.SFX_StopVoiceMask);    // Key-off + release SPU voice on next VBlank!
  a.nop();

  // Step B: Stop any active LevelSel preview FMV (Movie_Stop itself early-exits when 21852(gp)==0!) & pause/clear COMPILED.XA!
  a.label('cme_chk_mov');
  a.jal(SYM.Movie_Stop);
  a.nop();
  a.lw(R.t0, 14704, R.gp);         // g_XaPlaying
  a.lw(R.t1, 14728, R.gp);         // g_XaRetry
  a.lw(R.t2, 14732, R.gp);         // g_XaSeeking
  a.lw(R.t3, 14712, R.gp);         // g_XaPaused
  a.or(R.t4, R.t0, R.t1);
  a.or(R.t4, R.t4, R.t2);          // any COMPILED.XA active/pending/seeking?
  a.beq(R.t4, R.zero, 'cme_save_xa');
  a.sw(R.zero, 14728, R.gp);       // delay slot: clear g_XaRetry
  a.ori(R.s1, R.s1, 1);            // bit 0 = savedXaPlaying = 1
  a.bne(R.t3, R.zero, 'cme_save_xa');
  a.sw(R.zero, 14732, R.gp);       // delay slot: clear g_XaSeeking
  a.jal(SYM.XA_Pause);             // cleanly mutes, pauses & records exact COMPILED.XA curLba @ 14764(gp)!
  a.addiu(R.a0, R.zero, 1);

  a.label('cme_save_xa');
  a.lw(R.t1, 14724, R.gp);         // savedXaChan
  a.lw(R.t2, 14764, R.gp);         // savedXaCurLba
  a.la(R.t3, THPS1_ADDR.g_TurboState);
  a.sw(R.s1, 40, R.s0);            // savedFlags (bit 0 = savedXaPlaying, bit 1 = savedMenuMusic)
  a.sw(R.t1, 44, R.s0);
  a.sw(R.t2, 48, R.s0);
  a.sw(R.zero, 20, R.t3);          // g_BurstXaSaved = 0
  a.sw(R.zero, 14704, R.gp);       // g_XaPlaying = 0
  a.sw(R.zero, 14732, R.gp);       // g_XaSeeking = 0 (safe on both branches!)
  a.addiu(R.t3, R.zero, 1);
  a.sw(R.t3, 14712, R.gp);         // g_XaPaused = 1

  a.label('cme_pick');
  // Select the exact thematic Crash 3 music track for the currently highlighted Special World (20..29) from SpecialLevelMusic[10]!
  a.lui(R.t0, 0x800E);
  a.lw(R.t1, -32136, R.t0);        // g_SelectedLevel (0x800D8278)
  a.lw(R.t2, 52, R.s0);            // enterCount (fills lw t1 delay!)
  a.addiu(R.t1, R.t1, -20);        // idx = lv - 20 (0..9)
  a.sltiu(R.t3, R.t1, 10);
  a.beq(R.t3, R.zero, 'cme_def_trk');
  a.addiu(R.t2, R.t2, 1);          // delay slot: enterCount++
  a.la(R.t4, THPS1_ADDR.SpecialLevelMusic);
  a.addu(R.t4, R.t4, R.t1);
  a.lbu(R.t6, 0, R.t4);            // exact Crash 3 track idx (0..27) for this world!
  a.j('cme_tok');
  a.nop();
  a.label('cme_def_trk');
  a.addiu(R.t6, R.zero, 12);       // fallback Tomb Time Egypt track
  a.label('cme_tok');
  a.sw(R.t6, 8, R.s0);             // trackIdx
  a.sw(R.t6, 12, R.s0);            // lastTrack
  a.sw(R.t2, 52, R.s0);            // enterCount++
  a.addiu(R.t1, R.zero, 1);
  a.sw(R.t1, 0, R.s0);             // active = 1
  a.sw(R.t1, 4, R.s0);             // state = 1 (armed!)
  a.lw(R.ra, 28, R.sp);
  a.lw(R.s0, 24, R.sp);
  a.lw(R.s1, 20, R.sp);            // fills lw ra load delay!
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 32);

  // --------------------------------------------------------------------------
  // 3. CrashMusLeaveSpecial(int restoreMenuMusic in $a0)
  //    Stops CRASHMUS.XA; restores THPS2 shell.vab menu music (if $a0!=0) & COMPILED.XA cleanly!
  // --------------------------------------------------------------------------
  a.label('CrashMusLeaveSpecial');
  a.la(R.t0, THPS1_ADDR.g_CrashMusState);
  a.lw(R.t1, 0, R.t0);
  a.nop();
  a.beq(R.t1, R.zero, 'cmt_ret0'); // shared `jr ra; move v0, zero`!
  a.nop();

  a.addiu(R.sp, R.sp, -40);
  a.sw(R.ra, 36, R.sp);
  a.sw(R.s0, 32, R.sp);
  a.sw(R.s1, 28, R.sp);
  a.move(R.s0, R.t0);
  a.move(R.s1, R.a0);              // s1 = restoreMenuMusic (1 on UP / TRIANGLE, 0 on X launch level!)
  a.sw(R.zero, 0, R.s0);
  a.sw(R.zero, 4, R.s0);
  a.addiu(R.a0, R.zero, 11);       // CdlMute
  a.jal(SYM.CdControlF);
  a.move(R.a1, R.zero);
  a.addiu(R.a0, R.zero, 9);        // CdlPause
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControlB);
  a.move(R.a2, R.zero);

  // Restore THPS2 Frontend Menu Music (shell.vab SFX #157) ONLY when staying in frontend ($s1 != 0)!
  a.lw(R.t1, 40, R.s0);            // savedFlags
  a.beq(R.s1, R.zero, 'cml_xa');   // entering level via X -> DO NOT restart menu music!
  a.andi(R.t2, R.t1, 2);           // delay slot: bit 1 = savedMenuMusic
  a.beq(R.t2, R.zero, 'cml_xa');
  a.lw(R.t3, 23108, R.gp);         // delay slot: g_MenuMusicVoiceMask
  a.addiu(R.t4, R.zero, -1);       // fills lw t3 delay!
  a.bne(R.t3, R.t4, 'cml_xa');     // already active -> skip!
  a.addiu(R.t4, R.zero, 16383);
  a.sw(R.zero, 23456, R.gp);       // fadeCur = 0 (zero-pop smooth fade-in!)
  a.sw(R.t4, 23460, R.gp);         // fadeTarget = 16383
  a.jal(SYM.FrontEnd_StartMenuMusic); // 0x800839C0 -> plays SFX #157 respecting g_MusicVolume!
  a.nop();

  // Restore THPS2 COMPILED.XA if it had been active before entering Special Levels
  a.label('cml_xa');
  a.lw(R.t1, 40, R.s0);            // savedFlags
  a.lw(R.t2, 44, R.s0);            // savedXaChan
  a.lw(R.t3, 48, R.s0);            // savedXaCurLba
  a.andi(R.t1, R.t1, 1);           // bit 0 = savedXaPlaying
  a.beq(R.t1, R.zero, 'cml_ret');
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t1, 14704, R.gp);
  a.sw(R.zero, 14708, R.gp);
  a.sw(R.t4, 14712, R.gp);
  a.sw(R.t2, 14724, R.gp);
  a.sw(R.t3, 14764, R.gp);
  a.jal(SYM.XA_SetMode);
  a.nop();
  a.lw(R.t2, 44, R.s0);
  a.addiu(R.t4, R.zero, 1);
  a.sb(R.t4, 16, R.sp);
  a.sb(R.t2, 17, R.sp);
  a.addiu(R.a0, R.zero, 13);       // CdlSetfilter(1, savedXaChan)
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 20);
  a.la(R.t3, THPS1_ADDR.g_TurboState);
  a.addiu(R.t4, R.zero, 1);
  a.sw(R.t4, 20, R.t3);            // g_BurstXaSaved = 1
  a.label('cml_ret');
  a.lw(R.ra, 36, R.sp);
  a.lw(R.s0, 32, R.sp);
  a.lw(R.s1, 28, R.sp);            // fills lw ra load delay!
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 40);

  // --------------------------------------------------------------------------
  // 4. CrashMusTick() — 60 Hz ticker called from Entry_BurstXaResume (0x800E3540)
  // --------------------------------------------------------------------------
  a.label('CrashMusTick');
  a.la(R.t0, THPS1_ADDR.g_CrashMusState);
  a.lw(R.t1, 0, R.t0);
  a.lw(R.t2, 18928, R.gp);         // g_CdState (fills lw t1 delay!)
  a.bne(R.t1, R.zero, 'cmt_act');
  a.lw(R.t3, 18936, R.gp);         // g_FileOpen
  a.label('cmt_ret0');
  a.jr(R.ra);
  a.move(R.v0, R.zero);

  a.label('cmt_act');
  a.lw(R.t4, 21852, R.gp);         // g_MovieActive
  a.or(R.t2, R.t2, R.t3);
  a.or(R.t2, R.t2, R.t4);
  a.beq(R.t2, R.zero, 'cmt_go');
  a.addiu(R.v0, R.zero, 1);
  a.jr(R.ra);
  a.nop();

  a.label('cmt_go');
  a.addiu(R.sp, R.sp, -56);
  a.sw(R.ra, 48, R.sp);
  a.sw(R.s0, 44, R.sp);
  a.sw(R.s1, 40, R.sp);
  a.move(R.s0, R.t0);
  a.lw(R.s1, 4, R.s0);             // state (1=start, 2=streaming, 3=resume)
  a.addiu(R.t2, R.zero, 2);
  a.beq(R.s1, R.t2, 'cmt_poll');
  a.lw(R.t3, 16, R.s0);            // baseLba (safe delay slot!)
  a.beq(R.s1, R.zero, 'cmt_ret1');
  a.nop();

  a.bne(R.t3, R.zero, 'cmt_have_lba');
  a.nop();
  a.addiu(R.a1, R.s0, strAddrs.path - THPS1_ADDR.g_CrashMusState); // "\CRASHMUS.XA;1" relative to s0!
  a.jal(SYM.CdSearchFile);
  a.addiu(R.a0, R.sp, 16);
  a.beq(R.v0, R.zero, 'cmt_ret1');
  a.addiu(R.a0, R.sp, 16);
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.sw(R.v0, 16, R.s0);
  a.move(R.t3, R.v0);

  a.label('cmt_have_lba');
  a.lw(R.t4, 8, R.s0);             // trackIdx (0..27)
  a.addiu(R.t5, R.s0, THPS1_ADDR.g_CrashMusTable - THPS1_ADDR.g_CrashMusState); // g_CrashMusTable relative to s0!
  a.sll(R.t4, R.t4, 2);            // trackIdx * 4 (packed uint32!)
  a.addu(R.t5, R.t5, R.t4);
  a.lw(R.t4, 0, R.t5);             // [ch:4@22 | endAudioSec:11@11 | startAudioSec:11@0]
  a.nop();                         // R3000A load delay for t4!
  a.andi(R.t6, R.t4, 0x7FF);       // startAudioSec
  a.sll(R.t6, R.t6, 4);            // startOff = startAudioSec * 16
  a.srl(R.t7, R.t4, 11);
  a.andi(R.t7, R.t7, 0x7FF);       // endAudioSec
  a.sll(R.t7, R.t7, 4);            // endOff = endAudioSec * 16
  a.srl(R.t8, R.t4, 22);           // ch (0..15)
  a.addu(R.t6, R.t3, R.t6);
  a.addu(R.t7, R.t3, R.t7);
  a.sw(R.t6, 20, R.s0);
  a.sw(R.t7, 24, R.s0);
  a.sw(R.t8, 28, R.s0);

  a.addiu(R.t2, R.zero, 3);
  a.bne(R.s1, R.t2, 'cmt_from_start');
  a.move(R.s1, R.t6);
  a.lw(R.t9, 60, R.s0);
  a.addiu(R.t2, R.t7, -64);
  a.sltu(R.t4, R.t9, R.t6);
  a.bne(R.t4, R.zero, 'cmt_kick');
  a.sltu(R.t4, R.t9, R.t2);
  a.beq(R.t4, R.zero, 'cmt_kick');
  a.nop();
  a.j('cmt_kick');
  a.move(R.s1, R.t9);

  a.label('cmt_from_start');
  a.sw(R.zero, 60, R.s0);

  a.label('cmt_kick');
  // Drain any in-flight async CdlSeekL from Movie_Stop before switching drive to XA mode!
  a.addiu(R.a0, R.zero, 9);        // CdlPause (blocking sync)
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControlB);
  a.move(R.a2, R.zero);
  a.jal(SYM.XA_SetMode);
  a.nop();
  a.lw(R.t8, 28, R.s0);
  a.addiu(R.t2, R.zero, 1);
  a.sb(R.t2, 16, R.sp);
  a.sb(R.t8, 17, R.sp);
  a.addiu(R.a0, R.zero, 13);       // CdlSetfilter
  a.addiu(R.a1, R.sp, 16);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 24);
  a.move(R.a0, R.s1);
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
  a.beq(R.v0, R.zero, 'cmt_ret1'); // Drive busy -> keep state=1/3 and retry cleanly in 16.6ms!
  a.addiu(R.a0, R.zero, 12);       // CdlDemute
  a.jal(SYM.CdControlF);
  a.move(R.a1, R.zero);
  a.addiu(R.t2, R.zero, 255);
  a.sw(R.t2, 14736, R.gp);
  a.sw(R.zero, 14740, R.gp);
  a.jal(SYM.XA_UpdateVolume);
  a.nop();
  a.addiu(R.t2, R.zero, 2);
  a.sw(R.t2, 4, R.s0);
  a.addiu(R.t2, R.zero, 45);
  a.j('cmt_ret1');
  a.sw(R.t2, 32, R.s0);

  a.label('cmt_poll');
  a.lw(R.t2, 32, R.s0);
  a.nop();
  a.addiu(R.t2, R.t2, -1);
  a.bgtz(R.t2, 'cmt_ret1');
  a.sw(R.t2, 32, R.s0);
  a.addiu(R.t2, R.zero, 15);
  a.sw(R.t2, 32, R.s0);
  a.addiu(R.a0, R.zero, 17);       // CdlGetlocP
  a.move(R.a1, R.zero);
  a.jal(SYM.CdControl);
  a.addiu(R.a2, R.sp, 16);
  a.beq(R.v0, R.zero, 'cmt_ret1');
  a.addiu(R.a0, R.sp, 21);         // &resBuf[5] = absolute disc BCD MSF
  a.jal(SYM.CdPosToInt);
  a.nop();
  a.lw(R.t3, 16, R.s0);            // baseLba
  a.lw(R.t1, 24, R.s0);            // curEndLba
  a.sw(R.v0, 60, R.s0);            // lastPollLba (fills lw delays!)
  // Self-healing watchdog: if drive ever drifted before baseLba (e.g. preempted by Movie_Stop seek), re-kick!
  a.sltu(R.t2, R.v0, R.t3);
  a.beq(R.t2, R.zero, 'cmt_chk_end');
  a.addiu(R.t2, R.zero, 1);
  a.j('cmt_ret1');
  a.sw(R.t2, 4, R.s0);             // state = 1 -> re-kick track cleanly on next VSync!
  a.label('cmt_chk_end');
  a.sltu(R.t2, R.v0, R.t1);
  a.bne(R.t2, R.zero, 'cmt_ret1');
  a.addiu(R.t3, R.t1, 4096);
  a.sltu(R.t2, R.v0, R.t3);
  a.beq(R.t2, R.zero, 'cmt_ret1');
  a.lw(R.t4, 8, R.s0);             // trackIdx
  a.lw(R.t5, 56, R.s0);            // loopAdvanceCount
  a.addiu(R.t6, R.zero, 28);
  a.addiu(R.t4, R.t4, 1);
  a.bne(R.t4, R.t6, 'cmt_adv_ok');
  a.addiu(R.t5, R.t5, 1);
  a.move(R.t4, R.zero);            // wrap 27 -> 0!
  a.label('cmt_adv_ok');
  a.sw(R.t4, 8, R.s0);
  a.sw(R.t4, 12, R.s0);
  a.sw(R.t5, 56, R.s0);
  a.addiu(R.t2, R.zero, 1);
  a.sw(R.t2, 4, R.s0);

  a.label('cmt_ret1');
  a.lw(R.s1, 40, R.sp);
  a.lw(R.s0, 44, R.sp);
  a.lw(R.ra, 48, R.sp);
  a.addiu(R.v0, R.zero, 1);
  a.jr(R.ra);
  a.addiu(R.sp, R.sp, 56);

  // Verify code budget before fixed tables @ g_CrashMusTable (0x800EDE28)
  const codeUsed = a.pc() - THPS1_ADDR.CrashMusBase;
  const codeMax = THPS1_ADDR.g_CrashMusTable - THPS1_ADDR.CrashMusBase;
  if (codeUsed > codeMax) {
    throw new Error(`CRASH_MUS/LS3 code exceeds ${codeMax} B (${codeUsed} B)!`);
  }
  console.log(`  [ASM] CRASH_MUS3  : 0x${THPS1_ADDR.CrashMusBase.toString(16)}..0x${a.pc().toString(16)} (${codeUsed} B / ${codeMax} B, livre: ${codeMax - codeUsed} B)`);

  // --- Fixed Table 1: g_CrashMusTable[28] @ 0x800EDE98 (28 x 4 B = 112 B, packed uint32!) ---
  a.padTo(THPS1_ADDR.g_CrashMusTable);
  const tblBuf = Buffer.alloc(28 * 4, 0);
  for (let i = 0; i < 28; i++) {
    const tr = cmMan.tracks[i];
    const s = tr.startOff >> 4, e = tr.endOff >> 4, c = tr.ch;
    if (tr.id !== i || (s << 4) !== tr.startOff || (e << 4) !== tr.endOff || s >= 2048 || e >= 2048 || c > 15) {
      throw new Error(`Invalid Crash 3 track manifest entry #${i}: ${JSON.stringify(tr)}`);
    }
    tblBuf.writeUInt32LE((((c & 0xF) << 22) | ((e & 0x7FF) << 11) | (s & 0x7FF)) >>> 0, i * 4);
  }
  a.bytes(tblBuf);

  // --- Fixed State 2: g_CrashMusState @ 0x800EDF08 (64 B) ---
  a.padTo(THPS1_ADDR.g_CrashMusState);
  const cmStateBuf = Buffer.alloc(64, 0);
  cmStateBuf.writeInt32LE(-1, 0x0C);           // lastTrack = -1 (first entry can pick any 0..27!)
  cmStateBuf.writeUInt32LE(0xC3A54303, 0x24);  // non-zero initial XorShift32 rngState
  a.bytes(cmStateBuf);

  // --- Fixed State 3: g_LevelSelCatState @ 0x800EDF48 (32 B) ---
  a.padTo(THPS1_ADDR.g_LevelSelCatState);
  const catStateBuf = Buffer.alloc(32, 0);
  catStateBuf.writeUInt32LE(0,  0x00);         // category = 0 (THPS2 default)
  catStateBuf.writeUInt32LE(0,  0x04);         // savedThps2Lv = 0 (The Hangar)
  catStateBuf.writeUInt32LE(11, 0x08);         // savedThps1Lv = 11 (Warehouse)
  catStateBuf.writeUInt32LE(20, 0x0C);         // savedSpecLv  = 20 (Tomb Time)
  a.bytes(catStateBuf);

  // --- Fixed Table 4: LevelSelPromptCfg3 @ 0x800EDF68 (32 B: 4 x { u16 x, u16 y, u32 strPtr }) ---
  a.padTo(THPS1_ADDR.LevelSelPromptCfg3);
  const pCfgBuf = Buffer.alloc(32, 0);
  pCfgBuf.writeUInt32LE(((201 << 16) | 142) >>> 0, 0);  pCfgBuf.writeUInt32LE(strAddrs.m1 >>> 0, 4);  // Mode 1: THPS2
  pCfgBuf.writeUInt32LE(((201 << 16) | 158) >>> 0, 8);  pCfgBuf.writeUInt32LE(strAddrs.m2 >>> 0, 12); // Mode 2: THPS1
  pCfgBuf.writeUInt32LE(((201 << 16) | 146) >>> 0, 16); pCfgBuf.writeUInt32LE(strAddrs.m3 >>> 0, 20); // Mode 3: ESPECIAIS
  pCfgBuf.writeUInt32LE(((220 << 16) | 67)  >>> 0, 24); pCfgBuf.writeUInt32LE(strAddrs.m4 >>> 0, 28); // Mode 4: CAP SELECT
  a.bytes(pCfgBuf);

  // --- Fixed Strings 5: CrashMusStrBase @ 0x800EDF88 (120 B) ---
  a.padTo(THPS1_ADDR.CrashMusStrBase);
  a.bytes(strPoolBuf);

  a.padTo(THPS1_ADDR.CrashMusBase + THPS1_ADDR.CrashMusTotalBytes);
  const bin = a.emit();
  if (bin.length !== THPS1_ADDR.CrashMusTotalBytes) {
    throw new Error(`Sector 22 size mismatch: ${bin.length} != ${THPS1_ADDR.CrashMusTotalBytes}`);
  }
  return bin;
}

// ============================================================================
// 3. Patch Helper with Strict Verification + .REL Guard
// ============================================================================
function jalW(tgt) { return (0x0C000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0; }
function jW(tgt) { return (0x08000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0; }

function parseRelOffsets(relBuf) {
  // THPS2 .rel stores relocation entries starting after header — collect all u32 offsets that appear < overlay size
  // so we never accidentally overwrite a relocated instruction without checking!
  const set = new Set();
  for (let off = 0; off + 4 <= relBuf.length; off += 4) {
    const v = relBuf.readUInt32LE(off);
    if (v > 0 && v < 0x10000 && (v & 3) === 0) set.add(v);
  }
  return set;
}

function patchExact(buf, off, origVal, newVal, label, altOrigs = []) {
  const cur = buf.readUInt32LE(off);
  if (cur !== origVal && cur !== newVal && !altOrigs.includes(cur)) {
    throw new Error(`Patch mismatch [${label}] @ 0x${off.toString(16)}: cur=0x${cur.toString(16)} exp=0x${origVal.toString(16)}`);
  }
  buf.writeUInt32LE(newVal >>> 0, off);
}

/**
 * Automatically relocates ALL `lui reg, 0x800c` + `addiu/lw ..., reg, imm` pairs referencing
 * g_LevelTable (0x800B8444..0x800B9437) -> g_ExtLevelTable (0x800E6000..0x800E6FF3)!
 * Works backwards from every instruction whose (0x800C0000 + simm) falls in g_LevelTable to its
 * defining `lui rs, 0x800C`, catching ALL long-lived saved registers (`$s5` @ 0x80024430, 0x80034370, 0x80034558)!
 */
function relocateLevelTableRefs(buf, origBuf, startOff, endOff, tag) {
  let count = 0;
  const updatedLuis = new Set();
  for (let off = startOff; off < endOff; off += 4) {
    const i2 = origBuf.readUInt32LE(off);
    const o2 = (i2 >>> 26) & 0x3F;
    const rs2 = (i2 >>> 21) & 0x1F;
    const simm2 = ((i2 & 0xFFFF) << 16) >> 16;
    if (![0x09, 0x20, 0x21, 0x23, 0x24, 0x25, 0x28, 0x29, 0x2B].includes(o2)) continue;
    const oldAddr = (0x800C0000 + simm2) >>> 0;
    if (oldAddr < 0x800B8444 || oldAddr >= 0x800B9438) continue;

    // Scan backwards up to 300 instructions for the closest `lui rs2, ...`
    let luiOff = -1, luiVal = 0;
    for (let k = 1; k <= 300 && off - k * 4 >= startOff; k++) {
      const pi = origBuf.readUInt32LE(off - k * 4);
      const pop = (pi >>> 26) & 0x3F;
      const prt = (pi >>> 16) & 0x1F;
      if (pop === 0x0F && prt === rs2) {
        luiOff = off - k * 4;
        luiVal = pi & 0xFFFF;
        break;
      }
    }
    if (luiOff < 0 || luiVal !== 0x800C) continue;

    const delta = oldAddr - 0x800B8444;
    const newAddr = (THPS1_ADDR.ExtLevelTable + delta) >>> 0;
    const { hi, lo } = splitHiLo(newAddr);
    const newLui = ((0x0F << 26) | (rs2 << 16) | hi) >>> 0;
    const newUse = ((i2 & 0xFFFF0000) | lo) >>> 0;
    if (!updatedLuis.has(luiOff)) {
      buf.writeUInt32LE(newLui, luiOff);
      updatedLuis.add(luiOff);
    }
    buf.writeUInt32LE(newUse, off);
    count++;
  }
  console.log(`  [RELOC] ${tag.padEnd(18)}: ${count} referencias g_LevelTable (${updatedLuis.size} lui) -> 0x${THPS1_ADDR.ExtLevelTable.toString(16)}`);
  return count;
}

// ============================================================================
// 4. Apply All THPS1 Engine Patches to SLUS_010.66 & CD.WAD (levelsel + options)
// ============================================================================
function applyThps1EnginePatches(slusBuf, wadBuf, hedBuf, specialPromptStrs = null) {
  console.log('\n=== Aplicando Hooks do Motor THPS1-in-THPS2 (19 Fases Intercaladas + Fases Especiais) ===');
  const origSlus = fs.readFileSync(ORIG_SLUS_PATH);
  const origWad = fs.readFileSync(ORIG_WAD_PATH);
  const r2f = (ram) => (ram - SLUS_BASE) + SLUS_HDR;

  // --- A. SLUS_010.66 Patches ---
  // 1. Relocate ALL 70 g_LevelTable references in code section (0x800..0xA0000) -> 0x800E6000
  //    (Explicitly verify long-range $s5 uses @ 0x80024430, 0x80034370, 0x80034558!)
  const slusRelocs = relocateLevelTableRefs(slusBuf, origSlus, SLUS_HDR, 0xA0000, 'SLUS_010.66');
  if (slusRelocs !== 70) throw new Error(`Expected 70 g_LevelTable relocs in SLUS_010.66, got ${slusRelocs}`);
  const wantLtLo = THPS1_ADDR.ExtLevelTable & 0xFFFF;
  for (const checkPc of [0x80024430, 0x80034370, 0x80034558]) {
    if ((slusBuf.readUInt32LE(r2f(checkPc)) & 0xFFFF) !== wantLtLo) {
      throw new Error(`Long-range g_LevelTable reloc FAILED at 0x${checkPc.toString(16)}!`);
    }
  }

  // 2. Relocate ExtLightTable (0x800B961C -> 0x800E715C) @ 0x800484AC / 0x800484B8
  {
    const { hi, lo } = splitHiLo(THPS1_ADDR.ExtLightTable);
    patchExact(slusBuf, r2f(0x800484AC), 0x3C04800C, (0x3C040000 | hi) >>> 0, 'ExtLightTable lui @ 0x800484AC', [0x3C04800F, 0x3C04800E]);
    patchExact(slusBuf, r2f(0x800484B8), 0x2484961C, (0x24840000 | lo) >>> 0, 'ExtLightTable lo  @ 0x800484B8', [0x24848000]);
  }
  // 3. Relocate ExtShadowTable (0x800B9824 -> 0x800E7774) @ 0x8004907C / 0x80049088 / 0x800490E0
  {
    const { hi, lo } = splitHiLo(THPS1_ADDR.ExtShadowTable);
    patchExact(slusBuf, r2f(0x8004907C), 0x3C09800C, (0x3C090000 | hi) >>> 0, 'ExtShadowTable lui @ 0x8004907C', [0x3C09800F, 0x3C09800E]);
    patchExact(slusBuf, r2f(0x80049088), 0x25239824, (0x25230000 | lo) >>> 0, 'ExtShadowTable lo1 @ 0x80049088', [0x25238410, 0x25238444, 0x25238478]);
    patchExact(slusBuf, r2f(0x800490E0), 0x25249824, (0x25240000 | lo) >>> 0, 'ExtShadowTable lo2 @ 0x800490E0', [0x25248410, 0x25248444, 0x25248478]);
  }
  // 4. High Score Table Safe Redirection (6 sites: 0..10 -> 0x800BB95C, 11..19 -> 0x800E8550, ZERO memory corruption & ZERO delay-slot hazards!)
  patchExact(slusBuf, r2f(0x8002E988), 0x0012B980, jalW(THPS1_ADDR.Entry_HiScore_s7_s2), 'HiScoreDisplay1 sll s7,s2,6 @ 0x8002E988');
  patchExact(slusBuf, r2f(0x8002F098), 0x00121980, jalW(THPS1_ADDR.Entry_HiScore_v1_s2), 'HiScoreDisplay2 sll v1,s2,6 @ 0x8002F098');
  patchExact(slusBuf, r2f(0x8002F09C), 0x00431021, 0x00000000,                           'HiScoreDisplay2 delay nop (absorbed!)');
  patchExact(slusBuf, r2f(0x80030038), 0x00025980, jalW(THPS1_ADDR.Entry_HiScore_t3_v0), 'HiScoreInsert   sll t3,v0,6 @ 0x80030038');
  patchExact(slusBuf, r2f(0x8003003C), 0x01CB1021, 0x00000000,                           'HiScoreInsert   delay nop (absorbed!)');
  patchExact(slusBuf, r2f(0x80032E78), 0x00112180, jalW(THPS1_ADDR.Entry_HiScore_a0_s1), 'HiScoreEdit1    sll a0,s1,6 @ 0x80032E78');
  patchExact(slusBuf, r2f(0x80032F08), 0x00112180, jalW(THPS1_ADDR.Entry_HiScore_a0_s1), 'HiScoreEdit2    sll a0,s1,6 @ 0x80032F08');
  patchExact(slusBuf, r2f(0x8003306C), 0x00041980, jalW(THPS1_ADDR.Entry_HiScore_v1_a0), 'HiScoreCommit   sll v1,a0,6 @ 0x8003306C');
  patchExact(slusBuf, r2f(0x80033070), 0x3C04800C, 0x00000000,                           'HiScoreCommit   delay nop (absorbed!)');
  // Restore original 0x8003307C (in case a previous run patched it as ExtSkyTable)
  slusBuf.writeUInt32LE(0x2505FB98, r2f(0x8003307C));
  // Career_InitAll @ 0x80023988 -> also clear g_ExtCareer on New Career!
  patchExact(slusBuf, r2f(0x80023988), 0x0C00B136, jalW(THPS1_ADDR.Entry_CareerResetExt), 'Career_InitAll clear ExtCareer @ 0x80023988');

  // 5. Hook CDWAD_Open fallback @ 0x80054190 (`bne s1, zero, 0x800541F4` + delay slot `addiu s0, sp, 16`)
  patchExact(slusBuf, r2f(0x80054190), 0x16200018, jW(THPS1_ADDR.Entry_CdWadFallback), 'CDWAD_Open THPS1.WAD fallback @ 0x80054190');
  patchExact(slusBuf, r2f(0x80054194), 0x27B00010, 0x00000000, 'CDWAD_Open delay nop @ 0x80054194');

  // 6. Hook Career Functions (interleaved progression + ExtCareer for levels 11..19)
  patchExact(slusBuf, r2f(0x80025848), 0x00003021, jW(THPS1_ADDR.Entry_CareerCountMedals),    'Career_CountMedals @ 0x80025848');
  patchExact(slusBuf, r2f(0x8002584C), 0x00002821, 0x00000000,                                 'Career_CountMedals nop');
  patchExact(slusBuf, r2f(0x800258A0), 0x3C02800D, jW(THPS1_ADDR.Entry_CareerLevelIsOpenIn),  'Career_LevelIsOpen_Inner @ 0x800258A0');
  patchExact(slusBuf, r2f(0x800258A4), 0x8C426344, 0x00000000,                                 'Career_LevelIsOpen_Inner nop');
  patchExact(slusBuf, r2f(0x8002597C), 0x3C02800D, jW(THPS1_ADDR.Entry_CareerLevelIsOpenMod), 'Career_LevelIsOpen @ 0x8002597C');
  patchExact(slusBuf, r2f(0x80025980), 0x8C426344, 0x00000000,                                 'Career_LevelIsOpen nop');
  patchExact(slusBuf, r2f(0x800240D4), 0x27BDFFE8, jW(THPS1_ADDR.Entry_CareerHasGoal),        'Career_HasGoal @ 0x800240D4');
  patchExact(slusBuf, r2f(0x800240D8), 0xAFB00010, 0x00000000,                                 'Career_HasGoal nop');
  patchExact(slusBuf, r2f(0x8002413C), 0x00003021, jW(THPS1_ADDR.Entry_CareerCountLvlGoals),  'Career_CountLevelGoals @ 0x8002413C');
  patchExact(slusBuf, r2f(0x80024140), 0x00001821, 0x00000000,                                 'Career_CountLevelGoals nop');
  patchExact(slusBuf, r2f(0x800241BC), 0x27BDFFE8, jW(THPS1_ADDR.Entry_CareerCountCash),      'Career_CountCash @ 0x800241BC');
  patchExact(slusBuf, r2f(0x800241C0), 0x3C04800C, 0x00000000,                                 'Career_CountCash nop');
  patchExact(slusBuf, r2f(0x8002465C), 0x27BDFFE0, jW(THPS1_ADDR.Entry_CareerSetMedal),       'Career_SetMedal @ 0x8002465C');
  patchExact(slusBuf, r2f(0x80024660), 0xAFB00010, 0x00000000,                                 'Career_SetMedal nop');

  // Career_HasCashNode @ 0x80024EE0..0x80024EE4
  patchExact(slusBuf, r2f(0x80024EE0), 0x00102943, jW(THPS1_ADDR.Entry_CareerHasCashNode),    'Career_HasCashNode @ 0x80024EE0');
  patchExact(slusBuf, r2f(0x80024EE4), 0x3C03800D, 0x00000000,                                 'Career_HasCashNode nop');

  // Career_CollectCash bit set @ 0x80024F5C..0x80024F60
  patchExact(slusBuf, r2f(0x80024F5C), 0x00022143, jW(THPS1_ADDR.Entry_CareerCollectCashBit), 'Career_CollectCashBit @ 0x80024F5C');
  patchExact(slusBuf, r2f(0x80024F60), 0x00042080, 0x00000000,                                 'Career_CollectCashBit nop');

  // Career_GiveGoal bit set @ 0x800243A4..0x800243A8
  patchExact(slusBuf, r2f(0x800243A4), 0x2645000C, jW(THPS1_ADDR.Entry_CareerGiveGoalBit),    'Career_GiveGoalBit @ 0x800243A4');
  patchExact(slusBuf, r2f(0x800243A8), 0x00A03021, 0x00000000,                                 'Career_GiveGoalBit nop');

  // Career_SetAllGoalsBit @ 0x800245B8..0x800245BC
  patchExact(slusBuf, r2f(0x800245B8), 0x3C05800D, jW(THPS1_ADDR.Entry_CareerSetAllGoals),    'Career_SetAllGoals @ 0x800245B8');
  patchExact(slusBuf, r2f(0x800245BC), 0x8CA56270, 0x00000000,                                 'Career_SetAllGoals nop');

  // Restore Career_PrintGoalList @ 0x80025EE4..0x80025EEC to vanilla 10-goal loop (all THPS1 levels have full 10 goals!)
  patchExact(slusBuf, r2f(0x80025EE4), 0x2A82000A, 0x2A82000A, 'GoalList vanilla 10-goal slti @ 0x80025EE4', [jW(THPS1_ADDR.Entry_CompLoadBmp), jalW(THPS1_ADDR.Entry_CompLoadBmp)]);
  patchExact(slusBuf, r2f(0x80025EE8), 0x1440FFC4, 0x1440FFC4, 'GoalList vanilla 10-goal bne @ 0x80025EE8', [0x26520010]);
  patchExact(slusBuf, r2f(0x80025EEC), 0x26520010, 0x26520010, 'GoalList vanilla 10-goal addiu @ 0x80025EEC', [0x00000000]);

  // Competition Loading/Invite BMP hook @ 0x80022E2C (Chicago=14 -> t1comp0.bmp, Burnside=17 -> t1comp1.bmp, Roswell=19 -> t1comp2.bmp!)
  patchExact(slusBuf, r2f(0x80022E2C), 0x08008BE6, jW(THPS1_ADDR.Entry_CompLoadBmp), 'GoalList_Open THPS1 Comp BMP @ 0x80022E2C');
  patchExact(slusBuf, r2f(0x80022E30), 0x240500D2, 0x00000000,                       'GoalList_Open Comp BMP delay nop @ 0x80022E30');

  // Punchier CModel::KnockDown box/crate hit (8192 -> 12288) & bounce (8192 -> 11264) volume so box crash stands out over skater grunt!
  patchExact(slusBuf, r2f(0x80044318), 0x24052000, 0x24053000, 'CModel::KnockDown Hit SFX vol 8192->12288 @ 0x80044318');
  patchExact(slusBuf, r2f(0x80044A08), 0x24052000, 0x24052C00, 'CModel::KnockDown Bounce SFX vol 8192->11264 @ 0x80044A08');

  // ZERO-BLACK-SCREEN Instant Menu Transitions (ALL 21 Skaters, Roda Gigante -> CarSel -> PlaySel -> LevelSel -> GoalList -> Gameplay):
  //   - 0x8004E33C (inside Fade_Stop): NOP `jal 0x8002D69C` (ClearImage(0,0,512,512,0,0,0) that wiped both visible display
  //     framebuffers to solid black right before MainMenu, PlaySel, and LevelSel finished loading!). Boot/FMV/Gameplay callers
  //     of 0x8002D69C remain 100% untouched!
  //   - 0x80082B4C (CarSel->PlaySel), 0x8008332C (Frontend->SkateShop/Options), 0x80023110 (GoalList->Gameplay):
  //     NOP `jal Fade_Start` so the live menu stays crisp on screen until Frame 1 of the next screen flips cleanly in 1 VBlank!
  // Restore Fade_Start arg words if previously shortened, then NOP the 4 menu Fade_Start calls + Fade_Stop ClearScreen!
  patchExact(slusBuf, r2f(0x80082B48), 0x240400EC, 0x240400EC, 'Restore CarSel->PlaySel a0 @ 0x80082B48', [0x2404001C, 0x24040070]);
  patchExact(slusBuf, r2f(0x80083328), 0x240400EC, 0x240400EC, 'Restore Frontend->SubMenu a0 @ 0x80083328', [0x2404001C, 0x24040070]);
  patchExact(slusBuf, r2f(0x8002310C), 0x24040034, 0x24040034, 'Restore GoalList->Game a0 @ 0x8002310C', [0x24040012, 0x24040022]);
  patchExact(slusBuf, r2f(0x8004E33C), 0x0C00B5A7, 0x00000000, 'Fade_Stop NOP ClearScreen(0,0,0) -> ZERO black flash @ 0x8004E33C');
  patchExact(slusBuf, r2f(0x80082B4C), 0x0C0138C7, 0x00000000, 'CarSel->PlaySel NOP Fade_Start -> ZERO black screen @ 0x80082B4C');
  patchExact(slusBuf, r2f(0x8008332C), 0x0C0138C7, 0x00000000, 'Frontend->SubMenu NOP Fade_Start -> ZERO black screen @ 0x8008332C');
  patchExact(slusBuf, r2f(0x80023110), 0x0C0138C7, 0x00000000, 'GoalList->Gameplay NOP Fade_Start -> instant cut @ 0x80023110');
  // Keep fast Fade_Update speeds intact in case any other caller invokes Fade_Start (e.g., FMV/cheat/retry)
  patchExact(slusBuf, r2f(0x8004E564), 0x24020008, 0x24020020, 'Fade_Update Mode1 B-step 8->32 @ 0x8004E564');
  patchExact(slusBuf, r2f(0x8004E59C), 0x24020008, 0x24020020, 'Fade_Update Mode1 G/R-step 8->32 @ 0x8004E59C');
  patchExact(slusBuf, r2f(0x8004E5E0), 0x24A4FFA0, 0x24A4FFE8, 'Fade_Update Mode1 tail -96->-24 @ 0x8004E5E0');
  patchExact(slusBuf, r2f(0x8004E678), 0x24020008, 0x24020010, 'Fade_Update Mode2 RGB-step 8->16 @ 0x8004E678');
  patchExact(slusBuf, r2f(0x8004E69C), 0x24A4FFE0, 0x24A4FFF0, 'Fade_Update Mode2 tail -32->-16 @ 0x8004E69C');
  // Deferred single-resume of XA background music at VSync_Wait exit (universal across ALL menus & gameplay!)
  patchExact(slusBuf, r2f(0x8004E820), 0x03E00008, jW(0x800E3540), 'VSync_Wait tail-jump Entry_BurstXaResume @ 0x8004E820');

  // TURBO CDWAD ENGINE (Zero rotational-overshoot polling + 60 Hz GPU/SIO throttling + Pre-less RAM Burst):
  //   - 0x80054274: NOP redundant g_PreMgr!=0 guard in CDWAD_Read (g_IsPreFile @ 18968(gp) is already 0 unless PreMgr or TURBO_BURST hit!)
  //   - 0x80054440: immediately jump to 0x800543CC (zero g_CdState & g_FileOpen) on CdReadSync(1)==0 (delay slot writes bytesRead!)
  //   - 0x800544EC: NOP duplicate LoadingBar_Draw inside CDWAD_WaitIdle spin-loop
  //   - 0x80054504: NOP redundant trailing CDWAD_Poll after CDWAD_WaitIdle exits
  //   - 0x80022AAC: throttle LoadingBar_Draw GPU ClearImage to 60 Hz (eliminates 500x/frame GPU FIFO stalls!)
  //   - 0x800543DC: throttle Pad_Update inside CDWAD_Poll to 60 Hz (microsecond CdReadSync handoff!)
  patchExact(slusBuf, r2f(0x80054274), 0x1040000C, 0x00000000,                           'CDWAD_Read allow g_IsPreFile without PreMgr @ 0x80054274');
  patchExact(slusBuf, r2f(0x80054440), 0x00000000, jW(0x800543CC),                       'CDWAD_Poll instant idle on sync==0 @ 0x80054440');
  patchExact(slusBuf, r2f(0x800544EC), 0x0C008AAB, 0x00000000,                           'CDWAD_WaitIdle drop dup LoadingBar @ 0x800544EC');
  patchExact(slusBuf, r2f(0x80054504), 0x0C0150C3, 0x00000000,                           'CDWAD_WaitIdle drop extra Poll @ 0x80054504');
  patchExact(slusBuf, r2f(0x80022AAC), 0x3C02800D, jW(THPS1_ADDR.Entry_LoadingBarThrottle), 'LoadingBar_Draw 60Hz throttle j @ 0x80022AAC');
  patchExact(slusBuf, r2f(0x80022AB0), 0x8C42576C, 0x00000000,                           'LoadingBar_Draw 60Hz throttle nop @ 0x80022AB0');
  patchExact(slusBuf, r2f(0x800543DC), 0x0C01AE5E, jalW(THPS1_ADDR.Entry_CdPollPadThrottle), 'CDWAD_Poll Pad_Update 60Hz throttle @ 0x800543DC');

  // FAST_MENU ENGINE (Zero-Stall CarSel -> PlaySel -> LevelSel: Async Preload + VRAM Coalesce Guard + 27 KB ls_x.pre!):
  patchExact(slusBuf, r2f(0x80051298), 0x0C014537, jalW(THPS1_ADDR.Entry_VramCoalesceGuard),  'VRAM_FreeRect SkipCoalesce guard @ 0x80051298');
  patchExact(slusBuf, r2f(0x80082B18), 0x0C008D06, jalW(THPS1_ADDR.Entry_HookRunCarSel),      'CarSel Async Preload (2400..2536) @ 0x80082B18');
  patchExact(slusBuf, r2f(0x80082C10), 0x0C016A1F, jalW(THPS1_ADDR.Entry_HookLevelSelPre),    'LevelSel PreMgr_Load + ls_x.pre @ 0x80082C10');
  patchExact(slusBuf, r2f(0x80082C50), 0x0C016A5A, jalW(THPS1_ADDR.Entry_HookLevelSelUnload), 'LevelSel PreMgr_Unload + ls_x.pre @ 0x80082C50');

  // Pause Menu "View Goals" button visibility for THPS1 levels @ 0x8002D900 (jal in nop slot; nop @ 0x8002D904; original bne @ 0x8002D908 untouched!)
  patchExact(slusBuf, r2f(0x8002D900), 0x00000000, jalW(THPS1_ADDR.Entry_ShowGoalsBtn),        'PauseMenu ShowGoalsBtn jal @ 0x8002D900');
  patchExact(slusBuf, r2f(0x8002D904), 0x28420008, 0x00000000,                                 'PauseMenu ShowGoalsBtn delay nop @ 0x8002D904', [jalW(THPS1_ADDR.Entry_ShowGoalsBtn)]);

  // XA_GetLevelTrack @ 0x80038C98: clamp levelId to 0..15 so all 9 THPS1 levels play real COMPILED.XA songs!
  patchExact(slusBuf, r2f(0x80038C98), 0x04610002, 0x3063000F,                                 'XA_GetLevelTrack andi v1,v1,0xF @ 0x80038C98');
  patchExact(slusBuf, r2f(0x80038CA0), 0x24620007, 0x00000000,                                 'XA_GetLevelTrack nop @ 0x80038CA0');

  // Comp_CountMedals1 @ 0x8007C9BC -> unified Hook_CareerCountMedals & >= 3 check!
  patchExact(slusBuf, r2f(0x8007C9BC), 0x00003021, 0x00402021,                                 'Comp_CountMedals1 move a0,v0 @ 0x8007C9BC');
  patchExact(slusBuf, r2f(0x8007C9C0), 0x00002821, jalW(THPS1_ADDR.Entry_CareerCountMedals),   'Comp_CountMedals1 jal @ 0x8007C9C0');
  patchExact(slusBuf, r2f(0x8007C9C4), 0x2444000C, 0x00000000,                                 'Comp_CountMedals1 nop');
  patchExact(slusBuf, r2f(0x8007C9C8), 0x3C03800F, jW(0x8007CA0C),                             'Comp_CountMedals1 skip loop', [0x3C03800E]);
  patchExact(slusBuf, r2f(0x8007C9CC), 0x2463E00C, 0x00403021,                                 'Comp_CountMedals1 move a2,v0 (delay)', [0x2463600C]);
  patchExact(slusBuf, r2f(0x8007CA0C), 0x38C20003, 0x28C20003,                                 'Comp_CountMedals1 slti v0,a2,3 (>=3)');
  patchExact(slusBuf, r2f(0x8007CA14), 0x2C420001, 0x38420001,                                 'Comp_CountMedals1 xori v0,v0,1 (>=3)');

  // Comp_CountMedals2 @ 0x8007CA3C -> unified Hook_CareerCountGolds & >= 3 check!
  patchExact(slusBuf, r2f(0x8007CA3C), 0x00003021, 0x00402021,                                 'Comp_CountMedals2 move a0,v0 @ 0x8007CA3C');
  patchExact(slusBuf, r2f(0x8007CA40), 0x00002821, jalW(THPS1_ADDR.Entry_CareerCountGolds),    'Comp_CountMedals2 jal @ 0x8007CA40');
  patchExact(slusBuf, r2f(0x8007CA44), 0x2444000C, 0x00000000,                                 'Comp_CountMedals2 nop');
  patchExact(slusBuf, r2f(0x8007CA48), 0x3C03800F, jW(0x8007CA8C),                             'Comp_CountMedals2 skip loop', [0x3C03800E]);
  patchExact(slusBuf, r2f(0x8007CA4C), 0x2463E00C, 0x00403021,                                 'Comp_CountMedals2 move a2,v0 (delay)', [0x2463600C]);
  patchExact(slusBuf, r2f(0x8007CA8C), 0x38C20003, 0x28C20003,                                 'Comp_CountMedals2 slti v0,a2,3 (>=3)');
  patchExact(slusBuf, r2f(0x8007CA94), 0x2C420001, 0x38420001,                                 'Comp_CountMedals2 xori v0,v0,1 (>=3)');

  // Comp_EndPrizeMoney @ 0x8007D628, 0x8007D674, 0x8007D6D4 (Chicago/Burnside/Roswell medal prize money!)
  patchExact(slusBuf, r2f(0x8007D628), 0x00062840, jalW(THPS1_ADDR.Entry_CompPrizeAB),         'Comp_EndPrizeMoney Gold check @ 0x8007D628');
  patchExact(slusBuf, r2f(0x8007D62C), 0x01051821, 0x00062840,                                 'Comp_EndPrizeMoney sll a1,a2,1 (delay)');
  patchExact(slusBuf, r2f(0x8007D630), 0x9462000C, 0x00000000,                                 'Comp_EndPrizeMoney nop');
  patchExact(slusBuf, r2f(0x8007D674), 0x00062040, jalW(THPS1_ADDR.Entry_CompPrizeAB),         'Comp_EndPrizeMoney Silver check @ 0x8007D674');
  patchExact(slusBuf, r2f(0x8007D678), 0x01041021, 0x00062040,                                 'Comp_EndPrizeMoney sll a0,a2,1 (delay)');
  patchExact(slusBuf, r2f(0x8007D67C), 0x9442000C, 0x00000000,                                 'Comp_EndPrizeMoney nop');
  patchExact(slusBuf, r2f(0x8007D6D4), 0x00073040, jalW(THPS1_ADDR.Entry_CompPrizeC),          'Comp_EndPrizeMoney Bronze check @ 0x8007D6D4');
  patchExact(slusBuf, r2f(0x8007D6D8), 0x01061021, 0x00073040,                                 'Comp_EndPrizeMoney sll a2,a3,1 (delay)');
  patchExact(slusBuf, r2f(0x8007D6DC), 0x9444000C, 0x00000000,                                 'Comp_EndPrizeMoney nop');

  // Comp_InitPodium @ 0x8007E588..0x8007E590 (v0 = skaterProg, a1 = g_CurrentLevel -> v1 = levelFlags)
  patchExact(slusBuf, r2f(0x8007E588), 0x00052040, jalW(THPS1_ADDR.Entry_CompInitPodium),      'Comp_InitPodium @ 0x8007E588');
  patchExact(slusBuf, r2f(0x8007E58C), 0x00441021, 0x00000000,                                 'Comp_InitPodium nop1');
  patchExact(slusBuf, r2f(0x8007E590), 0x9443000C, 0x00000000,                                 'Comp_InitPodium nop2');

  // CCar::CCar vehicle model dispatch for THPS1 Streets SF (215 -> c_van, 216 -> c_cabl1; THPS2 levels untouched!)
  patchExact(slusBuf, r2f(0x80061A58), 0x0C0127A9, jalW(THPS1_ADDR.Entry_Car215_SetModel),     'CCar 215 c_bus/c_van @ 0x80061A58');
  patchExact(slusBuf, r2f(0x80061A70), 0x0C0127A9, jalW(THPS1_ADDR.Entry_Car216_SetModel),     'CCar 216 c_cable/c_cabl1 @ 0x80061A70');

  // Install Resident LevelSel Special Mode Code @ 0x800B92C0..0x800B943F (384 B in SLUS_010.66!)
  const lsSpecialBuf = assembleLevelSelSpecialCode();
  lsSpecialBuf.copy(slusBuf, r2f(THPS1_ADDR.LevelSelSpecialBase));
  // Hook PowerUp_Spawn Secret Tape (subtype 16) @ 0x80035E34 -> Entry_SecretGemSpawn (forwarded to Entry_SpecialSecretGemSpawn for ALL 10 Special Worlds 20..29!)
  // AND PowerUp_Collect Secret Tape @ 0x800367E4 -> Entry_SecretGemCollect (0x800E2FB4 -> Crash 3 Gem Fanfare SFX #02 GSh2A!)
  patchExact(slusBuf, r2f(0x80035E34), 0x0C0199EF, jalW(THPS1_ADDR.Entry_SecretGemSpawn),      'PowerUp_Spawn Secret 3D Gem/Relic @ 0x80035E34');
  patchExact(slusBuf, r2f(0x800367E4), 0x0C009149, jalW(0x800E2FB4),                            'PowerUp_Collect Secret 3D Gem SFX @ 0x800367E4');

  // Hook ALL 10 Crash 3 Special Worlds Gameplay (20..29):
  //   1. CCar::CCar model dispatch @ 0x800619FC -> spawns faithful 3D Crash 3 walking characters (c_cr20a..c_cr29d)!
  //   2. CCar::CheckCollision @ 0x800620AC -> zero-bail friendly interaction + Wumpa SFX on walking Crash 3 NPCs!
  //   3. CModel::KnockDown @ 0x800442E0 -> Evil Crash 3 Villains (shatterType=5) increment Goal G4 (5/5) + Crash 3 Smash SFX + flying tumble (zero bail)!
  patchExact(slusBuf, r2f(0x800619FC), 0x3C02800B, jW(THPS1_ADDR.Entry_SpecialCarDispatch),     'CCar::CCar Special Crash 3 Walker Dispatch @ 0x800619FC');
  patchExact(slusBuf, r2f(0x80061A00), 0x244241B8, 0x00000000,                                  'CCar::CCar Special Dispatch delay nop @ 0x80061A00');
  patchExact(slusBuf, r2f(0x800620AC), 0x96830038, jW(THPS1_ADDR.Entry_SpecialCarCollision),    'CCar::CheckCollision Special Friendly Zero-Bail @ 0x800620AC');
  patchExact(slusBuf, r2f(0x800620B0), 0x240200D7, 0x96830038,                                  'CCar::CheckCollision delay lhu v1,56(s4) @ 0x800620B0');
  patchExact(slusBuf, r2f(0x800442E0), 0x2483FFFF, jW(THPS1_ADDR.Entry_SpecialKnockDownG4),     'CModel::KnockDown Special Evil Villain G4 @ 0x800442E0');
  patchExact(slusBuf, r2f(0x800442E4), 0x2C620005, 0x2483FFFF,                                  'CModel::KnockDown delay addiu v1,a0,-1 @ 0x800442E4');

  // 3-Tier g_PrimEnd Headroom Guard (ZERO Heap shift; protects Skater, Walkers, Sky Dome, HUD & CPauseMenu 100%):
  //   - 0x80039F9C (RenderViewport entry) : reserve 14 KB (1P) / 10 KB (2P) before Static World (0x8003A074) draws
  //   - 0x8003A0E8 (RenderSkater entry)   : unlock +8.5 KB for Crash B. + Walkers + Dynamic + Sky Dome (5.5 KB stays for HUD/Pause)
  //   - 0x8003AB54 & 0x8003AB5C (HUD/UI)  : unlock full 100% real g_PrimEnd for HUD & CPauseMenu!
  patchExact(slusBuf, r2f(0x80039F9C), 0x0C0099EA, jalW(THPS1_ADDR.Entry_PrimGuardWorld),       'PrimEnd Guard World (reserve 14KB 1P / 10KB 2P) @ 0x80039F9C');
  patchExact(slusBuf, r2f(0x8003A0E8), 0x0C00402F, jalW(THPS1_ADDR.Entry_PrimGuardActors),      'PrimEnd Guard Actors/Sky (before RenderSkater, keep 5.5KB HUD/Pause) @ 0x8003A0E8');
  patchExact(slusBuf, r2f(0x8003AB54), 0x0C0193A0, jalW(THPS1_ADDR.Entry_PrimGuardHud1),        'PrimEnd Guard HUD1 (unlock 100%) @ 0x8003AB54');
  patchExact(slusBuf, r2f(0x8003AB5C), 0x0C01AFC3, jalW(THPS1_ADDR.Entry_PrimGuardHud2),        'PrimEnd Guard HUD2/Pause (unlock 100%) @ 0x8003AB5C');

  // Native PS1 GTE Forward Kinematics Retargeter for Crash B. 1:1:1 Cr10V[0] Rig (PlaySel + Gameplay 1P/2P!):
  //   - AnimRender #1 @ 0x80092DFC: jal Entry_CrashRetargetPose1; move a0, s0
  //   - AnimRender #2 @ 0x800935A4: jal Entry_CrashRetargetPose2; move a0, s1
  patchExact(slusBuf, r2f(0x80092DFC), 0x8E67003C, jalW(THPS1_ADDR.Entry_CrashRetargetPose1),   'AnimRender #1 Crash FK Retarget jal @ 0x80092DFC');
  patchExact(slusBuf, r2f(0x80092E00), 0x00000000, 0x02002021,                                  'AnimRender #1 Crash FK delay move a0,s0 @ 0x80092E00');
  patchExact(slusBuf, r2f(0x800935A4), 0x8E48003C, jalW(THPS1_ADDR.Entry_CrashRetargetPose2),   'AnimRender #2 Crash FK Retarget jal @ 0x800935A4');
  patchExact(slusBuf, r2f(0x800935A8), 0x00000000, 0x02202021,                                  'AnimRender #2 Crash FK delay move a0,s1 @ 0x800935A8');

  // Switch g_GapList (0x800D70A8) to g_Thps1GapList (0x800E7E60) on THPS1 levels 11..19 & guard 11-level Gap Checklist!
  patchExact(slusBuf, r2f(0x80083848), 0x3C02800C, jalW(THPS1_ADDR.Entry_SetGapList),          'Game_StartLevel SetGapList jal @ 0x80083848');
  patchExact(slusBuf, r2f(0x8008384C), 0x2442C52C, 0x00000000,                                 'Game_StartLevel SetGapList delay nop @ 0x8008384C');
  patchExact(slusBuf, r2f(0x80024CD4), 0x0C0092B9, jalW(THPS1_ADDR.Entry_GapChecklistGuard),   'Career_GapAward_Start GapChecklistGuard @ 0x80024CD4');

  // Hook all 6 .TRG SecretFlagSet / SecretFlagGet / TrigHasGoal sites so THPS1 secret areas (levels 11..19)
  // read/write g_ExtCareer.secretFlags & levelFlags cleanly without overflowing SCareerSkater!
  // Block 1 (0x80046F20..0x80046FEC):
  patchExact(slusBuf, r2f(0x80046F20), 0x24420020, jalW(THPS1_ADDR.Entry_SecretFlagSet),       'TRG SecretFlagSet1 jal @ 0x80046F20');
  patchExact(slusBuf, r2f(0x80046F24), 0x00451021, 0x00402021,                                 'TRG SecretFlagSet1 move a0,v0 (delay)');
  patchExact(slusBuf, r2f(0x80046F88), 0x00000000, jalW(THPS1_ADDR.Entry_SecretFlagGet),       'TRG SecretFlagGet1 jal @ 0x80046F88');
  patchExact(slusBuf, r2f(0x80046F8C), 0x00451021, 0x00402021,                                 'TRG SecretFlagGet1 move a0,v0 (delay)');
  patchExact(slusBuf, r2f(0x80046F90), 0x90420020, 0x90420000,                                 'TRG SecretFlagGet1 lbu v0,0(v0)');
  patchExact(slusBuf, r2f(0x80046FE0), 0x00000000, 0x00402021,                                 'TRG TrigHasGoal1 move a0,v0 @ 0x80046FE0');
  patchExact(slusBuf, r2f(0x80046FE4), 0x00031840, jalW(THPS1_ADDR.Entry_TrigHasGoal),         'TRG TrigHasGoal1 jal @ 0x80046FE4');
  patchExact(slusBuf, r2f(0x80046FE8), 0x00431021, 0x00602821,                                 'TRG TrigHasGoal1 move a1,v1 (delay)');
  patchExact(slusBuf, r2f(0x80046FEC), 0x8444000C, 0x00402021,                                 'TRG TrigHasGoal1 move a0,v0');
  // Block 2 (0x8004D91C..0x8004DA08):
  patchExact(slusBuf, r2f(0x8004D91C), 0x24420020, 0x3C05800D,                                 'TRG SecretFlagSet2 lui a1,0x800D @ 0x8004D91C');
  patchExact(slusBuf, r2f(0x8004D920), 0x3C05800D, 0x8CA56270,                                 'TRG SecretFlagSet2 lw a1,25200(a1)');
  patchExact(slusBuf, r2f(0x8004D924), 0x8CA56270, jalW(THPS1_ADDR.Entry_SecretFlagSet),       'TRG SecretFlagSet2 jal');
  patchExact(slusBuf, r2f(0x8004D928), 0x24030001, 0x00402021,                                 'TRG SecretFlagSet2 move a0,v0 (delay)');
  patchExact(slusBuf, r2f(0x8004D92C), 0x00451021, 0x24030001,                                 'TRG SecretFlagSet2 addiu v1,zero,1');
  patchExact(slusBuf, r2f(0x8004D984), 0x00000000, jalW(THPS1_ADDR.Entry_SecretFlagGet),       'TRG SecretFlagGet2 jal @ 0x8004D984');
  patchExact(slusBuf, r2f(0x8004D988), 0x00451021, 0x00402021,                                 'TRG SecretFlagGet2 move a0,v0 (delay)');
  patchExact(slusBuf, r2f(0x8004D98C), 0x90420020, 0x90420000,                                 'TRG SecretFlagGet2 lbu v0,0(v0)');
  patchExact(slusBuf, r2f(0x8004D9FC), 0x00000000, 0x00402021,                                 'TRG TrigHasGoal2 move a0,v0 @ 0x8004D9FC');
  patchExact(slusBuf, r2f(0x8004DA00), 0x00031840, jalW(THPS1_ADDR.Entry_TrigHasGoal),         'TRG TrigHasGoal2 jal @ 0x8004DA00');
  patchExact(slusBuf, r2f(0x8004DA04), 0x00431021, 0x00602821,                                 'TRG TrigHasGoal2 move a1,v1 (delay)');
  patchExact(slusBuf, r2f(0x8004DA08), 0x8444000C, 0x00402021,                                 'TRG TrigHasGoal2 move a0,v0');

  // Right-size Level Select preview .STR buffers (g_MovieTable[4..15]: STATIC..EDITOR):
  //   All 11 on-disc preview .STRs (5,005 total frames audited!) are 176x48 @ 15fps silent streams,
  //   exactly 5 sectors/frame (10 KB/frame), with absolute peak MDEC VLC output = 15,876 B (PHILLY.STR).
  //   - vlcBufSize (+16): 33,792 -> 16,896 B (+1,020 B safety margin above worst frame, saves 33 KB across 2x buffers)
  //   - ringSec    (+20):     48 ->     16 sectors (32 KB = 3.2 full frames lookahead, saves 64 KB)
  //   Total Movie_AllocBuffers drops 182.8 KB -> 81.5 KB (-101.3 KB!), leaving ~85.8 KB contiguous in Heap[1]
  //   so background FileIO pre-loads (66 KB) coexist simultaneously with looping preview videos with +20 KB free!
  for (let m = 4; m <= 15; m++) {
    const vlcRam  = 0x800C1CB4 + m * 36 + 16;
    const ringRam = 0x800C1CB4 + m * 36 + 20;
    patchExact(slusBuf, r2f(vlcRam),  33792, 16896, `g_MovieTable[${m}].vlcBufSize 33792->16896`);
    patchExact(slusBuf, r2f(ringRam),    48,    10, `g_MovieTable[${m}].ringSec 48->10`, [20, 16]);
  }

  // --- B. Patch levelsel.bin (WAD[33]) AND its uncompressed copy in levelsel.pre (WAD[47] + 0x18)! ---
  console.log('\n=== Aplicando Patches Cirurgicos em levelsel.bin + levelsel.pre ===');
  const lsOff = hedBuf.readUInt32LE(33 * 12 + 4);
  const lsSz  = hedBuf.readUInt32LE(33 * 12 + 8);
  const lsPreOff = hedBuf.readUInt32LE(47 * 12 + 4) + 0x18;
  const lsRelOff = hedBuf.readUInt32LE(34 * 12 + 4);
  const lsRelSz  = hedBuf.readUInt32LE(34 * 12 + 8);
  const lsOrig = origWad.subarray(lsOff, lsOff + lsSz);
  const lsRelSet = parseRelOffsets(origWad.subarray(lsRelOff, lsRelOff + lsRelSz));

  // Verify levelsel.pre + 0x18 matches levelsel.bin verbatim in original backup
  if (!origWad.subarray(lsPreOff, lsPreOff + lsSz).equals(lsOrig)) {
    throw new Error('levelsel.pre + 0x18 does not match levelsel.bin in original backup!');
  }

  const lsMod = Buffer.from(lsOrig);

  function patchLs(off, origVal, newVal, desc) {
    if (lsRelSet.has(off)) {
      console.log(`  [WARN-REL-CHK] levelsel +0x${off.toString(16)} (${desc}) appeared in raw .rel scan (verifying non-relocated imm)`);
    }
    patchExact(lsMod, off, origVal, newVal, `levelsel +0x${off.toString(16)} ${desc}`);
  }

  // 1. Relocate all 13 g_LevelTable references in levelsel.bin -> 0x800EE000
  const lsRelocs = relocateLevelTableRefs(lsMod, lsOrig, 0, lsOrig.length, 'levelsel.bin');
  if (lsRelocs !== 13) throw new Error(`Expected 13 g_LevelTable relocs in levelsel.bin, got ${lsRelocs}`);

  // 2. Expand CLevelRend (300 -> 480 B, sprites[30] @ +300 -> +420) & hook Instant On-Demand CD-ROM Loader!
  patchLs(0x0970, 0x2404012C, 0x240401E0, 'CLevelRend new(300 -> 480)');
  // Skip FileIO_Kick (+0x0ABC) because our on-demand CdRead loader already uploaded active BMPs synchronously;
  // calling FileIO_Kick on an empty queue unconditionally sets active=1 and reads stale playsel ring entries!
  patchLs(0x0ABC, 0x0C0168EE, 0x00000000, 'LevelSel::ctor skip empty FileIO_Kick');
  patchLs(0x287C, 0x263400CC, 0x2634012C, 'CLevelRend sprites +204->+300 (ctor)');
  patchLs(0x28B0, 0x2A62000B, 0x2A62000D, 'CLevelRend ctor loop 11->13 (modulo-13 pool for 30 levels!)');
  // Tighten initial preview video countdown (32 -> 10 frames = 0.16s) so bottom FMV starts smoothly right away!
  patchLs(0x2AD4, 0x24030020, 0x2403000A, 'CLevelRend init video delay 32->10 frames');
  // At +0x2AF8: jal Entry_LevelSelFastRend (keeps delay slot +0x2AFC `sw v1, 296(s1)`!) then `b +0x2B7C` (skip 30 FileIO queues!)
  patchLs(0x2AF8, 0x0C0167FF, jalW(THPS1_ADDR.Entry_LevelSelFastRend), 'CLevelRend jal FastRend');
  patchLs(0x2B00, 0x263500F8, 0x1000001E, 'CLevelRend b +0x2B7C (+30 words)');
  patchLs(0x2B04, 0x27B30050, 0x00000000, 'CLevelRend delay nop');
  patchLs(0x2BE4, 0x265000CC, 0x2650012C, 'CLevelRend dtor +204->+300');
  patchLs(0x2C14, 0x2A22000B, 0x2A22000D, 'CLevelRend dtor loop 11->13 (exact free!)');
  patchLs(0x2DA0, 0x8C4400CC, 0x8C44012C, 'CLevelRend draw +204->+300');
  // Skip now-unused FileIO async polling loop in CLevelRend::Update State 0 (+0x2EA0 -> b +0x2F18)!
  patchLs(0x2EA0, 0x00009821, 0x1000001D, 'CLevelRend::Update skip async poll -> +0x2F18');
  patchLs(0x2EA4, 0x269200CC, 0x00000000, 'CLevelRend::Update delay nop');
  patchLs(0x3048, 0x269000CC, 0x2690012C, 'CLevelRend swap +204->+300');

  // 3. Expand CLevelMap (624 -> 800 B, sprites[30] @ +624 -> +744) & hook Instant On-Demand CD-ROM Loader!
  patchLs(0x09B8, 0x24040270, 0x24040320, 'CLevelMap new(624 -> 800)');
  patchLs(0x32B0, 0x265401E8, 0x26540270, 'CLevelMap sprites +488->+624 (ctor)');
  patchLs(0x3314, 0x2A22000B, 0x2A22000D, 'CLevelMap ctor loop 11->13 (modulo-13 pool for 30 levels!)');
  // At +0x343C: jal Entry_LevelSelFastMap (keeps delay slot +0x3440 `sw zero, 620(s2)`!) then `b +0x34BC` (skip 30 FileIO queues!)
  patchLs(0x343C, 0x0C0167FF, jalW(THPS1_ADDR.Entry_LevelSelFastMap), 'CLevelMap jal FastMap');
  patchLs(0x3444, 0x26550224, 0x1000001D, 'CLevelMap b +0x34BC (+29 words)');
  patchLs(0x3448, 0x27B40050, 0x00000000, 'CLevelMap delay nop');
  patchLs(0x351C, 0x265001E8, 0x26500270, 'CLevelMap dtor +488->+624');
  patchLs(0x3554, 0x2A22000B, 0x2A22000D, 'CLevelMap dtor loop 11->13 (exact free!)');
  // Skip now-unused FileIO async polling loop in CLevelMap::Update (+0x3630 -> b +0x36C0)!
  patchLs(0x3630, 0x3C04800D, 0x10000023, 'CLevelMap::Update skip async poll -> +0x36C0');
  patchLs(0x3634, 0x8C8474E4, 0x00000000, 'CLevelMap::Update delay nop');
  patchLs(0x36CC, 0x268501E8, 0x26850270, 'CLevelMap draw1 +488->+624');
  patchLs(0x3724, 0x8C6401E8, 0x8C640270, 'CLevelMap draw2 +488->+624');
  patchLs(0x3728, 0x0C017621, jalW(THPS1_ADDR.SpecialHooksBase + 0x38), 'CLevelMap SafeMapUpload (zero VRAM_AllocNode leak on mod-13!)');
  patchLs(0x3818, 0x268501E8, 0x26850270, 'CLevelMap draw3 +488->+624');
  patchLs(0x3844, 0x0C0176A5, jalW(THPS1_ADDR.SpecialHooksBase + 0x40), 'CLevelMap SafeMapUnload (preserve active mod-13 sprite!)');
  patchLs(0x3BBC, 0x8C4401E8, 0x8C440270, 'CLevelMap draw4 +488->+624');
  patchLs(0x3C00, 0x8C4401E8, 0x8C440270, 'CLevelMap draw5 +488->+624');

  // 4. Hook MoveCursor (+0x12A8..+0x131C) -> interleaved Normal carousel (0..19) + Special Levels Mode (20)!
  //    At +0x12A8: jal Entry_LevelSelMoveCursor; nop; beq zero, zero, +0x1320; nop
  patchLs(0x12A8, 0x3C02800E, jalW(THPS1_ADDR.Entry_LevelSelMoveCursor), 'MoveCursor interleaved jal');
  patchLs(0x12AC, 0x8C428278, 0x00000000, 'MoveCursor nop');
  patchLs(0x12B0, 0x00000000, 0x1000001B, 'MoveCursor b +0x1320 (relative +27 words)');
  patchLs(0x12B4, 0x00521021, 0x00000000, 'MoveCursor delay nop');

  // 4B. Hook D-Pad DOWN/UP Special Levels toggle (+0x0DF0..+0x0DF8) + CAP sub-menu 196(s2) prompt restore (+0x10FC / +0x11E4)!
  patchLs(0x0DF0, 0x260308FC, jalW(THPS1_ADDR.Entry_LevelSelUpDown),       'LevelSel PAD_DOWN/UP Special Levels jal');
  patchLs(0x0DF4, 0x90620031, 0x260308FC,                                  'LevelSel delay addiu v1,s0,2300 (0x800C08FC)');
  patchLs(0x0DF8, 0x00000000, 0x00000000,                                  'LevelSel R3000A load-delay nop for PAD_CROSS v0');
  // CAP sub-menu enter (+0x10FC..+0x1104): restore 196(s2) -> (67, 220) + "SELECT" (Mode 4 in LevelSelPromptCfg3!)
  patchLs(0x10FC, 0x8E4500C4, 0x8E4400C4,                                  'CAP enter lw a0,196(s2)');
  patchLs(0x1100, 0x240300DC, jalW(THPS1_ADDR.Entry_LevelSelUpdatePrompt), 'CAP enter jal UpdatePrompt');
  patchLs(0x1104, 0xACA30008, 0x24050004,                                  'CAP enter delay addiu a1,zero,4 (CAP SELECT)');
  // CAP sub-menu exit (+0x11E4..+0x11EC): restore 196(s2) -> (142, 201) + "CIMA: THPS1 - BAIXO: ESPECIAIS" (Mode 1 = THPS2!)
  patchLs(0x11E4, 0x8E4600C4, 0x8E4400C4,                                  'CAP exit lw a0,196(s2)');
  patchLs(0x11E8, 0x24030104, jalW(THPS1_ADDR.Entry_LevelSelUpdatePrompt), 'CAP exit jal UpdatePrompt');
  patchLs(0x11EC, 0xACC30008, 0x24050001,                                  'CAP exit delay addiu a1,zero,1 (THPS2 prompt)');

  // 5. Patch IsLevelUnlocked (+0x3128): route ALL levels 0..19 straight to Career_LevelIsOpen (0x8002597C)!
  patchLs(0x3124, 0x10400009, 0x00000000, 'IsLevelUnlocked skip loop1');
  patchLs(0x3128, 0x2A220008, 0x00000000, 'IsLevelUnlocked skip <8 check');
  patchLs(0x312C, 0x14400007, 0x00000000, 'IsLevelUnlocked fallthrough -> jal 0x8002597c');

  // 6. Hook ShowPct (+0x121C..+0x1220) so ALL 19 career levels (0..9, 11..19) show their % badge cleanly!
  patchLs(0x121C, 0x28420008, jalW(THPS1_ADDR.Entry_LevelSelShowPct), 'LevelSel ShowPct jal');
  patchLs(0x1220, 0x38420001, 0x00000000,                             'LevelSel ShowPct delay nop');

  // 7. Hook LevelSelPct (+0x13F8..+0x1478): on entry v0=skaterProg, a3=levelId, a0=isComp -> a2=pct, branch to +0x147C!
  //    +0x13F8: move a2, a0 (isComp)
  //    +0x13FC: move a0, v0 (skaterProg)
  //    +0x1400: jal Entry_LevelSelPct
  //    +0x1404: move a1, a3 (levelId, delay slot)
  //    +0x1408: beq zero, zero, +0x147C (+28 words)
  //    +0x140C: move a2, v0 (delay slot: a2 = pct!)
  patchLs(0x13F8, 0x1080001A, 0x00803021, 'LevelSelPct move a2, a0 (isComp)');
  patchLs(0x13FC, 0x00003021, 0x00402021, 'LevelSelPct move a0, v0 (skaterProg)');
  patchLs(0x1400, 0x2444000C, jalW(THPS1_ADDR.Entry_LevelSelPct), 'LevelSelPct jal');
  patchLs(0x1404, 0x00881021, 0x00E02821, 'LevelSelPct move a1, a3 (levelId)');
  patchLs(0x1408, 0x94450000, 0x1000001C, 'LevelSelPct b +0x147C (+28 words)');
  patchLs(0x140C, 0x00000000, 0x00403021, 'LevelSelPct move a2, v0 (pct)');

  // 8. Disable silent bottom preview .STR (+0x2F7C: b +0x2FC0 = 0x10000010) so single-laser CD-ROM never steals
  //    bandwidth from Quad-XA music (THPS1/THPS2/THPS3/Crash 3) in Level Select; static rend BMPs display instantly!
  patchLs(0x2F7C, 0x10800010, 0x10000010, 'CLevelRend disable silent preview FMV for uninterrupted CD-XA music');
  // 8B. Hook CLevelSel::Draw (+0x0CAC: jal 0x8008807C, $s2 = CLevelSel* this, skipped automatically when CAP popup open!)
  //     -> renders centered dynamic top game title ("Tony Hawk's Pro Skater", "Tony Hawk's Pro Skater 2",
  //        "Tony Hawk's Pro Skater 3", "Especial: Crash Warped") via s2font1.fnt (this + 900)!
  patchLs(0x0CAC, 0x0C02201F, jalW(0x800F3850), 'CLevelSel::Draw dynamic top game header @ +0x0CAC');
  // 8C. Hook CLevelSel Medal Box (+0x4614..+0x4620) & Earned Cash (+0x475C..+0x4764) per active campaign tier!
  patchLs(0x4614, 0x8E820000, jalW(0x800F3898), 'CLevelSel MedalBox per-tier medals @ +0x4614');
  patchLs(0x4618, 0x00000000, 0x00000000,       'CLevelSel MedalBox delay nop @ +0x4618');
  patchLs(0x461C, 0x10400022, 0x10000026,       'CLevelSel MedalBox b +0x46B8 @ +0x461C');
  patchLs(0x4620, 0x00138040, 0x00000000,       'CLevelSel MedalBox branch delay nop @ +0x4620');
  patchLs(0x475C, 0x00408821, jalW(0x800F38A0), 'CLevelSel per-tier earned cash @ +0x475C');
  patchLs(0x4760, 0x8E040024, 0x00408821,       'CLevelSel delay move s1, v0 @ +0x4760');
  patchLs(0x4764, 0x8E250004, 0x8E040024,       'CLevelSel lw a0, 36(s0) @ +0x4764');
  // 9. Unload 27 KB ls_x.pre (s2font3 + s2win4 + s2medal1..3) right after CLevelSelect::ctor finishes (BEFORE Frame 1!)
  patchLs(0x0154, 0x0C01ACE6, jalW(THPS1_ADDR.Entry_LevelSelInitDone), 'LevelSel post-init unload 27KB ls_x.pre @ +0x0154');

  // Write patched levelsel.bin to BOTH WAD[33] AND levelsel.pre (WAD[47] + 0x18)!
  // Also append s2arrow8.bmp (248 B) & s2arrow9.bmp (248 B) into levelsel.pre's 1,400 B free slack (281,224 -> 281,760 B,
  // SAME 138 sectors, 0 offset shift!) so s2arrow8/9 load in 0.00f with ZERO backward seek and ZERO Heap[1] fragmentation!
  lsMod.copy(wadBuf, lsOff);
  lsMod.copy(wadBuf, lsPreOff);
  const origHed = fs.readFileSync(ORIG_HED_PATH);
  const lpBase = hedBuf.readUInt32LE(47 * 12 + 4);
  const lpOrigSz = origHed.readUInt32LE(47 * 12 + 8);
  const lpSlotSz = origHed.readUInt32LE(48 * 12 + 4) - lpBase;
  const a8Off = origHed.readUInt32LE(477 * 12 + 4), a8Sz = origHed.readUInt32LE(477 * 12 + 8);
  const a9Off = origHed.readUInt32LE(476 * 12 + 4), a9Sz = origHed.readUInt32LE(476 * 12 + 8);
  const a8Data = origWad.subarray(a8Off, a8Off + a8Sz);
  const a9Data = origWad.subarray(a9Off, a9Off + a9Sz);
  const packPreItem = (name, data) => {
    const nLen = (name.length + 1 + 3) & ~3;
    const dLen = (data.length + 3) & ~3;
    const out = Buffer.alloc(nLen + 4 + dLen, 0);
    out.write(name, 0, 'ascii');
    out.writeUInt32LE(data.length >>> 0, nLen);
    data.copy(out, nLen + 4);
    return out;
  };
  const extraPre = Buffer.concat([packPreItem('s2arrow8.bmp', a8Data), packPreItem('s2arrow9.bmp', a9Data)]);
  const lpNewSz = lpOrigSz + extraPre.length;
  if (lpNewSz > lpSlotSz) throw new Error(`levelsel.pre overflow: ${lpNewSz} > ${lpSlotSz}`);
  wadBuf.writeUInt32LE(22, lpBase); // 20 -> 22 archived files!
  extraPre.copy(wadBuf, lpBase + lpOrigSz);
  hedBuf.writeUInt32LE(lpNewSz >>> 0, 47 * 12 + 8);
  console.log(`  [OK] levelsel.bin atualizado em WAD[33] (0x${lsOff.toString(16)}) e levelsel.pre (0x${lsPreOff.toString(16)}, +s2arrow8/9 -> ${lpNewSz}/${lpSlotSz} B, mesmos 138 setores!)`);

  // --- C. Patch options.bin (WAD[37]) & remaining 5 frontend overlays (zero refs left to 0x800B8444..9437!) ---
  console.log('\n=== Aplicando Relocacao g_LevelTable + Hook IsMovieUnlocked em options.bin e Overlays de Frontend ===');
  const optOff = hedBuf.readUInt32LE(37 * 12 + 4);
  const optSz  = hedBuf.readUInt32LE(37 * 12 + 8);
  const optOrig = origWad.subarray(optOff, optOff + optSz);
  const optMod = Buffer.from(optOrig);
  const optRelocs = relocateLevelTableRefs(optMod, optOrig, 0, optOrig.length, 'options.bin');
  if (optRelocs !== 8) throw new Error(`Expected 8 g_LevelTable relocs in options.bin, got ${optRelocs}`);
  // Position-independent IsMovieUnlocked hook (+0x64E8..+0x64F8) for THPS1/THPS3 movies (uType 7..10) & Crash B. Slot 20!
  patchExact(optMod, 0x64E8, 0x30A3FFFF, 0xAFBF0014, 'options.bin +0x64E8 sw ra, 20(sp)');
  patchExact(optMod, 0x64EC, 0x2C620007, 0xAFB00010, 'options.bin +0x64EC sw s0, 16(sp)');
  patchExact(optMod, 0x64F0, 0xAFBF0014, jalW(0x800F3878), 'options.bin +0x64F0 jal Entry_OptionsIsMovieUnlocked');
  patchExact(optMod, 0x64F4, 0x10400060, 0x30A3FFFF, 'options.bin +0x64F4 delay andi v1, a1, 0xffff');
  patchExact(optMod, 0x64F8, 0xAFB00010, 0x1040005F, 'options.bin +0x64F8 beq v0, zero, +0x6678');
  optMod.copy(wadBuf, optOff);
  console.log(`  [OK] options.bin atualizado em WAD[37] (0x${optOff.toString(16)})`);

  // Relocate the 1 remaining g_LevelTable ref (0x800B8450 -> 0x800E600C) in each frontend overlay so
  // 0x800B8444..0x800B943F is 100% dead & safely reusable for Crash B. (Slot 20)!
  for (const [idx, nm, preIdx] of [
    [35, 'multisel.bin', null],
    [39, 'equipsel.bin', 48],
    [41, 'tricksel.bin', null],
    [61, 'playsel.bin',  null],
    [67, 'creedit.bin',  null],
  ]) {
    const o = hedBuf.readUInt32LE(idx * 12 + 4);
    const s = hedBuf.readUInt32LE(idx * 12 + 8);
    const origOv = origWad.subarray(o, o + s);
    // Start from live wadBuf slice to preserve any existing voice/fade patches (e.g. playsel.bin)!
    const modOv = Buffer.from(wadBuf.subarray(o, o + s));
    const n = relocateLevelTableRefs(modOv, origOv, 0, origOv.length, nm);
    if (n !== 1) throw new Error(`Expected 1 g_LevelTable reloc in ${nm}, got ${n}`);
    modOv.copy(wadBuf, o);
    if (preIdx !== null) {
      const preOff = hedBuf.readUInt32LE(preIdx * 12 + 4) + 0x18;
      modOv.copy(wadBuf, preOff);
    }
  }
}

module.exports = {
  THPS1_ADDR,
  DISPLAY_ORDER,
  SLOT_OF_LEVEL,
  UNLOCK_REQS,
  THPS1_DEFS,
  THPS1_GAPS,
  buildThps1ResidentBlock,
  assembleFastMenuCode,
  assembleCrashMusicAndLevelSel3Code,
  applyThps1EnginePatches,
};
