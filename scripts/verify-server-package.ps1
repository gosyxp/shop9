param([Parameter(Mandatory = $true)][string]$PackageRoot, [switch]$RuntimeSource)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PackageRoot).Path.TrimEnd('\')
$list = Join-Path $root 'package-files.sha256.json'
if (-not (Test-Path -LiteralPath $list)) { throw 'Lista SHA-256 do pacote não encontrada.' }
$records = (Get-Content -LiteralPath $list -Raw -Encoding UTF8 | ConvertFrom-Json)
if ($records.Count -lt 100) { throw 'Lista de arquivos parece incompleta.' }
$expected = @{}
foreach ($record in $records) {
  $path = [string]$record.path
  if (-not $path -or $path -match '[:\\]|^/|//|(^|/)\.{1,2}(/|$)|[. ](/|$)' -or
      $path -match '^app/\.env' -or $expected.ContainsKey($path)) {
    throw "Caminho inválido ou duplicado no manifesto: $path"
  }
  $target = Join-Path $root $path
  $file = [IO.FileInfo]::new($target)
  if (-not $file.Exists) { throw "Arquivo ausente: $path" }
  # OneDrive pode marcar um arquivo regular hidratado como ReparsePoint sem LinkType.
  if (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Get-Item -LiteralPath $target -Force).LinkType) {
    throw "Link não permitido: $path"
  }
  $digest = [Security.Cryptography.SHA256]::Create()
  $stream = $file.OpenRead()
  try { $hash = [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-', '') }
  finally { $stream.Dispose(); $digest.Dispose() }
  if ($file.Length -ne [long]$record.bytes -or $hash -ne [string]$record.sha256) {
    throw "Arquivo divergente: $path"
  }
  $expected[$path] = $true
}
foreach ($required in @('package-manifest.json','runtime/node.exe','postgres/bin/postgres.exe',
                        'postgres/bin/pg_dump.exe','postgres/bin/pg_restore.exe','service/TRControlApp.exe',
                        'app/server.js','app/node_modules/pg/package.json','app/scripts/init-local-db.mjs',
                        'app/scripts/local-admin.mjs','app/scripts/local-staff.mjs','app/node_modules/zod/package.json',
                        'app/scripts/setup-server-first-run.ps1','app/scripts/publish-instance.ps1',
                        'app/scripts/complete-server-install.ps1','app/scripts/service-windows.ps1',
                        'app/scripts/server-manager.ps1','app/scripts/backup-native.ps1','app/scripts/backup-status.ps1',
                        'app/scripts/backup-snapshot.mjs','app/scripts/backup-metrics.sql',
                        'app/scripts/verify-native-backup.ps1','app/scripts/remove-server-files.ps1',
                        'app/scripts/Fiscal-Validate-Xml.ps1','app/assets/fiscal-schemas/010i-v1.02/PL_010i_v1.02.zip',
                        'app/docs/operacao-windows.md')) {
  if ($RuntimeSource -and $required.StartsWith('app/')) { continue }
  if (-not $expected.ContainsKey($required)) { throw "Componente obrigatório ausente: $required" }
}
if (-not $RuntimeSource -and @($expected.Keys | Where-Object { $_ -like 'app/assets/fiscal-schemas/010i-v1.02/extracted/*.xsd' }).Count -ne 26) {
  throw 'Conjunto de esquemas fiscais 010i incompleto.'
}
$actual = @(Get-ChildItem -LiteralPath $root -File -Force -Recurse | Where-Object {
  $_.FullName -ne $list
})
if ($actual.Count -ne $records.Count) { throw 'Quantidade de arquivos diverge do manifesto.' }
foreach ($file in $actual) {
  $relative = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
  if (-not $expected.ContainsKey($relative)) { throw "Arquivo extra: $relative" }
}
Write-Output "Integridade de $($records.Count) arquivos aprovada."
Write-Output 'SHA-256 detecta alterações acidentais; autenticidade requer assinatura digital independente.'
