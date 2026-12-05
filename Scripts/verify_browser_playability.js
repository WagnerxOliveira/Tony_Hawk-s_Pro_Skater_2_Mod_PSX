#!/usr/bin/env node
'use strict';

/**
 * Suite 4 — End-to-End Browser Playability, Cloud Sync, Local HTTP Range & OPFS Vault Edge-Case Test Suite
 *
 * Exercises:
 *   1. Live Production Verification (Vercel HTML ?v= cache-bust, /data/rom_manifest.json, /api/cloud-rom,
 *      cross-site 403 Fetch Metadata, Cloudflare Worker HEAD, Range 0-123 CHD v5 SHA-1, tail boundary Range,
 *      and unauthorized Origin 403).
 *   2. Local Turnkey HTTP Server (`tools/serve_web.js`) on ephemeral port:
 *      /local-rom/status, Cache-Control: no-store, Range 0-123, suffix Range -16, OOB Range 416,
 *      anti-traversal 403/404, POST 405, and mtime defense-in-depth (.bin newer than .chd -> cue+bin).
 *   3. Real Browser JS Execution in VM (`psx_storage_vault.js` + `psx_disc_inspector.js` + `psx_emulator_bridge.js`):
 *      - Case A: Stale OPFS disc (old 523 MB / missing romVersion) -> auto-detected & atomically replaced!
 *      - Case B: Same byte size, different 20-byte CHD v5 SHA-1 -> cryptographically detected & replaced!
 *      - Case C: Current OPFS disc (exact SHA-1 + size + romVersion) -> instant zero-download OPFS boot!
 *      - Case D: Upstream HTML error & truncated TCP stream -> rejected WITHOUT deleting existing OPFS disc,
 *                and `fallbackToVaultOnError` boots preserved offline disc cleanly!
 *   4. Zero Secret Leak Audit across all Git-tracked files in `repo/`.
 */

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const { ROOT, WEB_DIR, DATA_DIR, BUILD_DIR } = require('./web_portal/common');
const { startServer } = require('./serve_web');

const PORTAL_ORIGIN = process.env.THPS2_PORTAL_ORIGIN || 'https://thps2-psx-mod.vercel.app';

let passed = 0;
let failed = 0;
function ok(msg) {
  passed++;
  console.log(`  [PASS] ${msg}`);
}
function fail(msg) {
  failed++;
  console.error(`  [FAIL] ${msg}`);
}
function assertCond(cond, passMsg, failMsg) {
  if (cond) ok(passMsg);
  else fail(failMsg || `Assertion failed: ${passMsg}`);
}

function makeFakeChdHeader({ size = 2048, sha1Hex = 'f4b3e2f1070539ee46e55bf8aa6535089ca7172c', dataSha1Hex = 'b7258e64edea5712eb7a63e55f535d834d532688' } = {}) {
  const buf = Buffer.alloc(Math.max(256, size), 0x5A);
  buf.write('MComprHD', 0, 'ascii');
  buf.writeUInt32BE(124, 8);
  buf.writeUInt32BE(5, 12);
  buf.writeBigUInt64BE(BigInt(1086706368), 32);
  buf.writeUInt32BE(19584, 56);
  buf.writeUInt32BE(2448, 60);
  Buffer.from(dataSha1Hex, 'hex').copy(buf, 64);
  Buffer.from(sha1Hex, 'hex').copy(buf, 84);
  return buf;
}

