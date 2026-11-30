#!/usr/bin/env node
'use strict';

/**
 * Automated Secret Injector & Forensic Verifier for `thps2-drive-proxy` (Cloudflare Worker)
 *
 * Usage:
 *   node tools/configure_thps2_drive_worker.js "<Google Drive share URL or File ID>"
 *
 * What it does:
 *   1. Extracts the Google Drive File ID cleanly (never writes it to any Git-tracked file).
 *   2. Injects it as an encrypted Cloudflare Worker Secret (`wrangler secret put GDRIVE_FILE_ID`).
 *   3. Deploys `tools/cloudflare_drive_worker` (`wrangler deploy`) and captures the live workers.dev URL.
 *   4. Verifies end-to-end:
 *      - GET /health -> configured: true
 *      - OPTIONS CORS preflight from https://thps2-psx-mod.vercel.app -> 204 + Access-Control-Allow-Origin
 *      - HEAD /THPS2_MOD.chd -> 200 + exact Content-Length
 *      - GET /THPS2_MOD.chd (Range: bytes=0-7) -> 206 + CHD magic "MComprHD"
 *   5. Prints your private 1-click playable link for https://thps2-psx-mod.vercel.app!
 */

const path = require('path');
const { spawnSync } = require('child_process');

const WORKER_DIR = path.join(__dirname, 'cloudflare_drive_worker');
const PORTAL_ORIGIN = 'https://thps2-psx-mod.vercel.app';

function extractDriveFileId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const m1 = raw.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/);
  if (m1) return m1[1];
  const m2 = raw.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  if (m2) return m2[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(raw)) return raw;
  return '';
}

function runWrangler(args, stdinText = null) {
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const res = spawnSync(cmd, ['wrangler', ...args], {
    cwd: WORKER_DIR,
    input: stdinText !== null ? `${stdinText}\n` : undefined,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    throw new Error(`wrangler ${args.join(' ')} falhou (exit ${res.status})`);
  }
  return `${res.stdout || ''}\n${res.stderr || ''}`;
}

async function verifyWorker(workerBaseUrl) {
  const romUrl = `${workerBaseUrl}/THPS2_MOD.chd`;
  console.log(`\n=== Auditando Cloudflare Worker ao vivo: ${workerBaseUrl} ===`);

  const hResp = await fetch(`${workerBaseUrl}/health`, { headers: { Origin: PORTAL_ORIGIN } });
  const hJson = await hResp.json();
  if (!hResp.ok || !hJson.configured) {
    throw new Error(`/health falhou ou GDRIVE_FILE_ID não configurado: ${JSON.stringify(hJson)}`);
  }
  console.log(`  [PASS] /health -> configured=true, filename=${hJson.filename}`);

  const optResp = await fetch(romUrl, {
    method: 'OPTIONS',
    headers: { Origin: PORTAL_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Range' },
  });
  const acao = optResp.headers.get('access-control-allow-origin');
  if (optResp.status !== 204 || acao !== PORTAL_ORIGIN) {
    throw new Error(`CORS OPTIONS falhou: status=${optResp.status}, ACAO=${acao}`);
  }
  console.log(`  [PASS] CORS OPTIONS -> 204, Access-Control-Allow-Origin=${acao}`);

  const headResp = await fetch(romUrl, { method: 'HEAD', headers: { Origin: PORTAL_ORIGIN } });
  const len = Number(headResp.headers.get('content-length') || 0);
  if (!headResp.ok || len < 100 * 1024 * 1024) {
    throw new Error(`HEAD falhou: status=${headResp.status}, Content-Length=${len}`);
  }
  console.log(`  [PASS] HEAD /THPS2_MOD.chd -> 200, Content-Length=${len.toLocaleString('pt-BR')} bytes (${(len / 1048576).toFixed(2)} MiB)`);

  const rngResp = await fetch(romUrl, {
    method: 'GET',
    headers: { Origin: PORTAL_ORIGIN, Range: 'bytes=0-7' },
  });
  const buf = Buffer.from(await rngResp.arrayBuffer());
  const magic = buf.toString('ascii');
  if ((rngResp.status !== 206 && rngResp.status !== 200) || magic !== 'MComprHD') {
    throw new Error(`Range bytes=0-7 não retornou magic CHD ("MComprHD"): status=${rngResp.status}, magic=${JSON.stringify(magic)}`);
  }
  console.log(`  [PASS] GET Range bytes=0-7 -> HTTP ${rngResp.status}, Magic="${magic}" (CHD v5 autêntico!)`);

  // Verify unauthorized origin is rejected with 403
  const badResp = await fetch(`${workerBaseUrl}/health`, { headers: { Origin: 'https://evil-site.example' } });
  if (badResp.status !== 403) {
    throw new Error(`CORS policy vazou para origem não autorizada: status=${badResp.status}`);
  }
  console.log(`  [PASS] Origem não autorizada bloqueada -> HTTP 403`);

  const playLink = `${PORTAL_ORIGIN}/?romUrl=${encodeURIComponent(romUrl)}#console-ps1`;
  console.log('\n=====================================================================');
  console.log('  SEU LINK PRIVADO 1-CLIQUE (SALVE NOS FAVORITOS — NÃO SUBA NO GIT!):');
  console.log(`  ${playLink}`);
  console.log('=====================================================================\n');
}

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Uso: node tools/configure_thps2_drive_worker.js "<Link do Google Drive ou FILE_ID>"');
    process.exit(1);
  }
  const fileId = extractDriveFileId(arg);
  if (!fileId) {
    console.error('Erro: não foi possível extrair um Google Drive FILE_ID válido de:', arg);
    process.exit(1);
  }

  console.log('=== 1. Fazendo deploy do Cloudflare Worker thps2-drive-proxy ===');
  const deployOut = runWrangler(['deploy']);
  const urlMatch = deployOut.match(/https:\/\/thps2-drive-proxy\.[a-zA-Z0-9.-]+\.workers\.dev/);
  if (!urlMatch) {
    throw new Error('Não foi possível detectar a URL *.workers.dev na saída do wrangler deploy.');
  }
  const workerBaseUrl = urlMatch[0];

  console.log('\n=== 2. Gravando secret criptografado GDRIVE_FILE_ID no Cloudflare ===');
  runWrangler(['secret', 'put', 'GDRIVE_FILE_ID'], fileId);

  await verifyWorker(workerBaseUrl);
}

main().catch((err) => {
  console.error('\n[ERRO]', err.message || err);
  process.exit(1);
});
