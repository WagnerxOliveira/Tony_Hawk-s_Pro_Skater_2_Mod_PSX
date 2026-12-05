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

  const TOUCH_STICK_KEY = "thps2_psx_touch_stick_v1";

  let els = {};
  let localInfo = null;
  let cloudRomInfo = null;
  let romManifestInfo = null;
  let localProbePromise = null;
  let cloudProbePromise = null;
  let romManifestProbePromise = null;
  let refreshProbesInFlight = null;
  let userClearedRemote = false;
  let userCustomRemoteUrl = false;
  let nostalInstance = null;
  let activeCanvas = null;
  let activeGameName = "THPS2_MOD";
  let activeDiscSummary = "";
  let activeDiscRomVersion = "";
  let activeDiscChdSha1 = "";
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
  let touchStickMode = "dpad"; // "dpad" | "analog"
  let isTouchDevice = false;
  let isFullscreenActive = false;
  let isPseudoFullscreen = false;
  let isCssLandscape = false;
  let isScreenLocked = false;
  let lockHistoryPushed = false;
  let slot1HasState = false;
  let wakeLockSentinel = null;
  let uiIdleTimer = null;
  let stageToastTimer = null;
  let cachedScriptPromise = null;
  let lastMemcardBytes = null;
  let pendingUserBios = null;

  const Vault = () => root.PSXStorageVault;
  const Inspector = () => root.PSXDiscInspector;
  const Sanitize = () => root.THPS2Sanitize;
  const fmtSize = (b) => (Inspector() ? Inspector().fmtBytes(b) : `${(b / 1048576).toFixed(2)} MiB`);
  const esc = (s) => (Sanitize() ? Sanitize().escapeHtml(s) : String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  const safeRemoteUrl = (u) => (Sanitize() ? Sanitize().safeUrl(u, { requireHttpsOrLocal: true }) : "");
  const safeThumbDataUrl = (u) => (Sanitize() ? Sanitize().safeUrl(u, { allowRelative: false, allowHttps: false, allowHttp: false, allowDataImage: true }) : "");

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
    if (Sanitize() && typeof Sanitize().sanitizeToFragment === "function") {
      els.diagBox.replaceChildren(Sanitize().sanitizeToFragment(html));
    } else {
      els.diagBox.textContent = String(html);
    }
  }

  function updateToolbarState(running) {
    const dis = (el, v) => { if (el) el.disabled = v; };
    const locked = isScreenLocked;
    dis(els.pauseBtn, !running || locked);
    dis(els.resetBtn, !running || locked);
    dis(els.stopBtn, !running || locked);
    dis(els.fsBtn, !running || locked);
    dis(els.muteBtn, !running || locked);
    dis(els.quickSaveBtn, !running);
    dis(els.quickLoadBtn, !running || !slot1HasState);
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

  function detectTouchDevice() {
    try {
      const p = new URLSearchParams(root.location.search);
      if (p.get("qaTouch") === "1") return true;
      if (p.get("qaTouch") === "0") return false;
    } catch (_) {}
    const coarse = typeof root.matchMedia === "function" && root.matchMedia("(pointer: coarse)").matches;
    const noHover = typeof root.matchMedia === "function" && root.matchMedia("(hover: none)").matches;
    const ua = (root.navigator && root.navigator.userAgent) || "";
    const platform = (root.navigator && root.navigator.platform) || "";
    const touchPoints = (root.navigator && root.navigator.maxTouchPoints) || 0;
    const isIpadDesktopMode = platform === "MacIntel" && touchPoints > 1;
    const mobileUa = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua);
    return Boolean((coarse && noHover) || (coarse && touchPoints > 0) || (mobileUa && touchPoints > 0) || isIpadDesktopMode);
  }

  function isNativeFullscreenElement(el) {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
    return Boolean(fsEl && (!el || fsEl === el));
  }

  function showStageToast(message, durationMs = 2000) {
    if (!els.stageToast) return;
    els.stageToast.textContent = message;
    els.stageToast.classList.add("visible");
    if (stageToastTimer) clearTimeout(stageToastTimer);
    stageToastTimer = setTimeout(() => {
      if (els.stageToast) els.stageToast.classList.remove("visible");
    }, durationMs);
  }

  function bumpUiActivity() {
    if (!els.stageWrap) return;
    els.stageWrap.classList.remove("is-ui-idle");
    if (uiIdleTimer) clearTimeout(uiIdleTimer);
    if (isTouchDevice && (nostalInstance || isFullscreenActive || isScreenLocked)) {
      uiIdleTimer = setTimeout(() => {
        if (els.stageWrap && isTouchDevice && (nostalInstance || isFullscreenActive || isScreenLocked)) {
          els.stageWrap.classList.add("is-ui-idle");
        }
      }, 3000);
    }
  }

  function syncMobileLandscapeOrientation() {
    if (!isFullscreenActive || !isTouchDevice) {
      isCssLandscape = false;
      return;
    }
    isCssLandscape = root.innerHeight > root.innerWidth;
  }

  function syncViewportControls() {
    isTouchDevice = detectTouchDevice();
    syncMobileLandscapeOrientation();
    const running = Boolean(nostalInstance || isBooting);

    if (els.stageWrap) {
      els.stageWrap.classList.toggle("is-touch-device", isTouchDevice);
      els.stageWrap.classList.toggle("is-fullscreen", isFullscreenActive);
      els.stageWrap.classList.toggle("is-pseudo-fullscreen", isPseudoFullscreen);
      els.stageWrap.classList.toggle("is-css-landscape", isCssLandscape);
      els.stageWrap.classList.toggle("is-screen-locked", isScreenLocked);
      if (!isFullscreenActive && !isScreenLocked && !running) {
        els.stageWrap.classList.remove("is-ui-idle");
      }
    }
    if (els.touchLayer) {
      els.touchLayer.dataset.touchStick = touchStickMode;
    }
    if (document.body) {
      document.body.classList.toggle("psx-touch-device", isTouchDevice);
      document.body.classList.toggle("psx-touch-running", isTouchDevice && running);
      document.body.classList.toggle("psx-immersive", isFullscreenActive);
      document.body.classList.toggle("psx-screen-locked", isScreenLocked);
    }
    if (els.stageFsBtn) {
      els.stageFsBtn.setAttribute("aria-pressed", isFullscreenActive ? "true" : "false");
      els.stageFsBtn.setAttribute("aria-label", isFullscreenActive ? "Sair da tela cheia" : "Tela cheia horizontal");
      els.stageFsBtn.title = isFullscreenActive ? "Sair da tela cheia" : "Tela cheia horizontal";
    }
    if (els.stageFsIcon) {
      els.stageFsIcon.textContent = isFullscreenActive ? "\u2715" : "\u26F6";
    }
    if (els.screenLockBtn) {
      els.screenLockBtn.setAttribute("aria-pressed", isScreenLocked ? "true" : "false");
      els.screenLockBtn.setAttribute("aria-label", isScreenLocked ? "Destravar tela" : "Travar tela cheia");
      els.screenLockBtn.title = isScreenLocked ? "Toque para destravar a tela" : "Travar tela (impede saída acidental)";
    }
    if (els.screenLockIcon) {
      els.screenLockIcon.textContent = isScreenLocked ? "\uD83D\uDD12" : "\uD83D\uDD13";
    }
    updateToolbarState(Boolean(nostalInstance));
  }

  async function requestWakeLockSafe() {
    try {
      if (root.navigator && root.navigator.wakeLock && typeof root.navigator.wakeLock.request === "function") {
        wakeLockSentinel = await root.navigator.wakeLock.request("screen");
        wakeLockSentinel.addEventListener("release", () => { wakeLockSentinel = null; });
      }
    } catch (_) {}
  }

  function releaseWakeLockSafe() {
    try {
      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch(() => {});
        wakeLockSentinel = null;
      }
    } catch (_) {}
  }

  function promiseWithTimeout(p, ms = 350) {
    return Promise.race([
      Promise.resolve(p).then(() => true).catch(() => false),
      new Promise((resolve) => setTimeout(() => resolve(false), ms)),
    ]);
  }

  async function enterFullscreen() {
    const target = els.stageWrap || activeCanvas;
    if (!target) return;
    isTouchDevice = detectTouchDevice();
    let nativeOk = false;

    const reqFn = target.requestFullscreen || target.webkitRequestFullscreen;
    if (typeof reqFn === "function") {
      try {
        const res = reqFn.call(target, { navigationUI: "hide" });
        if (res && typeof res.then === "function") await promiseWithTimeout(res, 350);
        nativeOk = isNativeFullscreenElement(target);
      } catch (_) {
        try {
          const res2 = reqFn.call(target);
          if (res2 && typeof res2.then === "function") await promiseWithTimeout(res2, 300);
          nativeOk = isNativeFullscreenElement(target);
        } catch (_) {
          nativeOk = false;
        }
      }
    }

    isFullscreenActive = true;
    isPseudoFullscreen = !nativeOk;

    // Mobile & Tablet: automatically rotate horizontally to landscape upon tapping fullscreen!
    if (isTouchDevice) {
      try {
        if (root.screen && root.screen.orientation && typeof root.screen.orientation.lock === "function") {
          await promiseWithTimeout(root.screen.orientation.lock("landscape"), 300);
        }
      } catch (_) {
        // Gracefully handled by .is-css-landscape 90deg fallback when viewport stays portrait
      }
      await promiseWithTimeout(requestWakeLockSafe(), 200);
    }

    syncViewportControls();
    bumpUiActivity();
    if (typeof root.requestAnimationFrame === "function") {
      root.requestAnimationFrame(() => { try { root.dispatchEvent(new Event("resize")); } catch (_) {} });
    }
    if (!isTouchDevice && activeCanvas) {
      try { activeCanvas.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  async function exitFullscreen(force = false) {
    if (isScreenLocked && !force) {
      bumpUiActivity();
      showStageToast("Tela travada — toque no cadeado para destravar", 2400);
      return false;
    }

    if (isNativeFullscreenElement()) {
      try {
        const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        if (typeof exitFn === "function") {
          const res = exitFn.call(document);
          if (res && typeof res.then === "function") await promiseWithTimeout(res, 300);
        }
      } catch (_) {}
    }

    isFullscreenActive = false;
    isPseudoFullscreen = false;
    isCssLandscape = false;

    try {
      if (root.screen && root.screen.orientation && typeof root.screen.orientation.unlock === "function") {
        root.screen.orientation.unlock();
      }
    } catch (_) {}
    try {
      if (root.navigator && root.navigator.keyboard && typeof root.navigator.keyboard.unlock === "function") {
        root.navigator.keyboard.unlock();
      }
    } catch (_) {}

    releaseWakeLockSafe();
    syncViewportControls();
    if (typeof root.requestAnimationFrame === "function") {
      root.requestAnimationFrame(() => { try { root.dispatchEvent(new Event("resize")); } catch (_) {} });
    }
    return true;
  }

  async function toggleFullscreen() {
    if (isFullscreenActive) return exitFullscreen(false);
    await enterFullscreen();
    return true;
  }

  function setScreenLock(locked, silent = false) {
    const next = Boolean(locked);
    if (next === isScreenLocked) return isScreenLocked;
    isScreenLocked = next;

    if (isScreenLocked) {
      if (!lockHistoryPushed) {
        try {
          root.history.pushState({ psxScreenLock: true }, "", root.location.href);
          lockHistoryPushed = true;
        } catch (_) {}
      }
      try {
        if (isFullscreenActive && root.navigator && root.navigator.keyboard && typeof root.navigator.keyboard.lock === "function") {
          root.navigator.keyboard.lock(["Escape"]).catch(() => {});
        }
      } catch (_) {}
      requestWakeLockSafe();
      syncViewportControls();
      bumpUiActivity();
      if (!silent) showStageToast("Tela travada · Toque no cadeado para destravar", 2500);
    } else {
      try {
        if (root.navigator && root.navigator.keyboard && typeof root.navigator.keyboard.unlock === "function") {
          root.navigator.keyboard.unlock();
        }
      } catch (_) {}
      if (lockHistoryPushed) {
        lockHistoryPushed = false;
        try {
          if (root.history.state && root.history.state.psxScreenLock) root.history.back();
        } catch (_) {}
      }
      if (!isFullscreenActive) releaseWakeLockSafe();
      syncViewportControls();
      bumpUiActivity();
      if (!silent) showStageToast("Tela destravada", 1800);
    }
    return isScreenLocked;
  }

  function setTouchStickMode(mode) {
    touchStickMode = mode === "analog" ? "analog" : "dpad";
    try {
      if (root.localStorage) root.localStorage.setItem(TOUCH_STICK_KEY, touchStickMode);
    } catch (_) {}
    if (els.touchStickSelect && els.touchStickSelect.value !== touchStickMode) {
      els.touchStickSelect.value = touchStickMode;
    }
    if (els.touchLayer) els.touchLayer.dataset.touchStick = touchStickMode;
  }

  function applyStageVisualSettings() {
    if (!els.stageWrap) return;
    els.stageWrap.classList.toggle("aspect-wide", aspectMode === "16:9");
    els.stageWrap.classList.toggle("filter-smooth", videoFilter === "smooth");
    els.stageWrap.classList.toggle("filter-crt", videoFilter === "crt");
    syncViewportControls();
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

  const SLICE_READ_BYTES = 8 * 1024 * 1024; // 8 MiB chunked reads (immune to Chromium >500 MiB Blob.arrayBuffer() NotReadableError)

  async function fetchUint8WithProgress(url, label, fetchOpts = {}) {
    const resp = await fetch(url, Object.assign({ cache: "no-store" }, fetchOpts));
    if (!resp.ok) throw new Error(`HTTP ${resp.status} ao carregar ${label || url}`);
    const total = Number(resp.headers.get("Content-Length") || 0);
    if (!resp.body || typeof resp.body.getReader !== "function") {
      const u8 = new Uint8Array(await resp.arrayBuffer());
      setProgress(100, `${label}: ${fmtSize(u8.byteLength)}`);
      return u8;
    }
    const reader = resp.body.getReader();
    let received = 0, lastPaint = 0;
    const t0 = performance.now();
    // Pre-allocate exact contiguous Uint8Array when Content-Length is known (zero >500 MiB Blob creation!)
    let target = total > 0 ? new Uint8Array(total) : null;
    const dynChunks = total > 0 ? null : [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      if (target) {
        if (received + value.byteLength > target.byteLength) {
          const grown = new Uint8Array(Math.max(received + value.byteLength, Math.ceil(target.byteLength * 1.25)));
          grown.set(target.subarray(0, received), 0);
          target = grown;
        }
        target.set(value, received);
      } else {
        dynChunks.push(value);
      }
      received += value.byteLength;
      const now = performance.now();
      if (total > 0 && (now - lastPaint >= 120 || received >= total)) {
        lastPaint = now;
        const pct = Math.min(100, (received / total) * 100);
        const mbps = (received / 1048576) / Math.max(0.05, (now - t0) / 1000);
        setProgress(pct, `Carregando ${label}: ${fmtSize(received)} / ${fmtSize(total)} (${mbps.toFixed(1)} MiB/s)`);
      }
    }
    if (total > 0 && received < total) {
      throw new Error(`Download incompleto de ${label} (${fmtSize(received)} de ${fmtSize(total)}).`);
    }
    if (target) {
      return received === target.byteLength ? target : target.subarray(0, received);
    }
    const merged = new Uint8Array(received);
    let off = 0;
    for (const c of dynChunks) { merged.set(c, off); off += c.byteLength; }
    return merged;
  }

  async function fetchBlobWithProgress(url, label, fetchOpts = {}) {
    const u8 = await fetchUint8WithProgress(url, label, fetchOpts);
    return new Blob([u8], { type: "application/octet-stream" });
  }

  async function entryToUint8Chunked(entry, onProgress = null) {
    if (!entry) return new Uint8Array(0);
    if (entry.bytes instanceof Uint8Array) return entry.bytes;
    const blob = entry.blob;
    if (!blob) return new Uint8Array(0);
    const total = Number(blob.size || 0);
    if (total === 0) return new Uint8Array(0);
    if (total <= SLICE_READ_BYTES) {
      return new Uint8Array(await blob.arrayBuffer());
    }
    const out = new Uint8Array(total);
    let offset = 0;
    let lastPaint = 0;
    const t0 = performance.now();
    while (offset < total) {
      const end = Math.min(total, offset + SLICE_READ_BYTES);
      const part = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
      out.set(part, offset);
      offset = end;
      const now = performance.now();
      if (onProgress && (now - lastPaint >= 140 || offset >= total)) {
        lastPaint = now;
        const mbps = (offset / 1048576) / Math.max(0.05, (now - t0) / 1000);
        onProgress((offset / total) * 100, offset, total, mbps);
      }
    }
    return out;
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

  function isStateCompatibleWithActiveDisc(slotRec) {
    if (!slotRec || !slotRec.exists) return false;
    if (!nostalInstance) return true;
    const isModActive = Boolean(activeDiscChdSha1 || activeDiscRomVersion || /thps2_mod/i.test(activeGameName));
    if (!isModActive) return true;
    const slotSha1 = String(slotRec.chdSha1 || "").toLowerCase();
    const slotVer = String(slotRec.romVersion || "");
    if (activeDiscChdSha1) {
      return Boolean(slotSha1 && slotSha1 === activeDiscChdSha1);
    }
    if (activeDiscRomVersion) {
      return Boolean(slotVer && slotVer === activeDiscRomVersion);
    }
    return true;
  }

  async function refreshStateSlotsUI() {
    if (!Vault()) return;
    const slots = await Vault().listStateSlots().catch(() => []);
    const s1 = slots.find((x) => x.slot === 1);
    const running = Boolean(nostalInstance);
    slot1HasState = Boolean(s1 && s1.exists && isStateCompatibleWithActiveDisc(s1));
    updateToolbarState(running);
    if (!els.stateSlotsWrap) return;
    els.stateSlotsWrap.innerHTML = slots.map((s) => {
      const compat = isStateCompatibleWithActiveDisc(s);
      const staleWhileRunning = Boolean(running && s.exists && !compat);
      const timeStr = s.exists && s.savedAt
        ? new Date(s.savedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "Vazio";
      const verWarn = staleWhileRunning ? ` · \u26A0 Build anterior (use Memory Card)` : "";
      const cleanThumb = s.thumbnail ? safeThumbDataUrl(s.thumbnail) : "";
      const thumb = cleanThumb
        ? `<img src="${esc(cleanThumb)}" alt="Slot ${s.slot}" class="state-thumb" />`
        : `<div class="state-thumb state-thumb-empty">Slot ${s.slot}</div>`;
      const loadTitle = staleWhileRunning
        ? "Save State gravado em uma versão anterior do Mod (restauraria código antigo na RAM). Use o Memory Card 1 dentro do jogo e salve um novo estado!"
        : "";
      return `
        <div class="state-slot-card">
          ${thumb}
          <div class="state-slot-meta">
            <strong>Slot ${s.slot}</strong>
            <span class="mono">${timeStr}${s.exists ? ` · ${fmtSize(s.size)}${verWarn}` : ""}</span>
          </div>
          <div class="state-slot-actions">
            <button class="btn btn-sm btn-primary" data-state-save="${s.slot}" ${running ? "" : "disabled"}>Salvar</button>
            <button class="btn btn-sm btn-cyan" data-state-load="${s.slot}" data-has-state="${s.exists && compat ? "1" : "0"}" ${running && s.exists && compat ? "" : "disabled"} ${loadTitle ? `title="${esc(loadTitle)}"` : ""}>Carregar</button>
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
    const meta = await Vault().saveStateSlot(slot, stateBlob, thumb, activeGameName, {
      romVersion: activeDiscRomVersion,
      chdSha1: activeDiscChdSha1,
    });
    await refreshStateSlotsUI();
    setStatus(`Save State salvo no Slot ${slot} (${fmtSize(stateBlob.size)}).`, "ok");
    return meta;
  }

  async function loadStateFromSlot(slot, opts = {}) {
    if (!nostalInstance || !Vault()) throw new Error("Emulador não está em execução.");
    ensureStatesDirInEmscripten(nostalInstance);
    const rec = await Vault().loadStateSlot(slot);
    if (!rec || !rec.blob) throw new Error(`Slot ${slot} vazio.`);
    if (!opts.force && !isStateCompatibleWithActiveDisc({ ...rec, exists: true })) {
      throw new Error(
        `Slot ${slot} pertence a uma versão anterior do Mod (restauraria a RAM antiga sobre o disco novo). Carregue seu progresso pelo Memory Card 1 dentro do jogo e salve um novo estado!`
      );
    }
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
    activeDiscRomVersion = "";
    activeDiscChdSha1 = "";
    isPaused = false; isMuted = false; isBooting = false;
    if (isScreenLocked) setScreenLock(false, true);
    if (isFullscreenActive) await exitFullscreen(true);
    root.__PSX_EMULATOR_ACTIVE = false;
    if (document.body) {
      document.body.classList.remove("psx-running", "psx-touch-running", "psx-immersive", "psx-screen-locked");
    }
    setProgress(-1);
    syncViewportControls();
    updateTelemetryHud();
    if (els.stageWrap) els.stageWrap.style.display = "none";
    if (keepSetupVisible && els.setupBox) els.setupBox.style.display = "grid";
    if (keepSetupVisible) {
      if (els.localBanner && localInfo && localInfo.available) els.localBanner.style.display = "flex";
      refreshVaultBanner();
      refreshRemoteBanner();
      refreshStateSlotsUI();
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

      setProgress(30, "Resolvendo BIOS PlayStation 1...");
      const biosInfo = await resolveBiosForLaunch(meta.explicitBios || pendingUserBios);

      setProgress(45, "Carregando Memory Card Slot 1 (128 KiB)...");
      let savedSramBlob = null;
      if (Vault()) {
        const mc = await Vault().loadMemcard().catch(() => null);
        if (mc && mc.blob) { savedSramBlob = mc.blob; lastMemcardBytes = mc.bytes; }
      }

      // Prepare contiguous Uint8Array buffers in 8 MiB slices (avoids Chromium >500 MiB Blob.arrayBuffer() NotReadableError
      // and transfers zero-copy ownership into Emscripten MEMFS via canOwn=true, saving ~1.8 GiB of duplicate JS heap!)
      const preparedEntries = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const u8 = await entryToUint8Chunked(e, (pct, rec, tot, mbps) => {
          setProgress(48 + pct * 0.36, `Montando ${e.fileName} na RAM WASM: ${fmtSize(rec)} / ${fmtSize(tot)} (${mbps.toFixed(1)} MiB/s)`);
        });
        preparedEntries.push({ fileName: e.fileName, bytes: u8 });
      }

      let detectedSha1 = String(meta.chdSha1 || "").toLowerCase();
      if (!detectedSha1 && preparedEntries[0] && /\.chd$/i.test(preparedEntries[0].fileName) && Vault() && typeof Vault().parseChdHeaderBytes === "function") {
        const hdr = Vault().parseChdHeaderBytes(preparedEntries[0].bytes);
        if (hdr && hdr.chdSha1) detectedSha1 = String(hdr.chdSha1).toLowerCase();
      }
      activeDiscChdSha1 = detectedSha1;
      activeDiscRomVersion = String(meta.romVersion || getAuthoritativeRomManifest()?.romVersion || "");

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
      const romPlaceholders = preparedEntries.map((e) => ({ fileName: e.fileName, fileContent: new Uint8Array(0) }));

      setProgress(86, `Montando disco ${activeGameName} no PlayStation 1...`);
      const launchOpts = {
        element: canvas,
        size: { width: 640, height: 480 },
        style: { width: "100%", height: "100%", display: "block" },
        core: "pcsx_rearmed",
        rom: romPlaceholders.length === 1 ? romPlaceholders[0] : romPlaceholders,
        beforeLaunch: async (inst) => {
          const FS = inst && typeof inst.getEmscriptenFS === "function" ? inst.getEmscriptenFS() : null;
          if (!FS || typeof FS.createDataFile !== "function") return;
          const contentDir = "/home/web_user/retroarch/userdata/content";
          if (typeof FS.mkdirTree === "function") FS.mkdirTree(contentDir);
          for (const item of preparedEntries) {
            if (!item.bytes) continue;
            try { FS.unlink(`${contentDir}/${item.fileName}`); } catch (_) {}
            FS.createDataFile(contentDir, item.fileName, item.bytes, true, false, true);
            item.bytes = null; // hand off sole reference to Emscripten MEMFS
          }
        },
        retroarchConfig: Object.assign({
          video_smooth: videoFilter === "smooth",
          audio_enable: true,
          audio_mute_enable: false,
          input_autodetect_enable: true,
          input_player1_l_x_minus: "num4",
          input_player1_l_x_plus: "num6",
          input_player1_l_y_minus: "num8",
          input_player1_l_y_plus: "num2",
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
      setStatus(`Rodando REAL: ${activeDiscSummary} · ${biosInfo.label} · Clique na tela e pressione Enter (Start) ou Z (Ollie/×).`, "ok");
      syncViewportControls();
      updateTelemetryHud();
      startFpsLoop();
      bumpUiActivity();
      await refreshStateSlotsUI();
      refreshMemcardBadge();
      if (!isTouchDevice) {
        try { canvas.focus({ preventScroll: true }); } catch (_) {}
      }
      sramTimer = setInterval(() => { if (nostalInstance && !isPaused) syncMemcardToVault(true); }, 8000);
    } catch (err) {
      isBooting = false;
      activeDiscRomVersion = "";
      activeDiscChdSha1 = "";
      root.__PSX_EMULATOR_ACTIVE = false;
      if (document.body) document.body.classList.remove("psx-running", "psx-touch-running", "psx-immersive");
      setProgress(-1);
      setStatus(`Erro ao iniciar PlayStation 1: ${err.message || err}`, "error");
      if (els.stageWrap) els.stageWrap.style.display = "none";
      if (els.setupBox) els.setupBox.style.display = "grid";
      syncViewportControls();
    }
  }

  async function bootFromLocalSlot(slotId = "mod") {
    await refreshDiscoveryProbes();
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
        const bytes = await fetchUint8WithProgress(f.url, f.name);
        fetched.push({ fileName: f.name, bytes, size: bytes.byteLength });
      }
      // Keep OPFS Vault clean if an older Mod CHD was previously cached on this origin
      if (slotId === "mod" && Vault()) {
        const discMeta = await Vault().getDiscMeta().catch(() => null);
        if (discMeta && isManagedModDisc(discMeta)) {
          const localSha1 = String(slot.chdSha1 || localInfo?.romManifest?.chdSha1 || "").toLowerCase();
          const cachedSha1 = String(discMeta.chdSha1 || "").toLowerCase();
          if (discMeta.totalBytes !== slot.primary_rom.size || (localSha1 && cachedSha1 && localSha1 !== cachedSha1)) {
            await Vault().clearDisc().catch(() => {});
          }
        }
      }
      await launchDiscEntries(fetched, {
        gameName: slot.primary_rom.name.replace(/\.[^.]+$/i, ""),
        summary: `${slot.label} (${slot.launch_mode.toUpperCase()} · ${fmtSize(slot.primary_rom.size)})`,
        romVersion: slot.romVersion || localInfo?.romManifest?.romVersion || "",
        chdSha1: slot.chdSha1 || localInfo?.romManifest?.chdSha1 || "",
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
      setDiag(`<strong class="diag-err">Disco incompatível:</strong> ${esc(result.error)}`);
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
      `<div><strong class="diag-ok">Disco Verificado:</strong> ${esc(result.summary)}</div>`,
      `<div class="mono diag-line">Serial: ${esc(result.meta?.bootSerial || "SLUS-01066")} · Modo: ${esc(result.mode)}</div>`,
      ...(result.warnings || []).map((w) => `<div class="diag-warn">&bull; ${esc(w)}</div>`),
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

  function getAuthoritativeRomManifest() {
    if (cloudRomInfo && (cloudRomInfo.expectedBytes || cloudRomInfo.chdSha1 || cloudRomInfo.romVersion)) {
      return Object.assign({}, romManifestInfo || {}, cloudRomInfo);
    }
    if (localInfo && localInfo.romManifest) return localInfo.romManifest;
    return romManifestInfo || null;
  }

  function isManagedModDisc(discMeta, remoteName = "") {
    if (!discMeta || !discMeta.files?.length || discMeta.backend === "fs-handle") return false;
    const cachedName = String(discMeta.files[0].fileName || "").toLowerCase();
    if (/thps2_mod/i.test(cachedName)) return true;
    if (remoteName && cachedName === remoteName.toLowerCase()) return true;
    return false;
  }

  async function awaitDiscoveryProbes() {
    try {
      await Promise.all([
        localProbePromise ? localProbePromise.catch(() => null) : Promise.resolve(null),
        cloudProbePromise ? cloudProbePromise.catch(() => null) : Promise.resolve(null),
        romManifestProbePromise ? romManifestProbePromise.catch(() => null) : Promise.resolve(null),
      ]);
    } catch (_) {}
  }

  async function refreshDiscoveryProbes() {
    if (refreshProbesInFlight) return refreshProbesInFlight;
    refreshProbesInFlight = (async () => {
      try {
        localProbePromise = probeLocalServer();
        romManifestProbePromise = probeRomManifest();
        cloudProbePromise = probeCloudRomConfig();
        await awaitDiscoveryProbes();
      } finally {
        refreshProbesInFlight = null;
      }
    })();
    return refreshProbesInFlight;
  }

  function getActiveRemoteUrls() {
    const romUrl = String(
      (!userCustomRemoteUrl && !userClearedRemote && cloudRomInfo?.romUrl) ||
      els.remoteRomInput?.value ||
      (!userClearedRemote && cloudRomInfo?.romUrl) ||
      ""
    ).trim();
    const biosUrl = String(
      (!userCustomRemoteUrl && !userClearedRemote && cloudRomInfo?.biosUrl) ||
      els.remoteBiosInput?.value ||
      (!userClearedRemote && cloudRomInfo?.biosUrl) ||
      ""
    ).trim();
    return { romUrl: safeRemoteUrl(romUrl), biosUrl: biosUrl ? safeRemoteUrl(biosUrl) : "" };
  }

  function buildCacheBustedFetchUrl(cleanRom, versionTag = "") {
    try {
      const u = new URL(cleanRom, root.location.href);
      u.searchParams.set("_v", String(versionTag || Date.now()));
      return u.toString();
    } catch (_) {
      return cleanRom;
    }
  }

  async function checkCloudVaultUpdate(discMeta, remoteUrl) {
    if (!discMeta || !discMeta.files?.length || discMeta.backend === "fs-handle") return { stale: false };
    const cleanRom = safeRemoteUrl(remoteUrl);
    if (!cleanRom) return { stale: false };

    let remoteName = "thps2_mod.chd";
    try {
      const u = new URL(cleanRom, root.location.href);
      remoteName = decodeURIComponent(u.pathname.split("/").pop() || "THPS2_MOD.chd").toLowerCase();
    } catch (_) {}
    if (!isManagedModDisc(discMeta, remoteName)) return { stale: false };

    const cachedBytes = Number(discMeta.totalBytes || 0);
    const cachedHdr = (Vault() && typeof Vault().readCachedChdHeader === "function")
      ? await Vault().readCachedChdHeader().catch(() => null)
      : null;
    const cachedSha1 = String(cachedHdr?.chdSha1 || discMeta.chdSha1 || "").toLowerCase();

    // 1. Authoritative manifest comparison (/api/cloud-rom & data/rom_manifest.json)
    const authMan = getAuthoritativeRomManifest();
    const manifestSha1 = String(authMan?.chdSha1 || "").toLowerCase();
    const manifestBytes = Number(authMan?.expectedBytes || 0);
    const manifestVer = String(authMan?.romVersion || "");
    const isDefaultCloudUrl = Boolean(!cloudRomInfo?.romUrl || cleanRom === cloudRomInfo.romUrl);
    const manifestIndicatesStale = Boolean(
      isDefaultCloudUrl && authMan && (
        (manifestSha1 && cachedSha1 && cachedSha1 !== manifestSha1) ||
        (manifestBytes > 1048576 && cachedBytes > 0 && cachedBytes !== manifestBytes) ||
        (manifestVer && discMeta.romVersion !== manifestVer)
      )
    );

    // 2. Live 124-byte Range probe ("MComprHD" + exact 20-byte CHD v5 SHA-1 @ +84..103)
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
    try {
      const probeUrl = buildCacheBustedFetchUrl(cleanRom, `${manifestVer || "probe"}-${Date.now()}`);
      const resp = await fetch(probeUrl, {
        method: "GET",
        headers: { Range: "bytes=0-123" },
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (resp.status === 206 || resp.status === 200) {
        const cr = resp.headers.get("Content-Range") || "";
        const mTotal = cr.match(/\/(\d+)$/);
        const remoteBytes = mTotal ? Number(mTotal[1]) : Number(resp.headers.get("Content-Length") || 0);
        const remoteEtag = resp.headers.get("ETag") || "";
        let remoteSha1 = "";
        if (resp.status === 206) {
          const u8 = new Uint8Array(await resp.arrayBuffer());
          const parsed = (Vault() && typeof Vault().parseChdHeaderBytes === "function")
            ? Vault().parseChdHeaderBytes(u8)
            : null;
          remoteSha1 = String(parsed?.chdSha1 || "").toLowerCase();
        } else {
          try { await resp.body?.cancel?.(); } catch (_) {}
        }

        if (remoteSha1 && cachedSha1 && remoteSha1 !== cachedSha1) {
          return { stale: true, remoteBytes: remoteBytes || manifestBytes, cachedBytes, remoteSha1, remoteUrl: cleanRom };
        }
        if (remoteBytes > 1048576 && cachedBytes > 0 && remoteBytes !== cachedBytes) {
          return { stale: true, remoteBytes, cachedBytes, remoteSha1, remoteUrl: cleanRom };
        }
        if (remoteEtag && discMeta.remoteEtag && remoteEtag !== discMeta.remoteEtag) {
          return { stale: true, remoteBytes: remoteBytes || cachedBytes, cachedBytes, remoteSha1, remoteUrl: cleanRom };
        }
        // If cached disc lacked SHA-1/romVersion metadata from older portal versions and manifest differs, refresh once
        if (manifestIndicatesStale && (!cachedSha1 || !remoteSha1 || remoteSha1 === manifestSha1)) {
          return { stale: true, remoteBytes: remoteBytes || manifestBytes, cachedBytes, remoteSha1, remoteUrl: cleanRom };
        }
        return { stale: false };
      }
    } catch (_) {
      // Network/CORS timeout: if same-origin manifest proved an update is live, try updating with safe fallback to OPFS
      if (manifestIndicatesStale) {
        return { stale: true, remoteBytes: manifestBytes || cachedBytes, cachedBytes, remoteUrl: cleanRom };
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
    return { stale: false };
  }

  async function bootFromVault() {
    if (!Vault()) return;
    try {
      await refreshDiscoveryProbes();
      const discMeta = await Vault().getDiscMeta().catch(() => null);

      // Local server parity: if running on localhost/LAN and local THPS2_MOD.chd/.bin changed since OPFS save, boot fresh local slot!
      if (discMeta && isManagedModDisc(discMeta) && localInfo?.available && localInfo?.slots?.mod?.primary_rom) {
        const localMod = localInfo.slots.mod;
        const cachedHdr = typeof Vault().readCachedChdHeader === "function"
          ? await Vault().readCachedChdHeader().catch(() => null)
          : null;
        const localSha1 = String(localMod.chdSha1 || localInfo.romManifest?.chdSha1 || "").toLowerCase();
        const cachedSha1 = String(cachedHdr?.chdSha1 || discMeta.chdSha1 || "").toLowerCase();
        const localDiffers = (localMod.primary_rom.size !== Number(discMeta.totalBytes || 0))
          || (localSha1 && cachedSha1 && localSha1 !== cachedSha1)
          || (localMod.romVersion && discMeta.romVersion !== localMod.romVersion);
        if (localDiffers) {
          setStatus("Build local mais recente detectado! Carregando versão atualizada do servidor local...", "info");
          await bootFromLocalSlot("mod");
          return;
        }
      }

      const { romUrl, biosUrl } = getActiveRemoteUrls();
      if (discMeta && romUrl) {
        setStatus("Verificando se há atualização do THPS2 Mod na nuvem...", "info");
        const upd = await checkCloudVaultUpdate(discMeta, romUrl);
        if (upd.stale) {
          setStatus(`Nova versão do THPS2 Mod detectada (${fmtSize(upd.remoteBytes)})! Atualizando Cofre OPFS automaticamente...`, "info");
          await bootFromRemoteUrl(romUrl, biosUrl, { fallbackToVaultOnError: true });
          return;
        }
      }
      const loaded = await Vault().loadDiscFiles();
      if (!loaded || !loaded.entries?.length) { setStatus("Cofre vazio.", "warn"); return; }
      await launchDiscEntries(loaded.entries, {
        gameName: loaded.entries[0].fileName.replace(/\.[^.]+$/i, ""),
        summary: loaded.info?.summary || loaded.entries[0].fileName,
        romVersion: loaded.info?.romVersion || "",
        chdSha1: loaded.info?.chdSha1 || "",
      });
    } catch (err) { setStatus(`Erro ao abrir do cofre: ${err.message}`, "error"); }
  }

  function buildShareableRemoteLink(romUrl, biosUrl = "") {
    const cleanRom = safeRemoteUrl(romUrl);
    if (!cleanRom) return "";
    const cleanBios = biosUrl ? safeRemoteUrl(biosUrl) : "";
    const base = `${root.location.origin}${root.location.pathname}`;
    const q = new URLSearchParams();
    q.set("romUrl", cleanRom);
    if (cleanBios) q.set("biosUrl", cleanBios);
    return `${base}?${q.toString()}#console-ps1`;
  }

  function refreshRemoteBanner() {
    if (!els.remoteBanner) return;
    if (nostalInstance || isBooting) {
      els.remoteBanner.style.display = "none";
      return;
    }
    const romUrl = safeRemoteUrl(els.remoteRomInput?.value || "");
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

  async function bootFromRemoteUrl(romUrl, biosUrl = "", bootOpts = {}) {
    const rawRom = String(romUrl || "").trim();
    if (!rawRom) {
      setStatus("Informe a URL HTTPS do seu Cloudflare Worker / backup pessoal (.chd / .bin / .pbp).", "warn");
      return;
    }
    const cleanRom = safeRemoteUrl(rawRom);
    if (!cleanRom) {
      setStatus("URL remota bloqueada por política de segurança: use apenas HTTPS válido (ou localhost).", "error");
      return;
    }
    const rawBios = String(biosUrl || "").trim();
    const cleanBios = rawBios ? safeRemoteUrl(rawBios) : "";
    if (rawBios && !cleanBios) {
      setStatus("URL de BIOS remota bloqueada por política de segurança: use apenas HTTPS válido.", "error");
      return;
    }
    const isCustomUrl = Boolean(
      bootOpts.isCustom ||
      userCustomRemoteUrl ||
      (cloudRomInfo?.romUrl && cleanRom !== cloudRomInfo.romUrl)
    );
    if (Vault()) Vault().setRemoteConfig(cleanRom, cleanBios, { isCustom: isCustomUrl });

    if (els.setupBox) els.setupBox.style.display = "none";
    if (els.localBanner) els.localBanner.style.display = "none";
    if (els.vaultBanner) els.vaultBanner.style.display = "none";
    if (els.remoteBanner) els.remoteBanner.style.display = "none";
    if (els.stageWrap) els.stageWrap.style.display = "block";

    try {
      const authMan = getAuthoritativeRomManifest();
      const activeVersion = String(authMan?.romVersion || "");
      const fetchRomUrl = buildCacheBustedFetchUrl(cleanRom, activeVersion || Date.now());
      const urlObj = new URL(cleanRom, root.location.href);
      const rawName = decodeURIComponent(urlObj.pathname.split("/").pop() || "THPS2_MOD.chd");
      const wantVault = Boolean(els.saveVaultCheck && els.saveVaultCheck.checked && Vault());
      let romCandidate = null;
      let streamedToOpfs = false;
      let streamedChdSha1 = "";
      let responseEtag = "";

      if (wantVault && typeof Vault().streamResponseToOpfsDisc === "function" && await Vault().hasOpfsWritable()) {
        setStatus(`Conectando à nuvem privada (${urlObj.host}) para streaming direto ao Cofre OPFS...`, "info");
        setProgress(1, `Conectando a ${urlObj.host}...`);
        const resp = await fetch(fetchRomUrl, { cache: "no-store" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status} ao acessar ${urlObj.host}`);
        responseEtag = resp.headers.get("ETag") || "";
        const streamed = await Vault().streamResponseToOpfsDisc(
          resp,
          rawName,
          {
            summary: `${rawName} · Origem: ${urlObj.host}`,
            mode: rawName.toLowerCase().endsWith(".chd") ? "chd" : "remote",
            sourceUrl: cleanRom,
            romVersion: activeVersion,
            remoteEtag: responseEtag,
            chdSha1: authMan?.chdSha1 || "",
            chdDataSha1: authMan?.chdDataSha1 || "",
          },
          (pct, rec, tot, mbps) => {
            const detail = tot > 0
              ? `Stream → OPFS (${rawName}): ${fmtSize(rec)} / ${fmtSize(tot)} (${mbps.toFixed(1)} MiB/s)`
              : `Stream → OPFS (${rawName}): ${fmtSize(rec)} (${mbps.toFixed(1)} MiB/s)`;
            setProgress(pct, detail);
          }
        );
        if (streamed && streamed.blob) {
          romCandidate = streamed.blob instanceof File
            ? streamed.blob
            : { name: rawName, fileName: rawName, blob: streamed.blob, size: streamed.blob.size };
          streamedToOpfs = true;
          streamedChdSha1 = streamed.chdSha1 || "";
          await refreshVaultBanner();
        }
      }

      if (!romCandidate) {
        setStatus(`Baixando ${rawName} de ${urlObj.host}...`, "info");
        const romBytes = await fetchUint8WithProgress(fetchRomUrl, rawName);
        romCandidate = { name: rawName, fileName: rawName, bytes: romBytes, size: romBytes.byteLength };
      }

      const candidateSize = romCandidate.bytes instanceof Uint8Array ? romCandidate.bytes.byteLength : Number(romCandidate.size || romCandidate.blob?.size || 0);
      let launchEntries = [
        romCandidate.bytes instanceof Uint8Array
          ? { fileName: rawName, bytes: romCandidate.bytes, size: candidateSize }
          : { fileName: rawName, blob: romCandidate.blob || romCandidate, size: candidateSize },
      ];
      let summary = `Backup Remoto (${urlObj.host}): ${rawName} (${fmtSize(candidateSize)})`;
      let modeTag = "remote";
      let inspectedChdSha1 = "";
      let inspectedChdDataSha1 = "";

      if (Inspector()) {
        const inspectRes = await Inspector().inspectDiscSelection([romCandidate]);
        if (!inspectRes.ok) {
          throw new Error(`${inspectRes.error} (Verifique se o Worker retorna o binário .chd e não uma página HTML.)`);
        }
        launchEntries = inspectRes.launchFiles;
        summary = `${inspectRes.summary} · Origem: ${urlObj.host}`;
        modeTag = inspectRes.mode;
        inspectedChdSha1 = inspectRes.meta?.chdSha1 || "";
        inspectedChdDataSha1 = inspectRes.meta?.chdDataSha1 || "";
        setDiag(`<div><strong class="diag-ok">Backup Remoto Verificado:</strong> ${esc(summary)}</div>`);
      }

      let explicitBios = null;
      if (cleanBios) {
        const bBlob = await fetchBlobWithProgress(cleanBios, "BIOS Remota");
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
          await Vault().saveDiscFiles(
            launchEntries,
            {
              summary,
              mode: modeTag,
              sourceUrl: cleanRom,
              romVersion: activeVersion,
              remoteEtag: responseEtag,
              chdSha1: inspectedChdSha1 || authMan?.chdSha1 || "",
              chdDataSha1: inspectedChdDataSha1 || authMan?.chdDataSha1 || "",
            },
            (pct, mbps, bk) => {
              setProgress(pct, `Salvando no cofre (${bk}): ${Math.round(pct)}% (${mbps.toFixed(1)} MiB/s)`);
            }
          );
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
        romVersion: activeVersion,
        chdSha1: inspectedChdSha1 || streamedChdSha1 || authMan?.chdSha1 || "",
      });
    } catch (err) {
      setProgress(-1);
      if (bootOpts && bootOpts.fallbackToVaultOnError && Vault()) {
        const fallbackLoaded = await Vault().loadDiscFiles().catch(() => null);
        if (fallbackLoaded && fallbackLoaded.entries?.length) {
          setStatus(`Nuvem indisponível no momento (${err.message}); abrindo cópia offline salva no Cofre OPFS...`, "warn");
          await launchDiscEntries(fallbackLoaded.entries, {
            gameName: fallbackLoaded.entries[0].fileName.replace(/\.[^.]+$/i, ""),
            summary: fallbackLoaded.info?.summary || fallbackLoaded.entries[0].fileName,
            romVersion: fallbackLoaded.info?.romVersion || "",
            chdSha1: fallbackLoaded.info?.chdSha1 || "",
          });
          return;
        }
      }
      setStatus(`Falha ao carregar URL remota (verifique CORS/Drive/Worker): ${err.message}`, "error");
      if (els.stageWrap) els.stageWrap.style.display = "none";
      if (els.setupBox) els.setupBox.style.display = "grid";
      await refreshVaultBanner();
      refreshRemoteBanner();
    }
  }

  async function probeRomManifest() {
    try {
      const resp = await fetch(`data/rom_manifest.json?_cb=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) return null;
      const man = await resp.json();
      if (man && (man.expectedBytes || man.chdSha1 || man.romVersion)) {
        romManifestInfo = man;
        refreshVaultBanner();
        return man;
      }
    } catch (_) {}
    return null;
  }

  async function probeCloudRomConfig() {
    try {
      const resp = await fetch(`/api/cloud-rom?_cb=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) return null;
      const info = await resp.json();
      if (info && info.available && info.romUrl) {
        const verifiedRom = safeRemoteUrl(info.romUrl);
        const verifiedBios = info.biosUrl ? safeRemoteUrl(info.biosUrl) : "";
        if (!verifiedRom) return null;
        cloudRomInfo = Object.assign({}, romManifestInfo || {}, info, { romUrl: verifiedRom, biosUrl: verifiedBios });
        if (!userClearedRemote && !userCustomRemoteUrl && els.remoteRomInput) {
          els.remoteRomInput.value = verifiedRom;
          if (els.remoteBiosInput && verifiedBios && !String(els.remoteBiosInput.value || "").trim()) {
            els.remoteBiosInput.value = verifiedBios;
          }
          if (Vault()) Vault().setRemoteConfig(verifiedRom, verifiedBios, { isCustom: false });
        }
        refreshRemoteBanner();
        refreshVaultBanner();
        if (!nostalInstance && !isBooting && (!localInfo || !localInfo.available)) {
          setStatus("Pronto! Clique em '▶ Jogar THPS2 da Nuvem' (ou '▶ Jogar THPS2 no Navegador') — salva e atualiza o Cofre OPFS automaticamente.", "ok");
        }
        return cloudRomInfo;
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

    // Re-probe local/cloud/manifest endpoints fresh so even an already-open tab always launches the newest build!
    await refreshDiscoveryProbes();

    // 1. Local server (fastest loopback speed — always serves the latest build/THPS2_MOD.chd or .bin)
    if (localInfo && localInfo.available && localInfo.slots && localInfo.slots.mod) {
      await bootFromLocalSlot("mod");
      return;
    }

    // 2. OPFS / IndexedDB Vault (instant offline boot on 2nd+ visit, with automatic SHA-1/size cloud update!)
    if (Vault()) {
      const discMeta = await Vault().getDiscMeta().catch(() => null);
      if (discMeta && discMeta.files && discMeta.files.length) {
        await bootFromVault();
        return;
      }
    }

    // 3. Cloud Worker URL (from ?romUrl=, saved localStorage, or Vercel /api/cloud-rom)
    const { romUrl: remoteUrl, biosUrl: remoteBios } = getActiveRemoteUrls();
    if (remoteUrl) {
      await bootFromRemoteUrl(remoteUrl, remoteBios, { fallbackToVaultOnError: true });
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
        if (info.romManifest) romManifestInfo = info.romManifest;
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
        refreshVaultBanner();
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
      const fname = String(disc.files[0].fileName || "");
      const cachedHdr = typeof Vault().readCachedChdHeader === "function"
        ? await Vault().readCachedChdHeader().catch(() => null)
        : null;
      const cachedSha1 = String(cachedHdr?.chdSha1 || disc.chdSha1 || "").toLowerCase();
      const authMan = getAuthoritativeRomManifest();
      const authSha1 = String(authMan?.chdSha1 || "").toLowerCase();
      const authBytes = Number(authMan?.expectedBytes || 0);
      const authVer = String(authMan?.romVersion || "");
      const hasUpd = Boolean(
        isManagedModDisc(disc) && authMan && (
          (authSha1 && cachedSha1 && cachedSha1 !== authSha1) ||
          (authBytes > 1048576 && disc.totalBytes > 0 && disc.totalBytes !== authBytes) ||
          (authVer && disc.romVersion !== authVer)
        )
      );
      const updSuffix = hasUpd
        ? ` · Nova versão disponível (${authBytes > 0 ? fmtSize(authBytes) : authVer} · auto-atualiza ao clicar)`
        : "";
      if (els.vaultText) els.vaultText.textContent = `${disc.summary || fname} · ${fmtSize(disc.totalBytes)}${updSuffix}`;
      if (els.vaultPlayBtn) {
        els.vaultPlayBtn.textContent = hasUpd ? "\u21BB Atualizar & Jogar Mod Novo" : "\u25B6 Iniciar do Cofre";
      }
    } else {
      els.vaultBanner.style.display = "none";
    }
  }

  function wireTouchOverlay() {
    if (!els.touchLayer) return;
    const pressedButtons = new Map(); // pointerId -> btnName (face/shoulder/start/select)
    const dpadDirections = ["up", "down", "left", "right"];
    const analogAxisMap = { left: "l_x_minus", right: "l_x_plus", up: "l_y_minus", down: "l_y_plus" };
    let dirPointerId = null;
    let activeDirSet = new Set();

    const hapticTap = () => {
      try {
        if (root.navigator && typeof root.navigator.vibrate === "function") root.navigator.vibrate(8);
      } catch (_) {}
    };

    const dispatchDirKey = (dir, down, alsoAnalogAxis = false) => {
      const node = els.touchLayer.querySelector(`[data-psx-btn="${dir}"]`);
      if (node) node.classList.toggle("active", down);
      if (!nostalInstance) return;
      try {
        if (down) nostalInstance.pressDown(dir);
        else nostalInstance.pressUp(dir);
        if (alsoAnalogAxis && padType === "dualshock" && analogAxisMap[dir]) {
          if (down) nostalInstance.pressDown(analogAxisMap[dir]);
          else nostalInstance.pressUp(analogAxisMap[dir]);
        }
      } catch (_) {}
    };

    const setVirtualBtn = (btnName, down) => {
      const node = els.touchLayer.querySelector(`[data-psx-btn="${btnName}"]`);
      if (node) node.classList.toggle("active", down);
      if (nostalInstance) {
        try {
          if (down) nostalInstance.pressDown(btnName);
          else nostalInstance.pressUp(btnName);
        } catch (_) {}
      }
    };

    const applyDirectionSet = (nextSet, alsoAnalogAxis = false) => {
      let changed = false;
      for (const d of dpadDirections) {
        const was = activeDirSet.has(d);
        const now = nextSet.has(d);
        if (was && !now) { dispatchDirKey(d, false, alsoAnalogAxis); changed = true; }
        else if (!was && now) { dispatchDirKey(d, true, alsoAnalogAxis); changed = true; }
      }
      if (changed && nextSet.size > 0) hapticTap();
      activeDirSet = nextSet;
    };

    const toLocalVector = (rect, clientX, clientY) => {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const sdx = clientX - cx;
      const sdy = clientY - cy;
      // Exact inverse coordinate transform when CSS rotate(90deg) landscape fallback is active
      return {
        localX: isCssLandscape ? sdy : sdx,
        localY: isCssLandscape ? -sdx : sdy,
      };
    };

    const computeDirsFromLocal = (localX, localY, radius, deadzoneRatio, axisRatio) => {
      const next = new Set();
      const mag = Math.hypot(localX, localY);
      if (mag >= radius * deadzoneRatio) {
        const axisThresh = radius * axisRatio;
        if (localX <= -axisThresh) next.add("left");
        else if (localX >= axisThresh) next.add("right");
        if (localY <= -axisThresh) next.add("up");
        else if (localY >= axisThresh) next.add("down");
        if (next.size === 0) {
          if (Math.abs(localX) >= Math.abs(localY)) next.add(localX > 0 ? "right" : "left");
          else next.add(localY > 0 ? "down" : "up");
        }
      }
      return next;
    };

    // 1. Continuous 8-way sliding D-Pad (#psxTouchDpad)
    if (els.touchDpad) {
      els.touchDpad.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        bumpUiActivity();
        dirPointerId = e.pointerId;
        if (els.touchDpad.setPointerCapture) try { els.touchDpad.setPointerCapture(e.pointerId); } catch (_) {}
        const rect = els.touchDpad.getBoundingClientRect();
        const { localX, localY } = toLocalVector(rect, e.clientX, e.clientY);
        const radius = Math.max(12, Math.min(rect.width, rect.height) * 0.5);
        const dirs = computeDirsFromLocal(localX, localY, radius, 0.20, 0.24);
        const directBtn = e.target && e.target.closest ? e.target.closest("[data-psx-btn]") : null;
        if (dirs.size === 0 && directBtn && dpadDirections.includes(directBtn.dataset.psxBtn)) {
          dirs.add(directBtn.dataset.psxBtn);
        }
        applyDirectionSet(dirs, false);
      });
      els.touchDpad.addEventListener("pointermove", (e) => {
        if (dirPointerId !== e.pointerId) return;
        e.preventDefault();
        const rect = els.touchDpad.getBoundingClientRect();
        const { localX, localY } = toLocalVector(rect, e.clientX, e.clientY);
        const radius = Math.max(12, Math.min(rect.width, rect.height) * 0.5);
        applyDirectionSet(computeDirsFromLocal(localX, localY, radius, 0.20, 0.24), false);
      });
      const endDpad = (e) => {
        if (dirPointerId !== e.pointerId) return;
        e.preventDefault();
        dirPointerId = null;
        applyDirectionSet(new Set(), false);
      };
      els.touchDpad.addEventListener("pointerup", endDpad);
      els.touchDpad.addEventListener("pointercancel", endDpad);
      els.touchDpad.addEventListener("lostpointercapture", endDpad);
    }

    // 2. Transparent 360° Left Analog Thumbstick (#psxTouchAnalog + #psxAnalogKnob)
    if (els.touchAnalog) {
      const resetKnob = () => {
        els.touchAnalog.classList.remove("dragging");
        if (els.analogKnob) {
          els.analogKnob.style.setProperty("--kx", "0px");
          els.analogKnob.style.setProperty("--ky", "0px");
        }
      };
      const updateAnalogFromPointer = (clientX, clientY) => {
        const rect = els.touchAnalog.getBoundingClientRect();
        const { localX, localY } = toLocalVector(rect, clientX, clientY);
        const radius = Math.max(20, Math.min(rect.width, rect.height) * 0.5);
        const maxTravel = Math.max(14, radius * 0.62);
        const dist = Math.hypot(localX, localY);
        const clampedDist = Math.min(dist, maxTravel);
        const scale = dist > 0.001 ? clampedDist / dist : 0;
        const kx = localX * scale;
        const ky = localY * scale;
        if (els.analogKnob) {
          els.analogKnob.style.setProperty("--kx", `${kx.toFixed(1)}px`);
          els.analogKnob.style.setProperty("--ky", `${ky.toFixed(1)}px`);
        }
        // Calibrated deadzone (22%) and diagonal threshold (36%) for clean THPS2 Manuals & Specials
        const dirs = computeDirsFromLocal(localX, localY, maxTravel, 0.22, 0.36);
        applyDirectionSet(dirs, true);
      };

      els.touchAnalog.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        bumpUiActivity();
        dirPointerId = e.pointerId;
        els.touchAnalog.classList.add("dragging");
        if (els.touchAnalog.setPointerCapture) try { els.touchAnalog.setPointerCapture(e.pointerId); } catch (_) {}
        updateAnalogFromPointer(e.clientX, e.clientY);
      });
      els.touchAnalog.addEventListener("pointermove", (e) => {
        if (dirPointerId !== e.pointerId) return;
        e.preventDefault();
        updateAnalogFromPointer(e.clientX, e.clientY);
      });
      const endAnalog = (e) => {
        if (dirPointerId !== e.pointerId) return;
        e.preventDefault();
        dirPointerId = null;
        resetKnob();
        applyDirectionSet(new Set(), true);
      };
      els.touchAnalog.addEventListener("pointerup", endAnalog);
      els.touchAnalog.addEventListener("pointercancel", endAnalog);
      els.touchAnalog.addEventListener("lostpointercapture", endAnalog);
    }

    // 3. Multi-touch Face (△ □ ○ ×), Shoulders (L1/L2/R1/R2), START & SELECT
    const releasePointer = (pid) => {
      const btn = pressedButtons.get(pid);
      if (!btn) return;
      pressedButtons.delete(pid);
      setVirtualBtn(btn, false);
    };
    els.touchLayer.querySelectorAll("[data-psx-btn]").forEach((btnEl) => {
      const btnName = btnEl.dataset.psxBtn;
      if (dpadDirections.includes(btnName) && els.touchDpad) return;
      btnEl.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        bumpUiActivity();
        if (btnEl.setPointerCapture) try { btnEl.setPointerCapture(e.pointerId); } catch (_) {}
        pressedButtons.set(e.pointerId, btnName);
        setVirtualBtn(btnName, true);
        hapticTap();
      });
      const up = (e) => { e.preventDefault(); releasePointer(e.pointerId); };
      btnEl.addEventListener("pointerup", up);
      btnEl.addEventListener("pointercancel", up);
      btnEl.addEventListener("lostpointercapture", up);
    });

    const releaseAllTouch = () => {
      for (const pid of Array.from(pressedButtons.keys())) releasePointer(pid);
      dirPointerId = null;
      if (els.touchAnalog) {
        els.touchAnalog.classList.remove("dragging");
        if (els.analogKnob) {
          els.analogKnob.style.setProperty("--kx", "0px");
          els.analogKnob.style.setProperty("--ky", "0px");
        }
      }
      if (activeDirSet.size) applyDirectionSet(new Set(), true);
    };
    root.addEventListener("blur", releaseAllTouch);
    document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAllTouch(); });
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
      const urlParamRom = safeRemoteUrl(params.get("romUrl") || params.get("rom") || "");
      const urlParamBios = safeRemoteUrl(params.get("biosUrl") || "");
      const savedRom = safeRemoteUrl(cfg.romUrl || "");
      const savedBios = safeRemoteUrl(cfg.biosUrl || "");
      userCustomRemoteUrl = Boolean(urlParamRom || cfg.isCustom);
      els.remoteRomInput.value = urlParamRom || savedRom || "";
      if (els.remoteBiosInput) els.remoteBiosInput.value = urlParamBios || savedBios || "";
      if (urlParamRom) {
        Vault().setRemoteConfig(urlParamRom, urlParamBios || savedBios || "", { isCustom: true });
        if (els.remoteDetails) els.remoteDetails.open = true;
      }
      els.remoteRomInput.addEventListener("input", () => {
        userCustomRemoteUrl = Boolean(String(els.remoteRomInput.value || "").trim());
        userClearedRemote = !userCustomRemoteUrl;
        refreshRemoteBanner();
      });
    }
    const triggerRemoteBannerBoot = async () => {
      await refreshDiscoveryProbes();
      const { romUrl, biosUrl } = getActiveRemoteUrls();
      if (Vault() && romUrl) {
        const discMeta = await Vault().getDiscMeta().catch(() => null);
        if (discMeta && discMeta.files?.length && (isManagedModDisc(discMeta) || discMeta.sourceUrl === romUrl)) {
          await bootFromVault();
          return;
        }
      }
      await bootFromRemoteUrl(romUrl, biosUrl, { fallbackToVaultOnError: true });
    };
    const triggerCustomRemoteLoad = () => bootFromRemoteUrl(
      els.remoteRomInput?.value || "",
      els.remoteBiosInput?.value || "",
      { isCustom: userCustomRemoteUrl, fallbackToVaultOnError: true }
    );
    if (els.remoteLoadBtn) els.remoteLoadBtn.addEventListener("click", triggerCustomRemoteLoad);
    if (els.remoteBannerBootBtn) els.remoteBannerBootBtn.addEventListener("click", triggerRemoteBannerBoot);
    if (els.remoteBannerClearBtn) {
      els.remoteBannerClearBtn.addEventListener("click", () => {
        userClearedRemote = true;
        userCustomRemoteUrl = false;
        if (els.remoteRomInput) els.remoteRomInput.value = "";
        if (els.remoteBiosInput) els.remoteBiosInput.value = "";
        if (Vault()) Vault().setRemoteConfig("", "");
        refreshRemoteBanner();
        refreshVaultBanner();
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
      els.fsBtn.addEventListener("click", () => { toggleFullscreen(); });
    }
    if (els.stageFsBtn) {
      els.stageFsBtn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        toggleFullscreen();
      });
    }
    if (els.screenLockBtn) {
      els.screenLockBtn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        setScreenLock(!isScreenLocked);
      });
    }
    if (els.quickSaveBtn) {
      els.quickSaveBtn.addEventListener("click", async (e) => {
        e.preventDefault(); e.stopPropagation();
        bumpUiActivity();
        if (!nostalInstance || !Vault()) return;
        els.quickSaveBtn.disabled = true;
        try {
          await saveStateToSlot(1);
          showStageToast("Salvo \u2713", 1700);
        } catch (err) {
          showStageToast(`Erro Save: ${err.message}`, 2400);
        } finally {
          updateToolbarState(Boolean(nostalInstance));
        }
      });
    }
    if (els.quickLoadBtn) {
      els.quickLoadBtn.addEventListener("click", async (e) => {
        e.preventDefault(); e.stopPropagation();
        bumpUiActivity();
        if (!nostalInstance || !Vault() || !slot1HasState) return;
        els.quickLoadBtn.disabled = true;
        try {
          await loadStateFromSlot(1);
          showStageToast("Carregado \u2713", 1700);
        } catch (err) {
          showStageToast(`Erro Load: ${err.message}`, 2400);
        } finally {
          updateToolbarState(Boolean(nostalInstance));
        }
      });
    }
    if (els.stageWrap) {
      els.stageWrap.addEventListener("contextmenu", (e) => {
        if (nostalInstance || isFullscreenActive || isScreenLocked) e.preventDefault();
      });
      els.stageWrap.addEventListener("pointerdown", (e) => {
        if (e.target && e.target.closest && (e.target.closest(".psx-top-quickbar") || e.target.closest(".psx-touch-layer"))) return;
        if (isScreenLocked) {
          e.preventDefault(); e.stopPropagation();
          bumpUiActivity();
          showStageToast("Tela travada — toque no cadeado para destravar", 2200);
        } else if (isFullscreenActive) {
          bumpUiActivity();
        }
      });
    }

    const onFullscreenChange = () => {
      const nowNative = isNativeFullscreenElement(els.stageWrap);
      if (!nowNative && isFullscreenActive && !isPseudoFullscreen) {
        if (isScreenLocked) {
          // OS dismissed native fullscreen while Screen Lock is active: stay safely locked in pseudo-fullscreen!
          isPseudoFullscreen = true;
          isFullscreenActive = true;
          syncViewportControls();
          bumpUiActivity();
          showStageToast("Tela mantida travada — toque no cadeado para destravar", 2400);
          return;
        }
        isFullscreenActive = false;
        isPseudoFullscreen = false;
        isCssLandscape = false;
        try {
          if (root.screen && root.screen.orientation && typeof root.screen.orientation.unlock === "function") {
            root.screen.orientation.unlock();
          }
        } catch (_) {}
        releaseWakeLockSafe();
      } else if (nowNative) {
        isFullscreenActive = true;
        isPseudoFullscreen = false;
      }
      syncViewportControls();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);

    root.addEventListener("popstate", () => {
      if (isScreenLocked) {
        try {
          root.history.pushState({ psxScreenLock: true }, "", root.location.href);
          lockHistoryPushed = true;
        } catch (_) {}
        bumpUiActivity();
        showStageToast("Tela travada — toque no cadeado para destravar", 2200);
      } else {
        lockHistoryPushed = false;
      }
    });

    const onViewportChange = () => syncViewportControls();
    root.addEventListener("resize", onViewportChange);
    root.addEventListener("orientationchange", onViewportChange);
    if (root.screen && root.screen.orientation && typeof root.screen.orientation.addEventListener === "function") {
      root.screen.orientation.addEventListener("change", onViewportChange);
    }

    if (els.biosModeSelect) els.biosModeSelect.addEventListener("change", (e) => { biosPreference = e.target.value; });
    if (els.padTypeSelect) els.padTypeSelect.addEventListener("change", (e) => { padType = e.target.value; updateTelemetryHud(); });
    if (els.keyPresetSelect) els.keyPresetSelect.addEventListener("change", (e) => { keyPreset = e.target.value; });
    if (els.videoFilterSelect) els.videoFilterSelect.addEventListener("change", (e) => { videoFilter = e.target.value; applyStageVisualSettings(); });
    if (els.aspectSelect) els.aspectSelect.addEventListener("change", (e) => { aspectMode = e.target.value; applyStageVisualSettings(); });
    if (els.touchStickSelect) {
      let savedStick = "dpad";
      try {
        const s = root.localStorage ? root.localStorage.getItem(TOUCH_STICK_KEY) : null;
        if (s === "analog" || s === "dpad") savedStick = s;
      } catch (_) {}
      setTouchStickMode(savedStick);
      els.touchStickSelect.addEventListener("change", (e) => {
        setTouchStickMode(e.target.value);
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

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !nostalInstance && !isBooting) {
        refreshDiscoveryProbes().catch(() => {});
      }
    });

    wireTouchOverlay();
    wireGlobalHelpers();
    updateToolbarState(false);
    updateTelemetryHud();
    applyStageVisualSettings();
    localProbePromise = probeLocalServer();
    romManifestProbePromise = probeRomManifest();
    cloudProbePromise = probeCloudRomConfig();
    refreshVaultBanner();
    refreshRemoteBanner();
    refreshMemcardBadge();
    refreshStateSlotsUI();
  }

  root.PSXEmulatorBridge = {
    mount, shutdown, quickPlay, bootFromLocalSlot, bootFromVault, bootFromRemoteUrl, buildShareableRemoteLink, handleSelectedFiles, syncMemcardToVault,
    saveStateToSlot, loadStateFromSlot, enterFullscreen, exitFullscreen, toggleFullscreen, setScreenLock, setTouchStickMode, refreshDiscoveryProbes,
    getStatus: () => ({
      running: Boolean(nostalInstance), paused: isPaused, booting: isBooting,
      localAvailable: Boolean(localInfo && localInfo.available),
      runtimeMode, activeBiosLabel, activeGameName, activeDiscRomVersion, activeDiscChdSha1, fps: fpsCounter.value,
      isTouchDevice, touchStickMode,
      isFullscreen: isFullscreenActive, isPseudoFullscreen, isCssLandscape, isScreenLocked,
      slot1HasState,
      canvasSize: activeCanvas ? { width: activeCanvas.width, height: activeCanvas.height } : null,
    }),
  };
})(typeof window !== "undefined" ? window : globalThis);
