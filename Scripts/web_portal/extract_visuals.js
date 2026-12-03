'use strict';

const fs = require('fs');
const path = require('path');
const {
  ROOT, DATA_DIR, MEDIA_DIR, BUILD_DIR, ORIG_DIR,
  hex, ensureDir, writeJson, parsePreArchive, loadWadCatalog,
  decodeBmpToRgba, writePngRgba,
} = require('./common');

const { parsePsxStructure } = require('../psx_skater_lib');

function decodeFntToSheetRgba(fntBuf) {
  const numGlyphs = fntBuf.readUInt32LE(0);
  const clutOff = 4 + numGlyphs * 16;
  const pal = [];
  for (let c = 0; c < 16; c++) {
    const v = fntBuf.readUInt16LE(clutOff + c * 2);
    const r = Math.round(((v & 0x1F) * 255) / 31);
    const g = Math.round((((v >> 5) & 0x1F) * 255) / 31);
    const b = Math.round((((v >> 10) & 0x1F) * 255) / 31);
    pal.push([r, g, b, c === 15 ? 0 : 255]);
  }

  let pixOff = clutOff + 32;
  const glyphs = [];
  let maxW = 8, maxH = 8;
  for (let i = 0; i < numGlyphs; i++) {
    const o = 4 + i * 16;
    const hwW = fntBuf.readUInt32LE(o);
    const h = fntBuf.readUInt32LE(o + 4);
    const baseY = fntBuf.readUInt32LE(o + 8);
    const adv = fntBuf.readUInt32LE(o + 12);
    const byteLen = (hwW * 2 * h + 3) & ~3;
    const w = hwW * 4;
    if (w > maxW) maxW = w;
    if (h > maxH) maxH = h;
    glyphs.push({ i, hwW, w, h, baseY, adv, pixOff, byteLen });
    pixOff += byteLen;
  }

  const cols = Math.min(16, Math.max(8, Math.ceil(Math.sqrt(numGlyphs * 1.4))));
  const rows = Math.ceil(numGlyphs / cols);
  const scale = 2;
  const cellW = (maxW + 6) * scale;
  const cellH = (maxH + 6) * scale;
  const imgW = cols * cellW;
  const imgH = rows * cellH;
  const rgba = Buffer.alloc(imgW * imgH * 4, 0);

  // Dark subtle grid background
  for (let y = 0; y < imgH; y++) {
    for (let x = 0; x < imgW; x++) {
      const d = (y * imgW + x) * 4;
      const onBorder = (x % cellW === 0) || (y % cellH === 0);
      rgba[d] = onBorder ? 38 : 15;
      rgba[d + 1] = onBorder ? 48 : 20;
      rgba[d + 2] = onBorder ? 66 : 30;
      rgba[d + 3] = 255;
    }
  }

  for (let idx = 0; idx < glyphs.length; idx++) {
    const g = glyphs[idx];
    const gx = (idx % cols) * cellW + 3 * scale;
    const gy = Math.floor(idx / cols) * cellH + 3 * scale;
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        const b = fntBuf[g.pixOff + y * (g.hwW * 2) + (x >> 1)];
        const nib = (x & 1) ? ((b >> 4) & 0x0F) : (b & 0x0F);
        if (nib === 15) continue;
        // Boost low-luminance fonts (like s2bio.fnt whose palette tops out at ~RGB 80..112 because PS1 modulates vertex color 2x)
        const [pr, pg, pb] = pal[nib];
        const r = Math.min(255, Math.round(pr * 2.1));
        const gr = Math.min(255, Math.round(pg * 2.1));
        const bl = Math.min(255, Math.round(pb * 2.1));
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = gx + x * scale + sx;
            const py = gy + y * scale + sy;
            if (px < imgW && py < imgH) {
              const d = (py * imgW + px) * 4;
              rgba[d] = r; rgba[d + 1] = gr; rgba[d + 2] = bl; rgba[d + 3] = 255;
            }
          }
        }
      }
    }
  }

  return { w: imgW, h: imgH, numGlyphs, maxW, maxH, rgba };
}

