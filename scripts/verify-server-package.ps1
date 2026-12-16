param([Parameter(Mandatory = $true)][string]$PackageRoot)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PackageRoot).Path.TrimEnd('\')
$list = Join-Path $root 'package-files.sha256.json'
if (-not (Test-Path -LiteralPath $list)) { throw 'Lista SHA-256 do pacote não encontrada.' }
$records = @(Get-Content -LiteralPath $list -Raw | ConvertFrom-Json)
if ($records.Count -lt 100) { throw 'Lista de arquivos parece incompleta.' }
$expected = @{}
foreach ($record in $records) {
  $path = [string]$record.path
  if (-not $path -or $path -match '^[A-Za-z]:' -or $path.StartsWith('/') -or $path.StartsWith('\') -or
      $path -match '(^|/)\.\.(/|$)' -or $expected.ContainsKey($path)) {
    throw "Caminho inválido ou duplicado no manifesto: $path"
  }
  $target = Join-Path $root ($path.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Arquivo ausente: $path" }
  $file = Get-Item -LiteralPath $target
  # OneDrive pode marcar um arquivo regular hidratado como ReparsePoint sem LinkType.
  if ($file.LinkType) { throw "Link não permitido: $path" }
  if ($file.Length -ne [long]$record.bytes -or
      (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne [string]$record.sha256) {
    throw "Arquivo divergente: $path"
  }
  $expected[$path] = $true
}
$actual = @(Get-ChildItem -LiteralPath $root -File -Recurse | Where-Object {
  $_.FullName -ne $list
})
if ($actual.Count -ne $records.Count) { throw 'Quantidade de arquivos diverge do manifesto.' }
foreach ($file in $actual) {
  $relative = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
  if (-not $expected.ContainsKey($relative)) { throw "Arquivo extra: $relative" }
}
Write-Output "Integridade de $($records.Count) arquivos aprovada."
Write-Output 'SHA-256 detecta alterações acidentais; autenticidade requer assinatura digital independente.'
