@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "PF_NODE=node.exe"
where.exe node.exe >nul 2>nul
if errorlevel 1 set "PF_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "dist\mcp\server.js" goto build
if not exist "node_modules\@modelcontextprotocol\sdk" goto build
"%PF_NODE%" scripts\demo.mjs
set "RC=%ERRORLEVEL%"
goto end
:build
echo Follow README.md to install dependencies and build PeerFlow.
set "RC=1"
:end
popd
if /i not "%~1"=="--no-pause" pause
exit /b %RC%
