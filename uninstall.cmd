@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24.11+ with npm, then run this command again.
  pause
  exit /b 1
)
node scripts\hub-install.mjs uninstall
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" pause
exit /b %rc%
