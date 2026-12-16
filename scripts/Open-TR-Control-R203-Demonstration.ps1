$ErrorActionPreference='Stop'
$preview=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'TR-Control-Fiscal-Integration-R203-Preview.ps1')).Path
& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $preview -Action Activate
if($LASTEXITCODE -ne 0){throw 'A prévia R20.3 não foi ativada.'}
$url='http://127.0.0.1:3129/login'
Start-Process -FilePath $url
