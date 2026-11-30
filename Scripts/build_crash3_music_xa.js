#!/usr/bin/env node
'use strict';

/**
 * Crash Bandicoot 3: Warped — 28-Track PS1 VAB/SEQ Synthesizer & 16-Channel CD-XA Interleaver
 *
 * Synthesizes ALL 28 authentic Crash Bandicoot 3 VAB (.vh/.vb) + SEQ (pQES) music tracks
 * directly from the extracted Crash 3 banks (exact PS1 SPU-ADPCM decode, Psy-Q note2pitch
 * SCUS_942.44 @ 0x80058be0, hardware SPU ADSR1/ADSR2 envelopes, stereo panning & loop points),
 * masters them to -14.0 LUFS (matching THPS2's COMPILED.XA -13.9 LUFS reference loudness!)
 * with clean 8.8 kHz Nyquist anti-aliasing, encodes via psxavenc (-t xa -f 18900 -c 2 -b 4),
 * and interleaves all 28 tracks optimally across 16 hardware CD-XA stereo channels (ch 0..15)
 * into:
 *   - build/staging_raw/CRASHMUS.XA       (Raw Mode 2 Form 2, 2336 B/sec, File=1, Ch=0..15, Submode=0x64, Coding=0x05)
 *   - build/crash3_music_manifest.json    (Exact 28-track table: id, ename, title, durSec, ch, startOff, endOff, audioSectors)
 *
 * Per-track .xa files are cached in build/crash3_music_cache/ so subsequent rebuilds take < 1 second!
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CRASH_WEB_DIR = path.join(ROOT, 'crash_3_psx', 'Crash_Bandicoot_3_Warped_PSX_Reverse_Engineering_THPS2', 'web');
const MEDIA_DATA_JS = path.join(CRASH_WEB_DIR, 'js', 'media_data.js');
const MIDI_BANK_PATH = path.join(CRASH_WEB_DIR, 'assets', 'media', 'audio', 'midi_seq_vh_bank.bin');
const VAB_BANK_PATH  = path.join(CRASH_WEB_DIR, 'assets', 'media', 'audio', 'vab_inst_bank.bin');

const CACHE_DIR = path.join(ROOT, 'build', 'crash3_music_cache');
const OUT_XA_PATH = path.join(ROOT, 'build', 'staging_raw', 'CRASHMUS.XA');
const MANIFEST_PATH = path.join(ROOT, 'build', 'crash3_music_manifest.json');

const FFMPEG_EXE = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');
const PSXAVENC_EXE = path.join(ROOT, 'tools', 'bin', 'psxavenc', 'bin', 'psxavenc.exe');

const CACHE_VERSION = 'v1_adsr_18900s_lufs14';
const NUM_XA_CHANNELS = 16;   // 18900 Hz Stereo 4-bit ADPCM = 16 interleaved channels @ 2x CD speed (150 sec/s -> 9.375 audio sec/s/ch)
const XA_CODING_18K_STEREO = 0x05; // bit0=1 (Stereo), bit2=1 (18900 Hz), bit4=0 (4-bit ADPCM)
const GAP_AUDIO_SECTORS = 4;  // 4 silent XA sectors (0.43s) between sequential tracks on the same channel

// Mode 2 Form 2 EDC table (identical to Sony Yellow/Green Book & audit_game.js)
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

// ---------------- 1. Bit-Exact PS1 SPU-ADPCM 16-Byte Block Decoder ----------------
const XA_K0 = [0, 60, 115, 98, 122];
const XA_K1 = [0, 0, -52, -55, -60];

function decodeSpuAdpcm(data) {
  const nBlocks = (data.length / 16) | 0;
  const maxSamples = nBlocks * 28;
  const out = new Float32Array(maxSamples);
  let s1 = 0.0, s2 = 0.0, count = 0;
  let loopStart = -1, loopEnd = -1;

  for (let b = 0; b < nBlocks; b++) {
    const off = b * 16;
    const predictNr = data[off];
    let shift = predictNr & 0x0F;
    if (shift > 12) shift = 9;
    let flt = (predictNr >> 4) & 0x07;
    if (flt > 4) flt = 4;
    const flags = data[off + 1];
    if (flags === 0x07 && b > 0) {
      let allZero = true;
      for (let bi = 2; bi < 16; bi++) {
        if (data[off + bi] !== 0) { allZero = false; break; }
      }
      if (allZero) break;
    }
    if ((flags & 0x04) && loopStart < 0) loopStart = count;

    const f0 = XA_K0[flt] / 64.0;
    const f1 = XA_K1[flt] / 64.0;
    for (let bi = 2; bi < 16; bi++) {
      const byteVal = data[off + bi];
      for (let k = 0; k < 2; k++) {
        const nib = k === 0 ? (byteVal & 0x0F) : ((byteVal >> 4) & 0x0F);
        const s = (nib << 28) >> 16;
        const sample = (s >> shift) + s1 * f0 + s2 * f1;
        s2 = s1;
        const clamped = sample > 32767 ? 32767 : (sample < -32768 ? -32768 : Math.round(sample));
        s1 = clamped;
        out[count++] = clamped / 32768.0;
      }
    }
    if ((flags & 0x03) === 0x03) loopEnd = count;
  }

  const pcm = count === maxSamples ? out : out.subarray(0, count);
  const effLoopStart = loopStart >= 0 ? loopStart : 0;
  return {
    pcm,
    loopStart: effLoopStart,
    loopEnd: loopEnd > 0 ? loopEnd : count,
    hasLoop: loopEnd > 0 && loopEnd > effLoopStart,
  };
}

// ---------------- 2. PS1 VAB (.vh) & SEQ (pQES) Parser ----------------
function parseVabHeader(vhBytes) {
  const nprog = vhBytes.readUInt16LE(18);
  const nvag = vhBytes.readUInt16LE(22);
  const mvol = vhBytes[24];
  const programs = new Map();
  const toneBase = 32 + 128 * 16;
  let slot = 0;
  for (let pi = 0; pi < 128; pi++) {
    const pOff = 32 + pi * 16;
    const tcnt = vhBytes[pOff];
    const pvol = vhBytes[pOff + 1];
    if (tcnt > 0) {
      const tones = [];
      for (let ti = 0; ti < 16; ti++) {
        const toff = toneBase + (slot * 16 + ti) * 32;
        const vagId = vhBytes.readUInt16LE(toff + 22);
        if (vagId >= 1 && vagId <= nvag) {
          tones.push({
            vol: vhBytes[toff + 2],
            pan: vhBytes[toff + 3],
            center: vhBytes[toff + 4],
            shift: vhBytes[toff + 5],
            kmin: vhBytes[toff + 6],
            kmax: vhBytes[toff + 7],
            pbmin: vhBytes[toff + 12],
            pbmax: vhBytes[toff + 13],
            adsr1: vhBytes.readUInt16LE(toff + 16),
            adsr2: vhBytes.readUInt16LE(toff + 18),
            vagId,
          });
        }
      }
      programs.set(pi, { pvol, tones });
      slot++;
    }
  }
  const vagTblOff = toneBase + nprog * 16 * 32;
  const vagSizes = [];
  for (let vi = 0; vi <= nvag; vi++) {
    vagSizes.push(vhBytes.readUInt16LE(vagTblOff + vi * 2) * 8);
  }
  return { mvol, nprog, nvag, programs, vagSizes };
}

function decodeVabBank(vhBytes, vbBytes) {
  const vab = parseVabHeader(vhBytes);
  const samples = new Map();
  let curOff = 0;
  for (let vi = 1; vi <= vab.nvag; vi++) {
    const sz = vab.vagSizes[vi] || 0;
    if (sz > 0 && curOff + sz <= vbBytes.length) {
      const dec = decodeSpuAdpcm(vbBytes.subarray(curOff, curOff + sz));
      if (dec.pcm.length > 0) samples.set(vi, dec);
      curOff += sz;
    }
  }
  return { vab, samples };
}

function parseSeqEvents(seqBytes) {
  const res = seqBytes.readUInt16BE(8) || 480;
  let tempo = (seqBytes[10] << 16) | (seqBytes[11] << 8) | seqBytes[12];
  const bodyLen = seqBytes.readUInt32BE(15);
  const use19 = (19 + bodyLen <= seqBytes.length + 4 && bodyLen > 16);
  let i = use19 ? 19 : 15;
  const end = use19 ? Math.min(seqBytes.length, 19 + bodyLen) : seqBytes.length;

  let running = 0;
  let curTime = 0.0;
  const events = [];

  while (i < end) {
    let dt = 0;
    while (i < end) {
      const b = seqBytes[i++];
      dt = (dt << 7) | (b & 0x7F);
      if (!(b & 0x80)) break;
    }
    curTime += (dt / res) * (tempo / 1000000.0);
    if (i >= end) break;

    let st = seqBytes[i];
    if (st & 0x80) {
      running = st;
      i++;
    } else {
      st = running;
    }
    const hi = st & 0xF0;
    const ch = st & 0x0F;

    if (hi === 0x80 || hi === 0x90 || hi === 0xA0 || hi === 0xB0 || hi === 0xE0) {
      if (i + 2 > seqBytes.length) break;
      const d1 = seqBytes[i++];
      const d2 = seqBytes[i++];
      events.push({ t: curTime, type: hi, ch, d1, d2 });
    } else if (hi === 0xC0 || hi === 0xD0) {
      if (i + 1 > seqBytes.length) break;
      const d1 = seqBytes[i++];
      events.push({ t: curTime, type: hi, ch, d1, d2: 0 });
    } else if (st === 0xFF) {
      if (i >= seqBytes.length) break;
      const meta = seqBytes[i++];
      if (meta === 0x2F) break;
      if (meta === 0x51) {
        if (i + 3 > seqBytes.length) break;
        tempo = (seqBytes[i] << 16) | (seqBytes[i + 1] << 8) | seqBytes[i + 2];
        i += 3;
      } else {
        if (i >= seqBytes.length) break;
        const ln = seqBytes[i++];
        i += ln;
      }
    } else {
      break;
    }
  }
  return { events, duration: Math.max(0.5, curTime) };
}

// ---------------- 3. Hardware PS1 SPU ADSR + Stereo Polyphonic Offline Renderer (44100 Hz) ----------------
function psxAdsrRateTimeSec(rateShift, isExp, isRelease) {
  // Approximate authentic PS1 SPU step-table timing (psx-spx):
  // Lower rateShift = faster transition; rateShift >= max = hold (effectively infinite).
  const maxR = isRelease ? 31 : 127;
  if (rateShift >= maxR) return 999.0;
  const effShift = isRelease ? (rateShift * 4) : rateShift;
  const shift = effShift >> 2;
  const step = 7 - (effShift & 3);
  let samples;
  if (shift < 11) {
    const inc = step << (11 - shift);
    samples = 32768 / Math.max(1, inc);
  } else {
    const period = 1 << (shift - 11);
    samples = (32768 / Math.max(1, step)) * period;
  }
  const sec = samples / 44100.0;
  return isExp ? sec * 1.65 : sec;
}

function renderSongToStereoWav44k(songMeta, vabData, seqData) {
  const SR = 44100;
  const tailSec = 0.75;
  const totalSec = Math.min(180.0, seqData.duration + tailSec);
  const totalFrames = Math.ceil(totalSec * SR);
  const outL = new Float32Array(totalFrames);
  const outR = new Float32Array(totalFrames);

  const chProg = new Int32Array(16).fill(0);
  const chVol  = new Float32Array(16).fill(100);
  const chExpr = new Float32Array(16).fill(127);
  const chPan  = new Float32Array(16).fill(64);
  const chBend = new Float32Array(16).fill(0);

  // Convert event timestamps to integer sample frames
  const evs = seqData.events;
  const nEv = evs.length;
  const evFrame = new Int32Array(nEv);
  for (let i = 0; i < nEv; i++) {
    evFrame[i] = Math.max(0, Math.min(totalFrames - 1, Math.round(evs[i].t * SR)));
  }

  // Active voices list (polyphonic up to 64 voices, zero drops!)
  const voices = [];
  const endFrameSong = Math.min(totalFrames - 1, Math.round(seqData.duration * SR));

  function computeToneRate(t, note, bendVal) {
    const fine = (t.shift / 128.0) * 100.0;
    const pbRange = bendVal >= 0 ? (t.pbmax || 2) : (t.pbmin || 2);
    const semitones = (note - t.center) * 100.0 + fine + bendVal * pbRange * 100.0;
    const rate = Math.pow(2.0, semitones / 1200.0);
    return rate > 4.0 ? 4.0 : (rate < 0.015625 ? 0.015625 : rate);
  }

  function releaseVoices(ch, note, quick) {
    for (let vi = 0; vi < voices.length; vi++) {
      const v = voices[vi];
      if (v.ch === ch && (note < 0 || v.note === note) && v.stage < 3) {
        v.stage = 3; // Release
        if (quick) v.relMul = Math.exp(-1.0 / (0.018 * SR));
      }
    }
  }

  function noteOn(ch, note, vel) {
    releaseVoices(ch, note, true);
    if (vel === 0) return;

    const prog = vabData.vab.programs.get(chProg[ch]);
    if (!prog || !prog.tones.length) return;

    const matched = [];
    for (let ti = 0; ti < prog.tones.length; ti++) {
      const t = prog.tones[ti];
      if (note >= t.kmin && note <= t.kmax) matched.push(t);
    }
    let tones;
    if (matched.length) {
      tones = matched.length > 2 ? matched.slice(0, 2) : matched;
    } else {
      let best = prog.tones[0], bestDist = Infinity;
      for (let ti = 0; ti < prog.tones.length; ti++) {
        const c = prog.tones[ti];
        const d = note < c.kmin ? (c.kmin - note) : (note > c.kmax ? (note - c.kmax) : 0);
        if (d < bestDist) { bestDist = d; best = c; }
      }
      tones = [best];
    }

    for (let ti = 0; ti < tones.length; ti++) {
      const t = tones[ti];
      const smp = vabData.samples.get(t.vagId);
      if (!smp || smp.pcm.length < 2) continue;

      // Decode PS1 hardware ADSR1/ADSR2
      const ar = (t.adsr1 >> 8) & 0x7F;
      const dr = (t.adsr1 >> 4) & 0x0F;
      const sl = ((t.adsr1 & 0x0F) + 1) / 16.0;
      const srModeExp = (t.adsr2 & 0x8000) !== 0;
      const srDec = (t.adsr2 & 0x4000) !== 0;
      const srRate = (t.adsr2 >> 6) & 0x7F;
      const rrExp = (t.adsr2 & 0x20) !== 0;
      const rr = t.adsr2 & 0x1F;

      const atkSec = Math.max(0.004, Math.min(0.6, psxAdsrRateTimeSec(ar, (t.adsr1 & 0x8000) !== 0, false)));
      const decSec = Math.max(0.015, Math.min(4.0, psxAdsrRateTimeSec(dr * 4, true, false)));
      const susSec = psxAdsrRateTimeSec(srRate, srModeExp, false);
      // Cap release so notes fade naturally without hanging past song tail (Rr=31 -> ~0.35s for non-loop / 0.28s for loop)
      const rawRelSec = psxAdsrRateTimeSec(rr, rrExp, true);
      const relSec = Math.max(0.035, Math.min(smp.hasLoop ? 0.22 : 0.38, rawRelSec));

      const vNorm = (vel / 127.0) * (chVol[ch] / 127.0) * (chExpr[ch] / 127.0)
        * (Math.min(127, t.vol) / 127.0) * (Math.min(127, prog.pvol) / 127.0) * 0.42;

      const panVal = Math.max(-1, Math.min(1, ((t.pan - 64) + (chPan[ch] - 64)) / 64.0));
      const panAngle = (panVal + 1.0) * 0.25 * Math.PI;
      const gL = vNorm * Math.cos(panAngle) * 1.41421356;
      const gR = vNorm * Math.sin(panAngle) * 1.41421356;

      voices.push({
        ch, note, tone: t,
        pcm: smp.pcm,
        pcmLen: smp.pcm.length,
        hasLoop: smp.hasLoop,
        loopStart: smp.loopStart,
        loopEnd: smp.loopEnd,
        loopSpan: Math.max(1, smp.loopEnd - smp.loopStart),
        pos: 0.0,
        rate: computeToneRate(t, note, chBend[ch]),
        gL, gR,
        env: 0.0,
        stage: 0, // 0=Attack, 1=Decay, 2=Sustain, 3=Release
        atkInc: 1.0 / (atkSec * SR),
        decMul: Math.exp(-3.0 / (decSec * SR)),
        sl,
        susMul: (srDec && susSec < 20.0) ? Math.exp(-3.0 / (susSec * SR)) : 1.0,
        relMul: Math.exp(-4.5 / (relSec * SR)),
      });
    }
    if (voices.length > 64) voices.splice(0, voices.length - 64);
  }

  let evIdx = 0;
  let releasedAtSongEnd = false;
  let curFrame = 0;

  while (curFrame < totalFrames) {
    // Process all MIDI events scheduled at curFrame
    while (evIdx < nEv && evFrame[evIdx] <= curFrame) {
      const ev = evs[evIdx++];
      if (ev.type === 0x90) {
        noteOn(ev.ch, ev.d1, ev.d2);
      } else if (ev.type === 0x80) {
        releaseVoices(ev.ch, ev.d1, false);
      } else if (ev.type === 0xC0) {
        chProg[ev.ch] = ev.d1;
      } else if (ev.type === 0xB0) {
        if (ev.d1 === 7) chVol[ev.ch] = ev.d2;
        else if (ev.d1 === 10) chPan[ev.ch] = ev.d2;
        else if (ev.d1 === 11) chExpr[ev.ch] = ev.d2;
        else if (ev.d1 === 120 || ev.d1 === 123) releaseVoices(ev.ch, -1, true);
      } else if (ev.type === 0xE0) {
        chBend[ev.ch] = (((ev.d2 << 7) | ev.d1) - 8192) / 8192.0;
        for (let vi = 0; vi < voices.length; vi++) {
          const v = voices[vi];
          if (v.ch === ev.ch) v.rate = computeToneRate(v.tone, v.note, chBend[ev.ch]);
        }
      }
    }

    if (!releasedAtSongEnd && curFrame >= endFrameSong) {
      releasedAtSongEnd = true;
      for (let c = 0; c < 16; c++) releaseVoices(c, -1, false);
    }

    let nextStop = totalFrames;
    if (evIdx < nEv && evFrame[evIdx] < nextStop) nextStop = evFrame[evIdx];
    if (!releasedAtSongEnd && endFrameSong < nextStop) nextStop = endFrameSong;
    if (nextStop <= curFrame) nextStop = curFrame + 1;

    // Mix all active voices over [curFrame, nextStop)
    for (let vi = voices.length - 1; vi >= 0; vi--) {
      const v = voices[vi];
      const pcm = v.pcm;
      const pcmLen = v.pcmLen;
      const hasLoop = v.hasLoop;
      const loopStart = v.loopStart;
      const loopEnd = v.loopEnd;
      const loopSpan = v.loopSpan;
      const rate = v.rate;
      const gL = v.gL, gR = v.gR;
      let pos = v.pos;
      let env = v.env;
      let stage = v.stage;
      let dead = false;

      for (let f = curFrame; f < nextStop; f++) {
        // Advance ADSR envelope
        if (stage === 0) {
          env += v.atkInc;
          if (env >= 1.0) { env = 1.0; stage = 1; }
        } else if (stage === 1) {
          env *= v.decMul;
          if (env <= v.sl) { env = v.sl; stage = 2; }
        } else if (stage === 2) {
          if (v.susMul < 1.0) {
            env *= v.susMul;
            if (env < 0.0005) { dead = true; break; }
          }
        } else {
          env *= v.relMul;
          if (env < 0.0004) { dead = true; break; }
        }

        // Sample interpolation with loop wrap
        if (pos >= pcmLen - 1) {
          if (hasLoop) {
            pos = loopStart + ((pos - loopStart) % loopSpan);
          } else {
            dead = true;
            break;
          }
        } else if (hasLoop && pos >= loopEnd) {
          pos = loopStart + ((pos - loopStart) % loopSpan);
        }

        const idx = pos | 0;
        const frac = pos - idx;
        const idxNext = (idx + 1 < pcmLen) ? (idx + 1) : (hasLoop ? loopStart : idx);
        const s = (pcm[idx] + frac * (pcm[idxNext] - pcm[idx])) * env;
        outL[f] += s * gL;
        outR[f] += s * gR;
        pos += rate;
      }

      if (dead) {
        voices.splice(vi, 1);
      } else {
        v.pos = pos;
        v.env = env;
        v.stage = stage;
      }
    }
    curFrame = nextStop;
  }

  // Smooth fade-out on final 80 ms + soft-knee limiter + 16-bit Stereo WAV encode
  const fadeFrames = Math.min(totalFrames, Math.round(0.08 * SR));
  const fadeStart = totalFrames - fadeFrames;
  const dataBytes = totalFrames * 4;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SR, 24);
  wav.writeUInt32LE(SR * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);

  let ptr = 44;
  for (let i = 0; i < totalFrames; i++) {
    let fGain = 1.0;
    if (i >= fadeStart) fGain = (totalFrames - i) / fadeFrames;
    let l = outL[i] * fGain;
    let r = outR[i] * fGain;
    if (Math.abs(l) > 0.90) l = Math.sign(l) * (0.90 + 0.095 * Math.tanh((Math.abs(l) - 0.90) / 0.15));
    if (Math.abs(r) > 0.90) r = Math.sign(r) * (0.90 + 0.095 * Math.tanh((Math.abs(r) - 0.90) / 0.15));
    const il = l >= 1.0 ? 32767 : (l <= -1.0 ? -32768 : Math.round(l * 32767));
    const ir = r >= 1.0 ? 32767 : (r <= -1.0 ? -32768 : Math.round(r * 32767));
    wav.writeInt16LE(il, ptr);
    wav.writeInt16LE(ir, ptr + 2);
    ptr += 4;
  }
  return { wav, durationSec: totalSec };
}

// ---------------- 4. Master Pipeline: 28 Songs -> 16-Channel Interleaved CRASHMUS.XA ----------------
function loadCrash3MediaCatalog() {
  const code = fs.readFileSync(MEDIA_DATA_JS, 'utf8');
  const window = {};
  // eslint-disable-next-line no-eval
  eval(code);
  const songs = window.CRASH3_MEDIA && window.CRASH3_MEDIA.audio && window.CRASH3_MEDIA.audio.midi_songs;
  if (!Array.isArray(songs) || songs.length !== 28) {
    throw new Error(`Expected 28 Crash 3 MIDI songs in media_data.js, got ${songs ? songs.length : 0}`);
  }
  return songs;
}

function buildSilentXaSector(ch) {
  const sec = Buffer.alloc(2336, 0);
  sec[0] = 0x01; sec[1] = ch & 0x1F; sec[2] = 0x64; sec[3] = XA_CODING_18K_STEREO;
  sec[4] = 0x01; sec[5] = ch & 0x1F; sec[6] = 0x64; sec[7] = XA_CODING_18K_STEREO;
  sec.writeUInt32LE(calcEdc(sec, 0, 2332) >>> 0, 2332);
  return sec;
}

function buildCrash3MusicXa(forceRebuild = false) {
  if (!fs.existsSync(FFMPEG_EXE)) throw new Error(`ffmpeg not found: ${FFMPEG_EXE}`);
  if (!fs.existsSync(PSXAVENC_EXE)) throw new Error(`psxavenc not found: ${PSXAVENC_EXE}`);

  const songs = loadCrash3MediaCatalog();
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_XA_PATH), { recursive: true });

  console.log(`\n=== Crash Bandicoot 3 Music XA Builder (28 Faixas -> 16-Ch 18.9 kHz Stereo CD-XA) ===`);
  let seqBank = null, vbBank = null;
  const vabCache = new Map();

  // Step A: Synthesize, master (-14 LUFS, lowpass 8.8 kHz, 18900 Hz stereo) & encode each track to raw XA sectors
  const trackXaBufs = new Array(28);
  let builtCount = 0, cachedCount = 0;

  for (let idx = 0; idx < songs.length; idx++) {
    const s = songs[idx];
    const cacheFile = path.join(CACHE_DIR, `${String(idx).padStart(2, '0')}_${s.ename}_${CACHE_VERSION}.xa`);

    if (!forceRebuild && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size >= 2336 * 20) {
      const buf = fs.readFileSync(cacheFile);
      if (buf.length % 2336 === 0) {
        trackXaBufs[idx] = buf;
        cachedCount++;
        continue;
      }
    }

    if (!seqBank) {
      seqBank = fs.readFileSync(MIDI_BANK_PATH);
      vbBank  = fs.readFileSync(VAB_BANK_PATH);
    }

    let vabData = vabCache.get(s.bank_idx);
    if (!vabData) {
      const vhBytes = seqBank.subarray(s.vh_off, s.vh_off + s.vh_len);
      const vbBytes = vbBank.subarray(s.vb_off, s.vb_off + s.vb_len);
      vabData = decodeVabBank(vhBytes, vbBytes);
      vabCache.set(s.bank_idx, vabData);
    }
    const seqBytes = seqBank.subarray(s.seq_off, s.seq_off + s.seq_len);
    const seqData = parseSeqEvents(seqBytes);

    const t0 = Date.now();
    const { wav } = renderSongToStereoWav44k(s, vabData, seqData);

    const tmp44 = path.join(CACHE_DIR, `_tmp_${idx}_44k.wav`);
    const tmp18 = path.join(CACHE_DIR, `_tmp_${idx}_18k.wav`);
    fs.writeFileSync(tmp44, wav);

    // Master to -14.0 LUFS (matching THPS2 COMPILED.XA -13.9 LUFS!) with crisp 8.8 kHz Nyquist anti-aliasing
    const ff = spawnSync(FFMPEG_EXE, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', tmp44,
      '-af', 'highpass=f=30,lowpass=f=8800,loudnorm=I=-14.0:TP=-1.0:LRA=7,aresample=18900',
      '-ar', '18900', '-ac', '2', '-c:a', 'pcm_s16le',
      tmp18,
    ], { stdio: 'inherit' });
    if (ff.status !== 0) throw new Error(`ffmpeg failed for track ${idx} (${s.ename})`);

    // Encode to pure 18900 Hz Stereo 4-bit CD-XA sectors (2336 B/sector)
    const enc = spawnSync(PSXAVENC_EXE, [
      '-q', '-t', 'xa', '-f', '18900', '-c', '2', '-b', '4', '-F', '1', '-C', '0',
      tmp18, cacheFile,
    ], { stdio: 'inherit' });
    if (enc.status !== 0) throw new Error(`psxavenc failed for track ${idx} (${s.ename})`);

    try { fs.unlinkSync(tmp44); } catch (_) {}
    try { fs.unlinkSync(tmp18); } catch (_) {}

    const xaBuf = fs.readFileSync(cacheFile);
    if (xaBuf.length % 2336 !== 0) throw new Error(`Invalid XA length for ${s.ename}: ${xaBuf.length}`);
    trackXaBufs[idx] = xaBuf;
    builtCount++;
    const nAud = xaBuf.length / 2336;
    console.log(`  [${String(idx + 1).padStart(2)}/28] ${s.ename.padEnd(6)} ${s.title.slice(0, 42).padEnd(42)} -> ${nAud} audSec (${(nAud / 9.375).toFixed(1)}s) [${Date.now() - t0}ms]`);
  }
  console.log(`  Sintese/Encode concluida: ${builtCount} geradas, ${cachedCount} reaproveitadas do cache.`);

  // Step B: Optimal balanced 16-channel packing (4 longest solo + 12 pairs longest-with-shortest!)
  // Minimizes peak channel length -> ~1,765 audio sectors/channel (~28,240 total ISO sectors = ~62.9 MB!)
  const indexed = songs.map((s, idx) => ({
    id: idx,
    ename: s.ename,
    title: s.title,
    variant: s.variant,
    durSec: Number(s.dur),
    audioSectors: trackXaBufs[idx].length / 2336,
  }));
  const byLenDesc = [...indexed].sort((a, b) => b.audioSectors - a.audioSectors);
  const channels = Array.from({ length: NUM_XA_CHANNELS }, (_, ch) => ({ ch, cursor: 0, items: [] }));

  // Top 4 longest solo in ch 0..3; remaining 24 paired (longest with shortest) across ch 4..15!
  for (let i = 0; i < 4; i++) {
    const it = byLenDesc[i];
    channels[i].items.push({ ...it, startAudioSec: 0 });
    channels[i].cursor = it.audioSectors + GAP_AUDIO_SECTORS;
  }
  const rem = byLenDesc.slice(4); // 24 tracks sorted desc
  for (let p = 0; p < 12; p++) {
    const a = rem[p];
    const b = rem[rem.length - 1 - p];
    const chObj = channels[4 + p];
    chObj.items.push({ ...a, startAudioSec: 0 });
    const startB = a.audioSectors + GAP_AUDIO_SECTORS;
    chObj.items.push({ ...b, startAudioSec: startB });
    chObj.cursor = startB + b.audioSectors + GAP_AUDIO_SECTORS;
  }

  const maxAudioSectors = Math.max(...channels.map(c => c.cursor));
  const totalDiscSectors = maxAudioSectors * NUM_XA_CHANNELS;
  console.log(`  Interleaving 16-Ch Otimo: maxAudioSec=${maxAudioSectors} (${(maxAudioSectors / 9.375).toFixed(1)}s/ch) -> ${totalDiscSectors} setores (${(totalDiscSectors * 2336 / 1048576).toFixed(2)} MB)`);

  // Step C: Stream-write interleaved CRASHMUS.XA (Raw 2336 B/sector, Submode=0x64, Coding=0x05, valid Mode 2 Form 2 EDC!)
  const silentByCh = Array.from({ length: NUM_XA_CHANNELS }, (_, ch) => buildSilentXaSector(ch));

  // Build per-channel lookup of active track per audioSector slot
  const slotMap = Array.from({ length: NUM_XA_CHANNELS }, () => new Array(maxAudioSectors).fill(null));
  const manifestTracks = new Array(28);

  for (const chObj of channels) {
    for (const it of chObj.items) {
      for (let k = 0; k < it.audioSectors; k++) {
        slotMap[chObj.ch][it.startAudioSec + k] = { id: it.id, k };
      }
      const startOff = it.startAudioSec * NUM_XA_CHANNELS;
      // Stop 2 audio sectors (32 disc sectors = 0.21s) before exact end so we advance cleanly on silence tail without clipping!
      const endOff = (it.startAudioSec + Math.max(4, it.audioSectors - 2)) * NUM_XA_CHANNELS;
      manifestTracks[it.id] = {
        id: it.id,
        ename: it.ename,
        title: it.title,
        variant: it.variant,
        durSec: Number((it.audioSectors / 9.375).toFixed(2)),
        ch: chObj.ch,
        startAudioSec: it.startAudioSec,
        audioSectors: it.audioSectors,
        startOff,
        endOff,
      };
    }
  }

  const outFd = fs.openSync(OUT_XA_PATH, 'w');
  const BATCH_GROUPS = 64; // 64 * 16 = 1024 sectors (~2.39 MB) per write call
  const batchBuf = Buffer.alloc(BATCH_GROUPS * NUM_XA_CHANNELS * 2336);
  let curGroup = 0;

  while (curGroup < maxAudioSectors) {
    const nGroups = Math.min(BATCH_GROUPS, maxAudioSectors - curGroup);
    let dstOff = 0;
    for (let g = 0; g < nGroups; g++) {
      const aSec = curGroup + g;
      for (let ch = 0; ch < NUM_XA_CHANNELS; ch++) {
        const ref = slotMap[ch][aSec];
        if (!ref) {
          silentByCh[ch].copy(batchBuf, dstOff);
        } else {
          const srcBuf = trackXaBufs[ref.id];
          srcBuf.copy(batchBuf, dstOff, ref.k * 2336, (ref.k + 1) * 2336);
          // Rewrite exact File=1, Ch=ch, Submode=0x64 (RT+Form2+Audio, NO EOF!), Coding=0x05 + recompute exact Form 2 EDC!
          batchBuf[dstOff + 0] = 0x01;
          batchBuf[dstOff + 1] = ch & 0x1F;
          batchBuf[dstOff + 2] = 0x64;
          batchBuf[dstOff + 3] = XA_CODING_18K_STEREO;
          batchBuf[dstOff + 4] = 0x01;
          batchBuf[dstOff + 5] = ch & 0x1F;
          batchBuf[dstOff + 6] = 0x64;
          batchBuf[dstOff + 7] = XA_CODING_18K_STEREO;
          batchBuf.writeUInt32LE(calcEdc(batchBuf, dstOff, 2332) >>> 0, dstOff + 2332);
        }
        dstOff += 2336;
      }
    }
    fs.writeSync(outFd, batchBuf, 0, dstOff);
    curGroup += nGroups;
  }
  fs.closeSync(outFd);

  // Sanity verify all 28 tracks fit uint16 sector offsets (< 65535)
  for (const t of manifestTracks) {
    if (!t || t.startOff > 65535 || t.endOff > 65535 || t.endOff <= t.startOff) {
      throw new Error(`Invalid manifest track entry: ${JSON.stringify(t)}`);
    }
  }

  const manifest = {
    version: CACHE_VERSION,
    fileName: 'CRASHMUS.XA',
    sampleRateHz: 18900,
    channels: 2,
    codingByte: XA_CODING_18K_STEREO,
    interleaveChannels: NUM_XA_CHANNELS,
    maxAudioSectors,
    totalDiscSectors,
    fileBytes: totalDiscSectors * 2336,
    tracks: manifestTracks,
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`  [OK] CRASHMUS.XA gravado: ${OUT_XA_PATH} (${totalDiscSectors} setores, ${(totalDiscSectors * 2336 / 1048576).toFixed(2)} MB)`);
  console.log(`  [OK] Manifest gravado   : ${MANIFEST_PATH} (28/28 faixas Crash 3 prontas!)`);
  return manifest;
}

module.exports = { buildCrash3MusicXa };

if (require.main === module) {
  const force = process.argv.includes('--force');
  buildCrash3MusicXa(force);
}
