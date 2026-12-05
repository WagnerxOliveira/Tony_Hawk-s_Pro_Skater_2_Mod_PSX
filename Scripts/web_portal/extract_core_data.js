'use strict';

const fs = require('fs');
const path = require('path');
const {
  ROOT, DATA_DIR, BUILD_DIR, ORIG_DIR,
  hex, ramToOff, offToRam, nsHash, ensureDir, writeJson,
  readSlusStr, createRamReader, parseIsoFiles, parsePreArchive, loadWadCatalog,
} = require('./common');

const { THPS1_ADDR, THPS1_GAPS } = require('../thps1_engine_mod');
const { THPS3_ADDR } = require('../thps3_engine_addon');
const { SPECIAL_WORLDS_CATALOG } = require('../build_crash3_special_levels');

const STAT_NAMES = ['Air', 'Hangtime', 'Ollie', 'Speed', 'Spin', 'Landing', 'Switch', 'Rail', 'Lip', 'Manual'];

// Subtype human-readable catalog for THPS2/THPS1/THPS3 .TRG Type 5 (Powerups / Collectibles)
// Exact Neversoft PS1 engine Type 5 subtype IDs (verified in SLUS_010.66 & SLUS_014.19):
//   4=S, 5=K, 6=A, 10=T, 15=E, 16=Secret Tape, 24=Hidden Deck/$250, 25=$50, 26=Stat Point/$100, 32=THPS1 Coin->$100, 33=Custom G5
const POWERUP_SUBTYPES = {
  0: 'Coletável Base / Auxiliar (Subtipo 0)',
  1: 'Objeto de Objetivo (Subtipo 1)',
  2: 'Objeto de Objetivo (Subtipo 2)',
  3: 'Objeto de Objetivo (Subtipo 3)',
  4: 'Letra S (S-K-A-T-E / T-A-X-A-S / C-R-A-S-H)',
  5: 'Letra K (S-K-A-T-E / T-A-X-A-S / C-R-A-S-H)',
  6: 'Letra A (S-K-A-T-E / T-A-X-A-S / C-R-A-S-H)',
  7: 'Item Especial (Subtipo 7)',
  8: 'Item Especial (Subtipo 8)',
  9: 'Item Especial (Subtipo 9)',
  10: 'Letra T (S-K-A-T-E / T-A-X-A-S / C-R-A-S-H)',
  11: 'Item de Objetivo (Subtipo 11)',
  12: 'Item de Objetivo (Subtipo 12)',
  13: 'Item de Objetivo Especial (Tipo 13)',
  14: 'Item de Objetivo Especial (Tipo 14)',
  15: 'Letra E (S-K-A-T-E / T-A-X-A-S / C-R-A-S-H)',
  16: 'Fita Secreta (THPS3 Secret Tape / Garrafa 51 / Cristal Secreto / Gema)',
  17: 'Objeto de Objetivo (Subtipo 17)',
  18: 'Objeto de Objetivo (Subtipo 18)',
  19: 'Objeto de Objetivo (Subtipo 19)',
  20: 'Objeto de Objetivo (Subtipo 20)',
  24: 'Hidden Deck (THPS3) / Nota $250 (THPS2)',
  25: 'Nota $50 (THPS2 / Manga Wumpa Crash B.)',
  26: 'Stat Point (THPS3) / Nota $100 (THPS2)',
  32: 'Nota $100 THPS1 (Convertida de Moeda)',
  33: 'Objeto 3D Customizado (G5 Mod — Mandioca/Triplex/Mala/Cofre/Pedalinho/Picanha/Crash)',
};

const SKATER_META = [
  { idx: 0, origName: 'Tony Hawk', status: 'original', faceWadIdx: 373, optionsPreOff: '+0x286DC', magIdx: 22, video: 'X\\HAWK.STR', origHistory: 'Lenda do skate vertical e primeiro a acertar o lendário 900 nos X Games de 1999. Estrela principal e consultor técnico da franquia desde THPS1.', modNotes: 'Mantido 100% original Redump (incl. 80s Tony / secret4 como modelo secreto). Seu pescoço anatômico fino de hawk2.psx serviu de base para o transplante cirúrgico no Bolsonaro (Slot 3).' },
  { idx: 1, origName: 'Bob Burnquist', status: 'custom', faceWadIdx: 369, optionsPreOff: '+0x246BC', magIdx: 21, video: 'X\\BURNQUIS.STR', origHistory: 'Ícone brasileiro do vert e switch stance, nascido no Rio de Janeiro e radicado na Califórnia, mundialmente famoso pela Mega Rampa.', modNotes: 'Transformado em Silvio Santos (mod_skater_silvio.js): Style A com terno azul-marinho 2 botões, gravata, lenço e microfone de peito 3D geométrico real (+23 vértices / +18 faces POLY_FT3/FT4 em Chest Mesh[8] Hi & Lo-LOD); Style B com camisa havaiana azul-royal florida e bermuda xadrez sem joelheiras; escultura facial removendo chapéu pescador/capacete; retrato s2face1.bmp + 13 vozes SPU-ADPCM em VOICES.DAT.' },
  { idx: 2, origName: 'Steve Caballero', status: 'custom', faceWadIdx: 370, optionsPreOff: '+0x256C4', magIdx: 5, video: 'X\\CABALLER.STR', origHistory: 'Membro da lendária Bones Brigade, inventor do Caballerial (360 fakie ollie) e referência histórica do skate desde 1980.', modNotes: 'Transformado em Lulao (mod_skater_lulao.js + mod_skater_bios.js + mod_lulao_world_assets.js + mod_lulao_collectibles_v2.js): Style A terno + faixa presidencial, Style B uniforme listrado presidiário, barriguinha 3D anatômica, bio PT-BR nativa com acentos em s2bio.fnt, 14 vozes menu + 14 vozes gameplay zero-stall (LULAO_GPBANK @ 6.890,625 Hz), 93 strings satíricas dinâmicas, coletável exclusivo T-A-X-A-S (letra X em items.psx), notas de dinheiro com rosto do Lulao via Hook_PsxUpload, Garrafa 3D de Cachaça 51 + Aura Aditiva no lugar das Fitas Secretas e objetos 3D temáticos nas fases!' },
  { idx: 3, origName: 'Kareem Campbell', status: 'custom', faceWadIdx: 371, optionsPreOff: '+0x266CC', magIdx: 39, video: 'X\\CAMPBELL.STR', origHistory: 'Pioneiro do street técnico em Los Angeles, fundador da City Stars e referência no estilo fluido de flip tricks.', modNotes: 'Transformado em Bolsonaro (mod_skater_bolsonaro.js + mod_skater_bios.js): Style A terno azul-marinho + faixa presidencial, Style B uniforme listrado "171", rosto bolsonaro_rosto.png + cabelo curto 360°, transplante do pescoço anatômico fino de hawk2.psx em Chest Mesh[8] removendo o colar largo de dreadlocks, bio PT-BR nativa, 14 vozes menu + 14 vozes gameplay zero-stall (BOLSO_GPBANK) e participação especial pilotando o carrinho de golfe em School II (c_kart.psx)!' },
  { idx: 4, origName: 'Rune Glifberg', status: 'custom', faceWadIdx: 372, optionsPreOff: '+0x276D4', magIdx: 26, video: 'X\\GLIFBERG.STR', origHistory: 'Skatista dinamarquês ("The Danish Destroyer"), especialista em vert e bowls com altíssima amplitude aérea.', modNotes: 'Transformado em Wagner Oliver (mod_skater_wagner.js): Style A moletom bordô "CIÊNCIA DA COMPUTAÇÃO" (com espelhamento UV para leitura esquerda→direita na GTE PS1) + calça jeans clara comprida; Style B uniforme tático policial azul-marinho com patch "POLICJA" + calça cargo e coturnos; remoção completa (colapso a área zero) da viseira 3D original do Rune Glifberg + retrato s2face4.bmp.' },
  { idx: 5, origName: 'Eric Koston', status: 'original', faceWadIdx: 374, optionsPreOff: '+0x296E4', magIdx: 11, video: 'X\\KOSTON.STR', origHistory: 'Mestre do street skate técnico e switch stance, criador do K-Grind e múltiplas vezes eleito Skater of the Year.', modNotes: 'Mantido 100% original Redump.' },
  { idx: 6, origName: 'Bucky Lasek', status: 'original', faceWadIdx: 375, optionsPreOff: '+0x2A6EC', magIdx: 0, video: 'X\\LASEK.STR', origHistory: 'Campeão dos X Games no vert, famoso pela combinação de altura extrema, fluidez e manobras técnicas no coping.', modNotes: 'Mantido 100% original Redump e protegido pelo Estágio 4 de audit_game.js (s2face7.bmp garantido intacto).' },
  { idx: 7, origName: 'Rodney Mullen', status: 'custom', faceWadIdx: 377, optionsPreOff: '+0x2C6FC', magIdx: 0, video: 'X\\MULLEN.STR', origHistory: 'O "Padrinho do Skate Moderno", inventor do flatground Ollie, Kickflip, Heelflip, Impossible, Darkslide e Casper.', modNotes: 'Transformado em Francis Paulo (mod_skater_francis.js): Style A raglan branca "UBER" + "99" e jeans índigo em 4-bit 16 cores nibble-packed; Style B kimono Shinigami (Bleach) + hakama plissada 4-bit 16 cores; foto francis.png nivelada +19° CCW + recuperação de sombra; cabelo volumoso 3D esculpido e retrato s2face9.bmp (respeitando a inversão Muska/Mullen!).' },
  { idx: 8, origName: 'Chad Muska', status: 'renamed', faceWadIdx: 376, optionsPreOff: '+0x2B6F4', magIdx: 14, video: 'X\\MUSKA.STR', origHistory: 'Um dos nomes mais populares do street dos anos 90/2000, associado à Shorty\'s e ao famoso boombox nos ombros.', modNotes: 'Renomeado para Borsato em SLUS_010.66, preservando modelos muska2/muska2b e retrato s2face8.bmp.' },
  { idx: 9, origName: 'Andrew Reynolds', status: 'custom', faceWadIdx: 378, optionsPreOff: '+0x2D708', magIdx: 18, video: 'X\\REYNOLDS.STR', origHistory: '"The Boss", fundador da Baker Skateboards, célebre pelo frontside flip perfeito e gaps gigantes de escadaria.', modNotes: 'Transformado em Valter Pacheco (mod_skater_valter.js): restauração automática (inpainting mediano de 2 passagens) removendo riscos da foto 3×4 valter.jpg; Style A camisa social chambray manga longa 64×64 + calça social; Style B camiseta verde "SAN MICHEL" + jeans com crachá; cabelo grisalho orgânico e bigode 3D + retrato s2face10.bmp.' },
  { idx: 10, origName: 'Geoff Rowley', status: 'custom', faceWadIdx: 379, optionsPreOff: '+0x2E714', magIdx: 7, video: 'X\\ROWLEY.STR', origHistory: 'Skatista britânico da Flip Skateboards, Skater of the Year 2000 pela Thrasher, conhecido pelo street agressivo e gaps pesados.', modNotes: 'Transformado em Natan Oliver (mod_skater_natan.js): Style A camiseta azul royal "LACTA" com cordão vermelho, crachá e relógio dourado + jeans escuro; Style B terno preto 2 botões com gravata vinho e punhos brancos + sapato social; corte curto atlético 3D + retrato s2face11.bmp.' },
  { idx: 11, origName: 'Elissa Steamer', status: 'original', faceWadIdx: 380, optionsPreOff: '+0x2F720', magIdx: 3, video: 'X\\STEAMER.STR', origHistory: 'Pioneira histórica do skate feminino profissional (Toy Machine), primeira mulher jogável em um grande título de skate.', modNotes: 'Mantida 100% original Redump.' },
  { idx: 12, origName: 'Jamie Thomas', status: 'renamed', faceWadIdx: 381, optionsPreOff: '+0x3072C', magIdx: 7, video: 'X\\THOMAS.STR', origHistory: '"The Chief", fundador da Zero Skateboards, famoso pelo Leap of Faith e pelo estilo punk de grandes corrimãos.', modNotes: 'Renomeado para Joao Paulo em SLUS_010.66, preservando modelos thomas2/thomas2b e retrato s2face13.bmp.' },
  { idx: 13, origName: 'Custom Skater 1', status: 'cas', faceWadIdx: 65, optionsPreOff: '+0x236B4', magIdx: 0, video: 'X\\BAILS01.STR', origHistory: 'Slot 1 do revolucionário modo Create-A-Skater introduzido no THPS2 (2000).', modNotes: 'Intacto para criação livre de skatistas pelo jogador.' },
  { idx: 14, origName: 'Custom Skater 2', status: 'cas', faceWadIdx: 65, optionsPreOff: '+0x236B4', magIdx: 0, video: 'X\\BAILS01.STR', origHistory: 'Slot 2 do modo Create-A-Skater do THPS2.', modNotes: 'Intacto para criação livre de skatistas pelo jogador.' },
  { idx: 15, origName: 'Custom Skater 3', status: 'cas', faceWadIdx: 65, optionsPreOff: '+0x236B4', magIdx: 0, video: 'X\\BAILS01.STR', origHistory: 'Slot 3 do modo Create-A-Skater do THPS2.', modNotes: 'Intacto para criação livre de skatistas pelo jogador.' },
  { idx: 16, origName: 'Custom Skater 4', status: 'cas', faceWadIdx: 65, optionsPreOff: '+0x236B4', magIdx: 0, video: 'X\\BAILS01.STR', origHistory: 'Slot 4 do modo Create-A-Skater do THPS2.', modNotes: 'Intacto para criação livre de skatistas pelo jogador.' },
  { idx: 17, origName: 'Officer Dick', status: 'secret', faceWadIdx: 383, optionsPreOff: '+0x3273C', magIdx: 0, video: 'X\\OD.STR', origHistory: 'Personagem secreto clássico desde THPS1, policial cômico que patrulha as pistas.', modNotes: 'Renomeado para Gordao em SLUS_010.66, preservando secret1/secret1b e vídeo X\\OD.STR.' },
  { idx: 18, origName: 'Private Carrera', status: 'secret', faceWadIdx: 386, optionsPreOff: '+0x3474C', magIdx: 0, video: 'X\\PC.STR', origHistory: 'Personagem secreta do THPS2 (desbloqueada com 100% em todos os gaps ou cheat), inspirada em estrela do cinema adulto dos anos 90.', modNotes: 'Mantida original Redump (secret2/secret2b).' },
  { idx: 19, origName: 'Spider-Man', status: 'secret', faceWadIdx: 384, optionsPreOff: '+0x33744', magIdx: 0, video: 'X\\SM.STR', origHistory: 'Super-herói convidado especial da Marvel/Activision (com 4 roupas secretas: Clássico, Simbionte, Peter Parker e Aranha 2099!), crossover icônico do ano 2000.', modNotes: 'Mantido 100% original Redump (secret3/3b/3c/3d).' },
  { idx: 20, origName: '(Novo Slot 20 — Adicionado no Mod!)', status: 'new_slot', faceWadIdx: null, optionsPreOff: 'CD.WAD[573/THPS1.WAD]', magIdx: 21, video: 'X\\BURNQUIS.STR', origHistory: 'Mascote lendário do PlayStation 1 criado pela Naughty Dog em 1996. Extraído forensicamente de Crash Bandicoot 3: Warped (SCUS-94244) com geometria oficial Cr10V[0] intacta.', modNotes: '21º Skatista ADICIONADO SEM EXCLUIR NINGUÉM (custo ZERO de Heap, alojado nos 4.476 B liberados pela antiga g_LevelTable @ 0x800B82C4..0x800B943F): Crash B. v3 (305v/574t em escala 1:1:1, shading nativo PS1 521 POLY_G3 + 53 POLY_GT3 via RGBs lossless, textura 128×64 Cr10T lossless, motor residente GTE CRASH_FK @ 0x800EB500), Style A Clássico & Style B Motoqueiro Warped, bio PT-BR nativa, 8 shapes exclusivos Crash 3 (s2dCR01c..08c + s2gCR01c..08c), moveset Bob Burnquist + Casper to 360 Flip (Rodney Mullen), coletáveis 3D exclusivos (Manga Wumpa / Cristal / Diamante / C-R-A-S-H / TNT / NITRO / Aku Aku & Uka Uka 256c), 12 vozes PlaySel e 12 SFX GOOL em CRASH_SFXBANK!' },
];

