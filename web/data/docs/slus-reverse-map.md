# Mapa Técnico de Engenharia Reversa — `SLUS_010.66` (THPS2 PS1 NTSC-U)

Este documento reúne endereços, estruturas binárias, tabelas de dados, rotinas-chave e achados forenses verificados diretamente no binário `SLUS_010.66` e nos arquivos `CD.HED` / `CD.WAD` deste projeto.

---

## 1. Cabeçalho `PS-X EXE` e Mapa de Memória (RAM MIPS R3000A)

| Campo | Valor | Observação |
| :--- | :--- | :--- |
| Arquivo | `SLUS_010.66` | `864.256` bytes (`0x800` header + `0xD2800` corpo) |
| Conversão File ↔ RAM | `RAM = 0x80010000 + (file_offset - 0x800)` | `file_offset = (RAM - 0x80010000) + 0x800` |
| Endereço de carga (`t_addr`) | `0x80010000` | Fim da imagem carregada: `0x800E2800` |
| Entry Point (`PC0`) | `0x800A2910` | Inicializa `.bss` (`0x800D8674..0x800E2674`) e runtime |
| Stack (`SP0` / `SYSTEM.CNF`) | `0x801FFFF0` / `0x801FFF00` | Topo da RAM principal de 2 MB (`0x80000000..0x801FFFFF`) |
| Região de Heap / Overlays | `0x800E2800 .. ~0x801Fxxxx` | Carrega overlays `.BIN`, `.PSX`, `.TRG` e ring buffers |
| SDK / Compilador | Sony Psy-Q (`1993–1997`) | Sem LibCrypt (NTSC-U) |
| License String (`+0x4C`) | *Modificada* (`Nossa Fi Oia...`) | Original NTSC-U: `Sony Computer Entertainment Inc. for North America area` |

---

## 2. Estado Forense dos Patches Existentes em `SLUS_010.66`

1. **`RAM 0x80016848` (`file 0x007048`)** — diferença entre `SLUS_010.66.bak` e `SLUS_010.66`:
   - Original (`SLUS_010.66.bak`): `0x24020078` → `addiu $v0, $zero, 120`
   - Modificado (`SLUS_010.66`): `0x2402012C` → `addiu $v0, $zero, 300`
   - Contexto: grava `$v0` em `480($sp)` imediatamente antes de `jal 0x8005566C` (passando o valor `120` → `300` por ponteiro via `$a2 = $sp + 0x1E0`).
