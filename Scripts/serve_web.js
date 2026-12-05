#!/usr/bin/env node
'use strict';

/**
 * Turnkey Local & Wi-Fi LAN HTTP Server for the THPS2 PSX Mod (SLUS-01066) Web Portal
 *
 * Features (Node.js stdlib only — zero external dependencies):
 *  - Serves web/ on http://127.0.0.1:8765 (or 0.0.0.0 + LAN IP with --lan)
 *  - Full HTTP 206 Partial Content Range support for BOTH GET and HEAD (.chd, .bin, .mp4, .wav)
 *  - Read-only /local-rom/status and /local-rom/<slot>/<file> with strict whitelist & anti-traversal:
 *      * slot "mod"  -> build/THPS2_MOD.chd (preferred) or build/THPS2_MOD.cue + THPS2_MOD.bin
 *      * slot "orig" -> bin_cue_originais_do_jogo/Tony Hawk's Pro Skater 2.cue + .bin
 *  - Detects offline PS1 WASM runtime + MIT OpenBIOS + optional local retail BIOS
 */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const BUILD_DIR = path.join(ROOT, 'build');
const ORIG_ISO_DIR = path.join(ROOT, 'bin_cue_originais_do_jogo');
const RUNTIME_DIR = path.join(WEB_DIR, 'assets', 'psx_runtime');
const OPENBIOS_PATH = path.join(WEB_DIR, 'assets', 'bios', 'openbios.bin');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.cue': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.chd': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.pbp': 'application/octet-stream',
  '.iso': 'application/octet-stream',
  '.mcr': 'application/octet-stream',
  '.state': 'application/octet-stream',
};

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

function isRuntimeOfflineReady() {
  const req = ['nostalgist.umd.js', 'pcsx_rearmed_libretro.js', 'pcsx_rearmed_libretro.wasm'];
  return req.every(f => {
    const p = path.join(RUNTIME_DIR, f);
    return fs.existsSync(p) && fs.statSync(p).size > 1024;
  });
}

