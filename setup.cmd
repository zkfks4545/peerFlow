@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "PF_NODE=node.exe"
where.exe node.exe >nul 2>nul
if not errorlevel 1 goto run
set "PF_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%PF_NODE%" goto run
echo Install Node.js 24.11+ with npm and Git, then run setup.cmd again.
set "RC=1"
goto end
:run
if /i "%~1"=="--demo" (
  "%PF_NODE%" scripts\setup.mjs --demo
) else (
  "%PF_NODE%" scripts\setup.mjs
)
set "RC=%ERRORLEVEL%"
:end
popd
if /i not "%~1"=="--no-pause" if /i not "%~2"=="--no-pause" pause
exit /b %RC%
