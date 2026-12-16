param(
  [Parameter(Mandatory = $true)][string]$Archive,
  [Parameter(Mandatory = $true)][string]$SourceInstanceRoot,
  [Parameter(Mandatory = $true)][string]$TargetInstanceRoot
)

$ErrorActionPreference = 'Stop'
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$sourceRoot = (Resolve-Path -LiteralPath $SourceInstanceRoot).Path
$targetRoot = (Resolve-Path -LiteralPath $TargetInstanceRoot).Path
if ($sourceRoot.Equals($targetRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'A restauração de verificação exige outra instância PostgreSQL.'
}
$source = Get-Content -LiteralPath (Join-Path $sourceRoot 'instance.json') -Raw | ConvertFrom-Json
$target = Get-Content -LiteralPath (Join-Path $targetRoot 'instance.json') -Raw | ConvertFrom-Json
if ($source.Port -eq $target.Port) { throw 'Instâncias de origem e destino usam a mesma porta.' }
$manifestPath = [System.IO.Path]::ChangeExtension($archivePath, '.json')
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.archive -ne [System.IO.Path]::GetFileName($archivePath) -or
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
  $result = & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $instance.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c $sql
  if ($LASTEXITCODE -ne 0) { throw "Consulta falhou na base $database." }
  return (@($result) -join "`n").Trim()
}

$metricsSql = @'
select (select count(*) from public.sales),
       (select coalesce(sum(total_cents),0) from public.sales),
       (select count(*) from public.sale_lines),
       (select count(*) from public.sale_payments),
       (select coalesce(sum(amount_cents),0) from public.sale_payments),
       (select count(*) from public.stock_movements),
       (select coalesce(sum(quantity),0) from public.stock_balances),
       (select count(*) from public.financial_entries),
       (select count(*) from public.cash_sessions),
       (select count(*) from public.audit_events),
       (select count(*) from public.company_commercial_profiles),
       (select count(*) from public.company_brand_assets),
       (select coalesce(sum(octet_length(image_data)),0) from public.company_brand_assets),
       (select coalesce(string_agg(sha256, ',' order by company_id),'') from public.company_brand_assets),
       (select count(*) from local_control.schema_migrations),
       (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
          where n.nspname='public' and c.relkind='r' and c.relrowsecurity)
'@

$env:PGCONNECT_TIMEOUT = '5'
try {
  $env:PGPASSWORD = Get-Secret $sourceRoot
  $sourceMetrics = Run-Psql $source $source.Database $metricsSql
  $env:PGPASSWORD = Get-Secret $targetRoot
  foreach ($role in @('authenticated', 'tr_control_runtime')) {
    if ((Run-Psql $target 'postgres' "select count(*) from pg_roles where rolname='$role'") -eq '0') {
      $definition = if ($role -eq 'authenticated') { 'nologin' } else { 'login noinherit' }
      Run-Psql $target 'postgres' "create role $role $definition" | Out-Null
    }
  }
  Run-Psql $target 'postgres' 'grant authenticated to tr_control_runtime' | Out-Null
  $restoreDatabase = 'tr_control_verify_' + [guid]::NewGuid().ToString('N').Substring(0, 12)
  & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p $target.Port -U postgres $restoreDatabase
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível criar a base independente.' }
  & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $target.Port -U postgres -d $restoreDatabase $archivePath
  if ($LASTEXITCODE -ne 0) { throw "Falha na restauração em $restoreDatabase; base preservada para diagnóstico." }
  $restoredMetrics = Run-Psql $target $restoreDatabase $metricsSql
  $privileges = Run-Psql $target $restoreDatabase "select has_schema_privilege('tr_control_runtime','public','USAGE'),has_schema_privilege('tr_control_runtime','local_control','USAGE'),has_table_privilege('authenticated','public.sales','SELECT')"
  if ($restoredMetrics -ne $sourceMetrics -or $privileges -ne 't|t|t') {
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
  Remove-Item Env:PGPASSWORD, Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
}
