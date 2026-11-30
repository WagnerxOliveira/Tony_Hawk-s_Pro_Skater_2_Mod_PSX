/*
 * Interactive 2D Top-Down .TRG v2.0 Map Viewer (Canvas with Zoom, Pan & Hover/Tap Inspection)
 * Plots real PS1 world coordinates (X, Z) of Rails (Type 10), Collectibles/Powerups (Type 5),
 * Spawns/Restarts (Type 8), and Dynamic Objects/Baddies (Type 1).
 */
(function (root) {
  "use strict";

  let canvas = null;
  let ctx = null;
  let tooltipEl = null;
  let mapData = null;

  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let hovered = null;

  const layers = { rails: true, powerups: true, restarts: true, baddies: true };

  function worldToScreen(wx, wz) {
    if (!mapData || !canvas) return [0, 0];
    const b = mapData.bounds;
    const spanX = Math.max(100, b.maxX - b.minX);
    const spanZ = Math.max(100, b.maxZ - b.minZ);
    const pad = 34;
    const baseScale = Math.min((canvas.width - pad * 2) / spanX, (canvas.height - pad * 2) / spanZ);
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const sx = canvas.width / 2 + (wx - cx) * baseScale * zoom + panX;
    const sy = canvas.height / 2 + (wz - cz) * baseScale * zoom + panY;
    return [sx, sy];
  }

  function draw() {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(300, Math.round(rect.width * dpr));
    const targetH = Math.max(240, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.fillStyle = "#060a12";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle tactical grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1;
    const step = 48 * dpr;
    for (let x = (panX % step + step) % step; x < canvas.width; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = (panY % step + step) % step; y < canvas.height; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    if (!mapData) return;

    // 1. Rails (Type 10)
    if (layers.rails && mapData.railSegments) {
      ctx.strokeStyle = "rgba(6, 182, 212, 0.72)";
      ctx.lineWidth = Math.max(1.4, 1.8 * dpr);
      ctx.beginPath();
      for (const seg of mapData.railSegments) {
        const [x1, y1] = worldToScreen(seg[0], seg[1]);
        const [x2, y2] = worldToScreen(seg[2], seg[3]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }

    // 2. Baddies / Dynamic Objects (Type 1)
    if (layers.baddies && mapData.baddies) {
      for (const p of mapData.baddies) {
        const [sx, sy] = worldToScreen(p.x, p.z);
        ctx.fillStyle = "#a855f7";
        ctx.fillRect(sx - 3.5 * dpr, sy - 3.5 * dpr, 7 * dpr, 7 * dpr);
      }
    }

    // 3. Collectibles / Powerups (Type 5)
    if (layers.powerups && mapData.powerups) {
      for (const p of mapData.powerups) {
        const [sx, sy] = worldToScreen(p.x, p.z);
        ctx.beginPath();
        ctx.arc(sx, sy, 5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = p.subtype === 16 ? "#f43f5e" : "#f59e0b";
        ctx.fill();
        ctx.strokeStyle = "#080c14";
        ctx.lineWidth = 1.2 * dpr;
        ctx.stroke();
      }
    }

    // 4. Restarts / Spawns (Type 8)
    if (layers.restarts && mapData.restarts) {
      for (const p of mapData.restarts) {
        const [sx, sy] = worldToScreen(p.x, p.z);
        ctx.beginPath();
        ctx.moveTo(sx, sy - 6.5 * dpr);
        ctx.lineTo(sx + 6 * dpr, sy + 5 * dpr);
        ctx.lineTo(sx - 6 * dpr, sy + 5 * dpr);
        ctx.closePath();
        ctx.fillStyle = "#10b981";
        ctx.fill();
        ctx.strokeStyle = "#080c14";
        ctx.lineWidth = 1.2 * dpr;
        ctx.stroke();
      }
    }

    // Hovered highlight ring
    if (hovered) {
      const [sx, sy] = worldToScreen(hovered.x, hovered.z);
      ctx.beginPath();
      ctx.arc(sx, sy, 10 * dpr, 0, Math.PI * 2);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
    }
  }

  function findNearestNode(clientX, clientY) {
    if (!mapData || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / Math.max(1, rect.width);
    const mx = (clientX - rect.left) * dpr;
    const my = (clientY - rect.top) * dpr;
    let best = null, bestDist = 18 * dpr;

    const testList = (arr, kind) => {
      for (const item of arr || []) {
        const [sx, sy] = worldToScreen(item.x, item.z);
        const d = Math.hypot(sx - mx, sy - my);
        if (d < bestDist) { bestDist = d; best = { ...item, kind }; }
      }
    };
    if (layers.restarts) testList(mapData.restarts, "Spawn (Type 8)");
    if (layers.powerups) testList(mapData.powerups, "Coletável (Type 5)");
    if (layers.baddies) testList(mapData.baddies, "Objeto Dinâmico (Type 1)");
    return best;
  }

  function updateTooltip(node) {
    if (!tooltipEl) return;
    if (!node) {
      tooltipEl.textContent = mapData
        ? `${mapData.trgName} (${mapData.container} ${mapData.offsetHex}, LBA ${mapData.isoLba}) · ${mapData.numNodes} nós · Passe/clique num ponto para ver (X, Y, Z) e offset exato.`
        : "Selecione uma fase para visualizar o mapa .TRG.";
      return;
    }
    const label = node.name || node.label || `Subtype ${node.subtype}`;
    tooltipEl.textContent = `[${node.kind}] Node #${node.node} "${label}" · XYZ=(${node.x}, ${node.y}, ${node.z}) · TRG +${node.trgOff} | WAD ${node.wadOff || "—"}`;
  }

  function mount(canvasId, tooltipId) {
    canvas = document.getElementById(canvasId);
    tooltipEl = document.getElementById(tooltipId);
    if (!canvas) return;
    ctx = canvas.getContext("2d");

    canvas.addEventListener("pointerdown", (e) => {
      isDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      const hit = findNearestNode(e.clientX, e.clientY);
      if (hit) { hovered = hit; updateTooltip(hit); draw(); }
    });
    window.addEventListener("pointermove", (e) => {
      if (isDragging) {
        const dpr = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
        panX += (e.clientX - dragStartX) * dpr;
        panY += (e.clientY - dragStartY) * dpr;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        draw();
      } else if (e.target === canvas) {
        const hit = findNearestNode(e.clientX, e.clientY);
        if (hit !== hovered) { hovered = hit; updateTooltip(hit); draw(); }
      }
    });
    window.addEventListener("pointerup", () => { isDragging = false; });
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      zoom = Math.max(0.4, Math.min(8, zoom * (e.deltaY < 0 ? 1.18 : 0.85)));
      draw();
    }, { passive: false });
    window.addEventListener("resize", () => { if (mapData) draw(); });
  }

  function loadMap(data) {
    mapData = data;
    zoom = 1; panX = 0; panY = 0; hovered = null;
    updateTooltip(null);
    draw();
  }

  function setZoom(deltaFactor) {
    zoom = Math.max(0.4, Math.min(8, zoom * deltaFactor));
    draw();
  }
  function resetView() { zoom = 1; panX = 0; panY = 0; draw(); }
  function toggleLayer(name, on) { layers[name] = on; draw(); }

  root.THPS2TrgMap = { mount, loadMap, setZoom, resetView, toggleLayer, draw };
})(typeof window !== "undefined" ? window : globalThis);
