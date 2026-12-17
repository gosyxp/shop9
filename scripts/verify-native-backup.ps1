param(
  [Parameter(Mandatory = $true)][string]$Archive,
  [string]$SourceInstanceRoot,
  [Parameter(Mandatory = $true)][string]$TargetInstanceRoot
)

$ErrorActionPreference = 'Stop'
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$targetRoot = (Resolve-Path -LiteralPath $TargetInstanceRoot).Path
if ($SourceInstanceRoot -and (Resolve-Path -LiteralPath $SourceInstanceRoot).Path -eq $targetRoot) {
  throw 'A restauração de verificação exige outra instância PostgreSQL.'
}
$target = Get-Content -LiteralPath (Join-Path $targetRoot 'instance.json') -Raw | ConvertFrom-Json
if ($target.Port -lt 1024 -or $target.Port -gt 65535) { throw 'Porta de restauração inválida.' }
$manifestPath = [System.IO.Path]::ChangeExtension($archivePath, '.json')
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.metricsVersion -ne 1 -or -not $manifest.snapshotMetrics -or $manifest.sourceCluster -notmatch '^\d+$') {
  throw 'O backup não tem métricas do snapshot. Preserve-o para recuperação manual em instância independente.'
}
if ($manifest.sourcePort -eq $target.Port) { throw 'Use outra porta para a instância de verificação.' }
if ($manifest.bytes -ne (Get-Item -LiteralPath $archivePath).Length -or
    $manifest.archive -ne [System.IO.Path]::GetFileName($archivePath) -or
    $manifest.sha256 -ne (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash) {
  throw 'Arquivo ou checksum diverge do manifesto.'
}
$bin = (Resolve-Path -LiteralPath $target.PgBin).Path
foreach ($program in @('psql.exe', 'createdb.exe', 'pg_restore.exe')) {
  if (-not (Test-Path -LiteralPath (Join-Path $bin $program))) { throw "Falta $program no destino." }
}

function Get-Secret([string]$root) {
  $protected = Get-Content -LiteralPath (Join-Path $root 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
  return [System.Net.NetworkCredential]::new('', $protected).Password
}
function Run-Psql([object]$instance, [string]$database, [string]$sql) {
  $result = & (Join-Path $bin 'psql.exe') -X -w -h 127.0.0.1 -p $instance.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c $sql
  if ($LASTEXITCODE -ne 0) { throw "Consulta falhou na base $database." }
  return (@($result) -join "`n").Trim()
}

$metricsSql = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'backup-metrics.sql') -Raw -Encoding UTF8
$previousPassword = $env:PGPASSWORD
$previousTimeout = $env:PGCONNECT_TIMEOUT
$previousAddress = $env:PGHOSTADDR
try {
  $env:PGHOSTADDR = '127.0.0.1'
  $env:PGCONNECT_TIMEOUT = '5'
  $env:PGPASSWORD = Get-Secret $targetRoot
  $targetCluster = Run-Psql $target 'postgres' 'select system_identifier::text from pg_control_system()'
  if ($targetCluster -notmatch '^\d+$' -or $targetCluster -eq $manifest.sourceCluster) {
    throw 'A verificação exige outro cluster PostgreSQL.'
  }
  # Never change global roles during a restore.
  $roles = Run-Psql $target 'postgres' "select pg_has_role('tr_control_runtime','authenticated','MEMBER')"
  if ($roles -ne 't') { throw 'Prepare a instância de homologação com os papéis do TR Control antes de restaurar.' }
  $restoreDatabase = 'tr_control_verify_' + [guid]::NewGuid().ToString('N').Substring(0, 12)
  & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p $target.Port -U postgres $restoreDatabase
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível criar a base independente.' }
  & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $target.Port -U postgres -d $restoreDatabase $archivePath
  if ($LASTEXITCODE -ne 0) { throw "Falha na restauração em $restoreDatabase; base preservada para diagnóstico." }
  $restoredMetrics = Run-Psql $target $restoreDatabase $metricsSql
  $privileges = Run-Psql $target $restoreDatabase "select has_schema_privilege('tr_control_runtime','public','USAGE'),has_schema_privilege('tr_control_runtime','local_control','USAGE'),has_table_privilege('authenticated','public.sales','SELECT')"
  if ($restoredMetrics -cne $manifest.snapshotMetrics -or $privileges -ne 't|t|t') {
    throw "Dados ou permissões divergem em $restoreDatabase; base preservada para diagnóstico."
  }
  $manifest | Add-Member -NotePropertyName restoreVerified -NotePropertyValue $true -Force
  $manifest | Add-Member -NotePropertyName verifiedUtc -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
  $manifest | Add-Member -NotePropertyName restoredDatabase -NotePropertyValue $restoreDatabase -Force
  $manifest | Add-Member -NotePropertyName metrics -NotePropertyValue $restoredMetrics -Force
  $manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestPath -Encoding UTF8
  Write-Output "Restauração aprovada em instância independente: $restoreDatabase"
  Write-Output "Métricas: $restoredMetrics"
  Write-Output "Privilégios: $privileges"
} finally {
  $env:PGPASSWORD = $previousPassword
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  $env:PGHOSTADDR = $previousAddress
}
