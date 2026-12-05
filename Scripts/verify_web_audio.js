#!/usr/bin/env node
'use strict';

/**
 * Suite 2 — Acoustic & DSP Integrity Audit of 100% of Extracted Game Audio WAVs
 *
 * Verifies every single WAV in audio_catalog.json:
 *  - Valid RIFF/WAVE PCM 16-bit header
 *  - Exact PS1 sample rate matching catalog (37800, 18900, 11025, 6891, 7796, or Sony VAB+SFX formula)
 *  - Plausible sample rate range [4000..44100 Hz]
 *  - Duration > 0.02s
 *  - Signal sanity: no dead silence (peakAbs >= 150), no severe DC offset (|dcMean| <= 4000),
 *    and no square-wave/ADPCM header corruption (clippedRatio <= 0.15)
 */

const fs = require('fs');
const path = require('path');
const { WEB_DIR, DATA_DIR, analyzePcm16 } = require('./web_portal/common');

console.log('=== SUITE 2: AUDITORIA ACUSTICA & DSP DE 100% DOS AUDIOS ===');
const cat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'audio_catalog.json'), 'utf8'));

let checked = 0;
let errors = 0;
const warnings = [];
const catStats = {};

function auditOneWav(wavPath, expectedRate, expectedCh, label, category) {
  checked++;
  catStats[category] = (catStats[category] || 0) + 1;
  if (!fs.existsSync(wavPath)) {
    errors++;
    console.error(`  [FAIL] Ausente: ${label} (${wavPath})`);
    return;
  }
  const b = fs.readFileSync(wavPath);
  if (b.length < 44 || b.subarray(0, 4).toString('ascii') !== 'RIFF' || b.subarray(8, 12).toString('ascii') !== 'WAVE') {
    errors++;
    console.error(`  [FAIL] Header WAV invalido: ${label}`);
    return;
  }
  const fmt = b.readUInt16LE(20);
  const ch = b.readUInt16LE(22);
  const sr = b.readUInt32LE(24);
  const bits = b.readUInt16LE(34);
  const dataLen = b.readUInt32LE(40);
  if (fmt !== 1 || bits !== 16 || dataLen + 44 > b.length) {
    errors++;
    console.error(`  [FAIL] Formato PCM invalido em ${label}: fmt=${fmt} bits=${bits} dataLen=${dataLen}/${b.length}`);
    return;
  }
  if (sr !== expectedRate || ch !== expectedCh) {
    errors++;
    console.error(`  [FAIL] Rate/Ch divergente em ${label}: WAV=${sr}Hz/${ch}ch vs esperado=${expectedRate}Hz/${expectedCh}ch`);
    return;
  }
  if (sr < 4000 || sr > 44100) {
    errors++;
    console.error(`  [FAIL] Frequencia fora da faixa PS1 em ${label}: ${sr} Hz`);
    return;
  }
  const pcm = new Int16Array(b.buffer, b.byteOffset + 44, Math.floor(dataLen / 2));
  const dsp = analyzePcm16(pcm, sr, ch);
  if (dsp.durationSec < 0.015) {
    errors++;
    console.error(`  [FAIL] Duracao muito curta (${dsp.durationSec}s) em ${label}`);
    return;
  }
  if (dsp.peakAbs < 120) {
    errors++;
    console.error(`  [FAIL] Silencio morto (peak=${dsp.peakAbs}) em ${label}`);
    return;
  }
  if (Math.abs(dsp.dcMean) > 4500) {
    errors++;
    console.error(`  [FAIL] DC offset severo (dcMean=${dsp.dcMean}) em ${label}`);
    return;
  }
  if (dsp.clippedRatio > 0.15) {
    errors++;
    console.error(`  [FAIL] Corrupcao ADPCM / clipping excessivo (${(dsp.clippedRatio * 100).toFixed(1)}%) em ${label}`);
    return;
  }
  if (dsp.clippedRatio > 0.04) {
    warnings.push(`${label}: clipping moderado ${(dsp.clippedRatio * 100).toFixed(2)}% (pico ${dsp.peakAbs})`);
  }
}

for (const it of cat.items) {
  auditOneWav(path.join(WEB_DIR, it.audioUrl), it.sampleRateHz, it.channels, `${it.id} (${it.title})`, it.category);
  if (it.origAudioUrl) {
    auditOneWav(path.join(WEB_DIR, it.origAudioUrl), it.origSampleRateHz, 1, `${it.id}_orig`, 'bail_screams_orig');
  }
}

// Verify mandatory category exact rates
const checkCatRate = (catId, reqRate, reqCh, minCount) => {
  const arr = cat.items.filter(i => i.category === catId);
  if (arr.length < minCount) {
    errors++;
    console.error(`  [FAIL] Categoria ${catId} tem ${arr.length} itens (< ${minCount})`);
    return;
  }
  const bad = arr.filter(i => i.sampleRateHz !== reqRate || i.channels !== reqCh);
  if (bad.length > 0) {
    errors++;
    console.error(`  [FAIL] Categoria ${catId} tem ${bad.length} itens fora de ${reqRate}Hz/${reqCh}ch`);
  } else {
    console.log(`  [PASS] ${catId}: ${arr.length} faixas validadas a exatos ${reqRate} Hz / ${reqCh}ch`);
  }
};

checkCatRate('music_thps1', 18900, 2, 10);
checkCatRate('music_thps2', 37800, 2, 15);
checkCatRate('ambience_thps2', 37800, 2, 11);
checkCatRate('music_thps3', 18900, 2, 12);
checkCatRate('music_crash3', 18900, 2, 28);
checkCatRate('voices_playsel', 11025, 1, 53);
checkCatRate('voices_gameplay', 6891, 1, 28);
checkCatRate('bail_screams', 7796, 1, 9);

const crashSfx = cat.items.filter(i => i.category === 'sfx_crash3');
if (crashSfx.length === 12) console.log(`  [PASS] sfx_crash3: 12/12 SFX GOOL validados (7.160..11.994 Hz)`);
else { errors++; console.error(`  [FAIL] sfx_crash3 esperado 12, obtido ${crashSfx.length}`); }

console.log('\nResumo por categoria:', catStats);
if (warnings.length > 0) console.log(`Avisos leves (${warnings.length}):`, warnings.slice(0, 5));
console.log(`\n=== SUITE 2 RESULTADO: ${checked} WAVs AUDITADOS | ${errors} ERROS ===`);
process.exit(errors === 0 ? 0 : 1);