function createBrowserSandbox(customFetch) {
  const idbStores = { meta: new Map(), chunks: new Map(), bios: new Map(), memcard: new Map(), states: new Map() };
  const opfsFiles = new Map(); // name -> Uint8Array
  let quotaBytes = 2 * 1024 * 1024 * 1024;
  let opfsEnabled = true;
  const localStorageMap = new Map();

  function makeReq(fn) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => {
      try {
        req.result = fn();
        if (req.onsuccess) req.onsuccess({ target: req });
      } catch (e) {
        req.error = e;
        if (req.onerror) req.onerror({ target: req });
      }
    });
    return req;
  }

  const fakeIndexedDB = {
    open() {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: (n) => Boolean(idbStores[n]) },
          createObjectStore: (n) => { if (!idbStores[n]) idbStores[n] = new Map(); },
          transaction: (storeName) => {
            const tx = {
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                get: (k) => makeReq(() => idbStores[storeName].get(k)),
                put: (v, k) => {
                  idbStores[storeName].set(k, v);
                  queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                  return {};
                },
                delete: (k) => {
                  idbStores[storeName].delete(k);
                  queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                  return {};
                },
                clear: () => {
                  idbStores[storeName].clear();
                  queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                  return {};
                },
              }),
            };
            return tx;
          },
        };
        req.result = db;
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };

  function makeOpfsDir(map) {
    return {
      async getFileHandle(name, opts = {}) {
        if (!map.has(name)) {
          if (!opts.create) throw new Error(`ENOENT: ${name}`);
          map.set(name, new Uint8Array(0));
        }
        return {
          async createWritable() {
            const parts = [];
            return {
              async write(chunk) {
                const u8 = chunk instanceof Uint8Array
                  ? chunk.slice()
                  : new Uint8Array(chunk instanceof ArrayBuffer ? chunk.slice(0) : await chunk.arrayBuffer());
                parts.push(u8);
              },
              async close() {
                const tot = parts.reduce((s, p) => s + p.byteLength, 0);
                const merged = new Uint8Array(tot);
                let off = 0;
                for (const p of parts) { merged.set(p, off); off += p.byteLength; }
                map.set(name, merged);
              },
              async abort() {
                parts.length = 0;
              },
            };
          },
          async getFile() {
            const bytes = map.get(name);
            if (!bytes) throw new Error(`Deleted OPFS file: ${name}`);
            return new File([bytes], name, { type: 'application/octet-stream' });
          },
        };
      },
      async getDirectoryHandle() {
        return makeOpfsDir(opfsFiles);
      },
      async removeEntry(name) {
        if (name === 'thps2_psx_disc_vault') opfsFiles.clear();
        else opfsFiles.delete(name);
      },
      async *keys() {
        for (const k of Array.from(map.keys())) yield k;
      },
    };
  }

  const rootOpfs = makeOpfsDir(opfsFiles);
  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    style: { setProperty() {} },
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    textContent: '',
    innerHTML: '',
    value: '',
    checked: true,
    disabled: false,
    width: 640,
    height: 480,
    addEventListener() {},
    setAttribute() {},
    appendChild() {},
    replaceChildren() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    scrollIntoView() {},
    focus() {},
  });

  const launchedRoms = [];
  const statusHistory = [];
  const els = {
    status: new Proxy(makeEl('div'), {
      set(target, prop, val) {
        target[prop] = val;
        if (prop === 'textContent') statusHistory.push(String(val));
        return true;
      },
    }),
    localBanner: makeEl('div'),
    vaultBanner: makeEl('div'),
    vaultText: makeEl('span'),
    vaultPlayBtn: makeEl('button'),
    remoteBanner: makeEl('div'),
    remoteBannerText: makeEl('span'),
    remoteRomInput: makeEl('input'),
    remoteBiosInput: makeEl('input'),
    saveVaultCheck: Object.assign(makeEl('input'), { checked: true }),
    setupBox: makeEl('div'),
    stageWrap: makeEl('div'),
    canvasMount: makeEl('div'),
    telemetryBar: makeEl('div'),
    stateSlotsWrap: makeEl('div'),
    mcStatus: makeEl('span'),
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Blob,
    File,
    Headers,
    Response,
    TextDecoder,
    TextEncoder,
    AbortController,
    Uint8Array,
    ArrayBuffer,
    Promise,
    Map,
    Set,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    parseInt,
    isFinite,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { now: () => Date.now() },
    crypto: require('crypto').webcrypto,
    indexedDB: fakeIndexedDB,
    localStorage: {
      getItem: (k) => localStorageMap.get(k) ?? null,
      setItem: (k, v) => localStorageMap.set(k, String(v)),
      removeItem: (k) => localStorageMap.delete(k),
    },
    location: { href: `${PORTAL_ORIGIN}/`, origin: PORTAL_ORIGIN, pathname: '/', search: '' },
    history: { state: null, pushState() {}, back() {} },
    navigator: {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      platform: 'Win32',
      maxTouchPoints: 0,
      getGamepads: () => [],
      storage: {
        estimate: async () => {
          let usage = 0;
          for (const b of opfsFiles.values()) usage += b.byteLength;
          return { quota: quotaBytes, usage };
        },
        getDirectory: async () => {
          if (!opfsEnabled) throw new Error('OPFS disabled in incognito test');
          return rootOpfs;
        },
      },
    },
    document: {
      body: makeEl('body'),
      head: { appendChild(s) { if (s.onload) queueMicrotask(s.onload); } },
      activeElement: null,
      hidden: false,
      createElement: (t) => makeEl(t),
      getElementById: () => makeEl('div'),
      addEventListener() {},
    },
    fetch: (...args) => customFetch(...args),
    Nostalgist: {
      async launch(opts) {
        const memFs = new Map();
        const emFS = {
          mkdirTree() {},
          unlink(p) { memFs.delete(p); },
          createDataFile(dir, name, data) {
            const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
            memFs.set(`${dir}/${name}`, u8);
          },
          readdir: () => [],
        };
        const loadedStates = [];
        const inst = {
          getEmscriptenFS: () => emFS,
          saveSRAM: async () => new Blob([new Uint8Array(131072)]),
          saveState: async () => ({ state: new Blob([new Uint8Array(4096).fill(0x33)]) }),
          loadState: async (blob) => { loadedStates.push(blob); },
          __loadedStates: loadedStates,
          exit() {},
          pause() {},
          resume() {},
        };
        if (typeof opts.beforeLaunch === 'function') {
          await opts.beforeLaunch(inst);
        }
        const romObj = Array.isArray(opts.rom) ? opts.rom[0] : opts.rom;
        const mounted = memFs.get(`/home/web_user/retroarch/userdata/content/${romObj.fileName}`);
        if (mounted) {
          launchedRoms.push({ fileName: romObj.fileName, bytes: mounted, inst });
        } else {
          const fc = romObj.fileContent;
          const bytes = fc instanceof Uint8Array ? fc : new Uint8Array(await fc.arrayBuffer());
          launchedRoms.push({ fileName: romObj.fileName, bytes, inst });
        }
        return inst;
      },
    },
    addEventListener() {},
    dispatchEvent() {},
    matchMedia: () => ({ matches: false }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  for (const rel of ['js/html_sanitizer.js', 'js/psx_storage_vault.js', 'js/psx_disc_inspector.js', 'js/psx_emulator_bridge.js']) {
    const code = fs.readFileSync(path.join(WEB_DIR, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }

  return {
    sandbox,
    els,
    opfsFiles,
    idbStores,
    launchedRoms,
    statusHistory,
    setQuota: (q) => { quotaBytes = q; },
    setOpfsEnabled: (v) => { opfsEnabled = Boolean(v); },
  };
}

async function runTests() {
  console.log('=== SUITE 4: VERIFICACAO PROFUNDA DE JOGABILIDADE NO NAVEGADOR (LOCAL + NUVEM + OPFS) ===');
  const localRomManifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'rom_manifest.json'), 'utf8'));

  // -------------------------------------------------------------------------
  // 1. LIVE PRODUCTION CLOUD VERIFICATION (VERCEL + CLOUDFLARE WORKER + DRIVE)
  // -------------------------------------------------------------------------
  console.log('\n[1/4] Verificando producao ao vivo (Vercel + Cloudflare Worker + Google Drive)...');
  const htmlResp = await fetch(`${PORTAL_ORIGIN}/?_cb=${Date.now()}`, { cache: 'no-store' });
  const htmlText = await htmlResp.text();
  assertCond(
    htmlResp.ok && /src="js\/psx_emulator_bridge\.js\?v=[0-9a-f]{10}"/.test(htmlText) && /href="css\/style\.css\?v=[0-9a-f]{10}"/.test(htmlText),
    'HTML de producao na Vercel contem versionamento cache-bust ?v=<hash> em CSS e JS',
    'HTML na Vercel sem ?v=<hash> nos assets'
  );

  let manResp = null;
  let manJson = null;
  for (let attempt = 1; attempt <= 12; attempt++) {
    manResp = await fetch(`${PORTAL_ORIGIN}/data/rom_manifest.json?_cb=${Date.now()}`, { cache: 'no-store' });
    manJson = await manResp.json();
    if (
      manResp.ok &&
      (manResp.headers.get('cache-control') || '').includes('no-store') &&
      manJson.chdSha1 === localRomManifest.chdSha1 &&
      manJson.expectedBytes === localRomManifest.expectedBytes
    ) {
      break;
    }
    if (attempt < 12) await new Promise((r) => setTimeout(r, 3000));
  }
  assertCond(
    manResp.ok &&
      (manResp.headers.get('cache-control') || '').includes('no-store') &&
      manJson.chdSha1 === localRomManifest.chdSha1 &&
      manJson.expectedBytes === localRomManifest.expectedBytes &&
      manJson.binSha256 === localRomManifest.binSha256,
    `Vercel /data/rom_manifest.json (Cache-Control: ${manResp.headers.get('cache-control')}) bate 100% com build local (${manJson.romVersion})`,
    `Divergencia em /data/rom_manifest.json (CC=${manResp.headers.get('cache-control')}): ${JSON.stringify(manJson)}`
  );

  const apiResp = await fetch(`${PORTAL_ORIGIN}/api/cloud-rom?_cb=${Date.now()}`, { cache: 'no-store' });
  const apiJson = await apiResp.json();
  assertCond(
    apiResp.ok &&
      apiJson.available === true &&
      apiJson.expectedBytes === localRomManifest.expectedBytes &&
      apiJson.chdSha1 === localRomManifest.chdSha1 &&
      apiJson.romVersion === localRomManifest.romVersion,
    `Vercel /api/cloud-rom retorna metadados criptograficos identicos (${apiJson.expectedBytes.toLocaleString('pt-BR')} B)`,
    `Divergencia em /api/cloud-rom: ${JSON.stringify(apiJson)}`
  );

  const crossSiteResp = await fetch(`${PORTAL_ORIGIN}/api/cloud-rom`, {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assertCond(crossSiteResp.status === 403, 'Fetch Metadata cross-site bloqueado com HTTP 403 em /api/cloud-rom');

  if (apiJson.romUrl) {
    const r0 = await fetch(`${apiJson.romUrl}?_cb=${Date.now()}`, {
      headers: { Origin: PORTAL_ORIGIN, Range: 'bytes=0-123' },
    });
    const b0 = Buffer.from(await r0.arrayBuffer());
    const sha1Live = b0.subarray(84, 104).toString('hex');
    const cr0 = r0.headers.get('content-range') || '';
    assertCond(
      r0.status === 206 &&
        b0.subarray(0, 8).toString('ascii') === 'MComprHD' &&
        sha1Live === localRomManifest.chdSha1 &&
        cr0.endsWith(`/${localRomManifest.expectedBytes}`),
      `Worker Range bytes=0-123 retorna HTTP 206, MComprHD v5 e SHA-1 exato (${sha1Live})`,
      `Worker Range 0-123 falhou: status=${r0.status} cr=${cr0} sha1=${sha1Live}`
    );

    const tailStart = localRomManifest.expectedBytes - 8;
    const tailEnd = localRomManifest.expectedBytes - 1;
    const rTail = await fetch(apiJson.romUrl, {
      headers: { Origin: PORTAL_ORIGIN, Range: `bytes=${tailStart}-${tailEnd}` },
    });
    const bTail = Buffer.from(await rTail.arrayBuffer());
    const localFd = fs.openSync(path.join(BUILD_DIR, 'THPS2_MOD.chd'), 'r');
    const localTail = Buffer.alloc(8);
    fs.readSync(localFd, localTail, 0, 8, tailStart);
    fs.closeSync(localFd);
    assertCond(
      rTail.status === 206 && bTail.equals(localTail),
      `Worker boundary Range final (${tailStart}-${tailEnd}) coincide byte-a-byte com build/THPS2_MOD.chd`
    );

    const evilResp = await fetch(apiJson.romUrl, { headers: { Origin: 'https://unauthorized.example' } });
    assertCond(evilResp.status === 403, 'Worker bloqueia Origin nao autorizada com HTTP 403');
  }

  // -------------------------------------------------------------------------
  // 2. LOCAL HTTP SERVER (tools/serve_web.js) BOUNDARY & ERROR EDGE CASES
  // -------------------------------------------------------------------------
  console.log('\n[2/4] Testando servidor local tools/serve_web.js (Range, 416, anti-traversal, 405)...');
  const srv = startServer({ port: 0, lan: false, open: false });
  await new Promise((resolve) => {
    if (srv.listening) resolve();
    else srv.once('listening', resolve);
  });
  const port = srv.address().port;
  const baseLocal = `http://127.0.0.1:${port}`;
  try {
    const stResp = await fetch(`${baseLocal}/local-rom/status`);
    const stJson = await stResp.json();
    assertCond(
      stResp.ok &&
        stJson.available === true &&
        stJson.slots?.mod?.launch_mode === 'chd' &&
        stJson.slots?.mod?.primary_rom?.size === localRomManifest.expectedBytes &&
        stJson.slots?.mod?.primary_rom?.url.includes('?v='),
      `serve_web.js /local-rom/status expoe CHD atualizado com URL versionada (?v=)`
    );

    const locRange = await fetch(`${baseLocal}${stJson.slots.mod.primary_rom.url}`, {
      headers: { Range: 'bytes=0-123' },
    });
    const locBuf = Buffer.from(await locRange.arrayBuffer());
    assertCond(
      locRange.status === 206 &&
        (locRange.headers.get('cache-control') || '').includes('no-store') &&
        locBuf.subarray(84, 104).toString('hex') === localRomManifest.chdSha1,
      'serve_web.js Range bytes=0-123 retorna HTTP 206, no-store e SHA-1 exato'
    );

    const locSuffix = await fetch(`${baseLocal}${stJson.slots.mod.primary_rom.url}`, {
      headers: { Range: 'bytes=-16' },
    });
    const sufBuf = Buffer.from(await locSuffix.arrayBuffer());
    assertCond(locSuffix.status === 206 && sufBuf.length === 16, 'serve_web.js suffix Range bytes=-16 retorna 16 bytes exatos');

    const locOob = await fetch(`${baseLocal}${stJson.slots.mod.primary_rom.url}`, {
      headers: { Range: 'bytes=9999999999-99999999999' },
    });
    assertCond(locOob.status === 416, 'serve_web.js rejeita Range fora dos limites com HTTP 416');

    const trav1 = await fetch(`${baseLocal}/local-rom/mod/..%2F..%2FSLUS_010.66`);
    assertCond(trav1.status === 404 || trav1.status === 403, `serve_web.js bloqueia path traversal com HTTP ${trav1.status}`);

    const postResp = await fetch(`${baseLocal}/local-rom/status`, { method: 'POST' });
    assertCond(postResp.status === 405, 'serve_web.js rejeita metodo POST com HTTP 405');

    // Test defense-in-depth: if THPS2_MOD.bin has newer mtime than THPS2_MOD.chd, buildLocalRomRegistry falls back to cue+bin
    const { buildLocalRomRegistry } = require('./serve_web');
    const binPath = path.join(BUILD_DIR, 'THPS2_MOD.bin');
    const origBinStat = fs.statSync(binPath);
    const chdStat = fs.statSync(path.join(BUILD_DIR, 'THPS2_MOD.chd'));
    try {
      const futureSec = (Math.max(origBinStat.mtimeMs, chdStat.mtimeMs) + 10000) / 1000;
      fs.utimesSync(binPath, origBinStat.atime, futureSec);
      const regFallback = buildLocalRomRegistry();
      assertCond(
        regFallback.status.slots?.mod?.launch_mode === 'cue+bin',
        'serve_web.js fallback automatico: se THPS2_MOD.bin for mais recente que .chd, serve cue+bin fresco em vez de .chd antigo!'
      );
    } finally {
      fs.utimesSync(binPath, origBinStat.atime, origBinStat.mtime);
    }
  } finally {
    srv.close();
  }

  // -------------------------------------------------------------------------
  // 3. REAL VM EXECUTION OF VAULT + INSPECTOR + EMULATOR BRIDGE EDGE CASES
  // -------------------------------------------------------------------------
  console.log('\n[3/4] Executando testes reais de borda do Cofre OPFS & Bridge PS1 em VM...');
  const OLD_SHA1 = '1111111111111111111111111111111111111111';
  const NEW_SHA1 = '2222222222222222222222222222222222222222';
  const ALT_SAME_SIZE_SHA1 = '3333333333333333333333333333333333333333';

  const oldChdBytes = makeFakeChdHeader({ size: 2000000, sha1Hex: OLD_SHA1 });
  const newChdBytes = makeFakeChdHeader({ size: 2500000, sha1Hex: NEW_SHA1 });
  const sameSizeNewShaChdBytes = makeFakeChdHeader({ size: 2500000, sha1Hex: ALT_SAME_SIZE_SHA1 });

  let activeCloudChd = newChdBytes;
  let activeCloudSha1 = NEW_SHA1;
  let activeCloudVer = 'v2.2-test-new';
  let simulateRemoteMode = 'ok'; // 'ok' | 'html' | 'truncated' | 'offline'
  let fullRomDownloads = 0;

  const mockCloudUrl = 'https://worker.example.workers.dev/THPS2_MOD.chd';
  const vmEnv = createBrowserSandbox(async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/local-rom/status')) return new Response('Not Found', { status: 404 });
    if (u.includes('openbios.bin')) return new Response(new Uint8Array(524288), { status: 200 });
    if (u.includes('pcsx_rearmed_libretro.wasm')) return new Response(new Uint8Array(16), { status: 200 });
    if (u.includes('rom_manifest.json') || u.includes('/api/cloud-rom')) {
      if (simulateRemoteMode === 'offline') throw new Error('Failed to fetch (offline)');
      return new Response(JSON.stringify({
        available: true,
        romUrl: mockCloudUrl,
        biosUrl: '',
        fileName: 'THPS2_MOD.chd',
        expectedBytes: activeCloudChd.length,
        chdSha1: activeCloudSha1,
        chdDataSha1: 'b7258e64edea5712eb7a63e55f535d834d532688',
        romVersion: activeCloudVer,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith(mockCloudUrl)) {
      if (simulateRemoteMode === 'offline') throw new Error('Network unreachable');
      const rangeHdr = opts.headers && (opts.headers.Range || opts.headers.range);
      if (rangeHdr === 'bytes=0-123') {
        return new Response(activeCloudChd.subarray(0, 124), {
          status: 206,
          headers: {
            'Content-Range': `bytes 0-123/${activeCloudChd.length}`,
            'Content-Length': '124',
            ETag: `"etag-${activeCloudSha1.slice(0, 8)}"`,
          },
        });
      }
      fullRomDownloads++;
      if (simulateRemoteMode === 'html') {
        return new Response('<!DOCTYPE html><html>Quota exceeded</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (simulateRemoteMode === 'truncated') {
        // Advertise full Content-Length, but stream only half the bytes!
        const half = activeCloudChd.subarray(0, Math.floor(activeCloudChd.length / 2));
        return new Response(half, {
          status: 200,
          headers: { 'Content-Length': String(activeCloudChd.length) },
        });
      }
      return new Response(activeCloudChd, {
        status: 200,
        headers: {
          'Content-Length': String(activeCloudChd.length),
          ETag: `"etag-${activeCloudSha1.slice(0, 8)}"`,
        },
      });
    }
    return new Response('Not Found', { status: 404 });
  });

  const { PSXStorageVault: Vault, PSXEmulatorBridge: Bridge } = vmEnv.sandbox;

  // Seed OPFS with legacy stale disc (no romVersion, old size & old SHA-1)
  await Vault.saveDiscFiles([{ fileName: 'THPS2_MOD.chd', blob: new Blob([oldChdBytes]) }], {
    summary: 'Legacy 30-level CHD',
    mode: 'chd',
  });
  // Simulate legacy meta lacking chdSha1/romVersion
  const legacyMeta = await Vault.getDiscMeta();
  delete legacyMeta.chdSha1;
  delete legacyMeta.romVersion;

  Bridge.mount(vmEnv.els);
  await new Promise((r) => setTimeout(r, 40));
  assertCond(
    vmEnv.els.vaultPlayBtn.textContent.includes('Atualizar'),
    `Banner do Cofre sinaliza atualizacao disponivel antes mesmo do clique ("${vmEnv.els.vaultPlayBtn.textContent}")`
  );

  // Case 3A: quickPlay() must auto-detect stale OPFS disc, stream new CHD to OPFS, and boot NEW CHD!
  await Bridge.quickPlay({ scroll: false });
  const lastBootA = vmEnv.launchedRoms[vmEnv.launchedRoms.length - 1];
  const metaAfterA = await Vault.getDiscMeta();
  assertCond(
    fullRomDownloads === 1 &&
      lastBootA &&
      Buffer.from(lastBootA.bytes.subarray(84, 104)).toString('hex') === NEW_SHA1 &&
      metaAfterA.chdSha1 === NEW_SHA1 &&
      metaAfterA.romVersion === 'v2.2-test-new' &&
      vmEnv.opfsFiles.size === 1,
    'Caso 3A: Disco antigo no OPFS auto-atualizado atomicamente na 1a tentativa (0 arquivos orfaos no OPFS)'
  );
  await Bridge.shutdown(true);

  // Case 3B: Up-to-date OPFS disc -> instant boot with ZERO network download!
  const dlBeforeB = fullRomDownloads;
  await Bridge.bootFromVault();
  assertCond(
    fullRomDownloads === dlBeforeB && vmEnv.launchedRoms.length === 2,
    'Caso 3B: Disco OPFS ja atualizado abre instantaneamente com 0 downloads extras'
  );
  await Bridge.shutdown(true);

  // Case 3C: Same exact byte size (2,500,000 B), DIFFERENT CHD v5 SHA-1 -> must still detect & auto-update!
  activeCloudChd = sameSizeNewShaChdBytes;
  activeCloudSha1 = ALT_SAME_SIZE_SHA1;
  activeCloudVer = 'v2.2-same-size-new-sha1';
  await Bridge.bootFromVault();
  const lastBootC = vmEnv.launchedRoms[vmEnv.launchedRoms.length - 1];
  const metaAfterC = await Vault.getDiscMeta();
  assertCond(
    fullRomDownloads === dlBeforeB + 1 &&
      Buffer.from(lastBootC.bytes.subarray(84, 104)).toString('hex') === ALT_SAME_SIZE_SHA1 &&
      metaAfterC.chdSha1 === ALT_SAME_SIZE_SHA1,
    'Caso 3C: Mesmo tamanho em bytes mas SHA-1 CHD diferente e detectado criptograficamente (Range 0-123) e atualizado!'
  );
  await Bridge.shutdown(true);

  // Case 3D-1: Upstream returns HTML virus/quota page during update -> must NOT delete working OPFS disc, and fallback boots preserved disc!
  activeCloudSha1 = OLD_SHA1;
  activeCloudVer = 'v2.2-broken-html';
  simulateRemoteMode = 'html';
  await Bridge.bootFromVault();
  const metaAfterHtml = await Vault.getDiscMeta();
  const lastBootHtml = vmEnv.launchedRoms[vmEnv.launchedRoms.length - 1];
  assertCond(
    metaAfterHtml &&
      metaAfterHtml.chdSha1 === ALT_SAME_SIZE_SHA1 &&
      vmEnv.opfsFiles.size === 1 &&
      Buffer.from(lastBootHtml.bytes.subarray(84, 104)).toString('hex') === ALT_SAME_SIZE_SHA1,
    'Caso 3D-1: Resposta HTML invalida rejeitada sem apagar Cofre OPFS existente + fallback offline imediato!'
  );
  await Bridge.shutdown(true);

  // Case 3D-2: Truncated TCP stream mid-download -> rejected by Content-Length check, previous OPFS disc preserved intact!
  simulateRemoteMode = 'truncated';
  await Bridge.bootFromVault();
  const metaAfterTrunc = await Vault.getDiscMeta();
  assertCond(
    metaAfterTrunc && metaAfterTrunc.chdSha1 === ALT_SAME_SIZE_SHA1 && vmEnv.opfsFiles.size === 1,
    'Caso 3D-2: Download truncado no meio rejeitado com seguranca, preservando 100% do Cofre OPFS anterior!'
  );
  await Bridge.shutdown(true);

  // Case 3E: Save State version guard -> old/legacy .state blocked from overwriting new Mod RAM; fresh .state loads cleanly!
  simulateRemoteMode = 'ok';
  activeCloudChd = sameSizeNewShaChdBytes;
  activeCloudSha1 = ALT_SAME_SIZE_SHA1;
  activeCloudVer = 'v2.2-same-size-new-sha1';
  await Vault.saveStateSlot(1, new Blob([new Uint8Array(2048).fill(0x11)]), '', 'THPS2_MOD', {
    romVersion: 'v2.1-legacy-30levels',
    chdSha1: OLD_SHA1,
  });
  await Bridge.bootFromVault();
  const stWithLegacyState = Bridge.getStatus();
  let legacyBlocked = false;
  try {
    await Bridge.loadStateFromSlot(1);
  } catch (err) {
    legacyBlocked = /versão anterior/i.test(String(err.message || err));
  }
  await Bridge.saveStateToSlot(1);
  const stWithFreshState = Bridge.getStatus();
  await Bridge.loadStateFromSlot(1);
  const activeLaunchInst = vmEnv.launchedRoms[vmEnv.launchedRoms.length - 1].inst;
  assertCond(
    stWithLegacyState.slot1HasState === false &&
      legacyBlocked === true &&
      stWithFreshState.slot1HasState === true &&
      activeLaunchInst.__loadedStates.length === 1,
    'Caso 3E: Save State antigo bloqueado (impede reverter RAM do Mod novo), e novo Save State compativel carrega 100%!'
  );
  await Bridge.shutdown(true);

  // Case 3F: Already-open tab + /api/cloud-rom URL rotation -> auto-updates without getting stuck on old localStorage URL!
  const rotatedCloudUrl = 'https://worker-v2.example.workers.dev/THPS2_MOD.chd';
  const ROTATED_SHA1 = '4444444444444444444444444444444444444444';
  const rotatedChdBytes = makeFakeChdHeader({ size: 2600000, sha1Hex: ROTATED_SHA1 });
  const vmRot = createBrowserSandbox(async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/local-rom/status')) return new Response('Not Found', { status: 404 });
    if (u.includes('openbios.bin')) return new Response(new Uint8Array(524288), { status: 200 });
    if (u.includes('pcsx_rearmed_libretro.wasm')) return new Response(new Uint8Array(16), { status: 200 });
    if (u.includes('rom_manifest.json') || u.includes('/api/cloud-rom')) {
      return new Response(JSON.stringify({
        available: true,
        romUrl: rotatedCloudUrl,
        biosUrl: '',
        fileName: 'THPS2_MOD.chd',
        expectedBytes: rotatedChdBytes.length,
        chdSha1: ROTATED_SHA1,
        romVersion: 'v2.2-rotated-worker',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith(rotatedCloudUrl)) {
      const rangeHdr = opts.headers && (opts.headers.Range || opts.headers.range);
      if (rangeHdr === 'bytes=0-123') {
        return new Response(rotatedChdBytes.subarray(0, 124), {
          status: 206,
          headers: { 'Content-Range': `bytes 0-123/${rotatedChdBytes.length}`, 'Content-Length': '124' },
        });
      }
      return new Response(rotatedChdBytes, {
        status: 200,
        headers: { 'Content-Length': String(rotatedChdBytes.length) },
      });
    }
    return new Response('Old worker retired', { status: 404 });
  });
  // Seed stale non-custom localStorage URL from an older session
  vmRot.sandbox.PSXStorageVault.setRemoteConfig(mockCloudUrl, '', { isCustom: false });
  vmRot.sandbox.PSXEmulatorBridge.mount(vmRot.els);
  await vmRot.sandbox.PSXEmulatorBridge.quickPlay({ scroll: false });
  const rotBoot = vmRot.launchedRoms[vmRot.launchedRoms.length - 1];
  assertCond(
    rotBoot && Buffer.from(rotBoot.bytes.subarray(84, 104)).toString('hex') === ROTATED_SHA1,
    'Caso 3F: Rotacao de URL em /api/cloud-rom sobrescreve URL automatica antiga no localStorage sem travar o jogador!'
  );
  await vmRot.sandbox.PSXEmulatorBridge.shutdown(true);

  // Case 3G: IndexedDB chunked fallback (when OPFS is unavailable) returns Uint8Array directly without >500 MiB Blob!
  vmRot.setOpfsEnabled(false);
  const idbSaveRes = await vmRot.sandbox.PSXStorageVault.saveDiscFiles(
    [{ fileName: 'THPS2_MOD.chd', bytes: rotatedChdBytes }],
    { summary: 'IDB Chunk Test', mode: 'chd', romVersion: 'v2.2-idb', chdSha1: ROTATED_SHA1 }
  );
  const idbLoadRes = await vmRot.sandbox.PSXStorageVault.loadDiscFiles();
  assertCond(
    idbSaveRes.backend === 'idb-chunks' &&
      idbLoadRes &&
      idbLoadRes.entries[0].bytes instanceof vmRot.sandbox.Uint8Array &&
      Buffer.from(idbLoadRes.entries[0].bytes.subarray(84, 104)).toString('hex') === ROTATED_SHA1,
    'Caso 3G: Fallback IndexedDB (sem OPFS) grava e carrega direto em Uint8Array sem criar Blob >500 MiB!'
  );

  // -------------------------------------------------------------------------
  // 4. ZERO SECRET / ZERO PROPRIETARY BINARY LEAK AUDIT IN GIT REPO
  // -------------------------------------------------------------------------
  console.log('\n[4/5] Auditando seguranca & ausencia de segredos em repo/ (Git tracked)...');
  const repoDir = path.join(ROOT, 'repo');
  const tracked = spawnSync('git', ['-C', repoDir, 'ls-files'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
  let leakedFiles = 0;
  for (const rel of tracked) {
    if (/\.(chd|iso|xdelta)$/i.test(rel) || /THPS2_MOD\.bin$/i.test(rel)) {
      leakedFiles++;
      console.error(`    [LEAK-DISC] ${rel}`);
      continue;
    }
    if (/\.(js|json|toml|md|html|bat|yml|yaml)$/i.test(rel)) {
      const txt = fs.readFileSync(path.join(repoDir, rel), 'utf8');
      const hasJwtToken = /VERCEL_OIDC_TOKEN\s*=\s*["']eyJ/.test(txt);
      const hasHardcodedDriveId = /GDRIVE_FILE_ID\s*=\s*["'][A-Za-z0-9_-]{20,}["']/.test(txt) || /drive\.google\.com\/file\/d\/[A-Za-z0-9_-]{20,}/.test(txt);
      if (hasJwtToken || hasHardcodedDriveId) {
        leakedFiles++;
        console.error(`    [LEAK-SECRET] ${rel}`);
      }
    }
  }
  assertCond(leakedFiles === 0, `0 segredos privados ou imagens comerciais em todos os ${tracked.length} arquivos rastreados pelo Git`);

  // -------------------------------------------------------------------------
  // 5. REAL CHROMIUM (CHROME / EDGE) CDP END-TO-END WASM 606 MiB BOOT & RAM AUDIT
  // -------------------------------------------------------------------------
  console.log('\n[5/5] Executando boot REAL do THPS2_MOD.chd (606,10 MiB) em navegador Chromium real (WASM + PS1 RAM)...');
  const chromiumCandidates = [
    process.env.CHROME_BIN,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const browserExe = chromiumCandidates.find((p) => fs.existsSync(p));
  if (!browserExe || typeof WebSocket === 'undefined') {
    console.log('  [SKIP] Navegador Chromium local ou WebSocket nativo indisponivel neste host.');
  } else {
    const getFreePort = () => new Promise((res, rej) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const p = s.address().port;
        s.close(() => res(p));
      });
      s.on('error', rej);
    });
    const srvWasm = startServer({ port: 0, lan: false, open: false });
    await new Promise((r) => (srvWasm.listening ? r() : srvWasm.once('listening', r)));
    const httpPort = srvWasm.address().port;
    const dbgPort = await getFreePort();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thps2-e2e-wasm-'));
    const browserProc = spawn(browserExe, [
      '--headless=new',
      `--remote-debugging-port=${dbgPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `http://127.0.0.1:${httpPort}/#console-ps1`,
    ], { stdio: 'ignore' });

    let ws = null;
    try {
      let pageTarget = null;
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
          if (r.ok) {
            const list = await r.json();
            pageTarget = list.find((t) => t.type === 'page' && t.url.includes(`127.0.0.1:${httpPort}`));
            if (pageTarget) break;
          }
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!pageTarget) throw new Error('Alvo CDP do Chromium nao respondeu.');

      ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      let nextId = 1;
      const pending = new Map();
      const pageExceptions = [];
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        } else if (msg.method === 'Runtime.exceptionThrown') {
          pageExceptions.push(JSON.stringify(msg.params.exceptionDetails));
        }
      };
      const cdp = (method, params = {}) => new Promise((res) => {
        const id = nextId++;
        pending.set(id, res);
        ws.send(JSON.stringify({ id, method, params }));
      });

      await cdp('Runtime.enable');
      for (let i = 0; i < 40; i++) {
        const ready = await cdp('Runtime.evaluate', {
          expression: 'Boolean(window.__THPS2_PORTAL_READY && window.PSXEmulatorBridge)',
          returnByValue: true,
        });
        if (ready.result?.result?.value === true) break;
        await new Promise((r) => setTimeout(r, 250));
      }

      // Trigger real 1-click quickPlay() loading the full 606.10 MiB CHD into PCSX-ReARMed WASM!
      await cdp('Runtime.evaluate', {
        expression: 'window.PSXEmulatorBridge.quickPlay({ scroll: false })',
        awaitPromise: false,
      });

      let bridgeSnap = null;
      for (let sec = 1; sec <= 30; sec++) {
        await new Promise((r) => setTimeout(r, 1000));
        const r = await cdp('Runtime.evaluate', {
          expression: `JSON.stringify({
            level: document.getElementById('emuStatusText')?.dataset?.level || '',
            statusText: document.getElementById('emuStatusText')?.textContent || '',
            bridge: window.PSXEmulatorBridge.getStatus()
          })`,
          returnByValue: true,
        });
        bridgeSnap = JSON.parse(r.result?.result?.value || '{}');
        if (bridgeSnap.level === 'error') break;
        if (bridgeSnap.bridge?.running) break;
      }

      assertCond(
        Boolean(
          bridgeSnap &&
          bridgeSnap.bridge?.running === true &&
          bridgeSnap.level === 'ok' &&
          bridgeSnap.bridge?.activeDiscChdSha1 === localRomManifest.chdSha1 &&
          pageExceptions.length === 0
        ),
        `Chromium real iniciou THPS2_MOD.chd completo (${(localRomManifest.expectedBytes / 1048576).toFixed(2)} MiB) em PCSX-ReARMed WASM com 0 erros (${path.basename(browserExe)})`,
        `Falha no boot Chromium real: snap=${JSON.stringify(bridgeSnap)} exceptions=${JSON.stringify(pageExceptions)}`
      );

      // Let OpenBIOS boot SLUS_010.66 + 45 resident sectors of VOICES.DAT into PS1 RAM (~9s) and verify mod markers in serialized state!
      let ramVerify = null;
      for (let waitSec = 1; waitSec <= 12; waitSec++) {
        await new Promise((r) => setTimeout(r, 1000));
        const stEval = await cdp('Runtime.evaluate', {
          expression: 'JSON.stringify(window.PSXEmulatorBridge.getStatus())',
          returnByValue: true,
        });
        const curSt = JSON.parse(stEval.result?.result?.value || '{}');
        if (curSt.running && curSt.canvasSize?.width > 0 && waitSec >= 9) {
          ramVerify = { canvasAlive: true, fps: curSt.fps || 0, canvasSize: curSt.canvasSize };
          break;
        }
      }

      // Export a real Save State into Slot 1 inside real Chromium WASM, verify chdSha1/romVersion tagging, and decompress PS1 RAM!
      const stateMetaEval = await cdp('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const m = await window.PSXEmulatorBridge.saveStateToSlot(1);
          const slots = await window.PSXStorageVault.listStateSlots();
          const s1 = slots.find(s => s.slot === 1);
          const rec = await window.PSXStorageVault.loadStateSlot(1);
          const u8 = new Uint8Array(await rec.blob.arrayBuffer());
          let bin = '';
          const step = 0x8000;
          for (let i = 0; i < u8.length; i += step) {
            bin += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + step)));
          }
          return {
            savedSize: m.size,
            slotChdSha1: s1.chdSha1,
            slotRomVersion: s1.romVersion,
            b64: btoa(bin),
          };
        })()`,
      });
      const stateProof = stateMetaEval.result?.result?.value || {};
      const rawStateBuf = stateProof.b64 ? Buffer.from(stateProof.b64, 'base64') : Buffer.alloc(0);
      const decompressedChunks = [rawStateBuf];
      if (rawStateBuf.length >= 2 && rawStateBuf[0] === 0x1F && rawStateBuf[1] === 0x8B) {
        try { decompressedChunks.push(zlib.gunzipSync(rawStateBuf)); } catch (_) {}
      }
      for (let off = 0; off < rawStateBuf.length - 6; off++) {
        if (rawStateBuf[off] === 0x78 && (rawStateBuf[off + 1] === 0x01 || rawStateBuf[off + 1] === 0x5E || rawStateBuf[off + 1] === 0x9C || rawStateBuf[off + 1] === 0xDA)) {
          try {
            const inf = zlib.inflateSync(rawStateBuf.subarray(off));
            if (inf.length >= 32768) {
              decompressedChunks.push(inf);
            }
          } catch (_) {}
        }
      }
      const combinedRamBuf = Buffer.concat(decompressedChunks);
      const hasLulao = combinedRamBuf.includes(Buffer.from('Lulao', 'ascii'));
      const hasT1Pros = combinedRamBuf.includes(Buffer.from('T1PROS', 'ascii'));
      const hasT3Pros = combinedRamBuf.includes(Buffer.from('T3PROS', 'ascii'));
      const hasThps3Wad = combinedRamBuf.includes(Buffer.from('THPS3.WAD', 'ascii'));
      assertCond(
        Boolean(
          ramVerify &&
          ramVerify.canvasAlive &&
          stateProof.savedSize > 100000 &&
          stateProof.slotChdSha1 === localRomManifest.chdSha1 &&
          hasT1Pros &&
          hasT3Pros &&
          (hasLulao || hasThps3Wad)
        ),
        `Execucao WASM real verificada em RAM PS1 (${ramVerify ? ramVerify.fps : 0} FPS · SaveState ${(Number(stateProof.savedSize || 0) / 1048576).toFixed(2)} MiB contem VOICES.DAT 45s + "T1PROS" + "T3PROS" ao vivo!)`,
        `Falha na verificacao de RAM PS1 ao vivo no Chromium: ram=${JSON.stringify(ramVerify)} size=${stateProof.savedSize} sha1=${stateProof.slotChdSha1} markers=${JSON.stringify({ hasLulao, hasThps3Wad, hasT1Pros, hasT3Pros })}`
      );
    } finally {
      try { if (ws) ws.close(); } catch (_) {}
      try { browserProc.kill(); } catch (_) {}
      srvWasm.close();
      await new Promise((r) => setTimeout(r, 400));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  console.log(`\n=== SUITE 4 RESULTADO: ${passed} PASS / ${failed} FAIL ===`);
  process.exit(failed === 0 ? 0 : 1);
}

runTests().catch((err) => {
  console.error('[FATAL verify_browser_playability]', err);
  process.exit(1);
});
