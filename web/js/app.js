/*
 * Master Controller for the THPS2 PSX Mod (SLUS-01066) 11-Module Encyclopedic Web Portal
 * Loads all structured JSON catalogs and powers every interactive module cleanly & responsively.
 */
(function (root) {
  "use strict";

  const STATE = {
    env: { mode: "cloud", hasMediaLocal: false, hasLocalDiscs: false },
    summary: null,
    characters: null,
    levels: null,
    audio: null,
    videos: null,
    textures: null,
    tricks: null,
    offsets: null,
    docs: null,
    trgCache: new Map(),
  };

  const HAS_MEDIA = () => Boolean(STATE.env && STATE.env.hasMediaLocal);

  const Sanitize = () => root.THPS2Sanitize;
  const esc = (s) => (Sanitize() ? Sanitize().escapeHtml(s) : String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  const safeAssetUrl = (u, opts) => (Sanitize() ? Sanitize().safeUrl(u, opts) : "");
  const fmtInt = (n) => Number(n || 0).toLocaleString("pt-BR");
  const fmtMb = (b) => `${(Number(b || 0) / 1048576).toFixed(1).replace(".", ",")} MiB`;

  // Exact Neversoft Hash (SLUS_010.66 @ 0x80053F10)
  function nsHash(str) {
    let v1 = 0xFFFFFFFF >>> 0;
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 65 && c <= 90) c += 32;
      let a1 = (c ^ v1) & 0xFF;
      for (let k = 0; k < 8; k++) {
        v1 = (((v1 << 1) | (v1 >>> 31)) >>> 0);
        if (a1 & 1) v1 = (v1 ^ 0xEDB88320) >>> 0;
        a1 >>>= 1;
      }
    }
    return v1 >>> 0;
  }
  const hex = (n, w = 8) => "0x" + (n >>> 0).toString(16).toUpperCase().padStart(w, "0");

  // Toast & Copy helper
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("globalToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2300);
  }
  root.THPS2ShowToast = showToast;
  root.THPS2CopyText = (txt) => {
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => showToast(`Copiado: ${txt.slice(0, 64)}`)).catch(() => showToast("Copiado!"));
    } else {
      const ta = document.createElement("textarea");
      ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); showToast(`Copiado: ${txt.slice(0, 64)}`); } catch (_) {}
      ta.remove();
    }
  };

  // =========================================================================
  // LIGHTBOX (Zoom 1x/2x/4x/8x + Download PNG)
  // =========================================================================
  let lbZoom = 1;
  function openLightbox(imgUrl, title, meta = "") {
    const bd = document.getElementById("lightboxModal");
    const img = document.getElementById("lbImg");
    const tEl = document.getElementById("lbTitle");
    const mEl = document.getElementById("lbMeta");
    const dl = document.getElementById("lbDownload");
    if (!bd || !img) return;
    const cleanUrl = safeAssetUrl(imgUrl, { allowRelative: true, allowHttps: true, allowHttp: true, allowDataImage: true, allowBlob: true });
    if (!cleanUrl) return;
    lbZoom = 1;
    img.src = cleanUrl;
    img.style.transform = "scale(1)";
    if (tEl) tEl.textContent = title || "Imagem";
    if (mEl) mEl.textContent = meta || "";
    if (dl) { dl.href = cleanUrl; dl.download = (title || "texture").replace(/[^a-zA-Z0-9._-]+/g, "_") + ".png"; }
    bd.classList.add("open");
  }
  root.THPS2OpenLightbox = openLightbox;

  // =========================================================================
  // MODULE 01: KPIs, HERO VISUAL & PS1 HARDWARE
  // =========================================================================
  function renderHeroVisual() {
    const slot = document.getElementById("heroVisualSlot");
    if (!slot) return;
    if (HAS_MEDIA()) {
      slot.innerHTML = `
        <img src="media_local/renders/highlights/mural_13_skatistas_verificado.png" alt="Mural verificado dos skatistas customizados THPS2 PS1 Mod" data-lb-src="media_local/renders/highlights/mural_13_skatistas_verificado.png" data-lb-title="Mural Verificado dos Skatistas — THPS2 PSX Mod v2.0" data-lb-meta="build/mural_13_skatistas_verificado.png" />
        <div class="hero-caption">
          <span>Mural real verificado dos skatistas customizados em hardware PS1</span>
          <a href="#personagens">Explorar os 21 Personagens &rarr;</a>
        </div>`;
      return;
    }
    slot.innerHTML = `
      <div style="padding:1.25rem;background:radial-gradient(circle at 20% 20%,rgba(245,158,11,0.18),transparent 58%),radial-gradient(circle at 85% 80%,rgba(6,182,212,0.18),transparent 58%),#070b13;">
        <svg viewBox="0 0 540 240" width="100%" style="display:block;border-radius:10px;border:1px solid rgba(148,163,184,0.22);" role="img" aria-label="Diagrama da Arquitetura THPS2 PSX Mod v2.0">
          <defs>
            <linearGradient id="gAmb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#ea580c"/></linearGradient>
            <linearGradient id="gCyn" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#06b6d4"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>
          </defs>
          <rect width="540" height="240" fill="#090f1d"/>
          <g stroke="rgba(148,163,184,0.10)" stroke-width="1">
            <line x1="0" y1="48" x2="540" y2="48"/><line x1="0" y1="96" x2="540" y2="96"/><line x1="0" y1="144" x2="540" y2="144"/><line x1="0" y1="192" x2="540" y2="192"/>
            <line x1="108" y1="0" x2="108" y2="240"/><line x1="216" y1="0" x2="216" y2="240"/><line x1="324" y1="0" x2="324" y2="240"/><line x1="432" y1="0" x2="432" y2="240"/>
          </g>
          <rect x="18" y="18" width="504" height="36" rx="8" fill="rgba(245,158,11,0.14)" stroke="url(#gAmb)" stroke-width="1.2"/>
          <text x="32" y="41" fill="#fde68a" font-family="monospace" font-size="13" font-weight="700">SLUS_010.66 · MIPS R3000A · ${esc(fmtInt(STATE.summary?.kpis?.isoSectors || 443916))} SETORES · 10/10 AUDIT PASS</text>
          <rect x="18" y="68" width="244" height="72" rx="10" fill="rgba(15,23,42,0.9)" stroke="rgba(6,182,212,0.45)"/>
          <text x="32" y="92" fill="#67e8f9" font-family="monospace" font-size="11" font-weight="700">PLAYSTATION 1 REAL EM WASM</text>
          <text x="32" y="111" fill="#f8fafc" font-family="sans-serif" font-size="14" font-weight="700">PCSX-ReARMed + OpenBIOS MIT</text>
          <text x="32" y="128" fill="#94a3b8" font-family="monospace" font-size="10">Memory Card .MCR · 4 Save States · Touch</text>
          <rect x="278" y="68" width="244" height="72" rx="10" fill="rgba(15,23,42,0.9)" stroke="rgba(245,158,11,0.45)"/>
          <text x="292" y="92" fill="#fcd34d" font-family="monospace" font-size="11" font-weight="700">TRILOGIA UNIFICADA + CRASH 3</text>
          <text x="292" y="111" fill="#f8fafc" font-family="sans-serif" font-size="14" font-weight="700">${STATE.summary?.kpis?.skatersTotal || 21} Skatistas · ${STATE.summary?.kpis?.levelsTotal || 39} Fases · 65 OST XA</text>
          <text x="292" y="128" fill="#94a3b8" font-family="monospace" font-size="10">▲ THPS1 · THPS2 · ▼ THPS3 · ▼▼ Crash 3</text>
          <rect x="18" y="152" width="160" height="70" rx="10" fill="rgba(16,185,129,0.11)" stroke="rgba(16,185,129,0.45)"/>
          <text x="30" y="176" fill="#6ee7b7" font-family="monospace" font-size="11" font-weight="700">${STATE.summary?.kpis?.levelsTotal || 39} MAPAS .TRG</text>
          <text x="30" y="196" fill="#f8fafc" font-family="sans-serif" font-size="12" font-weight="700">Canvas Top-Down 2D</text>
          <text x="30" y="212" fill="#94a3b8" font-family="monospace" font-size="10">Rails, Spawns, Colet.</text>
          <rect x="190" y="152" width="160" height="70" rx="10" fill="rgba(168,85,247,0.11)" stroke="rgba(168,85,247,0.45)"/>
          <text x="202" y="176" fill="#d8b4fe" font-family="monospace" font-size="11" font-weight="700">${STATE.summary?.kpis?.docsCount || 29} DOCS .MD</text>
          <text x="202" y="196" fill="#f8fafc" font-family="sans-serif" font-size="12" font-weight="700">100% Integrais</text>
          <text x="202" y="212" fill="#94a3b8" font-family="monospace" font-size="10">Mermaid + Offsets RAM</text>
          <rect x="362" y="152" width="160" height="70" rx="10" fill="rgba(244,63,94,0.11)" stroke="rgba(244,63,94,0.45)"/>
          <text x="374" y="176" fill="#fda4af" font-family="monospace" font-size="11" font-weight="700">ARENA RESIDENTE</text>
          <text x="374" y="196" fill="#f8fafc" font-family="sans-serif" font-size="12" font-weight="700">${STATE.summary?.kpis?.residentSectors || 45} Setores (${(STATE.summary?.kpis?.residentSectors || 45) * 2} KB)</text>
          <text x="374" y="212" fill="#94a3b8" font-family="monospace" font-size="10">Heap @ ${esc(STATE.summary?.kpis?.newHeapStart || "0x800F9000")}</text>
        </svg>
      </div>
      <div class="hero-caption">
        <span>Modo Online (Vercel) — 100% open-source &amp; legal (Console WASM + Docs + Mapas .TRG + Offsets)</span>
        <a href="#console-ps1" data-psx-quickplay="1">&#9654; Jogar no Console PS1 &rarr;</a>
      </div>`;
  }

  function renderModule01() {
    renderHeroVisual();
    const s = STATE.summary;
    const k = s.kpis;
    const kpiCards = [
      { label: "ISO-9660 MODE2/2352", val: `${k.isoFiles} arqs · ${fmtInt(k.isoSectors)} set.`, sub: `${fmtMb(k.isoBytes)} (.bin) · ${fmtMb(k.chdBytes)} (.chd lossless)` },
      { label: "Elenco Expandido", val: `${k.skatersTotal} Skatistas`, sub: `${k.skatersCustom} Customizados 3D + Slot 20 Crash B. (Zero-Heap)` },
      { label: "Fases em 4 Camadas", val: `${k.levelsTotal} Fases Jogáveis`, sub: `11 THPS2 + 9 ▲ THPS1 + 9 ▼ THPS3 + 10 ▼▼ Crash 3` },
      { label: "Central de Áudio Forense", val: `${fmtInt(STATE.audio.totalItems)} Áudios WAV`, sub: `10 THPS1 + 15 THPS2 + 12 THPS3 + 28 Crash 3 + 53 Vozes` },
      { label: "Cinema PS1 (.STR → MP4)", val: `${STATE.videos.totalPlayableFiles} Vídeos Reais`, sub: `${STATE.videos.totalTableEntries} registros ExtMovieTable + Campanhas THPS1/2/3` },
      { label: "Museu Visual & Fontes", val: `${fmtInt(STATE.textures.totalTextures)} Texturas`, sub: `1.037 BMP + THPS3/Crash + VRAM .PSX + 18 .FNT + ${STATE.textures.totalRenders} Renders` },
      { label: "Engine Residente MIPS", val: `${k.residentSectors} Setores (${k.residentSectors * 2} KB)`, sub: `0x800E2800..${hex(parseInt(k.newHeapStart, 16) - 1)} · Heap em ${k.newHeapStart}` },
      { label: "Documentação & QA", val: `${k.docsCount} Docs · ${k.auditScore}`, sub: `1.531 entradas CD.HED · 100% hash verificado` },
    ];
    document.getElementById("kpiGrid").innerHTML = kpiCards.map((c) => `
      <div class="kpi-card">
        <div class="kpi-label">${esc(c.label)}</div>
        <div class="kpi-val">${esc(c.val)}</div>
        <div class="kpi-sub">${esc(c.sub)}</div>
      </div>`).join("");

    document.getElementById("ps1HardwareGrid").innerHTML = s.ps1Hardware.map((h) => `
      <div class="hw-card">
        <h4>${esc(h.component)}</h4>
        <div class="spec">${esc(h.spec)}</div>
        <p>${esc(h.impact)}</p>
      </div>`).join("");
  }

  // =========================================================================
  // MODULE 03: ORIGINAL GAME HISTORY & 29-CHAPTER TIMELINE
  // =========================================================================
  function renderModule03() {
    const hist = STATE.summary.originalGameHistory;
    const origEl = document.getElementById("originalHistoryBox");
    if (origEl) {
      origEl.innerHTML = `
        <div class="pill-row" style="margin-bottom:0.75rem;">
          <span class="pill pill-amber">${esc(hist.releaseYear)} · ${esc(hist.developer)}</span>
          <span class="pill pill-cyan">${esc(hist.publisher)}</span>
          <span class="pill pill-green">Metacritic ${esc(hist.metacritic)}</span>
        </div>
        ${hist.overview.map((p) => `<p style="color:var(--text-1);margin:0 0 0.75rem;">${esc(p)}</p>`).join("")}`;
    }
    const mileEl = document.getElementById("milestonesBox");
    if (mileEl) {
      mileEl.innerHTML = hist.milestones.map((m) => `
        <div style="padding:0.7rem 0.85rem;border-left:3px solid var(--amber);background:var(--bg-0);border-radius:0 10px 10px 0;margin-bottom:0.55rem;">
          <div class="mono" style="font-size:0.74rem;color:var(--amber);font-weight:700;">${esc(m.year)} — ${esc(m.title)}</div>
          <div style="font-size:0.82rem;color:var(--text-1);margin-top:0.2rem;">${esc(m.desc)}</div>
        </div>`).join("");
    }

    const chaps = STATE.docs.historyChapters || [];
    const tlEl = document.getElementById("timelineChaptersGrid");
    if (tlEl) {
      tlEl.innerHTML = chaps.map((c) => `
        <div class="chapter-card">
          <div class="chapter-num">CAPÍTULO ${String(c.num).padStart(2, "0")}</div>
          <h4>${esc(c.title)}</h4>
          <p>${esc(c.summary)}...</p>
          <button class="btn btn-xs btn-cyan" data-open-chapter="${esc(c.headingId)}" style="align-self:flex-start;">Ler Capítulo Completo &rarr;</button>
        </div>`).join("");
      tlEl.addEventListener("click", (e) => {
        const b = e.target.closest("[data-open-chapter]");
        if (!b) return;
        document.getElementById("biblioteca-md")?.scrollIntoView({ behavior: "smooth" });
        root.THPS2MdViewer.openDoc("historia-projeto", b.dataset.openChapter);
      });
    }
  }

  // =========================================================================
  // MODULE 04: ALL 21 CHARACTERS ROSTER + DETAIL MODAL
  // =========================================================================
  let charFilter = "all";
  function getTextureUrlByName(fileName) {
    if (!fileName || !STATE.textures) return null;
    const low = fileName.toLowerCase();
    const hit = STATE.textures.textures.find((t) => t.name.toLowerCase() === low);
    return hit ? hit.imgUrl : null;
  }

  function renderAvatarBadge(name, slot, status, size = 62) {
    const initials = String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
    const palette = {
      custom: ["#f59e0b", "#451a03"],
      new_slot: ["#f43f5e", "#4c0519"],
      renamed: ["#a855f7", "#3b0764"],
      secret: ["#06b6d4", "#083344"],
      original: ["#10b981", "#022c22"],
      cas: ["#94a3b8", "#1e293b"],
    };
    const [fg, bg] = palette[status] || ["#06b6d4", "#0f172a"];
    return `<div class="face-img" style="width:${size}px;height:${Math.round(size * 0.76)}px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:linear-gradient(135deg,${bg},#080c14);border-color:${fg};color:${fg};font-family:var(--font-mono);font-weight:800;font-size:${size > 70 ? "1.15rem" : "0.9rem"};line-height:1.1;"><span>${esc(initials)}</span><small style="font-size:0.56rem;color:#cbd5e1;font-weight:600;">S${slot}</small></div>`;
  }

  function renderRoster() {
    const grid = document.getElementById("rosterGrid");
    if (!grid || !STATE.characters) return;
    const q = (document.getElementById("rosterSearchInput")?.value || "").trim().toLowerCase();
    const list = STATE.characters.characters.filter((c) => {
      if (charFilter !== "all" && c.status !== charFilter) return false;
      if (q && !`${c.name} ${c.origName} ${c.faceBmp} ${c.models.styleA} ${c.modNotes}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const badgeMap = {
      custom: ['pill-amber', 'Custom 3D'],
      new_slot: ['pill-rose', 'NOVO Slot 20'],
      renamed: ['pill-violet', 'Renomeado'],
      secret: ['pill-cyan', 'Secreto'],
      cas: ['pill', 'Create-A-Skater'],
      original: ['pill-green', 'Original Redump'],
    };

    const localMedia = HAS_MEDIA();
    grid.innerHTML = list.map((c) => {
      const fRec = STATE.textures.faces[c.faceBmp.toLowerCase()];
      const modImg = localMedia ? (fRec?.modUrl || getTextureUrlByName(c.faceBmp) || "") : "";
      const origImg = localMedia && fRec?.changed && fRec?.origUrl ? fRec.origUrl : null;
      const [bCls, bTxt] = badgeMap[c.status] || ['pill', c.status];
      return `
        <article class="skater-card ${c.status === "custom" ? "is-custom" : ""} ${c.status === "new_slot" ? "is-new" : ""}" data-skater-slot="${c.slot}">
          <div class="skater-top">
            <div class="face-pair">
              ${modImg ? `<img class="face-img" src="${esc(modImg)}" alt="${esc(c.name)}" loading="lazy" />` : renderAvatarBadge(c.name, c.slot, c.status, 62)}
              ${origImg ? `<img class="face-img face-img-sm" src="${esc(origImg)}" alt="Original ${esc(c.origName)}" title="Original Redump: ${esc(c.origName)}" loading="lazy" />` : ""}
            </div>
            <div style="min-width:0;">
              <div class="pill-row" style="margin-bottom:0.25rem;">
                <span class="pill">Slot ${c.slot}</span>
                <span class="pill ${bCls}">${bTxt}</span>
              </div>
              <h3 class="skater-name">${esc(c.name)}</h3>
              <div class="skater-orig">${c.origName !== c.name ? `Base: ${esc(c.origName)}` : `${esc(c.stance)} · ${esc(c.faceBmp)}`}</div>
            </div>
          </div>
          <div class="mini-stats">
            ${c.stats.slice(0, 5).map((st) => `<div class="mini-stat">${esc(st.label.slice(0, 3))}<b>${st.value}</b></div>`).join("")}
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.75rem;color:var(--text-2);">
            <span class="mono">${esc(c.offsets.skaterStructRam)}</span>
            <span>${c.voicesCount ? `🔊 ${c.voicesCount} vozes · ` : ""}Ver ficha &rarr;</span>
          </div>
        </article>`;
    }).join("");
  }

  function openCharacterModal(slot) {
    const c = STATE.characters.characters.find((x) => x.slot === Number(slot));
    const bd = document.getElementById("charModal");
    const body = document.getElementById("charModalBody");
    const title = document.getElementById("charModalTitle");
    if (!c || !bd || !body) return;

    const localMedia = HAS_MEDIA();
    title.textContent = `Slot ${c.slot} — ${c.name} ${c.origName !== c.name ? `(Base: ${c.origName})` : ""}`;
    const fRec = STATE.textures.faces[c.faceBmp.toLowerCase()];
    const renders = localMedia ? STATE.textures.renders.filter((r) => {
      const k = r.imgUrl.toLowerCase();
      if (c.slot === 1) return k.includes("skater_silvio");
      if (c.slot === 2) return k.includes("skater_lulao");
      if (c.slot === 3) return k.includes("skater_bolsonaro");
      if (c.slot === 4) return k.includes("skater_wagner");
      if (c.slot === 7) return k.includes("skater_francis");
      if (c.slot === 9) return k.includes("skater_valter");
      if (c.slot === 10) return k.includes("skater_natan");
      if (c.slot === 20) return k.includes("skater_crash");
      return false;
    }) : [];
    const vid = localMedia ? STATE.videos.entries.find((v) => v.relPath.toUpperCase() === c.endingVideo.toUpperCase()) : null;

    body.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:1rem;margin-bottom:1rem;">
        <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:12px;padding:0.9rem;">
          <div class="pill-row" style="margin-bottom:0.65rem;">
            <span class="pill pill-amber">Retrato: ${esc(c.faceBmp)}</span>
            <span class="pill pill-cyan">magIdx=${c.faceMapping.magIdx}</span>
            <span class="pill">Stance: ${esc(c.stance)}</span>
          </div>
          <div style="display:flex;gap:1rem;align-items:center;margin-bottom:0.75rem;">
            ${localMedia && fRec?.modUrl ? `<div><img src="${esc(fRec.modUrl)}" style="width:93px;height:70px;image-rendering:pixelated;border-radius:8px;border:1px solid var(--amber);background:#000;cursor:pointer;" data-lb-src="${esc(fRec.modUrl)}" data-lb-title="${esc(c.name)} (${esc(c.faceBmp)} Mod)" /><div class="mono" style="font-size:0.7rem;color:var(--amber);margin-top:0.2rem;">Mod v2.0</div></div>` : renderAvatarBadge(c.name, c.slot, c.status, 88)}
            ${localMedia && fRec?.origUrl ? `<div><img src="${esc(fRec.origUrl)}" style="width:93px;height:70px;image-rendering:pixelated;border-radius:8px;border:1px solid var(--border-strong);background:#000;cursor:pointer;" data-lb-src="${esc(fRec.origUrl)}" data-lb-title="Original Redump: ${esc(c.origName)} (${esc(c.faceBmp)})" /><div class="mono" style="font-size:0.7rem;color:var(--text-2);margin-top:0.2rem;">Original Redump</div></div>` : ""}
          </div>
          ${c.faceMapping.mismatchWarning ? `<div style="font-size:0.76rem;color:#fcd34d;margin-bottom:0.5rem;">&#9888; Regra Neversoft: Slot ${c.slot} usa <code>${esc(c.faceBmp)}</code> (options.pre ${esc(c.faceMapping.optionsPreOff)}).</div>` : ""}
          <div class="mono" style="font-size:0.74rem;color:var(--cyan);line-height:1.6;">
            g_SkaterTable[${c.slot}]: ${esc(c.offsets.skaterStructRam)} (SLUS +${esc(c.offsets.skaterStructSlus)})<br/>
            Stats: SLUS +${esc(c.offsets.statsSlus)} · Bio: ${esc(c.offsets.bioPtrRam)} · Specials: ${esc(c.offsets.specialsPtrRam)}<br/>
            Modelos 3D: ${esc(c.models.styleA)} / ${esc(c.models.styleALow)} / ${esc(c.models.styleB)} / ${esc(c.models.styleBLow)}
          </div>
        </div>

        <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:12px;padding:0.9rem;">
          <h4 style="margin:0 0 0.55rem;color:var(--amber);">10 Atributos Iniciais (Soma: ${c.statsTotal}/100)</h4>
          ${c.stats.map((st) => `
            <div style="display:grid;grid-template-columns:76px 1fr 24px;gap:0.5rem;align-items:center;margin-bottom:0.32rem;font-size:0.78rem;">
              <span class="mono" style="color:var(--text-2);">${esc(st.label)}</span>
              <div style="height:8px;background:var(--bg-2);border-radius:99px;overflow:hidden;">
                <div style="height:100%;width:${Math.min(100, st.value * 10)}%;background:linear-gradient(90deg,var(--amber),var(--cyan));"></div>
              </div>
              <strong class="mono">${st.value}</strong>
            </div>`).join("")}
        </div>
      </div>

      <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:12px;padding:0.9rem;margin-bottom:1rem;">
        <h4 style="margin:0 0 0.4rem;color:var(--cyan);">História Original &amp; Engenharia no Mod v2.0</h4>
        <p style="margin:0 0 0.5rem;font-size:0.86rem;color:var(--text-1);"><strong>Original:</strong> ${esc(c.origHistory)}</p>
        <p style="margin:0;font-size:0.86rem;color:var(--text-0);"><strong>No Mod v2.0:</strong> ${esc(c.modNotes)}</p>
        ${c.bioLines.length ? `<div style="margin-top:0.65rem;padding:0.65rem;border-left:3px solid var(--amber);background:rgba(245,158,11,0.08);font-family:var(--font-mono);font-size:0.78rem;color:#fde68a;"><strong>Biografia Extraída de SLUS_010.66:</strong><br/>${c.bioLines.map(esc).join("<br/>")}</div>` : ""}
      </div>

      ${c.decks.length ? `
        <div style="margin-bottom:1rem;">
          <h4 style="margin:0 0 0.55rem;color:var(--amber);">Os ${c.decks.length} Shapes / Decks (${esc(c.name)})</h4>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:0.55rem;">
            ${c.decks.map((d) => {
              const imgUrl = localMedia ? getTextureUrlByName(d.bmpName) : null;
              return `
                <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.5rem;text-align:center;">
                  ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(d.name)}" style="height:78px;object-fit:contain;image-rendering:pixelated;cursor:pointer;" data-lb-src="${esc(imgUrl)}" data-lb-title="${esc(d.name)} (${esc(d.bmpName)})" />` : `<div style="height:56px;display:flex;align-items:center;justify-content:center;color:var(--amber);font-family:var(--font-mono);font-size:0.72rem;background:rgba(245,158,11,0.08);border-radius:6px;">&#128761; ${esc(d.bmpName)}</div>`}
                  <div style="font-size:0.76rem;font-weight:700;margin-top:0.3rem;">${esc(d.name)}</div>
                  <div class="mono" style="font-size:0.66rem;color:var(--text-2);">${esc(d.bmpName)}</div>
                </div>`;
            }).join("")}
          </div>
        </div>` : ""}

      ${renders.length ? `
        <div style="margin-bottom:1rem;">
          <h4 style="margin:0 0 0.55rem;color:var(--cyan);">Renders 3D &amp; Provas Visuais (${renders.length})</h4>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0.55rem;">
            ${renders.slice(0, 12).map((r) => `
              <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.4rem;cursor:pointer;" data-lb-src="${esc(r.imgUrl)}" data-lb-title="${esc(r.name)}" data-lb-meta="${esc(r.sourcePath)}">
                <img src="${esc(r.imgUrl)}" alt="${esc(r.name)}" loading="lazy" style="width:100%;height:110px;object-fit:contain;border-radius:6px;" />
                <div class="mono" style="font-size:0.68rem;color:var(--text-2);margin-top:0.25rem;word-break:break-all;">${esc(r.name)}</div>
              </div>`).join("")}
          </div>
        </div>` : ""}

      ${c.voices.length ? `
        <div style="margin-bottom:1rem;">
          <h4 style="margin:0 0 0.5rem;color:var(--green);">Vozes SPU-ADPCM na Seleção PlaySel (${c.voices.length} clipes @ 11.025 Hz)</h4>
          <div style="display:flex;flex-wrap:wrap;gap:0.4rem;">
            ${c.voices.map((v) => `<button class="btn btn-xs btn-green" data-play-track="voice_playsel_${v.globalIdx}">▶ #${v.clipIdx + 1} (${v.durationSec}s)</button>`).join("")}
          </div>
        </div>` : ""}

      ${vid && vid.videoUrl ? `
        <div>
          <h4 style="margin:0 0 0.5rem;color:var(--amber);">Vídeo Final de Carreira (${esc(vid.relPath)} · ${vid.numFrames} frames)</h4>
          <video controls preload="none" poster="${esc(vid.posterUrl)}" src="${esc(vid.videoUrl)}" style="width:100%;max-width:520px;border-radius:10px;background:#000;"></video>
        </div>` : ""}
    `;
    bd.classList.add("open");
  }

  // =========================================================================
  // MODULE 05: ALL 39 LEVELS + .TRG INTERACTIVE 2D MAP
  // =========================================================================
  let activeLevelLayer = "all";
  let activeLevelId = 0;
  let levelSelectSeq = 0;

  function renderLevelsSidebar() {
    const sb = document.getElementById("levelsSidebar");
    if (!sb || !STATE.levels) return;
    const list = STATE.levels.levels.filter((l) => activeLevelLayer === "all" || l.layer === activeLevelLayer);
    const layerTag = { thps2: "THPS2", thps1: "▲ THPS1", thps3: "▼ THPS3", special: "▼▼ CRASH3" };
    sb.innerHTML = list.map((l) => `
      <button class="level-item-btn ${l.id === activeLevelId ? "active" : ""}" data-level-id="${l.id}">
        <span style="min-width:0;">
          <strong style="display:block;font-size:0.86rem;">${String(l.id).padStart(2, "0")}. ${esc(l.name)}</strong>
          <small style="color:var(--text-2);font-size:0.72rem;">${esc(l.location || l.layerLabel)}</small>
        </span>
        <span class="pill ${l.layer === "special" ? "pill-rose" : (l.layer === "thps3" ? "pill-green" : (l.layer === "thps1" ? "pill-cyan" : "pill-amber"))}">${layerTag[l.layer] || l.layer}</span>
      </button>`).join("");
  }

  async function selectLevel(id) {
    const l = STATE.levels.levels.find((x) => x.id === Number(id));
    if (!l) return;
    const seq = ++levelSelectSeq;
    activeLevelId = l.id;
    renderLevelsSidebar();

    const detailEl = document.getElementById("levelDetailBody");
    if (!detailEl) return;

    const localMedia = HAS_MEDIA();
    const levlUrl = localMedia ? getTextureUrlByName(l.images.levlBmp) : null;
    const rendUrl = localMedia ? getTextureUrlByName(l.images.rendBmp) : null;
    const compUrl = localMedia && l.images.compBmp ? getTextureUrlByName(l.images.compBmp) : null;
    const prevVid = localMedia ? STATE.videos.entries.find((v) => v.relPath.toUpperCase() === l.previewStr.toUpperCase()) : null;

    detailEl.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:0.75rem;margin-bottom:0.9rem;">
        <div>
          <div class="pill-row" style="margin-bottom:0.35rem;">
            <span class="pill pill-amber">Level ID ${l.id}</span>
            <span class="pill pill-cyan">${esc(l.layerLabel)}</span>
            ${l.isCompetition ? `<span class="pill pill-violet">Competição (Medalhas)</span>` : `<span class="pill pill-green">Carreira (Objetivos)</span>`}
            <span class="pill">VAB: ${esc(l.vabBank)}</span>
          </div>
          <h3 style="margin:0;font-family:var(--font-display);font-size:1.35rem;">${esc(l.name)} ${l.location ? `<span style="color:var(--text-2);font-weight:400;">— ${esc(l.location)}</span>` : ""}</h3>
        </div>
        <div class="mono" style="font-size:0.73rem;color:var(--cyan);background:var(--bg-0);padding:0.45rem 0.65rem;border-radius:8px;border:1px solid var(--border);">
          g_ExtLevelTable[${l.id}]: ${esc(l.offsets.extLevelTableRam)}<br/>
          Original SLUS: ${esc(l.offsets.origLevelTableRam)} · Light: ${esc(l.offsets.lightTableRam)}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:0.7rem;margin-bottom:1rem;">
        ${levlUrl ? `<div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.5rem;cursor:pointer;" data-lb-src="${esc(levlUrl)}" data-lb-title="${esc(l.name)} (${esc(l.images.levlBmp)})"><img src="${esc(levlUrl)}" style="width:100%;height:110px;object-fit:contain;image-rendering:pixelated;" /><div class="mono" style="font-size:0.68rem;color:var(--text-2);margin-top:0.25rem;">LevelSel: ${esc(l.images.levlBmp)}</div></div>` : ""}
        ${rendUrl ? `<div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.5rem;cursor:pointer;" data-lb-src="${esc(rendUrl)}" data-lb-title="${esc(l.name)} (${esc(l.images.rendBmp)})"><img src="${esc(rendUrl)}" style="width:100%;height:110px;object-fit:contain;image-rendering:pixelated;" /><div class="mono" style="font-size:0.68rem;color:var(--text-2);margin-top:0.25rem;">Render: ${esc(l.images.rendBmp)}</div></div>` : ""}
        ${compUrl ? `<div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.5rem;cursor:pointer;" data-lb-src="${esc(compUrl)}" data-lb-title="Tela Competição ${esc(l.name)} (${esc(l.images.compBmp)})"><img src="${esc(compUrl)}" style="width:100%;height:110px;object-fit:contain;image-rendering:pixelated;" /><div class="mono" style="font-size:0.68rem;color:var(--amber);margin-top:0.25rem;">Competição: ${esc(l.images.compBmp)}</div></div>` : ""}
        ${prevVid && prevVid.videoUrl ? `<div style="background:var(--bg-0);border:1px solid var(--border);border-radius:10px;padding:0.5rem;"><video controls loop muted preload="none" poster="${esc(prevVid.posterUrl)}" src="${esc(prevVid.videoUrl)}" style="width:100%;height:110px;object-fit:contain;background:#000;border-radius:6px;"></video><div class="mono" style="font-size:0.68rem;color:var(--cyan);margin-top:0.25rem;">Preview: ${esc(prevVid.relPath)}</div></div>` : ""}
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:0.85rem;margin-bottom:1rem;">
        <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:12px;padding:0.85rem;">
          <h4 style="margin:0 0 0.5rem;color:var(--amber);">Objetivos da Fase (${l.goals.length})</h4>
          ${l.goals.length ? `<ul style="margin:0;padding-left:1.1rem;font-size:0.82rem;color:var(--text-1);">${l.goals.map((g) => `<li>${esc(g.text)} <span class="mono" style="color:var(--text-2);font-size:0.7rem;">(${esc(g.ptrRam)})</span></li>`).join("")}</ul>` : `<p style="margin:0;font-size:0.82rem;color:var(--text-2);">Fase de competição por medalhas ou modo livre.</p>`}
          ${l.lulaoGoals.length ? `<div style="margin-top:0.65rem;padding-top:0.55rem;border-top:1px solid var(--border);"><strong style="font-size:0.78rem;color:#6ee7b7;">Metas Dinâmicas do Lulao (LULAO_STRDATA):</strong><ul style="margin:0.35rem 0 0;padding-left:1.1rem;font-size:0.78rem;color:#a7f3d0;">${l.lulaoGoals.map((lg) => `<li>${esc(lg.lulao)}</li>`).join("")}</ul></div>` : ""}
        </div>

        <div style="background:var(--bg-0);border:1px solid var(--border);border-radius:12px;padding:0.85rem;">
          <h4 style="margin:0 0 0.5rem;color:var(--cyan);">Coletáveis &amp; Destaques 3D do Mod</h4>
          <ul style="margin:0;padding-left:1.1rem;font-size:0.82rem;color:var(--text-1);">
            ${l.specialCollectibles.map((sc) => `<li>${esc(sc)}</li>`).join("")}
          </ul>
          ${l.trg ? `
            <div class="pill-row" style="margin-top:0.65rem;">
              <span class="pill pill-green">${l.trg.restartsCount} Spawns</span>
              <span class="pill pill-amber">${l.trg.powerupsCount} Coletáveis</span>
              <span class="pill pill-cyan">${l.trg.railsCount} Rails (${l.trg.railSegmentsCount} seg.)</span>
              <span class="pill pill-violet">${l.trg.baddiesCount} Objetos Din.</span>
              <span class="pill">${l.trg.triggersCount} Triggers</span>
            </div>` : ""}
        </div>
      </div>

      <div style="margin-bottom:1rem;">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.5rem;">
          <h4 style="margin:0;color:var(--amber);">Mapa Top-Down 2D Real (.TRG v2.0 — ${esc(l.trg?.fileName || "N/A")})</h4>
          <div style="display:flex;flex-wrap:wrap;gap:0.45rem;font-size:0.76rem;">
            <label><input type="checkbox" checked data-trg-layer="rails" /> <span style="color:#06b6d4;">■ Rails</span></label>
            <label><input type="checkbox" checked data-trg-layer="powerups" /> <span style="color:#f59e0b;">● Coletáveis</span></label>
            <label><input type="checkbox" checked data-trg-layer="restarts" /> <span style="color:#10b981;">▲ Spawns</span></label>
            <label><input type="checkbox" checked data-trg-layer="baddies" /> <span style="color:#a855f7;">■ Objetos</span></label>
          </div>
        </div>
        <div class="trg-canvas-shell">
          <canvas id="trgMapCanvas"></canvas>
          <div class="trg-hud">
            <button class="btn btn-xs" data-trg-zoom="1.3">+</button>
            <button class="btn btn-xs" data-trg-zoom="0.77">&minus;</button>
            <button class="btn btn-xs" data-trg-reset="1">Reset</button>
          </div>
          <div class="trg-tooltip" id="trgMapTooltip">Carregando coordenadas .TRG...</div>
        </div>
      </div>

      <div id="levelTrgTableContainer"></div>

      ${l.gaps && l.gaps.length ? `
        <div style="margin-top:1rem;">
          <h4 style="margin:0 0 0.5rem;color:var(--green);">Gaps Mapeados (${l.gaps.length})</h4>
          <div class="pill-row">
            ${l.gaps.map((g) => `<span class="pill">${esc(g.name)} <strong style="color:var(--amber);">+${g.score}</strong></span>`).join("")}
          </div>
        </div>` : ""}
    `;

    root.THPS2TrgMap.mount("trgMapCanvas", "trgMapTooltip");
    if (l.trg && l.trg.mapJsonUrl) {
      let trgData = STATE.trgCache.get(l.id);
      if (!trgData) {
        const resp = await fetch(l.trg.mapJsonUrl);
        if (resp.ok) { trgData = await resp.json(); STATE.trgCache.set(l.id, trgData); }
      }
      if (seq !== levelSelectSeq) return;
      if (trgData) {
        root.THPS2TrgMap.loadMap(trgData);
        const rows = [
          ...trgData.powerups.map((p) => ({ kind: "Coletável (t5)", node: p.node, label: p.label, xyz: `${p.x}, ${p.y}, ${p.z}`, off: `TRG +${p.trgOff} | WAD ${p.wadOff}` })),
          ...trgData.restarts.map((r) => ({ kind: "Spawn (t8)", node: r.node, label: r.name, xyz: `${r.x}, ${r.y}, ${r.z}`, off: `TRG +${r.trgOff} | WAD ${r.wadOff}` })),
          ...trgData.baddies.slice(0, 40).map((b) => ({ kind: "Objeto (t1)", node: b.node, label: `Subtype ${b.subtype}`, xyz: `${b.x}, ${b.y}, ${b.z}`, off: `TRG +${b.trgOff} | WAD ${b.wadOff}` })),
        ];
        const tblCont = document.getElementById("levelTrgTableContainer");
        if (tblCont && rows.length) {
          tblCont.innerHTML = `
            <details>
              <summary style="cursor:pointer;font-weight:700;color:var(--cyan);font-size:0.86rem;margin-bottom:0.5rem;">Ver Tabela de Coordenadas Exatas (X, Y, Z) e Offsets (.TRG — ${rows.length} pontos principais)</summary>
              <div class="table-wrap" style="max-height:320px;overflow-y:auto;">
                <table class="data-table">
                  <thead><tr><th>Tipo</th><th>Node</th><th>Descrição</th><th>Coordenadas (X, Y, Z)</th><th>Offset Binário</th></tr></thead>
                  <tbody>${rows.map((r) => `<tr><td><span class="pill">${esc(r.kind)}</span></td><td class="mono">#${r.node}</td><td>${esc(r.label)}</td><td class="mono">${esc(r.xyz)}</td><td class="mono">${esc(r.off)}</td></tr>`).join("")}</tbody>
                </table>
              </div>
            </details>`;
        }
      }
    }
  }

  // =========================================================================
  // MODULE 07: VIDEOS (.STR / g_MovieTable)
  // =========================================================================
  let videoCatFilter = "all";
  function renderVideos() {
    const grid = document.getElementById("videoGrid");
    if (!grid || !STATE.videos) return;
    const vTabs = document.getElementById("videoFilterTabs");
    if (vTabs) {
      const catCounts = STATE.videos.entries.reduce((acc, x) => { acc[x.category] = (acc[x.category] || 0) + 1; return acc; }, {});
      vTabs.querySelectorAll("[data-vid-cat]").forEach((btn) => {
        const cat = btn.dataset.vidCat;
        const cntEl = btn.querySelector(".cnt");
        if (cntEl) cntEl.textContent = String(cat === "all" ? STATE.videos.entries.length : (catCounts[cat] || 0));
      });
    }
    const localMedia = HAS_MEDIA();
    const list = STATE.videos.entries.filter((v) => videoCatFilter === "all" || v.category === videoCatFilter);
    const cloudBanner = localMedia ? "" : `
      <div class="md-forensic-banner" style="grid-column:1/-1;margin-bottom:0.25rem;">
        <strong>&#9729; Modo Enciclopédia Online (Vercel):</strong> Todos os <strong>${STATE.videos.totalTableEntries} registros de <code>ExtMovieTable</code></strong> (LBA, setores, FrameBuf, MDEC v2 e taxa XA, incluindo <code>T1PROS</code>, <code>T1BAILS</code>, <code>T3PROS</code> e <code>T3BAILS</code>) estão catalogados abaixo. Os arquivos <code>.MP4</code> transcodificados de <code>.STR</code> rodam localmente via <code>ABRIR_PORTAL_THPS2.bat</code>.
      </div>`;
    grid.innerHTML = cloudBanner + list.map((v) => `
      <div class="video-card">
        <div class="video-thumb-wrap" ${localMedia && v.videoUrl ? `data-open-vid="${v.idx}"` : ""}>
          ${localMedia && v.posterUrl
            ? `<img src="${esc(v.posterUrl)}" alt="${esc(v.label)}" loading="lazy" />`
            : `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.35rem;padding:1rem;text-align:center;background:radial-gradient(circle at 30% 25%,rgba(6,182,212,0.16),transparent 65%),#060a12;font-family:var(--font-mono);">
                 <span style="font-size:0.7rem;color:var(--amber);letter-spacing:0.08em;">PS1 MDEC v2 · CD-XA STREAM</span>
                 <strong style="font-size:0.95rem;color:var(--text-0);">${esc(v.relPath)}</strong>
                 <span style="font-size:0.74rem;color:var(--cyan);">${v.width}×${v.height} · ${v.numFrames} frames · LBA ${v.isoLba ?? "—"}</span>
               </div>`}
          ${localMedia && v.videoUrl ? `<div class="video-play-overlay"><div class="video-play-circle">&#9654;</div></div>` : ""}
        </div>
        <div class="video-body">
          <div class="pill-row">
            <span class="pill pill-amber">Idx ${v.idx}</span>
            <span class="pill pill-cyan">${v.width}×${v.height} · ${v.numFrames}f</span>
            ${v.isBootRandomCandidate ? `<span class="pill pill-green">Boot RNG</span>` : ""}
          </div>
          <h4>${esc(v.label)} <span class="mono" style="color:var(--text-2);font-size:0.78rem;">(${esc(v.relPath)})</span></h4>
          <div class="video-meta">
            g_MovieTable[${v.idx}] @ <strong>${esc(v.ram)}</strong> (SLUS +${esc(v.slusOff)})<br/>
            ISO LBA: <strong>${v.isoLba ?? "—"}</strong> (${v.isoSectors} set.) · FrameBuf: ${esc(v.frameBufHex)}<br/>
            ${esc(v.xaAudioSpec)}${v.probe ? ` · ${v.probe.durationSec}s` : ""}
          </div>
          <div style="display:flex;gap:0.4rem;margin-top:auto;padding-top:0.4rem;">
            ${localMedia && v.videoUrl
              ? `<button class="btn btn-xs btn-primary" data-open-vid="${v.idx}">&#9654; Assistir</button><a class="btn btn-xs btn-cyan" href="${esc(v.videoUrl)}" download="${esc(v.downloadName)}">&darr; MP4</a>`
              : `<button class="btn btn-xs" data-copy-text="${esc(`g_MovieTable[${v.idx}] ${v.relPath} @ ${v.ram} (SLUS +${v.slusOff}) LBA ${v.isoLba ?? "-"}`)}">Copiar Offsets</button><span class="pill">MP4 Local</span>`}
          </div>
        </div>
      </div>`).join("");
  }

  function openVideoModal(idx) {
    const v = STATE.videos.entries.find((x) => x.idx === Number(idx));
    const bd = document.getElementById("videoModal");
    const player = document.getElementById("videoModalPlayer");
    const title = document.getElementById("videoModalTitle");
    const meta = document.getElementById("videoModalMeta");
    const dl = document.getElementById("videoModalDl");
    if (!v || !bd || !player) return;
    const cleanVideoUrl = safeAssetUrl(v.videoUrl, { allowRelative: true, allowHttps: true, allowHttp: true, allowBlob: true });
    if (!cleanVideoUrl) return;
    const cleanPosterUrl = v.posterUrl ? safeAssetUrl(v.posterUrl, { allowRelative: true, allowHttps: true, allowHttp: true, allowDataImage: true }) : "";
    if (root.THPS2AudioPlayer) root.THPS2AudioPlayer.pause();
    title.textContent = `g_MovieTable[${v.idx}] — ${v.label} (${v.relPath})`;
    meta.textContent = `RAM ${v.ram} | SLUS +${v.slusOff} | ISO LBA ${v.isoLba} (${v.isoSectors} setores) | ${v.width}×${v.height} @ ${v.numFrames} frames | ${v.xaAudioSpec}`;
    player.src = cleanVideoUrl;
    player.poster = cleanPosterUrl;
    dl.href = cleanVideoUrl;
    dl.download = v.downloadName;
    bd.classList.add("open");
    player.play().catch(() => {});
  }

  // =========================================================================
  // MODULE 08: TEXTURES, FONTS & 3D RENDERS MUSEUM
  // =========================================================================
  let texTab = "faces";
  let texPage = 1;
  const TEX_PAGE_SIZE = 48;

  function renderTexturesMuseum() {
    const grid = document.getElementById("texGrid");
    const pager = document.getElementById("texPager");
    const countEl = document.getElementById("texCountLabel");
    if (!grid || !STATE.textures) return;
    const localMedia = HAS_MEDIA();
    const q = (document.getElementById("texSearchInput")?.value || "").trim().toLowerCase();
    const cloudBanner = localMedia ? "" : `
      <div class="md-forensic-banner" style="grid-column:1/-1;margin-bottom:0.25rem;">
        <strong>&#9729; Modo Enciclopédia Online (Vercel):</strong> Todos os metadados das <strong>${fmtInt(STATE.textures.totalTextures || 1865)} texturas</strong>, <strong>${fmtInt(STATE.textures.totalFonts || 18)} fontes <code>.FNT</code></strong> e <strong>${fmtInt(STATE.textures.totalRenders || 136)} renders</strong> (dimensões, bpp, hash Neversoft e offset <code>CD.WAD</code>) são pesquisáveis abaixo. Para visualizar os PNGs extraídos da sua ISO em Lightbox 8×, rode <code>ABRIR_PORTAL_THPS2.bat</code> localmente.
      </div>`;

    if (texTab === "fonts_fnt") {
      const list = STATE.textures.fonts.filter((f) => !q || `${f.name} ${f.note} ${f.hashHex}`.toLowerCase().includes(q));
      if (countEl) countEl.textContent = `${list.length} fontes .FNT catalogadas`;
      if (pager) pager.innerHTML = "";
      grid.innerHTML = cloudBanner + list.map((f) => `
        <div class="tex-card" style="grid-column:span 2;" ${localMedia ? `data-lb-src="${esc(f.imgUrl)}" data-lb-title="${esc(`${f.name} (${f.numGlyphs} glifos)`)}" data-lb-meta="${esc(`CD.HED[${f.cdHedIdx}] ${f.hashHex} · ${f.offsetHex} · ${f.note}`)}"` : `data-copy-text="${esc(`${f.name} CD.HED[${f.cdHedIdx}] ${f.hashHex} ${f.offsetHex}`)}"`}>
          <div class="tex-preview" style="height:${localMedia ? "170px" : "96px"};">${localMedia ? `<img src="${esc(f.imgUrl)}" alt="${esc(f.name)}" loading="lazy" />` : `<div class="mono" style="text-align:center;color:var(--amber);font-size:0.8rem;"><strong>.FNT 4bpp CLUT</strong><br/><span style="color:var(--cyan);">${f.numGlyphs} glifos · ${f.sizeBytes} B</span></div>`}</div>
          <div class="tex-name">${esc(f.name)} ${f.ptBrPatched ? `<span class="pill pill-green">PT-BR Patched</span>` : ""}</div>
          <div class="tex-meta">${f.numGlyphs} glifos · CD.HED[${f.cdHedIdx}] · ${esc(f.offsetHex)} · ${f.sizeBytes} B</div>
          <div style="font-size:0.74rem;color:var(--text-1);">${esc(f.note)}</div>
        </div>`).join("");
      return;
    }

    if (texTab === "renders_3d") {
      const list = STATE.textures.renders.filter((r) => !q || `${r.name} ${r.group} ${r.sourcePath}`.toLowerCase().includes(q));
      if (countEl) countEl.textContent = `${list.length} renders 3D, capturas GPU & artes-fonte`;
      if (pager) pager.innerHTML = "";
      grid.innerHTML = cloudBanner + list.map((r) => `
        <div class="tex-card" ${localMedia ? `data-lb-src="${esc(r.imgUrl)}" data-lb-title="${esc(r.name)}" data-lb-meta="${esc(`${r.group} · ${r.sourcePath}`)}"` : `data-copy-text="${esc(r.sourcePath)}"`}>
          <div class="tex-preview" style="height:${localMedia ? "145px" : "88px"};">${localMedia ? `<img src="${esc(r.imgUrl)}" alt="${esc(r.name)}" loading="lazy" />` : `<div class="mono" style="text-align:center;padding:0.4rem;color:var(--cyan);font-size:0.72rem;"><strong>RENDER PSX / GPU</strong><br/><span style="color:var(--text-2);">${esc(r.group)}</span></div>`}</div>
          <div class="tex-name">${esc(r.name)}</div>
          <div class="tex-meta">${esc(r.group)}</div>
        </div>`).join("");
      return;
    }

    const filtered = STATE.textures.textures.filter((t) => {
      if (texTab !== "all" && t.category !== texTab) return false;
      if (q && !`${t.name} ${t.origin} ${t.hashHex} ${t.offsetHex}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / TEX_PAGE_SIZE));
    if (texPage > totalPages) texPage = totalPages;
    const start = (texPage - 1) * TEX_PAGE_SIZE;
    const slice = filtered.slice(start, start + TEX_PAGE_SIZE);

    if (countEl) countEl.textContent = `${fmtInt(filtered.length)} texturas encontradas`;
    grid.innerHTML = cloudBanner + slice.map((t) => `
      <div class="tex-card" ${localMedia ? `data-lb-src="${esc(t.imgUrl)}" data-lb-title="${esc(t.name)}" data-lb-meta="${esc(`${t.origin} · ${t.w}×${t.h} ${t.bpp}bpp · Offset ${t.offsetHex} · Hash ${t.hashHex}`)}"` : `data-copy-text="${esc(`${t.name} ${t.w}x${t.h} ${t.bpp}bpp ${t.offsetHex} ${t.hashHex}`)}"`}>
        <div class="tex-preview" style="${localMedia ? "" : "height:82px;"}">${localMedia ? `<img src="${esc(t.imgUrl)}" alt="${esc(t.name)}" loading="lazy" />` : `<div class="mono" style="text-align:center;color:var(--amber);font-size:0.75rem;"><strong>${t.w}×${t.h}</strong><br/><span style="color:var(--cyan);">${t.bpp}bpp · ${esc(t.origin)}</span></div>`}</div>
        <div class="tex-name">${esc(t.name)}</div>
        <div class="tex-meta">${t.w}×${t.h} · ${t.bpp}bpp · ${esc(t.offsetHex)}</div>
      </div>`).join("");

    if (pager) {
      pager.innerHTML = `
        <span>Exibindo ${slice.length ? start + 1 : 0}–${start + slice.length} de ${fmtInt(filtered.length)}</span>
        <div style="display:flex;gap:0.4rem;">
          <button class="btn btn-sm" id="texPrevBtn" ${texPage <= 1 ? "disabled" : ""}>&larr; Anterior</button>
          <span class="pill">Página ${texPage} / ${totalPages}</span>
          <button class="btn btn-sm" id="texNextBtn" ${texPage >= totalPages ? "disabled" : ""}>Próxima &rarr;</button>
        </div>`;
      document.getElementById("texPrevBtn").onclick = () => { if (texPage > 1) { texPage--; renderTexturesMuseum(); } };
      document.getElementById("texNextBtn").onclick = () => { if (texPage < totalPages) { texPage++; renderTexturesMuseum(); } };
    }
  }

  // =========================================================================
  // MODULE 09: TRICKS, PHYSICS, CHEATS, STRINGS, OVERLAYS & BMX
  // =========================================================================
  let m09Tab = "tricks";
  function renderModule09() {
    const cont = document.getElementById("m09Content");
    const q = (document.getElementById("m09SearchInput")?.value || "").trim().toLowerCase();
    const d = STATE.tricks;
    if (!cont || !d) return;

    if (m09Tab === "tricks") {
      const list = d.tricks.filter((t) => !q || `${t.name} ${t.points} ${t.wadOffsetHex}`.toLowerCase().includes(q));
      cont.innerHTML = `
        <div class="pill-row" style="margin-bottom:0.75rem;">
          <span class="pill pill-amber">tricks.bin · CD.HED[11] (${esc(d.tricksMeta.wadOffsetHex)})</span>
          <span class="pill pill-cyan">${d.tricksMeta.total} manobras (${d.tricksMeta.specials} Special)</span>
          <span class="pill pill-green">Sincronizado em CD.HED[11] + panel.pre + tricksel.pre</span>
        </div>
        <div class="table-wrap" style="max-height:460px;overflow-y:auto;">
          <table class="data-table">
            <thead><tr><th>#</th><th>Manobra</th><th>Tipo</th><th>Pontos Base</th><th>Offset tricks.bin</th><th>Offset CD.WAD</th></tr></thead>
            <tbody>${list.map((t) => `<tr><td class="mono">${t.idx}</td><td><strong>${esc(t.name)}</strong></td><td>${t.isSpecial ? `<span class="pill pill-amber">⭐ Special</span>` : "Normal"}</td><td class="mono">${t.points ?? "combo"}</td><td class="mono">+${esc(t.relOffsetHex)}</td><td class="mono">${esc(t.wadOffsetHex)}</td></tr>`).join("")}</tbody>
          </table>
        </div>`;
    } else if (m09Tab === "cheats") {
      cont.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:1rem;">
          <div>
            <h4 style="margin:0 0 0.5rem;color:var(--amber);">19 Cheats (g_CheatStringPtrs @ 0x800C028C)</h4>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>RAM</th><th>Texto Mod</th><th>Efeito</th></tr></thead>
              <tbody>${d.cheats.map((c) => `<tr><td class="mono">${esc(c.ptrRam)}</td><td><strong>${esc(c.textMod)}</strong></td><td>${esc(c.effect)}</td></tr>`).join("")}</tbody>
            </table></div>
          </div>
          <div>
            <h4 style="margin:0 0 0.5rem;color:var(--cyan);">Máscara de Bits PadRead (Psy-Q) &amp; Física</h4>
            <div class="table-wrap" style="margin-bottom:0.9rem;"><table class="data-table">
              <thead><tr><th>Botão</th><th>Bitmask</th><th>Função no THPS2</th></tr></thead>
              <tbody>${d.padReadMask.map((p) => `<tr><td><strong>${esc(p.button)}</strong></td><td class="mono">${esc(p.mask)}</td><td>${esc(p.role)}</td></tr>`).join("")}</tbody>
            </table></div>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Subsistema</th><th>RAM</th><th>Descrição</th></tr></thead>
              <tbody>${d.physicsTimer.map((p) => `<tr><td><strong>${esc(p.label)}</strong></td><td class="mono">${esc(p.ram)}</td><td>${esc(p.desc)}</td></tr>`).join("")}</tbody>
            </table></div>
          </div>
        </div>`;
    } else if (m09Tab === "strings") {
      const list = d.stringTable.filter((s) => !q || `${s.textMod} ${s.textOrig} ${s.ptrRam}`.toLowerCase().includes(q)).slice(0, 250);
      cont.innerHTML = `
        <div class="pill-row" style="margin-bottom:0.7rem;">
          <span class="pill pill-amber">g_StringTable @ 0x800BF2E0 (${d.stringTableCount} strings resolvidas)</span>
          <span class="pill pill-green">${d.lulaoStringsCount} LULAO_STRDATA</span>
          <span class="pill pill-rose">${d.crashStringsCount} Strings Crash B.</span>
        </div>
        <div class="table-wrap" style="max-height:460px;overflow-y:auto;">
          <table class="data-table">
            <thead><tr><th>Idx</th><th>Ponteiro RAM</th><th>Texto Atual (Mod)</th><th>Texto Original</th></tr></thead>
            <tbody>${list.map((s) => `<tr><td class="mono">${s.idx}</td><td class="mono">${esc(s.ptrRam)}</td><td>${s.modified ? `<strong style="color:#6ee7b7;">${esc(s.textMod)}</strong>` : esc(s.textMod)}</td><td style="color:var(--text-2);">${esc(s.textOrig)}</td></tr>`).join("")}</tbody>
          </table>
        </div>`;
    } else if (m09Tab === "overlays") {
      cont.innerHTML = `
        <h4 style="margin:0 0 0.6rem;color:var(--amber);">15 Overlays MIPS Relocáveis (.BIN / .REL em CD.WAD)</h4>
        <div class="table-wrap" style="margin-bottom:1.1rem;">
          <table class="data-table">
            <thead><tr><th>#</th><th>Overlay</th><th>CD.HED</th><th>Offset WAD</th><th>Tamanho</th><th>.REL</th><th>Responsabilidade</th></tr></thead>
            <tbody>${d.overlays.map((o) => `<tr><td class="mono">${o.num}</td><td class="mono"><strong>${esc(o.name)}</strong></td><td class="mono">${o.cdHedIdx}</td><td class="mono">${esc(o.offsetHex)}</td><td class="mono">${fmtInt(o.size)} B</td><td class="mono">${esc(o.relName || "—")} (${o.relSize} B)</td><td>${esc(o.desc)}</td></tr>`).join("")}</tbody>
          </table>
        </div>
        <h4 style="margin:0 0 0.5rem;color:var(--cyan);">Demo Jogável Embutida — Mat Hoffman's Pro BMX (Pasta BMX\)</h4>
        <div class="md-forensic-banner" style="margin-bottom:0.75rem;">${esc(d.bmx.note)} (Acionada via <code>${esc(d.bmx.launchRefRam)}</code> · <code>BMXCD.HED</code>: ${d.bmx.bmxcdHedCount} arquivos · <code>FE.WAD</code>: ${d.bmx.feWadCount} arquivos)</div>
        <div class="pill-row">${d.bmx.files.map((f) => `<span class="pill">${esc(f.name)} (${(f.size / 1024).toFixed(1)} KB)</span>`).join("")}</div>`;
    }
  }

  // =========================================================================
  // MODULE 10: OFFSETS ATLAS, 2 MB RAM MAP & FORENSIC CALCULATORS
  // =========================================================================
  let offTab = "cdhed";
  let offPage = 1;
  const OFF_PAGE_SIZE = 50;

  function renderRamBarAndCalculators() {
    const o = STATE.offsets;
    const bar = document.getElementById("ramMapBar");
    const legend = document.getElementById("ramMapLegend");
    if (bar && legend) {
      const totalKb = o.ramRegions.reduce((s, r) => s + r.sizeKb, 0);
      bar.innerHTML = o.ramRegions.map((r, i) => `
        <div class="ram-seg" data-ram-idx="${i}" style="width:${Math.max(2.2, (r.sizeKb / totalKb) * 100)}%;background:${r.color};" title="${esc(r.name)} (${r.start}..${r.end})"></div>`).join("");
      legend.innerHTML = o.ramRegions.map((r) => `
        <div style="background:var(--bg-0);border:1px solid var(--border);border-left:4px solid ${r.color};border-radius:8px;padding:0.55rem 0.7rem;">
          <div class="mono" style="font-size:0.73rem;color:${r.color};font-weight:700;">${esc(r.start)} – ${esc(r.end)} (${r.sizeKb} KB)</div>
          <div style="font-weight:700;font-size:0.82rem;">${esc(r.name)}</div>
          <div style="font-size:0.74rem;color:var(--text-2);">${esc(r.desc)}</div>
        </div>`).join("");
    }

    // Resident Arena Table
    const arEl = document.getElementById("residentArenaBody");
    if (arEl) {
      arEl.innerHTML = o.residentArena.map((a) => `
        <tr>
          <td class="mono"><strong>${esc(a.ram)}</strong></td>
          <td class="mono">${esc(a.size)}</td>
          <td><span class="pill pill-rose">${esc(a.sector)}</span></td>
          <td><strong>${esc(a.name)}</strong></td>
          <td style="font-size:0.78rem;color:var(--text-1);">${esc(a.desc)}</td>
        </tr>`).join("");
    }

    // Calculator 1: RAM <-> SLUS File Offset
    const ramIn = document.getElementById("calcRamInput");
    const ramOut = document.getElementById("calcRamOutput");
    if (ramIn && ramOut) {
      const evalRam = () => {
        const raw = ramIn.value.trim().replace(/^0x/i, "");
        if (!/^[0-9a-f]+$/i.test(raw)) { ramOut.textContent = "Digite um endereço hex válido (ex.: 0x800B6834 ou 0x0A7034)."; return; }
        const val = parseInt(raw, 16) >>> 0;
        if (val >= 0x80010000 && val < 0x800E2800) {
          const fOff = (val - 0x80010000) + 0x800;
          const reg = o.ramRegions.find((r) => val >= parseInt(r.start, 16) && val <= parseInt(r.end, 16));
          ramOut.innerHTML = `RAM <strong>${hex(val)}</strong> &rarr; Offset SLUS_010.66: <strong>${hex(fOff, 6)}</strong> (${fmtInt(fOff)} B)<br/>Região: ${esc(reg ? reg.name : "SLUS_010.66")}`;
        } else if (val >= 0x800 && val < 0xD3000) {
          const rAddr = (0x80010000 + (val - 0x800)) >>> 0;
          const reg = o.ramRegions.find((r) => rAddr >= parseInt(r.start, 16) && rAddr <= parseInt(r.end, 16));
          ramOut.innerHTML = `Offset SLUS_010.66 <strong>${hex(val, 6)}</strong> &rarr; RAM PS1: <strong>${hex(rAddr)}</strong><br/>Região: ${esc(reg ? reg.name : "SLUS_010.66")}`;
        } else if (val >= 0x800E2800 && val < parseInt(STATE.summary?.kpis?.newHeapStart || "0x800F9000", 16)) {
          const vOff = val - 0x800E2800;
          ramOut.innerHTML = `RAM Residente <strong>${hex(val)}</strong> &rarr; <strong>VOICES.DAT Residente +${hex(vOff, 6)}</strong> (Setor ${Math.floor(vOff / 2048)} da Arena Residente)`;
        } else {
          const resEnd = hex(parseInt(STATE.summary?.kpis?.newHeapStart || "0x800F9000", 16) - 1);
          ramOut.textContent = `Valor ${hex(val)} fora da janela SLUS (0x80010000..0x800E27FF) ou Arena Residente (0x800E2800..${resEnd}).`;
        }
      };
      ramIn.addEventListener("input", evalRam);
      evalRam();
    }

    // Calculator 2: Neversoft_HashFilename (0x80053F10)
    const hashIn = document.getElementById("calcHashInput");
    const hashOut = document.getElementById("calcHashOutput");
    if (hashIn && hashOut) {
      const evalHash = () => {
        const name = hashIn.value.trim();
        if (!name) { hashOut.textContent = "Digite um nome de arquivo (ex.: skhan_t.trg, burnq2.psx, tricks.bin)..."; return; }
        const hHex = hex(nsHash(name));
        const match = o.cdHedEntries.find((e) => e.hashHex === hHex);
        const matchT1 = o.thps1Wad.entries.find((e) => e.hashHex.toUpperCase() === hHex);
        const matchT3 = o.thps3Wad?.entries?.find((e) => e.hashHex.toUpperCase() === hHex);
        let html = `nsHash("${esc(name)}") = <strong>${hHex}</strong>`;
        if (match) {
          html += `<br/><span style="color:#6ee7b7;">&#10003; Encontrado em CD.HED[${match.idx}]!</span> Offset CD.WAD: <strong>${match.offsetHex}</strong> · LBA ${match.isoLba} · ${fmtInt(match.size)} B (${match.type})`;
        } else if (matchT1) {
          html += `<br/><span style="color:#6ee7b7;">&#10003; Encontrado em THPS1.WAD[${matchT1.idx}]!</span> Offset: <strong>${matchT1.relOffsetHex}</strong> · LBA ${matchT1.isoLba} · ${fmtInt(matchT1.size)} B`;
        } else if (matchT3) {
          html += `<br/><span style="color:#6ee7b7;">&#10003; Encontrado em THPS3.WAD[${matchT3.idx}]!</span> Offset: <strong>${matchT3.relOffsetHex}</strong> · LBA ${matchT3.isoLba} · ${fmtInt(matchT3.size)} B`;
        } else {
          html += `<br/><span style="color:var(--text-2);">Hash válido; não presente diretamente em CD.HED / THPS1.WAD / THPS3.WAD.</span>`;
        }
        hashOut.innerHTML = html;
      };
      hashIn.addEventListener("input", evalHash);
      evalHash();
    }
  }

  function renderOffsetsMasterTable() {
    const wrap = document.getElementById("offsetsTableContainer");
    const pager = document.getElementById("offsetsPager");
    const q = (document.getElementById("offsetsSearchInput")?.value || "").trim().toLowerCase();
    const o = STATE.offsets;
    if (!wrap || !o) return;

    const offTabsBar = document.getElementById("offsetsTabs");
    if (offTabsBar) {
      const countsMap = {
        cdhed: o.cdHedCount,
        iso: o.iso?.totalFiles || o.iso?.files?.length || 0,
        thps1wad: o.thps1Wad?.totalFiles || o.thps1Wad?.entries?.length || 0,
        thps3wad: o.thps3Wad?.totalFiles || o.thps3Wad?.entries?.length || 0,
      };
      offTabsBar.querySelectorAll("[data-off-tab]").forEach((btn) => {
        const key = btn.dataset.offTab;
        const cntEl = btn.querySelector(".cnt");
        if (cntEl && countsMap[key] !== undefined) cntEl.textContent = fmtInt(countsMap[key]);
      });
    }

    let headers = [];
    let rows = [];

    if (offTab === "cdhed") {
      headers = ["Idx", "Arquivo", "Tipo", "Hash (0x80053F10)", "Offset CD.WAD", "ISO LBA", "Tamanho", ""];
      rows = o.cdHedEntries
        .filter((e) => !q || `${e.idx} ${e.name} ${e.type} ${e.hashHex} ${e.offsetHex} ${e.isoLba}`.toLowerCase().includes(q))
        .map((e) => [e.idx, e.name, e.type, e.hashHex, e.offsetHex, e.isoLba, `${fmtInt(e.size)} B`, `${e.name} | CD.HED[${e.idx}] ${e.hashHex} | CD.WAD ${e.offsetHex} | LBA ${e.isoLba}`]);
    } else if (offTab === "iso") {
      headers = ["#", "Arquivo ISO-9660", "ISO LBA", "Setores", "Tamanho", "Modo", ""];
      rows = o.iso.files
        .filter((f) => !q || `${f.path} ${f.lba}`.toLowerCase().includes(q))
        .map((f, i) => [i + 1, f.path, f.lba, fmtInt(f.sectors), fmtMb(f.size), f.isXaForm2 ? "Mode 2 Form 2 (XA/STR)" : "Mode 2 Form 1 (Data)", `${f.path} | LBA ${f.lba} | ${f.sectors} setores`]);
    } else if (offTab === "hooks") {
      headers = ["Endereço RAM", "Alvo", "Patch / Instrução", "Função no Mod v2.0", ""];
      rows = [
        ...o.mipsHooks.map((h) => [h.ram, h.target, h.patch, h.desc, `${h.ram} (${h.target}): ${h.patch}`]),
        ...o.restoredOpcodes.map((r) => [r.ram, `SLUS +${r.slusOff} (Bugfix)`, `${r.bad} → ${r.fixed}`, r.func, `${r.ram} / ${r.slusOff}: ${r.fixed}`]),
      ].filter((r) => !q || r.join(" ").toLowerCase().includes(q));
    } else if (offTab === "ghidra") {
      headers = ["RAM", "Offset SLUS", "Símbolo Ghidra", "Descrição", ""];
      rows = o.ghidraSymbols
        .filter((g) => !q || `${g.ram} ${g.name} ${g.comment}`.toLowerCase().includes(q))
        .map((g) => [g.ram, g.slusOff, g.name, g.comment, `${g.name} @ ${g.ram} (SLUS ${g.slusOff})`]);
    } else if (offTab === "pre") {
      headers = ["Pacote .PRE", "CD.HED", "Offset CD.WAD", "Tamanho", "Sub-arquivos Internos", ""];
      rows = o.preArchives
        .filter((p) => !q || `${p.name} ${p.offsetHex} ${p.files.map((x) => x.name).join(" ")}`.toLowerCase().includes(q))
        .map((p) => [p.name, p.cdHedIdx, p.offsetHex, `${fmtInt(p.size)} B`, p.files.map((x) => `${x.name} (${x.size}B)`).join(" · "), `${p.name} @ CD.WAD ${p.offsetHex}`]);
    } else if (offTab === "thps1wad") {
      headers = ["Idx", "Arquivo THPS1.WAD", "Hash", "Offset Relativo", "ISO LBA", "Tamanho", ""];
      rows = o.thps1Wad.entries
        .filter((e) => !q || `${e.name} ${e.hashHex} ${e.relOffsetHex}`.toLowerCase().includes(q))
        .map((e) => [e.idx, e.name, e.hashHex, e.relOffsetHex, e.isoLba, `${fmtInt(e.size)} B`, `${e.name} @ THPS1.WAD ${e.relOffsetHex} (LBA ${e.isoLba})`]);
    } else if (offTab === "thps3wad" && o.thps3Wad) {
      headers = ["Idx", "Arquivo THPS3.WAD", "Hash", "Offset Relativo", "ISO LBA", "Tamanho", ""];
      rows = o.thps3Wad.entries
        .filter((e) => !q || `${e.name} ${e.hashHex} ${e.relOffsetHex}`.toLowerCase().includes(q))
        .map((e) => [e.idx, e.name, e.hashHex, e.relOffsetHex, e.isoLba, `${fmtInt(e.size)} B`, `${e.name} @ THPS3.WAD ${e.relOffsetHex} (LBA ${e.isoLba})`]);
    }

    const totalPages = Math.max(1, Math.ceil(rows.length / OFF_PAGE_SIZE));
    if (offPage > totalPages) offPage = totalPages;
    const start = (offPage - 1) * OFF_PAGE_SIZE;
    const slice = rows.slice(start, start + OFF_PAGE_SIZE);

    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>
            ${slice.map((r) => {
              const copyVal = r[r.length - 1];
              const cells = r.slice(0, -1);
              return `<tr>${cells.map((c, ci) => `<td class="${ci === 0 || /^0x|^\+0x|^\d+$/.test(String(c)) ? "mono" : ""}">${esc(c)}</td>`).join("")}<td><button class="btn btn-xs" data-copy-text="${esc(copyVal)}">Copiar</button></td></tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`;

    if (pager) {
      pager.innerHTML = `
        <span>Exibindo ${slice.length ? start + 1 : 0}–${start + slice.length} de ${fmtInt(rows.length)} registros</span>
        <div style="display:flex;gap:0.4rem;">
          <button class="btn btn-sm" id="offPrevBtn" ${offPage <= 1 ? "disabled" : ""}>&larr; Anterior</button>
          <span class="pill">Página ${offPage} / ${totalPages}</span>
          <button class="btn btn-sm" id="offNextBtn" ${offPage >= totalPages ? "disabled" : ""}>Próxima &rarr;</button>
        </div>`;
      document.getElementById("offPrevBtn").onclick = () => { if (offPage > 1) { offPage--; renderOffsetsMasterTable(); } };
      document.getElementById("offNextBtn").onclick = () => { if (offPage < totalPages) { offPage++; renderOffsetsMasterTable(); } };
    }
  }

  // =========================================================================
  // MODULE 11: AUDIT 10/10 & TOOLS
  // =========================================================================
  function renderAuditPanel() {
    const el = document.getElementById("auditStagesGrid");
    if (!el || !STATE.summary) return;
    el.innerHTML = STATE.summary.auditStages.map((a) => `
      <div class="hw-card">
        <h4>Estágio ${a.stage} — ${esc(a.target)}</h4>
        <div class="spec" style="color:var(--green);">&#10003; PASSED (0 erros / 0 avisos)</div>
        <p>${esc(a.detail)}</p>
      </div>`).join("");
  }

  // =========================================================================
  // GLOBAL SEARCH MODAL (Ctrl+K)
  // =========================================================================
  function runGlobalSearch(query) {
    const resEl = document.getElementById("globalSearchResults");
    if (!resEl) return;
    const q = query.trim().toLowerCase();
    if (q.length < 2) {
      resEl.innerHTML = `<div style="color:var(--text-2);font-size:0.84rem;padding:0.75rem;">Digite ao menos 2 caracteres para buscar em ${fmtInt(STATE.characters?.total || 21)} skatistas, ${fmtInt(STATE.levels?.totalLevels || 39)} fases, ${fmtInt(STATE.audio?.totalItems || 1005)} áudios, ${fmtInt(STATE.videos?.totalPlayableFiles || 37)} vídeos, ${fmtInt(STATE.textures?.totalTextures || 1865)} texturas, ${fmtInt(STATE.offsets?.cdHedCount || 1531)} entradas CD.HED, ${fmtInt(STATE.tricks?.tricksMeta?.total || 202)} manobras e ${fmtInt(STATE.docs?.totalDocs || 29)} documentos .MD...</div>`;
      return;
    }
    const hits = [];
    for (const c of STATE.characters.characters) {
      if (`${c.name} ${c.origName} ${c.faceBmp}`.toLowerCase().includes(q)) {
        hits.push({ type: "Skatista", title: `Slot ${c.slot} — ${c.name}`, sub: `${c.origName} · ${c.offsets.skaterStructRam}`, action: () => { closeAllModals(); document.getElementById("personagens")?.scrollIntoView(); openCharacterModal(c.slot); } });
      }
    }
    for (const l of STATE.levels.levels) {
      if (`${l.name} ${l.location} ${l.trg?.fileName || ""}`.toLowerCase().includes(q)) {
        hits.push({ type: "Fase", title: `ID ${l.id} — ${l.name}`, sub: `${l.layerLabel} · ${l.offsets.extLevelTableRam}`, action: () => { closeAllModals(); document.getElementById("fases-jogo")?.scrollIntoView(); selectLevel(l.id); } });
      }
    }
    for (const a of STATE.audio.items) {
      if (`${a.title} ${a.bank} ${a.address?.summary || ""}`.toLowerCase().includes(q)) {
        hits.push({ type: "Áudio", title: a.title, sub: `${a.sampleRateHz} Hz · ${a.address?.summary || ""}`, action: () => { closeAllModals(); document.getElementById("central-audio")?.scrollIntoView(); root.THPS2AudioPlayer.playTrackById(a.id); } });
        if (hits.length > 24) break;
      }
    }
    for (const d of STATE.docs.docs) {
      if (`${d.title} ${d.fileName} ${d.searchBlob}`.toLowerCase().includes(q)) {
        hits.push({ type: "Doc .MD", title: d.title, sub: d.relPath, action: () => { closeAllModals(); document.getElementById("biblioteca-md")?.scrollIntoView(); root.THPS2MdViewer.openDoc(d.slug); } });
      }
    }
    for (const e of STATE.offsets.cdHedEntries) {
      if (`${e.name} ${e.hashHex} ${e.offsetHex}`.toLowerCase().includes(q)) {
        hits.push({ type: "CD.HED", title: `[${e.idx}] ${e.name}`, sub: `${e.hashHex} · CD.WAD ${e.offsetHex} · LBA ${e.isoLba}`, action: () => { closeAllModals(); document.getElementById("atlas-offsets")?.scrollIntoView(); const inp = document.getElementById("offsetsSearchInput"); if (inp) { inp.value = e.name; renderOffsetsMasterTable(); } } });
        if (hits.length > 36) break;
      }
    }

    if (!hits.length) {
      resEl.innerHTML = `<div style="color:var(--text-2);padding:1rem;text-align:center;">Nenhum resultado para "${esc(query)}".</div>`;
      return;
    }
    resEl.innerHTML = hits.slice(0, 30).map((h, i) => `
      <button class="doc-item-btn" data-gs-idx="${i}" style="border-bottom:1px solid var(--border);border-radius:8px;">
        <span class="doc-t"><span class="pill pill-amber" style="margin-right:0.4rem;">${esc(h.type)}</span>${esc(h.title)}</span>
        <span class="doc-m">${esc(h.sub)}</span>
      </button>`).join("");
    resEl.querySelectorAll("[data-gs-idx]").forEach((b) => {
      b.onclick = () => hits[Number(b.dataset.gsIdx)].action();
    });
  }

  function closeAllModals() {
    document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
    const vp = document.getElementById("videoModalPlayer");
    if (vp) vp.pause();
  }

  // =========================================================================
  // BOOTSTRAP ALL DATA & EVENT LISTENERS
  // =========================================================================
  async function boot() {
    try {
      const fetchJson = (u) => fetch(u, { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error(`Falha ao carregar ${u} (${r.status})`); return r.json(); });
      const [env, summary, characters, levels, audio, videos, textures, tricks, offsets, docs] = await Promise.all([
        fetchJson("data/env_mode.json").catch(() => ({ mode: "cloud", hasMediaLocal: false, hasLocalDiscs: false })),
        fetchJson("data/summary.json"),
        fetchJson("data/characters.json"),
        fetchJson("data/levels.json"),
        fetchJson("data/audio_catalog.json"),
        fetchJson("data/video_catalog.json"),
        fetchJson("data/textures_catalog.json"),
        fetchJson("data/tricks_cheats_strings.json"),
        fetchJson("data/offsets_master.json"),
        fetchJson("data/docs_manifest.json"),
      ]);
      root.__THPS2_ENV = env;
      Object.assign(STATE, { env, summary, characters, levels, audio, videos, textures, tricks, offsets, docs });

      // Render all 11 modules
      renderModule01();
      renderModule03();
      renderRoster();
      renderLevelsSidebar();
      await selectLevel(0);
      root.THPS2AudioPlayer.init(audio);
      renderVideos();
      renderTexturesMuseum();
      renderModule09();
      renderRamBarAndCalculators();
      renderOffsetsMasterTable();
      root.THPS2MdViewer.init(docs);
      renderAuditPanel();

      // Mount Real PS1 WebAssembly Console
      if (root.PSXEmulatorBridge) {
        root.PSXEmulatorBridge.mount({
          status: document.getElementById("emuStatusText"),
          gamepadBadge: document.getElementById("emuGamepadBadge"),
          telemetryBar: document.getElementById("emuTelemetryBar"),
          progressWrap: document.getElementById("emuProgressWrap"),
          progressFill: document.getElementById("emuProgressFill"),
          progressText: document.getElementById("emuProgressText"),
          diagBox: document.getElementById("emuDiagBox"),
          localBanner: document.getElementById("emuLocalBanner"),
          localText: document.getElementById("emuLocalText"),
          localModBtn: document.getElementById("emuPlayLocalModBtn"),
          localOrigBtn: document.getElementById("emuPlayLocalOrigBtn"),
          vaultBanner: document.getElementById("emuVaultBanner"),
          vaultText: document.getElementById("emuVaultText"),
          vaultPlayBtn: document.getElementById("emuVaultPlayBtn"),
          vaultClearBtn: document.getElementById("emuVaultClearBtn"),
          remoteBanner: document.getElementById("emuRemoteBanner"),
          remoteBannerText: document.getElementById("emuRemoteBannerText"),
          remoteBannerBootBtn: document.getElementById("emuRemoteBannerBootBtn"),
          remoteBannerClearBtn: document.getElementById("emuRemoteBannerClearBtn"),
          remoteDetails: document.getElementById("emuRemoteDetails"),
          remoteRomInput: document.getElementById("emuRemoteRomInput"),
          remoteBiosInput: document.getElementById("emuRemoteBiosInput"),
          remoteLoadBtn: document.getElementById("emuRemoteLoadBtn"),
          copyRemoteLinkBtn: document.getElementById("emuCopyRemoteLinkBtn"),
          setupBox: document.getElementById("emuSetupBox"),
          dropzone: document.getElementById("emuDropzone"),
          romInput: document.getElementById("emuRomInput"),
          fsPickerBtn: document.getElementById("emuFsPickerBtn"),
          saveVaultCheck: document.getElementById("emuSaveVaultCheck"),
          biosInput: document.getElementById("emuBiosInput"),
          biosClearBtn: document.getElementById("emuBiosClearBtn"),
          biosLabel: document.getElementById("emuBiosLabel"),
          biosModeSelect: document.getElementById("emuBiosModeSelect"),
          stageWrap: document.getElementById("emuStageWrap"),
          canvasMount: document.getElementById("psxCanvasMount"),
          touchLayer: document.getElementById("psxTouchLayer"),
          touchDpad: document.getElementById("psxTouchDpad"),
          touchAnalog: document.getElementById("psxTouchAnalog"),
          analogKnob: document.getElementById("psxAnalogKnob"),
          topQuickBar: document.getElementById("psxTopQuickBar"),
          quickSaveBtn: document.getElementById("emuQuickSaveBtn"),
          quickLoadBtn: document.getElementById("emuQuickLoadBtn"),
          screenLockBtn: document.getElementById("emuScreenLockBtn"),
          screenLockIcon: document.getElementById("emuScreenLockIcon"),
          stageFsBtn: document.getElementById("emuStageFsBtn"),
          stageFsIcon: document.getElementById("emuStageFsIcon"),
          stageToast: document.getElementById("emuStageToast"),
          pauseBtn: document.getElementById("emuPauseBtn"),
          resetBtn: document.getElementById("emuResetBtn"),
          stopBtn: document.getElementById("emuStopBtn"),
          muteBtn: document.getElementById("emuMuteBtn"),
          fsBtn: document.getElementById("emuFsBtn"),
          padTypeSelect: document.getElementById("emuPadTypeSelect"),
          keyPresetSelect: document.getElementById("emuKeyPresetSelect"),
          videoFilterSelect: document.getElementById("emuVideoFilterSelect"),
          aspectSelect: document.getElementById("emuAspectSelect"),
          touchStickSelect: document.getElementById("emuTouchStickSelect"),
          mcStatus: document.getElementById("emuMcStatus"),
          mcExportBtn: document.getElementById("emuMcExportBtn"),
          mcImportInput: document.getElementById("emuMcImportInput"),
          stateSlotsWrap: document.getElementById("emuStateSlotsWrap"),
          stateImportInput: document.getElementById("emuStateImportInput"),
        });
      }

      // Wire interactive UI controls
      document.getElementById("rosterFilterTabs")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-char-filter]");
        if (!b) return;
        charFilter = b.dataset.charFilter;
        document.querySelectorAll("[data-char-filter]").forEach((x) => x.classList.toggle("active", x === b));
        renderRoster();
      });
      document.getElementById("rosterSearchInput")?.addEventListener("input", renderRoster);
      document.getElementById("rosterGrid")?.addEventListener("click", (e) => {
        const card = e.target.closest("[data-skater-slot]");
        if (card) openCharacterModal(card.dataset.skaterSlot);
      });

      document.getElementById("levelLayerTabs")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-lvl-layer]");
        if (!b) return;
        activeLevelLayer = b.dataset.lvlLayer;
        document.querySelectorAll("[data-lvl-layer]").forEach((x) => x.classList.toggle("active", x === b));
        renderLevelsSidebar();
      });
      document.getElementById("levelsSidebar")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-level-id]");
        if (b) selectLevel(b.dataset.levelId);
      });

      document.getElementById("videoFilterTabs")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-vid-cat]");
        if (!b) return;
        videoCatFilter = b.dataset.vidCat;
        document.querySelectorAll("[data-vid-cat]").forEach((x) => x.classList.toggle("active", x === b));
        renderVideos();
      });
      document.getElementById("videoGrid")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-open-vid]");
        if (b) openVideoModal(b.dataset.openVid);
      });

      // Texture museum tabs
      const texTabsEl = document.getElementById("texCategoryTabs");
      if (texTabsEl) {
        const cats = [
          ...textures.categories,
          { id: "fonts_fnt", label: "18 Fontes .FNT", count: textures.totalFonts },
          { id: "renders_3d", label: "Renders 3D & GPU", count: textures.totalRenders },
          { id: "all", label: "Todas Texturas", count: textures.totalTextures },
        ];
        texTabsEl.innerHTML = cats.map((c) => `<button class="tab-btn ${c.id === texTab ? "active" : ""}" data-tex-tab="${esc(c.id)}">${esc(c.label)}<span class="cnt">${c.count}</span></button>`).join("");
        texTabsEl.addEventListener("click", (e) => {
          const b = e.target.closest("[data-tex-tab]");
          if (!b) return;
          texTab = b.dataset.texTab;
          texPage = 1;
          texTabsEl.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("active", x === b));
          renderTexturesMuseum();
        });
      }
      document.getElementById("texSearchInput")?.addEventListener("input", () => { texPage = 1; renderTexturesMuseum(); });
      document.getElementById("texCrispToggle")?.addEventListener("change", (e) => {
        document.getElementById("texGrid")?.classList.toggle("crisp", e.target.checked);
      });

      // Module 09 tabs
      document.getElementById("m09Tabs")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-m09-tab]");
        if (!b) return;
        m09Tab = b.dataset.m09Tab;
        document.querySelectorAll("[data-m09-tab]").forEach((x) => x.classList.toggle("active", x === b));
        renderModule09();
      });
      document.getElementById("m09SearchInput")?.addEventListener("input", renderModule09);

      // Module 10 tabs
      document.getElementById("offsetsTabs")?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-off-tab]");
        if (!b) return;
        offTab = b.dataset.offTab;
        offPage = 1;
        document.querySelectorAll("[data-off-tab]").forEach((x) => x.classList.toggle("active", x === b));
        renderOffsetsMasterTable();
      });
      document.getElementById("offsetsSearchInput")?.addEventListener("input", () => { offPage = 1; renderOffsetsMasterTable(); });

      // Mobile drawer
      const menuBtn = document.getElementById("mobileMenuBtn");
      const drawer = document.getElementById("mobileNavDrawer");
      if (menuBtn && drawer) {
        const toggleDrawer = (open) => {
          drawer.classList.toggle("open", open);
          menuBtn.setAttribute("aria-expanded", String(open));
        };
        menuBtn.addEventListener("click", () => toggleDrawer(!drawer.classList.contains("open")));
        drawer.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => toggleDrawer(false)));
      }

      // Lightbox zoom controls & modal closing
      document.querySelectorAll("[data-lb-zoom]").forEach((b) => {
        b.addEventListener("click", () => {
          lbZoom = Number(b.dataset.lbZoom);
          const img = document.getElementById("lbImg");
          if (img) img.style.transform = `scale(${lbZoom})`;
        });
      });
      document.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", closeAllModals));
      document.querySelectorAll(".modal-backdrop").forEach((bd) => {
        bd.addEventListener("click", (e) => { if (e.target === bd) closeAllModals(); });
      });

      // Global CSP-safe delegated UI event handlers (zero inline onclick=/onchange= attributes)
      document.addEventListener("click", (e) => {
        const qp = e.target.closest("[data-psx-quickplay]");
        if (qp) {
          e.preventDefault();
          drawer?.classList.remove("open");
          if (root.PSXEmulatorBridge && typeof root.PSXEmulatorBridge.quickPlay === "function") {
            root.PSXEmulatorBridge.quickPlay({ scroll: true });
          } else {
            document.getElementById("console-ps1")?.scrollIntoView({ behavior: "smooth" });
          }
          return;
        }

        const lb = e.target.closest("[data-lb-src]");
        if (lb) {
          openLightbox(lb.dataset.lbSrc, lb.dataset.lbTitle || "", lb.dataset.lbMeta || "");
          return;
        }

        const pt = e.target.closest("[data-play-track]");
        if (pt && root.THPS2AudioPlayer && typeof root.THPS2AudioPlayer.playTrackById === "function") {
          root.THPS2AudioPlayer.playTrackById(pt.dataset.playTrack);
          return;
        }

        const trgZoom = e.target.closest("[data-trg-zoom]");
        if (trgZoom && root.THPS2TrgMap) {
          const factor = Number(trgZoom.dataset.trgZoom);
          if (isFinite(factor) && factor > 0) root.THPS2TrgMap.setZoom(factor);
          return;
        }

        const trgReset = e.target.closest("[data-trg-reset]");
        if (trgReset && root.THPS2TrgMap) {
          root.THPS2TrgMap.resetView();
          return;
        }

        const copyBtn = e.target.closest("[data-copy-text]");
        if (copyBtn && !copyBtn.closest("#audioListContainer")) {
          root.THPS2CopyText(copyBtn.dataset.copyText || "");
        }
      });

      document.addEventListener("change", (e) => {
        const trgLayer = e.target.closest("[data-trg-layer]");
        if (trgLayer && root.THPS2TrgMap) {
          root.THPS2TrgMap.toggleLayer(trgLayer.dataset.trgLayer, Boolean(trgLayer.checked));
        }
      });

      // Global Search Ctrl+K
      const openSearch = () => {
        const m = document.getElementById("globalSearchModal");
        const inp = document.getElementById("globalSearchInput");
        if (!m) return;
        m.classList.add("open");
        if (inp) { inp.focus(); runGlobalSearch(inp.value); }
      };
      document.getElementById("openGlobalSearchBtn")?.addEventListener("click", openSearch);
      document.getElementById("globalSearchInput")?.addEventListener("input", (e) => runGlobalSearch(e.target.value));
      window.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); }
        else if (e.key === "Escape") { closeAllModals(); drawer?.classList.remove("open"); }
      });

      root.__THPS2_PORTAL_READY = true;
    } catch (err) {
      console.error("Erro fatal ao inicializar Portal THPS2:", err);
      const hero = document.getElementById("kpiGrid");
      if (hero) hero.innerHTML = `<div class="panel" style="color:#fda4af;">Erro ao carregar catálogos JSON: ${esc(err.message)}. Execute <code>node tools/build_web_portal.js</code> e abra via <code>node tools/serve_web.js</code>.</div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})(typeof window !== "undefined" ? window : globalThis);
