#!/usr/bin/env node
'use strict';

/**
 * Tony Hawk's Pro Skater 3 (PS1 / SLUS-01419) — 12-Track Licensed Soundtrack CD-XA Builder
 *
 * Encodes ALL 12 verified licensed THPS3 PS1 soundtrack tracks (SLUS_014.19 COMPILED.XA
 * Group 2 Ch 0..7 + Group 3 Ch 0..3 = Slots 16..27, verified via XA_SelectNextTrack @ 0x80039844)
 * into a 16-channel 18.9 kHz Stereo 4-bit CD-XA stream (identical hardware format to CRASHMUS.XA):
 *   - Masters every track to -14.0 LUFS (matching THPS2 COMPILED.XA -13.9 LUFS & CRASHMUS.XA!)
 *     with clean 30 Hz highpass + 8.8 kHz Nyquist anti-aliasing lowpass.
 *   - Encodes via psxavenc (-q -t xa -f 18900 -c 2 -b 4 -F 1 -C 0) with per-track disk cache in
 *     build/thps3_music_cache/ for sub-second subsequent rebuilds.
 *   - Interleaves all 12 tracks cleanly across 16 hardware CD-XA stereo channels (ch 0..11 active,
 *     ch 12..15 valid silent XA sectors) with exact Sony Green Book Mode 2 Form 2 EDC.
 *   - Self-verifies EVERY sector (subheader, coding 0x05, Form 2 EDC, ADPCM shift<=12 & filter<=4).
 *
 * Outputs (isolated staging by default; --stage-iso copies directly to build/staging_raw/THPS3MUS.XA):
 *   - build/thps3_staging/THPS3MUS.XA     (Raw Mode 2 Form 2, 2336 B/sector)
 *   - build/thps3_music_manifest.json     (Exact 12-track manifest for MIPS engine integration)
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const THPS3_WAV_DIR = path.join(ROOT, 'thps3', 'extracted', 'audio', 'wav', 'soundtrack');
const CACHE_DIR = path.join(ROOT, 'build', 'thps3_music_cache');
const STAGE_XA_PATH = path.join(ROOT, 'build', 'thps3_staging', 'THPS3MUS.XA');
const RAW_XA_PATH = path.join(ROOT, 'build', 'staging_raw', 'THPS3MUS.XA');
const MANIFEST_PATH = path.join(ROOT, 'build', 'thps3_music_manifest.json');

const FFMPEG_EXE = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');
const PSXAVENC_EXE = path.join(ROOT, 'tools', 'bin', 'psxavenc', 'bin', 'psxavenc.exe');

const CACHE_VERSION = 'v1_thps3_18900s_lufs14';
const NUM_XA_CHANNELS = 16;          // 18900 Hz Stereo 4-bit ADPCM = 16 interleaved channels @ 2x CD speed
const XA_CODING_18K_STEREO = 0x05;   // bit0=1 (Stereo), bit2=1 (18900 Hz), bit4=0 (4-bit ADPCM)
const GAP_AUDIO_SECTORS = 4;

// Exact 12 licensed THPS3 PS1 soundtrack tracks (COMPILED.XA Groups 2..3 = Slots 16..27, xa_09..xa_20)
const THPS3_SOUNDTRACK = [
  { id: 0,  slot: 16, wav: 'xa_09_bodyjar_-_not_the_same.wav',                        title: 'THPS3 OST #01 (Slot 16)' },
  { id: 1,  slot: 17, wav: 'xa_10_rollins_band_-_what_s_the_matter_man.wav',          title: 'THPS3 OST #02 (Slot 17)' },
  { id: 2,  slot: 18, wav: 'xa_11_redman_-_let_s_get_dirty.wav',                      title: 'THPS3 OST #03 (Slot 18)' },
  { id: 3,  slot: 19, wav: 'xa_12_afi_-_the_boy_who_destroyed_the_world.wav',         title: 'THPS3 OST #04 (Slot 19)' },
  { id: 4,  slot: 20, wav: 'xa_13_the_mad_capsule_markets_-_pulse.wav',               title: 'THPS3 OST #05 (Slot 20)' },
  { id: 5,  slot: 21, wav: 'xa_14_adolescents_-_amoeba.wav',                          title: 'THPS3 OST #06 (Slot 21)' },
  { id: 6,  slot: 22, wav: 'xa_15_red_hot_chili_peppers_-_fight_like_a_brave.wav',    title: 'THPS3 OST #07 (Slot 22)' },
  { id: 7,  slot: 23, wav: 'xa_16_xzibit_-_paparazzi.wav',                            title: 'THPS3 OST #08 (Slot 23)' },
  { id: 8,  slot: 24, wav: 'xa_17_house_of_pain_-_i_m_a_swing_it.wav',                title: 'THPS3 OST #09 (Slot 24)' },
  { id: 9,  slot: 25, wav: 'xa_18_mot_rhead_-_ace_of_spades.wav',                     title: 'THPS3 OST #10 (Slot 25)' },
  { id: 10, slot: 26, wav: 'xa_19_krs_one_-_hush.wav',                                title: 'THPS3 OST #11 (Slot 26)' },
  { id: 11, slot: 27, wav: 'xa_20_nextmen_-_amongst_madness.wav',                     title: 'THPS3 OST #12 (Slot 27)' },
];

// Sony Yellow/Green Book Mode 2 Form 2 EDC table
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

function buildSilentXaSector(ch) {
  const sec = Buffer.alloc(2336, 0);
  sec[0] = 0x01; sec[1] = ch & 0x1F; sec[2] = 0x64; sec[3] = XA_CODING_18K_STEREO;
  sec[4] = 0x01; sec[5] = ch & 0x1F; sec[6] = 0x64; sec[7] = XA_CODING_18K_STEREO;
  // Standard PSX XA-ADPCM silent sound groups (18 groups * 128 B = 2304 B, shift=12 filter=0 -> 0x0C)
  for (let g = 0; g < 18; g++) {
    const base = 8 + g * 128;
    sec.fill(0x0C, base, base + 16);
  }
  sec.writeUInt32LE(calcEdc(sec, 0, 2332) >>> 0, 2332);
  return sec;
}

function verifyXaFile(xaPath, expectedTracks, maxAudioSectors) {
  const fd = fs.openSync(xaPath, 'r');
  const st = fs.fstatSync(fd);
  const totalSectors = maxAudioSectors * NUM_XA_CHANNELS;
  if (st.size !== totalSectors * 2336) {
    fs.closeSync(fd);
    throw new Error(`THPS3MUS.XA size mismatch: ${st.size} != ${totalSectors * 2336}`);
  }
  const BATCH = 256;
  const buf = Buffer.alloc(BATCH * 2336);
  let badSub = 0, badEdc = 0, badAdpcm = 0;
  const chCnt = new Array(NUM_XA_CHANNELS).fill(0);
  let sIdx = 0;
  while (sIdx < totalSectors) {
    const n = Math.min(BATCH, totalSectors - sIdx);
    fs.readSync(fd, buf, 0, n * 2336, sIdx * 2336);
    for (let i = 0; i < n; i++) {
      const o = i * 2336;
      const expCh = (sIdx + i) % NUM_XA_CHANNELS;
      if (
        buf[o + 0] !== 0x01 || buf[o + 1] !== expCh || buf[o + 2] !== 0x64 || buf[o + 3] !== XA_CODING_18K_STEREO ||
        buf[o + 4] !== 0x01 || buf[o + 5] !== expCh || buf[o + 6] !== 0x64 || buf[o + 7] !== XA_CODING_18K_STEREO
      ) {
        badSub++;
      } else {
        chCnt[expCh]++;
      }
      const edc = buf.readUInt32LE(o + 2332);
      if (edc !== calcEdc(buf, o, 2332)) badEdc++;
      for (let g = 0; g < 18; g++) {
        const gb = o + 8 + g * 128;
        for (let k = 0; k < 16; k++) {
          const b = buf[gb + k];
          if ((b & 0x0F) > 12 || ((b >>> 4) & 0x0F) > 3) { badAdpcm++; break; }
        }
      }
    }
    sIdx += n;
  }
  fs.closeSync(fd);
  if (badSub || badEdc || badAdpcm || chCnt.some(c => c !== maxAudioSectors)) {
    throw new Error(`THPS3MUS.XA verification FAILED: badSub=${badSub}, badEdc=${badEdc}, badAdpcm=${badAdpcm}, chCnt=${JSON.stringify(chCnt)}`);
  }
  return { totalSectors, badSub, badEdc, badAdpcm };
}

function buildThps3MusicXa(opts = {}) {
  const forceRebuild = !!opts.force;
  const stageIso = !!opts.stageIso;
  const outPath = stageIso ? RAW_XA_PATH : STAGE_XA_PATH;

  if (!fs.existsSync(FFMPEG_EXE)) throw new Error(`ffmpeg.exe nao encontrado: ${FFMPEG_EXE}`);
  if (!fs.existsSync(PSXAVENC_EXE)) throw new Error(`psxavenc.exe nao encontrado: ${PSXAVENC_EXE}`);

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  console.log(`\n=== THPS3 PS1 Soundtrack XA Builder (12 Faixas -> 16-Ch 18.9 kHz Stereo CD-XA) ===`);

  const trackXaBufs = new Array(THPS3_SOUNDTRACK.length);
  let builtCount = 0, cachedCount = 0;

  for (let idx = 0; idx < THPS3_SOUNDTRACK.length; idx++) {
    const tr = THPS3_SOUNDTRACK[idx];
    const srcWav = path.join(THPS3_WAV_DIR, tr.wav);
    if (!fs.existsSync(srcWav)) {
      throw new Error(`WAV THPS3 nao encontrado: ${srcWav}`);
    }
    const cacheFile = path.join(CACHE_DIR, `${String(idx).padStart(2, '0')}_slot${tr.slot}_${CACHE_VERSION}.xa`);

    if (!forceRebuild && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size >= 2336 * 50) {
      const buf = fs.readFileSync(cacheFile);
      if (buf.length % 2336 === 0) {
        trackXaBufs[idx] = buf;
        cachedCount++;
        continue;
      }
    }

    const t0 = Date.now();
    const tmp18 = path.join(CACHE_DIR, `_tmp_t3_${idx}_18k.wav`);

    // Master to -14.0 LUFS (matching THPS2 COMPILED.XA & CRASHMUS.XA) with 8.8 kHz Nyquist anti-aliasing
    const ff = spawnSync(FFMPEG_EXE, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', srcWav,
      '-af', 'highpass=f=30,lowpass=f=8800,loudnorm=I=-14.0:TP=-1.0:LRA=7,aresample=18900',
      '-ar', '18900', '-ac', '2', '-c:a', 'pcm_s16le',
      tmp18,
    ], { stdio: 'inherit' });
    if (ff.status !== 0) throw new Error(`ffmpeg falhou na faixa THPS3 #${idx} (${tr.wav})`);

    const enc = spawnSync(PSXAVENC_EXE, [
      '-q', '-t', 'xa', '-f', '18900', '-c', '2', '-b', '4', '-F', '1', '-C', '0',
      tmp18, cacheFile,
    ], { stdio: 'inherit' });
    if (enc.status !== 0) throw new Error(`psxavenc falhou na faixa THPS3 #${idx} (${tr.wav})`);

    try { fs.unlinkSync(tmp18); } catch (_) {}

    const xaBuf = fs.readFileSync(cacheFile);
    if (xaBuf.length % 2336 !== 0) throw new Error(`Tamanho XA invalido para faixa #${idx}: ${xaBuf.length}`);
    trackXaBufs[idx] = xaBuf;
    builtCount++;
    const nAud = xaBuf.length / 2336;
    console.log(`  [${String(idx + 1).padStart(2)}/12] Slot ${tr.slot} -> ${String(nAud).padStart(4)} audSec (${(nAud / 9.375).toFixed(1).padStart(5)}s) [${Date.now() - t0}ms]`);
  }
  console.log(`  Encode concluido: ${builtCount} geradas, ${cachedCount} reaproveitadas do cache.`);

  // Assign 1 track per channel across ch 0..11 (12 songs -> 0 sequential latency, exact theoretical minimum span!)
  const manifestTracks = [];
  let maxAudioSectors = 0;
  for (let i = 0; i < THPS3_SOUNDTRACK.length; i++) {
    const nAud = trackXaBufs[i].length / 2336;
    if (nAud + GAP_AUDIO_SECTORS > maxAudioSectors) maxAudioSectors = nAud + GAP_AUDIO_SECTORS;
    const startAudioSec = 0;
    const endAudioSec = Math.max(4, nAud - 2);
    if (endAudioSec >= 4096) {
      throw new Error(`Faixa #${i} excede 12-bit endAudioSec (${endAudioSec} >= 4096)!`);
    }
    manifestTracks.push({
      id: i,
      slot: THPS3_SOUNDTRACK[i].slot,
      wav: THPS3_SOUNDTRACK[i].wav,
      title: THPS3_SOUNDTRACK[i].title,
      durSec: Number((nAud / 9.375).toFixed(2)),
      ch: i,
      startAudioSec,
      endAudioSec,
      audioSectors: nAud,
      startOff: startAudioSec * NUM_XA_CHANNELS,
      endOff: endAudioSec * NUM_XA_CHANNELS,
      packedU32: (((i & 0xF) << 24) | ((endAudioSec & 0xFFF) << 12) | (startAudioSec & 0xFFF)) >>> 0,
    });
  }

  const totalDiscSectors = maxAudioSectors * NUM_XA_CHANNELS;
  console.log(`  Interleaving 16-Ch (12 faixas ativas ch 0..11): maxAudioSec=${maxAudioSectors} (${(maxAudioSectors / 9.375).toFixed(1)}s) -> ${totalDiscSectors} setores (${(totalDiscSectors * 2336 / 1048576).toFixed(2)} MB)`);

  // Stream-write interleaved THPS3MUS.XA (Raw 2336 B/sector, File=1, Ch=0..15, Submode=0x64, Coding=0x05, valid Form 2 EDC!)
  const silentByCh = Array.from({ length: NUM_XA_CHANNELS }, (_, ch) => buildSilentXaSector(ch));
  const outFd = fs.openSync(outPath, 'w');
  const BATCH_GROUPS = 64;
  const batchBuf = Buffer.alloc(BATCH_GROUPS * NUM_XA_CHANNELS * 2336);

  let curGroup = 0;
  while (curGroup < maxAudioSectors) {
    const nGroups = Math.min(BATCH_GROUPS, maxAudioSectors - curGroup);
    let dstOff = 0;
    for (let g = 0; g < nGroups; g++) {
      const aSec = curGroup + g;
      for (let ch = 0; ch < NUM_XA_CHANNELS; ch++) {
        if (ch < THPS3_SOUNDTRACK.length && aSec < manifestTracks[ch].audioSectors) {
          const srcBuf = trackXaBufs[ch];
          srcBuf.copy(batchBuf, dstOff, aSec * 2336, (aSec + 1) * 2336);
          batchBuf[dstOff + 0] = 0x01;
          batchBuf[dstOff + 1] = ch & 0x1F;
          batchBuf[dstOff + 2] = 0x64;
          batchBuf[dstOff + 3] = XA_CODING_18K_STEREO;
          batchBuf[dstOff + 4] = 0x01;
          batchBuf[dstOff + 5] = ch & 0x1F;
          batchBuf[dstOff + 6] = 0x64;
          batchBuf[dstOff + 7] = XA_CODING_18K_STEREO;
          batchBuf.writeUInt32LE(calcEdc(batchBuf, dstOff, 2332) >>> 0, dstOff + 2332);
        } else {
          silentByCh[ch].copy(batchBuf, dstOff);
        }
        dstOff += 2336;
      }
    }
    fs.writeSync(outFd, batchBuf, 0, dstOff);
    curGroup += nGroups;
  }
  fs.closeSync(outFd);

  // Full forensic sector-by-sector verification!
  const vRes = verifyXaFile(outPath, manifestTracks, maxAudioSectors);
  console.log(`  [VERIFY] ${vRes.totalSectors}/${vRes.totalSectors} setores verificados: badSub=${vRes.badSub}, badEdc=${vRes.badEdc}, badAdpcm=${vRes.badAdpcm} -> 100% PASS!`);

  const manifest = {
    version: CACHE_VERSION,
    fileName: 'THPS3MUS.XA',
    sampleRateHz: 18900,
    channels: 2,
    codingByte: XA_CODING_18K_STEREO,
    interleaveChannels: NUM_XA_CHANNELS,
    packingFormat: 'u32[ch:4@24 | endAudioSec:12@12 | startAudioSec:12@0]',
    maxAudioSectors,
    totalDiscSectors,
    fileBytes: totalDiscSectors * 2336,
    tracks: manifestTracks,
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`  [OK] THPS3MUS.XA gravado : ${outPath}`);
  console.log(`  [OK] Manifesto gravado   : ${MANIFEST_PATH} (12/12 faixas THPS3 prontas!)`);
  return manifest;
}

module.exports = { buildThps3MusicXa, THPS3_SOUNDTRACK };

if (require.main === module) {
  const force = process.argv.includes('--force');
  const stageIso = process.argv.includes('--stage-iso');
  buildThps3MusicXa({ force, stageIso });
}
