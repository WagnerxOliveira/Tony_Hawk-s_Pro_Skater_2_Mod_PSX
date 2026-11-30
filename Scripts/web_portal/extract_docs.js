'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT, DATA_DIR, DOCS_DIR, REPO_DOCS_DIR, ensureDir, writeJson } = require('./common');

/**
 * Ingests ALL 29 unique Markdown files across the workspace (4 root + 15 docs/ + 10 historical repo/Docs/)
 * without any destructive summarization, building TOCs, search snippets, stats, and forensic notes.
 */

const DOC_SPECS = [
  // Category: Documentação Principal (4)
  { slug: 'readme', rel: 'README.md', category: 'Principal', order: 1, title: 'README — Visão Geral & Guia do Mod v2.0', badge: 'Raiz' },
  { slug: 'historia-projeto', rel: 'HISTORIA_DO_PROJETO_THPS2_MOD.md', category: 'Principal', order: 2, title: 'História Completa do Projeto (29 Capítulos)', badge: 'Narrativa' },
  { slug: 'changelog', rel: 'CHANGELOG.md', category: 'Principal', order: 3, title: 'Changelog Completo (v1.0 → v2.0)', badge: 'Histórico' },
  { slug: 'agents', rel: 'AGENTS.md', category: 'Principal', order: 4, title: 'AGENTS.md — Regras Operacionais & Invariantes PS1', badge: 'Governança' },

  // Category: Enciclopédia Técnica MAPA 01..14 + Reverse Map (15)
  { slug: 'mapa-01', rel: 'docs/MAPA_01_MEMORIA_E_EXECUTAVEL.md', category: 'Enciclopédia MAPA 01–14', order: 10, title: 'MAPA 01 — Memória RAM (2 MB) e Executável SLUS_010.66', badge: 'MAPA 01' },
  { slug: 'mapa-02', rel: 'docs/MAPA_02_CRONOMETRO_FISICA_E_PONTUACAO.md', category: 'Enciclopédia MAPA 01–14', order: 11, title: 'MAPA 02 — Cronômetro, Física, Equilíbrio e Pontuação', badge: 'MAPA 02' },
  {
    slug: 'mapa-03', rel: 'docs/MAPA_03_FASES_E_OBJETOS_TRG.md', category: 'Enciclopédia MAPA 01–14', order: 12,
    title: 'MAPA 03 — Fases (g_LevelTable) e Objetos (.TRG v2.0)', badge: 'MAPA 03',
    forensicNote: 'Nota Forense v2.0: No Mod atual, o endereço original g_LevelTable @ 0x800B8444 foi reaproveitado a custo ZERO de Heap para alojar o 21º skatista (Slot 20: Crash B.), e a tabela viva de 22 fases foi relocada para g_ExtLevelTable @ 0x800E6000 (em VOICES.DAT). Consulte o Módulo 05 (Atlas de Fases) para a visão viva comparada Original Redump vs. Mod v2.0.'
  },
  {
    slug: 'mapa-04', rel: 'docs/MAPA_04_PERSONAGENS_E_STATS.md', category: 'Enciclopédia MAPA 01–14', order: 13,
    title: 'MAPA 04 — Personagens (g_SkaterTable), Stats e Decks', badge: 'MAPA 04',
    forensicNote: 'Nota Forense v2.0: Este mapa documenta os 20 slots nativos (0..19) em 0x800B6834. O 21º skatista adicional (Slot 20: Crash B. @ 0x800B82C4) foi integrado por mod_crash_engine.js e está completo no Módulo 04 (Catálogo dos 21 Personagens).'
  },
  { slug: 'mapa-05', rel: 'docs/MAPA_05_MANOBRAS_TRICKS_BIN.md', category: 'Enciclopédia MAPA 01–14', order: 14, title: 'MAPA 05 — Todas as Manobras (tricks.bin)', badge: 'MAPA 05' },
  { slug: 'mapa-06', rel: 'docs/MAPA_06_TEXTURAS_FONTES_E_WAD.md', category: 'Enciclopédia MAPA 01–14', order: 15, title: 'MAPA 06 — Texturas (.BMP), Fontes (.FNT), .PRE e CD.WAD', badge: 'MAPA 06' },
  { slug: 'mapa-07', rel: 'docs/MAPA_07_CHEATS_COMANDOS_E_STRINGS.md', category: 'Enciclopédia MAPA 01–14', order: 16, title: 'MAPA 07 — Cheats, Comandos PadRead e g_StringTable', badge: 'MAPA 07' },
  { slug: 'mapa-08', rel: 'docs/MAPA_08_AUDIO_XA_VAB_E_VIDEOS_STR.md', category: 'Enciclopédia MAPA 01–14', order: 17, title: 'MAPA 08 — Áudio (COMPILED.XA, .VAB), Vídeos (.STR) e VOICES.DAT', badge: 'MAPA 08' },
  { slug: 'mapa-09', rel: 'docs/MAPA_09_OVERLAYS_E_DEMO_BMX.md', category: 'Enciclopédia MAPA 01–14', order: 18, title: 'MAPA 09 — Overlays Relocáveis (.BIN/.REL) e Demo BMX', badge: 'MAPA 09' },
  { slug: 'mapa-10', rel: 'docs/MAPA_10_MODELOS_3D_PSX_SKINNING_E_TEXTURAS.md', category: 'Enciclopédia MAPA 01–14', order: 19, title: 'MAPA 10 — Modelos 3D .PSX, Skinning e Texturas BGR555', badge: 'MAPA 10' },
  { slug: 'mapa-11', rel: 'docs/MAPA_11_SKATISTAS_CUSTOMIZADOS_E_PIPELINE_ARTE.md', category: 'Enciclopédia MAPA 01–14', order: 20, title: 'MAPA 11 — Os 7 Skatistas Customizados e Pipeline de Arte 3D', badge: 'MAPA 11' },
  { slug: 'mapa-12', rel: 'docs/MAPA_12_ENGINE_MOD_MIPS_VOICES_E_BOOT_ALEATORIO.md', category: 'Enciclopédia MAPA 01–14', order: 21, title: 'MAPA 12 — Engine Residente MIPS (MODCODE), Vozes SPU e Boot Aleatório', badge: 'MAPA 12' },
  { slug: 'mapa-13', rel: 'docs/MAPA_13_AUDITORIA_FORENSE_BUILD_PATCH_E_EMULACAO.md', category: 'Enciclopédia MAPA 01–14', order: 22, title: 'MAPA 13 — Auditoria Forense 10/10, Build .xdelta e Emulação', badge: 'MAPA 13' },
  { slug: 'mapa-14', rel: 'docs/MAPA_14_THPS1_ARQUIVOS_E_ENGENHARIA_REVERSA.md', category: 'Enciclopédia MAPA 01–14', order: 23, title: 'MAPA 14 — Enciclopédia Forense Completa do THPS1 (SLUS-00860)', badge: 'MAPA 14', mirrorPaths: ['EXTRAIDOS_ARQUIVOS_THPS1/MAPA_COMPLETO_ARQUIVOS_THPS1.md'] },
  { slug: 'slus-reverse-map', rel: 'docs/SLUS_01066_REVERSE_MAP.md', category: 'Enciclopédia MAPA 01–14', order: 24, title: 'SLUS_01066_REVERSE_MAP — Mapa Consolidado do Executável', badge: 'Reverse Map' },

  // Category: Guias Históricos & Censo CD.HED/WAD (10 exclusivos em repo/Docs/)
  { slug: '00-cdmage', rel: 'repo/Docs/00_CDmage_extraindo_arquivos.md', category: 'Guias Históricos & Censo WAD', order: 30, title: '00 — Extração Visual de Disco com CDmage', badge: 'Guia 00' },
  { slug: '01-arquivos-extraidos', rel: 'repo/Docs/01_Sobre_arquivos_extraidos.md', category: 'Guias Históricos & Censo WAD', order: 31, title: '01 — Sobre os Arquivos Extraídos do Disco', badge: 'Guia 01' },
  { slug: '02-relacao-hed-wad', rel: 'repo/Docs/02_Entender_Relacao_CD.HED_x_CD.WAD.md', category: 'Guias Históricos & Censo WAD', order: 32, title: '02 — Entendendo a Relação CD.HED × CD.WAD', badge: 'Guia 02' },
  { slug: '02-tabela-cd-hed', rel: 'repo/Docs/02_Arquivos_mapeados_cd_hed.md', category: 'Guias Históricos & Censo WAD', order: 33, title: '02B — Tabela Completa Mapeada do CD.HED (1.531 Entradas)', badge: 'Censo HED' },
  { slug: '0000-wad-extraidos', rel: 'repo/Docs/0000_WAD_ARQUIVOS_EXTRAIDOS.md', category: 'Guias Históricos & Censo WAD', order: 34, title: '0000 — Histórico de Extração do CD.WAD', badge: 'WAD' },
  { slug: '0001-censo-magic', rel: 'repo/Docs/0001_Censo_magic_numbers_cd_wad.md', category: 'Guias Históricos & Censo WAD', order: 35, title: '0001 — Censo de Magic Numbers do CD.WAD', badge: 'Magic Numbers' },
  { slug: '0017-sk2anim-psh', rel: 'repo/Docs/0017_SK2ANIM_PSH.md', category: 'Guias Históricos & Censo WAD', order: 36, title: '0017 — Arquitetura Esqueletal .PSH (SK2ANIM)', badge: 'Esqueleto' },
  { slug: 'descricao-arquivos', rel: 'repo/Docs/Descricao_arquivos.md', category: 'Guias Históricos & Censo WAD', order: 37, title: 'Descrição de Arquivos & Requisitos Redump', badge: 'Redump' },
  { slug: 'ferramentas-utilizadas', rel: 'repo/Docs/Ferramentas_utilizadas.md', category: 'Guias Históricos & Censo WAD', order: 38, title: 'Ferramentas Utilizadas na Engenharia Reversa', badge: 'Toolkit' },
  { slug: 'sobre-hxd', rel: 'repo/Docs/Sobre_HxD.md', category: 'Guias Históricos & Censo WAD', order: 39, title: 'Guia Seguro de Inspeção Hexadecimal (HxD)', badge: 'HxD' },
];

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'sec';
}