function decodePsxTextureToRgba(psxBuf, tex) {
  if (!tex.palInfo || tex.w <= 0 || tex.h <= 0 || tex.w > 1024 || tex.h > 1024) return null;
  const pal = [];
  for (let c = 0; c < tex.palSize; c++) {
    const v = psxBuf.readUInt16LE(tex.palInfo.offset + c * 2);
    const r = Math.round(((v & 0x1F) * 255) / 31);
    const g = Math.round((((v >> 5) & 0x1F) * 255) / 31);
    const b = Math.round((((v >> 10) & 0x1F) * 255) / 31);
    const isTrans = (v === 0x0000 || v === 0x7C1F);
    pal.push([r, g, b, isTrans ? 0 : 255]);
  }
  const rgba = Buffer.alloc(tex.w * tex.h * 4);
  if (tex.palSize === 256) {
    if (tex.dataOff + tex.w * tex.h > psxBuf.length) return null;
    for (let i = 0; i < tex.w * tex.h; i++) {
      const c = pal[psxBuf[tex.dataOff + i]] || [0, 0, 0, 255];
      const d = i * 4;
      rgba[d] = c[0]; rgba[d + 1] = c[1]; rgba[d + 2] = c[2]; rgba[d + 3] = c[3];
    }
    return { w: tex.w, h: tex.h, bpp: 8, rgba };
  }
  if (tex.palSize === 16) {
    const stride = Math.ceil(tex.w / 2);
    if (tex.dataOff + stride * tex.h > psxBuf.length) return null;
    for (let y = 0; y < tex.h; y++) {
      for (let x = 0; x < tex.w; x++) {
        const bv = psxBuf[tex.dataOff + y * stride + (x >> 1)];
        const ci = (x & 1) ? ((bv >> 4) & 0x0F) : (bv & 0x0F);
        const c = pal[ci] || [0, 0, 0, 255];
        const d = (y * tex.w + x) * 4;
        rgba[d] = c[0]; rgba[d + 1] = c[1]; rgba[d + 2] = c[2]; rgba[d + 3] = c[3];
      }
    }
    return { w: tex.w, h: tex.h, bpp: 4, rgba };
  }
  return null;
}

function classifyBmpCategory(name) {
  const n = name.toLowerCase();
  if (/^s2face/.test(n)) return 'faces';
  if (/^s2d|^s2g/.test(n)) return 'decks';
  if (/^s2bgd|^load|^t1comp|^t3comp|^t3dnhl/.test(n)) return 'screens';
  if (/^s2levl|^s2rend|^t1levl|^t1rend|^t3levl|^t3rend|^levna/.test(n)) return 'levels_ui';
  if (/^s2logo/.test(n)) return 'logos';
  if (/^cr/.test(n)) return 'cas_clothes';
  return 'ui_misc';
}

function copyImageDir(srcDir, dstSubdir, category, groupLabel, outList) {
  if (!fs.existsSync(srcDir)) return;
  const dstDir = path.join(MEDIA_DIR, 'renders', dstSubdir);
  ensureDir(dstDir);
  const files = fs.readdirSync(srcDir).filter(f => /\.(png|jpg|jpeg|webp)$/i.test(f)).sort();
  for (const fn of files) {
    const src = path.join(srcDir, fn);
    const dst = path.join(dstDir, fn);
    if (!fs.existsSync(dst) || fs.statSync(src).mtimeMs > fs.statSync(dst).mtimeMs) {
      fs.copyFileSync(src, dst);
    }
    outList.push({
      id: `render_${dstSubdir}_${path.parse(fn).name}`.replace(/[^a-zA-Z0-9_]/g, '_'),
      name: fn,
      group: groupLabel,
      category,
      sourcePath: path.relative(ROOT, src).replace(/\\/g, '/'),
      imgUrl: `media_local/renders/${dstSubdir}/${fn}`,
      sizeBytes: fs.statSync(dst).size,
    });
  }
}

