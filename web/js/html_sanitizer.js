/*
 * Zero-Dependency Strict Allowlist HTML Sanitizer & URL Validator
 * THPS2 PSX Mod (SLUS-01066) Web Portal Security Layer
 *
 * Defends against:
 *   - Stored / Reflected / DOM-based XSS (<script>, on* handlers, javascript:/vbscript:/data:text/html URIs)
 *   - Mutation XSS (mXSS) via inert DOMParser + clean DocumentFragment node cloning (no dirty node reuse)
 *   - SVG / MathML script injection (<svg>, <math>, data:image/svg+xml)
 *   - DOM Clobbering (strips untrusted id/name attributes)
 *   - Reverse Tabnabbing (enforces rel="noopener noreferrer" on external target="_blank" links)
 *   - Insecure / malicious remote ROM URLs (?romUrl=, ?biosUrl=, Lightbox/Video/Audio URLs)
 */
(function (root) {
  "use strict";

  const ALLOWED_TAGS = new Set([
    "h1", "h2", "h3", "h4", "h5", "h6",
    "p", "br", "hr",
    "strong", "em", "b", "i", "u", "s", "del", "ins", "mark", "small", "sub", "sup",
    "blockquote", "pre", "code", "kbd", "samp", "var", "abbr", "cite", "q",
    "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
    "a", "img",
    "details", "summary",
    "figure", "figcaption",
    "span", "div", "section", "article", "header", "footer", "nav", "aside",
  ]);

  // Subtrees dropped completely (never unwrap their text content into the DOM)
  const DROP_SUBTREE_TAGS = new Set([
    "script", "style", "iframe", "frame", "frameset",
    "object", "embed", "applet", "svg", "math",
    "template", "noscript", "noembed", "noframes",
    "title", "textarea", "xmp", "form", "select", "option", "button",
    "meta", "link", "base", "head", "audio", "video", "source", "track",
    "canvas", "portal", "dialog",
  ]);

  const SAFE_CLASS_RE = /^[A-Za-z0-9_\-\s]{1,200}$/;
  const SAFE_ALIGN_RE = /^(left|center|right|justify)$/i;
  const SAFE_DATA_IMG_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;
  // eslint-disable-next-line no-control-regex
  const CTRL_CHARS_RE = /[\u0000-\u001F\u007F]/;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/`/g, "&#96;");
  }

  function isLocalHostname(hostname) {
    const h = String(hostname || "").toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  }

  function isRelativePath(raw) {
    if (!raw || raw.startsWith("//") || raw.startsWith("\\")) return false;
    // Reject anything with a scheme prefix before the first slash/query/hash (e.g., javascript:, vbscript:, data:, file:)
    const firstDelim = raw.search(/[/?#]/);
    const prefix = firstDelim === -1 ? raw : raw.slice(0, firstDelim);
    if (prefix.includes(":")) return false;
    return true;
  }

  /**
   * Validates and normalizes URLs against a strict protocol allowlist.
   * Returns a safe URL string, or "" if rejected.
   */
  function safeUrl(rawUrl, options = {}) {
    const opts = Object.assign({
      allowRelative: true,
      allowHash: false,
      allowMailto: false,
      allowDataImage: false,
      allowBlob: false,
      allowHttp: false,
      allowHttps: true,
      requireHttpsOrLocal: false,
    }, options);

    const raw = String(rawUrl ?? "").trim();
    if (!raw) return "";
    if (CTRL_CHARS_RE.test(raw)) return "";

    if (raw.startsWith("#")) {
      return opts.allowHash && !opts.requireHttpsOrLocal ? raw : "";
    }

    if (opts.allowDataImage && !opts.requireHttpsOrLocal && /^data:/i.test(raw)) {
      return SAFE_DATA_IMG_RE.test(raw) ? raw : "";
    }

    if (opts.allowBlob && !opts.requireHttpsOrLocal && /^blob:/i.test(raw)) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol === "blob:") return raw;
      } catch (_) {}
      return "";
    }

    if (opts.allowMailto && !opts.requireHttpsOrLocal && /^mailto:/i.test(raw)) {
      return /^mailto:[^\s<>"]+$/i.test(raw) ? raw : "";
    }

    if (isRelativePath(raw)) {
      if (opts.requireHttpsOrLocal) {
        // Relative same-origin URL (e.g., /local-rom/mod/THPS2_MOD.chd)
        return raw;
      }
      return opts.allowRelative ? raw : "";
    }

    // Protocol-relative URLs (//host/path) are rejected to prevent scheme/host confusion
    if (raw.startsWith("//")) return "";

    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_) {
      return "";
    }

    const proto = parsed.protocol.toLowerCase();
    if (opts.requireHttpsOrLocal) {
      if (proto === "https:") return parsed.href;
      if (proto === "http:" && isLocalHostname(parsed.hostname)) return parsed.href;
      return "";
    }

    if (proto === "https:" && opts.allowHttps) return parsed.href;
    if (proto === "http:" && (opts.allowHttp || isLocalHostname(parsed.hostname))) return parsed.href;
    return "";
  }

  // Prototype-bound DOM accessors: immune to DOM Clobbering (e.g. <form><input name="tagName"><input name="childNodes">)
  const nativeNodeType = typeof Node !== "undefined" ? Object.getOwnPropertyDescriptor(Node.prototype, "nodeType")?.get : null;
  const nativeNodeName = typeof Node !== "undefined" ? Object.getOwnPropertyDescriptor(Node.prototype, "nodeName")?.get : null;
  const nativeNodeValue = typeof Node !== "undefined" ? Object.getOwnPropertyDescriptor(Node.prototype, "nodeValue")?.get : null;
  const nativeChildNodes = typeof Node !== "undefined" ? Object.getOwnPropertyDescriptor(Node.prototype, "childNodes")?.get : null;
  const nativeGetAttr = typeof Element !== "undefined" ? Element.prototype.getAttribute : null;
  const nativeHasAttr = typeof Element !== "undefined" ? Element.prototype.hasAttribute : null;

  function sanitizeNode(node, doc) {
    if (!node) return null;

    const nType = nativeNodeType ? nativeNodeType.call(node) : node.nodeType;

    // Text node: always safe
    if (nType === 3) {
      const nVal = nativeNodeValue ? nativeNodeValue.call(node) : node.nodeValue;
      return doc.createTextNode(nVal || "");
    }

    // Ignore comments, processing instructions, doctypes, etc.
    if (nType !== 1) return null;

    const rawName = nativeNodeName ? nativeNodeName.call(node) : node.nodeName;
    const tag = String(rawName || "").toLowerCase();
    if (!tag || DROP_SUBTREE_TAGS.has(tag)) return null;

    const getAttr = (name) => (nativeGetAttr ? nativeGetAttr.call(node, name) : node.getAttribute(name));
    const hasAttr = (name) => (nativeHasAttr ? nativeHasAttr.call(node, name) : node.hasAttribute(name));
    const children = Array.from(nativeChildNodes ? nativeChildNodes.call(node) : node.childNodes);

    // Special safe handling for GFM Markdown task-list checkboxes (<input type="checkbox" disabled checked>)
    if (tag === "input") {
      const type = String(getAttr("type") || "").toLowerCase();
      if (type === "checkbox") {
        const cb = doc.createElement("input");
        cb.setAttribute("type", "checkbox");
        cb.setAttribute("disabled", "");
        if (hasAttr("checked")) cb.setAttribute("checked", "");
        return cb;
      }
      return null;
    }

    // Unknown non-dangerous tags (e.g. <font>, <center>): unwrap safe children only
    if (!ALLOWED_TAGS.has(tag)) {
      const frag = doc.createDocumentFragment();
      for (const child of children) {
        const cleanChild = sanitizeNode(child, doc);
        if (cleanChild) frag.appendChild(cleanChild);
      }
      return frag;
    }

    const cleanEl = doc.createElement(tag);

    // Copy strictly allowlisted attributes
    const rawClass = getAttr("class");
    if (rawClass && SAFE_CLASS_RE.test(rawClass)) {
      cleanEl.setAttribute("class", rawClass.trim());
    }

    const rawTitle = getAttr("title");
    if (rawTitle != null && rawTitle.length <= 500) {
      cleanEl.setAttribute("title", rawTitle);
    }

    const rawDir = getAttr("dir");
    if (rawDir && /^(ltr|rtl|auto)$/i.test(rawDir)) {
      cleanEl.setAttribute("dir", rawDir.toLowerCase());
    }

    const rawAriaLabel = getAttr("aria-label");
    if (rawAriaLabel != null && rawAriaLabel.length <= 300) {
      cleanEl.setAttribute("aria-label", rawAriaLabel);
    }

    if (tag === "a") {
      const href = safeUrl(getAttr("href"), {
        allowRelative: true,
        allowHash: true,
        allowMailto: true,
        allowHttp: true,
        allowHttps: true,
      });
      if (href) {
        cleanEl.setAttribute("href", href);
        if (/^https?:/i.test(href)) {
          cleanEl.setAttribute("target", "_blank");
          cleanEl.setAttribute("rel", "noopener noreferrer");
        }
      }
    } else if (tag === "img") {
      const src = safeUrl(getAttr("src"), {
        allowRelative: true,
        allowHttps: true,
        allowHttp: false,
        allowDataImage: true,
      });
      if (src) cleanEl.setAttribute("src", src);
      const alt = getAttr("alt");
      if (alt != null) cleanEl.setAttribute("alt", alt.slice(0, 500));
      cleanEl.setAttribute("loading", "lazy");
      cleanEl.setAttribute("decoding", "async");
      for (const dim of ["width", "height"]) {
        const v = getAttr(dim);
        if (v && /^\d{1,4}$/.test(v.trim())) cleanEl.setAttribute(dim, v.trim());
      }
    } else if (tag === "th" || tag === "td") {
      for (const spanAttr of ["colspan", "rowspan"]) {
        const v = getAttr(spanAttr);
        if (v && /^\d{1,3}$/.test(v.trim())) cleanEl.setAttribute(spanAttr, v.trim());
      }
      const align = getAttr("align");
      if (align && SAFE_ALIGN_RE.test(align.trim())) {
        cleanEl.setAttribute("align", align.trim().toLowerCase());
      }
      const scope = getAttr("scope");
      if (scope && /^(row|col|rowgroup|colgroup)$/i.test(scope.trim())) {
        cleanEl.setAttribute("scope", scope.trim().toLowerCase());
      }
    } else if (tag === "ol") {
      const start = getAttr("start");
      if (start && /^-?\d{1,6}$/.test(start.trim())) cleanEl.setAttribute("start", start.trim());
      const type = getAttr("type");
      if (type && /^[1aAiI]$/.test(type.trim())) cleanEl.setAttribute("type", type.trim());
      if (hasAttr("reversed")) cleanEl.setAttribute("reversed", "");
    } else if (tag === "details") {
      if (hasAttr("open")) cleanEl.setAttribute("open", "");
    }

    for (const child of children) {
      const cleanChild = sanitizeNode(child, doc);
      if (cleanChild) cleanEl.appendChild(cleanChild);
    }

    return cleanEl;
  }

  /**
   * Parses untrusted HTML inside an inert DOMParser document and clones ONLY
   * allowlisted elements/attributes into a fresh DocumentFragment.
   * Safe for direct insertion via element.replaceChildren(sanitizeToFragment(html)).
   */
  function sanitizeToFragment(dirtyHtml) {
    const doc = root.document;
    const frag = doc.createDocumentFragment();
    const raw = String(dirtyHtml ?? "");
    if (!raw) return frag;

    if (typeof root.DOMParser !== "function") {
      frag.appendChild(doc.createTextNode(raw));
      return frag;
    }

    // Force HTML5 parser into "in-body" insertion mode so leading <noscript>/<style>/<meta>
    // tags cannot foster child nodes out of <head> into <body> (classic mXSS quirk).
    const parsed = new root.DOMParser().parseFromString("<!doctype html><html><body>" + raw + "</body></html>", "text/html");
    if (!parsed || !parsed.body) return frag;

    for (const child of Array.from(parsed.body.childNodes)) {
      const clean = sanitizeNode(child, doc);
      if (clean) frag.appendChild(clean);
    }
    return frag;
  }

  /**
   * Convenience string-returning sanitizer backed by sanitizeToFragment().
   */
  function sanitizeHtml(dirtyHtml) {
    if (!root.document) return escapeHtml(dirtyHtml);
    const box = root.document.createElement("div");
    box.appendChild(sanitizeToFragment(dirtyHtml));
    return box.innerHTML;
  }

  const api = Object.freeze({
    escapeHtml,
    safeUrl,
    sanitizeToFragment,
    sanitizeHtml,
  });

  root.THPS2Sanitize = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
