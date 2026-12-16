param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'stop', 'restart', 'status', 'diagnose', 'backup')][string]$Action,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [string]$AppRoot = (Split-Path $PSScriptRoot -Parent),
  [string]$BuildDir = '.next',
  [int]$HttpPort = 3107,
  [string]$BackupDir
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$app = (Resolve-Path -LiteralPath $AppRoot).Path
$next = Join-Path $app 'node_modules\next\dist\bin\next'
$standalone = Join-Path $app 'server.js'
$lanConfig = Join-Path $root 'lan.json'
$supervisor = Join-Path $app 'scripts\lan-supervisor.mjs'
$lanEnabled = Test-Path -LiteralPath $lanConfig
$entrypoint = if ($lanEnabled) { $supervisor } elseif (Test-Path -LiteralPath $standalone) { $standalone } else { $next }
if ($lanEnabled) {
  if (-not (Test-Path -LiteralPath $standalone)) { throw 'LAN exige build standalone do servidor.' }
  $lan = Get-Content -LiteralPath $lanConfig -Raw | ConvertFrom-Json
  if ([int]$lan.upstreamPort -ne $HttpPort) { throw 'Porta upstream LAN diverge da porta HTTP configurada.' }
}
$bundledNode = Join-Path (Split-Path $app -Parent) 'runtime\node.exe'
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw | ConvertFrom-Json
$bin = (Resolve-Path -LiteralPath $config.PgBin).Path
$runDir = Join-Path $root 'run'
$logDir = Join-Path $root 'logs'
$pidFile = Join-Path $runDir 'next.pid'
$pgctl = Join-Path $bin 'pg_ctl.exe'
if ($HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Porta HTTP inválida.' }
if (-not (Test-Path -LiteralPath $pgctl)) { throw 'pg_ctl ausente.' }

function Pg-Running {
  & $pgctl -D (Join-Path $root 'data') status *> $null
  return $LASTEXITCODE -eq 0
}
function Web-Running {
  try {
    $response = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 2
    return $response.server -eq 'available' -and $response.database -eq 'available'
  } catch { return $false }
}
function Start-Server {
  New-Item -ItemType Directory -Path $runDir, $logDir -Force | Out-Null
  if (-not (Pg-Running)) {
    & $pgctl -D (Join-Path $root 'data') -l (Join-Path $logDir 'postgres.log') -o "-h 127.0.0.1 -p $($config.Port)" -w start
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL não iniciou.' }
  }
  if (Web-Running) {
    if ($lanEnabled) {
      $runningPid = if (Test-Path -LiteralPath $pidFile) { (Get-Content -LiteralPath $pidFile -Raw).Trim() } else { '' }
      $runningProcess = if ($runningPid -match '^\d+$') { Get-CimInstance Win32_Process -Filter "ProcessId=$runningPid" -ErrorAction SilentlyContinue } else { $null }
      if (-not $runningProcess -or -not $runningProcess.CommandLine.Contains($supervisor)) {
        throw 'HTTP loopback já ativo sem o supervisor LAN. Pare a instância antes de habilitar LAN.'
      }
    }
    Write-Output 'Servidor HTTP já disponível.'; return
  }
  if (-not (Test-Path -LiteralPath (Join-Path $app $BuildDir))) { throw 'Build de produção não encontrado.' }
  $node = if (Test-Path -LiteralPath $bundledNode) { $bundledNode } else { (Get-Command node -ErrorAction Stop).Source }
  if (-not (Test-Path -LiteralPath $entrypoint)) { throw 'Servidor Next.js não encontrado no aplicativo.' }
  $secret = Get-Content -LiteralPath (Join-Path $root 'secrets\runtime.dpapi') -Raw | ConvertTo-SecureString
  $password = [System.Net.NetworkCredential]::new('', $secret).Password
  $env:TR_CONTROL_MODE = 'local'
  $env:TR_CONTROL_LOCAL_DATABASE_URL = "postgresql://tr_control_runtime:$password@127.0.0.1:$($config.Port)/$($config.Database)"
  $env:TR_CONTROL_BUILD_DIST_DIR = $BuildDir
  $env:PORT = [string]$HttpPort
  $env:HOSTNAME = '127.0.0.1'
  try {
    $arguments = if ($lanEnabled) { @("`"$supervisor`"", "`"$standalone`"", "`"$lanConfig`"") }
      elseif ($entrypoint -eq $standalone) { @("`"$standalone`"") }
      else { @("`"$next`"", 'start', '-H', '127.0.0.1', '-p', [string]$HttpPort) }
    $process = Start-Process -FilePath $node -ArgumentList $arguments `
      -WorkingDirectory $app -PassThru -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $logDir 'next.out.log') -RedirectStandardError (Join-Path $logDir 'next.err.log')
    [string]$process.Id | Set-Content -LiteralPath $pidFile
  } finally {
    Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR,Env:PORT,Env:HOSTNAME -ErrorAction SilentlyContinue
  }
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if (Web-Running) { Write-Output "Servidor ativo em http://127.0.0.1:$HttpPort (PID $($process.Id))."; return }
    if ($process.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  throw "Servidor HTTP não ficou saudável; consulte $logDir."
}
function Stop-Server {
  if (Test-Path -LiteralPath $pidFile) {
    $serverPid = [int](Get-Content -LiteralPath $pidFile -Raw).Trim()
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid" -ErrorAction SilentlyContinue
    $commandLine = [string]$process.CommandLine
    $isStandalone = $process -and $commandLine.Contains($standalone)
    $isSupervisor = $process -and $commandLine.Contains($supervisor)
    $isNext = $process -and $commandLine.Contains($next) -and $commandLine -match '["\s]start\s'
    $isLocalPreview = $false
    if ($process -and -not $commandLine -and $HttpPort -eq 3121 -and $process.Name -eq 'node.exe') {
      $isLocalPreview = @(netstat -ano -p tcp | Where-Object {
        $_ -match "^\s*TCP\s+\S+:$HttpPort\s+\S+:0\s+\S+\s+$serverPid\s*$"
      }).Count -gt 0
    }
    if ($isStandalone -or $isSupervisor -or $isNext -or $isLocalPreview) {
      if ($isSupervisor) {
        $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$serverPid" -ErrorAction SilentlyContinue |
          Where-Object { $_.CommandLine -and $_.CommandLine.Contains($standalone) })
        foreach ($child in $children) { Stop-Process -Id $child.ProcessId -Force }
        Start-Sleep -Milliseconds 500
      }
      if (Get-Process -Id $serverPid -ErrorAction SilentlyContinue) { Stop-Process -Id $serverPid -Force }
      Write-Output "Servidor HTTP parado (PID $serverPid)."
    } elseif ($process) { throw 'PID registrado pertence a outro processo ou não pôde ser identificado; parada recusada.' }
    Remove-Item -LiteralPath $pidFile -Force
  }
  if (Pg-Running) {
    & $pgctl -D (Join-Path $root 'data') -m fast -w stop
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL não parou.' }
    Write-Output 'PostgreSQL parado.'
  }
}

switch ($Action) {
  start { Start-Server }
  stop { Stop-Server }
  restart { Stop-Server; Start-Server }
  status { Write-Output "PostgreSQL: $(if(Pg-Running){'ativo'}else{'parado'})"; Write-Output "Servidor HTTP: $(if(Web-Running){'ativo'}else{'indisponível'})" }
  diagnose {
    Write-Output "Instância: $root"
    Write-Output "Hostname: $env:COMPUTERNAME"
    Write-Output "Banco: $($config.Database) em 127.0.0.1:$($config.Port)"
    Write-Output "Aplicativo: http://127.0.0.1:$HttpPort"
    Write-Output "Build: $BuildDir"
    Write-Output "Espaço livre (GB): $([math]::Round((Get-PSDrive -Name ([System.IO.Path]::GetPathRoot($root)[0])).Free / 1GB, 1))"
    Write-Output "PostgreSQL: $(if(Pg-Running){'ativo'}else{'parado'})"
    Write-Output "Servidor HTTP: $(if(Web-Running){'ativo'}else{'indisponível'})"
  }
  backup {
    if (-not $BackupDir) { throw 'Informe -BackupDir.' }
    & (Join-Path $PSScriptRoot 'backup-native.ps1') -InstanceRoot $root -BackupDir $BackupDir
  }
}
