param(
  [Parameter(Mandatory = $true)][string]$PackageRoot,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$EvidenceDir,
  [Parameter(Mandatory = $true)][ValidatePattern('^[a-zA-Z0-9_-]{2,40}$')][string]$Stage,
  [int]$HttpPort = 3107
)

$ErrorActionPreference = 'Stop'
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$instance = (Resolve-Path -LiteralPath $InstanceRoot).Path
$evidence = [System.IO.Path]::GetFullPath($EvidenceDir)
if (([System.IO.Path]::GetPathRoot($EvidenceDir)).Length -lt 3 -or
    (Test-Path -LiteralPath $evidence)) {
  throw 'EvidenceDir deve ser absoluto e novo; evidências anteriores são preservadas.'
}
$config = Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
$node = Join-Path $package 'runtime\node.exe'
$probe = Join-Path $package 'app\scripts\network-probe.mjs'
$psql = Join-Path $config.PgBin 'psql.exe'
foreach ($file in @($node,$probe,$psql,(Join-Path $instance 'secrets\postgres.dpapi'))) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Componente ausente: $file" }
}
if ($HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Porta HTTP inválida.' }

New-Item -ItemType Directory -Path $evidence | Out-Null
$network = & $node $probe $HttpPort $config.Port | ConvertFrom-Json
$network | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'network.json') -Encoding UTF8
$health = $null
try {
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 5
} catch {
  $health = @{ error = $_.Exception.Message }
}

$sql = @'
select json_build_object(
  'companies', (select count(*) from public.companies),
  'branches', (select count(*) from public.branches),
  'localUsers', (select count(*) from local_control.users),
  'products', (select count(*) from public.products),
  'customers', (select count(*) from public.customers),
  'stockQuantity', (select coalesce(sum(quantity),0) from public.stock_balances),
  'completedSales', (select count(*) from public.sales where status='completed'),
  'salesCents', (select coalesce(sum(total_cents),0) from public.sales where status='completed'),
  'salePayments', (select count(*) from public.sale_payments),
  'paymentsCents', (select coalesce(sum(amount_cents),0) from public.sale_payments),
  'cashSessions', (select count(*) from public.cash_sessions),
  'financialEntries', (select count(*) from public.financial_entries),
  'purchaseRequests', (select count(*) from public.purchase_requests),
  'auditEvents', (select count(*) from public.audit_events),
  'migrations', (select count(*) from local_control.schema_migrations)
)::text;
'@
$secure = Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
$env:PGCONNECT_TIMEOUT = '5'
try {
  $databaseJson = & $psql -X -q -w -h 127.0.0.1 -p $config.Port -U postgres -d $config.Database -At -c $sql
  if ($LASTEXITCODE -ne 0 -or -not $databaseJson) { throw 'Consulta de evidência ao PostgreSQL falhou.' }
  $database = $databaseJson | ConvertFrom-Json
} finally {
  Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
}

[pscustomobject]@{
  stage = $Stage
  checkedUtc = (Get-Date).ToUniversalTime().ToString('o')
  packageRoot = $package
  instanceRoot = $instance
  httpPort = $HttpPort
  network = $network
  localHealth = $health
  database = $database
} | ConvertTo-Json -Depth 8 |
  Set-Content -LiteralPath (Join-Path $evidence 'evidence.json') -Encoding UTF8
Write-Output "Evidência local sem credenciais: $evidence\evidence.json"
