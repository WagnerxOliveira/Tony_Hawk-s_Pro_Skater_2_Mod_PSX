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
const crypto = require('crypto');
const { ROOT, WEB_DIR, ensureDir } = require('./web_portal/common');
const { ensureFreshChd } = require('./sync_browser_rom');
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
  ensureFreshChd({ force });
}

function stampIndexHtmlAssetVersions() {
  const indexPath = path.join(WEB_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) return;
  const h = crypto.createHash('sha256');
  const cssPath = path.join(WEB_DIR, 'css', 'style.css');
  if (fs.existsSync(cssPath)) h.update(fs.readFileSync(cssPath));
  const jsDir = path.join(WEB_DIR, 'js');
  if (fs.existsSync(jsDir)) {
    for (const f of fs.readdirSync(jsDir).filter(x => x.endsWith('.js')).sort()) {
      h.update(f);
      h.update(fs.readFileSync(path.join(jsDir, f)));
    }
  }
  const romManPath = path.join(WEB_DIR, 'data', 'rom_manifest.json');
  if (fs.existsSync(romManPath)) h.update(fs.readFileSync(romManPath));
  const ver = h.digest('hex').slice(0, 10);

  const origHtml = fs.readFileSync(indexPath, 'utf8');
  const nextHtml = origHtml
    .replace(/(href="css\/style\.css)(?:\?v=[a-zA-Z0-9._-]+)?(")/g, `$1?v=${ver}$2`)
    .replace(/(src="js\/[a-zA-Z0-9_.-]+\.js)(?:\?v=[a-zA-Z0-9._-]+)?(")/g, `$1?v=${ver}$2`);
  if (nextHtml !== origHtml) {
    fs.writeFileSync(indexPath, nextHtml, 'utf8');
    console.log(`  [Cache-Bust] web/index.html atualizado com versao de assets ?v=${ver}`);
  }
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
  stampIndexHtmlAssetVersions();

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n[DONE] Build do Portal Web THPS2 concluido em ${elapsed}s!`);
}

main().catch(err => {
  console.error('[FATAL]', err);
  process.exit(1);
});