function readRomManifestSafe() {
  try {
    const p = path.join(WEB_DIR, 'data', 'rom_manifest.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {}
  return null;
}

function buildLocalRomRegistry() {
  const slots = {};
  const whitelist = new Map(); // "/local-rom/<slot>/<file>" -> absolutePath
  const romManifest = readRomManifestSafe();

  const registerFile = (slot, filePath) => {
    if (!fs.existsSync(filePath)) return null;
    const st = fs.statSync(filePath);
    if (!st.isFile()) return null;
    const name = path.basename(filePath);
    const cleanPath = `/local-rom/${slot}/${encodeURIComponent(name)}`;
    const url = `${cleanPath}?v=${Math.trunc(st.mtimeMs)}-${st.size}`;
    whitelist.set(cleanPath, filePath);
    return { name, size: st.size, mtimeMs: st.mtimeMs, ext: path.extname(name).toLowerCase(), url };
  };

  // Slot 1: THPS2 Mod (priority: fresh .chd -> fresh .cue+.bin if .bin is newer than .chd)
  const modChd = registerFile('mod', path.join(BUILD_DIR, 'THPS2_MOD.chd'));
  const modCue = registerFile('mod', path.join(BUILD_DIR, 'THPS2_MOD.cue'));
  const modBin = registerFile('mod', path.join(BUILD_DIR, 'THPS2_MOD.bin'));
  const binNewerThanChd = Boolean(modChd && modBin && modCue && (modBin.mtimeMs > modChd.mtimeMs + 1500));
  const defaultModLabel = romManifest?.label || 'THPS2 Mod (SLUS-01066 · 21 Skatistas · 39 Fases · 3 Campanhas THPS1/2/3 + Crash 3 · 67 Músicas)';
  if (modChd && !binNewerThanChd) {
    slots.mod = {
      id: 'mod',
      label: defaultModLabel,
      launch_mode: 'chd',
      romVersion: romManifest?.romVersion || `local-chd-${Math.trunc(modChd.mtimeMs)}`,
      chdSha1: romManifest?.chdSha1 || '',
      primary_rom: modChd,
      paired_files: [modChd],
      alt_cue_bin: modCue && modBin ? [modCue, modBin] : null,
    };
  } else if (modCue && modBin) {
    slots.mod = {
      id: 'mod',
      label: `${defaultModLabel} [BIN+CUE Direto]`,
      launch_mode: 'cue+bin',
      romVersion: `local-bin-${Math.trunc(modBin.mtimeMs)}`,
      primary_rom: modBin,
      paired_files: [modCue, modBin],
    };
  }

  // Slot 2: Original THPS2 NTSC-U Redump
  const origCue = registerFile('orig', path.join(ORIG_ISO_DIR, "Tony Hawk's Pro Skater 2.cue"));
  const origBin = registerFile('orig', path.join(ORIG_ISO_DIR, "Tony Hawk's Pro Skater 2.bin"));
  if (origCue && origBin) {
    slots.orig = {
      id: 'orig',
      label: "Tony Hawk's Pro Skater 2 Original (USA Redump · 2000)",
      launch_mode: 'cue+bin',
      primary_rom: origBin,
      paired_files: [origCue, origBin],
    };
  }

  // Optional local retail PS1 BIOS (512 KiB) in build/ or root (never exposed unless valid 524288 B)
  let localBios = null;
  const biosCandidates = ['scph5501.bin', 'SCPH5501.BIN', 'scph1001.bin', 'psxonpsp660.bin'];
  for (const dir of [BUILD_DIR, ROOT]) {
    for (const bn of biosCandidates) {
      const p = path.join(dir, bn);
      if (fs.existsSync(p) && fs.statSync(p).size === 524288) {
        const reg = registerFile('bios', p);
        if (reg) {
          localBios = { ...reg, kind: 'retail' };
          break;
        }
      }
    }
    if (localBios) break;
  }

  const primarySlot = slots.mod || slots.orig || null;
  const status = {
    available: Boolean(primarySlot),
    runtime_offline_ready: isRuntimeOfflineReady(),
    openbios_bundled: fs.existsSync(OPENBIOS_PATH) && fs.statSync(OPENBIOS_PATH).size === 524288,
    bios: localBios,
    romManifest,
    primary_slot: primarySlot ? primarySlot.id : null,
    primary_rom: primarySlot ? primarySlot.primary_rom : null,
    launch_mode: primarySlot ? primarySlot.launch_mode : 'none',
    paired_files: primarySlot ? primarySlot.paired_files : [],
    slots,
  };

  return { status, whitelist };
}

// Production-parity OWASP security headers & strict CSP (zero unsafe-inline / unsafe-eval in script-src)
// Note: upgrade-insecure-requests and HSTS are applied on HTTPS production (repo/vercel.json), omitted on HTTP localhost.
const LOCAL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://img.shields.io https://drive.google.com https://*.googleusercontent.com",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': LOCAL_CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function streamFileWithRange(req, res, filePath, contentType) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (_) {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  const total = stat.size;
  const isHead = req.method === 'HEAD';
  const baseHeaders = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };

  const rangeHdr = req.headers.range;
  if (rangeHdr) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHdr.trim());
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    let start = m[1] === '' ? 0 : parseInt(m[1], 10);
    let end = m[2] === '' ? (total - 1) : parseInt(m[2], 10);
    if (m[1] === '' && m[2] !== '') {
      // Suffix range bytes=-N
      const suffix = parseInt(m[2], 10);
      start = Math.max(0, total - suffix);
      end = total - 1;
    }
    if (isNaN(start) || isNaN(end) || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    end = Math.min(end, total - 1);
    const chunkLen = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(chunkLen),
    });
    if (isHead) { res.end(); return; }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => { try { res.end(); } catch (_) {} });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(total),
  });
  if (isHead) { res.end(); return; }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => { try { res.end(); } catch (_) {} });
  stream.pipe(res);
}

