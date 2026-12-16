param(
  [ValidateSet('Start','Stop','Status')][string]$Action = 'Start',
  [string]$ReleaseRoot,
  [string]$InstanceRoot = (Join-Path $env:LOCALAPPDATA 'TR Control\Demo-r15'),
  [int]$HttpPort = 3120,
  [int]$PgPort = 55461
)

$ErrorActionPreference = 'Stop'
if (-not $ReleaseRoot) {
  $fromWorkspace = Join-Path (Split-Path $PSScriptRoot -Parent) 'dist\releases\0.1.0-alpha'
  $fromBundle = Join-Path (Split-Path $PSScriptRoot -Parent) '..'
  if (Test-Path -LiteralPath (Join-Path $fromWorkspace 'Checksums')) { $ReleaseRoot = $fromWorkspace }
  elseif (Test-Path -LiteralPath (Join-Path $fromBundle 'Checksums')) { $ReleaseRoot = $fromBundle }
  else { throw 'Entrega r15 não encontrada junto ao script.' }
}
$release = (Resolve-Path -LiteralPath $ReleaseRoot).Path
$package = Join-Path $release 'Portable\tr-control-server-portable-0.1.0-alpha-r15'
$scripts = Join-Path $package 'app\scripts'
& (Join-Path $PSScriptRoot 'verify-server-package.ps1') -PackageRoot $package | Out-Null
if (-not [IO.Path]::IsPathRooted($InstanceRoot)) { throw 'InstanceRoot deve ser absoluto.' }
$instance = [IO.Path]::GetFullPath($InstanceRoot)
if ($instance.StartsWith((Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path + '\',
    [StringComparison]::OrdinalIgnoreCase)) { throw 'Base Demo deve ficar fora do workspace/OneDrive.' }
if ($Action -eq 'Start') {
  if (-not (Test-Path -LiteralPath $instance)) {
    & (Join-Path $scripts 'setup-native-homolog.ps1') -PgBin (Join-Path $package 'postgres\bin') -TestRoot $instance -Port $PgPort
  }
  if (-not (Test-Path -LiteralPath (Join-Path $instance 'instance.json'))) {
    throw 'Base Demo incompleta; preserve os arquivos para diagnóstico.'
  }
  $config = Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
  if ($config.Database -ne 'tr_control_homolog' -or $config.User -ne 'admin@trcontrol.local.test' -or
      -not ([IO.Path]::GetFullPath([string]$config.TestRoot)).Equals($instance,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Instância existente não é a base Demo sintética; operação recusada.'
  }
  & (Join-Path $scripts 'server-native.ps1') -Action start -InstanceRoot $instance `
    -AppRoot (Join-Path $package 'app') -BuildDir '.next-package' -HttpPort $HttpPort
  $secure = Get-Content -LiteralPath (Join-Path $instance 'secrets\operator.dpapi') -Raw | ConvertTo-SecureString
  $password = [System.Net.NetworkCredential]::new('', $secure).Password
  Write-Host 'AMBIENTE DE DEMONSTRAÇÃO — use somente dados sintéticos.'
  Write-Host 'Usuário: admin@trcontrol.local.test'
  Write-Host "Senha de teste local: $password"
  $password = $null
  Start-Process -FilePath 'explorer.exe' -ArgumentList "http://127.0.0.1:$HttpPort/login"
  return
}
$config = Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if ($config.Database -ne 'tr_control_homolog' -or $config.User -ne 'admin@trcontrol.local.test' -or
    -not ([IO.Path]::GetFullPath([string]$config.TestRoot)).Equals($instance,[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Instância indicada não é a base Demo sintética; operação recusada.'
}
& (Join-Path $scripts 'server-native.ps1') -Action $Action.ToLowerInvariant() -InstanceRoot $instance `
  -AppRoot (Join-Path $package 'app') -BuildDir '.next-package' -HttpPort $HttpPort
if ($Action -eq 'Stop') { Write-Output 'Demonstração parada; a base sintética foi preservada para outro ensaio.' }
