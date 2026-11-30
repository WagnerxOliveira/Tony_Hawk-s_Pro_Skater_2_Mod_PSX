# Regras Operacionais Permanentes — Projeto THPS2 PSX Mod (`SLUS-01066`)

## 1. Automação Obrigatória de Build, Patch `.xdelta`, Git e Release (Responsabilidade do Agente)

Sempre que **qualquer arquivo do jogo, asset, script de modding ou documentação** for modificado neste workspace (`SLUS_010.66`, `CD.HED`, `CD.WAD`, `.PRE`, `tricks.bin`, `.TRG`, `.BMP`, `.FNT`, `.VAB`, `COMPILED.XA`, `.STR`, `BMX\*`, `tools\*`, `docs\*`):

- **NUNCA** peça ao usuário para rodar o comando de build/sync/release manualmente — **o próprio agente deve executá-lo automaticamente** ao finalizar as modificações:
  ```powershell
  node tools/sync_and_release.js "<descrição técnica clara da alteração>"
  ```
- Esse comando executa de ponta a ponta:
  1. Recompila `build/THPS2_MOD.bin` + `build/THPS2_MOD.cue` via `tools/build_iso.js` (preservando a ordem exata de LBAs Redump 48/48 e os 16 setores de licença NTSC-U).
  2. Gera e valida (round-trip SHA-256) `build/THPS2_MOD_NTSC-U.xdelta` contra `bin_cue_originais_do_jogo\Tony Hawk's Pro Skater 2.bin` via `tools/create_patch.js`.
  3. Regenera todos os 9 mapas técnicos `Docs/MAPA_01..09_*.md` via `tools/generate_all_docs.js`.
  4. Sincroniza `Scripts/`, `Docs/` e `README.md` para `repo/`, realiza `git add`, `git commit` e `git push origin main` em `WagnerxOliveira/Tony_Hawk-s_Pro_Skater_2_Mod_PSX`.
  5. Atualiza automaticamente (`--clobber`) na Release pública `v2.0-mod-patch-e-toolkit` os arquivos `THPS2_MOD_NTSC-U.xdelta`, `THPS2_MOD_Patcher_e_Guia.zip` e `THPS2_PSX_Modding_Toolkit_and_Docs.zip`.
- Se apenas documentação ou scripts forem alterados (sem tocar nos binários do jogo), ainda assim rode `node tools/sync_and_release.js --skip-build --skip-patch "<descrição>"` para manter `origin/main` e a Release sempre sincronizados.

## 2. Invariantes Técnicas Críticas (PS1 / THPS2 `SLUS-01066`)

- **Política de Releases Públicas:** **NUNCA** suba imagens completas comerciais (`.bin`/`.cue`) ou ativos proprietários originais para o GitHub ou GitHub Releases. Distribua exclusivamente o patch delta `.xdelta` verificado, o aplicador/guia, scripts open-source e documentação técnica.
- **Integridade de Backups:** antes de alterar qualquer arquivo original pela primeira vez, garanta cópia preservada em `originals_backup\`.
- **Alerta de Binário Corrompido:** **NUNCA** utilize `thps2_extract.rep\SLUS_010.66.bak` (contém instrução MIPS inválida `0x0000FFF8` em `RAM 0x8005F320`).
- **Formato `CD.HED` / `CD.WAD` / `.PRE`:** utilize sempre `tools/thps2_wad.js` (algoritmo hash Neversoft `0x80053F10`: `tolower` + `rol32` + `0xEDB88320`, alinhamento de 2048 B por entrada e 1 setor reservado para arquivos de 0 bytes).
- **Formato de Vídeos `.STR`:** utilize sempre `tools/replace_videos.js` / `tools/psx_media.js` preservando `File=1, Channel=1` (`-F 1 -C 1 -X`), taxa XA original (`37800 Hz Stereo` em `INTRO/LOGO/OD/PC/SM/MS` e `18900 Hz Mono` nos demais), `encodedFrames >= num_frames` em `g_MovieTable @ 0x800C1CB4` e tamanho exato em setores/bytes.
- **Ambiente Local:** use `node` (Node.js está no PATH; Python não está instalado) e os binários portáteis em `tools\bin\` (`mkpsxiso`, `dumpsxiso`, `psxavenc`, `ffmpeg`, `ffprobe`, `xdelta3`).