function startServer(opts = {}) {
  const port = opts.port !== undefined ? opts.port : 8765;
  const host = opts.lan ? '0.0.0.0' : '127.0.0.1';

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = urlObj.pathname;

    // 0. Dynamic Environment Mode (local full media vs static cloud)
    if (pathname === '/data/env_mode.json') {
      const { status } = buildLocalRomRegistry();
      const hasMediaLocal = fs.existsSync(path.join(WEB_DIR, 'media_local'));
      const body = JSON.stringify({
        mode: 'local',
        hasMediaLocal,
        hasLocalDiscs: Boolean(status.available),
      }, null, 2);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    // 0B. Cloud ROM config endpoint stub on local server (keeps local mode zero-404)
    if (pathname === '/api/cloud-rom') {
      const body = JSON.stringify({ available: false, romUrl: '', biosUrl: '', fileName: 'THPS2_MOD.chd' });
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    // 1. Local ROM API (strict whitelist)
    if (pathname === '/local-rom/status') {
      const { status } = buildLocalRomRegistry();
      const body = JSON.stringify(status, null, 2);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': String(Buffer.byteLength(body)),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (pathname.startsWith('/local-rom/')) {
      const { whitelist } = buildLocalRomRegistry();
      const targetPath = whitelist.get(pathname);
      if (!targetPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Local ROM not in whitelist');
        return;
      }
      const ext = path.extname(targetPath).toLowerCase();
      streamFileWithRange(req, res, targetPath, MIME_TYPES[ext] || 'application/octet-stream');
      return;
    }

    // 2. Static files strictly inside web/
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch (_) {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const resolved = path.resolve(WEB_DIR, rel);
    if (!resolved.startsWith(WEB_DIR + path.sep) && resolved !== WEB_DIR) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Forbidden');
      return;
    }

    let finalPath = resolved;
    if (fs.existsSync(finalPath) && fs.statSync(finalPath).isDirectory()) {
      finalPath = path.join(finalPath, 'index.html');
    }
    const ext = path.extname(finalPath).toLowerCase();
    streamFileWithRange(req, res, finalPath, MIME_TYPES[ext] || 'application/octet-stream');
  });

  server.listen(port, host, () => {
    const localUrl = `http://127.0.0.1:${port}/`;
    console.log('\n=====================================================================');
    console.log('  THPS2 PSX Mod (SLUS-01066) — Portal Enciclopedico & Console WASM');
    console.log('=====================================================================');
    console.log(`  Local   : ${localUrl}`);
    if (opts.lan) {
      const lanIp = getLanIp();
      if (lanIp) console.log(`  Wi-Fi   : http://${lanIp}:${port}/  (Celular / Tablet na mesma rede)`);
    }
    const { status } = buildLocalRomRegistry();
    console.log(`  Runtime : ${status.runtime_offline_ready ? 'PCSX-ReARMed WASM Offline OK' : 'CDN Fallback'}`);
    console.log(`  OpenBIOS: ${status.openbios_bundled ? 'MIT 512 KiB OK' : 'Ausente'}`);
    console.log(`  Discos  : ${Object.keys(status.slots).map(k => `${k}=${status.slots[k].primary_rom.name}`).join(' | ') || 'Nenhum local'}`);
    console.log('  Pressione Ctrl+C para encerrar.\n');

    if (opts.open) {
      try {
        spawn('cmd', ['/c', 'start', '', localUrl], { detached: true, stdio: 'ignore' }).unref();
      } catch (_) {}
    }
  });

  return server;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const portArg = args.find(a => a.startsWith('--port='));
  const port = portArg ? parseInt(portArg.slice(7), 10) : 8765;
  const lan = args.includes('--lan');
  const open = args.includes('--open');
  startServer({ port, lan, open });
}

module.exports = { startServer, buildLocalRomRegistry };
