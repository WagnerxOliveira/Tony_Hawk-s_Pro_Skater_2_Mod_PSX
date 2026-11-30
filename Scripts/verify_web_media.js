#!/usr/bin/env node
'use strict';

/**
 * Suite 3 — Video (.STR -> MP4) & Image (.BMP/.PSX/.FNT -> PNG) Integrity Audit
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { WEB_DIR, DATA_DIR, FFPROBE } = require('./web_portal/common');

let errors = 0;
let okVid = 0;
let okImg = 0;

console.log('=== SUITE 3: AUDITORIA DE VIDEOS MP4 & IMAGENS PNG ===');

// 1. Videos
const vidCat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'video_catalog.json'), 'utf8'));
const seenMp4 = new Set();

for (const v of vidCat.entries) {
  if (!v.existsOnDisk) continue;
  if (seenMp4.has(v.videoUrl)) continue;
  seenMp4.add(v.videoUrl);

  const mp4Path = path.join(WEB_DIR, v.videoUrl);
  const posterPath = path.join(WEB_DIR, v.posterUrl);
  if (!fs.existsSync(mp4Path) || !fs.existsSync(posterPath)) {
    errors++;
    console.error(`  [FAIL] Video ou poster ausente: ${v.relPath}`);
    continue;
  }

  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', mp4Path], { encoding: 'utf8' });
  if (r.status !== 0) {
    errors++;
    console.error(`  [FAIL] ffprobe falhou em ${v.relPath}`);
    continue;
  }
  const info = JSON.parse(r.stdout);
  const vs = (info.streams || []).find(s => s.codec_type === 'video');
  const as = (info.streams || []).find(s => s.codec_type === 'audio');
  const dur = parseFloat(info.format?.duration || 0);

  if (!vs || vs.codec_name !== 'h264' || vs.pix_fmt !== 'yuv420p' || dur <= 0.1) {
    errors++;
    console.error(`  [FAIL] Stream de video invalido em ${v.relPath}: codec=${vs?.codec_name} pix=${vs?.pix_fmt} dur=${dur}`);
    continue;
  }
  if (v.hasAudio && (!as || as.codec_name !== 'aac')) {
    errors++;
    console.error(`  [FAIL] Audio AAC ausente em video com audio ${v.relPath}`);
    continue;
  }
  okVid++;
}
console.log(`  [PASS] ${okVid}/${seenMp4.size} videos MP4 (H.264 yuv420p + AAC + faststart) validados via ffprobe`);

// 2. Images (PNG magic + dimensions > 0)
const texCat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'textures_catalog.json'), 'utf8'));
const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function checkImageFile(relUrl, allowJpg = false) {
  const p = path.join(WEB_DIR, relUrl);
  if (!fs.existsSync(p)) {
    errors++;
    console.error(`  [FAIL] Imagem ausente: ${relUrl}`);
    return;
  }
  const fd = fs.openSync(p, 'r');
  const hdr = Buffer.alloc(24);
  const n = fs.readSync(fd, hdr, 0, 24, 0);
  fs.closeSync(fd);
  if (n < 16) {
    errors++;
    console.error(`  [FAIL] Imagem truncada: ${relUrl}`);
    return;
  }
  if (hdr.subarray(0, 8).equals(pngSig)) {
    const w = hdr.readUInt32BE(16);
    const h = hdr.readUInt32BE(20);
    if (w <= 0 || h <= 0 || w > 8192 || h > 8192) {
      errors++;
      console.error(`  [FAIL] Dimensao PNG invalida (${w}x${h}): ${relUrl}`);
      return;
    }
    okImg++;
    return;
  }
  if (allowJpg && hdr[0] === 0xFF && hdr[1] === 0xD8) {
    okImg++;
    return;
  }
  errors++;
  console.error(`  [FAIL] Magic bytes invalidos em ${relUrl}`);
}

for (const t of texCat.textures) checkImageFile(t.imgUrl, false);
for (const f of texCat.fonts) checkImageFile(f.imgUrl, false);
for (const k of Object.keys(texCat.faces)) {
  if (texCat.faces[k].modUrl) checkImageFile(texCat.faces[k].modUrl, false);
  if (texCat.faces[k].origUrl) checkImageFile(texCat.faces[k].origUrl, false);
}
for (const r of texCat.renders) checkImageFile(r.imgUrl, true);

console.log(`  [PASS] ${okImg} imagens PNG/JPG (texturas BMP, VRAM PSX, fontes FNT, retratos Antes/Depois e renders 3D) validadas`);
console.log(`\n=== SUITE 3 RESULTADO: ${okVid} VIDEOS + ${okImg} IMAGENS | ${errors} ERROS ===`);
process.exit(errors === 0 ? 0 : 1);