2. **`RAM 0x8005F320..0x8005F324` (`file 0x04FB20..0x04FB24`)** — presente **apenas** em `thps2_extract.rep\SLUS_010.66.bak`:
   - Original: `addiu $a0, $a0, -8` (`0x2484FFF8`) e `addiu $a2, $a2, -1` (`0x24C6FFFF`)
   - Corrompido em `rep\SLUS_010.66.bak`: **`0x0000FFF8` (instrução MIPS inválida!)** e `addiu $a2, $a2, 0` (`0x24C60000`). **Não utilizar** a cópia `.bak` dentro de `thps2_extract.rep\`.
3. **Strings PT-BR pré-aplicadas:** 80+ strings já traduzidas/customizadas inline em `0x800693C0..0x8006B150`, `0x800AFE60..0x800B0B60` e `0x800D5290..0x800D6060` (além de nomes customizados no Skater Roster e Movie Table).

---

## 3. Funções e Estruturas Principais Mapeadas

### A. Sistema de Arquivos Virtual (`CD.HED` / `CD.WAD`) e Hash Neversoft

| Endereço RAM | Tipo | Descrição |
| :--- | :--- | :--- |
| `0x80053F10` | Função | **`Neversoft_HashFilename(const char *str)`** — Hash case-insensitive (`tolower`) usado nas chaves de `CD.HED`. Estado inicial `0xFFFFFFFF`, `rol32(h, 1)` + XOR condicional com `0xEDB88320`, sem XOR final. |
| `0x80023130` | Função | **`Neversoft_HashStringRaw(const char *str)`** — Variante case-sensitive do mesmo algoritmo (`rol32` + `0xEDB88320`). |
| `0x80053F88` | Função | Wrapper de busca/abertura de arquivo por nome via `CD.HED` (chama `0x800540B0` e `0x8005515C`). |
| `0x800D71F4` | String | `"\CD.HED;1"` |
| `0x800D7210` | String | `"\CD.WAD;1"` |
| `0x80014130` | Código | Carregamento da tabela de manobras `"tricks.bin"` (`0x800D2848`, hash `0x9D9973E7` no `CD.HED`). |
| `0x8003D3E8` | Código | Lançamento da demo *Mat Hoffman's Pro BMX* (`"cdrom:\BMX\X.EXE;1"` em `0x800B2064`). |

---

### B. Tabela de Vídeos (`MovieTable[]` em `0x800C1CB4`)

- **Base:** `0x800C1CB4` | **Tamanho da entrada:** `0x24` (36 bytes) | **Total:** 35 entradas (`0..34`), terminada em `0x800C21A0`.
- **Rotinas do player MDEC/STR que leem esta tabela:** `0x8007A6B8`, `0x8007A724`, `0x8007A8B0`, `0x8007AD80`, `0x8007AD9C`, `0x8007AE90`.

```c
struct MovieEntry {         // sizeof = 0x24 (36 bytes)
    const char *cd_path;    // +0x00: ex. "\INTRO.STR;1", "\X\HAWK.STR;1"
    const char *label;      // +0x04: nome exibido no menu Movies
    uint16_t    type;       // +0x08: 0=intro/logo, 1=skater, 3=level preview, 4=secret, 5=80s Tony, 6=bails
    uint16_t    width;      // +0x0A: 320 (0x140) ou 176 (0xB0)
    uint16_t    height;     // +0x0C: 240 (0xF0), 192 (0xC0) ou 48 (0x30)
    uint16_t    num_frames; // +0x0E: contagem EXATA de quadros que o player reproduz!
    uint32_t    frame_buf;  // +0x10: 0x38400 (24-bit INTRO), 0x25800 (16-bit), 0x1E000 (LOGO), 0x8400 (preview)
    uint32_t    ring_secs;  // +0x14: 0x30 (48 setores de ring buffer)
    uint32_t    has_audio;  // +0x18: 1 = XA-ADPCM habilitado, 0 = somente vídeo
    uint32_t    unknown;    // +0x1C: 1
    uint32_t    volume;     // +0x20: 0x80 (128 = volume máximo)
};
```

> **Regra de ouro ao modificar `.STR`:** o arquivo `.STR` encodado precisa ter **pelo menos `num_frames` quadros válidos** (ideal `num_frames + 4`) e o mesmo `File=1, Channel=1` (`-F 1 -C 1`) + mesma taxa XA (`37800 Hz Stereo` em `INTRO/LOGO/OD/PC/SM/MS`; `18900 Hz Mono` nos 13 prós, `ATVILOGO`, `BAILS01/02`). Para alterar a duração livremente, basta ajustar `num_frames` (`+0x0E`) na entrada correspondente de `0x800C1CB4`.

---

### C. Tabela de Skatistas e Atributos (`SkaterTable[]` em `0x800B6834`)

- **Base:** `0x800B6834` | **Tamanho da entrada:** `0x154` (340 bytes) | **Total:** 20 skatistas (`0..19`).
- **Rotinas que referenciam:** `0x800102FC`, `0x80011134`, `0x80011178`, `0x8002223C`, `0x80022274`, `0x800257B0`, `0x80026650`, `0x80026B1C`.
- **Campos-chave por entrada:**
  - `+0x00`: ponteiro para nome do modelo 3D (`hawk2`, `burnq2`, `glif2`, `mullen`, etc.)
  - `+0x20`: ponteiro para nome exibido (`Tony Hawk`, `Wagner Oliver`, `Francis Paulo`, `Borsato`, `Natan Oliver`, `Joao Paulo`, `Gordao`, etc.)
  - `+0x128`: **array de 10 bytes com os stats iniciais (1..10):** `[Air, Hangtime, Ollie, Speed, Spin, Landing, Switch, Rail Balance, Lip Balance, Manual]`

| Idx | Endereço RAM | Modelo | Nome Atual na ISO | Stats (`+0x128`) |
| :-: | :--- | :--- | :--- | :--- |
| 0 | `0x800B6834` | `hawk2` | Tony Hawk | `[7,5,2,6,8,5,3,3,6,5]` |
| 1 | `0x800B6988` | `burnq2` | Bob Burnquist | `[6,5,5,5,5,3,8,2,7,4]` |
| 2 | `0x800B6ADC` | `cab` | Steve Caballero | `[6,5,5,6,3,5,5,6,5,4]` |
| 3 | `0x800B6C30` | `campb2` | Kareem Campbell | `[7,2,6,5,8,4,5,6,2,5]` |
| 4 | `0x800B6D84` | `glif2` | **Wagner Oliver** | `[7,7,5,6,5,3,4,4,6,3]` |
| 5 | `0x800B6ED8` | `koston` | Eric Koston | `[4,3,7,5,4,4,7,7,3,6]` |
| 6 | `0x800B702C` | `lasek2` | Bucky Lasek | `[7,7,3,6,7,3,5,3,7,2]` |
| 7 | `0x800B7180` | `mullen` | **Francis Paulo** | `[2,2,6,5,8,2,8,7,2,8]` |
| 8 | `0x800B72D4` | `muska2` | **Borsato** | `[4,3,8,6,4,7,5,8,3,2]` |
| 9 | `0x800B7428` | `rynld2` | Andrew Reynolds | `[4,2,8,4,5,7,5,8,4,3]` |
| 10 | `0x800B757C` | `rowley2` | **Natan Oliver** | `[6,2,6,4,5,5,4,8,7,3]` |
| 11 | `0x800B76D0` | `steam2` | Elissa Steamer | `[6,4,5,5,5,4,5,6,5,5]` |
| 12 | `0x800B7824` | `thomas2` | **Joao Paulo** | `[4,3,7,6,4,8,4,7,4,3]` |
| 13–16 | `0x800B7978..0x800B7D74` | `error` | Custom Skater 1..4 | `[5,4,5,5,4,4,4,5,4,5]` |
| 17 | `0x800B7EC8` | `secret1` | **Gordao** (Officer Dick) | `[6,6,5,7,5,4,5,4,4,4]` |
| 18 | `0x800B801C` | `secret2` | Private Carrera | `[5,5,4,5,4,4,4,6,6,7]` |
| 19 | `0x800B8170` | `secret3` | Spider-Man | `[7,7,5,5,5,4,4,6,3,4]` |

---

### D. Tabela de Fases (`LevelTable[]` em `0x800B8444`)

- **Base:** `0x800B8444` | **Tamanho da entrada:** `0x174` (372 bytes) | **Total:** 11 entradas (`0..10`).
- **Rotinas que referenciam:** `0x8001F9A0`, `0x80022D5C`, `0x80022DC0`, `0x80024354`, `0x80024570`, `0x8002472C`, `0x80024BF8`, `0x80024FC4`.
- **Entradas:** `[0]` The Hangar (`hangar`) | `[1]` School II (`school2`) | `[2]` Marseille (`mar`, competition=1) | `[3]` NY City (`ny`) | `[4]` Venice Beach (`venice`) | `[5]` SkateStreet (`ss`, competition=1) | `[6]` Philadelphia (`philly`) | `[7]` The Bullring (`bullring`, competition=1) | `[8]` Chopper Drop (`b1`) | `[9]` Skate Heaven (`heaven`) | `[10]` Custom Park (`sked`).

---

### E. Trilha Sonora (`COMPILED.XA`) e Controle de Músicas

- **String de busca CD:** `0x800D6184` (`"\COMPILED.XA;1"`), referenciada pelo player XA em **`0x80038974`**.
- **Tabela de comprimentos XA em setores-por-canal:** **`0x800BA4F4`** (referenciada em `0x80038AEC` e `0x80038CBC`). Cada canal em `COMPILED.XA` (`8` canais intercalados, `37800 Hz Stereo 4-bit`) toca a `18,75` setores/segundo (`150 / 8`), portanto `valor / 18.75 = duração em segundos`.
- **Títulos e créditos das músicas:** ficam dentro de `CD.WAD` (em torno de `0x00967800..0x00969000`, usados pelos créditos/menu de opções).

---

### F. Tabela Mestra de Strings / Tradução (`StringTable[]`) e Cheats

- **Base da `StringTable[]`:** `0x800BF2E0 .. 0x800C0888` (**1.387 ponteiros `const char*`**).
- **Rotinas de lookup de texto:** `0x80038B2C`, `0x80067DA0`, `0x80067E84`, `0x800680B8`, `0x8006840C`, `0x80068454`.
- **Vantagem para tradução PT-BR limpa:** em vez de ficar preso ao comprimento da string original em inglês, basta apontar o ponteiro correspondente em `StringTable[]` para uma nova string em espaço livre (ou área estendida do executável).
- **Tabela de Cheats na `StringTable[]` (`0x800C028C..0x800C02D4`):** referenciada pelo handler de menu de cheats em **`0x80026C48`** (`Perfect balance`, `Always special`, `STUD`, `Weight`, `Wireframe`, `Slow-Nic`, `Cabecao!`, `Crianca`, `Sim mode`, `Smooth`, `Big board`, `High levels`, `Wide levels`, `Moon physics`, `Disco mode`, `Level flip`, `McSqueeb`, `Spider-Man`, `Officer Dick`).
- **Timer / Relógio:** rotina com constante `60000` (`0xEA60`) em **`0x800833E8`** e ponto já patcheado `120 → 300` em **`0x80016848`**.

---

### G. Mapa Completo de Overlays Relocáveis (`.BIN` + `.REL`) e Pacotes `.PRE` em `CD.WAD`

Parte significativa da lógica de menus e edição **não está em `SLUS_010.66`** — reside nos **15 overlays MIPS relocáveis** dentro de `CD.WAD` (cada `.BIN` tem seu par `.REL` imediatamente no índice seguinte de `CD.HED`):

| Overlay `.BIN` | Índice `CD.HED` | Tamanho | Função / Tela | Pacote `.PRE` Associado |
| :--- | :-: | :-: | :--- | :--- |
| `credits.bin` | 23 | 10.452 B | Tela de créditos | — |
| `mainmenu.bin` | 25 | 14.416 B | Menu principal | `mainmenu.pre` (idx 43) |
| `cresave.bin` | 27 | 11.896 B | Salvar/carregar skatista custom | — |
| `cresel.bin` | 29 | 16.008 B | Seleção de skatista custom | `cresel.pre` (idx 46) |
| `handicap.bin` | 31 | 12.656 B | Tela de handicap multiplayer | — |
| `levelsel.bin` | 33 | 24.012 B | Seleção de fases (e previews `.STR`) | `levelsel.pre` (idx 47) |
| `multisel.bin` | 35 | 11.076 B | Seleção de modo 2 jogadores | `multisel.pre` (idx 44) |
| `options.bin` | 37 | 46.708 B | Opções, áudio, trilha sonora, cheats | `options.pre` (idx 45) |
| `equipsel.bin` | 39 | 26.824 B | Seleção de skate / decks | `equipsel.pre` (idx 48) + `eqlogos.pre` (49) |
| `edmod.bin` | 41 | 99.052 B | **Park Editor** (lógica completa!) | — |
| `carsel.bin` | 50 | 11.348 B | Seleção de modo carreira | `carsel.pre` (idx 52) |
| `statedit.bin` | 53 | 18.328 B | Edição de stats do skatista | `statedit.pre` (idx 55) |
| `tricksel.bin` | 57 | 26.748 B | Edição/compra de manobras | `tricksel.pre` (idx 59) |
| `playsel.bin` | 61 | 31.640 B | Seleção de skatista (roster) | `player.pre` (idx 60) + `player2.pre` (63) |
| `creedit.bin` | 67 | 52.672 B | **Create-a-Skater** (editor completo!) | `create.pre` (idx 69) |
| — | 15 | 32.332 B | HUD / painel de jogo (`time.fnt`, etc.) | `panel.pre` (idx 15) |
