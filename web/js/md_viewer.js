/*
 * Editorial Markdown Reader for ALL 29 unique .MD files in the THPS2 PSX Mod project.
 * Features:
 *   - Lazy-loads unmodified .md files from data/docs/<slug>.md
 *   - Marked + Highlight.js syntax highlighting + Mermaid dark-theme rendering (100% offline via web/vendor/)
 *   - Interactive TOC with stable heading IDs
 *   - Cross-document search & in-document table filter for huge files (MAPA_14 & 02_Arquivos_mapeados_cd_hed.md)
 *   - Forensic drift banner (e.g., MAPA_03 relocated g_LevelTable note) + Copy code & Download .md
 */
(function (root) {
  "use strict";

  let manifest = null;
  let activeSlug = null;
  let mermaidInited = false;
  const mdCache = new Map();

  const Sanitize = () => root.THPS2Sanitize;
  const esc = (s) => (Sanitize() ? Sanitize().escapeHtml(s) : String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  const safeDocUrl = (u) => (Sanitize() ? Sanitize().safeUrl(u, { allowRelative: true, allowHttps: true }) : "");
  const slugify = (text) => String(text || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "sec";

  function ensureMermaid() {
    if (mermaidInited || !root.mermaid) return;
    try {
      root.mermaid.initialize({
        startOnLoad: false,
        theme: "dark",
        securityLevel: "strict",
        themeVariables: {
          primaryColor: "#151f33",
          primaryTextColor: "#f8fafc",
          primaryBorderColor: "#06b6d4",
          lineColor: "#f59e0b",
          secondaryColor: "#1c2942",
          tertiaryColor: "#0f1624",
        },
      });
      mermaidInited = true;
    } catch (_) {}
  }

  function renderSidebar(filterText = "") {
    const sb = document.getElementById("docsSidebarList");
    if (!sb || !manifest) return;
    const q = filterText.trim().toLowerCase();
    const groups = new Map();
    for (const cat of manifest.categories) groups.set(cat, []);
    for (const d of manifest.docs) {
      if (q) {
        const hay = `${d.title} ${d.fileName} ${d.relPath} ${d.badge} ${d.searchBlob}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      if (!groups.has(d.category)) groups.set(d.category, []);
      groups.get(d.category).push(d);
    }

    let html = "";
    for (const [cat, list] of groups.entries()) {
      if (!list.length) continue;
      html += `<div class="doc-cat-title">${esc(cat)} (${list.length})</div>`;
      for (const d of list) {
        html += `
          <button class="doc-item-btn ${d.slug === activeSlug ? "active" : ""}" data-doc-slug="${esc(d.slug)}">
            <span class="doc-t">${esc(d.title)}</span>
            <span class="doc-m">${esc(d.relPath)} · ${(d.bytes / 1024).toFixed(1)} KB · ${d.lines} linhas${d.mermaidCount ? ` · ${d.mermaidCount} Mermaid` : ""}</span>
          </button>`;
      }
    }
    sb.innerHTML = html || `<div style="padding:0.75rem;color:var(--text-2);font-size:0.82rem;">Nenhum documento .MD corresponde à busca.</div>`;
  }

  async function openDoc(slug, scrollHeadingId = null) {
    if (!manifest) return;
    const doc = manifest.docs.find((d) => d.slug === slug) || manifest.docs[0];
    if (!doc) return;
    activeSlug = doc.slug;
    renderSidebar(document.getElementById("docsSearchInput")?.value || "");

    const headEl = document.getElementById("mdReaderHeader");
    const bannerEl = document.getElementById("mdForensicBanner");
    const tocEl = document.getElementById("mdReaderToc");
    const bodyEl = document.getElementById("mdReaderBody");
    const tableFilterWrap = document.getElementById("mdTableFilterWrap");
    const tableFilterInput = document.getElementById("mdTableFilterInput");

    const cleanMdUrl = safeDocUrl(doc.mdUrl);
    if (headEl) {
      headEl.innerHTML = `
        <div style="min-width:0;">
          <div class="pill-row" style="margin-bottom:0.35rem;">
            <span class="pill pill-amber">${esc(doc.badge)}</span>
            <span class="pill pill-cyan">${esc(doc.relPath)}</span>
            <span class="pill">${(doc.bytes / 1024).toFixed(1)} KB · ${doc.lines.toLocaleString("pt-BR")} linhas</span>
            ${doc.mermaidCount ? `<span class="pill pill-violet">${doc.mermaidCount} Diagrama(s) Mermaid</span>` : ""}
          </div>
          <h3 style="margin:0;font-family:var(--font-display);">${esc(doc.title)}</h3>
        </div>
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          ${cleanMdUrl ? `<a class="btn btn-sm btn-cyan" href="${esc(cleanMdUrl)}" download="${esc(doc.fileName)}">&darr; Baixar .MD</a>` : ""}
        </div>`;
    }

    if (bannerEl) {
      if (doc.forensicNote) {
        bannerEl.style.display = "block";
        bannerEl.innerHTML = `<strong>&#9888; ${esc(doc.forensicNote)}</strong>`;
      } else {
        bannerEl.style.display = "none";
      }
    }

    if (tocEl) {
      if (doc.toc && doc.toc.length > 1) {
        tocEl.style.display = "block";
        tocEl.innerHTML = `
          <details ${doc.toc.length <= 20 ? "open" : ""}>
            <summary>Índice do Documento (${doc.totalHeadings} seções)</summary>
            <ul class="md-toc-list">
              ${doc.toc.map((t) => `<li class="lvl-${t.level}"><a href="#md-h-${esc(t.id)}" data-md-jump="md-h-${esc(t.id)}">${esc(t.text)}</a></li>`).join("")}
            </ul>
          </details>`;
      } else {
        tocEl.style.display = "none";
      }
    }

    if (bodyEl) bodyEl.innerHTML = `<div style="padding:1.5rem;color:var(--text-2);">Carregando ${esc(doc.fileName)}...</div>`;

    let mdText = mdCache.get(doc.slug);
    if (mdText === undefined) {
      if (!cleanMdUrl) {
        if (bodyEl) bodyEl.textContent = `URL inválida para ${doc.fileName}.`;
        return;
      }
      try {
        const resp = await fetch(cleanMdUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        mdText = await resp.text();
        mdCache.set(doc.slug, mdText);
      } catch (err) {
        if (bodyEl) bodyEl.innerHTML = `<div style="color:#fda4af;">Erro ao carregar ${esc(doc.fileName)}: ${esc(err.message)}</div>`;
        return;
      }
    }

    // Parse Markdown via local marked.min.js (offline-first) and sanitize strictly via DOMParser allowlist
    let html = "";
    if (root.marked && typeof root.marked.parse === "function") {
      root.marked.setOptions({ gfm: true, breaks: false });
      html = root.marked.parse(mdText);
    } else {
      html = `<pre>${esc(mdText)}</pre>`;
    }

    if (!bodyEl) return;
    if (Sanitize() && typeof Sanitize().sanitizeToFragment === "function") {
      bodyEl.replaceChildren(Sanitize().sanitizeToFragment(html));
    } else {
      // Fail-closed: never inject unsanitized HTML if sanitizer module is missing
      bodyEl.textContent = mdText;
    }

    // 1. Assign stable heading IDs matching TOC
    const usedIds = new Map();
    bodyEl.querySelectorAll("h1, h2, h3").forEach((h) => {
      let id = slugify(h.textContent);
      const n = usedIds.get(id) || 0;
      usedIds.set(id, n + 1);
      if (n > 0) id = `${id}-${n}`;
      h.id = `md-h-${id}`;
    });

    // 2. Wrap tables for responsive horizontal scrolling
    let totalRows = 0;
    bodyEl.querySelectorAll("table").forEach((tbl) => {
      totalRows += tbl.querySelectorAll("tbody tr").length;
      const wrap = document.createElement("div");
      wrap.className = "md-table-wrap";
      tbl.parentNode.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    });

    if (tableFilterWrap && tableFilterInput) {
      tableFilterWrap.style.display = totalRows > 15 ? "flex" : "none";
      tableFilterInput.value = "";
      tableFilterInput.oninput = () => {
        const q = tableFilterInput.value.trim().toLowerCase();
        bodyEl.querySelectorAll("tbody tr").forEach((tr) => {
          tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? "" : "none";
        });
      };
    }

    // 3. Transform mermaid blocks + syntax highlight code blocks + copy button
    const mermaidNodes = [];
    bodyEl.querySelectorAll("pre > code").forEach((codeEl, idx) => {
      const cls = codeEl.className || "";
      if (/language-mermaid/i.test(cls)) {
        const pre = codeEl.parentElement;
        const box = document.createElement("div");
        box.className = "mermaid-box";
        const mDiv = document.createElement("div");
        mDiv.className = "mermaid";
        mDiv.id = `mmd_${doc.slug}_${idx}_${Date.now()}`;
        mDiv.textContent = codeEl.textContent;
        box.appendChild(mDiv);
        pre.replaceWith(box);
        mermaidNodes.push(mDiv);
      } else {
        if (root.hljs && typeof root.hljs.highlightElement === "function") {
          try { root.hljs.highlightElement(codeEl); } catch (_) {}
        }
        const pre = codeEl.parentElement;
        const btn = document.createElement("button");
        btn.className = "btn btn-xs";
        btn.style.cssText = "position:absolute;top:0.45rem;right:0.45rem;";
        btn.textContent = "Copiar";
        btn.onclick = () => { if (root.THPS2CopyText) root.THPS2CopyText(codeEl.textContent); };
        pre.appendChild(btn);
      }
    });

    // 4. Intercept relative links pointing to other .md files inside docs/
    bodyEl.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (/\.md($|#)/i.test(href) && !/^https?:/i.test(href)) {
        const base = href.split("#")[0].split("/").pop().toLowerCase();
        const target = manifest.docs.find((d) => d.fileName.toLowerCase() === base);
        if (target) {
          a.addEventListener("click", (e) => {
            e.preventDefault();
            openDoc(target.slug);
          });
        }
      }
    });

    // 5. Render Mermaid diagrams offline
    if (mermaidNodes.length && root.mermaid) {
      ensureMermaid();
      try {
        await root.mermaid.run({ nodes: mermaidNodes });
      } catch (err) {
        console.warn("Mermaid render fallback:", err);
      }
    }

    if (scrollHeadingId) {
      const targetEl = document.getElementById(`md-h-${scrollHeadingId}`) || document.getElementById(scrollHeadingId);
      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function init(docsManifest) {
    manifest = docsManifest;
    const sb = document.getElementById("docsSidebarList");
    const searchEl = document.getElementById("docsSearchInput");
    const tocEl = document.getElementById("mdReaderToc");

    if (sb) {
      sb.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-doc-slug]");
        if (btn) openDoc(btn.dataset.docSlug);
      });
    }
    if (searchEl) {
      searchEl.addEventListener("input", () => renderSidebar(searchEl.value));
    }
    if (tocEl) {
      tocEl.addEventListener("click", (e) => {
        const a = e.target.closest("[data-md-jump]");
        if (!a) return;
        e.preventDefault();
        const target = document.getElementById(a.dataset.mdJump);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    renderSidebar("");
    openDoc("readme");
  }

  root.THPS2MdViewer = { init, openDoc };
})(typeof window !== "undefined" ? window : globalThis);
