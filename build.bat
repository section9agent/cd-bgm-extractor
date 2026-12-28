@echo off
rem Builds the Windows app. Double-click this file, or run it from a command prompt.
rem "build.bat nopause" skips the "press any key" at the end.
setlocal
cd /d "%~dp0"
title Building CD-BGM Extractor

node -v >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org
  echo then run this file again.
  goto fail
)
node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]*100+v[1]>=2212?0:1)"
if errorlevel 1 (
  echo Your Node.js is too old. This needs version 22.12 or newer, from https://nodejs.org
  goto fail
)

echo Step 1 of 2: getting the parts it needs...
call npm ci --no-fund --no-audit
if errorlevel 1 goto fail

echo Step 2 of 2: building the app. The first time downloads Electron, over 100 MB...
node build.js win32
if errorlevel 1 goto fail

echo.
echo Finished. Open this folder and run "CD-BGM Extractor.exe":
echo   %~dp0dist\CD-BGM Extractor-win32-x64
if /i not "%~1"=="nopause" (
  start "" explorer "%~dp0dist\CD-BGM Extractor-win32-x64"
  pause
)
exit /b 0

:fail
echo.
echo The build did not finish. The reason should be just above.
if /i not "%~1"=="nopause" pause
exit /b 1
