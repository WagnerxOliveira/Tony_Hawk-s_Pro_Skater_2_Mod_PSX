/*
 * THPS2 Forensic Audio Hub & Global Sticky Mini-Player (Web Audio API Spectrum)
 * Supports all exact-rate PS1 WAV tracks across Quad-XA + VOICES.DAT + .VAB:
 *   COMPILED.XA (37800 Hz Stereo), THPS1MUS.XA / THPS3MUS.XA / CRASHMUS.XA (18900 Hz Stereo),
 *   VOICES.DAT (11025 Hz / 6891 Hz / CRASH_SFXBANK GOOL pitches),
 *   9 Bail Screams (Mod vs Original Redump), 17 CD.WAD .VAB + 10 THPS1 .VAB.
 */
(function (root) {
  "use strict";

  const PAGE_SIZE = 30;
  let catalog = null;
  let activeCategory = "music_thps2";
  let searchQuery = "";
  let bankFilter = "all";
  let currentPage = 1;
  let filteredList = [];

  const audioEl = new Audio();
  audioEl.crossOrigin = "anonymous";
  audioEl.preload = "metadata";

  let audioCtx = null;
  let analyser = null;
  let mediaSrc = null;
  let vizRaf = null;
  let currentTrack = null;
  let currentPlaylist = [];
  let currentIndex = -1;
  let isLoop = false;

  const Sanitize = () => root.THPS2Sanitize;
  const esc = (s) => (Sanitize() ? Sanitize().escapeHtml(s) : String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  const safeMediaUrl = (u) => (Sanitize() ? Sanitize().safeUrl(u, { allowRelative: true, allowHttps: true, allowHttp: true, allowBlob: true }) : "");
  const fmtTime = (sec) => {
    if (!isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  function ensureAudioGraph() {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      return;
    }
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      mediaSrc = audioCtx.createMediaElementSource(audioEl);
      mediaSrc.connect(analyser);
      analyser.connect(audioCtx.destination);
      startVisualizer();
    } catch (_) {}
  }

  function startVisualizer() {
    const canvas = document.getElementById("audioVizCanvas");
    if (!canvas || !analyser) return;
    const ctx = canvas.getContext("2d");
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      vizRaf = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(bins);
      ctx.fillStyle = "#080c14";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const barW = Math.max(2, Math.floor(canvas.width / bins.length) - 1);
      for (let i = 0; i < bins.length; i++) {
        const h = Math.max(2, Math.round((bins[i] / 255) * (canvas.height - 4)));
        ctx.fillStyle = i % 2 === 0 ? "#f59e0b" : "#06b6d4";
        ctx.fillRect(i * (barW + 1), canvas.height - h, barW, h);
      }
    };
    if (!vizRaf) draw();
  }

  function updateMiniPlayerUI() {
    const playBtn = document.getElementById("spPlayBtn");
    const titleEl = document.getElementById("spTitle");
    const metaEl = document.getElementById("spMeta");
    const dlBtn = document.getElementById("spDownloadBtn");
    const loopBtn = document.getElementById("spLoopBtn");

    if (playBtn) playBtn.textContent = audioEl.paused ? "▶" : "❚❚";
    if (loopBtn) loopBtn.classList.toggle("btn-primary", isLoop);

    if (currentTrack) {
      if (titleEl) titleEl.textContent = currentTrack.title;
      if (metaEl) metaEl.textContent = `${currentTrack.sampleRateHz.toLocaleString("pt-BR")} Hz · ${currentTrack.channels === 2 ? "Estéreo" : "Mono"} · ${currentTrack.address?.summary || currentTrack.bank}`;
      if (dlBtn) {
        const cleanDl = hasLocalAudio() ? safeMediaUrl(currentTrack.audioUrl) : "";
        if (cleanDl) {
          dlBtn.href = cleanDl;
          dlBtn.download = currentTrack.downloadName || `${currentTrack.id}.wav`;
          dlBtn.style.pointerEvents = "auto";
          dlBtn.style.opacity = "1";
        } else {
          dlBtn.href = "#central-audio";
          dlBtn.removeAttribute("download");
          dlBtn.style.pointerEvents = "none";
          dlBtn.style.opacity = "0.45";
        }
      }
    }
    // Highlight active row in DOM
    document.querySelectorAll(".audio-row").forEach((r) => {
      const playing = currentTrack && r.dataset.audioId === currentTrack.id && !audioEl.paused;
      r.classList.toggle("playing", Boolean(currentTrack && r.dataset.audioId === currentTrack.id));
      const b = r.querySelector(".audio-play-btn");
      if (b) b.textContent = playing ? "❚❚" : "▶";
    });
  }

  const hasLocalAudio = () => !root.__THPS2_ENV || root.__THPS2_ENV.hasMediaLocal !== false;

  function playTrack(track, playlist = null) {
    if (!track) return;
    if (!hasLocalAudio()) {
      currentTrack = track;
      updateMiniPlayerUI();
      if (root.THPS2ShowToast) {
        root.THPS2ShowToast("Modo Online: áudio extraído do disco roda localmente via ABRIR_PORTAL_THPS2.bat");
      }
      return;
    }
    ensureAudioGraph();
    if (playlist) {
      currentPlaylist = playlist;
      currentIndex = playlist.findIndex((x) => x.id === track.id);
    }
    if (currentTrack && currentTrack.id === track.id && audioEl.src) {
      if (audioEl.paused) audioEl.play().catch(() => {});
      else audioEl.pause();
      updateMiniPlayerUI();
      return;
    }
    const cleanAudioUrl = safeMediaUrl(track.audioUrl);
    if (!cleanAudioUrl) return;
    currentTrack = track;
    audioEl.src = cleanAudioUrl;
    audioEl.loop = isLoop;
    audioEl.play().catch(() => {});
    updateMiniPlayerUI();
  }

  function playTrackById(id) {
    if (!catalog) return;
    const found = catalog.items.find((x) => x.id === id);
    if (found) playTrack(found, filteredList.length ? filteredList : catalog.items);
  }

  function playRawUrl(url, title, metaStr, downloadName) {
    const cleanUrl = safeMediaUrl(url);
    if (!cleanUrl) return;
    ensureAudioGraph();
    currentTrack = {
      id: `custom_${cleanUrl}`,
      title,
      audioUrl: cleanUrl,
      downloadName: downloadName || "audio.wav",
      sampleRateHz: 11025,
      channels: 1,
      address: { summary: metaStr || cleanUrl },
    };
    audioEl.src = cleanUrl;
    audioEl.loop = isLoop;
    audioEl.play().catch(() => {});
    updateMiniPlayerUI();
  }

  function applyFilterAndRender() {
    if (!catalog) return;
    const q = searchQuery.trim().toLowerCase();
    filteredList = catalog.items.filter((it) => {
      if (activeCategory !== "all" && it.category !== activeCategory) return false;
      if (bankFilter !== "all" && it.bank !== bankFilter) return false;
      if (!q) return true;
      const hay = `${it.title} ${it.subtitle} ${it.bank} ${it.sampleRateHz} ${it.address?.summary || ""} ${it.address?.sfxId ?? ""} ${it.skaterName || ""}`.toLowerCase();
      return hay.includes(q);
    });

    const totalPages = Math.max(1, Math.ceil(filteredList.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const start = (currentPage - 1) * PAGE_SIZE;
    const slice = filteredList.slice(start, start + PAGE_SIZE);

    const listEl = document.getElementById("audioListContainer");
    const countEl = document.getElementById("audioFilterCount");
    const pagerEl = document.getElementById("audioPager");
    if (countEl) countEl.textContent = `${filteredList.length.toLocaleString("pt-BR")} áudios nesta seleção`;

    if (listEl) {
      const localMedia = hasLocalAudio();
      const totalItemsFmt = Number(catalog.totalItems || catalog.items?.length || 1005).toLocaleString("pt-BR");
      const cloudNote = localMedia ? "" : `
        <div class="md-forensic-banner" style="margin-bottom:0.65rem;">
          <strong>&#9729; Modo Enciclopédia Online (Vercel):</strong> Todos os <strong>${totalItemsFmt} registros de áudio</strong>, frequências PS1 exatas e endereços em disco/RAM estão disponíveis para pesquisa e cópia. Por conformidade legal, os arquivos <code>.WAV</code> extraídos do disco comercial são gerados e reproduzidos localmente ao executar <code>node tools/build_web_portal.js</code> + <code>ABRIR_PORTAL_THPS2.bat</code>.
        </div>`;
      if (!slice.length) {
        listEl.innerHTML = cloudNote + `<div class="panel" style="text-align:center;color:var(--text-2);">Nenhum áudio encontrado para o filtro atual.</div>`;
      } else {
        listEl.innerHTML = cloudNote + slice.map((it) => {
          const isCur = currentTrack && currentTrack.id === it.id;
          const isPlaying = localMedia && isCur && !audioEl.paused;
          const freqBadge = `${it.sampleRateHz.toLocaleString("pt-BR")} Hz · ${it.channels === 2 ? "Stereo" : "Mono"} · ${it.durationSec.toFixed(2)}s`;
          return `
            <div class="audio-row ${isCur ? "playing" : ""}" data-audio-id="${esc(it.id)}">
              <button class="audio-play-btn" data-play-id="${esc(it.id)}" aria-label="${localMedia ? "Reproduzir" : "Selecionar"} ${esc(it.title)}" title="${localMedia ? "Reproduzir / Pausar" : "Disponível localmente via ABRIR_PORTAL_THPS2.bat"}">${localMedia ? (isPlaying ? "❚❚" : "▶") : "&#128266;"}</button>
              <div style="min-width:0;">
                <div class="audio-title">${esc(it.title)}</div>
                <div class="audio-sub">${esc(it.subtitle)}</div>
                <div class="pill-row" style="margin-top:0.3rem;">
                  <span class="pill pill-amber">${esc(freqBadge)}</span>
                  <span class="pill">${esc(it.bank)}</span>
                  ${it.address?.spuPitchHex ? `<span class="pill pill-cyan">Pitch ${esc(it.address.spuPitchHex)}</span>` : ""}
                </div>
              </div>
              <div class="audio-addr" title="Endereço exato no jogo">${esc(it.address?.summary || "")}</div>
              <div class="audio-actions">
                ${localMedia && it.origAudioUrl ? `<button class="btn btn-xs" data-play-orig="${esc(it.origAudioUrl)}" data-orig-title="Original Redump: ${esc(it.title)}" data-orig-rate="${it.origSampleRateHz || 11025}">Ouvir Orig</button>` : ""}
                <button class="btn btn-xs" data-copy-text="${esc(it.address?.summary || "")}">Copiar Addr</button>
                ${localMedia ? `<a class="btn btn-xs btn-cyan" href="${esc(it.audioUrl)}" download="${esc(it.downloadName)}">&darr; WAV</a>` : `<span class="pill" title="Extraído localmente">WAV Local</span>`}
              </div>
            </div>`;
        }).join("");
      }
    }

    if (pagerEl) {
      pagerEl.innerHTML = `
        <span>Exibindo ${slice.length ? start + 1 : 0}–${start + slice.length} de ${filteredList.length}</span>
        <div style="display:flex;gap:0.4rem;">
          <button class="btn btn-sm" id="audPrevPage" ${currentPage <= 1 ? "disabled" : ""}>&larr; Anterior</button>
          <span class="pill">Página ${currentPage} / ${totalPages}</span>
          <button class="btn btn-sm" id="audNextPage" ${currentPage >= totalPages ? "disabled" : ""}>Próxima &rarr;</button>
        </div>`;
      const prev = document.getElementById("audPrevPage");
      const next = document.getElementById("audNextPage");
      if (prev) prev.onclick = () => { if (currentPage > 1) { currentPage--; applyFilterAndRender(); } };
      if (next) next.onclick = () => { if (currentPage < totalPages) { currentPage++; applyFilterAndRender(); } };
    }
  }

  function populateBankDropdown() {
    const sel = document.getElementById("audioBankSelect");
    if (!sel || !catalog) return;
    const banks = [...new Set(catalog.items.filter((i) => activeCategory === "all" || i.category === activeCategory).map((i) => i.bank))];
    sel.innerHTML = `<option value="all">Todos os bancos (${banks.length})</option>` +
      banks.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    bankFilter = "all";
  }

  function init(audioCatalog) {
    catalog = audioCatalog;
    const tabsEl = document.getElementById("audioCategoryTabs");
    if (tabsEl) {
      const cats = [{ id: "all", label: "Todos", count: catalog.totalItems }, ...catalog.categories];
      tabsEl.innerHTML = cats.map((c) => `
        <button class="tab-btn ${c.id === activeCategory ? "active" : ""}" data-aud-cat="${esc(c.id)}">
          ${esc(c.label)}<span class="cnt">${c.count}</span>
        </button>`).join("");
      tabsEl.addEventListener("click", (e) => {
        const b = e.target.closest("[data-aud-cat]");
        if (!b) return;
        activeCategory = b.dataset.audCat;
        currentPage = 1;
        tabsEl.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("active", x === b));
        populateBankDropdown();
        applyFilterAndRender();
      });
    }

    // VAB Summary table
    const vabTableEl = document.getElementById("vabBanksSummaryBody");
    if (vabTableEl && catalog.vabBanks) {
      vabTableEl.innerHTML = catalog.vabBanks.map((b) => `
        <tr>
          <td><span class="pill ${b.source.includes("THPS1") ? "pill-violet" : "pill-cyan"}">${esc(b.source)}</span></td>
          <td class="mono"><strong>${esc(b.name)}</strong></td>
          <td>${esc(b.desc)}</td>
          <td class="mono">${b.cdHedIdx != null ? b.cdHedIdx : "—"}</td>
          <td class="mono">${esc(b.wadOffsetHex || "—")}</td>
          <td class="mono">${(b.sizeBytes / 1024).toFixed(1)} KB</td>
          <td class="mono">${b.nProg}P / ${b.nTone}T / ${b.nVag} VAG</td>
          <td class="mono"><strong>${b.extractedCount}</strong> ativos</td>
        </tr>`).join("");
    }

    const searchEl = document.getElementById("audioSearchInput");
    if (searchEl) {
      searchEl.addEventListener("input", () => {
        searchQuery = searchEl.value;
        currentPage = 1;
        applyFilterAndRender();
      });
    }
    const bankEl = document.getElementById("audioBankSelect");
    if (bankEl) {
      bankEl.addEventListener("change", () => {
        bankFilter = bankEl.value;
        currentPage = 1;
        applyFilterAndRender();
      });
    }

    const listEl = document.getElementById("audioListContainer");
    if (listEl) {
      listEl.addEventListener("click", (e) => {
        const pBtn = e.target.closest("[data-play-id]");
        if (pBtn) {
          const item = filteredList.find((x) => x.id === pBtn.dataset.playId) || catalog.items.find((x) => x.id === pBtn.dataset.playId);
          if (item) playTrack(item, filteredList);
          return;
        }
        const oBtn = e.target.closest("[data-play-orig]");
        if (oBtn) {
          playRawUrl(oBtn.dataset.playOrig, oBtn.dataset.origTitle, `Original Redump · ${oBtn.dataset.origRate} Hz Mono`, "original_redump.wav");
          return;
        }
        const cBtn = e.target.closest("[data-copy-text]");
        if (cBtn && root.THPS2CopyText) root.THPS2CopyText(cBtn.dataset.copyText);
      });
    }

    // Wire sticky mini-player controls
    const playBtn = document.getElementById("spPlayBtn");
    const prevBtn = document.getElementById("spPrevBtn");
    const nextBtn = document.getElementById("spNextBtn");
    const loopBtn = document.getElementById("spLoopBtn");
    const seekEl = document.getElementById("spSeek");
    const timeEl = document.getElementById("spTime");
    const volEl = document.getElementById("spVol");

    if (playBtn) {
      playBtn.onclick = () => {
        if (!currentTrack && filteredList.length) { playTrack(filteredList[0], filteredList); return; }
        if (!currentTrack) return;
        ensureAudioGraph();
        if (audioEl.paused) audioEl.play().catch(() => {});
        else audioEl.pause();
        updateMiniPlayerUI();
      };
    }
    if (prevBtn) {
      prevBtn.onclick = () => {
        if (!currentPlaylist.length) return;
        const ni = (currentIndex - 1 + currentPlaylist.length) % currentPlaylist.length;
        playTrack(currentPlaylist[ni], currentPlaylist);
      };
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        if (!currentPlaylist.length) return;
        const ni = (currentIndex + 1) % currentPlaylist.length;
        playTrack(currentPlaylist[ni], currentPlaylist);
      };
    }
    if (loopBtn) {
      loopBtn.onclick = () => {
        isLoop = !isLoop;
        audioEl.loop = isLoop;
        updateMiniPlayerUI();
      };
    }
    if (seekEl) {
      seekEl.addEventListener("input", () => {
        if (isFinite(audioEl.duration) && audioEl.duration > 0) {
          audioEl.currentTime = (Number(seekEl.value) / 1000) * audioEl.duration;
        }
      });
    }
    if (volEl) {
      volEl.addEventListener("input", () => { audioEl.volume = Number(volEl.value); });
    }

    audioEl.addEventListener("timeupdate", () => {
      if (seekEl && isFinite(audioEl.duration) && audioEl.duration > 0) {
        seekEl.value = String(Math.round((audioEl.currentTime / audioEl.duration) * 1000));
      }
      if (timeEl) timeEl.textContent = `${fmtTime(audioEl.currentTime)} / ${fmtTime(audioEl.duration)}`;
    });
    audioEl.addEventListener("play", updateMiniPlayerUI);
    audioEl.addEventListener("pause", updateMiniPlayerUI);
    audioEl.addEventListener("ended", () => {
      if (!isLoop && currentPlaylist.length > 1 && currentIndex >= 0 && currentIndex + 1 < currentPlaylist.length) {
        playTrack(currentPlaylist[currentIndex + 1], currentPlaylist);
      } else {
        updateMiniPlayerUI();
      }
    });

    const totalItemsFmt = Number(catalog.totalItems || catalog.items?.length || 1005).toLocaleString("pt-BR");
    const spTitle = document.getElementById("spTitle");
    if (spTitle && !currentTrack) spTitle.textContent = `Selecione qualquer áudio dos ${totalItemsFmt} disponíveis`;
    const totalInline = document.getElementById("audioTotalInline");
    if (totalInline) totalInline.textContent = `${totalItemsFmt} áudios`;

    populateBankDropdown();
    applyFilterAndRender();
  }

  root.THPS2AudioPlayer = {
    init,
    playTrack,
    playTrackById,
    playRawUrl,
    pause: () => { audioEl.pause(); updateMiniPlayerUI(); },
    getState: () => ({ playing: !audioEl.paused, currentId: currentTrack?.id || null, currentTime: audioEl.currentTime, duration: audioEl.duration }),
  };
})(typeof window !== "undefined" ? window : globalThis);
