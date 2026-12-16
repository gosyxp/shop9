$ErrorActionPreference='Stop'
$preview=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'TR-Control-Supreme-Business-R19-Preview.ps1')).Path
$desktop=[Environment]::GetFolderPath('Desktop')
if(-not $desktop -or -not (Test-Path -LiteralPath $desktop)){throw 'Área de trabalho não encontrada.'}
$target=Join-Path $desktop ('TR CONTROL ' + [char]0x2014 + ' SUPREME BUSINESS R19.lnk')
if(Test-Path -LiteralPath $target){throw 'Atalho R19 já existe. Nenhum atalho foi substituído.'}
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($target)
$shortcut.TargetPath=(Get-Command powershell.exe).Source
$shortcut.Arguments="-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$preview`" -Action Activate"
$shortcut.WorkingDirectory=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$shortcut.Description='Abre a prévia local sintética TR Control Supreme Business R19 em 127.0.0.1:3125'
$shortcut.IconLocation=(Resolve-Path -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'terminal\assets\tr-control.ico')).Path
$shortcut.Save()
Write-Host "Atalho criado: $target"
