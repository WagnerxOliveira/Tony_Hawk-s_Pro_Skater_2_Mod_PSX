#!/usr/bin/env node
'use strict';

/**
 * Master Data, Audio, Video, Texture, WASM Runtime & CHD Builder
 * for the THPS2 PSX Mod (SLUS-01066) Encyclopedic Web Portal.
 *
 * Usage:
 *   node tools/build_web_portal.js
 *   node tools/build_web_portal.js --only=data,docs
 *   node tools/build_web_portal.js --only=audio --force
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, WEB_DIR, BUILD_DIR, CHDMAN, ensureDir } = require('./web_portal/common');
const { runExtractDocs } = require('./web_portal/extract_docs');
const { runExtractCoreData } = require('./web_portal/extract_core_data');
const { runExtractAudio } = require('./web_portal/extract_audio');
const { runExtractVideos } = require('./web_portal/extract_videos');
const { runExtractVisuals } = require('./web_portal/extract_visuals');

function syncWasmRuntime() {
  console.log('=== [Runtime] Verificando runtime PS1 WASM & OpenBIOS MIT ===');
  const srcBase = path.join(ROOT, 'crash_3_psx', 'Crash_Bandicoot_3_Warped_PSX_Reverse_Engineering_THPS2', 'web', 'assets');
  const dstRuntime = path.join(WEB_DIR, 'assets', 'psx_runtime');
  const dstBios = path.join(WEB_DIR, 'assets', 'bios');
  ensureDir(dstRuntime);
  ensureDir(dstBios);

  const reqRuntime = ['manifest.json', 'nostalgist.umd.js', 'pcsx_rearmed_libretro.js', 'pcsx_rearmed_libretro.wasm'];
  for (const f of reqRuntime) {
    const dst = path.join(dstRuntime, f);
    if (!fs.existsSync(dst)) {
      const src = path.join(srcBase, 'psx_runtime', f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst);
      else throw new Error(`Arquivo runtime WASM ausente: ${src}`);
    }
  }
  for (const f of ['openbios.bin', 'OPENBIOS_LICENSE.txt']) {
    const dst = path.join(dstBios, f);
    if (!fs.existsSync(dst)) {
      const src = path.join(srcBase, 'bios', f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst);
      else throw new Error(`Arquivo OpenBIOS ausente: ${src}`);
    }
  }
  console.log('  [OK] Runtime PCSX-ReARMed WASM + OpenBIOS MIT prontos em web/assets/.');
}

function ensureChd(force = false) {
  console.log('=== [CHD] Verificando build/THPS2_MOD.chd (lossless MODE2/2352) ===');
  const cuePath = path.join(BUILD_DIR, 'THPS2_MOD.cue');
  const chdPath = path.join(BUILD_DIR, 'THPS2_MOD.chd');
  if (!fs.existsSync(cuePath)) {
    throw new Error(`THPS2_MOD.cue nao encontrado em ${cuePath}`);
  }
  if (force || !fs.existsSync(chdPath)) {
    const r = spawnSync(CHDMAN, ['createcd', '-f', '-i', cuePath, '-o', chdPath], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`chdman createcd falhou com exit ${r.status}`);
  }
  const sz = fs.statSync(chdPath).size;
  console.log(`  [OK] build/THPS2_MOD.chd pronto (${(sz / 1048576).toFixed(1)} MiB).`);
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const onlyArg = args.find(a => a.startsWith('--only='));
  const only = onlyArg ? new Set(onlyArg.slice(7).split(',').map(s => s.trim().toLowerCase())) : null;
  const want = k => !only || only.has(k);

  const t0 = Date.now();
  if (want('runtime')) syncWasmRuntime();
  if (want('chd')) ensureChd(force);
  if (want('docs')) runExtractDocs();
  if (want('data')) runExtractCoreData();
  if (want('visuals') || want('textures')) runExtractVisuals({ force });
  if (want('audio')) runExtractAudio({ force });
  if (want('video')) await runExtractVideos({ force });

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n[DONE] Build do Portal Web THPS2 concluido em ${elapsed}s!`);
}

main().catch(err => {
  console.error('[FATAL]', err);
  process.exit(1);
});
