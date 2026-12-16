$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância local inesperada.'}
$database='tr_control_r203_fiscal_integration_20261213'
$fixture=Join-Path $app 'docs\evidence\r203\controlled-dfe-response.xml'
if(-not (Test-Path -LiteralPath $fixture)){throw 'Fixture controlada ausente.'}
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$password=[System.Net.NetworkCredential]::new('',$secret).Password
$escaped=[uri]::EscapeDataString($password)
$env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$escaped@127.0.0.1:$($config.Port)/$database"
try{
 & node (Join-Path $app 'scripts\Fiscal-Record-Controlled-Dfe.mjs') $fixture
 if($LASTEXITCODE -ne 0){throw 'Importação DF-e controlada falhou.'}
}finally{Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL -ErrorAction SilentlyContinue}
