param(
  [ValidateSet('Inspect','ServiceTest','OfflineProbe')][string]$Action = 'Inspect',
  [ValidateSet('r14','r15')][string]$ReleaseTag = 'r14',
  [string]$ReleaseRoot,
  [string]$PackageRoot,
  [string]$InstanceRoot,
  [string]$EvidenceDir,
  [int]$HttpPort = 3107,
  [int]$MaximumMinutes = 10,
  [switch]$DisposableEnvironment
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$release = if ($ReleaseRoot) { (Resolve-Path -LiteralPath $ReleaseRoot).Path }
  else { (Resolve-Path -LiteralPath (Join-Path $workspace 'dist\releases\0.1.0-alpha')).Path }
if (-not $PackageRoot) { $PackageRoot = Join-Path $release "Portable\tr-control-server-portable-0.1.0-alpha-$ReleaseTag" }
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$manifest = Join-Path $package 'package-files.sha256.json'
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) { throw 'Pacote portátil sem manifesto de integridade.' }
if (-not $EvidenceDir) {
  if ($Action -ne 'Inspect') { throw 'Informe -EvidenceDir absoluto e novo para ações administrativas.' }
  $EvidenceDir = Join-Path $workspace ('.local-demo\master-preflight-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
}
$evidence = [IO.Path]::GetFullPath($EvidenceDir)
if (-not [IO.Path]::IsPathRooted($EvidenceDir) -or (Test-Path -LiteralPath $evidence)) {
  throw 'EvidenceDir deve ser absoluto e novo; evidências anteriores são preservadas.'
}
if ($HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Porta HTTP inválida.' }

function Test-Elevated {
  $principal = [Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}
function Confirm-IsolatedAction([string]$label) {
  & (Join-Path $PSScriptRoot 'verify-server-package.ps1') -PackageRoot $package | Out-Null
  if (-not $DisposableEnvironment) {
    throw 'Ação administrativa exige -DisposableEnvironment em VM ou equipamento de homologação autorizado.'
  }
  if (-not (Test-Elevated)) { throw 'Abra o Windows PowerShell como administrador na VM de homologação.' }
  if (-not $InstanceRoot) { throw 'Informe -InstanceRoot de uma instância sintética já provisionada.' }
  $script:instance = (Resolve-Path -LiteralPath $InstanceRoot).Path
  if ($script:instance.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'A instância PostgreSQL ativa não pode ficar dentro do workspace/OneDrive.'
  }
  $choice = Read-Host "Digite AUTORIZO $label para confirmar a ação nesta VM descartável"
  if ($choice -cne "AUTORIZO $label") { throw 'Ação não confirmada; nenhum serviço ou regra foi alterado.' }
}

if ($Action -eq 'Inspect') {
  & (Join-Path $PSScriptRoot 'verify-server-package.ps1') -PackageRoot $package | Out-Null
  $sumFile = Join-Path $release "Checksums\SHA256SUMS-$ReleaseTag.txt"
  $checked = 0
  foreach ($line in Get-Content -LiteralPath $sumFile) {
    if ($line -cnotmatch '^([0-9a-f]{64})  (.+)$') { throw "Manifesto de entrega $ReleaseTag inválido." }
    $expected = $Matches[1]
    $target = Join-Path $release $Matches[2]
    if (-not (Test-Path -LiteralPath $target -PathType Leaf) -or
        (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) {
      throw "Entrega $ReleaseTag ausente ou divergente: $target"
    }
    $checked++
  }
  $status = [ordered]@{
    checkedUtc = (Get-Date).ToUniversalTime().ToString('o')
    action = 'Inspect'
    computer = $env:COMPUTERNAME
    elevated = Test-Elevated
    packageRoot = $package
    packageFiles = @(Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).Count
    releaseFilesVerified = $checked
    nodeVersion = (& (Join-Path $package 'runtime\node.exe') --version)
    postgresVersion = (& (Join-Path $package 'postgres\bin\postgres.exe') --version)
    freeBytesOnPackageVolume = ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($package))).AvailableFreeSpace
    privateIpv4 = @()
    installerSignatures = @()
    services = @(@('TRControlPostgres','TRControlApp') | ForEach-Object {
      $service = Get-Service -Name $_ -ErrorAction SilentlyContinue
      [pscustomobject]@{ name = $_; state = if ($service) { [string]$service.Status } else { 'not-installed' } }
    })
    lan = 'not-configured'
    localHealth = 'not-checked'
    instanceRoot = $null
    note = 'Leitura e hashes não homologam instalação limpa, LAN física, offline, reboot ou venda.'
  }
  $addresses = & (Join-Path $package 'runtime\node.exe') -e "const os=require('os');console.log(JSON.stringify(Object.entries(os.networkInterfaces()).flatMap(([name,items])=>(items||[]).filter(i=>i.family==='IPv4'&&!i.internal).map(i=>({name,address:i.address}))).filter(i=>/^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(i.address))))"
  if ($LASTEXITCODE -ne 0) { throw 'Inventário de interfaces locais falhou.' }
  $status.privateIpv4 = @($addresses | ConvertFrom-Json)
  $status.installerSignatures = @(@("Server\TR-Control-Server-Setup-0.1.0-alpha-$ReleaseTag.exe",
    "Terminal\TR-Control-Terminal-Setup-0.1.0-alpha-$ReleaseTag.exe") | ForEach-Object {
      $file = Join-Path $release $_
      [pscustomobject]@{ file = $_; status = [string](Get-AuthenticodeSignature -LiteralPath $file).Status }
    })
  if ($InstanceRoot) {
    $instance = (Resolve-Path -LiteralPath $InstanceRoot).Path
    $status.instanceRoot = $instance
    $lanFile = Join-Path $instance 'lan.json'
    if (Test-Path -LiteralPath $lanFile) {
      $lan = Get-Content -LiteralPath $lanFile -Raw | ConvertFrom-Json
      $status.lan = [pscustomobject]@{
        bindAddress = $lan.bindAddress; hostname = $lan.hostname; port = $lan.port
        certificatePresent = if ($lan.certificateFile) { Test-Path -LiteralPath $lan.certificateFile } else { $false }
        registryPresent = if ($lan.registryFile) { Test-Path -LiteralPath $lan.registryFile } else { $false }
      }
    }
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 3
      $status.localHealth = [pscustomobject]@{ server = $health.server; database = $health.database }
    } catch { $status.localHealth = 'unavailable' }
  }
  New-Item -ItemType Directory -Path $evidence | Out-Null
  $status | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath (Join-Path $evidence 'master-preflight.json') -Encoding UTF8
  Write-Output "Pré voo concluído: $evidence\master-preflight.json"
  Write-Output "Pacote: $($status.packageFiles) arquivos; entregas $ReleaseTag`: $checked hashes válidos."
  return
}

if ($Action -eq 'ServiceTest') {
  Confirm-IsolatedAction 'SERVICOS'
  & (Join-Path $PSScriptRoot 'homolog-service-windows.ps1') -PackageRoot $package `
    -InstanceRoot $instance -EvidenceDir $evidence -HttpPort $HttpPort
  return
}

Confirm-IsolatedAction 'FIREWALL'
Write-Warning 'A sonda bloqueia Node/PostgreSQL do pacote, mas não demonstra isolamento do Terminal, navegador, DNS ou proxy. Gate 08 permanece pendente.'
& (Join-Path $PSScriptRoot 'offline-firewall-probe.ps1') -Action Run -PackageRoot $package `
  -InstanceRoot $instance -EvidenceDir $evidence -HttpPort $HttpPort -MaximumMinutes $MaximumMinutes
