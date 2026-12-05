'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const {
  ROOT, DATA_DIR, MEDIA_DIR, BUILD_DIR, FFMPEG, FFPROBE,
  hex, ramToOff, ensureDir, writeJson, createRamReader, parseIsoFiles,
} = require('./common');

const SYNC_BYTES = Buffer.from([0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00]);
const STEREO_37800_FILES = new Set(['INTRO.STR', 'LOGO.STR', 'ATVILOGO.STR', 'X\\OD.STR', 'X\\PC.STR', 'X\\SM.STR', 'X\\MS.STR']);

function wrapCooked2048ToRaw2352(buf) {
  const nsec = Math.floor(buf.length / 2048);
  const raw = Buffer.alloc(nsec * 2352);
  for (let s = 0; s < nsec; s++) {
    const o = s * 2352;
    SYNC_BYTES.copy(raw, o);
    raw[o + 15] = 2; // Mode 2
    // Subheader: File=1, Channel=0, Submode=0x48 (Video + Realtime + Form 1), Coding=0
    raw[o + 16] = 1; raw[o + 17] = 0; raw[o + 18] = 0x48; raw[o + 19] = 0;
    raw[o + 20] = 1; raw[o + 21] = 0; raw[o + 22] = 0x48; raw[o + 23] = 0;
    buf.copy(raw, o + 24, s * 2048, (s + 1) * 2048);
  }
  return raw;
}

