param(
  [Parameter(Mandatory = $true)][string]$PackageRoot,
  [Parameter(Mandatory = $true)][string]$DataRoot,
  [int]$PgPort = 54329,
  [int]$HttpPort = 3107,
  [switch]$ProvisionOnly
)

$ErrorActionPreference = 'Stop'
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$root = [System.IO.Path]::GetFullPath($DataRoot)
if (([System.IO.Path]::GetPathRoot($DataRoot)).Length -lt 3 -or (Test-Path -LiteralPath $root)) {
  throw 'Escolha um diretório absoluto novo para os dados. Instalação existente preservada.'
}
if ($package -match '[^\x00-\x7F]') {
  throw 'O PostgreSQL deste pacote exige caminho de programa sem caracteres acentuados.'
}
if ($root.StartsWith("$package\", [StringComparison]::OrdinalIgnoreCase)) {
  throw 'A pasta de dados deve ficar fora do pacote.'
}
& (Join-Path $package 'app\scripts\verify-server-package.ps1') -PackageRoot $package
if ($PgPort -lt 1024 -or $PgPort -gt 65535 -or $HttpPort -lt 1024 -or $HttpPort -gt 65535 -or $PgPort -eq $HttpPort) {
  throw 'Portas inválidas.'
}
foreach ($port in @($PgPort,$HttpPort)) {
  if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
    throw "Porta $port já está em uso. Instalação recusada."
  }
}
foreach ($name in @('TRControlPostgres','TRControlApp')) {
  if (Get-Service -Name $name -ErrorAction SilentlyContinue) { throw "Serviço $name já existe. Instalação recusada." }
}
$bin = Join-Path $package 'postgres\bin'
$node = Join-Path $package 'runtime\node.exe'
$app = Join-Path $package 'app'
foreach ($path in @((Join-Path $bin 'initdb.exe'),(Join-Path $bin 'pg_ctl.exe'),$node,(Join-Path $app 'server.js'))) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Componente ausente: $path" }
}
$principal = [Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $ProvisionOnly -and -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'A instalação de serviços exige Windows PowerShell como administrador.'
}

Write-Host 'TR Control Server Alpha — configuração inicial local'
$email = (Read-Host 'E-mail do administrador').Trim().ToLowerInvariant()
& $node (Join-Path $app 'scripts\local-admin.mjs') validate-email $email
if ($LASTEXITCODE -ne 0) { throw 'E-mail inválido para o primeiro acesso.' }
$secureAdmin = Read-Host 'Senha do administrador (mínimo 14 caracteres)' -AsSecureString
$adminPassword = [System.Net.NetworkCredential]::new('', $secureAdmin).Password
if ($adminPassword.Length -lt 14) { throw 'Senha do administrador deve ter 14 caracteres ou mais.' }
$backupInput = (Read-Host 'Diretório de backups (Enter para pasta backups da instalação)').Trim()
$backupDir = if ($backupInput) { [System.IO.Path]::GetFullPath($backupInput) } else { Join-Path $root 'backups' }
if ($backupInput -and ([System.IO.Path]::GetPathRoot($backupInput)).Length -lt 3) { throw 'Diretório de backup deve ser absoluto.' }
$dataDir = Join-Path $root 'data'
if ($backupDir.TrimEnd('\') -eq $package -or $backupDir.StartsWith("$package\", [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Escolha um destino de backup fora da pasta do programa.'
}
if ($backupDir.Equals($dataDir,[StringComparison]::OrdinalIgnoreCase) -or
    $backupDir.StartsWith("$dataDir\",[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Backup não pode ficar dentro dos dados ativos PostgreSQL.'
}

function New-RandomHex([int]$count) {
  $bytes = New-Object byte[] $count
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($bytes); return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant() }
  finally { $generator.Dispose(); [Array]::Clear($bytes,0,$bytes.Length) }
}
function Save-Secret([string]$value,[string]$name) {
  ConvertTo-SecureString $value -AsPlainText -Force | ConvertFrom-SecureString |
    Set-Content -LiteralPath (Join-Path $secretDir "$name.dpapi") -NoNewline
}

$logDir = Join-Path $root 'logs'
$secretDir = Join-Path $root 'secrets'
$tempPassword = Join-Path $secretDir 'initdb-password.tmp'
$postgresPassword = New-RandomHex 32
$runtimePassword = New-RandomHex 32
$started = $false
$configured = $false
New-Item -ItemType Directory -Path $root,$logDir,$secretDir -Force | Out-Null
try {
  Save-Secret $postgresPassword 'postgres'
  Save-Secret $runtimePassword 'runtime'
  [System.IO.File]::WriteAllText($tempPassword,"$postgresPassword`n",[System.Text.Encoding]::ASCII)
  & (Join-Path $bin 'initdb.exe') -D $dataDir -U postgres --encoding=UTF8 --auth-host=scram-sha-256 --auth-local=scram-sha-256 --data-checksums --pwfile=$tempPassword --no-instructions
  if ($LASTEXITCODE -ne 0) { throw 'initdb falhou; dados parciais preservados para diagnóstico.' }
  Remove-Item -LiteralPath $tempPassword -Force
  & (Join-Path $bin 'pg_ctl.exe') -D $dataDir -l (Join-Path $logDir 'postgres.log') -o "-h 127.0.0.1 -p $PgPort" -w start
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL não iniciou.' }
  $started = $true
  $env:PGHOST = '127.0.0.1'
  $env:PGPORT = [string]$PgPort
  $env:PGUSER = 'postgres'
  $env:PGPASSWORD = $postgresPassword
  & (Join-Path $bin 'createdb.exe') 'tr_control'
  if ($LASTEXITCODE -ne 0) { throw 'Criação do banco local falhou.' }
  $env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL = "postgresql://postgres:$postgresPassword@127.0.0.1:$PgPort/tr_control"
  $env:TR_CONTROL_LOCAL_RUNTIME_PASSWORD = $runtimePassword
  & $node (Join-Path $app 'scripts\init-local-db.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Migrations locais falharam.' }
  $env:TR_CONTROL_LOCAL_ADMIN_PASSWORD = $adminPassword
  & $node (Join-Path $app 'scripts\local-admin.mjs') create $email
  if ($LASTEXITCODE -ne 0) { throw 'Criação do administrador local falhou.' }
  [pscustomobject]@{
    PgBin=$bin; TestRoot=$root; Port=$PgPort; Database='tr_control'; User=$email
    HttpPort=$HttpPort; BackupDir=$backupDir
  } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'instance.json') -Encoding UTF8
  $configured = $true
} finally {
  Remove-Item Env:PGHOST,Env:PGPORT,Env:PGUSER,Env:PGPASSWORD,Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL,Env:TR_CONTROL_LOCAL_RUNTIME_PASSWORD,Env:TR_CONTROL_LOCAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $tempPassword) { Remove-Item -LiteralPath $tempPassword -Force }
  if ($started) { & (Join-Path $bin 'pg_ctl.exe') -D $dataDir -m fast -w stop | Out-Null }
  $adminPassword = $null
  $postgresPassword = $null
  $runtimePassword = $null
}
if (-not $configured) { throw 'Configuração não concluída.' }
if ($ProvisionOnly) { Write-Output "Provisionamento local concluído: $root"; return }
$serviceScript = Join-Path $app 'scripts\service-windows.ps1'
& $serviceScript -Action install -InstanceRoot $root -PackageRoot $package -HttpPort $HttpPort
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
