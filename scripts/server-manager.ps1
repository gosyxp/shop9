param(
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [string]$AppRoot = (Split-Path $PSScriptRoot -Parent),
  [int]$HttpPort = 3107,
  [string]$BackupDir,
  [switch]$CheckInternet
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$app = (Resolve-Path -LiteralPath $AppRoot).Path
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw | ConvertFrom-Json
if (-not $BackupDir -and $config.BackupDir) { $BackupDir = [string]$config.BackupDir }
$pgctl = Join-Path $config.PgBin 'pg_ctl.exe'
if (-not (Test-Path -LiteralPath $pgctl)) { throw 'PostgreSQL da instância não encontrado.' }
$manager = Join-Path $PSScriptRoot 'server-native.ps1'
$serviceManager = Join-Path $PSScriptRoot 'service-windows.ps1'
$buildDir = if (Test-Path -LiteralPath (Join-Path $app '.next-package')) { '.next-package' } else { '.next' }
$manifest = Join-Path (Split-Path $app -Parent) 'package-manifest.json'
$version = if (Test-Path -LiteralPath $manifest) {
  (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version
} else { 'desenvolvimento' }

$form = New-Object System.Windows.Forms.Form
$form.Text = 'TR CONTROL SERVER MANAGER'
$form.Size = New-Object System.Drawing.Size(940, 760)
$form.MinimumSize = New-Object System.Drawing.Size(840, 720)
$form.StartPosition = 'CenterScreen'
$form.BackColor = [System.Drawing.Color]::FromArgb(13, 20, 34)
$form.ForeColor = [System.Drawing.Color]::FromArgb(233, 240, 249)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)

function Add-Label([string]$value, [int]$x, [int]$y, [int]$width, [int]$height, [int]$size, [bool]$bold) {
  $label = New-Object System.Windows.Forms.Label
  $label.Text = $value
  $label.Location = New-Object System.Drawing.Point($x, $y)
  $label.Size = New-Object System.Drawing.Size($width, $height)
  $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
  $label.Font = New-Object System.Drawing.Font('Segoe UI', $size, $style)
  $label.ForeColor = [System.Drawing.Color]::FromArgb(233, 240, 249)
  $form.Controls.Add($label)
  return $label
}
function Add-Button([string]$value, [int]$x, [int]$y, [scriptblock]$action) {
  $button = New-Object System.Windows.Forms.Button
  $button.Text = $value
  $button.Location = New-Object System.Drawing.Point($x, $y)
  $button.Size = New-Object System.Drawing.Size(160, 42)
  $button.FlatStyle = 'Flat'
  $button.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(61, 83, 108)
  $button.BackColor = [System.Drawing.Color]::FromArgb(29, 48, 72)
  $button.ForeColor = [System.Drawing.Color]::White
  $button.Add_Click($action)
  $form.Controls.Add($button)
  return $button
}

$null = Add-Label 'TR CONTROL' 30 22 400 30 12 $true
$null = Add-Label 'SERVER MANAGER' 30 56 650 48 26 $true
$null = Add-Label 'Estado do servidor local e operações de manutenção' 32 110 770 30 10 $false
$statusLabel = Add-Label 'Verificando…' 32 160 850 250 11 $false
$statusLabel.BackColor = [System.Drawing.Color]::FromArgb(20, 32, 49)
$statusLabel.Padding = New-Object System.Windows.Forms.Padding(18)

$output = New-Object System.Windows.Forms.TextBox
$output.Location = New-Object System.Drawing.Point(32, 540)
$output.Size = New-Object System.Drawing.Size(850, 160)
$output.Multiline = $true
$output.ReadOnly = $true
$output.ScrollBars = 'Vertical'
$output.BackColor = [System.Drawing.Color]::FromArgb(6, 13, 24)
$output.ForeColor = [System.Drawing.Color]::FromArgb(214, 226, 239)
$output.Font = New-Object System.Drawing.Font('Consolas', 9)
$output.Anchor = 'Bottom,Left,Right'
$form.Controls.Add($output)

function Test-ExternalTcp {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $attempt = $client.BeginConnect('1.1.1.1', 443, $null, $null)
    if (-not $attempt.AsyncWaitHandle.WaitOne(1500)) { return $false }
    $client.EndConnect($attempt)
    return $true
  } catch { return $false }
  finally { $client.Close() }
}