function runExtractVisuals(opts = {}) {
  const force = Boolean(opts.force);
  console.log('=== [Visuals] Extraindo BMPs, Retratos Antes/Depois, Fontes .FNT, VRAM .PSX e Renders 3D ===');

  const wadBuf = fs.readFileSync(path.join(ROOT, 'CD.WAD'));
  const origWadBuf = fs.readFileSync(path.join(ORIG_DIR, 'CD.WAD'));
  const thps1WadBuf = fs.readFileSync(path.join(ROOT, 'THPS1.WAD'));
  const thps3WadBuf = fs.existsSync(path.join(ROOT, 'THPS3.WAD')) ? fs.readFileSync(path.join(ROOT, 'THPS3.WAD')) : null;
  const wadEntries = loadWadCatalog();
  const wadByName = new Map(wadEntries.map(e => [e.name.toLowerCase(), e]));
  const thps1Manifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'thps1_manifest.json'), 'utf8'));
  const thps3Manifest = fs.existsSync(path.join(BUILD_DIR, 'thps3_manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'thps3_manifest.json'), 'utf8'))
    : null;

  const textures = [];
  const faces = {};
  const fonts = [];
  const renders = [];

  // -------------------------------------------------------------------------
  // 1. ALL 1,037 .BMP files in CD.WAD
  // -------------------------------------------------------------------------
  console.log('  [1/5] Decodificando todos os 1.037 .BMP de CD.WAD...');
  const wadTexDir = path.join(MEDIA_DIR, 'textures', 'wad');
  ensureDir(wadTexDir);
  const bmpEntries = wadEntries.filter(e => e.type === 'BMP');

  for (const e of bmpEntries) {
    const safeName = `${String(e.idx).padStart(4, '0')}_${e.name.replace(/[^A-Za-z0-9._-]/g, '_')}.png`;
    const outPath = path.join(wadTexDir, safeName);
    const raw = wadBuf.subarray(e.offset, e.offset + e.size);
    let meta;
    try {
      const dec = decodeBmpToRgba(raw, { magentaTransparent: true });
      meta = { w: dec.w, h: dec.h, bpp: dec.bpp, magIdx: dec.magIdx };
      if (force || !fs.existsSync(outPath)) {
        writePngRgba(outPath, dec.w, dec.h, dec.rgba);
      }
    } catch (err) {
      continue;
    }

    const cat = classifyBmpCategory(e.name);
    textures.push({
      id: `wad_bmp_${e.idx}`,
      name: e.name,
      origin: 'CD.WAD',
      category: cat,
      cdHedIdx: e.idx,
      hashHex: e.hashHex,
      offsetHex: e.offsetHex,
      sizeBytes: e.size,
      w: meta.w,
      h: meta.h,
      bpp: meta.bpp,
      magIdx: meta.magIdx,
      imgUrl: `media_local/textures/wad/${safeName}`,
    });
  }

  // -------------------------------------------------------------------------
  // 2. Extra Mod BMPs (THPS1 in-place BMPs, Crash B. Face & 8+8 Decks, Comp Screens)
  // -------------------------------------------------------------------------
  console.log('  [2/5] Decodificando BMPs extras do Mod (THPS1, Crash B., Fases Especiais)...');
  const modExtraDir = path.join(MEDIA_DIR, 'textures', 'mod_extra');
  ensureDir(modExtraDir);

  const extraBmpSources = [];
  for (const b of (thps1Manifest.cdWadInPlace?.bmps || [])) {
    extraBmpSources.push({
      name: b.name,
      origin: `CD.WAD[${b.cdHedIdx}] in-place`,
      offsetHex: hex(b.cdWadOff),
      hashHex: b.hashHex,
      buf: wadBuf.subarray(b.cdWadOff, b.cdWadOff + b.size),
    });
  }
  for (const b of (thps1Manifest.cdWadInPlace?.crashFiles || [])) {
    if (/\.bmp$/i.test(b.name)) {
      extraBmpSources.push({
        name: b.name,
        origin: `CD.WAD[${b.cdHedIdx}] (Crash B.)`,
        offsetHex: hex(b.cdWadOff),
        hashHex: b.hashHex,
        buf: wadBuf.subarray(b.cdWadOff, b.cdWadOff + b.size),
      });
    }
  }
  for (const b of (thps1Manifest.entries || [])) {
    if (/\.bmp$/i.test(b.name)) {
      extraBmpSources.push({
        name: b.name,
        origin: 'THPS1.WAD',
        offsetHex: hex(b.relOffset),
        hashHex: b.hashHex,
        buf: thps1WadBuf.subarray(b.relOffset, b.relOffset + b.size),
      });
    }
  }
  if (thps3WadBuf && thps3Manifest) {
    for (const b of (thps3Manifest.entries || [])) {
      if (/\.bmp$/i.test(b.name)) {
        extraBmpSources.push({
          name: b.name,
          origin: 'THPS3.WAD',
          offsetHex: hex(b.relOffset),
          hashHex: b.hashHex,
          buf: thps3WadBuf.subarray(b.relOffset, b.relOffset + b.size),
        });
      }
    }
  }

  for (const src of extraBmpSources) {
    try {
      const dec = decodeBmpToRgba(src.buf, { magentaTransparent: true });
      const safeName = `${src.name.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}.png`;
      const outPath = path.join(modExtraDir, safeName);
      if (force || !fs.existsSync(outPath)) writePngRgba(outPath, dec.w, dec.h, dec.rgba);
      textures.push({
        id: `mod_bmp_${path.parse(safeName).name}`,
        name: src.name,
        origin: src.origin,
        category: classifyBmpCategory(src.name),
        cdHedIdx: null,
        hashHex: src.hashHex || '—',
        offsetHex: src.offsetHex,
        sizeBytes: src.buf.length,
        w: dec.w,
        h: dec.h,
        bpp: dec.bpp,
        magIdx: dec.magIdx,
        imgUrl: `media_local/textures/mod_extra/${safeName}`,
      });
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // 3. Before vs. After Portraits (s2face0..20.bmp)
  // -------------------------------------------------------------------------
  console.log('  [3/5] Gerando retratos s2face0..20.bmp (Antes Redump vs. Depois Mod)...');
  const facesDir = path.join(MEDIA_DIR, 'faces');
  ensureDir(facesDir);
  for (let f = 0; f <= 20; f++) {
    const fn = `s2face${f}.bmp`;
    const we = wadByName.get(fn);
    const modEntryExtra = extraBmpSources.find(x => x.name.toLowerCase() === fn);
    let modUrl = null, origUrl = null;
    if (we) {
      const modRaw = wadBuf.subarray(we.offset, we.offset + we.size);
      const origRaw = origWadBuf.subarray(we.offset, we.offset + we.size);
      const dMod = decodeBmpToRgba(modRaw, { magentaTransparent: true });
      const dOrig = decodeBmpToRgba(origRaw, { magentaTransparent: true });
      const pMod = path.join(facesDir, `s2face${f}_mod.png`);
      const pOrig = path.join(facesDir, `s2face${f}_orig.png`);
      if (force || !fs.existsSync(pMod)) writePngRgba(pMod, dMod.w, dMod.h, dMod.rgba);
      if (force || !fs.existsSync(pOrig)) writePngRgba(pOrig, dOrig.w, dOrig.h, dOrig.rgba);
      modUrl = `media_local/faces/s2face${f}_mod.png`;
      origUrl = `media_local/faces/s2face${f}_orig.png`;
      faces[fn] = { modUrl, origUrl, changed: !modRaw.equals(origRaw), magIdx: dMod.magIdx };
    } else if (modEntryExtra) {
      const dMod = decodeBmpToRgba(modEntryExtra.buf, { magentaTransparent: true });
      const pMod = path.join(facesDir, `s2face${f}_mod.png`);
      if (force || !fs.existsSync(pMod)) writePngRgba(pMod, dMod.w, dMod.h, dMod.rgba);
      faces[fn] = { modUrl: `media_local/faces/s2face${f}_mod.png`, origUrl: null, changed: true, magIdx: dMod.magIdx };
    }
  }

  // -------------------------------------------------------------------------
  // 4. All 18 Neversoft .FNT Fonts -> Visual Glyph Sheets PNG
  // -------------------------------------------------------------------------
  console.log('  [4/5] Renderizando todas as 18 fontes .FNT em folhas de glifos...');
  const fontsDir = path.join(MEDIA_DIR, 'fonts');
  ensureDir(fontsDir);
  const fntEntries = wadEntries.filter(e => /\.fnt$/i.test(e.name));
  for (const fe of fntEntries) {
    const raw = wadBuf.subarray(fe.offset, fe.offset + fe.size);
    const sheet = decodeFntToSheetRgba(raw);
    const fn = `${path.parse(fe.name).name}.png`;
    const outPath = path.join(fontsDir, fn);
    if (force || !fs.existsSync(outPath)) writePngRgba(outPath, sheet.w, sheet.h, sheet.rgba);
    fonts.push({
      name: fe.name,
      cdHedIdx: fe.idx,
      hashHex: fe.hashHex,
      offsetHex: fe.offsetHex,
      sizeBytes: fe.size,
      numGlyphs: sheet.numGlyphs,
      maxGlyphW: sheet.maxW,
      maxGlyphH: sheet.maxH,
      sheetW: sheet.w,
      sheetH: sheet.h,
      ptBrPatched: fe.name.toLowerCase() === 's2bio.fnt',
      note: fe.name.toLowerCase() === 's2bio.fnt'
        ? 'Patcheada no Mod com glifos nativos PT-BR (á, ã, ç, é, ê, í, ó) + 5 words MIPS em Font_CharToGlyph @ 0x8005B9B4!'
        : `Fonte nativa Neversoft 4bpp (${sheet.numGlyphs} glifos)`,
      imgUrl: `media_local/fonts/${fn}`,
    });
  }

  // -------------------------------------------------------------------------
  // 5. Key .PSX Embedded VRAM Textures (Skaters, Collectibles, Special Levels)
  // -------------------------------------------------------------------------
  console.log('  [5/5] Extraindo texturas VRAM embutidas de modelos 3D .PSX + copiando renders 3D/QA...');
  const psxTexDir = path.join(MEDIA_DIR, 'textures', 'psx_vram');
  ensureDir(psxTexDir);

  const psxTargets = [
    // Custom Skaters + Crash B. + Tony Hawk
    'hawk2.psx', 'burnq2.psx', 'burnq2b.psx', 'cab.psx', 'cab2b.psx', 'campb2.psx', 'campb2b.psx',
    'glif2.psx', 'glif2b.psx', 'mullen.psx', 'mullen2b.psx', 'rynld2.psx', 'rynld2b.psx',
    'rowley2.psx', 'rowley2b.psx', 'crash.psx', 'crashb.psx',
    // Collectibles & World 3D Objects
    'items.psx', 'crash_it.psx', 'thps3_it.psx', 'c_kart.psx', 'c_cabl1.psx',
    'skhan_o.psx', 'sksl2_o.psx', 'skven_o.psx', 'skware_o.psx', 'skschl_o.psx', 'skmall_o.psx', 'skdown_o.psx', 'skjam_o.psx', 'sksf_o.psx',
    'cr_han_o.psx', 'cr_ware.psx', 'cr_schl.psx', 'cr_mall.psx', 'cr_down.psx',
    // Special Crash 3 Levels
    'skegyp_l.psx', 'skegyp_o.psx', 'skflm_l.psx', 'skflm_o.psx',
  ];

  function loadPsxBuffer(name) {
    const low = name.toLowerCase();
    const we = wadByName.get(low);
    if (we) return { buf: wadBuf.subarray(we.offset, we.offset + we.size), origin: `CD.WAD[${we.idx}]`, off: we.offsetHex };
    const ip = [...(thps1Manifest.cdWadInPlace?.levelFiles || []), ...(thps1Manifest.cdWadInPlace?.crashFiles || [])]
      .find(x => x.name.toLowerCase() === low);
    if (ip) return { buf: wadBuf.subarray(ip.cdWadOff, ip.cdWadOff + ip.size), origin: `CD.WAD[${ip.cdHedIdx}] in-place`, off: hex(ip.cdWadOff) };
    const t1 = (thps1Manifest.entries || []).find(x => x.name.toLowerCase() === low);
    if (t1) return { buf: thps1WadBuf.subarray(t1.relOffset, t1.relOffset + t1.size), origin: 'THPS1.WAD', off: hex(t1.relOffset) };
    if (thps3WadBuf && thps3Manifest) {
      const t3 = (thps3Manifest.entries || []).find(x => x.name.toLowerCase() === low);
      if (t3) return { buf: thps3WadBuf.subarray(t3.relOffset, t3.relOffset + t3.size), origin: 'THPS3.WAD', off: hex(t3.relOffset) };
    }
    return null;
  }

  for (const psxName of psxTargets) {
    const src = loadPsxBuffer(psxName);
    if (!src) continue;
    try {
      const parsed = parsePsxStructure(src.buf);
      const base = path.parse(psxName).name.toLowerCase();
      for (const tex of parsed.textures) {
        const dec = decodePsxTextureToRgba(src.buf, tex);
        if (!dec) continue;
        const fn = `${base}_t${String(tex.i).padStart(2, '0')}_${hex(tex.palId).slice(2)}.png`;
        const outPath = path.join(psxTexDir, fn);
        if (force || !fs.existsSync(outPath)) writePngRgba(outPath, dec.w, dec.h, dec.rgba);
        textures.push({
          id: `psx_${base}_${tex.i}`,
          name: `${psxName} · Tex #${tex.i} (palId ${hex(tex.palId)})`,
          origin: `${src.origin} (${psxName})`,
          category: 'psx_vram',
          cdHedIdx: null,
          hashHex: hex(tex.palId),
          offsetHex: `${src.off} +${hex(tex.dataOff, 6)}`,
          sizeBytes: tex.dataLen,
          w: dec.w,
          h: dec.h,
          bpp: dec.bpp,
          magIdx: -1,
          imgUrl: `media_local/textures/psx_vram/${fn}`,
        });
      }
    } catch (_) {}
  }

  // Copy existing 3D previews, GPU captures & custom source art into web/media_local/renders/
  const renderSources = [
    [path.join(BUILD_DIR, '_silvio_preview'), 'skater_silvio', 'skater_render', 'Silvio Santos (Slot 1)'],
    [path.join(BUILD_DIR, '_lulao_preview'), 'skater_lulao', 'skater_render', 'Lulao (Slot 2)'],
    [path.join(BUILD_DIR, '_bolsonaro_preview'), 'skater_bolsonaro', 'skater_render', 'Bolsonaro (Slot 3)'],
    [path.join(BUILD_DIR, '_wagner_preview'), 'skater_wagner', 'skater_render', 'Wagner Oliver (Slot 4)'],
    [path.join(BUILD_DIR, '_francis_preview'), 'skater_francis', 'skater_render', 'Francis Paulo (Slot 7)'],
    [path.join(BUILD_DIR, '_valter_preview'), 'skater_valter', 'skater_render', 'Valter Pacheco (Slot 9)'],
    [path.join(BUILD_DIR, '_natan_preview'), 'skater_natan', 'skater_render', 'Natan Oliver (Slot 10)'],
    [path.join(BUILD_DIR, 'crash_assets'), 'skater_crash', 'skater_render', 'Crash B. (Slot 20)'],
    [path.join(BUILD_DIR, 'qa_world_assets'), 'world_qa', 'world_3d', 'Objetos 3D & Coletáveis Mod'],
    [path.join(BUILD_DIR, 'egypt'), 'level_egypt', 'level_gpu', 'Tomb Time v4 (Egito — Crash 3)'],
    [path.join(BUILD_DIR, 'flaming_passion'), 'level_arabia', 'level_gpu', 'Flaming Passion v2 (Arábia — Crash 3)'],
    [path.join(BUILD_DIR, '_hangar_preview'), 'level_hangar', 'level_gpu', 'The Hangar QA'],
    [path.join(ROOT, 'fotos_para_modificar_nos_skatistas'), 'source_faces', 'source_art', 'Fotos-Fonte dos Skatistas'],
    [path.join(ROOT, 'texturas_para_colocar_nos_skatistas'), 'source_clothes', 'source_art', 'Texturas de Roupas Customizadas'],
    [path.join(ROOT, 'fotos_para_coletaveis'), 'source_collectibles', 'source_art', 'Artes-Fonte de Coletáveis 3D'],
  ];
  for (const [srcDir, sub, cat, grp] of renderSources) {
    copyImageDir(srcDir, sub, cat, grp, renders);
  }
  // Copy top-level build highlight PNGs
  const hiDst = path.join(MEDIA_DIR, 'renders', 'highlights');
  ensureDir(hiDst);
  for (const [fn, lbl] of [
    ['mural_13_skatistas_verificado.png', 'Mural Verificado dos Skatistas'],
    ['thps1_custom_objects_preview.png', 'Folha QA 3D — 6 Objetos Customizados THPS1'],
  ]) {
    const src = path.join(BUILD_DIR, fn);
    if (fs.existsSync(src)) {
      const dst = path.join(hiDst, fn);
      fs.copyFileSync(src, dst);
      renders.push({
        id: `highlight_${path.parse(fn).name}`,
        name: fn,
        group: lbl,
        category: 'highlight',
        sourcePath: `build/${fn}`,
        imgUrl: `media_local/renders/highlights/${fn}`,
        sizeBytes: fs.statSync(dst).size,
      });
    }
  }

  // Category counts
  const byCat = {};
  for (const t of textures) byCat[t.category] = (byCat[t.category] || 0) + 1;

  const catalog = {
    generatedAt: new Date().toISOString(),
    totalTextures: textures.length,
    totalFonts: fonts.length,
    totalRenders: renders.length,
    byCategory: byCat,
    categories: [
      { id: 'faces', label: 'Retratos (s2face*.bmp)', count: byCat.faces || 0 },
      { id: 'decks', label: 'Shapes & Gráficos 3D (s2d/s2g)', count: byCat.decks || 0 },
      { id: 'screens', label: 'Fundos, Loadings & Competições', count: byCat.screens || 0 },
      { id: 'levels_ui', label: 'Miniaturas de Fases (LevelSel)', count: byCat.levels_ui || 0 },
      { id: 'logos', label: 'Logos de Marcas (eqlogos.pre)', count: byCat.logos || 0 },
      { id: 'cas_clothes', label: 'Roupas Create-A-Skater', count: byCat.cas_clothes || 0 },
      { id: 'ui_misc', label: 'Ícones, Medalhas & HUD', count: byCat.ui_misc || 0 },
      { id: 'psx_vram', label: 'Texturas VRAM 3D (.PSX BGR555)', count: byCat.psx_vram || 0 },
    ],
    faces,
    fonts,
    renders,
    textures,
  };

  writeJson(path.join(DATA_DIR, 'textures_catalog.json'), catalog);
  console.log(`  [OK] ${textures.length} texturas, ${fonts.length} fontes .FNT e ${renders.length} renders/capturas catalogados.`);
  return catalog;
}

if (require.main === module) runExtractVisuals({ force: process.argv.includes('--force') });
module.exports = { runExtractVisuals };
