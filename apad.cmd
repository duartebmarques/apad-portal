@echo off
rem APAD on Windows - run "apad.cmd" without arguments for the list of commands. This file only finds Bun (or, for
rem "apad.cmd open", lets tools\bootstrap-bun.ps1 offer to download it); everything else is server\cli.ts (R11).
setlocal
set "APAD_DIR=%~dp0"
set "BUN="
if exist "%APAD_DIR%runtime\bun.exe" set "BUN=%APAD_DIR%runtime\bun.exe"
if not defined BUN for %%B in (bun.exe) do if not "%%~$PATH:B"=="" set "BUN=%%~$PATH:B"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if defined BUN goto run
if /i not "%~1"=="open" (
  echo apad: FAIL - Bun not found ^(looked in runtime\bun.exe, PATH, %%USERPROFILE%%\.bun\bin^). Double-click "Start APAD ^(Windows^)" to download it, or copy bun.exe into the runtime folder.
  exit /b 1
)
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%APAD_DIR%tools\bootstrap-bun.ps1"
if errorlevel 1 exit /b 1
set "BUN=%APAD_DIR%runtime\bun.exe"
:run
"%BUN%" "%APAD_DIR%server\cli.ts" %*
exit /b %errorlevel%
