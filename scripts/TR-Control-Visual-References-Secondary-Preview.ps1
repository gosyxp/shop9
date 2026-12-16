param([ValidateSet('Start','Status')][string]$Action = 'Status')

$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance = Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config = Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if ($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462) {
  throw 'A instância indicada não é a base sintética isolada da prévia.'
}
$build = '.next-r16-references-polish2'
if (-not (Test-Path -LiteralPath (Join-Path $app $build))) { throw 'Compilação visual não encontrada.' }
$port = 3122
$runtime = Join-Path $app '.local-demo\r16-visual-3122'
$pidFile = Join-Path $runtime 'next.pid'
$url = "http://127.0.0.1:$port/api/local/status"
function Get-Health {
  try {
    $response = Invoke-RestMethod -Uri $url -TimeoutSec 2
    return $response.server -eq 'available' -and $response.database -eq 'available'
  } catch { return $false }
}
if ($Action -eq 'Status') {
  Write-Host "Prévia 3122: $(if (Get-Health) { 'ativa' } else { 'indisponível' })"
  return
}
if (Get-Health) { Write-Host 'Prévia visual local já ativa na porta 3122.'; return }
$occupied = @(netstat -ano -p tcp | Where-Object {
  $_ -match '^\s*TCP\s+\S+:3122\s+\S+:0\s+\S+\s+\d+\s*$'
}).Count -gt 0
if ($occupied) { throw 'Porta 3122 ocupada; nenhum processo foi interrompido.' }
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$secret = Get-Content -LiteralPath (Join-Path $instance 'secrets\runtime.dpapi') -Raw | ConvertTo-SecureString
$password = [System.Net.NetworkCredential]::new('', $secret).Password
$env:TR_CONTROL_MODE = 'local'
$env:TR_CONTROL_LOCAL_DATABASE_URL = "postgresql://tr_control_runtime:$password@127.0.0.1:$($config.Port)/$($config.Database)"
$env:TR_CONTROL_BUILD_DIST_DIR = $build
$next = Join-Path $app 'node_modules\next\dist\bin\next'
$node = (Get-Command node -ErrorAction Stop).Source
try {
  $process = Start-Process -FilePath $node -ArgumentList @("`"$next`"", 'start', '-H', '127.0.0.1', '-p', [string]$port) `
    -WorkingDirectory $app -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $runtime 'next.out.log') -RedirectStandardError (Join-Path $runtime 'next.err.log')
  [string]$process.Id | Set-Content -LiteralPath $pidFile
} finally {
  Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR -ErrorAction SilentlyContinue
}
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  if (Get-Health) { Write-Host "Prévia visual local ativada em http://127.0.0.1:$port (PID $($process.Id))."; return }
  if ($process.HasExited) { break }
  Start-Sleep -Milliseconds 500
}
throw "A prévia 3122 não ficou saudável; consulte $runtime."
