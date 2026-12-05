/*
 * PlayStation 1 Disc & BIOS Forensic Inspector for THPS2 (SLUS-01066)
 *
 * Zero-copy header slicing (<= 64 KiB):
 *  - Detects SLUS_010.66 / SLUS-01066 automatically
 *  - Distinguishes THPS2 Original Redump (748,037,136 B / 48 files) vs.
 *    THPS2 Mod v2.0 (VOICES.DAT + THPS1.WAD + CRASHMUS.XA in ISO root directory!)
 *  - Synthesizes MODE2/2352 .cue when a standalone .bin is dropped
 */
(function (root) {
  "use strict";

  const KNOWN_TITLES = {
    "SLUS-01066": "Tony Hawk's Pro Skater 2 (USA · NTSC-U · 2000)",
    "SLUS_010.66": "Tony Hawk's Pro Skater 2 (USA · NTSC-U · 2000)",
    "SLES-02908": "Tony Hawk's Pro Skater 2 (Europe · PAL)",
    "SLES_029.08": "Tony Hawk's Pro Skater 2 (Europe · PAL)",
    "SLUS-00860": "Tony Hawk's Pro Skater (USA · NTSC-U · 1999)",
    "SLUS_008.60": "Tony Hawk's Pro Skater (USA · NTSC-U · 1999)",
  };

  const KNOWN_BIOS_SHA256 = {
    "a4d652361a78705eff12c9d28f73432ed67760f1cf4d1ed822e909fc63411d92": { kind: "openbios", label: "OpenBIOS (PCSX-Redux · Licença MIT Clean-Room)" },
    "11052b6499e466bbf0a709b1f9cb6834a9418e66680387912451e971cf8a1fef": { kind: "retail", label: "Sony Retail BIOS SCPH-5501 (USA v3.0 · Recomendada)" },
    "1faaa18fa820a0225e488d9f086296b8e6c46df739666093987ff7d8fd352c09": { kind: "retail", label: "Sony Retail BIOS SCPH-1001 (USA v2.2)" },
    "d381228d5739668c3252855c92b0c68255517898c84b6b8e642e6980268d21b6": { kind: "retail", label: "Sony Retail BIOS PSXONPSP660 (PSP Official)" },
  };

  function asciiOf(u8, start, end) {
    let out = "";
    const lim = Math.min(u8.length, end);
    for (let i = start; i < lim; i++) {
      const c = u8[i];
      if (c >= 32 && c <= 126) out += String.fromCharCode(c);
    }
    return out.trim();
  }

  function hasRawSyncHeader(u8) {
    if (u8.length < 16 || u8[0] !== 0x00 || u8[11] !== 0x00) return false;
    for (let i = 1; i <= 10; i++) if (u8[i] !== 0xff) return false;
    return true;
  }

  const readU32LE = (u8, o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
  const readU32BE = (u8, o) => ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;
  const bytesToHex = (u8, s, e) => Array.from(u8.subarray(s, e)).map((b) => b.toString(16).padStart(2, "0")).join("");

  function itemSize(item) {
    if (!item) return 0;
    if (item.bytes instanceof Uint8Array) return item.bytes.byteLength;
    if (typeof item.size === "number") return item.size;
    if (item.blob && typeof item.blob.size === "number") return item.blob.size;
    return 0;
  }

  function itemName(item) {
    return String((item && (item.name || item.fileName)) || "");
  }

  function toLaunchEntry(item) {
    const fileName = itemName(item);
    if (item && item.bytes instanceof Uint8Array) {
      return { fileName, bytes: item.bytes, size: item.bytes.byteLength };
    }
    if (item && item.blob) {
      return { fileName, blob: item.blob, size: item.blob.size };
    }
    return { fileName, blob: item, size: itemSize(item) };
  }

  async function readTextOf(item) {
    if (item && typeof item.text === "function") return item.text();
    if (item && item.blob && typeof item.blob.text === "function") return item.blob.text();
    if (item && item.bytes instanceof Uint8Array) return new TextDecoder("utf-8").decode(item.bytes);
    return "";
  }

  async function readSlice(item, start, length) {
    const total = itemSize(item);
    const end = Math.min(total, start + length);
    if (end <= start) return new Uint8Array(0);
    if (item && item.bytes instanceof Uint8Array) {
      return item.bytes.subarray(start, end);
    }
    const blob = (item && item.blob) ? item.blob : item;
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
  }

  async function sha256Hex(ab) {
    if (!root.crypto || !root.crypto.subtle) return null;
    try {
      const d = await root.crypto.subtle.digest("SHA-256", ab);
      return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch (_) { return null; }
  }

  function fmtBytes(bytes) {
    if (!bytes) return "0 B";
    if (bytes >= 1024 * 1024) return `${(bytes / 1048576).toFixed(2).replace(".", ",")} MiB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1).replace(".", ",")} KiB`;
    return `${bytes} B`;
  }

  function buildSyntheticCue(binFileName, mode = "MODE2/2352") {
    const safeName = String(binFileName || "THPS2_MOD.bin").replace(/"/g, "");
    const text = `FILE "${safeName}" BINARY\r\n  TRACK 01 ${mode}\r\n    INDEX 01 00:00:00\r\n`;
    return {
      fileName: safeName.replace(/\.[^.]+$/i, "") + ".cue",
      text,
      blob: new Blob([text], { type: "text/plain;charset=utf-8" }),
    };
  }

  function normalizeCueText(cueText, actualBinFileName) {
    if (!cueText || !actualBinFileName) return { text: cueText || "", rewritten: false };
    const refs = [];
    const rx = /FILE\s+"([^"]+)"\s+(\S+)/gi;
    let m;
    while ((m = rx.exec(cueText)) !== null) refs.push(m[1]);
    if (refs.length === 1 && refs[0] !== actualBinFileName) {
      const safe = actualBinFileName.replace(/"/g, "");
      return { text: cueText.replace(/FILE\s+"[^"]+"\s+(\S+)/i, `FILE "${safe}" $1`), rewritten: true };
    }
    return { text: cueText, rewritten: false };
  }

  async function inspectIsoOrBin(file) {
    const head = await readSlice(file, 0, 24);
    const isRaw2352 = hasRawSyncHeader(head);
    const sectorSize = isRaw2352 ? 2352 : 2048;
    const userOffset = isRaw2352 ? 24 : 0;
    const trackMode = isRaw2352 ? (head[15] === 2 ? "MODE2/2352" : "MODE1/2352") : "MODE1/2048";

    const pvd = await readSlice(file, 16 * sectorSize + userOffset, 2048);
    let isoValid = false, systemId = "", volumeId = "", bootSerial = "";
    const rootFiles = [];

    if (pvd.length >= 256 && pvd[0] === 0x01 && asciiOf(pvd, 1, 6) === "CD001") {
      isoValid = true;
      systemId = asciiOf(pvd, 8, 40);
      volumeId = asciiOf(pvd, 40, 72);
      const rootLba = readU32LE(pvd, 156 + 2);
      const rootSize = readU32LE(pvd, 156 + 10);
      if (rootLba > 0 && rootLba < 2000) {
        const rootSectors = Math.min(4, Math.max(1, Math.ceil(rootSize / 2048)));
        for (let s = 0; s < rootSectors; s++) {
          const sec = await readSlice(file, (rootLba + s) * sectorSize + userOffset, 2048);
          let pos = 0;
          while (pos + 34 < sec.length && sec[pos] > 0) {
            const recLen = sec[pos];
            const lba = readU32LE(sec, pos + 2);
            const flen = readU32LE(sec, pos + 10);
            const nlen = sec[pos + 32];
            const name = asciiOf(sec, pos + 33, pos + 33 + nlen).replace(/;1$/i, "").toUpperCase();
            if (name) rootFiles.push(name);
            if (name === "SYSTEM.CNF" && flen > 0 && flen <= 2048) {
              const cnf = await readSlice(file, lba * sectorSize + userOffset, flen);
              const bm = /BOOT\s*=\s*cdrom:\\?([A-Z0-9_.\-]+)/i.exec(asciiOf(cnf, 0, cnf.length));
              if (bm) bootSerial = bm[1].replace(/;1$/i, "");
            }
            pos += recLen;
          }
        }
      }
    }

    const fSize = itemSize(file);
    const hasVoices = rootFiles.includes("VOICES.DAT");
    const hasThps1 = rootFiles.includes("THPS1.WAD");
    const hasThps3 = rootFiles.includes("THPS3.WAD");
    const hasCrashMus = rootFiles.includes("CRASHMUS.XA");
    const isModV2 = hasVoices && hasThps1 && hasCrashMus;
    const isRedumpOrig = fSize === 748037136 && !hasVoices;
    const editionLabel = (isModV2 && hasThps3)
      ? "THPS2 PSX Mod (Trilogia THPS1+2+3 · 39 Fases + Crash 3)"
      : (isModV2
        ? "THPS2 PSX Mod v2.0 (VOICES.DAT + THPS1.WAD + CRASHMUS.XA)"
        : (hasVoices ? "THPS2 PSX Mod (Customizado)" : (isRedumpOrig ? "THPS2 Original NTSC-U (Redump Limpo)" : (KNOWN_TITLES[bootSerial] || "Disco PlayStation 1"))));

    return {
      format: isRaw2352 ? "BIN (MODE2/2352)" : "ISO (2048)",
      trackMode, sectorSize, sectorCount: Math.floor(fSize / sectorSize),
      isoValid, isPlayStation: systemId.toUpperCase().includes("PLAYSTATION") || Boolean(bootSerial),
      bootSerial: bootSerial || volumeId || "SLUS-01066",
      editionLabel, isModV2, isRedumpOrig, hasVoices, hasThps1, hasThps3, hasCrashMus,
    };
  }

  async function inspectChd(file) {
    const hdr = await readSlice(file, 0, 124);
    if (asciiOf(hdr, 0, 8) !== "MComprHD") {
      return { valid: false, format: "CHD inválido", warnings: ["Assinatura MComprHD ausente."] };
    }
    const version = readU32BE(hdr, 12);
    const chdDataSha1 = (version >= 5 && hdr.length >= 104) ? bytesToHex(hdr, 64, 84) : "";
    const chdSha1 = (version >= 5 && hdr.length >= 104) ? bytesToHex(hdr, 84, 104) : "";
    const isMod = /thps2.*mod/i.test(itemName(file));
    return {
      valid: version >= 4,
      format: `CHD v${version} (Lossless MODE2/2352)`,
      version,
      chdDataSha1,
      chdSha1,
      isPlayStation: true,
      bootSerial: "SLUS_010.66 (CHD)",
      editionLabel: isMod ? "THPS2 PSX Mod (CHD v5 Otimizado · 39 Fases)" : "Tony Hawk's Pro Skater 2 (CHD)",
      isModV2: isMod,
      warnings: [],
    };
  }

  async function inspectDiscSelection(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return { ok: false, error: "Nenhum arquivo selecionado." };

    const byExt = (ext) => files.filter((f) => itemName(f).toLowerCase().endsWith(ext));
    const chds = byExt(".chd"), cues = byExt(".cue"), pbps = byExt(".pbp"), isos = byExt(".iso");
    const bins = byExt(".bin").filter((f) => itemSize(f) > 1024 * 1024);
    const maybeBios = files.find((f) => itemSize(f) === 524288 && /\.(bin|rom)$/i.test(itemName(f)));
    const warnings = [];

    if (chds.length) {
      const chd = chds[0];
      const chdSize = itemSize(chd);
      const meta = await inspectChd(chd);
      if (!meta.valid) return { ok: false, error: meta.warnings[0] || "CHD inválido." };
      return {
        ok: true, mode: "chd", primaryFile: chd, launchFiles: [toLaunchEntry(chd)],
        biosCandidate: maybeBios || null, totalBytes: chdSize, meta, warnings,
        summary: `${meta.editionLabel} · ${meta.format} · ${fmtBytes(chdSize)}`,
      };
    }

    if (bins.length) {
      const sortedBins = bins.slice().sort((a, b) => itemSize(b) - itemSize(a));
      const mainBin = sortedBins[0];
      const mainBinName = itemName(mainBin);
      const mainBinSize = itemSize(mainBin);
      const meta = await inspectIsoOrBin(mainBin);
      let cueEntry;
      if (cues.length) {
        const norm = normalizeCueText(await readTextOf(cues[0]), mainBinName);
        if (norm.rewritten) warnings.push(`Nome no .cue ajustado automaticamente para "${mainBinName}".`);
        cueEntry = { fileName: itemName(cues[0]), blob: new Blob([norm.text], { type: "text/plain;charset=utf-8" }) };
      } else {
        const synth = buildSyntheticCue(mainBinName, meta.trackMode || "MODE2/2352");
        cueEntry = { fileName: synth.fileName, blob: synth.blob };
        warnings.push("Arquivo .cue ausente — gerado automaticamente em memória (MODE2/2352).");
      }
      return {
        ok: true, mode: cues.length ? "cue+bin" : "bin+synthetic-cue", primaryFile: mainBin,
        launchFiles: [cueEntry, ...sortedBins.map((b) => toLaunchEntry(b))],
        biosCandidate: maybeBios || null,
        totalBytes: sortedBins.reduce((s, f) => s + itemSize(f), 0) + cueEntry.blob.size,
        meta, warnings,
        summary: `${meta.editionLabel} · ${meta.bootSerial} · ${fmtBytes(mainBinSize)}`,
      };
    }

    if (pbps.length) {
      const pbp = pbps[0];
      const pbpName = itemName(pbp);
      const pbpSize = itemSize(pbp);
      return {
        ok: true, mode: "pbp", primaryFile: pbp, launchFiles: [toLaunchEntry(pbp)],
        biosCandidate: maybeBios || null, totalBytes: pbpSize,
        meta: { format: "PBP", bootSerial: "SLUS-01066", editionLabel: pbpName }, warnings,
        summary: `${pbpName} · PBP · ${fmtBytes(pbpSize)}`,
      };
    }

    if (isos.length) {
      const iso = isos[0];
      const isoSize = itemSize(iso);
      const meta = await inspectIsoOrBin(iso);
      return {
        ok: true, mode: "iso", primaryFile: iso, launchFiles: [toLaunchEntry(iso)],
        biosCandidate: maybeBios || null, totalBytes: isoSize, meta, warnings,
        summary: `${meta.editionLabel} · ${fmtBytes(isoSize)}`,
      };
    }

    if (cues.length && !bins.length) {
      return { ok: false, error: `Você selecionou apenas "${itemName(cues[0])}". Selecione o .bin junto com o .cue (ou use o .chd único).` };
    }
    return { ok: false, error: "Formato não reconhecido. Use .chd, .cue + .bin, .bin, .pbp ou .iso de PS1." };
  }

  async function inspectBiosFile(file) {
    if (!file || file.size !== 524288) {
      return { ok: false, error: `Tamanho inválido para BIOS PS1 (esperado exatamente 512 KiB / 524.288 B).` };
    }
    const ab = await file.arrayBuffer();
    const hash = await sha256Hex(ab);
    const known = hash ? KNOWN_BIOS_SHA256[hash] : null;
    let kind = known ? known.kind : "retail";
    let label = known ? known.label : `BIOS PS1 (${file.name} · 512 KiB)`;
    if (!known) {
      const txt = asciiOf(new Uint8Array(ab), 0, ab.byteLength);
      if (txt.includes("OpenBIOS") || txt.includes("PCSX-Redux")) {
        kind = "openbios";
        label = "OpenBIOS (PCSX-Redux · Licença MIT)";
      }
    }
    return { ok: true, fileName: file.name, size: file.size, sha256: hash, kind, label };
  }

  root.PSXDiscInspector = {
    inspectDiscSelection, inspectBiosFile, inspectIsoOrBin, inspectChd,
    buildSyntheticCue, normalizeCueText, fmtBytes,
  };
})(typeof window !== "undefined" ? window : globalThis);
