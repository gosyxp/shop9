[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory = $true)][string]$PackageRoot,
  [string]$AbortedDataRoot
)

$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PackageRoot -Force).FullName.TrimEnd('\')
if ($root.Length -lt 4 -or $PSScriptRoot -ne (Join-Path $root 'app\scripts')) {
  throw 'A remocao so pode ser executada pelo pacote instalado em sua propria pasta.'
}
if ($AbortedDataRoot) {
  if (Test-Path -LiteralPath $AbortedDataRoot) { throw 'Dados existentes. Pacote preservado.' }
  $parent = Split-Path $AbortedDataRoot -Parent
  $prefix = (Split-Path $AbortedDataRoot -Leaf) + '.preparacao-'
  if (Test-Path -LiteralPath $parent) {
    foreach ($stage in (Get-ChildItem -LiteralPath $parent -Directory -Force)) {
      if ($stage.Name.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and
          ($stage.LinkType -or (Test-Path -LiteralPath (Join-Path $stage.FullName 'data\postmaster.pid')))) {
        throw 'Preparacao em uso. Pacote preservado.'
      }
    }
  }
}
$list = Join-Path $root 'package-files.sha256.json'
$records = (Get-Content -LiteralPath $list -Raw -Encoding UTF8 | ConvertFrom-Json)
if ($records.path -notcontains 'app/server.js' -or $records.path -notcontains 'app/scripts/remove-server-files.ps1') {
  throw 'Manifesto de instalacao ausente ou incompleto.'
}

# Plan the whole operation before deleting anything. Never traverse directory links.
$directories = @{}
$files = foreach ($record in $records) {
  $name = [string]$record.path
  if ($name -notmatch '^((app|runtime|postgres|service)/.+|package-manifest\.json|third-party-components\.json)$' -or
      $name -match '[:\\]|(^|/)\.{1,2}(/|$)|[. ](/|$)|//' -or $record.sha256 -notmatch '^[a-f0-9]{64}$') {
    throw "Registro invalido no manifesto: $name"
  }
  $path = [IO.Path]::GetFullPath((Join-Path $root $name))
  if (-not $path.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Caminho externo.' }
  $dir = Split-Path $path -Parent
  while (-not $directories.ContainsKey($dir)) {
    if ((Test-Path -LiteralPath $dir) -and (Get-Item -LiteralPath $dir -Force).LinkType) {
      throw "Pasta vinculada. Remocao recusada: $dir"
    }
    $directories[$dir] = $true
    if ($dir -eq $root) { break }
    $dir = Split-Path $dir -Parent
  }
  if (Test-Path -LiteralPath $path -PathType Leaf) {
    $item = Get-Item -LiteralPath $path -Force
    if (-not $item.LinkType -and $item.Length -eq $record.bytes -and
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -eq $record.sha256) {
      $path
    } else { Write-Warning "Arquivo modificado preservado: $name" }
  }
}

foreach ($file in @($files) + @($list)) {
  if ($file -and $PSCmdlet.ShouldProcess($file, 'Remover arquivo do pacote')) {
    [IO.File]::Delete($file)
  }
}
foreach ($dir in ($directories.Keys | Sort-Object Length -Descending)) {
  if ($dir -ne $root -and (Test-Path -LiteralPath $dir -PathType Container) -and
      -not (Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1) -and
      $PSCmdlet.ShouldProcess($dir, 'Remover pasta vazia')) {
    [IO.Directory]::Delete($dir, $false)
  }
}