// Parse a full _TRG v2.0 buffer into structured nodes + rail edge segments for top-down 2D map rendering
function parseTrgFull(buf, baseWadOff = 0) {
  if (!buf || buf.length < 16 || buf.subarray(0, 4).toString('ascii') !== '_TRG') return null;
  const verMajor = buf.readUInt16LE(4);
  const verMinor = buf.readUInt16LE(6);
  const numNodes = buf.readUInt32LE(8);

  const counts = {};
  const restarts = [];
  const powerups = [];
  const baddies = [];
  const rails = [];
  const railMap = new Map();
  const triggers = [];
  const cameras = [];
  const autoexecMeshes = new Set();

  for (let n = 0; n < numNodes; n++) {
    const noff = buf.readUInt32LE(12 + n * 4);
    const nextOff = (n + 1 < numNodes) ? buf.readUInt32LE(12 + (n + 1) * 4) : buf.length;
    if (noff + 2 > buf.length) continue;
    const nt = buf.readUInt16LE(noff);
    counts[nt] = (counts[nt] || 0) + 1;

    if (nt === 4 || nt === 15) {
      const chunk = buf.subarray(noff, nextOff).toString('latin1');
      const ms = chunk.match(/Sk[A-Za-z0-9_]{2,14}|C_[A-Za-z0-9_]{2,14}/gi);
      if (ms) ms.forEach(x => autoexecMeshes.add(x));
    } else if (nt === 8 && noff + 20 <= buf.length) {
      const lc = buf.readUInt16LE(noff + 2);
      const links = [];
      for (let k = 0; k < lc && noff + 4 + (k + 1) * 2 <= nextOff; k++) links.push(buf.readUInt16LE(noff + 4 + k * 2));
      const posOff = noff + 4 + lc * 2;
      if (posOff + 18 <= nextOff) {
        const x = buf.readInt32LE(posOff);
        const y = buf.readInt32LE(posOff + 4);
        const z = buf.readInt32LE(posOff + 8);
        if (Math.abs(x) < 500000 && Math.abs(y) < 500000 && Math.abs(z) < 500000) {
          const nameStart = posOff + 18;
          const nul = buf.indexOf(0, nameStart);
          const nm = (nul > nameStart && nul < nextOff) ? buf.subarray(nameStart, nul).toString('latin1').replace(/[^\x20-\x7E]/g, '') : `Spawn #${n}`;
          restarts.push({ node: n, name: nm || `Spawn #${n}`, x, y, z, trgOff: hex(posOff, 4), wadOff: hex(baseWadOff + posOff), links });
        }
      }
    } else if (nt === 5 && noff + 18 <= nextOff) {
      const sub = buf.readUInt16LE(noff + 2);
      const lc = buf.readUInt16LE(noff + 4);
      const posOff = noff + 6 + lc * 2;
      if (posOff + 12 <= nextOff) {
        const x = buf.readInt32LE(posOff);
        const y = buf.readInt32LE(posOff + 4);
        const z = buf.readInt32LE(posOff + 8);
        if (Math.abs(x) < 500000 && Math.abs(y) < 500000 && Math.abs(z) < 500000) {
          powerups.push({
            node: n, subtype: sub, label: POWERUP_SUBTYPES[sub] || `Coletável Subtipo ${sub}`,
            x, y, z, trgOff: hex(posOff, 4), wadOff: hex(baseWadOff + posOff),
          });
        }
      }
    } else if (nt === 1 && noff + 24 <= nextOff) {
      const sub = buf.readUInt16LE(noff + 2);
      const lc = buf.readUInt16LE(noff + 4);
      // Try exact THPS2 Baddy layout: +2 subtype, +4 linkCount, +6 links[], then 6B flags/angles or direct XYZ
      let posOff = noff + 6 + lc * 2;
      if (posOff + 12 > nextOff) posOff = noff + 12;
      if (posOff + 12 <= nextOff) {
        let x = buf.readInt32LE(posOff), y = buf.readInt32LE(posOff + 4), z = buf.readInt32LE(posOff + 8);
        if (Math.abs(x) > 500000 || Math.abs(y) > 500000 || Math.abs(z) > 500000) {
          // Fallback offset +12
          posOff = noff + 12;
          if (posOff + 12 <= nextOff) {
            x = buf.readInt32LE(posOff); y = buf.readInt32LE(posOff + 4); z = buf.readInt32LE(posOff + 8);
          }
        }
        if (Math.abs(x) < 500000 && Math.abs(y) < 500000 && Math.abs(z) < 500000) {
          baddies.push({ node: n, subtype: sub, x, y, z, trgOff: hex(posOff, 4), wadOff: hex(baseWadOff + posOff) });
        }
      }
    } else if (nt === 10 && noff + 18 <= nextOff) {
      // RailPoint: uint16 type=10, uint16 linkCount, uint16 links[], uint16 terrain/flags? Let's test +4+lc*2 vs +6+lc*2
      const lc = buf.readUInt16LE(noff + 2);
      const links = [];
      for (let k = 0; k < lc && noff + 4 + (k + 1) * 2 <= nextOff; k++) links.push(buf.readUInt16LE(noff + 4 + k * 2));
      // In THPS2 _TRG v2.0, RailPoint has 2 bytes extra (flags/terrain) or direct XYZ after links; check sanity
      let posOff = noff + 4 + lc * 2;
      let x = posOff + 12 <= nextOff ? buf.readInt32LE(posOff) : 9999999;
      let y = posOff + 12 <= nextOff ? buf.readInt32LE(posOff + 4) : 9999999;
      let z = posOff + 12 <= nextOff ? buf.readInt32LE(posOff + 8) : 9999999;
      if (Math.abs(x) > 250000 || Math.abs(y) > 250000 || Math.abs(z) > 250000) {
        posOff = noff + 6 + lc * 2;
        if (posOff + 12 <= nextOff) {
          x = buf.readInt32LE(posOff); y = buf.readInt32LE(posOff + 4); z = buf.readInt32LE(posOff + 8);
        }
      }
      if (Math.abs(x) < 250000 && Math.abs(y) < 250000 && Math.abs(z) < 250000) {
        const rp = { node: n, x, y, z, links, trgOff: hex(posOff, 4) };
        rails.push(rp);
        railMap.set(n, rp);
      }
    } else if (nt === 6 && noff + 16 <= nextOff) {
      triggers.push({ node: n, trgOff: hex(noff, 4), size: nextOff - noff });
    } else if (nt === 13 && noff + 16 <= nextOff) {
      const lc = buf.readUInt16LE(noff + 2);
      const posOff = noff + 4 + lc * 2;
      if (posOff + 12 <= nextOff) {
        const x = buf.readInt32LE(posOff), y = buf.readInt32LE(posOff + 4), z = buf.readInt32LE(posOff + 8);
        if (Math.abs(x) < 250000 && Math.abs(y) < 250000 && Math.abs(z) < 250000) {
          cameras.push({ node: n, x, y, z, trgOff: hex(posOff, 4) });
        }
      }
    }
  }

  // Build rail line segments from links
  const railSegments = [];
  const seenSeg = new Set();
  for (const rp of rails) {
    for (const dstId of rp.links) {
      const dst = railMap.get(dstId);
      if (!dst) continue;
      const key = rp.node < dst.node ? `${rp.node}-${dst.node}` : `${dst.node}-${rp.node}`;
      if (seenSeg.has(key)) continue;
      seenSeg.add(key);
      railSegments.push([rp.x, rp.z, dst.x, dst.z, rp.node, dst.node]);
    }
  }

  // Compute robust bounding box (ignoring outliers via all valid points)
  const pts = [...restarts, ...powerups, ...rails, ...baddies];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  if (!isFinite(minX)) { minX = -5000; maxX = 5000; minZ = -5000; maxZ = 5000; minY = -1000; maxY = 1000; }

  return {
    version: `${verMajor}.${verMinor}`,
    sizeBytes: buf.length,
    numNodes,
    counts,
    autoexecMeshes: [...autoexecMeshes],
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
    restarts,
    powerups,
    baddies,
    railsCount: rails.length,
    railSegments,
    triggersCount: counts[6] || 0,
    camerasCount: cameras.length,
  };
}

function parseVanillaGaps(slusOrig) {
  // Vanilla gap list table starts around 0x800BC52C (entries of 12 bytes: uint16 id/type, uint16 score, uint32 namePtr, uint32 flags)
  // Let's scan cleanly for valid gap records in 0x800BC52C..0x800BF2DF
  const gaps = [];
  for (let addr = 0x800BC52C; addr + 12 <= 0x800BF2DC; addr += 12) {
    const off = ramToOff(addr);
    const id = slusOrig.readUInt16LE(off);
    const score = slusOrig.readUInt16LE(off + 2);
    const namePtr = slusOrig.readUInt32LE(off + 4);
    const flags = slusOrig.readUInt32LE(off + 8);
    if (id === 0 && score === 0 && namePtr === 0) break;
    const name = readSlusStr(slusOrig, namePtr, 80);
    if (name && name.length >= 2 && score > 0 && score <= 25000) {
      // High nibble / hundred bucket often maps to level (0..99 Hangar, 100..199 School II, etc.)
      gaps.push({ ram: hex(addr), slusOff: hex(off, 6), id, levelBucket: Math.floor(id / 1000), score, name, flags: hex(flags) });
    }
  }
  return gaps;
}

