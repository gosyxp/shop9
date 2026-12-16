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
$env:PGPASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
$env:PGCONNECT_TIMEOUT = '5'
try {
  & (Join-Path $bin 'pg_dump.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $config.Database -Fc -f $partial
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump falhou; backup incompleto.' }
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
    pgDumpVersion = (& (Join-Path $bin 'pg_dump.exe') --version).Trim()
    catalogEntries = @($toc).Count
    restoreVerified = $false
  }
  $record | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
  Write-Output "Backup gerado: $archive"
  Write-Output "SHA256: $($record.sha256)"
  Write-Output 'Restauração independente ainda deve ser verificada antes de considerar o backup homologado.'
} finally {
  Remove-Item Env:PGPASSWORD, Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
}
