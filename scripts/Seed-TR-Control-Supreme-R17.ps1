$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância sintética de origem não reconhecida.'}
$marker=Join-Path $app '.local-demo\r17-supreme-3123\database-ready.json'
if(-not (Test-Path -LiteralPath $marker)){throw 'Base R17 isolada ainda não foi preparada.'}
$protected=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$password=[System.Net.NetworkCredential]::new('',$protected).Password
$env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$password@127.0.0.1:$($config.Port)/tr_control_r17_supreme_20261212"
try{
  & node (Join-Path $app 'scripts\seed-r17-supreme.mjs');if($LASTEXITCODE -ne 0){throw 'Carga de produtos R17 não concluída.'}
  & node (Join-Path $app 'scripts\seed-r17-expenses.mjs');if($LASTEXITCODE -ne 0){throw 'Carga financeira R17 não concluída.'}
}
finally{Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL -ErrorAction SilentlyContinue}
