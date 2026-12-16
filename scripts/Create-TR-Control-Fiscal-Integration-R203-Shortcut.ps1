$ErrorActionPreference='Stop'
$launcher=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'Open-TR-Control-R203-Demonstration.ps1')).Path
$desktop=[Environment]::GetFolderPath('Desktop')
if(-not $desktop -or -not (Test-Path -LiteralPath $desktop)){throw 'Área de trabalho não encontrada.'}
$target=Join-Path $desktop ('TR CONTROL ' + [char]0x2014 + ' FISCAL INTEGRATION SUPREME.lnk')
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($target)
$shortcut.TargetPath=(Get-Command powershell.exe).Source
$shortcut.Arguments="-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$launcher`""
$shortcut.WorkingDirectory=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$shortcut.Description='Abre a prévia fiscal R20.3 local e sintética em 127.0.0.1:3129'
$shortcut.IconLocation=(Resolve-Path -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'terminal\assets\tr-control.ico')).Path
$shortcut.Save()
Write-Host "Atalho R20.3 atualizado: $target"