function parseLulaoStrData(voicesBuf, slusOrig) {
  // LULAO_STRDATA lives in VOICES.DAT Sectors 5..6 -> RAM 0x800E5000..0x800E5FFF (or check where pairs live)
  // Pair format: { uint32 targetPtrRam, uint32 lulaoStrRam }
  const pairs = [];
  // Scan sectors 4..6 for valid pointer pairs targeting SLUS RAM (0x800B..0x800D) and pointing to 0x800E..
  for (const baseSec of [5, 4]) {
    const baseOff = baseSec * 2048;
    const count = voicesBuf.readUInt32LE(baseOff);
    if (count >= 50 && count <= 150) {
      const ram = createRamReader(slusOrig, voicesBuf);
      for (let i = 0; i < count; i++) {
        const o = baseOff + 4 + i * 8;
        const targetRam = voicesBuf.readUInt32LE(o);
        const lulaoRam = voicesBuf.readUInt32LE(o + 4);
        const lulaoStr = ram.readStr(lulaoRam, 120);
        const origTargetVal = ram.readU32(targetRam);
        const origStr = ram.readStr(origTargetVal, 120);
        if (lulaoStr) {
          pairs.push({ idx: i, targetRam: hex(targetRam), lulaoRam: hex(lulaoRam), origText: origStr || '', lulaoText: lulaoStr });
        }
      }
      if (pairs.length >= 50) break;
    }
  }
  return pairs;
}

function parseCrashCareerStrings(slusMod) {
  // Scan freed g_LevelTable region 0x800B8A00..0x800B92BF for Crash B. C-R-A-S-H strings
  const out = [];
  const startOff = ramToOff(0x800B8A00);
  const endOff = ramToOff(0x800B92C0);
  let pos = startOff;
  while (pos < endOff) {
    if (slusMod[pos] >= 0x20 && slusMod[pos] <= 0x7E) {
      const end = slusMod.indexOf(0, pos);
      if (end > pos && end <= endOff) {
        const s = slusMod.subarray(pos, end).toString('latin1');
        if (s.length >= 5 && /^[\x20-\x7E\x80-\xFF]+$/.test(s) && /Wumpa|Cristal|Diamante|C-R-A-S-H|Aku|Uka|TNT|NITRO|Reliquia|Relíquia|Crash|Gema|Cortex|Ilha/i.test(s)) {
          out.push({ ram: hex(offToRam(pos)), slusOff: hex(pos, 6), text: s });
        }
        pos = end + 1;
        continue;
      }
    }
    pos++;
  }
  return out;
}

