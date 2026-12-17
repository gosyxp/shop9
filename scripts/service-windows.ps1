param(
  [Parameter(Mandatory = $true)][ValidateSet('prepare','install','start','stop','restart','status','uninstall')][string]$Action,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [string]$PackageRoot = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent),
  [int]$HttpPort = 3107
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$root = (Resolve-Path -LiteralPath $InstanceRoot).Path
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$app = Join-Path $package 'app'
$winSw = Join-Path $package 'service\TRControlApp.exe'
$xmlPath = Join-Path $package 'service\TRControlApp.xml'
$config = Get-Content -LiteralPath (Join-Path $root 'instance.json') -Raw | ConvertFrom-Json
$pgctl = Join-Path $config.PgBin 'pg_ctl.exe'
$pgName = 'TRControlPostgres'
$appName = 'TRControlApp'
if (-not (Test-Path -LiteralPath $pgctl)) { throw 'pg_ctl não encontrado.' }
if (-not (Test-Path -LiteralPath $winSw)) { throw 'WinSW não encontrado no pacote.' }

function Assert-Elevated {
  $principal = [Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Esta ação exige PowerShell elevado com privilégios administrativos.'
  }
}
function Assert-ServiceAbsent([string]$name) {
  if (Get-Service -Name $name -ErrorAction SilentlyContinue) { throw "Serviço $name já existe; instalação anterior preservada." }
}
function Invoke-Checked([string]$file, [string[]]$arguments) {
  & $file @arguments
  if ($LASTEXITCODE -ne 0) { throw "$file falhou com código $LASTEXITCODE." }
}
function Prepare-Xml {
  if ($HttpPort -lt 1024 -or $HttpPort -gt 65535) { throw 'Porta HTTP inválida.' }
  if (-not (Test-Path -LiteralPath (Join-Path $app 'server.js'))) { throw 'Pacote standalone ausente.' }
  $ps = (Get-Command powershell.exe -ErrorAction Stop).Source
  $hostScript = Join-Path $app 'scripts\service-host.ps1'
  $escapedPs = [Security.SecurityElement]::Escape($ps)
  $args = "-NoProfile -NonInteractive -File `"$hostScript`" -InstanceRoot `"$root`" -AppRoot `"$app`" -HttpPort $HttpPort"
  $escapedArgs = [Security.SecurityElement]::Escape($args)
  $logDir = [Security.SecurityElement]::Escape((Join-Path $root 'logs'))
  $xml = @"
<service>
  <id>$appName</id>
  <name>TR Control Server</name>
  <description>Servidor local do TR Control</description>
  <executable>$escapedPs</executable>
  <arguments>$escapedArgs</arguments>
  <startmode>Automatic</startmode>
  <depend>$pgName</depend>
  <logpath>$logDir</logpath>
  <log mode="roll" />
  <onfailure action="restart" delay="10 sec" />
  <serviceaccount><domain>NT AUTHORITY</domain><user>LocalService</user></serviceaccount>
</service>
"@
  [xml]$null = $xml
  [System.IO.File]::WriteAllText($xmlPath, $xml, [System.Text.UTF8Encoding]::new($false))
  Write-Output "Configuração gerada: $xmlPath"
  Write-Output 'WinSW 2.14.2 configurado para NT AUTHORITY\LocalService, sem senha interativa.'
}

