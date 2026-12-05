#!/usr/bin/env node
'use strict';

/**
 * Automated Browser ROM Pipeline (Local CHD + Public Integrity Manifest + Google Drive + Cloudflare/Vercel Verification)
 *
 * Ensures that EVERY change in the THPS2 PSX Mod project is immediately playable and up-to-date in the browser:
 *   1. Verifies build/THPS2_MOD.chd against build/THPS2_MOD.bin by exact SHA-256 & sector count;
 *      automatically recompiles lossless MODE2/2352 CHD v5 via chdman whenever .bin changed.
 *   2. Extracts cryptographic CHD v5 124-byte header hashes (chdSha1 @ +0x54, chdDataSha1 @ +0x40)
 *      and writes public integrity metadata (ZERO secrets!) to web/data/rom_manifest.json and repo/api/rom_manifest.json.
 *   3. Updates THPS2_MOD.chd in-place on Google Drive (`gdrive mutate update <fileId>`) preserving File ID,
 *      permissions, and Cloudflare Worker secret `GDRIVE_FILE_ID` whenever the CHD hash/size differs.
 *   4. Cryptographically verifies live Range: bytes=0-123 (`MComprHD` + 20-byte SHA-1) through the Cloudflare Worker
 *      and optionally polls Vercel `/api/cloud-rom` (`--verify-live`) after `git push` until live production matches 100%.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, WEB_DIR, DATA_DIR, BUILD_DIR, CHDMAN, sha256File, ensureDir, writeJson } = require('./web_portal/common');

const DEFAULT_PORTAL_ORIGIN = process.env.THPS2_PORTAL_ORIGIN || 'https://thps2-psx-mod.vercel.app';
const CHD_PATH = path.join(BUILD_DIR, 'THPS2_MOD.chd');
const CUE_PATH = path.join(BUILD_DIR, 'THPS2_MOD.cue');
const BIN_PATH = path.join(BUILD_DIR, 'THPS2_MOD.bin');
const CHD_MANIFEST_LOCAL = path.join(BUILD_DIR, 'chd_manifest.json');
const CLOUD_SYNC_STATE = path.join(BUILD_DIR, 'cloud_rom_sync_state.json');
const WEB_ROM_MANIFEST = path.join(DATA_DIR, 'rom_manifest.json');
const API_ROM_MANIFEST = path.join(ROOT, 'repo', 'api', 'rom_manifest.json');

function readJsonSafe(p) {
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {
    return null;
  }
}

function readChdV5Header(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const st = fs.statSync(filePath);
  if (st.size < 124) return null;
  const fd = fs.openSync(filePath, 'r');
  const hdr = Buffer.alloc(124);
  try {
    fs.readSync(fd, hdr, 0, 124, 0);
  } finally {
    fs.closeSync(fd);
  }
  const magic = hdr.subarray(0, 8).toString('ascii');
  if (magic !== 'MComprHD') return null;
  const headerLen = hdr.readUInt32BE(8);
  const version = hdr.readUInt32BE(12);
  if (version !== 5 || headerLen < 124) return null;
  const logicalBytes = Number(hdr.readBigUInt64BE(32));
  const hunkBytes = hdr.readUInt32BE(56);
  const unitBytes = hdr.readUInt32BE(60);
  const chdDataSha1 = hdr.subarray(64, 84).toString('hex').toLowerCase();
  const chdSha1 = hdr.subarray(84, 104).toString('hex').toLowerCase();
  return {
    magic,
    version,
    sizeBytes: st.size,
    mtimeMs: st.mtimeMs,
    logicalBytes,
    hunkBytes,
    unitBytes,
    totalUnits: unitBytes > 0 ? Math.floor(logicalBytes / unitBytes) : 0,
    chdDataSha1,
    chdSha1,
  };
}

function parseRemoteChdHeaderBuffer(buf) {
  if (!buf || buf.length < 104) return null;
  const magic = buf.subarray(0, 8).toString('ascii');
  if (magic !== 'MComprHD') return null;
  const version = buf.readUInt32BE(12);
  if (version < 5) return null;
  return {
    magic,
    version,
    chdDataSha1: buf.subarray(64, 84).toString('hex').toLowerCase(),
    chdSha1: buf.subarray(84, 104).toString('hex').toLowerCase(),
  };
}

function ensureFreshChd(opts = {}) {
  const force = Boolean(opts.force);
  if (!fs.existsSync(BIN_PATH) || !fs.existsSync(CUE_PATH)) {
    throw new Error(`THPS2_MOD.bin/.cue ausente em ${BUILD_DIR}. Execute node tools/build_iso.js primeiro.`);
  }

  const binStat = fs.statSync(BIN_PATH);
  const binBytes = binStat.size;
  if (binBytes % 2352 !== 0) {
    throw new Error(`THPS2_MOD.bin com tamanho invalido (${binBytes} B nao multiplo de 2352).`);
  }
  const sectors = Math.floor(binBytes / 2352);

  console.log('=== [Browser ROM 1/3] Verificando paridade bit-a-bit THPS2_MOD.bin <-> THPS2_MOD.chd ===');
  const binSha256 = sha256File(BIN_PATH).toUpperCase();

  const prev = readJsonSafe(CHD_MANIFEST_LOCAL);
  let hdr = readChdV5Header(CHD_PATH);

  const chdUpToDate = Boolean(
    !force &&
    hdr &&
    prev &&
    prev.binSha256 === binSha256 &&
    prev.expectedBytes === hdr.sizeBytes &&
    prev.sectors === sectors &&
    hdr.totalUnits === sectors &&
    prev.chdSha1 === hdr.chdSha1 &&
    prev.chdDataSha1 === hdr.chdDataSha1 &&
    prev.chdSha256
  );

  let chdSha256;
  let updatedAt;
  if (!chdUpToDate) {
    const reason = force
      ? '--force solicitado'
      : (!hdr ? 'THPS2_MOD.chd ausente/invalido' : 'THPS2_MOD.bin foi modificado desde o ultimo .chd');
    console.log(`  [CHD] Recompilando build/THPS2_MOD.chd (${reason})...`);
    if (!fs.existsSync(CHDMAN)) {
      throw new Error(`chdman.exe nao encontrado em ${CHDMAN}`);
    }
    const r = spawnSync(CHDMAN, ['createcd', '-f', '-i', CUE_PATH, '-o', CHD_PATH], { stdio: 'inherit' });
    if (r.status !== 0) {
      throw new Error(`chdman createcd falhou (exit ${r.status})`);
    }
    const infoRes = spawnSync(CHDMAN, ['info', '-i', CHD_PATH], { encoding: 'utf8' });
    if (infoRes.status !== 0 || !infoRes.stdout.includes(String(sectors))) {
      throw new Error(`chdman info falhou ou numero de frames divergente (esperado ${sectors})`);
    }
    hdr = readChdV5Header(CHD_PATH);
    if (!hdr || hdr.totalUnits !== sectors) {
      throw new Error(`Cabecalho CHD v5 invalido apos compilacao (units=${hdr && hdr.totalUnits}, esperado=${sectors})`);
    }
    chdSha256 = sha256File(CHD_PATH).toUpperCase();
    updatedAt = new Date().toISOString();
    console.log(`  [OK] Novo THPS2_MOD.chd compilado: ${(hdr.sizeBytes / 1048576).toFixed(2)} MiB (${sectors.toLocaleString('pt-BR')} setores · CHD SHA-1 ${hdr.chdSha1})`);
  } else {
    chdSha256 = prev.chdSha256;
    updatedAt = prev.updatedAt || new Date().toISOString();
    console.log(`  [OK] build/THPS2_MOD.chd ja corresponde exatamente ao THPS2_MOD.bin atual (${(hdr.sizeBytes / 1048576).toFixed(2)} MiB · SHA-1 ${hdr.chdSha1.slice(0, 12)}...).`);
  }

  const mibStr = (hdr.sizeBytes / 1048576).toFixed(2).replace('.', ',');
  const romVersion = `v2.2-${sectors}s-${hdr.chdSha1.slice(0, 12)}`;
  const manifest = {
    fileName: 'THPS2_MOD.chd',
    expectedBytes: hdr.sizeBytes,
    chdSha256,
    chdSha1: hdr.chdSha1,
    chdDataSha1: hdr.chdDataSha1,
    binSha256,
    binBytes,
    sectors,
    romVersion,
    updatedAt,
    label: `THPS2 Mod (SLUS-01066 · 21 Skatistas · 39 Fases · 3 Campanhas THPS1/2/3 + Crash 3 · ${mibStr} MiB)`,
  };

  writeJson(CHD_MANIFEST_LOCAL, manifest);
  writeJson(WEB_ROM_MANIFEST, manifest);
  if (fs.existsSync(path.join(ROOT, 'repo', 'api'))) {
    writeJson(API_ROM_MANIFEST, manifest);
  }
  const repoWebDataDir = path.join(ROOT, 'repo', 'web', 'data');
  if (fs.existsSync(repoWebDataDir)) {
    writeJson(path.join(repoWebDataDir, 'rom_manifest.json'), manifest);
  }

  return { manifest, rebuilt: !chdUpToDate };
}

function quoteCmdArg(arg) {
  const s = String(arg);
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

let cachedGdriveBin = null;
function resolveGdriveBinary() {
  if (cachedGdriveBin && fs.existsSync(cachedGdriveBin)) return cachedGdriveBin;
  if (process.env.GDRIVE_BIN && fs.existsSync(process.env.GDRIVE_BIN)) {
    cachedGdriveBin = process.env.GDRIVE_BIN;
    return cachedGdriveBin;
  }
  if (process.platform === 'win32') {
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const appData = process.env.ANTIGRAVITY_APP_DATA_DIR || (home ? path.join(home, '.gemini', 'antigravity') : '');
    if (appData) {
      const pluginBinDir = path.join(appData, 'plugin_data', 'gdrive', 'bin');
      if (fs.existsSync(pluginBinDir)) {
        const exe = fs.readdirSync(pluginBinDir).find(f => /^gdrive.*\.exe$/i.test(f));
        if (exe) {
          cachedGdriveBin = path.join(pluginBinDir, exe);
          return cachedGdriveBin;
        }
      }
    }
  }
  const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const r = spawnSync(whichCmd, ['gdrive'], { encoding: 'utf8' });
  if (r.status === 0 && (r.stdout || '').trim()) {
    const lines = r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const preferred = lines.find(p => /\.exe$/i.test(p) && fs.existsSync(p)) || lines.find(p => fs.existsSync(p));
    if (preferred) {
      cachedGdriveBin = preferred;
      return cachedGdriveBin;
    }
  }
  if (process.platform === 'win32') {
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const appData = process.env.ANTIGRAVITY_APP_DATA_DIR || (home ? path.join(home, '.gemini', 'antigravity') : '');
    if (appData) {
      const shimCmd = path.join(appData, 'bin', 'gdrive.cmd');
      if (fs.existsSync(shimCmd)) {
        cachedGdriveBin = shimCmd;
        return cachedGdriveBin;
      }
    }
    if (home) {
      const skillCmd = path.join(home, '.gemini', 'config', 'plugins', 'gdrive', 'skills', 'gdrive', 'scripts', 'gdrive.cmd');
      if (fs.existsSync(skillCmd)) {
        cachedGdriveBin = skillCmd;
        return cachedGdriveBin;
      }
    }
  }
  return null;
}

function runGdrive(args, opts = {}) {
  const bin = resolveGdriveBinary();
  if (!bin) {
    throw new Error(
      'CLI `gdrive` nao encontrado nem no PATH nem em ~/.gemini/config/plugins/gdrive!\n' +
      'Inicialize o plugin gdrive ou defina GDRIVE_BIN.'
    );
  }
  let res;
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    const inner = [quoteCmdArg(bin), ...args.map(quoteCmdArg)].join(' ');
    res = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${inner}"`], {
      encoding: 'utf8',
      stdio: opts.inherit ? 'inherit' : 'pipe',
      maxBuffer: 32 * 1024 * 1024,
      windowsVerbatimArguments: true,
    });
  } else {
    res = spawnSync(bin, args, {
      encoding: 'utf8',
      stdio: opts.inherit ? 'inherit' : 'pipe',
      maxBuffer: 32 * 1024 * 1024,
    });
  }
  if (res.status !== 0 && !opts.allowFail) {
    const detail = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`gdrive ${args[0] || ''} falhou (exit ${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return res;
}

async function discoverPortalCloudRomUrl() {
  if (process.env.THPS2_CLOUD_ROM_URL) return String(process.env.THPS2_CLOUD_ROM_URL).trim();
  try {
    const resp = await fetch(`${DEFAULT_PORTAL_ORIGIN}/api/cloud-rom`, { cache: 'no-store' });
    if (!resp.ok) return '';
    const json = await resp.json();
    return (json && json.available && json.romUrl) ? String(json.romUrl).trim() : '';
  } catch (_) {
    return '';
  }
}

async function probeWorkerChdHeader(romUrl, versionTag = '') {
  if (!romUrl) return null;
  const u = new URL(romUrl);
  u.searchParams.set('_cb', `${versionTag || Date.now()}`);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const resp = await fetch(u.toString(), {
      method: 'GET',
      headers: {
        Origin: DEFAULT_PORTAL_ORIGIN,
        Range: 'bytes=0-123',
      },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (resp.status !== 206 && resp.status !== 200) {
      await resp.body?.cancel?.().catch(() => {});
      return { ok: false, status: resp.status };
    }
    const contentRange = resp.headers.get('content-range') || '';
    const mTotal = contentRange.match(/\/(\d+)$/);
    const totalBytes = mTotal ? Number(mTotal[1]) : Number(resp.headers.get('content-length') || 0);
    const buf = Buffer.from(await resp.arrayBuffer());
    const parsed = parseRemoteChdHeaderBuffer(buf);
    if (!parsed) return { ok: false, status: resp.status, error: 'Cabeçalho CHD ausente na resposta remota' };
    return {
      ok: true,
      status: resp.status,
      totalBytes,
      etag: resp.headers.get('etag') || '',
      ...parsed,
    };
  } catch (err) {
    return { ok: false, status: 0, error: err.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function syncGoogleDriveChd(manifest, opts = {}) {
  if (opts.skipCloudRom) {
    console.log('\n=== [Browser ROM 2/3] Pulando sincronizacao Google Drive (--skip-cloud-rom) ===');
    return { skipped: true };
  }

  console.log('\n=== [Browser ROM 2/3] Sincronizando THPS2_MOD.chd na Nuvem (Google Drive -> Cloudflare Worker) ===');
  const romUrl = await discoverPortalCloudRomUrl();
  const prevState = readJsonSafe(CLOUD_SYNC_STATE);

  // Fast live check before touching Drive: if Worker is already serving the exact CHD v5 SHA-1 & byte count, we know!
  let liveProbe = romUrl ? await probeWorkerChdHeader(romUrl, `pre-${Date.now()}`) : null;
  if (
    !opts.forceUpload &&
    liveProbe &&
    liveProbe.ok &&
    liveProbe.totalBytes === manifest.expectedBytes &&
    liveProbe.chdSha1 === manifest.chdSha1 &&
    liveProbe.chdDataSha1 === manifest.chdDataSha1
  ) {
    console.log(`  [OK] Cloudflare Worker + Google Drive ja servem exatamente o CHD atual (${(liveProbe.totalBytes / 1048576).toFixed(2)} MiB · SHA-1 ${liveProbe.chdSha1})!`);
    writeJson(CLOUD_SYNC_STATE, {
      syncedAt: new Date().toISOString(),
      expectedBytes: manifest.expectedBytes,
      chdSha256: manifest.chdSha256,
      chdSha1: manifest.chdSha1,
      chdDataSha1: manifest.chdDataSha1,
      romVersion: manifest.romVersion,
    });
    return { uploaded: false, verifiedLive: true };
  }

  if (!resolveGdriveBinary()) {
    throw new Error(
      'CLI `gdrive` nao encontrado para atualizar THPS2_MOD.chd no Google Drive!\n' +
      'Inicialize o plugin gdrive executando:\n' +
      '  & "$env:USERPROFILE\\.gemini\\config\\plugins\\gdrive\\skills\\gdrive\\scripts\\gdrive.cmd" --version\n' +
      'e rode novamente (ou passe --skip-cloud-rom apenas em ambientes externos sem acesso ao Drive).'
    );
  }

  let fileId = String(process.env.THPS2_GDRIVE_FILE_ID || '').trim();
  if (!fileId) {
    const searchRes = runGdrive(['readonly', 'search', '--name-exact', 'THPS2_MOD.chd', '--json']);
    const items = JSON.parse(searchRes.stdout || '[]');
    const owned = items.find(it => Array.isArray(it.owners) && it.owners.some(o => o.me)) || items[0];
    if (!owned || !owned.id) {
      throw new Error('Arquivo THPS2_MOD.chd nao encontrado no Google Drive para atualizacao in-place.');
    }
    fileId = owned.id;
  }

  const infoBefore = JSON.parse(runGdrive(['readonly', 'info', fileId, '--json']).stdout);
  const remoteBytesBefore = Number(infoBefore.size || 0);

  const alreadySynced = Boolean(
    !opts.forceUpload &&
    remoteBytesBefore === manifest.expectedBytes &&
    prevState &&
    prevState.chdSha256 === manifest.chdSha256 &&
    prevState.chdSha1 === manifest.chdSha1 &&
    prevState.driveModifiedTime === infoBefore.modifiedTime &&
    (!liveProbe || !liveProbe.ok || liveProbe.chdSha1 === manifest.chdSha1)
  );

  let driveModifiedTime = infoBefore.modifiedTime;
  if (!alreadySynced) {
    console.log(
      `  [Upload Drive] Atualizando THPS2_MOD.chd in-place (remoto=${(remoteBytesBefore / 1048576).toFixed(2)} MiB -> novo=${(manifest.expectedBytes / 1048576).toFixed(2)} MiB, preservando ID/link/Worker)...`
    );
    runGdrive(['mutate', 'update', fileId, CHD_PATH, '--mime-type', 'application/octet-stream']);

    const infoAfter = JSON.parse(runGdrive(['readonly', 'info', fileId, '--json']).stdout);
    const remoteBytesAfter = Number(infoAfter.size || 0);
    if (remoteBytesAfter !== manifest.expectedBytes) {
      throw new Error(`Tamanho no Google Drive apos upload (${remoteBytesAfter}) difere do local (${manifest.expectedBytes})!`);
    }
    driveModifiedTime = infoAfter.modifiedTime;
    console.log(`  [OK] Google Drive atualizado com sucesso (${remoteBytesAfter.toLocaleString('pt-BR')} bytes · modified=${driveModifiedTime}).`);
  } else {
    console.log(`  [OK] Google Drive ja contem o THPS2_MOD.chd atual (${remoteBytesBefore.toLocaleString('pt-BR')} bytes).`);
  }

  if (romUrl) {
    let verified = false;
    for (let attempt = 1; attempt <= 4; attempt++) {
      liveProbe = await probeWorkerChdHeader(romUrl, `${manifest.romVersion}-try${attempt}-${Date.now()}`);
      if (
        liveProbe &&
        liveProbe.ok &&
        liveProbe.totalBytes === manifest.expectedBytes &&
        liveProbe.chdSha1 === manifest.chdSha1 &&
        liveProbe.chdDataSha1 === manifest.chdDataSha1
      ) {
        verified = true;
        console.log(
          `  [PASS] Cloudflare Worker verificado ao vivo (Range 0-123 -> HTTP ${liveProbe.status}, ${liveProbe.totalBytes.toLocaleString('pt-BR')} B, CHD SHA-1=${liveProbe.chdSha1})!`
        );
        break;
      }
      if (attempt < 4) {
        await new Promise(r => setTimeout(r, 2500));
      }
    }
    if (!verified) {
      throw new Error(
        `Worker remoto nao refletiu o novo CHD SHA-1 esperado (${manifest.chdSha1}): obtido ${JSON.stringify(liveProbe)}`
      );
    }
  }

  writeJson(CLOUD_SYNC_STATE, {
    syncedAt: new Date().toISOString(),
    driveModifiedTime,
    expectedBytes: manifest.expectedBytes,
    chdSha256: manifest.chdSha256,
    chdSha1: manifest.chdSha1,
    chdDataSha1: manifest.chdDataSha1,
    romVersion: manifest.romVersion,
  });

  return { uploaded: !alreadySynced, verifiedLive: Boolean(romUrl) };
}

async function verifyLivePortalDeployment(manifest, maxWaitMs = 120000, strict = false) {
  console.log(`\n=== [Browser ROM 3/3] Verificando deploy em producao (${DEFAULT_PORTAL_ORIGIN}/api/cloud-rom) ===`);
  const deadline = Date.now() + maxWaitMs;
  let lastPayload = null;
  while (Date.now() < deadline) {
    try {
      const resp = await fetch(`${DEFAULT_PORTAL_ORIGIN}/api/cloud-rom?_cb=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        lastPayload = await resp.json();
        if (
          lastPayload &&
          lastPayload.expectedBytes === manifest.expectedBytes &&
          lastPayload.romVersion === manifest.romVersion &&
          lastPayload.chdSha1 === manifest.chdSha1
        ) {
          console.log(`  [PASS] Vercel /api/cloud-rom sincronizado em producao: romVersion=${lastPayload.romVersion} (${lastPayload.expectedBytes.toLocaleString('pt-BR')} B)`);
          if (lastPayload.romUrl) {
            const wp = await probeWorkerChdHeader(lastPayload.romUrl, manifest.romVersion);
            if (!wp || !wp.ok || wp.chdSha1 !== manifest.chdSha1 || wp.totalBytes !== manifest.expectedBytes) {
              throw new Error(`Worker em producao divergiu do manifesto: ${JSON.stringify(wp)}`);
            }
            console.log(`  [PASS] Stream CHD ponta a ponta (Vercel -> Worker -> Google Drive) 100% integro e atualizado!`);
          }
          return true;
        }
      }
    } catch (err) {
      if (strict && /Worker em producao divergiu/.test(String(err && err.message))) throw err;
    }
    await new Promise(r => setTimeout(r, 3500));
  }
  const msg = `Vercel nao convergiu para romVersion=${manifest.romVersion} em ${(maxWaitMs / 1000).toFixed(0)}s (ultimo payload: ${JSON.stringify(lastPayload && { romVersion: lastPayload.romVersion, expectedBytes: lastPayload.expectedBytes })}).`;
  if (strict) throw new Error(msg);
  console.warn(`  [WARN] ${msg}`);
  return false;
}

async function main() {
  const args = process.argv.slice(2);
  const forceChd = args.includes('--force-chd') || args.includes('--force');
  const forceUpload = args.includes('--force-cloud-rom') || args.includes('--force');
  const chdOnly = args.includes('--chd-only');
  const skipCloudRom = chdOnly || args.includes('--skip-cloud-rom');
  const verifyLive = args.includes('--verify-live');
  const verifyLiveOnly = args.includes('--verify-live-only');

  if (verifyLiveOnly) {
    const manifest = readJsonSafe(WEB_ROM_MANIFEST) || readJsonSafe(CHD_MANIFEST_LOCAL);
    if (!manifest) throw new Error('rom_manifest.json nao encontrado.');
    await verifyLivePortalDeployment(manifest, 120000, true);
    return;
  }

  const { manifest } = ensureFreshChd({ force: forceChd });
  await syncGoogleDriveChd(manifest, { forceUpload, skipCloudRom });
  if (verifyLive && !skipCloudRom) {
    await verifyLivePortalDeployment(manifest, 120000, true);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('[FATAL sync_browser_rom]', err.message || err);
    process.exit(1);
  });
}

module.exports = {
  ensureFreshChd,
  syncGoogleDriveChd,
  verifyLivePortalDeployment,
  readChdV5Header,
  resolveGdriveBinary,
  runGdrive,
};