function Refresh-Status {
  $dbService = Get-Service -Name 'TRControlPostgres' -ErrorAction SilentlyContinue
  $appService = Get-Service -Name 'TRControlApp' -ErrorAction SilentlyContinue
  $pg = $false
  & $pgctl -D (Join-Path $root 'data') status *> $null
  $pg = $LASTEXITCODE -eq 0
  $http = $false
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$HttpPort/api/local/status" -TimeoutSec 2
    $http = $health.server -eq 'available' -and $health.database -eq 'available'
  } catch { }
  $internet = 'não testada'
  if ($CheckInternet) {
    $internet = if (Test-ExternalTcp) { 'ALCANÇÁVEL' } else { 'INDISPONÍVEL' }
  }
  $ip = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -ExpandProperty IPAddress -First 2) -join ', '
  if (-not $ip) { $ip = 'não detectado' }
  $drive = Get-PSDrive -Name ([System.IO.Path]::GetPathRoot($root)[0])
  $space = [math]::Round($drive.Free / 1GB, 1)
  $latest = if ($BackupDir -and (Test-Path -LiteralPath $BackupDir)) {
    Get-ChildItem -LiteralPath $BackupDir -Filter 'tr-control-*.json' -File |
      Sort-Object Name -Descending | Select-Object -First 1
  } else { $null }
  $backup = 'não encontrado no destino configurado'
  if ($latest) {
    try {
      $record = Get-Content -LiteralPath $latest.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      $when = ([DateTimeOffset]$record.createdUtc).ToLocalTime().ToString('dd/MM/yyyy HH:mm')
      $state = if (-not (Test-Path -LiteralPath (Join-Path $BackupDir $record.archive) -PathType Leaf)) {
        'arquivo ausente'
      } elseif ($record.restoreVerified -eq $true) { 'restauração verificada' } else { 'restauração pendente' }
      $backup = "$when ($state)"
    } catch { $backup = 'manifesto inválido' }
  }
  $lanConfig = Join-Path $root 'lan.json'
  $lan = 'desabilitada'
  $devices = 'não configurados'
  if (Test-Path -LiteralPath $lanConfig) {
    try {
      $lanSettings = Get-Content -LiteralPath $lanConfig -Raw | ConvertFrom-Json
      $lanOrigin = "https://$($lanSettings.hostname):$($lanSettings.port)"
      $lan = "$lanOrigin — indisponível ou certificado não confiável"
      try {
        $lanHealth = Invoke-RestMethod -Uri "$lanOrigin/tr-control/health" -TimeoutSec 2
        if ($lanHealth.gateway -eq 'available') { $lan = "$lanOrigin — gateway disponível" }
      } catch { }
      if (Test-Path -LiteralPath $lanSettings.registryFile) {
        $registry = Get-Content -LiteralPath $lanSettings.registryFile -Raw | ConvertFrom-Json
        $all = @($registry.devices)
        $active = @($all | Where-Object { $_.active -eq $true })
        $devices = "$($all.Count) cadastrados / $($active.Count) ativos"
      }
    } catch { $lan = 'configuração inválida ou sem acesso'; $devices = 'indisponíveis' }
  }
  $statusLabel.Text = @"
