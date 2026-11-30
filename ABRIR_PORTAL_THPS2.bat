@echo off
title THPS2 PSX Mod (SLUS-01066) - Portal Web & Console PS1 WASM
cd /d "%~dp0"
echo Iniciando servidor local + Wi-Fi LAN do Portal Enciclopedico THPS2 PSX Mod...
node tools\serve_web.js --lan --open --port=8765
pause
