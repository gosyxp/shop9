param([Parameter(Mandatory = $true)][string]$ManifestPath)

# Read only the matching sibling archive, never a path supplied by the JSON.
$ErrorActionPreference = 'Stop'
$manifest = Get-Item -LiteralPath $ManifestPath -Force
if ($manifest.LinkType -or $manifest.Extension -ne '.json') { throw 'Manifesto inválido.' }
$record = Get-Content -LiteralPath $manifest.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
$archive = [IO.Path]::ChangeExtension($manifest.FullName, '.dump')
if ($record.archive -isnot [string] -or $record.archive -cne [IO.Path]::GetFileName($archive) -or
    -not $record.createdUtc -or $record.sha256 -isnot [string] -or $record.sha256 -notmatch '^[a-f0-9]{64}$' -or
    [long]$record.bytes -le 0) { throw 'Manifesto inválido.' }
$when = ([DateTimeOffset]$record.createdUtc).ToLocalTime().ToString('dd/MM/yyyy HH:mm')
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { return "$when (arquivo ausente)" }
$file = Get-Item -LiteralPath $archive -Force
if ($file.LinkType -or $file.Length -ne [long]$record.bytes -or
    (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $record.sha256) {
  return "$when (arquivo alterado)"
}
if ($record.restoreVerified -is [bool] -and $record.restoreVerified -and $record.metricsVersion -eq 1 -and
    $record.snapshotMetrics -and $record.metrics -ceq $record.snapshotMetrics -and $record.verifiedUtc -and
    [DateTimeOffset]$record.verifiedUtc -ge [DateTimeOffset]$record.createdUtc) {
  return "$when (restauração verificada)"
}
return "$when (restauração pendente)"
