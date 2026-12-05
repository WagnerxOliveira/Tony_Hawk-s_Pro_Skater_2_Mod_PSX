'use strict';

const fs = require('fs');
const path = require('path');
const {
  ROOT, DATA_DIR, MEDIA_DIR, BUILD_DIR, ORIG_DIR,
  hex, ensureDir, writeJson, parseIsoFiles, loadWadCatalog,
  decodeSpuAdpcmToPcm16, decodeXaPayloadSectorsToPcm16,
  analyzePcm16, writeWavPcm16,
} = require('./common');

const { BAIL_SCREAM_SPECS, VAB_TARGETS } = require('../mod_bail_screams');

const AMBIENT_LEVEL_NAMES = [
  'The Hangar (Ambiente)',
  'School II (Ambiente)',
  'Marseille (Ambiente)',
  'NY City (Ambiente)',
  'Venice Beach (Ambiente)',
  'SkateStreet (Ambiente)',
  'Philadelphia (Ambiente)',
  'The Bullring (Ambiente)',
  'Chopper Drop (Ambiente)',
  'Skate Heaven (Ambiente)',
  'Park Editor (Ambiente)',
];

const VAB_BANK_LABELS = {
  'skate2.vab': 'Skatista 1P Masculino (incl. 9 Gritos de Queda)',
  'skate2g.vab': 'Skatista 1P Feminino (incl. 9 Gritos de Queda)',
  'skate2p.vab': 'Skatista 2P Splitscreen (incl. 9 Gritos de Queda)',
  'shell.vab': 'Interface / Menus (UI & Música Menu #157)',
  'hangar.vab': 'Fase 00 — The Hangar (+ Warehouse / Tomb Time)',
  'school2.vab': 'Fase 01 — School II (+ School / Flaming Passion)',
  'mar.vab': 'Fase 02 — Marseille (+ Burnside)',
  'ny.vab': 'Fase 03 — NY City (+ Mall / Downtown)',
  'venice.vab': 'Fase 04 — Venice Beach (+ Downhill Jam)',
  'ss.vab': 'Fase 05 — SkateStreet (+ Skate Park Chicago)',
  'philly.vab': 'Fase 06 — Philadelphia (+ Streets SF)',
  'bullring.vab': 'Fase 07 — The Bullring (+ Roswell)',
  'b1.vab': 'Fase 08 — Chopper Drop (Hawaii)',
  'heaven.vab': 'Fase 09 — Skate Heaven',
  'sked.vab': 'Fase 10 — Park Editor',
  'ware.vab': 'THPS1 Legacy — Warehouse (CD.WAD)',
  'sf.vab': 'THPS1 Legacy — San Francisco (CD.WAD)',
};

const CRASH_SFX_LABELS = {
  wumpa_50: 'Coleta Manga Wumpa (+$50)',
  crystal_100: 'Coleta Cristal de Poder (+$100)',
  diamond_250: 'Coleta Diamante / Gema (+$250)',
  aku_aku_g5: 'Máscara Aku Aku — "HOODABAGA!"',
  bail_whoa: 'Queda Crash #1 — "WHOA!"',
  bail_yip: 'Queda Crash #2 — "YIP / OOF!"',
  bail_splat: 'Queda Crash #3 — Impacto Splat',
  bail_smash: 'Queda Crash #4 — Smash Cartoon',
  bail_aaargh: 'Queda Crash #5 — "AAAARGH!"',
  bail_fall: 'Queda Crash #6 — Assovio de Queda',
  bail_laugh: 'Queda Crash #7 — Risada Uka Uka / Cortex',
  bail_crash: 'Queda Crash #8 — Tombo Crash',
};

const CRASH_MENU_LABELS = {
  crash_00_warped_title: 'Crash Bandicoot... WARPED!',
  crash_01_whoa: 'Crash: WHOA!',
  crash_02_hoodabaga: 'Aku Aku: HOODABAGA!',
  crash_03_cortex_muck: 'Dr. Cortex: Crash, Crash, Crash!',
  crash_04_ukauka_learn: 'Uka Uka: Miserable Bandicoots!',
  crash_05_akuaku_crystal: 'Aku Aku: Forgot the crystal!',
  crash_06_ukauka_crystals: 'Uka Uka: Give the crystals to me!',
  crash_07_ngin_meet: 'Dr. N. Gin: Crash Bandicoot, we meet!',
  crash_08_dingodile: 'Dingodile: Gday mates!',
  crash_09_tiny_crystal: 'Tiny Tiger: Stole pretty crystal!',
  crash_10_ukauka_gameover: 'Uka Uka: GAME OVER!',
  crash_11_crash_aaargh: 'Crash: AAAAARGH!',
};

