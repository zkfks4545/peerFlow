@echo off
if /i "%~1"=="--no-pause" (
  call "%~dp0setup.cmd" --demo --no-pause
) else (
  call "%~dp0setup.cmd" --demo
)
exit /b %ERRORLEVEL%