function extractTocAndStats(md) {
  const lines = md.split(/\r?\n/);
  const toc = [];
  const usedIds = new Map();
  let inCode = false;
  let mermaidCount = 0;
  let codeBlockCount = 0;
  let tableRows = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      if (!inCode) {
        codeBlockCount++;
        if (/^```\s*mermaid/i.test(line.trim())) mermaidCount++;
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (/^\|.*\|/.test(line.trim())) tableRows++;
    const hm = line.match(/^(#{1,3})\s+(.+)$/);
    if (hm) {
      const level = hm[1].length;
      const cleanText = hm[2].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*_]/g, '').trim();
      let id = slugifyHeading(cleanText);
      const n = usedIds.get(id) || 0;
      usedIds.set(id, n + 1);
      if (n > 0) id = `${id}-${n}`;
      toc.push({ level, text: cleanText, id, line: i + 1 });
    }
  }

  // Plain-text excerpt for lightweight search index (first 1800 chars + all headings)
  const plain = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`|_\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    lines: lines.length,
    bytes: Buffer.byteLength(md, 'utf8'),
    toc,
    mermaidCount,
    codeBlockCount,
    tableRows,
    excerpt: plain.slice(0, 320),
    searchBlob: (toc.map(t => t.text).join(' ') + ' ' + plain.slice(0, 4500)).toLowerCase(),
  };
}

function runExtractDocs() {
  console.log('=== [Docs] Indexando todos os 29 arquivos .MD unicos ===');
  const outDocsDir = path.join(DATA_DIR, 'docs');
  ensureDir(outDocsDir);

  const manifest = [];
  const chapters = [];

  for (const spec of DOC_SPECS) {
    const fullPath = path.join(ROOT, spec.rel);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Documento .MD obrigatorio nao encontrado: ${spec.rel}`);
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const stats = extractTocAndStats(content);

    // Copy full unmodified markdown for lazy-load in the reader
    const outFile = path.join(outDocsDir, `${spec.slug}.md`);
    fs.writeFileSync(outFile, content, 'utf8');

    // Also parse 29 chapters from HISTORIA_DO_PROJETO_THPS2_MOD.md for Timeline module
    if (spec.slug === 'historia-projeto') {
      const chapMatches = [...content.matchAll(/^##\s+Capítulo\s+(\d+)\s+[—-]\s+(.+)$/gm)];
      for (let i = 0; i < chapMatches.length; i++) {
        const m = chapMatches[i];
        const num = parseInt(m[1], 10);
        const title = m[2].replace(/[*`]/g, '').trim();
        const startPos = m.index + m[0].length;
        const endPos = (i + 1 < chapMatches.length) ? chapMatches[i + 1].index : content.length;
        const body = content.slice(startPos, endPos);
        const firstPara = body
          .split(/\r?\n\r?\n/)
          .map(p => p.trim())
          .find(p => p && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('```') && !p.startsWith('>'));
        const summary = (firstPara || '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[*`]/g, '')
          .replace(/\s+/g, ' ')
          .slice(0, 260);
        const headingId = slugifyHeading(`Capítulo ${num} — ${title}`);
        chapters.push({ num, title, summary, headingId });
      }
    }

    manifest.push({
      slug: spec.slug,
      relPath: spec.rel.replace(/\\/g, '/'),
      fileName: path.basename(spec.rel),
      category: spec.category,
      order: spec.order,
      title: spec.title,
      badge: spec.badge,
      forensicNote: spec.forensicNote || null,
      mirrorPaths: spec.mirrorPaths || [],
      mdUrl: `data/docs/${spec.slug}.md`,
      lines: stats.lines,
      bytes: stats.bytes,
      toc: stats.toc.slice(0, 120),
      totalHeadings: stats.toc.length,
      mermaidCount: stats.mermaidCount,
      codeBlockCount: stats.codeBlockCount,
      tableRows: stats.tableRows,
      isLarge: stats.bytes > 80000,
      excerpt: stats.excerpt,
      searchBlob: stats.searchBlob,
    });
  }

  writeJson(path.join(DATA_DIR, 'docs_manifest.json'), {
    totalDocs: manifest.length,
    totalBytes: manifest.reduce((s, d) => s + d.bytes, 0),
    totalLines: manifest.reduce((s, d) => s + d.lines, 0),
    categories: ['Principal', 'Enciclopédia MAPA 01–14', 'Guias Históricos & Censo WAD'],
    docs: manifest,
    historyChapters: chapters,
  });

  console.log(`  [OK] ${manifest.length} docs .MD indexados (${(manifest.reduce((s, d) => s + d.bytes, 0) / 1024).toFixed(1)} KB total, ${chapters.length} capitulos da historia).`);
  return { count: manifest.length, chapters: chapters.length };
}

if (require.main === module) runExtractDocs();
module.exports = { runExtractDocs, DOC_SPECS };
