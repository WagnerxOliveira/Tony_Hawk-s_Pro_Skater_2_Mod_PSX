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

  async function saveDiscFiles(entries, meta = {}, onProgress = null) {
    const list = (entries || []).filter((e) => e && e.fileName && e.blob);
    if (!list.length) throw new Error("Nenhum arquivo de disco para salvar no cofre.");

    const totalBytes = list.reduce((s, e) => s + Number(e.blob.size || 0), 0);
    const est = await getStorageEstimate();
    if (est.quota > 0 && est.available < totalBytes + 16 * 1024 * 1024) {
      throw new Error(`Espaço insuficiente no navegador: necessário ${(totalBytes / 1048576).toFixed(1)} MiB, disponível ${(est.available / 1048576).toFixed(1)} MiB.`);
    }

    await clearDisc();
    const useOpfs = await hasOpfsWritable();
    const t0 = performance.now();
    let writtenTotal = 0;

    if (useOpfs) {
      const dir = await getOpfsVaultDir();
      const savedList = [];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        const safeKey = `disc_${i}_${entry.fileName.replace(/[^a-zA-Z0-9._\- ()]/g, "_")}`;
        const fh = await dir.getFileHandle(safeKey, { create: true });
        const writable = await fh.createWritable();
        let offset = 0;
        while (offset < entry.blob.size) {
          const end = Math.min(entry.blob.size, offset + CHUNK_SIZE);
          const sliceBuf = await entry.blob.slice(offset, end).arrayBuffer();
          await writable.write(sliceBuf);
          writtenTotal += sliceBuf.byteLength;
          offset = end;
          if (onProgress) {
            const secs = Math.max(0.05, (performance.now() - t0) / 1000);
            onProgress(Math.min(100, (writtenTotal / totalBytes) * 100), writtenTotal / 1048576 / secs, "OPFS");
          }
        }
        await writable.close();
        savedList.push({ fileName: entry.fileName, opfsName: safeKey, size: entry.blob.size });
      }
      await idbPut("meta", "disc", {
        backend: "opfs", savedAt: Date.now(), totalBytes, files: savedList,
        summary: meta.summary || list[0].fileName, mode: meta.mode || "disc",
        sourceUrl: meta.sourceUrl || "", romVersion: meta.romVersion || "",
      });
      return { backend: "opfs", totalBytes };
    }

    const savedList = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      let offset = 0;
      let chunkIdx = 0;
      while (offset < entry.blob.size) {
        const end = Math.min(entry.blob.size, offset + CHUNK_SIZE);
        const ab = await entry.blob.slice(offset, end).arrayBuffer();
        await idbPut("chunks", `f${i}_c${chunkIdx}`, ab);
        writtenTotal += ab.byteLength;
        offset = end;
        chunkIdx++;
        if (onProgress) {
          const secs = Math.max(0.05, (performance.now() - t0) / 1000);
          onProgress(Math.min(100, (writtenTotal / totalBytes) * 100), writtenTotal / 1048576 / secs, "IndexedDB");
        }
      }
      savedList.push({ fileName: entry.fileName, fileIdx: i, chunkCount: chunkIdx, size: entry.blob.size });
    }
    await idbPut("meta", "disc", {
      backend: "idb-chunks", savedAt: Date.now(), totalBytes, files: savedList,
      summary: meta.summary || list[0].fileName, mode: meta.mode || "disc",
      sourceUrl: meta.sourceUrl || "", romVersion: meta.romVersion || "",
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
        const parts = [];
        for (let c = 0; c < item.chunkCount; c++) {
          const ab = await idbGet("chunks", `f${item.fileIdx}_c${c}`);
          if (!ab) throw new Error("Bloco ausente no cofre IndexedDB.");
          parts.push(ab);
        }
        out.push({ fileName: item.fileName, blob: new Blob(parts, { type: "application/octet-stream" }) });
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

  async function saveStateSlot(slotNum, stateBlob, thumbnailDataUrl = "", gameName = "THPS2 Mod") {
    const ab = stateBlob instanceof Blob ? await stateBlob.arrayBuffer() : stateBlob;
    const record = { slot: slotNum, gameName, size: ab.byteLength, bytes: ab, thumbnail: thumbnailDataUrl, savedAt: Date.now() };
    await idbPut("states", `slot_${slotNum}`, record);
    return { slot: slotNum, size: ab.byteLength, savedAt: record.savedAt, thumbnail: thumbnailDataUrl };
  }

  async function loadStateSlot(slotNum) {
    const rec = await idbGet("states", `slot_${slotNum}`);
    if (!rec || !rec.bytes) return null;
    return { ...rec, blob: new Blob([rec.bytes], { type: "application/octet-stream" }) };
  }

  async function listStateSlots() {
    const out = [];
    for (let s = 1; s <= 4; s++) {
      const rec = await idbGet("states", `slot_${s}`);
      out.push(rec
        ? { slot: s, exists: true, size: rec.size, savedAt: rec.savedAt, thumbnail: rec.thumbnail || "", gameName: rec.gameName || "" }
        : { slot: s, exists: false, size: 0, savedAt: 0, thumbnail: "", gameName: "" });
    }
    return out;
  }

  const REMOTE_CFG_KEY = "thps2_psx_remote_cfg_v1";

  function getRemoteConfig() {
    try {
      const raw = root.localStorage ? root.localStorage.getItem(REMOTE_CFG_KEY) : null;
      if (!raw) return { romUrl: "", biosUrl: "" };
      const parsed = JSON.parse(raw);
      return { romUrl: String(parsed.romUrl || ""), biosUrl: String(parsed.biosUrl || "") };
    } catch (_) {
      return { romUrl: "", biosUrl: "" };
    }
  }

  function setRemoteConfig(romUrl, biosUrl = "") {
    try {
      if (!root.localStorage) return;
      const cleanRom = String(romUrl || "").trim();
      const cleanBios = String(biosUrl || "").trim();
      if (!cleanRom && !cleanBios) root.localStorage.removeItem(REMOTE_CFG_KEY);
      else root.localStorage.setItem(REMOTE_CFG_KEY, JSON.stringify({ romUrl: cleanRom, biosUrl: cleanBios }));
    } catch (_) {}
  }

  /**
   * Streams a large HTTP Response (e.g., 494.75 MiB THPS2_MOD.chd from Cloudflare Worker)
   * directly into OPFS disk storage chunk-by-chunk with ZERO double-buffering in JS RAM,
   * validating binary magic ("MComprHD" for .chd / rejecting HTML) on the very first bytes.
   */
  async function streamResponseToOpfsDisc(resp, fileName, meta = {}, onProgress = null) {
    const useOpfs = await hasOpfsWritable();
    if (!useOpfs || !resp.body || typeof resp.body.getReader !== "function") return null;

    const total = Number(resp.headers.get("Content-Length") || 0);
    const est = await getStorageEstimate();
    if (total > 0 && est.quota > 0 && est.available < total + 24 * 1024 * 1024) {
      throw new Error(`Espaço insuficiente no Cofre OPFS: necessário ${(total / 1048576).toFixed(1)} MiB, disponível ${(est.available / 1048576).toFixed(1)} MiB.`);
    }

    await clearDisc();
    const dir = await getOpfsVaultDir();
    const safeKey = `disc_0_${String(fileName || "THPS2_MOD.chd").replace(/[^a-zA-Z0-9._\- ()]/g, "_")}`;
    const fh = await dir.getFileHandle(safeKey, { create: true });
    const writable = await fh.createWritable();

    const reader = resp.body.getReader();
    const t0 = performance.now();
    let received = 0;
    let lastPaint = 0;
    let headerChecked = false;
    const headBuf = new Uint8Array(64);
    let headLen = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;

        if (!headerChecked) {
          const take = Math.min(headBuf.length - headLen, value.byteLength);
          headBuf.set(value.subarray(0, take), headLen);
          headLen += take;
          if (headLen >= 16) {
            headerChecked = true;
            const headAscii = new TextDecoder("ascii").decode(headBuf.subarray(0, headLen)).trimStart().toLowerCase();
            if (headAscii.startsWith("<!doctype") || headAscii.startsWith("<html") || headAscii.startsWith("{")) {
              throw new Error("A URL remota retornou HTML/JSON em vez do binário .chd (verifique o compartilhamento do Google Drive e o secret GDRIVE_FILE_ID no Worker).");
            }
            if (/\.chd$/i.test(fileName)) {
              const magic = new TextDecoder("ascii").decode(headBuf.subarray(0, 8));
              if (magic !== "MComprHD") {
                throw new Error(`Cabeçalho CHD inválido ("${magic}" != "MComprHD"). Verifique o arquivo no Google Drive.`);
              }
            }
          }
        }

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
      await writable.close();
    } catch (err) {
      try { await reader.cancel(); } catch (_) {}
      try { await writable.abort(); } catch (_) {}
      await clearDisc().catch(() => {});
      throw err;
    }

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
    });
    return { fileName, blob: fileObj, totalBytes: fileObj.size, backend: "opfs-stream" };
  }

  root.PSXStorageVault = {
    MEMCARD_SIZE, getStorageEstimate, hasOpfsWritable,
    saveDiscFiles, saveDiscFileHandles, streamResponseToOpfsDisc, getDiscMeta, loadDiscFiles, clearDisc,
    getRemoteConfig, setRemoteConfig,
    saveBios, loadBios, clearBios,
    saveMemcard, loadMemcard, clearMemcard,
    saveStateSlot, loadStateSlot, listStateSlots,
  };
})(typeof window !== "undefined" ? window : globalThis);
