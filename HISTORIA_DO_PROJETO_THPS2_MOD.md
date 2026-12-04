# 📖 A História Completa do Projeto THPS2 PSX Mod (`SLUS-01066`)

> **Um guia narrativo, passo a passo e extremamente didático de engenharia reversa no PlayStation 1:** como pegamos um clássico de 2000 sem código-fonte, abrimos cada camada do seu disco, da sua memória e do seu chip de som, e construímos um mod brasileiro completo — do primeiro byte decifrado até coletáveis 3D esculpidos sob medida e um motor MIPS rodando a 60 FPS travados.

---

## 🧭 Antes de Começar: Entendendo o "Tabuleiro" do PlayStation 1

Para entender a magia — e os desafios — de tudo o que construímos neste projeto, vale visualizar as restrições reais do hardware do **PlayStation 1 (PS1)** onde *Tony Hawk's Pro Skater 2* (NTSC-U, código `SLUS-01066`, lançado pela Neversoft/Activision em 2000) foi projetado para rodar:

| Componente do PS1 | Limite Real de Hardware | O que isso significa na prática para um Mod? |
| :--- | :--- | :--- |
| **CPU (MIPS R3000A)** | `33,8688 MHz`, 32 bits, sem ponto flutuante (FPU) | Toda a matemática 3D usa inteiros em ponto fixo (`4096 = 1.0`). Cada instrução de máquina ocupa exatamente **4 bytes**. |
| **Main RAM** | Apenas **2 MB** (`0x80000000..0x801FFFFF`) | O executável, os menus, a fase inteira, os skatistas, a física e os buffers de áudio disputam cada kilobyte. Qualquer exagero causa *Out-Of-Memory* (OOM). |
| **GPU + GTE + VRAM** | **1 MB** de VRAM (`1024×512` em 16-bit), **sem Z-Buffer** | As texturas (4-bit de 16 cores ou 8-bit de 256 cores) e paletas (CLUT) dividem esse 1 MB. A profundidade dos polígonos é ordenada manualmente por uma *Ordering Table*. |
| **SPU (Chip de Som)** | **512 KB** de SPU RAM, 24 vozes ADPCM 4-bit | Os efeitos sonoros globais + os efeitos da fase já consomem até **516.944 bytes de 520.176 bytes úteis** — deixando apenas **3,1 KB livres** nas fases pesadas! |
| **Drive de CD-ROM 2×** | Leitura em setores de **2.048 bytes** (~300 KB/s) | Se você mover um único arquivo de lugar sem critério ou tentar ler o CD no meio de uma manobra, a música trava e o jogo congela por mais de 1 segundo. |

```mermaid
flowchart LR
    CD["💿 Disco PS1 (715 MB)<br/>48 arquivos Redump + VOICES.DAT"] --> RAM["🧠 Main RAM (2 MB)<br/>SLUS_010.66 + MODCODE + Fase + Heap"]
    RAM --> GTE["📐 GTE + GPU (1 MB VRAM)<br/>Modelos 3D .PSX + Texturas BGR555"]
    RAM --> SPU["🔊 SPU (512 KB RAM / 24 Vozes)<br/>Vozes 0..22: SFX/Gritos | Voz 23: Falas"]
    CD --> XA["🎵 CD-XA Streaming Direto<br/>COMPILED.XA (Música) & .STR (Vídeos)"]
```

Modificar um jogo assim **sem ter o código-fonte original em C** exige trabalhar como um relojoeiro-cirurgião: primeiro mapeamos o mecanismo inteiro, descobrimos as leis invisíveis da engine da Neversoft e só então fazemos intervenções cirúrgicas, 100% automatizadas, reproduzíveis e verificadas por auditoria forense e emulação ao vivo.

A seguir, vamos percorrer **toda essa jornada em ordem cronológica**, capítulo por capítulo.

---

## Capítulo 1 — Abrindo o Cofre da Neversoft (`CD.HED`, `CD.WAD` e o Hash `0x80053F10`)

Tudo começou com a imagem limpa e verificada (padrão *Redump*) de *Tony Hawk's Pro Skater 2 (USA)*: **`748.037.136 bytes`** (`318.043` setores). Ao abrir o disco, encontramos **48 arquivos**, mas quase todo o conteúdo do jogo — fases, skatistas, manobras, fontes, texturas, menus e efeitos sonoros — estava trancado dentro de um único gigante de centenas de megabytes chamado **`CD.WAD`**, acompanhado por um índice minúsculo chamado **`CD.HED`**.

### O primeiro grande enigma: arquivos sem nome!
Quando abrimos o `CD.HED` no editor hexadecimal, tivemos a primeira surpresa: **ele não guarda os nomes dos arquivos!** Cada uma das **1.531 entradas** do `CD.HED` tem apenas 12 bytes:
- `4 bytes`: um **hash numérico** de 32 bits (uma "impressão digital" do nome),
- `4 bytes`: o **offset** (posição exata em bytes dentro do `CD.WAD`, sempre múltiplo de `2.048`),
- `4 bytes`: o **tamanho** real em bytes.

Para saber o que era cada um dos 1.531 arquivos, fizemos duas frentes complementares:
1. **Censo de *Magic Numbers*:** examinamos os primeiros bytes de cada bloco extraído para classificar `.PSX` (modelos 3D/texturas), `.VAB`/`.SFX` (áudio), `.TRG` (gatilhos e posições das fases), `.BMP` (retratos), `.FNT` (fontes), `.BIN` (overlays de código) e `.PRE` (pacotes compactados internos).
2. **Engenharia reversa do executável `SLUS_010.66` no Ghidra:** localizamos a função exata `Neversoft_HashFilename @ RAM 0x80053F10` (`tolower` + rotação `rol32` + polinômio `0xEDB88320`). Com ela, conseguimos resolver automaticamente mais de **1.161 nomes reais** e escrever nossa ferramenta própria de desempacotamento e reempacotamento bit-a-bit: [`Scripts/thps2_wad.js`](Scripts/thps2_wad.js).

> 💡 **A Regra de Ouro que nasceu aqui ("Zero Deslocamento de Offsets"):**
> Como cada entrada do `CD.WAD` ocupa blocos inteiros de `2.048 bytes` (1 setor de CD), quase todo arquivo tem uma pequena "folga" no final do seu último setor. Se modificarmos um modelo ou textura mantendo-o dentro da mesma quantidade de setores originais, **nenhum dos outros 1.530 arquivos muda de posição**! Isso evita quebrar ponteiros internos e mantém o patch delta `.xdelta` minúsculo e ultra-estável.

A partir desse mapeamento, construímos uma **Enciclopédia Técnica completa** (`Docs/MAPA_01` até `MAPA_13`) documentando cada tabela crítica do jogo: `g_SkaterTable` (20 skatistas), `g_LevelTable` (11 fases e seus 10 objetivos), `g_MovieTable` (35 entradas de vídeo), `g_StringTable` (1.387 textos), `tricks.bin` (todas as manobras) e os 15 overlays `.BIN`.

---

## Capítulo 2 — Resgatando Bugs no Código Original e Criando o Escudo de 10 Estágios

Antes de construir recursos avançados, aplicamos uma disciplina de engenharia de produção: **garantir que a fundação estivesse 100% íntegra e segura**.

Durante a análise binária profunda de `SLUS_010.66`, encontramos e corrigimos defeitos críticos herdados de edições anteriores:
- **8 instruções MIPS corrompidas** (incluindo uma instrução inválida `0x0000FFF8` em `RAM 0x8005F320` num backup antigo — que passou a ser permanentemente proibido nas regras do projeto!),
- **Header `PS-X EXE` NTSC-U (`+0x4C`)** restaurado à assinatura original exata,
- **Bugs de texto/fonte (`char 0xE3`)** e **EOF prematuro** em vídeos `.STR`,
- **Ordem exata de LBAs Redump (48/48 arquivos)** + os **16 setores originais de licença NTSC-U** preservados em `Scripts/build_iso.js`,
- **Perfil otimizado de emulação (`SLUS-01066.ini`)** para o DuckStation (desativando *PGXP Depth Buffer* e *Widescreen Hack*, que faziam rampas e skatistas desaparecerem na *Ordering Table* do PS1, e configurando `MaxQueuedFrames = 2` para zero *input lag*), além de um guia completo para eliminar desconexões de controle DualShock 4 Bluetooth (`HidHide` + `DS4Windows` a 4 ms).

### O Escudo de Qualidade: Auditoria Forense de 10 Estágios + Distribuição Legal `.xdelta`
Criamos dois pilares que acompanham **cada única alteração** do projeto até hoje:
1. **`Scripts/audit_game.js` (Auditoria Forense de 10 Estágios):** a cada build, o script varre **todos os 319.066 setores (`715,7 MB`)** da ISO compilada verificando: código MIPS palavra por palavra, fronteiras de todas as strings e especificadores `printf`, todas as 1.531 entradas do `CD.HED`/`CD.WAD`, sincronismo de `options.pre` e `player.pre`, integridade 3D e costuras dos modelos `.PSX`, os 20 vídeos `.STR`, os 105.952 setores de música `COMPILED.XA`, os setores de licença e cada checksum EDC/MSF de CD-ROM Mode 2!
2. **`Scripts/sync_and_release.js` (Pipeline Automatizado + Patch `.xdelta`):** respeitando integralmente direitos autorais, **nunca** subimos a ISO comercial para o GitHub. Em vez disso, geramos automaticamente um **patch binário delta (`THPS2_MOD_NTSC-U.xdelta`)** verificado por *round-trip SHA-256* (aplicamos o patch de volta sobre o `.bin` original e conferimos que o resultado é 100% idêntico byte a byte!), empacotamos um instalador de arrastar-e-soltar (`Aplicar_Patch_THPS2.bat`) e sincronizamos Git + GitHub Release em um único comando.

---

## Capítulo 3 — Cinema, Trilha Sonora e o Truque do Setor 60 (Vídeos `.STR`, `COMPILED.XA` e Boot Aleatório)

O próximo grande marco foi dar uma cara brasileira completa às mídias audiovisuais do jogo:
- **Trilha Sonora (`COMPILED.XA`):** 105.952 setores de áudio ADPCM divididos em **8 canais intercalados** (13.244 setores por canal), decodificados, substituídos e validados setor a setor sem nenhum cabeçalho corrompido.
- **20 Vídeos Customizados (`.STR`):** no PS1, vídeos são fluxos *MDEC v2* (`320×240`) intercalados no próprio setor Mode 2 Form 2 com áudio XA (`File=1, Channel=1`). Descobrimos um detalhe crucial: 6 vídeos (`INTRO`, `LOGO`, `OD`, `PC`, `SM`, `MS`) usam áudio **37.800 Hz Estéreo**, enquanto os outros 14 usam **18.900 Hz Mono**, e o número de quadros codificados precisa sempre respeitar `num_frames` em `g_MovieTable @ 0x800C1CB4` — caso contrário o jogo congela no fim do vídeo! Automatizamos toda essa engenharia em `Scripts/replace_videos.js` e `Scripts/psx_media.js`.

### O Desafio do Boot Aleatório Persistente (`BootRand_PlaySlot`)
Queríamos que, toda vez que o jogador ligasse o videogame (ou reiniciasse o emulador), os 3 vídeos de abertura (**Activision**, **Neversoft** e **Intro**) sorteassem **3 vídeos diferentes** dentre os 20 vídeos customizados do disco — **sem** alterar os vídeos de final de carreira e **respeitando a duração exata original** (`208` frames = `13,87s` no Activision, `266` frames = `17,73s` no Neversoft e `≤1486` frames na Intro)!

Mas surgiu um problema clássico de emuladores: **em todo boot frio (`-fastboot`), os timers de hardware do PS1 começam praticamente no mesmo valor!** Se você sortear só com o relógio interno, o jogo quase sempre escolhe o mesmo vídeo.

**A solução genial em Assembly MIPS (`MODCODE @ 0x800E2800`):**
- Combinamos os contadores de hardware do PS1 com um **contador persistente salvo no Setor 60 (`0x3C`) do Memory Card** (uma região segura fora dos blocos de *save* do usuário), somado a um algoritmo de embaralhamento sem repetição entre os 3 slots.
- Criamos um **49º arquivo no final da ISO**, chamado **`VOICES.DAT` (`LBA 317893`)**, cujo setor inicial carrega nosso motor residente MIPS direto para a Main RAM (`0x800E2800..0x800E57FF`) no boot (`Mod_BootInit @ 0x800E2680`), empurrando o início da Heap dinâmica do THPS2 (`HeapStartPtr @ 0x800E2674` e `InitHeap @ 0x800A2950`) de forma totalmente limpa para `0x800E5800`!

---

## Capítulo 4 — Escultura 3D no PS1: Os 7 Skatistas Personalizados (28 Modelos `.PSX` + 7 Retratos)

Personalizar um personagem 3D de PlayStation 1 não é "trocar uma imagem de textura" — é operar diretamente na geometria e no esqueleto binário dos arquivos `.PSX` (cada skatista tem **4 arquivos**: *Style A Hi-LOD*, *Style A Lo-LOD*, *Style B Hi-LOD* e *Style B Lo-LOD* = **28 modelos `.PSX`** no total!).

### As 5 Leis Ocultas da Engenharia 3D do THPS2 que Descobrimos
1. **A Lei das Costuras Esqueletais (`w = 0, 1, 2`):** cada vértice de uma malha `.PSX` carrega um peso `w`. Vértices com `w = 0` são livres para esculpir; vértices com `w = 2` são **costuras rígidas** que conectam a cabeça ao pescoço ou o torso à cintura. Se você mover um vértice `w = 2`, a cabeça do skatista literalmente se descola do corpo durante um *Ollie*!
2. **A Armadilha do Espelho da GTE (`flipX`):** os mapeamentos UV dos torsos no THPS2 espelham horizontalmente o eixo `U`. Sem espelhar o texto antes de pintar a textura (`flipX: true`), palavras como `"UBER"`, `"LACTA"` ou `"POLICJA"` apareciam invertidas no peito do skatista!
3. **A Regra Anti-`0x0000` em CLUTs:** na GPU do PS1, uma cor `0x0000` na paleta pode virar pixel transparente (abrindo "buracos invisíveis" no rosto ou na roupa). Nossa biblioteca compartilhada [`Scripts/psx_skater_lib.js`](Scripts/psx_skater_lib.js) garante quantização BGR555 (8-bit de 256 cores e 4-bit *nibble-packed* de 16 cores) que substitui preto puro por `0x8421` (`RGB 1,1,1`) quando opaco.
4. **O Bug Histórico `Slot ≠ s2faceN.bmp`:** os retratos do mural de seleção (`s2face*.bmp`, exatamente `4.088 B` cada, sincronizados em `CD.WAD` e dentro de `options.pre`) **não seguem a ordem numérica dos slots**, mas sim a ordem alfabética original dos skatistas da Neversoft! Ao descobrir isso, corrigimos o mapeamento exato (resgatando o **Bucky Lasek** original em `s2face7.bmp`!) e colocamos validação cruzada automática na auditoria.
5. **Invariante de Normais (`nN === nV + nF`) ao Injetar Nova Geometria 3D:** ao criar peças 3D verdadeiramente novas (não apenas mover vértices existentes!), descobrimos que as malhas de torso do THPS2 exigem exatamente `nV + nF` normais e que todos os ponteiros subsequentes (`ptrMeta`, `meshOffs`, `texOffs`, `obj.ptrRgbs`) precisam ser deslocados com precisão cirúrgica.

### Galeria dos 7 Skatistas Esculpidos

| Slot | Skatista (Base Original) | Style A | Style B | Escultura 3D & Destaques Cirúrgicos |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Silvio Santos** *(ex-Bob Burnquist)* | Terno azul-marinho 2 botões, gravata, lenço branco + **Microfone 3D Geométrico no Peito** | Camisa havaiana azul-royal (balão amarelo, palmeiras, hibiscos) + bermuda xadrez (sem proteções) | **Injeção de geometria 3D real em `Chest Mesh[8]`** (`+23` vértices, `+41` normais, `+18` polígonos `POLY_FT3/FT4` = globo metálico facetado + anel cromado + haste + presilha, cabendo nos mesmos setores!), remoção 3D do chapéu pescador e capacete + topete + **13 vozes** (`s2face1.bmp`). |
| **2** | **Lulao** *(ex-Steve Caballero)* | Terno azul-marinho + faixa presidencial verde-amarela | Uniforme de presidiário listrado | Escultura facial 3D + **barriguinha 3D anatômica** esculpida em `Pelvis`/`Stomach`/`Chest` + biografia PT-BR + **14 vozes** + Modo Carreira exclusivo (`s2face2.bmp`). |
| **3** | **Bolsonaro** *(ex-Kareem Campbell)* | Terno + faixa presidencial | Uniforme listrado `"171"` | Reconstrução simétrica do crânio (removendo boné/dreadlocks), cabelo curto 360° + **transplante cirúrgico do pescoço fino do Tony Hawk (`hawk2.psx`)** em `Chest Mesh[8]` + biografia PT-BR + **14 vozes** (`s2face3.bmp`). |
| **4** | **Wagner Oliver** *(ex-Rune Glifberg)* | Moletom bordô `"CIÊNCIA DA COMPUTAÇÃO"` + jeans claro | Uniforme tático policial `"POLICJA"` + calça cargo + coturnos | Remoção completa da viseira 3D original em `HEAD Mesh[15]` + suporte aos `palId` distintos entre Hi-LOD e Lo-LOD (`s2face4.bmp`). |
| **7** | **Francis Paulo** *(ex-Rodney Mullen)* | Raglan branca `"UBER"` + `"99"` + jeans 4-bit | Kimono Shinigami *Bleach* preto + hakama 4-bit | Nivelamento automático `+19°` CCW + recuperação de sombra na foto, cabelo volumoso 3D e texturas 4-bit 16 cores *nibble-packed* (`s2face9.bmp`). |
| **9** | **Valter Pacheco** *(ex-Andrew Reynolds)* | Camisa azul chambray manga longa (`64×64`) + calça social | Camiseta verde `"SAN MICHEL"` + jeans com cinto e crachá | Renomeação em 4 offsets preservando `\X\REYNOLDS.STR;1`, restauração automática (*inpainting*) de riscos na foto 3×4 + cabelo grisalho e bigode 3D (`s2face10.bmp`). |
| **10** | **Natan Oliver** *(ex-Geoff Rowley)* | Camiseta azul `"LACTA"` com cordão vermelho/crachá + relógio | Terno preto 2 botões com gravata vermelha e punhos brancos | Escultura facial 3D + cabelo + texturização limpa em ambos os estilos (`s2face11.bmp`). |

---

## Capítulo 5 — Ensinando Português ao PlayStation 1 (`s2bio.fnt` e 5 Palavras MIPS)

Quando fomos escrever as **32 linhas de biografias satíricas em português** para o **Lulão** e o **Bolsonaro** (16 linhas cada em `SLUS_010.66`), batemos numa parede clássica dos jogos NTSC-U: a fonte `s2bio.fnt` (`CD.WAD[458]` e espelhada dentro de `player.pre +0x14`) **não tinha acentos do português (`ã, ê, í, ó`)!** Escrever `"Lulão"` ou `"político"` fazia o jogo pular letras ou imprimir símbolos quebrados.

**A solução cirúrgica em [`Scripts/mod_skater_bios.js`](Scripts/mod_skater_bios.js):**
1. **Desmontamos `Font_CharToGlyph @ RAM 0x8005B9B4`** no executável e descobrimos 4 glifos europeus não usados no jogo NTSC-U (`œ, ä, ö, ü` → índices `90..93`).
2. **Patcheamos apenas 5 instruções MIPS in-place** (`0x8005BAC4/BAF4/BAFC/BB0C/BB1C`) remapeando esses 4 slots diretamente para os códigos Latin-1 **`ã (0xE3)`**, **`ê (0xEA)`**, **`í (0xED)`** e **`ó (0xF3)`** (mantendo `á`, `é` e o `ç` original da Neversoft!).
3. **Desenhamos pixel-a-pixel em 4bpp** os glifos acentuados na paleta oficial de `s2bio.fnt`, preservando o tamanho exato de **`4.468 bytes`** — zero mudança no `CD.HED` e português impecável na tela de seleção de skatistas!

---

## Capítulo 6 — A Revolução Sonora: 41 Vozes SPU, Ducking `-12 dB` e os 9 Gritos de Queda em 0 Bytes Extras

Com os personagens prontos, faltava dar **voz** e **personalidade sonora** ao jogo.

### 1. 41 Vozes Rotativas na Seleção de Skatistas + Ducking Automático (`-12 dB`)
- Convertemos **41 áudios reais** (`14` do Lulão, `14` do Bolsonaro e `13` do Silvio Santos) para **SPU-ADPCM 4-bit a `11.025 Hz` mono** e os empacotamos em `VOICES.DAT`.
- **Reserva de Hardware da Voz 23:** modificamos uma única instrução em `SLUS_010.66 @ 0x80053690` (`slti v0, v1, 23`) para que o alocador de efeitos sonoros do jogo nunca use a **Voz 23** da SPU — deixando-a 100% dedicada às falas dos skatistas!
- **Hooks no Overlay `playsel.bin` (`+0x3388` Scroll e `+0x100C` Confirm):** toda vez que você navega com Esquerda/Direita ou confirma com **X**, a fala toca instantaneamente com rotação sem repetição imediata.
- **Ducking Automático (`-12 dB`):** adicionamos `Hook_CdMix @ 0x80038950` + uma flag privada `g_InPlaySel @ 0x800E27DC` (que também corrigiu o bug do botão *"Continuar"* voltando à Roda Gigante!). Assim, na tela de seleção de skatistas a música de fundo abaixa suavemente para **25% (`-12 dB`)** para as falas brilharem, e volta imediatamente para **100%** ao entrar nas fases.

### 2. Os 9 Gritos Alternados de Queda (*Bail*) — O Milagre dos 0 Bytes Extras em SPU RAM
O pedido era claro: toda vez que o skatista cair no chão (*bail*), deve sair um dos **9 gritos** extraídos dos vídeos, **sempre alternando entre si** (nunca repetindo o mesmo grito em sequência).

Aqui encontramos um dos maiores desafios de engenharia de hardware do projeto:
- A SPU RAM do PS1 tem apenas `520.176 bytes` úteis.
- Na fase mais pesada do jogo (`WAD[538]` + `skate2g.vab`), o jogo original já ocupa **`516.944 bytes`** — sobravam míseros **`3.232 bytes` livres**! Se nossos 9 gritos aumentassem o `.VAB` em apenas 4 KB, o jogo corromperia o som ou travaria!

**A solução de engenharia DSP + MIPS (`Scripts/mod_bail_screams.js` + `Hook_BailSfx @ 0x800E3400`):**
- Extraímos os 9 gritos, aplicamos filtragem passa-banda vocal (`85 Hz–3,6 kHz`), normalização `-0,8 dBFS`, *fades* anti-clique e codificamos em **SPU-ADPCM 4-bit a `7.796 Hz` (`center=90`)**, compactando todos os 9 gritos juntos em **`26.512 bytes`** — **272 bytes a menos** que o espaço original ocupado pelos sons de queda no `Program 2` dos 3 bancos globais (`skate2.vab`, `skate2g.vab` e `skate2p.vab`)!
- Resultado: **0 bytes extras de SPU RAM** e tamanho bit-a-bit idêntico ao original Redump!
- Em `SFX_Play @ 0x800527B8`, nosso `Hook_BailSfx` intercepta qualquer evento de queda, aplica **rotação estrita *round-robin* (`0→1→2→...→8→0`)** e um **cooldown anti-sobreposição de 50 frames (`~0,83s`)** para que colisões múltiplas na mesma queda nunca disparem dois gritos ao mesmo tempo.

---

## Capítulo 7 — O Modo Carreira do Lulão e a Guerra Contra o Travamento de 1,11 Segundo (`LULAO_GPBANK`)

Este foi o capítulo mais desafiador de engenharia de sistemas em tempo real de todo o projeto.

### Ato 1 — Modo Carreira Satírico & "Roubei mais 50!"
Construímos uma tabela dinâmica residente **`LULAO_STRDATA @ 0x800E4800`** (hoje com **93 ponteiros**) controlada por `Lulao_SyncStrings @ 0x800E3800`:
- Quando o jogador escolhe **Lulão (`Slot 2`)**, a função salva os ponteiros originais na primeira execução e troca automaticamente **todos os nomes dos objetivos das 8 fases do Modo Carreira**, os textos de pódio, o rótulo de dinheiro no HUD (`"Roubei $50"`), os banners de coleta (**`"Roubei mais 50!"`**, **`"Roubei mais 100!"`**, **`"Roubei mais 250!"`**, **`"Zerei o BNDES da Fase!"`**) — e **restaura 100% dos textos originais** assim que outro skatista é escolhido!
- Interceptamos os 3 chamadores de coleta de dinheiro (`0x800368D4`, `0x80036914`, `0x80036954`) e todas as 5 rotas de fim de partida (*Time is up*, *Pause → End Run*, competições) para disparar uma fala aleatória engraçada do Lulão a cada nota coletada e ao encerrar a partida.

### Ato 2 — O Problema Real: 1.110 ms de Travamento!
Na primeira versão, quando o Lulão pegava uma nota de dinheiro durante a partida, o jogo **congelava por ~1,11 segundo (~66 frames travados!)**.

Por quê? Porque ler áudio direto do CD-ROM no meio da partida obrigava a interromper o streaming musical `COMPILED.XA` (`XA_Pause`), reposicionar o leitor óptico (`CdlSetloc` até `VOICES.DAT` lá no `LBA 317893`), fazer `CdRead` síncrono bloqueando a CPU e retomar o CD-XA depois!

### Ato 3 — A Solução Definitiva: Pré-Cache Adaptativo Zero-Stall em Main RAM (`LULAO_GPBANK`)
Eliminamos **100% do acesso ao CD-ROM durante gameplay ativo** com uma arquitetura digna de engenharia de consoles de ponta:

```mermaid
flowchart TD
    L["📥 Loading da Fase (1 única vez)<br/>Hook_GameplayStart"] --> S["🔍 LulaoCache_Load<br/>Inspeciona freeList[1] @ 0x800D7294<br/>Reserva 48 KB intocáveis para o motor"]
    S --> C["💾 Carrega 4 a 14 clipes de LULAO_GPBANK<br/>(6.890,625 Hz / pitch 0x0280 / -10 LUFS)<br/>direto para Main RAM (g_CacheBuf)"]
    C --> G["🛹 Gameplay a 60 FPS Travados<br/>0 CdRead • 0 XA_Pause • 0 Mem_Alloc"]
    G --> P["💵 Coleta de Dinheiro / Fim de Partida<br/>Sinaliza g_PendingVoiceMode (&lt; 0,0005 ms!)"]
    P --> F["⚡ Hook_FrameTick (60 Hz VBlank)<br/>Alimenta Ring Buffer SPU de 2 KB (0x7F400..0x7FBFF)<br/>na Voz 23 via DMA4 + Ducking -12 dB na música"]
    F --> E["🧹 Saída da Fase (Hook_GameplayExit)<br/>Para Voz 23 + Mem_Free (0 bytes de leak)"]
```

E quando testamos nas fases mais pesadas de memória (*NY City*, *Venice Beach*, *School II*, *The Bullring*, *Skate Heaven*), descobrimos um segundo desafio sutil: a margem livre da Heap nessas fases era muito mais apertada do que no Hangar, o que inicialmente fazia o guarda de memória pular o carregamento e deixar o Lulão mudo!
- Medimos empiricamente com o DuckStation GDB o **pico real de alocação pós-load (`MaxDelta = 34.368 B`)** em todas as 10 fases (incluindo HUD, Pause e Fim de Partida).
- Recalibramos a reserva intocável para **`48 KB` (`49.152 B` → `>= 14,4 KB` de margem segura em todas as fases!)**, encolhemos o buffer de staging para `1 KB`, e construímos o sub-banco compacto **`LULAO_GPBANK`** no final de `VOICES.DAT` (`146` setores em anel duplicado `2×`, falas limpas sem silêncio inicial/final, `<= 2,85s`, EQ vocal `+3 dB @ 2,2 kHz` e normalização **`-10 LUFS`** para soar alto e cristalino sobre a música!).
- Resultado comprovado ao vivo via leitura direta da SPU RAM (`0x7F400..0x7FBFF`) via DMA4 nas **9 fases simultaneamente**: **`4` a `14` clipes aleatórios carregados em TODAS as 10 fases**, **`0 ms` de travamento (`0` frames perdidos)**, música `COMPILED.XA` ininterrupta e áudio forte e nítido em cada nota coletada!

---

## Capítulo 8 — O Mistério das Manobras Impossíveis (`G6` Trick+Gap) e o `T-A-X-A-S` 3D Dinâmico

Com o Modo Carreira do Lulão voando a 60 FPS, o teste prático em gameplay revelou um bug fascinante: **os objetivos de "Manobra + Gap" (`G6`, `type = 5`) — como *50-50 Joey's Sculpture* em NY City ou *Tailslide the Venice Ledge* em Venice Beach — não completavam com o Lulão!**

### A Descoberta Cirúrgica em `0x800662AC`
Desmontando o verificador de objetivos (`0x80066274..0x800662EC`), descobrimos a causa exata:
- Para objetivos `type == 5`, o motor do THPS2 usa o campo `SGoal[6].paramStr` (`+0x08`) **como string de busca lógica**, executando `strcasestr(nomeDaManobraExecutada, paramStr)` (`jal 0x8006E4BC`) contra os nomes em inglês de `tricks.bin` (`WAD[11]`)!
- Quando havíamos traduzido/zoado esse campo interno (`paramStr`) no Lulão (e até um resquício legado no próprio `SLUS_010.66 @ 0x800D50F8` que havia trocado `"Kickflip"` por `"Chutinho"` em School II!), o comparador nunca encontrava `"NOSEGRIND"`, `"Kickflip"`, `"50-50"`, `"Tailslide"` ou `"Blunt"`!
- **A correção perfeita:** preservamos intactos os 5 `paramStr` técnicos exigidos pelo matcher (restaurando inclusive `"Kickflip"` em `0x800D50F8` para **todos** os skatistas!), mantendo os nomes satíricos apenas no campo de exibição da lista (*"Nosegrind na Mandioca"*, *"Kickflip no Teto de Gasto"*, *"50-50 na Obra Superfatur."*, *"Tailslide no Triplex"*, *"Blunt no Toldo da PF"*).

### Esculpindo o `X` 3D para o Coletável Dinâmico `S-K-A-T-E` → `T-A-X-A-S`
O pedido seguinte foi genial: **para o Lulão, trocar o coletável `S-K-A-T-E` por `T-A-X-A-S`!**
O problema? O arquivo `items.psx` (`WAD[8]`) tem malhas 3D prontas para `S`, `K`, `A`, `T` e `E` — **mas não existe nenhuma letra `X` no jogo!**

**Como construímos o `T-A-X-A-S` 100% dinâmico (exclusivo do Lulão!):**
1. **Escultura 3D da Letra `X` (`M[13]`, hash `0x58585858`):** modelamos matematicamente uma letra **`X` maiúscula 3D** (`24` vértices, `22` normais, `22` quads = `1.012 bytes`) com a mesma inclinação itálica, espessura, chanfros e gradiente dourado `RGBs` das letras nativas da Neversoft, e a anexamos dentro da folga de setores já existente em `items.psx` (`39.096 → 40.152 B ≤ 40.960 B`, atualizando `ptrMeta`, `obj[0..13].ptrRgbs` e `texOffs[0..12]` com **0 deslocamento no `CD.WAD`**!).
2. **A Lei Empírica de Winding da GTE do PS1:** nessa escultura descobrimos e provamos matematicamente a lei de orientação de polígonos do THPS2: no espaço destro `(X, Y_baixo, Z)`, um quad Z-order `[v0, v1, v2, v3]` só passa no *back-face culling* (`NCLIP > 0`) quando `dot((v1 - v0) × (v2 - v0), normalExterna) < 0` para ambos os triângulos `(0,1,2)` e `(1,3,2)`! Codificamos um verificador automático (`assertPs1QuadWinding`) que impede qualquer face invertida de chegar à ISO.
3. **Hook MIPS `Hook_SpawnLetter @ 0x800E3848` (`0x80035D68`):** intercepta o spawn das 5 letras flutuantes na fase. Se `skater == 2` (Lulão), remapeia `S→T, K→A, A→X (0x58585858), T→A, E→S`! Se for qualquer outro skatista (Tony Hawk, Silvio Santos, Bolsonaro, etc.), continua spawnando **`S-K-A-T-E`** normalmente!
4. **Sincronia Total de HUD & Banners:** `LULAO_STRDATA` atualiza dinamicamente o HUD lateral (`0x800D7704..0x800D7714` = `T A X A S`) e os banners de coleta (`0x800C08E8..0x800C08F8`).

---

## Capítulo 9 — Transformando o Mundo 3D: Barris de Pinga 51 e 5 Garrafas 3D de Pitú

Com nossa pipeline 3D de mundo consolidada em [`Scripts/mod_lulao_world_assets.js`](Scripts/mod_lulao_world_assets.js), customizamos os coletáveis clássicos de duas fases icônicas:

1. **The Hangar (`LV 0`) — Barris de `PINGA 51 BRASIL`:**
   - Localizamos o barril `M[9]` (`0x4EB2C689`) em `skhan_o.psx` (`WAD[14]`) e `skhan_o2.psx` (`WAD[1109]` para 2 jogadores).
   - Apagamos o losango vermelho `"FLAMMABLE"` preservando o aço envelhecido e as nervuras metálicas originais, pintamos o escudo clássico **`PINGA 51 BRASIL`** em `ti=26` (`64×64 256c`) e um estêncil `"51"` na tampa metálica (`ti=25`, `64×64 16c`) — **0 bytes de alteração de tamanho!**
2. **Venice Beach (`LV 4`) — 5 Garrafas 3D Esculpidas de `PITÚ`:**
   - Substituímos a lata de spray original (`skven_o.psx M[4]`, `0xA09E4E74`, apenas `13v/13f`) por uma **garrafa octogonal 3D esculpida de vidro (`40` vértices, `38` quads/normais)**: fundo de vidro, corpo cilíndrico, ombro curvo cônico, gargalo fino com colarinho vermelho/dourado e tampa rosqueada vermelha (`9.076 → 10.192 B ≤ 10.240 B`, cabendo nos mesmos 5 setores!).
   - Pintamos as 3 texturas exclusivas em `skven_l.psx` (`T[127]` `48×48 256c` com rótulo frente/verso `"PITÚ"` + o clássico camarão vermelho em polaridade esquerda→direita validada ao vivo no DuckStation, `T[128]` base de vidro e `T[129]` tampa vermelha).

---

## Capítulo 10 — Recorte Cirúrgico 3D: Haddad no Hangar e Dilma no Barril em School II (e 2 Segredos Reais do Hardware PS1!)

O capítulo mais recente levou a customização de coletáveis 3D a outro nível com [`Scripts/mod_collectibles_haddad_dilma.js`](Scripts/mod_collectibles_haddad_dilma.js): pegar **duas imagens reais com fundos complexos**, recortá-las com precisão cirúrgica, esculpir **geometrias 3D sob medida (~1,5× o tamanho dos objetos originais)** e substituir os coletáveis da Fase 1 (*The Hangar*) e da Fase 2 (*School II*).

### 1. The Hangar (`LV 0`, `G5`) — *"5 Haddads Ajuste Fiscal"* (`skhan_o.psx` & `skhan_o2.psx`, `M[8]`)
- **Objeto substituído:** as 5 *Pilot Wings* (`0xD0C4F2DA`, `316×60×25`, raio `170`), cuja textura `ti=24` (`0xDA38F58B`, `128×32` 4-bit = `2.048 B`) é **100% exclusiva** de `M[8]`.
- **Recorte perfeito de `haddad_hangar.jpg` (`469×426`):** criamos um segmentador inteligente de barreira de tinta + *flood-fill* multi-bolso + remoção de componentes desconectados que eliminou 100% do fundo branco, das silhuetas cinzas da plateia, do chão bege em aquarela, dos traços soltos de movimento e da assinatura `"CLAYTON"` — mantendo intactos Fernando Haddad, a cartola, a toalha azul, as orelhas e o coelho gigante **`"AJUSTE FISCAL"`**!
- **O truque de textura `0 B`:** trocamos o formato de `ti=24` de `128×32` 4-bit para **`64×64` 4-bit (`2.048 B` exatos — 0 bytes extras e exatamente os mesmos `1.024` halfwords de VRAM!)**, com quantização ponderada ancorada no vermelho da gravata-borboleta, azul-celeste da toalha, rosa do focinho e branco puro do coelho.
- **Geometria 3D em Relevo Anatômico (`34v / 32n / 32f`, `1.452 B`):** em vez de um cartão 2D chapado ou uma caixa quadrada com bordas flutuantes, construímos uma **malha dupla-face esculpida em grade `5×5`** (`220×220`, `Y ∈ [-150..+70]` centralizado exatamente no brilho azul do coletável — ~1,5× a presença visual das *Pilot Wings*!), com as bordas externas encontrando-se perfeitamente em `Z = 0` e relevo anatômico tridimensional (`±10..±18` unidades) saltando na cabeça do Haddad, na cartola e na barriga gordinha do coelho!

### 2. School II (`LV 1`, `G4`) — *"5 Dilmas no Barril"* (`sksl2_o.psx M[5]` + `sksl2_l/l2.psx`)
- **Objeto substituído:** os 5 *School Bells* montados nas paredes de School II (`0x9DB64BF3`, `85×85×32`, `420 B`, `Z ∈ [0..+32]` saindo para fora da parede!), com 5 nós no arquivo de gatilhos `sksl2_t.trg` e textura exclusiva `0xFC079202` (`32×32` 4-bit = `512 B`) em `sksl2_l.psx` e `sksl2_l2.psx`.
- **Recorte perfeito de `dilma_barril.png` (`145×241`):** remoção limpa do fundo verde-menta via excesso espectral + *flood-fill* + supressão de halo verde nas bordas + limpeza do reflexo branco no canto inferior direito do barril.
- **Upgrade de Resolução em `sksl2_l.psx` e `sksl2_l2.psx` (`+150%` de pixels!):** aproveitamos os `840 B` livres dentro dos mesmos 167 setores de `sksl2_l.psx` e `sksl2_l2.psx` para expandir `0xFC079202` de `32×32` (`512 B`) para **`40×64` 4-bit (`1.280 B`, `+768 B`, sobrando `72 B` livres!)** — proporção exata `1 : 1,60` idêntica à foto original, deixando o sorriso da Dilma, o blazer vermelho e as aduelas do barril ultra-nítidos!
- **Geometria 3D Verdadeira de Meio-Barril Cilíndrico (`20v / 8n / 12f`, `588 B ≤ 604 B`):** esculpimos uma superfície **semicilíndrica 3D real (`5` colunas × `4` linhas, `100×156×42` ≈ 1,5× o sino original!)** cujas laterais curvam suavemente até encostar na parede de School II (`Z = 0`) enquanto a barriga do barril de carvalho se projeta **`+42` unidades para fora da parede** com a Dilma emergindo em relevo 3D no topo — **0 bordas flutuantes, 0 deslocamento no `CD.WAD`**!

### As 2 Descobertas Reais de Hardware PS1 Capturadas ao Vivo no DuckStation!
O teste ao vivo no DuckStation GDB pagou seu peso em ouro duas vezes seguidas nesse capítulo:
1. **A Sentinela de Distância de Desenho (`+24 = 0xFFFF7FFF`):** no primeiro teste ao vivo, os coletáveis podiam ser coletados (`"1 OF 5 HADDAD TAXA"`), mas apareciam invisíveis! Comparando com `items.psx`, descobrimos que o offset `+24` de todo cabeçalho de malha `.PSX` guarda `uint16 maxDrawDist` (`0x7FFF = 32.767` unidades) + `0xFFFF`. Com `0`, o motor da Neversoft fazia *distance-culling* a `0` unidades da câmera! Colocando `0xFFFF7FFF`, os modelos apareceram instantaneamente.
2. **A Chave Secreta de Transparência da Neversoft (`SLUS_010.66 @ 0x80052060..0x800520B4`):** quando a 3D Dilma apareceu linda em School II no segundo teste, notamos cantos pretos ao redor da cabeça dela apesar de `CLUT[0]` ser `0x0000`. Desmontando o carregador de paletas de `SLUS_010.66`, descobrimos a lei real do motor:
   - Se uma entrada da paleta `.PSX` for **`0x0000`**, o código em `0x8005209C` executa `ori r2, r3, 0x8000` e transforma propositalmente em **preto opaco (`0x8000`)**!
   - **Somente** quando a entrada da paleta é **`0x7C1F` (magenta puro)** é que o carregador em `0x8005206C..0x8005208C` grava **`0x0000`** na VRAM — ativando transparência 100% real por hardware na GPU do PS1!
   - Ao trocar `pal15[0]` para `0x7C1F`, tanto o **3D Haddad** no Hangar quanto a **3D Dilma no Barril** em School II renderizaram ao vivo no DuckStation com **recorte cristalino, zero cantos pretos e volume 3D impecável!**

---

## Capítulo 11 — A Grande Virada 3D & Áudio Dual Zero-Stall: Barril 51 + Lulão, Notas Dinâmicas, Garrafa 51 com Aura Aditiva PS1, Vento Estocado 3D e Bolsonaro no Carrinho de Golfe

Depois do Haddad e da Dilma no Barril, elevamos o nível de engenharia 3D, GPU e áudio residente com **cinco novos sistemas integrados** em [`Scripts/mod_lulao_collectibles_v2.js`](Scripts/mod_lulao_collectibles_v2.js), [`Scripts/build_skater_voices.js`](Scripts/build_skater_voices.js) e [`Scripts/patch_random_videos_and_voices.js`](Scripts/patch_random_videos_and_voices.js) — cada um resolvendo um quebra-cabeça diferente do hardware do PS1:

### 1. The Hangar (`LV 0`) — Barril de Pinga 51 na Frente & Cara do Lulão Atrás (`skhan_o.psx` & `skhan_o2.psx`, `M[9]`)
- **O desafio de VRAM:** o barril original (`M[9]`, `0x4EB2C689`) usava uma única textura `ti=26` (`64×64` 8-bit de 256 cores = `4.096 B` + `512 B` de paleta) repetida duas vezes ao redor do cilindro (`180°` frente + `180°` verso). Como colocar **duas artes completamente diferentes** (o rótulo autêntico **Pirassununga 51** na frente e a **caricatura do Lulão** atrás) **sem aumentar 1 único pixel na VRAM**?
- **O truque cirúrgico de 4-bit:** dividimos aquela única textura 8-bit (`4.096 B`) em **duas texturas 4-bit de 16 cores de `64×64`** (`2.048 B` cada = **exatamente os mesmos `2.048` halfwords na VRAM**, e o arquivo ainda ficou **`316 bytes` menor**!):
  - **`ti=26` (Frente 180°):** rótulo autêntico **Pirassununga 51** (amarelo, círculo preto com `"51"`, faixa vermelha e base branca) integrado ao tambor de aço;
  - **`ti=39` (`0x51101A51`, Verso 180°):** caricatura do Lulão (`lulao_no_dinheiro.png`) recortada automaticamente por maior componente conexo (removendo 100% do fundo branco e da assinatura `"William"`) aplicada na parte traseira do barril, preservando o estêncil `"51"` na tampa (`ti=25`) e o 3D Haddad (`M[8]`) nos mesmos setores!

### 2. Dinheiro Dinâmico Exclusivo do Lulão em Todas as Fases (`Hook_PsxUpload` + `LULAO_CASHART`)
- **O desafio:** as notas de dinheiro (`$100`, `$50` e `$250` em `items.psx WAD[8]`, texturas `T[0..2]`) são compartilhadas por **todos** os skatistas do jogo. Se desenhássemos o rosto do Lulão diretamente dentro de `items.psx`, o Tony Hawk e o Silvio Santos também veriam o Lulão nas notas!
- **A solução 100% dinâmica em tempo de carregamento (`Hook_PsxUpload @ 0x800E3858`):**
  - Em tempo de build, gravamos a caricatura recortada do Lulão no medalhão central das 3 notas usando a **paleta monocromática exata de cada cédula** (`$100` sépia-dourado, `$50` azul-aço e `$250` verde-dólar) com *dithering* Floyd-Steinberg serpentino e preservação cirúrgica das bordas e dos algarismos (`100`, `50`, `250`), empacotando os 3 *strips* no final de `VOICES.DAT` (`LULAO_CASHART`, `3` setores @ `+1161`).
  - Interceptamos os 4 chamadores do carregador de `.PSX` (`0x8006833C`, `0x80068394`, `0x80068944`, `0x80068AA0` → `0x80066C5C`): para qualquer banco diferente de `"items"`, o código retorna imediatamente em 4 instruções; quando `"items"` é carregado em RAM **e o skatista ativo é o Lulão (`Slot 2`)**, o hook lê os 3 setores de `LULAO_CASHART`, estampa o rosto do Lulão nos 3 offsets exatos (`+0x3998`, `+0x49AC`, `+0x59C0`) **antes** do upload para a VRAM e libera o buffer temporário. Comprovado ao vivo no DuckStation: **Lulão vê notas gravadas com o próprio rosto na cor de cada nota**, enquanto **Tony Hawk (`Slot 0`) continua vendo as cédulas originais!**

### 3. School II `"100% Diploma no Buteco!"` & Fitas Secretas em Todas as Fases → Garrafa 3D de 51 + Aura Dourada Aditiva PS1 (`ABR=1`)
- Renomeamos o objetivo `G9` de School II (`"100% Bolsa Shape!"`) para **`"100% Diploma no Buteco!"`** em `LULAO_STRDATA`.
- Substituímos a Fita Secreta (`items.psx M[8]`, hash `0x7C1B2C4A`) — presente em **todas as fases do jogo** — por uma **Garrafa 3D octogonal esculpida de Cachaça 51 (`56v / 46n / 50f`, `2.244 B`, `drawDist = 0xFFFF7FFF`)** reutilizando **as 5 texturas exclusivas de `M[8]`** (`5.248 B` exatos = **0 B de crescimento de textura** e **80 cores independentes**!):
  - `ti=5` (`64×64` 16c): rótulo **Pirassununga 51** com junção cilíndrica contínua;
  - `ti=6` (`16×16` 16c): tampa alta amarela com `"51"`;
  - `ti=7` (`64×16` 16c): gargalo e ombro de vidro transparente com linha de líquido;
  - `ti=8` (`64×16` 16c): base de vidro espessa;
  - `ti=9` (`64×64` 16c): **aura dourada discreta + estrelinhas cintilantes de 4 pontas** com chave de transparência `0x7C1F`.
- **A Descoberta de Hardware da GPU PS1 (`SLUS_010.66 @ 0x8009627C`):** desmontando o emissor de pacotes GPU do THPS2, provamos que os bits `(fl & 0x0180) << 14` gravam diretamente o modo de mistura **`ABR`** no `tpage` do PS1 (`0x0080` = **`ABR=1`: Aditivo `Fundo + Frente`!**) e `0x0040` liga a semi-transparência. Combinando `fl = 0x10C3` com `pal15[0] = 0x7C1F` (que faz o carregador `0x80052090` marcar automaticamente o bit `STP 0x8000` em todas as cores brilhantes da aura), construímos 2 planos cruzados dupla-face ao redor da garrafa que emitem **luz dourada aditiva real por hardware**, sem nenhum quadrado escuro visível!

### 4. School II (`LV 1`, `G5`) — *"5 Pacotes Vento Estocado"* (`sksl2_o.psx M[4]` + `sksl2_l/l2.psx`)
- Substituímos os *Hall Passes* de School II (`M[4]`, `0x12F6063F`, `"5 Passes pro Sitio VIP"`) por um **Pacote 3D Inflado de Vento Estocado (`12v / 5n / 10f`, `444 B`)** com bordas metálicas prensadas em `Z = 0` e barriga estufada (`Z = ±28`), legível da esquerda para a direita em **ambos os lados**!
- **Recorte sem bordas tracejadas + Upgrade de textura grátis (`-240 B` líquidos!):** removemos 100% da moldura ciano tracejada de `vento_estocado.png` por amostragem adaptativa linha-a-linha, expandimos a textura exclusiva `0xAADFEA6C` de `48×32` para **`48×64` 16 cores** (nitidez impecável no texto `"VENTO ESTOCADO"` e na Dilma girando no tornado!) e encolhemos a textura exclusiva da chave antiga não mais usada (`0xCF459305`, `16×64 256c → 4×4`), deixando `sksl2_l.psx` e `sksl2_l2.psx` **`240 bytes` menores** nos mesmos 167 setores!
- Atualizados objetivo `G5` para **`"5 Pacotes Vento Estocado"`** e HUD para **`"VENTO ESTOCADO"`** (`"3 OF 5 VENTO ESTOCADO"`).

### 5. School II (`LV 1`) — Carrinho de Golfe Pilotado pelo Bolsonaro Doidão 3D + Áudio Aleatório Zero-Stall (`c_kart.psx` + `BOLSO_GPBANK` + `Hook_CarHitVoice`)
- **Escultura 3D na Cabine (`c_kart.psx WAD[1100]`, `M[0]`, `20.436 / 20.480 B`):** recortamos `bolsonaro_doidao.png` (removendo o fundo vermelho sólido, suprimindo o halo avermelhado e apagando a assinatura no canto), elevamos a textura do rosto do motorista (`ti=10`, `0x3DD20AE8`) de `32×32` para **`48×52` 16 cores**, sintetizamos cabelo grisalho-castanho penteado puro em `ti=11` (`8×16`) e substituímos os 18 polígonos originais da cabeça/boné do segurança por uma **cabeça 3D estanque de caricatura** conectada perfeitamente aos vértices compartilhados do pescoço (`V[65..68]`), reaproveitando os slots de normais liberados (`0 B` de crescimento de normais!).
- **Motor Dual Zero-Stall (`BOLSO_GPBANK` + `Hook_CarHitVoice @ 0x800E3850`):**
  - Codificamos **todos os 14 MP3s de `bolsonaro_audios/`** em anel duplicado `2×` (`BOLSO_GPBANK`, `6.890,625 Hz`, pitch `0x0280`, `-10 LUFS`, `≤ 2,85s`, `137` setores @ `+1024` de `VOICES.DAT`).
  - Expandimos a arena residente para **7 setores (`0x800E2800..0x800E5FFF`, `NewHeapStart = 0x800E6000`)**, dando `6 KB` confortáveis para `LULAO_CODE` (`5.380 / 6.144 B`).
  - **Descoberta ao vivo no DuckStation GDB (`14976($gp)` vs `14980($gp)`):** no primeiro teste ao vivo, a telemetria revelou imediatamente que `14976($gp)` era `g_GameMode` e o índice real da fase (`g_CurrentLevel`) fica em **`14980($gp)`** (`0 = Hangar`, `1 = School II`)! Corrigida essa única palavra MIPS, **Hangar e demais fases voltaram a dedicar 100% da RAM de áudio ao Lulão (`14/14` clipes no Hangar com `112,4 KB` livres!)**, enquanto **School II (`14980($gp) == 1`) divide o bloco único `g_CacheBuf` entre Lulão e Bolsonaro** mantendo a reserva de segurança de `48 KB` intocável (`54,0 KB` livres na Heap!).
  - **`Hook_CarHitVoice @ 0x800623B8` (`CCar::CheckHitSkater`):** intercepta toda colisão de atropelamento com `car->type == 217` (`c_kart`), silencia o grito original do segurança em inglês (`SFX 261..264`), estende o *cooldown* do grito genérico de queda (`+45` frames) para evitar sobreposição e aciona `g_PendingVoiceMode = 3` — disparando na hora uma frase aleatória sem repetição do Bolsonaro direto de `g_BolsoDataPtr` via Voz 23 / DMA4!
  - **Comprovado ao vivo no DuckStation em 2 atropelamentos consecutivos:** `Hook_CarHitVoice` disparou em ambos (`car->type=217`), streaming ping-pong ativo (`+1.024 B` em `422 ms`), **`~60 FPS` travados (0 frames congelados)** e 2 clipes distintos sorteados em sequência!

---

## Capítulo 12 — O Mistério do "Chiado" no Fundo das Falas do Lulão (A Pegadinha Lendária do Reverb da SPU do PS1!)

Depois de tudo rodando liso a 60 FPS travados, os testes práticos revelaram um detalhe sonoro intrigante: **toda vez que o Lulão pegava dinheiro na fase, a fala dele tocava sem nenhum travamento — mas com um "chiado" contínuo no fundo (tipo estática de rádio `SHHHHHH`)**, que curiosamente **nunca** aparecia na tela de Seleção de Skatistas!

### 1. A Perícia Forense Ao Vivo (Silenciando a Música e Fazendo um Raio-X no FFT)
Em vez de chutar a causa, montamos uma captura forense ao vivo no DuckStation silenciando temporariamente a trilha CD-XA (`MuteCDAudio = true`) para isolar 100% do áudio puro da SPU do PS1 e gravando a saída real em estéreo `48 kHz` via WASAPI Loopback. O analisador de espectro (FFT) entregou uma pista física irrefutável:
- A voz do Lulão na Voz 23 é **100% mono (`VOL_L == VOL_R`)** e amostrada a `6.890,625 Hz`, o que significa que sua frequência máxima física (*limite de Nyquist*) é **`3.445 Hz`**. É fisicamente impossível a Voz 23 emitir qualquer som entre `6.000 Hz` e `12.000 Hz` ou criar diferença entre o canal esquerdo e o direito (`L - R`)!
- Mesmo assim, no instante exato em que o Lulão começava a falar, o espectro de **`6.000–12.000 Hz` explodia em `+24,2 dB` (`-85,2 dB → -61,0 dB`)** com energia **idêntica** em `Mono` (`-60,9 dB`) e `Side (L - R)` (`-61,0 dB`) — a assinatura matemática exata de **ruído branco estéreo descorrelacionado** — e desaparecia no milissegundo exato em que a fala acabava!

### 2. A Causa Raiz no Silício do PlayStation 1 (`SPUCNT bit 7` vs `vLOUT/vROUT`)
Ao inspecionar ao vivo na memória RAM as variáveis internas de reverb da biblioteca oficial Sony Psy-Q (`SLUS_010.66 @ 0x800D1D38..0x800D1D92`), o enigma inteiro se abriu diante dos nossos olhos:
- Em fases como *The Hangar*, o THPS2 liga o **Reverb por Hardware da SPU** (`_spu_rev_flag = 1`), cuja área de trabalho ocupa **`0x7D940..0x7FFFF`** na SPU RAM — **engolindo diretamente o nosso *ring buffer* de 2 KB em `0x7F400..0x7FBFF`** — com volume de saída do reverb configurado em **`vLOUT = 0x2000` e `vROUT = 0x2000`** (`25%` de escala total via `SFX_SetReverbDepth(32, 32) @ 0x8004E744`)!
- **A pegadinha lendária do chip SPU do PS1:** na versão anterior, o nosso streamer limpava apenas o **bit 7 de `SPUCNT` (`0x1F801DAA`)** achando que isso desligava o reverb por completo. **Mas no hardware real do PS1 (e no emulador preciso DuckStation), limpar `SPUCNT bit 7` desliga apenas as *escritas* na memória de reverb — o motor DSP de reverb continua *lendo* `0x7F400..0x7FBFF` a `22.050 Hz` e jogando na saída `vLOUT/vROUT`!**
- Resultado: enquanto o Lulão falava, o filtro de reverb da SPU lia os nossos **bytes comprimidos SPU-ADPCM 4-bit** como se fossem amostras de áudio PCM 16-bit aleatórias e mixava estática pura (`SHHHHHH`) direto no fundo da voz!

```mermaid
flowchart LR
    A["📦 Bytes SPU-ADPCM 4-bit<br/>gravados em 0x7F400..0x7FBFF"] -->|"Voz 23 (Decodificador ADPCM)"| V["🗣️ Voz limpa do Lulão<br/>(Mono, <= 3,44 kHz)"]
    A -->|"ANTES: Reverb lia como PCM 16-bit<br/>com vLOUT/vROUT = 0x2000"| N["❌ Ruído Branco Estéreo<br/>(+25 dB de chiado em 6–12 kHz!)"]
    A -.->|"AGORA: vLOUT=0, vROUT=0<br/>+ Guarda 60 Hz + Zero antes de restaurar"| Z["✅ Silêncio Digital Absoluto<br/>(-180 dB StereoDiff / -26,5 dB em 6–12 kHz!)"]
```

### 3. A Correção Cirúrgica em Duas Camadas (Hardware SPU + Masterização DSP)
Para garantir perfeição de estúdio (e imunidade total em todas as fases, inclusive ao atravessar zonas de reverb no meio de uma frase!), atacamos o problema simultaneamente no **hardware MIPS/SPU** e na **engenharia de áudio DSP**:

1. **Camada 1 — Silenciamento de Hardware de `vLOUT/vROUT` + Guarda 60 Hz ([`Scripts/patch_random_videos_and_voices.js`](Scripts/patch_random_videos_and_voices.js)):**
   - **`LulaoStream_StartFromCache`:** antes de transferir um único byte via DMA4 para `0x7F400..0x7FBFF`, salva os volumes reais de reverb `vLOUT` (`0x1F801D84`) e `vROUT` (`0x1F801D86`) em `g_SavedRevVol`, zera ambos imediatamente (`0x0000` = `-∞ dB` na saída de reverb!) e desliga `SPUCNT bit 7` (`0x1F801DAA &= ~0x0080`), aguardando `~36 µs` (> 1,5 amostra SPU) para garantia de silêncio absoluto.
   - **`LulaoStream_Tick` (Guarda Contínua a 60 Hz):** enquanto `g_StreamActive != 0`, reforça `vLOUT = 0`, `vROUT = 0` e `SPUCNT bit 7 = 0` em 7 instruções (`0,25 µs`/frame), impedindo que qualquer gatilho `.TRG` de zona de reverb reabra o chiado no meio da fala.
   - **`LulaoStream_Stop` (Restauração Limpa em Ordem Estrita):** silencia a Voz 23, **zera integralmente os `2.048 B` de `0x7F400..0x7FBFF` enquanto `vLOUT = vROUT = 0`**, e **só então** restaura `SPUCNT bit 7` e os volumes originais `vLOUT/vROUT` de `g_SavedRevVol`.
   - **Trava Forense Permanente:** adicionada verificação estática no Estágio 6 de [`Scripts/audit_game.js`](Scripts/audit_game.js) exigindo as instruções `sh zero, 0x1D84(t0)` (`0xA5001D84`) e `sh zero, 0x1D86(t0)` (`0xA5001D86`) tanto em `StartFromCache` quanto em `Tick`.
2. **Camada 2 — Cadeia DSP Masterizada Zero-Chiado ([`Scripts/build_skater_voices.js`](Scripts/build_skater_voices.js)):**
   - Re-codificados todos os 28 clipes de gameplay (`14` Lulão + `14` Bolsonaro, cache `gp3`) com redução espectral de ruído de fundo (`afftdn=nr=10:nf=-32:tn=1`) **antes** da normalização, presença vocal quente em `1,8 kHz` (`+2 dB`, sem amplificar chiado agudo), filtro anti-aliasing passa-baixa de 4 polos (`3.050 Hz`, `-24 dB/oitava`), resampler linear-phase **Kaiser-sinc de 64 taps** e normalização limpa (`-11,5 LUFS`, teto `-1,5 dBTP` para zero *overshoot* no preditor ADPCM 4-bit).

### 4. A Prova Empírica Antes × Depois (Medição Ao Vivo no DuckStation)

| Faixa de Frequência (Áudio Real SPU — *The Hangar*) | Antes da Correção (`Mono` / `Side L-R`) | Depois da Correção (`Mono` / `Side L-R`) | Redução Medida |
| :--- | :---: | :---: | :---: |
| **`6.000 – 12.000 Hz`** *(Banda do chiado de reverb)* | `-60,5 dB` / `-60,6 dB` | **`-85,9 dB` / `-87,1 dB`** | **`-25,4 dB` / `-26,5 dB`** *(> 99,7% eliminado!)* |
| **`12.000 – 22.000 Hz`** *(Estática aguda)* | `-83,2 dB` / `-83,1 dB` | **`-100,9 dB` / `-101,1 dB`** | **`-17,7 dB` / `-18,0 dB`** |
| **`3.450 – 6.000 Hz`** *(Acima do Nyquist vocal)* | `-61,9 dB` / `-61,9 dB` | **`-73,3 dB` / `-74,7 dB`** | **`-11,3 dB` / `-12,7 dB`** |
| **Vazamento Estéreo Inicial (`t = 0,0..0,5s`)** | `-48,0 dB` | **`-180,0 dB`** *(Zero digital exato!)* | **Silêncio total de fundo!** |

---

## Capítulo 13 — A Abertura do *Tony Hawk's Pro Skater 1* (`SLUS-00860`), o Tesouro Escondido no `CD.WAD` e a Fusão das 19 Fases Intercaladas!

Depois de dominar skatistas 3D, fontes PT-BR, coletáveis esculpidos sob medida e o chip SPU do PlayStation 1, chegamos ao maior desafio arquitetural de toda a jornada: **abrir o disco original de *Tony Hawk's Pro Skater 1* (1999, `SLUS-00860`), extrair e catalogar cada arquivo seu em categorias limpas e integrar TODAS as 9 fases clássicas do THPS1 intercaladas dentro do Modo Carreira do THPS2 — sem apagar uma única fase original do THPS2!**

### 1. Abrindo o Disco de 1999 (`EXTRAIDOS_ARQUIVOS_THPS1/`)
Quando extraímos `Tony Hawk's Pro Skater (USA).bin/.cue` (`SLUS-00860`), descobrimos um contraste delicioso com o THPS2:
- No THPS1, o índice `CD.HED` (`15.461 B`) ainda guardava **os 669 nomes de arquivos em texto ASCII puro** (sem hash!).
- Escrevemos [`Scripts/extract_thps1.js`](Scripts/extract_thps1.js) para extrair os **31 arquivos da raiz da ISO**, todos os **669 arquivos do `CD.WAD` (26,63 MB)** e todos os **58 sub-arquivos desempacotados dos 6 pacotes `.PRE`**, organizando tudo automaticamente em **9 categorias / 25 subpastas** dentro de `EXTRAIDOS_ARQUIVOS_THPS1/` e documentando cada byte em [`Docs/MAPA_14_THPS1_ARQUIVOS_E_ENGENHARIA_REVERSA.md`](Docs/MAPA_14_THPS1_ARQUIVOS_E_ENGENHARIA_REVERSA.md) (`160 KB`!).

### 2. A Descoberta Arqueológica em `CD.WAD[1127..1183]` (Economizando 7,7 MB!)
Antes de sair copiando cegamente os 9 MB de geometria `.PSX` do THPS1 para o disco do THPS2, fizemos um cruzamento binário completo contra o `originals_backup/CD.WAD` do THPS2 — e encontramos um verdadeiro **fóssil da Neversoft**:
- **A própria Neversoft deixou resquícios das 9 fases do THPS1 dentro de `CD.WAD[1127..1183]` do THPS2 comercial** (usados como bancos de teste durante o desenvolvimento do THPS2)!
- **43 arquivos `.PSX` eram 100% idênticos bit-a-bit ao THPS1 USA**, enquanto **todos os 9 `.TRG` estavam sem conversão** (ainda no formato incompatível do THPS1), 4 `.PSX` diferiam (`skware*`, `skschl.psx`), `skvans_t.psx` faltava e `c_cable.psx` tinha apenas 1 textura placeholder em vez das 11 texturas do bonde de San Francisco!
- **A sacada cirúrgica (`Scripts/port_thps1_levels.js` + `THPS1.WAD`):** deduplicamos os 43 `.PSX` idênticos e empacotamos **apenas os 33 arquivos novos ou divergentes** (18 BMPs de Level Select no início + 9 `.TRG` convertidos + 4 `.PSX` divergentes + `skvans_t.psx` + `c_cabl1.psx`) em um único arquivo compacto **`THPS1.WAD` (`1,33 MB` / `683` setores)**, adicionado como o **50º arquivo da ISO** logo após `VOICES.DAT` (**0 setores deslocados nos 48 arquivos Redump!**). No executável, `Hook_CdWadFallback @ 0x80054190` consulta primeiro `g_Thps1Hed` (calculando o LBA via `g_VoicesBaseLba + 1174`, **zero `CdSearchFile` em runtime!**) garantindo prioridade absoluta aos nossos `.TRG` convertidos sobre as sobras antigas da Neversoft!

### 3. Convertendo 2.301 Trilhos & Transformando Todas as Moedas do THPS1 em Notas de `$100` Cash para Comprar Stats!
Por que uma fase do THPS1 não funciona simplesmente "jogando o `.TRG` dentro do THPS2"? Por duas incompatibilidades binárias sutis que resolvemos automaticamente em [`Scripts/port_thps1_levels.js`](Scripts/port_thps1_levels.js):
1. **Os 8 Bytes Extras dos Trilhos (`Type 10/11`):** no THPS1, cada nó de corrimão/borda (*grind*) termina com `angles[3]` (`6 B`) + sentinela `0xFFFF` (`2 B`), que o THPS2 eliminou. Nosso conversor reescreve **2.301 / 2.301 trilhos** mantendo o alinhamento absoluto de 4 bytes de cada nó subsequente no arquivo!
2. **Moedas Giratórias (`21/22/23`) → Notas de `$100` Cash (`26`) Compráveis no Skate Shop:** desmontando `PowerUp_Spawn @ 0x8004BA5C` e `Career_GetCashBitIndex @ 0x80024E4C`, provamos que o THPS2 lê o **byte baixo** (`26 = $100 Cash`) para gerar o objeto e o **byte alto** (`coinIdx = 0..63`) como índice de persistência. Ao converter todos os **68 nós de moedas do THPS1 (`64` ativas em `AutoExec` = `$6.400`)** para `((coinIdx << 8) | 26)`, toda moeda do THPS1 vira uma nota de **`$100`** nativa do THPS2 — inclusive estampada com o rosto do Lulão e gritando **`"ROUBEI MAIS 100!"`** quando jogando com o Lulão —, somando direto em `totalCashEarned` e `currentCashSpendable` para **comprar Stats, Manobras e Shapes no Skate Shop junto com o dinheiro do THPS2!**

### 4. Expandindo o Motor do THPS2 de 11 para 20 Fases Intercaladas (`Scripts/thps1_engine_mod.js`)
O executável original do THPS2 foi compilado com o limite fixo de 11 fases (`0..10`) espalhado por dezenas de rotinas e overlays. Para expandir para **19 fases jogáveis intercaladas (`Hangar → Warehouse → School II → School → Marseille → Mall → NY City → Skate Park Chicago → Venice Beach → Downtown → SkateStreet → Downhill Jam → Philadelphia → Burnside → The Bullring → Streets SF → Chopper Drop → Roswell → Skate Heaven`) + Custom Park**:
- **Arena Residente de 20 Fases (`0x800E6000..0x800EAFFF`, `VOICES.DAT` Setores `7..16`, `NewHeapStart = 0x800EB000`):** alocamos `g_ExtLevelTable[20]`, `g_ExtLightTable[20]`, `g_ExtShadowTable[20]`, `g_ExtHighScoreTable[20]` (com 6 hooks seguros mantendo `0..10` nativos para Memory Card!), `g_ExtCareer[20 × 100 B]` (progresso completo dos 20 skatistas nas 9 fases THPS1) e **28 rotinas MIPS** (`THPS1_CODE`, `3.316 B / 4.096 B`).
- **Relocação Cirúrgica de 91 Referências `g_LevelTable`:** varredura retroativa automática de até 300 instruções relocou **70/70 referências em `SLUS_010.66`** (incluindo os 3 usos de longo alcance via `$s5`), **13/13 em `levelsel.bin` (+ `levelsel.pre + 0x18`)** e **8/8 em `options.bin`**.
- **Padrão Oficial do THPS2 na Seleção de Fases & Carreira:** todas as 19 fases começam bloqueadas exceto *The Hangar*, desbloqueando progressivamente por dinheiro e medalhas; o carrossel exibe 40 bitmaps carregados em **apenas 2 seeks de laser** (`g_LoadOrderWords` + BMPs contíguos no início de `THPS1.WAD`); cada fase regular do THPS1 mostra **exatamente seus 5 objetivos originais** (`GoalListLoopCheck @ 0x80025EE4` + `ShowGoalsBtn @ 0x8002D900`).

### 5. Três Grandes Mistérios de Hardware e Engine do PS1 Caçados e Resolvidos Ao Vivo no DuckStation!
O teste automatizado ao vivo em todas as 9 fases no DuckStation provou mais uma vez seu valor incalculável, revelando dois limites reais dos **2 MB de RAM do PS1** e uma diferença histórica escondida na fábrica de veículos `CCar`:
1. **O Crash Oculto de 96 KB ao Ficar 3 Segundos no Level Select (`levelsel.bin +0x2F7C`):** ao expandir o carrossel de 11 para 20 fases (40 bitmaps em `Heap[1]`), permanecer mais de 3 segundos sobre *The Hangar* disparava `Movie_AllocBuffers (0x8007AE70)` pedindo `96 KB` para o mini-vídeo preview enquanto `Heap[1]` tinha `80,8 KB` livres (`-15,2 KB` → Tela Vermelha OOM!). Um único patch de 1 instrução (`beq → b` em `levelsel.bin +0x2F7C`) eliminou o OOM para sempre e padronizou os renders estáticos nítidos em todas as 19 fases!
2. **O Segredo Oficial da Neversoft em `g_LevelTable + 0x50` (`0x80050118`) que Salvou *School* (`471 KB`) e Todas as Fases Pesadas:** *School* (`skschl.psx = 471 KB`, `+56 KB` maior que *School II*!) falhava por apenas `17,3 KB` ao carregar `tricks.bin` (`34,8 KB`). Ao fazer o raio-X completo de `Heap[1]` ao vivo no GDB e desmontar `0x80050118`, descobrimos o **campo nativo assinado `primBufDelta` em `g_LevelTable[lv] + 0x50`** que a própria Neversoft usava em *School II* (`-20000`), *NY City* (`-22000`) e *Philadelphia* (`-20000`) para ajustar o buffer duplo de polígonos da GPU (`2 × delta`)! Calibrando `+0x50` para as fases mais densas do THPS1 (`-36000` em *School*/*Downtown* = **`+72 KB` livres em `Heap[1]`!**; `-34000` em *Downhill Jam*/*Streets SF*; `-28000` em *Mall*; `-20000` em *Roswell*) + reserva adaptativa de `80 KB` em `LulaoCache_Load`, *School*, *Mall*, *Chicago*, *Downtown*, *Downhill Jam*, *Burnside* e *Roswell* rodaram lisas a 60 FPS!
3. **A Colisão Histórica dos Veículos `215` e `216` em *Streets SF* (`CCar::CCar @ 0x80061A50`):** ao testar *Streets (San Francisco)* no GDB, capturamos uma exceção MIPS `AdEL` (`bad = 0x0000000B`) exatamente em `M3dAsm_RenderObject @ 0x80094E50`. Cruzando o binário original do THPS1 (`SLUS_008.60 @ 0x8006B4F8`) com o THPS2 (`SLUS_010.66 @ 0x800B41B8`), descobrimos a causa exata: no THPS1, o Baddy subtipo **`215`** era a van (`c_van`) e **`216`** era o bonde de San Francisco (`c_cable`), mas no THPS2 a Neversoft reutilizou `215` para o ônibus escolar (`c_bus`) e `216` para o metrô de Nova Iorque (`c_cable`). Adicionando dois micro-hooks de 10 instruções (`Hook_Car215_SetModel @ 0x80061A58` → `"c_van"` e `Hook_Car216_SetModel @ 0x80061A70` → `"c_cabl1"`, ativos somente quando `g_CurrentLevel >= 11`!), *Streets SF* ganhou tanto a van original quanto o bonde de 11 texturas — sem afetar um único bit de *School II* ou *NY City*! **Resultado final: 9 de 9 fases do THPS1 + regressão do Hangar 100% comprovadas ao vivo em 3D no DuckStation!**

---

## Capítulo 14 — Seleção de Fases Instantânea (5 Bursts Contíguos de `CdRead`), Restauração dos Vídeos Preview Inferiores & Erradicação Definitiva das Linhas Vazias e Sumiço de Céu/Objetos!

Com todas as 19 fases intercaladas rodando em 3D no Modo Carreira, apareceram **dois problemas de qualidade visual e fluidez** perceptíveis ao jogar no dia a dia:
1. **Na Seleção de Fases (*Level Select*):** as fotos do mapa (em cima) e do render (embaixo) demoravam uma eternidade para carregar (~16–18 segundos exibindo `LOADING...`!) e o clássico **vídeo preview animado na caixinha `VIDEO`** embaixo tinha ficado desligado para evitar OOM.
2. **Durante as partidas 3D (especialmente em *School II*, *NY City* e nas fases densas do THPS1):** surgiam **linhas/fendas brancas vazias atravessando o chão** (deixando ver o vazio do fundo da fase!), **céu desaparecendo** e **objetos/paredes sumindo** conforme a câmera girava.

Em vez de "chutar" soluções, abrimos o capô completo da GPU do PS1, do motor gráfico `M3dAsm` da Neversoft, do leitor CD-ROM 2× e da `Heap[1]` ao vivo no DuckStation GDB — e desvendamos **cada causa raiz até o último bit!**

### 1. Por que a Seleção de Fases Demorava ~18 Segundos? (A Guerra dos 80 Seeks!)
No Capítulo 13, tínhamos expandido `CLevelRend` e `CLevelMap` de 11 para 20 fases, mantendo a fila assíncrona original do `FileIO` do THPS2 (`40` requisições separadas: 20 renders + 20 mapas). Quando cronometramos ao vivo no GDB, descobrimos a verdadeira vilã:
- A cada **1 único arquivo `.BMP`** lido pelo `FileIO` (`~10 KB`), o motor de música **`COMPILED.XA`** (no meio do disco, `LBA ~100.000`) retomava o controle do laser entre uma foto e outra!
- Resultado: o leitor CD-ROM fazia **~80 saltos gigantes de ponta a ponta do disco** (*CD.WAD* @ `LBA 9.931` ↔ *COMPILED.XA* @ `LBA 100.000` ↔ *THPS1.WAD* @ `LBA 319.067`), consumindo `0,42 s` por foto — **~18 segundos** mostrando `LOADING...`!
- **A Solução Cirúrgica (`Hook_LevelSelFastRend` & `Hook_LevelSelFastMap` em `Scripts/thps1_engine_mod.js`):**
  - Mapeamos todos os **40 arquivos `.BMP`** no disco e confirmamos que eles formam **4 blocos 100% contíguos sem nenhum setor vazio entre si**:
    - `s2rend01..11.bmp`: `CD.WAD` setores `9553..9607` (**55 setores**, passo exato de `5` set. = `10.240 B`);
    - `t1rend00..08.bmp`: `THPS1.WAD` setores `0..44` (**45 setores**, passo exato de `5` set.);
    - `s2levl00..10.bmp`: `CD.WAD` setores `9476..9541` (**66 setores**, passo exato de `6` set. = `12.288 B`);
    - `t1levl00..08.bmp`: `THPS1.WAD` setores `45..98` (**54 setores**, passo exato de `6` set.).
  - Substituímos as 40 filas lentas do `FileIO` por **uma única rotina MIPS compacta orientada por tabela (`Helper_RunFastBurstGroup`, em `THPS1_CODE`)** que pausa `COMPILED.XA` apenas uma vez, aloca um único buffer temporário de `112.640 B` (`55` setores) no topo da `Heap[1]`, lê os **220 setores totais em 5 rajadas contíguas de `CdRead` 2×** (~1,5 segundo real!) e envia todas as **40 imagens direto para a VRAM** (aplicando inclusive o escurecimento de fase bloqueada `0x8005E39C` nas fases fechadas!) **antes mesmo do Frame 1 do Level Select aparecer na tela!**
  - **Resultado imediato:** no **Frame 1** da Seleção de Fases, **todas as 40/40 fotos (mapas superiores e renders inferiores) já estão 100% nítidas na VRAM — ZERO `LOADING...`!**

```mermaid
flowchart LR
    subgraph ANTES["❌ Antes: Fila Assíncrona FileIO (~18 segundos)"]
        A1["40 leituras individuais<br/>FileIO_Queue()"] --> A2["~80 seeks de laser<br/>CD.WAD ↔ COMPILED.XA ↔ THPS1.WAD"] --> A3["18 s exibindo 'LOADING...'<br/>+ Vídeo inferior desligado"]
    end
    subgraph DEPOIS["✅ Agora: 5 Bursts Contíguos CdRead (~1,5 s) + Vídeo Ativo"]
        B1["Pausa XA 1× + Buffer 110 KB<br/>5 rajadas CdRead (220 set.)"] --> B2["40/40 BMPs na VRAM<br/>antes do Frame 1!"] --> B3["0 s de 'LOADING...'<br/>+ HANGAR.STR..EDITOR.STR rodando!<br/>(90,8 KB livres na Heap[1])"]
    end
```

### 2. Restaurando o Vídeo Preview Inferior (`HANGAR.STR..EDITOR.STR`) Sem OOM — e o Bug Oculto do `FileIO_Kick`!
Com as fotos instantâneas funcionando, faltava trazer de volta o vídeo animado na janelinha `VIDEO` embaixo — sem disparar a temida barra vermelha de OOM na `Heap[1]`:
1. **Auditoria Matemática dos 5.005 Frames de Todos os 11 Vídeos `.STR` de Preview:**
   - Originalmente, a Neversoft deixou em `g_MovieTable[4..15]` (`0x800C1CB4`) um orçamento gigante herdado de vídeos tela-cheia: `2 × 33.792 B` (`vlcBufSize`) + `48 setores = 98.304 B` (`ringSec`) + `16.896 B` (fatias) = **`182,8 KB`**, estourando os `150,8 KB` contíguos da `Heap[1]`!
   - Medimos o cabeçalho MDEC BS v2 de **todos os 5.005 frames** dos 11 vídeos `176×48 @ 15 fps` (`HANGAR.STR`, `SCHOOL.STR`, `MAR.STR`, `NY.STR`, `VENICE.STR`, `SS.STR`, `PHILLY.STR`, `BULLRING.STR`, `B1.STR`, `HEAVEN.STR`, `EDITOR.STR`): cada frame ocupa exatamente **5 setores (`10 KB`)** e o pico absoluto de saída MDEC VLC em todo o disco é apenas **`15.876 B`** (*Philly*)!
   - Redimensionando `g_MovieTable[4..15]` para **`vlcBufSize = 16.896 B`** (`+1.020 B` de folga acima do pior frame do jogo!) e **`ringSec = 16` setores (`32 KB` = 3,2 frames completos de antecipação)**, o consumo de `Movie_AllocBuffers` despencou de **`182,8 KB` → `81,5 KB` (`-101,3 KB` economizados!)**, deixando **`90,8 KB` contíguos livres na `Heap[1]`** enquanto o vídeo toca!
2. **Caçando o Bug Secreto do `FileIO_Kick` (`levelsel.bin +0x0ABC`):**
   - No primeiro teste ao vivo com o vídeo reativado, `HANGAR.STR` decodificou 10 frames e de repente parou. O rastreio no GDB revelou uma pérola escondida na engine da Neversoft: `FileIO_Kick (0x8005A3B8)` — chamado ao fim de `LevelSel::ctor` (`+0x0ABC`) — **não verifica se a fila está vazia!** Ele liga `FileIO->active = 1` incondicionalmente e manda `CDWAD_Read` reler entradas antigas residuais deixadas na RAM pela tela de Seleção de Skatistas (`playsel`), o que disparava `Movie_FreeBuffers (0x8007AFE4)` no meio do vídeo!
   - Bastou **1 única instrução `nop` em `levelsel.bin +0x0ABC`** (fora do `.rel`) + reduzir o atraso inicial de `32 → 10` frames (`+0x2AD4`) e restaurar `+0x2F7C`: **`HANGAR.STR` (avançou `curFrm 59 → 104`, `+45 frames` contínuos) e `SCHOOL.STR` (`curFrm 62`) passaram a rodar perfeitamente na caixinha `VIDEO`**, alternando suavemente para o render estático do *Warehouse (THPS1)* com **0 bytes de leak na `Heap[1]`** (`154.420 B` restaurados ao byte exato!).

### 3. Erradicando 100% das Linhas Vazias no Chão (*School II* / *NY City*), Céu Sumindo e Objetos Desaparecendo!
Para resolver os defeitos gráficos nas fases 3D sem achismos, montamos um **experimento científico A/B/C/D no frame exato `1:59` de *School II* e *NY City*** e medimos o consumo real do buffer de polígonos **`PrimBuf`** em todas as fases do THPS2 e THPS1:

1. **A Causa Raiz das Linhas Brancas/Vazias no Chão (*M3dAsm* × PGXP):**
   - Desmontando o motor 3D da Neversoft (`M3dAsm` em `0x800956B8..0x80097F00`), comprovamos que o THPS2 faz **duas coisas incompatíveis com o PGXP do DuckStation**:
     1. Empacota coordenadas de tela `(X, Y)` de 16 bits por *bit-shifting* em registradores inteiros da CPU MIPS (`sra/sll/srl/or`) imediatamente antes do `mtc2`;
     2. **Subdivide dinamicamente quads próximos da câmera em sub-quads `2×2` / `4×4` em aritmética inteira na CPU** (`0x80096588`) para evitar distorção de textura nativamente no PS1!
   - Quando um piso grande cruza o limiar de subdivisão (exatamente no pátio inicial `1:59` de *School II* e no asfalto de *NY City*), o quad distante mantém vértices em ponto flutuante do **PGXP**, enquanto o quad vizinho subdividido cai em coordenadas inteiras quantizadas do PS1 — **abrindo uma fenda branca brilhante atravessando todo o chão mostrando o vazio atrás da fase!**
   - Provamos visualmente lado a lado no mesmo frame `1:59` de *School II*:
     - Com `PGXPEnable = true` (mesmo desligando `PGXPCPU`, ligando `PGXPPreserveProjFP` ou ligando `PGXPVertexCache`): **a linha branca vazia continua aparecendo!**
     - Com **`PGXPEnable = false` + `D3D12 5×` + `WidescreenHack = false` + `LineDetectMode = Disabled` + `4:3`**: **CHÃO 100% SÓLIDO, ZERO LINHAS VAZIAS, CÉU E OBJETOS 100% ÍNTEGROS E NITIDEZ 5× HD!**
   - Além disso, descobrimos que o `settings.ini` global do emulador tinha chaves tóxicas para THPS2 (`PGXPDepthBuffer = true`, que faz o céu e objetos desaparecerem; `WidescreenHack = true`, que recorta paredes/objetos nas bordas; `LineDetectMode = AggressiveTriangles`; `TextureFilter = Scale2x`). Atualizamos tanto o perfil local `SLUS-01066.ini` quanto o modelo distribuído na Release (`THPS2_MOD_Patcher_e_Guia.zip`) para sobrescrever explicitamente todas essas chaves com o **Perfil Dourado Zero-Artefatos (`PGXPEnable = false`, `PGXPDepthBuffer = false`, `WidescreenHack = false`, `5× HD Nearest`, `4:3`)**!
2. **A Causa Raiz Interna de Polígonos/Objetos Cortados no THPS1 (`PrimBuf` a `99,6%`!) + 6 Hooks `.TRG SecretFlag`:**
   - A medição ao vivo do `PrimBuf` revelou que **School (THPS1)** (`99,6%`: `61.044 / 61.280 B`) e **Downtown (THPS1)** (`98,4%`: `60.320 / 61.280 B`) estavam raspando o teto do buffer de polígonos (cortando geometria em ângulos abertos!), mesmo ainda tendo **`~50 KB` livres sobrando na `Heap[1]`!**
   - Recalibramos `primBufDelta` em `Scripts/thps1_engine_mod.js` (*School* e *Downtown*: `-36000 → -20000` = `77.280 B`; *Downhill Jam*: `-34000 → -24000` = `73.280 B`; *Streets SF*: `-34000 → -28000` = `69.280 B`). Na revalidação ao vivo:
     - **THPS1 School:** caiu de `99,6%` → **`77,5%`** (`59.912 / 77.280 B`, `+22,6 KB` livres na `Heap[1]`);
     - **THPS1 Downtown:** caiu de `98,4%` → **`79,6%`** (o pico real subiu para **`61.496 B` > teto antigo `61.280 B`**, provando que havia clipping real antes e que agora sobram `+15,7 KB` de `PrimBuf` e `+23,5 KB` na `Heap[1]`!).
   - Por fim, conectamos os **6 pontos finais de `.TRG` `SecretFlagSet` / `SecretFlagGet` / `TrigHasGoal`** (`0x80046F20`, `0x80046F88`, `0x80046FE0`, `0x8004D91C`, `0x8004D984`, `0x8004D9FC`) aos hooks `Entry_SecretFlagSet` / `Entry_TrigHasGoal`, garantindo que áreas secretas do THPS1 nunca leiam ou escrevam fora dos limites de `SCareerSkater`.

---

## Capítulo 15 — As 60 Metas Satíricas & Os 6 Objetos 3D Esculpidos do Zero nas Fases do THPS1 (*Mandioca da Dilma*, *Triplex*, *Mensalão*, *INSS*, *Pedalinho* & *Picanha* a 60 FPS!)

No Capítulo 13, trouxemos todas as 9 fases do THPS1 para dentro do motor do THPS2; no Capítulo 14, aceleramos o Level Select de 18 s para 1,5 s e eliminamos todos os artefatos visuais. Porém, quem abria a lista de objetivos de uma fase regular do THPS1 (`○ VEJA NOOB!`) ainda encontrava o padrão de 1999: apenas **5 objetivos originais** — metade da folha em branco em comparação às **10 metas completas** das fases do THPS2!

Chegou a hora de elevar as **6 fases regulares do THPS1** (*Warehouse*, *School*, *Mall*, *Downtown*, *Downhill Jam* e *Streets SF*) exatamente ao mesmo patamar épico e satírico das fases do THPS2: **listas 100% preenchidas (60 novos objetivos criativos = `10 × 6`, `10%` cada = `100%`)**, **6 novos objetos 3D verdadeiramente geométricos esculpidos sob medida e injetados diretamente nas fases (30 coletáveis no mundo)**, **24 Gaps reais ao vivo** e **zero travamento (60 FPS travados)**!

### 1. Como a Engine do THPS2 Transforma Metas em Objetos 3D Reais (Os 3 Motores Nativos)
Em vez de improvisar "gambiarras" fora do motor, usamos **100% da arquitetura nativa de 10 objetivos do THPS2** — a mesma que controla *The Hangar*, *School II* e *Venice Beach*:
1. **Objetivo `G5` (`type = 3`, Coletáveis 3D no Mundo):**
   - Ao carregar uma fase, `Career_InitLevel (0x800252EC)` varre o arquivo `.TRG` da fase, conta automaticamente quantos nós `Type 5` com **`subtype = 33` (`0x0021`)** existem (nossos **5 coletáveis exclusivos por fase**) e grava o total em `1076($gp)`.
   - Para desenhar cada item girando no cenário, `PowerUp_Spawn (0x80035D78)` lê o campo **`goals[G5].p1`** da `g_ExtLevelTable` como um **hash 32-bit de malha 3D** dentro do arquivo de objetos da fase (`sk*_o.psx`)!
2. **Objetivo `G6` (`type = 5`, Trick + Gap) & Objetivo `G7` (`type = 2`, 3× Multi-Gap):**
   - No THPS2, todos os *Gaps* da fase vêm de um ponteiro global **`g_GapList @ 0x800D70A8`** (entradas de 12 bytes: `{ u16 f0, u16 gt, i16 gapId, u16 pts, char* name }`), filtrados pela faixa `[gapMin (+0x78), gapMax (+0x7C)]` da fase: **`gt = 2`** alimenta o desafio **Trick+Gap (`G6`)** e **`gt = 1`** alimenta o desafio **Multi-Gap (`G7`)**!
   - Criamos **`g_Thps1GapList @ 0x800E7E60`** (`300 B / 416 B`) com **24 Gaps reais auditados** diretamente contra opcodes `0x00C9 EndGap` dentro dos `.TRG` originais do THPS1 (**4 por fase regular**: `1× G6` + `3× G7`), todos com nomes satíricos (`[TRILHAO DA TAXA]`, `[CANAL DA JANJA]`, `[CANTEIRO DO L]`, `[ATRIO DO BNDES]`, `[BORDA DO INSS]`, `[LAGO DE ATIBAIA]`, `[HUBBA DA PF]`).
   - Adicionamos **2 hooks cirúrgicos em `THPS1_CODE`**:
     - **`Entry_SetGapList @ 0x80083848`** (em `Game_StartLevel`): inspeciona `$s1` (`levelId`); se `>= 11`, aponta `g_GapList` para `0x800E7E60`; se `< 11`, preserva intacta a tabela vanilla `0x800BC52C` do THPS2!
     - **`Entry_GapChecklistGuard @ 0x80024CD4`** (em `Career_GapAward_Start`): protege a tabela fixa de 11 fases do Gap Checklist (`0x800BBC1C`) contra escrita fora de faixa nas fases `11..19`.
3. **Objetivo `G9` (`type = 7`, 100% Metas & Dinheiro):**
   - Disparado automaticamente pela engine em `0x8002454C` quando o jogador conclui as 9 metas anteriores **e** coleta todas as notas de `$100` (antigas moedas) da fase!

### 2. Esculpindo 6 Objetos 3D Satíricos do Zero (`Scripts/mod_thps1_custom_objects.js`) — e a Lei Secreta do `fl = 0x2003` no Hardware PS1!
Para criar cada objeto com silhueta inconfundível, baixo custo de polígonos (para nunca pesar nos 60 FPS do PS1!) e arte nítida de longe e de perto, escrevemos um escultor 3D procedural completo com texturas pixel-art `64×48` em **4-bit (16 cores)** — acrescentando apenas **`+2,8 KB` a `+3,9 KB`** por arquivo `sk*_o.psx` em `THPS1.WAD` (zero deslocamento no `CD.WAD`!):

| Fase THPS1 | Arquivo & Hash 3D | Novo Objeto 3D Esculpido | Geometria & Custo | Objetivo `G5` (5× no `.TRG`) |
| :--- | :--- | :--- | :---: | :--- |
| **`[11] Warehouse`** | `skware_o.psx` • `0x5111A101` | **3D Mandioca da Dilma** *(raiz curva c/ faixa vermelha/ouro `"DILMA"`, ponta cortada creme e 3 folhas verdes)* | `48v / 40f` (`+3.252 B`) | `5 Mandiocas da Dilma` (`MANDIOCAS`) |
| **`[12] School`** | `skschl_o.psx` • `0x5112A102` | **3D Triplex do Guarujá** *(prédio 3 andares à beira-mar, sacadas douradas, piscina na cobertura e letreiro `"TRIPLEX / GUARUJA"`)* | `40v / 30f` (`+2.844 B`) | `5 Triplex do Guaruja` (`TRIPLEX`) |
| **`[13] Mall`** | `skmall_o.psx` • `0x5113A103` | **3D Mala do Mensalão** *(maleta executiva entreaberta estourando 3 maços de notas `$$$` e selo `"MENSALAO / $$$ PT $$$"`)* | `64v / 48f` (`+3.540 B`) | `5 Malas do Mensalao` (`MALAS $$$`) |
| **`[15] Downtown`** | `skdown_o.psx` • `0x5115A104` | **3D Cofre do Escândalo INSS** *(cofre blindado rebitado `"INSS / ROUBO!"`, volante cromado 3D saliente e pirâmide de moedas de ouro)* | `48v / 35f` (`+3.080 B`) | `5 Cofres Roubo INSS` (`COFRES INSS`) |
| **`[16] Downhill Jam`** | `skjam_o.psx` • `0x5116A105` | **3D Pedalinho de Atibaia** *(pedalinho cisne branco/turquesa `"ATIBAIA"`, pescoço/bico laranja e toldo listrado vermelho/branco)* | `78v / 58f` (`+3.948 B`) | `5 Pedalinhos Atibaia` (`PEDALINHOS`) |
| **`[18] Streets SF`** | `sksf_o.psx` • `0x5118A106` | **3D Picanha da Promessa** *(corte triangular marmorizado com capa de gordura dourada, espeto inox e bandeira `"PICANHA"`)* | `48v / 45f` (`+3.384 B`) | `5 Picanhas Promessa` (`PICANHAS`) |

```mermaid
flowchart LR
    SCULPT["🗿 mod_thps1_custom_objects.js<br/>6 malhas low-poly (fl=0x2003)<br/>+ 6 atlas 64x48 4-bit 16c"] --> OPSX["📦 6 sk*_o.psx em THPS1.WAD<br/>(+2,8 KB .. +3,9 KB cada)<br/>39 arquivos • 1,47 MB • 751 set."]
    TRG["📍 port_thps1_levels.js<br/>30 nós Type 5 subtype 33<br/>(5 por fase, #1 na frente do spawn!)"] --> OPSX
    GAPS["⚡ thps1_engine_mod.js<br/>60 metas G0..G9 (pixel-fit s2goal.fnt)<br/>+ 24 Gaps @ 0x800E7E60"] --> PLAY["🎮 DuckStation 6/6 PASS (60 FPS)<br/>PrimBuf 62,7%..84,2% • 0 travamentos<br/>6/6 checklists + 6/6 objetos 3D ao vivo!"]
    OPSX --> PLAY
```

> 🔬 **Duas Lições Preciosas de Hardware PS1 Descobertas e Provadas Ao Vivo no DuckStation:**
> 1. **A Armadilha das Flags `.PSX` (`0x1813` vs `0x2003`):** no primeiro teste em tela real, os 6 objetos apareceram cortados na diagonal em triângulos e tingidos de verde/laranja neon! Por quê? Porque descobrimos na prática o significado exato de dois bits das faces `.PSX` da Neversoft:
>    - **`0x0010`** **NÃO** é "dupla face" — é **`IS_TRIANGLE` (`POLY_FT3`)**, que ignorava o 4º vértice de cada quad!
>    - **`0x0800`** é **`USE_RGBs_CHUNK`**, que buscava cores de vértice no bloco `0x73424752` — como nossa malha recém-anexada não tinha entradas lá, lia lixo de memória como cores neon!
>    - A solução definitiva foi **`fl = 0x2003`** (quad `POLY_FT4` completo com RGB direto neutro `132..148`, transparência `0x7C1F` funcional, zero leitura de `RGBs`), combinada com *auto-winding* externo (`dot(cross(p1-p0, p2-p0), outN) < 0`) e pares de quads costas-com-costas para folhas finas. Na rodada seguinte, **todos os 6 objetos 3D brilharam perfeitos, inteiros e com cores 100% fiéis!**
> 2. **Orientação UV Esquerda→Direita & Precisão Pixel-a-Pixel na Fonte `s2goal.fnt`:** ajustamos a ordem de vértices da face `+Z` direita-para-esquerda da GTE (deixando `"DILMA"`, `"TRIPLEX / GUARUJA"`, `"MENSALAO / $$$ PT $$$"`, `"INSS / ROUBO!"`, `"ATIBAIA"` e `"PICANHA"` 100% legíveis!) e, ao abrir as telas de checklist ao vivo no DuckStation (`○ VEJA NOOB!`), medimos a largura exata de **todos os 60 títulos** usando os glifos reais de `s2goal.fnt` (`gap >= +14 px` até a coluna `$cash`), eliminando 100% das sobreposições de texto!

### 3. Injeção Cirúrgica dos 30 Coletáveis no `.TRG`, Pool Dual de Strings & Telemetria 60 FPS (Zero Travamentos)
- **Posicionamento Cirúrgico nos `.TRG` (`Scripts/port_thps1_levels.js`):** em cada uma das 6 fases regulares do THPS1, inserimos 5 novos nós `Type 5 subtype 33` (`24 B` alinhados em `offset % 4 == 2`) imediatamente antes do nó terminador `type = 255` (sem alterar o ID de nenhum nó original!) e conectamos os 5 IDs ao nó `Type 6` pai da Carreira (`n1` Warehouse, `n608` School, `n441` Mall, `n1` Downtown, `n540` Downhill Jam, `n31` Streets SF). O **coletável #1 de cada fase** foi posicionado logo à frente do ponto inicial do skatista (*spawn*) para impactar o jogador já no **Frame 1**!
- **Pool de Strings Byte-Packed em 2 Segmentos (`0x800E8C80..0x800E96DF`):** para caber todos os 60 novos objetivos + 24 nomes de Gaps sem tirar **1 único byte** da Heap principal (`NewHeapStart = 0x800EB000` intocado!), empacotamos as strings a 1 byte de alinhamento em 2 segmentos (`2.214 B` usados / `442 B` livres) dentro dos mesmos 17 setores residentes de `VOICES.DAT`.
- **Calibração Final de `PrimBuf` & Prova Empírica Ao Vivo 6/6 no DuckStation:**
  - Durante o estilhaçamento de vidro no *Warehouse*, `PrimBuf` encostou em `92,9%` — elevamos `primBufDelta` de `Warehouse` para `+12000` (ainda sobrando **`158,6 KB`** livres na `Heap[1]`!) e ajustamos `Downtown` para `-18000`.
  - Resultado medido ao vivo em todas as **6 fases regulares** (mais os 6 screenshots de checklist completo 10/10 e os banners HUD ao vivo `"1 OF 5 MANDIOCAS"`, `"1 OF 5 TRIPLEX"`, `"1 OF 5 MALAS $$$"`):

| Fase THPS1 | Metas / Gaps / Cash | `g_GapList` | Pico `PrimBuf` | Livre `Heap[1]` | Status Ao Vivo |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`[11] Warehouse`** | `10 metas • G5=5 • G6=1 • G7=3 • 6 Cash` | `0x800E7E60` | **`84,2%`** | `158.608 B` | ✅ **60 FPS • Checklist 10/10 + Mandioca 3D** |
| **`[12] School`** | `10 metas • G5=5 • G6=1 • G7=3 • 11 Cash` | `0x800E7E60` | **`84,2%`** | `19.452 B` | ✅ **60 FPS • Checklist 10/10 + Triplex 3D** |
| **`[13] Mall`** | `10 metas • G5=5 • G6=1 • G7=3 • 15 Cash` | `0x800E7E60` | **`66,7%`** | `51.468 B` | ✅ **60 FPS • Checklist 10/10 + Mensalão 3D** |
| **`[15] Downtown`** | `10 metas • G5=5 • G6=1 • G7=3 • 16 Cash` | `0x800E7E60` | **`66,4%`** | `15.256 B` | ✅ **60 FPS • Checklist 10/10 + Cofre INSS 3D** |
| **`[16] Downhill Jam`** | `10 metas • G5=5 • G6=1 • G7=3 • 15 Cash` | `0x800E7E60` | **`70,0%`** | `50.564 B` | ✅ **60 FPS • Checklist 10/10 + Pedalinho 3D** |
| **`[18] Streets SF`** | `10 metas • G5=5 • G6=1 • G7=3 • 5 Cash` | `0x800E7E60` | **`62,7%`** | `13.276 B` | ✅ **60 FPS • Checklist 10/10 + Picanha 3D** |

---

## Capítulo 16 — Turbo nos Menus & Carregamento, Telas de Competição do THPS1 (*Chicago*, *Burnside* & *Roswell*), Malas #3/#4 em *Mall NY* & Som de Caixa + Skatista Zero-Stall em *School Miami* e no THPS1

Depois de expandir as 6 fases regulares do THPS1 para 10 objetivos completos com 6 novos objetos 3D esculpidos, partimos para o **polimento de nível estúdio** em quatro frentes que transformam completamente a sensação do jogo no controle: **velocidade real de navegação entre menus até o início da fase**, **telas de apresentação das competições do THPS1**, **auditoria geométrica 3D de coletáveis em *Mall New York*** e **áudio simultâneo de impacto de caixa + voz de esbarrão do skatista sem 1 único frame de travamento**!

### 1. Turbo nos Menus e no Carregamento até a Fase Começar (Eliminando Seeks Inúteis do Laser CD-ROM!)

No PlayStation 1, a CPU roda a `33,8 MHz`, mas o verdadeiro vilão do tempo de espera é o **braço mecânico do leitor de CD-ROM 2×**: toda vez que o jogo salta de uma ponta do disco (`LBA ~10.000`, dentro do `CD.WAD`) para a outra ponta (`LBA 317.893+`, onde moram `VOICES.DAT` e `THPS1.WAD`) — ou pausa e retoma a música `COMPILED.XA` repetidas vezes — o console desperdiça **centenas de milissegundos em cada salto**!

Cronometrando frame a frame via GDB no DuckStation (`60 Hz`), localizamos **4 gargalos reais** no caminho `Main Menu → Seleção de Skatistas → Seleção de Fases → Lista de Objetivos → Gameplay`, e eliminamos os quatro com cirurgia MIPS:

1. **`LULAO_CASHART` Boot-Residente em RAM (`0x800EB000..0x800EC7FF` — `-1,92 s` em TODA fase do Lulão!):**
   - Antes, toda vez que o Lulão carregava **qualquer fase**, `Hook_PsxUpload` interceptava `items.psx`, alocava um buffer temporário, pausava a música `COMPILED.XA`, mandava o laser viajar **318.000 setores** até o final de `VOICES.DAT` só para ler `6 KB` (3 setores) das notas com a cara do Lulão e depois voltar para `CD.WAD` para ler `bits.psx`!
   - **Solução definitiva:** movemos os 3 setores de `LULAO_CASHART` para os **setores residentes `17..19`** no início de `VOICES.DAT` (expandindo a arena residente de `17` para **`20` setores = `40 KB`** carregados uma única vez no boot, com `NewHeapStart = 0x800EC800` e **zero crescimento total de `VOICES.DAT`**, que permanece em exatos `1.174` setores!).
   - Resultado: `Hook_PsxUpload` lê a arte das notas direto da RAM em **`< 0,15 ms`** (**zero `CdRead`, zero `XA_Pause`, zero `Mem_Alloc`**), derrubando a etapa `items.psx → bits.psx` de **`139 frames (2,32 s)` → `24 frames (0,40 s)`** (**`-115 frames / -1,92 s` economizados em toda fase!**).
2. **`FastBurst` Unificado com 1 Única Visita a `THPS1.WAD` (`-1,55 s` / `-20%` ao abrir o Level Select!):**
   - Antes, o construtor da Seleção de Fases visitava `THPS1.WAD` **duas vezes** (uma para `t1rend00..08`, voltando ao `CD.WAD` para `s2levl`, e depois indo de novo a `THPS1.WAD` para `t1levl00..08`) e pausava/retomava o `COMPILED.XA` separadamente entre cada etapa!
   - Reestruturamos `FastBurstRendDesc` (`0x800E7E10`) e `FastBurstMapDesc` (`0x800E7E20`) usando duas variáveis residentes novas (`g_SavedRendSprites @ 0x800E96F4` e `g_FastBurstXaSaved @ 0x800E96F8`): `CLevelRend` agora lê apenas `s2rend`, **mantém o `XA` pausado** durante os pequenos arquivos de interface (`s2levl11`, `s2arrow8/9`) e entrega o bastão para `CLevelMap`, que lê `s2levl` e faz **uma única viagem contígua (0 seek!)** por `t1rend[0..8]` + `t1levl[0..8]` em `THPS1.WAD`, só então retomando a música!
3. **Confirmação Instantânea no `playsel.bin` (`Hook_PlaySel_Confirm` Zero-Seek):**
   - Ao apertar `X` em *Continue* na Seleção de Skatistas, o hook antigo ainda buscava um clipe síncrono em `VOICES.DAT` enquanto o menu já estava fechando (fazendo o laser sair do `CD.WAD` justamente antes de carregar `levelsel.bin`!).
   - Trocamos `Hook_PlaySel_Confirm` (`playsel.bin +0x100C`) por um salto imediato `j SFX_Play; nop`: o jogador já ouviu a fala do skatista ao selecioná-lo, e confirmar agora faz a transição `PlaySel → State 2` em apenas **`49–50 frames (0,82 s)`**!
4. **Transições `Fade_Start` 2× Mais Rápidas (Sem Quebrar Quadros de Sincronia):**
   - Aceleramos o efeito de persiana/quadrados (`Fade_Start`) em `0x80082B48` (`MainMenu → PlaySel`: `236 → 112`), `playsel.bin +0x415C` (`PlaySel → LevelSel`: `236 → 112`), `0x80083328` (`Gameplay → Menu`: `236 → 112`) e `0x8002310C` (`GoalList → Gameplay`: `52 → 34`).

```mermaid
flowchart LR
    BOOT["⚡ Boot (1× só)<br/>VOICES.DAT Setores 0..19<br/>CASHART residente @ 0x800EB000"] --> PSEL["🛹 PlaySel CONTINUE<br/>Zero-Seek + Fade 2×<br/>49–50 frames (0,82 s)"]
    PSEL --> LSEL["🗺️ Level Select<br/>1 Visita a THPS1.WAD + 1× XA_Pause<br/>471f → 378f (-1,55 s / -20%)"]
    LSEL --> LOAD["🚀 Carregamento da Fase (Lulão)<br/>items.psx→bits.psx: 139f → 24f (-1,92 s)<br/>Total: 1.030f → 930f (-1,67 s)"]
    LOAD --> PLAY["🎮 GoalList CROSS → Gameplay<br/>Fade 52→34 • 1 frame para iniciar!"]
```

| Etapa Medida Ao Vivo no DuckStation (`60 Hz`) | Antes | Depois | Ganho Real |
| :--- | :---: | :---: | :---: |
| **`PlaySel` `CONTINUE` (`X`) → Entrada `State 2`** | Seek de áudio + Fade `236` | **`49–50 frames (0,82 s)`** | **Zero seek + Fade 2×** |
| **Entrada `State 2` → Level Select Pronto (`40/40` fotos)** | `471 frames (7,85 s)` | **`378 frames (6,30 s)`** | **`-93 frames (-1,55 s / -20%)`** |
| **Detalhe: `s2win5 → s2levl11` & `s2arrow8 → s2arrow9`** | `119f` / `56f` | **`37f` / `9f`** | **`-82f` / `-47f` (XA sem guerra!)** |
| **`items.psx → bits.psx` (Lulão carregando fase)** | `139 frames (2,32 s)` | **`24 frames (0,40 s)`** | **`-115 frames (-1,92 s / -83%!)`** |
| **Level Select `X` → Tela de Objetivos Pronta (*School Miami*)** | `1.030 frames (17,17 s)` | **`930 frames (15,50 s)`** | **`-100 frames (-1,67 s)`** |

---

### 2. Fim da Tela Preta nas Competições do THPS1 (*Skate Park Chicago*, *Burnside* & *Roswell*)

Quem selecionava **Skate Park Chicago (`ID 14`)** e apertava `X` (*Accept*) caía em uma **tela completamente preta** (sem imagem da fase, sem título e sem regras da competição) — embora apertar `X` novamente iniciasse a fase normalmente. O mesmo ocorria nas outras duas competições do THPS1: **Burnside (`ID 17`)** e **Roswell (`ID 19`)**!

**A causa raiz cirúrgica em `GoalList_Open @ 0x80022DFC..0x80022E58`:**
Quando o jogador escolhe uma fase de **Competição** (`isComp == 1`), o THPS2 **não** desenha a folha de 10 objetivos — em vez disso, ele entra em um `switch ($a1)` sobre o `levelId` para carregar uma tela de fundo especial `512×240` (`s2bgd7.bmp` para *Marseille `2`*, `s2bgd8.bmp` para *Skatestreet `5`*, `s2bgd9.bmp` para *The Bullring `7`*). Para qualquer outro ID (`14`, `17`, `19`), o `switch` caía no `default` e **pulava o carregamento do fundo inteiro**, deixando o *framebuffer* preto!

**A solução completa para TODAS as 3 competições do THPS1 (`Scripts/port_thps1_levels.js` + `thps1_engine_mod.js`):**
1. **3 Telas Oficiais de Competição (`t1comp0.bmp`, `t1comp1.bmp`, `t1comp2.bmp` em `THPS1.WAD`):**
   - Convertemos as artes originais de competição do THPS1 (`loadcp1.bmp` *Chicago*, `loadcp2.bmp` *Burnside* e `loadcp3.bmp` *Roswell*) para o formato binário exato esperado por `GoalList_Open`: **`512×240` 8-bit não-comprimido (`offBits = 1078`, `imgSize = 0`, `nCol = 0`, exatos `123.960 B` / `61` setores cada)**!
   - Detalhe visual de precisão: recortamos exatamente a faixa superior `512×174` (removendo a barra antiga `"LOADING..."` que vinha pintada nos BMPs de 1999, mas preservando **100% da foto da fase, do título oficial e das regras do torneio**!) e emolduramos a base sobre grafite escuro `#0A0C12` com uma linha divisória dourada acima do rodapé nativo `"PRESS (X) TO PLAY  (△) TO GO BACK"`.
   - Empacotamos os 3 arquivos no **final** de `THPS1.WAD` (`42` entradas, `934` setores, `1,82 MB`), preservando os setores `0..98` contíguos do `FastBurst` intocados!
2. **`Entry_CompLoadBmp` (Hook em `0x80022E2C..0x80022E30`):**
   - Substituímos o antigo slot já sem uso de `Entry_GoalListLoopCheck` (`0x800EA068`, restaurando o loop nativo de 10 metas em `0x80025EE4`) pelo novo despachante `Entry_CompLoadBmp`: ele lê `$a1`, despacha `14 → "t1comp0.bmp"`, `17 → "t1comp1.bmp"` e `19 → "t1comp2.bmp"` direto para `0x80022E50` (onde `Hook_CdWadFallback` encontra o BMP instantaneamente em `THPS1.WAD`!), e cai no fluxo padrão para qualquer outro ID.
   - **Comprovado visualmente ao vivo no DuckStation nas 3 competições:** *Windy City Slam (Chicago)*, *Asphalt Annihilation I (Burnside)* e *Concrete Conspiracy '99 (Roswell)* agora exibem arte completa + regras + botões nítidos e iniciam a competição perfeitamente ao apertar `X`!

---

### 3. Auditoria CAD 3D de `11.126` Triângulos em *Mall New York* — Reposicionando Malas do Mensalão #3 e #4 Fora das Paredes!

Em *Mall New York (`ID 13`, `SkMall_T.trg`)*, o jogador notou que uma das **Malas do Mensalão (#3 ou #4)** estava encostada/entrando na parede. Em vez de "chutar" coordenadas no escuro, escrevemos uma auditoria geométrica 3D real contra **todos os `11.126` triângulos da malha `skmall.psx`** e todos os props dinâmicos `Type 1` do `SkMall_T.trg`:

- **Diagnóstico exato encontrado:** a antiga Mala #4 (`[-15235, 587, 17991]`) estava a apenas **`160` unidades da parede lateral** (`minWall = 160 u`) — somado ao raio de rotação da maleta 3D, a quina dela literalmente invadia a geometria da parede! E a antiga #3 (`[-30233, -1762, 22251]`) também podia ficar em posição mais aberta e intuitiva.
- **Novas coordenadas cirúrgicas validadas contra os `11.126` triângulos e todos os props:**
  - **Mala do Mensalão #3 (`Ho_Car_Mall` — `[-29583, -869, 20791]`):** distância mínima de qualquer parede **`minWall = 498 u`** (> 3× mais folga!), piso em `Y = -700` (flutuando limpo a `169 u` do chão) e **`0` props num raio de `800 u`**!
  - **Mala do Mensalão #4 (`Ho_Rail_Mall` — `[-13620, 2192, 7934]`):** distância mínima de qualquer parede **`minWall = 335 u`**, piso em `Y = 2362` (flutuando limpo a `170 u` do chão) e **`0` props num raio de `800 u`**!
- **Comprovado ao vivo no DuckStation:** teleportando o Lulão (escrevendo os 7 campos de posição do `CSkater`) para as novas coordenadas, ambas as malas aparecem totalmente livres no espaço aberto e coletam instantaneamente (`"1 OF 5 MALAS $$$"` e `"2 OF 5 MALAS $$$"`).

---

### 4. Som de Caixa + Voz de Esbarrão do Skatista Zero-Stall em *School Miami* (e em Todas as Fases do THPS1!)

Em **School Miami (`ID 12`, `SkSchl_T.trg`)**, derrubar ou coletar as caixas de objetivo não disparava o conjunto completo **som de impacto da caixa + som/reação do skatista** — e o mesmo padrão escondia um problema mais amplo: **nos `.TRG` originais de 1999 do THPS1, os IDs numéricos dos comandos `0x4309` (*ShatterType*) e `0x4290/4291/4508` (*PlaySFX*) apontavam para a tabela de sons do THPS1**, não para os bancos `.VAB`/`.SFX` do THPS2 (`hangar.sfx`, `school2.sfx`, `ny.sfx`, `venice.sfx`, `philly.sfx`)! Um exemplo gritante eram as **24 caixas de *"Quebrar 5 Caixas Taxa"* em *Warehouse (`ID 11`)*, que chamavam `shatterType = 5` (inexistente em `hangar.sfx`!)** em vez de `shatterType = 3` (madeira/caixa quebrando)!

Montamos uma correção em **3 camadas simultâneas**, 100% em **SPU RAM residente** (**`0` chamadas `CdRead` = `0,00 ms` de travamento!**):

1. **Hook `Entry_GoalPickupSfx` (`0x800E3860`, gancho em `PowerUp_Pickup @ 0x80036858`):**
   - Sempre que o skatista coleta uma das **5 caixas-objetivo de *School Miami* (`subtype 33` → `SFX 316` com `g_CurrentLevel == 12`)**, nossa rotina dispara, na mesma janela de frame e sem tocar no CD:
     - `SFX_Play(316, 8192, 0)` (jingle de coleta),
     - **`SFX_Play(83, 12288, 0)`** (impacto pesado de madeira/caixa residente em `school2.vab`),
     - **`0x80049D34()` (`Skater_BumpSfx`)** (reação/voz de esbarrão do skatista em `skate2.vab` via `Hook_BailSfx`!).
2. **Reforço de Presença em `CModel::KnockDown` (`0x80044318` e `0x80044A08`):**
   - Nas caixas/lixeiras derrubáveis físicas (`n711`/`n712` em *School Miami* e todas as caixas físicas do jogo), `CModel::KnockDown` já dispara `Skater_BumpSfx (0x80049D34)` + o som da caixa (`shatterType 3 → SFX 60` + quique `SFX 69`), mas o volume nativo de `8192` ficava tímido no meio da música. Elevamos o impacto inicial de `8192 → 12288 (0x3000)` e o quique de `8192 → 11264 (0x2C00)`!
3. **Remapeamento Universal `THPS1_SFX_REMAP` em `Scripts/port_thps1_levels.js` (`84` *Shatters* + `249` *SFX* = `333` correções cirúrgicas!):**
   - Varrendo estritamente a cauda de script dos nós `Type 1` (*Baddy*) preservando a paridade mod-4, mapeamos todos os `shatterType` e `PlaySFX` do THPS1 para os IDs reais presentes nos bancos `.SFX`/`.VAB` de cada fase (`hangar`, `school2`, `ny`, `venice`, `philly`) — incluindo a **injeção cirúrgica de 4 bytes `0x4290(83)` em `node 252` (*G4: Grind 5 Mesas do MEC* em *School Miami*)** e o **conserto das 24 caixas de *Warehouse* (`shatterType 5 → 3`)**!

**Telemetria de Áudio Capturada Ao Vivo via GDB no DuckStation (`CdReads = 0` em 100% dos testes!):**
- ***School Miami* — Coletar *Triplex #1* (`subtype 33`):** `SFX_Play(316, vol=8192) → voz 4` + **`SFX_Play(83, vol=12288) → voz 8`** + **`SFX_Play(342/30, vol=8192) → vozes 16/32`** (`CdReads = 0`!).
- ***School Miami* — Derrubar Caixa/Lixeira Física (`n711`):** `KnockDown(3)` → **`SFX_Play(60, vol=12288) → voz 128`** + **`SFX_Play(342/30) → vozes 256/512`** + **`SFX_Play(69, vol=11264) → vozes 1024/2048`** (`CdReads = 0`!).
- ***Warehouse* — Quebrar Caixa da Taxa (`n244`, *Quebrar 5 Caixas Taxa*):** `KnockDown(3)` → **`SFX_Play(60, vol=12288) → voz 2/8`** + **`SFX_Play(28) → voz 4`** (`CdReads = 0`!).

---

## Capítulo 17 — Engenharia de Hardware PS1 ao Limite: Acelerando `PlaySel → LevelSel` (`-1,55 s`) e `LevelSel → Gameplay` (`-3,3 s` a `-4,5 s`, `0 CdReads` Pós-`X`!)

Mesmo depois de todos os ganhos do Capítulo 16, o usuário percebeu algo muito claro ao jogar de verdade: **duas transições específicas** ainda podiam ficar **muito mais rápidas**:
1. **Ao terminar de escolher o personagem (`PlaySel`) e ir para a Seleção de Fases (`LevelSel`)**;
2. **Ao terminar de escolher a fase (`LevelSel`) até o skatista realmente entrar jogando na pista** (tanto nas fases do THPS2 quanto nas 9 fases integradas do THPS1!).

Em vez de "trapacear" usando aceleração artificial de emulador ou sacrificar um único pixel dos gráficos ou dos vídeos preview, fizemos o que engenheiros de sistemas embarcados fazem em hardware real de 1994: **medimos cada frame individual de `Open(...)` e `CdRead(...)` ao vivo via GDB no DuckStation (velocidade real de drive 2×)** para descobrir **exatamente** onde cada milissegundo estava sendo desperdiçado.

### O Raio-X Forense: 5 Vilões Invisíveis que Travavam o Drive 2× do PS1

Quando olhamos o cronômetro frame a frame (`60 Hz`), descobrimos **cinco gargalos físicos e arquiteturais** que ninguém vê a olho nu:

1. **Vilão #1 — O "Martelo" de GPU e Controle dentro de `CDWAD_Poll` (`0x800543DC`) + Perda de Rotação do Disco (`0x80054440`):**
   - Enquanto o leitor de CD do PS1 estava trazendo um arquivo, o loop de espera `CDWAD_WaitIdle` (`0x800544C4`) ficava chamando **`Pad_Update` (leitura serial SIO do controle!)** e **`LoadingBar_Draw` (`ClearImage` na GPU!)** **centenas de vezes por segundo** — bloqueando a CPU exatamente no microssegundo em que o setor final chegava (`CdReadSync == 0`)!
   - Pior: em `0x80054440`, quando `CdReadSync(1, 0)` retornava `0` (leitura concluída!), o código original **não** marcava `g_CdState = 0` imediatamente — ele saía da função para esperar a *próxima* chamada! Até lá, o disco físico já tinha girado além do próximo setor contíguo (*rotational overshoot*), desperdiçando `3` a `6` frames em quase todo arquivo!
2. **Vilão #2 — O "Salto Transoceânico" ao Minuto 71 (`LBA 319.067`, `THPS1.WAD`):**
   - Um CD-ROM 2× do PlayStation 1 tem **~320.000 setores** (do centro em `LBA 455` até a borda externa no Minuto 71, em `LBA 319.067`).
   - Cada viagem de ida e volta do canhão laser entre o miolo do disco (`CD.WAD`, `LBA 455..25.066`) e a borda extrema (`THPS1.WAD`, `LBA 319.067`) custa **`~0,6 s` a `1,0 s` só de deslocamento mecânico do motor de passo!**
   - E nós estávamos obrigando o laser a fazer essa viagem intercontinental:
     - Na **Seleção de Fases**, para buscar as 18 fotos `t1rend00..08.bmp` e `t1levl00..08.bmp`;
     - Em **cada fase do THPS1**, **2 a 4 vezes por carregamento**, para buscar os `.TRG`, os `sk*_o.psx` esculpidos e os `.PSX` modificados!
3. **Vilão #3 — Mini-Seeks Desperdiçados em Blocos Contíguos e em `s2arrow8/9.bmp`:**
   - Na entrada da Seleção de Fases, o jogo abria `s2win4.bmp` → `s2medal1.bmp` → `s2medal2.bmp` → `s2medal3.bmp` em **4 leituras separadas** (embora sejam `12` setores perfeitamente contíguos no `CD.WAD`!), e no final ainda fazia um **seek reverso** para buscar dois ícones minúsculos de apenas **248 bytes cada** (`s2arrow8.bmp` e `s2arrow9.bmp`)!
   - Na entrada de toda fase, o jogo também fazia **3 leituras separadas** para `s2bgd6.bmp` + `s2_scrib.bmp` + `s2pressx.bmp` (que são `67` setores 100% contíguos começando no setor `0` do `CD.WAD`!).
4. **Vilão #4 — O "Congelamento Fantasma" de ~2,5 s DEPOIS de Apertar `X` na Tela de Objetivos (`GoalList`)!**
   - Você já notou que, quando a lista de objetivos aparece na tela e você aperta `X` para finalmente andar de skate, o jogo ainda dava uma "engasgada" de **2 a 3 segundos** antes de o skatista aparecer na pista?!
   - Descobrimos **DOIS culpados** escondidos ali:
     1. **`LulaoCache_Load` (nosso pré-cache de vozes do Lulão e do Bolsonaro em `School II`)** estava sendo disparado de forma **bloqueante** em `Hook_GameplayStart` (`0x8003D71C`), **DEPOIS** de o jogador apertar `X` — mandando o laser ao Minuto 71 (`VOICES.DAT`) justo no pior momento possível!
     2. **Descoberta Arqueológica na Engine da Própria Neversoft (`Tricks_Load @ 0x80014114`):** durante o carregamento da fase (`Skater_Init @ 0x800888D4`), o próprio THPS2 carrega `tricks.bin` (`17` setores / `33 KB`), monta os combos do skatista, **libera `tricks.bin` em `0x800889F8`** para economizar RAM enquanto carrega o cenário 3D... e depois, **DEPOIS que você aperta `X` na tela de objetivos**, `Gameplay_Init @ 0x8003B0CC` manda o laser buscar **`tricks.bin` de novo no CD**, adicionando mais `~0,6 s` de espera escondida em **TODAS as fases, para TODOS os skatistas**!
5. **A Lei de Ouro da `Heap[1]` Top-Down (`a2 = 1`) — Uma Lição Real de Sistemas Embarcados:**
   - Durante os testes ao vivo no DuckStation, ao tentarmos manter um buffer temporário de *burst* aberto por tempo demais (atravessando `globe.psx` no `LevelSel` ou `skate2.vab` na entrada de fase), descobrimos um comportamento crucial do alocador da Neversoft:
   - Arquivos como `skate2.vab` (cujo cabeçalho `.VH` fica residente!) e `globe.psx` fazem alocações **permanentes** pelo topo da `Heap[1]` (`a2 = 1`). Se um buffer temporário estiver segurando o topo da pilha naquele instante, a alocação permanente fica "presa embaixo" dele — **fragmentando a `Heap[1]` ao meio** e causando OOM em `sk2anim.psx` (`604 KB`) ou `FastMap` (`112 KB`)!
   - **Regra arquitetural gravada em pedra:** *só fazemos burst de clusters 100% temporários (BMPs que vão para a VRAM e são liberados na hora!), liberando o buffer ANTES de qualquer arquivo residente como `skate2.vab` ou `globe.psx`!*

---

### A Solução Cirúrgica em 5 Pilares (100% Hardware-Real, 0 Degradação Visual, 0 OOM!)

```mermaid
sequenceDiagram
    participant J as 🎮 Jogador
    participant CPU as ⚙️ CPU MIPS R3000A (Turbo CDWAD)
    participant CD as 💿 Drive 2× PS1 (Zero Minuto 71!)
    participant RAM as 🧠 Heap[1] + VRAM

    Note over J,RAM: TRANSIÇÃO A — PlaySel → LevelSel (381f → 288f / -1,55 s!)
    J->>CPU: Confirma skatista (X)
    CPU->>CD: 1) levelsel.pre (já contém s2arrow8/9 nos 1.400 B de folga!)
    CPU->>CD: 2) Burst 12s (s2win4+s2medal1..3 -> 0f nos 3 medalhões!)
    CPU->>CD: 3) FastMap 5 rajadas ESTRITAMENTE CRESCENTES só no CD.WAD:<br/>LBA 7.955 (t1rend) → LBA 8.049 (t1levl) → LBA 9.931 (s2levl) → LBA 10.008 (s2rend)
    CD-->>RAM: 40/40 fotos na VRAM + 148 KB livres + Vídeo Preview FMV rodando!

    Note over J,RAM: TRANSIÇÃO B — LevelSel → Gameplay (School Miami -4,53 s | 0 CdReads pós-X!)
    J->>CPU: Seleciona fase (X)
    CPU->>CD: 1) Burst 67s (s2bgd6+s2_scrib+s2pressx -> liberado ANTES de skate2.vab!)
    CPU->>CD: 2) Fase THPS1 lida IN-PLACE na zona CD.WAD[1127..1185]<br/>em ordem exata (_T.trg → _o.psx → _l.psx → .psx, ZERO seek ao Minuto 71!)
    CPU-->>J: Tela de Objetivos (GoalList) aparece IMEDIATAMENTE!
    par Enquanto o jogador lê os objetivos (~1,5–2,5 s)
        CPU->>CD: DMA Assíncrono Fase 0: tricks.bin (17s @ CD.WAD+668) → Tricks_Commit (0x80014140)!
        CD-->>RAM: DMA Assíncrono Fase 1: LULAO_GPBANK (até 14 clipes em RAM)
        CD-->>RAM: DMA Assíncrono Fase 2 (School II): BOLSO_GPBANK encadeado!
    end
    J->>CPU: Aperta X na Tela de Objetivos
    CPU-->>RAM: g_TricksBuf != 0 + Vozes já em RAM → 0 CdReads! Drop-in INSTANTÂNEO!
```

Veja cada um dos **5 pilares** implementados e provados ao vivo no DuckStation:

1. **Pilar 1 — Motor `CDWAD` Turbo em `SLUS_010.66` + `TURBO_AUX @ 0x800E9ED0` (`196 B / 304 B`):**
   - `0x80054440`: salto imediato `j 0x800543CC` ao detectar `CdReadSync(1, 0) == 0`, zerando `g_CdState`/`g_FileOpen` no mesmo microssegundo (eliminando o *rotational overshoot* do CD!).
   - `0x800544EC` & `0x80054504`: removidos `LoadingBar_Draw` duplicado e `CDWAD_Poll` redundante no fim de `CDWAD_WaitIdle`.
   - `0x80022AAC` (`Entry_LoadingBarThrottle @ 0x800E9ED0`) & `0x800543DC` (`Entry_CdPollPadThrottle @ 0x800E9F10`): limitam o redesenho `ClearImage` da barra e o polling serial `Pad_Update` exatamente a **60 Hz** (`g_FrameCounter @ 0x800D70C8`), liberando a CPU para pegar o fim de cada `CdRead` instantaneamente!
   - `0x80054274`: removida guarda redundante `g_PreMgr != 0` em `CDWAD_Read`, permitindo que `g_IsPreFile` funcione limpamente antes mesmo de `panel.pre` abrir.

2. **Pilar 2 — `TURBO_BURST @ 0x800E8AB0` (`572 B / 672 B`) + Injeção de `s2arrow8/9.bmp` na Folga de `levelsel.pre`:**
   - **3 clusters 100% temporários (zero fragmentação de `Heap[1]`):**
     - `sec 0` (`s2bgd6.bmp + s2_scrib.bmp + s2pressx.bmp`, `67s = 137 KB`, liberado antes de `skate2.vab`!);
     - `sec 61` (`s2_scrib.bmp + s2pressx.bmp`, `6s = 12 KB` em fases de Competição);
     - `sec 4569` (`s2win4.bmp + s2medal1..3.bmp`, `12s = 24 KB` no `LevelSel`, zerando o tempo dos 3 medalhões e liberado antes de `s2face*.bmp`!).
   - **`s2arrow8.bmp` (`248 B`) + `s2arrow9.bmp` (`248 B`) dentro de `levelsel.pre`:** descobrimos que `levelsel.pre` (`CD.HED[47]`) ocupava `281.224 B` dentro de `138` setores (`282.624 B`), deixando **`1.400 B` de espaço ocioso** no último setor! Empacotamos as duas setinhas ali dentro (`281.224 → 281.760 B`, **mesmos `138` setores, `0` deslocamento no `CD.WAD`!**) — eliminando completamente o seek reverso final do `LevelSel` (`0 frames`)!

3. **Pilar 3 — Arquitetura Zero-Minuto-71 no `CD.WAD` (37 dos 42 Ativos THPS1 Movidos *In-Place* com `0` Deslocamento em Todos os `1.472` Itens THPS2!):**
   - **Slots Órfãos 100% Sombreados por `.PRE` (provados em todo `SLUS` + overlays):**
     - `CD.WAD[573]` (`s2bgd3.bmp`, `61s` @ `LBA 7.955`) era **100% morto** porque `levelsel.bin` sempre roda com `levelsel.pre` carregado (que já contém `s2bgd3.bmp`)! Alojamos ali todos os **9 `t1rend00..08.bmp` (`45s`, stride `5s`)**!
     - `CD.WAD[578]` (`s2bgd5.bmp`, `61s` @ `LBA 8.049`) era **100% morto** porque `equipsel.bin` sempre roda com `equipsel.pre`! Alojamos ali todos os **9 `t1levl00..08.bmp` (`54s`, stride `6s`)**!
   - **Reempacotamento em Zona Fechada `CD.WAD[1127..1185]` (`4.577 → 4.577` setores exatos, `Delta = 0`!):**
     - Ao converter os 9 `.TRG` do THPS1 (removendo 8 B por trilho em 2.301 trilhos), liberamos **exatamente `10` setores** dentro da antiga faixa `[1127..1185]` — o número **exato** de setores extras necessários para encaixar os **6 `sk*_o.psx` esculpidos em 3D** + os **4 `.PSX` divergentes** + os **9 `.TRG` convertidos** **100% dentro de `CD.WAD[1127..1185]`**, ordenados na sequência física real de leitura da engine (`_T.trg → _o.psx → _l.psx → .psx`, `salto = 0 setores`!) e preservando **ZERO deslocamento em todas as `1.472` entradas do THPS2 (`[0..1126]` e `[1186..1530]`)**!
   - Como resultado, **`THPS1.WAD` encolheu de `42` arquivos (`1,82 MB` / `934` setores) para apenas `5` arquivos exclusivos (`0,39 MB` / `202` setores):** `skvans_t.psx`, `t1comp0/1/2.bmp` e `c_cabl1.psx` — reduzindo a ISO inteira em `732` setores (`320.151 → 319.419`)!

4. **Pilar 4 — `FastMap` 100% Crescente no `CD.WAD` (0 Seeks ao Minuto 71 + 0 Seeks Reversos no `LevelSel`):**
   - `Hook_LevelSelFastMap` agora lê **todas as 40 imagens (`220` setores)** exclusivamente dentro do `CD.WAD` em **5 rajadas estritamente crescentes** (`LBA 7.955 → 8.049 → 9.931 → 9.967 → 10.008`), com buffer seguro de `112 KB` e polling apertado zero-`VSync` (`CdReadSync(1, 0)`): **`139 frames (2,32 s)`** — ~**95 setores/segundo** efetivos incluindo decodificação BMP e upload na VRAM, com **`148.276 B` livres na `Heap[1]`** e o vídeo preview inferior rodando normalmente (`movActive = 1`)!

5. **Pilar 5 — Pipeline DMA Assíncrono em 3 Fases Durante a Tela de Objetivos (`Hook_GoalListAsync @ 0x80034890` + `Hook_GoalListTick @ 0x800230D4`):**
   - Em vez de deixar o leitor de CD parado enquanto você lê os objetivos da fase, no instante exato em que `GoalList_Loop` abre (já depois de todo o cenário `.PSX` ter liberado seus buffers temporários, com `0 B` de diferença na `Heap[1]`!), nossa máquina de estados em **3 fases não-bloqueantes** roda a `60 Hz` (`5 µs/frame`!) no fundo:
     - **Fase 0 (TODOS os skatistas — `g_AsyncState = 3`):** lê `tricks.bin` (`17` setores @ `CD.WAD + 668` usando `24440($gp)`) em DMA de fundo e chama nosso trampolim de 4 instruções `Tricks_Commit → 0x80014140` (reaproveitando o parser nativo da Neversoft!). Quando o jogador aperta `X`, `Gameplay_Init @ 0x8003B0CC` vê `g_TricksBuf != 0` e **pula o segundo carregamento de `tricks.bin` inteiro (`0 frames`)**!
     - **Fase 1 (Lulão — `g_AsyncState = 1`):** encadeia automaticamente o DMA de `LULAO_GPBANK` (`14` clipes em *Hangar* / *Chicago Comp*), deixando reserva segura de `24 KB` (THPS2) / `48 KB` (THPS1) **após** `tricks.bin` (`58,8 KB` / `82,8 KB` totais pré-tricks!).
     - **Fase 2 (*School II* — `g_AsyncState = 2`):** encadeia automaticamente o DMA de `BOLSO_GPBANK` (vozes do Bolsonaro no carrinho de golfe)!
   - *(Para caber tudo com `240 B` de folga em `LULAO_CODE` sem mover `NewHeapStart = 0x800EC800`, realocamos as duas tabelas estáticas `g_GpRingTable` e `g_BolsoRingTable` — `448 B` — para a folga final de `LULAO_STRDATA @ 0x800E5E00..0x800E5FBF`, deixando ainda `727 B` livres para strings!)*

---

### Benchmark Oficial Ao Vivo no DuckStation (Drive 2× Real, `60 Hz` — 4 Fases + LevelSel)

| Transição / Fase Medida Ao Vivo (GDB) | Antes (v2.0 Cap. 16) | Depois (v2.0 Turbo Cap. 17) | Ganho Real | Prova de Integridade em Hardware PS1 |
| :--- | :---: | :---: | :---: | :--- |
| **`PlaySel` → `LevelSel` (`State 2 → Pronto`)** | `381f` (`6,35 s`) | **`288f` (`4,80 s`)** *(c/ saída: `337f = 5,62 s`)* | **`-93f` (`-1,55 s` / `-24,4%`)** *(vs pré-mod `~11 s`: `-5,4 s`!)* | `Heap[1]@FastMap = 148.276 B`, `movActive = 1` (FMV preview ativo), **0 seeks Minuto 71**! |
| **The Hangar (THPS2) — `Load → GoalList`** | `703f` (`11,72 s`) | **`692f` (`11,53 s`)** | **`-11f` (`-0,18 s`)** | Burst `67s` (`s2_scrib = 0f`, `s2pressx = 4f`) liberado antes de `skate2.vab` |
| **The Hangar (THPS2) — `GoalList X → Gameplay`** | `~170f` (`~2,83 s`, 2 `CdRead`s) | **`0 CdReads` (instantâneo!)** | **`~-169f` (`~-2,81 s`!)** | `tricks = 0x801a9b38` + `L = 14` clipes prontos via DMA! `postXCdReads = 0`, **`gpCdReads = 0`**, `Heap[1] = 50.980 B` |
| **School II (THPS2) — `GoalList X → Gameplay`** | `~200f` (`~3,33 s`, 3 `CdRead`s) | **`0 CdReads` (instantâneo!)** | **`~-199f` (`~-3,31 s`!)** | `tricks = 0x801cf594` + **`L = 1` + `B = 1`** (Lulão + Bolsonaro!) encadeados em DMA! `postXCdReads = 0`, **`gpCdReads = 0`**, `Heap[1] = 29.428 B` |
| **School Miami (THPS1) — `Load → GoalList` + `X → Gameplay`** | `1.004f` (`16,73 s`) + `~40f` `tricks` | **`772f` (`12,87 s`) + `0 CdReads` pós-`X`!** | **`-272f` (`-4,53 s`!)** | `tricks = 0x801db458` pré-carregado em DMA! `postXCdReads = 0`, **`gpCdReads = 0`**, `Heap[1] = 11.660 B`, ZERO OOM! |
| **Skate Park Chicago (THPS1) — `GoalList X → Gameplay`** | `~170f` (`~2,83 s`, 2 `CdRead`s) | **`0 CdReads` (instantâneo!)** | **`~-169f` (`~-2,81 s`!)** | `t1comp0.bmp` + `tricks = 0x8019f87c` + `L = 14` clipes prontos em DMA! `postXCdReads = 0`, **`gpCdReads = 0`**, `Heap[1] = 141.516 B` |

---

## Capítulo 18 — *Crash Bandicoot* (`Crash B.`, Novo Slot 20 — 0 Skatistas Excluídos!): Engenharia 3D, 8 Shapes Crash 3, Moveset Bob + Rodney e Coletáveis 3D Exclusivos em Todas as 19 Fases

Até o Capítulo 17, todos os 7 personagens brasileiros haviam personalizado vagas já existentes dentro da tabela original de 20 skatistas (`Slots 0..19`). No Capítulo 18, o desafio subiu de patamar — uma cirurgia rara em jogos de PS1 sem código-fonte: **introduzir *Crash Bandicoot* (`Crash B.`) como um skatista totalmente NOVO (o 21º personagem — `Slot 20`), sem apagar nem alterar um único dos 20 skatistas existentes!**

E não bastava só aparecer na tela de seleção: o **`Crash B.`** precisava vir completo de ponta a ponta:
1. **Modelos 3D reais do *Crash Bandicoot 3: Warped* (PS1)** em Style A (Clássico) e Style B (Motoqueiro Warped), retrato próprio (`s2face20.bmp`) e **Biografia em PT-BR** nativa;
2. **Moveset completo do Bob Burnquist (`Slot 1`)** + todos os 3 especiais dele (`Racket Air`, `BS Rocket Tailslide`, `One Foot Smith`) **mais 1 especial lendário do Rodney Mullen (`Slot 7`)**: o **`Casper to 360 Flip`** (`↓ → ○`, ID `73`), com zero conflito de botões;
3. **8 shapes exclusivos na Skate Shop** com arte temática do *Crash 3* (tanto na vitrine quanto **embaixo do skate 3D** durante o Skate Shop e as manobras em pista!), com persistência própria de compra e equipamento sem colidir com nenhum dos outros 20 skatistas;
4. **Coletáveis 3D e objetivos exclusivos do *Crash 3* em TODAS as 19 fases** (THPS2 + THPS1) — mas **ESTRITAMENTE ISOLADOS** para o `Crash B.` (`Slot 20`), deixando o Lulão (`T-A-X-A-S`, Haddad, Barris 51, Dilma, Pitú), o Tony Hawk (`S-K-A-T-E`) e todos os demais 100% intactos!

### 1. O "Terreno de Ouro" a Custo ZERO de Heap (`0x800B82C4..0x800B943F`)
Onde colocar um 21º skatista de `340 B`, seu progresso de Carreira (`228 B`), seu progresso THPS1 (`100 B`), seu estado de Style (`4 B`), seus shapes equipados (`48 B`), seu código MIPS residente, sua biografia PT-BR e sua tabela de strings dinâmicas **sem roubar 1 único byte dos `1,09 MB` da Heap do jogo?**

A resposta estava bem na nossa frente desde o Capítulo 13! Quando migramos `g_LevelTable` para `0x800E6000`, a região antiga **`0x800B8444..0x800B943F` (`4.096 B`!)** dentro de `SLUS_010.66` — colada **exatamente logo após `g_SkaterTable[19]` (`0x800B82C3`)** — ficou quase 100% morta!
- Faltava apenas eliminar as **5 últimas referências solitárias** a `0x800B8450` espalhadas em `multisel.bin`, `equipsel.bin` (+`equipsel.pre`), `tricksel.bin`, `playsel.bin` e `creedit.bin`. Ao relocá-las em [`Scripts/thps1_engine_mod.js`](Scripts/thps1_engine_mod.js), zeramos **102/102 referências** à tabela legada em todo o disco!
- Com isso, bastou mover `g_CreateASkaterExtraDecks[12]` (`384 B`, apenas **2 referências** em todo o executável: `0x80010350` e `0x80083BB8`) de `0x800B82C4` para `0x800B8444`, e **`g_SkaterTable[20]` (`Crash B.`) nasceu *in-place* em `0x800B82C4` com ZERO relocações na tabela de skatistas!**
- Ainda coube na mesma área (`4.476 B` totais, **custo ZERO de Heap**, `NewHeapStart` inalterado em `0x800EC800`!):
  - `0x800B82C4..0x800B8417` (`340 B`): `g_SkaterTable[20]` (`Crash B.`, `unlocked = 1`, 8 shapes `s2dCR01c..08c.bmp`, `s2face20.bmp`, Bio PT-BR);
  - `0x800B8418` (`4 B`): `g_CrashStyle` (`0` = Clássico, `1` = Motoqueiro Warped);
  - `0x800B85C4..0x800B86A7` (`228 B`): `g_CrashCareerData` (`SCareerSkater[20]`, compatível com Memory Card);
  - `0x800B86A8..0x800B86D7` (`48 B`): `g_CrashDeckShadow` (`+2 = deckIdx`, `+22 = brandSkater = 20`, `+42 = wheel = 1`), resolvendo o limite de 20 bytes de `g_DeckConfig @ 0x800B5E1C` sem encostar nos `Slots 0..19`;
  - `0x800B86D8..0x800B873B` (`100 B`): `g_CrashExtCareer` (progresso nas 9 fases THPS1);
  - `0x800B873C..0x800B896F` (`564 B`): `g_Thps1Hed[46]` relocado (indexa os `5` arquivos THPS1 + todos os **`33` ativos binários do `Crash B.`** empacotados em `THPS1.WAD` = `38` entradas, `1,12 MB` / `572` setores, **0 deslocamento no `CD.WAD`**!);
  - `0x800B8970..0x800B8C9F` (`816 B`, usados `668 B`): **`CRASH_CODE`** (9 hooks MIPS residentes: `GetSkaterCareerData`, `GetSkaterStyle`, `SetSkaterStyle`, `SyncActiveDeck`, `EquipDeckBasePtr`, `EquipWheelBasePtr`, `EquipSponsorGuard`, `CdWadCrashIntercept` e `CrashCareerReset`);
  - `0x800B8CA0..0x800B943F` (`1.952 B`): strings dos 8 shapes, Bio PT-BR em 14 linhas e tabela de 47 ponteiros dinâmicos `C-R-A-S-H` + backup de restauração!

### 2. Modelos 3D Crash 3, os 8 Shapes & A Descoberta do Limite `67.584 B` do `CSkaterCache`
Em [`Scripts/mod_skater_crash.js`](Scripts/mod_skater_crash.js), convertemos o modelo 3D real do *Crash Bandicoot 3: Warped* para o esqueleto `.PSX`/`.PSH` de 19 ossos do THPS2 em duas roupas completas (**Style A Clássico** `crash.psx` e **Style B Motoqueiro Warped** `crashb.psx` + versões `_L`), construímos o retrato **`s2face20.bmp`** (`62×47` 8bpp, `magIdx = 21`) e pintamos **8 shapes exclusivos da Skate Shop (`s2dCR01c..08c.bmp`, `64×256` 8bpp) + 8 gráficos embaixo do skate 3D (`s2gCR01c..08c.bmp`, `32×64` 8bpp rotacionados 180° com baseplates de trucks)**: *Wumpa Blast*, *Aku Aku Spirit*, *Power Crystal*, *Time Relic*, *TNT & Nitro*, *Gem Collector*, *Uka Uka Fury* e *Crash Warped 98*.

Ao testar o primeiro protótipo ao vivo no DuckStation GDB, tropeçamos em **duas descobertas forenses preciosas**:
1. **O Buffer Hardcoded de `67.584 B` (`0x10800`) no `CSkaterCache` de `playsel.bin` (`+0x4D38`):** nossa primeira versão de `crash.psx` (com texturas `128×128` 8bpp) tinha `73.660 B`, ultrapassando o buffer fixo de `67.584 B` onde `playsel.bin` carrega o skatista (skatistas originais têm `55–62 KB`) e provocando `AdEL BadVAddr = 0x06060615`. Reotimizando as texturas para **`96×96` 8bpp**, `crash.psx` e `crashb.psx` caíram para exatos **`59.324 B` cada** — zerando 100% o erro!
2. **O `xori` Oculto em `playsel.bin +0x32C8` (`IsCustomSkaterSelected`):** após expandir `CPlaySel` (`5080 → 7260 B`), deslocar 28 campos de cauda (`+132 B`), mover `CSkaterCache` (`+220 → +5216`, 58 offsets, `boneMap` stride `80 → 84`, stack `-176 → -184`, 8 loops `20 → 21`) e atualizar o carrossel `21 → 22`, percebemos no GDB que apertar **X** sobre o `Crash B.` abria a lógica de *Create-A-Skater* em vez do submenu de Pro Skater! O culpado era uma única instrução `xori v0, v0, 20` (`0x38420014` em `playsel +0x32C8`), chamada em **12 pontos** para testar `curSkater == 20`. Trocá-la para `xori v0, v0, 21` (`0x38420015`) liberou instantaneamente Style A/B, Bio, Stats, Tricks, Skate Shop e Confirmação do `Crash B.`!

### 3. Moveset Bob Burnquist + Especial de Rodney Mullen nas 3 Cópias de `tricks.bin`
No THPS2, `tricks.bin` (`33.168 B`) existe em **3 cópias vivas** no `CD.WAD`: solto em **`CD.HED[11]`**, dentro de **`panel.pre` (`CD.HED[46]`)** e dentro de **`tricksel.pre` (`CD.HED[59]`)**. Em [`Scripts/mod_crash_engine.js`](Scripts/mod_crash_engine.js):
- Anexamos a nova tabela de 21 ponteiros (`0x8190`) e o bloco de `380 B` do **`Slot 20`** (`0x81BC..0x8337`), clonando 100% das manobras normais (`330 B`) e dos 3 especiais (`36 B`: *Racket Air*, *BS Rocket Tailslide*, *One Foot Smith*) do **Bob Burnquist (`Slot 1`)** e inserindo logo em seguida os `12 B` exatos do **`Casper to 360 Flip`** (`↓ → ○`, `0003 0002 0004 0009 77e7 a032`, ID `73`) do **Rodney Mullen (`Slot 7`)**;
- Trocamos 5 instruções `lh → lhu` em `SLUS_010.66` para suportar offsets sem sinal `>= 0x8000` e gravamos o novo `tricks.bin` (`33.592 B`) nas **3 cópias** mantendo exatamente os mesmos setores (**0 deslocamento no `CD.WAD`**!).

### 4. Coletáveis 3D Exclusivos do Crash 3 em Todas as 19 Fases + Relocação `RGBs` + Isolamento 100%
Em [`Scripts/mod_crash_collectibles.js`](Scripts/mod_crash_collectibles.js), convertemos modelos 3D autênticos extraídos do *Crash 3* em:
- **`crash_it.psx` (`42.500 B`, `numObjs = 14`, `14` malhas):** Caixas TNT, NITRO e Checkpoint, letras 3D **`C-R-A-S-H`**, **Cristal de Poder (`Cry1G`)** com aura violeta-ciano aditiva `ABR=1`, **Fruta Wumpa 3D**, **Gema Warp (`Ge10G`)**, **Relíquia de Ouro (`Rel1G`)** e **Máscara Aku Aku (`WD10G`)**;
- **7 bancos exclusivos de fase (`cr_han_o`, `cr_ware`, `cr_schl`, `cr_mall`, `cr_down`, `cr_jam`, `cr_sf.psx`):** trocando os coletáveis específicos de cada fase (Hangar: Caixas TNT + Máscaras Aku Aku; Warehouse: TNT; School Miami: Aku Aku; Mall: Relíquias de Ouro; Downtown: Gemas Warp; Downhill Jam: Máscaras Uka Uka `Uk17G`; Streets SF: Cristais de Poder) — com **relocação cirúrgica de todos os ponteiros `SObject[i].rgbOff` (`+32`) para o novo `ptrMeta + 8`** para preservar 100% das cores de vértice dos demais objetos das fases!
- **`Hook_CdWadCrashIntercept @ 0x80054154` + `Lulao_SyncStrings` unificado:** intercepta hashes de `items.psx` e `sk*_o.psx` **exclusivamente quando `skaterIdx == 20`**, e restaura/aplica dinamicamente as strings de objetivos e HUD (`C-R-A-S-H` ↔ `T-A-X-A-S` ↔ `S-K-A-T-E`) sem nenhuma contaminação entre skatistas!

### 5. Prova Ao Vivo no DuckStation (GDB) & Auditoria Forense 10/10
Na bateria E2E ao vivo no DuckStation com **0 erros críticos**:
- **PlaySel (`Slot 20`):** `Crash B.` selecionado sem crash, retrato `s2face20.bmp`, Bio `"Direto da Ilha Wumpa..."`, alternância **Style B (`g_CrashStyle = 1`, `crashb.psx`) ↔ Style A (`g_CrashStyle = 0`, `crash.psx`)**;
- **Stats (`statedit.bin`) & Trick Shop (`tricksel.bin`):** abertura limpa do menu de Especiais (`[40, 41, 42, 73]`);
- **Skate Shop (`equipsel.bin`):** entrada sem crash em `sponsorLogos` (`brand = 20`), navegação pelos 8 shapes Crash 3, **compra e equipamento ao vivo do Deck `#2 Power Crystal`** (`cash: 5000 → 4750`, `ownedMask: 0x1 → 0x5`, `g_CrashDeckShadow: deckIdx = 2, brandSkater = 20`);
- **Gameplay em 3 Fases (Assinaturas Binárias `ptrMeta` Comprovadas em RAM PS1):**
  - **Hangar (THPS2):** `0rash = crash.psx (0x7ea8)`, `items = crash_it.psx (0x5338, objs=14)`, `skhan_o = cr_han_o.psx (0x793c, objs=20)`, `Heap[1] = 384,3 KB`;
  - **Warehouse (THPS1):** `0rash = crash.psx`, `items = crash_it.psx (0x5338)`, `skware_o = cr_ware.psx (0x2904)`, `Heap[1] = 448,7 KB`;
  - **School Miami (THPS1):** `0rash = crash.psx`, `items = crash_it.psx (0x5338)`, `skschl_o = cr_schl.psx (0x1b7c)`, `Heap[1] = 496,1 KB`;
- **Isolamento 100% Comprovado ao Vivo:** ao voltar para **Tony Hawk (`Slot 0`)**, o HUD voltou para **`S-K-A-T-E`**; ao trocar para **Lulão (`Slot 2`)**, o HUD voltou para **`T-A-X-A-S`** / `"5 Haddads Ajuste Fiscal"` e o Hangar carregou exatamente **`items.psx (0x3344)` + `skhan_o.psx (0x77cc)`** — zero vestígio de `crash_it`/`cr_han_o`!

---

## Capítulo 19 — A Remodelagem Fiel do Crash B., Coletáveis Wumpa/Cristal/Diamante e Áudio Autêntico do Crash 3 Zero-Stall

Com o **Slot 20 (`Crash B.`)** rodando liso em todas as 19 fases, chegava a hora de elevar a fidelidade visual e sonora dele ao nível máximo de acabamento: remodelar o corpo 3D do zero fiel às três fotos de referência fornecidas (`crashl.png` frente, `crashm.png` perfil lateral e `crashn.png` costas), transformar as três faixas de dinheiro (`$50`, `$100` e `$250`) em coletáveis icônicos do *Crash 3* exclusivos para ele, e dar vida sonora autêntica ao personagem — som do **Aku Aku** no Hangar, sons de **Wumpa / Cristal / Diamante** ao pegar dinheiro e **8 sons aleatórios diferentes do Crash caindo** a cada bail, tudo com **zero travamento e zero chiado**.

### 1. Diagnóstico Forense em Hardware PS1 Real e Reconstrução Anatômica Fiel (`Scripts/mod_skater_crash.js`)

Ao desmontar `PSH_Parse (0x80068BB4)`, `Skater_FindDeckTex (0x800690D0)`, `PSX_PostLoadFixup (0x8008F4B4..0x8008F894)` e `M3dAsm (0x80095234..0x80095B60)` no `SLUS_010.66`, além de `CSkaterCache` em `playsel.bin` e testes ao vivo via `StoreImage` na GPU real do DuckStation, descobrimos os **4 bugs de hardware PS1** que deformavam o Crash no PlaySel e no Hangar:
1. **Prefixo `.PSH` (`BURNQ2PART_` → `CRASHPART_` / `CRASH_LPART_` / `CRASHBPART_` / `CRASHB_LPART_`):** `PSH_Parse (0x80068BB4)` monta `sprintf("%spart_", prefix)`, converte tudo para minúsculas e busca `"crashpart_"` no arquivo `.PSH`. Como os 4 `.PSH` haviam sido copiados de `burnq2.psh` (`BURNQ2PART_`), `PSH_Parse` retornava **`0` ossos**:
   - No **PlaySel**, `CSkaterCache::BuildBoneMap` deixava todos os 19 índices de `boneMap[*][20]` em `0` (`Pelvis`), colapsando cabeça, shorts e skate uns sobre os outros na origem `(0, 0, 0)`!
   - No **Hangar**, `Skater_FindDeckTex (0x800690D0)` recebia `mesh = 0` (`Pelvis`, textura `CTex[1] = crsh_bd`) em vez de `M[16]` (`Board`, `CTex[2]`), fazendo `Skater_ApplyDeckBmp` **sobrescrever o corpo inteiro do Crash com as folhas verdes da textura do skate `s2gCR01c.bmp`**!
   - Corrigir os 4 prefixos `.PSH` restaurou imediatamente o esqueleto 19/19 no PlaySel e direcionou `s2gCR01c..08c.bmp` exclusivamente para a face inferior do skate 3D!
2. **31 Triângulos de Fronteira com Costuras Ilegais Fora da Árvore `HIER`:** na malha `CR10G` da Naughty Dog (`305` vértices / `574` triângulos), 31 triângulos de ombro, axila, trapézio, peito e brilho dorsal vinham etiquetados como `head`, `torso` ou `pelvis`, criando **32 costuras cruzadas ilegais** (`head ↔ bicep/forearm/stomach`, `pelvis ↔ torso/shin`) que rasgavam a malha durante animações. Reclassificamos cirurgicamente os 31 triângulos (`CR10G_TRI_PART_OVERRIDE`) com validação automática de **`0` costuras fora da árvore `HIER`** (`M[15]` cabeça agora costura exclusivamente ao pescoço de `M[8]` `torso`!) e embutimos os 4 vértices salientes dos antebraços (`V116/V148/V241/V242`) rentes ao contorno liso dos braços.
3. **Formato Binário Gouraud Nativo de `burnq2.psx` (`PSX_PostLoadFixup @ 0x8008F5E8`):** substituímos `fl0=0x0000 / nN=nF / w24=0xFFFFFFFF` pelo padrão exato da engine Neversoft: **`fl0 = 0x0008` (`HAS_VERTEX_NORMALS`)**, **`nN = nV + nF`** (normais suaves por vértice ponderadas por área em `[0..nV-1]` calculadas na malha unificada de 305 vértices + normais de face em `[nV..nV+nF-1]`, sinal exato `(b-a)×(c-a)`), **`w24 = 0xFFFF7FFF`**, **`f.nIdx = nV + fi`** e `rgba = [0x80, 0x80, 0x80, 0x24]`, satisfazendo `nN == nV + nF` em `PSX_PostLoadFixup` para iluminação Gouraud contínua sem leituras fora de limites em `M3dAsm (0x80095A68)`!
4. **Campo Contínuo Único $C^0$ + Sorriso Desdobrado + Atlas Semânticos Zero-Bleed `128×64`:**
   - **Sorriso Icônico de `crashl.png` (`buildUnfoldedCr10gPositions`):** grade `4×5` da boca/dentes (`verts 78..85, 149..165`) desdobrada no sorriso largo e travesso das referências, com olhos brancos simétricos, pupilas redondas pretas nítidas e sobrancelhas escuras grossas.
   - **Um Único Campo Contínuo $C^0$ (`buildRetargetedCrashParts`, zero bifurcações braço/perna):** todos os 305 vértices passam pelo mesmo mapeamento suave ancorado aos pivôs reais de `burnq2.psx` (`solas Y=+380`, `joelhos=-450`, `punhos=-1105`, `ombros=-1995`, `cabelo=-2885` enquadrado dentro da moldura metálica do PlaySel) — preservando proporções robustas fiéis a `crashl.png`, `crashm.png` e `crashn.png` (`105 w=1` / `106 w=2` com erro `0,000`).
   - **Atlas Semânticos `128×64` 8bpp com `0,00%` de Sangramento UV (`buildSemanticHeadTexture` & `buildSemanticBodyTexture`):** blocos dedicados para os dentes brancos com divisórias verticais, olhos/pupilas, sobrancelhas, o **brilho dorsal dourado mosqueado** (`crashn.png`), barriga dourada + umbigo escuro, cadarços/língua brancos dos tênis e paleta PS1 calibrada; no **Style B (`crashb.psx`)**, óculos moto pretos espelhados + jaqueta de couro com chamas e zíper cromado.
   - **Tamanho Final, Retrato & Trava no Auditor:** `crash.psx` e `crashb.psx` compilaram em exatos **`60.428 B`** (`7,1 KB` abaixo do teto `67.584 B` do `CSkaterCache`!), com retrato **`s2face20.bmp`** (`4.088 B`, `magIdx=21`), validação permanente de `CRASH*PART_` + `fl0=0x0008 / nN=nV+nF` em `Scripts/audit_game.js` e **comprovação visual direta na GPU real do DuckStation (`StoreImage` 4:3) no PlaySel (frente, lado, costas, Style A & Style B) e no Hangar em gameplay**!

### 2. Troca Cirúrgica dos 3 Coletáveis de Dinheiro (`$50` Manga Wumpa, `$100` Cristal, `$250` Diamante)

Em `Scripts/mod_crash_collectibles.js`, reestruturamos os 3 slots de dinheiro dentro de **`crash_it.psx`** (`36.352 B <= 40.784 B`, `ptrMeta = 15.444 B`, `14` objetos — `4,4 KB` menor que o `items.psx` do Lulão!) e atualizamos as mensagens dinâmicas do HUD em `Scripts/mod_crash_engine.js`, validando o valor exato de cada cédula diretamente nas texturas originais `T[10..12]` de `items.psx`:

| Valor Original | Mesh em `crash_it.psx` | Novo Objeto 3D Exclusivo do Crash B. | Banner no HUD |
| :---: | :---: | :--- | :--- |
| **`$100`** | `M[9]` (`0xCC4E141F`, orig. `ti=10`) | **Cristal de Poder 3D (`Cry1G`)** facetado roxo-magenta | `Cristal +100!` |
| **`$50`** | `M[10]` (`0x260F4F80`, orig. `ti=11`) | **Fruta Wumpa ("Manga") 3D** (8 lados / 4 anéis) com caule e folha verde recortada (`0x7C1F`) | `Manga Wumpa +50!` |
| **`$250`** | `M[11]` (`0x694ED947`, orig. `ti=12`) | **Diamante Cintilante 3D** em lapidação brilhante 8-lados azul-cristalino | `Diamante +250!` |

### 3. Banco **`CRASH_SFXBANK`** (`12` SFX Autênticos do Crash 3 @ `11.025 Hz`) + Motor MIPS Zero-Stall (`0x800E5B40`)

Auditamos diretamente por escuta os `.wav` extraídos de *Crash Bandicoot 3: Warped* e empacotamos **`12` efeitos 100% autênticos** em um novo sub-banco **`CRASH_SFXBANK`** no final de `VOICES.DAT` (header `"CRSF"` `128 B` + payloads SPU-ADPCM @ `11.025 Hz`, `pitch = 0x0400` = **`30.000 B → 30.720 B` / `15 setores = 30,0 KB`**):

| Slot | Papel no Gameplay | Arquivo Original Crash 3 | Duração / SPU-ADPCM |
| :---: | :--- | :--- | :---: |
| **`#00`** | Coletar `$50` (Manga Wumpa) | `frt0A_1edba049.wav` | `104 ms` / `656 B` |
| **`#01`** | Coletar `$100` (Cristal de Poder) | `Pb10A_66582049.wav` | `493 ms` / `3.104 B` |
| **`#02`** | Coletar `$250` (Diamante) | `GSh2A_55b22149.wav` | `757 ms` / `4.768 B` |
| **`#03`** | Coletar **Aku Aku** (5× Hangar / School Miami G5) | `WD10A_75382049.wav` (*"BOODABAGA!"* + tambor) | `729 ms` / `4.592 B` |
| **`#04..#11`** | **8 Sons Aleatórios de Queda (*Bail*) do Crash** (sem repetição consecutiva!) | `fal0A`, `arg0A`, `yip0A`, `sht0A`, `de20A`, `CD1dA`, `CD3dA`, `Cd2cA` | `86–1.054 ms` / `544–6.640 B` |

Todo o código residente (**`CRASH_SFX_CODE` @ `0x800E5B40..0x800E5DFF`**, `644 / 704 B`, `60 B` livres) e os 36 bytes de estado compartilhado (`0x800E5FC0..0x800E5FE3`) foram alojados na folga dos Setores `5..6` de `VOICES.DAT` — **`0` bytes subtraídos da Heap (`NewHeapStart = 0x800EC800` inalterado!)**:
- **`Entry_CrashStartAsync (0x800E5B48)`:** durante a Tela de Objetivos (`GoalList`), pré-carrega os `30 KB` do `CRASH_SFXBANK` via DMA assíncrono **somente quando `skaterIdx == 20`** (`0 B` de RAM gastos para os outros 20 skatistas!).
- **`Entry_CrashGoalPickup (0x800E5B40)`** (hook em `PowerUp_Pickup @ 0x80036858`): lê `lhu 56(s1)` (`subtype 25` → `$50` Wumpa modo 4, `26` → `$100` Cristal modo 5, `24` → `$250` Diamante modo 6, `33` em Hangar/School Miami → Aku Aku modo 7), agenda o som na Voz 23 e retorna `v0 = 0` (suprimindo com segurança o sininho original em `SFX_SetPitch @ 0x80052C98`).
- **`Hook_BailSfx (0x800E3400)`:** quando `g_CrashSfxActive != 0`, suprime o grito humano (`s0 = 0xFFFF, v0 = -1`), preserva o som do impacto no concreto + cooldown de 50 frames e dispara o modo `8` (`Entry_CrashResolveClip @ 0x800E5B50`), que sorteia um dos 8 sons `#04..#11` com entropia de hardware (`Root Counters` + `VSync` + `XorShift32`) garantindo **nunca repetir o mesmo som duas vezes seguidas**.
- **Qualidade de Hardware PS1:** o streamer SPU Voz 23 alterna dinamicamente taxa e passo (`0x0400` / `18.411` centi-amostras/VBlank a `11.025 Hz` para Crash B. vs `0x0280` / `11.507` a `6.890,625 Hz` para Lulão/Bolsonaro), mantém o **anti-chiado `vLOUT/vROUT = 0`** durante a reprodução e **preserva a música XA a 100%** nos efeitos curtos do Crash (sem ducking!), com **`0` chamadas `CdRead`/`XA_Pause`/`Mem_Alloc`** durante a partida.

### 4. Prova Ao Vivo no DuckStation (GDB — Crash B. & Isolamento do Lulão)

Validamos tudo em hardware PS1 emulado via GDB com armadilhas em `CdRead` e `XA_Pause` e leitura direta dos registradores da SPU no barramento PS1 (`0x1F801D74`, `0x1F801D84`, `0x1F801D86`):
- **Crash B. (`Slot 20`) no PlaySel & Hangar:** Style A (`crash.psx`, `pm=0x7ea8`, `57.276 B`) & Style B (`crashb.psx`), `items = crash_it.psx (pm=0x4828, 14 objs)`, `skhan_o = cr_han_o.psx (pm=0x793c)`, `CRASH_SFXBANK` (`"CRSF"`, 12 clipes, `15` setores) 100% pré-carregado antes do gameplay (`async=0`, `Heap[1] = 121,4 KB` livres).
- **Todos os 4 Pickups (`$50` Manga `#0`, `$100` Cristal `#1`, `$250` Diamante `#2`, Hangar Aku Aku `#3`):** executaram em **`1–8 ms`** com `retV0 = 0`, `SPU V23_PITCH = 0x0400` (`11.025 Hz`), `vLOUT/vROUT = (0,0)`, música XA sem ducking, **`0 CdRead`**, **`0 XA_Pause`** e restauração limpa do reverb ao finalizar.
- **5 Quedas Consecutivas via `SFX_Play(28)` Real:** sortearam **`[10, 9, 6, 8, 10]`** (**4 sons autênticos distintos em 5 quedas**, zero repetição consecutiva, grito humano suprimido, `2–3 ms`, `0 CdRead`).
- **Isolamento Total no Lulão (`Slot 2` no Hangar):** `g_CrashSfxActive = 0`, `items = items.psx (pm=0x3344)`, `skhan_o = skhan_o.psx (pm=0x77cc)`, `LULAO_GPBANK` (`14` falas) tocando a **`6.890,625 Hz` (`V23_PITCH = 0x0280`, `XA_duck = 2`, `rev = (0,0)`)** e rotação original dos 9 gritos de queda (`g_BailScreamIdx 0 → 1`) 100% intacta — **`0` erros críticos no log do DuckStation!**

### 5. Reconstrução CAD & Correção Definitiva de Todos os Coletáveis 3D do Crash B. nas 19 Fases (`Scripts/mod_crash_collectibles.js` v2)

Ao inspecionar ao vivo na GPU real do DuckStation (`StoreImage` 4:3) os coletáveis do **Crash B.** no Hangar e nas fases do THPS1, identificamos e eliminamos cirurgicamente **8 defeitos estruturais** em `crash_it.psx` e nos 7 bancos `cr_*.psx`:

1. **Caixas TNT do Hangar Flutuando, Gigantes e com Faces Invisíveis (`cr_han_o.psx`, `0x4EB2C689`):**
   - **Causa raiz medida em `skhan_o.psx` e `SkHan_T.trg`:** o barril original do Hangar ocupa `Y = [-62, +63]` (**piso real em `Y = +63`**, altura exata `125` entre os 2 barris inferiores e o 3º barril empilhado em cima, e distância centro-a-centro de `105,3` unidades entre barris vizinhos!). A versão anterior usava um cubo de `210 × 260 × 210` em `Y = [-260, 0]` — fazendo todas as 3 caixas de cada pilha **flutuarem 63 unidades acima do chão**, atravessarem umas às outras (rasgando o Z-sort da OT do PS1 em partes invisíveis!) e sofrerem *near-plane clipping* por terem apenas 6 quads gigantes não subdivididos.
   - **Solução CAD:** nova caixa TNT esculpida com **cantos chanfrados em 45° (`halfW = 41, bevel = 10` → `maxR = 51,4 < 52,6` metade do espaçamento: `0` interpenetração em qualquer rotação 360°!)**, **base assentada exatamente no chão em `Y = +63` e topo em `Y = -62` (altura `125` exata — a 3ª caixa empilha rente sem flutuar!)**, faces **subdivididas `2×2`** (zero clipping e zero distorção afim) e **arte 100% autêntica da Naughty Dog** desprojetada diretamente de `BT10G` (lados `64×64` 8bpp 256 cores lendo `"TNT"` esquerda→direita + tampa superior/inferior em madeira com travessa em `X`!).
2. **Caixas TNT, NITRO & Checkpoint `"C"` Autênticas da Naughty Dog (`crash_it.psx M[0..2]` & `cr_ware.psx`):**
   - Extraídas diretamente dos modelos oficiais de *Crash 3* (`BT10G`, `Bn10G`, `BC10G` e `BN10G`) com o espelhamento invertido removido (antes `"NITRO"`, `"C"` e o `'N'` de `"TNT"` apareciam espelhados no hardware real do PS1!).
3. **Máscaras Aku Aku (`WD10G`) & Uka Uka (`Uk17G`) em 256 Cores com Transparência Real `0x7C1F` (`cr_han_o`, `cr_schl`, `cr_jam`, `crash_it`):**
   - Antes o atlas `256×256` por triângulo era esmagado em `64×64` 4-bit **sem transparência**, gerando quadrados brancos nas penas/ossos e borrões no rosto. Criamos um **reempacotador por triângulo sem sangramento (`buildPerTriMaskAssets`)** que aloca cada triângulo em sua própria célula `16×16` dentro de texturas nativas THPS2 **`128×64` 8bpp (256 cores)** (`1×` para os 27 triângulos do Aku Aku; `2×` para os 52 triângulos do Uka Uka) com **`pal[0] = 0x7C1F`** (recorte real por hardware PS1), `0` pixels opacos `0x0000` e dupla-face **somente** nas penas, ossos e barbas (mantendo a madeira traseira sólida em face única!).
4. **Correção da Troca `$50` ↔ `$100` em `crash_it.psx`:**
   - Provado nas texturas originais `T[10]` (`$100`) e `T[11]` (`$50`) de `items.psx` que `M[9]` (`0xCC4E141F`) é **`$100` → Cristal de Poder** e `M[10]` (`0x260F4F80`) é **`$50` → Fruta Wumpa ("Manga")** (antes estavam invertidos, inclusive exibindo Wumpas nas 68 moedas de `$100` do THPS1!).
5. **Eliminação do Flag Ilegal `0x18C3` na Aura dos Cristais (`crash_it.psx M[8]` & `cr_sf.psx`):**
   - Substituído `fl = 0x18C3` (que acionava bit `0x0800 USE_RGBs_CHUNK` sem chunk `RGBs` válido!) pelo flag nativo comprovado **`fl = 0x10C3` / `gpu = 0x2e` (`ABR=1` aditivo real)** com halo radial suave e 4 estrelinhas (`pal[0] = 0x7C1F`, zero borda retangular).
6. **Gema Warp Esmeralda em Downtown (`cr_down.psx`), Relíquia de Ouro + Safira em Mall (`cr_mall.psx`), Wumpa 8-Lados c/ Folha `0x7C1F`, Diamante Lapidação Brilhante & Letras `C-R-A-S-H` Estilizadas:**
   - *Downtown* agora exibe a **Gema Warp Verde Esmeralda** (`Ge10G` + `makeFacetGradientTex('emerald')`, alinhada ao objetivo *"5 Gemas Warp Esmeralda"*); *Mall NY* recebeu `Rel1G` engrossada (`1,85×` em `Z`) com **joia central azul-safira** mapeada exatamente nos vértices centrais `v42/v43` do hexágono; a Fruta Wumpa (`M[10]`, 8 lados / 4 anéis) ganhou folha tropical curva com recorte `0x7C1F`; o `$250` (`M[11]`) ganhou **Diamante 3D em Lapidação Brilhante** 8-lados (`18v/32f`, economizando `2 KB` de RAM permanente); e as 5 letras `C-R-A-S-H` foram reconstruídas com diagonais verdadeiras (`A` inclinado, `R` com perna diagonal, `C`/`S` chanfrados) + deduplicação exata de vértices (`addV`) — reduzindo **`crash_it.psx` para `36.352 B` (`ptrMeta = 15.444 B`, `4,4 KB` abaixo do teto `40.784 B`)**!
7. **Eliminação Forense de OOM em `Heap[1]` nas Fases Mais Pesadas do THPS1 com Crash B. (`Scripts/thps1_engine_mod.js`):**
   - Ao testar ao vivo no DuckStation todas as 6 fases regulares do THPS1 com `Crash B.`, a armadilha em `Fatal_ColorScreenHalt (0x80054550)` revelou que as fases maiores (`skschl.psx` `481,9 KB`, `skdown.psx` `436,6 KB` + `c_taxi`, `sksf.psx` `453,1 KB` + `c_cabl1` + `c_van`) ficavam curtas em `Heap[1]` durante as alocações temporárias de pico (`34.812 B` e `18.920 B`) devido ao peso somado de `crash.psx` (`35,6 KB` `ptrMeta`) + `crash_it.psx`.
   - Somando a enxugada de `-4,0 KB` em `crash_it.psx` à calibração cirúrgica do campo nativo `+0x50 primBufDelta` (*School Miami* `-42000`, *Downtown* `-42000`, *Downhill Jam* `-30000`, *Streets SF* `-50000`), **todas as 6/6 fases regulares do THPS1 passaram com `hitFatal = false` e `23,9–37,9 KB` livres em `Heap[1]` durante o gameplay, com zero queda de polígonos!**
8. **Travas Permanentes no Auditor (`Scripts/audit_game.js`) & Prova Visual Ao Vivo na GPU do DuckStation (`StoreImage` 4:3 Single-Frame):**
   - Travas adicionadas no Estágio 6 validando `crash_it.psx <= 40.784 B`, `0` flags `0x18C3`, `0` furos `0x0000` em paletas Crash e limites exatos de solo/pilha `Y=[-62,+63]` da caixa TNT do Hangar — comprovados visualmente em jogo real no Hangar e nas 6 fases regulares do THPS1!

### 6. Calibração Forense de Frequência & Pitch SPU Real do *Crash Bandicoot 3* (`SCUS_942.44` + GOOL — Fim do Áudio Agudo!)

Ao testar o áudio do **Crash B.** em gameplay, o ouvido humano detectou imediatamente o sintoma exato: o som do **Cristal**, do **Diamante**, do **Aku Aku** e a famosa exclamação do Crash (*"WHOA!"*, que parecia um *"QUAL!"* esganiçado) estavam **excessivamente agudos e acelerados**. Conduzimos uma investigação forense completa no código original de *Crash Bandicoot 3: Warped* (**`SCUS_942.44`**, `333.824 B`) e nos scripts binários **GOOL** da Naughty Dog:

1. **Causa-Raiz 100% Provada (Descompasso `22.050 Hz` Hardcoded × Pitch Real SPU da Naughty Dog):**
   - No extrator `extract_textures_audio_misc.py` (linha 116), **todos os 394 blocos brutos `ADIO` (SPU-ADPCM) do Crash 3 receberam cabeçalho `.wav` fixo em `sample_rate = 22.050 Hz`** — mas na Naughty Dog os `.vag` **não** são gravados a `22.050 Hz`!
   - Desmontando `AudioVoiceCreate (0x80033864)`, `AudioVoiceControl (0x80033C54)`, `GoolTranslateInGop (0x80035410)`, `GOOL_SoundPlay (op 0x41 @ 0x8003780C)` e confirmando `g_GlobalPitchBase @ 0x800690B4 = 0x1000` (`1,0×` NTSC) em `SCUS_942.44`, descobrimos que cada som do Crash 3 é disparado com seu **próprio registrador de hardware SPU (`0x0299..0x045A` = `7.160..11.994 Hz`)**!
   - Como o pipeline antigo reamostrava os `.wav` falsamente marcados como `22.050 Hz` para `11.025 Hz` (`0x0400`), todos os efeitos ficavam **1,84× a 3,08× rápidos demais (`+10,5` a `+19,5` semitons — mais de uma oitava acima!)**, transformando o clássico *"WHOA!"* (`arg0A` @ `8.958 Hz`, `572 ms`) num *"QUAL!"* agudo de `231 ms`!
2. **Empacotamento Bit-a-Bit dos `.VAG` Nativos da Naughty Dog + Tabela de Pitch Individual (`"CRSF" +104..+127`):**
   - Em **`Scripts/build_skater_voices.js`** (`packCrashSfxVag`), substituímos a decodificação/reamostragem destrutiva (`ffmpeg` + `psxavenc`) pelo empacotamento **100% bit-a-bit dos blocos SPU-ADPCM originais (`.vag`) do Crash 3** (zero perda de geração, aparando apenas o silêncio morto final `< -46 dBFS` e o bloco dummy `0x07` da Sony VAG, com `16 B` de reset inicial e `16 B` de stop `0x01`).
   - Aproveitamos os **`24 bytes` livres do cabeçalho `"CRSF"` (`+104..+127`)** — sem aumentar um único byte de cabeçalho! — para gravar a tabela exata **`12 × uint16 spuPitch`** extraída dos scripts GOOL de *Crash 3* (trocando também `CD1dA` de `13,2 KB` pelo clipe muito mais nítido `De3cA` *"AAAARGH!"* de `2,9 KB`):

| Slot | Papel no Gameplay | `.VAG` Original Crash 3 | Origem GOOL (`SCUS_942.44`) | `spuPitch` HW | Frequência Exata | Duração Real |
| :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| **`#00`** | `$50` Manga Wumpa | `frt0A_1edba049.vag` | `FruiC @ 0x15ec` | **`0x03A0`** | `9.991,4 Hz` | `213 ms` |
| **`#01`** | `$100` Cristal de Poder | `Pb10A_66582049.vag` | `PartC @ 0x1684` | **`0x0343`** | `8.990,1 Hz` | `1.184 ms` |
| **`#02`** | `$250` Diamante | `GSh2A_55b22149.vag` | `Wil2C @ 0x0a80` | **`0x045A`** | `11.994,0 Hz` | `1.223 ms` |
| **`#03`** | Aku Aku (*"HOODABAGA!"*) | `WD10A_75382049.vag` | `DoctC / WinOC` | **`0x03A0`** | `9.991,4 Hz` | `1.600 ms` |
| **`#04`** | Queda 1 (*"WHOA!"*) | `arg0A_14da0049.vag` | `WillC @ 0x4ed8` | **`0x0340`** | `8.957,8 Hz` | `572 ms` |
| **`#05`** | Queda 2 (*"YIP/OOF!"*) | `yip0A_44932049.vag` | `WillC @ 0x388c` | **`0x0400`** | `11.025,0 Hz` | `165 ms` |
| **`#06`** | Queda 3 (*Splat!*) | `sht0A_388ba049.vag` | `WillC / DoctC` | **`0x03A0`** | `9.991,4 Hz` | `227 ms` |
| **`#07`** | Queda 4 (*Smash!*) | `de20A_1a704049.vag` | `WilfC @ 0x0598` | **`0x03A0`** | `9.991,4 Hz` | `342 ms` |
| **`#08`** | Queda 5 (*"AAAARGH!"*) | `De3cA_4e706649.vag` | `WilcC @ 0x07ac` | **`0x03FF`** | `11.014,2 Hz` | `475 ms` |
| **`#09`** | Queda 6 (*Assobio Queda*) | `fal0A_1e52a049.vag` | `WillC @ 0x4838` | **`0x02E0`** | `7.924,2 Hz` | `1.018 ms` |
| **`#10`** | Queda 7 (*Risada Maligna*) | `CD3dA_4d3866c9.vag` | `CrAsC @ 0x05ec` | **`0x0299`** | `7.159,8 Hz` | `1.134 ms` |
| **`#11`** | Queda 8 (*Tombo Cartoon*) | `Cd2cA_4c684649.vag` | `WilcC @ 0x0424` | **`0x039B`** | `9.937,6 Hz` | `586 ms` |

3. **Leitura Dinâmica de Pitch + Taxa VBlank Cristal-Travada + Fallback Adaptativo (`CRASH_SFX_CODE: 688 / 704 B`, `16 B` livres):**
   - Em **`CrashResolveClip`** (`Scripts/patch_random_videos_and_voices.js`), cada disparo lê `lhu t1, 104(bankBase + slot*2)`, escreve diretamente em `g_StreamPitch` (`→ SPU V23_PITCH @ 0x1F801D74`) e calcula na hora **`g_StreamRateCenti = (spuPitch * 18411) >>> 10`** (erro `< 0,007%` contra o cristal NTSC `59,882 Hz` em toda a faixa `7,16..12,0 kHz`!).
   - **`CrashStartAsync` Adaptativo Zero-OOM:** ordenamos os 8 clipes essenciais (`Slots #0..#7`: todos os 4 pickups + 4 quedas incluindo *"WHOA!"*) dentro de **`32.160 B <= 16 setores (32 KB)`** e o banco completo (`12` clipes) em **`47.728 B → 24 setores (48 KB)`** — carregando os 12 clipes nas fases amplas (`Heap1 >= 73 KB`), caindo automaticamente para os 8 clipes essenciais (`mask = s1 - 5 = 3`) em fases intermediárias (`57..73 KB`) e preservando intacta a margem anti-OOM de `25,6 KB` nas fases mais apertadas (*School Miami*, *Streets SF*).
4. **Prova Ao Vivo no Hardware SPU do DuckStation (`0x1F801D74`) + Trava Forense no Auditor (`Scripts/audit_game.js`):**
   - **Todos os 12/12 clipes** foram verificados diretamente no registrador real **`V23_PITCH (0x1F801D74)`** no Hangar (`Heap1 = 102,8 KB`) e Warehouse THPS1 (`Heap1 = 198,2 KB`) com **EOF natural completo no ring de 2 KB**, **`0 CdRead`**, **`0 XA_Pause`**, **`vLOUT/vROUT = (0,0)`**, música XA sem ducking, regressão do **Lulão (`Slot 2`)** 100% preservada (`0x0280 / 6.890,625 Hz`, `rate = 11507`, `duck = 2`, `g_BailScreamIdx 0 → 1`) e auditoria auditiva direta do reel extraído do `VOICES.DAT` final — com trava permanente no Estágio 6 de `audit_game.js` verificando os 12 `uint16 spuPitch` exatos bit-a-bit!

---

## Capítulo 20 — A Fase Totalmente Inédita do Egito (*Tomb Time — Egito - Crash 3*, 21º Slot Logo Antes do Create-A-Park!)

Depois de portar todas as 9 fases do THPS1, acelerar o motor de CD-ROM do PS1 até a medula e criar o 21º skatista (`Crash B.`) com seus modelos 3D, coletáveis e 12 efeitos sonoros com pitch SPU original da Naughty Dog, chegava o desafio mais ambicioso de engenharia de jogos PS1 de toda a jornada: **construir do zero uma fase totalmente nova e inédita para o *Tony Hawk's Pro Skater 2* baseada nas fases do Egito de *Crash Bandicoot 3: Warped* — posicionada exatamente antes do *Create-A-Park*, com modelos 3D e texturas reais extraídas do Crash 3, Half-Pipes, Piscina Vazia do Faraó, Grinds, Gaps ao vivo e 10 objetivos inéditos!**

### 1. Autópsia Completa das 4 Fases do Egito do Crash 3 (`Tomb Time`, `Tomb Wader`, `Sphynxinator`, `Bug Lite`)
Em vez de improvisar formas genéricas, mergulhamos nos arquivos brutos extraídos de *Crash Bandicoot 3: Warped* (`NSD/NSF`) e catalogamos cada página de textura VRAM de 64 KB (`Eg1iT..Eg5iT`, `Eg1AT`) e cada malha 3D `.obj`/`.mtl` das fases egípcias:
- **18 Texturas Arquitetônicas, de Céu e de Trilho com CLUT Real PS1:** arenito dourado esculpido para o piso, relevos de hieróglifos para muros e ledges, faixas reais *Nemes* azul/ouro/vermelho para o coping do Half-Pipe, **mosaico azul-dourado real (`Eg5iT_sub0_bpp0_clut_x64_y0.png`)** para o fundo da Piscina Vazia do Faraó, tijolos solares para as Pirâmides e um **céu crepuscular egípcio 360°** culminando em um **único Sol Dourado poente** sobre o horizonte do Nilo!
- **8 Modelos 3D Originais Extraídos do Egito do Crash 3 (`64×64` 8bpp cada, `0` furos `0x0000`):**
  - **Sarcófago Dourado do Faraó (`Sa1iG`)**, **Máscara Gigante da Esfinge (`SwHiG`)**, **Múmia (`Mu1iG`)**, **Guarda Egípcio com Escudo (`sg1mG`)**, **Cobra Naja Enrolada (`CbriG`)**, **Pilares de Lótus (`Pl2iG`)**, **Plataforma Ankh (`Pl3iG`)** e **Pedestal Octogonal (`El2iG`)**.
- **2 Coletáveis 3D Autênticos do Egito do Crash 3 (`skegyp_o.psx`, `18,7 KB`):**
  - **Escaravelho Esmeralda-Ouro (`Sc1mG`, hash `0x5120A107`, `span = 112`)** — 5 exemplares giratórios espalhados pela arena que disparam o clássico som do **Aku Aku (*"HOODABAGA!"*)** quando o `Crash B.` os coleta!
  - **Vaso Real do Faraó (`Va1iG`, hash `nsHash('eg_vase') = 0x018781AB`, `span = 138`)** — 5 vasos quebráveis pousados sobre os ledges e decks, vinculados à arquitetura nativa de Meta 4 do THPS2 (`Type 1 0x00CB` Counter Manager + 5 `Type 1 0x0192` + 5 gatilhos `Type 6` + 5 caixas invisíveis `fl=0x0080, sf=0x0002`)!

### 2. O Compilador Nativo de Fases Neversoft PS1 (`Scripts/mod_egypt_level.js`)
O motor do THPS2 (`SLUS_010.66`) não lê `.obj` nem formatos modernos — ele exige uma arquitetura binária estrita em 4 arquivos sincronizados, que construímos do zero em Node.js:
1. **`skegyp.psx` & `skegyp_2.psx` (`180,2 KB`, `123` setores geométricos, `3.820` polígonos):**
   - **Escala Real *Marseille/Venice* (`10.000 × 10.000` unidades, `X, Z ∈ [-5000..+5000]`):** após um primeiro protótipo V1 mais compacto (`4.800 × 4.800`), ampliamos toda a pista `2,15×` até atingir o ritmo, o embalo e a amplitude aérea reais das melhores fases abertas do THPS2!
   - **Grade Espacial Exata `TAG 0x0A` (`CWorldGrid 20×20`, `17.828 B`, `2.852` referências em `400` células):** imprescindível para o motor de colisão e *culling* espacial da Neversoft — garantindo 60 FPS cravados e física 100% sólida sem o skatista cair pelo chão!
   - **Paleta Gouraud Solar `RGBs` (256 entradas) & Flags Nativos de Superfície:** `SF_FLOOR = 0x1A00`, `SF_VERT = 0x1A20` (152 faces curvas reais de rampa/piscina/half-pipe!), `SF_TRIG = 0x1A02`, `SF_VERT_TG = 0x1A22` (109 polígonos gatilho de Gaps!), `SF_WALL = 0x0180` e `SF_DECO = 0x0001`.
   - **Polimento Cirúrgico Anti-*Near-Plane Clipping* da GTE (V3 → V4):** na captura real do DuckStation V3, notamos que os 3 ledges de hieróglifos tinham faces longas que sofriam *pop-out* quando um vértice cruzava atrás da câmera do PS1; segmentar todos os ledges em blocos `<= 325` unidades (`addSegmentedLedge`), subdividir o Roll-In de spawn em grade `4×2` de arenito e assentar as duas Cobras rente ao chão (`wyGround = +18`) deixou o visual 100% impecável em qualquer ângulo!
2. **Arquitetura Criativa do Skatepark Egípcio:**
   - **Piscina Vazia do Faraó (Leste `+X`):** bowl rebaixado de raio `520 u` com fundo em **mosaico azul-dourado real do Crash 3**, paredes curvas `VERT` em 4 faixas + cantos esféricos estanques e **rail de coping 360° (16 vértices)** contornando toda a borda!
   - **Grand Half-Pipe Egípcio + Spine Transfer Leste (Oeste `-X`):** half-pipe majestoso (`R = 580 u`) com faixas reais *Nemes*, tampas laterais de hieróglifos 100% fechadas, deck elevado flanqueado por **2 Sarcófagos Dourados** e coroado pela **Máscara Gigante da Esfinge**, além do **Spine Transfer Leste** com dois rails paralelos!
   - **Pirâmide Escalonada Central + Obelisco Dourado Aéreo:** funbox piramidal central com twin spine rails conduzindo ao **trilho suspenso do Obelisco Dourado**, ligando direto à borda da Piscina do Faraó!
   - **Templo & Quarter-Pipes da Grande Esfinge (Norte), Roll-In Sul (`4×2`), 3 Ledges de Hieróglifos e Grandes Pirâmides Externas** moldurando o horizonte.
3. **`skegyp_l.psx` (`119,4 KB`, `27` texturas 8bpp em VRAM) & `SkEgyp_T.trg` (`3,1 KB`, `_TRG v2.0`):**
   - `AutoExec` céu aberto (`0x0093 = 1`, `drawDist = 18.500`), `Re_Start_Skate` em `(0, -248, 4250)` olhando `-Z` para todo o templo, **12 trilhos `Type 10` de grind**, letras **`C-R-A-S-H` / `S-K-A-T-E`** (`[4, 5, 6, 15, 10]`), **Cristal Secreto** (`16`), **5 Escaravelhos** (`33`), **5 Vasos quebráveis**, **18 pickups de dinheiro** (`$50` Wumpa / `$100` Cristal / `$250` Diamante, `cashBit 0..17`) e **4 Gaps bidirecionais ao vivo (`4300..4303`)**: *Piscina do Farao*, *Salto da Esfinge*, *Spine da Piramide* e *Obelisco Dourado*!
4. **Previews Nativos do Level Select (`t1rend09.bmp` `9.526 B / 5s` & `t1levl09.bmp` `12.102 B / 6s`):**
   - Renderizados via rasterizador de software diretamente a partir da geometria real compilada de `skegyp.psx` e gravados *in-place* no 10º slot dos blocos órfãos `CD.WAD[573]` (`50/61s`) e `CD.WAD[578]` (`60/61s`) — **`0` deslocamento em todas as `1.472` entradas do THPS2!**

### 3. Expansão Cirúrgica do Motor MIPS para 21 Slots Sem Mover 1 Único Byte da Heap (`0x800E6000..0x800EAFFF`)
Integrar uma **21ª fase** dentro do mesmo bloco fixo de 20 KB (`THPS1_ENGINE`, preservando **`NewHeapStart = 0x800EC800` 100% intocado!**) exigiu um quebra-cabeça de precisão de 4 bytes:
- **`DISPLAY_ORDER[21]`:** `[0, 11, 1, 12, 2, 13, 3, 14, 4, 15, 5, 16, 6, 17, 7, 18, 8, 19, 9 (Skate Heaven), 20 (Tomb Time), 10 (Create-A-Park)]` — posicionando **`Tomb Time` (`ID 20`)** no **Slot 19, exatamente antes do *Create-A-Park* (`Slot 20`)**, desbloqueada desde o primeiro segundo (`$0` / `0` medalhas) com a mira do globo 3D cravada no Egito (`globeLon = 340, globeLat = -14`) e título **`TOMB TIME — EGITO - CRASH 3`** (sem parênteses, ausentes na fonte do Level Select!).
- **10 Objetivos de Carreira Próprios (`G0..G9`) & Persistência `EgyptCareer[21]`:** *Tumba - 15,000*, *Farao - 40,000*, *Deuses - 85,000*, *Colete C-R-A-S-H*, *Quebre 5 Vasos Reais*, *5 Escaravelhos Ouro*, *Transfer Piscina Farao*, *Grind Obelisco Dourado*, *Cristal Secreto da Tumba* e *100% Rei do Egito!*, com tabela de progresso isolada para todos os 21 skatistas (`EgyptCareer[21]` @ `0x800E8970`, `CareerResetAux` `64/68 B` @ `0x800E8A6C`, `Entry_EgyptCareerPtr` @ `0x800E9F98` em `TurboAuxBase 300/304 B`, `THPS1_CODE 4.080/4.096 B`, `CRASH_SFX_CODE 700/704 B` somando `level == 20` para disparar Aku Aku nos Escaravelhos!).
- **`levelsel.bin` + `levelsel.pre` & `THPS1.WAD`:** structs `CLevelRend` (`468 B`) e `CLevelMap` (`792 B`) + `FastBurstMapDesc` (`count: 10`, buffer `60s = 122.880 B`) expandidos para **21 fases**; os 5 binários da fase (`skegyp.psx`, `skegyp_2.psx`, `skegyp_l.psx`, `skegyp_o.psx`, `skegyp_t.trg`) empacotados em **`THPS1.WAD`** (`43 / 46` entradas em `g_Thps1Hed`, `842` setores / `1,64 MB`).

### 4. Prova Ao Vivo na GPU Real do DuckStation (V1 → V4) & Auditoria Forense 10/10
Na validação ao vivo no DuckStation com capturas diretas `StoreImage` da VRAM do PS1:
- **Level Select & Ordem Exata Antes do Create-A-Park:** **`TOMB TIME   EGITO - CRASH 3`** carregado via burst zero-seek com mira do globo no Egito, ambos os previews BMP nítidos, lista completa de 10 objetivos (`Tomb Time Checklist`), e transição Free Skate comprovada em RAM: **`Tomb Time (20) + RIGHT → Empty Park / Create-A-Park (10)`** e **`+ LEFT → Tomb Time (20)`**!
- **Gameplay Real em 60 FPS (`hitFatal = false`, `Heap1Free = 227,6 KB`, `clips = 12` banco completo Crash 3 SFX):**
  - Spawn sobre o **Roll-In subdividido `4×2`** com vista simétrica de toda a arena, leds de hieróglifos sem pop-out, Vasos Reais pousados sobre os ledges, Cobras rente ao piso, Sarcófagos, Esfinge, Grandes Pirâmides e Sol Dourado único;
  - Queda e *carving* diretamente dentro da **Piscina Vazia do Faraó** sobre o mosaico azul-dourado real do Crash 3 (com Wumpa, Cristal de Poder, Guardas com Escudo e Múmias ao fundo);
  - Lançamento alto no **Grand Half-Pipe Egípcio** diante da Máscara da Esfinge e dos Sarcófagos coletando **`DIAMANTE +250!`**;
  - **Auditoria Forense 10/10 PASS (`1.280/1.280` hooks MIPS, `320.083/320.083` setores, `0` erros, `0` avisos)** incluindo verificação estrutural dedicada `EGYPT20` em `Scripts/audit_game.js`!

---

## Capítulo 21 — Colisão 100% Sólida na Fase *Tomb Time* & Motor Universal de Transições Ultra-Rápidas (Roda Gigante → Gameplay para Todos os 21 Skatistas!)

Com a fase inédita ***Tomb Time* (`Egito - Crash 3`)** já rodando a 60 FPS no PS1 real, dois novos desafios de precisão cirúrgica foram colocados sobre a mesa:
1. **Zerar 100% dos erros de geometria e colisão da fase *Tomb Time*** — eliminando definitivamente qualquer situação em que o `Crash B.` pudesse atravessar objetos, rampas, pilares, paredes ou limites da arena;
2. **Acelerar radicalmente TODAS as transições de menu e entrada de fase para TODOS os 21 skatistas**, desde a **Roda Gigante (`MainMenu`)**, passando por `CarSel`, `PlaySel` (troca e confirmação de skatista), `Skate Shop`, `LevelSel` e `GoalList`, até o primeiro frame de gameplay — eliminando telas pretas longas e travamentos de seek no CD-ROM sem jamais introduzir OOM ou regressão.

### 1. Autópsia Forense do Motor `M3dColij (0x8008D3C4)` & Blindagem Total de Colisão da Fase *Tomb Time* (`Scripts/mod_egypt_level.js`)

Ao desmontar o detector de colisão 3D do THPS2 (`M3dColij @ 0x8008D3C4`) e comparar nossa geometria byte-a-byte com as fases oficiais da Neversoft (`skhan.psx`, `skmar.psx`, `skven.psx`), encontramos **9 causas-raiz exatas** que permitiam ao skatista atravessar objetos ou rampas em *Tomb Time*:

1. **Bit `0x0002` (`TRIGGER`) em Faces Visíveis Tornava Rampas e Decks 100% Fantasmas:** na engine Neversoft, qualquer polígono com o bit `0x0002` nos `surfFlags` (`SF_TRIG = 0x1A02` ou `SF_VERT_TG = 0x1A22`) é tratado por `M3dColij` como **gatilho não-sólido (*pass-through*)**! Em `skmar.psx` e `skven.psx`, gatilhos de Gap **nunca** compartilham a malha visível — eles vivem em malhas **invisíveis separadas (`fl = 0x0080, sz = 16, sf = 0x0002`)** flutuando `14–16 u` acima/à frente das rampas sólidas.
   - **Correção:** removemos o bit `0x0002` de **100% das faces visíveis** (`0` faces visíveis *pass-through*!) e criamos **9 malhas gatilho invisíveis dedicadas** (`eg_gap_pool_w/e`, `eg_gap_pool_wall_w/e`, `eg_gap_spine_w/e`, `eg_gap_pyr_e`, `eg_gap_sphinx_w/e`, `82` polígonos `TRIGGER` invisíveis) perfeitamente sincronizadas com os 4 Gaps (`4300..4303`) em `SkEgyp_T.trg`.
2. **Todos os 19 Props 3D do Crash 3 Sem Casca Sólida (`SF_DECO`):** Sarcófagos, Guardas com Escudo, Múmias, Cobras Enroladas, Pilares de Lótus, Pedestais e a Máscara da Esfinge tinham polígonos puramente decorativos (`SF_DECO = 0x0001`), permitindo que o Crash os atravessasse livremente.
   - **Correção:** criamos o gerador **`addOrientedSolidHull`** que envolve **todos os 19/19 props 3D do Crash 3** em cascas de colisão invisíveis justas rotacionadas pelo *yaw* exato de cada prop (`fl = 0x0080, sz = 16`, laterais `SF_SOLID = 0x0190` não-wallrideable e topo `SF_FLOOR = 0x1A00` para pousar/fazer trick em cima!), todas indexadas na grade espacial **`CWorldGrid TAG 0x0A` (`20×20`, `3.394` referências)**. Além disso, afastamos as duas Cobras (`CbriG`) das quinas da Pirâmide Central (`±1060, +18, ±1080`) e ajustamos a plataforma Ankh (`wyGround = -260, H = 20`) para que o Vaso #2 repouse exatamente em `(0, -280, 0)`.
3. **Curvas `VERT` Não-Normalizadas & Frestas de Coping/Borda:** o arco circular das transições (`addTransitionBands` e `addPoolCorner`) terminava ligeiramente fora de `(d = R, h = R)`, deixando um degrau na borda da Piscina do Faraó (que tentava ser tapado por um `eg_pool_collar` desalinhado).
   - **Correção:** normalizamos o arco exato (`transArcDH`) para encerrar em `(R, R)` milimétricos (`Y = 0` na borda da Piscina, `Y = -580` no Half-Pipe, `Y = -560` nos QPs Norte e `Y = -540` nos QPs Sul), deletamos `eg_pool_collar`, selamos as pontas laterais de todas as rampas curvas com **`addCurvedEndCap`** (tampas curvas de 4 faixas estanques) e estendemos todos os decks traseiros rente aos muros em `±5000`.
4. **Arco da Esfinge, Pilares do Obelisco & Roll-In de Spawn:** estendemos os pilares do Arco da Esfinge até `Z = -3800` (fechando a fresta lateral de `60 u`), adicionamos o teto inferior sólido da verga (`outNormal = [0, +1, 0]`) e vedamos o nicho traseiro até `Z = -5000`; movemos os suportes do trilho do Obelisco para `eg_obelisk_pillars` sólido (`SF_SOLID`/`SF_FLOOR`); corrigimos o segmento `s = 0` das bochechas laterais do `eg_spawn_rollin` com `addTri` (**`0` triângulos de área zero** e **`0` normais desalinhadas** em toda a fase!).
5. **4 Barreiras Perimetrais Altas Contra Queda no Vazio:** elevamos os muros visíveis de hieróglifos para `wallH = -620` com cornija sólida `SF_WALL` e erguemos **4 paredes invisíveis perimetrais (`eg_bounds_n/s/w/e`, `fl = 0x0080, sf = 0x0040`, `Y = -2800..+200` em `X/Z = ±4992`)**, impedindo qualquer saída da arena mesmo em saltos extremos do topo do Half-Pipe (`Y = -580`)!
6. **Validação Estática e Ao Vivo no DuckStation (`8/8` Cenários de Colisão PASS + 5 Capturas GPU):**
   - `skegyp.psx` compilou em **`193,2 KB`** com **`155` setores, `4.049` polígonos (`152` `VERT`, `82` `TRIGGER` invisíveis, `0` faces visíveis *pass-through*, `0` faces de área zero, `0` normais desalinhadas, `19/19` cascas sólidas de props, `4/4` barreiras perimetrais)** e travas automáticas em `verifyLevel` + `Scripts/audit_game.js`.
   - No DuckStation GDB ao vivo com o **`Crash B.` (`Slot 20`)** (`hitGame = true, hitFatal = false, Heap1Free = 214,6 KB, clips = 12`), testamos os **8 cenários críticos de física real** — **8/8 PASS**: Rampa Leste da Pirâmide (`Y = -150`, antes buraco *pass-through*!), Deck Oeste da Piscina (`Y = -30`), Piscina Vazia do Faraó (fundo + parede curva), Guarda com Escudo 3D (deflexão limpa `X = 980 → 1509`), Cobra Enrolada 3D (deflexão `X = -1060 → -464`), Pilar do Obelisco (`X = 920 → 1225`), Barreira Perimetral Oeste no topo do Half-Pipe (parou cravado em `X = -4972` diante de `-4992`!) e Quarter-Pipe Norte da Esfinge (subiu a curva até `Y = -548` sem atravessar `Z = -4350`!).

### 2. Arquitetura Turbo Universal de Menus e Entrada de Fase (Todos os 21 Skatistas — Roda Gigante → Gameplay!)

Analisando quadro a quadro o fluxo completo desde a **Roda Gigante (`MainMenu`)** até o primeiro frame jogável, atacamos os **4 grandes gargalos de latência e tela preta** simultaneamente, mantendo **`NewHeapStart = 0x800EC800` inalterado** e **`0` bytes deslocados em todas as `1.472` entradas originais do `CD.WAD`**:

1. **28 Ativos Quentes do `Crash B.` Movidos *In-Place* para 6 Slots Mortos Sombreados por `.PRE` no `CD.WAD` (`Scripts/port_thps1_levels.js`, `mod_crash_engine.js`, `thps1_engine_mod.js`):**
   - Antes, só de entrar no `PlaySel` (mesmo com Tony Hawk no `Slot 0`!), o carrossel pré-carregava o vizinho à esquerda `Slot (0 - 1) = Slot 20 (Crash B.)` buscando no **Minuto 71 (`THPS1.WAD` @ LBA `319.091`)** — impondo um seek longo do laser de ~1,5 s para **TODOS** os jogadores! O mesmo acontecia na Skate Shop e nas fases do Crash.
   - Alojamos **`28` arquivos quentes do Crash B. (`275 / 289` setores)** diretamente dentro de 6 slots 100% mortos (sombreados por `.PRE`) no `CD.WAD`: `[460] s2bgd1`, `[475] s2win3`, `[568] control`, `[570..571] s2bgd2+s2wheel`, `[573..574] s2bgd3-tail+globe` e `[579..580] barrel+truck` — com `crash.psh + crash.psx + s2face20.bmp` contíguos a partir do setor `4499` (`33` setores)!
   - Em `g_Thps1Hed @ 0x800B873C`, esses 28 arquivos carregam **`bit 31 = 0x80000000`** no offset: `Hook_CdWadFallback` (`cw_cdwad_direct`) limpa o bit 31 e roteia direto para o motor **`TURBO_BURST`** sem jamais ir ao Minuto 71! Com isso, **`THPS1.WAD` encolheu de `842 → 579` setores (`1,13 MB`, `15` arquivos, com os `5` arquivos de *Tomb Time* em ordem estritamente linear de leitura `SkEgyp_T.trg → skegyp_l.psx → skegyp_o.psx → skegyp.psx → skegyp_2.psx`)** e a ISO completa ficou até menor (**`319.820` setores**!).
2. **Tabela Universal de Clusters `TurboClusterTable @ 0x800E3700` (`34` Clusters, `140 / 256 B`) + `TURBO_BURST` Bidirecional (`0x800E8AB0`, `548 / 576 B`):**
   - Substituímos os 4 `if` fixos antigos por uma tabela compacta `{ u16 triggerSec, i8 startDelta, u8 nSec }` na folga do Setor 1 de `VOICES.DAT`, suportando tanto rajadas para frente (`delta = 0`) quanto **rajadas reversas inclusivas (`delta < 0`, lendo `.psx + .psh` em 1 único `CdRead`!)** com guarda anti-OOM de `64 KB` intocados (`minFree = allocBytes + 64 KB`):
     - **Todos os 8 overlays de menu** (`mainmenu`, `carsel`, `playsel`, `multisel`, `options`, `statedit`, `tricksel`, `creedit` — `.bin + .rel` em **1 único `CdRead`** cada!);
     - **Crash B. *in-place* (`[4499, 0, 33]`):** `crash.psh + crash.psx + s2face20.bmp` em **1 único `CdRead`**;
     - **Todos os 17 skatistas clássicos contíguos** (`burnq2`/Silvio, `cab`/Lulão, `campb2`/Bolsonaro, `glif2`/Wagner, `mullen`/Francis, `rowley2`/Natan, `rynld2`/Valter, `koston`, `lasek2`, `muska2`, `steam2`, `thomas2`, `secret1..4`) em **1 único `CdRead`** cada;
     - **Assets compartilhados de menu e fase:** `s2bgd6..s2pressx` (`67s`), `s2_scrib+s2pressx` (`6s`), `items+bits` (`25s`), `player2.pre..anims_fe`, `s2face14..17` (`8s`), `s2font1..5`, `s2win4+medals` e `s2icon1..7`.
3. **Retomada Única Adiada de Música XA Universal (`VSync_Wait @ 0x8004E820 → Entry_BurstXaResume @ 0x800E3540`, `128 / 192 B`):**
   - Antes, cada rajada `TURBO_BURST` chamava `XA_Pause(0)` ao terminar — fazendo o laser voltar repetidamente para `COMPILED.XA` (LBA `80.000+`) entre um arquivo de menu e outro (*ping-pong* de laser!).
   - Movemos a retomada única para o retorno de **`VSync_Wait @ 0x8004E820`** (a função universal chamada a cada frame por **100% de todos os menus e do gameplay!**): enquanto `g_CdState != 0 || g_FileOpen != 0`, o XA permanece pausado silenciosamente sem seeks concorrentes; na **1ª frame ociosa** do menu ou da fase, `Entry_BurstXaResume` chama `XA_SetMode + XA_Pause(0) + XA_UpdateVolume` **uma única vez** (e `LulaoCache_PrepCd` herda automaticamente a posse da flag quando o DMA assíncrono de `GoalList` assume o CD-ROM!).
4. **`Fade_Update` & `Fade_Start` 4× Mais Ágeis (Sem Tela Preta Longa!):**
   - Aceleramos o passo RGB suave de `Fade_Update` (Modo 1: passo `8 → 32` em `0x8004E564`/`0x8004E59C` e cauda `-96 → -24` em `0x8004E5E0`; Modo 2: passo `8 → 16` em `0x8004E678` e cauda `-32 → -16` em `0x8004E69C`), reduzindo as transições de tela preta em `0x80082B48`, `0x80083328` e `playsel.bin +0x415C` de **`112f (1,87 s)` → `28f (0,47 s)`** e em `0x8002310C` (`GoalList → Gameplay`) de **`34f (0,57 s)` → `18f (0,30 s)`**!
5. **3 Armadilhas Reais de Hardware PS1 Capturadas e Eliminadas Ao Vivo no DuckStation:**
   - **Teto real de `Heap[1]` no `FastMap` (`128.740 B`):** manter os 5 bursts estritamente crescentes com buffer de `122.880 B` (`60s < 128.740 B`, folga segura de `5.860 B`) evitou OOM (`FatalErrorScreen @ 0x80054550`);
   - **Hazard clássico de *load-delay* do MIPS R3000A em `Hook_CdWadFallback`:** inserir o `nop` obrigatório após `lw t1, 24440(gp)` no delay slot de `bltz` impediu que o hash antigo de `$t1` deslocasse o offset dos arquivos em `THPS1.WAD`;
   - **Anti-fragmentação do `Heap[1]` antes de `sk2anim.psx` (`605 KB`):** manter o cluster inicial em `[0, 0, 67]` / `[61, 0, 6]` garante evicção de `g_BurstBuf` *antes* de `skate2.vab` alocar seu cabeçalho `VH` permanente, preservando o bloco contíguo intacto de `680+ KB` para `sk2anim.psx`!

### 3. Benchmark Real Ao Vivo no DuckStation (1× CD-ROM / 60 Hz — 3 Skatistas)

| Transição / Cenário (Hardware PS1 2× Real) | Tempo Medido | `CdRead`s & Seeks Minuto 71 | Memória & Áudio |
| :--- | :---: | :---: | :--- |
| **MainMenu (Roda Gigante)** (`overlay` / `visível`) | **`12f (0,20 s)`** / **`73f (1,22 s)`** | `2 CdReads` (`.bin+.rel` em 1 burst), **`0` Min-71** | `0` OOM |
| **Roda Gigante (`X`) → CarSel** (`overlay` / `visível`) | **`55f (0,92 s)`** / **`103f (1,72 s)`** | `2 CdReads` (`.bin+.rel` em 1 burst), **`0` Min-71** | `0` OOM |
| **CarSel (`X`) → PlaySel** (`run` / `jogável`) | **`22f (0,37 s)`** / **`255f (4,25 s)`** *(vs `7,72 s+`)* | **`0` Min-71** (Crash B. em 1 burst no `CD.WAD[460]`) | `xaSv = 0`, `0` OOM |
| **PlaySel scroll → Crash B. (`Slot 20`)** | **`10f (0,17 s)`** | **`0` Min-71** | `0` OOM |
| **PlaySel (`X`) → LevelSel (42 BMPs)** | **`118f (1,97 s)`** `run` / **`338f (5,63 s)`** visível | `9 CdReads` (5 bursts crescentes), **`0` Min-71** | `Heap@FastMap = 128.740 B`, `xaSv = 0` |
| **GoalList (`X`) → Hangar Gameplay (Tony Hawk)** | **`41f (0,68 s)`** *(Fade `18f`, vs `1,6 s+`)* | **`0` Min-71** (Tony Hawk **e** Crash B.!) | `Heap1Free = 123,6 KB`, `xaP = 0, xaSv = 0` |
| **GoalList (`X`) → Tomb Time (`ID 20`, Crash B.)** | **`53f (0,88 s)`** *(vs `2,5 s+`)* | 5/5 arquivos em ordem linear no `THPS1.WAD` | `Heap1Free = 214,6 KB`, **`clips = 12`**, **8/8 colisões PASS** |
| **LevelSel → School Miami (`ID 12`, Lulão)** | Entrada limpa em gameplay | `cab.psh+.psx` burst + guarda anti-OOM | `Heap1Free = 46,2 KB` (`0` OOM), `xaP = 0, xaSv = 0` |

---

## Capítulo 22 — *Tomb Time* Reconstruída no Formato Geométrico Exato do *Hangar* (Paleta Arenito Egito Dessaturada) & Zero Tela Preta Momentânea em Todas as Transições de Menu!

Com a fase inédita ***Tomb Time* (`Egito - Crash 3`)** e o motor turbo já operacionais, o último ciclo de engenharia elevou o nível de polimento e estabilidade a um patamar definitivo com **3 objetivos cirúrgicos simultâneos**:
1. **Reconstruir *Tomb Time* sobre o formato geométrico 100% exato e estanque da fase *The Hangar* (`skhan.psx` / `skhan_2.psx`)** — herdando cada rampa, roll-in, half-pipe central, quarter-pipes, sala de vidro, rails e a grade `CWorldGrid TAG 0x0A` original da Neversoft para garantir **zero travessia de objetos ou paredes em qualquer ponto da pista**;
2. **Refinar completamente a paleta de cores da fase** — abandonando o excesso de cores vibrantes/saturadas e substituindo todas as 105 texturas por uma **paleta coesa e sóbria de tumba egípcia em arenito quente e calcário envelhecido** (extraída dos TPAGs originais `Eg1iT..Eg4iT` e `Eg1AT` do *Crash Bandicoot 3: Warped* com dessaturação controlada e supressão de tons frios);
3. **Eliminar definitivamente a tela preta momentânea (`tela preta momentânea`) ao pressionar `X` em qualquer menu — especialmente de `PlaySel (X) → LevelSel` — e acelerar ainda mais toda a cadeia `Roda Gigante → CarSel → PlaySel → LevelSel → GoalList → Gameplay` para todos os 21 skatistas!**

### 1. Reconstrução de *Tomb Time* na Geometria Exata do *Hangar* com Paleta Egípcia Sóbria (`Scripts/mod_egypt_level.js`)

Em vez de manter malhas sintéticas vulneráveis a qualquer quina aberta, clonamos diretamente a base estrutural mais icônica e testada do jogo — os 5 arquivos originais do *Hangar* em `originals_backup/CD.WAD` — transformando-a integralmente na **Tumba Egípcia do Crash 3**:
1. **Geometria & Colisão 100% Intocadas do *Hangar* (`skegyp.psx` `213.772 B` & `skegyp_2.psx` `177.916 B`):**
   - Preservados bit-a-bit todos os **`470` setores geométricos (`471` malhas)**, vértices, normais, `surfFlags` e a grade espacial **`TAG 0x0A` (`13.640 B`)** originais da Neversoft — garantindo fisicamente **0 buracos de colisão e 0 objetos atravessáveis** no roll-in, piso, half-pipe central, quarter-pipes, área do biplano, sala de vidro e paredes perimetrais!
   - Apenas a tabela `RGBs` (`256` cores de iluminação por vértice) recebeu uma gradação quente sutil de tochas em arenito, preservando todo o relevo de luz e sombra original do Hangar.
2. **Revestimento *In-Place* das `105/105` Texturas (`skegyp_l.psx` `316.604 B`) em Paleta Arenito Quente Dessaturada:**
   - Todas as 105 texturas originais (`64` em 4bpp + `39` em 8bpp + `2` auxiliares) foram reconstruídas *in-place* preservando largura, altura, profundidade de bits e hashes exatos usando amostras reais dos TPAGs egípcios do Crash 3 (`Eg1iT..Eg4iT`, `Eg1AT`) filtradas por `gradeEgyptMuted` (`sat = 0,18..0,26`, `killCool = 0,78`, zero néon ou contraste exagerado!).
   - **Descoberta Crítica da Chave de Transparência Neversoft `0x7C1F` vs `0x0000`:** `29` das `105` texturas do Hangar (grades, hélices, vigas e janelas) usam magenta `0x7C1F` como chave de transparência (que o THPS2 converte para transparente ao enviar à VRAM), enquanto `17` usam `0x0000`. Nosso codificador detecta e preserva com exatidão cirúrgica a chave (`0x7C1F` ou `0x0000`) de cada textura — mantendo recortes 100% nítidos sem halos ou manchas opacas!
3. **Props & Coletáveis 3D Autênticos do Crash 3 (`skegyp_o.psx` `129.864 B`, `20` Malhas / `39` Texturas) & `SkEgyp_T.trg` (`23.708 B`, `713` Nós):**
   - Preservadas intactas as 18 estruturas sólidas do Hangar (com patinação em bronze antigo/arenito), substituindo o coletável `o[8]` (*Pilot Wings*) pelo **Escaravelho Dourado real do Crash 3 (`Sc1mG`, hash `0x5120A107`, disparando Aku Aku *"HOODABAGA!"*)** e `o[9]` (*Barris*) pelo **Vaso do Faraó real do Crash 3 (`Va1iG`, hash `0x4EB2C689`)** escalado exatamente aos limites originais do barril do Hangar (`X[-48..52] Y[-62..63] Z[-49..51]`, zero flutuação e zero pixels transparentes `0x0000`!).
   - `SkEgyp_T.trg` reconstruído diretamente de `SkHan_T.trg` mantendo estritamente o alinhamento par (2 bytes) de todas as strings NUL do bytecode `.TRG` (`17` referências `SkHan* → SkEgyp*`), remapeando todos os `43` opcodes `EndGap (op 201)` para a faixa exclusiva `4300..4321` (incluindo os 4 Gaps de carreira `4300 [GRIND DO FARAO]`, `4301 [VOO DO HALFPIPE]`, `4302 [VOO DA ESFINGE]` e `4303 [SALTO DA TUMBA]`), vinculado ao banco de som nativo **`vab: 'hangar'`** (validado ao vivo no DuckStation após capturar e corrigir a grafia curta `'han'` → `'hangar'`!).

### 2. Causa-Raiz da Tela Preta Momentânea (`Fade_Stop → ClearScreen`) & Carregador *On-Demand* Instantâneo do `LevelSel` (`Scripts/thps1_engine_mod.js` & `patch_random_videos_and_voices.js`)

Ao desmontar `SLUS_010.66`, `mainmenu.bin`, `carsel.bin`, `playsel.bin` e `levelsel.bin`, encontramos o **verdadeiro culpado oculto** que fazia a tela piscar preta em toda troca de menu — mesmo com `Fade_Start` acelerado:

1. **O Culpado Oculto — `Fade_Stop (0x8004E330) → jal ClearScreen (0x8002D69C) @ 0x8004E33C`:**
   - Toda vez que uma transição de menu terminava, `Fade_Stop` chamava `0x8002D69C`, que executava `ClearImage({0,0,512,511}, 0,0,0)` **apagando AMBOS os framebuffers de vídeo (`Y=0..239` e `Y=240..479`) para preto absoluto** bem no meio do carregamento de `MainMenu`, `PlaySel` e `LevelSel`!
   - **Correção Cirúrgica:** aplicamos `NOP` especificamente em **`0x8004E33C`** (mantendo intocados os outros 4 chamadores de `ClearScreen`: boot `0x80081EC0`, vídeos FMV `0x8007A9E0/AC48` e saída de gameplay `0x8003CC24`) e **removemos os 4 `Fade_Start` pretos de menu** (`playsel.bin +0x4160`, `SLUS 0x80082B4C` CarSel→PlaySel, `0x8008332C` Frontend→SubMenu e `0x80023110` GoalList→Gameplay). Resultado: enquanto o novo overlay carrega suas texturas exclusivamente na metade direita da VRAM (`X = 512..1023`), a tela anterior permanece 100% nítida na TV até `FrontEndSwap (0x800504D8)` trocar para o novo menu em **1 único VBlank — 0 frames pretos!**
2. **Carregador *On-Demand* de 1 Fase no `LevelSel` (`Helper_EnsureLevelBmps` — Corte de `-2,23 s` / `-40%` em `PlaySel (X) → LevelSel`!):**
   - Antes, o `FastMap` bloqueava a entrada do `LevelSel` por `2,42 s` lendo todas as **42 fotos (`231` setores)** em 5 rajadas com buffer de `122.880 B`, mesmo que o Frame 1 do `LevelSel` desenhe **apenas 1 fase** (a fase ativa atual!).
   - Reescrevemos `Hook_LevelSelFastRend`, `Hook_LevelSelFastMap` e `Helper_EnsureLevelBmps` (`LevelBmpSecTable @ 0x800E7EF0`, `g_LevelSelState @ 0x800E7F44`, `THPS1_CODE = 4.076 / 4.096 B` — **`20 B` livres, `NewHeapStart = 0x800EC800` intocado!**):
     - Ao entrar no `LevelSel`, carrega **somente a fase inicial ativa** (`11` setores = `0,07 s`, usando um micro-buffer de apenas **`12 KB`** — 10× menor!);
     - Ao navegar com `Esquerda/Direita` (`Hook_LevelSelMoveCursor`), `Helper_EnsureLevelBmps(newLevel)` testa o bit `(1 << levelId)` em `g_LoadedLevelMask`: na **1ª visita** para o vídeo preview com segurança (`Movie_Stop 0x8007AFE4`) e carrega os 2 BMPs em `0,07 s`; em **qualquer revisita**, retorna em `< 8` ciclos de CPU (`0` `CdReads`, `0,000 s`)!
3. **`TurboClusterTable @ 0x800E3700` Otimizada por Perfilamento Real de `CdRead` (`36` Clusters, `148 / 256 B`):**
   - O perfilamento ao vivo no DuckStation revelou que o cluster `[3437, 0, 36]` (`s2face1..18`) era lido 2× e imediatamente evictado pela intercalação `s2faceX ↔ skaterX.psx` no `PlaySel`, e que `[2528, 0, 38]` sofria evicção por `sec=2095`.
   - Substituímos pelos clusters cirúrgicos sem evicção: **`[1872, 0, 83]`** (`carsel.bin+.rel+.pre` em **1 único `CdRead`**!), **`[1080, 0, 13]`** (`levelsel.bin+.rel`), **`[2510, 0, 18]`** (`playsel.bin+.rel`), **`[2537, 0, 29]`** (`s2win1+s2face0+anims_fe.psx` lido após `sec=2095` sem evicção!), **`[1125, 0, 15]`** (`equipsel.bin+.rel`) e **`[4591, 0, 2]`** (`s2arrow9+8`).

### 3. Prova Real Ao Vivo na GPU PS1 do DuckStation (1× CD / 60 Hz — Zero Tela Preta + Benchmark + Colisões *Tomb Time*)

Validamos ambos os subsistemas ao vivo no DuckStation em velocidade real de CD 2× (60 Hz) com amostragem direta do framebuffer ativo via `StoreImage` e armadilhas simultâneas em `ClearScreen (0x8002D69C)` e `ClearImage (0x8009C738)`:

| Transição / Verificação Ao Vivo (PS1 2× Real / 60 Hz) | Antes (Cap. 21) | Agora (Cap. 22) | Prova GPU & Hardware (`ClearScreen` / `Luma` / `DispOff`) |
| :--- | :---: | :---: | :--- |
| **MainMenu (Roda Gigante)** (`overlay` / `visível`) | `0,20 s` / `1,22 s` | **`0,20 s` / `1,22 s`** | `2 CdReads`, `0` Min-71 |
| **Roda Gigante (`X`) → CarSel** (`visível`) | `1,72 s` (`2 CdReads`) | **`1,70 s` (`1` único `CdRead` `83s`!)** | **`0` black clears**, `maxFade = 0` |
| **CarSel (`X`) → PlaySel** (`run` / `jogável`) | `0,37 s` / `4,25 s` | **`0,37 s` / `4,07 s`** | **`0` black clears**, `dispOff = 0`, **`midLuma = 42,3` (`89,9%` não-preto!)** |
| **PlaySel (`X`) → LevelSel** *(Tony Hawk / Crash B.)* | `5,63 s` (`338f`, 42 BMPs) | **`3,40 s` (`204f` — `-2,23 s` / `-40%`!)** | **`0` black clears**, `dispOff = 0`, `fade = 0`, **`psLuma = 34,6 → midLuma = 36,2 (72,9% não-preto!) → lsLuma = 43,2`**, `LoadedMask = 0x1` (`5 CdReads`), `Heap = 125,7 KB` |
| **LevelSel Navegação *On-Demand*** (`Tomb Time ↔ Hangar`) | — | **`0,07 s` 1ª visita / `0 CdReads` revisita!** | `LoadedMask = 0x100001`, preview `TOMB TIME EGITO - CRASH 3` + globo Egito nítidos na GPU |
| **LevelSel (`Hangar X`) → GoalList** | — | **`1,12 s` (`67f`, `6 CdReads`)** | **`0` black clears**, `0` Min-71 |
| **GoalList (`X`) → Hangar Gameplay Frame 1** | `0,68 s` (`41f`) | **`0,00 s` (`0f` — INSTANTÂNEO!)** | **`0` black clears**, `Heap1Free = 163,2 KB`, `xaP = 0, xaSv = 0` |
| **Crash B. em *Tomb Time* (`ID 20`, Geometria Hangar)** | `214,6 KB`, arena sintética | **`6/6` Colisões PASS • `0` Travessia!** | `curLv = 20`, `Heap = 117,1 KB`, **`clips = 12`**, `xaP = 0, xaSv = 0`, **`1 OF 5 ESCARAVELHOS`** disparado ao vivo + **7 capturas reais da GPU PS1** confirmando geometria exata do Hangar em paleta arenito quente dessaturada! |
| **Lulão (`Slot 2`) → LevelSel → School Miami (`ID 12`)** | `0` OOM | **Entrada `0,00 s` (`0f`), `0` OOM!** | `LoadedMask = 0x1`, `0` black clears, `Heap = 46,2 KB`, `xaP = 0, xaSv = 0` |

---

## Capítulo 23 — A Obra-Prima *Tomb Time v3*: Paleta Viva 60-30-10 do Crash 3, Parede Falsa Criativa, Tumba Secreta Gigante (`16.000 × 16.000`), Gema Verde Secreta & Menu *Fases Especiais* (`↓/↑`) no `LevelSel`

Com a geometria estanque do *Hangar* e as transições zero-tela-preta consolidados no Capítulo 22, enfrentamos o desafio mais ambicioso de *level design* e engenharia de engine do projeto inteiro — cinco entregas cirúrgicas em paralelo:

1. **Reavivar a paleta egípcia de *Tomb Time* (`60-30-10` Crash 3 Warped):** abandonar o aspecto cinza/sépia lavado do Capítulo 22 **sem** voltar ao exagero néon, criando uma tumba ensolarada, quente e limpa — **60%** arenito dourado-âmbar liso (paredes sem poluição de hieróglifos), **30%** tijolo terracota/ocre quente e **10%** detalhes em lápis-lazúli + ouro antigo, mosaico turquesa-ouro real do Crash 3 (`Eg5iT`) nas piscinas e céu crepuscular dourado-cobalto;
2. **Expandir *Tomb Time* em ~3× por meio de uma Parede Falsa criativa (`Parede Falsa`):** esculpir apenas as 3 faces inferiores de `obj[59]` na parede norte do Hangar para abrir um arco de templo (`1.000 × 500`) oculto por uma parede ilusória dupla-face (`Z = -6950`, `SF_DECO = 0x0001`, arenito trincado com **Selo Esmeralda-Ouro do Faraó**) que o jogador atravessa em alta velocidade entrando num corredor iluminado por tochas (`Z = -7000..-8600`) até uma **Tumba Egípcia Secreta gigantesca em escala *Marseille* (`16.000 × 16.000` unidades)** com **2 Piscinas Vazias do Faraó**, **2 Grand Half-Pipes Egípcios**, **Spine Transfer**, **Hubbas Lápis-Ouro**, **Pirâmide Escalonada com Rampa de Acesso → Terraço → Kicker → Corrimão Aéreo Dourado (`680 u` de altura)**, **Quarter-Pipe do Santuário da Esfinge** e **11 estátuas 3D reais do Crash 3** encapsuladas em cascas sólidas invisíveis (`fl = 0x0083, sf = 0x0180`);
3. **Injetar a Gema Verde Secreta real do Crash 3 (`Ge10G`, `o[20]`, `0x5120A108`) no alto do Corrimão Aéreo Dourado:** nascendo já no Frame 1 em `(-1200, -855, -18800)` com aura dourada luminosa, concedendo o Objetivo 8 (**`"GEMA VERDE SECRETA"`**, `gpGoal = 0x0100`, `EgyptCareer[20] = 0x0100`) e disparando o som autêntico de fanfarra da gema do Crash 3 (`#02 GSh2A`);
4. **Criar o modo dedicado `FASES ESPECIAIS` via Seta para Baixo (`↓`) / `FASES NORMAIS` via Seta para Cima (`↑`) no `LevelSel`:** removendo *Tomb Time (`ID 20`)* do carrossel normal `Esquerda/Direita` (`0..19`) e exibindo um prompt nativo `CButtonPrompt` (`196(this)`, ícone seta `▲▼`) posicionado limpo em `(172, 201)` / `(184, 201)` sem sobrepor os quadros `VIDEO` ou `MEDALS`;
5. **Validar 100% ao vivo no DuckStation** percorrendo a seta `↓/↑`, a Parede Falsa, as duas Piscinas Vazias, a Pirâmide, o Corrimão Aéreo com coleta real da Gema Verde + SFX `#02`, o Half-Pipe e todas as colisões sólidas, inspecionando cada captura real da GPU PS1!

### 1. As 5 Descobertas Críticas da Engine PS1 da Neversoft que Tornaram a Expansão 100% Real

Durante a construção e a auditoria visual ao vivo na GPU real do PS1, desvendamos e resolvemos cinco leis profundas da engine que separavam um protótipo de uma fase digna de disco oficial da Neversoft:

1. **A Lei do Cabeçalho LOD `.PSX` (`hdr28[+24..+27] = 0xFFFF7FFF`):**
   - Na primeira compilação da Tumba Secreta, todos os novos setores e a Gema Verde desapareciam ou viravam tiras de `han_0` assim que a câmera se afastava! Ao comparar todos os `471` meshes de `skhan.psx` e `20` de `skhan_o.psx`, descobrimos que os últimos 4 bytes do cabeçalho de 28 bytes de **toda** malha são **`i16 lodDist = 0x7FFF, i16 lodChild = -1` (`0xFFFF7FFF`)** — deixar `0` ordenava à engine substituir imediatamente a malha por `mesh[0]`! Corrigido tanto em `PsxMeshBuilder.compile()` quanto em `compileCrash3ObjToPsxMesh()`.
2. **Subdivisão Perspectiva Nativa da GTE (`fl = 0x3823, sz = 32`):**
   - Na GPU do PS1, polígonos grandes (`>= 520 u`) sem subdivisão sofrem distorção de textura ou descarte pelo limite de `1023×511 px`. Automatizamos no compilador `PsxMeshBuilder` o mesmo flag usado no piso oficial do Hangar (`HAN oi=137`): `fl = 0x3823, sz = 32` (com `u32(0)` final) em quads grandes, `0x1803, sz = 28` nos médios e `0x1813`/`0x3833` nos triângulos, calibrando a iluminação de vértices da Tumba (`C_SUN=134/124/106 .. C_DARK=50/44/34`) à exposição real do Hangar.
3. **5 Slots de Textura com Paleta 100% Exclusiva (`0` Faces Colaterais no Hangar!):**
   - Ao pintar os 5 temas dedicados da Tumba Secreta (`L[6]` Lápis-Ouro 8bpp, `L[12]` Terracota 8bpp, `L[28]` Atlas 2×2 das Estátuas Crash 3 8bpp, `L[97]` Parede Falsa 4bpp com Selo Esmeralda-Ouro, `L[101]` Mosaico Turquesa-Ouro `Eg5iT` 8bpp), redirecionamos apenas **7 micro-faces** do Hangar (`o4`, `o20`, `o431/433`, `o436`) para texturas de pedra neutras — eliminando 100% de faixas azuis colaterais nos quarter-pipes do Hangar!
4. **O Despachante de Spawn Inicial `.TRG` (`node[238]`) + Alinhamento 4 Bytes dos 45 Novos Nós `Type 10`:**
   - Descobrimos que coletáveis `Type 5` não nascem automaticamente só por existirem no `.TRG`: precisam constar na lista do spawner inicial do Hangar **`node[238]`** (expandido de `nl = 37 → 39` adicionando `node[149]` Gema Verde + `node[333]` Piscina #2 = `+4 B`, preservando a paridade exata de 4 bytes!), desvinculando-os dos gatilhos do helicóptero (`node[551]`/`node[129]`). Todos os **45 novos nós `Type 10` de grind** da Tumba Secreta (`SkEgyp_T.trg`: `758` nós, `24,2 KB`) respeitam o padding exato `((curOff + 4 + nl*2) & 3) ? 2 : 0` exigido por `0x8004E1A0`.
5. **A Descoberta de Ouro — Caixas de Portal-Culling `0x008D` (`SetRegionVis`) do Túnel de Vento do Hangar!**
   - Durante a auditoria ao vivo no DuckStation, a inspeção quadro a quadro da **Piscina Vazia #2 ("Sunken Sarcophagus Bowl")** e do **Muro Oeste (`X = -9500`)** revelou um mistério fascinante: `SObj[479]`, `[483]`, `[487]`, `[492]`, `[502]`, **`[506]` (Piscina #2)**, `[515]` e `[516]` (Sarcófagos) tinham sido marcados na RAM ao vivo com **`fl = 0x8041`** (*invisível + sem colisão*)! Ao varrer os 758 nós de `SkEgyp_T.trg`, pegamos o culpado em flagrante: **`node[550]`** e outras **23 caixas `0x008D` (`SetRegionVis / KillBBox`)** herdadas da sala secreta do Túnel de Vento do Hangar estendiam-se até `Z = -15.938`, apagando todo o quadrante Sudoeste da nossa Tumba Secreta! Como todos os 470 objetos do Hangar residem estritamente em **`Z >= -7.251`** e todos os 53 setores da Tumba Secreta começam em **`Z <= -7.804`**, aplicar um clamp cirúrgico **`minZ = Math.max(minZ, -7400)`** nas **24 caixas `0x008D`** preservou 100% do culling interno do Hangar e ressuscitou instantaneamente 100% da Piscina #2, pisos SW, muros SW, teto de céu e Sarcófagos!

### 2. Hook de Áudio da Gema Verde (`Entry_SecretGemCollect @ 0x800E2FB4`) & Menu `FASES ESPECIAIS` (`↓/↑`) no `LevelSel`

- **Fanfarra Real da Gema do Crash 3 ao Coletar a Gema Verde (`SLUS 0x800367E4 → 0x800E2FB4`, `32 B` em `MODCODE` `2.004/2.048 B`):**
  - Ao desmontar `PowerUp_Collect`, constatamos que o subtipo `16` (*Secret Tape / Gema Verde*) contorna `0x80036858` e chama diretamente `Career_GiveGoal(6) @ 0x80024524`. Instalamos `Entry_SecretGemCollect` em `0x800E2FB4` disparando o SFX **`#02 GSh2A`** (`mode 6 → slot 2`) no *Crash B.* antes do *tail-call* para `Career_GiveGoal(6)` — mantendo `NewHeapStart = 0x800EC800` intocado!
- **Acesso Dedicado `BAIXO: FASES ESPECIAIS` / `CIMA: FASES NORMAIS` (`Scripts/thps1_engine_mod.js`):**
  - `DISPLAY_ORDER` do carrossel normal (`Esquerda/Direita`) agora percorre exclusivamente as **20 fases normais (`0..19`, terminando em *Skate Heaven* / *Create-A-Park*)** — *Tomb Time (`ID 20`)* nunca aparece no carrossel comum!
  - Pressionar **`↓ (PAD_DOWN)`** salva a fase normal atual em `g_LevelSelState + 20`, ativa `specialMode = 1` (`+16`), carrega *on-demand* `Tomb Time (ID 20)` com a mira no Egito e troca o prompt nativo `CButtonPrompt` (`196(this)`, seta `▲▼`, coordenadas limpas `(172, 201)` / `(184, 201)`) para **`CIMA: FASES NORMAIS`**. No modo especial, `Esquerda/Direita` mantém o foco estável em `20`, e **`↑ (PAD_UP)`** retorna instantaneamente à fase normal salva!

### 3. Prova Ao Vivo Completa no DuckStation (**19/19 PASS** + **11 Capturas Reais da GPU PS1** + **Auditoria 10/10 PASS**)

| Verificação Ao Vivo (DuckStation 1× CD / 60 Hz — Crash B. `Slot 20`) | Resultado | Telemetria Real de Hardware & GPU (`StoreImage`) |
| :--- | :---: | :--- |
| **`A1..A7` Menu `LevelSel` Modo Normal ↔ `FASES ESPECIAIS` (`↓/↑`)** | **7/7 PASS** | `Hangar=0 → LEFT` vai para **`9` (nunca `20`!)** • **`↓`** ativa **`TOMB TIME (lv=20, special=1, prompt=2)`** com globo no Egito (`02_levelsel_special.png`, sem sobrepor `VIDEO`/`MEDALS`) • `L/R` travado em `20` • **`↑`** volta para `0` (`0` black clears) |
| **`A8..A10` Entrada `GoalList` → Gameplay *Tomb Time v3*** | **3/3 PASS** | `curLv = 20`, **`Heap = 55,9 KB`**, **`clips = 12`**, `CrashSfx = 1`, `xaP = 0, xaSv = 0`, 60 Hz (`FRM 50 → 114`) |
| **`B1..B2` Hangar Paleta Viva 60-30-10 & Travessia da Parede Falsa** | **2/2 PASS** | Hangar ensolarado (`luma = 148,1`) • Parede Falsa (`04_gp_false_wall.png`) atravessada sem impacto até o pátio da Tumba Secreta (`(-2000,-108,-6200) → (-2000,-100,-8452)`, `05_gp_secret_courtyard.png`) |
| **`C1` Piscina Vazia #2 (*Sunken Sarcophagus Bowl* — Terracota)** | **PASS** | `(-6500,190,-11200) → (-6500,190,-12606)` em pé sobre rodas (`bottom = +220`, `luma = 78,8`), coletando **`MANGA WUMPA +50!`** ao vivo (`10_gp_sunken_pool.png`) |
| **`C2` Piscina Vazia #1 (*Great Oasis Mosaic Bowl* — `Eg5iT`)** | **PASS** | `(3500,210,-11200) → (3500,210,-12580)` em pé sobre rodas (`bottom = +240`), mosaico turquesa-ouro autêntico do Crash 3 (`09_gp_oasis_pool.png`) |
| **`C3` Rampa Sul da Pirâmide Escalonada** | **PASS** | Subida contínua `(-1200,-130,-11900) → (-1200,-415,-13637)` rumo ao terraço e Kicker Lápis-Ouro (`06_gp_pyramid_ramp.png`) |
| **`C4` Corrimão Aéreo Dourado (`680 u`) & Coleta da Gema Verde Secreta** | **PASS** | Gema Verde real (`Ge10G`, `0x5120A108`) cintilando no corrimão (`07_gp_green_gem_rail.png`) → coletada em `(-1200,-810,-19346)`: banner **`GEMA VERDE SECRETA`**, `gpGoal = 0x100`, `career = 0x100`, **SFX `#02 GSh2A` (`sfxCnt 2 → 3, lastSlot = 2`)** + Grande Esfinge & Céu Dourado-Cobalto ao fundo (`08_gp_gem_collected_sphinx.png`) |
| **`C5` Western Grand Egyptian Half-Pipe (Curva `VERT` via Controle)** | **PASS** | Curva suave com `PAD_RIGHT`: `(-6600,-130,-18400) → (-8078,-361,-18828)` subindo a parede `VERT` (`luma = 126,8`, `11_gp_west_halfpipe.png`) |
| **`C6..C7` Colisão Sólida Estátua (`Shield Guard`) & Muro Oeste (`X=-9500`)** | **2/2 PASS** | Casca invisível bloqueia Crash B. em `Z = -9191` (`C6`) e piso SW (`oi=479`) + muro Oeste (`X = -9500`) mantêm `Y = -130` sólido (`C7`) |

---

## Capítulo 24 — Cirurgia Forense Total em *Tomb Time v4* (15 Correções Estruturais 1P+2P, Curvas Côncavas Reais & Arco 360° Passável) + 12 Vozes Autênticas do *Crash B.* no `PlaySel` + Streamer Anti-OOM `16 KB`

Mesmo com a expansão gigante do Capítulo 23 rodando a 60 FPS, uma inspeção impiedosa de cada metro quadrado de *Tomb Time* — polígono por polígono, normal por normal e vértice por vértice — somada ao pedido de dar ao **`Crash B.` (`Slot 20`)** suas próprias **falas de seleção de personagem no `PlaySel`** (exatamente como **Silvio Santos**, **Lulão** e **Bolsonaro**), levou a uma reconstrução forense definitiva em duas frentes paralelas:

### 1. As 15 Correções Cirúrgicas de Geometria, Colisão, Visibilidade & Física em *Tomb Time v4* (`Scripts/mod_egypt_level.js`)

Auditamos todos os 523 objetos de `skegyp.psx`, os 20 objetos vazantes do Hangar, os opcodes de ambiente do `node[0]` de `SkEgyp_T.trg`, os modelos originais `.OBJ` do Crash 3 (`Pl2iG`, `CbriG`, `SwHiG`) e cada face compilada por `PsxMeshBuilder`, eliminando **100% das paredes erradas, locais invisíveis, colisões fantasmas e distorções** — agora tanto em **1P (`skegyp.psx`, `513` objs)** quanto em **2P (`skegyp_2.psx`, `399` objs)**:

1. **Portal da Parede Falsa (`oi=59` 1P / `oi=49` 2P) — Fim das "Abas Quadradas" Salientes:** substituímos os 2 muros retangulares de `500 u` por tampas laterais curvas em 3 segmentos casando exatamente com o perfil côncavo dos quarter-pipes adjacentes do Hangar (`oi=4` & `oi=5`: `(-6500,-100) → (-6750,-167) → (-6933,-350) → (-7000,-600)`), zero saliência!
2. **Janela Superior do Hangar Restaurada sem Z-Fighting (`oi=59 fi=0`):** a face superior (`Y = -3100..-600 @ Z = -7000`) voltou a ser a barreira invisível original (`FL_INVIS_QUAD, SF_BOUND`), devolvendo a transparência limpa das janelas e vigas recuadas (`oi=135, 364, 365 @ Z = -7250`).
3. **Clamp Total de Todos os 20 Objetos Vazantes do Hangar (`Z >= -7250`):** `oi=46..51, 119..120, 248..251, 319..320, 391..394, 412, 449..450` (19 no 2P) tinham vértices estendendo-se até `Z = -10.750` — incluindo a parede externa `oi=251` que rasgava a **Piscina #1** ao meio e 16 planos gatilho `sf=0x2` de portal-culling! Todos foram clampados cirurgicamente a `Z >= -7250` (`1.350 u` ao sul da Tumba Secreta).
4. **Spine Transfer com Tampas Laterais Curvas (`addCurvedEndCapX`):** substituídas as caixas retangulares salientes por tampas triangulares perfeitamente rentes à curva do Spine.
5. **Rampa Norte de Aterrissagem 100% Estanque e Contínua (`X[-2100..-900]`):** reconstruída com lábio de recepção em `Y = -720` (`40 u` abaixo da saída do Corrimão Aéreo `Y = -760` — zero parede bloqueando a descida!) e paredes laterais/traseira fechadas sem nenhum buraco lateral.
6. **Distância de Desenho `15.000 u` + Neblina & Céu Quentes de Pôr-do-Sol + Arena Compacta `12.000 × 12.000` (`SkEgyp_T.trg node[0]`):** desmontamos os despachantes de ambiente da engine (`SLUS 0x8004CEEC/CF1C/CF40/FBF8/8F414`) e injetamos em `node[0]` (preservando paridade exata `% 4` nos 758 nós): `0x0068` (`near=10, far=15000 (0x3A98), fogRange=2048`), **`0x00C8 SetFogColor = 0x006C9CC4`** (ausente no Hangar — causava fade para preto absoluto!) e **`0x00CA SetClearColor = 0x00C49C6C`** (pôr-do-sol dourado `R=196, G=156, B=108`), compactando a Tumba para `12.000 × 12.000` (`X[-7500..+4500], Z[-20600..-8600]`) — **zero horizonte preto de qualquer ângulo (`blackPx = 0,1%..1,9%`)**!
7. **Bochechas Curvas Estanques nos Roll-Ins das Piscinas #1 e #2 (`addRollInCheekFan`) + Coping Recortado:** 4 triângulos curvos selam ambos os flancos dos roll-ins sem nenhum buraco vazio, e a faixa lápis-ouro abre exatamente nas entradas.
8. **Auto-Subdivisão contra Descarte `1023 px` da GPU PS1 (`PsxMeshBuilder.addQuad`):** qualquer quad visível com aresta `> 1.020 u` subdivide-se automaticamente em fatias `<= 900 u` (garantido pelo auto-auditor embutido).
9. **Quarter-Pipe Norte da Esfinge Selado (`addCurvedEndCapX` + Deck Traseiro):** ambas as pontas (`X = -3500` e `X = +500`) totalmente fechadas em 360°.
10. **Esferas Envolventes Folgadas (`finalR = max(maxR, bboxCornerR) + 96`):** eliminando qualquer *pop-out* prematuro no *frustum culling* da GTE.
11. **Modo 2 Jogadores (`skegyp_2.psx`) Completo:** compilado com a mesma Parede Falsa (`portalObjIdx = 49`), 19 objetos 2P clampados e todos os 43 setores da Tumba Secreta!
12. **Arco Monumental Egípcio 360° 100% Passável (`buildSkateThroughArchway`):** o pilar `Pl2iG` original do Crash 3 era um decágono **aberto nos 3 lados traseiros** (sumia por trás!) e sua caixa de colisão bloqueava a passagem central. Substituímo-lo por um **Arco Monumental 360° estanque** em `(-2000, -9750)` com vão central de **`540 u` de largura × `440 u` de altura 100% livre para andar de skate por baixo** e colunas laterais de pedra sólidas!
13. **Plataforma & Rampas *Hubba* Sem Barreira Interna:** removidas as paredes verticais internas em `Z = -10000/-10600` que freavam o skatista no topo das rampas e adicionadas bochechas laterais triangulares estanques.
14. **Estátuas Crash 3 Proporcionais e Encostadas nos Muros (`maxFootprint` Cap):** a Cobra `CbriG` tinha razão `dz/dy = 3,53` (criando caixas de `1.320 u`!); agora todas as estátuas de câmera fixa do Crash 3 (`SwHiG` Esfinge, `sg1mG` Guardas, `Sa1iG` Sarcófagos, `CbriG` Cobras com `maxFootprint = 400`) apoiam suas costas nos muros externos (**0 costas invisíveis**, folga `>= 400 u` de todas as pistas e casca da Esfinge restrita a `Z[-20640..-20550]` atrás do coping do QP Norte).
15. **Descoberta Crítica na Auditoria Visual — Curvas Côncavas Reais de Quarto de Círculo (`1 - Math.sin(a)`) em Todas as Piscinas, Half-Pipes, Spine & Quarter-Pipe!**
    - Ao inspecionar o dump de normais de `zone4_west_halfpipe` (`oi=500`) e `zone7_north_sphinx_qp` (`oi=504`), flagrou-se que as 5 funções de transição usavam `y = yFloor - R * Math.cos(a)` junto com `d = R * (1 - Math.cos(a))`, gerando uma **rampa reta de 45° (`n = [±2896, -2896, 0]`)** em vez de um arco circular côncavo!
    - Corrigida a equação exata do quarto de círculo em todos os 5 construtores (**`d(a) = R * (1 - cos a)` e `y(a) = yFloor - R * (1 - sin a)`** — idêntica ao milímetro aos quarter-pipes oficiais `oi=4/5` do *Hangar* da Neversoft!) e adicionada trava permanente no auto-auditor exigindo normais `VERT` progressivas (`|ny| < 1200` no lábio vertical superior até `> 3000` na base).

### 2. As 12 Vozes Autênticas do *Crash B.* (`Slot 20`) no Menu de Seleção `PlaySel` + Streamer Anti-OOM em Blocos de `16 KB` (`Scripts/build_skater_voices.js` & `patch_random_videos_and_voices.js`)

Auditamos diretamente por escuta os `.wav` de `speech_sdio` (`22.050 Hz` nativo) e `sfx_adio` (com os pitches reais da Naughty Dog calibrados no Cap. 19.6: `arg0A` `8.958 Hz`, `WD10A` `9.991 Hz`, `De3cA` `11.014 Hz`), descartando motores/vinhetas comerciais e selecionando **12 clipes icônicos de *Crash Bandicoot 3: Warped*** normalizados a `-13 LUFS` @ `11.025 Hz` SPU-ADPCM (`VOICETBL[41..52]`, `crashMenuCount = 12 @ 0x800E33E8`, `g_CrashMenuClipIdx @ 0x800E33EC`):

- `#41` **`T30YO`** (*"Crash Bandicoot... WARPED!"*) • `#42` **`arg0A`** (*"WHOA!"* @ `8.958 Hz`) • `#43` **`WD10A`** (*"HOODABAGA!"* @ `9.991 Hz`) • `#44` **`C00WO+C01WO`** (Dr. Cortex: *"Crash, Crash, Crash! Why must you always muck in my mud!"*) • `#45` **`U30YO`** (Uka Uka: *"When will you ever learn, you miserable Bandicoots?!"*) • `#46` **`A20WO`** (Aku Aku: *"Crash, Coco, you forgot to bring the crystal out of that level!"*) • `#47` **`S007O+S017O+S027O`** (Uka Uka: *"Crash Bandicoot, for the last time! Give the crystals to me!"*) • `#48` **`G00WO`** (N. Gin: *"So... Crash Bandicoot, we meet again!"*) • `#49` **`D00WO`** (Dingodile: *"G'day mates! Dingodile's the name!"*) • `#50` **`T10WO`** (Tiny Tiger: *"Crash! Coco! Stole the pretty crystal!"*) • `#51` **`U10YO`** (Uka Uka: *"GAME OVER!"*) • `#52` **`De3cA`** (Crash: *"AAAAARGH!"* @ `11.014 Hz`).
- **`VoiceSelect_Lookup @ 0x800E35D8` & `VoiceSelect_SeedAll @ 0x800E3660` (`260 / 296 B`, `36 B` livres):** agora despacham de forma uniforme os **4 skatistas com voz no `PlaySel`** (`Slot 1` Silvio, `Slot 2` Lulão, `Slot 3` Bolsonaro e `Slot 20` Crash B.), todos com rotação sem repetição e ducking `-12 dB` na SPU Voz 23 @ `0x0400` (`11.025 Hz`), mantendo **`NewHeapStart = 0x800EC800` 100% intocado**!
- **Descoberta Bônus & Correção Definitiva de OOM no `PlaySel` (Streamer CD→SPU em Blocos de `16 KB`, Pico de RAM Reduzido `9,4×`!):**
  - Durante o teste ao vivo de regressão percorrendo Silvio → Lulão → Bolsonaro → Crash B. no `PlaySel`, o hardware real flagrou um `FatalErrorScreen @ 0x80054550` quando `CSkaterCache` acumulava vários skatistas 3D na `Heap[1]` e `SkaterVoice_Play` tentava alocar um único bloco de `90–149 KB` para as falas longas do Lulão/Silvio/Bolsonaro!
  - Refatoramos `SkaterVoice_Play` dentro de `MODCODE` (`2.004 / 2.048 B`, `44 B` livres!) para liberar `g_BurstBuf` (`jal Entry_BurstFree`) e transferir o áudio do CD-ROM para a SPU RAM (`0x58000 + offset`) em **blocos fixos de `16 KB` (`8` setores)**, cortando o pico de Main RAM de **`150 KB → 16 KB` (`-89%`!)** e eliminando permanentemente qualquer risco de OOM no `PlaySel` para **todos os 21 skatistas**!

### 3. Prova Ao Vivo Completa no DuckStation (**18/18 PASS** + **10 Capturas Reais da GPU PS1** + **Auditoria 10/10 PASS**)

| Verificação Ao Vivo (DuckStation 1× CD / 60 Hz — Vozes `PlaySel` + *Tomb Time v4*) | Resultado | Telemetria Real de Hardware & GPU (`StoreImage`) |
| :--- | :---: | :--- |
| **`V1..V4` Regressão `VOICETBL` (`53` Clipes) + Silvio, Lulão & Bolsonaro (Streamer `16 KB` Zero-OOM)** | **4/4 PASS** | `L=14, B=14, S=13, C=12, duck=1` • Silvio (`#28`, `98,7 KB`), Lulão (`#0` + `#1` `90 KB` com **0 OOM!**) e Bolsonaro (`#14`) disparando `SpuSetKey(ON, V23)` @ `0x0400` (`11.025 Hz`) |
| **`V5..V6` *Crash B.* (`Slot 20`) 3 Seleções Consecutivas no `PlaySel`** | **2/2 PASS** | Rotação suave **`0 → 1 → 2 → 3`** (`entries = [#41, #42, #43]`, `pitch = 0x0400`, `01_playsel_crash_voice.png`) |
| **`T1..T3` Entrada *Tomb Time v4* + DrawDist `15.000` + Fog/Clear Quentes na RAM** | **3/3 PASS** | `lv = 20`, **`Heap = 52,3 KB`**, `drawDist = 15000`, `far = 17048`, `fog = 0x006C9CC4`, `clr = 0x00C49C6C` |
| **`T4` Parede Falsa Limpa (`0` Abas Salientes) + Travessia do Corredor** | **PASS** | `pos = (-2001, -130, -9342)`, janela superior do Hangar intacta (`02_false_wall_clean.png`, `blackPx = 0,1%`) |
| **`T5..T6` Arco Monumental 360° Passável no Centro & Pilar de Pedra Sólido** | **2/2 PASS** | Centro 100% livre (`Z = -10650`, `03_archway_view.png`, `blackPx = 0,7%`) • Pilar Oeste sólido bloqueia em `Z = -9548` |
| **`T7` Plataforma *Hubba* Sem Parede Interna no Topo das Rampas** | **PASS** | Subida suave → deck (`minY = -269`) → descida limpa até `Z = -11372` (`04_hubba_view.png`, `blackPx = 1,2%`) |
| **`T8..T9` Piscinas Vazias #1 & #2 com Curva Côncava Real + Roll-Ins Selados** | **2/2 PASS** | Piscina #1 (`Y = +190`, `blackPx = 0,8%`, `05_pool1_rollin.png`, `0` parede Hangar vazante!) • Piscina #2 (`Y = +170`, `blackPx = 1,1%`, `06_pool2_rollin.png`) |
| **`T10..T11` Corrimão Aéreo + Gema Verde Secreta (`#02 GSh2A`) + Rampa Norte Estanque** | **2/2 PASS** | Gema coletada (`flags 0x0 → 0x100`, `slot = 2`, `plays = 1`, `07_pyramid_rail_gem.png`) • Descida suave na Rampa Norte até `Z = -19379` (`08_north_landing_sphinx.png`) |
| **`T12` Spine Transfer & Twin Grand Half-Pipes com Curvas Côncavas Reais** | **PASS** | Curva circular `VERT` perfeita visível em `09_spine_curved.png` (`blackPx = 1,3%`) e `10_halfpipes_clean.png` (`blackPx = 1,9%`, `0` buracos, `0` horizonte preto!) |

---

## Capítulo 25 — Extração Integral de *Flaming Passion* (`S0000022`) & Segunda Fase Especial (*Flaming Passion — Arabia - Crash 3*, `ID 21`) na *School II* + Portais nos Jardins da Secret Tape + Alternância entre 2 Fases Especiais

Com *Tomb Time v4* (`ID 20`) blindada e validada 18/18 no Capítulo 24, partimos para um desafio ainda mais ambicioso: **analisar e extrair 100% da fase *Flaming Passion* (Nível 24 / Warp Room 5, arquivo `S0000022`) do *Crash Bandicoot 3: Warped*** e criar a **Segunda Fase Especial do mod (`ID 21: Flaming Passion — Arabia - Crash 3`)**, preservando integralmente a **estrutura óssea da *School II* (`1.164` setores)** e abrindo caminhos nos **jardins ao lado da *Secret Tape*** para um **Reino Árabe gigante (`12.000 × 16.000`)** repleto de half-pipes, grinds, piscina vazia, tapetes voadores, rampas e minaretes de cúpula cebola!

### 1. Extração Forense Integral de *Flaming Passion* (`S0000022` — `Scripts/extract_flaming_passion.js`)

Catalogamos e extraímos todas as **`422` entradas NSF** do nível *Flaming Passion* (`S0000022`) para `build/flaming_passion/crash3_extracted/`:
- **Geometria de Mundo (`14` chunks `WGEO`, `148.350` vértices / `49.450` triângulos)** + **`55` zonas `ZDAT`** + **`74` listas `SLST`** + **`113` quadros de animação `SVTX`** + **`16` scripts `GOOL`** (`ArGOC`, `AraOC`, `VAsOC`, `PlatC`, `WilmC`, etc.) + **`3` faixas `MIDI`** (`Sn0mM..Sn2mM`) e **`4` bancos `INST`** (`I00mN..I03mN`).
- **Texturas Árabes (`4` páginas `TPAG` principais: `Ar1mT..Ar4mT` — `328` folhas paletizadas decodificadas + `7` `TPAG` totais)** capturando o contraste icônico de *Flaming Passion*: céu índigo crepuscular, pedra safira noturna iluminada por chamas alaranjadas, tapetes persas carmesim-ouro, tapetes mágicos voadores, mosaico turquesa-esmeralda e cúpulas douradas de Bagdá.
- **`26` Modelos 3D Árabes `TGEO` + `50` SFX `ADIO` (`22` arquivos `.VAG`/`.WAV` árabes exclusivos):** incluindo os Tapetes Mágicos Voadores (`Pl8mG`), Toldos de Telhado Azul-Ouro (`TN1mG`), Pórtico Árabe Recortado (`FW1mG`), Caldeirões em Chamas (`FFimG`), Guardas com Cimitarra (`GuamG`/`Sw1mG`/`SS1mG`), Mercadores de Vasos (`VA1mG`/`VA2mG`/`VA5mG`), Sacadas Douradas (`BalmG`), Gênio das Chamas (`FL1mG`), Cúpula de Céu (`Sk1qG`) e relíquias/gemas (`Rel1G`, `Ge10G`, `Cry1G`).

### 2. Compilador Nativo da Segunda Fase Especial (*School II* 100% Lossless + Portais nos Jardins da Secret Tape + Reino Árabe `12.000 × 16.000` — `Scripts/mod_flaming_passion_level.js`)

1. **Preservação Integral da Estrutura Óssea da *School II* + Desduplicação 100% *Lossless* (`-44,1 KB` de Main RAM!):**
   - A *School II* (`sksl2.psx`, `415,5 KB`, `1.164` setores) é historicamente a fase mais apertada em Main RAM de todo o THPS2 comercial. Para acomodar uma expansão colossal de `12.000 × 16.000` **sem sacrificar a *School II*, sem estourar o `PrimBuf` e mantendo o `CRASH_SFXBANK` ativo**, descobrimos que o exportador original da Neversoft gravou `6.004` normais redundantes (`1` por face) e `100+` malhas duplicadas byte-a-byte em `sksl2.psx`!
   - Implementamos um otimizador **100% matematicamente *lossless*** (desduplicação exata de normais/vértices + instanciação nativa PS1 de malhas idênticas não referenciadas no `.TRG`) que recuperou **`~44 KB` de Main RAM** — resultando em **`skflm.psx` com apenas `415,9 KB`** (`1.221` objetos = `1.164` *School II* intactos + `57` setores de *Flaming Passion*!) — **praticamente o mesmo tamanho em RAM da *School II* original sozinha (`415,5 KB`)!**
2. **Dois Portais Árabes Monumentais Abertos Diretamente nos Jardins ao Lado da *Secret Tape*:**
   - **Portal #1 — Jardim Gramado de Carlsbad (`oi=978 @ X=16401, Z=32700..34000, Y=851`):** exatamente onde o jogador cai após pegar a *Secret Tape* (`13681, -1054, 23326`) e explorar o jardim verde de Carlsbad! Esculpimos um arco árabe safira-ouro de `1.300 × 600 u` (com a pequena lixeira `oi=28/191` reposicionada ao sul para abordagem 100% livre) levando por um **Corredor Iluminado de Tapete Persa Real (`X=16401 → 19000`)** até o grande pátio de *Flaming Passion*.
   - **Portal #2 — Jardim Gramado do Pátio *Opun Roll Call* (`oi=476 @ X=16401, Z=18980..20080, Y=421`):** segundo acesso elevado ao lado do jardim norte, descendo por uma **Ponte Aérea de Tapete Mágico Voador (`Y=421 → 851`)** direto para o terraço norte do palácio!
3. **Reino Árabe Gigante & Fiel a *Flaming Passion* (`12.000 × 16.000` em `X[19000..31000], Z[19000..35000]`, piso `Y=851`):**
   - **14 Texturas Dedicadas com Paleta 100% Exclusiva (`0` Faces Colaterais na *School II*!) + 6 Painéis de Céu Crepuscular (`skflm_l.psx`, `225` slots):** lajotas 2×2 de arenito e safira real (`TI_FLOOR_SAPPH`), paredes de chamas alaranjadas (`TI_FLAME_STONE`) coroadas por alvenaria safira-ouro (`TI_WALL_LATTICE`), tapete persa carmesim-ouro com medalhão (`TI_CARPET_RED`), tapete mágico (`Pl8mG`), mosaico turquesa-esmeralda (`Ar4mT_sub3`), toldo azul-ouro (`TN1mG`), rampas âmbar de fogo (`Ar3mT_sub2`), horizonte panorâmico de Bagdá com cúpulas cebola, minaretes e lua crescente (`TI_ARAB_SKY`, `FL_TEX_QUAD` deslocado `350 u` atrás das muralhas — **0 conflito de OT e 0 corrupção UV `128×128` em `M3dAsm`!**) e atlas 2×2 8bpp para os props 3D reais.
   - **Todas as 6 Estruturas Curvas com Equação Côncava Real de Quarto de Círculo (`d = R*(1 - cos a), y = yFloor - R*(1 - sin a)`):**
     - **Zona 1:** **Arco Monumental Árabe 360° Passável** (`X=20100, Z=33350`, vão central livre `640 × 480 u` + pilares sólidos) + **Spine Transfer Curvo do Sultão** + **Hubbas & Funbox do Bazar** sem barreira interna.
     - **Zona 2:** **Piscina Vazia Mosaico Oásis do Sultão** (`3.000 × 4.000`, `depth = 320 u`, mosaico turquesa-ouro + **Roll-In Leste amplo de `1.400 u`** selado com bochechas curvas e coping recortado).
     - **Zona 3:** **Twin Grand Arabian Half-Pipes** (`NW Sapphire-Flame` & `SE Golden-Carpet`, `4.000 u`, `curveR = 460 u`, 100% instanciados).
     - **Zona 4:** **Cidadela Árabe de Telhados** (rampa de acesso + flancos de toldo `TN1mG` + Kicker de Tapete Mágico) → **Linha Aérea de Grind de Tapete Mágico (`4.200 u` a `660 u` de altura)** ladeada por **3 Tapetes Voadores `Pl8mG`**, **2 Minaretes de Apoio** e **Diamante `$250`** → **Rampa Sul Estanque de Aterrissagem**.
     - **Zona 5:** **Quarter-Pipe Gigante do Palácio Leste (`6.400 u`, `curveR = 440 u`)** coroado por **3 Torres Minarete de Cúpula Cebola Dourada** + **13 Props 3D Reais do Crash 3** encostados nos muros (`Pl8mG`, `TN1mG`, `FFimG`, `GuamG`, `VA1mG`, `BalmG`, com cascas sólidas invisíveis e `0` sobreposição).
   - **`SkFlm_T.trg` (`28,0 KB`, `969` nós):** preserva todos os `920` nós da *School II* (com `"SkSl2" → "SkFlm"`, `drawDist = 8.800` / `far = 10.848` eliminando overflow de `PrimBuf`, `SetFogColor = 0x004C1622` & `SetClearColor = 0x0022164C` índigo-noturno exato e `10` hits `EndGap` remapeados para `4400..4403`), somando **8 coletáveis árabes (`sub=25/26/24`, ligados ao spawner Frame 1 `node[217]`)** e **41 novos nós `Type 10` de grind** antes do terminador `Type 255` (`node[968]`).

### 3. Expansão do Motor Residente MIPS para 22 Fases & Alternância `Tomb Time ↔ Flaming Passion` no `LevelSel` (`Scripts/thps1_engine_mod.js`, `mod_crash_engine.js`, `build_skater_voices.js`, `patch_random_videos_and_voices.js`)

- **Arena Residente Expandida para `21` Setores (`0x800E2800..0x800ECFFF`, `NewHeapStart = 0x800ED000`):** `THPS1_ENGINE` expandido para **`11` setores (`22.528 B`, `0x800E6000..0x800EB7FF`)** com `g_ExtLevelTable[22]`, `SpecialCareer[2][21]` (`ID 20` & `ID 21` salvos independentemente por skatista!), `LevelBmpSecTable[22]`, `g_LevelSelState +28 SavedSpecLv`, `g_Thps1GapList[32]` (`4400..4403` ao vivo!), `THPS1_CODE` (`4.092/4.096 B`) e `LULAO_CASHART` realocado para `0x800EB800..0x800ECFFF`; `g_Thps1Hed` expandido para `54` entradas (`48/54` usadas) com `CodeBase @ 0x800B89D0`; `t1rend10.bmp` (`5s`) & `t1levl10.bmp` (`6s`) gravados *in-place* nas folgas dos slots `.PRE` mortos de `CD.WAD` (`286/289s`, `0` shift!) e `5/5` ativos da fase em ordem linear no `THPS1.WAD` (`1.318` setores / `2,57 MB`, `20` arquivos).
- **Navegação Fluida nas 2 Fases Especiais (`↓ FASES ESPECIAIS` → `←/→` alterna `Tomb Time 20 ↔ Flaming Passion 21`):** `Entry_LevelSelMoveCursor` usa `xori v0, v0, 1` no Modo Especial para alternar instantaneamente entre *Tomb Time* (`ID 20`) e *Flaming Passion* (`ID 21`, mira do globo 3D em `globeLon = 510, globeLat = -10` cravada na Arábia!), enquanto `SavedSpecLv` memoriza a última fase especial escolhida ao voltar de `↑ FASES NORMAIS`! E `CrashGoalPickup` (`sub=33`) generalizado de `== 20` → `>= 20` (`0` bytes extras!) toca Aku Aku em ambas as Fases Especiais.

### 4. Prova Ao Vivo Completa no DuckStation (**17/17 PASS** + **13 Capturas Reais da GPU PS1** + **Auditoria 10/10 PASS**)

| Verificação Ao Vivo (DuckStation 1× CD / 60 Hz — Crash B. `Slot 20`) | Resultado | Telemetria Real de Hardware & GPU (`StoreImage`) |
| :--- | :---: | :--- |
| **`F1..F5` `LevelSel` 2 Fases Especiais (`↓` → `20 ↔ 21` → `↑ 0` → `↓ 21`)** | **5/5 PASS** | `loadedMask = 0x300001`, globo cravado na Arábia (`01_levelsel_flaming_passion.png`), memória `SavedSpecLv = 21` 100% exata |
| **`F6..F7` `GoalList` (`02_goallist_flaming_passion.png`) → Gameplay + `CRASH_SFXBANK`** | **2/2 PASS** | `curLv = 21`, **`HeapMax = 18,0 KB (tot = 26,4 KB)`**, `drawDist = 8800`, `far = 10848`, `fog = 0x4c1622`, `clr = 0x22164c`, **`sfxAct = 1, clips = 8`** (`03_school2_start_twilight.png`, `blackPx = 0,6%`, **0 polígonos perdidos!**) |
| **`F8` *Secret Tape* na *School II* + Fanfarra Real Crash 3** | **PASS** | **`SpecialCareer[1][20]` `0x0 → 0x100`** + SFX real **`#02 GSh2A` (`slot = 2, plays = 1`)** |
| **`F9..F10` Portais #1 (Jardim Carlsbad) & #2 (Pátio *Opun Roll Call*)** | **2/2 PASS** | Portal #1 → `pos = (19759, 821, 33238)` (`05_portal1_carlsbad_garden.png`) • Portal #2 Ponte de Tapete Mágico → `pos = (19877, 821, 19463)` (`06_portal2_quad_carpet_bridge.png`, `blackPx = 1,2%`) |
| **`F11A..F11B` Arco Árabe 360° Passável no Centro & Pilar Sólido** | **2/2 PASS** | Centro livre (`pos = (20957, 821, 33334)`, `07_grand_archway.png`, `blackPx = 1,3%`) • Pilar sólido bloqueia em `X = 19939` |
| **`F12` *Bazaar Hubba* & *Spine Transfer* Sem Barreira no Topo** | **PASS** | Subida suave → deck (`minY = 636`) → descida limpa até `Z = 32977` (`08_spine_and_hubbas.png`, `blackPx = 1,9%`) |
| **`F13` Piscina Vazia Oásis do Sultão (`Roll-In` 1.400 u + Fundo Mosaico)** | **PASS** | Entrada suave pelo Roll-In até o fundo sólido turquesa-ouro (`pos = (21154, 1141, 26386)`, `09_sultan_oasis_pool.png`, `blackPx = 0,9%`) |
| **`F14` Twin Grand Arabian Half-Pipes (Curvas Côncavas Reais)** | **PASS** | `nwBlack = 2,2%` (`10_nw_sapphire_halfpipe.png`), `seBlack = 1,5%` (`11_se_golden_halfpipe.png`) |
| **`F15` Cidadela + Linha Aérea Tapete Mágico + Diamante `$250` + Rampa Sul** | **PASS** | **`#02 GSh2A` (`diaSlot = 2, plays = 1`)** + aterrissagem estanque `pos = (26300, 778, 29030)` (`12_citadel_magic_carpets.png`, `blackPx = 1,1%`) |
| **`F16` Quarter-Pipe Leste `6.400 u` + 3 Minaretes Cúpula Cebola + Horizonte Bagdá** | **PASS** | Skyline índigo-pôr-do-sol nítido sem serrilhado (`13_east_palace_qp_minarets.png`, `luma = 94,5`, `blackPx = 1,8%`) |

### 5. *Flaming Passion v2* — Correção Cirúrgica dos 4 Bugs Ao Vivo (`PrimBuf` `99,6% → 75,5%`, Céu Noturno Estrelado Puro, Relíquia 3D `Rel1G` + Coletáveis & Menu de Pause 100% Visível!)

Em testes extensivos de gameplay ao vivo da v1, identificamos 4 defeitos simultâneos relatados pelo usuário e comprovados fotograficamente na GPU real do DuckStation:
1. **Estouro de `PrimBuf` (`51.056 / 51.280 B = 99,6%` — restavam apenas `224 bytes` livres!):** era a causa-raiz única do desaparecimento intermitente do **Crash B.** e do **céu/fundo**, do desaparecimento/rasgo dos **coletáveis** ao coletar e do **Menu de Pause 100% invisível ao apertar `START`** (o jogo pausava, o HUD sumia, mas nenhum polígono de UI cabia nos `224 B` restantes!).
2. **Céu Meio Azul-Diurno + Muro de Silhueta Árabe:** das `64` faces da cúpula de céu `o[2]` em `sksl2_o.psx`, **`52` eram polígonos Gouraud sem textura** pintados em azul-diurno brilhante por `25` entradas exclusivas da tabela `RGBs` (`overlap = 0` com outras malhas), contrastando com os 6 painéis `L[128..133]` e os 8 muros `fp_sky_*`.
3. **Crachá Plano & Altura da Wumpa do Hubba:** `o[4]` (`0x12F6063F`, *"5 Reliquias da Arabia"*) ainda usava o crachá plano da *School II* e a Wumpa `node[922]` estava encravada dentro do deck do *Bazaar Hubba*.

**Engenharia Cirúrgica Aplicada (`Scripts/mod_flaming_passion_level.js`, `mod_crash_collectibles.js`, `thps1_engine_mod.js`, `patch_random_videos_and_voices.js`, `audit_game.js`):**
- **Otimizador *Lossless* em 3 Estágios de `skflm.psx` (`415,9 KB → 384,0 KB`, `-31,9 KB` de Main RAM!) + Descoberta Forense de 2 Invariantes Internas da Engine Neversoft:**
  - *Invariante #1 (`0x80095E10`, `AdEL`):* `20` malhas da *School II* contêm vértices especiais com `pad = 0x10` cujos campos `(x, y)` não são coordenadas 3D, mas offsets em bytes (`vIdx * 8`) dentro de `g_pVertBuf @ 0x800C722C` — todas detectadas via `hasSpecialVerts()` e preservadas intocadas.
  - *Invariante #2 (`0x800923B8`, `DBE` + `TAG 0x06`):* o chunk `TAG 0x06` armazena `3` registros de animação UV por quadro (`oi = 180, 281, 304`, `8` faces cada) referenciados pelo offset físico `12 + oi * 36` — agora todos os `3` objetos são pinados, remapeados após a compactação e auditados permanentemente pelo `audit_game.js` (`okTag06`)!
  - Com os `-31,9 KB` economizados em `skflm.psx` (`901` objs, `obj36+32 = newMetaOff + 8` em 100% dos objetos) + `drawDist = 6.000 / fogRange = 2.000` (padrão oficial *School II*), elevamos `primBufDelta` de `-46000 → -29000` (**`68,3 KB/quadro`, `+33%` mais `PrimBuf`!**) mantendo **`CRASH_SFXBANK` 100% ativo (`g_CrashSfxActive = 1`)** com **`18,4 KB` contíguos (`21,8 KB` totais) livres em `Heap[1]`**!
- **Céu Noturno Estrelado Puro 360° (ZERO Silhueta Árabe):** removidos todos os `8` muros `fp_sky_*`, restaurado `L[52]` ao original da *School II*, recoloridas todas as `25` entradas exclusivas de `o[2]` em `skflm_o.psx` para azul-marinho meia-noite `(6,10,26) → (14,22,52)` (com slot livre `91 = (128,128,128)` nas 12 faces estreladas), gerados os `6` painéis estrelados puros `L[128..133]` (`makePureNightSky`) e alinhados `SetFogColor = 0x0034160E` / `SetClearColor = 0x000E1634`.
- **Relíquia Dourada 3D Real (`Rel1G` + Safira em `skflm_o.psx o[4]`) & `10` Coletáveis Árabes (`SkFlm_T.trg` `971` nós):** exportado `upgradeRelicInObjPsx()` injetando o modelo real `Rel1G` com textura `64×32` 4bpp em `o[4]`, corrigida a altura do `node[922]` (`Y_FLOOR - 315`, `95 u` acima do deck) e adicionados +2 pickups de alta visibilidade (Corredor Portal #1 + Cristal Praça Central = `10` coletáveis árabes / `25` bits `<< 64`).
- **Prova Ao Vivo no DuckStation (`11/11 PASS` + `13` Capturas Atômicas Single-Frame da GPU + `Boot Video → START → MainMenu PASS`):**
  - `School II Start PrimBuf = 51.568 / 68.280 B (75,5%)`, **`Paused @ Start = 54.012 / 68.280 B (79,1%, +14,3 KB livres!)`**, **`Paused @ Flaming Passion = 43.804 / 68.280 B (64,2%, +24,5 KB livres!)`**, `Heap[1] = 18,4 KB` contíguos, `g_CrashSfxActive = 1`, Crash B. 100% sólido, céu estrelado puro sem silhueta árabe, `1 OF 5 RELIQUIAS` / `C-R-A-S-H` / `MANGA WUMPA +50!` / `CRISTAL +100!` nítidos antes e depois da coleta, Menu de Pause 100% visível e botão `START` no vídeo real de abertura entrando limpo no `MainMenu (0x800829A4)`!

---

## Capítulo 26 — *Turbo Menu Engine v2*: Vozes 100% Assíncronas a 60 Hz, Fix $O(N^3)$ de VRAM, Preload em Background & Zero-Copy `levelsel.pre`

Com as duas fases especiais do Crash 3 rodando a 60 FPS e a tela preta momentânea eliminada, uma gravação de tela enviada pelo usuário revelou três gargalos sutis, porém muito perceptíveis ao jogar no ritmo real:
1. Após apertar **`X` em `"CONTINUE AQ ZE!"` (`CarSel`)**, ainda demorava **`4,07 s`** até a Seleção de Skatistas (`PlaySel`) aparecer — e alguns personagens (especialmente *Silvio*, *Lulão*, *Bolsonaro* e *Crash B.*) davam uma **travada seca** de **`1,2 s` a `3,0 s`** antes de aparecer na tela!
2. Ao apertar **`X` em `"CONTINUE"` no `PlaySel`**, a transição até a Seleção de Fases (`LevelSel`) ainda levava **`3,41 s`**.

Em vez de adivinhar, instrumentamos o jogo ao vivo via GDB em velocidade **1× CD-ROM real (`60 Hz`)** e medimos cada milissegundo de CPU, CD-ROM e VRAM — revelando **5 culpados cirúrgicos** (incluindo um bug original de 2000 da própria Neversoft!):

### 1. O Raio-X Forense: 5 Gargalos Ocultos Descobertos Frame a Frame

1. **Bug $O(N^3)$ da Neversoft em `VRAM_RebuildFreeList` (`playsel.bin +0x09E8` & `+0x45A8`):**
   - Toda vez que o jogador trocava de skatista no `PlaySel`, a engine descarregava a textura do rosto/modelo anterior e chamava `VRAM_RebuildFreeList`, que percorria a quadtree de VRAM em $O(N^3)$ — **congelando a CPU MIPS por `29 frames (0,48 s)` em CADA scroll**!
   - Pior: na saída do `PlaySel` (`+0x4124`), o jogo liberava ~450 glifos/sprites um a um executando o mesmo loop $O(N^3)$ (**`43 frames = 0,72 s` de puro desperdício de CPU**) logo antes de chamar **`VRAM_FullReset`**, que apaga e zera a lista inteira!
2. **Vozes Síncronas Bloqueantes no `PlaySel` (`1,2 s` a `3,0 s` de Freeze Total!):**
   - Nosso antigo `SkaterVoice_Play` lia os clipes SPU-ADPCM de `VOICES.DAT` de forma **síncrona** dentro do hook de scroll (`playsel +0x3388`): enquanto o leitor de CD viajava até `VOICES.DAT` e bombeava os blocos para a SPU, o loop principal do `PlaySel` ficava **100% congelado** — impedindo o modelo 3D de terminar de carregar e travando o carrossel justamente nos 4 personagens com voz!
3. **Janela Excessiva do `CSkaterCache` (`7` Skatistas) + Margem `64 KB` do `TURBO_BURST`:**
   - O `CSkaterCache` original tentava pré-carregar **7 skatistas** (até 3 posições de distância fora da tela), monopolizando o leitor de CD por `3,5 s` com modelos invisíveis. Além disso, a margem fixa de `64 KB` do `TURBO_BURST` impedia o burst de 1 `CdRead` no `PlaySel` quando a `Heap[1]` apertava!
4. **Tempo Ocioso Desperdiçado em `CarSel` e no Submenu do `PlaySel`:**
   - Enquanto o jogador olhava `"CONTINUE AQ ZE!"` (`CarSel`) ou escolhia `"CONTINUE"` no submenu do `PlaySel`, o leitor de CD ficava 100% parado — e só começava a ler `player.pre + playsel + player2.pre` (`274 KB`) ou `levelsel.pre` (`276 KB`) *depois* do aperto de botão!
5. **Duplicação de `27 KB` de UI + Fragmentação de `Heap[1]` após `42+` Scrolls:**
   - `s2font3.fnt + s2win4.bmp + s2medal1..3.bmp` (`27.000 B`) já estavam em RAM dentro de `player.pre`, mas `LevelSel` voltava ao CD para relê-los! E quando tentamos montar `levelsel.pre` pré-carregado mantendo `g_BurstBuf` (`276 KB`) alocado enquanto `PreMgr_Load` pedia outros `281 KB`, descobrimos em teste de estresse de 42 scrolls um OOM real (`0x80054578`) por fragmentação da `Heap[1]`.

### 2. A Arquitetura *Turbo Menu Engine v2* (`22` Setores Residentes, `NewHeapStart = 0x800ED800`)

Expandimos a arena residente em apenas **+1 setor (`2 KB`, `0,1%` da RAM do PS1)** para `22` setores (`0x800E2800..0x800ED7FF`), criando um bloco contíguo e limpo de **`3.552 B` (`0x800ECA20..0x800ED7FF`)** para **`FAST_MENU` (`2.576 B`) + `ASYNC_VOICE` (`896 / 900 B`)** sem tocar em `g_LightTable` nem reduzir `g_Thps1Hed[54]`:

1. **`FastVramCoalesce (0x800ECA20)` + `VramCoalesceGuard / PlaySelExitStart / VramFullResetWrap (0x800ECA28..0x800ECA38)`:** substitui a reconstrução $O(N^3)$ de `29f` por coalescência direta em **`< 0,5 ms`** e ignora os `450×` coalesces descartáveis imediatamente antes de `VRAM_FullReset` (`-0,72 s` grátis na saída do `PlaySel`!).
2. **Motor de Voz 100% Assíncrono a 60 Hz (`ASYNC_VOICE @ 0x800ED430..0x800ED7B0`):** `Hook_PlaySel_Scroll (0x800E2808)` retorna em **`0,0001 s`** armando apenas um debounce de `20f`; `Entry_BurstXaResume (0x800E3540)` chama `AsyncVoiceTick` a cada frame (`60 Hz`), transmitindo `32 KB` (ou `16 KB` sob pressão de RAM) via DMA não-bloqueante direto para a SPU Voz 23 e cedendo imediatamente o CD a qualquer leitura de `FileIO`/`MenuPreload` (`Entry_MenuPreloadAbortCd @ 0x800ECA68`) — **`maxFrameGap = 2f`**, **zero travamento em todos os 4 skatistas com voz!**
3. **Preload Silencioso em `CarSel` (`HookRunCarSel @ 0x800ECA40`) + `CSkaterCache` Calibrado (`7 → 3`) + `TURBO_BURST` `24 KB` em `PlaySel`:** pré-carrega `2400..2536` (`137s = 274 KB`: `player.pre + playsel.bin/.rel + player2.pre`) em DMA enquanto o jogador está no `CarSel`; ao apertar `X`, `Hook_RunPlaySel (0x800E2818)` monta `player.pre` direto da RAM (`0 CdReads`!) e o `PlaySel` mantém quentes apenas `cur`, `cur+1` e `cur-1` (`playsel +0x4C1C/+0x4C28/+0x4C30/+0x4D9C`) com todos os 21 skatistas batendo rajada única!
4. **Preload no Submenu do `PlaySel` + Handoff Zero-Copy `PreMgr_MountBuf` + `ls_x.pre` em RAM (`0x800ECA48..0x800ECA90`):**
   - Ao entrar no submenu (`PlaySelSubmenuEnter @ playsel +0x100C`), aborta voz pendente, libera `psxBuf[i]` dos vizinhos fora da tela (nunca `faceBuf[i]`!), pausa `CSkaterCache::QueueNext` (restaurado via `g_SavedLoadedMask` no `△`!) e pré-carrega `levelsel.pre` (`138s = 276 KB`, setores `1568..1705`) em DMA com margem segura de `4 KB` no maior bloco livre;
   - `BuildLsExtraPre (0x800ECA90 @ playsel +0x095C)` monta em RAM um mini-`.PRE` `"ls_x.pre"` (`27.000 B`) copiando `s2font3.fnt + s2win4.bmp + s2medal1..3.bmp` direto de `player.pre` (**`0` leituras de CD**!);
   - **`HookLevelSelPre (0x800ECA48 @ SLUS 0x80082C10)`** entrega `g_BurstBuf` diretamente em `g_PreMgr->ptrs[0]` via `PreMgr_MountBuf` (**ZERO cópia, ZERO segunda alocação de `281 KB`, 100% imune a OOM mesmo após 42+ trocas!**) e monta `"ls_x.pre"` no slot 1 — descarregado em `LevelSelInitDone (0x800ECA58 @ levelsel +0x0154)` antes do Frame 1 e do vídeo preview FMV!

### 3. Benchmark Real 1× CD & Prova Ao Vivo no DuckStation (`12/12 PASS` + Auditoria `10/10 PASS`)

| Cenário Medido Ao Vivo (1× CD-ROM Real, `60 Hz`) | Antes | Depois (*Turbo Menu v2*) | Ganho Real |
| :--- | :---: | :---: | :---: |
| **`CarSel ("CONTINUE AQ ZE!") [X] → PlaySel Overlay`** | `1,22 s` | **`0,10 s` (`6f`, `0 CdReads`)** | **`12,2×` mais rápido** |
| **`CarSel [X] → PlaySel Frame 1 Visível`** | `4,07 s` | **`2,05 s` (`123f`)** *(Crash B.: `5,94 s → 2,42 s`)* | **`-2,02 s` (`2,0×` mais rápido)** |
| **Scroll `PlaySel` — `Crash B.` (`Slot 20`, c/ voz)** | `2,65 s` | **`1,27 s`** (`maxFrameGap = 2f`) | **`2,1×` mais rápido • 0 freeze** |
| **Scroll `PlaySel` — `Silvio Santos` (`Slot 1`, c/ voz)** | `4,52 s` | **`1,27 s`** (`maxFrameGap = 2f`) | **`3,6×` mais rápido • 0 freeze** |
| **Scroll `PlaySel` — `Lulao` (`Slot 2`, c/ voz)** | `4,03 s` | **`2,07 s`** (`maxFrameGap = 2f`) | **`2,0×` mais rápido • 0 freeze** |
| **Scroll `PlaySel` — `Bolsonaro` (`Slot 3`, c/ voz)** | `3,50 s` | **`2,05 s`** (`maxFrameGap = 2f`) | **`1,7×` mais rápido • 0 freeze** |
| **`PlaySel "CONTINUE" [X] → LevelSel Overlay (3A)`** | `1,83 s` | **`0,18 s` (`11f`, Zero-Copy!)** | **`10,2×` mais rápido** |
| **`PlaySel "CONTINUE" [X] → LevelSel Frame 1 Visível`** | `3,41 s` | **`1,48 s` (`89f`)** | **`-1,93 s` (`2,3×` mais rápido)** |
| **Estresse de 42 Trocas de Skatistas + Submenu `△` + `Flaming Passion` (`ID 21`)** | OOM `0x80054578` | **`12/12 PASS`** (`Heap1@LevelSel = 40,1 KB`, `Heap1@FlamingPassion = 18,0 KB`, `g_CrashSfxActive = 1`) | **0 OOM • 0 leaks • 0 corrupção VRAM** |

---

## Capítulo 27 — *Crash B. v3*: Modelagem 100% Fiel à Animação `crash_personagem.webm` (`Cr10V[0]` 1:1:1 + `POLY_G3`/`POLY_GT3` `RGBs` Nativo + `Cr10T` Lossless + Cinemática Direta GTE `CRASH_FK`)

Apesar de o *Crash B.* (`Slot 20`) já ser totalmente jogável com vozes, coletáveis e fases especiais próprias, o usuário pediu uma reconstrução cirúrgica definitiva baseada na animação de referência **`crash_personagem.webm`** (renderização direta em tempo real da malha oficial `Cr10G` + `Cr10V[0]` do *Crash Bandicoot 3: Warped*).

Ao comparar nossa versão anterior (`v2`) quadro a quadro contra `crash_personagem.webm` e dissecar o renderizador MIPS `M3dAsm` (`0x800956B8..0x80097F00`) do THPS2, identificamos **4 causas-raiz fundamentais** que impediam fidelidade de 100%:

1. **Shading por Véritce vs. Gouraud `RGBs` Nativo (`POLY_G3` / `POLY_GT3`):**
   - No *Crash 3*, **521 dos 574 triângulos** do Crash são **Gouraud puro sem textura** (cada vértice possui sua própria cor RGB exata da Naughty Dog — gerando o degradê laranja-avermelhado do pelo, o brilho manchado nas costas, a barriga creme com umbigo losangular, os punhos azuis e os tênis), e apenas **53 triângulos** (olhos, sobrancelhas e boca) usam textura modulada (`tex * vertexRGB / 128`).
   - Nossa `v2` usava `fl0 = 0x0008` (iluminação direcional de skatista) + um atlas sintético de `128×64`, perdendo o shading artístico original por vértice!
   - Dissecando `PSX_LoadTags (0x80067188)`, `PSX_PostLoadFixup (0x8008F6C4..0x8008F6EC)` e `M3dAsm (0x800962CC..0x8009638C)`, descobrimos que a engine do THPS2 **já suporta nativamente `POLY_G3` (`fl = 0x0810`, 16 B) e `POLY_GT3` (`fl = 0x0813`, 28 B) em modelos de skatista via chunk `RGBs` (`0x73424752`)**, inclusive executando a modulação `tex * RGBs / 128` direto no hardware da GPU PS1 — e que o bit real de dupla face no `M3dAsm` é **`0x0200`** (`0x80096124`)!
2. **Textura `Cr10T` Original em Resolução Nativa *Lossless* (Recorte `0x0000` nas Sobrancelhas & Pupilas `0x8000`):**
   - Extraímos diretamente de `Cr10T_raw_64kb.tpag` todos os 7 retalhos originais de olhos, sobrancelhas e boca da Naughty Dog em uma única folha `128×64` 8bpp: eles contêm **apenas `62` cores BGR555 únicas no total** — cabendo **100% sem perdas (zero dithering!)** na paleta 8bpp (`63/256` em Style A, `38/256` em Style B)!
   - Preservamos integralmente os **79 pixels transparentes `0x0000`** no CLUT índice `0` das sobrancelhas (recorte orgânico curvo na testa) e mantivemos `0x8000` (`STP=1, RGB=0`) nas pupilas como preto absoluto opaco em `POLY_GT3` (`0x34`).
3. **Geometria `Cr10V[0]` 100% Intocada + Escala Uniforme `1:1:1` (`S = 4,00`):**
   - Removemos todas as alterações sintéticas de boca/olhos/antebraços e restauramos 100% dos vértices originais de `Cr10V[0]` (`master.vertices[i].raw_pos`), aplicando a escala **uniforme `1:1:1` (`S = 4,00`)** (`H = 2.955 u`, `W = 1.808 u`, `Y = [-2537..+418]`) e extraindo `cull_enabled` direto de `Cr10G/item_01/03/04.bin` para marcar apenas os exatos **18/574** triângulos finos (moicano, sobrancelhas e orelhas) com `0x0200`.
   - De quebra, trocar 521 faces texturizadas de `28 B` por `521 POLY_G3` de `16 B` encolheu **`crash.psx` e `crashb.psx` de `60.428 B` (`30` set.) para apenas `42.468 B` (`21` set. — `-18 KB` / `-9` setores!)**, permitindo encolher também o cluster `TurboClusterTable` do Crash (`33 → 24` set.) e liberar **`+9 KB`** extras de `Heap[1]` na *Flaming Passion* (`28,7 KB` totais)!
4. **Motor Nativo PS1 GTE de Cinemática Direta (`CRASH_FK @ 0x800EB500..0x800EB768`, `616/768 B`, 0 Bytes de Heap!):**
   - Porque a animação externa `sk2anim.psx` / `anims_fe.psx` guarda translações de um skatista humano alto (`burnq2`), renderizar a malha `1:1:1` do Crash diretamente sobre os ossos humanos esticaria seu corpo e afastaria os braços/pernas!
   - A solução cirúrgica foi um **motor de Cinemática Direta (FK) na própria GTE do PS1**, alojado nos `768 B` livres da cauda do Setor 11 do `THPS1_ENGINE` (`0x800EB500..0x800EB7FF`, **sem deslocar `NewHeapStart = 0x800ED800`**!) e conectado aos dois `AnimRender` em `SLUS 0x80092DFC` e `0x800935A4`:
     - Embutimos no final do próprio chunk gravável `RGBs` de `crash.psx`/`crashb.psx` (`len = 1.612 B`) a assinatura `"CRSH"` (`+1024`), `footSoleDelta = -158` (`+1028`), os `15 × 8 B` registros topológicos de offsets do esqueleto do Crash (`+1036..1155`) e um **scratch buffer de pose gravável de `456 B` (`19 × 24 B` @ `rgbPtr + 1156`)** — **custo ZERO de RAM residente** e 100% isolado até em 2P split-screen!
     - Em 7 ciclos de saída rápida para todos os outros 20 skatistas (Tony Hawk intacto!), para o Crash B. a rotina copia os 19 ossos de rotação, recalcula a hierarquia completa via instrução GTE **`MVMVA` (`0x4A486012`)** usando os comprimentos reais 1:1:1 do Crash e ancora continuamente a sola dos tênis no grip do skate (`out[2].rot * (0, footSoleDelta, 0)`) em PlaySel, ollies, kickflips e rotações 360°!
   - Re-renderizamos `s2face20.bmp` (`4.088 B`) a partir do novo `Cr10V[0]` com olhos verde-esmeralda em `POLY_G3/GT3` e preservamos intactos todos os 8 shapes exclusivos da Skate Shop (`s2dCR01c..08c` + `s2gCR01c..08c`).

### Prova Visual Ao Vivo na GPU Real do PS1 (DuckStation `5/5 Visual` + `12/12 Regressão` + Auditoria `10/10`)
- **9 capturas reais diretas da GPU PS1 (`StoreImage`) inspecionadas pixel a pixel:** Tony Hawk (`Slot 0`) 100% intacto; **Crash B. Style A** (Frente, 3/4, Perfil/Costas) com proporções 1:1:1 idênticas a `crash_personagem.webm`, olhos verde-esmeralda com brilho branco, sobrancelhas recortadas `0x0000`, focinho, nariz azul-escuro, moicano carmesim, pelo dorsal manchado, umbigo losangular, punhos azuis e tênis encaixados rente ao skate; **Crash B. Style B** (Motoqueiro Warped com jaqueta de couro preta brilhante, zíper prata e óculos escuros) mantendo a cabeça 1:1:1 perfeita; e **gameplay ao vivo no *Hangar*** (`fkGameHit = true`, `Heap1 = 107,6 KB`, `g_CrashSfxActive = 1`) com o shape laranja Wumpa visível sob o skate e os tênis colados ao grip em chão plano e subindo quarter-pipe!
- **Regressão Completa `12/12 PASS` (`qa_turbo_menu_v2.js`) & Auditoria Forense `10/10 PASS` (`320.660/320.660` setores, `0` erros, `0` avisos):** `CarSel → PlaySel` (`0,10 s` / `2,05 s`), `4/4` vozes assíncronas (`maxFrameGap = 2f`), estresse de 42 trocas de VRAM (`Heap1 = 231,9 KB / 408,0 KB`), `PlaySel → LevelSel` (`0,20 s` / `1,50 s`) e *Flaming Passion (`ID 21`)* com Crash B. v3 (`Heap1 = 18,0 KB / 28,7 KB tot`, `g_CrashSfxActive = 1`)!

---

## Capítulo 28 — Menu de Seleção de Fases em 3 Camadas (`THPS2` Padrão • `▲ THPS1` • `▼ FASES ESPECIAIS`) & Motor Hardware CD-XA de 28 Músicas do *Crash Bandicoot 3* (`CRASHMUS.XA`)

Com 22 slots no jogo (`10` fases do THPS2 + `Custom Park` + `9` fases do THPS1 + `2` Fases Especiais do Crash 3), navegar por todas as fases em um único carrossel horizontal intercalado havia ficado longo e misturado. O usuário pediu uma reorganização definitiva e digna de um menu oficial:
1. **Sempre abrir primeiro nas fases do THPS2 (`Categoria 0`):** toda vez que o jogador entra na Seleção de Fases (`LevelSel`), aparecem primeiro exclusivamente as fases originais do THPS2 (`0..9` no Modo Carreira / `0..10` com *Custom Park* no Free Skate).
2. **Apertar `▲ CIMA` → Todas as 9 Fases do THPS1 (`Categoria 1`):** organiza todas as 9 fases do THPS1 juntas (`11..19`, com *Warehouse* desbloqueada de início por `$0` para acesso imediato), voltando ao THPS2 ao apertar `▼ BAIXO`.
3. **Apertar `▼ BAIXO` → Fases Especiais + Trilha Completa de 28 Músicas do *Crash Bandicoot 3: Warped* (`Categoria 2`):** exibe *Tomb Time (Egito)* (`ID 20`) e *Flaming Passion (Arábia)* (`ID 21`) tocando em hardware real do PS1 **todas as 28 músicas VAB/SEQ do Crash 3** (da abertura `Sn01M` e *Time Twister* `Sn02M` aos chefes, temas principais, *Bonus Rounds* e *Rotas Alternativas* até `Sn2rM`), **avançando sequencialmente e entrando em loop infinito ao terminar a 28ª faixa (`Track 27 → Track 0`)** — e **sorteando automaticamente uma nova música aleatória (sem repetir a anterior)** toda vez que o jogador sai das Especiais apertando `▲ CIMA` e volta apertando `▼ BAIXO`!

### 1. Sintetizador SPU Offline em Node.js & Empacotamento CD-XA de 16 Canais (`Scripts/build_crash3_music_xa.js`)

As 28 trilhas musicais originais do *Crash Bandicoot 3* (`Músicas VAB/SEQ (28)` em `crash_3_psx`) existem na forma de bancos de instrumentos `INST` (SPU-ADPCM) + sequências `MIDI`/`SEQ` (~42 minutos e 36 segundos de música real!). Para tocá-las no PS1 **com 0 bytes de RAM da `Heap[1]` consumidos** e sem perder fidelidade:
- Construímos **`Scripts/build_crash3_music_xa.js`**, um sintetizador offline completo do chip SPU do PlayStation 1 em Node.js puro (`decodeSpuAdpcm`, parser `VAB`/`INST` + `SEQ`, envelopes reais de hardware `ADSR1`/`ADSR2`, *panning* estéreo por canal, limitador suave anti-clipping e masterização via `ffmpeg` calibrada em **`-14,0 LUFS / -1,0 dBTP`**, casando exatamente com o volume da trilha `COMPILED.XA` do THPS2 em `-13,9 LUFS`!).
- Codificamos as 28 faixas com `psxavenc -t xa -f 18900 -c 2 -b 4 -F 1 -C 0` (**`18.900 Hz` Estéreo 4-bit ADPCM, `Coding=0x05`, `File=1`, `Submode=0x64`**, Mode 2 Form 2 com EDC válido) e realizamos empacotamento *bin-packing* inteligente em **16 canais CD-XA intercalados** com **4 setores silenciosos de guarda** entre faixas consecutivas no mesmo canal — gerando **`CRASHMUS.XA` (`29.632` setores = `66,47 MB`, 51º arquivo da ISO contíguo em `LBA 320.511`, `0` deslocamento nos 48 Redump + `VOICES.DAT` + `THPS1.WAD`!)** e o manifesto **`build/crash3_music_manifest.json`**.

### 2. Arquitetura MIPS em 3 Camadas + Setor Residente 22 (`CRASH_MUS3 @ 0x800ED800..0x800EDFFF`, `NewHeapStart = 0x800EE000`)

Expandimos a arena residente em apenas **+1 setor (`2 KB`, 23 setores totais `0x800E2800..0x800EDFFF`)**, mantendo `Heap[1]` com folga confortável até na fase mais pesada do jogo (*Flaming Passion ID 21* com `18,0 KB` contíguos / `26,7 KB` totais livres!):
1. **Menu `LevelSel` em 3 Camadas (`LS_SPECIAL @ 0x800B92C0`, `THPS1_CODE @ 0x800EA000` & `LevelSelUpDown3 @ 0x800ED800`):**
   - **`Entry_LevelSelResetImpl (0x800B92C8)`** (invocada em `HookLevelSelPre`) zera `g_LevelSelCatState.category = 0` e posiciona o cursor em *The Hangar (`0`)* em **toda abertura do `LevelSel`**, garantindo que o usuário sempre chegue primeiro no **THPS2**!
   - **`Hook_LevelSelMoveCursor`** circula apenas dentro da categoria ativa (`Cat 0: THPS2 0..9/10`, `Cat 1: THPS1 11..19`, `Cat 2: ESPECIAIS 20..21`), enquanto **`Entry_LevelSelUpdatePrompt (0x800B93A0)`** exibe 4 legendas perfeitamente centralizadas (`LevelSelPromptCfg3 @ 0x800EDF68`):
     - `Modo 1 (THPS2)`: **`CIMA: THPS1 - BAIXO: ESPECIAIS`** (`X=142, Y=201`)
     - `Modo 2 (THPS1)`: **`THPS1 - BAIXO: FASES THPS2`** (`X=158, Y=201`)
     - `Modo 3 (ESPECIAIS)`: **`ESPECIAIS - CIMA: FASES THPS2`** (`X=146, Y=201`)
     - `Modo 4 (CAP)`: **`SELECT`** (`X=67, Y=220`, atualizado em `levelsel.bin +0x1104`).
   - **Fix Forense de Bounce de Latches Verticais (`PadState 161/525` & `177/541`):** no THPS2, os latches de borda vertical permanecem armados entre frames até serem zerados (`sb zero`); zerar incondicionalmente todos os 4 latches logo na entrada de `LevelSelUpDown3` eliminou 100% do rebote de 1 frame quando o jogador apertava `▲` já no topo (`THPS1`) e depois apertava `▼`.
2. **Motor Hardware CD-XA de 28 Faixas & Silenciamento Exclusivo da Música de Menu do THPS2 (`CrashMusEnterSpecial`, `CrashMusLeaveSpecial`, `CrashMusTick @ 0x800ED800..0x800EDE8B`, `1.676 / 1.688 B`, `g_CrashMusTable[28]` compactada `4 B/faixa = 112 B @ 0x800EDE98`):**
   - **Descoberta Forense da Música de Menu do THPS2 (`shell.vab` `VAG[1]` `201.616 B` = SFX `#157`):** via *hardware watchpoint* no DuckStation (`0x800D838C`), provamos que nos menus de frontend o THPS2 **não** usa `COMPILED.XA`, mas sim um loop SPU-ADPCM em `shell.vab` (`SFX #157`) iniciado por `FrontEnd_StartMenuMusic (0x800839C0)` na voz `g_MenuMusicVoiceMask (23108($gp) = 0x800D8230)` e atualizado a 60 Hz por `levelsel.bin +0x3C90` (`g_MenuMusicFadeCur 23456($gp)` → `g_MenuMusicFadeTarget 23460($gp)`).
   - **Exclusividade Total das Músicas do Crash 3 em `FASES ESPECIAIS`:** ao descer para `FASES ESPECIAIS` (`▼`), `CrashMusEnterSpecial` silencia **instantaneamente** o volume da voz do THPS2 (`SFX_SetVoiceVol(vMask, 0, 0) @ 0x80052EA0`, zero cauda ADSR!), libera a voz (`SFX_StopVoiceMask @ 0x8005311C`), marca `23108($gp) = -1` / `23456($gp) = 0` / `23460($gp) = 0` (para `levelsel.bin +0x3C90` ignorá-la preservando 100% dos cliques de UI!) e pausa/limpa qualquer `COMPILED.XA` ativo ou pendente (`14704/14728/14732($gp)`), garantindo que **somente as 28 faixas do Crash 3 toquem**!
   - **Retomada Limpa em `▲`/`△` & Zero Blip ao Iniciar Fase (`X`):** `CrashMusLeaveSpecial($a0 = restoreMenuMusic)` interrompe `CRASHMUS.XA` (`CdlMute` + `CdlPause`) e chama `FrontEnd_StartMenuMusic (0x800839C0)` com fade-in suave (`0 → 16383`) **somente** ao voltar para `THPS2` (`▲`) ou `PlaySel` (`△`, detectado em `HookLevelSelUnload` via `outSelectedLevel == -1` em `80($sp)`), **nunca** reiniciando a música de menu ao apertar `X` para jogar uma fase!
   - **Entropia Hardware + Anti-Repetição Estrita:** ao entrar em `FASES ESPECIAIS` (`Cat 2`), `CrashMusEnterSpecial` mistura `VSync(-1)` + os 3 *Root Counters* do PS1 (`0x1F801100/10/20`) com um gerador `XorShift32` persistente em `g_CrashMusState` (`0x800EDF08`), sorteando `0..27` estritamente diferente de `lastTrack` em toda ida `▲ → ▼`!
   - **Sincronia Anti-Colisão com `Movie_Stop` (`CdlSeekL`) + Áudio Estéreo Pleno `CdMix atv=[50,0,50,0]`:** drena o drive com **`CdControlB(9=CdlPause)`**, executa `XA_SetMode(0xC8)` → `CdlSetfilter(1, ch)` → `CdIntToPos` → `CdlSetloc` → `CdlReadS` (com retry automático se `v0==0`) → **`CdControlF(12=CdlDemute)`** → **`XA_UpdateVolume`** (`CdMix atv=[50,0,50,0]`, respeitando o *Music Volume* das Opções) e auto-recuperação em `cmt_poll` se `curLba < baseLba`.
   - **Retomada Seamless ao Trocar `Tomb Time ↔ Flaming Passion` + Loop Infinito `27 → 0`:** ao carregar BMPs sob demanda na 1ª visita (`Helper_EnsureLevelBmps`), `Entry_CrashMusOnCdBusy @ 0x800EB780` (cauda do Setor 11) pausa e muta o stream marcando `state = 3`, retomando no exato `lastPollLba` assim que o CD libera; ao atingir `endOff`, `CrashMusTick` avança automaticamente para `(trackIdx + 1) % 28` (`27 → 0` infinito!).

### 3. Validação Completa Ao Vivo no DuckStation (`10/10 Exclusividade` + `13/13` + `12/12 Regressão` + Auditoria `10/10`)
- **`qa_crashmus_exclusive.js` (`10/10` Exclusividade SPU/CD-XA) + `qa_levelsel_3tier_crashmus.js` (`13/13 PASS`) + 4 Capturas GPU `StoreImage`:** abertura padrão em **THPS2** (`cat=0, lv=0`, `vMask=0x1, fade=16383/16383, sfxAct=0x1, cmAct=0`), `▲` → **THPS1** (`cat=1, lv=11` *Warehouse* desbloqueada `$0`, música THPS2 mantida), `▼` → **FASES ESPECIAIS** (**música THPS2 100% cortada: `vMask=0xffffffff, fade=0/0, sfxAct=0x0, xa=0/1/0/0`** enquanto **somente `CRASHMUS.XA` toca** com `CdMix atv=[50,0,50,0]` em `baseLba=320.511`), troca `20 ↔ 21` mantendo THPS2 mudo e retomando a mesma faixa Crash 3, **loop real de hardware `Track 27 (ch=12) → Track 0 (ch=4), loopCnt = 1`** via tabela compactada `4 B/faixa`, **`▲` retornando ao THPS2 com retomada suave (`vMask=0x1, fade=4488→16383`)**, **5 ciclos `▲ → ▼` (`[0 → 24 → 10 → 21 → 7 → 14]`, `0` repetições, `100%` corte/retomada)**, saída `△` para `PlaySel` retomando THPS2 (`vMask=0x2, fade=8160/16383`), e saída `X` para jogar *Flaming Passion (`ID 21`)* sem blip de música de menu (`vMask=0xffffffff, fadeTgt=0`)!
- **Regressão `qa_turbo_menu_v2.js` (`12/12 PASS`) & Auditoria Forense `10/10 PASS` (`350.293/350.293` setores, `51` arquivos, `785,7 MB`, `0` erros, `0` avisos):** comprovado zero regressão em todo o *Turbo Menu Engine v2* (`CarSel → PlaySel` `0,10 s / 2,05 s`, `4/4` vozes assíncronas `maxFrameGap = 2f`, 42 scrolls VRAM `229,9 KB / 406,0 KB`, `PlaySel → LevelSel` `0,20 s / 1,50 s` e *Flaming Passion `ID 21`* com Crash B.: `Heap1 = 18,0 KB / 26,7 KB`, `g_CrashSfxActive = 1`).

---

## Capítulo 29 — A Arquitetura Completa Hoje (Mapa Geral & Números Finais)

```mermaid
flowchart TB
    subgraph RAM["🧠 Mapa da Main RAM do PS1 (2 MB: 0x80000000..0x801FFFFF)"]
        K["0x80000000..0x8000FFFF — Kernel BIOS PS1"]
        E["0x80010000..0x800E267F — SLUS_010.66<br/>Zero-Black-Screen (Fade_Stop ClearScreen NOP @ 0x8004E33C + 4 Menu Fade_Start NOPs) + Hooks Turbo Menu v2 (0x80051298/82B18/82C10/82C50) + Hooks CRASH_FK (AnimRender 0x80092DFC & 0x800935A4) + Crash B. Slot 20 Zero-Heap & LS_SPECIAL 4-Modos (0x800B82C4..0x800B943F: g_SkaterTable[20], g_CrashCareerData, g_CrashDeckShadow, g_Thps1Hed[54] c/ 30 bit-31 CD.WAD + 20 THPS1.WAD, CRASH_CODE @ 0x800B89D0, Bio & 47 Strings C-R-A-S-H)"]
        B["0x800E2680..0x800E27FF — Mod_BootInit (23 set.) & Trampolins"]
        M["0x800E2800..0x800E37FF — MODCODE (2004/2048 B: Scroll/Confirm/RunPlaySel Assíncronos + Entry_SecretGemCollect @ 0x800E2FB4) + VOICETBL (53 Clipes: 14 L + 14 B + 13 S + 12 Crash B.) + BailSfx + Entry_BurstXaResume (0x800E3540: 60 Hz MenuPreload+AsyncVoice+CrashMusTick) + VoiceSelect 4-Skaters (0x800E35D8) + TurboClusterTable (37 clusters @ 0x800E3700, Crash 24s)"]
        L["0x800E3800..0x800E4FFF — LULAO_CODE (6 KB: SyncStrings Dual Lulão/Crash + Pipeline DMA Assíncrono 3 Fases + Streamer SPU 2 KB Anti-Chiado + SpawnLetter + CarHitVoice + PsxUpload 0-Seek + GoalPickupSfx)"]
        S["0x800E5000..0x800E5FFF — LULAO_STRDATA (93 Ponteiros Carreira + T-A-X-A-S + CRASH_SFX_CODE 704/704 B @ 0x800E5B40 + RingTables GPBANK + Estado CRASH_SFX 0x800E5FC0)"]
        T["0x800E6000..0x800EB7FF — THPS1_ENGINE (22 KB / 11 set.: g_ExtLevelTable[22] 80 Metas incl. Tomb Time v4 & Flaming Passion v2 ID 21 + LevelSel 3 Camadas THPS2/THPS1/ESPECIAIS + SpecialCareer[2][21] + LevelBmpSecTable[22] + Helper_EnsureLevelBmps Lazy 12 KB + g_Thps1GapList[32] + TURBO_BURST 24 KB PlaySel + TURBO_AUX + g_ExtCareer[21] + THPS1_CODE + CRASH_FK GTE + CrashMusOnCdBusy 740/768 B @ 0x800EB500)"]
        C["0x800EB800..0x800ECA1F — LULAO_CASHART Boot-Residente (4,5 KB / Setores 18..20 — 0 ms seek em toda fase!)"]
        F["0x800ECA20..0x800ED7FF — FAST_MENU (2.568/2.576 B: FastVramCoalesce, CarSel/PlaySel Preload DMA, Zero-Copy PreMgr_MountBuf, ls_x.pre RAM, LevelSel Reset/Unload) + ASYNC_VOICE (896 B: Streamer 60 Hz SPU Voz 23 Zero-Freeze!)"]
        X["0x800ED800..0x800EDFFF — CRASH_MUS3 (Setor 22, 2 KB: LevelSelUpDown3 + Motor CD-XA 28 Faixas Crash 3 CRASHMUS.XA c/ Loop 27→0, Sorteio Aleatório XorShift32+HW, CdlPause/Demute/CdMix + g_CrashMusTable[28] + LevelSelPromptCfg3)"]
        H["0x800EE000..0x801FFFFF — Heap Dinâmica THPS2 (~1,08 MB) + Pré-Cache Assíncrono tricks.bin + LULAO_GPBANK/BOLSO_GPBANK (Slot 2) ou CRASH_SFXBANK 48 KB / 32 KB Adaptativo (Slot 20)"]
    end
    K --> E --> B --> M --> L --> S --> T --> C --> F --> X --> H
```

### Placar Técnico Consolidado do Projeto

| Dimensão | Quantidade / Métrica Verificada |
| :--- | :--- |
| **Integridade da ISO Compilada** | **417.950 / 417.950 setores** (`937,5 MB`, **54 arquivos** = 48 Redump + `VOICES.DAT` + `THPS1.WAD` + `CRASHMUS.XA` + `THPS3.WAD` + `THPS3MUS.XA` + `THPS1MUS.XA`) • **10/10 Estágios PASS • 0 Erros • 0 Avisos** |
| **Jukebox Quad-XA de 37 Músicas + 4 Títulos no `LevelSel` + Fix 39 Fases** | **Roda Gigante / `PlaySel` / `LevelSel`:** `SFX #157` silenciado e substituído por sorteio anti-repetição entre **37 faixas `{THPS1 [10] + THPS2 [15] + THPS3 [12]}`** + **`THPS1MUS.XA` (`18.976` set. / `42,56 MB`)** nas fases do THPS1 + **4 títulos centralizados no topo** (`"Tony Hawk's Pro Skater"`, `"Tony Hawk's Pro Skater 2"`, `"Tony Hawk's Pro Skater 3"`, `"Especial: Crash Warped"`) + `PrimBuf` calibrado (`38,7..77,7 KB`), `C_Taxi` em *Burnside*/*Rio*, `Type 15` 2P em *School*/*Skate Park*/*Canada* e `drawDist = 8.500` em *Flaming Passion*! |
| **Compatibilidade Redump** | **48/48 arquivos originais** com LBA, tamanho e atributos CD-XA preservados + **16 setores de licença NTSC-U** |
| **Deslocamento de Offsets no `CD.WAD`** | **`0` bytes deslocados** em todas as **1.472 entradas THPS2** (`[0..1126]` & `[1186..1530]`, incl. `tricks.bin` / `panel.pre` / `tricksel.pre` nos mesmos setores!) + **69 ativos *in-place* em `CD.WAD`** (**22 BMPs LevelSel** em `[573]`/`[578]` + slots mortos `.PRE` + **19 THPS1** na zona fechada `[1127..1185]` `4.577/4.577` set. + **28 ativos quentes do Crash B.**, `Delta = 0`, `0` overlap!) |
| **Menu `LevelSel` em 3 Camadas + Trilha CD-XA de 28 Músicas do *Crash 3*** | **Organização Vertical Limpa em 3 Camadas (`LS_SPECIAL` + Setor 22 `CRASH_MUS3 @ 0x800ED800`):** abre **sempre no THPS2 (`0..9/10`, `CIMA: THPS1 - BAIXO: ESPECIAIS`)**, `▲` mostra **todas as 9 fases do THPS1 (`11..19`, *Warehouse* livre por `$0`)** e `▼` mostra **Fases Especiais (`20` Tomb Time ↔ `21` Flaming Passion)** tocando em hardware CD-XA real **`CRASHMUS.XA` (`29.632` set. / `66,47 MB`, 16 canais `18.900 Hz` Estéreo `Coding=0x05`, `-14,0 LUFS`, `LBA 320.511`, ~42m36s de áudio)**: **28 faixas `Sn01M..Sn2rM` em loop infinito `27 → 0`** + **sorteio aleatório anti-repetição a cada ida `▲ → ▼`** + restauração limpa da trilha THPS2 (`13/13 PASS` + `CdMix atv=[50,0,50,0]` + `4` capturas GPU)! |
| **Fase Especial #2 — Arábia (`ID 21` via `▼ ESPECIAIS` → `←/→`)** | ***Flaming Passion v2* (`Arabia - Crash 3`, `ID 21`):** estrutura óssea 100% preservada da ***School II* com otimizador *lossless* em 3 estágios (`skflm.psx` `384,0 KB`, `901` objs, `20` malhas `pad=0x10` preservadas, `3/3` animações `TAG 0x06` remapeadas, `PrimBuf = 68,3 KB/quadro`, `drawDist = 6.000`)** + **céu noturno estrelado puro 360°** (sem silhueta árabe, `o[2]` recolorido + `6` painéis estrelados `L[128..133]`) + **Relíquia Dourada 3D real (`Rel1G` em `skflm_o.psx o[4]`)** + **2 Portais Árabes nos jardins ao lado da *Secret Tape*** (`oi=978` Jardim Carlsbad → Tapete Persa Real & `oi=476` Pátio *Opun Roll Call* → Ponte de Tapete Mágico) → **Reino Árabe Gigante `12.000 × 16.000`** (`49` setores, `13` texturas exclusivas, `SkFlm_T.trg` `28,1 KB` `971` nós com `10` coletáveis árabes, `41` trilhos e `4` gaps `4400..4403`): **Arco 360° passável**, **Spine**, **Hubbas**, **Piscina Oásis Turquesa `3.000 × 4.000`** (`Roll-In` `1.400 u`), **Twin Half-Pipes**, **Cidadela → Linha Aérea de Tapete Mágico `4.200 u` → Rampa Sul estanque**, **QP Leste `6.400 u`**, **3 Minaretes de Cúpula Cebola** e **13 props 3D reais do Crash 3** — **provado ao vivo no DuckStation (`11/11 PASS` + `13` capturas atômicas GPU + `Boot Video → START PASS`: `PrimBuf = 75,5%` início / `79,1%` pausado / `64,2%` pausado no Reino Árabe, Menu de Pause 100% nítido, `Heap = 18,0 KB / 26,7 KB tot`, `CRASH_SFXBANK` ativo, 60 FPS)!** |
| **Fase Especial #1 — Egito (`ID 20` via `▼ ESPECIAIS` → `←/→`)** | ***Tomb Time v4* (`Egito - Crash 3`, 1P + 2P completos, 15 correções forenses definitivas!):** Hangar intacto (`470` setores 1P / `356` 2P com **20/19 objetos vazantes clampados `Z >= -7250`**, portal `oi=59/49` com tampas curvas sem abas e janela superior intacta) em paleta viva 60-30-10 (`skegyp_l.psx` `309,2 KB`, 5 texturas exclusivas) **+ Parede Falsa → Tumba Secreta compacta `12.000 × 12.000`** (`skegyp.psx` `305,0 KB` `513` objs / `skegyp_2.psx` `270,1 KB` `399` objs, auto-subdivisão `<= 900 u`, `TAG 0x0A` `20×20` span `27.535`, `drawDist = 15.000` + `0x00C8`/`0x00CA` pôr-do-sol quente): **curvas côncavas reais de quarto de círculo (`1 - sin a`)** nas **2 Piscinas Vazias** (bochechas de roll-in seladas), **2 Grand Half-Pipes**, **Spine Transfer** e **Quarter-Pipe Norte da Esfinge**, **Arco Monumental 360° passável (`540 × 440` livre)**, **Hubbas sem barreira interna**, **Rampa Norte estanque**, **Gema Verde Secreta (`Ge10G`, `0x5120A108`, SFX `#02 GSh2A`)** e **estátuas Crash 3 encostadas nos muros (`maxFootprint` cap)** — **18/18 verificações PASS + 10 capturas GPU reais no DuckStation (`Heap = 52,3 KB`, `blackPx = 0,1%..1,9%`, 60 FPS)!** |
| **Novo Personagem Adicional (`Slot 20`)** | ***Crash Bandicoot v3* (`Crash B.`, 21º Skatista — 0 skatistas excluídos, 100% fiel a `crash_personagem.webm`!):** geometria **`Cr10V[0]` 100% intocada em escala uniforme `1:1:1` (`S = 4,00`)**, **shading nativo PS1 `521 POLY_G3 (0x0810)` + `53 POLY_GT3 (0x0813)` via chunk `RGBs` lossless (`90/256` Style A, `96/256` Style B)**, **textura `128×64` 8bpp `Cr10T` 100% lossless (`63/256` cores BGR555, `79` recortes `0x0000` nas sobrancelhas & pupilas `0x8000`)**, `18/574` triângulos dupla-face `0x0200`, **motor GTE de Cinemática Direta `CRASH_FK @ 0x800EB500` (`616/768 B`, `0 B` de Heap, scratch `456 B` em `RGBs+1156`, `footSoleDelta = -158`)** mantendo proporções `1:1:1` e tênis colados no grip, **`crash.psx`/`crashb.psx = 42.468 B` (`21` set. — `-18 KB` vs v2!)**, retrato `s2face20.bmp` atualizado, Bio PT-BR, **12 vozes autênticas do Crash 3 no `PlaySel` (`VOICETBL[41..52]`, streamer assíncrono 60 Hz `ASYNC_VOICE`)**, **moveset Bob Burnquist + especial `Casper to 360 Flip` (`ID 73`)**, **8 shapes Skate Shop Crash 3 (`s2dCR01c..08c` + `s2gCR01c..08c`)**, **28 ativos quentes *in-place* no `CD.WAD`**, **coletáveis 3D (`$50` Manga Wumpa / `$100` Cristal / `$250` Diamante + `C-R-A-S-H` / TNT / Aku Aku / Uka Uka) & 12 `.VAG` nativos (`CRASH_SFXBANK` `48 KB / 32 KB`, `0x0299..0x045A`)** — **validado na GPU real (`5/5 Visual` + `9` capturas + `12/12 Regressão`)!** |
| **Velocidade Universal de Menus & Zero Tela Preta (*Turbo Menu v2*, PS1 1× CD Real)** | **ZERO tela preta momentânea (`0` black clears, `0x8004E33C`, `midLuma = 42,3 / 36,2`) + `12/12` QA Ao Vivo PASS!** • **`CarSel [X] → PlaySel`:** **`0,10 s` overlay (`12,2×`!) / `2,05 s` Frame 1 (`-2,02 s / 2,0×`!)** via preload ocioso `274 KB` • **Scroll `PlaySel` (0 freeze!):** `FastVramCoalesce (< 0,5 ms)` + `ASYNC_VOICE` 60 Hz (`maxFrameGap = 2f`) + janela `7 → 3` + `TURBO_BURST` `24 KB` (`Crash 24s`!) (**Silvio `1,27 s` `3,6×`**, **Crash B. `1,27 s` `2,1×`**, **Lulão `2,07 s` `2,0×`**, **Bolsonaro `2,05 s` `1,7×`**) • **`PlaySel "CONTINUE" [X] → LevelSel`:** **`0,20 s` overlay / `1,50 s` Frame 1 (`2,3×`!)** via preload no submenu + **handoff zero-copy `PreMgr_MountBuf`** (0 OOM após `42+` scrolls!) + `ls_x.pre` (`27 KB`) em RAM + carregador *on-demand* `Helper_EnsureLevelBmps` (`12 KB`) • **`GoalList (X) → Gameplay`:** **`0,00 s` (`0f` instantâneo!)** (*Hangar* & *School Miami*) |
| **Fases Integradas no Modo Carreira** | **21 fases jogáveis + Custom Park (`22` slots!)** organizadas em **3 camadas (`THPS2` padrão `0..9/10` • `▲ THPS1` `11..19` • `▼ FASES ESPECIAIS` `20..21`: *Tomb Time v4* Egito & *Flaming Passion v2* Arábia)**, com **80 novos objetivos estendidos `10 × 8`**, **3 telas oficiais de competição `t1comp0/1/2.bmp`**, **32 Gaps reais ao vivo**, **2.387+ trilhos**, **68 nós de moedas → `$100` Cash** para Stats e **333 remapes SFX/Shatter `.TRG`** |
| **Level Select & Vídeos Preview** | **Carregador *On-Demand* Instantâneo (`Helper_EnsureLevelBmps` `12 KB`) + `levelsel.pre` Zero-Copy + `ls_x.pre` RAM + Menu em 3 Camadas**: abre sempre no **THPS2** carregando apenas a fase inicial (`0,07 s`), novas fases sob demanda na 1ª visita (`0,07 s` seguro com `Movie_Stop` e `Entry_CrashMusOnCdBusy`) e **`0 CdReads` (`0,000 s`) em revisitas**, com navegação limpa `▲ THPS1 ↔ THPS2 ↔ ▼ ESPECIAIS`, **28 músicas CD-XA do Crash 3** nas Especiais e **vídeos preview inferiores restaurados (`vlcBufSize = 16.896 B`, `ringSec = 16`, `movActive = 1`, `Heap1 = 37,8 KB`, 0 OOM, 0 leak)** |
| **Renderização 3D Zero-Artefatos** | **Zero linhas vazias/fendas no chão** (*School II* / *NY City*), **zero céu/objetos sumindo** via perfil `SLUS-01066.ini` (`PGXPEnable = false`, `PGXPDepthBuffer = false`, `WidescreenHack = false`, `5× HD Nearest`, `4:3`) + `PrimBuf` calibrado + 6 hooks `.TRG SecretFlag` |
| **Hooks & Relocações MIPS R3000A** | **SLUS_010.66 cirúrgico (`1.344/1.344` hooks: Zero-Black-Screen + Turbo Menu v2 + `CRASH_FK` + `LS_SPECIAL` 4-Modos + Gema Verde)** + **12/12 overlays (incl. 14 patches `playsel.bin` + `levelsel.bin +0x0154/+0x1104`) & `tricks.bin`/`.PRE`** validados bit-a-bit + **23 setores residentes** em `VOICES.DAT` (`1.330` set., `NewHeapStart = 0x800EE000`, `MODCODE 2.004/2.048 B`, `THPS1_ENGINE 22 KB / 11 set.` incl. `CRASH_FK + CrashMusOnCdBusy 740/768 B @ 0x800EB500`, `CASHART @ 0x800EB800`, `FAST_MENU 2.576 B @ 0x800ECA20` + `ASYNC_VOICE 896 B @ 0x800ED430`, **`CRASH_MUS3 1.676/1.688 B + tabela compactada 112 B @ 0x800ED800`**, `CRASH_SFX_CODE 704/704 B` + `CRASH_SFXBANK 24 set.`) + **69 ativos *in-place* em `CD.WAD`** + **`THPS1.WAD` (`2,52 MB` / `1.288` set., `20` arquivos)** + **`CRASHMUS.XA` (`66,47 MB` / `29.632` set., `16` canais CD-XA, `28` músicas Crash 3)** |
| **Skatistas Personalizados + Adicionado** | **8 skatistas no total:** **7 customizados** (*Silvio Santos*, *Lulao*, *Bolsonaro*, *Wagner*, *Francis*, *Valter*, *Natan* = **28 `.PSX` + 7 retratos**) **+ 1 novo slot adicionado** (**`Crash B.` `Slot 20`** = **4 `.PSX` + 4 `.PSH` + `s2face20.bmp` + 16 BMPs de shapes + 12 vozes `PlaySel`**) |
| **Mundo 3D & Coletáveis Customizados** | **Crash B. (Exclusivo `Slot 20` nas 20 fases):** `crash_it.psx` (`36.352 B <= 40.784 B`, `ptrMeta = 15.444 B`: `$50` Manga Wumpa c/ folha `0x7C1F`, `$100` Cristal de Poder, `$250` Diamante Lapidação Brilhante, Cristal Secreto c/ aura `fl=0x10C3`, letras estilizadas `C-R-A-S-H`, Caixas Naughty Dog `TNT`/`NITRO`/`Checkpoint C`, Aku Aku 256c `0x7C1F`) + 7 bancos `cr_*.psx` (Hangar TNT assentadas no chão `Y=[-62,+63]` `2×2` + Aku Aku/Uka Uka `128×64` 256c `0x7C1F` + Mall Relíquia de Ouro c/ Safira + Downtown Gema Esmeralda + Streets Cristal `0x10C3`) + calibração `Heap[1]` Zero-OOM em todas as 6 fases regulares do THPS1 • **THPS2 (Lulão):** Letra 3D **`X`** (`T-A-X-A-S`) + Barris 51/Lulão + Notas Dinâmicas + Garrafa 3D de 51 + Aura `ABR=1` + 5 Haddads 3D (*Hangar*) + 5 Dilmas 3D, 5 Ventos Estocados 3D & Carrinho Bolsonaro 3D (*School II*) + 5 Garrafas 3D de Pitú (*Venice*) • **THPS1 (`30` coletáveis 3D `fl=0x2003`):** 5 Mandiocas da Dilma (*Warehouse*), 5 Triplex (*School*), 5 Malas (*Mall*), 5 Cofres INSS (*Downtown*), 5 Pedalinhos (*Downhill Jam*), 5 Picanhas (*Streets SF*) |
| **Motor de Áudio & Vídeos** | **20 vídeos `.STR`** (3 sorteados no boot via Setor 60) + **`COMPILED.XA` (8 canais)** + **`CRASHMUS.XA` (16 canais CD-XA, 28 músicas completas do Crash 3 `18.900 Hz` Estéreo `-14,0 LUFS`, loop `27 → 0` + sorteio aleatório nas Fases Especiais!)** + **53 vozes de seleção `PlaySel` (14 Lulão + 14 Bolsonaro + 13 Silvio Santos + 12 Crash B. @ `11.025 Hz` via streamer 100% assíncrono 60 Hz `ASYNC_VOICE`, 0 freeze / 0 OOM!)** + **14×2 `LULAO_GPBANK` + 14×2 `BOLSO_GPBANK` (`6.890,625 Hz`, `-12 dB` ducking)** + **`12` `.VAG` nativos do Crash 3 (`CRASH_SFXBANK` `48 KB` / `32 KB` adaptativo com pitch SPU individual exato de `SCUS_942.44`/GOOL `0x0299..0x045A` = `7.160..11.994 Hz` sem ducking: Wumpa, Cristal, Diamante, Aku Aku + 8 quedas aleatórias incl. *"WHOA!"* & *"AAAARGH!"* sem repetição, pré-carregado na `GoalList` com `0 CdReads` e anti-chiado `vLOUT/vROUT=0`!)** + **9 gritos de queda (`0 B` SPU RAM extra)** + **Som de Caixa + Skatista Zero-Stall** (`Entry_GoalPickupSfx` + `CModel::KnockDown` reforçado + 333 remapes `.TRG`, `CdReads = 0`!) |
| **Idioma, Fonte & Documentação** | **46 linhas de biografias PT-BR** (Lulão, Bolsonaro & Crash B.) com acentos nativos `á, ã, ç, é, ê, í, ó` em `s2bio.fnt` + **93 strings dinâmicas** do Lulão + **47 ponteiros dinâmicos** do Crash B. + **60 objetivos satíricos THPS1 pixel-validados em `s2goal.fnt`** + **14 Mapas Técnicos** (incl. enciclopédia completa de 669 arquivos do THPS1 em `MAPA_14`) |

---

## 📚 Glossário Didático Rápido (Para Quem Está Chegando Agora)

- **`.PSX`**: formato proprietário da Neversoft que guarda modelos 3D (vértices, normais, polígonos) e/ou texturas BGR555 com suas paletas (CLUT).
- **Flags de Face `.PSX` (`fl = 0x2003` vs `0x1813`)**: em faces texturizadas `.PSX`, o bit `0x0010` significa **`IS_TRIANGLE` (`POLY_FT3`)** e o bit `0x0800` instrui a engine a ler cores do bloco **`RGBs` (`0x73424752`)**. Usar `fl = 0x2003` produz quads `POLY_FT4` completos com RGB direto neutro, transparência `0x7C1F` e zero risco de leitura fora de limites em malhas recém-anexadas.
- **`CD.HED` / `CD.WAD`**: arquivo índice (`HED`, hashes + posições) e contêiner gigante (`WAD`) com os 1.531 ativos internos do jogo.
- **CLUT (Color Look-Up Table)**: paleta de 16 cores (4-bit) ou 256 cores (8-bit) usada pelo chip gráfico do PS1. No THPS2, `0x7C1F` (magenta) vira transparência por hardware (`0x0000`) e ativa automaticamente o bit `STP 0x8000` para semi-transparência.
- **Semi-Transparência Aditiva (`ABR=1`, `fl = 0x10C3`)**: modo da GPU do PS1 em que a cor do polígono é **somada** diretamente ao fundo (`Fundo + Frente`), produzindo brilhos e auras luminosas reais sem custo extra de CPU.
- **SPU-ADPCM / Voz 23**: formato de compressão de áudio nativo do chip de som do PS1 (taxa 3,5:1). O PS1 tem 24 vozes simultâneas; reservamos a de número 23 só para falas (Lulão, Silvio Santos e Bolsonaro no carrinho).
- **Registradores `vLOUT` / `vROUT` (`0x1F801D84` / `0x1F801D86`)**: volumes de saída esquerdo e direito do motor de Reverb da SPU do PS1. Zerar esses dois registradores é indispensável sempre que se reutiliza temporariamente a área de trabalho de reverb (`mBASE..0x7FFFF`), pois desligar apenas `SPUCNT bit 7` não interrompe a leitura do reverb.
- **Frequência de Nyquist & Anti-Aliasing**: a maior frequência representável sem distorção equivale à metade da taxa de amostragem (`3.445 Hz` em `6.890,625 Hz`). Filtrar o áudio antes da reamostragem (*anti-aliasing*) impede que frequências agudas "dobrem" para dentro da voz em forma de chiado metálico.
- **GTE (*Geometry Transformation Engine*)**: coprocessador 3D do PS1 que projeta triângulos e quads na tela e descarta faces viradas para trás (*back-face culling* via `NCLIP`).
- **`M3dAsm` × PGXP**: o renderizador assembly `M3dAsm` da Neversoft (`0x800956B8..0x80097F00`) subdivide polígonos próximos em inteiros na CPU MIPS para evitar distorção de textura. O PGXP do DuckStation tenta reconstruir coordenadas em ponto flutuante, o que desalinha polígonos subdivididos dos vizinhos e abre fendas/linhas brancas no chão (*School II*, *NY City*); desativar o PGXP no perfil `SLUS-01066.ini` devolve chão 100% sólido mantendo resolução `5× HD`.
- **Pipeline DMA Assíncrono em 3 Fases (`Hook_GoalListAsync` / `Hook_GoalListTick`)**: enquanto o jogador lê a lista de objetivos da fase, o hardware CD-ROM transfere silenciosamente em segundo plano `tricks.bin` (`17s` → `Tricks_Commit @ 0x80014140`), `LULAO_GPBANK` e (em *School II*) `BOLSO_GPBANK`, garantindo **`0 CdReads` após apertar `X`** e entrada instantânea na pista!
- **Zona Fechada `CD.WAD[1127..1185]` & Slots Sombreados `[573]`/`[578]`**: técnica de reposicionamento físico *in-place* dentro do `CD.WAD` que elimina 100% dos seeks ao Minuto 71 (`LBA 319.067`) na Seleção de Fases (`FastMap` 100% crescente `139f = 2,32 s`) e nas 9 fases do THPS1 (`School Miami` `-4,53 s`!), mantendo `0` deslocamento em todas as `1.472` entradas do THPS2.
- **`TURBO_BURST` (`0x800E8AB0`) & `TURBO_AUX` (`0x800E9ED0`)**: motor de rajadas temporárias sem fragmentação da `Heap[1]` (`s2bgd6..s2pressx`, `s2win4..s2medal3`) somado à limitação de 60 Hz em `LoadingBar_Draw` / `Pad_Update` e encerramento instantâneo em `CDWAD_Poll @ 0x80054440`.
- **`CASHART` Boot-Residente (`0x800EB000..0x800EC7FF`)**: bloco de 6 KB (setores `17..19` de `VOICES.DAT`) carregado uma única vez no boot para estampar o rosto do Lulão nas notas de dinheiro direto da RAM (`< 0,15 ms`), economizando `-1,92 s` (`139f → 24f`) em toda entrada de fase do Lulão.
- **`Hook_CompLoadBmp` (`0x80022E2C`)**: despachante MIPS dentro de `GoalList_Open` que carrega as telas oficiais `t1comp0/1/2.bmp` (`512×240` 8bpp, `123.960 B`) nas 3 competições do THPS1 (*Skate Park Chicago*, *Burnside* e *Roswell*), eliminando a tela preta antes da competição.
- **`Entry_GoalPickupSfx` (`0x80036858`) & `CModel::KnockDown` (`0x80044318`)**: hooks de áudio em SPU RAM residente que tocam simultaneamente o impacto de caixa (`SFX 83/60` com volume reforçado `12288`) e a reação do skatista (`0x80049D34`) sem qualquer leitura de CD (`0,00 ms` stall).
- **`vlcBufSize` & `ringSec` (`g_MovieTable @ 0x800C1CB4`)**: parâmetros por vídeo que controlam o tamanho dos 2 buffers de saída MDEC VLC e do anel de leitura CD-ROM (em setores de 2 KB). Ajustá-los ao tamanho real dos 11 vídeos `176×48` (`16.896 B` e `16` setores) reduziu o consumo de `182,8 KB` para `81,5 KB`, restaurando os vídeos preview inferiores com `148 KB` livres na `Heap[1]`.
- **Hook MIPS (`Hook_GoalListAsync`, `Hook_PsxUpload`, `Hook_CarHitVoice`, `Hook_LevelSelFastMap`, `Entry_SetGapList`, `Entry_CompLoadBmp`, `Entry_GoalPickupSfx`, etc.)**: substituir uma instrução original de 4 bytes por um salto (`jal`/`j`) para uma rotina nossa em RAM, que executa o recurso novo e devolve o controle perfeitamente ao jogo original.
- **Patch `.xdelta`**: arquivo de diferença binária que transforma legalmente a cópia original do usuário no mod completo sem distribuir arquivos comerciais protegidos.
- **`THPS1.WAD` (`1,12 MB` / `572` setores, `38` arquivos) & `Hook_CdWadFallback`:** 50º arquivo da ISO contendo os **5 arquivos exclusivos do THPS1** (`skvans_t.psx`, `t1comp0/1/2.bmp`, `c_cabl1.psx`) **+ os 33 ativos exclusivos do `Crash B.` (`Slot 20`)**, indexados em `g_Thps1Hed[46] @ 0x800B873C`, enquanto os outros **37 ativos do THPS1** moram *in-place* dentro de `CD.WAD` (`[573]`, `[578]` e `[1127..1185]`).
- **`CSkaterCache` (`0x10800 = 67.584 B`) & `IsCustomSkaterSelected` (`playsel +0x32C8`):** buffer fixo de carregamento de skatistas no `playsel.bin` (por isso `crash.psx` e `crashb.psx` foram otimizados para `59.324 B`) e instrução `xori v0, v0, 20 → 21` que separa o 21º skatista Pro (`Crash B.`, `Slot 20`) da sentinela de *Create-A-Skater* (`21`).
- **`g_CrashDeckShadow` (`0x800B86A8`) & `Hook_CdWadCrashIntercept` (`0x80054154`):** tabela-sombra de 48 B que garante persistência própria de shape/marca/roda para o `Slot 20` sem estourar os vetores de 20 bytes de `g_DeckConfig`, e interceptador de hash que redireciona `items.psx` e `sk*_o.psx` para `crash_it.psx` e os 7 `cr_*.psx` **exclusivamente quando `Crash B.` está selecionado**.
- **`g_Thps1GapList` (`0x800E7E60`) & `Entry_SetGapList` (`0x80083848`)**: tabela residente de **24 Gaps reais do THPS1** (4 por fase regular) selecionada automaticamente ao iniciar fases `11..19`, habilitando as metas nativas `G6` (Trick+Gap) e `G7` (Multi-Gap) enquanto `Entry_GapChecklistGuard @ 0x80024CD4` protege o checklist de 11 fases do THPS2.
- **`primBufDelta` (`g_LevelTable + 0x50`)**: campo nativo assinado da engine Neversoft (`0x80050118`) que ajusta o tamanho do buffer duplo de pacotes GPU por fase (`2 × delta` bytes em `Heap[1]`), mantendo o pico de `PrimBuf` saudável (`62,7%..84,2%`) em todas as fases do THPS1 sem clipping de polígonos ou OOM.

---

> 🛠️ **Quer explorar os detalhes técnicos de cada endereço RAM ou rodar os scripts?**
> Comece pelo **[README.md](README.md)**, navegue pelos **14 mapas** da enciclopédia em **[`Docs/`](Docs/)** (incluindo o novo **[MAPA 14 — Enciclopédia Forense do THPS1](Docs/MAPA_14_THPS1_ARQUIVOS_E_ENGENHARIA_REVERSA.md)**) e veja todos os scripts open-source em **[`Scripts/`](Scripts/)**.
