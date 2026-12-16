$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância local inesperada.'}
if(-not (Test-Path -LiteralPath (Join-Path $app '.local-demo\r17-supreme-3123\database-ready.json'))){throw 'Base R17 não preparada.'}
$env:TR_CONTROL_MODE='local'
$secure=Get-Content -LiteralPath (Join-Path $instance 'secrets\runtime.dpapi') -Raw | ConvertTo-SecureString
$password=[System.Net.NetworkCredential]::new('',$secure).Password
$env:TR_CONTROL_LOCAL_DATABASE_URL="postgresql://tr_control_runtime:$password@127.0.0.1:$($config.Port)/tr_control_r17_supreme_20261212"
$env:TR_CONTROL_BUILD_DIST_DIR='.next-r17-supreme-r6'
try{& node (Join-Path $app 'node_modules\next\dist\bin\next') start -H 127.0.0.1 -p 3123}
finally{Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR -ErrorAction SilentlyContinue}
