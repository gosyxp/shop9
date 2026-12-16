$ErrorActionPreference='Stop'
$preview=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'TR-Control-Supreme-Professional-R20-Preview.ps1')).Path
$desktop=[Environment]::GetFolderPath('Desktop')
if(-not $desktop -or -not (Test-Path -LiteralPath $desktop)){throw 'Área de trabalho não encontrada.'}
$target=Join-Path $desktop ('TR CONTROL ' + [char]0x2014 + ' FISCAL INTELLIGENCE R20.lnk')
if(Test-Path -LiteralPath $target){Write-Host "Atalho R20 já existe: $target";return}
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($target)
$shortcut.TargetPath=(Get-Command powershell.exe).Source
$shortcut.Arguments="-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$preview`" -Action Activate"
$shortcut.WorkingDirectory=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$shortcut.Description='Abre o Fiscal Intelligence R20 local sintético em 127.0.0.1:3126'
$shortcut.IconLocation=(Resolve-Path -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'terminal\assets\tr-control.ico')).Path
$shortcut.Save()
Write-Host "Atalho criado: $target"
