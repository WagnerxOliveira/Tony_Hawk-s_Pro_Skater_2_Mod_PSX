#!/usr/bin/env node
'use strict';

/**
 * Tony Hawk's Pro Skater 1 (PS1 / SLUS-00860) — 10-Track Official Soundtrack CD-XA Builder
 *
 * Extracts ALL 10 verified licensed THPS1 PS1 soundtrack tracks directly from the retail
 * THPS1 Mode 2 Form 2 .STR streams in EXTRAIDOS_ARQUIVOS_THPS1/01_ISO_Raiz/ (bit-exact Sony
 * Green Book 37.8 kHz Mono 4-bit XA-ADPCM decoder on Submode=0x64 Coding=0x00 audio sectors),
 * masters every track to -14.0 LUFS (matching THPS2 COMPILED.XA -13.9 LUFS, CRASHMUS.XA, &
 * THPS3MUS.XA!) with 30 Hz highpass + 8.8 kHz Nyquist anti-aliasing lowpass, encodes via
 * psxavenc (-q -t xa -f 18900 -c 2 -b 4 -F 1 -C 0), and interleaves all 10 tracks across 16
 * hardware CD-XA stereo channels (ch 0..9 active, ch 10..15 valid silent XA sectors) with
 * exact Mode 2 Form 2 EDC (0xD8018001).
 *
 * Outputs:
 *   - build/staging_raw/THPS1MUS.XA     (when --stage-iso; default build/thps1_staging/THPS1MUS.XA)
 *   - build/thps1_music_manifest.json   (Exact 10-track manifest for Quad-XA MIPS engine)
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const THPS1_ISO_DIR = path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', '01_ISO_Raiz');
const CACHE_DIR = path.join(ROOT, 'build', 'thps1_music_cache');
const STAGE_XA_PATH = path.join(ROOT, 'build', 'thps1_staging', 'THPS1MUS.XA');
const RAW_XA_PATH = path.join(ROOT, 'build', 'staging_raw', 'THPS1MUS.XA');
const MANIFEST_PATH = path.join(ROOT, 'build', 'thps1_music_manifest.json');

const FFMPEG_EXE = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');
const PSXAVENC_EXE = path.join(ROOT, 'tools', 'bin', 'psxavenc', 'bin', 'psxavenc.exe');

const CACHE_VERSION = 'v1_thps1_18900s_lufs14';
const NUM_XA_CHANNELS = 16;          // 18900 Hz Stereo 4-bit ADPCM = 16 interleaved channels @ 2x CD speed (9.375 audSec/s/ch)
const XA_CODING_18K_STEREO = 0x05;   // bit0=1 (Stereo), bit2=1 (18900 Hz), bit4=0 (4-bit ADPCM)
const GAP_AUDIO_SECTORS = 4;

// Exact 10 official licensed THPS1 PS1 soundtrack tracks (verified against music.txt & SLUS_008.60)
const THPS1_SOUNDTRACK = [
  { id: 0, str: 'DK.STR',       artist: 'Dead Kennedys',        song: 'Police Truck',                 title: 'Dead Kennedys - Police Truck' },
  { id: 1, str: 'ERNIES.STR',   artist: 'The Ernies',           song: 'Here & Now',                   title: 'The Ernies - Here & Now' },
  { id: 2, str: 'EVENRUDE.STR', artist: 'Even Rude',            song: 'Vilified',                     title: 'Even Rude - Vilified' },
  { id: 3, str: 'GOLDFING.STR', artist: 'Goldfinger',           song: 'Superman',                     title: 'Goldfinger - Superman' },
  { id: 4, str: 'PRIMUS.STR',   artist: 'Primus',               song: 'Jerry Was a Race Car Driver',  title: 'Primus - Jerry Was a Race Car Driver' },
  { id: 5, str: 'SPEED.STR',    artist: 'Speedealer',           song: 'Screamer / Nothing to Me',     title: 'Speedealer - Screamer / Nothing to Me' },
  { id: 6, str: 'ST.STR',       artist: 'Suicidal Tendencies',  song: 'Cyco Vision',                  title: 'Suicidal Tendencies - Cyco Vision' },
  { id: 7, str: 'SUICIDE.STR',  artist: 'The Suicide Machines', song: 'New Girl',                     title: 'The Suicide Machines - New Girl' },
  { id: 8, str: 'UNSANE.STR',   artist: 'Unsane',               song: 'Committed',                    title: 'Unsane - Committed' },
  { id: 9, str: 'VANDALS.STR',  artist: 'The Vandals',          song: 'Euro-Barge',                   title: 'The Vandals - Euro-Barge' },
];

// Sony Yellow/Green Book Mode 2 Form 2 EDC table (polynomial 0xD8018001)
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

// Bit-exact Sony Green Book XA-ADPCM 4-bit decoder (supports Coding=0x00 37.8kHz Mono & Coding=0x01 37.8kHz Stereo)
const XA_K0 = [0, 60, 115, 98];
const XA_K1 = [0, 0, -52, -55];

function decodeThps1StrToWavBuffer(strPath) {
  const raw = fs.readFileSync(strPath);
  if (raw.length % 2336 !== 0) {
    throw new Error(`STR tamanho nao multiplo de 2336B: ${strPath} (${raw.length})`);
  }
  const nSec = raw.length / 2336;
  // Pre-count audio sectors
  let audSectors = 0;
  let coding = -1;
  for (let s = 0; s < nSec; s++) {
    const o = s * 2336;
    if ((raw[o + 2] & 0x04) !== 0 && raw[o] === 1 && raw[o + 1] === 1) {
      if (coding < 0) coding = raw[o + 3];
      audSectors++;
    }
  }
  if (audSectors < 100) {
    throw new Error(`STR sem setores de audio XA suficientes (${audSectors}): ${strPath}`);
  }
  const isStereo = (coding & 0x01) !== 0;
  const sampleRate = (coding & 0x04) ? 18900 : 37800;
  const chCount = isStereo ? 2 : 1;
  // 18 sound groups * 8 sound units * 28 samples = 4032 mono samples (or 2016 stereo frames) per sector
  const framesPerSec = isStereo ? (18 * 4 * 28) : (18 * 8 * 28);
  const totalFrames = audSectors * framesPerSec;
  const pcmBytes = totalFrames * chCount * 2;

  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + pcmBytes, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(chCount, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * chCount * 2, 28);
  wav.writeUInt16LE(chCount * 2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(pcmBytes, 40);

  let s1L = 0, s2L = 0, s1R = 0, s2R = 0;
  let wOff = 44;

  for (let s = 0; s < nSec; s++) {
    const o = s * 2336;
    if ((raw[o + 2] & 0x04) === 0 || raw[o] !== 1 || raw[o + 1] !== 1) continue;
    for (let g = 0; g < 18; g++) {
      const gb = o + 8 + g * 128;
      if (!isStereo) {
        for (let u = 0; u < 8; u++) {
          const hb = raw[gb + (u < 4 ? u : (8 + u - 4))];
          let shift = hb & 0x0F; if (shift > 12) shift = 9;
          const flt = (hb >> 4) & 0x03;
          const f0 = XA_K0[flt], f1 = XA_K1[flt];
          const byteIdx = u >> 1, isHi = u & 1;
          for (let w = 0; w < 28; w++) {
            const db = raw[gb + 16 + w * 4 + byteIdx];
            const nib = isHi ? ((db >> 4) & 0x0F) : (db & 0x0F);
            const signed = (nib << 28) >> 16;
            let pcm = (signed >> shift) + ((s1L * f0 + s2L * f1 + 32) >> 6);
            if (pcm > 32767) pcm = 32767; else if (pcm < -32768) pcm = -32768;
            s2L = s1L; s1L = pcm;
            wav.writeInt16LE(pcm, wOff);
            wOff += 2;
          }
        }
      } else {
        for (let pair = 0; pair < 4; pair++) {
          const uL = pair * 2, uR = pair * 2 + 1;
          const hbL = raw[gb + (uL < 4 ? uL : (8 + uL - 4))];
          const hbR = raw[gb + (uR < 4 ? uR : (8 + uR - 4))];
          let shL = hbL & 0x0F; if (shL > 12) shL = 9;
          let shR = hbR & 0x0F; if (shR > 12) shR = 9;
          const f0L = XA_K0[(hbL >> 4) & 3], f1L = XA_K1[(hbL >> 4) & 3];
          const f0R = XA_K0[(hbR >> 4) & 3], f1R = XA_K1[(hbR >> 4) & 3];
          for (let w = 0; w < 28; w++) {
            const db = raw[gb + 16 + w * 4 + pair];
            const nibL = db & 0x0F, nibR = (db >> 4) & 0x0F;
            let pL = (((nibL << 28) >> 16) >> shL) + ((s1L * f0L + s2L * f1L + 32) >> 6);
            let pR = (((nibR << 28) >> 16) >> shR) + ((s1R * f0R + s2R * f1R + 32) >> 6);
            if (pL > 32767) pL = 32767; else if (pL < -32768) pL = -32768;
            if (pR > 32767) pR = 32767; else if (pR < -32768) pR = -32768;
            s2L = s1L; s1L = pL;
            s2R = s1R; s1R = pR;
            wav.writeInt16LE(pL, wOff);
            wav.writeInt16LE(pR, wOff + 2);
            wOff += 4;
          }
        }
      }
    }
  }
  return { wav, audSectors, sampleRate, chCount, durSec: totalFrames / sampleRate };
}

function buildSilentXaSector(ch) {
  const sec = Buffer.alloc(2336, 0);
  sec[0] = 0x01; sec[1] = ch & 0x1F; sec[2] = 0x64; sec[3] = XA_CODING_18K_STEREO;
  sec[4] = 0x01; sec[5] = ch & 0x1F; sec[6] = 0x64; sec[7] = XA_CODING_18K_STEREO;
  for (let g = 0; g < 18; g++) {
    const base = 8 + g * 128;
    sec.fill(0x0C, base, base + 16);
  }
  sec.writeUInt32LE(calcEdc(sec, 0, 2332) >>> 0, 2332);
  return sec;
}

function verifyXaFile(xaPath, maxAudioSectors) {
  const fd = fs.openSync(xaPath, 'r');
  const st = fs.fstatSync(fd);
  const totalSectors = maxAudioSectors * NUM_XA_CHANNELS;
  if (st.size !== totalSectors * 2336) {
    fs.closeSync(fd);
    throw new Error(`THPS1MUS.XA size mismatch: ${st.size} != ${totalSectors * 2336}`);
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
    throw new Error(`THPS1MUS.XA verification FAILED: badSub=${badSub}, badEdc=${badEdc}, badAdpcm=${badAdpcm}, chCnt=${JSON.stringify(chCnt)}`);
  }
  return { totalSectors, badSub, badEdc, badAdpcm };
}

function buildThps1MusicXa(opts = {}) {
  const forceRebuild = !!opts.force;
  const stageIso = opts.stageIso !== undefined ? !!opts.stageIso : true;
  const outPath = stageIso ? RAW_XA_PATH : STAGE_XA_PATH;

  if (!fs.existsSync(FFMPEG_EXE)) throw new Error(`ffmpeg.exe nao encontrado: ${FFMPEG_EXE}`);
  if (!fs.existsSync(PSXAVENC_EXE)) throw new Error(`psxavenc.exe nao encontrado: ${PSXAVENC_EXE}`);

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  console.log(`\n=== THPS1 PS1 Soundtrack XA Builder (10 Faixas -> 16-Ch 18.9 kHz Stereo CD-XA) ===`);

  const trackXaBufs = new Array(THPS1_SOUNDTRACK.length);
  let builtCount = 0, cachedCount = 0;

  for (let idx = 0; idx < THPS1_SOUNDTRACK.length; idx++) {
    const tr = THPS1_SOUNDTRACK[idx];
    const srcStr = path.join(THPS1_ISO_DIR, tr.str);
    if (!fs.existsSync(srcStr)) {
      throw new Error(`STR THPS1 nao encontrado: ${srcStr}`);
    }
    const cacheFile = path.join(CACHE_DIR, `${String(idx).padStart(2, '0')}_${tr.str.replace(/\.str$/i, '').toLowerCase()}_${CACHE_VERSION}.xa`);

    if (!forceRebuild && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size >= 2336 * 50) {
      const buf = fs.readFileSync(cacheFile);
      if (buf.length % 2336 === 0) {
        trackXaBufs[idx] = buf;
        cachedCount++;
        continue;
      }
    }

    const t0 = Date.now();
    const tmpSrcWav = path.join(CACHE_DIR, `_tmp_t1_${idx}_src.wav`);
    const tmp18Wav = path.join(CACHE_DIR, `_tmp_t1_${idx}_18k.wav`);

    const dec = decodeThps1StrToWavBuffer(srcStr);
    fs.writeFileSync(tmpSrcWav, dec.wav);

    // Master to -14.0 LUFS (matching THPS2 COMPILED.XA, CRASHMUS.XA & THPS3MUS.XA), stereo 18.9 kHz with 8.8 kHz Nyquist filter
    const ff = spawnSync(FFMPEG_EXE, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', tmpSrcWav,
      '-af', 'pan=stereo|c0=c0|c1=c0,highpass=f=30,lowpass=f=8800,loudnorm=I=-14.0:TP=-1.0:LRA=7,aresample=18900',
      '-ar', '18900', '-ac', '2', '-c:a', 'pcm_s16le',
      tmp18Wav,
    ], { stdio: 'inherit' });
    if (ff.status !== 0) throw new Error(`ffmpeg falhou na faixa THPS1 #${idx} (${tr.str})`);

    const enc = spawnSync(PSXAVENC_EXE, [
      '-q', '-t', 'xa', '-f', '18900', '-c', '2', '-b', '4', '-F', '1', '-C', '0',
      tmp18Wav, cacheFile,
    ], { stdio: 'inherit' });
    if (enc.status !== 0) throw new Error(`psxavenc falhou na faixa THPS1 #${idx} (${tr.str})`);

    try { fs.unlinkSync(tmpSrcWav); } catch (_) {}
    try { fs.unlinkSync(tmp18Wav); } catch (_) {}

    const xaBuf = fs.readFileSync(cacheFile);
    if (xaBuf.length % 2336 !== 0) throw new Error(`Tamanho XA invalido para faixa #${idx}: ${xaBuf.length}`);
    trackXaBufs[idx] = xaBuf;
    builtCount++;
    const nAud = xaBuf.length / 2336;
    console.log(`  [${String(idx + 1).padStart(2)}/10] ${tr.str.padEnd(12)} (${tr.title}) -> ${String(nAud).padStart(4)} audSec (${(nAud / 9.375).toFixed(1).padStart(5)}s) [${Date.now() - t0}ms]`);
  }
  console.log(`  Encode concluido: ${builtCount} geradas, ${cachedCount} reaproveitadas do cache.`);

  // Assign 1 track per channel across ch 0..9 (10 songs -> 0 sequential latency, instant startAudioSec=0!)
  const manifestTracks = [];
  let maxAudioSectors = 0;
  for (let i = 0; i < THPS1_SOUNDTRACK.length; i++) {
    const nAud = trackXaBufs[i].length / 2336;
    if (nAud + GAP_AUDIO_SECTORS > maxAudioSectors) maxAudioSectors = nAud + GAP_AUDIO_SECTORS;
    const startAudioSec = 0;
    const endAudioSec = Math.max(4, nAud - 2);
    if (endAudioSec >= 4096) {
      throw new Error(`Faixa THPS1 #${i} excede 12-bit endAudioSec (${endAudioSec} >= 4096)!`);
    }
    manifestTracks.push({
      id: i,
      str: THPS1_SOUNDTRACK[i].str,
      artist: THPS1_SOUNDTRACK[i].artist,
      song: THPS1_SOUNDTRACK[i].song,
      title: THPS1_SOUNDTRACK[i].title,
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
  console.log(`  Interleaving 16-Ch (10 faixas ativas ch 0..9): maxAudioSec=${maxAudioSectors} (${(maxAudioSectors / 9.375).toFixed(1)}s) -> ${totalDiscSectors} setores (${(totalDiscSectors * 2336 / 1048576).toFixed(2)} MB)`);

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
        if (ch < THPS1_SOUNDTRACK.length && aSec < manifestTracks[ch].audioSectors) {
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

  const vRes = verifyXaFile(outPath, maxAudioSectors);
  console.log(`  [VERIFY] ${vRes.totalSectors}/${vRes.totalSectors} setores verificados: badSub=${vRes.badSub}, badEdc=${vRes.badEdc}, badAdpcm=${vRes.badAdpcm} -> 100% PASS!`);

  const manifest = {
    version: CACHE_VERSION,
    fileName: 'THPS1MUS.XA',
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
  console.log(`  [OK] THPS1MUS.XA gravado : ${outPath}`);
  console.log(`  [OK] Manifesto gravado   : ${MANIFEST_PATH} (10/10 faixas THPS1 prontas!)`);
  return manifest;
}

module.exports = { buildThps1MusicXa, THPS1_SOUNDTRACK };

if (require.main === module) {
  const force = process.argv.includes('--force');
  const stageIso = !process.argv.includes('--no-stage-iso');
  buildThps1MusicXa({ force, stageIso });
}
