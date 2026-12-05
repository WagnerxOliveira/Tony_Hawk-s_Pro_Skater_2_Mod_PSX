/*
 * PlayStation 1 Browser Storage Vault (OPFS + File System Access API + Chunked IndexedDB)
 * Dedicated namespace for Tony Hawk's Pro Skater 2 (SLUS-01066) Mod v2.0 & Original Redump.
 */
(function (root) {
  "use strict";

  const DB_NAME = "thps2_psx_vault_v1";
  const DB_VERSION = 1;
  const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB chunks
  const OPFS_DIR = "thps2_psx_disc_vault";
  const MEMCARD_SIZE = 131072; // 128 KiB standard PS1 Memory Card (preserves Sector 60 'THRN'!)

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!root.indexedDB) {
        reject(new Error("IndexedDB indisponível neste navegador."));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
        if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks");
        if (!db.objectStoreNames.contains("bios")) db.createObjectStore("bios");
        if (!db.objectStoreNames.contains("memcard")) db.createObjectStore("memcard");
        if (!db.objectStoreNames.contains("states")) db.createObjectStore("states");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Erro ao abrir cofre IndexedDB."));
    });
    return dbPromise;
  }

  async function idbGet(store, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(store, key, val) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete(store, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbClear(store) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getStorageEstimate() {
    if (navigator.storage && typeof navigator.storage.estimate === "function") {
      try {
        const est = await navigator.storage.estimate();
        const quota = Number(est.quota || 0);
        const usage = Number(est.usage || 0);
        return { quota, usage, available: Math.max(0, quota - usage) };
      } catch (_) {}
    }
    return { quota: 0, usage: 0, available: Infinity };
  }

  async function hasOpfsWritable() {
    try {
      if (!navigator.storage || typeof navigator.storage.getDirectory !== "function") return false;
      const rootDir = await navigator.storage.getDirectory();
      const probe = await rootDir.getFileHandle(".probe_rw_thps2", { create: true });
      const supported = typeof probe.createWritable === "function";
      await rootDir.removeEntry(".probe_rw_thps2").catch(() => {});
      return supported;
    } catch (_) {
      return false;
    }
  }

  async function getOpfsVaultDir() {
    const rootDir = await navigator.storage.getDirectory();
    return rootDir.getDirectoryHandle(OPFS_DIR, { create: true });
  }

  async function clearOpfsVaultDir() {
    try {
      if (!navigator.storage || typeof navigator.storage.getDirectory !== "function") return;
      const rootDir = await navigator.storage.getDirectory();
      await rootDir.removeEntry(OPFS_DIR, { recursive: true }).catch(() => {});
    } catch (_) {}
  }

  function parseChdHeaderBytes(u8) {
    if (!u8 || u8.byteLength < 104) return null;
    let magic = "";
    for (let i = 0; i < 8; i++) magic += String.fromCharCode(u8[i]);
    if (magic !== "MComprHD") return null;
    const version = ((u8[12] << 24) | (u8[13] << 16) | (u8[14] << 8) | u8[15]) >>> 0;
    if (version < 5) return { magic, version, chdDataSha1: "", chdSha1: "" };
    const hexSlice = (s, e) => Array.from(u8.subarray(s, e)).map((b) => b.toString(16).padStart(2, "0")).join("");
    return {
      magic,
      version,
      chdDataSha1: hexSlice(64, 84),
      chdSha1: hexSlice(84, 104),
    };
  }

  function entryByteLength(entry) {
    if (!entry) return 0;
    if (entry.bytes instanceof Uint8Array) return entry.bytes.byteLength;
    if (entry.blob && typeof entry.blob.size === "number") return entry.blob.size;
    return Number(entry.size || 0);
  }

  async function sliceEntryArrayBuffer(entry, offset, end) {
    if (entry.bytes instanceof Uint8Array) {
      const sub = entry.bytes.subarray(offset, end);
      return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
    }
    return entry.blob.slice(offset, end).arrayBuffer();
  }

  async function extractEntryChdHashes(entry) {
    try {
      const len = entryByteLength(entry);
      const fileName = entry && entry.fileName ? String(entry.fileName) : "";
      if (len < 124 || (fileName && !/\.chd$/i.test(fileName))) return { chdSha1: "", chdDataSha1: "" };
      const u8 = entry.bytes instanceof Uint8Array
        ? entry.bytes.subarray(0, 124)
        : new Uint8Array(await entry.blob.slice(0, 124).arrayBuffer());
      const parsed = parseChdHeaderBytes(u8);
      return parsed ? { chdSha1: parsed.chdSha1 || "", chdDataSha1: parsed.chdDataSha1 || "" } : { chdSha1: "", chdDataSha1: "" };
    } catch (_) {
      return { chdSha1: "", chdDataSha1: "" };
    }
  }

  async function saveDiscFiles(entries, meta = {}, onProgress = null) {
    const list = (entries || []).filter((e) => e && e.fileName && (e.blob || e.bytes instanceof Uint8Array));
    if (!list.length) throw new Error("Nenhum arquivo de disco para salvar no cofre.");

    const totalBytes = list.reduce((s, e) => s + entryByteLength(e), 0);
    const est = await getStorageEstimate();
    if (est.quota > 0 && est.available < totalBytes + 16 * 1024 * 1024) {
      throw new Error(`Espaço insuficiente no navegador: necessário ${(totalBytes / 1048576).toFixed(1)} MiB, disponível ${(est.available / 1048576).toFixed(1)} MiB.`);
    }

    const chdHashes = await extractEntryChdHashes(list[0]);
    await clearDisc();
    const useOpfs = await hasOpfsWritable();
    const t0 = performance.now();
    let writtenTotal = 0;

    if (useOpfs) {
      const dir = await getOpfsVaultDir();
      const savedList = [];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        const entryLen = entryByteLength(entry);
        const safeKey = `disc_${i}_${entry.fileName.replace(/[^a-zA-Z0-9._\- ()]/g, "_")}`;
        const fh = await dir.getFileHandle(safeKey, { create: true });
        const writable = await fh.createWritable();
        let offset = 0;
        while (offset < entryLen) {
          const end = Math.min(entryLen, offset + CHUNK_SIZE);
          const sliceBuf = await sliceEntryArrayBuffer(entry, offset, end);
          await writable.write(sliceBuf);
          writtenTotal += sliceBuf.byteLength;
          offset = end;
          if (onProgress) {
            const secs = Math.max(0.05, (performance.now() - t0) / 1000);
            onProgress(Math.min(100, (writtenTotal / totalBytes) * 100), writtenTotal / 1048576 / secs, "OPFS");
          }
        }
        await writable.close();
        savedList.push({ fileName: entry.fileName, opfsName: safeKey, size: entryLen });
      }
      await idbPut("meta", "disc", {
        backend: "opfs", savedAt: Date.now(), totalBytes, files: savedList,
        summary: meta.summary || list[0].fileName, mode: meta.mode || "disc",
        sourceUrl: meta.sourceUrl || "", romVersion: meta.romVersion || "",
        remoteEtag: meta.remoteEtag || "",
        chdSha1: meta.chdSha1 || chdHashes.chdSha1 || "",
        chdDataSha1: meta.chdDataSha1 || chdHashes.chdDataSha1 || "",
      });
      return { backend: "opfs", totalBytes };
    }

    const savedList = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const entryLen = entryByteLength(entry);
      let offset = 0;
      let chunkIdx = 0;
      while (offset < entryLen) {
        const end = Math.min(entryLen, offset + CHUNK_SIZE);
        const ab = await sliceEntryArrayBuffer(entry, offset, end);
        await idbPut("chunks", `f${i}_c${chunkIdx}`, ab);
        writtenTotal += ab.byteLength;
        offset = end;
        chunkIdx++;
        if (onProgress) {
          const secs = Math.max(0.05, (performance.now() - t0) / 1000);
          onProgress(Math.min(100, (writtenTotal / totalBytes) * 100), writtenTotal / 1048576 / secs, "IndexedDB");
        }
      }
      savedList.push({ fileName: entry.fileName, fileIdx: i, chunkCount: chunkIdx, size: entryLen });
    }
    await idbPut("meta", "disc", {
      backend: "idb-chunks", savedAt: Date.now(), totalBytes, files: savedList,
      summary: meta.summary || list[0].fileName, mode: meta.mode || "disc",
      sourceUrl: meta.sourceUrl || "", romVersion: meta.romVersion || "",
      remoteEtag: meta.remoteEtag || "",
      chdSha1: meta.chdSha1 || chdHashes.chdSha1 || "",
      chdDataSha1: meta.chdDataSha1 || chdHashes.chdDataSha1 || "",
    });
    return { backend: "idb-chunks", totalBytes };
  }

  async function saveDiscFileHandles(handles, meta = {}) {
    if (!handles || !handles.length) return null;
    await clearDisc();
    const filesMeta = [];
    let totalBytes = 0;
    for (const h of handles) {
      const f = await h.getFile();
      totalBytes += f.size;
      filesMeta.push({ fileName: f.name, size: f.size, handle: h });
    }
    await idbPut("meta", "disc", {
      backend: "fs-handle", savedAt: Date.now(), totalBytes, files: filesMeta,
      summary: meta.summary || filesMeta[0].fileName, mode: meta.mode || "fs-handle",
    });
    return { backend: "fs-handle", totalBytes };
  }

  async function getDiscMeta() {
    try { return await idbGet("meta", "disc"); } catch (_) { return null; }
  }

  async function readCachedChdHeader() {
    try {
      const info = await getDiscMeta();
      if (!info || !info.files?.length) return null;
      if (info.chdSha1 && info.chdDataSha1) {
        return { chdSha1: info.chdSha1, chdDataSha1: info.chdDataSha1, size: Number(info.totalBytes || 0) };
      }
      if (info.backend === "opfs") {
        const dir = await getOpfsVaultDir();
        const fh = await dir.getFileHandle(info.files[0].opfsName);
        const f = await fh.getFile();
        if (f.size < 124) return null;
        const parsed = parseChdHeaderBytes(new Uint8Array(await f.slice(0, 124).arrayBuffer()));
        return parsed ? { ...parsed, size: f.size } : null;
      }
      if (info.backend === "idb-chunks") {
        const ab = await idbGet("chunks", "f0_c0");
        if (!ab || ab.byteLength < 124) return null;
        const parsed = parseChdHeaderBytes(new Uint8Array(ab, 0, 124));
        return parsed ? { ...parsed, size: Number(info.totalBytes || 0) } : null;
      }
    } catch (_) {}
    return null;
  }

  async function loadDiscFiles() {
    const info = await getDiscMeta();
    if (!info || !info.files || !info.files.length) return null;

    if (info.backend === "fs-handle") {
      const out = [];
      for (const item of info.files) {
        const h = item.handle;
        if (!h || typeof h.getFile !== "function") return null;
        let perm = await h.queryPermission({ mode: "read" });
        if (perm !== "granted") perm = await h.requestPermission({ mode: "read" });
        if (perm !== "granted") throw new Error("Permissão de leitura negada para o arquivo salvo.");
        const f = await h.getFile();
        out.push({ fileName: f.name, blob: f });
      }
      return { info, entries: out };
    }
    if (info.backend === "opfs") {
      const dir = await getOpfsVaultDir();
      const out = [];
      for (const item of info.files) {
        const fh = await dir.getFileHandle(item.opfsName);
        out.push({ fileName: item.fileName, blob: await fh.getFile() });
      }
      return { info, entries: out };
    }
    if (info.backend === "idb-chunks") {
      const out = [];
      for (const item of info.files) {
        let totalLen = Number(item.size || 0);
        const rawChunks = [];
        if (!totalLen) {
          for (let c = 0; c < item.chunkCount; c++) {
            const ab = await idbGet("chunks", `f${item.fileIdx}_c${c}`);
            if (!ab) throw new Error("Bloco ausente no cofre IndexedDB.");
            const u8 = ab instanceof Uint8Array ? ab : new Uint8Array(ab);
            rawChunks.push(u8);
            totalLen += u8.byteLength;
          }
        }
        // Assemble directly into a single Uint8Array (never create an in-memory Blob > 500 MiB, which hits Chromium NotReadableError!)
        const merged = new Uint8Array(totalLen);
        let offset = 0;
        if (rawChunks.length) {
          for (const u8 of rawChunks) { merged.set(u8, offset); offset += u8.byteLength; }
        } else {
          for (let c = 0; c < item.chunkCount; c++) {
            const ab = await idbGet("chunks", `f${item.fileIdx}_c${c}`);
            if (!ab) throw new Error("Bloco ausente no cofre IndexedDB.");
            const u8 = ab instanceof Uint8Array ? ab : new Uint8Array(ab);
            merged.set(u8, offset);
            offset += u8.byteLength;
          }
        }
        out.push({ fileName: item.fileName, bytes: merged, size: merged.byteLength });
      }
      return { info, entries: out };
    }
    return null;
  }

  async function clearDisc() {
    await clearOpfsVaultDir();
    await idbClear("chunks").catch(() => {});
    await idbDelete("meta", "disc").catch(() => {});
  }

  async function saveBios(file, meta = {}) {
    const ab = await file.arrayBuffer();
    await idbPut("bios", "user_bios", {
      fileName: file.name, size: ab.byteLength, kind: meta.kind || "retail",
      label: meta.label || file.name, sha256: meta.sha256 || null, bytes: ab, savedAt: Date.now(),
    });
  }

  async function loadBios() {
    const rec = await idbGet("bios", "user_bios");
    if (!rec || !rec.bytes) return null;
    return { ...rec, blob: new Blob([rec.bytes], { type: "application/octet-stream" }) };
  }

  async function clearBios() { await idbDelete("bios", "user_bios").catch(() => {}); }

  function normalizeMemcardBytes(arrayBuffer) {
    const raw = new Uint8Array(arrayBuffer);
    if (raw.byteLength === MEMCARD_SIZE) return raw;
    if (raw.byteLength > MEMCARD_SIZE) return raw.slice(0, MEMCARD_SIZE);
    const padded = new Uint8Array(MEMCARD_SIZE);
    padded.set(raw, 0);
    return padded;
  }

  async function saveMemcard(blobOrBuffer, gameName = "SLUS-01066") {
    const ab = blobOrBuffer instanceof Blob ? await blobOrBuffer.arrayBuffer() : blobOrBuffer;
    const norm = normalizeMemcardBytes(ab);
    await idbPut("memcard", "slot1", {
      gameName, size: norm.byteLength,
      bytes: norm.buffer.slice(norm.byteOffset, norm.byteOffset + norm.byteLength),
      updatedAt: Date.now(),
    });
    return norm.byteLength;
  }

  async function loadMemcard() {
    const rec = await idbGet("memcard", "slot1");
    if (!rec || !rec.bytes) return null;
    const norm = normalizeMemcardBytes(rec.bytes);
    return {
      gameName: rec.gameName || "SLUS-01066",
      size: norm.byteLength,
      updatedAt: rec.updatedAt || 0,
      blob: new Blob([norm], { type: "application/octet-stream" }),
      bytes: norm,
    };
  }

  async function clearMemcard() { await idbDelete("memcard", "slot1").catch(() => {}); }

  async function saveStateSlot(slotNum, stateBlob, thumbnailDataUrl = "", gameName = "THPS2 Mod", versionMeta = {}) {
    const ab = stateBlob instanceof Blob ? await stateBlob.arrayBuffer() : stateBlob;
    const romVersion = String(versionMeta?.romVersion || "");
    const chdSha1 = String(versionMeta?.chdSha1 || "").toLowerCase();
    const record = {
      slot: slotNum,
      gameName,
      size: ab.byteLength,
      bytes: ab,
      thumbnail: thumbnailDataUrl,
      savedAt: Date.now(),
      romVersion,
      chdSha1,
    };
    await idbPut("states", `slot_${slotNum}`, record);
    return { slot: slotNum, size: ab.byteLength, savedAt: record.savedAt, thumbnail: thumbnailDataUrl, romVersion, chdSha1 };
  }

  async function loadStateSlot(slotNum) {
    const rec = await idbGet("states", `slot_${slotNum}`);
    if (!rec || !rec.bytes) return null;
    return {
      ...rec,
      romVersion: String(rec.romVersion || ""),
      chdSha1: String(rec.chdSha1 || "").toLowerCase(),
      blob: new Blob([rec.bytes], { type: "application/octet-stream" }),
    };
  }

  async function listStateSlots() {
    const out = [];
    for (let s = 1; s <= 4; s++) {
      const rec = await idbGet("states", `slot_${s}`);
      out.push(rec
        ? {
            slot: s,
            exists: true,
            size: rec.size,
            savedAt: rec.savedAt,
            thumbnail: rec.thumbnail || "",
            gameName: rec.gameName || "",
            romVersion: String(rec.romVersion || ""),
            chdSha1: String(rec.chdSha1 || "").toLowerCase(),
          }
        : { slot: s, exists: false, size: 0, savedAt: 0, thumbnail: "", gameName: "", romVersion: "", chdSha1: "" });
    }
    return out;
  }

  const REMOTE_CFG_KEY = "thps2_psx_remote_cfg_v1";

  function getRemoteConfig() {
    try {
      const raw = root.localStorage ? root.localStorage.getItem(REMOTE_CFG_KEY) : null;
      if (!raw) return { romUrl: "", biosUrl: "", isCustom: false };
      const parsed = JSON.parse(raw);
      return {
        romUrl: String(parsed.romUrl || ""),
        biosUrl: String(parsed.biosUrl || ""),
        isCustom: Boolean(parsed.isCustom),
      };
    } catch (_) {
      return { romUrl: "", biosUrl: "", isCustom: false };
    }
  }

  function setRemoteConfig(romUrl, biosUrl = "", opts = {}) {
    try {
      if (!root.localStorage) return;
      const cleanRom = String(romUrl || "").trim();
      const cleanBios = String(biosUrl || "").trim();
      if (!cleanRom && !cleanBios) {
        root.localStorage.removeItem(REMOTE_CFG_KEY);
      } else {
        root.localStorage.setItem(
          REMOTE_CFG_KEY,
          JSON.stringify({ romUrl: cleanRom, biosUrl: cleanBios, isCustom: Boolean(opts && opts.isCustom) })
        );
      }
    } catch (_) {}
  }

  /**
   * Streams a large HTTP Response (e.g., THPS2_MOD.chd from Cloudflare Worker)
   * directly into OPFS disk storage chunk-by-chunk with ZERO double-buffering in JS RAM,
   * validating binary magic ("MComprHD" + 124-byte SHA-1 header) and full byte count
   * BEFORE replacing any previously cached OPFS disc (atomic staging when space allows).
   */
  async function streamResponseToOpfsDisc(resp, fileName, meta = {}, onProgress = null) {
    const useOpfs = await hasOpfsWritable();
    if (!useOpfs || !resp.body || typeof resp.body.getReader !== "function") return null;

    const total = Number(resp.headers.get("Content-Length") || 0);
    const est = await getStorageEstimate();
    const prevMeta = await getDiscMeta();
    const prevBytes = Number(prevMeta?.totalBytes || 0);

    // Check if we can stage atomically alongside existing OPFS disc, or need to reclaim space after header validation
    const canStageAlongside = (est.quota === 0) || (total === 0) || (est.available >= total + 32 * 1024 * 1024);
    if (!canStageAlongside && total > 0 && est.quota > 0 && (est.available + prevBytes) < total + 24 * 1024 * 1024) {
      throw new Error(`Espaço insuficiente no Cofre OPFS: necessário ${(total / 1048576).toFixed(1)} MiB, disponível ${((est.available + prevBytes) / 1048576).toFixed(1)} MiB.`);
    }

    const reader = resp.body.getReader();
    const t0 = performance.now();
    let received = 0;
    let lastPaint = 0;
    let headerChecked = false;
    const headBuf = new Uint8Array(124);
    let headLen = 0;
    let parsedHdr = null;

    // 1. Read & verify binary header FIRST before touching any existing cached OPFS disc!
    const initialChunks = [];
    try {
      while (!headerChecked) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        initialChunks.push(value);
        const take = Math.min(headBuf.length - headLen, value.byteLength);
        if (take > 0) {
          headBuf.set(value.subarray(0, take), headLen);
          headLen += take;
        }
        if (headLen >= (/\.chd$/i.test(fileName) ? 104 : 16)) {
          headerChecked = true;
        }
      }

      const headAscii = new TextDecoder("ascii").decode(headBuf.subarray(0, Math.min(32, headLen))).trimStart().toLowerCase();
      if (!headLen || headAscii.startsWith("<!doctype") || headAscii.startsWith("<html") || headAscii.startsWith("{")) {
        throw new Error("A URL remota retornou HTML/JSON ou resposta vazia em vez do binário .chd (verifique o compartilhamento do Google Drive e o Worker).");
      }
      if (/\.chd$/i.test(fileName)) {
        parsedHdr = parseChdHeaderBytes(headBuf.subarray(0, headLen));
        if (!parsedHdr) {
          const magic = new TextDecoder("ascii").decode(headBuf.subarray(0, Math.min(8, headLen)));
          throw new Error(`Cabeçalho CHD inválido ("${magic}" != "MComprHD"). Verifique o arquivo no Google Drive.`);
        }
      }
    } catch (err) {
      try { await reader.cancel(); } catch (_) {}
      throw err;
    }

    // 2. If tight storage prevented staging alongside old disc, reclaim space now (after header was proven valid!)
    if (!canStageAlongside) {
      await clearDisc();
    }

    const dir = await getOpfsVaultDir();
    const safeBase = String(fileName || "THPS2_MOD.chd").replace(/[^a-zA-Z0-9._\- ()]/g, "_");
    const safeKey = `disc_${Date.now()}_${safeBase}`;
    const fh = await dir.getFileHandle(safeKey, { create: true });
    const writable = await fh.createWritable();

    try {
      for (const initChunk of initialChunks) {
        await writable.write(initChunk);
        received += initChunk.byteLength;
      }
      initialChunks.length = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;

        await writable.write(value);
        received += value.byteLength;
        const now = performance.now();
        if (onProgress && (now - lastPaint >= 120 || (total > 0 && received >= total))) {
          lastPaint = now;
          const pct = total > 0 ? Math.min(100, (received / total) * 100) : 50;
          const mbps = (received / 1048576) / Math.max(0.05, (now - t0) / 1000);
          onProgress(pct, received, total, mbps);
        }
      }
      if (total > 0 && received !== total) {
        throw new Error(`Download incompleto (${(received / 1048576).toFixed(1)} MiB de ${(total / 1048576).toFixed(1)} MiB).`);
      }
      await writable.close();
    } catch (err) {
      try { await reader.cancel(); } catch (_) {}
      try { await writable.abort(); } catch (_) {}
      try { await dir.removeEntry(safeKey); } catch (_) {}
      throw err;
    }

    // 3. Atomic swap: remove any older OPFS files and legacy IndexedDB chunks now that the new file is 100% verified on disk!
    try {
      if (typeof dir.keys === "function") {
        for await (const entryName of dir.keys()) {
          if (entryName !== safeKey) {
            await dir.removeEntry(entryName, { recursive: true }).catch(() => {});
          }
        }
      } else if (prevMeta && Array.isArray(prevMeta.files)) {
        for (const f of prevMeta.files) {
          if (f.opfsName && f.opfsName !== safeKey) {
            await dir.removeEntry(f.opfsName).catch(() => {});
          }
        }
      }
    } catch (_) {}
    await idbClear("chunks").catch(() => {});

    const fileObj = await fh.getFile();
    await idbPut("meta", "disc", {
      backend: "opfs",
      savedAt: Date.now(),
      totalBytes: fileObj.size,
      files: [{ fileName, opfsName: safeKey, size: fileObj.size }],
      summary: meta.summary || `${fileName} (${(fileObj.size / 1048576).toFixed(2)} MiB · Cofre OPFS)`,
      mode: meta.mode || "chd",
      sourceUrl: meta.sourceUrl || "",
      romVersion: meta.romVersion || "",
      remoteEtag: meta.remoteEtag || "",
      chdSha1: (parsedHdr && parsedHdr.chdSha1) || meta.chdSha1 || "",
      chdDataSha1: (parsedHdr && parsedHdr.chdDataSha1) || meta.chdDataSha1 || "",
    });
    return {
      fileName,
      blob: fileObj,
      totalBytes: fileObj.size,
      chdSha1: (parsedHdr && parsedHdr.chdSha1) || "",
      backend: "opfs-stream",
    };
  }

  root.PSXStorageVault = {
    MEMCARD_SIZE, getStorageEstimate, hasOpfsWritable,
    parseChdHeaderBytes, readCachedChdHeader,
    saveDiscFiles, saveDiscFileHandles, streamResponseToOpfsDisc, getDiscMeta, loadDiscFiles, clearDisc,
    getRemoteConfig, setRemoteConfig,
    saveBios, loadBios, clearBios,
    saveMemcard, loadMemcard, clearMemcard,
    saveStateSlot, loadStateSlot, listStateSlots,
  };
})(typeof window !== "undefined" ? window : globalThis);
