# Isolated file fixtures only. No service registration, DB access, network or installer.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$base = Join-Path $repo '.local-demo'
$root = Join-Path $base ('test-server-' + [guid]::NewGuid().ToString('N'))
$scripts = Join-Path $root 'app\scripts'
$remove = Join-Path $scripts 'remove-server-files.ps1'
$verify = Join-Path $PSScriptRoot 'verify-server-package.ps1'
$installer = Get-Content -LiteralPath (Join-Path $repo 'installer\server-alpha.nsi') -Raw -Encoding UTF8
if ($installer -match '(?im)^\s*RMDir\s+/r' -or $installer -notmatch 'remove-server-files.ps1') { throw 'Unsafe installer cleanup.' }

foreach ($name in @('server-manager.ps1','setup-server-first-run.ps1','backup-native.ps1','backup-status.ps1','verify-native-backup.ps1',
                     'remove-server-files.ps1','verify-server-package.ps1','package-server-windows.ps1')) {
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors) | Out-Null
  if ($errors.Count) { throw "$name failed syntax check: $errors" }
}

function Assert-Rejected([scriptblock]$operation, [string]$message) {
  try { & $operation | Out-Null } catch {
    if ($_.Exception.Message -like "*$message*") { return }
    throw
  }
  throw "Expected rejection: $message"
}

New-Item -ItemType Directory -Path $scripts -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'remove-server-files.ps1') -Destination $remove
$names = @('package-manifest.json','runtime/node.exe','postgres/bin/postgres.exe',
           'postgres/bin/pg_dump.exe','postgres/bin/pg_restore.exe','service/TRControlApp.exe',
           'app/server.js','app/node_modules/pg/package.json','app/scripts/init-local-db.mjs',
           'app/scripts/local-admin.mjs','app/scripts/local-staff.mjs','app/node_modules/zod/package.json',
           'app/scripts/server-manager.ps1','app/scripts/backup-native.ps1','app/scripts/backup-status.ps1',
           'app/scripts/backup-snapshot.mjs','app/scripts/backup-metrics.sql','app/scripts/verify-native-backup.ps1',
           'app/scripts/Fiscal-Validate-Xml.ps1','app/assets/fiscal-schemas/010i-v1.02/PL_010i_v1.02.zip',
           'app/docs/operacao-windows.md','app/[id]/page.js')
$names += 1..26 | ForEach-Object { "app/assets/fiscal-schemas/010i-v1.02/extracted/$_.xsd" }
$names += 1..60 | ForEach-Object { "app/modules/$_.js" }
foreach ($name in $names) {
  $path = Join-Path $root $name
  [IO.Directory]::CreateDirectory((Split-Path $path -Parent)) | Out-Null
  [IO.File]::WriteAllText($path, 'fixture')
}
$records = @(Get-ChildItem -LiteralPath $root -File -Recurse | ForEach-Object {
  [pscustomobject]@{path=$_.FullName.Substring($root.Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName).Hash}
})
$list = Join-Path $root 'package-files.sha256.json'
$records | ConvertTo-Json | Set-Content -LiteralPath $list -Encoding UTF8
& $verify -PackageRoot $root
$owned = Join-Path $root 'app\server.js'
$modified = Join-Path $root 'app\[id]\page.js'
$foreign = Join-Path $root 'app\meu-arquivo.txt'
[IO.File]::WriteAllText($modified, 'altered')
Assert-Rejected { & $verify -PackageRoot $root } 'divergente'
[IO.File]::WriteAllText($foreign, 'personal')
$bad = @($records) + @([pscustomobject]@{path='app/../other.txt';bytes=0;sha256=('a'*64)})
$bad | ConvertTo-Json | Set-Content -LiteralPath $list -Encoding UTF8
Assert-Rejected { & $remove -PackageRoot $root } 'invalido'
if (-not [IO.File]::Exists($owned)) { throw 'Cleanup started before validation.' }
$records | ConvertTo-Json | Set-Content -LiteralPath $list -Encoding UTF8
& $remove -PackageRoot $root
if ([IO.File]::Exists($owned) -or [IO.File]::ReadAllText($modified) -ne 'altered' -or
    [IO.File]::ReadAllText($foreign) -ne 'personal') { throw 'Selective cleanup failed.' }

$archive = Join-Path $root 'tr-control-test.dump'
$manifest = Join-Path $root 'tr-control-test.json'
[IO.File]::WriteAllText($archive,'sample')
[IO.File]::WriteAllText((Join-Path $root 'instance.json'),'{"Port":54329}')
$restore = Join-Path $PSScriptRoot 'verify-native-backup.ps1'
[IO.File]::WriteAllText($manifest,'{}')
Assert-Rejected { & $restore -Archive $archive -TargetInstanceRoot $root } 'snapshot'
[IO.File]::WriteAllText($manifest,'{"sourcePort":54329,"sourceCluster":"1","metricsVersion":1,"snapshotMetrics":"0|0"}')
Assert-Rejected { & $restore -Archive $archive -TargetInstanceRoot $root } 'porta'
[IO.File]::WriteAllText($manifest,'{"sourcePort":55432,"sourceCluster":"1","metricsVersion":1,"snapshotMetrics":"0|0"}')
Assert-Rejected { & $restore -Archive $archive -TargetInstanceRoot $root } 'checksum'
$status = Join-Path $PSScriptRoot 'backup-status.ps1'
$record = [pscustomobject]@{
  createdUtc='2026-12-01T08:00:00Z';archive='tr-control-test.dump';bytes=6
  sha256=(Get-FileHash -LiteralPath $archive).Hash;metricsVersion=1;snapshotMetrics='1|2|3'
  restoreVerified=$true;verifiedUtc='2026-12-01T09:00:00Z';metrics='1|2|3'
}
$record | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
if ((& $status $manifest) -notlike '*verificada*') { throw 'Valid restore was not recognized.' }
[IO.File]::WriteAllText($archive,'tamper')
if ((& $status $manifest) -notlike '*alterado*') { throw 'Same-size change was not detected.' }
[IO.File]::WriteAllText($archive,'sample')
$record.metrics = '1|2|4'
$record | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
if ((& $status $manifest) -notlike '*pendente*') { throw 'Invalid metrics were accepted.' }
$record.archive = '../tr-control-test.dump'
$record | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
Assert-Rejected { & $status $manifest } 'Manifesto'
Write-Output "PowerShell $($PSVersionTable.PSVersion): package integrity, selective cleanup, backup status and restore guards OK. Synthetic files in $root."