function probeMedia(mp4Path) {
  const r = spawnSync(FFPROBE, [
    '-v', 'error', '-show_format', '-show_streams', '-of', 'json', mp4Path,
  ], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const info = JSON.parse(r.stdout);
  const v = (info.streams || []).find(s => s.codec_type === 'video');
  const a = (info.streams || []).find(s => s.codec_type === 'audio');
  return {
    durationSec: Number(parseFloat(info.format?.duration || v?.duration || 0).toFixed(2)),
    sizeBytes: parseInt(info.format?.size || 0, 10),
    videoCodec: v?.codec_name || null,
    pixFmt: v?.pix_fmt || null,
    width: v?.width || 0,
    height: v?.height || 0,
    audioCodec: a?.codec_name || null,
    audioRate: a ? parseInt(a.sample_rate || 0, 10) : 0,
    audioChannels: a?.channels || 0,
  };
}

function transcodeOneStr(task) {
  return new Promise((resolve, reject) => {
    const { srcPath, outMp4, outPoster, isCooked2048, hasAudio, width, height } = task;

    const runFfmpeg = (args, stdinBuf = null) => new Promise((res, rej) => {
      const child = spawn(FFMPEG, args, { stdio: [stdinBuf ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', d => { stderr += d.toString(); });
      child.on('error', rej);
      child.on('close', code => {
        if (code === 0) res();
        else rej(new Error(`ffmpeg exit ${code} em ${path.basename(srcPath)}: ${stderr.slice(-500)}`));
      });
      if (stdinBuf) {
        child.stdin.on('error', () => {});
        child.stdin.end(stdinBuf);
      }
    });

    (async () => {
      let stdinBuf = null;
      const inArgs = [];
      if (isCooked2048) {
        stdinBuf = wrapCooked2048ToRaw2352(fs.readFileSync(srcPath));
        inArgs.push('-f', 'psxstr', '-i', 'pipe:0');
      } else {
        inArgs.push('-i', srcPath);
      }

      // Scale cooked 176x48 previews cleanly 2x nearest or keep crisp aspect; normalize MDEC full-range yuvj420p -> universal TV-range yuv420p!
      const vf = isCooked2048
        ? 'scale=352:96:flags=neighbor:in_range=full:out_range=tv,fps=15,format=yuv420p'
        : 'scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=full:out_range=tv,format=yuv420p';

      const args = [
        '-y', '-v', 'error',
        ...inArgs,
        '-vf', vf,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '22',
        '-pix_fmt', 'yuv420p',
        '-color_range', 'tv',
        '-movflags', '+faststart',
      ];
      if (hasAudio && !isCooked2048) {
        args.push('-c:a', 'aac', '-b:a', '128k');
      } else {
        args.push('-an');
      }
      args.push(outMp4);

      await runFfmpeg(args, stdinBuf);

      // Extract poster frame PNG at ~20% into video (or 1.5s)
      const probe = probeMedia(outMp4);
      const ss = probe && probe.durationSec > 3 ? Math.min(3.5, probe.durationSec * 0.25).toFixed(2) : '0.30';
      await runFfmpeg([
        '-y', '-v', 'error',
        '-ss', ss, '-i', outMp4,
        '-frames:v', '1',
        outPoster,
      ]);

      resolve({ probe });
    })().catch(reject);
  });
}

async function runPool(tasks, concurrency = 4) {
  let idx = 0;
  const results = new Array(tasks.length);
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (idx < tasks.length) {
      const i = idx++;
      results[i] = await transcodeOneStr(tasks[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runExtractVideos(opts = {}) {
  const force = Boolean(opts.force);
  console.log('=== [Videos] Extraindo e transcodificando todos os 39 videos .STR (ExtMovieTable @ 0x800F6B70) ===');

  const slusMod = fs.readFileSync(path.join(ROOT, 'SLUS_010.66'));
  const voicesBuf = fs.readFileSync(path.join(ROOT, 'VOICES.DAT'));
  const mem = createRamReader(slusMod, voicesBuf);
  const isoInfo = parseIsoFiles(path.join(BUILD_DIR, 'THPS2_MOD.bin'));
  const isoMap = new Map(isoInfo.files.map(f => [f.path.toUpperCase(), f]));

  const outDir = path.join(MEDIA_DIR, 'video');
  const posterDir = path.join(outDir, 'posters');
  ensureDir(outDir);
  ensureDir(posterDir);

  const movieTableEntries = [];
  const uniqueTasks = new Map();

  for (let i = 0; i < 39; i++) {
    const ram = 0x800F6B70 + i * 0x24;
    const cdPath = mem.readStr(mem.readU32(ram)) || '?';
    const labelPtr = mem.readU32(ram + 4);
    const label = labelPtr ? (mem.readStr(labelPtr) || '-') : '(Preview de Fase)';
    const uType = mem.readU16(ram + 8);
    const width = mem.readU16(ram + 10);
    const height = mem.readU16(ram + 12);
    const numFrames = mem.readU16(ram + 14);
    const frameBuf = mem.readU32(ram + 16);
    const hasAudio = mem.readU32(ram + 24) !== 0;

    const cleanRel = cdPath.replace(/^\\/, '').replace(/;1$/, '');
    const isoRec = isoMap.get(cleanRel.toUpperCase()) || null;
    const diskPath = path.join(ROOT, cleanRel);
    const existsOnDisk = fs.existsSync(diskPath);
    const isCooked2048 = !hasAudio && existsOnDisk && (fs.statSync(diskPath).size % 2048 === 0);

    const safeBase = cleanRel.replace(/[\\\/.]+/g, '_').toLowerCase();
    const mp4Name = `${safeBase}.mp4`;
    const posterName = `${safeBase}.png`;
    const outMp4 = path.join(outDir, mp4Name);
    const outPoster = path.join(posterDir, posterName);

    let category = 'ending';
    if (i <= 2) category = 'boot';
    else if (i <= 15) category = 'preview';
    else if (i >= 35) category = 'campaign';

    const xaAudioSpec = !hasAudio
      ? 'Sem áudio (Cooked MDEC 2048 B)'
      : (STEREO_37800_FILES.has(cleanRel.toUpperCase())
        ? 'XA-ADPCM 37.800 Hz Estéreo (File=1, Ch=1)'
        : 'XA-ADPCM 18.900 Hz Mono (File=1, Ch=1)');

    const entry = {
      idx: i,
      ram: hex(ram),
      slusOff: i < 35 ? hex(ramToOff(0x800C1CB4 + i * 0x24), 6) : 'VOICES.DAT Ext',
      uType,
      cdPath,
      relPath: cleanRel,
      label,
      category,
      width,
      height,
      numFrames,
      frameBufHex: hex(frameBuf, 6),
      hasAudio,
      xaAudioSpec,
      isoMode: hasAudio ? 'Mode 2 Form 2 (str 2336B)' : 'Mode 2 Form 1 (data 2048B)',
      isoLba: isoRec ? isoRec.lba : null,
      isoSectors: isoRec ? isoRec.sectors : 0,
      sourceBytes: existsOnDisk ? fs.statSync(diskPath).size : 0,
      existsOnDisk,
      isBootRandomCandidate: i === 2 || (i >= 16 && i <= 34),
      videoUrl: existsOnDisk ? `media_local/video/${mp4Name}` : null,
      posterUrl: existsOnDisk ? `media_local/video/posters/${posterName}` : null,
      downloadName: `${safeBase}.mp4`,
      probe: null,
    };
    movieTableEntries.push(entry);

    if (existsOnDisk && !uniqueTasks.has(cleanRel.toUpperCase())) {
      const srcMtimeMs = fs.statSync(diskPath).mtimeMs;
      const outFresh = fs.existsSync(outMp4) && fs.existsSync(outPoster) && (fs.statSync(outMp4).mtimeMs >= srcMtimeMs - 500);
      uniqueTasks.set(cleanRel.toUpperCase(), {
        key: cleanRel.toUpperCase(),
        srcPath: diskPath,
        outMp4,
        outPoster,
        isCooked2048,
        hasAudio,
        width,
        height,
        needEncode: force || !outFresh,
      });
    }
  }

  const allUnique = [...uniqueTasks.values()];
  const toEncode = allUnique.filter(t => t.needEncode);
  console.log(`  Encontrados ${allUnique.length} arquivos .STR unicos (${toEncode.length} a transcodificar com pool 4x)...`);

  if (toEncode.length > 0) {
    await runPool(toEncode, 4);
  }

  // Probe all generated MP4s to populate exact metadata
  const probeCache = new Map();
  for (const t of allUnique) {
    probeCache.set(t.key, probeMedia(t.outMp4));
  }
  for (const e of movieTableEntries) {
    if (e.existsOnDisk) {
      e.probe = probeCache.get(e.relPath.toUpperCase()) || null;
    }
  }

  const catalog = {
    generatedAt: new Date().toISOString(),
    tableRam: '0x800F6B70',
    origTableRam: '0x800C1CB4',
    tableSlusOff: '0x0B24B4 (0..34) + VOICES.DAT Ext (35..38)',
    strideBytes: 36,
    totalTableEntries: movieTableEntries.length,
    totalPlayableFiles: allUnique.length,
    bootRandomSystem: {
      routineRam: '0x800E2800 (BootRand_PlaySlot)',
      hooks: ['0x8003CFB0 (Slot 0: ATVILOGO 208f)', '0x8003CFE8 (Slot 1: LOGO 266f)', '0x8003D024 (Slot 2: INTRO ≤1486f)'],
      entropySource: 'Memory Card Slot 1 Setor 60 (0x3C, magic "THRN") + HW Root Counters (0x1F801100/10/20) + VSync(-1) + xorshift32',
      poolIndices: [2, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34],
      bmxNote: 'BMX\\FE.STR (4,50 MB) NÃO é um vídeo MDEC — é o arquivo binário indexado por BMX\\FE.WAD.',
    },
    entries: movieTableEntries,
  };

  writeJson(path.join(DATA_DIR, 'video_catalog.json'), catalog);
  console.log(`  [OK] ${allUnique.length} videos .STR transcodificados e catalogados em web/data/video_catalog.json.`);
  return catalog;
}

if (require.main === module) {
  runExtractVideos({ force: process.argv.includes('--force') }).catch(err => {
    console.error(err);
    process.exit(1);
  });
}
module.exports = { runExtractVideos };
