param(
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$BackupDir
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw | ConvertFrom-Json
$bin = (Resolve-Path -LiteralPath $config.PgBin).Path
$data = [System.IO.Path]::GetFullPath((Join-Path $root 'data')).TrimEnd('\')
$destination = [System.IO.Path]::GetFullPath($BackupDir).TrimEnd('\')
$package = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$node = Join-Path $package 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
if ((Test-Path -LiteralPath (Join-Path $package 'package-manifest.json')) -and
    ($destination -eq $package -or $destination.StartsWith("$package\", [StringComparison]::OrdinalIgnoreCase))) {
  throw 'Escolha uma pasta externa à instalação do programa.'
}
if (([System.IO.Path]::GetPathRoot($BackupDir)).Length -lt 3 -or
    $destination.Equals($data, [StringComparison]::OrdinalIgnoreCase) -or
    $destination.StartsWith("$data\", [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Destino do backup deve ser absoluto e ficar fora do diretório de dados PostgreSQL.'
}
if ($config.Port -lt 1024 -or $config.Port -gt 65535 -or $config.Database -notmatch '^[a-z][a-z0-9_]*$') {
  throw 'Configuração da instância inválida.'
}
foreach ($program in @('pg_dump.exe', 'pg_restore.exe')) {
  if (-not (Test-Path -LiteralPath (Join-Path $bin $program))) { throw "Falta $program compatível com a instância." }
}

New-Item -ItemType Directory -Path $destination -Force | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$name = "tr-control-$stamp-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$partial = Join-Path $destination "$name.dump.partial"
$archive = Join-Path $destination "$name.dump"
$manifest = Join-Path $destination "$name.json"
$secure = Get-Content -LiteralPath (Join-Path $root 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$previousPassword = $env:PGPASSWORD
$previousTimeout = $env:PGCONNECT_TIMEOUT
$env:PGPASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
$env:PGCONNECT_TIMEOUT = '5'
try {
  $raw = & $node (Join-Path $PSScriptRoot 'backup-snapshot.mjs') (Join-Path $bin 'pg_dump.exe') $config.Port $config.Database $partial
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump falhou; backup incompleto.' }
  $snapshot = $raw | ConvertFrom-Json
  if (-not $snapshot.snapshotMetrics -or $snapshot.sourceCluster -notmatch '^\d+$') { throw 'Snapshot incompleto.' }
  $toc = & (Join-Path $bin 'pg_restore.exe') --list $partial
  if ($LASTEXITCODE -ne 0 -or @($toc).Count -lt 10) { throw 'Arquivo gerado não passou na leitura do catálogo.' }
  Move-Item -LiteralPath $partial -Destination $archive
  $file = Get-Item -LiteralPath $archive
  $record = [pscustomobject]@{
    createdUtc = (Get-Date).ToUniversalTime().ToString('o')
    archive = $file.Name
    bytes = $file.Length
    sha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    database = $config.Database
    sourceCluster = $snapshot.sourceCluster
    sourcePort = [int]$config.Port
    snapshotMetrics = $snapshot.snapshotMetrics
    metricsVersion = 1
    pgDumpVersion = (& (Join-Path $bin 'pg_dump.exe') --version).Trim()
    catalogEntries = @($toc).Count
    restoreVerified = $false
  }
  $record | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
  Write-Output "Backup gerado: $archive"
  Write-Output "SHA256: $($record.sha256)"
  Write-Output 'Restauração independente ainda deve ser verificada antes de considerar o backup homologado.'
} finally {
  $env:PGPASSWORD = $previousPassword
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
}
