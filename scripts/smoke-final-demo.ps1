param(
  [string]$AppRoot = (Split-Path $PSScriptRoot -Parent),
  [string]$NodeExe,
  [string]$DataDir,
  [int]$Port = 3167,
  [string]$BuildDir,
  [switch]$Dev,
  [switch]$CheckModules,
  [string]$CaptureDir
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath $AppRoot).Path
if (-not $NodeExe) { $NodeExe = Join-Path $repo 'TR-CONTROL-DEMONSTRACAO/PACOTE-PORTATIL/runtime/node.exe' }
if (-not $DataDir) { $DataDir = Join-Path $repo 'dist/candidates/final-demo-smoke-pgdata' }
if (Test-Path -LiteralPath $DataDir) { throw 'O banco de ensaio já existe; use um novo diretório isolado.' }
$env:TR_CONTROL_DEMO_PORTABLE = '1'
$env:TR_CONTROL_DEMO_DATA_DIR = $DataDir
$env:HOSTNAME = '127.0.0.1'
$env:PORT = [string]$Port
$env:NEXT_PUBLIC_SUPABASE_URL = ''
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = ''
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = ''
$logRoot = Split-Path ([System.IO.Path]::GetFullPath($DataDir)) -Parent
$logName = Split-Path ([System.IO.Path]::GetFullPath($DataDir)) -Leaf
$out = Join-Path $logRoot "$logName.out.log"
$err = Join-Path $logRoot "$logName.err.log"
$args = if ($Dev) { @('node_modules/next/dist/bin/next','dev','--webpack','-H','127.0.0.1','-p',[string]$Port) }
  else { @('server.js') }
