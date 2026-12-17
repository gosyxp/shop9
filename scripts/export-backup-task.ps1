# Export a task for the Windows account that owns the installation's DPAPI secret.
# This command only creates a local XML file. It never registers or runs a task.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$ServerRoot,
  [Parameter(Mandatory=$true)][string]$InstanceRoot,
  [Parameter(Mandatory=$true)][string]$BackupDir,
  [Parameter(Mandatory=$true)][string]$OutputXml,
  [ValidatePattern('^([01][0-9]|2[0-3]):[0-5][0-9]$')][string]$At = '18:00'
)
$ErrorActionPreference = 'Stop'
function LocalFolder([string]$value) {
  if ($value -notmatch '^[a-zA-Z]:[\\/]' -or $value -match '["%\r\n]') {
    throw 'Use um caminho local absoluto sem aspas ou variaveis.'
  }
  $path = [IO.Path]::GetFullPath($value).TrimEnd('\')
  if ($path.Length -lt 4) { throw 'Use uma pasta dedicada.' }
  return $path
}
$server=LocalFolder $ServerRoot
$instance=LocalFolder $InstanceRoot
$target=LocalFolder $BackupDir
foreach ($folder in @($server, $instance)) {
  if ($target -eq $folder -or $target.StartsWith("$folder\",[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Escolha uma pasta de backup fora do servidor e da instancia.'
  }
}
if ([IO.Path]::GetExtension($OutputXml) -ne '.xml') { throw 'Informe um novo arquivo XML.' }
$script=Join-Path $server 'app\scripts\backup-native.ps1'
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw 'backup-native.ps1 ausente.' }
$action = '-NoProfile -NonInteractive -File "' + $script + '" -InstanceRoot "' + $instance + '" -BackupDir "' + $target + '"'
$arguments=[Security.SecurityElement]::Escape($action)
$executable=[Security.SecurityElement]::Escape((Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'))
$user=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$start=(Get-Date -Format 'yyyy-MM-dd')+'T'+$At+':00'
$xml=@"
<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>TR Control - backup diario do PostgreSQL local</Description></RegistrationInfo>
  <Triggers><CalendarTrigger><StartBoundary>$start</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>
  <Principals><Principal id="Owner"><UserId>$user</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT2H</ExecutionTimeLimit></Settings>
  <Actions Context="Owner"><Exec><Command>$executable</Command><Arguments>$arguments</Arguments></Exec></Actions>
</Task>
"@
$path=[IO.Path]::GetFullPath($OutputXml)
$bytes=[Text.Encoding]::UTF8.GetBytes($xml)
$file=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $file.Write($bytes,0,$bytes.Length) } finally { $file.Dispose() }
Write-Output "Arquivo gerado em $path. Nenhum agendamento foi instalado."
