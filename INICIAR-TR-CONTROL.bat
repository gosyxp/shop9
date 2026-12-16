@echo off
setlocal EnableExtensions
cd /d "%~dp0"

if not exist "package.json" (
  echo Erro: execute este arquivo na pasta do projeto TR CONTROL.
  pause
  exit /b 1
)
if not exist "node_modules\next\package.json" (
  echo Erro: dependencias ausentes. Execute npm ci nesta pasta antes de iniciar.
  pause
  exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
  echo Erro: Node.js nao foi encontrado no PATH. Instale a versao 24.10 ou superior.
  pause
  exit /b 1
)
where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo Erro: npm nao foi encontrado no PATH.
  pause
  exit /b 1
)
node -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>24||major===24&&minor>=10?0:1)"
if errorlevel 1 (
  echo Erro: este projeto exige Node.js 24.10 ou superior.
  pause
  exit /b 1
)

powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue) { exit 1 }" >nul 2>&1
if errorlevel 1 (
  echo A porta 3000 ja esta em uso. Feche o outro programa e tente novamente.
  pause
  exit /b 1
)

echo Iniciando o TR Control em modo de demonstracao local...
start "TR Control - Servidor de demonstracao" /D "%~dp0" "%ComSpec%" /k "npm run demo"

echo Aguardando o servidor responder em http://127.0.0.1:3000/app
for /L %%I in (1,1,60) do (
  powershell -NoProfile -Command "try { $r=Invoke-WebRequest -Uri 'http://127.0.0.1:3000/app' -UseBasicParsing -MaximumRedirection 5 -TimeoutSec 3; if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400) { exit 0 }; exit 1 } catch { exit 1 }" >nul 2>&1
  if not errorlevel 1 goto ABRIR
  timeout /t 2 /nobreak >nul
)

echo O servidor nao respondeu. Veja o erro na janela "TR Control - Servidor de demonstracao".
pause
exit /b 1

:ABRIR
start "" "http://127.0.0.1:3000/app"
echo TR Control aberto no navegador padrao do Windows.
echo Deixe a janela do servidor aberta enquanto estiver usando a demonstracao.
exit /b 0
