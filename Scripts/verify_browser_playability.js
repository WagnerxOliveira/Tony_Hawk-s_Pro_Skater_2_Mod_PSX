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
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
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
        getDirectory: async () => rootOpfs,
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
        const romObj = Array.isArray(opts.rom) ? opts.rom[0] : opts.rom;
        const ab = await romObj.fileContent.arrayBuffer();
        launchedRoms.push({ fileName: romObj.fileName, bytes: new Uint8Array(ab) });
        return {
          getEmscriptenFS: () => null,
          saveSRAM: async () => new Blob([new Uint8Array(131072)]),
          exit() {},
          pause() {},
          resume() {},
        };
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

  // -------------------------------------------------------------------------
  // 4. ZERO SECRET / ZERO PROPRIETARY BINARY LEAK AUDIT IN GIT REPO
  // -------------------------------------------------------------------------
  console.log('\n[4/4] Auditando seguranca & ausencia de segredos em repo/ (Git tracked)...');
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

  console.log(`\n=== SUITE 4 RESULTADO: ${passed} PASS / ${failed} FAIL ===`);
  process.exit(failed === 0 ? 0 : 1);
}

runTests().catch((err) => {
  console.error('[FATAL verify_browser_playability]', err);
  process.exit(1);
});
