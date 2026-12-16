param([ValidateSet('Activate','Status')][string]$Action = 'Status')

$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance = Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$configPath = Join-Path $instance 'instance.json'
if (-not (Test-Path -LiteralPath $configPath)) { throw 'Base sintética da prévia não encontrada.' }
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462) {
  throw 'A instância indicada não é a base sintética isolada da prévia.'
}
$build = '.next-r16-references-polish2'
if (-not (Test-Path -LiteralPath (Join-Path $app $build))) { throw 'Compilação visual não encontrada.' }
$server = Join-Path $PSScriptRoot 'server-native.ps1'
$next = Join-Path $app 'node_modules\next\dist\bin\next'
function Get-PreviewListenerPids {
  try {
    return @(Get-NetTCPConnection -LocalPort 3121 -State Listen -ErrorAction Stop |
      Select-Object -ExpandProperty OwningProcess -Unique |
      Where-Object { $_ -gt 0 })
  } catch {
    return @(netstat -ano -p tcp | ForEach-Object {
      if ($_ -match '^\s*TCP\s+\S+:3121\s+\S+:0\s+\S+\s+(\d+)\s*$' -and [int]$Matches[1] -gt 0) {
        [int]$Matches[1]
      }
    } | Sort-Object -Unique)
  }
}
if ($Action -eq 'Status') {
  & $server -Action status -InstanceRoot $instance -AppRoot $app -BuildDir $build -HttpPort 3121
  $listeners = @(Get-PreviewListenerPids)
  Write-Host "Processo(s) na porta 3121: $($listeners -join ', ')"
  return
}
& $server -Action stop -InstanceRoot $instance -AppRoot $app -BuildDir $build -HttpPort 3121
$listeners = @(Get-PreviewListenerPids)
foreach ($listenerPid in $listeners) {
  $listener = Get-CimInstance Win32_Process -Filter "ProcessId=$listenerPid" -ErrorAction SilentlyContinue
  $command = [string]$listener.CommandLine
  if (-not $command.Contains($next) -or $command -notmatch '["\s]start\s' -or $command -notmatch '["\s]-p\s+3121(?:\s|$)') {
    throw "Porta 3121 ocupada pelo PID $listenerPid; processo não reconhecido. Nenhum processo adicional foi encerrado."
  }
  Stop-Process -Id $listenerPid -Force
  Write-Host "Prévia antiga parada (PID $listenerPid)."
}
for ($attempt = 0; $attempt -lt 20 -and @(Get-PreviewListenerPids).Count -gt 0; $attempt++) {
  Start-Sleep -Milliseconds 250
}
if (@(Get-PreviewListenerPids).Count -gt 0) { throw 'Porta 3121 ainda ocupada; compilação nova não iniciada.' }
& $server -Action start -InstanceRoot $instance -AppRoot $app -BuildDir $build -HttpPort 3121
Write-Host 'Prévia visual local ativada. Use somente dados sintéticos.'
Start-Process -FilePath 'explorer.exe' -ArgumentList 'http://127.0.0.1:3121/app/b70afbe8-567f-4614-8655-fcd043a00fe7/000463c2-25ac-4d2b-bb42-27f990bf5ef6'
