/*
 * Real PlayStation 1 WebAssembly Console Bridge for THPS2 (SLUS-01066 — Mod v2.0 & Original Redump)
 *
 * Powered by Nostalgist.js + Libretro PCSX-ReARMed (Emscripten WebAssembly):
 *   - Offline-first runtime (assets/psx_runtime/) with optional CDN fallback
 *   - Legal 3-tier BIOS resolution: User Retail BIOS -> Bundled MIT OpenBIOS -> HLE fallback
 *   - Dual Local Server Launch: THPS2 Mod v2.0 (.chd lossless) OR THPS2 Original Redump (.cue+.bin)
 *   - Persistent 128 KiB Memory Card Slot 1 (.mcr — preserves Sector 60 'THRN' for BootRand_PlaySlot!)
 *   - 4 Persistent Save State slots with thumbnails + .state export/import
 *   - THPS2 Native Trick Controls (Keyboard presets, Plug-and-Play Gamepad API & Multi-Touch DualShock)
 */
(function (root) {
  "use strict";

  const CDN_NOSTALGIST = "https://cdn.jsdelivr.net/npm/nostalgist@0.17.1/dist/nostalgist.umd.js";
  const CDN_CORE_BASE = "https://cdn.jsdelivr.net/gh/arianrhodsandlot/retroarch-emscripten-build@v1.22.0/retroarch";
  const LOCAL_RUNTIME_BASE = "assets/psx_runtime";
  const BUNDLED_OPENBIOS_URL = "assets/bios/openbios.bin?v=512k";

  const KEY_PRESETS = {
    arrows: {
      label: "Setas + Z/X/C/A (Ollie/Flip/Grab/Grind)",
      cfg: {
        input_player1_up: "up", input_player1_down: "down",
        input_player1_left: "left", input_player1_right: "right",
        input_player1_b: "z",      // Cross (×): Ollie / Confirmar
        input_player1_y: "x",      // Square (□): Flip Tricks
        input_player1_a: "c",      // Circle (○): Grab Tricks
        input_player1_x: "a",      // Triangle (△): Grind / Lip / Voltar
        input_player1_l: "q",      // L1: Spin Left / Cheats
        input_player1_r: "e",      // R1: Spin Right
        input_player1_l2: "num1",  // L2: Nollie
        input_player1_r2: "num3",  // R2: Switch Stance
        input_player1_start: "enter",
        input_player1_select: "rshift",
      },
    },
    wasd: {
      label: "WASD + J/K/L/I (Ergonômico)",
      cfg: {
        input_player1_up: "w", input_player1_down: "s",
        input_player1_left: "a", input_player1_right: "d",
        input_player1_b: "j",      // Cross (×): Ollie
        input_player1_y: "k",      // Square (□): Flip
        input_player1_a: "l",      // Circle (○): Grab
        input_player1_x: "i",      // Triangle (△): Grind
        input_player1_l: "u",
        input_player1_r: "o",
        input_player1_l2: "num7",
        input_player1_r2: "num9",
        input_player1_start: "enter",
        input_player1_select: "rshift",
      },
    },
  };

  let els = {};
  let localInfo = null;
  let cloudRomInfo = null;
  let localProbePromise = null;
  let cloudProbePromise = null;
  let userClearedRemote = false;
  let nostalInstance = null;
  let activeCanvas = null;
  let activeGameName = "THPS2_MOD";
  let activeDiscSummary = "";
  let activeBiosLabel = "OpenBIOS (MIT)";
  let runtimeMode = "local-offline";
  let isPaused = false;
  let isMuted = false;
  let isBooting = false;
  let sramTimer = null;
  let fpsRaf = null;
  let fpsCounter = { frames: 0, lastTs: 0, value: 0 };
  let keyPreset = "arrows";
  let padType = "standard";
  let videoFilter = "sharp";
  let aspectMode = "4:3";
  let biosPreference = "auto";
  let touchMode = "auto";
  let cachedScriptPromise = null;
  let lastMemcardBytes = null;
  let pendingUserBios = null;

  const Vault = () => root.PSXStorageVault;
  const Inspector = () => root.PSXDiscInspector;
  const fmtSize = (b) => (Inspector() ? Inspector().fmtBytes(b) : `${(b / 1048576).toFixed(2)} MiB`);
  const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function setStatus(msg, level = "info") {
    if (!els.status) return;
    els.status.textContent = msg;
    els.status.dataset.level = level;
  }

  function setProgress(pct, detail = "") {
    if (!els.progressWrap || !els.progressFill || !els.progressText) return;
    if (pct === null || pct < 0) {
      els.progressWrap.style.display = "none";
      return;
    }
    els.progressWrap.style.display = "block";
    els.progressFill.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    els.progressText.textContent = detail || `${Math.round(pct)}%`;
  }

  function setDiag(html) {
    if (!els.diagBox) return;
    if (!html) { els.diagBox.style.display = "none"; return; }
    els.diagBox.style.display = "block";
    els.diagBox.innerHTML = html;
  }

  function updateToolbarState(running) {
    const dis = (el, v) => { if (el) el.disabled = v; };
    dis(els.pauseBtn, !running);
    dis(els.resetBtn, !running);
    dis(els.stopBtn, !running);
    dis(els.fsBtn, !running);
    dis(els.muteBtn, !running);
    if (els.pauseBtn) els.pauseBtn.textContent = isPaused ? "Retomar" : "Pausar";
    if (els.muteBtn) els.muteBtn.textContent = isMuted ? "Som: Mudo" : "Som: Ativo";
    if (els.stateSlotsWrap) {
      els.stateSlotsWrap.querySelectorAll("[data-state-save]").forEach((b) => { b.disabled = !running; });
      els.stateSlotsWrap.querySelectorAll("[data-state-load]").forEach((b) => {
        b.disabled = !running || b.dataset.hasState !== "1";
      });
    }
  }

  function updateTelemetryHud() {
    if (!els.telemetryBar) return;
    const running = Boolean(nostalInstance);
    const runtimeLabel = runtimeMode === "cdn"
      ? "CDN"
      : (root.__THPS2_ENV && root.__THPS2_ENV.mode === "cloud" ? "Self-Hosted WASM" : "Local Offline");
    const pills = [
      `Core: <b>pcsx_rearmed WASM</b>`,
      `Runtime: <b>${runtimeLabel}</b>`,
      `BIOS: <b>${esc(activeBiosLabel)}</b>`,
      `Controle: <b>${padType === "dualshock" ? "DualShock" : "PS1 Digital"}</b>`,
      running ? `FPS: <b>${fpsCounter.value || "--"}</b>` : `Estado: <b>Pronto</b>`,
    ];
    els.telemetryBar.innerHTML = pills.map((x) => `<span class="hud-pill">${x}</span>`).join("");
  }

  function startFpsLoop() {
    stopFpsLoop();
    fpsCounter = { frames: 0, lastTs: performance.now(), value: 0 };
    const tick = (now) => {
      fpsCounter.frames++;
      if (now - fpsCounter.lastTs >= 1000) {
        fpsCounter.value = Math.round((fpsCounter.frames * 1000) / (now - fpsCounter.lastTs));
        fpsCounter.frames = 0;
        fpsCounter.lastTs = now;
        updateTelemetryHud();
      }
      if (nostalInstance) fpsRaf = requestAnimationFrame(tick);
    };
    fpsRaf = requestAnimationFrame(tick);
  }
  function stopFpsLoop() { if (fpsRaf) cancelAnimationFrame(fpsRaf); fpsRaf = null; }

  function applyStageVisualSettings() {
    if (!els.stageWrap) return;
    els.stageWrap.classList.toggle("aspect-wide", aspectMode === "16:9");
    els.stageWrap.classList.toggle("filter-smooth", videoFilter === "smooth");
    els.stageWrap.classList.toggle("filter-crt", videoFilter === "crt");
    if (els.touchLayer) {
      els.touchLayer.classList.toggle("force-on", touchMode === "on");
      els.touchLayer.classList.toggle("force-off", touchMode === "off");
    }
  }

  function loadScriptTag(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error(`Falha ao carregar script: ${src}`));
      document.head.appendChild(s);
    });
  }

  async function ensureNostalgistLoaded() {
    if (root.Nostalgist) return runtimeMode;
    if (cachedScriptPromise) return cachedScriptPromise;
    cachedScriptPromise = (async () => {
      try {
        const probe = await fetch(`${LOCAL_RUNTIME_BASE}/pcsx_rearmed_libretro.wasm`, { method: "HEAD", cache: "no-store" });
        if (probe.ok) {
          await loadScriptTag(`${LOCAL_RUNTIME_BASE}/nostalgist.umd.js`);
          if (root.Nostalgist) { runtimeMode = "local-offline"; return runtimeMode; }
        }
      } catch (_) {}
      await loadScriptTag(CDN_NOSTALGIST);
      if (!root.Nostalgist) throw new Error("Nostalgist.js não inicializou.");
      runtimeMode = "cdn";
      return runtimeMode;
    })();
    try { return await cachedScriptPromise; }
    catch (err) { cachedScriptPromise = null; throw err; }
  }

  async function fetchBlobWithProgress(url, label) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} ao carregar ${label || url}`);
    const total = Number(resp.headers.get("Content-Length") || 0);
    if (!resp.body || !total) {
      const blob = await resp.blob();
      setProgress(100, `${label}: ${fmtSize(blob.size)}`);
      return blob;
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let received = 0, lastPaint = 0;
    const t0 = performance.now();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const now = performance.now();
      if (now - lastPaint >= 120 || received >= total) {
        lastPaint = now;
        const pct = (received / total) * 100;
        const mbps = (received / 1048576) / Math.max(0.05, (now - t0) / 1000);
        setProgress(pct, `Carregando ${label}: ${fmtSize(received)} / ${fmtSize(total)} (${mbps.toFixed(1)} MiB/s)`);
      }
    }
    return new Blob(chunks, { type: "application/octet-stream" });
  }

  async function resolveBiosForLaunch(explicitBios = null) {
    if (biosPreference === "hle") {
      activeBiosLabel = "HLE BIOS Embutida";
      return { biosArray: null, coreBiosMode: "hle", label: activeBiosLabel };
    }
    if (explicitBios && explicitBios.blob && biosPreference === "auto") {
      activeBiosLabel = explicitBios.label || explicitBios.fileName;
      return { biosArray: [{ fileName: "scph5501.bin", fileContent: explicitBios.blob }], coreBiosMode: "auto", label: activeBiosLabel };
    }
    if (biosPreference === "auto" && Vault()) {
      const vaulted = await Vault().loadBios().catch(() => null);
      if (vaulted && vaulted.blob) {
        activeBiosLabel = vaulted.label || `BIOS Cofre (${vaulted.fileName})`;
        return { biosArray: [{ fileName: "scph5501.bin", fileContent: vaulted.blob }], coreBiosMode: "auto", label: activeBiosLabel };
      }
    }
    if (biosPreference === "auto" && localInfo && localInfo.bios && localInfo.bios.url) {
      try {
        const bBlob = await fetchBlobWithProgress(localInfo.bios.url, localInfo.bios.name);
        activeBiosLabel = `BIOS Retail Local (${localInfo.bios.name})`;
        return { biosArray: [{ fileName: "scph5501.bin", fileContent: bBlob }], coreBiosMode: "auto", label: activeBiosLabel };
      } catch (_) {}
    }
    try {
      let obResp = await fetch(BUNDLED_OPENBIOS_URL);
      let obBlob = obResp.ok ? await obResp.blob() : null;
      if (!obBlob || obBlob.size !== 524288) {
        obResp = await fetch(`${BUNDLED_OPENBIOS_URL}&t=${Date.now()}`, { cache: "reload" });
        obBlob = obResp.ok ? await obResp.blob() : null;
      }
      if (obBlob && obBlob.size === 524288) {
        activeBiosLabel = "OpenBIOS (PCSX-Redux · MIT)";
        return { biosArray: [{ fileName: "scph5501.bin", fileContent: obBlob }], coreBiosMode: "auto", label: activeBiosLabel };
      }
    } catch (_) {}
    activeBiosLabel = "HLE BIOS Embutida";
    return { biosArray: null, coreBiosMode: "hle", label: activeBiosLabel };
  }

  function downloadBlobFile(blob, filename) {
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u; a.download = filename;
    document.body.appendChild(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  }

  async function syncMemcardToVault(silent = true) {
    if (!nostalInstance || !Vault()) return null;
    try {
      const sramBlob = await nostalInstance.saveSRAM();
      if (sramBlob && sramBlob.size >= 1024) {
        const ab = await sramBlob.arrayBuffer();
        const u8 = new Uint8Array(ab);
        let changed = !lastMemcardBytes || lastMemcardBytes.length !== u8.length;
        if (!changed) {
          for (let i = 0; i < u8.length; i++) if (u8[i] !== lastMemcardBytes[i]) { changed = true; break; }
        }
        if (changed) {
          await Vault().saveMemcard(ab, activeGameName);
          lastMemcardBytes = u8;
          refreshMemcardBadge();
          if (!silent) setStatus(`Memory Card PS1 sincronizado (${fmtSize(u8.length)}).`, "ok");
        }
        return sramBlob;
      }
    } catch (err) {
      if (!silent) setStatus(`Aviso Memory Card: ${err.message}`, "warn");
    }
    return null;
  }

  async function refreshMemcardBadge() {
    if (!els.mcStatus || !Vault()) return;
    const mc = await Vault().loadMemcard().catch(() => null);
    if (mc) {
      const dt = mc.updatedAt ? new Date(mc.updatedAt).toLocaleTimeString("pt-BR") : "--";
      els.mcStatus.textContent = `Memory Card 1: ${fmtSize(mc.size)} salvo (${dt} · Setor 60 preservado)`;
    } else {
      els.mcStatus.textContent = "Memory Card 1: 128 KiB pronto (auto-salva progresso + Setor 60 'THRN')";
    }
  }

  async function refreshStateSlotsUI() {
    if (!els.stateSlotsWrap || !Vault()) return;
    const slots = await Vault().listStateSlots().catch(() => []);
    const running = Boolean(nostalInstance);
    els.stateSlotsWrap.innerHTML = slots.map((s) => {
      const timeStr = s.exists && s.savedAt
        ? new Date(s.savedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "Vazio";
      const thumb = s.thumbnail
        ? `<img src="${s.thumbnail}" alt="Slot ${s.slot}" class="state-thumb" />`
        : `<div class="state-thumb state-thumb-empty">Slot ${s.slot}</div>`;
      return `
        <div class="state-slot-card">
          ${thumb}
          <div class="state-slot-meta">
            <strong>Slot ${s.slot}</strong>
            <span class="mono">${timeStr}${s.exists ? ` · ${fmtSize(s.size)}` : ""}</span>
          </div>
          <div class="state-slot-actions">
            <button class="btn btn-sm btn-primary" data-state-save="${s.slot}" ${running ? "" : "disabled"}>Salvar</button>
            <button class="btn btn-sm btn-cyan" data-state-load="${s.slot}" data-has-state="${s.exists ? "1" : "0"}" ${running && s.exists ? "" : "disabled"}>Carregar</button>
            ${s.exists ? `<button class="btn btn-sm" data-state-export="${s.slot}" title="Baixar .state">&darr;</button>` : ""}
          </div>
        </div>`;
    }).join("");
  }

  function captureCanvasThumbnailFast() {
    try {
      if (activeCanvas && activeCanvas.width > 0 && activeCanvas.height > 0) {
        const tmp = document.createElement("canvas");
        tmp.width = 160;
        tmp.height = 120;
        const ctx = tmp.getContext("2d");
        ctx.drawImage(activeCanvas, 0, 0, 160, 120);
        const d = ctx.getImageData(0, 0, 160, 120).data;
        let nonZero = 0;
        for (let i = 0; i < d.length; i += 64) {
          if (d[i] || d[i + 1] || d[i + 2]) { nonZero++; break; }
        }
        if (nonZero > 0) return tmp.toDataURL("image/jpeg", 0.72);
      }
    } catch (_) {}
    return "";
  }

  function ensureStatesDirInEmscripten(inst) {
    try {
      const FS = inst && typeof inst.getEmscriptenFS === "function" ? inst.getEmscriptenFS() : null;
      if (FS && typeof FS.mkdirTree === "function") {
        FS.mkdirTree("/home/web_user/retroarch/userdata/states/PCSX-ReARMed");
        FS.mkdirTree("/home/web_user/retroarch/userdata/saves/PCSX-ReARMed");
      }
      return FS;
    } catch (_) { return null; }
  }

  function findNewestStateInFS(FS) {
    if (!FS) return null;
    const roots = [
      "/home/web_user/retroarch/userdata/states/PCSX-ReARMed",
      "/home/web_user/retroarch/userdata/states",
    ];
    for (const dir of roots) {
      try {
        const entries = FS.readdir(dir).filter((n) => n.endsWith(".state") || n.includes(".state"));
        for (const name of entries) {
          const full = `${dir}/${name}`;
          const stat = FS.stat(full);
          if (stat && stat.size > 1024) {
            const bytes = FS.readFile(full, { encoding: "binary" });
            return { path: full, blob: new Blob([bytes], { type: "application/octet-stream" }) };
          }
        }
      } catch (_) {}
    }
    return null;
  }

  async function saveStateToSlot(slot) {
    if (!nostalInstance || !Vault()) throw new Error("Emulador não está em execução.");
    const wasPaused = isPaused;
    ensureStatesDirInEmscripten(nostalInstance);
    const thumb = captureCanvasThumbnailFast();
    setStatus(`Gravando Save State no Slot ${slot}...`, "info");
    if (wasPaused) {
      try { nostalInstance.resume(); } catch (_) {}
      await new Promise((r) => setTimeout(r, 80));
    }
    let stateBlob = null;
    try {
      const res = await nostalInstance.saveState();
      stateBlob = res && res.state ? res.state : null;
    } catch (err) {
      const FS = ensureStatesDirInEmscripten(nostalInstance);
      const found = findNewestStateInFS(FS);
      if (found && found.blob) stateBlob = found.blob;
      else throw err;
    } finally {
      if (wasPaused && nostalInstance) {
        try { nostalInstance.pause(); } catch (_) {}
      }
    }
    if (!stateBlob || stateBlob.size < 1024) throw new Error("Arquivo .state vazio.");
    const meta = await Vault().saveStateSlot(slot, stateBlob, thumb, activeGameName);
    await refreshStateSlotsUI();
    setStatus(`Save State salvo no Slot ${slot} (${fmtSize(stateBlob.size)}).`, "ok");
    return meta;
  }

  async function loadStateFromSlot(slot) {
    if (!nostalInstance || !Vault()) throw new Error("Emulador não está em execução.");
    ensureStatesDirInEmscripten(nostalInstance);
    const rec = await Vault().loadStateSlot(slot);
    if (!rec || !rec.blob) throw new Error(`Slot ${slot} vazio.`);
    await nostalInstance.loadState(rec.blob);
    setStatus(`Slot ${slot} restaurado com sucesso!`, "ok");
    return rec;
  }

  async function shutdown(keepSetupVisible = true) {
    stopFpsLoop();
    if (sramTimer) { clearInterval(sramTimer); sramTimer = null; }
    if (nostalInstance) {
      await syncMemcardToVault(true);
      try { nostalInstance.exit({ removeCanvas: false }); } catch (_) {}
      nostalInstance = null;
    }
    if (els.canvasMount) els.canvasMount.innerHTML = "";
    activeCanvas = null;
    isPaused = false; isMuted = false; isBooting = false;
    root.__PSX_EMULATOR_ACTIVE = false;
    if (document.body) document.body.classList.remove("psx-running");
    setProgress(-1);
    updateToolbarState(false);
    updateTelemetryHud();
    if (els.stageWrap) els.stageWrap.style.display = "none";
    if (keepSetupVisible && els.setupBox) els.setupBox.style.display = "grid";
    if (keepSetupVisible) {
      if (els.localBanner && localInfo && localInfo.available) els.localBanner.style.display = "flex";
      refreshVaultBanner();
      refreshRemoteBanner();
      setStatus("PlayStation 1 encerrado com segurança. Memória e áudio liberados.", "info");
    }
  }

  async function launchDiscEntries(entries, meta = {}) {
    if (isBooting || !entries || !entries.length) return;
    isBooting = true;

    // Pause global audio hub so emulator audio plays cleanly
    if (root.THPS2AudioPlayer && typeof root.THPS2AudioPlayer.pause === "function") {
      try { root.THPS2AudioPlayer.pause(); } catch (_) {}
    }

    await shutdown(false);
    isBooting = true;
    activeGameName = meta.gameName || entries[0].fileName.replace(/\.[^.]+$/i, "");
    activeDiscSummary = meta.summary || entries[0].fileName;

    if (els.setupBox) els.setupBox.style.display = "none";
    if (els.localBanner) els.localBanner.style.display = "none";
    if (els.vaultBanner) els.vaultBanner.style.display = "none";
    if (els.remoteBanner) els.remoteBanner.style.display = "none";
    if (els.stageWrap) els.stageWrap.style.display = "block";
    root.__PSX_EMULATOR_ACTIVE = true;
    if (document.body) document.body.classList.add("psx-running");
    applyStageVisualSettings();

    try {
      setProgress(12, "Inicializando núcleo PlayStation 1 (Libretro PCSX-ReARMed WASM)...");
      setStatus("Carregando núcleo PlayStation 1 WebAssembly...", "info");
      await ensureNostalgistLoaded();

      setProgress(35, "Resolvendo BIOS PlayStation 1...");
      const biosInfo = await resolveBiosForLaunch(meta.explicitBios || pendingUserBios);

      setProgress(55, "Carregando Memory Card Slot 1 (128 KiB)...");
      let savedSramBlob = null;
      if (Vault()) {
        const mc = await Vault().loadMemcard().catch(() => null);
        if (mc && mc.blob) { savedSramBlob = mc.blob; lastMemcardBytes = mc.bytes; }
      }

      els.canvasMount.innerHTML = "";
      const canvas = document.createElement("canvas");
      canvas.id = "psxGameCanvas";
      canvas.width = 640; canvas.height = 480;
      canvas.setAttribute("tabindex", "0");
      canvas.setAttribute("aria-label", "Tela PlayStation 1 — Tony Hawk's Pro Skater 2");
      els.canvasMount.appendChild(canvas);
      activeCanvas = canvas;

      const coreBase = runtimeMode === "local-offline" ? LOCAL_RUNTIME_BASE : CDN_CORE_BASE;
      const presetCfg = (KEY_PRESETS[keyPreset] || KEY_PRESETS.arrows).cfg;
      const romPayload = entries.map((e) => ({ fileName: e.fileName, fileContent: e.blob }));

      setProgress(80, `Montando disco ${activeGameName} no PlayStation 1...`);
      const launchOpts = {
        element: canvas,
        size: { width: 640, height: 480 },
        style: { width: "100%", height: "100%", display: "block" },
        core: "pcsx_rearmed",
        rom: romPayload.length === 1 ? romPayload[0] : romPayload,
        retroarchConfig: Object.assign({
          video_smooth: videoFilter === "smooth",
          audio_enable: true,
          audio_mute_enable: false,
          input_autodetect_enable: true,
          savestate_thumbnail_enable: false,
          sort_savestates_enable: true,
          savestate_auto_index: false,
          savestate_auto_load: false,
        }, presetCfg),
        retroarchCoreConfig: {
          pcsx_rearmed_pad1type: padType,
          pcsx_rearmed_bios: biosInfo.coreBiosMode,
          pcsx_rearmed_dithering: "enabled",
        },
        resolveCoreJs: (core) => `${coreBase}/${core}_libretro.js`,
        resolveCoreWasm: (core) => `${coreBase}/${core}_libretro.wasm`,
      };
      if (biosInfo.biosArray) launchOpts.bios = biosInfo.biosArray;
      if (savedSramBlob) launchOpts.sram = savedSramBlob;

      const inst = await root.Nostalgist.launch(launchOpts);
      ensureStatesDirInEmscripten(inst);
      nostalInstance = inst;
      isPaused = false; isMuted = false; isBooting = false;
      setProgress(-1);
      updateToolbarState(true);
      updateTelemetryHud();
      refreshStateSlotsUI();
      refreshMemcardBadge();
      startFpsLoop();

      setStatus(`Rodando REAL: ${activeDiscSummary} · ${biosInfo.label} · Clique na tela e pressione Enter (Start) ou Z (Ollie/×).`, "ok");
      try { canvas.focus({ preventScroll: true }); } catch (_) {}
      sramTimer = setInterval(() => { if (nostalInstance && !isPaused) syncMemcardToVault(true); }, 8000);
    } catch (err) {
      isBooting = false;
      root.__PSX_EMULATOR_ACTIVE = false;
      if (document.body) document.body.classList.remove("psx-running");
      setProgress(-1);
      setStatus(`Erro ao iniciar PlayStation 1: ${err.message || err}`, "error");
      if (els.stageWrap) els.stageWrap.style.display = "none";
      if (els.setupBox) els.setupBox.style.display = "grid";
      updateToolbarState(false);
    }
  }

  async function bootFromLocalSlot(slotId = "mod") {
    const slot = localInfo && localInfo.slots && localInfo.slots[slotId];
    if (!slot || !slot.paired_files || !slot.paired_files.length) return;
    if (els.setupBox) els.setupBox.style.display = "none";
    if (els.localBanner) els.localBanner.style.display = "none";
    if (els.vaultBanner) els.vaultBanner.style.display = "none";
    if (els.remoteBanner) els.remoteBanner.style.display = "none";
    if (els.stageWrap) els.stageWrap.style.display = "block";
    setStatus(`Carregando ${slot.label}...`, "info");
    try {
      const fetched = [];
      for (const f of slot.paired_files) {
        const blob = await fetchBlobWithProgress(f.url, f.name);
        fetched.push({ fileName: f.name, blob });
      }
      await launchDiscEntries(fetched, {
        gameName: slot.primary_rom.name.replace(/\.[^.]+$/i, ""),
        summary: `${slot.label} (${slot.launch_mode.toUpperCase()} · ${fmtSize(slot.primary_rom.size)})`,
      });
    } catch (err) {
      setProgress(-1);
      setStatus(`Erro ao baixar disco local: ${err.message}`, "error");
      if (els.stageWrap) els.stageWrap.style.display = "none";
      if (els.setupBox) els.setupBox.style.display = "grid";
    }
  }

  async function handleSelectedFiles(fileList, fileHandles = null) {
    if (!Inspector()) return;
    setStatus("Inspecionando disco PlayStation 1 (SLUS-01066)...", "info");
    const result = await Inspector().inspectDiscSelection(fileList);
    if (!result.ok) {
      setDiag(`<strong style="color:#fda4af;">Disco incompatível:</strong> ${esc(result.error)}`);
      setStatus(result.error, "error");
      return;
    }
    if (result.biosCandidate) {
      const bRes = await Inspector().inspectBiosFile(result.biosCandidate);
      if (bRes.ok) {
        pendingUserBios = { fileName: bRes.fileName, blob: result.biosCandidate, kind: bRes.kind, label: bRes.label };
        if (els.biosLabel) els.biosLabel.textContent = `BIOS pronta: ${bRes.label}`;
        if (Vault()) await Vault().saveBios(result.biosCandidate, bRes).catch(() => {});
      }
    }
    const diagLines = [
      `<div><strong style="color:#34d399;">Disco Verificado:</strong> ${esc(result.summary)}</div>`,
      `<div class="mono" style="margin-top:0.2rem;">Serial: ${esc(result.meta?.bootSerial || "SLUS-01066")} · Modo: ${esc(result.mode)}</div>`,
      ...(result.warnings || []).map((w) => `<div style="color:#fcd34d;margin-top:0.2rem;">&bull; ${esc(w)}</div>`),
    ];
    setDiag(diagLines.join(""));

    if (els.saveVaultCheck && els.saveVaultCheck.checked && Vault()) {
      try {
        if (fileHandles && fileHandles.length) {
          await Vault().saveDiscFileHandles(fileHandles, { summary: result.summary, mode: result.mode });
        } else {
          await Vault().saveDiscFiles(result.launchFiles, { summary: result.summary, mode: result.mode }, (pct, mbps, bk) => {
            setProgress(pct, `Salvando no cofre (${bk}): ${Math.round(pct)}% (${mbps.toFixed(1)} MiB/s)`);
          });
          setProgress(-1);
        }
        await refreshVaultBanner();
      } catch (err) {
        setProgress(-1);
      }
    }

    await launchDiscEntries(result.launchFiles, {
      gameName: result.primaryFile.name.replace(/\.[^.]+$/i, ""),
      summary: result.summary,
    });
  }

  async function bootFromVault() {
    if (!Vault()) return;
    try {
      const loaded = await Vault().loadDiscFiles();
      if (!loaded || !loaded.entries?.length) { setStatus("Cofre vazio.", "warn"); return; }
      await launchDiscEntries(loaded.entries, {
        gameName: loaded.entries[0].fileName.replace(/\.[^.]+$/i, ""),
        summary: loaded.info?.summary || loaded.entries[0].fileName,
      });
    } catch (err) { setStatus(`Erro ao abrir do cofre: ${err.message}`, "error"); }
  }

  function buildShareableRemoteLink(romUrl, biosUrl = "") {
    const cleanRom = String(romUrl || "").trim();
    if (!cleanRom) return "";
    const base = `${root.location.origin}${root.location.pathname}`;
    const q = new URLSearchParams();
    q.set("romUrl", cleanRom);
    if (biosUrl && String(biosUrl).trim()) q.set("biosUrl", String(biosUrl).trim());
    return `${base}?${q.toString()}#console-ps1`;
  }

  function refreshRemoteBanner() {
    if (!els.remoteBanner) return;
    if (nostalInstance || isBooting) {
      els.remoteBanner.style.display = "none";
      return;
    }
    const romUrl = String(els.remoteRomInput?.value || "").trim();
    if (!romUrl) {
      els.remoteBanner.style.display = "none";
      return;
    }
    try {
      const u = new URL(romUrl, root.location.href);
      const fname = decodeURIComponent(u.pathname.split("/").pop() || "THPS2_MOD.chd");
      els.remoteBanner.style.display = "flex";
      if (els.remoteBannerText) {
        const cacheHint = els.saveVaultCheck?.checked ? " · Stream direto para Cofre OPFS na 1ª vez" : "";
        els.remoteBannerText.textContent = `${fname} · Origem: ${u.host}${cacheHint}`;
      }
    } catch (_) {
      els.remoteBanner.style.display = "none";
    }
  }

  async function bootFromRemoteUrl(romUrl, biosUrl = "") {
    const cleanRom = String(romUrl || "").trim();
    if (!cleanRom) {
      setStatus("Informe a URL HTTPS do seu Cloudflare Worker / backup pessoal (.chd / .bin / .pbp).", "warn");
      return;
    }
    if (Vault()) Vault().setRemoteConfig(cleanRom, biosUrl);

    if (els.setupBox) els.setupBox.style.display = "none";
    if (els.localBanner) els.localBanner.style.display = "none";
    if (els.vaultBanner) els.vaultBanner.style.display = "none";
    if (els.remoteBanner) els.remoteBanner.style.display = "none";
    if (els.stageWrap) els.stageWrap.style.display = "block";

    try {
      const urlObj = new URL(cleanRom, root.location.href);
      const rawName = decodeURIComponent(urlObj.pathname.split("/").pop() || "THPS2_MOD.chd");
      const wantVault = Boolean(els.saveVaultCheck && els.saveVaultCheck.checked && Vault());
      let romBlob = null;
      let streamedToOpfs = false;

      if (wantVault && typeof Vault().streamResponseToOpfsDisc === "function" && await Vault().hasOpfsWritable()) {
        setStatus(`Conectando à nuvem privada (${urlObj.host}) para streaming direto ao Cofre OPFS...`, "info");
        setProgress(1, `Conectando a ${urlObj.host}...`);
        const resp = await fetch(cleanRom);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} ao acessar ${urlObj.host}`);
        const streamed = await Vault().streamResponseToOpfsDisc(
          resp,
          rawName,
          { summary: `${rawName} · Origem: ${urlObj.host}`, mode: rawName.toLowerCase().endsWith(".chd") ? "chd" : "remote" },
          (pct, rec, tot, mbps) => {
            const detail = tot > 0
              ? `Stream → OPFS (${rawName}): ${fmtSize(rec)} / ${fmtSize(tot)} (${mbps.toFixed(1)} MiB/s)`
              : `Stream → OPFS (${rawName}): ${fmtSize(rec)} (${mbps.toFixed(1)} MiB/s)`;
            setProgress(pct, detail);
          }
        );
        if (streamed && streamed.blob) {
          romBlob = streamed.blob;
          streamedToOpfs = true;
          await refreshVaultBanner();
        }
      }

      if (!romBlob) {
        setStatus(`Baixando ${rawName} de ${urlObj.host}...`, "info");
        romBlob = await fetchBlobWithProgress(cleanRom, rawName);
      }

      const romFile = romBlob instanceof File ? romBlob : new File([romBlob], rawName, { type: "application/octet-stream" });
      let launchEntries = [{ fileName: rawName, blob: romFile }];
      let summary = `Backup Remoto (${urlObj.host}): ${rawName} (${fmtSize(romFile.size)})`;
      let modeTag = "remote";

      if (Inspector()) {
        const inspectRes = await Inspector().inspectDiscSelection([romFile]);
        if (!inspectRes.ok) {
          throw new Error(`${inspectRes.error} (Verifique se o Worker retorna o binário .chd e não uma página HTML.)`);
        }
        launchEntries = inspectRes.launchFiles;
        summary = `${inspectRes.summary} · Origem: ${urlObj.host}`;
        modeTag = inspectRes.mode;
        setDiag(`<div><strong style="color:#34d399;">Backup Remoto Verificado:</strong> ${esc(summary)}</div>`);
      }

      let explicitBios = null;
      if (biosUrl && String(biosUrl).trim()) {
        const bBlob = await fetchBlobWithProgress(String(biosUrl).trim(), "BIOS Remota");
        const bFile = new File([bBlob], "scph5501.bin");
        const bInfo = Inspector() ? await Inspector().inspectBiosFile(bFile) : { ok: bBlob.size === 524288, label: "BIOS Remota" };
        if (bInfo.ok) {
          explicitBios = { fileName: "scph5501.bin", blob: bBlob, label: bInfo.label || "BIOS Remota" };
          if (Vault()) await Vault().saveBios(bFile, bInfo).catch(() => {});
        }
      }

      if (wantVault && !streamedToOpfs) {
        try {
          setStatus("Salvando no Cofre do navegador para abrir offline depois...", "info");
          await Vault().saveDiscFiles(launchEntries, { summary, mode: modeTag }, (pct, mbps, bk) => {
            setProgress(pct, `Salvando no cofre (${bk}): ${Math.round(pct)}% (${mbps.toFixed(1)} MiB/s)`);
          });
          setProgress(-1);
          await refreshVaultBanner();
        } catch (_) {
          setProgress(-1);
        }
      }

      await launchDiscEntries(launchEntries, {
        gameName: rawName.replace(/\.[^.]+$/i, ""),
        summary,
        explicitBios,
      });
    } catch (err) {
      setProgress(-1);
      setStatus(`Falha ao carregar URL remota (verifique CORS/Drive/Worker): ${err.message}`, "error");
      if (els.stageWrap) els.stageWrap.style.display = "none";
      if (els.setupBox) els.setupBox.style.display = "grid";
      refreshRemoteBanner();
    }
  }

  async function probeCloudRomConfig() {
    try {
      const resp = await fetch("/api/cloud-rom", { cache: "no-store" });
      if (!resp.ok) return null;
      const info = await resp.json();
      if (info && info.available && info.romUrl) {
        cloudRomInfo = info;
        if (!userClearedRemote && els.remoteRomInput && !String(els.remoteRomInput.value || "").trim()) {
          els.remoteRomInput.value = info.romUrl;
          if (els.remoteBiosInput && info.biosUrl && !String(els.remoteBiosInput.value || "").trim()) {
            els.remoteBiosInput.value = info.biosUrl;
          }
        }
        refreshRemoteBanner();
        if (!nostalInstance && !isBooting && (!localInfo || !localInfo.available)) {
          setStatus("Pronto! Clique em '▶ Jogar THPS2 da Nuvem' (ou '▶ Jogar THPS2 no Navegador') — salva no Cofre OPFS na 1ª vez.", "ok");
        }
        return info;
      }
    } catch (_) {}
    if (!nostalInstance && !isBooting && (!localInfo || !localInfo.available)) {
      const hasUrl = Boolean(String(els.remoteRomInput?.value || "").trim());
      if (!hasUrl) {
        setStatus("Pronto: selecione ou arraste seu .chd / .cue+.bin abaixo (OpenBIOS MIT embarcada).", "info");
      }
    }
    return null;
  }

  async function quickPlay(opts = {}) {
    const shouldScroll = opts.scroll !== false;
    if (shouldScroll) {
      const sec = document.getElementById("console-ps1");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (nostalInstance || isBooting) {
      if (activeCanvas) try { activeCanvas.focus({ preventScroll: true }); } catch (_) {}
      return;
    }

    // Ensure initial local/cloud discovery probes have settled before picking best source
    try {
      await Promise.all([
        localProbePromise ? localProbePromise.catch(() => null) : Promise.resolve(null),
        cloudProbePromise ? cloudProbePromise.catch(() => null) : Promise.resolve(null),
      ]);
    } catch (_) {}

    // 1. Local server (fastest loopback speed)
    if (localInfo && localInfo.available && localInfo.slots && localInfo.slots.mod) {
      await bootFromLocalSlot("mod");
      return;
    }

    // 2. OPFS / IndexedDB Vault (instant offline boot on 2nd+ visit)
    if (Vault()) {
      const discMeta = await Vault().getDiscMeta().catch(() => null);
      if (discMeta && discMeta.files && discMeta.files.length) {
        await bootFromVault();
        return;
      }
    }

    // 3. Cloud Worker URL (from ?romUrl=, saved localStorage, or Vercel /api/cloud-rom)
    const remoteUrl = String(els.remoteRomInput?.value || (!userClearedRemote && cloudRomInfo?.romUrl) || "").trim();
    const remoteBios = String(els.remoteBiosInput?.value || (!userClearedRemote && cloudRomInfo?.biosUrl) || "").trim();
    if (remoteUrl) {
      await bootFromRemoteUrl(remoteUrl, remoteBios);
      return;
    }

    // 4. Fallback: invite user to drop/select local disc
    setStatus("Selecione ou arraste seu arquivo .chd / .cue+.bin abaixo para jogar no PlayStation 1.", "info");
    if (els.dropzone) {
      els.dropzone.classList.add("drag-over");
      setTimeout(() => els.dropzone && els.dropzone.classList.remove("drag-over"), 1400);
    }
  }

  async function probeLocalServer() {
    if (!els.localBanner) return;
    if (root.__THPS2_ENV && root.__THPS2_ENV.hasLocalDiscs === false) {
      els.localBanner.style.display = "none";
      return;
    }
    try {
      const resp = await fetch("/local-rom/status", { cache: "no-store" });
      if (!resp.ok) { els.localBanner.style.display = "none"; return; }
      const info = await resp.json();
      if (info && info.available) {
        localInfo = info;
        els.localBanner.style.display = "flex";
        const modSlot = info.slots?.mod;
        const origSlot = info.slots?.orig;
        if (els.localText && modSlot) {
          const biosStr = info.bios ? `BIOS Retail (${info.bios.name})` : "OpenBIOS MIT (512 KiB)";
          els.localText.textContent = `${modSlot.primary_rom.name} (${modSlot.launch_mode.toUpperCase()} · ${fmtSize(modSlot.primary_rom.size)}) · ${biosStr} · Runtime WASM Offline Pronto`;
        }
        if (els.localOrigBtn) els.localOrigBtn.style.display = origSlot ? "inline-flex" : "none";
        if (info.runtime_offline_ready) runtimeMode = "local-offline";
        updateTelemetryHud();
      } else {
        els.localBanner.style.display = "none";
      }
    } catch (_) { els.localBanner.style.display = "none"; }
  }

  async function refreshVaultBanner() {
    if (!els.vaultBanner || !Vault()) return;
    const disc = await Vault().getDiscMeta().catch(() => null);
    const bios = await Vault().loadBios().catch(() => null);
    if (bios && els.biosLabel) els.biosLabel.textContent = `BIOS Ativa: ${bios.label} (cofre)`;
    if (disc && disc.files?.length) {
      els.vaultBanner.style.display = "flex";
      if (els.vaultText) els.vaultText.textContent = `${disc.summary || disc.files[0].fileName} · ${fmtSize(disc.totalBytes)}`;
    } else {
      els.vaultBanner.style.display = "none";
    }
  }

  function wireTouchOverlay() {
    if (!els.touchLayer) return;
    const pressed = new Map();
    const release = (pid) => {
      const btn = pressed.get(pid);
      if (!btn) return;
      pressed.delete(pid);
      if (nostalInstance) try { nostalInstance.pressUp(btn); } catch (_) {}
      const node = els.touchLayer.querySelector(`[data-psx-btn="${btn}"]`);
      if (node) node.classList.remove("active");
    };
    els.touchLayer.querySelectorAll("[data-psx-btn]").forEach((btnEl) => {
      const btnName = btnEl.dataset.psxBtn;
      btnEl.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (btnEl.setPointerCapture) try { btnEl.setPointerCapture(e.pointerId); } catch (_) {}
        pressed.set(e.pointerId, btnName);
        btnEl.classList.add("active");
        if (nostalInstance) try { nostalInstance.pressDown(btnName); } catch (_) {}
      });
      const up = (e) => { e.preventDefault(); release(e.pointerId); };
      btnEl.addEventListener("pointerup", up);
      btnEl.addEventListener("pointercancel", up);
      btnEl.addEventListener("lostpointercapture", up);
    });
  }

  function wireGlobalHelpers() {
    window.addEventListener("keydown", (e) => {
      if (!nostalInstance || isPaused) return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", " "].includes(e.key) || e.code === "Space") {
        e.preventDefault();
      }
      if (e.code === "Space" && !e.repeat) try { nostalInstance.pressDown("b"); } catch (_) {}
    }, { passive: false });
    window.addEventListener("keyup", (e) => {
      if (nostalInstance && e.code === "Space") try { nostalInstance.pressUp("b"); } catch (_) {}
    });
    const updatePad = () => {
      if (!els.gamepadBadge) return;
      const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);
      if (pads.length) {
        els.gamepadBadge.textContent = `Controle conectado: ${pads[0].id.slice(0, 34)}`;
        els.gamepadBadge.className = "pill pill-green";
      } else {
        els.gamepadBadge.textContent = "Gamepad USB/BT: pronto (plug-and-play)";
        els.gamepadBadge.className = "pill";
      }
    };
    window.addEventListener("gamepadconnected", updatePad);
    window.addEventListener("gamepaddisconnected", updatePad);
    updatePad();
    window.addEventListener("beforeunload", () => { if (nostalInstance && Vault()) syncMemcardToVault(true); });
  }

  function mount(elements) {
    els = elements || {};
    if (els.localModBtn) els.localModBtn.addEventListener("click", () => bootFromLocalSlot("mod"));
    if (els.localOrigBtn) els.localOrigBtn.addEventListener("click", () => bootFromLocalSlot("orig"));
    if (els.vaultPlayBtn) els.vaultPlayBtn.addEventListener("click", bootFromVault);
    if (els.vaultClearBtn) {
      els.vaultClearBtn.addEventListener("click", async () => {
        if (Vault()) await Vault().clearDisc();
        await refreshVaultBanner();
        setStatus("Cofre de disco limpo.", "info");
      });
    }
    if (els.fsPickerBtn) {
      if (typeof window.showOpenFilePicker === "function") {
        els.fsPickerBtn.addEventListener("click", async () => {
          try {
            const handles = await window.showOpenFilePicker({
              multiple: true,
              types: [{ description: "Discos PS1 (.chd, .cue, .bin, .pbp, .iso)", accept: { "application/octet-stream": [".chd", ".cue", ".bin", ".pbp", ".iso"] } }],
            });
            const files = [];
            for (const h of handles) files.push(await h.getFile());
            await handleSelectedFiles(files, handles);
          } catch (err) {
            if (err && err.name !== "AbortError") setStatus(`Erro: ${err.message}`, "error");
          }
        });
      } else { els.fsPickerBtn.style.display = "none"; }
    }
    if (els.romInput) {
      els.romInput.addEventListener("change", (e) => {
        if (e.target.files?.length) { handleSelectedFiles(e.target.files); e.target.value = ""; }
      });
    }
    if (els.biosInput) {
      els.biosInput.addEventListener("change", async (e) => {
        const f = e.target.files?.[0];
        if (!f || !Inspector()) return;
        const res = await Inspector().inspectBiosFile(f);
        if (!res.ok) { setStatus(res.error, "error"); return; }
        pendingUserBios = { fileName: f.name, blob: f, kind: res.kind, label: res.label };
        if (els.biosLabel) els.biosLabel.textContent = `BIOS Pronta: ${res.label}`;
        if (Vault()) await Vault().saveBios(f, res).catch(() => {});
        setStatus(`BIOS verificada: ${res.label}`, "ok");
      });
    }
    if (els.biosClearBtn) {
      els.biosClearBtn.addEventListener("click", async () => {
        pendingUserBios = null;
        if (Vault()) await Vault().clearBios();
        if (els.biosLabel) els.biosLabel.textContent = "BIOS Padrão: OpenBIOS (PCSX-Redux · Licença MIT · 512 KiB)";
        setStatus("Usando OpenBIOS MIT padrão.", "info");
      });
    }
    if (els.dropzone) {
      els.dropzone.addEventListener("dragover", (e) => { e.preventDefault(); els.dropzone.classList.add("drag-over"); });
      els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("drag-over"));
      els.dropzone.addEventListener("drop", (e) => {
        e.preventDefault(); els.dropzone.classList.remove("drag-over");
        if (e.dataTransfer?.files?.length) handleSelectedFiles(e.dataTransfer.files);
      });
    }
    if (els.remoteRomInput && Vault()) {
      const cfg = Vault().getRemoteConfig();
      const params = new URLSearchParams(root.location.search);
      const urlParamRom = params.get("romUrl") || params.get("rom") || "";
      const urlParamBios = params.get("biosUrl") || "";
      els.remoteRomInput.value = urlParamRom || cfg.romUrl || "";
      if (els.remoteBiosInput) els.remoteBiosInput.value = urlParamBios || cfg.biosUrl || "";
      if (urlParamRom) {
        Vault().setRemoteConfig(urlParamRom, urlParamBios || cfg.biosUrl || "");
        if (els.remoteDetails) els.remoteDetails.open = true;
      }
      els.remoteRomInput.addEventListener("input", refreshRemoteBanner);
    }
    const triggerRemoteBoot = () => bootFromRemoteUrl(els.remoteRomInput?.value || "", els.remoteBiosInput?.value || "");
    if (els.remoteLoadBtn) els.remoteLoadBtn.addEventListener("click", triggerRemoteBoot);
    if (els.remoteBannerBootBtn) els.remoteBannerBootBtn.addEventListener("click", triggerRemoteBoot);
    if (els.remoteBannerClearBtn) {
      els.remoteBannerClearBtn.addEventListener("click", () => {
        userClearedRemote = true;
        if (els.remoteRomInput) els.remoteRomInput.value = "";
        if (els.remoteBiosInput) els.remoteBiosInput.value = "";
        if (Vault()) Vault().setRemoteConfig("", "");
        refreshRemoteBanner();
        setStatus("URL de backup remoto removida.", "info");
      });
    }
    if (els.copyRemoteLinkBtn) {
      els.copyRemoteLinkBtn.addEventListener("click", async () => {
        const link = buildShareableRemoteLink(els.remoteRomInput?.value || "", els.remoteBiosInput?.value || "");
        if (!link) { setStatus("Cole primeiro a URL HTTPS do seu Worker (.chd) acima.", "warn"); return; }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(link);
            setStatus("Link 1-Clique copiado! Salve nos seus favoritos privados.", "ok");
          } else {
            setStatus(`Link 1-Clique: ${link}`, "ok");
          }
        } catch (_) {
          setStatus(`Link 1-Clique: ${link}`, "ok");
        }
      });
    }
    if (els.pauseBtn) {
      els.pauseBtn.addEventListener("click", () => {
        if (!nostalInstance) return;
        if (isPaused) { nostalInstance.resume(); isPaused = false; setStatus(`Retomado: ${activeDiscSummary}`, "ok"); }
        else { nostalInstance.pause(); isPaused = true; syncMemcardToVault(true); setStatus("PlayStation 1 pausado.", "info"); }
        updateToolbarState(true);
      });
    }
    if (els.resetBtn) {
      els.resetBtn.addEventListener("click", async () => {
        if (!nostalInstance) return;
        await syncMemcardToVault(true);
        nostalInstance.restart(); isPaused = false; updateToolbarState(true);
        setStatus("PlayStation 1 reiniciado.", "info");
      });
    }
    if (els.stopBtn) els.stopBtn.addEventListener("click", () => shutdown(true));
    if (els.muteBtn) {
      els.muteBtn.addEventListener("click", () => {
        if (!nostalInstance) return;
        try { nostalInstance.sendCommand("MUTE"); } catch (_) {}
        isMuted = !isMuted; updateToolbarState(true);
      });
    }
    if (els.fsBtn) {
      els.fsBtn.addEventListener("click", () => {
        const t = els.stageWrap || activeCanvas;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (t && t.requestFullscreen) t.requestFullscreen().catch(() => {});
      });
    }
    if (els.biosModeSelect) els.biosModeSelect.addEventListener("change", (e) => { biosPreference = e.target.value; });
    if (els.padTypeSelect) els.padTypeSelect.addEventListener("change", (e) => { padType = e.target.value; updateTelemetryHud(); });
    if (els.keyPresetSelect) els.keyPresetSelect.addEventListener("change", (e) => { keyPreset = e.target.value; });
    if (els.videoFilterSelect) els.videoFilterSelect.addEventListener("change", (e) => { videoFilter = e.target.value; applyStageVisualSettings(); });
    if (els.aspectSelect) els.aspectSelect.addEventListener("change", (e) => { aspectMode = e.target.value; applyStageVisualSettings(); });
    if (els.touchToggleBtn) {
      els.touchToggleBtn.addEventListener("click", () => {
        touchMode = touchMode === "auto" ? "on" : (touchMode === "on" ? "off" : "auto");
        els.touchToggleBtn.textContent = touchMode === "auto" ? "Touch: Auto" : (touchMode === "on" ? "Touch: On" : "Touch: Off");
        applyStageVisualSettings();
      });
    }
    if (els.mcExportBtn) {
      els.mcExportBtn.addEventListener("click", async () => {
        let blob = nostalInstance ? await syncMemcardToVault(false) : null;
        if (!blob && Vault()) { const mc = await Vault().loadMemcard(); if (mc) blob = mc.blob; }
        if (!blob) blob = new Blob([new Uint8Array(131072)], { type: "application/octet-stream" });
        downloadBlobFile(blob, "THPS2_Mod_SLUS01066_Card1.mcr");
        setStatus(`Memory Card exportado (${fmtSize(blob.size)} · compatível com DuckStation/PS1).`, "ok");
      });
    }
    if (els.mcImportInput) {
      els.mcImportInput.addEventListener("change", async (e) => {
        const f = e.target.files?.[0];
        if (!f || !Vault()) return;
        const size = await Vault().saveMemcard(f, activeGameName);
        lastMemcardBytes = null; await refreshMemcardBadge();
        setStatus(`Memory Card "${f.name}" importado (${fmtSize(size)}).`, "ok");
        e.target.value = "";
      });
    }
    if (els.stateSlotsWrap) {
      els.stateSlotsWrap.addEventListener("click", async (e) => {
        const saveBtn = e.target.closest("[data-state-save]");
        const loadBtn = e.target.closest("[data-state-load]");
        const expBtn = e.target.closest("[data-state-export]");
        if (saveBtn && nostalInstance && Vault()) {
          const slot = Number(saveBtn.dataset.stateSave);
          saveBtn.disabled = true;
          try {
            await saveStateToSlot(slot);
          } catch (err) {
            setStatus(`Erro Slot ${slot}: ${err.message}`, "error");
          } finally {
            saveBtn.disabled = !nostalInstance;
          }
        } else if (loadBtn && nostalInstance && Vault()) {
          const slot = Number(loadBtn.dataset.stateLoad);
          try {
            await loadStateFromSlot(slot);
          } catch (err) { setStatus(`Erro ao carregar Slot ${slot}: ${err.message}`, "error"); }
        } else if (expBtn && Vault()) {
          const slot = Number(expBtn.dataset.stateExport);
          const rec = await Vault().loadStateSlot(slot);
          if (rec) downloadBlobFile(rec.blob, `THPS2_Mod_Slot${slot}.state`);
        }
      });
    }
    if (els.stateImportInput) {
      els.stateImportInput.addEventListener("change", async (e) => {
        const f = e.target.files?.[0];
        if (!f || !nostalInstance) return;
        try { await nostalInstance.loadState(f); setStatus(`Save State "${f.name}" carregado!`, "ok"); }
        catch (err) { setStatus(`Erro ao carregar .state: ${err.message}`, "error"); }
        e.target.value = "";
      });
    }

    wireTouchOverlay();
    wireGlobalHelpers();
    updateToolbarState(false);
    updateTelemetryHud();
    applyStageVisualSettings();
    localProbePromise = probeLocalServer();
    cloudProbePromise = probeCloudRomConfig();
    refreshVaultBanner();
    refreshRemoteBanner();
    refreshMemcardBadge();
    refreshStateSlotsUI();
  }

  root.PSXEmulatorBridge = {
    mount, shutdown, quickPlay, bootFromLocalSlot, bootFromVault, bootFromRemoteUrl, buildShareableRemoteLink, handleSelectedFiles, syncMemcardToVault,
    saveStateToSlot, loadStateFromSlot,
    getStatus: () => ({
      running: Boolean(nostalInstance), paused: isPaused, booting: isBooting,
      localAvailable: Boolean(localInfo && localInfo.available),
      runtimeMode, activeBiosLabel, activeGameName, fps: fpsCounter.value,
      canvasSize: activeCanvas ? { width: activeCanvas.width, height: activeCanvas.height } : null,
    }),
  };
})(typeof window !== "undefined" ? window : globalThis);
