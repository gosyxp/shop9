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

if ($installer -notmatch 'IDRETRY provision' -or $installer -notmatch 'IDRETRY start_services' -or
    $installer.IndexOf('WriteUninstaller') -ge $installer.IndexOf('complete-server-install.ps1')) {
  throw 'Installer must support retry before and after provisioning.'
}
foreach ($name in @('publish-instance.ps1','complete-server-install.ps1','service-windows.ps1',
                     'server-manager.ps1','setup-server-first-run.ps1','backup-native.ps1','backup-status.ps1','verify-native-backup.ps1',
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
           'app/scripts/setup-server-first-run.ps1','app/scripts/publish-instance.ps1',
           'app/scripts/complete-server-install.ps1','app/scripts/service-windows.ps1',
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
# A failed first run never publishes an incomplete instance or overwrites an existing one.
$publish = Join-Path $PSScriptRoot 'publish-instance.ps1'
$instance = Join-Path $base ('instance-test-' + [guid]::NewGuid().ToString('N'))
$stage = "$instance.preparacao-" + [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Path $stage,(Join-Path $stage 'data'),(Join-Path $stage 'secrets') | Out-Null
Assert-Rejected { & $publish $stage $instance } 'incompleta'
if (Test-Path -LiteralPath $instance) { throw 'Incomplete instance was published.' }
$pidFile = Join-Path $stage 'data\postmaster.pid'
[IO.File]::WriteAllText($pidFile, 'fake')
Assert-Rejected { & $publish $stage $instance } 'parado'
Assert-Rejected { & $remove -PackageRoot $root -AbortedDataRoot $instance } 'em uso'
[IO.File]::Delete($pidFile)
foreach ($file in @('data\PG_VERSION','secrets\runtime.dpapi','secrets\postgres.dpapi')) {
  [IO.File]::WriteAllText((Join-Path $stage $file), 'fixture')
}
@{TestRoot=$instance;PgBin=(Join-Path $root 'postgres\bin');HttpPort=3107} |
  ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'instance.json') -Encoding UTF8
& $publish $stage $instance
if ((Test-Path -LiteralPath $stage) -or -not (Test-Path -LiteralPath (Join-Path $instance 'data\PG_VERSION'))) {
  throw 'Instance was not published.'
}
New-Item -ItemType Directory -Path $stage | Out-Null
Assert-Rejected { & $publish $stage $instance } 'existente'
Assert-Rejected { & $remove -PackageRoot $root -AbortedDataRoot $instance } 'existentes'
if (-not [IO.File]::Exists($owned)) { throw 'Removed files while the package was needed.' }

# Run the real retry logic with a fake service controller and no network access.
& {
  $mock = Join-Path $instance 'mock'
  New-Item -ItemType Directory -Path $mock | Out-Null
  $complete = Join-Path $mock 'complete-server-install.ps1'
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'complete-server-install.ps1') -Destination $complete
  [IO.File]::WriteAllText((Join-Path $mock 'service-windows.ps1'), 'param($Action,$InstanceRoot,$PackageRoot,$HttpPort) $actions.Add($Action)')
  $actions = [Collections.Generic.List[string]]::new()
  function Get-Service([string]$Name) { if ($registered -contains $Name) { return @{Status='Running'} } }
  function Invoke-RestMethod { return @{server='available';database='available'} }
  $registered = @()
  & $complete -InstanceRoot $instance -PackageRoot $root | Out-Null
  $registered = @('TRControlPostgres')
  Assert-Rejected { & $complete -InstanceRoot $instance -PackageRoot $root } 'parcial'
  $registered += 'TRControlApp'
  & $complete -InstanceRoot $instance -PackageRoot $root | Out-Null
  if (($actions -join ',') -ne 'install,start,start') { throw 'Retry attempted to reinstall existing services.' }
}
& $remove -PackageRoot $root -AbortedDataRoot ($instance + '-unused')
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
Write-Output "PowerShell $($PSVersionTable.PSVersion): package integrity, installation retry, selective cleanup, backup status and restore guards OK. Synthetic files in $root."
