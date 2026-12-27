@echo off
rem Nova IDE - set up to run from source on Windows (npm install, then npm start).
rem Works behind antivirus / company proxies that re-sign HTTPS: Node uses the Windows certificate store
rem (--use-system-ca), and Electron itself is unpacked from .cache\electron-v<version>-win32-x64.zip when it is
rem there, else downloaded with PowerShell (which trusts the Windows store too).
setlocal
cd /d "%~dp0"
set "NODE_OPTIONS=--use-system-ca"
set "ELECTRON_SKIP_BINARY_DOWNLOAD=1"
echo [1/3] npm install ...
call npm install
if errorlevel 1 (
  echo.
  echo npm install failed. If the error is about certificates, ask your IT for the company root certificate and run:
  echo   set NODE_EXTRA_CA_CERTS=C:\path\to\company-root.cer
  echo and then this script again.
  exit /b 1
)
for /f "usebackq delims=" %%v in (`node -p "require('./node_modules/electron/package.json').version"`) do set "EV=%%v"
if exist "node_modules\electron\dist\electron.exe" if exist "node_modules\electron\path.txt" goto ready
set "ZIP=electron-v%EV%-win32-x64.zip"
if not exist ".cache\%ZIP%" (
  echo [2/3] downloading Electron %EV% ...
  if not exist .cache mkdir .cache
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/electron/electron/releases/download/v%EV%/%ZIP%' -OutFile '.cache\%ZIP%'"
  if errorlevel 1 ( echo Could not download Electron. Put %ZIP% into the .cache folder and run this again. & exit /b 1 )
) else echo [2/3] using .cache\%ZIP%
echo [3/3] unpacking Electron ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Force '.cache\%ZIP%' 'node_modules\electron\dist'"
if errorlevel 1 exit /b 1
<nul set /p "=electron.exe" > node_modules\electron\path.txt
:ready
echo.
echo Ready. Start Nova IDE with:  npm start
endlocal
