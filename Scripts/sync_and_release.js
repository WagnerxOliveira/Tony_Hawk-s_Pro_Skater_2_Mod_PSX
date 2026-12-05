#!/usr/bin/env node
'use strict';

/**
 * Master Automated Build, Delta-Patch, Git Sync & GitHub Release Pipeline for THPS2 PSX Mod
 *
 * Whenever ANY modification is made to the game (SLUS_010.66, CD.WAD, videos .STR, COMPILED.XA, etc.),
 * running:
 *   node tools/sync_and_release.js "descricao da alteracao"
 * automatically:
 *   1. Rebuilds build/THPS2_MOD.bin + build/THPS2_MOD.cue (preserving exact Redump LBAs & license sectors)
 *   2. Generates & round-trip verifies build/THPS2_MOD_NTSC-U.xdelta against the clean original BIN
 *   3. Regenerates all 9 Reverse-Engineering Maps in Docs/ (MAPA_01..09)
 *   4. Syncs open-source Scripts/ + Docs/ + README.md into repo/, commits and pushes to origin/main
 *   5. Packages THPS2_MOD_Patcher_e_Guia.zip (1-click drag-and-drop patcher + .cue + guide)
 *      and THPS2_PSX_Modding_Toolkit_and_Docs.zip (scripts + full RE encyclopedia)
 *   6. Uploads/updates THPS2_MOD_NTSC-U.xdelta + both ZIPs on the public GitHub Release automatically!
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const repoDir = path.join(rootDir, 'repo');
const repoScriptsDir = path.join(repoDir, 'Scripts');
const ghRepo = 'WagnerxOliveira/Tony_Hawk-s_Pro_Skater_2_Mod_PSX';
const releaseTag = 'v2.0-mod-patch-e-toolkit';
const releaseTitle = 'THPS2 PSX Mod (Patch .xdelta) + Toolkit & Enciclopédia Técnica (v2.0)';

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const skipPatch = args.includes('--skip-patch');
const skipCloudRom = args.includes('--skip-cloud-rom');
const commitMsg = args.find(a => !a.startsWith('--')) || 'chore: Atualiza mod, patch .xdelta, navegador web, documentacao tecnica e release';

function run(cmd, cmdArgs, opts = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (r.status !== 0 && !opts.allowFail) {
    throw new Error(`Command failed (${r.status}): ${cmd} ${cmdArgs.join(' ')}`);
  }
  return r;
}

// 1. Rebuild ISO (.bin/.cue) + Run 10-stage automated forensic audit
if (!skipBuild) {
  console.log('=== 1. Recompilando imagem local THPS2_MOD.bin/.cue ===');
  run('node', [path.join(rootDir, 'tools', 'build_iso.js')]);
  console.log('\n=== 1B. Executando auditoria forense completa (10 estagios) ===');
  run('node', [path.join(rootDir, 'tools', 'audit_game.js')]);
} else {
  console.log('=== 1. Pulando rebuild da ISO (--skip-build) ===');
}

// 2. Generate & verify .xdelta patch against original Redump BIN
if (!skipPatch) {
  console.log('\n=== 2. Gerando e validando patch delta THPS2_MOD_NTSC-U.xdelta ===');
  run('node', [path.join(rootDir, 'tools', 'create_patch.js')]);
} else {
  console.log('\n=== 2. Pulando geracao do patch (--skip-patch) ===');
}

const patchPath = path.join(rootDir, 'build', 'THPS2_MOD_NTSC-U.xdelta');
const manifestPath = path.join(rootDir, 'build', 'patch_manifest.json');
const cuePath = path.join(rootDir, 'build', 'THPS2_MOD.cue');
const xdeltaExe = path.join(rootDir, 'tools', 'bin', 'xdelta3', 'xdelta3-3.2.2-windows-x86_64', 'xdelta3.exe');

if (!fs.existsSync(patchPath) || !fs.existsSync(manifestPath)) {
  throw new Error('Patch .xdelta ou patch_manifest.json nao encontrado! Rode sem --skip-patch.');
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// 2B. Synchronize Browser Playable ROM (build/THPS2_MOD.chd + rom_manifest.json + Google Drive + Cloudflare Worker)
console.log('\n=== 2B. Sincronizando ROM Jogavel no Navegador (Local CHD + Google Drive + Worker) ===');
const browserRomArgs = [path.join(rootDir, 'tools', 'sync_browser_rom.js')];
if (skipCloudRom) browserRomArgs.push('--skip-cloud-rom');
run('node', browserRomArgs);

// Helper: keep rootDir/<doc> and repoDir/<doc> bidirectionally synchronized to whichever was modified most recently
function syncNewestFilePair(pathA, pathB) {
  const exA = fs.existsSync(pathA);
  const exB = fs.existsSync(pathB);
  if (!exA && !exB) return;
  if (exA && !exB) { fs.copyFileSync(pathA, pathB); return; }
  if (!exA && exB) { fs.copyFileSync(pathB, pathA); return; }
  const stA = fs.statSync(pathA);
  const stB = fs.statSync(pathB);
  if (stA.size === stB.size && fs.readFileSync(pathA).equals(fs.readFileSync(pathB))) return;
  if (stA.mtimeMs > stB.mtimeMs) fs.copyFileSync(pathA, pathB);
  else fs.copyFileSync(pathB, pathA);
}

// 3. Regenerate all technical Markdown maps (MAPA_01..14) & refresh Web Portal catalogs BEFORE copying web/ to repo/web/
console.log('\n=== 3. Regenerando mapas tecnicos em Docs/ e sincronizando catalogos Web ===');
run('node', [path.join(rootDir, 'tools', 'generate_all_docs.js')]);
if (fs.existsSync(path.join(rootDir, 'tools', 'generate_thps1_docs.js'))) {
  run('node', [path.join(rootDir, 'tools', 'generate_thps1_docs.js')]);
}
for (const docName of ['README.md', 'CHANGELOG.md', 'HISTORIA_DO_PROJETO_THPS2_MOD.md']) {
  syncNewestFilePair(path.join(rootDir, docName), path.join(repoDir, docName));
}
const localDocsDir = path.join(rootDir, 'docs');
fs.mkdirSync(localDocsDir, { recursive: true });
for (const f of fs.readdirSync(path.join(repoDir, 'Docs'))) {
  if (/^MAPA_\d+.*\.md$/i.test(f)) {
    syncNewestFilePair(path.join(localDocsDir, f), path.join(repoDir, 'Docs', f));
  }
}
if (fs.existsSync(path.join(rootDir, 'tools', 'build_web_portal.js'))) {
  const portalScope = skipBuild ? '--only=docs,data' : '--only=runtime,docs,data,visuals,audio,video';
  run('node', [path.join(rootDir, 'tools', 'build_web_portal.js'), portalScope]);
  run('node', [path.join(rootDir, 'tools', 'verify_web_data.js')]);
}

// 4. Sync open-source scripts into repo/Scripts/
console.log('\n=== 4. Sincronizando scripts open-source para repo/Scripts/ ===');
const scriptsToSync = [
  'thps2_wad.js',
  'psx_media.js',
  'psx_skater_lib.js',
  'build_iso.js',
  'create_patch.js',
  'replace_videos.js',
  'mod_skater_silvio.js',
  'mod_skater_lulao.js',
  'mod_skater_bolsonaro.js',
  'mod_skater_wagner.js',
  'mod_skater_francis.js',
  'mod_skater_natan.js',
  'mod_skater_valter.js',
  'mod_skater_crash.js',
  'mod_crash_collectibles.js',
  'mod_crash_engine.js',
  'mod_egypt_level.js',
  'extract_flaming_passion.js',
  'mod_flaming_passion_level.js',
  'build_crash3_special_levels.js',
  'mod_skater_bios.js',
  'mod_bail_screams.js',
  'mod_hangar_walls.js',
  'mod_lulao_world_assets.js',
  'mod_collectibles_haddad_dilma.js',
  'mod_lulao_collectibles_v2.js',
  'extract_thps1.js',
  'mod_thps1_custom_objects.js',
  'port_thps1_levels.js',
  'thps1_engine_mod.js',
  'port_thps3_levels.js',
  'build_thps3_music_xa.js',
  'build_thps1_music_xa.js',
  'build_campaign_videos.js',
  'thps3_engine_addon.js',
  'verify_campaigns_duckstation.js',
  'build_skater_voices.js',
  'build_crash3_music_xa.js',
  'patch_random_videos_and_voices.js',
  'fix_game_errors.js',
  'audit_game.js',
  'generate_all_docs.js',
  'generate_thps1_docs.js',
  'build_web_portal.js',
  'sync_browser_rom.js',
  'serve_web.js',
  'verify_web_data.js',
  'verify_web_audio.js',
  'verify_web_media.js',
  'verify_browser_playability.js',
  'configure_thps2_drive_worker.js',
  'ghidra_apply_symbols.py',
  'thps2_build.xml',
  'sync_and_release.js',
];
fs.mkdirSync(repoScriptsDir, { recursive: true });
for (const f of scriptsToSync) {
  const src = path.join(rootDir, 'tools', f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(repoScriptsDir, f));
    console.log(`  [sync] Scripts/${f}`);
  }
}
// Sync tools/lib/*.js (modular level compiler libraries e.g. crash3_level_kit.js)
const libToolsSrc = path.join(rootDir, 'tools', 'lib');
const libToolsDst = path.join(repoScriptsDir, 'lib');
if (fs.existsSync(libToolsSrc)) {
  fs.mkdirSync(libToolsDst, { recursive: true });
  for (const f of fs.readdirSync(libToolsSrc)) {
    if (f.endsWith('.js')) {
      fs.copyFileSync(path.join(libToolsSrc, f), path.join(libToolsDst, f));
      console.log(`  [sync] Scripts/lib/${f}`);
    }
  }
}
// Sync tools/web_portal/*.js open-source extractors
const webPortalToolsSrc = path.join(rootDir, 'tools', 'web_portal');
const webPortalToolsDst = path.join(repoScriptsDir, 'web_portal');
if (fs.existsSync(webPortalToolsSrc)) {
  fs.mkdirSync(webPortalToolsDst, { recursive: true });
  for (const f of fs.readdirSync(webPortalToolsSrc)) {
    if (f.endsWith('.js')) {
      fs.copyFileSync(path.join(webPortalToolsSrc, f), path.join(webPortalToolsDst, f));
      console.log(`  [sync] Scripts/web_portal/${f}`);
    }
  }
}
// Sync tools/cloudflare_drive_worker/ (open-source template, ZERO secrets!)
const cfWorkerSrc = path.join(rootDir, 'tools', 'cloudflare_drive_worker');
const cfWorkerDst = path.join(repoScriptsDir, 'cloudflare_drive_worker');
if (fs.existsSync(cfWorkerSrc)) {
  fs.mkdirSync(cfWorkerDst, { recursive: true });
  for (const f of ['worker.js', 'wrangler.toml']) {
    const sp = path.join(cfWorkerSrc, f);
    if (fs.existsSync(sp)) {
      fs.copyFileSync(sp, path.join(cfWorkerDst, f));
      console.log(`  [sync] Scripts/cloudflare_drive_worker/${f}`);
    }
  }
}
// Sync open-source Web Portal + Offline WASM Runtime + OpenBIOS MIT (STRICTLY EXCLUDING web/media_local!)
function copyTreeExcluding(srcDir, dstDir, excludeNames) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyTreeExcluding(s, d, excludeNames);
    else fs.copyFileSync(s, d);
  }
}
const webSrcDir = path.join(rootDir, 'web');
const webDstDir = path.join(repoDir, 'web');
if (fs.existsSync(webSrcDir)) {
  fs.rmSync(webDstDir, { recursive: true, force: true });
  copyTreeExcluding(webSrcDir, webDstDir, new Set(['media_local']));
  console.log('  [sync] web/ (codigo open-source, runtime WASM, OpenBIOS MIT e metadados — media_local/ excluido)');
}
if (fs.existsSync(path.join(rootDir, 'ABRIR_PORTAL_THPS2.bat'))) {
  fs.copyFileSync(path.join(rootDir, 'ABRIR_PORTAL_THPS2.bat'), path.join(repoDir, 'ABRIR_PORTAL_THPS2.bat'));
  console.log('  [sync] ABRIR_PORTAL_THPS2.bat');
}

// 5. Git commit & push on main
console.log('\n=== 5. Git commit & push para GitHub (origin/main) ===');
run('git', ['-C', repoDir, 'add', '.gitignore', '.gitattributes', '.vercelignore', 'vercel.json', 'api', 'README.md', 'CHANGELOG.md', 'HISTORIA_DO_PROJETO_THPS2_MOD.md', 'Docs', 'Scripts', 'web', 'ABRIR_PORTAL_THPS2.bat']);
const statusRes = spawnSync('git', ['-C', repoDir, 'status', '--porcelain'], { encoding: 'utf8' });
let pushedToMain = false;
if (statusRes.stdout.trim().length > 0) {
  run('git', ['-C', repoDir, 'commit', '-m', commitMsg]);
  run('git', ['-C', repoDir, 'push', 'origin', 'main']);
  pushedToMain = true;
} else {
  console.log('  Nenhuma alteracao nova de codigo/docs para commitar em repo/.');
}

if (!skipCloudRom) {
  if (pushedToMain) {
    run('node', [path.join(rootDir, 'tools', 'sync_browser_rom.js'), '--verify-live-only']);
  }
  run('node', [path.join(rootDir, 'tools', 'verify_browser_playability.js')]);
}

// 6. Build Release Packages:
//    (A) THPS2_MOD_Patcher_e_Guia.zip -> 1-click drag-and-drop patcher (xdelta3 Apache 2.0 + .bat + .cue + guide)
//    (B) THPS2_PSX_Modding_Toolkit_and_Docs.zip -> Open-source scripts + all 9 Markdown maps
console.log('\n=== 6. Empacotando artefatos da Release ===');
const patcherPkgDir = path.join(rootDir, 'build', '_release_patcher_pkg');
const patcherZip = path.join(rootDir, 'build', 'THPS2_MOD_Patcher_e_Guia.zip');
fs.rmSync(patcherPkgDir, { recursive: true, force: true });
fs.mkdirSync(patcherPkgDir, { recursive: true });

fs.copyFileSync(xdeltaExe, path.join(patcherPkgDir, 'xdelta3.exe'));
fs.copyFileSync(cuePath, path.join(patcherPkgDir, 'THPS2_MOD.cue'));
fs.copyFileSync(manifestPath, path.join(patcherPkgDir, 'patch_manifest.json'));

const batScript = `@echo off
setlocal
title Aplicador Automatico de Patch - THPS2 PSX Mod (NTSC-U SLUS-01066)
echo ====================================================================
echo   Tony Hawk's Pro Skater 2 (PS1) - Aplicador de Patch (.xdelta)
echo ====================================================================
echo.

set "PATCH=%~dp0THPS2_MOD_NTSC-U.xdelta"
if not exist "%PATCH%" (
    echo [ERRO] Arquivo THPS2_MOD_NTSC-U.xdelta nao encontrado nesta pasta!
    echo Baixe THPS2_MOD_NTSC-U.xdelta na mesma Release do GitHub e coloque aqui junto.
    echo.
    pause
    exit /b 1
)

set "ORIG=%~1"
if "%ORIG%"=="" (
    echo Arraste o seu arquivo original "Tony Hawk's Pro Skater 2.bin" ^(NTSC-U Redump^)
    echo para cima deste .bat, OU digite/cole o caminho completo dele abaixo:
    echo.
    set /p "ORIG=Caminho do .bin original: "
)
set "ORIG=%ORIG:"=%"
if not exist "%ORIG%" (
    echo [ERRO] Arquivo original nao encontrado: "%ORIG%"
    pause
    exit /b 1
)

echo.
echo Aplicando patch em "%ORIG%"...
echo Aguarde alguns segundos...
"%~dp0xdelta3.exe" -d -f -s "%ORIG%" "%PATCH%" "%~dp0THPS2_MOD.bin"
if errorlevel 1 (
    echo.
    echo [ERRO] Falha ao aplicar o patch!
    echo Verifique se seu .bin original e a versao NTSC-U Redump limpa:
    echo   MD5  : ${manifest.originalBin.md5}
    echo   SHA1 : ${manifest.originalBin.sha1}
    echo.
    pause
    exit /b 1
)

echo.
echo ====================================================================
echo   SUCESSO! Jogo modificado criado em:
echo     %~dp0THPS2_MOD.bin
echo     %~dp0THPS2_MOD.cue
echo.
echo   Abra THPS2_MOD.cue no DuckStation, PCSX-Redux ou RetroArch!
echo ====================================================================
echo.
pause
`;
fs.writeFileSync(path.join(patcherPkgDir, 'Aplicar_Patch_THPS2.bat'), batScript.replace(/\r?\n/g, '\r\n'), 'utf8');

const guideTxt = `====================================================================
  TONY HAWK'S PRO SKATER 2 MOD (PS1 / SLUS-01066) — COMO JOGAR
====================================================================

1. REQUISITO (BASE ORIGINAL LIMPA)
   Tenha sua copia original em .BIN de Tony Hawk's Pro Skater 2 (USA / NTSC-U):
   - Tamanho : ${manifest.originalBin.sizeBytes} bytes (${manifest.originalBin.sectors} setores)
   - MD5     : ${manifest.originalBin.md5}
   - SHA-1   : ${manifest.originalBin.sha1}

2. COMO APLICAR O PATCH EM 1 CLIQUE (WINDOWS)
   a) Extraia este ZIP em uma pasta e coloque o arquivo "THPS2_MOD_NTSC-U.xdelta"
      (baixado na mesma Release do GitHub) dentro da MESMA pasta.
   b) Arraste o seu arquivo original "Tony Hawk's Pro Skater 2.bin" para cima de:
        Aplicar_Patch_THPS2.bat
   c) Em poucos segundos serao gerados:
        THPS2_MOD.bin  (SHA-256 esperado: ${manifest.patchedBin.sha256})
        THPS2_MOD.cue  (ja incluso nesta pasta!)

3. ALTERNATIVA VIA INTERFACE GRAFICA (WINDOWS / LINUX / MACOS)
   - Use o Delta Patcher (https://github.com/marco-calautti/DeltaPatcher/releases):
     * Original file : seu "Tony Hawk's Pro Skater 2.bin"
     * XDelta patch  : THPS2_MOD_NTSC-U.xdelta
     * Clique em "Apply patch" e renomeie o resultado para "THPS2_MOD.bin" ao lado de "THPS2_MOD.cue".

4. COMO JOGAR NO EMULADOR (CONFIGURACAO RECOMENDADA ZERO ARTEFATOS E ZERO LAG)
   - DuckStation (Recomendado): File -> Start File -> selecione "THPS2_MOD.cue"
     * Para zero input lag, zero fendas/linhas vazias no chao (School II / NY City) e zero sumico de ceu/objetos:
       - Copie o perfil "SLUS-01066.ini" (incluso neste ZIP!) para a pasta "gamesettings" do DuckStation, OU configure:
         * PGXP Geometry Correction: DESATIVADO (o motor M3dAsm do THPS2 ja subdivide poligonos proximos em inteiros na CPU MIPS; ativar PGXP cria desalinhamento subpixel e abre fendas/linhas brancas no chao da School II e NY City!)
         * PGXP Depth Buffer       : DESATIVADO (evita sumir ceu, skatista e rampas na Ordering Table do PS1)
         * Widescreen Hack         : DESATIVADO / Aspect Ratio 4:3 (evita sumir objetos e paredes nas bordas)
         * Line Detect Mode        : Disabled | Texture Filter: Nearest | Resolution Scale: 5x (1080p)
         * Max Queued Frames       : 2 | Optimal Frame Pacing: ATIVADO (zero input lag)
       - Se voce usa controle DualShock 4 / DualSense via Bluetooth + DS4Windows:
         * Ative o HidHide ocultando o controle HID fisico (liberando apenas o DS4Windows.exe),
           configure BTPollRate = 4ms (250Hz nativo PS4), Idle Disconnect = 0 (desativado) e
           FlashWhenLate = False no DS4Windows, e mapeie o DuckStation em XInput-0 (sem RGBLED)
           + desative a Suspensao Seletiva USB do Windows para eliminar desconexoes Bluetooth!
   - PCSX-Redux / RetroArch (Beetle PSX HW / SwanStation): abra "THPS2_MOD.cue"

Atualizado automaticamente em: ${manifest.generatedAt}
`;
fs.writeFileSync(path.join(patcherPkgDir, 'LEIA-ME_COMO_JOGAR.txt'), guideTxt.replace(/\r?\n/g, '\r\n'), 'utf8');

const dsProfile = `[Console]
Region = NTSC-U

[GPU]
ResolutionScale = 5
Multisamples = 1
PerSampleShading = false
DownsampleMode = Disabled
DitheringMode = Scaled
TextureFilter = Nearest
SpriteTextureFilter = Nearest
LineDetectMode = Disabled
MaxQueuedFrames = 2
PGXPEnable = false
PGXPCPU = false
PGXPVertexCache = false
PGXPTextureCorrection = false
PGXPColorCorrection = false
PGXPDepthBuffer = false
PGXPCulling = false
PGXPPreserveProjFP = false
PGXPTolerance = -1
WidescreenHack = false
ForceRoundTextureCoordinates = false

[Display]
AspectRatio = 4:3
OptimalFramePacing = true
VSync = false

[CDROM]
RegionCheck = false
`;
fs.writeFileSync(path.join(patcherPkgDir, 'SLUS-01066.ini'), dsProfile.replace(/\r?\n/g, '\r\n'), 'utf8');

if (fs.existsSync(patcherZip)) fs.unlinkSync(patcherZip);
run('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${patcherPkgDir}\\*' -DestinationPath '${patcherZip}' -Force`]);
fs.rmSync(patcherPkgDir, { recursive: true, force: true });

// Package (B): Toolkit + Docs ZIP
const toolkitPkgDir = path.join(rootDir, 'build', '_release_toolkit_pkg');
const toolkitZip = path.join(rootDir, 'build', 'THPS2_PSX_Modding_Toolkit_and_Docs.zip');
fs.rmSync(toolkitPkgDir, { recursive: true, force: true });
fs.mkdirSync(path.join(toolkitPkgDir, 'Docs'), { recursive: true });
fs.mkdirSync(path.join(toolkitPkgDir, 'Scripts'), { recursive: true });
fs.copyFileSync(path.join(repoDir, 'README.md'), path.join(toolkitPkgDir, 'README.md'));
if (fs.existsSync(path.join(repoDir, 'CHANGELOG.md'))) {
  fs.copyFileSync(path.join(repoDir, 'CHANGELOG.md'), path.join(toolkitPkgDir, 'CHANGELOG.md'));
}
if (fs.existsSync(path.join(repoDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'))) {
  fs.copyFileSync(path.join(repoDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'), path.join(toolkitPkgDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'));
}
for (const f of fs.readdirSync(path.join(repoDir, 'Docs'))) {
  if (f.endsWith('.md')) fs.copyFileSync(path.join(repoDir, 'Docs', f), path.join(toolkitPkgDir, 'Docs', f));
}
for (const f of scriptsToSync) {
  const p = path.join(repoScriptsDir, f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(toolkitPkgDir, 'Scripts', f));
}
if (fs.existsSync(libToolsDst)) {
  fs.mkdirSync(path.join(toolkitPkgDir, 'Scripts', 'lib'), { recursive: true });
  for (const f of fs.readdirSync(libToolsDst)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(libToolsDst, f), path.join(toolkitPkgDir, 'Scripts', 'lib', f));
  }
}
if (fs.existsSync(toolkitZip)) fs.unlinkSync(toolkitZip);
run('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${toolkitPkgDir}\\*' -DestinationPath '${toolkitZip}' -Force`]);
fs.rmSync(toolkitPkgDir, { recursive: true, force: true });

// 7. Create or update GitHub Release with the verified .xdelta patch + patcher + toolkit!
console.log('\n=== 7. Publicando / Atualizando GitHub Release ===');
const notes = [
  '## 🛹 Tony Hawk\'s Pro Skater 2 Mod (PS1 / SLUS-01066) — Patch `.xdelta` + Toolkit & Docs',
  '',
  '### 🎮 Como Baixar e Jogar no Emulador (DuckStation / PCSX-Redux / RetroArch)',
  '1. Baixe os dois arquivos abaixo desta Release:',
  '   - **`THPS2_MOD_NTSC-U.xdelta`** (patch delta binário verificado bit-a-bit)',
  '   - **`THPS2_MOD_Patcher_e_Guia.zip`** (contém aplicador automático `Aplicar_Patch_THPS2.bat`, `xdelta3.exe`, `THPS2_MOD.cue` e guia passo a passo)',
  '2. Extraia o ZIP em uma pasta e coloque `THPS2_MOD_NTSC-U.xdelta` na mesma pasta.',
  '3. **Arraste o seu arquivo original** `Tony Hawk\'s Pro Skater 2.bin` *(NTSC-U / Redump)* para cima de **`Aplicar_Patch_THPS2.bat`** (ou aplique via [Delta Patcher](https://github.com/marco-calautti/DeltaPatcher/releases)).',
  '4. Abra **`THPS2_MOD.cue`** no **DuckStation**, **PCSX-Redux** ou **RetroArch** e jogue!',
  '',
  '### ✨ Destaques do Mod',
  '- **🎸💿 JUKEBOX HARDWARE CD-XA QUAD-SOURCE (`37` Músicas Aleatórias nos Menus + `THPS1MUS.XA` + `4` Cabeçalhos Dinâmicos no `LevelSel` + Correções de Visibilidade nas `39` Fases):**',
  '  - **Substituição Definitiva da Música da Roda Gigante (`SFX #157` Silenciado em `0x800839C0`) por Jukebox Aleatório `{THPS1 [10] + THPS2 [15] + THPS3 [12]} = 37` Músicas (`Thps3_MusicEnterMenuRandom`):** toda vez que o jogador está no **Menu Principal (Roda Gigante)**, na **Seleção de Personagens (`PlaySel`)** ou no **`LevelSel` (`Cat 0` THPS2)**, toca uma música licenciada aleatória sem repetição entre os 3 jogos (com *ducking* inteligente de `-12 dB` em `Hook_CdMix` durante a voz do skatista no `PlaySel` e restauração automática a `100%` via hardware `SPU_ENDX @ 0xBF801D9E`)!',
  '  - **Todas as `10` Músicas Oficiais do *Tony Hawk\'s Pro Skater 1* no `LevelSel` (`THPS1MUS.XA`, `18.976` setores / `42,56 MB`, 16 canais CD-XA Stereo `18,9 kHz`, `-14,0 LUFS`):** ao entrar na camada **`▲ THPS1`** (`IDs 11..19`) ou trocar de fase (`◄`/`►`), sorteia uma faixa oficial do THPS1 sem repetição!',
  '  - **4 Cabeçalhos Dinâmicos Centralizados no Topo do `LevelSel` (`Thps3_LevelSelDrawHeader` @ `levelsel.bin +0x0CAC`, `x=256, y=14, z=0`):** exibe `"Tony Hawk\'s Pro Skater"` (`Cat 1`), `"Tony Hawk\'s Pro Skater 2"` (`Cat 0`), `"Tony Hawk\'s Pro Skater 3"` (`Cat 3`) e `"Especial: Crash Warped"` (`Cat 2`), sem contenção de laser com previews `.STR`!',
  '  - **Correção Rigorosa de Visibilidade / *Polygon Dropouts* nas `39` Fases (`0..38`, 1P & 2P):** orçamento `PrimBuf` expandido (`38,7..77,7 KB/frame`) + guarda dinâmica `PrimGuardWorldImpl`, veículos de rua restaurados em *Rio De Janeiro* (`32`) e *Burnside* (`17`) via `0x007E "C_Taxi"`, `Type 15` (`AutoExec2P`) em *School* (`12`), *Skate Park Chicago* (`14`) e *Canada* (`36`), `SetDrawDist 8500` (`farClip = 10.548`) em *Flaming Passion* (`21`) e `Old_Entry_BurstFree` ao sair da Roda Gigante (`865 KB` contíguos para *Create-A-Skater* / *Park Editor*).',
  '- **🛹🔥 TODAS AS 9 FASES DE *TONY HAWK\'S PRO SKATER 3* (`SLUS-01419`) NO THPS2 (`IDs 30..38` — Total de `39` Slots!) + `12` Músicas Licenciadas Aleatórias (`THPS3MUS.XA`) + Coletáveis Originais Autênticos (`thps3_it.psx`) + `4` Telas Oficiais 512×240 (`t3comp0..2.bmp` + `t3dnhl.bmp`):**',
  '  - **9 Fases Completas Jogáveis em 1P & 2P Split-Screen (`THPS3.WAD`, `100` arquivos, `6.965` setores / `13,60 MB`):** `30` **Foundry**, `31` **Los Angeles**, `32` **Rio De Janeiro** *(Comp + `t3comp0.bmp`)*, `33` **Suburbia**, `34` **Airport**, `35` **Skater Island** *(Comp + `t3comp1.bmp`)*, `36` **Canada**, `37` **Tokyo** *(Comp + `t3comp2.bmp`)* e `38` **Downhill** *(Splash oficial `t3dnhl.bmp` ← `Lev2Dwn2.bmp` "Partido em Declive - Rio de Janeiro")* — com **237 Gaps autênticos do THPS3** (`0x800F2C50`), **87 coletáveis originais intocados** (`S-K-A-T-E`, *Secret Tape*, *Decks* `"NEW DECK!!!"`, *Stat Points* `"STAT POINT!!!"` e objetos de objetivo via `thps3_it.psx` `33.616 B` + **11 guardas MIPS** isolando 100% Lulão, Crash B., Fases Especiais `20..29`, Replay Snapshot `0x8003B894` e Competition Visited Mask `0x8007D84C` em todos os 21 skatistas!), iluminação/sombras nativas THPS3 e 18 banners/previews 8bpp.',
  '  - **Trilha Sonora Aleatória do THPS3 no Menu (`THPS3MUS.XA`, `36.928` setores / `82,83 MB`, 16 canais CD-XA Stereo 18,9 kHz, `-14,0 LUFS`):** ao entrar na camada **`THPS3`** do `LevelSel`, a música do THPS3 começa automaticamente e **a cada troca de fase (`◄`/`►`) dentro do menu THPS3 sorteia uma nova faixa aleatória sem repetição** entre as 12 músicas licenciadas originais!',
  '- **🌍🦊 10 FASES ESPECIAIS DO *CRASH BANDICOOT 3: WARPED* (`▼ FASES ESPECIAIS`, `IDs 20..29` — Paridade 1:1 com as 10 Fases Normais do THPS2!) + `40` Personagens 3D Andando + Vilões do Mal Coletáveis por Colisão de Skate:**',
  '  - **10 Mundos Icônicos Jogáveis (`IDs 20..29`, desbloqueados em `$0`, cada um com trilha temática própria em `CRASHMUS.XA`, Sky Dome panorâmico, paleta 60-30-10 `TPAG` Crash 3, 10 objetivos completos, `C-R-A-S-H`, 4 Gaps nomeados = `40` Gaps Especiais e 1 Gema/Relíquia Colorida 3D secreta):** `20` **Tomb Time** (Egito), `21` **Flaming Passion** (Arábia), `22` **Toad Village** (Medieval), `23` **Bone Yard** (Pré-História), `24` **Orient Express** (Muralha da China), `25` **Future Frenzy** (Futuro), `26` **Under Pressure** (Atlântida), `27` **Hog Ride 51** (Área 51 + Expansão Desértica com Half-Pipes côncavos, UFO Spine e trilho trator aéreo), `28` **Colosseum Chaos** (Coliseu dos Chefes: Tiny Tiger, Dingodile e N. Tropy) e `29` **Cortex Warp Finale** (Time Twister & Fortaleza Dr. Neo Cortex).',
  '  - **`40` Personagens Icônicos do Crash 3 Andando em Tempo Real (`c_cr20a..c_cr29d.psx`, `4` por fase):** compilados diretamente dos `.OBJ`/`.PNG` reais do Crash 3 com ciclo de caminhada `Tag 0x2a` de 16 frames (`0` pixels opacos `0x0000`, `0` flags inválidas `0x18C3`), patrulhando rotas fechadas via `Entry_SpecialCarDispatch` (`0x800619FC`) e interação amigável zero-bail (`Entry_SpecialCarCollision` @ `0x800620AC`).',
  '  - **Vilões do Mal Coletáveis por Colisão de Skate (`G4` + `G5`):** `5` vilões 3D físicos derrubáveis diretamente de skate (`Type 1 sub=402`, `shatter=5` → `Entry_SpecialKnockDownG4` @ `0x800442E0` contabiliza objetivo `1/5..5/5` + dispara SFX Crash 3 + arremessa o vilão sem derrubar o Crash!) + `5` vilões 3D giratórios coletáveis (`Type 5 sub=33`) + Gema/Relíquia Colorida 3D secreta (`Entry_SpecialSecretGemSpawn` @ `0x800E84B8`).',
  '- **🎵🗂️ MENU `LevelSel` EM 4 CAMADAS VERTICAIS (`▲ THPS1` `11..19` • `THPS2` Padrão `0..10` • `▼ THPS3` `30..38` • `▼▼ FASES ESPECIAIS` `20..29`) & Pool Compartilhado Modulo-13:** abre sempre nas fases do THPS2; **`▲ CIMA`** mostra as 9 fases do THPS1; **`▼ BAIXO`** abre as **9 fases do THPS3** (com troca aleatória em `THPS3MUS.XA`); **`▼ BAIXO` novamente** abre as **10 Fases Especiais do Crash 3** (tocando automaticamente a faixa temática correspondente em `CRASHMUS.XA`, 28 músicas em 16 canais CD-XA Stereo 18,9 kHz)!',
  '- **🦊✨ *Crash B. v3* (Novo `Slot 20` — 21º Skatista Sem Excluir Ninguém, 100% Fiel a `crash_personagem.webm`!):** geometria **`Cr10V[0]` 100% intocada em escala `1:1:1`**, shading nativo PS1 **`521 POLY_G3` + `53 POLY_GT3` via `RGBs` lossless**, textura **`128×64` `Cr10T` lossless (`79` recortes `0x0000`)**, **motor GTE de Cinemática Direta `CRASH_FK @ 0x800EB500` (`0 B` de Heap!)** mantendo proporções `1:1:1` e tênis colados no grip, Style A Clássico & Style B Motoqueiro Warped (`42.468 B` cada), retrato `s2face20.bmp`, Bio PT-BR, **12 vozes do Crash 3 no `PlaySel`**, **moveset Bob Burnquist + `Casper to 360 Flip`**, **8 shapes exclusivos Crash 3**, **coletáveis 3D exclusivos** (`$50` Manga Wumpa, `$100` Cristal, `$250` Diamante, `C-R-A-S-H`, TNT/NITRO, Aku Aku/Uka Uka 256c) e **12 `.VAG` nativos (`CRASH_SFXBANK`, pitch SPU exato `0x0299..0x045A`)**!',
  '- **⚡🚀 *Turbo Menu Engine v2* + ZERO Tela Preta Momentânea (`12/12 PASS` em 1× CD Real!):** `0` frames pretos (`Fade_Stop ClearScreen NOP @ 0x8004E33C`), **vozes 100% assíncronas 60 Hz (`ASYNC_VOICE @ 0x800ED430`, `maxFrameGap = 2f`, 0 travamento nos 4 skatistas com voz!)**, fix $O(N^3)$ de VRAM (`FastVramCoalesce < 0,5 ms`), preload ocioso no `CarSel` (`CarSel → PlaySel` `4,07 s → 2,05 s`, overlay `0,10 s` / `12,2×`!), preload no submenu + **handoff zero-copy `PreMgr_MountBuf`** (`PlaySel → LevelSel` `3,41 s → 1,48 s`, overlay `0,18 s` / `10,2×`!), carregador *on-demand* `Helper_EnsureLevelBmps` (`0 CdReads` em revisitas) e **`GoalList (X) → Gameplay` em `0,00 s` (`0f` instantâneo!)**!',
  '- **🏛️ Todas as 9 Fases de *Tony Hawk\'s Pro Skater 1* (`SLUS-00860`) Organizadas na Camada `▲ THPS1` + 29 Fases Jogáveis + Custom Park (`30` Slots!):** *Warehouse* (`$0`), *School*, *Mall*, *Skate Park Chicago*, *Downtown*, *Downhill Jam*, *Burnside*, *Streets SF* e *Roswell* com **160 objetivos estendidos (`60` THPS1 + `100` Crash 3)**, **6 objetos 3D satíricos THPS1**, **64 Gaps ao vivo (`24` THPS1 + `40` Crash 3)**, **3 telas oficiais de competição (`t1comp0/1/2.bmp`)**, **2.387+ trilhos**, **68 moedas → `$100` Cash**, **vídeos preview inferiores 100% restaurados** e **333 remapes SFX/Shatter `.TRG`**!',
  '- **Vídeos Aleatórios no Boot (Activision + Neversoft + Intro):** 3 vídeos customizados distintos sorteados a cada boot (Setor 60 do Memory Card + timers HW PS1) respeitando a duração exata original.',
  '- **53 Vozes Assíncronas 60 Hz na Seleção de Skatistas (`14` Lulão + `14` Bolsonaro + `13` Silvio Santos + `12` Crash B.) + 9 Gritos de Queda + Biografias PT-BR Nativas (`á, ã, ç, é, ê, í, ó`).**',
  '- **7 Skatistas Completamente Personalizados em Style A & B (28 `.PSX` + 7 retratos):** **Silvio Santos** (terno + microfone 3D geométrico / camisa havaiana), **Lulao** (terno + faixa / presidiário + barriguinha 3D + 93 strings + `T-A-X-A-S` + Haddad/Dilma/Bolsonaro no carrinho/51/Pitú 3D + falas zero-stall), **Bolsonaro** (terno + faixa / listrado 171 + pescoço anatômico fino), **Wagner Oliver** (moletom Ciência da Computação / Policja), **Francis Paulo** (Uber/99 / kimono Bleach), **Valter Pacheco** (chambray social / San Michel) e **Natan Oliver** (Lacta / terno preto).',
  `- **Auditoria Forense 10/10 PASS (0 erros, 0 avisos) + Validação Ao Vivo via DuckStation Software-Renderer & GDB + Paridade Automática no Navegador (WASM/OPFS):** **${manifest.patchedBin.sectors.toLocaleString('pt-BR')} setores (\`${(manifest.patchedBin.sizeBytes / 1048576).toFixed(1).replace('.', ',')} MiB\`, 58 arquivos)** preservando **48/48 LBAs Redump** + \`VOICES.DAT\` (\`45\` set. residentes, \`NewHeapStart = 0x800F9000\`) + \`THPS1.WAD\` (\`6.060\` set.) + \`CRASHMUS.XA\` (\`29.632\` set. \`16ch\`) + \`THPS3.WAD\` (\`6.979\` set., \`104\` ativos) + \`THPS3MUS.XA\` (\`36.928\` set. \`16ch\`) + \`THPS1MUS.XA\` (\`18.976\` set. \`16ch\`) + 4 vídeos de campanha (\`T1PROS\`, \`T1BAILS\`, \`T3PROS\`, \`T3BAILS\`) + perfil \`SLUS-01066.ini\` incluso.`,
  '',
  '### 🔐 Verificação de Integridade (Checksums)',
  '| Arquivo | Tamanho | Hash |',
  '| :--- | :---: | :--- |',
  `| Base Original Requerida (\`SLUS-01066\` Redump) | \`${manifest.originalBin.sizeBytes}\` B (\`${manifest.originalBin.sectors}\` setores) | MD5 \`${manifest.originalBin.md5}\`<br>SHA-1 \`${manifest.originalBin.sha1}\` |`,
  `| Patch \`THPS2_MOD_NTSC-U.xdelta\` | **${manifest.patch.sizeMB} MB** (\`${manifest.patch.sizeBytes}\` B) | SHA-256 \`${manifest.patch.sha256}\` |`,
  `| Resultado \`THPS2_MOD.bin\` (Verificado Round-Trip: ${manifest.patch.roundTripVerified ? '✅ SIM' : '⚠️'}) | \`${manifest.patchedBin.sizeBytes}\` B (\`${manifest.patchedBin.sectors}\` setores) | SHA-256 \`${manifest.patchedBin.sha256}\` |`,
  '',
  '### 📚 Para Desenvolvedores / Modders (`THPS2_PSX_Modding_Toolkit_and_Docs.zip`)',
  '- Inclui toda a enciclopédia técnica (`Docs/MAPA_01..14_*.md` incl. enciclopédia forense completa do THPS1 + guias + `CHANGELOG.md` + `HISTORIA_DO_PROJETO_THPS2_MOD.md`) e a suíte completa de scripts Node.js + Ghidra (`Scripts/`).',
  '',
  `> *Última atualização automática: \`${manifest.generatedAt}\` — Distribuição estritamente legal via patch delta (\`.xdelta\`), sem hospedar imagens comerciais completas.*`
].join('\n');

const checkRel = spawnSync('gh', ['release', 'view', releaseTag, '--repo', ghRepo], { encoding: 'utf8' });
if (checkRel.status === 0) {
  run('gh', ['release', 'upload', releaseTag, patchPath, patcherZip, toolkitZip, '--clobber', '--repo', ghRepo]);
  run('gh', ['release', 'edit', releaseTag, '--title', releaseTitle, '--notes', notes, '--latest', '--repo', ghRepo]);
} else {
  run('gh', ['release', 'create', releaseTag, patchPath, patcherZip, toolkitZip, '--title', releaseTitle, '--notes', notes, '--latest', '--repo', ghRepo]);
}

console.log(`\n=== PIPELINE COMPLETO CONCLUIDO COM SUCESSO! ===`);
console.log(`Release: https://github.com/${ghRepo}/releases/tag/${releaseTag}`);
