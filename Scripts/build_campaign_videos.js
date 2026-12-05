#!/usr/bin/env node
'use strict';

/**
 * THPS2 PS1 — Authentic THPS1 & THPS3 Campaign Videos Builder
 *
 * Encodes 4 dedicated, hardware-compliant PS1 MDEC v2 + CD-XA ADPCM .STR movies
 * strictly within the PS1 99:59:74 BCD MSF (< 449,500 sectors) CD-ROM budget:
 *   - T1PROS.STR  (6,750 sectors, 45.0s, 320x240 @ 15fps, 18900Hz Mono, F=1 C=1)
 *   - T1BAILS.STR (6,000 sectors, 40.0s, 320x240 @ 15fps, 18900Hz Mono, F=1 C=1)
 *   - T3PROS.STR  (7,200 sectors, 48.0s, 320x240 @ 15fps, 18900Hz Mono, F=1 C=1)
 *   - T3BAILS.STR (6,000 sectors, 40.0s, 320x240 @ 15fps, 18900Hz Mono, F=1 C=1)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const {
  inspectFile,
  normalizeRaw2336Sectors,
  raw2336ToRiffCdxa,
} = require('./psx_media');

const ROOT = path.resolve(__dirname, '..');
const STAGING_RAW_DIR = path.join(ROOT, 'build', 'staging_raw');
const TMP_DIR = path.join(ROOT, 'build', '_camp_vid_tmp');
const MANIFEST_OUT = path.join(ROOT, 'build', 'campaign_videos_manifest.json');

const FFMPEG_EXE = path.join(ROOT, 'tools', 'bin', 'ffmpeg', 'ffmpeg-9.1-essentials_build', 'bin', 'ffmpeg.exe');
const PSXAVENC_EXE = path.join(ROOT, 'tools', 'bin', 'psxavenc', 'bin', 'psxavenc.exe');

const THPS1_STR_DIR = path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', '01_ISO_Raiz');
const THPS3_MP4_DIR = path.join(ROOT, 'thps3', 'extracted', 'video', 'mp4');

const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const SPECS = [
  {
    name: 'T1PROS.STR',
    isoPath: '\\T1PROS.STR;1',
    title: 'THPS 1: Pro Skaters',
    unlockType: 7,
    game: 1,
    targetSectors: 6750,
    slusFrames: 668,
    segments: [
      { type: 'thps1_str', file: 'HAWK.STR',     ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'BURNQUIS.STR', ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'CAMPBELL.STR', ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'GLIFBERG.STR', ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'LASEK.STR',    ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'MUSKA.STR',    ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'REYNOLDS.STR', ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'ROWLEY.STR',   ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'STEAMER.STR',  ss: 6.0, dur: 4.5 },
      { type: 'thps1_str', file: 'THOMAS.STR',   ss: 6.0, dur: 4.5 },
    ],
  },
  {
    name: 'T1BAILS.STR',
    isoPath: '\\T1BAILS.STR;1',
    title: 'THPS 1: Bails',
    unlockType: 8,
    game: 1,
    targetSectors: 6000,
    slusFrames: 594,
    segments: [
      { type: 'thps1_str', file: 'BAILS.STR', ss: 0.0, dur: 40.0 },
    ],
  },
  {
    name: 'T3PROS.STR',
    isoPath: '\\T3PROS.STR;1',
    title: 'THPS 3: Pro Skaters',
    unlockType: 9,
    game: 3,
    targetSectors: 7200,
    slusFrames: 714,
    segments: [
      { type: 'thps3_mp4', file: 'hawk.mp4',     ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'caballer.mp4', ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'campbell.mp4', ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'glifberg.mp4', ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'koston.mp4',   ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'lasek.mp4',    ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'mullen.mp4',   ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'muska.mp4',    ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'reynolds.mp4', ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'rowley.mp4',   ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'steamer.mp4',  ss: 8.0, dur: 4.0 },
      { type: 'thps3_mp4', file: 'thomas.mp4',   ss: 8.0, dur: 4.0 },
    ],
  },
  {
    name: 'T3BAILS.STR',
    isoPath: '\\T3BAILS.STR;1',
    title: 'THPS 3: Bails',
    unlockType: 10,
    game: 3,
    targetSectors: 6000,
    slusFrames: 594,
    segments: [
      { type: 'thps3_mp4', file: 'bails01.mp4', ss: 2.0, dur: 20.0 },
      { type: 'thps3_mp4', file: 'bails02.mp4', ss: 2.0, dur: 20.0 },
    ],
  },
];

function runChecked(exe, args, label) {
  const r = spawnSync(exe, args, { stdio: 'inherit' });
  if (r.status !== 0) {
    throw new Error(`${label} falhou com codigo ${r.status}`);
  }
}

function buildCampaignVideos() {
  console.log('=== THPS1 & THPS3 Campaign .STR Video Builder ===');
  if (!fs.existsSync(FFMPEG_EXE)) throw new Error(`ffmpeg ausente: ${FFMPEG_EXE}`);
  if (!fs.existsSync(PSXAVENC_EXE)) throw new Error(`psxavenc ausente: ${PSXAVENC_EXE}`);

  fs.mkdirSync(STAGING_RAW_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const results = [];
  let totalAddedSectors = 0;

  for (const spec of SPECS) {
    console.log(`\n>>> Construindo ${spec.name} ("${spec.title}", ${spec.targetSectors} setores)...`);
    const segMp4s = [];

    for (let i = 0; i < spec.segments.length; i++) {
      const seg = spec.segments[i];
      let inputPath;
      if (seg.type === 'thps1_str') {
        const rawSrc = path.join(THPS1_STR_DIR, seg.file);
        if (!fs.existsSync(rawSrc)) throw new Error(`Fonte THPS1 ausente: ${rawSrc}`);
        inputPath = path.join(TMP_DIR, `riff_${spec.name}_${i}.str`);
        raw2336ToRiffCdxa(rawSrc, inputPath);
      } else {
        inputPath = path.join(THPS3_MP4_DIR, seg.file);
        if (!fs.existsSync(inputPath)) throw new Error(`Fonte THPS3 ausente: ${inputPath}`);
      }

      const segOut = path.join(TMP_DIR, `seg_${spec.name}_${String(i).padStart(2, '0')}.mkv`);
      const fadeIn = i === 0 ? 'fade=t=in:st=0:d=0.3,' : '';
      const afadeIn = i === 0 ? 'afade=t=in:st=0:d=0.3,' : '';
      const isLast = i === spec.segments.length - 1;
      const fadeOut = isLast ? `,fade=t=out:st=${(seg.dur - 0.5).toFixed(2)}:d=0.5` : '';
      const afadeOut = isLast ? `,afade=t=out:st=${(seg.dur - 0.5).toFixed(2)}:d=0.5` : '';

      const ffSegArgs = [
        '-y', '-loglevel', 'error',
        '-i', inputPath,
        '-ss', String(seg.ss),
        '-t', String(seg.dur),
        '-map', '0:v:0', '-map', '0:a:0',
        '-vf', `${fadeIn}scale=320:240:force_original_aspect_ratio=decrease:flags=lanczos,pad=320:240:(ow-iw)/2:(oh-ih)/2:black,fps=15,format=yuv420p${fadeOut}`,
        '-af', `${afadeIn}aresample=18900${afadeOut}`,
        '-c:v', 'libx264', '-crf', '12', '-preset', 'ultrafast',
        '-c:a', 'pcm_s16le', '-ar', '18900', '-ac', '1',
        segOut,
      ];
      runChecked(FFMPEG_EXE, ffSegArgs, `ffmpeg seg ${spec.name}[${i}]`);
      segMp4s.push(segOut);
    }

    const concatListPath = path.join(TMP_DIR, `concat_${spec.name}.txt`);
    fs.writeFileSync(
      concatListPath,
      segMp4s.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n') + '\n',
      'utf8'
    );
    const mergedMkv = path.join(TMP_DIR, `merged_${spec.name}.mkv`);
    runChecked(FFMPEG_EXE, [
      '-y', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0',
      '-i', concatListPath,
      '-c', 'copy',
      mergedMkv,
    ], `ffmpeg concat ${spec.name}`);

    const encRaw = path.join(TMP_DIR, `enc_${spec.name}`);
    runChecked(PSXAVENC_EXE, [
      '-q',
      '-t', 'str',
      '-v', 'v2',
      '-s', '320x240',
      '-r', '15',
      '-x', '2',
      '-f', '18900',
      '-c', '1',
      '-b', '4',
      '-F', '1',
      '-C', '1',
      '-X',
      mergedMkv,
      encRaw,
    ], `psxavenc ${spec.name}`);

    const finalRaw = path.join(STAGING_RAW_DIR, spec.name);
    const finalRiff = path.join(ROOT, spec.name);
    const norm = normalizeRaw2336Sectors(encRaw, finalRaw, spec.targetSectors, {
      fn: 1,
      ch: 1,
      coding: 0x04, // 18900 Hz Mono
      audInterval: 32,
    });
    raw2336ToRiffCdxa(finalRaw, finalRiff);

    const info = inspectFile(finalRiff);
    if (info.sectors !== spec.targetSectors) {
      throw new Error(`Setores divergentes em ${spec.name}: ${info.sectors} != ${spec.targetSectors}`);
    }
    if (info.fn !== 1 || info.ch !== 1 || info.audCod !== 0x04 || info.vidW !== 320 || info.vidH !== 240 || info.mdecVer !== 2) {
      throw new Error(`Cabecalho STR/XA invalido em ${spec.name}: ${JSON.stringify(info)}`);
    }
    if (info.maxFrame < spec.slusFrames) {
      throw new Error(`Frames insuficientes em ${spec.name}: encoded=${info.maxFrame} < slus=${spec.slusFrames}`);
    }

    totalAddedSectors += spec.targetSectors;
    console.log(`    [OK] ${spec.name}: ${info.sectors} setores (${(info.size / 1048576).toFixed(2)} MB) | frames=${info.maxFrame} (slus=${spec.slusFrames}) | 320x240 MDECv2 + XA 18900Hz Mono F=1 C=1`);
    results.push({
      name: spec.name,
      isoPath: spec.isoPath,
      title: spec.title,
      unlockType: spec.unlockType,
      game: spec.game,
      sectors: info.sectors,
      riffBytes: info.size,
      raw2336Bytes: fs.statSync(finalRaw).size,
      encodedFrames: info.maxFrame,
      slusFrames: spec.slusFrames,
      vidW: 320,
      vidH: 240,
      vlcBufSize: 0x25800,
      ringSec: 0x30,
      rawSha256: sha256File(finalRaw),
    });
  }

  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  const manifest = {
    version: 'campaign_videos_v1',
    totalAddedSectors,
    videos: results,
  };
  fs.writeFileSync(MANIFEST_OUT, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\n=== SUCESSO VIDEOS DE CAMPANHA (${results.length} .STR = ${totalAddedSectors} setores = ${(totalAddedSectors * 2336 / 1048576).toFixed(2)} MB) ===`);
  return manifest;
}

module.exports = { buildCampaignVideos, SPECS };

if (require.main === module) {
  buildCampaignVideos();
}