function parseCompiledXaCredits(wadBuf, wadEntries) {
  const e = wadEntries.find(x => x.idx === 508);
  if (!e) return new Map();
  const txt = wadBuf.subarray(e.offset, e.offset + e.size).toString('latin1');
  const map = new Map();
  const blocks = txt.split(/@M/).slice(1);
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const m = lines[0].match(/^(\d+),(\d+)$/);
    if (!m) continue;
    const grp = parseInt(m[1], 10);
    const ch = parseInt(m[2], 10);
    const idx = grp * 8 + ch;
    const rawTitle = (lines[1] || '').replace(/^\{?'?|'\}?$/g, '').replace(/[{}']/g, '').trim();
    let artist = '';
    for (let i = 2; i < Math.min(6, lines.length); i++) {
      if (/^performed by:?$/i.test(lines[i])) {
        artist = lines[i + 1] || '';
        if (lines[i + 2] && /^FEATURING/i.test(lines[i + 2])) artist += ' ' + lines[i + 2];
        break;
      } else if (/^performed by:\s*(.+)$/i.test(lines[i])) {
        artist = lines[i].replace(/^performed by:\s*/i, '').trim();
        break;
      }
    }
    const albumLine = lines.find(l => /^from the album/i.test(l)) || '';
    map.set(idx, {
      title: rawTitle || `Faixa #${idx}`,
      artist: artist || 'Trilha Sonora THPS2',
      album: albumLine.replace(/^from the album\s*/i, '').trim(),
    });
  }
  return map;
}

/**
 * Exact Sony VAB v7 ('pBAV') + Neversoft .SFX parser.
 * Computes TRUE PS1 SPU playback frequency per VAG using VabTone (center, shift) + .SFX (midiNote):
 *   sampleRateHz = round(44100 * 2 ^ (((midiNote - center) - shift / 128) / 12))
 */
function parseVabWithSfx(vabBuf, sfxBuf) {
  if (vabBuf.length < 2080 || vabBuf.subarray(0, 4).toString('ascii') !== 'pBAV') {
    throw new Error('Header pBAV invalido');
  }
  const version = vabBuf.readUInt32LE(4);
  const nProg = vabBuf.readUInt16LE(18);
  const nToneHdr = vabBuf.readUInt16LE(20);
  const nVag = vabBuf.readUInt16LE(22);
  const vagTabOff = 2080 + nProg * 512;
  const vbStart = vagTabOff + 512;

  // Parse all VabTones (nProg x 16 tones, 32 bytes each)
  const tones = [];
  const tonesByVag = new Map();
  for (let p = 0; p < nProg; p++) {
    for (let t = 0; t < 16; t++) {
      const o = 2080 + p * 512 + t * 32;
      if (o + 32 > vabBuf.length) break;
      const vol = vabBuf[o + 2];
      const pan = vabBuf[o + 3];
      const center = vabBuf[o + 4];
      const shift = vabBuf[o + 5];
      const minNote = vabBuf[o + 6];
      const maxNote = vabBuf[o + 7];
      const adsr1 = vabBuf.readUInt16LE(o + 16);
      const adsr2 = vabBuf.readUInt16LE(o + 18);
      const vagId = vabBuf.readUInt16LE(o + 22);
      if (vagId >= 1 && vagId <= nVag) {
        const toneObj = { prog: p, tone: t, vol, pan, center, shift, minNote, maxNote, adsr1, adsr2, vagId };
        tones.push(toneObj);
        if (!tonesByVag.has(vagId)) tonesByVag.set(vagId, []);
        tonesByVag.get(vagId).push(toneObj);
      }
    }
  }

  // Parse optional Neversoft .SFX table (16 B per entry)
  const sfxByProgTone = new Map();
  const sfxEntries = [];
  if (sfxBuf && sfxBuf.length >= 16) {
    for (let o = 0; o + 16 <= sfxBuf.length; o += 16) {
      const flags = sfxBuf[o + 0];
      const prog = sfxBuf[o + 1];
      const tone = sfxBuf[o + 2];
      const midiNote = sfxBuf[o + 3];
      const volMul = sfxBuf.readUInt16LE(o + 6);
      const sfxId = sfxBuf.readUInt16LE(o + 8);
      if (prog < nProg && tone < 16) {
        const entry = { sfxOff: o, flags, prog, tone, midiNote, volMul, sfxId };
        sfxEntries.push(entry);
        const key = `${prog}:${tone}`;
        if (!sfxByProgTone.has(key)) sfxByProgTone.set(key, []);
        sfxByProgTone.get(key).push(entry);
      }
    }
  }

  // Extract all VAG payloads [1..nVag]
  const vags = [];
  let cur = vbStart;
  for (let v = 1; v <= nVag; v++) {
    const sz = vabBuf.readUInt16LE(vagTabOff + v * 2) * 8;
    const vagOffset = cur;
    const payload = vabBuf.subarray(cur, Math.min(vabBuf.length, cur + sz));
    cur += sz;

    const matchingTones = tonesByVag.get(v) || [];
    let bestTone = matchingTones[0] || null;
    let bestSfx = null;
    let allSfxIds = [];

    for (const tm of matchingTones) {
      const sfxList = sfxByProgTone.get(`${tm.prog}:${tm.tone}`) || [];
      for (const se of sfxList) {
        allSfxIds.push(se.sfxId);
        if (!bestSfx) {
          bestSfx = se;
          bestTone = tm;
        }
      }
    }

    let midiNote = 60;
    let center = bestTone ? bestTone.center : 72;
    let shift = bestTone ? bestTone.shift : 0;
    let rateSource = 'Orfao (fallback 11025 Hz)';
    let sampleRateHz = 11025;

    if (bestSfx && bestTone) {
      midiNote = bestSfx.midiNote;
      center = bestTone.center;
      shift = bestTone.shift;
      const semitones = (midiNote - center) - (shift / 128);
      sampleRateHz = Math.round(44100 * Math.pow(2, semitones / 12));
      rateSource = `SFX #${bestSfx.sfxId} (P${bestTone.prog}:T${bestTone.tone}, note=${midiNote}, center=${center}, shift=${shift})`;
    } else if (bestTone) {
      midiNote = 60;
      center = bestTone.center;
      shift = bestTone.shift;
      const semitones = (midiNote - center) - (shift / 128);
      sampleRateHz = Math.round(44100 * Math.pow(2, semitones / 12));
      rateSource = `VAB Tone (P${bestTone.prog}:T${bestTone.tone}, note=60, center=${center}, shift=${shift})`;
    }

    // Sanity clamp only for extreme malformed tones while preserving exact PS1 range [4000..44100]
    let rateClamped = false;
    if (sampleRateHz < 4000 || sampleRateHz > 44100) {
      sampleRateHz = Math.max(4000, Math.min(44100, sampleRateHz));
      rateClamped = true;
    }
    const spuPitch = Math.round((sampleRateHz / 44100) * 4096);

    vags.push({
      vagId: v,
      vagOffset,
      byteSize: payload.length,
      payload,
      prog: bestTone ? bestTone.prog : null,
      tone: bestTone ? bestTone.tone : null,
      vol: bestTone ? bestTone.vol : 127,
      pan: bestTone ? bestTone.pan : 64,
      center,
      shift,
      midiNote,
      sfxId: bestSfx ? bestSfx.sfxId : null,
      allSfxIds: [...new Set(allSfxIds)],
      sampleRateHz,
      spuPitch,
      spuPitchHex: hex(spuPitch, 4),
      rateSource,
      rateClamped,
    });
  }

  return { version, nProg, nToneHdr, nVag, vagTabOff, vbStart, vags, sfxEntriesCount: sfxEntries.length };
}

function isDummySilentVag(pcm, byteSize) {
  if (byteSize <= 64) return true;
  if (pcm.length === 0) return true;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = pcm[i] < 0 ? -pcm[i] : pcm[i];
    if (a > peak) peak = a;
  }
  return peak < 120;
}

function readWavQuickStats(wavPath) {
  const b = fs.readFileSync(wavPath);
  const channels = b.readUInt16LE(22);
  const sampleRate = b.readUInt32LE(24);
  const dataBytes = b.readUInt32LE(40);
  const pcm = new Int16Array(b.buffer, b.byteOffset + 44, dataBytes / 2);
  return { channels, sampleRate, fileBytes: b.length, ...analyzePcm16(pcm, sampleRate, channels) };
}

