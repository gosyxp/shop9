param(
  [Parameter(Mandatory = $true)][string]$PackageRoot,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$EvidenceDir,
  [int]$HttpPort = 3112
)

$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abra o Windows PowerShell como administrador.'
}
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$instance = (Resolve-Path -LiteralPath $InstanceRoot).Path
$evidence = [System.IO.Path]::GetFullPath($EvidenceDir)
if (([System.IO.Path]::GetPathRoot($EvidenceDir)).Length -lt 3 -or (Test-Path -LiteralPath $evidence)) {
  throw 'Escolha um diretório de evidências absoluto e novo.'
}
$script = Join-Path $package 'app\scripts\service-windows.ps1'
if (-not (Test-Path -LiteralPath $script)) { throw 'Controlador de serviços ausente.' }
foreach ($name in @('TRControlPostgres','TRControlApp')) {
  if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
    throw "Serviço $name já existe; nenhum registro foi alterado."
  }
}
New-Item -ItemType Directory -Path $evidence | Out-Null
$result = [ordered]@{
  startedUtc = (Get-Date).ToUniversalTime().ToString('o')
  packageRoot = $package
  instanceRoot = $instance
  httpPort = $HttpPort
  installed = $false
  started = $false
  restarted = $false
  removed = $false
  error = $null
}
function Save-Result {
  $result | ConvertTo-Json -Depth 5 |
    Set-Content -LiteralPath (Join-Path $evidence 'service-homolog.json') -Encoding UTF8
}
function Assert-Healthy {
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 2
      if ($health.server -eq 'available' -and $health.database -eq 'available') { return $health }
    } catch { }
    Start-Sleep -Seconds 1
  }
  throw 'HTTP e PostgreSQL não ficaram saudáveis em 60 segundos.'
}
try {
  & $script -Action install -PackageRoot $package -InstanceRoot $instance -HttpPort $HttpPort
  if (-not (Get-Service -Name 'TRControlPostgres' -ErrorAction SilentlyContinue) -or
      -not (Get-Service -Name 'TRControlApp' -ErrorAction SilentlyContinue)) {
    throw 'Instalação não registrou os dois serviços.'
  }
  $result.installed = $true
  & $script -Action start -PackageRoot $package -InstanceRoot $instance -HttpPort $HttpPort
  $result.healthAfterStart = Assert-Healthy
  $result.started = $true
  $db = Get-CimInstance Win32_Service -Filter "Name='TRControlPostgres'"
  $app = Get-CimInstance Win32_Service -Filter "Name='TRControlApp'"
  $result.services = @(@($db,$app) | ForEach-Object {
    [pscustomobject]@{ name=$_.Name; state=$_.State; startMode=$_.StartMode; startName=$_.StartName; pathName=$_.PathName }
  })
  if ($db.StartMode -ne 'Auto' -or $app.StartMode -ne 'Auto' -or
      $db.StartName -ne 'NT AUTHORITY\LocalService' -or
      $app.StartName -ne 'NT AUTHORITY\LocalService') {
    throw 'Tipo de inicialização ou conta de serviço inesperados.'
  }
  $result.appDependencies = @((Get-Service -Name 'TRControlApp').ServicesDependedOn | Select-Object -ExpandProperty Name)
  if ($result.appDependencies -notcontains 'TRControlPostgres') { throw 'Dependência do PostgreSQL ausente.' }
  $result.pgRecovery = @(sc.exe qfailure TRControlPostgres)
  & $script -Action restart -PackageRoot $package -InstanceRoot $instance -HttpPort $HttpPort
  $result.healthAfterRestart = Assert-Healthy
  $result.restarted = $true
} catch {
  $result.error = $_.Exception.Message
} finally {
  try {
    & $script -Action uninstall -PackageRoot $package -InstanceRoot $instance -HttpPort $HttpPort
    $result.removed = -not (Get-Service -Name 'TRControlPostgres' -ErrorAction SilentlyContinue) -and
      -not (Get-Service -Name 'TRControlApp' -ErrorAction SilentlyContinue)
  } catch {
    $result.cleanupError = $_.Exception.Message
  }
  $result.dataPreserved = Test-Path -LiteralPath (Join-Path $instance 'data\PG_VERSION')
  $result.finishedUtc = (Get-Date).ToUniversalTime().ToString('o')
  Save-Result
}
if ($result.error -or -not $result.installed -or -not $result.started -or
    -not $result.restarted -or -not $result.removed -or -not $result.dataPreserved) {
  throw "Homologação de serviços incompleta. Consulte $evidence\service-homolog.json"
}
Write-Output "Instalação, início, reinício e remoção de serviços aprovados. Evidência: $evidence"