if ($BuildDir) { $env:TR_CONTROL_BUILD_DIST_DIR = $BuildDir }
$server = Start-Process -FilePath $NodeExe -ArgumentList $args -WorkingDirectory $repo -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput $out -RedirectStandardError $err
try {
  $uri = "http://127.0.0.1:$Port/app"
  $response = $null
  for ($attempt=0; $attempt -lt 10; $attempt++) {
    try { $response = Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 90 -MaximumRedirection 5; break }
    catch { if ($server.HasExited) { throw "Servidor encerrou: $($_.Exception.Message)" }; Start-Sleep -Seconds 2 }
  }
  if (-not $response) { throw 'Servidor de demonstração não respondeu.' }
  if ($response.StatusCode -ne 200 -or $response.Content.Contains('Não foi possível carregar')) {
    throw "Página inicial inválida: HTTP $($response.StatusCode)"
  }
  Write-Output "APP_HTTP=$($response.StatusCode) BYTES=$($response.RawContentLength)"
  $companies = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/app/companies" -UseBasicParsing -TimeoutSec 60
  Write-Output "COMPANIES_HTTP=$($companies.StatusCode) FOUR_COMPANIES=$($companies.Content.Contains('Mercadinho Horizonte') -and $companies.Content.Contains('Padaria Pão da Casa') -and $companies.Content.Contains('Elétrica Central') -and $companies.Content.Contains('Móveis Aurora'))"
  if ($companies.StatusCode -ne 200 -or -not ($companies.Content.Contains('Mercadinho Horizonte') -and $companies.Content.Contains('Padaria Pão da Casa') -and $companies.Content.Contains('Elétrica Central') -and $companies.Content.Contains('Móveis Aurora'))) {
    throw 'A seleção das quatro empresas não carregou.'
  }
  if ($CheckModules) {
    $routes = @([regex]::Matches($companies.Content,'/app/[0-9a-f-]{36}/[0-9a-f-]{36}') |
      ForEach-Object { $_.Value } | Select-Object -Unique)
    if ($routes.Count -lt 8) { throw "Esperadas oito filiais na seleção; encontradas $($routes.Count)." }
    foreach ($route in $routes) {
      $page = Invoke-WebRequest -Uri "http://127.0.0.1:$Port$route" -UseBasicParsing -TimeoutSec 90
      if ($page.StatusCode -ne 200 -or $page.Content.Contains('NEXT_HTTP_ERROR_FALLBACK') -or $page.Content.Contains('Application error')) {
        throw "Dashboard indisponível: $route"
      }
    }
    Write-Output "DASHBOARDS_HTTP=200 COUNT=$($routes.Count)"
    $base = $routes[0]
    foreach ($module in @('commercial','pos','quotes','orders','products','stock','finance','nfe-imports','products/labels')) {
      $page = Invoke-WebRequest -Uri "http://127.0.0.1:$Port$base/$module" -UseBasicParsing -TimeoutSec 90
      if ($page.StatusCode -ne 200 -or $page.Content.Contains('NEXT_HTTP_ERROR_FALLBACK') -or $page.Content.Contains('Application error') -or
        ($module -eq 'commercial' -and -not $page.Content.Contains('Bom atendimento começa aqui'))) {
        throw "Módulo indisponível: $module"
      }
      Write-Output "MODULE_HTTP=200 NAME=$module"
    }
    if ($CaptureDir) {
      $chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
      if (-not (Test-Path -LiteralPath $chrome)) { throw 'Chrome não está instalado no caminho previsto para capturas.' }
      $captureRoot = [System.IO.Path]::GetFullPath($CaptureDir)
      $profile = Join-Path $logRoot 'chrome-final-demo-capture-profile'
      $views = @(
        @('01-LOGIN','/login'),@('02-PROPRIETARIO',$base),@('03-VENDEDOR',"$base/commercial"),
        @('04-PDV-EXPRESS',"$base/pos"),@('05-PDV-COMERCIAL',"$base/pos?commercial=1"),
        @('06-ORCAMENTOS',"$base/quotes"),@('07-PEDIDOS',"$base/orders"),
        @('08-PRODUTOS',"$base/products"),@('09-ESTOQUE',"$base/stock"),
        @('10-FINANCEIRO',"$base/finance"),@('11-DESPESAS',"$base/finance#pesquisa-despesas"),
        @('12-NOTAS-FISCAIS',"$base/nfe-imports"),@('13-ETIQUETAS',"$base/products/labels")
      )
      foreach ($view in $views) {
        $directory = Join-Path $captureRoot $view[0]
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
        $target = Join-Path $directory 'chrome-1366x768.png'
        $argsChrome = @('--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',
          '--no-default-browser-check','--disable-background-networking',"--user-data-dir=`"$profile`"",
          '--window-size=1366,768','--virtual-time-budget=3500',"--screenshot=`"$target`"",
          "http://127.0.0.1:$Port$($view[1])")
        $capture = Start-Process -FilePath $chrome -ArgumentList $argsChrome -PassThru -Wait -WindowStyle Hidden
        if ($capture.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $target) -or
          (Get-Item -LiteralPath $target).Length -lt 10000) { throw "Captura Chrome falhou: $($view[0])" }
        Write-Output "CAPTURED=$($view[0]) SIZE=1366x768"
      }
      foreach ($view in @(@('02-PROPRIETARIO',$base),@('04-PDV-EXPRESS',"$base/pos"))) {
        $target = Join-Path (Join-Path $captureRoot $view[0]) 'chrome-1920x1080.png'
        $argsChrome = @('--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',
          '--no-default-browser-check','--disable-background-networking',"--user-data-dir=`"$profile`"",
          '--window-size=1920,1080','--virtual-time-budget=3500',"--screenshot=`"$target`"",
          "http://127.0.0.1:$Port$($view[1])")
        $capture = Start-Process -FilePath $chrome -ArgumentList $argsChrome -PassThru -Wait -WindowStyle Hidden
        if ($capture.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $target) -or
          (Get-Item -LiteralPath $target).Length -lt 10000) { throw "Captura Chrome falhou: $($view[0]) 1920" }
        Write-Output "CAPTURED=$($view[0]) SIZE=1920x1080"
      }
    }
  }
  $serverErrors = Get-Content -LiteralPath $err -Raw -ErrorAction SilentlyContinue
  if ($serverErrors -match 'TypeError:|NEXT_HTTP_ERROR_FALLBACK|Application error') {
    throw 'O servidor registrou falha durante a conferência HTTP.'
  }
} finally {
  if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force }
  Get-Content -LiteralPath $err -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "SERVER_ERR: $_" }
}