function runExtractCoreData() {
  console.log('=== [Core Data] Extraindo tabelas binarias (Original Redump vs. Mod v2.0) ===');
  const slusMod = fs.readFileSync(path.join(ROOT, 'SLUS_010.66'));
  const slusOrig = fs.readFileSync(path.join(ORIG_DIR, 'SLUS_010.66'));
  const voicesBuf = fs.readFileSync(path.join(ROOT, 'VOICES.DAT'));
  const wadBuf = fs.readFileSync(path.join(ROOT, 'CD.WAD'));
  const thps1WadBuf = fs.readFileSync(path.join(ROOT, 'THPS1.WAD'));
  const thps3WadBuf = fs.existsSync(path.join(ROOT, 'THPS3.WAD')) ? fs.readFileSync(path.join(ROOT, 'THPS3.WAD')) : null;

  const ramMod = createRamReader(slusMod, voicesBuf);
  const ramOrig = createRamReader(slusOrig, null);

  const isoInfo = parseIsoFiles(path.join(BUILD_DIR, 'THPS2_MOD.bin'));
  const isoMap = new Map(isoInfo.files.map(f => [f.path.toUpperCase(), f]));
  const wadLba = isoMap.get('CD.WAD')?.lba || 455;
  const thps1WadLba = isoMap.get('THPS1.WAD')?.lba || 319240;
  const thps3WadLba = isoMap.get('THPS3.WAD')?.lba || 354930;

  const wadEntries = loadWadCatalog();
  const wadByName = new Map(wadEntries.map(e => [e.name.toLowerCase(), e]));
  const wadByIdx = new Map(wadEntries.map(e => [e.idx, e]));

  const thps1Manifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'thps1_manifest.json'), 'utf8'));
  const thps3Manifest = fs.existsSync(path.join(BUILD_DIR, 'thps3_manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'thps3_manifest.json'), 'utf8'))
    : null;
  const thps3MusManifest = fs.existsSync(path.join(BUILD_DIR, 'thps3_music_manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'thps3_music_manifest.json'), 'utf8'))
    : null;
  const voicesManifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'voices_manifest.json'), 'utf8'));
  const crashMusManifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'crash3_music_manifest.json'), 'utf8'));
  const patchManifest = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'patch_manifest.json'), 'utf8'));
  const thps1FullCat = fs.existsSync(path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', 'thps1_catalogo_completo.json'))
    ? JSON.parse(fs.readFileSync(path.join(ROOT, 'EXTRAIDOS_ARQUIVOS_THPS1', 'thps1_catalogo_completo.json'), 'utf8'))
    : null;

  // =========================================================================
  // 1. ALL 21 CHARACTERS (Slots 0..20)
  // =========================================================================
  console.log('  [1/5] Extraindo catalogo completo dos 21 skatistas (Slots 0..20)...');
  const characters = [];
  for (let i = 0; i < 21; i++) {
    const meta = SKATER_META[i];
    const addr = 0x800B6834 + i * 0x154;
    const off = ramToOff(addr);
    const modA = ramMod.readStr(ramMod.readU32(addr + 0x000)) || '?';
    const modALo = ramMod.readStr(ramMod.readU32(addr + 0x004)) || '-';
    const modB = ramMod.readStr(ramMod.readU32(addr + 0x008)) || '-';
    const modBLo = ramMod.readStr(ramMod.readU32(addr + 0x00C)) || '-';
    const modSec = ramMod.readStr(ramMod.readU32(addr + 0x010)) || null;
    const fullName = (ramMod.readStr(ramMod.readU32(addr + 0x020)) || '?').trim();
    const shortName = (ramMod.readStr(ramMod.readU32(addr + 0x024)) || '').trim();
    const origFullName = i < 20 ? (ramOrig.readStr(ramOrig.readU32(addr + 0x020)) || meta.origName).trim() : meta.origName;
    const faceBmp = ramMod.readStr(ramMod.readU32(addr + 0x134)) || 's2face0.bmp';
    const bioPtr = ramMod.readU32(addr + 0x138);
    const specialsPtr = ramMod.readU32(addr + 0x150);
    const stats = Array.from(slusMod.subarray(off + 0x128, off + 0x132));
    const stance = slusMod[off + 0x132] === 1 ? 'Goofy' : 'Regular';

    // Read bio lines
    const bioLines = [];
    if (bioPtr >= 0x80010000 && bioPtr < 0x800EE000) {
      for (let k = 0; k < 24; k++) {
        const lp = ramMod.readU32(bioPtr + k * 4);
        if (!lp) break;
        const ls = ramMod.readStr(lp, 120);
        if (!ls) break;
        bioLines.push(ls);
      }
    }

    // Read 8 decks
    const decks = [];
    for (let d = 0; d < 8; d++) {
      const dAddr = addr + 0x28 + d * 0x20;
      const bmpName = ramMod.readStr(ramMod.readU32(dAddr));
      const deckName = ramMod.readStr(ramMod.readU32(dAddr + 4));
      if (bmpName || deckName) {
        const cleanBmp = (bmpName || '').toLowerCase();
        const graphicBmp = cleanBmp.replace(/^s2d/i, 's2g');
        decks.push({
          slot: d + 1,
          bmpName: bmpName || '-',
          graphicBmpName: graphicBmp,
          name: deckName || `Deck ${d + 1}`,
          bonus: [ramMod.readU32(dAddr + 12), ramMod.readU32(dAddr + 16), ramMod.readU32(dAddr + 20)],
          ramAddr: hex(dAddr),
        });
      }
    }

    // Linked PlaySel voices
    const voices = voicesManifest.entries.filter(v => v.skaterIdx === i).map((v, vi) => ({
      clipIdx: v.clipIdx,
      file: v.file,
      durationSec: v.durationSec,
      sectorOffset: v.sectorOffset,
      globalIdx: voicesManifest.entries.indexOf(v),
    }));

    // Model WAD entries
    const modelFiles = [modA, modALo, modB, modBLo, modSec].filter(m => m && m !== '-' && m !== 'error').map(m => {
      const fn = `${m.toLowerCase()}.psx`;
      const we = wadByName.get(fn);
      const t1e = thps1Manifest.entries?.find(e => e.name.toLowerCase() === fn);
      const inPlaceCrash = thps1Manifest.cdWadInPlace?.crashFiles?.find(e => e.name.toLowerCase() === fn);
      return {
        file: fn,
        container: we ? `CD.WAD[${we.idx}]` : (inPlaceCrash ? `CD.WAD[${inPlaceCrash.cdHedIdx}]` : (t1e ? 'THPS1.WAD' : 'CD.WAD')),
        offsetHex: we ? we.offsetHex : (inPlaceCrash ? hex(inPlaceCrash.cdWadOff) : (t1e ? hex(t1e.relOffset) : '—')),
        sizeBytes: we ? we.size : (inPlaceCrash ? inPlaceCrash.size : (t1e ? t1e.size : 0)),
      };
    });

    characters.push({
      slot: i,
      name: fullName,
      shortName,
      origName: origFullName,
      status: meta.status,
      stance,
      stats: STAT_NAMES.map((label, si) => ({ label, value: stats[si] || 0 })),
      statsArray: stats,
      statsTotal: stats.reduce((a, b) => a + b, 0),
      models: { styleA: modA, styleALow: modALo, styleB: modB, styleBLow: modBLo, secret: modSec, files: modelFiles },
      faceBmp,
      faceMapping: {
        wadIdx: meta.faceWadIdx,
        optionsPreOff: meta.optionsPreOff,
        magIdx: meta.magIdx,
        mismatchWarning: faceBmp.toLowerCase() !== `s2face${i}.bmp`,
      },
      bioLines,
      origHistory: meta.origHistory,
      modNotes: meta.modNotes,
      decks,
      endingVideo: meta.video,
      voicesCount: voices.length,
      voices,
      offsets: {
        skaterStructRam: hex(addr),
        skaterStructSlus: hex(off, 6),
        statsSlus: hex(off + 0x128, 6),
        bioPtrRam: hex(bioPtr),
        specialsPtrRam: hex(specialsPtr),
      },
    });
  }
  writeJson(path.join(DATA_DIR, 'characters.json'), { total: characters.length, characters });

  // =========================================================================
  // 2. ALL 39 LEVELS + .TRG MAPS + GAPS + COLLECTIBLES + 50 PARKS
  // =========================================================================
  console.log('  [2/5] Extraindo todas as 39 fases (THPS2 + THPS1 + Especiais Crash 3 + THPS3), mapas .TRG, objetivos, coletaveis e gaps...');
  const trgDir = path.join(DATA_DIR, 'trg_maps');
  ensureDir(trgDir);

  const vanillaGaps = parseVanillaGaps(slusOrig);
  const lulaoStrs = parseLulaoStrData(voicesBuf, slusOrig);
  const crashStrs = parseCrashCareerStrings(slusMod);

  const BASE_PREVIEW_STR = {
    skhan: 'HANGAR.STR', sksl2: 'SCHOOL.STR', skmar: 'MAR.STR', skven: 'VENICE.STR',
    skph: 'PHILLY.STR', skny: 'NY.STR', skss: 'SS.STR', skb1: 'B1.STR', skbul: 'BULLRING.STR', skhvn: 'HEAVEN.STR',
  };
  const BASE_VAB = {
    skhan: 'hangar.vab', sksl2: 'school2.vab', skmar: 'mar.vab', skven: 'venice.vab',
    skph: 'philly.vab', skny: 'ny.vab', skss: 'ss.vab', skb1: 'b1.vab', skbul: 'bullring.vab', skhvn: 'heaven.vab',
  };

  const LEVEL_STATIC_INFO = [
    // Layer 1: THPS2 (0..10)
    { id: 0, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'HANGAR.STR', trgName: 'skhan_t.trg', vab: 'hangar.vab', levlBmp: 's2levl0.bmp', rendBmp: 's2rend0.bmp', specialCollectibles: ['5 Haddads 3D (skhan_o/o2 M[8])', 'Barris Pirassununga 51 + Cara do Lulao Atrás (M[9])', 'Garrafa 3D de 51 + Aura Dourada (Fita Secreta)', 'Letras T-A-X-A-S (Lulão) / C-R-A-S-H (Crash B.)', 'Caixas TNT 2×2 chanfradas no piso (Crash B.)'] },
    { id: 1, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'SCHOOL.STR', trgName: 'sksl2_t.trg', vab: 'school2.vab', levlBmp: 's2levl1.bmp', rendBmp: 's2rend1.bmp', specialCollectibles: ['5 Dilmas no Barril 3D (sksl2_o M[5])', '5 Pacotes Vento Estocado 3D (sksl2_o M[4])', 'Carrinho de Golfe pilotado pelo Bolsonaro Doidão 3D (c_kart.psx + BOLSO_GPBANK)', 'Garrafa 3D de 51 + Aura Dourada'] },
    { id: 2, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'MAR.STR', trgName: 'skmar_t.trg', vab: 'mar.vab', levlBmp: 's2levl2.bmp', rendBmp: 's2rend2.bmp', specialCollectibles: ['Competição 3 baterias (Medalhas Bronze/Prata/Ouro)', 'Área secreta subterrânea (derrubar poste de madeira)', 'Notas de dinheiro dinâmicas (Lulão / Wumpa-Cristal-Diamante Crash B.)'] },
    { id: 3, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'NY.STR', trgName: 'skny_t.trg', vab: 'ny.vab', levlBmp: 's2levl3.bmp', rendBmp: 's2rend3.bmp', specialCollectibles: ['5 Fichas de Metrô', 'Joey\'s Sculpture & Banks', 'Garrafa 3D de 51 / Cristal Secreto'] },
    { id: 4, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'VENICE.STR', trgName: 'skven_t.trg', vab: 'venice.vab', levlBmp: 's2levl4.bmp', rendBmp: 's2rend4.bmp', specialCollectibles: ['5 Garrafas 3D esculpidas de PITÚ (no lugar das latas de spray!)', 'Ollie the Magic Bum 5×', 'Garrafa 3D de 51 / Cristal Secreto'] },
    { id: 5, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'SS.STR', trgName: 'skss_t.trg', vab: 'ss.vab', levlBmp: 's2levl5.bmp', rendBmp: 's2rend5.bmp', specialCollectibles: ['Competição Indoor (SkateStreet Ventura)', 'Área externa Van Secret Area & Bowl secreto'] },
    { id: 6, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'PHILLY.STR', trgName: 'skph_t.trg', vab: 'philly.vab', levlBmp: 's2levl6.bmp', rendBmp: 's2rend6.bmp', specialCollectibles: ['LOVE Park & Phillyside secreto (derrubar fios de telefone)', '5 Sinos da Liberdade (Bells)', 'Garrafa 3D de 51 / Cristal Secreto'] },
    { id: 7, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'BULLRING.STR', trgName: 'skbul_t.trg', vab: 'bullring.vab', levlBmp: 's2levl7.bmp', rendBmp: 's2rend7.bmp', specialCollectibles: ['Competição Final (Arena de Tourada com Touro dinâmico)', 'Loop central & anéis superiores'] },
    { id: 8, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'B1.STR', trgName: 'skb1_t.trg', vab: 'b1.vab', levlBmp: 's2levl8.bmp', rendBmp: 's2rend8.bmp', specialCollectibles: ['Fase Secreta #1 — Porta-Aviões (Half-Pipe gigante + Helicóptero dinâmico)'] },
    { id: 9, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'HEAVEN.STR', trgName: 'skhvn_t.trg', vab: 'heaven.vab', levlBmp: 's2levl9.bmp', rendBmp: 's2rend9.bmp', specialCollectibles: ['Fase Secreta #2 — Paraíso do Skate (Vulcão secreto + Animal Chin Ramp + Feed the Volcano)'] },
    { id: 10, layer: 'thps2', layerLabel: 'THPS2 Padrão', previewStr: 'EDITOR.STR', trgName: 'sked_t.trg', vab: 'sked.vab', levlBmp: 's2levl10.bmp', rendBmp: 's2rend10.bmp', specialCollectibles: ['50 Parques Pré-Fabricados (park0.prk..park49.prk, 2.560 B cada em CD.WAD)'] },

    // Layer 2: ▲ THPS1 (11..19)
    { id: 11, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'HANGAR.STR', trgName: 'skware_t.trg', vab: 'hangar.vab', levlBmp: 't1levl00.bmp', rendBmp: 't1rend00.bmp', specialCollectibles: ['5 Mandiocas da Dilma 3D (G5 subtype 33)', '24 Caixas Taxa destrutíveis (SFX/Shatter remapeado)', '6 Notas $100 (convertidas das moedas THPS1)', 'Aku Aku 256c (Crash B. em cr_ware.psx)'] },
    { id: 12, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'SCHOOL.STR', trgName: 'skschl_t.trg', vab: 'school2.vab', levlBmp: 't1levl01.bmp', rendBmp: 't1rend01.bmp', specialCollectibles: ['5 Triplex do Guarujá 3D (G5 subtype 33 + som simultâneo caixa+voz zero-stall)', 'Notas $100 convertidas', 'Uka Uka 256c (Crash B. em cr_schl.psx)'] },
    { id: 13, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'NY.STR', trgName: 'skmall_t.trg', vab: 'ny.vab', levlBmp: 't1levl02.bmp', rendBmp: 't1rend02.bmp', specialCollectibles: ['5 Malas do Mensalão 3D (G5 subtype 33 — Malas #3/#4 auditadas em espaço aberto!)', 'Relíquia de Ouro + Safira (Crash B. em cr_mall.psx)'] },
    { id: 14, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'SS.STR', trgName: 'skvans_t.trg', vab: 'ss.vab', levlBmp: 't1levl03.bmp', rendBmp: 't1rend03.bmp', compBmp: 't1comp0.bmp', specialCollectibles: ['Competição THPS1 — Skate Park Chicago + Tela Oficial t1comp0.bmp (512×240)'] },
    { id: 15, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'NY.STR', trgName: 'skdown_t.trg', vab: 'ny.vab', levlBmp: 't1levl04.bmp', rendBmp: 't1rend04.bmp', specialCollectibles: ['5 Cofres do Escândalo INSS 3D (G5 subtype 33)', 'Gema Warp Esmeralda (Crash B. em cr_down.psx)'] },
    { id: 16, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'VENICE.STR', trgName: 'skjam_t.trg', vab: 'venice.vab', levlBmp: 't1levl05.bmp', rendBmp: 't1rend05.bmp', specialCollectibles: ['5 Pedalinhos de Atibaia 3D (G5 subtype 33)', 'Descida contínua de canyon com válvulas de água'] },
    { id: 17, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'MAR.STR', trgName: 'skburn_t.trg', vab: 'mar.vab', levlBmp: 't1levl06.bmp', rendBmp: 't1rend06.bmp', compBmp: 't1comp1.bmp', specialCollectibles: ['Competição THPS1 — Burnside Portland + Tela Oficial t1comp1.bmp (512×240)'] },
    { id: 18, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'PHILLY.STR', trgName: 'sksf_t.trg', vab: 'philly.vab', levlBmp: 't1levl07.bmp', rendBmp: 't1rend07.bmp', specialCollectibles: ['5 Picanhas da Promessa 3D (G5 subtype 33)', 'Bonde Dinâmico de San Francisco (c_cabl1.psx, 11 texturas em THPS1.WAD!)'] },
    { id: 19, layer: 'thps1', layerLabel: '▲ THPS1 Integradas', previewStr: 'BULLRING.STR', trgName: 'skros_t.trg', vab: 'bullring.vab', levlBmp: 't1levl08.bmp', rendBmp: 't1rend08.bmp', compBmp: 't1comp2.bmp', specialCollectibles: ['Competição Final THPS1 — Área 51 / Roswell + Alien Tanque + Tela Oficial t1comp2.bmp'] },

    // Layer 3: ▼▼ ALL 10 FASES ESPECIAIS Crash Bandicoot 3 (IDs 20..29 — Paridade 1:1 com as 10 Fases Normais THPS2!)
    ...SPECIAL_WORLDS_CATALOG.map((w, wi) => ({
      id: w.id,
      layer: 'special',
      layerLabel: '▼▼ Especiais Crash 3',
      previewStr: BASE_PREVIEW_STR[w.base] || 'HANGAR.STR',
      trgName: `${w.prefix}_t.trg`,
      vab: BASE_VAB[w.base] || 'hangar.vab',
      levlBmp: w.levlBmp,
      rendBmp: w.rendBmp,
      specialCollectibles: [
        `Fase Especial #${wi + 1}/10 — ${w.name} (${w.prefix} ← ${w.base}, Música Crash 3 #${w.musicTrack})`,
        `4 Personagens 3D Crash 3 Andando (Tag 0x2a 16f): ${w.walkers.map(x => `${x.label} (${x.model})`).join(', ')}`,
        `Objetivo G4 (Colisão de Skate 5/5): ${w.g4Villain.label} (${w.g4Villain.obj} — Entry_SpecialKnockDownG4)`,
        `Objetivo G5 (Coletáveis 3D 5/5): ${w.g5Villain.label} (${w.g5Villain.obj} — subtype 33)`,
        `Segredo 3D (G8): ${w.secretGem.label} (${w.secretGem.hashName} — Entry_SpecialSecretGemSpawn)`,
      ],
    })),

    // Layer 4: ▼ ALL 9 FASES THPS3 (SLUS-01419, IDs 30..38 — abaixo de THPS2 no LevelSel!)
    ...((thps3Manifest && thps3Manifest.levels) || []).map((lv) => {
      const screenMap = { 32: 't3comp0.bmp', 35: 't3comp1.bmp', 37: 't3comp2.bmp', 38: 't3dnhl.bmp' };
      const pSubs = (lv.trgStats && lv.trgStats.powerSubs) || {};
      const cols = [
        `Fase THPS3 Original (SLUS-01419, ID ${lv.id2}) — 100% jogável em 1P & 2P Split-Screen via THPS3.WAD`,
        `Coletáveis Autênticos THPS3 via thps3_it.psx (33.616 B, 13 malhas originais + 11 guardas MIPS isolando Lulão, Crash B., Replay e Competições)`,
        `HUD Autêntico THPS3: S-K-A-T-E, NEW DECK!!! (${pSubs['24'] || 0}), STAT POINT!!! (${pSubs['26'] || 0}), Secret Tape (${pSubs['16'] || 0})`,
      ];
      if (lv.id2 === 38) cols.push(`Tela Oficial THPS3 Downhill "Partido em Declive - Rio de Janeiro, Brazil" (t3dnhl.bmp ← Lev2Dwn2.bmp 512×240 8bpp)`);
      else if (screenMap[lv.id2]) cols.push(`Competição Oficial THPS3 + Tela de Convite Original ${screenMap[lv.id2]} (512×240 8bpp)`);
      return {
        id: lv.id2,
        layer: 'thps3',
        layerLabel: '▼ THPS3 Integradas',
        previewStr: 'HANGAR.STR',
        trgName: `${lv.prefix}_t.trg`,
        vab: `${lv.shortName}.vab`,
        levlBmp: lv.levlBmp,
        rendBmp: lv.rendBmp,
        compBmp: screenMap[lv.id2] || null,
        specialCollectibles: cols,
      };
    }),
  ];

  // Helper to locate a TRG buffer in CD.WAD, THPS1.WAD, or THPS3.WAD
  function loadTrgBuffer(trgName) {
    const low = trgName.toLowerCase();
    // 1. Check in-place THPS1 levelFiles map
    const inPlace = thps1Manifest.cdWadInPlace?.levelFiles?.find(f => f.name.toLowerCase() === low);
    if (inPlace) {
      return {
        buf: wadBuf.subarray(inPlace.cdWadOff, inPlace.cdWadOff + inPlace.size),
        container: `CD.WAD[${inPlace.cdHedIdx}]`,
        baseOff: inPlace.cdWadOff,
        lba: wadLba + Math.floor(inPlace.cdWadOff / 2048),
      };
    }
    // 2. Check THPS1.WAD entries (skegyp_t.trg, skflm_t.trg, etc.)
    const t1 = thps1Manifest.entries?.find(f => f.name.toLowerCase() === low);
    if (t1) {
      return {
        buf: thps1WadBuf.subarray(t1.relOffset, t1.relOffset + t1.size),
        container: 'THPS1.WAD',
        baseOff: t1.relOffset,
        lba: thps1WadLba + Math.floor(t1.relOffset / 2048),
      };
    }
    // 3. Check THPS3.WAD entries (aafoun_t.trg..aadnhl_t.trg)
    if (thps3WadBuf && thps3Manifest) {
      const t3 = thps3Manifest.entries?.find(f => f.name.toLowerCase() === low);
      if (t3) {
        return {
          buf: thps3WadBuf.subarray(t3.relOffset, t3.relOffset + t3.size),
          container: 'THPS3.WAD',
          baseOff: t3.relOffset,
          lba: thps3WadLba + Math.floor(t3.relOffset / 2048),
        };
      }
    }
    // 4. Standard CD.WAD lookup
    const we = wadByName.get(low);
    if (we) {
      return {
        buf: wadBuf.subarray(we.offset, we.offset + we.size),
        container: `CD.WAD[${we.idx}]`,
        baseOff: we.offset,
        lba: wadLba + Math.floor(we.offset / 2048),
      };
    }
    return null;
  }

  const totalLevelCount = LEVEL_STATIC_INFO.length;
  const levels = [];
  for (let i = 0; i < totalLevelCount; i++) {
    const st = LEVEL_STATIC_INFO[i];
    const extAddr = THPS1_ADDR.ExtLevelTable + i * 0x174;
    const origAddr = i < 11 ? (0x800B8444 + i * 0x174) : null;

    const name = (ramMod.readStr(ramMod.readU32(extAddr)) || (origAddr ? ramOrig.readStr(ramOrig.readU32(origAddr)) : '') || `Level ${i}`).trim();
    const location = (ramMod.readStr(ramMod.readU32(extAddr + 4)) || '').trim();
    const prefix = (ramMod.readStr(ramMod.readU32(extAddr + 8)) || '').trim();
    const isCompetition = ramMod.readU32(extAddr + 12) === 1;
    const gapPtr = ramMod.readU32(extAddr + 0x170);

    // Extract goals inside g_ExtLevelTable[i] (+0x18..+0x16C)
    const goals = [];
    for (let k = 0x18; k < 0x170; k += 4) {
      const v = ramMod.readU32(extAddr + k);
      const s = ramMod.readStr(v, 96);
      if (s && s.length >= 4 && !/^\s+$/.test(s) && !/\.bmp$/i.test(s) && !/^Sk[A-Z]/i.test(s) && !/^aa[a-z]/i.test(s)) {
        if (!goals.some(g => g.text === s)) {
          goals.push({ relOff: `+0x${k.toString(16)}`, ptrRam: hex(v), text: s });
        }
      }
    }

    // Parse TRG file
    const trgSource = loadTrgBuffer(st.trgName);
    const trgParsed = trgSource ? parseTrgFull(trgSource.buf, trgSource.baseOff) : null;
    if (trgParsed) {
      writeJson(path.join(trgDir, `level_${String(i).padStart(2, '0')}.json`), {
        levelId: i,
        levelName: name,
        trgName: st.trgName,
        container: trgSource.container,
        offsetHex: hex(trgSource.baseOff),
        isoLba: trgSource.lba,
        ...trgParsed,
      });
    }

    // Associated gaps
    let levelGaps = [];
    if (i < 11) {
      // Match vanilla gaps by THPS2 level ID convention (Hangar 0..999, School2 1000..1999, etc. or nearby bucket)
      levelGaps = vanillaGaps.filter(g => g.levelBucket === i).slice(0, 60);
    } else if (i < 30) {
      const thps1GapsForLevel = (THPS1_GAPS || []).filter(g => g.levelId === i || Math.floor(g.id / 100) === (i + 23));
      levelGaps = thps1GapsForLevel.map(g => ({ id: g.id, score: g.score, name: g.name, ram: `${hex(THPS1_ADDR.Thps1GapList)} (g_Thps1GapList)` }));
    } else if (thps3Manifest) {
      const lvMeta = thps3Manifest.levels.find(x => x.id2 === i);
      const t3Gaps = (thps3Manifest.gaps || []).filter(g => lvMeta && g.gapId >= lvMeta.gapMin && g.gapId <= lvMeta.gapMax);
      levelGaps = t3Gaps.map(g => ({ id: g.gapId, score: g.pts, name: g.name, ram: `${hex(THPS3_ADDR.Thps3GapList)} (g_Thps3GapList)` }));
    }

    // Level-specific Lulao satirical goal overrides (match by vanilla goals)
    const lulaoGoals = [];
    for (const g of goals) {
      const match = lulaoStrs.find(ls => ls.origText && ls.origText.toLowerCase() === g.text.toLowerCase());
      if (match) lulaoGoals.push({ orig: g.text, lulao: match.lulaoText, targetRam: match.targetRam });
    }

    levels.push({
      id: i,
      name: name === 'Custom park name goes here' ? 'Park Editor (Custom Park)' : name,
      location: location || (i === 9 ? 'Céu do Skate' : (i === 10 ? 'Editor de Pistas' : '')),
      layer: st.layer,
      layerLabel: st.layerLabel,
      prefix,
      isCompetition,
      previewStr: st.previewStr,
      vabBank: st.vab,
      images: {
        levlBmp: st.levlBmp,
        rendBmp: st.rendBmp,
        compBmp: st.compBmp || null,
      },
      goals,
      lulaoGoals,
      specialCollectibles: st.specialCollectibles,
      trg: trgParsed ? {
        fileName: st.trgName,
        container: trgSource.container,
        offsetHex: hex(trgSource.baseOff),
        isoLba: trgSource.lba,
        sizeBytes: trgParsed.sizeBytes,
        numNodes: trgParsed.numNodes,
        restartsCount: trgParsed.restarts.length,
        powerupsCount: trgParsed.powerups.length,
        baddiesCount: trgParsed.baddies.length,
        railsCount: trgParsed.railsCount,
        railSegmentsCount: trgParsed.railSegments.length,
        triggersCount: trgParsed.triggersCount,
        autoexecMeshes: trgParsed.autoexecMeshes,
        mapJsonUrl: `data/trg_maps/level_${String(i).padStart(2, '0')}.json`,
      } : null,
      gaps: levelGaps,
      offsets: {
        extLevelTableRam: hex(extAddr),
        origLevelTableRam: origAddr ? hex(origAddr) : '— (Adicionada no Mod v2.0)',
        origLevelTableSlus: origAddr ? hex(ramToOff(origAddr), 6) : '—',
        lightTableRam: hex(THPS3_ADDR.ExtLightTable39 + i * 52),
        shadowTableRam: hex(THPS3_ADDR.ExtShadowTable39 + i * 16),
        gapPtrRam: hex(gapPtr),
      },
    });
  }

  // 50 Pre-built Parks
  const parks = wadEntries.filter(e => e.type === 'PRK').map(e => ({
    idx: e.idx, name: e.name, hashHex: e.hashHex, offsetHex: e.offsetHex, size: e.size,
  }));

  writeJson(path.join(DATA_DIR, 'levels.json'), {
    totalLevels: levels.length,
    layers: [
      { id: 'thps2', label: 'Camada 1 — THPS2 Padrão (0..10)', count: levels.filter(l => l.layer === 'thps2').length },
      { id: 'thps1', label: 'Camada 2 — ▲ THPS1 Integradas (11..19)', count: levels.filter(l => l.layer === 'thps1').length },
      { id: 'thps3', label: 'Camada 3 — ▼ THPS3 Integradas (30..38)', count: levels.filter(l => l.layer === 'thps3').length },
      { id: 'special', label: 'Camada 4 — ▼▼ Fases Especiais Crash 3 (20..29)', count: levels.filter(l => l.layer === 'special').length },
    ],
    totalVanillaGaps: vanillaGaps.length,
    totalExtendedGaps: (THPS1_GAPS || []).length,
    totalThps3Gaps: (thps3Manifest && thps3Manifest.gaps) ? thps3Manifest.gaps.length : 0,
    extendedGaps: (THPS1_GAPS || []).map((g, gi) => ({
      idx: gi, id: g.id, score: g.score, name: g.name, ram: hex(THPS1_ADDR.Thps1GapList + gi * 12),
    })),
    parks,
    levels,
  });

  // =========================================================================
  // 3. TRICKS.BIN, CHEATS, PADREAD, STRINGS, OVERLAYS & BMX DEMO
  // =========================================================================
  console.log('  [3/5] Extraindo tricks.bin, cheats, 1.387 strings, 15 overlays e Demo BMX...');
  const trkEntry = wadByIdx.get(11);
  const trk = wadBuf.subarray(trkEntry.offset, trkEntry.offset + trkEntry.size);
  const tricks = [];
  for (let i = 0; i < trk.length - 4; i++) {
    if (trk[i] === 0x0B) {
      let j = i + 1;
      while (j < trk.length && trk[j] >= 0x20 && trk[j] <= 0x7E) j++;
      const len = j - (i + 1);
      if (len >= 3 && len <= 40 && j < trk.length && trk[j] === 0x00) {
        const name = trk.subarray(i + 1, j).toString('latin1');
        if (/^[A-Za-z0-9{][\x20-\x7E]+$/.test(name)) {
          let pts = null, ptsOff = null;
          if (j + 3 < trk.length && trk[j + 1] === 0x0A) {
            pts = trk.readUInt16LE(j + 2);
            ptsOff = j + 2;
          }
          const isSpecial = name.startsWith('{') && name.endsWith('}');
          tricks.push({
            idx: tricks.length + 1,
            name: isSpecial ? name.slice(1, -1) : name,
            rawName: name,
            isSpecial,
            points: pts,
            relOffsetHex: hex(i + 1, 4),
            wadOffsetHex: hex(trkEntry.offset + i + 1),
            pointsOffsetHex: ptsOff !== null ? hex(ptsOff, 4) : null,
          });
          i = j;
        }
      }
    }
  }

  // Cheats
  const cheatDesc = [
    'Equilíbrio perfeito em grind, lip e manual',
    'Barra Special sempre cheia (100%)',
    'Atributos no máximo (10/10 em tudo)',
    'Altera massa/peso do skatista',
    'Renderização em wireframe (arame)',
    'Câmera lenta durante manobras',
    'Modo Cabeção (Big Head)',
    'Modo Criança (Kid Mode)',
    'Física realista (Sim Mode)',
    'Suavização visual (Smooth)',
    'Skate gigante (Big Board)',
    'Fases esticadas verticalmente',
    'Fases alargadas horizontalmente',
    'Gravidade lunar (Moon Physics)',
    'Luzes coloridas piscantes (Disco Mode)',
    'Fases espelhadas (Level Flip)',
    "Desbloqueia 80's Tony (McSqueeb)",
    'Desbloqueia Spider-Man',
    'Desbloqueia Officer Dick (Gordao)',
  ];
  const cheats = [];
  for (let i = 0; i < 19; i++) {
    const ptrRam = 0x800C028C + i * 4;
    const ptrOff = ramToOff(ptrRam);
    const strRam = slusMod.readUInt32LE(ptrOff);
    const origStrRam = slusOrig.readUInt32LE(ptrOff);
    cheats.push({
      idx: i,
      ptrRam: hex(ptrRam),
      slusOff: hex(ptrOff, 6),
      strRam: hex(strRam),
      textMod: readSlusStr(slusMod, strRam) || '?',
      textOrig: readSlusStr(slusOrig, origStrRam) || '?',
      effect: cheatDesc[i] || '',
    });
  }

  // All 1,387 g_StringTable pointers (0x800BF2E0..0x800C0888)
  const stringTable = [];
  for (let a = 0x800BF2E0, idx = 0; a < 0x800C0888; a += 4, idx++) {
    const pOff = ramToOff(a);
    const strRamMod = slusMod.readUInt32LE(pOff);
    const strRamOrig = slusOrig.readUInt32LE(pOff);
    const sMod = readSlusStr(slusMod, strRamMod, 180);
    const sOrig = readSlusStr(slusOrig, strRamOrig, 180);
    if (sMod || sOrig) {
      stringTable.push({
        idx,
        ptrRam: hex(a),
        strRam: hex(strRamMod),
        textMod: sMod || '',
        textOrig: sOrig || '',
        modified: (sMod || '') !== (sOrig || ''),
      });
    }
  }

  // 15 Overlays (.BIN/.REL)
  const ovlDesc = {
    'credits.bin': 'Tela de Créditos', 'mainmenu.bin': 'Menu Principal',
    'cresave.bin': 'Salvar/Carregar Skatista Customizado', 'cresel.bin': 'Seleção de Skatista Customizado',
    'handicap.bin': 'Configuração de Handicap (2P)', 'levelsel.bin': 'Seleção de Fases (3 Camadas no Mod) & Previews .STR',
    'multisel.bin': 'Seleção de Modos Multiplayer', 'options.bin': 'Menu de Opções, Áudio, Música e Cheats',
    'equipsel.bin': 'Seleção de Equipamentos / Decks (Expandido p/ 21 Skatistas)', 'edmod.bin': 'Park Editor (Editor Completo de Pistas)',
    'carsel.bin': 'Seleção de Carreira (+ Preload Turbo Menu v2)', 'statedit.bin': 'Tela de Edição de Stats',
    'tricksel.bin': 'Tela de Edição e Compra de Manobras', 'playsel.bin': 'Seleção de Skatista (21 Slots + Vozes Assíncronas 60 Hz)',
    'creedit.bin': 'Create-a-Skater (Editor de Personagem)',
  };
  const overlays = wadEntries.filter(e => e.type === 'OVL_BIN').map((o, i) => {
    const rel = wadByIdx.get(o.idx + 1);
    return {
      num: i + 1, name: o.name, cdHedIdx: o.idx, hashHex: o.hashHex, offsetHex: o.offsetHex, size: o.size,
      relName: rel && rel.type === 'OVL_REL' ? rel.name : null,
      relIdx: rel && rel.type === 'OVL_REL' ? rel.idx : null,
      relSize: rel && rel.type === 'OVL_REL' ? rel.size : 0,
      desc: ovlDesc[o.name] || '',
    };
  });

  // BMX Demo
  const bmxHed = fs.readFileSync(path.join(ROOT, 'BMX', 'BMXCD.HED'));
  const bmxEntries = [];
  let pos = 0;
  while (pos < bmxHed.length && bmxHed[pos] !== 0xFF) {
    const nul = bmxHed.indexOf(0, pos);
    if (nul < 0) break;
    const name = bmxHed.subarray(pos, nul).toString('ascii');
    let nxt = nul + 1; while (nxt % 4 !== 0) nxt++;
    bmxEntries.push({ name, offsetHex: hex(bmxHed.readUInt32LE(nxt)), size: bmxHed.readUInt32LE(nxt + 4) });
    pos = nxt + 8;
  }
  const feWad = fs.readFileSync(path.join(ROOT, 'BMX', 'FE.WAD'));
  const feItems = [];
  for (let o = 0; o + 32 <= feWad.length; o += 32) {
    const nul = feWad.indexOf(0, o);
    const name = feWad.subarray(o, Math.min(nul >= 0 ? nul : o + 20, o + 20)).toString('ascii');
    if (name) feItems.push({ name, offsetHex: hex(feWad.readUInt32LE(o + 20)), size: feWad.readUInt32LE(o + 24) });
  }
  const bmxFiles = fs.readdirSync(path.join(ROOT, 'BMX')).map(f => ({
    name: `BMX\\${f}`, size: fs.statSync(path.join(ROOT, 'BMX', f)).size,
  }));

  writeJson(path.join(DATA_DIR, 'tricks_cheats_strings.json'), {
    tricksMeta: { cdHedIdx: 11, hashHex: trkEntry.hashHex, wadOffsetHex: trkEntry.offsetHex, size: trkEntry.size, copies: ['CD.HED[11]', 'panel.pre', 'tricksel.pre'], total: tricks.length, specials: tricks.filter(t => t.isSpecial).length },
    tricks,
    cheats,
    padReadMask: [
      { button: 'SELECT', mask: '0x0001', role: 'Troca câmera' },
      { button: 'L3 / R3', mask: '0x0002 / 0x0004', role: 'Analógico (DualShock)' },
      { button: 'START', mask: '0x0008', role: 'Menu de Pausa (onde os cheats com L1 são inseridos)' },
      { button: 'UP / RIGHT / DOWN / LEFT', mask: '0x0010 / 0x0020 / 0x0040 / 0x0080', role: 'Direção, Manuais (UP+DOWN), Flip/Grab direcionais' },
      { button: 'L2 / R2', mask: '0x0100 / 0x0200', role: 'Nollie / Switch Stance' },
      { button: 'L1 / R1', mask: '0x0400 / 0x0800', role: 'Giro (Spin Left/Right) · L1 segurado = ativador de cheats no Pause' },
      { button: 'TRIANGLE (△)', mask: '0x1000', role: 'Grind / Lip Trick' },
      { button: 'CIRCLE (○)', mask: '0x2000', role: 'Grab Tricks' },
      { button: 'CROSS (×)', mask: '0x4000', role: 'Ollie / Agachar / Confirmar' },
      { button: 'SQUARE (□)', mask: '0x8000', role: 'Flip Tricks' },
    ],
    physicsTimer: [
      { label: 'Constante 60000 ms (0xEA60)', ram: '0x800833E8', slusOff: '0x073BE8', desc: 'Formatação de minutos/segundos do cronômetro da sessão' },
      { label: 'Modos de Jogo (CAREER/SINGLE/CONTEST)', ram: '0x800BA600', slusOff: '0x0AAE00', desc: 'Tabela de ponteiros de modo (2:00 Career/Single, 1:00 Contest, ∞ Free Skate)' },
      { label: 'Stats Base de Física (10 bytes)', ram: '0x800B6834+i*0x154+0x128', slusOff: '0x0A715C+', desc: 'Air, Hang, Ollie, Speed, Spin, Land, Switch, Rail, Lip, Manual (1..10)' },
      { label: 'Handler de Cheats / Modificadores', ram: '0x80026C48', slusOff: '0x017448', desc: 'Moon Physics, Perfect Balance, Always Special, Sim Mode, Slow-Nic, Weight' },
      { label: 'HUD Relógio (time.fnt)', ram: 'CD.WAD +0x1C8000', slusOff: 'panel.pre (idx 15)', desc: 'Fonte numérica do cronômetro na tela' },
    ],
    stringTableCount: stringTable.length,
    stringTable,
    lulaoStringsCount: lulaoStrs.length,
    lulaoStrings: lulaoStrs,
    crashStringsCount: crashStrs.length,
    crashStrings: crashStrs,
    overlays,
    bmx: {
      launchRefRam: '0x8003D3E8',
      note: 'BMX\\FE.STR NÃO é um vídeo MDEC — é um container binário indexado por BMX\\FE.WAD!',
      files: bmxFiles,
      bmxcdHedCount: bmxEntries.length,
      bmxcdHed: bmxEntries,
      feWadCount: feItems.length,
      feWad: feItems,
    },
  });

  // =========================================================================
  // 4. OFFSETS MASTER (2 MB RAM, 23 Resident Sectors, 51 ISO, 1.531 CD.HED,
  //    14 .PRE, 20 THPS1.WAD, 669 THPS1, MIPS Hooks, 8 Restored Opcodes, Ghidra)
  // =========================================================================
  console.log('  [4/5] Consolidando Atlas Mestre de Offsets (RAM, ISO, CD.HED, .PRE, THPS1, MIPS Hooks)...');
  const preArchives = wadEntries.filter(e => e.type === 'PRE').map(pe => {
    const sub = parsePreArchive(wadBuf.subarray(pe.offset, pe.offset + pe.size));
    return {
      cdHedIdx: pe.idx, name: pe.name, hashHex: pe.hashHex, offsetHex: pe.offsetHex, size: pe.size,
      fileCount: sub.length,
      files: sub.map(s => ({ index: s.index, name: s.name, offsetHex: hex(s.offset, 6), size: s.size })),
    };
  });

  const ramRegions = [
    { start: '0x80000000', end: '0x8000FFFF', sizeKb: 64, slusOff: 'BIOS', color: '#64748b', name: 'Kernel BIOS PS1 & Syscalls (A0/B0/C0)', desc: 'Vetores de exceção e serviços da BIOS (OpenBIOS MIT no WASM).' },
    { start: '0x80010000', end: '0x800693BF', sizeKb: 357, slusOff: '0x000800..0x059BBF', color: '#06b6d4', name: 'Engine Principal (.text)', desc: 'Engine Neversoft, física, M3dAsm, input PadRead, CD/WAD, Psy-Q SDK.' },
    { start: '0x800693C0', end: '0x8006B200', sizeKb: 8, slusOff: '0x059BC0..0x05BA00', color: '#10b981', name: 'Strings de UI, Menus & Cheats', desc: 'Textos de interface, Memory Card e Cheats (parcialmente em PT-BR).' },
    { start: '0x8006B200', end: '0x800AFBFF', sizeKb: 275, slusOff: '0x05BA00..0x0A03FF', color: '#0ea5e9', name: 'Código Adicional (.text)', desc: 'Player MDEC/STR (0x8007A6B8+), Timer (0x800833E8), Entry Point (0x800A2910).' },
    { start: '0x800AFC00', end: '0x800B6833', sizeKb: 27, slusOff: '0x0A0400..0x0A7033', color: '#8b5cf6', name: 'Jump Tables, Objetivos & Biografias', desc: 'Metas das fases, linhas de bio PT-BR (Lulão/Bolsonaro) e textos de sistema.' },
    { start: '0x800B6834', end: '0x800B82C3', sizeKb: 7, slusOff: '0x0A7034..0x0A8AC3', color: '#f59e0b', name: 'g_SkaterTable[0..19]', desc: '20 skatistas nativos × 0x154 bytes (modelos, 8 decks, 10 stats, rosto, bio).' },
    { start: '0x800B82C4', end: '0x800B943F', sizeKb: 4.4, slusOff: '0x0A8AC4..0x0A9C3F', color: '#f43f5e', name: 'Slot 20 Crash B. & Freed g_LevelTable (Zero-Heap!)', desc: 'Antiga g_LevelTable (102 refs relocadas) reaproveitada para g_SkaterTable[20], Crash Career, DeckShadow, g_Thps1Hed[46] e LS_SPECIAL.' },
    { start: '0x800B9440', end: '0x800D8673', sizeKb: 125, slusOff: '0x0A9C40..0x0C8E73', color: '#a855f7', name: 'Tabelas Mestras (.data/.rodata)', desc: 'g_XATrackLengths (0x800BA4F4), g_GapList (0x800BC52C), g_StringTable (0x800BF2E0), g_MovieTable (0x800C1CB4), strings de assets.' },
    { start: '0x800D8674', end: '0x800E2673', sizeKb: 40, slusOff: '0x0C8E74..0x0D2E73', color: '#475569', name: '.bss (Estado Runtime & Heap Headers)', desc: 'Variáveis globais zeradas no boot; inclui freeList[1] @ 0x800D7294.' },
    { start: '0x800E2674', end: '0x800F8FFF', sizeKb: 90.4, slusOff: 'SLUS Tail + VOICES.DAT (30+15 Set.)', color: '#ef4444', name: 'ARENA RESIDENTE MOD v2.0 (45 Setores — 39 Fases & 3 Campanhas!)', desc: 'MODCODE, VOICETBL (53 vozes), LULAO_CODE/STRDATA, CRASH_SFX_CODE, SpecialCareer[10][21], Thps3Career[9][21], Thps1Hed[160], SPEC_HOOKS, THPS1_CODE, CRASH_FK, CASHART, FAST_MENU/ASYNC_VOICE, Quad-XA Jukebox (67 faixas), g_ExtLevelTable[39], CampaignState (g_GameCash/g_CampaignVidUnlocks/PlaySelTab), Thps3GapList[238], THPS3_CODE @ 0x800F3778, Thps3Hed[104] e ExtMovieTable[39] @ 0x800F6B70.' },
    { start: '0x800F9000', end: '0x801FFEFF', sizeKb: 1052, slusOff: 'Heap Dinâmico (NewHeapStart)', color: '#22c55e', name: 'Heap Dinâmico Livre (1.052 KB)', desc: 'Alocação dinâmica de overlays .BIN, fases .PSX (THPS2/THPS1/Crash3/THPS3), triggers .TRG, caches de voz e ring buffers de vídeo/CD.' },
  ];

  const residentArena = [
    { ram: '0x800E2674', size: '4 B', sector: 'SLUS inline', name: 'HeapStartPtr = 0x800F9000', desc: 'Nova base da Heap dinâmica do THPS2 39-Fases + 3 Campanhas Isoladas (também ajustada em InitHeap @ 0x800A294C/50).' },
    { ram: '0x800E2680..0x800E27FF', size: '384 B', sector: 'SLUS .bss tail', name: 'Mod_BootInit + Trampolins + Estado', desc: 'Carrega os 30 setores base + 15 setores de extensão THPS3 de VOICES.DAT no boot + FlushCache() (0x800AF500) + g_InPlaySel @ 0x800E27DC.' },
    { ram: '0x800E2800..0x800E2FFF', size: '2.048 B', sector: 'Setor 0', name: 'MODCODE + Thps3_BootInit', desc: 'BootRand_PlaySlot (Setor 60 MC), SkaterVoice_Play, Hook_PlaySel_*, Entry_SecretGemSpawn/Collect & Thps3_BootInit @ 0x800E2EA0 (resolve LBAs de THPS3.WAD/THPS3MUS.XA/THPS1MUS.XA e ExtMovieTable[0..39] -> 0x800D8014).' },
    { ram: '0x800E3000..0x800E37FF', size: '2.048 B', sector: 'Setor 1', name: 'VOICETBL + Hook_BailSfx + VoiceSelect', desc: '53 descritores de vozes (magic VOIC), Hook_BailSfx @ 0x800E3400 (9 gritos / 8 Crash bails), Entry_BurstXaResume @ 0x800E3540, VoiceSelect_Lookup @ 0x800E35D8.' },
    { ram: '0x800E3800..0x800E4FFF', size: '6.144 B', sector: 'Setores 2..4', name: 'LULAO_CODE (Zero-Stall Streamer)', desc: 'Swapper 93 strings, pré-cache dual LULAO_GPBANK/BOLSO_GPBANK, OOM Guard freeList[1], streamer SPU 2 KB Ping-Pong Anti-Chiado (vLOUT/vROUT=0), Hook_PsxUpload.' },
    { ram: '0x800E5000..0x800E5FFF', size: '4.096 B', sector: 'Setores 5..6', name: 'LULAO_STRDATA + CRASH_SFX_CODE', desc: '93 pares de ponteiros/strings satíricas do Lulão + CRASH_SFX_CODE @ 0x800E5B40 (704 B, pitch individual GOOL 0x0299..0x045A).' },
    { ram: '0x800E6000..0x800E7FFF', size: '8.192 B', sector: 'Setores 7..10', name: 'SpecialCareer[10][21] + Thps3Career[9][21] + Tabelas 39 Fases', desc: 'Progresso isolado por skatista (0..20) nas 10 Fases Especiais e 9 Fases THPS3, DisplayOrder39, SlotOfLevel39, LevelSelPromptCfg4 e Thps1Hed[160].' },
    { ram: '0x800E8000..0x800E9FFF', size: '8.192 B', sector: 'Setores 11..14', name: 'GapList[72] + SpecialNpcModelTable[10][8] + SPEC_HOOKS + ExtCareer', desc: '64 Gaps ao vivo (24 THPS1 + 40 Especiais), 40 ponteiros de personagens andando, SPEC_HOOKS (0x800E84A0), TurboBurst e ExtCareer[20] (THPS1 11..19).' },
    { ram: '0x800EA000..0x800EB7FF', size: '6.144 B', sector: 'Setores 15..17', name: 'THPS1_CODE + CRASH_FK (GTE)', desc: 'Motor MIPS expandido para 39 fases, Pool Modulo-13 LevelSel (+331 KB livres!), Entry_CompLoadBmp, Entry_GoalPickupSfx e CRASH_FK @ 0x800EB500 (Cinemática Direta GTE 1:1:1).' },
    { ram: '0x800EB800..0x800ECFFF', size: '6.144 B', sector: 'Setores 18..20', name: 'LULAO_CASHART (RAM) + FAST_MENU', desc: 'Arte das notas do Lulão residente no boot (-1,92s em fase!) + Turbo Menu Engine v2 (FastVramCoalesce O(1), Preload CarSel/PlaySel, Zero-Copy PreMgr_MountBuf).' },
    { ram: '0x800ED000..0x800ED7FF', size: '2.048 B', sector: 'Setor 21', name: 'FAST_MENU + ASYNC_VOICE @ 0x800ED430', desc: 'Streamer DMA 100% assíncrono a 60 Hz para vozes do PlaySel (0 travamento, maxFrameGap=2f) + Helper_EnsureLevelBmps.' },
    { ram: '0x800ED800..0x800EDFFF', size: '2.048 B', sector: 'Setor 22', name: 'QUAD-XA JUKEBOX STATE (4 Camadas LevelSel + 67 Músicas CD-XA)', desc: 'Estado e tabela unificada das 4 trilhas XA independentes: THPS2 (COMPILED.XA, 17), THPS1 (THPS1MUS.XA, 10), Crash 3 (CRASHMUS.XA, 28) e THPS3 (THPS3MUS.XA, 12).' },
    { ram: '0x800EE000..0x800F18AB', size: '14.508 B', sector: 'Setores 23..29 + Ext0', name: 'g_ExtLevelTable[0..38]', desc: 'Tabela viva completa de 39 fases × 0x174 B = 14.508 B (11 THPS2 + 9 THPS1 + 10 Especiais Crash 3 + 9 THPS3!).' },
    { ram: '0x800F18B0..0x800F8FFF', size: '30.544 B', sector: '15 Set. Ext (EOF VOICES.DAT)', name: 'THPS3 & Campanhas Isoladas: Light39 + Sky39 + CampaignState + 237 Gaps + THPS3_CODE + Thps3Hed[104] + ExtMovieTable[39] + Strings', desc: 'Carregado no boot em 0x800F1800..0x800F8FFF: g_CampaignVidUnlocks[24], g_PlaySelMedalTab, g_ActiveCreditsGame, g_GameCash[3][24], 237 Gaps THPS3 @ 0x800F2C50, THPS3_CODE @ 0x800F3778 (11.992 B), Thps3Hed[104] @ 0x800F6680, ExtMovieTable[39] @ 0x800F6B70 e Strings @ 0x800F7110.' },
  ];

  const mipsHooks = [
    { ram: '0x800A2950', target: 'SLUS_010.66', patch: 'InitHeap → 0x800F9000', desc: 'Empurra base da heap para acomodar os 45 setores residentes (30 base + 15 ext).' },
    { ram: '0x800E2674', target: 'SLUS_010.66', patch: 'HeapStartPtr = 0x800F9000', desc: 'Base dinâmica do alocador Neversoft.' },
    { ram: '0x80053690', target: 'SLUS_010.66', patch: 'slti $v0, $v1, 23', desc: 'Reserva Voz 23 da SPU exclusivamente para vozes/streamers do Mod (SFX usa 0..22).' },
    { ram: '0x8006CAD4', target: 'SLUS_010.66', patch: 'jal 0x800E2680 (Mod_BootInit)', desc: 'Executa Movies_Init(), carrega 45 setores residentes de VOICES.DAT, resolve ExtMovieTable[0..39] e chama FlushCache().' },
    { ram: '0x800619FC', target: 'SLUS_010.66', patch: 'j 0x800E84A0 (SpecialCarDispatch)', desc: 'Spawna os 40 personagens 3D fiéis do Crash 3 (c_cr20a..c_cr29d.psx) andando pelas 10 Fases Especiais.' },
    { ram: '0x800620AC', target: 'SLUS_010.66', patch: 'j 0x800E84A8 (SpecialCarCollision)', desc: 'Interação amigável zero-bail com personagens andando do Crash 3 (SFX Wumpa boop com cooldown 45f).' },
    { ram: '0x800442E0', target: 'SLUS_010.66', patch: 'j 0x800E84B0 (SpecialKnockDownG4)', desc: 'Colisão de skate com Vilões do Mal 3D (shatter=5): contabiliza Objetivo G4 (1/5..5/5) + SFX Smash + voo limpo sem bail.' },
    { ram: '0x8003CFB0 / CFE8 / D024', target: 'SLUS_010.66', patch: 'jal 0x800E2734 (BootRand_PlaySlot)', desc: 'Sorteio persistente de 3 vídeos de boot (Setor 60 MC + HW Timers) com duração exata (208/266/≤1486f).' },
    { ram: '0x80038950', target: 'SLUS_010.66', patch: 'jal 0x800E2798 (Hook_CdMix)', desc: 'Ducking automático -12 dB (25%) em COMPILED.XA quando g_InPlaySel != 0.' },
    { ram: '0x80082B80', target: 'SLUS_010.66', patch: 'jal 0x800F3870 (Thps3_HookRunPlaySelTabInit)', desc: 'Auto-inicializa aba de medalhas em 0 (THPS1) ao abrir PlaySel (1P/2P) e encadeia Hook_RunPlaySel.' },
    { ram: '0x800527B8', target: 'SLUS_010.66', patch: 'jal 0x800E27E0 (Tramp_BailSfx)', desc: 'Rotação round-robin dos 9 gritos de queda (ou 8 quedas Crash 3 no Slot 20).' },
    { ram: '0x80054154', target: 'SLUS_010.66', patch: 'Hook_CdWadCrashIntercept', desc: 'Redireciona assets exclusivos (crash_it.psx, cr_*.psx) isolados 100% para Slot 20 Crash B.' },
    { ram: '0x8005BAC4..BB1C', target: 'SLUS_010.66', patch: '5 words em Font_CharToGlyph', desc: 'Mapeia acentos PT-BR (á, ã, ç, é, ê, í, ó) para glifos 85..93 de s2bio.fnt.' },
    { ram: '0x80036858', target: 'SLUS_010.66', patch: 'Entry_CrashGoalPickupGuard', desc: 'Som simultâneo de impacto de caixa + reação do skatista sem travar (0 CdReads).' },
    { ram: '0x800368D4 / 6914 / 6954', target: 'SLUS_010.66', patch: 'Hook_CollectCash (3×)', desc: 'Acumula dinheiro por jogo em g_GameCash[gameIdx][skaterIdx] + SFX zero-stall.' },
    { ram: '0x8003CB48', target: 'SLUS_010.66', patch: 'Entry_FrameTick (60 Hz)', desc: 'Alimenta streamer SPU Ping-Pong 2 KB, ASYNC_VOICE, MenuPreload e Quad-XA MusicTickDual.' },
    { ram: '0x8007D9E8 / DFA8 / 3CC44 / 3CC84', target: 'SLUS_010.66', patch: 'Podium & PostRun Movie/Credits Dispatcher', desc: 'Isola vídeos pós-3ª medalha (T1PROS/T1BAILS, Skater/80sTony/BAILS02, T3PROS/T3BAILS), libera g_LevelPsx/LulaoCache e transiciona para State 18 (Créditos) → State 0 (Roda Gigante).' },
    { ram: '0x80083400 / 83414 / 829B8', target: 'SLUS_010.66', patch: 'HookCreditsLoadPre / Run / MainMenuReturn', desc: 'Seleciona créditos e música por campanha (t1cred.txt+THPS1MUS.XA, credits.txt+COMPILED.XA, t3cred.txt+THPS3MUS.XA) e retorna à Roda Gigante (State 0) ou Options (State 17).' },
    { ram: '0x80022E2C', target: 'SLUS_010.66', patch: 'Entry_CompLoadBmp39', desc: 'Carrega telas oficiais de competição t1comp0..2.bmp (THPS1) e t3comp0..2.bmp (THPS3).' },
    { ram: '0x8004E33C', target: 'SLUS_010.66', patch: 'Fix ClearScreen (0 black clear)', desc: 'Elimina 100% da tela preta momentânea nas transições de menu.' },
    { ram: 'playsel.bin +0x0F8C / +0x634C / +0x6468', target: 'CD.WAD[61]', patch: 'PlaySel L1/R1 Medal Tab & Per-Game Cash', desc: 'Seletor cíclico L1/R1 sem bounce iniciando em THPS1 ("THPS1 n/3" ↔ "THPS2 n/3" ↔ "THPS3 n/3"), medalhas e Career Total isolados por jogo nos 21 skatistas (1P/2P).' },
    { ram: 'levelsel.bin / equipsel.bin / options.bin / credits.bin', target: 'CD.WAD overlays', patch: '39 Fases + 4 Camadas + Cinematics uType 7..10', desc: 'Menu em 4 camadas (THPS1, THPS2, THPS3, Especiais Crash 3), Pool Modulo-13, desbloqueio isolado por campanha e Options → Movies → Cinematics com 39 entradas.' },
  ];

  const restoredOpcodes = [
    { ram: '0x80016848', slusOff: '0x007048', bad: '2402012C (300)', fixed: '24020078 (li $v0, 120)', func: 'Vector3_Scale (0x8005566C) — raycast de colisão (evitava clipping 2,5×)' },
    { ram: '0x80018EE0', slusOff: '0x0096E0', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'FixedPoint_Mul12 — pos.x do skatista no estado 5 (evitava teleporte)' },
    { ram: '0x80018EE4', slusOff: '0x0096E4', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'FixedPoint_Mul12 — pos.y do skatista no estado 5' },
    { ram: '0x80018F54', slusOff: '0x009754', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'FixedPoint_Mul12 — pos.z do skatista no estado 6' },
    { ram: '0x8006237C', slusOff: '0x052B7C', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'SFX_Play (0x800526B4) — tocava ID 300 em vez de 120' },
    { ram: '0x8006BC2C', slusOff: '0x05C42C', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'g_PadManager (0x800C08FC) — hold do controle (2s → 5s)' },
    { ram: '0x8007E880', slusOff: '0x06F080', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'Font_SetScale (0x80034CE0) — estourava escala de fonte 2,5×' },
    { ram: '0x8008238C', slusOff: '0x072B8C', bad: '2404012C (300)', fixed: '24040078 (li $a0, 120)', func: 'Mem_New (0x80084ABC) — tamanho de alocação C++ na heap' },
  ];

  // Parse ghidra_apply_symbols.py for all mapped Ghidra symbols
  const ghidraPy = fs.readFileSync(path.join(ROOT, 'tools', 'ghidra_apply_symbols.py'), 'utf8');
  const ghidraSymbols = [];
  for (const m of ghidraPy.matchAll(/\(\s*(0x[0-9A-Fa-f]+)\s*,\s*["']([^"']+)["']\s*(?:,\s*["']([^"']*)["'])?\s*\)/g)) {
    const ramNum = parseInt(m[1], 16) >>> 0;
    ghidraSymbols.push({
      ram: hex(ramNum),
      slusOff: ramNum >= 0x80010000 && ramNum < 0x800E2800 ? hex(ramToOff(ramNum), 6) : '—',
      name: m[2],
      comment: m[3] || '',
    });
  }

  // THPS1 669 catalog summary
  const thps1CatalogEntries = thps1FullCat && Array.isArray(thps1FullCat.wad_files)
    ? thps1FullCat.wad_files.map((e, idx) => ({
      idx: e.index ?? idx,
      name: e.name || e.filename || '?',
      category: e.category || e.type || 'DATA',
      offsetHex: typeof e.offset === 'number' ? hex(e.offset) : (e.offsetHex || '—'),
      size: e.size || 0,
    }))
    : (thps1FullCat && Array.isArray(thps1FullCat.files) ? thps1FullCat.files : []);

  writeJson(path.join(DATA_DIR, 'offsets_master.json'), {
    slusHeader: {
      magic: 'PS-X EXE',
      pc0: hex(slusMod.readUInt32LE(0x10)),
      tAddr: hex(slusMod.readUInt32LE(0x18)),
      tSize: hex(slusMod.readUInt32LE(0x1C)),
      tSizeBytes: slusMod.readUInt32LE(0x1C),
      sAddr: hex(slusMod.readUInt32LE(0x30)),
      fileBytes: slusMod.length,
      license: slusMod.subarray(0x4C, slusMod.indexOf(0, 0x4C)).toString('ascii'),
    },
    ramRegions,
    residentArena,
    mipsHooks,
    restoredOpcodes,
    ghidraSymbols,
    iso: {
      totalFiles: isoInfo.files.length,
      totalSectors: isoInfo.totalSectors,
      totalBytes: isoInfo.totalBytes,
      files: isoInfo.files,
    },
    cdHedCount: wadEntries.length,
    cdHedEntries: wadEntries.map(e => ({
      idx: e.idx, hashHex: e.hashHex, type: e.type, offsetHex: e.offsetHex,
      isoLba: wadLba + Math.floor(e.offset / 2048), size: e.size, sectors: e.sectors, name: e.name, resolved: e.resolved,
    })),
    preArchives,
    thps1Wad: {
      isoLba: thps1WadLba,
      totalFiles: thps1Manifest.totalFiles,
      totalBytes: thps1Manifest.totalBytes,
      totalSectors: thps1Manifest.totalSectors,
      entries: (thps1Manifest.entries || []).map((e, i) => ({
        idx: i, name: e.name, hashHex: e.hashHex, relOffsetHex: hex(e.relOffset),
        isoLba: thps1WadLba + Math.floor(e.relOffset / 2048), size: e.size, sectors: e.sectors,
      })),
    },
    thps3Wad: thps3Manifest ? {
      isoLba: thps3WadLba,
      totalFiles: thps3Manifest.totalFiles,
      totalBytes: thps3Manifest.totalBytes,
      totalSectors: thps3Manifest.totalSectors,
      entries: (thps3Manifest.entries || []).map((e, i) => ({
        idx: i, name: e.name, hashHex: e.hashHex, relOffsetHex: hex(e.relOffset),
        isoLba: thps3WadLba + Math.floor(e.relOffset / 2048), size: e.size, sectors: e.sectors,
      })),
    } : null,
    thps1OriginalCount: thps1CatalogEntries.length,
    thps1OriginalFiles: thps1CatalogEntries,
  });

  // =========================================================================
  // 5. SUMMARY & PROJECT OVERVIEW (summary.json)
  // =========================================================================
  console.log('  [5/5] Gerando summary.json (KPIs, Auditoria 10/10, Scripts e Historia Original)...');
  const chdPath = path.join(BUILD_DIR, 'THPS2_MOD.chd');
  const chdBytes = fs.existsSync(chdPath) ? fs.statSync(chdPath).size : 0;

  const toolScripts = fs.readdirSync(path.join(ROOT, 'tools'))
    .filter(f => /\.(js|py|xml)$/i.test(f))
    .sort()
    .map(f => ({ name: f, bytes: fs.statSync(path.join(ROOT, 'tools', f)).size }));

  const thps1MusPath = path.join(BUILD_DIR, 'thps1_music_manifest.json');
  const thps1MusManifest = fs.existsSync(thps1MusPath) ? JSON.parse(fs.readFileSync(thps1MusPath, 'utf8')) : null;

  const auditStages = [
    { stage: 1, target: 'SLUS_010.66 (Header & MIPS)', detail: '864.256 B, assinatura NTSC-U +0x4C, 1.339/1.339 palavras cirúrgicas, 0 diffs inesperados, ausência de 0x0000FFF8 em 0x8005F320.' },
    { stage: 2, target: 'Strings, printf & s2bio.fnt', detail: 'Todas as strings modificadas dentro dos slots NUL, especificadores printf idênticos e glifos PT-BR 4bpp validados.' },
    { stage: 3, target: 'CD.HED & CD.WAD (1.531 entradas)', detail: '1.472/1.472 itens THPS2 com 0 deslocamento, zona fechada THPS1 [1127..1185], 12/12 overlays & tricks.bin/.PRE bit-a-bit.' },
    { stage: 4, target: 'Retratos s2face*.bmp & options.pre', detail: 'Validação cruzada dinâmica contra SLUS_010.66 + proteção de s2face7.bmp (Bucky Lasek) 100% Redump.' },
    { stage: 5, target: '28+ Modelos 3D .PSX & Mundo 3D', detail: '7 skatistas customizados + Crash B. v3 + items.psx + crash_it.psx + thps3_it.psx + 40 personagens 3D andando.' },
    { stage: 6, target: 'ISO-9660, VOICES.DAT, WADs & Quad-XA', detail: '48/48 Redump + VOICES.DAT (45 set. residentes) + THPS1.WAD + THPS3.WAD (104 arqs) + CRASHMUS.XA + THPS3MUS.XA + THPS1MUS.XA + 4 vídeos .STR.' },
    { stage: 7, target: 'Licença NTSC-U & .CUE', detail: '16/16 setores de licença (LBA 0..15) idênticos ao Redump + cue sheet MODE2/2352 válido.' },
    { stage: 8, target: '24 Vídeos .STR (MDEC + XA)', detail: '20 THPS2 + 4 Campanhas (T1PROS, T1BAILS, T3PROS, T3BAILS) em 320×240 MDEC v2, File=1 Ch=1, encodedFrames >= num_frames, 0 EOF prematuro.' },
    { stage: 9, target: '4 Containers CD-XA (67 faixas)', detail: 'COMPILED.XA (105.952 set.), CRASHMUS.XA (29.632 set.), THPS3MUS.XA (36.928 set.) e THPS1MUS.XA (18.976 set.) com 0 cabeçalhos ADPCM corrompidos.' },
    { stage: 10, target: `Todos os ${isoInfo.totalSectors.toLocaleString('pt-BR')} Setores da ISO`, detail: `Sync 00 FF..FF 00, endereçamento BCD MSF (< 449.500), Mode 2, Subheaders e EDC Form 1/Form 2 em ${(isoInfo.totalBytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MiB.` },
  ];

  writeJson(path.join(DATA_DIR, 'summary.json'), {
    generatedAt: new Date().toISOString(),
    projectTitle: "Tony Hawk's Pro Skater 2 (PS1 / SLUS-01066) — Enciclopédia Forense, Engenharia Reversa & Mod v2.0",
    repoUrl: 'https://github.com/WagnerxOliveira/Tony_Hawk-s_Pro_Skater_2_Mod_PSX',
    releaseUrl: 'https://github.com/WagnerxOliveira/Tony_Hawk-s_Pro_Skater_2_Mod_PSX/releases/latest',
    kpis: {
      isoFiles: isoInfo.files.length,
      isoSectors: isoInfo.totalSectors,
      isoBytes: isoInfo.totalBytes,
      chdBytes,
      cdHedEntries: wadEntries.length,
      skatersTotal: characters.length,
      skatersCustom: 7,
      skatersBrandNew: 1,
      levelsTotal: levels.length,
      residentSectors: (voicesManifest.residentSectors || 30) + (thps3Manifest ? THPS3_ADDR.ExtSectors : 0),
      newHeapStart: thps3Manifest ? hex(THPS3_ADDR.NewHeapStart) : '0x800F1800',
      crash3Songs: crashMusManifest.tracks.length,
      thps3Songs: thps3MusManifest ? thps3MusManifest.tracks.length : 0,
      thps1Songs: thps1MusManifest ? thps1MusManifest.tracks.length : 0,
      campaignVideos: 4,
      thps3Gaps: thps3Manifest ? thps3Manifest.totalGaps : 0,
      playSelVoices: voicesManifest.totalClips,
      docsCount: 29,
      auditScore: '10/10 PASSED',
    },
    patchManifest,
    auditStages,
    toolScripts,
    ps1Hardware: [
      { component: 'CPU (MIPS R3000A)', spec: '33,8688 MHz · 32-bit Little-Endian · sem FPU', impact: 'Matemática 3D inteira em ponto fixo (4096 = 1.0). Cada instrução MIPS ocupa 4 bytes.' },
      { component: 'Main RAM', spec: '2 MB (0x80000000..0x801FFFFF)', impact: 'SLUS_010.66 + 45 setores residentes (0x800E2800..0x800F8FFF) + Heap 1.052 KB (0x800F9000+).' },
      { component: 'GPU + GTE + VRAM', spec: '1 MB VRAM (1024×512 16-bit) · Sem Z-Buffer', impact: 'Texturas 4-bit (16c) / 8-bit (256c) BGR555 + Ordering Table manual (motivo de PGXP=false no DuckStation).' },
      { component: 'SPU (Chip de Som)', spec: '512 KB SPU RAM · 24 Vozes ADPCM 4-bit', impact: 'Bancos .VAB chegam a 516,9 KB / 520,2 KB úteis! Vozes 0..22 = SFX/Gritos; Voz 23 = Streamer dedicado do Mod.' },
      { component: 'CD-ROM 2× + CD-XA', spec: '150 setores/s · 2048 B (Form 1) / 2336 B (Form 2)', impact: 'Streaming simultâneo de áudio XA (COMPILED.XA, THPS1MUS.XA, CRASHMUS.XA e THPS3MUS.XA) e 24 vídeos MDEC (.STR) dentro de 443.916 setores.' },
    ],
    originalGameHistory: {
      releaseYear: 2000,
      developer: 'Neversoft Entertainment',
      publisher: 'Activision',
      sdk: 'Sony Psy-Q SDK (PlayStation 1 — NTSC-U SLUS-01066)',
      metacritic: '98/100 (um dos jogos mais bem avaliados da história dos videogames)',
      overview: [
        "Lançado em setembro de 2000 para o PlayStation 1, Tony Hawk's Pro Skater 2 consolidou e elevou em todos os aspectos a fórmula criada pela Neversoft apenas um ano antes em THPS1 (SLUS-00860). Em menos de 12 meses de ciclo, o estúdio extraiu o limite absoluto do MIPS R3000A de 33,8 MHz e dos 2 MB de RAM do console.",
        "A grande revolução de jogabilidade foi a introdução do Manual (↑↓ / ↓↑), permitindo conectar sequências de vert, street e grinds em combos praticamente infinitos — mudando para sempre o gênero de esportes radicais. Somaram-se a isso o sistema de economia em dinheiro ($Cash) para evoluir os 10 atributos físicos, comprar manobras e desbloquear shapes, o modo Create-A-Skater, o completo Park Editor (com 50 pistas pré-fabricadas em park0..49.prk) e a expansão para 10 objetivos por fase.",
        "Do ponto de vista de engenharia de software PS1, a Neversoft construiu uma arquitetura brilhante: empacotou 1.531 arquivos sem nomes legíveis em CD.HED/CD.WAD indexados por hash proprietário (0x80053F10), particionou todas as telas de menu em 15 overlays MIPS relocáveis (.BIN/.REL) para preservar a preciosa Heap de Gameplay, criou a linguagem de triggers _TRG v2.0 para rails/gaps/coletáveis, escreveu o rasterizador em assembly M3dAsm (subdividindo polígonos próximos na CPU para conter a distorção afim do PS1) e ainda acomodou no mesmo CD de 748 MB uma demo jogável completa de Mat Hoffman's Pro BMX (pasta BMX\\).",
        "Sua trilha sonora de 15 faixas em CD-XA 37.800 Hz Estéreo — reunindo Rage Against the Machine, Millencolin, Bad Religion, Papa Roach, Lagwagon, Anthrax & Chuck D, Powerman 5000, Fu Manchu, Dub Pistols e Mos Def — tornou-se um marco cultural da geração PlayStation, acompanhada pelos vídeos reais em MDEC v2 (X\\*.STR) de cada skatista profissional e pelos icônicos convidados secretos Spider-Man, Officer Dick e Private Carrera.",
      ],
      milestones: [
        { year: '1999', title: 'THPS1 (SLUS-00860)', desc: 'Neversoft lança o primeiro título com 9 fases clássicas (Warehouse a Roswell), todas hoje integradas e jogáveis dentro do nosso THPS2 Mod v2.0!' },
        { year: '2000', title: 'Lançamento THPS2 (SLUS-01066)', desc: 'Manual, Cash, Park Editor, Create-A-Skater, 15 músicas em COMPILED.XA, 20 slots de skatistas e demo de Mat Hoffman\'s Pro BMX.' },
        { year: 'v1.0', title: 'Engenharia Reversa Completa do Cofre', desc: 'Descoberta de Neversoft_HashFilename @ 0x80053F10, mapeamento dos 1.531 itens CD.HED/CD.WAD, 14 .PRE e criação dos mapas técnicos.' },
        { year: 'v1.1–v1.2', title: 'Bugfix Forense & Cinema Brasileiro', desc: 'Restauração de 8 opcodes corrompidos em SLUS_010.66, pipeline cirúrgico de 20 vídeos .STR e auditoria de 10 estágios + patch legal .xdelta.' },
        { year: 'v2.0', title: 'Trilogia Unificada (39 Fases, 3 Campanhas Isoladas, 21 Skatistas, 67 Músicas & 24 Vídeos)', desc: 'THPS1 + THPS2 + THPS3 completos com progresso, medalhas (L1/R1 em PlaySel), vídeos (T1/T3 Pros & Bails) e créditos independentes, além das 10 Fases Especiais de Crash 3 e Slot 20 Crash B.' },
      ],
    },
  });

  console.log(`  [OK] Core data extraido: ${characters.length} skatistas, ${levels.length} fases, ${tricks.length} manobras, ${stringTable.length} strings, ${wadEntries.length} entradas CD.HED, ${isoInfo.files.length} arquivos ISO.`);
  return { characters: characters.length, levels: levels.length, tricks: tricks.length };
}

if (require.main === module) runExtractCoreData();
module.exports = { runExtractCoreData, parseTrgFull };
