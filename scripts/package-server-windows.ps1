param(
  [Parameter(Mandatory = $true)][string]$OutputDir,
  [string]$NodeArchive,
  [string]$PostgresArchive,
  [string]$WinSWExe,
  [string]$WinSWLicense,
  [string]$VerifiedRuntimePackage,
  [string]$BuildDir = '.next-package'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$destination = [System.IO.Path]::GetFullPath($OutputDir)
if ($BuildDir -notmatch '^\.[A-Za-z0-9_-]+$') { throw 'Diretório de build inválido.' }
if (([System.IO.Path]::GetPathRoot($OutputDir)).Length -lt 3 -or (Test-Path -LiteralPath $destination)) {
  throw 'Informe um diretório absoluto novo para o pacote; arquivos existentes não serão sobrescritos.'
}
$expectedNode = '313FA40C0D7B18575821DE8CB17483031FE07D95DE5994F6F435F3B345F85C66'
$expectedPg = 'A8CC32B7B87F849FE02F53A07A08F5F3FEA1941BD607D347F1454E0502806A08'
$expectedWinSW = '77BC980A0AD882ADA588D7682AD4281FCDF4A540E6DD599E35D3A28D1F622448'
if ($VerifiedRuntimePackage) {
  if ($NodeArchive -or $PostgresArchive -or $WinSWExe -or $WinSWLicense) {
    throw 'Escolha arquivos oficiais OU pacote de runtime previamente verificado.'
  }
  $runtimeSource = (Resolve-Path -LiteralPath $VerifiedRuntimePackage).Path
  & (Join-Path $PSScriptRoot 'verify-server-package.ps1') -PackageRoot $runtimeSource -RuntimeSource | Out-Null
  $sourceManifest = Get-Content -LiteralPath (Join-Path $runtimeSource 'package-manifest.json') -Raw | ConvertFrom-Json
  if ($sourceManifest.nodeArchiveSha256 -ne $expectedNode -or
      $sourceManifest.postgresArchiveSha256 -ne $expectedPg -or
      $sourceManifest.winSWExeSha256 -ne $expectedWinSW -or
      (Get-FileHash -LiteralPath (Join-Path $runtimeSource 'runtime\node.exe') -Algorithm SHA256).Hash -ne $sourceManifest.nodeExeSha256 -or
      (Get-FileHash -LiteralPath (Join-Path $runtimeSource 'postgres\bin\postgres.exe') -Algorithm SHA256).Hash -ne $sourceManifest.postgresExeSha256 -or
      (Get-FileHash -LiteralPath (Join-Path $runtimeSource 'service\TRControlApp.exe') -Algorithm SHA256).Hash -ne $expectedWinSW) {
    throw 'Runtime verificado diverge das versões e hashes esperados.'
  }
} else {
  if (-not ($NodeArchive -and $PostgresArchive -and $WinSWExe -and $WinSWLicense)) {
    throw 'Informe quatro arquivos oficiais ou -VerifiedRuntimePackage.'
  }
  $nodeZip = (Resolve-Path -LiteralPath $NodeArchive).Path
  $pgZip = (Resolve-Path -LiteralPath $PostgresArchive).Path
  $winSwSource = (Resolve-Path -LiteralPath $WinSWExe).Path
  $winSwLicenseSource = (Resolve-Path -LiteralPath $WinSWLicense).Path
  if ((Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash -ne $expectedNode -or
      (Get-FileHash -LiteralPath $pgZip -Algorithm SHA256).Hash -ne $expectedPg -or
      (Get-FileHash -LiteralPath $winSwSource -Algorithm SHA256).Hash -ne $expectedWinSW) {
    throw 'Arquivo Node.js, PostgreSQL ou WinSW diverge do SHA-256 oficial registrado.'
  }
}
$build = Join-Path $repo $BuildDir
$standalone = Join-Path $build 'standalone'
if (-not (Test-Path -LiteralPath (Join-Path $standalone 'server.js')) -or
    -not (Test-Path -LiteralPath (Join-Path $build 'static'))) {
  throw 'Execute o build standalone de produção antes de empacotar.'
}
if (Get-ChildItem -LiteralPath $standalone -Force -Filter '.env*' -File) { throw 'O build inclui arquivos de ambiente. Gere um build em uma cópia limpa.' }
if (-not (Test-Path -LiteralPath (Join-Path $standalone 'node_modules\pg\package.json'))) {
  throw 'O build standalone precisa incluir o pacote pg para a administração e o backup.'
}
$schemaInfo = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File (Join-Path $PSScriptRoot 'Fiscal-Validate-Xml.ps1') -Action VerifyPackage
if ($LASTEXITCODE -ne 0 -or ($schemaInfo | ConvertFrom-Json).valid -ne $true) { throw 'Falha na validação do pacote fiscal.' }

$app = Join-Path $destination 'app'
$runtime = Join-Path $destination 'runtime'
$postgres = Join-Path $destination 'postgres'
$service = Join-Path $destination 'service'
New-Item -ItemType Directory -Path $runtime, $postgres, $service -Force | Out-Null
if ($VerifiedRuntimePackage) {
  foreach ($name in @('runtime','postgres','service')) {
    foreach ($child in Get-ChildItem -LiteralPath (Join-Path $runtimeSource $name) -Force) {
      Copy-Item -LiteralPath $child.FullName -Destination (Join-Path $destination $name) -Recurse
    }
  }
} else {
  Copy-Item -LiteralPath $winSwSource -Destination (Join-Path $service 'TRControlApp.exe')
  Copy-Item -LiteralPath $winSwLicenseSource -Destination (Join-Path $service 'WinSW-LICENSE.txt')
}
& node.exe (Join-Path $PSScriptRoot 'copy-standalone.mjs') $standalone $app $BuildDir
if ($LASTEXITCODE -ne 0) { throw 'Falha ao materializar as dependências do standalone.' }
# Next can inline zod into server chunks. The staff CLI also needs it as a regular package.
if (-not (Test-Path -LiteralPath (Join-Path $app 'node_modules\zod\package.json'))) {
  Copy-Item -LiteralPath (Join-Path $repo 'node_modules\zod') -Destination (Join-Path $app 'node_modules') -Recurse
}
Copy-Item -LiteralPath (Join-Path $repo 'public') -Destination (Join-Path $app 'public') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $build 'static') -Destination (Join-Path $app "$BuildDir\static") -Recurse -Force
Copy-Item -LiteralPath (Join-Path $repo 'local') -Destination (Join-Path $app 'local') -Recurse -Force
New-Item -ItemType Directory -Path (Join-Path $app 'supabase') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $repo 'supabase\migrations') -Destination (Join-Path $app 'supabase\migrations') -Recurse -Force
New-Item -ItemType Directory -Path (Join-Path $app 'scripts'), (Join-Path $app 'docs') -Force | Out-Null
foreach ($name in @('init-local-db.mjs','local-admin.mjs','local-staff.mjs','setup-native-homolog.ps1',
                   'backup-native.ps1','backup-status.ps1','verify-native-backup.ps1','server-native.ps1',
                   'backup-snapshot.mjs','backup-metrics.sql','remove-server-files.ps1',
                   'server-manager.ps1','verify-server-package.ps1',
                   'service-host.ps1','service-windows.ps1',
                   'homolog-service-windows.ps1',
                   'setup-server-first-run.ps1','publish-instance.ps1','complete-server-install.ps1',
                   'network-probe.mjs','offline-firewall-probe.ps1',
                   'lan-gateway.mjs','lan-device.mjs','lan-supervisor.mjs',
                   'Parse-NFe-Xml.ps1','Fiscal-Parse-Dfe-Response.ps1',
                   'Fiscal-Test-Certificate.ps1','Fiscal-Validate-Xml.ps1','Fiscal-Verify-NFe-Signature.ps1')) {
  Copy-Item -LiteralPath (Join-Path $repo "scripts\$name") -Destination (Join-Path $app "scripts\$name")
}
Copy-Item -LiteralPath (Join-Path $repo 'docs\operacao-windows.md') -Destination (Join-Path $app 'docs')
New-Item -ItemType Directory -Path (Join-Path $app 'assets') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $repo 'assets\fiscal-schemas') -Destination (Join-Path $app 'assets') -Recurse -Force

