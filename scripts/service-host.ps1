param(
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [int]$HttpPort = 3107
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$app = (Resolve-Path -LiteralPath $AppRoot).Path
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw | ConvertFrom-Json
$node = Join-Path (Split-Path $app -Parent) 'runtime\node.exe'
$server = Join-Path $app 'server.js'
$pgIsReady = Join-Path $config.PgBin 'pg_isready.exe'
foreach ($required in @($node, $server, $pgIsReady)) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Componente ausente: $required" }
}
if ($HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Porta HTTP inválida.' }

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  & $pgIsReady -h 127.0.0.1 -p $config.Port -d $config.Database -q
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'PostgreSQL indisponível após 30 segundos.' }

# A versão de serviço usa DPAPI da máquina e ACL restrita à conta LocalService.
$machineSecret = Join-Path $root 'secrets\runtime.machine.dpapi'
if (-not (Test-Path -LiteralPath $machineSecret)) { throw 'Segredo de serviço não provisionado.' }
$protectedBytes = [System.IO.File]::ReadAllBytes($machineSecret)
$clearBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
  $protectedBytes, $null, [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
$password = [System.Text.Encoding]::UTF8.GetString($clearBytes)
[Array]::Clear($clearBytes, 0, $clearBytes.Length)
$env:TR_CONTROL_MODE = 'local'
$env:TR_CONTROL_LOCAL_DATABASE_URL = "postgresql://tr_control_runtime:$password@127.0.0.1:$($config.Port)/$($config.Database)"
$env:TR_CONTROL_BUILD_DIST_DIR = '.next-package'
$env:PORT = [string]$HttpPort
$env:HOSTNAME = '127.0.0.1'
try {
  Set-Location -LiteralPath $app
  $lanConfig = Join-Path $root 'lan.json'
  if (Test-Path -LiteralPath $lanConfig) {
    $lan = Get-Content -LiteralPath $lanConfig -Raw | ConvertFrom-Json
    if ([int]$lan.upstreamPort -ne $HttpPort) { throw 'Porta upstream LAN diverge da porta HTTP do serviço.' }
    & $node (Join-Path $app 'scripts\lan-supervisor.mjs') $server $lanConfig
  } else {
    & $node $server
  }
  throw "Servidor HTTP encerrou com código $LASTEXITCODE."
} finally {
  Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR,Env:PORT,Env:HOSTNAME -ErrorAction SilentlyContinue
}