function Prepare-ServiceSecret {
  $source = Join-Path $root 'secrets\runtime.dpapi'
  $target = Join-Path $root 'secrets\runtime.machine.dpapi'
  $secure = Get-Content -LiteralPath $source -Raw | ConvertTo-SecureString
  $value = [System.Net.NetworkCredential]::new('', $secure).Password
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($value)
  try {
    if (Test-Path -LiteralPath $target) {
      $existing = [System.Security.Cryptography.ProtectedData]::Unprotect(
        [System.IO.File]::ReadAllBytes($target), $null,
        [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
      try {
        if ([Convert]::ToBase64String($bytes) -ne [Convert]::ToBase64String($existing)) {
          throw 'Segredo de serviço existente diverge do segredo runtime; nenhuma alteração feita.'
        }
      } finally { [Array]::Clear($existing, 0, $existing.Length) }
    } else {
      $encrypted = [System.Security.Cryptography.ProtectedData]::Protect(
        $bytes, $null, [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
      [System.IO.File]::WriteAllBytes($target, $encrypted)
    }
  } finally {
    [Array]::Clear($bytes, 0, $bytes.Length)
    $value = $null
  }
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $secretDir = Join-Path $root 'secrets'
  Invoke-Checked 'icacls.exe' @($secretDir, '/inheritance:r')
  Invoke-Checked 'icacls.exe' @($secretDir, '/grant:r', "*$($sid):(OI)(CI)F", '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-19:(OI)(CI)R')
  Invoke-Checked 'icacls.exe' @($target, '/inheritance:r')
  Invoke-Checked 'icacls.exe' @($target, '/grant:r', "*$($sid):F", '*S-1-5-32-544:F', '*S-1-5-19:R')
  Write-Output 'Segredo runtime de serviço protegido por DPAPI LocalMachine e ACL LocalService.'
}

# Never act on services registered for another package or data directory.
if ($Action -in @('start','stop','restart','uninstall')) {
  $db = Get-CimInstance Win32_Service -Filter "Name='$pgName'" -ErrorAction Stop
  $web = Get-CimInstance Win32_Service -Filter "Name='$appName'" -ErrorAction Stop
  $dbCommand = ([string]$db.PathName).Replace('/', '\')
  $appCommand = ([string]$web.PathName).Replace('/', '\')
  $expectedPg = [regex]::Escape($pgctl.Replace('/', '\'))
  $expectedData = [regex]::Escape((Join-Path $root 'data').Replace('/', '\'))
  $expectedApp = [regex]::Escape($winSw.Replace('/', '\'))
  if (($db -and ($dbCommand -notmatch ('^"?' + $expectedPg + '"?(\s|$)') -or
                 $dbCommand -notmatch ('\s-D\s+"?' + $expectedData + '"?(\s|$)'))) -or
      ($web -and $appCommand -notmatch ('^"?' + $expectedApp + '"?(\s|$)'))) {
    throw 'Serviço de outra instalação detectado. Operação recusada.'
  }
}
switch ($Action) {
  prepare { Prepare-Xml }
  install {
    Assert-Elevated
    Assert-ServiceAbsent $pgName
    Assert-ServiceAbsent $appName
    Prepare-Xml
    [xml]$xml = Get-Content -LiteralPath $xmlPath -Raw
    if ($xml.service.serviceaccount.domain -ne 'NT AUTHORITY' -or
        $xml.service.serviceaccount.user -ne 'LocalService') {
      throw 'Configuração WinSW não usa LocalService; registro recusado.'
    }
    Prepare-ServiceSecret
    # PostgreSQL dedicado recebe somente acesso aos seus dados e logs.
    Invoke-Checked 'icacls.exe' @($root, '/grant', '*S-1-5-19:(RX)')
    Invoke-Checked 'icacls.exe' @((Join-Path $root 'instance.json'), '/grant', '*S-1-5-19:R')
    $lanConfig = Join-Path $root 'lan.json'
    if (Test-Path -LiteralPath $lanConfig) {
      $lan = Get-Content -LiteralPath $lanConfig -Raw | ConvertFrom-Json
      Invoke-Checked 'icacls.exe' @($lanConfig, '/grant', '*S-1-5-19:R')
      foreach ($property in @('certificateFile','privateKeyFile','registryFile','logFile')) {
        $file = [System.IO.Path]::GetFullPath([string]$lan.$property)
        if (-not $file.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
          throw "Arquivo LAN deve permanecer na instância: $property"
        }
        if ($property -in @('privateKeyFile','registryFile') -and
            -not $file.StartsWith((Join-Path $root 'secrets') + [System.IO.Path]::DirectorySeparatorChar,
              [System.StringComparison]::OrdinalIgnoreCase)) {
          throw "Arquivo LAN deve ficar na pasta secrets da instância: $property"
        }
        if ($property -eq 'logFile') {
          $logFolder = Split-Path $file -Parent
          New-Item -ItemType Directory -Path $logFolder -Force | Out-Null
          Invoke-Checked 'icacls.exe' @($logFolder, '/grant', '*S-1-5-19:(OI)(CI)M')
          if (Test-Path -LiteralPath $file) { Invoke-Checked 'icacls.exe' @($file, '/grant', '*S-1-5-19:M') }
        } else {
          if (-not (Test-Path -LiteralPath $file)) { throw "Arquivo LAN ausente: $property" }
          if ($property -in @('privateKeyFile','registryFile')) {
            $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
            Invoke-Checked 'icacls.exe' @($file, '/inheritance:r')
            Invoke-Checked 'icacls.exe' @($file, '/grant:r', "*$($ownerSid):F", '*S-1-5-32-544:F', '*S-1-5-19:R')
          } else { Invoke-Checked 'icacls.exe' @($file, '/grant', '*S-1-5-19:R') }
        }
      }
    }
    foreach ($folder in @('app','runtime','postgres','service')) {
      Invoke-Checked 'icacls.exe' @((Join-Path $package $folder), '/grant', '*S-1-5-19:(OI)(CI)RX', '/T')
    }
    Invoke-Checked 'icacls.exe' @((Join-Path $root 'data'), '/grant', '*S-1-5-19:(OI)(CI)M', '/T')
    Invoke-Checked 'icacls.exe' @((Join-Path $root 'logs'), '/grant', '*S-1-5-19:(OI)(CI)M', '/T')
    Invoke-Checked $pgctl @('register','-N',$pgName,'-D',(Join-Path $root 'data'),'-S','auto','-U','NT AUTHORITY\LocalService','-o',"-h 127.0.0.1 -p $($config.Port)")
    try {
      Invoke-Checked 'sc.exe' @('failure',$pgName,'reset=','86400','actions=','restart/10000/restart/30000/restart/60000')
      Invoke-Checked 'sc.exe' @('failureflag',$pgName,'1')
      Invoke-Checked $winSw @('install')
    }
    catch { Invoke-Checked $pgctl @('unregister','-N',$pgName); throw }
    Write-Output 'Serviços registrados. Inicialização e conta de serviço exigem homologação administrativa.'
  }
  start {
    Assert-Elevated
    if (-not $db -or -not $web) { throw 'Registro de serviços incompleto.' }
    if ($db.State -ne 'Running') { Start-Service -Name $pgName -ErrorAction Stop }
    if ($web.State -ne 'Running') { Invoke-Checked $winSw @('start') }
  }
  stop {
    Assert-Elevated
    Invoke-Checked $winSw @('stopwait')
    Stop-Service -Name $pgName -ErrorAction Stop
  }
  restart {
    Assert-Elevated
    Invoke-Checked $winSw @('stopwait')
    Restart-Service -Name $pgName -ErrorAction Stop
    Invoke-Checked $winSw @('start')
  }
  status {
    foreach ($name in @($pgName,$appName)) {
      $service = Get-Service -Name $name -ErrorAction SilentlyContinue
      Write-Output "$name`: $(if ($service) { $service.Status } else { 'não instalado' })"
    }
  }
  uninstall {
    Assert-Elevated
    $appService = Get-Service -Name $appName -ErrorAction SilentlyContinue
    if ($appService) {
      if ($appService.Status -ne 'Stopped') { Invoke-Checked $winSw @('stopwait') }
      Invoke-Checked $winSw @('uninstall')
    }
    $pgService = Get-Service -Name $pgName -ErrorAction SilentlyContinue
    if ($pgService) {
      if ($pgService.Status -ne 'Stopped') { Stop-Service -Name $pgName -ErrorAction Stop }
      Invoke-Checked $pgctl @('unregister','-N',$pgName)
    }
    Write-Output 'Somente registros dos serviços foram removidos. Dados, backups e configurações preservados.'
  }
}