# Next standalone traces runtime files, but generally omits third-party license files.
# Restore every license/notice available alongside a traced package in node_modules.
$packageNotices = @()
$tracedModules = Join-Path $app 'node_modules'
foreach ($packageFile in Get-ChildItem -LiteralPath $tracedModules -Filter package.json -File -Recurse) {
  $relativeDir = $packageFile.DirectoryName.Substring($app.Length + 1)
  $sourceDir = Join-Path $repo $relativeDir
  $copied = @()
  if (Test-Path -LiteralPath $sourceDir) {
    foreach ($licenseFile in Get-ChildItem -LiteralPath $sourceDir -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^(LICENSE|LICENCE|COPYING|NOTICE)(\.|$)' }) {
      $target = Join-Path $packageFile.DirectoryName $licenseFile.Name
      if (-not (Test-Path -LiteralPath $target)) {
        Copy-Item -LiteralPath $licenseFile.FullName -Destination $target
      }
      $copied += $licenseFile.Name
    }
  }
  $metadata = Get-Content -LiteralPath $packageFile.FullName -Raw | ConvertFrom-Json
  # Alguns tarballs publicados trazem a licença no README ou no repositório pai.
  if ($copied.Count -eq 0) {
    $fallback = switch ($metadata.name) {
      '@next/env' { Join-Path $repo 'node_modules\next\license.md'; break }
      'client-only' { Join-Path $repo 'node_modules\react\LICENSE'; break }
      'pg-types' { Join-Path $repo 'node_modules\pg-types\README.md'; break }
      'pgpass' { Join-Path $repo 'node_modules\pgpass\README.md'; break }
      default { $null }
    }
    if ($fallback -and (Test-Path -LiteralPath $fallback)) {
      Copy-Item -LiteralPath $fallback -Destination (Join-Path $packageFile.DirectoryName 'TR-CONTROL-LICENSE-NOTICE.txt')
      $copied += 'TR-CONTROL-LICENSE-NOTICE.txt'
    }
  }
  $packageNotices += [pscustomobject]@{
    path = $relativeDir.Replace('\', '/')
    name = $metadata.name
    version = $metadata.version
    declaredLicense = $metadata.license
    licenseFiles = $copied
  }
}
$packageNotices | ConvertTo-Json -Depth 5 |
  Set-Content -LiteralPath (Join-Path $destination 'third-party-components.json') -Encoding UTF8

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Copy-ZipEntry($zip, [string]$entryName, [string]$target) {
  $entry = $zip.GetEntry($entryName)
  if (-not $entry) { throw "Arquivo ausente no ZIP verificado: $entryName" }
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $false)
}

