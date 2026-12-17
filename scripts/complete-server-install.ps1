param(
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$PackageRoot
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$HttpPort = [int]$config.HttpPort
if ($config.TestRoot -ne $root -or $config.PgBin -ne (Join-Path $package 'postgres\bin') -or
    $HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Instância incompatível com este pacote.' }

$serviceScript = Join-Path $PSScriptRoot 'service-windows.ps1'
$appService = Get-Service -Name 'TRControlApp' -ErrorAction SilentlyContinue
$dbService = Get-Service -Name 'TRControlPostgres' -ErrorAction SilentlyContinue
if (-not $appService -and -not $dbService) {
  & $serviceScript -Action install -InstanceRoot $root -PackageRoot $package -HttpPort $HttpPort
} elseif (-not $appService -or -not $dbService) {
  throw 'Registro parcial dos serviços. Confira a instalação antes de prosseguir.'
}
& $serviceScript -Action start -InstanceRoot $root -PackageRoot $package -HttpPort $HttpPort
$health = $null
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 2
    if ($health.server -eq 'available' -and $health.database -eq 'available') { break }
  } catch { }
  Start-Sleep -Seconds 1
}
if ($health.server -ne 'available' -or $health.database -ne 'available') { throw 'Serviços não ficaram saudáveis.' }
Write-Output "TR Control Server instalado em http://127.0.0.1:$HttpPort/login"
