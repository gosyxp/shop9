param(
  [Parameter(Mandatory = $true)][string]$Stage,
  [Parameter(Mandatory = $true)][string]$DataRoot
)

$ErrorActionPreference = 'Stop'
$source = Get-Item -LiteralPath $Stage -Force
$destination = [IO.Path]::GetFullPath($DataRoot)
if ($source.LinkType -or $source.Parent.FullName -ne (Split-Path $destination -Parent) -or
    $source.Name -notmatch ('^' + [regex]::Escape((Split-Path $destination -Leaf)) + '\.preparacao-[a-f0-9]{32}$')) {
  throw 'Pasta de preparação inválida.'
}
if (Test-Path -LiteralPath $destination) { throw 'Instância existente preservada.' }
if (Test-Path -LiteralPath (Join-Path $Stage 'data\postmaster.pid')) {
  throw 'PostgreSQL precisa estar parado antes de concluir a instalação.'
}
foreach ($path in @('instance.json','data\PG_VERSION','secrets\runtime.dpapi','secrets\postgres.dpapi')) {
  if (-not (Test-Path -LiteralPath (Join-Path $Stage $path) -PathType Leaf)) { throw "Instância incompleta. Falta $path." }
}
$config = Get-Content -LiteralPath (Join-Path $Stage 'instance.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($config.TestRoot -ne $destination) { throw 'Destino diferente do registrado na instância.' }
# A single rename on the same volume never merges with a concurrently created directory.
[IO.Directory]::Move($source.FullName, $destination)
