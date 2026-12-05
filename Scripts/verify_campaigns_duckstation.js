#!/usr/bin/env node
'use strict';

/**
 * Automated Live PS1 Hardware / DuckStation GDB Verification Suite
 * Validates 100% Campaign Isolation (THPS1 / THPS2 / THPS3), PlaySel L1/R1 Cyclic
 * Medal Selector (1P + 2P + 21 Skaters + VRAM PNGs), Independent Videos + Options->Movies
 * gating, Options->Credits vs Post-Campaign Credits, Skip vs Natural EOF, and Full
 * Post-3rd-Medal Ending Flow (Podium -> Video -> Game-Specific Credits -> Ferris Wheel -> Gameplay).
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DS_EXE = 'C:/Users/Wagner Oliveira/AppData/Local/Programs/DuckStation/duckstation-qt-x64-ReleaseLTCG.exe';
const DS_DIR = 'C:/Users/Wagner Oliveira/AppData/Local/DuckStation';
const INI_PATH = path.join(DS_DIR, 'settings.ini');
const GAME_INI_PATH = path.join(DS_DIR, 'gamesettings', 'SLUS-01066.ini');
const CUE_PATH = path.join(ROOT, 'build', 'THPS2_MOD.cue');
const QA_OUT_DIR = path.join(ROOT, 'build', '_duckstation_qa');
const GDB_PORT = 23457;

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// PS1 Active-High Pad Bitmask (matching Pad_Update @ 0x8006BA40..0x8006BA54: ~((b2<<8)|b3))
const PAD = {
  L2:       0x0001,
  R2:       0x0002,
  L1:       0x0004,
  R1:       0x0008,
  TRIANGLE: 0x0010,
  CIRCLE:   0x0020,
  CROSS:    0x0040,
  SQUARE:   0x0080,
  SELECT:   0x0100,
  START:    0x0800,
  UP:       0x1000,
  RIGHT:    0x2000,
  DOWN:     0x4000,
  LEFT:     0x8000,
};

// Key Resident RAM Addresses & Engine Entrypoints
const RAM = {
  NewHeapStartPtr:      0x800E2674,
  MovieTablePtr:        0x800D8014,
  ExtMovieTable:        0x800F6B70,
  BailsThps2Flag:       0x800D55EC,
  PanelState:           0x800D5600, // 11796($gp): 0 while skating heat; 19/20/22/23/24/36 during Judges/Standings/Podium!
  EndRunMenuOpen:       0x800D5620, // 11828($gp): 0 while skating heat, 1 while Standings/Podium modal open!
  PostGameAction:       0x800D5770,
  CurrentLevel:         0x800D6270,
  LoopExitCode:         0x800D6320,
  PendingEndingMovie:   0x800D6400,
  AfterMovieAction:     0x800D6404,
  TimerRunning:         0x800D6474,
  RunTimerTicks:        0x800D6478,
  LevelPsxPtr:          0x800D77B4,
  CreditsReturnToWheel: 0x800D821C,
  PendingCredits:       0x800D826C,
  SelectedLevel:        0x800D8278, // g_SelectedLevel (-32136 @ 0x800E0000) used by levelsel.bin!
  FrontEndState:        0x800D8394,
  GameMode:             0x800D839C,
  TwoPlayerFlag:        0x800D83A4,
  RawPadBuf:            0x800C0C18,

  CareerSkaters0:       0x800BA78C, // 20 * 228 B
  CrashCareer20:        0x800B85C4, // 228 B
  CrashExtCareer20:     0x800B86D8, // 100 B
  ExtCareer0:           0x800E9700, // 20 * 100 B (THPS1 11..19)
  Thps3Career:          0x800E715C, // 9 * 21 * 12 B (THPS3 30..38)
  OldCrashMusState:     0x800EDF08, // Quad-XA state (+0 active: 1=Crash, 2=THPS3, 3=THPS1, 4=THPS2)

  CampaignVidUnlocks:   0x800F279C, // u8[24]
  PlaySelMedalTab:      0x800F27B4, // u32 (0=THPS1, 1=THPS2, 2=THPS3)
  ActiveCreditsGame:    0x800F27B8, // u32 (0=THPS2, 1=THPS1, 3=THPS3)
  TabLabelBuf:          0x800F27BC, // char[16] ("THPS1 0/3")
  CampaignTelemetry:    0x800F27CC, // { u32 l1Cnt, r1Cnt, lastMovie, creditsCnt }
  GameCash:             0x800F27DC, // u32[3][24]

  // Callable Engine Functions
  FN_FlushCache:        0x800AF500,
  FN_MemNew:            0x800392B0, // Mem_New(size)
  FN_TrickDbCtor:       0x800888B8, // CTrickDatabase::CTrickDatabase(this)
  FN_CareerInitAll:     0x80023598, // Career_InitAll() -> resets all 20 skaters + calls Entry_CareerResetExt @ 0x80023988!
  FN_CareerResetExt:    0x800EA0C8, // Entry_CareerResetExt -> Thps3_CareerResetAux39
  FN_CareerResetSkater: 0x80026F04, // Career_ResetSkater(skaterIdx, pTrickDb) -> hooks Thps3_ResetSingleSkaterAux @ 0x80026F34!
  FN_EndRunPause:       0x800E3828, // Entry_EndRunPause -> 0x8002FD68 -> 0x8002FCA0 (ends active Competition Heat -> Judges' Scores!)
  FN_LevelIsOpenIn39:   0x800EA010, // (levelId, skaterProg) -> 0|1
  FN_LevelSelPct39:     0x800EA080, // (skaterProg, levelId, isComp) -> 0..100
  FN_SetSelectedSkater: 0x8008AD68, // (skaterIdx, playerIdx)

  // Uncached KSEG1 Pad + RPC Mailbox in Unused 848 B Resident Gap (0x800F2900..0x800F2C4F < Thps3GapList 0x800F2C50!)
  PadHookSite:          0x8006BA1C, // jal 0x8006B6D8 inside Pad_Update (patched BEFORE Pad_Update ever runs!)
  DispBase:             0x800F2900, // 240 B dispatcher
  BP_PadSeqDone:        0x800F29E0, // KSEG0 leaf stub (+224) hit when padReleaseFrames reaches 0
  BP_RpcDone:           0x800F29E8, // KSEG0 leaf stub (+232) hit when rpcTrigger completes
  MailboxBase:          0x800F2A00, // 24 B: +0 rpcTrig, +4 rpcRet, +8 holdF, +12 relF, +16 pad1, +20 pad2
  RpcCodeBase:          0x800F2A20, // 256 B uncached RPC body (executed via 0xA00F2A20!)

  // Breakpoints
  BP_BootInitHook:      0x8006CAE4, // Right after VOICES.DAT + Thps3_BootInit + Mem_InitHeaps, BEFORE Pad_Update ever runs!
  BP_BootMovie0:        0x8003CFB0,
  BP_PadAfterRead:      0x8006BA24,
  BP_MainMenuRun:       0x800829B8, // FrontEnd State 0 (Ferris Wheel mainmenu.bin)
  BP_PlaySelRun:        0x80082B80, // FrontEnd State 2 (Skater Select playsel.bin)
  BP_PlaySelInput:      0x800F3880, // Entry_PlaySelHandleL1R1 (live input poll in playsel.bin 1P & 2P!)
  BP_PlaySelDrawMedals: 0x800F3888, // Entry_PlaySelDrawMedalsAndTab (live CMedalBox::Draw in playsel.bin!)
  BP_LevelSelInput:     0x800F3790, // Entry_LevelSelUpDown4 (live input poll inside levelsel.bin!)
  BP_LevelSelPre:       0x80082C10, // FrontEnd State 3 (Level Select levelsel.bin)
  BP_OptionsRun:        0x80083350, // FrontEnd State 17 (Options options.bin Overlay_Run!)
  BP_OptionsAfterRun:   0x80083358, // Right after Options Overlay_Run returns
  BP_CreditsOpen:       0x80083400, // FrontEnd State 18 (Credits credits.bin)
  BP_CreditsAfterRun:   0x8008341C, // Right after Credits Overlay_Run returns
  BP_PlayFullScreenMov: 0x8007A804, // PlayFullScreenMovie($a0 = movieIdx)
  BP_MovieLoopFrame:    0x8007AB88, // Inside PlayFullScreenMovie frame loop
  BP_GameplayLoop:      0x8003CB48, // 60Hz Gameplay_MainLoop tick
  BP_JudgeLoadScore:    0x8007CFA8, // lw s1, 0x168(s7) inside Comp_JudgePlayerRun
  BP_CompPodium3Golds:  0x8007D940, // Comp_Podium 1st Place / Gold check
  BP_CompPodium3Medals: 0x8007DEF4, // Comp_Podium 2nd/3rd Place / Medal check
};

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ ((c & 1) ? 0xEDB88320 : 0);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function writeRgbPng(filePath, width, height, rgbBuf) {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 3);
    raw[rowOff] = 0;
    rgbBuf.copy(raw, rowOff + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const tb = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0);
    return Buffer.concat([len, tb, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

const jWord = (tgt) => (0x08000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0;
const jalWord = (tgt) => (0x0C000000 | ((tgt >>> 2) & 0x03FFFFFF)) >>> 0;

class GdbClient {
  constructor(port) {
    this.port = port;
    this.sock = null;
    this.rxBuf = '';
    this.waiters = [];
  }

  connect(timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      const tryOnce = () => {
        const s = net.createConnection({ host: '127.0.0.1', port: this.port });
        let connected = false;
        s.on('connect', () => {
          connected = true;
          this.sock = s;
          s.on('data', (d) => this._onData(d));
          resolve();
        });
        s.on('error', (err) => {
          if (!connected) {
            s.destroy();
            if (Date.now() < deadline) setTimeout(tryOnce, 250);
            else reject(err);
          }
        });
      };
      tryOnce();
    });
  }

  _csum(str) {
    let c = 0;
    for (let i = 0; i < str.length; i++) c = (c + str.charCodeAt(i)) & 0xFF;
    return c.toString(16).padStart(2, '0');
  }

  _onData(chunk) {
    this.rxBuf += chunk.toString('latin1');
    while (true) {
      const dollar = this.rxBuf.indexOf('$');
      if (dollar < 0) {
        if (this.rxBuf.length > 16) this.rxBuf = '';
        break;
      }
      const hash = this.rxBuf.indexOf('#', dollar);
      if (hash < 0 || hash + 2 >= this.rxBuf.length) break;
      const payload = this.rxBuf.slice(dollar + 1, hash);
      this.rxBuf = this.rxBuf.slice(hash + 3);
      if (this.sock && !this.sock.destroyed) this.sock.write('+');
      const w = this.waiters.shift();
      if (w) w.resolve(payload);
    }
  }

  cmd(body, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex(x => x.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`GDB timeout (${timeoutMs}ms) on cmd "${body.slice(0, 40)}"`));
      }, timeoutMs);
      this.waiters.push({
        timer,
        resolve: (p) => { clearTimeout(timer); resolve(p); },
      });
      this.sock.write(`$${body}#${this._csum(body)}`);
    });
  }

  async setBp(addr) {
    const r = await this.cmd(`Z0,${(addr >>> 0).toString(16)},4`);
    if (r !== 'OK') throw new Error(`Failed setBp 0x${(addr >>> 0).toString(16)}: ${r}`);
  }

  async clearBp(addr) {
    await this.cmd(`z0,${(addr >>> 0).toString(16)},4`);
  }

  async continueRaw(timeoutMs = 45000) {
    return this.cmd('c', timeoutMs);
  }

  // Advances PC off an active breakpoint using standard Z0+c+z0 (avoids DuckStation 's' double-packet desync!)
  async advanceOffBp(curPc) {
    const hop = (curPc >>> 0) === 0x8006BA24 ? 0x8006BA28 : 0x8006BA24;
    await this.setBp(hop);
    try {
      await this.continueRaw(15000);
    } finally {
      await this.clearBp(hop);
    }
  }

  async continueToBp(addr, timeoutMs = 45000) {
    const curPc = (await this.readRegs()).pc >>> 0;
    if (curPc === (addr >>> 0)) {
      await this.advanceOffBp(curPc);
    }
    await this.setBp(addr);
    try {
      await this.continueRaw(timeoutMs);
    } finally {
      await this.clearBp(addr);
    }
  }

  async continueToAnyBp(addrs, timeoutMs = 45000) {
    const norm = addrs.map(a => a >>> 0);
    let curPc = (await this.readRegs()).pc >>> 0;
    if (norm.includes(curPc)) {
      const hop = curPc === 0x8006BA24 ? 0x8006BA28 : (norm.includes(0x8006BA24) ? 0x8006BA28 : 0x8006BA24);
      await this.setBp(hop);
      try {
        await this.continueRaw(15000);
      } finally {
        await this.clearBp(hop);
      }
    }
    for (const a of norm) await this.setBp(a);
    try {
      await this.continueRaw(timeoutMs);
      const regs = await this.readRegs();
      return regs.pc >>> 0;
    } finally {
      for (const a of norm) await this.clearBp(a);
    }
  }

  async readMem(addr, len) {
    const out = Buffer.alloc(len);
    let pos = 0;
    while (pos < len) {
      const chunk = Math.min(512, len - pos);
      const hex = await this.cmd(`m${((addr + pos) >>> 0).toString(16)},${chunk.toString(16)}`);
      if (hex.startsWith('E') || hex.length < chunk * 2) {
        throw new Error(`GDB readMem failed @ 0x${((addr + pos) >>> 0).toString(16)}: ${hex}`);
      }
      Buffer.from(hex, 'hex').copy(out, pos, 0, chunk);
      pos += chunk;
    }
    return out;
  }

  async writeMem(addr, buf) {
    let pos = 0;
    while (pos < buf.length) {
      const chunk = Math.min(256, buf.length - pos);
      const hex = buf.subarray(pos, pos + chunk).toString('hex');
      const r = await this.cmd(`M${((addr + pos) >>> 0).toString(16)},${chunk.toString(16)}:${hex}`);
      if (r !== 'OK') throw new Error(`GDB writeMem failed @ 0x${((addr + pos) >>> 0).toString(16)}: ${r}`);
      pos += chunk;
    }
  }

  async readU32(addr) { return (await this.readMem(addr, 4)).readUInt32LE(0); }
  async readI32(addr) { return (await this.readMem(addr, 4)).readInt32LE(0); }
  async readU16(addr) { return (await this.readMem(addr, 2)).readUInt16LE(0); }
  async readU8(addr)  { return (await this.readMem(addr, 1))[0]; }

  async writeU32(addr, val) {
    const b = Buffer.alloc(4); b.writeUInt32LE(val >>> 0, 0);
    await this.writeMem(addr, b);
  }
  async writeU16(addr, val) {
    const b = Buffer.alloc(2); b.writeUInt16LE(val & 0xFFFF, 0);
    await this.writeMem(addr, b);
  }
  async writeU8(addr, val) {
    await this.writeMem(addr, Buffer.from([val & 0xFF]));
  }

  async readCStr(addr, maxLen = 32) {
    const b = await this.readMem(addr, maxLen);
    const z = b.indexOf(0);
    return b.subarray(0, z >= 0 ? z : maxLen).toString('latin1');
  }

  async readRegs() {
    const hex = await this.cmd('g');
    const b = Buffer.from(hex, 'hex');
    const gpr = [];
    for (let i = 0; i < 32; i++) gpr.push(b.readUInt32LE(i * 4));
    const pc = b.length >= 38 * 4 ? b.readUInt32LE(37 * 4) : 0;
    return { raw: b, gpr, pc };
  }

  // Installs permanent uncached KSEG1 Pad + RPC mailbox at 0x800F65A0 (called once at BP_BootMovie0 before Pad_Update ever runs!)
  async installPadAndRpcDispatcher() {
    await this.writeMem(RAM.MailboxBase, Buffer.alloc(24, 0));
    const asm = [];
    const labels = new Map();
    const fixups = [];
    const emit = (w) => { asm.push(w >>> 0); };
    const lbl = (n) => { labels.set(n, asm.length); };
    const br = (opRsRt, target) => { fixups.push({ idx: asm.length, target }); emit(opRsRt); };

    // +0x00 (0x800F2900, written once before Pad_Update ever runs; RpcCodeBase runs uncached @ 0xA00F2A20!):
    emit(0x27BDFFE0); emit(0xAFBF001C); emit(0xAFB00018); emit(0xAFB10014);
    emit(jalWord(0x8006B6D8)); emit(0x00000000);
    emit(0x3C10A00F); emit(0x36102A00);
    // check holdF:
    emit(0x8E080008); emit(0x00000000);
    br(0x11000000, 'check_rel');          // beq t0, zero, check_rel
    emit(0x2509FFFF);                     // addiu t1, t0, -1
    emit(0xAE090008);                     // sw t1, 8(s0)
    emit(0x8E0A0010);                     // lw t2, 16(s0)
    emit(0x8E0B0014);                     // lw t3, 20(s0)
    emit(0x3C0C800C);                     // lui t4, 0x800C
    emit(0xAD8A0C18);                     // sw t2, 0x0C18(t4)
    br(0x10000000, 'check_rpc');          // b check_rpc
    emit(0xAD8B0C38);                     // sw t3, 0x0C38(t4)

    lbl('check_rel');
    emit(0x8E08000C); emit(0x00000000);   // lw t0, 12(s0); nop
    br(0x11000000, 'check_rpc');          // beq t0, zero, check_rpc
    emit(0x2509FFFF);                     // addiu t1, t0, -1
    emit(0xAE09000C);                     // sw t1, 12(s0)
    emit(0x3C0AFFFF); emit(0x354A4100);   // li t2, 0xFFFF4100
    emit(0x3C0C800C);
    emit(0xAD8A0C18); emit(0xAD8A0C38);
    br(0x15200000, 'check_rpc');          // bne t1, zero, check_rpc
    emit(0x00000000);
    emit(jalWord(RAM.BP_PadSeqDone)); emit(0x00000000);

    lbl('check_rpc');
    emit(0x8E080000); emit(0x00000000);   // lw t0, 0(s0); nop
    br(0x11000000, 'done_ret');           // beq t0, zero, done_ret
    emit(0xAE000000);                     // sw zero, 0(s0)
    emit(0x3C09A00F); emit(0x35292A20);   // li t1, 0xA00F2A20 (uncached RpcCodeBase!)
    emit(0x0120F809); emit(0x00000000);   // jalr ra, t1; nop
    emit(0xAE020004);                     // sw v0, 4(s0) (rpcRetV0)
    emit(jalWord(RAM.BP_RpcDone)); emit(0x00000000);

    lbl('done_ret');
    emit(0x8FB10014); emit(0x8FB00018); emit(0x8FBF001C); emit(0x00000000);
    emit(0x03E00008); emit(0x27BD0020);   // jr ra; addiu sp, sp, 32

    for (const f of fixups) {
      const rel = labels.get(f.target) - (f.idx + 1);
      asm[f.idx] = (asm[f.idx] | (rel & 0xFFFF)) >>> 0;
    }

    const buf = Buffer.alloc(240, 0);
    if (asm.length * 4 > (RAM.BP_PadSeqDone - RAM.DispBase)) {
      throw new Error(`Disp overflow: ${asm.length * 4} B`);
    }
    asm.forEach((inst, i) => buf.writeUInt32LE(inst, i * 4));
    // KSEG0 leaf breakpoint stubs @ 0x800F6668 & 0x800F6670: jr ra; nop
    buf.writeUInt32LE(0x03E00008, RAM.BP_PadSeqDone - RAM.DispBase);
    buf.writeUInt32LE(0x00000000, RAM.BP_PadSeqDone - RAM.DispBase + 4);
    buf.writeUInt32LE(0x03E00008, RAM.BP_RpcDone - RAM.DispBase);
    buf.writeUInt32LE(0x00000000, RAM.BP_RpcDone - RAM.DispBase + 4);

    await this.writeMem(RAM.DispBase, buf);
    await this.writeU32(RAM.PadHookSite, jalWord(RAM.DispBase));
  }

  // Runs an uncached MIPS body @ 0xA00F8F00 on the next Pad_Update tick (0 I-Cache issues, 0 stack/heap hazards!)
  async runRpc(bodyWords) {
    const w = [
      0x27BDFFE0,                         // addiu sp, sp, -32
      0xAFBF001C,                         // sw ra, 28(sp)
      ...bodyWords,
      0x8FBF001C,                         // lw ra, 28(sp)
      0x00000000,
      0x03E00008,                         // jr ra
      0x27BD0020,                         // addiu sp, sp, 32
    ];
    if (w.length * 4 > 256) throw new Error(`RPC body > 256 B (${w.length * 4} B)`);
    const codeBuf = Buffer.alloc(w.length * 4);
    w.forEach((inst, i) => codeBuf.writeUInt32LE(inst >>> 0, i * 4));
    await this.writeMem(RAM.RpcCodeBase, codeBuf);
    await this.writeU32(RAM.MailboxBase + 0, 1); // rpcTrigger = 1
    await this.continueToBp(RAM.BP_RpcDone, 25000);
    return await this.readU32(RAM.MailboxBase + 4);
  }

  async callMips(fnAddr, a0 = 0, a1 = 0, a2 = 0, a3 = 0) {
    const liWords = (reg, val) => [
      (0x3C000000 | (reg << 16) | ((val >>> 16) & 0xFFFF)) >>> 0,
      (0x34000000 | (reg << 21) | (reg << 16) | (val & 0xFFFF)) >>> 0,
    ];
    return this.runRpc([
      ...liWords(4, a0),
      ...liWords(5, a1),
      ...liWords(6, a2),
      ...liWords(7, a3),
      ...liWords(25, fnAddr),             // li t9, fnAddr (0x80xxxxxx cached KSEG0!)
      0x0320F809,                         // jalr ra, t9
      0x00000000,
    ]);
  }

  // Captures PS1 VRAM rectangle (x, y, w, h) in safe 8-line strips (8 KB @ 0x80150000 saved/restored per strip!)
  async captureVramRectPng(filePath, x, y, w, h) {
    const scratchAddr = 0x80150000;
    const stripH = 8;
    const maxStripBytes = w * stripH * 2; // 8,192 B
    const savedScratch = await this.readMem(scratchAddr, maxStripBytes);
    const raw16 = Buffer.alloc(w * h * 2);

    for (let sy = 0; sy < h; sy += stripH) {
      const ch = Math.min(stripH, h - sy);
      const wordCnt = (w * ch) >>> 1;
      const body = [
        0x3C048015,                         // lui a0, 0x8015 (0x80150000)
        0x3C050000 | ((wordCnt >>> 16) & 0xFFFF),
        0x34A50000 | (wordCnt & 0xFFFF),
        0x3C081F80,
        // Wait for GPU DMA Ch2 (0x1F8010A8 bit 24) to finish before switching GP1(0x04)
        0x8D0A10A8,
        0x00000000,
        0x000A5602,                         // srl t2, t2, 24
        0x314A0001,
        0x1540FFFB,                         // bne t2, zero, -5
        0x00000000,
        0x3C090400,                         // GP1(0x04000000) DMA off during CPU->VRAM read
        0xAD091814,
        0x3C09C000,                         // GP0(0xC0000000) Copy VRAM -> CPU
        0xAD091810,
        0x3C090000 | ((y + sy) & 0xFFFF),
        0x35290000 | (x & 0xFFFF),
        0xAD091810,
        0x3C090000 | (ch & 0xFFFF),
        0x35290000 | (w & 0xFFFF),
        0xAD091810,
        0x8D0A1814,
        0x00000000,
        0x000A56C2,                         // srl t2, t2, 27
        0x314A0001,
        0x1140FFFB,
        0x00000000,
        0x8D0B1810,
        0x24A5FFFF,
        0xAC8B0000,
        0x14A0FFFC,
        0x24840004,
        0x3C090400,
        0x35290002,                         // GP1(0x04000002) RESTORE DMA Direction = CPU->GP0!
        0xAD091814,
      ];
      await this.runRpc(body);
      const stripBuf = await this.readMem(scratchAddr, w * ch * 2);
      stripBuf.copy(raw16, sy * w * 2);
    }
    await this.writeMem(scratchAddr, savedScratch);

    const rgb = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const px = raw16.readUInt16LE(i * 2);
      const r = (px & 0x1F) << 3;
      const g = ((px >>> 5) & 0x1F) << 3;
      const b = ((px >>> 10) & 0x1F) << 3;
      rgb[i * 3] = r | (r >>> 5);
      rgb[i * 3 + 1] = g | (g >>> 5);
      rgb[i * 3 + 2] = b | (b >>> 5);
    }
    writeRgbPng(filePath, w, h, rgb);
  }

  _encodePadMbox(pad1Mask, holdFrames = 2, releaseFrames = 3, pad2Mask = 0) {
    const encodeWord = (mask) => {
      const inv = (~mask) & 0xFFFF;
      const b = Buffer.from([0x00, 0x41, (inv >>> 8) & 0xFF, inv & 0xFF]);
      return b.readUInt32LE(0);
    };
    const mbox = Buffer.alloc(16);
    mbox.writeUInt32LE(holdFrames >>> 0, 0);
    mbox.writeUInt32LE(Math.max(1, releaseFrames) >>> 0, 4);
    mbox.writeUInt32LE(encodeWord(pad1Mask), 8);
    mbox.writeUInt32LE(encodeWord(pad2Mask), 12);
    return mbox;
  }

  async queuePad(pad1Mask, holdFrames = 2, releaseFrames = 3, pad2Mask = 0) {
    await this.writeMem(RAM.MailboxBase + 8, this._encodePadMbox(pad1Mask, holdFrames, releaseFrames, pad2Mask));
  }

  async clearQueuedPad() {
    await this.writeMem(RAM.MailboxBase + 8, Buffer.alloc(16, 0));
  }

  async pressPad(pad1Mask, holdFrames = 2, releaseFrames = 3, pad2Mask = 0) {
    await this.queuePad(pad1Mask, holdFrames, releaseFrames, pad2Mask);
    await this.continueToBp(RAM.BP_PadSeqDone, 25000);
  }

  // Repeats button press every ~20 frames until targetBp(s) fire (handles menu camera swoop / level load / GoalList transitions cleanly!)
  async pressPadAndCatchBp(pad1Mask, targetBps, holdFrames = 3, releaseFrames = 18, timeoutMs = 35000) {
    const bpList = Array.isArray(targetBps) ? targetBps : [targetBps];
    const maxTries = 40;
    for (let attempt = 0; attempt < maxTries; attempt++) {
      await this.queuePad(pad1Mask, holdFrames, releaseFrames, 0);
      const pc = await this.continueToAnyBp([...bpList, RAM.BP_PadSeqDone], timeoutMs);
      if (pc !== RAM.BP_PadSeqDone) {
        await this.clearQueuedPad();
        return pc;
      }
    }
    const curState = await this.readU32(RAM.FrontEndState);
    throw new Error(`pressPadAndCatchBp did not reach [${bpList.map(x => '0x' + x.toString(16)).join(',')}] after ${maxTries} presses (feState=${curState})`);
  }

  async waitFrames(frames) {
    const mbox = Buffer.alloc(16);
    mbox.writeUInt32LE(0, 0);
    mbox.writeUInt32LE(Math.max(1, frames) >>> 0, 4);
    mbox.writeUInt32LE(0xFFFF4100, 8);
    mbox.writeUInt32LE(0xFFFF4100, 12);
    await this.writeMem(RAM.MailboxBase + 8, mbox);
    await this.continueToBp(RAM.BP_PadSeqDone, 30000);
  }

  close() {
    if (this.sock) {
      try { this.sock.destroy(); } catch (_) {}
      this.sock = null;
    }
  }
}

function skaterProgAddr(slot) {
  return slot === 20 ? RAM.CrashCareer20 : (RAM.CareerSkaters0 + slot * 228);
}
function thps1ExtAddr(slot) {
  return slot === 20 ? RAM.CrashExtCareer20 : (RAM.ExtCareer0 + slot * 100);
}
function thps3EntryAddr(lv, slot) {
  return RAM.Thps3Career + ((lv - 30) * 21 + slot) * 12;
}
const COMP_SET = new Set([2, 5, 7, 14, 17, 19, 32, 35, 37]);

async function main() {
  fs.mkdirSync(QA_OUT_DIR, { recursive: true });
  const iniBakPath = `${INI_PATH}.orig_qa_bak`;
  const gameIniBakPath = `${GAME_INI_PATH}.orig_qa_bak`;
  if (fs.existsSync(iniBakPath)) fs.copyFileSync(iniBakPath, INI_PATH);
  if (fs.existsSync(gameIniBakPath)) fs.copyFileSync(gameIniBakPath, GAME_INI_PATH);
  const origIni = fs.readFileSync(INI_PATH);
  const origGameIni = fs.readFileSync(GAME_INI_PATH);
  fs.writeFileSync(iniBakPath, origIni);
  fs.writeFileSync(gameIniBakPath, origGameIni);
  const origIniSha = sha256(origIni);
  const origGameIniSha = sha256(origGameIni);

  let child = null;
  let gdb = null;
  let restored = false;

  const cleanup = () => {
    if (gdb) gdb.close();
    if (child) {
      try { child.kill(); } catch (_) {}
      child = null;
    }
    if (!restored) {
      try { fs.writeFileSync(INI_PATH, origIni); } catch (_) {}
      try { fs.writeFileSync(GAME_INI_PATH, origGameIni); } catch (_) {}
      try { if (fs.existsSync(iniBakPath)) fs.unlinkSync(iniBakPath); } catch (_) {}
      try { if (fs.existsSync(gameIniBakPath)) fs.unlinkSync(gameIniBakPath); } catch (_) {}
      restored = true;
    }
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(1); });

  const errors = [];
  const check = (cond, label, detail = '') => {
    if (cond) {
      console.log(`  [PASS] ${label}${detail ? ' — ' + detail : ''}`);
    } else {
      const msg = `${label}${detail ? ' — ' + detail : ''}`;
      errors.push(msg);
      console.error(`  [FAIL] ${msg}`);
    }
  };

  try {
    // Use Interpreter for 100% R3000A load-delay accuracy & RAM breakpoint/snippet coherency
    const modIni = origIni.toString('utf8')
      .replace(/ExecutionMode\s*=\s*\w+/g, 'ExecutionMode = Interpreter')
      .replace(/EnableGDBServer\s*=\s*\w+/g, 'EnableGDBServer = true')
      .replace(/GDBServerPort\s*=\s*\d+/g, `GDBServerPort = ${GDB_PORT}`)
      .replace(/StartPaused\s*=\s*\w+/g, 'StartPaused = true')
      .replace(/SpeedLimiterEnabled\s*=\s*\w+/g, 'SpeedLimiterEnabled = false')
      .replace(/OutputMuted\s*=\s*\w+/g, 'OutputMuted = true')
      .replace(/Renderer\s*=\s*[^\r\n]+/g, 'Renderer = Software')
      .replace(/Card1Type\s*=\s*[^\r\n]+/g, 'Card1Type = None')
      .replace(/Card2Type\s*=\s*[^\r\n]+/g, 'Card2Type = None')
      .replace(/ConfirmPowerOff\s*=\s*\w+/g, 'ConfirmPowerOff = false');
    fs.writeFileSync(INI_PATH, modIni);
    fs.writeFileSync(GAME_INI_PATH, '[Console]\r\nRegion = NTSC-U\r\n[GPU]\r\nRenderer = Software\r\nResolutionScale = 1\r\n[CDROM]\r\nRegionCheck = false\r\n');

    console.log('\n========================================================================');
    console.log('  BATERIA COMPLETA DUCKSTATION PS1 — ISOLAMENTO THPS1 / THPS2 / THPS3');
    console.log('========================================================================');

    child = spawn(DS_EXE, ['-nogui', '-batch', '-fastboot', '--', CUE_PATH], { stdio: 'ignore' });
    gdb = new GdbClient(GDB_PORT);
    await gdb.connect(10000);

    // Helper: reset all 21 skaters & all 3 games atomically without Heap[0] allocation while overlays are loaded
    const zero32 = Buffer.alloc(32, 0);
    const resetAllCareersLive = async () => {
      for (let sk = 0; sk < 20; sk++) {
        await gdb.writeMem(skaterProgAddr(sk), zero32);
      }
      await gdb.writeMem(RAM.CrashCareer20, zero32);
      await gdb.writeU32(0x800BC048, 0); // clear bonus flags (Chopper Drop / Skate Heaven)
      await gdb.callMips(RAM.FN_CareerResetExt); // live Thps3_CareerResetAux39 (ExtCareer0 + CrashExt20 + Thps3Career + VidUnlocks + GameCash + BailsThps2)!
    };

    // Helper: check all percentages of a level range [lo..hi]
    const sumPctRange = async (slot, lo, hi) => {
      const prog = skaterProgAddr(slot);
      let sum = 0;
      for (let lv = lo; lv <= hi; lv++) {
        const pct = await gdb.callMips(RAM.FN_LevelSelPct39, prog, lv, COMP_SET.has(lv) ? 1 : 0);
        sum += pct;
      }
      return sum;
    };

    const getOpenMask = async (slot, levels) => {
      const prog = skaterProgAddr(slot);
      const res = [];
      for (const lv of levels) {
        res.push(await gdb.callMips(RAM.FN_LevelIsOpenIn39, lv, prog));
      }
      return res;
    };

    // Helper: navigate 4-row vertical LevelSel ladder (Row 0=THPS1 11..19, Row 1=THPS2 0..10, Row 2=THPS3 30..38, Row 3=Specials 20..29)!
    const vRowOf = (lv) => (lv >= 11 && lv <= 19 ? 0 : lv <= 10 ? 1 : lv >= 30 ? 2 : 3);
    const selectAndLaunchInLevelSel = async (targetLevelId) => {
      await gdb.waitFrames(35); // Let levelsel.bin globe zoom-in complete!
      for (let tStep = 0; tStep < 6; tStep++) {
        const curLv = await gdb.readU32(RAM.SelectedLevel);
        const cr = vRowOf(curLv), tr = vRowOf(targetLevelId);
        if (cr === tr) break;
        await gdb.pressPad(cr < tr ? PAD.DOWN : PAD.UP, 3, 14);
      }
      for (let hStep = 0; hStep < 12; hStep++) {
        const curLv = await gdb.readU32(RAM.SelectedLevel);
        if (curLv === targetLevelId) break;
        await gdb.pressPad(curLv < targetLevelId ? PAD.RIGHT : PAD.LEFT, 3, 10);
      }
      const reachedLv = await gdb.readU32(RAM.SelectedLevel);
      if (reachedLv !== targetLevelId) {
        throw new Error(`LevelSel D-Pad navigation reached ${reachedLv} instead of ${targetLevelId}`);
      }
      // 1. Confirm level in levelsel.bin -> catch Gameplay_Enter (0x80083780) before CD-ROM streaming starts!
      await gdb.pressPadAndCatchBp(PAD.CROSS, 0x80083780, 3, 20, 35000);
      // 2. Stream level .PSX/.TRG/skater from CD-ROM at full native speed -> catch GoalList_Loop (0x8002300C) or Gameplay_MainLoop!
      const postLoadPc = await gdb.continueToAnyBp([0x8002300C, RAM.BP_GameplayLoop], 45000);
      if (postLoadPc === 0x8002300C) {
        await gdb.waitFrames(6);
        await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_GameplayLoop, 3, 15, 35000);
      }
    };

    // Helper: run live Competition from Main Menu Ferris Wheel -> PlaySel -> LevelSel -> 3 Heats -> Real Podium -> Ending Movie -> Credits -> Ferris Wheel!
    const runLiveCompCampaignEnding = async ({
      skaterSlot, outfit, compLevelId, scoreLoadWord, skipMovie, skipCredits, expMovieIdx, expCreditsGame, expQuadMode, seedFn, tag,
    }) => {
      // Ensure we are inside Ferris Wheel Main Menu (State 0) on Career Mode
      await gdb.callMips(RAM.FN_SetSelectedSkater, skaterSlot, 0);
      await gdb.writeU32(RAM.TwoPlayerFlag, 0);

      // Navigate Ferris Wheel -> PlaySel -> Skate Shop -> LevelSel cleanly!
      await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlaySelRun, 3, 18, 25000);
      if (seedFn) await seedFn(); // Re-apply pre-seeded medals/cash AFTER mainmenu.bin +0x1474 ("New Career") runs!
      await gdb.writeU32(0x800C29BC, 0);
      await gdb.writeU32(0x800C295C, skaterSlot === 20 ? 0 : skaterSlot);
      await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
      await gdb.waitFrames(65);
      if (skaterSlot === 20) {
        // Rotate PlaySel wheel 1 slot LEFT from Tony Hawk (0) -> Crash Bandicoot (Slot 20)!
        await gdb.pressPad(PAD.LEFT, 3, 8);
        await gdb.waitFrames(90);
        await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
      }
      await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_LevelSelInput, 3, 18, 35000);
      if (outfit !== undefined) {
        if (skaterSlot === 0 && outfit === 2) {
          // Unlock 80's Tony Style C on g_SkaterTable[0].flags (clear bit 0x08 @ 0x800B6974)!
          const tonyFlags = await gdb.readU32(0x800B6974);
          await gdb.writeU32(0x800B6974, (tonyFlags & ~0x08) >>> 0);
        }
        await gdb.writeU8(0x800B6048, outfit & 0xFF);
        await gdb.writeU32(0x800C2964, outfit >>> 0);
      }
      await selectAndLaunchInLevelSel(compLevelId);
      if (outfit !== undefined) {
        await gdb.writeU32(0x800C2964, outfit >>> 0);
      }

      // Temporarily patch Comp_JudgePlayerRun's score load (0x8007CFA8: lw s1, 0x168(s7)) -> deterministic run score + FlushCache!
      const origJudgeWord = await gdb.readU32(RAM.BP_JudgeLoadScore);
      await gdb.writeU32(RAM.BP_JudgeLoadScore, scoreLoadWord >>> 0);
      await gdb.callMips(RAM.FN_FlushCache);
      let hitPodium = 0, actualMovieIdx = -1, levelPsxDuringMovie = 0xDEAD, quadDuringCredits = -1, credGameDuringCredits = -1;
      try {
        // Heat 1, Heat 2, Heat 3 -> Real Podium (0x8007D940 or 0x8007DEF4) -> PlayFullScreenMovie (0x8007A804)!
        for (let step = 0; step < 90; step++) {
          const watchBps = hitPodium === 0
            ? [RAM.BP_CompPodium3Golds, RAM.BP_CompPodium3Medals, RAM.BP_PlayFullScreenMov, RAM.BP_PadAfterRead]
            : [RAM.BP_PlayFullScreenMov, RAM.BP_PadAfterRead];
          const pHit = await gdb.continueToAnyBp(watchBps, 30000);
          if (pHit === RAM.BP_PlayFullScreenMov) {
            await gdb.clearQueuedPad();
            const regs = await gdb.readRegs();
            const rawA0 = regs.gpr[4] | 0; // Movie_Open (0x8007AD78): nor t5, zero, a0 when a0 < 0!
            actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
            levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
            break;
          }
          if (pHit === RAM.BP_CompPodium3Golds || pHit === RAM.BP_CompPodium3Medals) {
            hitPodium = pHit;
            await gdb.queuePad(0, 0, 45);
            const pWait = await gdb.continueToAnyBp([RAM.BP_PlayFullScreenMov, RAM.BP_PadSeqDone], 30000);
            if (pWait === RAM.BP_PlayFullScreenMov) {
              await gdb.clearQueuedPad();
              const regs = await gdb.readRegs();
              const rawA0 = regs.gpr[4] | 0;
              actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
              levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
              break;
            }
            await gdb.queuePad(PAD.CROSS, 3, 6);
            continue;
          }
          if (hitPodium !== 0 && (await gdb.readU32(0x800C2254 + 408)) !== 0) {
            // 32-frame automatic podium fade-to-black is active — catch PlayFullScreenMovie directly!
            await gdb.clearQueuedPad();
            await gdb.continueToBp(RAM.BP_PlayFullScreenMov, 30000);
            const regs = await gdb.readRegs();
            const rawA0 = regs.gpr[4] | 0;
            actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
            levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
            break;
          }
          const panelSt = await gdb.readU32(RAM.PanelState);
          if (panelSt === 0) {
            // Actively skating Heat 1 / Heat 2 / Heat 3 (PanelState == 0) -> let skater roll 15 frames, then end heat cleanly via Entry_EndRunPause!
            await gdb.waitFrames(15);
            await gdb.callMips(RAM.FN_EndRunPause);
          } else {
            // Inside Standings / Award / Podium / Congrats modal (panel+252 requires >= 40 frames before accepting Cross!)
            await gdb.queuePad(0, 0, 25);
            const pPre = await gdb.continueToAnyBp([RAM.BP_PlayFullScreenMov, RAM.BP_PadSeqDone], 30000);
            if (pPre === RAM.BP_PlayFullScreenMov) {
              await gdb.clearQueuedPad();
              const regs = await gdb.readRegs();
              const rawA0 = regs.gpr[4] | 0;
              actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
              levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
              break;
            }
            await gdb.queuePad(PAD.CROSS, 3, 6);
            const pNext = await gdb.continueToAnyBp([
              ...(hitPodium === 0 ? [RAM.BP_CompPodium3Golds, RAM.BP_CompPodium3Medals] : []),
              RAM.BP_PlayFullScreenMov,
              RAM.BP_PadSeqDone,
            ], 30000);
            if (pNext === RAM.BP_PlayFullScreenMov) {
              await gdb.clearQueuedPad();
              const regs = await gdb.readRegs();
              const rawA0 = regs.gpr[4] | 0;
              actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
              levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
              break;
            }
            if (pNext === RAM.BP_CompPodium3Golds || pNext === RAM.BP_CompPodium3Medals) {
              await gdb.clearQueuedPad();
              hitPodium = pNext;
              await gdb.queuePad(0, 0, 45);
              const pWait2 = await gdb.continueToAnyBp([RAM.BP_PlayFullScreenMov, RAM.BP_PadSeqDone], 30000);
              if (pWait2 === RAM.BP_PlayFullScreenMov) {
                await gdb.clearQueuedPad();
                const regs = await gdb.readRegs();
                const rawA0 = regs.gpr[4] | 0;
                actualMovieIdx = rawA0 < 0 ? (~rawA0) : rawA0;
                levelPsxDuringMovie = await gdb.readU32(RAM.LevelPsxPtr);
                break;
              }
              await gdb.queuePad(PAD.CROSS, 3, 6);
            }
          }
        }
      } finally {
        await gdb.writeU32(RAM.BP_JudgeLoadScore, origJudgeWord);
        await gdb.callMips(RAM.FN_FlushCache);
      }

      if (hitPodium === 0) {
        const dgMode = await gdb.readU32(0x800D626C);
        const dgLv = await gdb.readU32(RAM.CurrentLevel);
        const dgPst = await gdb.readU32(RAM.PanelState);
        const dgMenu = await gdb.readU32(RAM.EndRunMenuOpen);
        console.error(`  [DIAG ${tag}] gMode=${dgMode} curLv=${dgLv} panelSt=${dgPst} menuOpen=${dgMenu}`);
      }
      check(hitPodium !== 0, `[${tag}] Executou Podio Real da 3a Medalha`, `entry=0x${hitPodium.toString(16)}`);
      check(actualMovieIdx === expMovieIdx, `[${tag}] PlayFullScreenMovie disparou video exato da campanha`, `movieIdx=${actualMovieIdx} (exp ${expMovieIdx})`);
      check(levelPsxDuringMovie === 0xFFFFFFFF, `[${tag}] g_LevelPsx descarregado antes de Movie_AllocBuffers (Heap[1] limpa)`, `g_LevelPsxSlot=0x${levelPsxDuringMovie.toString(16)}`);

      // Let movie decode real MDEC+XA frames first (>= 30 frames), then either skip or play to natural EOF!
      await gdb.continueToBp(RAM.BP_MovieLoopFrame, 25000);
      await gdb.waitFrames(35);
      if (skipMovie) {
        await gdb.pressPadAndCatchBp(PAD.START, RAM.BP_CreditsOpen, 2, 4, 60000);
      } else {
        await gdb.continueToBp(RAM.BP_CreditsOpen, 120000);
      }

      credGameDuringCredits = await gdb.readU32(RAM.ActiveCreditsGame);
      const retToWheelFlag = await gdb.readU32(RAM.CreditsReturnToWheel);
      check(credGameDuringCredits === expCreditsGame && retToWheelFlag === 1, `[${tag}] Entrou em State 18 (credits.bin) com jogo correto e retorno a Roda Gigante armado`, `g_ActiveCreditsGame=${credGameDuringCredits} (exp ${expCreditsGame}), retToWheel=${retToWheelFlag}`);

      // Let credits.bin open its TXT files, upload @B logos, and stream music for >= 90 frames!
      await gdb.waitFrames(95);
      quadDuringCredits = await gdb.readU32(RAM.OldCrashMusState);
      if (expQuadMode !== null) {
        check(quadDuringCredits === expQuadMode, `[${tag}] Trilha XA especifica tocando durante os creditos`, `quadActive=${quadDuringCredits} (exp ${expQuadMode})`);
      }

      if (skipCredits) {
        // Cancel/skip credits with Triangle -> BP_CreditsAfterRun stays armed 100% of the time (zero unguarded frames)!
        await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_CreditsAfterRun, 4, 24, 30000);
      } else {
        // Natural EOF of credits.bin (hold PAD.DOWN for 4x fast-forward scroll @ credits.bin +0x688 without pressing any cancel button!)
        await gdb.queuePad(PAD.DOWN, 40000, 1);
        await gdb.continueToBp(RAM.BP_CreditsAfterRun, 240000);
        await gdb.clearQueuedPad();
      }

      // Verify transition straight to Ferris Wheel Main Menu (State 0 @ 0x800829B8)!
      await gdb.continueToBp(RAM.BP_MainMenuRun, 25000);
      const feAfter = await gdb.readU32(RAM.FrontEndState);
      const credReset = await gdb.readU32(RAM.ActiveCreditsGame);
      const wheelReset = await gdb.readU32(RAM.CreditsReturnToWheel);
      check(feAfter === 0 && credReset === 0 && wheelReset === 0, `[${tag}] Retornou limpo ao Menu da Roda Gigante (State 0) com flags resetadas`, `state=${feAfter}, credGame=${credReset}, retWheel=${wheelReset}`);
      await gdb.waitFrames(90);
    };

    // Helper: launch any level from Ferris Wheel and skate for N frames verifying Heap[1] & zero crash!
    const launchLevelAndSkate = async (skaterSlot, levelId, framesToSkate, tag) => {
      await gdb.callMips(RAM.FN_SetSelectedSkater, skaterSlot, 0);
      await gdb.writeU32(RAM.TwoPlayerFlag, 0);
      await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlaySelRun, 3, 18, 25000);
      await gdb.writeU32(0x800C29BC, 0);
      await gdb.writeU32(0x800C295C, skaterSlot === 20 ? 0 : skaterSlot);
      await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
      await gdb.waitFrames(65);
      // Also check PlaySel medal tab starts on 0 (THPS1) after returning from Credits!
      const psTab = await gdb.readU32(RAM.PlaySelMedalTab);
      if (skaterSlot === 20) {
        await gdb.pressPad(PAD.LEFT, 3, 8);
        await gdb.waitFrames(90);
        await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
        await gdb.waitFrames(4);
      }
      const psLbl = await gdb.readCStr(RAM.TabLabelBuf);
      await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_LevelSelInput, 3, 18, 35000);
      await selectAndLaunchInLevelSel(levelId);
      // Skate live (ollie + grind/turn inputs) for framesToSkate frames!
      await gdb.pressPad(PAD.UP | PAD.CROSS, 8, 8);
      await gdb.waitFrames(framesToSkate);
      const lvLoaded = await gdb.readU32(RAM.LevelPsxPtr);
      check(lvLoaded !== 0xFFFFFFFF && lvLoaded < 64 && psTab === 0, `[${tag}] Jogabilidade pos-creditos 100% funcional na fase ID ${levelId}`, `g_LevelPsxSlot=${lvLoaded}, PlaySelTab=${psTab} ("${psLbl}")`);

      // Exit level cleanly to Ferris Wheel Main Menu (PostGameAction=0 -> 0x80083270 State 0, LoopExitCode=8 -> exits 0x8003CD84 & 0x8003D418!)
      await gdb.writeU32(RAM.PostGameAction, 0);
      await gdb.writeU32(RAM.LoopExitCode, 8);
      await gdb.continueToBp(RAM.BP_MainMenuRun, 30000);
      await gdb.waitFrames(90);
    };

    // -----------------------------------------------------------------------
    // PHASE 0: Cold Boot -> Thps3_BootInit -> ExtMovieTable[35..38] -> Ferris Wheel
    // -----------------------------------------------------------------------
    console.log('\n[PHASE 0] Boot Frio BIOS -> Thps3_BootInit -> ExtMovieTable -> Menu da Roda Gigante');
    await gdb.continueToBp(RAM.BP_BootInitHook, 25000);
    await gdb.installPadAndRpcDispatcher(); // Installed BEFORE Pad_Update (0x8006BA1C) ever enters R3000A I-Cache!
    await gdb.continueToBp(RAM.BP_BootMovie0, 25000);
    const heapStart = await gdb.readU32(RAM.NewHeapStartPtr);
    const movTblPtr = await gdb.readU32(RAM.MovieTablePtr);
    check(heapStart === 0x800F9000, 'NewHeapStart @ 0x800E2674', `0x${heapStart.toString(16)}`);
    check(movTblPtr === RAM.ExtMovieTable, 'g_MovieTablePtr @ 0x800D8014', `0x${movTblPtr.toString(16)}`);

    const cvMan = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'campaign_videos_manifest.json'), 'utf8'));
    for (let i = 0; i < cvMan.videos.length; i++) {
      const v = cvMan.videos[i];
      const mIdx = 35 + i;
      const entOff = RAM.ExtMovieTable + mIdx * 36;
      const startLba = await gdb.readU32(entOff + 28);
      const uType = await gdb.readU16(entOff + 8);
      const nFrames = await gdb.readU16(entOff + 14);
      check(startLba > 417000 && startLba < 449500 && uType === v.unlockType && nFrames === v.slusFrames, `ExtMovieTable[${mIdx}] (${v.name})`, `LBA=${startLba}, uType=${uType}, frames=${nFrames}`);
    }

    for (let k = 0; k < 4; k++) {
      const pc = await gdb.continueToAnyBp([RAM.BP_MovieLoopFrame, RAM.BP_MainMenuRun], 25000);
      if (pc === RAM.BP_MainMenuRun) break;
      await gdb.pressPad(PAD.START, 2, 2);
    }
    if ((await gdb.readRegs()).pc !== RAM.BP_MainMenuRun) {
      await gdb.continueToBp(RAM.BP_MainMenuRun, 25000);
    }
    check((await gdb.readU32(RAM.FrontEndState)) === 0, 'Chegou ao Menu Principal da Roda Gigante (State 0)');
    await gdb.waitFrames(45);

    // Test Entry_ResetSingleSkaterAux (0x800F3930) & Entry_CareerResetExt (0x800EA0C8) live on R3000A!
    await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x0F);
    await gdb.writeU8(RAM.CampaignVidUnlocks + 2, 0x0C);
    await gdb.writeU32(RAM.GameCash + (0 * 24 + 0) * 4, 9999);
    await gdb.writeU32(RAM.GameCash + (2 * 24 + 2) * 4, 8888);
    await gdb.writeU32(RAM.BailsThps2Flag, 1);
    await gdb.runRpc([
      0xAFB30010,                         // sw s3, 16(sp)
      0x00009821,                         // move s3, zero (skater 0 = Tony Hawk)
      0x3C19800F,
      0x37393930,                         // li t9, 0x800F3930 (Entry_ResetSingleSkaterAux)
      0x0320F809,                         // jalr ra, t9
      0x00000000,
      0x8FB30010,                         // lw s3, 16(sp)
      0x00000000,
    ]);
    const u0AfterSingle = await gdb.readU8(RAM.CampaignVidUnlocks + 0);
    const u2AfterSingle = await gdb.readU8(RAM.CampaignVidUnlocks + 2);
    const c0AfterSingle = await gdb.readU32(RAM.GameCash + (0 * 24 + 0) * 4);
    const c2AfterSingle = await gdb.readU32(RAM.GameCash + (2 * 24 + 2) * 4);
    check(
      u0AfterSingle === 0 && c0AfterSingle === 0 && u2AfterSingle === 0x0C && c2AfterSingle === 8888,
      'Entry_ResetSingleSkaterAux (0x80026F34) zera THPS1/2/3/videos de Tony Hawk SEM apagar progresso de Lulao (Slot 2)!',
      `u0=${u0AfterSingle}, c0=${c0AfterSingle}, u2=0x${u2AfterSingle.toString(16)}, c2=${c2AfterSingle}`
    );
    await gdb.callMips(RAM.FN_CareerResetExt); // Entry_CareerResetExt (hooked @ 0x80023988 inside Career_InitAll)!
    const u2AfterInit = await gdb.readU8(RAM.CampaignVidUnlocks + 2);
    const c2AfterInit = await gdb.readU32(RAM.GameCash + (2 * 24 + 2) * 4);
    const bailsAfterInit = await gdb.readU32(RAM.BailsThps2Flag);
    check(
      u2AfterInit === 0 && c2AfterInit === 0 && bailsAfterInit === 0,
      'Entry_CareerResetExt (0x80023988) zera atomicamente todos os 21 skatistas, 3 jogos, videos e Bails!',
      `u2=${u2AfterInit}, c2=${c2AfterInit}, bails=${bailsAfterInit}`
    );

    const ONLY_TEST = process.env.ONLY_TEST || '';
    // -----------------------------------------------------------------------
    // TEST D: Seletor Ciclico L1 / R1 em playsel.bin (1P + 2P + 21 Skatistas + VRAM PNG)
    // -----------------------------------------------------------------------
    if (!ONLY_TEST || ONLY_TEST === 'D') {
    console.log('\n[TEST D] Seletor Ciclico L1 / R1 em playsel.bin (THPS1 <-> THPS2 <-> THPS3 + 21 Skatistas + 2P)');
    await resetAllCareersLive();

    const seedPlaySelMedals = async () => {
      // Tony Hawk (0): THPS1 = 2/3 (Gold+Silver, $12,500), THPS2 = 1/3 (Bronze, $3,500), THPS3 = 3/3 (2G+1B, $9,200)
      await gdb.writeU16(thps1ExtAddr(0) + (14 - 11) * 2, 0x0400);
      await gdb.writeU16(thps1ExtAddr(0) + (17 - 11) * 2, 0x0800);
      await gdb.writeU16(skaterProgAddr(0) + 12 + 2 * 2, 0x1000);
      await gdb.writeU16(thps3EntryAddr(32, 0), 0x0400);
      await gdb.writeU16(thps3EntryAddr(35, 0), 0x0400);
      await gdb.writeU16(thps3EntryAddr(37, 0), 0x1000);
      await gdb.writeU32(RAM.GameCash + (0 * 24 + 0) * 4, 12500);
      await gdb.writeU32(RAM.GameCash + (1 * 24 + 0) * 4, 3500);
      await gdb.writeU32(RAM.GameCash + (2 * 24 + 0) * 4, 9200);

      // Crash B. (20): THPS1 = 1/3, THPS2 = 2/3, THPS3 = 3/3
      await gdb.writeU16(thps1ExtAddr(20) + (14 - 11) * 2, 0x0400);
      await gdb.writeU16(skaterProgAddr(20) + 12 + 2 * 2, 0x0400);
      await gdb.writeU16(skaterProgAddr(20) + 12 + 5 * 2, 0x0800);
      await gdb.writeU16(thps3EntryAddr(32, 20), 0x0400);
      await gdb.writeU16(thps3EntryAddr(35, 20), 0x0400);
      await gdb.writeU16(thps3EntryAddr(37, 20), 0x0400);
    };

    await gdb.writeU32(RAM.PlaySelMedalTab, 2); // pre-dirty to prove entry resets to 0 = THPS1!
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlaySelRun, 3, 18, 25000);
    await seedPlaySelMedals(); // Seed AFTER mainmenu.bin +0x1474 ("New Career") runs!
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(75);  // Wait for 3D skater hawk.psx + face BMP to finish uploading to VRAM!

    const tabInit = await gdb.readU32(RAM.PlaySelMedalTab);
    const lblInit = await gdb.readCStr(RAM.TabLabelBuf);
    check(tabInit === 0 && lblInit === 'THPS1 2/3', 'PlaySel inicia automaticamente em THPS1', `tab=${tabInit}, label="${lblInit}"`);
    await gdb.captureVramRectPng(path.join(QA_OUT_DIR, 'playsel_tab0_thps1.png'), 0, 0, 512, 480);

    const expR1 = [[1, 'THPS2 1/3'], [2, 'THPS3 3/3'], [0, 'THPS1 2/3'], [1, 'THPS2 1/3']];
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(2);
    const r1Before = await gdb.readU32(RAM.CampaignTelemetry + 4);
    for (let i = 0; i < 4; i++) {
      await gdb.pressPad(PAD.R1, 3, 6);
      await gdb.waitFrames(3);
      const t = await gdb.readU32(RAM.PlaySelMedalTab);
      const l = await gdb.readCStr(RAM.TabLabelBuf);
      check(t === expR1[i][0] && l === expR1[i][1], `Ciclo R1 #${i + 1}`, `tab=${t}, label="${l}"`);
      if (i === 0) await gdb.captureVramRectPng(path.join(QA_OUT_DIR, 'playsel_tab1_thps2.png'), 0, 0, 512, 480);
      if (i === 1) await gdb.captureVramRectPng(path.join(QA_OUT_DIR, 'playsel_tab2_thps3.png'), 0, 0, 512, 480);
    }
    check(((await gdb.readU32(RAM.CampaignTelemetry + 4)) - r1Before) === 4, 'Zero bounce em R1 (4 toques = +4)');

    // Exit & re-open PlaySel -> must reset to 0 (THPS1)
    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_MainMenuRun, 3, 18, 25000);
    await gdb.waitFrames(90);
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlaySelRun, 3, 18, 25000);
    await seedPlaySelMedals();
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(4);
    check((await gdb.readU32(RAM.PlaySelMedalTab)) === 0, 'Reabrir PlaySel reseta automaticamente para 0 (THPS1)');

    const expL1 = [[2, 'THPS3 3/3'], [1, 'THPS2 1/3'], [0, 'THPS1 2/3'], [2, 'THPS3 3/3']];
    const l1Before = await gdb.readU32(RAM.CampaignTelemetry + 0);
    for (let i = 0; i < 4; i++) {
      await gdb.pressPad(PAD.L1, 3, 6);
      await gdb.waitFrames(3);
      const t = await gdb.readU32(RAM.PlaySelMedalTab);
      const l = await gdb.readCStr(RAM.TabLabelBuf);
      check(t === expL1[i][0] && l === expL1[i][1], `Ciclo Reverso L1 #${i + 1}`, `tab=${t}, label="${l}"`);
    }
    check(((await gdb.readU32(RAM.CampaignTelemetry + 0)) - l1Before) === 4, 'Zero bounce em L1 (4 toques = +4)');

    // Scroll LEFT through Crash B. (Slot 20) & Elissa Steamer (Slot 12), waiting for skater .psx + prefetch to finish!
    await gdb.pressPad(PAD.LEFT, 3, 8);
    await gdb.waitFrames(90);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(4);
    const lblWrap1 = await gdb.readCStr(RAM.TabLabelBuf);
    await gdb.pressPad(PAD.LEFT, 3, 8);
    await gdb.waitFrames(125);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(4);
    const lblWrap2 = await gdb.readCStr(RAM.TabLabelBuf);
    await gdb.pressPad(PAD.L1, 4, 8);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(2);
    const lblWrapT2 = await gdb.readCStr(RAM.TabLabelBuf);
    await gdb.pressPad(PAD.L1, 4, 8);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.waitFrames(2);
    const lblWrapT1 = await gdb.readCStr(RAM.TabLabelBuf);
    check(lblWrap1 === 'THPS3 3/3' && lblWrap2 === 'THPS3 0/3' && lblWrapT2 === 'THPS2 0/3' && lblWrapT1 === 'THPS1 0/3', 'Troca de skatistas (Crash B. Slot 20 + wrap reverso) sem OOB', `s1="${lblWrap1}", s2="${lblWrap2}", t2="${lblWrapT2}", t1="${lblWrapT1}"`);
    await gdb.pressPad(PAD.RIGHT, 3, 8);
    await gdb.waitFrames(90);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);
    await gdb.pressPad(PAD.RIGHT, 3, 8);
    await gdb.waitFrames(90);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 25000);

    // Return to Ferris Wheel Main Menu (State 0) & verify 2-Player PlaySel
    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_MainMenuRun, 3, 18, 25000);
    await gdb.waitFrames(90); // Wait for Ferris Wheel swoop-in before rotating wheel!
    for (let r = 0; r < 3; r++) await gdb.pressPad(PAD.RIGHT, 3, 18); // Career -> Single -> Free -> 2P
    await gdb.writeU32(RAM.PlaySelMedalTab, 2);
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlaySelRun, 3, 18, 25000);
    await gdb.continueToBp(RAM.BP_PlaySelInput, 30000); // Wait for BOTH 2P .psx meshes to finish loading!
    await gdb.waitFrames(4);
    const t2p0 = await gdb.readU32(RAM.PlaySelMedalTab);
    await gdb.pressPad(PAD.R1, 3, 6);
    const t2p1 = await gdb.readU32(RAM.PlaySelMedalTab);
    await gdb.pressPad(PAD.L1, 3, 6);
    const t2p2 = await gdb.readU32(RAM.PlaySelMedalTab);
    check(t2p0 === 0 && t2p1 === 1 && t2p2 === 0, 'Modo 2 Jogadores PlaySel inicia em THPS1 (0) e cicla R1/L1', `init=${t2p0}, R1=${t2p1}, L1=${t2p2}`);

    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_MainMenuRun, 3, 18, 25000);
    await gdb.waitFrames(90); // Wait for Ferris Wheel swoop-in before rotating back to Career Mode!
    for (let l = 0; l < 3; l++) await gdb.pressPad(PAD.LEFT, 3, 18); // 2P -> Free -> Single -> Career Mode!
    } // end TEST D

    // -----------------------------------------------------------------------
    // TEST A: Isolamento Absoluto THPS1 (IDs 11..19) + 3a Medalha em Roswell (19)
    // -----------------------------------------------------------------------
    if (!ONLY_TEST || ONLY_TEST === 'A') {
    console.log('\n[TEST A] Campanha THPS1 (IDs 11..19): Progressao Isolada + 3a Medalha Roswell (19) -> Video -> Creditos THPS1 -> Roda Gigante -> Jogar');
    await resetAllCareersLive();

    // At $0 / 0 medals: ONLY 11 (Warehouse) open in THPS1, 0 (Hangar) in THPS2, 30 (Foundry) in THPS3!
    const initOpenT1 = await getOpenMask(0, [11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const initOpenT2 = await getOpenMask(0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const initOpenT3 = await getOpenMask(0, [30, 31, 32, 33, 34, 35, 36, 37, 38]);
    check(
      initOpenT1.join(',') === '1,0,0,0,0,0,0,0,0' &&
      initOpenT2.join(',') === '1,0,0,0,0,0,0,0,0,0' &&
      initOpenT3.join(',') === '1,0,0,0,0,0,0,0,0',
      'Estado inicial pos-Career_InitAll abre apenas Warehouse(11), Hangar(0) e Foundry(30)'
    );

    // Complete THPS1 goals in 11..18 ($25,000 in THPS1) + Gold in Chicago (14) & Burnside (17)!
    const seedTestA = async () => {
      await gdb.writeU16(thps1ExtAddr(0) + (11 - 11) * 2, 0x03FF); // Warehouse 100%
      await gdb.writeU16(thps1ExtAddr(0) + (12 - 11) * 2, 0x03FF); // School 100%
      await gdb.writeU16(thps1ExtAddr(0) + (14 - 11) * 2, 0x0400); // Chicago Gold (#1)
      await gdb.writeU16(thps1ExtAddr(0) + (17 - 11) * 2, 0x0400); // Burnside Gold (#2)
      await gdb.writeU32(RAM.GameCash + (0 * 24 + 0) * 4, 25000);  // $25,000 THPS1 cash
    };
    await seedTestA();

    const preRosOpenT1 = await getOpenMask(0, [11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const preRosOpenT2 = await getOpenMask(0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const preRosOpenT3 = await getOpenMask(0, [30, 31, 32, 33, 34, 35, 36, 37, 38]);
    check(
      preRosOpenT1.join(',') === '1,1,1,1,1,1,1,1,1' &&
      preRosOpenT2.join(',') === '1,0,0,0,0,0,0,0,0,0' &&
      preRosOpenT3.join(',') === '1,0,0,0,0,0,0,0,0',
      'Progresso THPS1 ($25k + 2 Ouros) desbloqueia Roswell(19) SEM abrir NENHUMA fase de THPS2 ou THPS3!'
    );

    // Win 3rd THPS1 Gold Medal live in Roswell (19)!
    await runLiveCompCampaignEnding({
      skaterSlot: 0,
      compLevelId: 19,
      scoreLoadWord: 0x3C110008, // lui s1, 8 (524,288 pts -> 99.9 1st Place Gold!)
      skipMovie: true,
      skipCredits: true,
      expMovieIdx: 35,           // T1PROS.STR!
      expCreditsGame: 1,         // THPS1 Credits (t1cred.txt + t1music.txt)!
      expQuadMode: 3,            // THPS1MUS.XA!
      seedFn: seedTestA,
      tag: 'THPS1-Roswell',
    });

    const pctT2AfterT1 = await sumPctRange(0, 0, 9);
    const pctT3AfterT1 = await sumPctRange(0, 30, 38);
    const bailsT2AfterT1 = await gdb.readU32(RAM.BailsThps2Flag);
    const vidUnlocksAfterT1 = await gdb.readU8(RAM.CampaignVidUnlocks + 0);
    const openT2AfterT1 = await getOpenMask(0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const openT3AfterT1 = await getOpenMask(0, [30, 31, 32, 33, 34, 35, 36, 37, 38]);
    check(pctT2AfterT1 === 0 && pctT3AfterT1 === 0, 'THPS2 (0..9) e THPS3 (30..38) permanecem estritamente em 0% apos zerar THPS1', `sumT2=${pctT2AfterT1}%, sumT3=${pctT3AfterT1}%`);
    check(bailsT2AfterT1 === 0 && vidUnlocksAfterT1 === 0x03, 'Apenas videos do THPS1 (0x03) liberados; Bails THPS2 (0x800D55EC) = 0 e THPS3 = 0', `bailsT2=${bailsT2AfterT1}, vidMask=0x${vidUnlocksAfterT1.toString(16)}`);
    check(openT2AfterT1.join(',') === '1,0,0,0,0,0,0,0,0,0' && openT3AfterT1.join(',') === '1,0,0,0,0,0,0,0,0', 'Nenhuma fase extra de THPS2 ou THPS3 abriu apos zerar THPS1');

    // Enter Warehouse (11) from Ferris Wheel after THPS1 Credits and skate cleanly!
    await launchLevelAndSkate(0, 11, 90, 'THPS1-PostCredits');
    } // end TEST A

    // -----------------------------------------------------------------------
    // TEST B: Isolamento Absoluto THPS2 (IDs 0..9) + 3a Medalha em Bullring (7)
    // -----------------------------------------------------------------------
    if (!ONLY_TEST || ONLY_TEST === 'B') {
    console.log('\n[TEST B] Campanha THPS2 (IDs 0..9): Progressao Isolada + 3a Medalha Bullring (7) -> Video THPS2 -> Creditos THPS2 -> Roda Gigante -> Jogar');
    await resetAllCareersLive();

    // Progress Lulao (Slot 2) exclusively in THPS2 ($50,000 + Gold in Marseille 2 & SkateStreet 5)
    const seedTestB = async () => {
      await gdb.writeU16(skaterProgAddr(2) + 12 + 2 * 2, 0x0400);  // Marseille Gold
      await gdb.writeU16(skaterProgAddr(2) + 12 + 5 * 2, 0x0400);  // SkateStreet Gold
      await gdb.writeU8(skaterProgAddr(2) + 3, 2);                 // THPS2 goldCount = 2
      await gdb.writeU32(skaterProgAddr(2) + 4, 50000);            // THPS2 earnedCash = $50,000
      await gdb.writeU32(RAM.GameCash + (1 * 24 + 2) * 4, 50000);
    };
    await seedTestB();

    const preBullOpenT2 = await getOpenMask(2, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const preBullOpenT1 = await getOpenMask(2, [11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const preBullOpenT3 = await getOpenMask(2, [30, 31, 32, 33, 34, 35, 36, 37, 38]);
    check(
      preBullOpenT2.join(',') === '1,1,1,1,1,1,1,1,0,0' &&
      preBullOpenT1.join(',') === '1,0,0,0,0,0,0,0,0' &&
      preBullOpenT3.join(',') === '1,0,0,0,0,0,0,0,0',
      'Progresso THPS2 ($50k + 2 Ouros) desbloqueia Bullring(7) SEM exigir 4 medalhas e SEM tocar em THPS1/THPS3!'
    );

    // Clear SCareerSkater[2] before Ferris Wheel CROSS so mainmenu.bin (+0x1444) does not open "Overwrite Career? No/Yes"; seedTestB runs at BP_PlaySelRun!
    await resetAllCareersLive();

    // Win 3rd THPS2 Gold Medal live in Bullring (7) with Lulao (Slot 2 -> CABALLER.STR = movieIdx 19)!
    await runLiveCompCampaignEnding({
      skaterSlot: 2,
      compLevelId: 7,
      scoreLoadWord: 0x3C110008, // 1st Place Gold!
      skipMovie: true,
      skipCredits: true,
      expMovieIdx: 19,           // Lulao (Caballero slot -> X\CABALLER.STR = idx 19)!
      expCreditsGame: 0,         // THPS2 Native Credits!
      expQuadMode: null,         // Native @M COMPILED.XA!
      seedFn: seedTestB,
      tag: 'THPS2-Bullring',
    });

    const pctT1AfterT2 = await sumPctRange(2, 11, 19);
    const pctT3AfterT2 = await sumPctRange(2, 30, 38);
    const bailsT2AfterT2 = await gdb.readU32(RAM.BailsThps2Flag);
    const vidUnlocksAfterT2 = await gdb.readU8(RAM.CampaignVidUnlocks + 2);
    const lulaoMovBit = (await gdb.readU8(skaterProgAddr(2) + 1)) & 0x01;
    const chopperOpen = await gdb.callMips(RAM.FN_LevelIsOpenIn39, 8, skaterProgAddr(2));
    const heavenBefore100 = await gdb.callMips(RAM.FN_LevelIsOpenIn39, 9, skaterProgAddr(2));
    check(pctT1AfterT2 === 0 && pctT3AfterT2 === 0, 'THPS1 (11..19) e THPS3 (30..38) permanecem em 0% apos zerar THPS2', `sumT1=${pctT1AfterT2}%, sumT3=${pctT3AfterT2}%`);
    check(bailsT2AfterT2 === 1 && lulaoMovBit === 1 && (vidUnlocksAfterT2 & 0x0F) === 0, 'Bails THPS2 (0x800D55EC=1) + video individual de Lulao liberados; videos THPS1 e THPS3 continuam bloqueados (0x00)', `bailsT2=${bailsT2AfterT2}, lulaoMov=${lulaoMovBit}, vidMask=0x${vidUnlocksAfterT2.toString(16)}`);
    check(chopperOpen === 1 && heavenBefore100 === 0, 'Chopper Drop (8) desbloqueia com 3 Ouros THPS2; Skate Heaven (9) aguarda 100% THPS2');

    // Verify Skate Heaven (9) unlocks when THPS2 (0..7) is 100%, EVEN WITH THPS1 & THPS3 AT 0%!
    for (const rLv of [0, 1, 3, 4, 6]) await gdb.writeU16(skaterProgAddr(2) + 12 + rLv * 2, 0x03FF);
    for (const cLv of [2, 5, 7]) await gdb.writeU16(skaterProgAddr(2) + 12 + cLv * 2, 0x8400);
    const heavenAt100T2 = await gdb.callMips(RAM.FN_LevelIsOpenIn39, 9, skaterProgAddr(2));
    check(heavenAt100T2 === 1, 'Skate Heaven (9) desbloqueia com 100% exclusivo do THPS2 (THPS1 e THPS3 em 0%)!');

    await launchLevelAndSkate(2, 0, 90, 'THPS2-PostCredits');
    } // end TEST B

    // -----------------------------------------------------------------------
    // TEST C: Isolamento Absoluto THPS3 (IDs 30..38) + Crash B. Slot 20 + Downhill (38)
    // -----------------------------------------------------------------------
    if (!ONLY_TEST || ONLY_TEST === 'C') {
    console.log('\n[TEST C] Campanha THPS3 (IDs 30..38) c/ Crash B. (Slot 20): 3a Medalha Tokyo (37) -> Downhill (38) + Video THPS3 -> Creditos THPS3 -> Roda Gigante -> Jogar Downhill');
    await resetAllCareersLive();

    // Step-by-step THPS3 progression check on Crash B. (Slot 20): $7,500 THPS3 cash + Gold in Rio (32) & Skater Island (35)
    const seedTestC = async () => {
      await gdb.writeU16(thps3EntryAddr(32, 20), 0x0400);          // Rio Gold (#1)
      await gdb.writeU16(thps3EntryAddr(35, 20), 0x0400);          // Skater Island Gold (#2)
      await gdb.writeU32(RAM.GameCash + (2 * 24 + 20) * 4, 7500);  // $7,500 THPS3 cash
    };
    await seedTestC();

    const preTokOpenT3 = await getOpenMask(20, [30, 31, 32, 33, 34, 35, 36, 37, 38]);
    const preTokOpenT1 = await getOpenMask(20, [11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const preTokOpenT2 = await getOpenMask(20, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    check(
      preTokOpenT3.join(',') === '1,1,1,1,1,1,1,1,0' &&
      preTokOpenT1.join(',') === '1,0,0,0,0,0,0,0,0' &&
      preTokOpenT2.join(',') === '1,0,0,0,0,0,0,0,0,0',
      'Progresso THPS3 ($7.5k + 2 Ouros) abre Foundry..Tokyo (30..37), mantem Downhill(38) trancada (2/3 medalhas) e THPS1/THPS2 100% trancados!'
    );

    // Win 3rd THPS3 Gold Medal live in Tokyo (37) with Crash B. (Slot 20 -> OOB guard tested live on Podium!)
    await runLiveCompCampaignEnding({
      skaterSlot: 20,
      compLevelId: 37,
      scoreLoadWord: 0x3C110008, // 1st Place Gold!
      skipMovie: true,
      skipCredits: true,
      expMovieIdx: 37,           // T3PROS.STR!
      expCreditsGame: 3,         // THPS3 Credits (t3cred.txt + t3music.txt)!
      expQuadMode: 2,            // THPS3MUS.XA!
      seedFn: seedTestC,
      tag: 'THPS3-Tokyo-Crash20',
    });

    const downhillOpen = await gdb.callMips(RAM.FN_LevelIsOpenIn39, 38, skaterProgAddr(20));
    const pctT1AfterT3 = await sumPctRange(20, 11, 19);
    const pctT2AfterT3 = await sumPctRange(20, 0, 9);
    const bailsT2AfterT3 = await gdb.readU32(RAM.BailsThps2Flag);
    const vidUnlocksAfterT3 = await gdb.readU8(RAM.CampaignVidUnlocks + 20);
    check(downhillOpen === 1, 'Downhill (38) desbloqueada automaticamente ao conquistar a 3a medalha do THPS3!');
    check(pctT1AfterT3 === 0 && pctT2AfterT3 === 0, 'THPS1 e THPS2 permanecem estritamente em 0% apos zerar THPS3', `sumT1=${pctT1AfterT3}%, sumT2=${pctT2AfterT3}%`);
    check(bailsT2AfterT3 === 0 && vidUnlocksAfterT3 === 0x0C, 'Apenas videos do THPS3 (0x0C) liberados; THPS1 e THPS2 permanecem bloqueados', `bailsT2=${bailsT2AfterT3}, vidMask=0x${vidUnlocksAfterT3.toString(16)}`);

    // Enter newly unlocked Downhill (38) with Crash B. (Slot 20) and skate live!
    await launchLevelAndSkate(20, 38, 90, 'THPS3-Downhill38');
    } // end TEST C

    // -----------------------------------------------------------------------
    // TEST E: Fim Natural (Sem Pular Video nem Creditos) + Prata/Bronze (Bails)
    //         + Options -> Credits (State 17) + Options -> Movies + Reset Individual
    // -----------------------------------------------------------------------
    if (!ONLY_TEST || ONLY_TEST === 'E' || ONLY_TEST === 'OPT') {
    console.log('\n[TEST E] Fim Natural (Video + Creditos ate EOF sem pular) + Podio Prata/Bronze (T1BAILS) + Options->Credits (State 17) + Options->Movies');
    await resetAllCareersLive();

    // 1. Silver/Bronze 3rd Medal in Roswell (19) -> schedules T1BAILS.STR (36) AND runs BOTH T1BAILS.STR (594f)
    //    AND t1cred.txt ALL THE WAY TO NATURAL EOF WITHOUT SKIPPING!
    const seedTestE = async () => {
      await gdb.writeU16(thps1ExtAddr(0) + (14 - 11) * 2, 0x0400); // Chicago Gold
      await gdb.writeU16(thps1ExtAddr(0) + (17 - 11) * 2, 0x0800); // Burnside Silver (not 3 Golds!)
      await gdb.writeU32(RAM.GameCash + (0 * 24 + 0) * 4, 25000);
    };
    await seedTestE();

    if (ONLY_TEST !== 'OPT') {
      await runLiveCompCampaignEnding({
        skaterSlot: 0,
        compLevelId: 19,
        scoreLoadWord: 0x3C110008, // 1st Place Gold in Roswell + Burnside Silver -> 3 Medals (2G+1S, NOT 3 Golds!) -> schedules T1BAILS.STR (36)!
        skipMovie: false,          // DO NOT SKIP MOVIE -> full 594-frame MDEC+XA natural EOF!
        skipCredits: false,        // DO NOT SKIP CREDITS -> full t1cred.txt scroll + all @B BMPs to '#' EOF!
        expMovieIdx: 36,           // T1BAILS.STR!
        expCreditsGame: 1,
        expQuadMode: 3,
        seedFn: seedTestE,
        tag: 'NaturalEOF-T1BAILS+Credits',
      });
    } else {
      await gdb.writeU16(thps1ExtAddr(0) + (19 - 11) * 2, 0x0400);
      await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x02);
    }

    // Call Thps3_OptionsIsMovieUnlocked via exact options.bin +0x64E8 caller-frame ABI!
    const evalExtMovieUnlock = async (uType) => gdb.runRpc([
      0x27BDFFE8,                         // +0x08: addiu sp, sp, -24 (dummy options.bin +0x64DC frame)
      0xAFB00010,                         // +0x0C: sw s0, 16(sp)
      0x3C08A00F,                         // +0x10: lui t0, 0xA00F
      0x35082A4C,                         // +0x14: ori t0, t0, 0x2A4C (0xA00F2A20 + 0x2C!)
      0xAFA80014,                         // +0x18: sw t0, 20(sp)  (rs=29=$sp!)
      0x24030000 | (uType & 0xFFFF),      // +0x1C: addiu v1, zero, uType
      0x3C19800F,                         // +0x20: lui t9, 0x800F
      0x37393878,                         // +0x24: ori t9, t9, 0x3878 (Entry_OptionsIsMovieUnlocked)
      0x03200008,                         // +0x28: jr t9
      0x00000000,                         // +0x2C: nop (delay slot + return landing pad!)
    ]);

    // Verify live state right after winning 2G+1S in THPS1: T1BAILS (8) == 1, while T1PROS (7), T3PROS (9), T3BAILS (10) == 0!
    const live2G1S_7 = await evalExtMovieUnlock(7);
    const live2G1S_8 = await evalExtMovieUnlock(8);
    const live2G1S_9 = await evalExtMovieUnlock(9);
    const live2G1S_10 = await evalExtMovieUnlock(10);
    check(live2G1S_7 === 0 && live2G1S_8 === 1 && live2G1S_9 === 0 && live2G1S_10 === 0, '2 Ouros + 1 Prata em THPS1 libera APENAS T1BAILS (uType 8=1, T1PROS uType 7=0, THPS3=0)', `u7=${live2G1S_7}, u8=${live2G1S_8}, u9=${live2G1S_9}, u10=${live2G1S_10}`);

    // 1B. Replay Burnside (17) upgrading Silver -> 3rd Gold (2G+1S -> 3G) -> MUST schedule T1PROS.STR (35) & unlock uType 7!
    if (ONLY_TEST !== 'OPT') {
      const seedUpgradeT1 = async () => {
        await gdb.writeU16(thps1ExtAddr(0) + (14 - 11) * 2, 0x0400); // Chicago Gold
        await gdb.writeU16(thps1ExtAddr(0) + (17 - 11) * 2, 0x0800); // Burnside Silver (to upgrade!)
        await gdb.writeU16(thps1ExtAddr(0) + (19 - 11) * 2, 0x0400); // Roswell Gold
        await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x02);         // Only T1BAILS unlocked prior to upgrade
        await gdb.writeU32(RAM.GameCash + (0 * 24 + 0) * 4, 25000);
      };
      await runLiveCompCampaignEnding({
        skaterSlot: 0,
        compLevelId: 17,
        scoreLoadWord: 0x3C110008, // Upgrade Burnside Silver -> Gold -> 3 Golds in THPS1!
        skipMovie: true,
        skipCredits: true,
        expMovieIdx: 35,           // T1PROS.STR!
        expCreditsGame: 1,
        expQuadMode: 3,
        seedFn: seedUpgradeT1,
        tag: 'Upgrade-2G1S-to-3Golds-T1PROS',
      });
      const upg7 = await evalExtMovieUnlock(7);
      const upg8 = await evalExtMovieUnlock(8);
      const upg9 = await evalExtMovieUnlock(9);
      const upgMask = await gdb.readU8(RAM.CampaignVidUnlocks + 0);
      check(upg7 === 1 && upg8 === 1 && upg9 === 0 && upgMask === 0x03, 'Upgrade de Prata -> 3o Ouro em THPS1 dispara T1PROS.STR e libera uType 7 (0x03)', `u7=${upg7}, u8=${upg8}, u9=${upg9}, mask=0x${upgMask.toString(16)}`);

      // 1C. 80's Tony (Slot 0 Tony Hawk + Style C outfit == 2) winning 3 Golds in THPS2 Bullring (7) -> X\MS.STR (34) + bit 0x40!
      const seed80sTony = async () => {
        await gdb.writeU16(thps1ExtAddr(0) + (14 - 11) * 2, 0x0400);
        await gdb.writeU16(thps1ExtAddr(0) + (17 - 11) * 2, 0x0400);
        await gdb.writeU16(thps1ExtAddr(0) + (19 - 11) * 2, 0x0400);
        await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x03);         // Preserve THPS1 unlock
        await gdb.writeU16(RAM.CareerSkaters0 + 12 + 2 * 2, 0x0400); // Marseille Gold
        await gdb.writeU16(RAM.CareerSkaters0 + 12 + 5 * 2, 0x0400); // SkateStreet Gold
        await gdb.writeU32(RAM.GameCash + (1 * 24 + 0) * 4, 60000);  // THPS2 cash
      };
      await runLiveCompCampaignEnding({
        skaterSlot: 0,
        outfit: 2,                 // Style C = 80's Tony!
        compLevelId: 7,            // The Bullring
        scoreLoadWord: 0x3C110008, // 3rd Gold in THPS2!
        skipMovie: true,
        skipCredits: true,
        expMovieIdx: 34,           // X\MS.STR (idx 34, code -35)!
        expCreditsGame: 0,
        expQuadMode: 0,            // Native @M COMPILED.XA (quadActive == 0)!
        seedFn: seed80sTony,
        tag: '80sTony-THPS2-MS',
      });
      const tonyProg1 = await gdb.readU8(RAM.CareerSkaters0 + 1);
      const t1MaskAfterTony = await gdb.readU8(RAM.CampaignVidUnlocks + 0);
      check((tonyProg1 & 0x41) === 0x40 && t1MaskAfterTony === 0x03, "80's Tony (Slot 0, Outfit 2) dispara X\\MS.STR (34) e seta bit 0x40 (uType 5) preservando THPS1 (0x03)", `prog1=0x${tonyProg1.toString(16)}, t1Mask=0x${t1MaskAfterTony.toString(16)}`);
    }

    // 2. Open Options (State 17, options.bin) from Ferris Wheel, verify Options -> Movies -> Cinematics UI click & Game/Music Credits -> State 17!
    await gdb.waitFrames(60);            // Ensure Ferris Wheel swoop-in completed!
    await gdb.pressPad(PAD.LEFT, 3, 18); // Career Mode -> LEFT once -> Options on Ferris Wheel!
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_OptionsRun, 3, 18, 25000);
    const optGp = (await gdb.readRegs()).gpr[28] >>> 0;
    const optOvNode = await gdb.readU32((optGp + 0x2E8) >>> 0);
    const optOvBase = await gdb.readU32((optOvNode + 0x04) >>> 0);
    const bpOptTopSel = (optOvBase + 0x1AC0) >>> 0;     // every frame of State 20 top-level 0x350(s1) ($v0 = itemId)
    const bpOptMoviesLoop = (optOvBase + 0x20AC) >>> 0; // every frame of State 22 Movies sub-menu 0x358(s1)!
    const bpOptCinLoop = (optOvBase + 0x63C4) >>> 0;    // every frame of State 26 Cinematics CMoviesMenu::Update($a0 = CMoviesMenu*)!
    const bpOptCinAfterMov = (optOvBase + 0x648C) >>> 0;// right after PlayFullScreenMovie returns inside Cinematics!
    await gdb.continueToBp(bpOptTopSel, 25000);         // Wait until swoop-in finishes and State 20 top-level menu is live!
    check((await gdb.readU32(RAM.FrontEndState)) === 17, 'Abriu Menu Options (State 17, options.bin)', `ovBase=0x${optOvBase.toString(16)}`);

    await resetAllCareersLive();
    // All locked initially:
    const mLock7 = await evalExtMovieUnlock(7);
    const mLock8 = await evalExtMovieUnlock(8);
    const mLock9 = await evalExtMovieUnlock(9);
    const mLock10 = await evalExtMovieUnlock(10);
    check((mLock7 | mLock8 | mLock9 | mLock10) === 0, 'Options->Movies bloqueia todos os 4 videos THPS1/THPS3 antes das 3 medalhas');

    // Unlock ONLY THPS1 (bits 0..1 on Skater 0) -> uType 7 & 8 == 1, uType 9 & 10 == 0!
    await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x03);
    const mT1_7 = await evalExtMovieUnlock(7);
    const mT1_8 = await evalExtMovieUnlock(8);
    const mT1_9 = await evalExtMovieUnlock(9);
    const mT1_10 = await evalExtMovieUnlock(10);
    check(mT1_7 === 1 && mT1_8 === 1 && mT1_9 === 0 && mT1_10 === 0, 'Options->Movies libera apenas T1PROS/T1BAILS ao zerar THPS1 (THPS3 permanece bloqueado!)');

    // Unlock ONLY THPS3 on Crash B. Slot 20 (bit 0x08 = T3BAILS only) -> uType 10 == 1, uType 9 == 0!
    await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x00);
    await gdb.writeU8(RAM.CampaignVidUnlocks + 20, 0x08);
    const mT3_7 = await evalExtMovieUnlock(7);
    const mT3_9 = await evalExtMovieUnlock(9);
    const mT3_10 = await evalExtMovieUnlock(10);
    check(mT3_7 === 0 && mT3_9 === 0 && mT3_10 === 1, 'Options->Movies diferencia bit individual T3BAILS (Slot 20 Crash B.) sem liberar T3PROS ou THPS1!');

    // Unlock T1PROS/T1BAILS (0x03) so we can launch "THPS 1: Pros" (movieIdx=35, id=-36) LIVE via UI click inside Cinematics!
    await gdb.writeU8(RAM.CampaignVidUnlocks + 0, 0x03);

    // Navigate Options -> Movies (id=4) -> Cinematics (id=8) -> click "THPS 1: Pros" (-36) live!
    await gdb.continueToBp(bpOptTopSel, 20000);
    for (let step = 0; step < 8; step++) {
      const curTopId = (await gdb.readRegs()).gpr[2] | 0;
      if (curTopId === 4) break; // id=4 ("Movies")
      await gdb.pressPad(PAD.DOWN, 3, 10);
      await gdb.continueToBp(bpOptTopSel, 15000);
    }
    await gdb.pressPadAndCatchBp(PAD.CROSS, bpOptMoviesLoop, 3, 15, 25000); // Open Movies sub-menu (State 22, starts on id=8 Cinematics)
    await gdb.pressPadAndCatchBp(PAD.CROSS, bpOptCinLoop, 3, 15, 25000);    // Open Cinematics (State 26)
    const cinThis = (await gdb.readRegs()).gpr[4] >>> 0;
    const cinMenuPtr = await gdb.readU32((cinThis + 172) >>> 0);
    let foundT1Pros = false;
    for (let step = 0; step < 42; step++) {
      const selMovCode = (await gdb.callMips(0x80084F08, cinMenuPtr)) | 0;
      if (selMovCode === -36) { // ~35 = -36 ("THPS 1: Pros")
        foundT1Pros = true;
        break;
      }
      await gdb.pressPad(PAD.UP, 3, 10);
    }
    check(foundT1Pros, 'Options -> Movies -> Cinematics lista e permite selecionar "THPS 1: Pros" (id=-36)');
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_PlayFullScreenMov, 3, 15, 25000);
    const cinMovA0 = (await gdb.readRegs()).gpr[4] | 0;
    const cinMovIdx = cinMovA0 < 0 ? (~cinMovA0) : cinMovA0;
    check(cinMovIdx === 35, 'Clique real em "THPS 1: Pros" dentro de Cinematics dispara T1PROS.STR (idx=35)', `idx=${cinMovIdx}`);
    await gdb.continueToBp(RAM.BP_MovieLoopFrame, 25000);
    await gdb.waitFrames(35);
    await gdb.pressPadAndCatchBp(PAD.START, bpOptCinAfterMov, 2, 4, 45000);
    await gdb.continueToBp(bpOptCinLoop, 20000);
    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, bpOptMoviesLoop, 3, 15, 20000);
    check((await gdb.readU32(RAM.FrontEndState)) === 17, 'Retornou limpo de T1PROS.STR em Cinematics para o submenu Movies (State 17)');

    // Open Game Credits (id=9) live in UI and verify return to State 17 (Options), NOT State 0!
    await gdb.pressPad(PAD.DOWN, 3, 10);                                    // Move 1 slot down -> id=9 ("Game credits")
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_CreditsOpen, 3, 15, 25000);
    check(true, 'Abriu Options -> Movies -> Game Credits pelo menu de Opcoes');
    check((await gdb.readU32(RAM.CreditsReturnToWheel)) === 0, 'Options -> Game Credits entra com 23088($gp) == 0');
    await gdb.waitFrames(60);
    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_CreditsAfterRun, 4, 24, 30000);
    await gdb.continueToBp(RAM.BP_OptionsRun, 25000);
    await gdb.continueToBp(bpOptTopSel, 25000);
    check((await gdb.readU32(RAM.FrontEndState)) === 17, 'Sair de Options -> Game Credits retorna para Options (State 17), NAO para Roda Gigante!');

    // Also test Music Credits (id=10, *(0x800D826C)==2) live in UI -> verify return to State 17!
    for (let step = 0; step < 8; step++) {
      const curTopId = (await gdb.readRegs()).gpr[2] | 0;
      if (curTopId === 4) break;
      await gdb.pressPad(PAD.DOWN, 3, 10);
      await gdb.continueToBp(bpOptTopSel, 15000);
    }
    await gdb.pressPadAndCatchBp(PAD.CROSS, bpOptMoviesLoop, 3, 15, 25000);
    await gdb.pressPad(PAD.DOWN, 3, 10);                                    // id=9 Game credits
    await gdb.pressPad(PAD.DOWN, 3, 10);                                    // id=10 Music credits
    await gdb.pressPadAndCatchBp(PAD.CROSS, RAM.BP_CreditsOpen, 3, 15, 25000);
    const musCredMode = await gdb.readU32(RAM.PendingCredits);
    const musRetWheel = await gdb.readU32(RAM.CreditsReturnToWheel);
    check(musCredMode === 2 && musRetWheel === 0, 'Abriu Options -> Movies -> Music Credits com PendingCredits==2 e retorno=0', `mode=${musCredMode}, retWheel=${musRetWheel}`);
    await gdb.waitFrames(60);
    await gdb.pressPadAndCatchBp(PAD.TRIANGLE, RAM.BP_CreditsAfterRun, 4, 24, 30000);
    await gdb.continueToBp(RAM.BP_OptionsRun, 25000);
    await gdb.waitFrames(35);
    check((await gdb.readU32(RAM.FrontEndState)) === 17, 'Sair de Options -> Music Credits tambem retorna para Options (State 17)!');
    } // end TEST E

  } finally {
    cleanup();
  }

  if (sha256(fs.readFileSync(INI_PATH)) !== origIniSha || sha256(fs.readFileSync(GAME_INI_PATH)) !== origGameIniSha) {
    console.error('[FATAL] Falha ao restaurar settings.ini / SLUS-01066.ini!');
    process.exit(2);
  }

  console.log('\n========================================================================');
  if (errors.length === 0) {
    console.log('  DUCKSTATION LIVE SUITE: 100% APROVADO — 0 ERROS!');
    console.log('========================================================================');
    process.exit(0);
  } else {
    console.error(`  DUCKSTATION LIVE SUITE FALHOU: ${errors.length} ERRO(S)!`);
    for (const e of errors) console.error('  -', e);
    console.log('========================================================================');
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
