param([ValidateSet('Start','Status')][string]$Action = 'Start')

$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance = Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$configPath = Join-Path $instance 'instance.json'
if (-not (Test-Path -LiteralPath $configPath)) { throw 'Base sintética da prévia não encontrada.' }
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462) {
  throw 'A instância indicada não é a base sintética isolada da prévia.'
}
$url = 'http://127.0.0.1:3122/app/b70afbe8-567f-4614-8655-fcd043a00fe7/000463c2-25ac-4d2b-bb42-27f990bf5ef6/pos'
& (Join-Path $PSScriptRoot 'TR-Control-Visual-References-Secondary-Preview.ps1') -Action $Action
if ($Action -eq 'Start') {
  Write-Host 'Prévia local com dados sintéticos. Nenhuma homologação foi declarada.'
  Start-Process -FilePath 'explorer.exe' -ArgumentList $url
}
