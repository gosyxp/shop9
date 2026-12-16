param(
  [ValidateSet('Inspect','ServiceTest','OfflineProbe')][string]$Action,
  [string]$InstanceRoot,
  [string]$ReleaseRoot,
  [string]$EvidenceDir,
  [int]$HttpPort = 3116
)

$ErrorActionPreference = 'Stop'
if (-not $ReleaseRoot) {
  $fromWorkspace = Join-Path (Split-Path $PSScriptRoot -Parent) 'dist\releases\0.1.0-alpha'
  $fromBundle = Join-Path (Split-Path $PSScriptRoot -Parent) '..'
  if (Test-Path -LiteralPath (Join-Path $fromWorkspace 'Checksums')) { $ReleaseRoot = $fromWorkspace }
  elseif (Test-Path -LiteralPath (Join-Path $fromBundle 'Checksums')) { $ReleaseRoot = $fromBundle }
  else { throw 'Entrega Alpha r15 não encontrada. Mantenha o assistente junto à pasta da distribuição.' }
}
$release = (Resolve-Path -LiteralPath $ReleaseRoot).Path
$package = Join-Path $release 'Portable\tr-control-server-portable-0.1.0-alpha-r15'
$master = Join-Path $PSScriptRoot 'master-homologation.ps1'
if (-not (Test-Path -LiteralPath $master -PathType Leaf)) { throw 'Controlador de homologação ausente.' }
if (-not $Action) {
  Write-Host 'TR Control Alpha r15 — homologação em ambiente descartável'
  Write-Host '1. Conferir pacotes e requisitos (somente leitura)'
  Write-Host '2. Ensaiar serviços Windows na VM (instala e remove registros de teste)'
  Write-Host '3. Sonda parcial de internet na VM (regras temporárias para Node/PostgreSQL)'
  Write-Host '0. Sair'
  $selection = Read-Host 'Escolha'
  $Action = switch ($selection) {
    '1' { 'Inspect' }
    '2' { 'ServiceTest' }
    '3' { 'OfflineProbe' }
    '0' { return }
    default { throw 'Opção inválida.' }
  }
}
if ($EvidenceDir) {
  if (-not [IO.Path]::IsPathRooted($EvidenceDir)) { throw 'EvidenceDir deve ser absoluto.' }
  $evidence = [IO.Path]::GetFullPath($EvidenceDir)
} else {
  $base = Join-Path $env:LOCALAPPDATA 'TR Control\Homologacao'
  New-Item -ItemType Directory -Path $base -Force | Out-Null
  $evidence = Join-Path $base ("r15-$Action-" + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
}
$parameters = @{
  Action = $Action
  ReleaseTag = 'r15'
  ReleaseRoot = $release
  PackageRoot = $package
  EvidenceDir = $evidence
  HttpPort = $HttpPort
}
if ($Action -ne 'Inspect') {
  if (-not $InstanceRoot) { $InstanceRoot = Read-Host 'Caminho absoluto da instância sintética já provisionada na VM' }
  if (-not [IO.Path]::IsPathRooted($InstanceRoot)) { throw 'Informe caminho absoluto da instância.' }
  $parameters.InstanceRoot = $InstanceRoot
  $parameters.DisposableEnvironment = $true
  Write-Warning 'Execute apenas em VM/equipamento descartável autorizado. Não reinicia o Windows e não altera o Supabase.'
}
& $master @parameters
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "Ensaio falhou: código $LASTEXITCODE" }
Write-Output "Evidências: $evidence"
