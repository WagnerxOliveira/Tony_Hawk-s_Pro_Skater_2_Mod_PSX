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
const commitMsg = args.find(a => !a.startsWith('--')) || 'chore: Atualiza mod, patch .xdelta, documentacao tecnica e release';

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

// 3. Regenerate all technical Markdown maps (MAPA_01..09 + MAPA_14 THPS1)
console.log('\n=== 3. Regenerando mapas tecnicos em Docs/ ===');
run('node', [path.join(rootDir, 'tools', 'generate_all_docs.js')]);
if (fs.existsSync(path.join(rootDir, 'tools', 'generate_thps1_docs.js'))) {
  run('node', [path.join(rootDir, 'tools', 'generate_thps1_docs.js')]);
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
  'build_skater_voices.js',
  'build_crash3_music_xa.js',
  'patch_random_videos_and_voices.js',
  'fix_game_errors.js',
  'audit_game.js',
  'generate_all_docs.js',
  'generate_thps1_docs.js',
  'build_web_portal.js',
  'serve_web.js',
  'verify_web_data.js',
  'verify_web_audio.js',
  'verify_web_media.js',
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
fs.copyFileSync(path.join(repoDir, 'README.md'), path.join(rootDir, 'README.md'));
if (fs.existsSync(path.join(repoDir, 'CHANGELOG.md'))) {
  fs.copyFileSync(path.join(repoDir, 'CHANGELOG.md'), path.join(rootDir, 'CHANGELOG.md'));
}
if (fs.existsSync(path.join(repoDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'))) {
  fs.copyFileSync(path.join(repoDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'), path.join(rootDir, 'HISTORIA_DO_PROJETO_THPS2_MOD.md'));
}
// Mirror static technical maps (MAPA_10..13) from repo/Docs/ into local docs/
const localDocsDir = path.join(rootDir, 'docs');
fs.mkdirSync(localDocsDir, { recursive: true });
for (const f of fs.readdirSync(path.join(repoDir, 'Docs'))) {
  if (/^MAPA_\d+.*\.md$/i.test(f)) {
    fs.copyFileSync(path.join(repoDir, 'Docs', f), path.join(localDocsDir, f));
  }
}

// 5. Git commit & push on main
console.log('\n=== 5. Git commit & push para GitHub (origin/main) ===');
run('git', ['-C', repoDir, 'add', '.gitignore', '.gitattributes', '.vercelignore', 'vercel.json', 'api', 'README.md', 'CHANGELOG.md', 'HISTORIA_DO_PROJETO_THPS2_MOD.md', 'Docs', 'Scripts', 'web', 'ABRIR_PORTAL_THPS2.bat']);
const statusRes = spawnSync('git', ['-C', repoDir, 'status', '--porcelain'], { encoding: 'utf8' });
if (statusRes.stdout.trim().length > 0) {
  run('git', ['-C', repoDir, 'commit', '-m', commitMsg]);
  run('git', ['-C', repoDir, 'push', 'origin', 'main']);
} else {
  console.log('  Nenhuma alteracao nova de codigo/docs para commitar em repo/.');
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
  '- **🎵🗂️ MENU `LevelSel` EM 3 CAMADAS (`THPS2` Padrão • `▲ THPS1` • `▼ FASES ESPECIAIS`) & 28 MÚSICAS DO *CRASH BANDICOOT 3* EM CD-XA REAL (`CRASHMUS.XA`):** o Menu de Seleção de Fases abre **sempre primeiro nas fases do THPS2 (`0..9/10`, legenda `CIMA: THPS1 - BAIXO: ESPECIAIS`)**; apertar **`▲ CIMA`** mostra **todas as 9 fases do THPS1 organizadas (`11..19`, *Warehouse* livre por `$0`)**; e apertar **`▼ BAIXO`** entra nas **Fases Especiais (*Tomb Time* Egito `ID 20` ↔ *Flaming Passion* Arábia `ID 21`)**, **silenciando instantaneamente a música de menu do THPS2 (`shell.vab` SFX `#157` + `COMPILED.XA`, preservando 100% dos cliques de UI!)** para tocar **exclusivamente todas as 28 músicas VAB/SEQ do *Crash Bandicoot 3: Warped*** (`CRASHMUS.XA`, 51º arquivo @ `LBA 320.511`, `29.632` set. / `66,47 MB`, 16 canais `18.900 Hz` Estéreo `-14,0 LUFS`, ~42m36s) **em loop infinito ao terminar a 28ª faixa (`27 → 0`)**, **sorteando automaticamente uma nova música aleatória (anti-repetição)** a cada ida `▲ → ▼` e retomando suavemente a música do THPS2 ao voltar para `THPS2` (`▲`) ou `PlaySel` (`△`, sem blip ao entrar em fase com `X`)! Provado ao vivo no DuckStation (`10/10` Exclusividade SPU/CD-XA + `13/13 PASS` + `12/12` Regressão + `4` capturas GPU)!',
  '- **🔥🕌 2 FASES ESPECIAIS DO *CRASH BANDICOOT 3* (`▼ FASES ESPECIAIS` → `←/→`) — *Tomb Time v4* (`Egito`, `ID 20`) & *Flaming Passion v2* (`Arábia`, `ID 21`):**',
  '  - **🔥 *Flaming Passion v2* (`Arabia - Crash 3`, `ID 21`):** estrutura óssea 100% preservada da ***School II*** com otimizador *lossless* em 3 estágios (`skflm.psx` `384,0 KB`, `PrimBuf = 68,3 KB/quadro`, `3/3` animações `TAG 0x06` preservadas), céu noturno estrelado puro 360°, Relíquia Dourada 3D real (`Rel1G`), **2 Portais Árabes nos jardins da *Secret Tape*** levando ao **Reino Árabe Gigante `12.000 × 16.000`** (Arco 360° passável, Spine, Hubbas, Piscina Oásis Turquesa `3.000 × 4.000`, Twin Half-Pipes, Cidadela → Linha Aérea de Tapete Mágico `4.200 u`, QP Leste + 3 Minaretes e 13 props 3D reais do Crash 3) — provado ao vivo (`11/11 PASS`, Menu de Pause 100% nítido, `Heap = 18,0 KB / 26,7 KB`, 60 FPS)!',
  '  - **🏺 *Tomb Time v4* (`Egito - Crash 3`, `ID 20`, 1P + 2P):** *Hangar* intacto em paleta viva 60-30-10 (`skegyp_l.psx`) + **Parede Falsa (`SF_DECO`) → Tumba Secreta `12.000 × 12.000`** com 15 correções forenses, curvas côncavas reais (`1 - sin a`), 2 Piscinas Vazias, 2 Grand Half-Pipes, Spine, Arco 360° passável, Hubbas, **Gema Verde Secreta (`Ge10G`, SFX `#02 GSh2A`)** e estátuas Crash 3 encostadas nos muros (`18/18 PASS`, `Heap = 52,3 KB`, 60 FPS)!',
  '- **🦊✨ *Crash B. v3* (Novo `Slot 20` — 21º Skatista Sem Excluir Ninguém, 100% Fiel a `crash_personagem.webm`!):** geometria **`Cr10V[0]` 100% intocada em escala `1:1:1`**, shading nativo PS1 **`521 POLY_G3` + `53 POLY_GT3` via `RGBs` lossless**, textura **`128×64` `Cr10T` lossless (`79` recortes `0x0000`)**, **motor GTE de Cinemática Direta `CRASH_FK @ 0x800EB500` (`0 B` de Heap!)** mantendo proporções `1:1:1` e tênis colados no grip, Style A Clássico & Style B Motoqueiro Warped (`42.468 B` cada), retrato `s2face20.bmp`, Bio PT-BR, **12 vozes do Crash 3 no `PlaySel`**, **moveset Bob Burnquist + `Casper to 360 Flip`**, **8 shapes exclusivos Crash 3**, **coletáveis 3D exclusivos** (`$50` Manga Wumpa, `$100` Cristal, `$250` Diamante, `C-R-A-S-H`, TNT/NITRO, Aku Aku/Uka Uka 256c) e **12 `.VAG` nativos (`CRASH_SFXBANK`, pitch SPU exato `0x0299..0x045A`)**!',
  '- **⚡🚀 *Turbo Menu Engine v2* + ZERO Tela Preta Momentânea (`12/12 PASS` em 1× CD Real!):** `0` frames pretos (`Fade_Stop ClearScreen NOP @ 0x8004E33C`), **vozes 100% assíncronas 60 Hz (`ASYNC_VOICE @ 0x800ED430`, `maxFrameGap = 2f`, 0 travamento nos 4 skatistas com voz!)**, fix $O(N^3)$ de VRAM (`FastVramCoalesce < 0,5 ms`), preload ocioso no `CarSel` (`CarSel → PlaySel` `4,07 s → 2,05 s`, overlay `0,10 s` / `12,2×`!), preload no submenu + **handoff zero-copy `PreMgr_MountBuf`** (`PlaySel → LevelSel` `3,41 s → 1,48 s`, overlay `0,18 s` / `10,2×`!), carregador *on-demand* `Helper_EnsureLevelBmps` (`0 CdReads` em revisitas) e **`GoalList (X) → Gameplay` em `0,00 s` (`0f` instantâneo!)**!',
  '- **🏛️ Todas as 9 Fases de *Tony Hawk\'s Pro Skater 1* (`SLUS-00860`) Organizadas na Camada `▲ THPS1` + 21 Fases Jogáveis + Custom Park (`22` Slots!):** *Warehouse* (`$0`), *School*, *Mall*, *Skate Park Chicago*, *Downtown*, *Downhill Jam*, *Burnside*, *Streets SF* e *Roswell* com **80 objetivos estendidos**, **6 objetos 3D satíricos THPS1**, **32 Gaps ao vivo**, **3 telas oficiais de competição (`t1comp0/1/2.bmp`)**, **2.387+ trilhos**, **68 moedas → `$100` Cash**, **vídeos preview inferiores 100% restaurados** e **333 remapes SFX/Shatter `.TRG`**!',
  '- **Vídeos Aleatórios no Boot (Activision + Neversoft + Intro):** 3 vídeos customizados distintos sorteados a cada boot (Setor 60 do Memory Card + timers HW PS1) respeitando a duração exata original.',
  '- **53 Vozes Assíncronas 60 Hz na Seleção de Skatistas (`14` Lulão + `14` Bolsonaro + `13` Silvio Santos + `12` Crash B.) + 9 Gritos de Queda + Biografias PT-BR Nativas (`á, ã, ç, é, ê, í, ó`).**',
  '- **7 Skatistas Completamente Personalizados em Style A & B (28 `.PSX` + 7 retratos):** **Silvio Santos** (terno + microfone 3D geométrico / camisa havaiana), **Lulao** (terno + faixa / presidiário + barriguinha 3D + 93 strings + `T-A-X-A-S` + Haddad/Dilma/Bolsonaro no carrinho/51/Pitú 3D + falas zero-stall), **Bolsonaro** (terno + faixa / listrado 171 + pescoço anatômico fino), **Wagner Oliver** (moletom Ciência da Computação / Policja), **Francis Paulo** (Uber/99 / kimono Bleach), **Valter Pacheco** (chambray social / San Michel) e **Natan Oliver** (Lacta / terno preto).',
  '- **Auditoria Forense 10/10 PASS (0 erros, 0 avisos):** **350.293 setores (`785,7 MB`, 51 arquivos)** preservando **48/48 LBAs Redump** + `VOICES.DAT` (`23` set. residentes, `NewHeapStart = 0x800EE000`) + `THPS1.WAD` + `CRASHMUS.XA` (`29.632` set. `16ch`) + perfil `SLUS-01066.ini` incluso.',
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