if (-not $VerifiedRuntimePackage) {
  $node = [System.IO.Compression.ZipFile]::OpenRead($nodeZip)
  try {
    Copy-ZipEntry $node 'node-v24.14.0-win-x64/node.exe' (Join-Path $runtime 'node.exe')
    Copy-ZipEntry $node 'node-v24.14.0-win-x64/LICENSE' (Join-Path $runtime 'NODE-LICENSE.txt')
  } finally { $node.Dispose() }

  $pg = [System.IO.Compression.ZipFile]::OpenRead($pgZip)
  try {
    foreach ($entry in $pg.Entries) {
      if ($entry.Length -eq 0) { continue }
      if ($entry.FullName -match '^pgsql/(bin|lib|share)/(.+)$') {
        $relative = $entry.FullName.Substring(6).Replace('/', '\')
        Copy-ZipEntry $pg $entry.FullName (Join-Path $postgres $relative)
      }
    }
    Copy-ZipEntry $pg 'pgsql/server_license.txt' (Join-Path $postgres 'server_license.txt')
    Copy-ZipEntry $pg 'pgsql/commandlinetools_3rd_party_licenses.txt' (Join-Path $postgres 'third_party_licenses.txt')
  } finally { $pg.Dispose() }
}

$buildId = (Get-Content -LiteralPath (Join-Path $app "$BuildDir\BUILD_ID") -Raw).Trim()
$manifest = [pscustomobject]@{
  product = 'TR Control Server Portable'
  version = '0.1.0'
  createdUtc = (Get-Date).ToUniversalTime().ToString('o')
  nextBuildId = $buildId
  nodeVersion = '24.14.0'
  postgresVersion = '17.12'
  winSWVersion = '2.14.2'
  nodeArchiveSha256 = $expectedNode
  postgresArchiveSha256 = $expectedPg
  winSWExeSha256 = $expectedWinSW
  nodeExeSha256 = (Get-FileHash -LiteralPath (Join-Path $runtime 'node.exe') -Algorithm SHA256).Hash
  postgresExeSha256 = (Get-FileHash -LiteralPath (Join-Path $postgres 'bin\postgres.exe') -Algorithm SHA256).Hash
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destination 'package-manifest.json') -Encoding UTF8
$digest = [Security.Cryptography.SHA256]::Create()
try {
  $fileHashes = foreach ($file in [IO.DirectoryInfo]::new($destination).EnumerateFiles('*', 'AllDirectories')) {
    $stream = $file.OpenRead()
    try { $hash = [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose() }
    [pscustomobject]@{
      path = $file.FullName.Substring($destination.Length + 1).Replace('\', '/')
      bytes = $file.Length
      sha256 = $hash
    }
  }
} finally { $digest.Dispose() }
$fileHashes | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $destination 'package-files.sha256.json') -Encoding UTF8
& (Join-Path $PSScriptRoot 'verify-server-package.ps1') -PackageRoot $destination
& (Join-Path $runtime 'node.exe') (Join-Path $app 'scripts\backup-snapshot.mjs') --check-runtime
if ($LASTEXITCODE -ne 0) { throw 'O Node empacotado não carregou pg, zod ou o SQL de backup.' }
Write-Output "Pacote portátil gerado: $destination"
Write-Output "Build ID: $buildId"
Write-Output "Arquivos verificados: $($fileHashes.Count)"
Write-Output "Node.exe: $(& (Join-Path $runtime 'node.exe') --version)"
Write-Output "PostgreSQL: $(& (Join-Path $postgres 'bin\postgres.exe') --version)"