function runExtractAudio(opts = {}) {
  const force = Boolean(opts.force);
  console.log('=== [Audio] Extraindo e decodificando TODOS os audios PS1 com frequencia exata ===');

  const isoInfo = parseIsoFiles(path.join(BUILD_DIR, 'THPS2_MOD.bin'));
  const isoMap = new Map(isoInfo.files.map(f => [f.path.toUpperCase(), f]));
  const wadLba = isoMap.get('CD.WAD')?.lba || 455;
  const compiledXaLba = isoMap.get('COMPILED.XA')?.lba || 29112;
  const voicesLba = isoMap.get('VOICES.DAT')?.lba || 317893;
  const crashMusLba = isoMap.get('CRASHMUS.XA')?.lba || 325303;
  const thps3MusLba = isoMap.get('THPS3MUS.XA')?.lba || 361912;
  const thps1MusLba = isoMap.get('THPS1MUS.XA')?.lba || 398840;

  const slusOrig = fs.readFileSync(path.join(ORIG_DIR, 'SLUS_010.66'));
  const wadBuf = fs.readFileSync(path.join(ROOT, 'CD.WAD'));
  const origWadBuf = fs.readFileSync(path.join(ORIG_DIR, 'CD.WAD'));
  const wadEntries = loadWadCatalog();
  const wadByIdx = new Map(wadEntries.map(e => [e.idx, e]));

  const audioRoot = path.join(MEDIA_DIR, 'audio');
  ensureDir(audioRoot);

  const items = [];
  const bankSummaries = [];

  // -------------------------------------------------------------------------
  // 1. COMPILED.XA — 26 Tracks (11 Level Ambience + 15 Official THPS2 Songs)
  //    Exact 4x8 matrix: g_XATrackLengths @ 0x800BA4F4, 37.800 Hz Stereo!
  // -------------------------------------------------------------------------
  console.log('  [1/6] COMPILED.XA (26 faixas @ 37.800 Hz Estereo)...');
  const xaDir = path.join(audioRoot, 'compiled_xa');
  ensureDir(xaDir);
  const creditsMap = parseCompiledXaCredits(wadBuf, wadEntries);
  const ramToOff = a => (a - 0x80010000) + 0x800;

  const xaTable = [];
  for (let i = 0; i < 32; i++) {
    const ram = 0x800BA4F4 + i * 4;
    const len = slusOrig.readUInt32LE(ramToOff(ram));
    xaTable.push({ idx: i, grp: i >> 3, ch: i & 7, ram, slusOff: ramToOff(ram), len });
  }
  // Exact group start channel-sectors: sum of max length of previous groups
  const grpStarts = [0, 0, 0, 0];
  for (let g = 1; g < 4; g++) {
    let maxPrev = 0;
    for (let c = 0; c < 8; c++) {
      const v = xaTable[(g - 1) * 8 + c].len;
      if (v !== 0xFFFFFFFF && v > maxPrev) maxPrev = v;
    }
    grpStarts[g] = grpStarts[g - 1] + maxPrev;
  }

  const validXaTracks = xaTable.filter(t => t.len !== 0xFFFFFFFF && t.len > 0);
  const needXaDecode = force || validXaTracks.some(t => !fs.existsSync(path.join(xaDir, `compiled_xa_${String(t.idx).padStart(2, '0')}.wav`)));

  // Stream COMPILED.XA once and collect payloads per track if needed
  let xaPayloads = null;
  if (needXaDecode) {
    xaPayloads = new Map(validXaTracks.map(t => [t.idx, []]));
    const fd = fs.openSync(path.join(ROOT, 'COMPILED.XA'), 'r');
    const totalSec = Math.floor((fs.statSync(path.join(ROOT, 'COMPILED.XA')).size - 44) / 2352);
    const BATCH = 1024;
    const buf = Buffer.alloc(BATCH * 2352);
    const chCounter = new Int32Array(8);
    // Lookup by channel: sorted track ranges
    const byCh = Array.from({ length: 8 }, () => []);
    for (const t of validXaTracks) {
      const startChSec = grpStarts[t.grp];
      const endChSec = startChSec + t.len;
      byCh[t.ch].push({ idx: t.idx, startChSec, endChSec });
    }
    for (let s = 0; s < totalSec; s += BATCH) {
      const n = Math.min(BATCH, totalSec - s);
      fs.readSync(fd, buf, 0, n * 2352, 44 + s * 2352);
      for (let i = 0; i < n; i++) {
        const o = i * 2352 + 16;
        const ch = buf[o + 1];
        if (ch < 8) {
          const cs = chCounter[ch]++;
          for (const rng of byCh[ch]) {
            if (cs >= rng.startChSec && cs < rng.endChSec) {
              // Copy 2304 B XA payload (after 8B subheader)
              const payload = Buffer.allocUnsafe(2304);
              buf.copy(payload, 0, o + 8, o + 8 + 2304);
              xaPayloads.get(rng.idx).push(payload);
              break;
            }
          }
        }
      }
    }
    fs.closeSync(fd);
  }

  for (const t of validXaTracks) {
    const startChSec = grpStarts[t.grp];
    const startDiscOffSec = startChSec * 8 + t.ch;
    const endDiscOffSec = (startChSec + t.len - 1) * 8 + t.ch;
    const isMusic = t.grp >= 2;
    const credit = creditsMap.get(t.idx);
    const title = isMusic
      ? (credit ? `${credit.artist} — ${credit.title}` : `Trilha Sonora #${t.idx - 15}`)
      : (AMBIENT_LEVEL_NAMES[t.idx] || `Ambiente #${t.idx}`);

    const fileName = `compiled_xa_${String(t.idx).padStart(2, '0')}.wav`;
    const wavPath = path.join(xaDir, fileName);
    let dsp;
    if (needXaDecode) {
      const pcm = decodeXaPayloadSectorsToPcm16(xaPayloads.get(t.idx), true);
      writeWavPcm16(wavPath, pcm, 37800, 2);
      dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, 37800, 2) };
      xaPayloads.delete(t.idx); // free RAM immediately
    } else {
      dsp = readWavQuickStats(wavPath);
    }

    items.push({
      id: `compiled_xa_${t.idx}`,
      category: isMusic ? 'music_thps2' : 'ambience_thps2',
      categoryLabel: isMusic ? 'Música THPS2 (COMPILED.XA)' : 'Ambiente de Fase (COMPILED.XA)',
      bank: 'COMPILED.XA',
      title,
      subtitle: isMusic && credit?.album ? `Álbum: ${credit.album}` : `Grupo ${t.grp} · Canal XA ${t.ch} · 37.800 Hz Estéreo`,
      audioUrl: `media_local/audio/compiled_xa/${fileName}`,
      downloadName: `${String(t.idx).padStart(2, '0')}_${title.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48)}_37800Hz.wav`,
      sampleRateHz: 37800,
      channels: 2,
      codec: 'XA-ADPCM 4-bit (Coding=0x01)',
      durationSec: dsp.durationSec,
      wavBytes: dsp.fileBytes,
      dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
      address: {
        container: '\\COMPILED.XA;1',
        isoLbaStart: compiledXaLba + startDiscOffSec,
        isoLbaEnd: compiledXaLba + endDiscOffSec,
        tableRam: hex(t.ram),
        slusOffset: hex(t.slusOff, 6),
        xaChannel: t.ch,
        xaGroup: t.grp,
        channelSectors: t.len,
        channelStartSector: startChSec,
        summary: `COMPILED.XA [Grp ${t.grp} Ch ${t.ch}] · LBA ${compiledXaLba + startDiscOffSec}..${compiledXaLba + endDiscOffSec} · g_XATrackLengths[${t.idx}] @ ${hex(t.ram)} (SLUS +${hex(t.slusOff, 6)})`,
      },
    });
  }

  // -------------------------------------------------------------------------
  // 2. CRASHMUS.XA — 28 Crash Bandicoot 3 Songs @ 18.900 Hz Stereo (16 ch)
  // -------------------------------------------------------------------------
  console.log('  [2/6] CRASHMUS.XA (28 musicas Crash 3 @ 18.900 Hz Estereo)...');
  const cmDir = path.join(audioRoot, 'crashmus_xa');
  ensureDir(cmDir);
  const cmManifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'crash3_music_manifest.json'), 'utf8'));
  const cmRawPath = path.join(BUILD_DIR, 'staging_raw', 'CRASHMUS.XA');
  const needCmDecode = force || cmManifest.tracks.some(tr => !fs.existsSync(path.join(cmDir, `crashmus_${String(tr.id).padStart(2, '0')}_${tr.ename}.wav`)));

  let cmFd = null;
  if (needCmDecode) cmFd = fs.openSync(cmRawPath, 'r');

  for (const tr of cmManifest.tracks) {
    const fileName = `crashmus_${String(tr.id).padStart(2, '0')}_${tr.ename}.wav`;
    const wavPath = path.join(cmDir, fileName);
    let dsp;
    if (needCmDecode) {
      const payloads = [];
      const secBuf = Buffer.alloc(2336);
      for (let i = 0; i < tr.audioSectors; i++) {
        const discSec = tr.startOff + i * 16 + tr.ch;
        fs.readSync(cmFd, secBuf, 0, 2336, discSec * 2336);
        const p = Buffer.allocUnsafe(2304);
        secBuf.copy(p, 0, 8, 8 + 2304);
        payloads.push(p);
      }
      const pcm = decodeXaPayloadSectorsToPcm16(payloads, true);
      writeWavPcm16(wavPath, pcm, 18900, 2);
      dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, 18900, 2) };
    } else {
      dsp = readWavQuickStats(wavPath);
    }

    items.push({
      id: `crashmus_${tr.id}`,
      category: 'music_crash3',
      categoryLabel: 'Música Crash 3 (CRASHMUS.XA)',
      bank: 'CRASHMUS.XA',
      title: `${tr.ename} — ${tr.title}`,
      subtitle: `Variante: ${tr.variant} · Canal XA ${tr.ch}/15 · 18.900 Hz Estéreo (-14 LUFS)`,
      audioUrl: `media_local/audio/crashmus_xa/${fileName}`,
      downloadName: `Crash3_${String(tr.id).padStart(2, '0')}_${tr.ename}_18900Hz.wav`,
      sampleRateHz: 18900,
      channels: 2,
      codec: 'XA-ADPCM 4-bit (Coding=0x05)',
      durationSec: dsp.durationSec,
      wavBytes: dsp.fileBytes,
      dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
      address: {
        container: '\\CRASHMUS.XA;1 (51º arquivo ISO)',
        isoLbaStart: crashMusLba + tr.startOff + tr.ch,
        isoLbaEnd: crashMusLba + tr.endOff,
        xaChannel: tr.ch,
        audioSectors: tr.audioSectors,
        fileOffsetHex: hex((tr.startOff + tr.ch) * 2336),
        engineRam: '0x800ED800 (Setor 22 CRASH_MUS3)',
        summary: `CRASHMUS.XA [ID ${tr.id} ${tr.ename} Ch ${tr.ch}] · LBA ${crashMusLba + tr.startOff + tr.ch}..${crashMusLba + tr.endOff} · Setores ${tr.startOff}..${tr.endOff} · CRASH_MUS3 @ 0x800ED800`,
      },
    });
  }
  if (cmFd !== null) fs.closeSync(cmFd);

  // -------------------------------------------------------------------------
  // 2B. THPS3MUS.XA — 12 Licensed THPS3 Songs @ 18.900 Hz Stereo (16 ch)
  // -------------------------------------------------------------------------
  const t3mManifestPath = path.join(BUILD_DIR, 'thps3_music_manifest.json');
  const t3mRawPath = path.join(BUILD_DIR, 'staging_raw', 'THPS3MUS.XA');
  if (fs.existsSync(t3mManifestPath) && fs.existsSync(t3mRawPath)) {
    console.log('  [2B/6] THPS3MUS.XA (12 musicas licenciadas THPS3 @ 18.900 Hz Estereo)...');
    const t3mDir = path.join(audioRoot, 'thps3mus_xa');
    ensureDir(t3mDir);
    const t3mManifest = JSON.parse(fs.readFileSync(t3mManifestPath, 'utf8'));
    const needT3mDecode = force || t3mManifest.tracks.some(tr => !fs.existsSync(path.join(t3mDir, `thps3mus_${String(tr.id).padStart(2, '0')}.wav`)));
    let t3mFd = null;
    if (needT3mDecode) t3mFd = fs.openSync(t3mRawPath, 'r');

    for (const tr of t3mManifest.tracks) {
      const fileName = `thps3mus_${String(tr.id).padStart(2, '0')}.wav`;
      const wavPath = path.join(t3mDir, fileName);
      let dsp;
      if (needT3mDecode) {
        const payloads = [];
        const secBuf = Buffer.alloc(2336);
        for (let i = 0; i < tr.audioSectors; i++) {
          const discSec = tr.startOff + i * 16 + tr.ch;
          fs.readSync(t3mFd, secBuf, 0, 2336, discSec * 2336);
          const p = Buffer.allocUnsafe(2304);
          secBuf.copy(p, 0, 8, 8 + 2304);
          payloads.push(p);
        }
        const pcm = decodeXaPayloadSectorsToPcm16(payloads, true);
        writeWavPcm16(wavPath, pcm, 18900, 2);
        dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, 18900, 2) };
      } else {
        dsp = readWavQuickStats(wavPath);
      }

      const prettyWav = (tr.wav || '').replace(/^xa_\d+_/i, '').replace(/\.wav$/i, '').replace(/_-_/g, ' — ').replace(/_/g, ' ');
      items.push({
        id: `thps3mus_${tr.id}`,
        category: 'music_thps3',
        categoryLabel: 'Música THPS3 (THPS3MUS.XA)',
        bank: 'THPS3MUS.XA',
        title: `THPS3 OST #${String(tr.id + 1).padStart(2, '0')} — ${prettyWav || tr.title}`,
        subtitle: `Slot THPS3 #${tr.slot} · Canal XA ${tr.ch}/15 · 18.900 Hz Estéreo (-14 LUFS) · Sorteio Aleatório LevelSel`,
        audioUrl: `media_local/audio/thps3mus_xa/${fileName}`,
        downloadName: `THPS3_${String(tr.id + 1).padStart(2, '0')}_${tr.wav || fileName}`,
        sampleRateHz: 18900,
        channels: 2,
        codec: 'XA-ADPCM 4-bit (Coding=0x05)',
        durationSec: dsp.durationSec,
        wavBytes: dsp.fileBytes,
        dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
        address: {
          container: '\\THPS3MUS.XA;1 (53º arquivo ISO)',
          isoLbaStart: thps3MusLba + tr.startOff + tr.ch,
          isoLbaEnd: thps3MusLba + tr.endOff,
          xaChannel: tr.ch,
          audioSectors: tr.audioSectors,
          fileOffsetHex: hex((tr.startOff + tr.ch) * 2336),
          engineRam: '0x800F3770 (THPS3_CODE / Thps3_MusicTickDual)',
          summary: `THPS3MUS.XA [ID ${tr.id} Ch ${tr.ch}] · LBA ${thps3MusLba + tr.startOff + tr.ch}..${thps3MusLba + tr.endOff} · Setores ${tr.startOff}..${tr.endOff} · THPS3_CODE @ 0x800F3770`,
        },
      });
    }
    if (t3mFd !== null) fs.closeSync(t3mFd);
  }

  // -------------------------------------------------------------------------
  // 2C. THPS1MUS.XA — 10 Licensed THPS1 Tracks (18.900 Hz Stereo)
  // -------------------------------------------------------------------------
  const t1mManifestPath = path.join(BUILD_DIR, 'thps1_music_manifest.json');
  const t1mRawPath = path.join(BUILD_DIR, 'staging_raw', 'THPS1MUS.XA');
  if (fs.existsSync(t1mManifestPath) && fs.existsSync(t1mRawPath)) {
    console.log('  [2C/6] THPS1MUS.XA (10 musicas THPS1 @ 18.900 Hz Estereo)...');
    const t1mDir = path.join(audioRoot, 'thps1mus_xa');
    ensureDir(t1mDir);
    const t1mManifest = JSON.parse(fs.readFileSync(t1mManifestPath, 'utf8'));
    const needT1mDecode = force || t1mManifest.tracks.some(tr => !fs.existsSync(path.join(t1mDir, `thps1mus_${String(tr.id).padStart(2, '0')}.wav`)));
    let t1mFd = null;
    if (needT1mDecode) t1mFd = fs.openSync(t1mRawPath, 'r');

    for (const tr of t1mManifest.tracks) {
      const fileName = `thps1mus_${String(tr.id).padStart(2, '0')}.wav`;
      const wavPath = path.join(t1mDir, fileName);
      let dsp;
      if (needT1mDecode) {
        const payloads = [];
        const secBuf = Buffer.alloc(2336);
        for (let i = 0; i < tr.audioSectors; i++) {
          const discSec = tr.startOff + i * 16 + tr.ch;
          fs.readSync(t1mFd, secBuf, 0, 2336, discSec * 2336);
          const p = Buffer.allocUnsafe(2304);
          secBuf.copy(p, 0, 8, 8 + 2304);
          payloads.push(p);
        }
        const pcm = decodeXaPayloadSectorsToPcm16(payloads, true);
        writeWavPcm16(wavPath, pcm, 18900, 2);
        dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, 18900, 2) };
      } else {
        dsp = readWavQuickStats(wavPath);
      }

      const prettyTitle = (tr.artist && tr.song) ? `${tr.artist} — ${tr.song}` : tr.title;
      const safeDl = `${tr.artist || 'THPS1'}_${tr.song || tr.str}`.replace(/[^a-zA-Z0-9._-]+/g, '_');
      items.push({
        id: `thps1mus_${tr.id}`,
        category: 'music_thps1',
        categoryLabel: 'Música THPS1 (THPS1MUS.XA)',
        bank: 'THPS1MUS.XA',
        title: `THPS1 OST #${String(tr.id + 1).padStart(2, '0')} — ${prettyTitle}`,
        subtitle: `Origem ${tr.str} · Canal XA ${tr.ch}/15 · 18.900 Hz Estéreo (-14 LUFS) · Quad-XA Jukebox & Créditos THPS1`,
        audioUrl: `media_local/audio/thps1mus_xa/${fileName}`,
        downloadName: `THPS1_${String(tr.id + 1).padStart(2, '0')}_${safeDl}.wav`,
        sampleRateHz: 18900,
        channels: 2,
        codec: 'XA-ADPCM 4-bit (Coding=0x05)',
        durationSec: dsp.durationSec,
        wavBytes: dsp.fileBytes,
        dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
        address: {
          container: '\\THPS1MUS.XA;1 (54º arquivo ISO)',
          isoLbaStart: thps1MusLba + tr.startOff + tr.ch,
          isoLbaEnd: thps1MusLba + tr.endOff,
          xaChannel: tr.ch,
          audioSectors: tr.audioSectors,
          fileOffsetHex: hex((tr.startOff + tr.ch) * 2336),
          engineRam: '0x800F3778 (THPS3_CODE / Thps3_MusicTickDual)',
          summary: `THPS1MUS.XA [ID ${tr.id} Ch ${tr.ch}] · LBA ${thps1MusLba + tr.startOff + tr.ch}..${thps1MusLba + tr.endOff} · Setores ${tr.startOff}..${tr.endOff} · THPS3_CODE @ 0x800F3778`,
        },
      });
    }
    if (t1mFd !== null) fs.closeSync(t1mFd);
  }

  // -------------------------------------------------------------------------
  // 3. VOICES.DAT — 53 PlaySel Voices (11.025 Hz) + LULAO_GPBANK (6.891 Hz)
  //    + BOLSO_GPBANK (6.891 Hz) + CRASH_SFXBANK (12 VAGs w/ exact spuPitch)
  // -------------------------------------------------------------------------
  console.log('  [3/6] VOICES.DAT (53 vozes PlaySel + 28 GPBANK + 12 CRASH_SFXBANK)...');
  const voicesDir = path.join(audioRoot, 'voices');
  ensureDir(voicesDir);
  const voicesBuf = fs.readFileSync(path.join(ROOT, 'VOICES.DAT'));
  const vm = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'voices_manifest.json'), 'utf8'));

  // 3A. 53 PlaySel Menu Voices (11.025 Hz)
  for (let i = 0; i < vm.entries.length; i++) {
    const e = vm.entries[i];
    const fileOff = e.sectorOffset * 2048;
    const rawSpu = voicesBuf.subarray(fileOff, fileOff + e.byteSize);
    const fileName = `playsel_${String(i).padStart(2, '0')}_slot${e.skaterIdx}_${path.parse(e.file).name}.wav`;
    const wavPath = path.join(voicesDir, fileName);
    let dsp;
    if (force || !fs.existsSync(wavPath)) {
      const pcm = decodeSpuAdpcmToPcm16(rawSpu, { stopOnFlag1: true });
      writeWavPcm16(wavPath, pcm, vm.sampleRateHz, 1);
      dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, vm.sampleRateHz, 1) };
    } else {
      dsp = readWavQuickStats(wavPath);
    }

    const niceTitle = CRASH_MENU_LABELS[e.file] || path.parse(e.file).name.replace(/_/g, ' ');
    items.push({
      id: `voice_playsel_${i}`,
      category: 'voices_playsel',
      categoryLabel: 'Vozes Seleção PlaySel (VOICES.DAT)',
      bank: `VOICES.DAT — ${e.skater}`,
      skaterIdx: e.skaterIdx,
      skaterName: e.skater,
      title: `${e.skater} #${e.clipIdx + 1} — ${niceTitle}`,
      subtitle: `Fonte: ${e.file} · SPU Voz 23 @ 11.025 Hz (pitch ${vm.spuPitchHex})`,
      audioUrl: `media_local/audio/voices/${fileName}`,
      downloadName: `${e.skater.replace(/\s+/g, '_')}_PlaySel_${String(e.clipIdx + 1).padStart(2, '0')}_${path.parse(e.file).name}_11025Hz.wav`,
      sampleRateHz: vm.sampleRateHz,
      channels: 1,
      codec: 'SPU-ADPCM 4-bit Mono',
      durationSec: dsp.durationSec,
      wavBytes: dsp.fileBytes,
      dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
      address: {
        container: '\\VOICES.DAT;1 (49º arquivo ISO)',
        isoLbaStart: voicesLba + e.sectorOffset,
        isoLbaEnd: voicesLba + e.sectorOffset + e.sectorCount - 1,
        fileOffsetHex: hex(fileOff),
        sectorOffset: e.sectorOffset,
        sectorCount: e.sectorCount,
        adpcmBytes: e.byteSize,
        voicetblRam: hex(0x800E3010 + i * 16),
        spuRamAddr: vm.spuSlotStartHex,
        spuPitchHex: vm.spuPitchHex,
        summary: `VOICES.DAT +${hex(fileOff)} (Setor +${e.sectorOffset}, LBA ${voicesLba + e.sectorOffset}) · VOICETBL[${i}] @ ${hex(0x800E3010 + i * 16)} · SPU RAM ${vm.spuSlotStartHex} · Pitch ${vm.spuPitchHex}`,
      },
    });
  }

  // 3B. LULAO_GPBANK & BOLSO_GPBANK (6890.625 Hz -> 6891 Hz WAV, exact pitch 0x0280)
  for (const [bankKey, bankObj, skIdx, skName] of [
    ['lulao_gp', vm.gameplayBank, 2, 'Lulao'],
    ['bolso_gp', vm.bolsoGameplayBank, 3, 'Bolsonaro'],
  ]) {
    if (!bankObj) continue;
    const bankFileOff = bankObj.startSector * 2048;
    const gpRate = Math.round(bankObj.sampleRateHz); // 6891 Hz
    for (const ge of bankObj.entries) {
      const absOff = bankFileOff + ge.byteOffsetInBank;
      const rawSpu = voicesBuf.subarray(absOff, absOff + ge.byteSize);
      const fileName = `${bankKey}_${String(ge.slot).padStart(2, '0')}_${path.parse(ge.file).name}.wav`;
      const wavPath = path.join(voicesDir, fileName);
      let dsp;
      if (force || !fs.existsSync(wavPath)) {
        const pcm = decodeSpuAdpcmToPcm16(rawSpu, { stopOnFlag1: true });
        writeWavPcm16(wavPath, pcm, gpRate, 1);
        dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, gpRate, 1) };
      } else {
        dsp = readWavQuickStats(wavPath);
      }

      items.push({
        id: `voice_${bankKey}_${ge.slot}`,
        category: 'voices_gameplay',
        categoryLabel: 'Vozes Gameplay Zero-Stall (VOICES.DAT)',
        bank: bankKey === 'lulao_gp' ? 'LULAO_GPBANK' : 'BOLSO_GPBANK',
        skaterIdx: skIdx,
        skaterName: skName,
        title: `${skName} Gameplay #${ge.slot + 1} — ${path.parse(ge.file).name.replace(/_/g, ' ')}`,
        subtitle: `Anel 2× Zero-Stall · ${bankObj.sampleRateHz} Hz (pitch ${bankObj.spuPitchHex}) · Ring SPU 0x7F400..0x7FBFF`,
        audioUrl: `media_local/audio/voices/${fileName}`,
        downloadName: `${skName}_Gameplay_${String(ge.slot + 1).padStart(2, '0')}_${path.parse(ge.file).name}_6891Hz.wav`,
        sampleRateHz: gpRate,
        exactSampleRateHz: bankObj.sampleRateHz,
        channels: 1,
        codec: 'SPU-ADPCM 4-bit Mono (Gameplay Ring)',
        durationSec: dsp.durationSec,
        wavBytes: dsp.fileBytes,
        dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
        address: {
          container: '\\VOICES.DAT;1',
          isoLbaStart: voicesLba + bankObj.startSector + Math.floor(ge.byteOffsetInBank / 2048),
          fileOffsetHex: hex(absOff),
          bankStartSector: bankObj.startSector,
          offsetInBankHex: hex(ge.byteOffsetInBank, 6),
          adpcmBytes: ge.byteSize,
          spuRamAddr: '0x7F400..0x7FBFF',
          spuPitchHex: bankObj.spuPitchHex,
          summary: `VOICES.DAT +${hex(absOff)} (${bankKey === 'lulao_gp' ? 'LULAO_GPBANK' : 'BOLSO_GPBANK'} +${hex(ge.byteOffsetInBank, 5)}, LBA ${voicesLba + bankObj.startSector}) · Pitch ${bankObj.spuPitchHex} (${bankObj.sampleRateHz} Hz)`,
        },
      });
    }
  }

  // 3C. CRASH_SFXBANK (12 Authentic Crash 3 VAGs with individual GOOL spuPitch!)
  if (vm.crashSfxBank) {
    const csb = vm.crashSfxBank;
    const bankOff = csb.startSector * 2048;
    for (const ce of csb.entries) {
      const pitch = ce.spuPitch || csb.pitches[ce.slot];
      const exactHz = Math.round((44100 * pitch) / 4096);
      const absOff = bankOff + ce.byteOffsetInBank;
      const rawSpu = voicesBuf.subarray(absOff, absOff + ce.byteSize);
      const fileName = `crash_sfx_${String(ce.slot).padStart(2, '0')}_${ce.role}.wav`;
      const wavPath = path.join(voicesDir, fileName);
      let dsp;
      if (force || !fs.existsSync(wavPath)) {
        const pcm = decodeSpuAdpcmToPcm16(rawSpu, { stopOnFlag1: true });
        writeWavPcm16(wavPath, pcm, exactHz, 1);
        dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, exactHz, 1) };
      } else {
        dsp = readWavQuickStats(wavPath);
      }

      items.push({
        id: `crash_sfx_${ce.slot}`,
        category: 'sfx_crash3',
        categoryLabel: 'SFX Exclusivos Crash B. (CRASH_SFXBANK)',
        bank: 'CRASH_SFXBANK (VOICES.DAT)',
        skaterIdx: 20,
        skaterName: 'Crash B.',
        title: `Crash SFX #${ce.slot} — ${CRASH_SFX_LABELS[ce.role] || ce.role}`,
        subtitle: `Naughty Dog VAG: ${ce.file} · Pitch GOOL ${hex(pitch, 4)} → ${exactHz} Hz exatos`,
        audioUrl: `media_local/audio/voices/${fileName}`,
        downloadName: `CrashB_SFX_${String(ce.slot).padStart(2, '0')}_${ce.role}_${exactHz}Hz.wav`,
        sampleRateHz: exactHz,
        channels: 1,
        codec: 'SPU-ADPCM 4-bit Mono (Naughty Dog ADIO)',
        durationSec: dsp.durationSec,
        wavBytes: dsp.fileBytes,
        dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
        address: {
          container: '\\VOICES.DAT;1 (CRASH_SFXBANK)',
          isoLbaStart: voicesLba + csb.startSector + Math.floor(ce.byteOffsetInBank / 2048),
          fileOffsetHex: hex(absOff),
          bankStartSector: csb.startSector,
          offsetInBankHex: hex(ce.byteOffsetInBank, 5),
          adpcmBytes: ce.byteSize,
          engineRam: '0x800E5B40 (CRASH_SFX_CODE)',
          spuPitchHex: hex(pitch, 4),
          summary: `VOICES.DAT +${hex(absOff)} (CRASH_SFXBANK slot ${ce.slot}, LBA ${voicesLba + csb.startSector}) · CRASH_SFX_CODE @ 0x800E5B40 · Pitch ${hex(pitch, 4)} (${exactHz} Hz)`,
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. 9 Bail Screams Highlight (Mod vs. Original Redump comparison!)
  // -------------------------------------------------------------------------
  console.log('  [4/6] 9 Gritos de Queda (Mod vs. Original Redump)...');
  const bailDir = path.join(audioRoot, 'bail_screams');
  ensureDir(bailDir);
  const skate2ModEntry = wadByIdx.get(3);
  const skate2SfxEntry = wadByIdx.get(4);
  const skate2ModParsed = parseVabWithSfx(
    wadBuf.subarray(skate2ModEntry.offset, skate2ModEntry.offset + skate2ModEntry.size),
    wadBuf.subarray(skate2SfxEntry.offset, skate2SfxEntry.offset + skate2SfxEntry.size)
  );
  const skate2OrigParsed = parseVabWithSfx(
    origWadBuf.subarray(skate2ModEntry.offset, skate2ModEntry.offset + skate2ModEntry.size),
    origWadBuf.subarray(skate2SfxEntry.offset, skate2SfxEntry.offset + skate2SfxEntry.size)
  );

  for (const spec of BAIL_SCREAM_SPECS) {
    const mv = skate2ModParsed.vags.find(v => v.vagId === spec.vagId);
    const ov = skate2OrigParsed.vags.find(v => v.vagId === spec.vagId);
    // Mod scream
    const modFn = `bail_mod_${spec.slot}_${spec.name}.wav`;
    const modPath = path.join(bailDir, modFn);
    let modDsp;
    if (force || !fs.existsSync(modPath)) {
      const pcm = decodeSpuAdpcmToPcm16(mv.payload, { stopOnFlag1: true });
      writeWavPcm16(modPath, pcm, mv.sampleRateHz, 1);
      modDsp = { fileBytes: fs.statSync(modPath).size, ...analyzePcm16(pcm, mv.sampleRateHz, 1) };
    } else {
      modDsp = readWavQuickStats(modPath);
    }
    // Original Redump scream
    const origFn = `bail_orig_${spec.slot}_vag${spec.vagId}.wav`;
    const origPath = path.join(bailDir, origFn);
    let origDsp = null;
    if (ov && ov.byteSize > 64) {
      if (force || !fs.existsSync(origPath)) {
        const pcm = decodeSpuAdpcmToPcm16(ov.payload, { stopOnFlag1: true });
        if (!isDummySilentVag(pcm, ov.byteSize)) {
          writeWavPcm16(origPath, pcm, ov.sampleRateHz, 1);
          origDsp = { fileBytes: fs.statSync(origPath).size, ...analyzePcm16(pcm, ov.sampleRateHz, 1) };
        }
      } else {
        origDsp = readWavQuickStats(origPath);
      }
    }

    items.push({
      id: `bail_scream_${spec.slot}`,
      category: 'bail_screams',
      categoryLabel: '9 Gritos de Queda Rotativos (Mod v2.0)',
      bank: 'skate2/2g/2p.vab (Program 2)',
      title: `Grito de Queda #${spec.slot + 1} — ${spec.name} (SFX #${spec.sfxId})`,
      subtitle: `Fonte: ${spec.vid} @ ${spec.ss}s · P2:T${spec.tone} → VAG[${spec.vagId}] · ${mv.sampleRateHz} Hz (center=90, note=60)`,
      audioUrl: `media_local/audio/bail_screams/${modFn}`,
      origAudioUrl: origDsp ? `media_local/audio/bail_screams/${origFn}` : null,
      origSampleRateHz: ov ? ov.sampleRateHz : null,
      downloadName: `THPS2_Mod_GritoQueda_${spec.slot + 1}_${spec.name}_${mv.sampleRateHz}Hz.wav`,
      sampleRateHz: mv.sampleRateHz,
      channels: 1,
      codec: 'SPU-ADPCM 4-bit Mono (VAB Program 2)',
      durationSec: modDsp.durationSec,
      wavBytes: modDsp.fileBytes,
      dsp: { peakAbs: modDsp.peakAbs, rms: modDsp.rms, dcMean: modDsp.dcMean, clippedRatio: modDsp.clippedRatio },
      address: {
        container: 'CD.WAD[3, 520, 522] (skate2/2g/2p.vab)',
        cdHedIdx: 3,
        wadOffsetHex: hex(skate2ModEntry.offset + mv.vagOffset),
        vabInternalOffsetHex: hex(mv.vagOffset, 6),
        isoLbaStart: wadLba + Math.floor((skate2ModEntry.offset + mv.vagOffset) / 2048),
        vagId: spec.vagId,
        prog: 2,
        tone: spec.tone,
        sfxId: spec.sfxId,
        midiNote: 60,
        center: 90,
        shift: 0,
        spuPitchHex: mv.spuPitchHex,
        hookRam: '0x800E3400 (Hook_BailSfx via 0x800527B8)',
        summary: `skate2.vab [WAD[3] +${hex(mv.vagOffset, 5)}, WAD ${hex(skate2ModEntry.offset + mv.vagOffset)}] · P2:T${spec.tone} VAG[${spec.vagId}] SFX#${spec.sfxId} · Hook @ 0x800E3400`,
      },
    });
  }

  // -------------------------------------------------------------------------
  // 5. ALL 17 .VAB + .SFX Soundbanks in CD.WAD (Sony VAB v7 Exact Pitch)
  // -------------------------------------------------------------------------
  console.log('  [5/6] Todos os 17 bancos .VAB + .SFX em CD.WAD...');
  const vabRootDir = path.join(audioRoot, 'vab');
  ensureDir(vabRootDir);
  const vabEntries = wadEntries.filter(e => e.type === 'VAB');

  for (const ve of vabEntries) {
    const bankBase = path.parse(ve.name).name;
    const bankDir = path.join(vabRootDir, bankBase);
    ensureDir(bankDir);
    const vabBuf = wadBuf.subarray(ve.offset, ve.offset + ve.size);
    const sfxEntry = wadByIdx.get(ve.idx + 1);
    const sfxBuf = (sfxEntry && sfxEntry.size > 0)
      ? wadBuf.subarray(sfxEntry.offset, sfxEntry.offset + sfxEntry.size)
      : null;

    const parsed = parseVabWithSfx(vabBuf, sfxBuf);
    let extractedCount = 0;
    let dummyCount = 0;

    const catKey = ve.name === 'shell.vab'
      ? 'sfx_ui'
      : (/^skate2/.test(ve.name) ? 'sfx_skater' : 'sfx_levels');
    const catLabel = ve.name === 'shell.vab'
      ? 'SFX Menus & UI (shell.vab)'
      : (/^skate2/.test(ve.name) ? 'SFX Globais do Skatista (skate2*.vab)' : 'SFX das Fases (.VAB em CD.WAD)');

    for (const v of parsed.vags) {
      const fileName = `${bankBase}_vag${String(v.vagId).padStart(3, '0')}.wav`;
      const wavPath = path.join(bankDir, fileName);
      let dsp;
      if (force || !fs.existsSync(wavPath)) {
        const pcm = decodeSpuAdpcmToPcm16(v.payload, { stopOnFlag1: true });
        if (isDummySilentVag(pcm, v.byteSize)) {
          dummyCount++;
          continue;
        }
        writeWavPcm16(wavPath, pcm, v.sampleRateHz, 1);
        dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, v.sampleRateHz, 1) };
      } else {
        dsp = readWavQuickStats(wavPath);
      }

      extractedCount++;
      const isMenuMusic = (ve.name === 'shell.vab' && (v.allSfxIds.includes(157) || v.vagId === 14));
      const bailSpec = (/^skate2/.test(ve.name) && v.prog === 2)
        ? BAIL_SCREAM_SPECS.find(b => b.vagId === v.vagId)
        : null;

      let title = `${ve.name} · VAG #${v.vagId}`;
      if (isMenuMusic) title = `Música de Menu THPS2 (${ve.name} · SFX #157 · VAG #${v.vagId})`;
      else if (bailSpec) title = `Grito de Queda #${bailSpec.slot + 1} (${bailSpec.name}) — ${ve.name} VAG #${v.vagId}`;
      else if (v.sfxId !== null) title = `${bankBase.toUpperCase()} · SFX #${v.sfxId} (VAG #${v.vagId})`;

      const absWadOff = ve.offset + v.vagOffset;
      items.push({
        id: `vab_${bankBase}_${v.vagId}`,
        category: catKey,
        categoryLabel: catLabel,
        bank: ve.name,
        bankDesc: VAB_BANK_LABELS[ve.name] || ve.name,
        title,
        subtitle: `${v.rateSource} · ${v.sampleRateHz} Hz · Pitch ${v.spuPitchHex}`,
        audioUrl: `media_local/audio/vab/${bankBase}/${fileName}`,
        downloadName: `${bankBase}_VAG${String(v.vagId).padStart(3, '0')}${v.sfxId !== null ? `_SFX${v.sfxId}` : ''}_${v.sampleRateHz}Hz.wav`,
        sampleRateHz: v.sampleRateHz,
        channels: 1,
        codec: 'SPU-ADPCM 4-bit Mono (Sony VAB v7)',
        durationSec: dsp.durationSec,
        wavBytes: dsp.fileBytes,
        dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
        address: {
          container: `CD.WAD[${ve.idx}] (${ve.name})`,
          cdHedIdx: ve.idx,
          hashHex: ve.hashHex,
          wadBankOffsetHex: ve.offsetHex,
          vabInternalOffsetHex: hex(v.vagOffset, 6),
          wadAbsoluteOffsetHex: hex(absWadOff),
          isoLbaStart: wadLba + Math.floor(absWadOff / 2048),
          vagId: v.vagId,
          prog: v.prog,
          tone: v.tone,
          sfxId: v.sfxId,
          allSfxIds: v.allSfxIds,
          midiNote: v.midiNote,
          center: v.center,
          shift: v.shift,
          spuPitchHex: v.spuPitchHex,
          adpcmBytes: v.byteSize,
          summary: `${ve.name} [CD.HED[${ve.idx}] ${ve.hashHex}] · WAD ${hex(absWadOff)} (VAB +${hex(v.vagOffset, 5)}, LBA ${wadLba + Math.floor(absWadOff / 2048)}) · P${v.prog ?? '-'}:T${v.tone ?? '-'} VAG[${v.vagId}]${v.sfxId !== null ? ` SFX#${v.sfxId}` : ''} · ${v.sampleRateHz} Hz`,
        },
      });
    }

    bankSummaries.push({
      source: 'THPS2 CD.WAD',
      name: ve.name,
      desc: VAB_BANK_LABELS[ve.name] || ve.name,
      cdHedIdx: ve.idx,
      hashHex: ve.hashHex,
      wadOffsetHex: ve.offsetHex,
      sizeBytes: ve.size,
      nProg: parsed.nProg,
      nTone: parsed.nToneHdr,
      nVag: parsed.nVag,
      sfxEntries: parsed.sfxEntriesCount,
      extractedCount,
      dummyCount,
    });
  }

  // -------------------------------------------------------------------------
  // 6. THPS1 .VAB Banks (EXTRAIDOS_ARQUIVOS_THPS1/04_Audio_Bancos_VAB/)
  // -------------------------------------------------------------------------
  console.log('  [6/6] Bancos .VAB do THPS1 (SLUS-00860)...');
  const thps1VabDir = path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', '04_Audio_Bancos_VAB');
  const thps1OutDir = path.join(audioRoot, 'thps1_vab');
  ensureDir(thps1OutDir);
  if (fs.existsSync(thps1VabDir)) {
    const files = fs.readdirSync(thps1VabDir).filter(f => /\.vab$/i.test(f)).sort();
    for (const fn of files) {
      const bankBase = path.parse(fn).name;
      const bankDir = path.join(thps1OutDir, bankBase);
      ensureDir(bankDir);
      const vabBuf = fs.readFileSync(path.join(thps1VabDir, fn));
      const parsed = parseVabWithSfx(vabBuf, null);
      let extractedCount = 0;
      let dummyCount = 0;

      for (const v of parsed.vags) {
        const fileName = `thps1_${bankBase}_vag${String(v.vagId).padStart(3, '0')}.wav`;
        const wavPath = path.join(bankDir, fileName);
        let dsp;
        if (force || !fs.existsSync(wavPath)) {
          const pcm = decodeSpuAdpcmToPcm16(v.payload, { stopOnFlag1: true });
          if (isDummySilentVag(pcm, v.byteSize)) {
            dummyCount++;
            continue;
          }
          writeWavPcm16(wavPath, pcm, v.sampleRateHz, 1);
          dsp = { fileBytes: fs.statSync(wavPath).size, ...analyzePcm16(pcm, v.sampleRateHz, 1) };
        } else {
          dsp = readWavQuickStats(wavPath);
        }
        extractedCount++;
        items.push({
          id: `thps1_vab_${bankBase}_${v.vagId}`,
          category: 'sfx_thps1',
          categoryLabel: 'SFX Originais THPS1 (SLUS-00860)',
          bank: `THPS1 / ${fn}`,
          title: `THPS1 ${bankBase.toUpperCase()} · VAG #${v.vagId}`,
          subtitle: `${v.rateSource} · ${v.sampleRateHz} Hz · Pitch ${v.spuPitchHex}`,
          audioUrl: `media_local/audio/thps1_vab/${bankBase}/${fileName}`,
          downloadName: `THPS1_${bankBase}_VAG${String(v.vagId).padStart(3, '0')}_${v.sampleRateHz}Hz.wav`,
          sampleRateHz: v.sampleRateHz,
          channels: 1,
          codec: 'SPU-ADPCM 4-bit Mono (THPS1 VAB)',
          durationSec: dsp.durationSec,
          wavBytes: dsp.fileBytes,
          dsp: { peakAbs: dsp.peakAbs, rms: dsp.rms, dcMean: dsp.dcMean, clippedRatio: dsp.clippedRatio },
          address: {
            container: `THPS1 SLUS-00860 (${fn})`,
            vabInternalOffsetHex: hex(v.vagOffset, 6),
            vagId: v.vagId,
            prog: v.prog,
            tone: v.tone,
            midiNote: v.midiNote,
            center: v.center,
            shift: v.shift,
            spuPitchHex: v.spuPitchHex,
            adpcmBytes: v.byteSize,
            summary: `THPS1 ${fn} [VAB +${hex(v.vagOffset, 5)}] · P${v.prog ?? '-'}:T${v.tone ?? '-'} VAG[${v.vagId}] · ${v.sampleRateHz} Hz`,
          },
        });
      }

      bankSummaries.push({
        source: 'THPS1 SLUS-00860',
        name: fn,
        desc: `Banco original THPS1 (${bankBase})`,
        sizeBytes: vabBuf.length,
        nProg: parsed.nProg,
        nTone: parsed.nToneHdr,
        nVag: parsed.nVag,
        extractedCount,
        dummyCount,
      });
    }
  }

  // Category totals
  const byCategory = {};
  for (const it of items) {
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  const catalog = {
    generatedAt: new Date().toISOString(),
    totalItems: items.length,
    totalDurationSec: Number(items.reduce((s, it) => s + (it.durationSec || 0), 0).toFixed(2)),
    byCategory,
    categories: [
      { id: 'music_thps1', label: '10 Músicas THPS1 (THPS1MUS.XA)', count: byCategory.music_thps1 || 0 },
      { id: 'music_thps2', label: 'Músicas THPS2 (COMPILED.XA)', count: byCategory.music_thps2 || 0 },
      { id: 'ambience_thps2', label: 'Ambiente de Fases (COMPILED.XA)', count: byCategory.ambience_thps2 || 0 },
      { id: 'music_thps3', label: '12 Músicas THPS3 (THPS3MUS.XA)', count: byCategory.music_thps3 || 0 },
      { id: 'music_crash3', label: '28 Músicas Crash 3 (CRASHMUS.XA)', count: byCategory.music_crash3 || 0 },
      { id: 'voices_playsel', label: '53 Vozes Seleção (VOICES.DAT)', count: byCategory.voices_playsel || 0 },
      { id: 'voices_gameplay', label: '28 Vozes Gameplay Zero-Stall', count: byCategory.voices_gameplay || 0 },
      { id: 'bail_screams', label: '9 Gritos de Queda (Mod vs Orig)', count: byCategory.bail_screams || 0 },
      { id: 'sfx_crash3', label: '12 SFX Crash B. (CRASH_SFXBANK)', count: byCategory.sfx_crash3 || 0 },
      { id: 'sfx_ui', label: 'SFX Menus & UI (shell.vab)', count: byCategory.sfx_ui || 0 },
      { id: 'sfx_skater', label: 'SFX Skatistas (skate2*.vab)', count: byCategory.sfx_skater || 0 },
      { id: 'sfx_levels', label: 'SFX das Fases (13 .VAB THPS2)', count: byCategory.sfx_levels || 0 },
      { id: 'sfx_thps1', label: 'SFX Originais THPS1 (10 .VAB)', count: byCategory.sfx_thps1 || 0 },
    ],
    vabBanks: bankSummaries,
    items,
  };

  writeJson(path.join(DATA_DIR, 'audio_catalog.json'), catalog);
  console.log(`  [OK] ${items.length} audios catalogados e decodificados em WAV (${(catalog.totalDurationSec / 60).toFixed(1)} min totais).`);
  return catalog;
}

if (require.main === module) runExtractAudio({ force: process.argv.includes('--force') });
module.exports = { runExtractAudio, parseVabWithSfx };
