$ErrorActionPreference='Stop'
$script=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'TR-Control-Supreme-R17-Preview.ps1')).Path
$desktop=[Environment]::GetFolderPath('Desktop')
if(-not $desktop -or -not (Test-Path -LiteralPath $desktop)){throw 'Área de trabalho não encontrada.'}
$target=Join-Path $desktop ('TR Control ' + [char]0x2014 + ' Supreme Edition.lnk')
if(Test-Path -LiteralPath $target){throw 'Atalho R17 já existe. Nenhum atalho foi substituído.'}
$shell=New-Object -ComObject WScript.Shell
$candidates=@(Get-ChildItem -LiteralPath $desktop -Filter 'TR Control*Supreme Edition.lnk' -File)
if($candidates.Count -eq 1){
  $old=$shell.CreateShortcut($candidates[0].FullName)
  if($old.Description -like '*R17 em 127.0.0.1:3123'){
    Rename-Item -LiteralPath $candidates[0].FullName -NewName (Split-Path $target -Leaf)
    Write-Host "Atalho R17 renomeado: $target"
    return
  }
}
$shortcut=$shell.CreateShortcut($target)
$shortcut.TargetPath=(Get-Command powershell.exe).Source
$shortcut.Arguments="-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$script`" -Action Activate"
$shortcut.WorkingDirectory=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$shortcut.Description='Abre a prévia local sintética TR Control Supreme Edition R17 em 127.0.0.1:3123'
$shortcut.IconLocation=(Resolve-Path -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'terminal\assets\tr-control.ico')).Path
$shortcut.Save()
Write-Host "Atalho criado: $target"
