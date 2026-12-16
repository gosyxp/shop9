param(
  [Parameter(Mandatory = $true)][string]$PgBin,
  [Parameter(Mandatory = $true)][string]$TestRoot,
  [int]$Port = 55432
)

$ErrorActionPreference = 'Stop'
$resolvedBin = (Resolve-Path -LiteralPath $PgBin).Path
if (-not (Test-Path -LiteralPath (Join-Path $resolvedBin 'postgres.exe'))) { throw 'Binário PostgreSQL não encontrado.' }
if ($resolvedBin -match '[^\x00-\x7F]') {
  throw 'Esta distribuição PostgreSQL não inicializou com binários em caminho acentuado nesta homologação. Instale os binários em caminho sem acentos, por exemplo C:\Program Files\TR Design\TR Control\postgres.'
}
if (([System.IO.Path]::GetPathRoot($TestRoot)).Length -lt 3 -or (Test-Path -LiteralPath $TestRoot)) {
  throw 'Escolha uma pasta absoluta nova e exclusiva para a homologação.'
}
if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Porta de homologação inválida.' }

$dataDir = Join-Path $TestRoot 'data'
$logDir = Join-Path $TestRoot 'logs'
$secretDir = Join-Path $TestRoot 'secrets'
$passwordFile = Join-Path $secretDir 'initdb-password.tmp'
$database = 'tr_control_homolog'
$appRoot = Split-Path $PSScriptRoot -Parent
$bundledNode = Join-Path (Split-Path $appRoot -Parent) 'runtime\node.exe'
$started = $false
$complete = $false
New-Item -ItemType Directory -Path $TestRoot, $logDir, $secretDir | Out-Null

function Save-ProtectedSecret([string]$Value, [string]$Name) {
  $secure = ConvertTo-SecureString $Value -AsPlainText -Force
  $secure | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $secretDir "$Name.dpapi") -NoNewline
}
function New-RandomHex([int]$byteCount) {
  $bytes = New-Object byte[] $byteCount
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
  } finally {
    $generator.Dispose()
    [Array]::Clear($bytes, 0, $bytes.Length)
  }
}

try {
  $adminPassword = New-RandomHex 32
  $runtimePassword = New-RandomHex 32
  $operatorPassword = New-RandomHex 24
  Save-ProtectedSecret $adminPassword 'postgres'
  Save-ProtectedSecret $runtimePassword 'runtime'
  Save-ProtectedSecret $operatorPassword 'operator'
  [System.IO.File]::WriteAllText($passwordFile, "$adminPassword`n", [System.Text.Encoding]::ASCII)

  & (Join-Path $resolvedBin 'initdb.exe') -D $dataDir -U postgres --encoding=UTF8 --auth-host=scram-sha-256 --auth-local=scram-sha-256 --data-checksums --pwfile=$passwordFile --no-instructions
  if ($LASTEXITCODE -ne 0) { throw 'initdb falhou.' }
  Remove-Item -LiteralPath $passwordFile -Force

  & (Join-Path $resolvedBin 'pg_ctl.exe') -D $dataDir -l (Join-Path $logDir 'postgres.log') -o "-h 127.0.0.1 -p $Port" -w start
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL não iniciou.' }
  $started = $true

  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$Port
  $env:PGUSER = 'postgres'
  $env:PGPASSWORD = $adminPassword
  & (Join-Path $resolvedBin 'createdb.exe') $database
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível criar a base de homologação.' }

  $env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL = "postgresql://postgres:$adminPassword@127.0.0.1:$Port/$database"
  $env:TR_CONTROL_LOCAL_RUNTIME_PASSWORD = $runtimePassword
  if (Test-Path -LiteralPath $bundledNode) { & $bundledNode (Join-Path $PSScriptRoot 'init-local-db.mjs') }
  else { npm run local:init }
  if ($LASTEXITCODE -ne 0) { throw 'Migrações locais falharam.' }

  $env:TR_CONTROL_LOCAL_ADMIN_PASSWORD = $operatorPassword
  if (Test-Path -LiteralPath $bundledNode) { & $bundledNode (Join-Path $PSScriptRoot 'local-admin.mjs') create admin@trcontrol.local.test }
  else { npm run local:admin -- create admin@trcontrol.local.test }
  if ($LASTEXITCODE -ne 0) { throw 'Criação do administrador local falhou.' }

  $check = & (Join-Path $resolvedBin 'psql.exe') -d $database -At -c "select current_setting('server_version'),(select count(*) from local_control.schema_migrations),(select count(*) from local_control.users),(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity)"
  if ($LASTEXITCODE -ne 0) { throw 'Consulta de integridade da base falhou.' }
  [pscustomobject]@{ PgBin=$resolvedBin; TestRoot=$TestRoot; Port=$Port; Database=$database; User='admin@trcontrol.local.test' } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $TestRoot 'instance.json')
  $complete = $true
  Write-Output "Instância nativa de homologação pronta: $check"
  Write-Output "Diretório: $TestRoot"
} finally {
  Remove-Item Env:PGPASSWORD,Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL,Env:TR_CONTROL_LOCAL_RUNTIME_PASSWORD,Env:TR_CONTROL_LOCAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $passwordFile) { Remove-Item -LiteralPath $passwordFile -Force }
  if ($started -and -not $complete) { & (Join-Path $resolvedBin 'pg_ctl.exe') -D $dataDir -m fast -w stop | Out-Null }
}