Servidor HTTP: $(if ($http) { 'ATIVO' } else { 'INDISPONÍVEL' })     PostgreSQL: $(if ($pg) { 'ATIVO' } else { 'PARADO' })
Serviço HTTP: $(if ($appService) { $appService.Status } else { 'não instalado' })     Serviço PostgreSQL: $(if ($dbService) { $dbService.Status } else { 'não instalado' })
Operação local: $(if ($http -and $pg) { 'DISPONÍVEL' } else { 'INDISPONÍVEL' })
Saída TCP externa (opcional): $internet
Versão do pacote: $version     PostgreSQL: $(& (Join-Path $config.PgBin 'postgres.exe') --version)
Computador: $env:COMPUTERNAME     IPv4: $ip     HTTP: $HttpPort
Espaço livre: $space GB     Último backup: $backup
LAN: $lan
Terminais: $devices
Instância: $root
"@
}
function Run-Action([string]$action) {
  try {
    $appService = Get-CimInstance Win32_Service -Filter "Name='TRControlApp'" -ErrorAction SilentlyContinue
    $dbService = Get-CimInstance Win32_Service -Filter "Name='TRControlPostgres'" -ErrorAction SilentlyContinue
    if (($appService -or $dbService) -and -not ($appService -and $dbService)) {
      throw 'Registro parcial de serviços detectado; ação recusada.'
    }
    $useService = $action -in @('start','stop','restart') -and $appService -and $dbService
    if ($useService) {
      $expectedService = Join-Path (Split-Path $app -Parent) 'service\TRControlApp.exe'
      if ($appService.PathName -notlike "*$expectedService*") {
        throw 'O serviço registrado pertence a outra instalação; ação recusada.'
      }
    }
    $args = @{ Action=$action; InstanceRoot=$root; HttpPort=$HttpPort }
    if ($useService) {
      $args.PackageRoot = Split-Path $app -Parent
    } else {
      $args.AppRoot = $app
      $args.BuildDir = $buildDir
    }
    if ($action -eq 'backup') {
      if (-not $BackupDir) { throw 'Configure -BackupDir para executar backup.' }
      $args.BackupDir = $BackupDir
    }
    $script = if ($useService) { $serviceManager } else { $manager }
    $result = & $script @args 2>&1 | Out-String
    $output.Text = $result.Trim()
  } catch {
    $output.Text = $_.Exception.Message
  }
  Refresh-Status
}

$null = Add-Button 'Atualizar estado' 32 428 { Refresh-Status }
$null = Add-Button 'Iniciar' 202 428 { Run-Action 'start' }
$null = Add-Button 'Parar' 372 428 { Run-Action 'stop' }
$null = Add-Button 'Reiniciar' 542 428 { Run-Action 'restart' }
$null = Add-Button 'Backup' 712 428 { Run-Action 'backup' }
$null = Add-Button 'Abrir sistema' 32 480 {
  try { Start-Process "http://127.0.0.1:$HttpPort/login" }
  catch { $output.Text = $_.Exception.Message }
}
$null = Add-Button 'Diagnosticar' 202 480 { Run-Action 'diagnose' }
$null = Add-Button 'Abrir logs' 372 480 {
  try {
    $logs = Join-Path $root 'logs'
    if (-not (Test-Path -LiteralPath $logs -PathType Container)) { throw 'Pasta de logs não encontrada.' }
    Start-Process explorer.exe -ArgumentList @("`"$logs`"")
  } catch { $output.Text = $_.Exception.Message }
}
$null = Add-Button 'Exportar diagnóstico' 542 480 {
  try {
    $directory = Join-Path $root 'diagnostics'
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $filename = 'server-status-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ') + '.txt'
    $target = Join-Path $directory $filename
    $details = & $manager -Action diagnose -InstanceRoot $root -AppRoot $app -BuildDir $buildDir -HttpPort $HttpPort 2>&1 | Out-String
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw 'Diagnóstico não foi concluído.' }
    $details | Set-Content -LiteralPath $target -Encoding UTF8
    $output.Text = "Diagnóstico local salvo em $target"
  } catch { $output.Text = $_.Exception.Message }
}

$form.Add_Shown({ Refresh-Status })
[void]$form.ShowDialog()
