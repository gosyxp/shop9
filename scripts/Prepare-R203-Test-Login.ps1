$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or $config.User -ne 'admin@trcontrol.local.test'){
 throw 'Instância sintética inesperada.'
}
$database='tr_control_r203_fiscal_integration_20261213'
$runtime=Join-Path $app '.local-demo\r203-fiscal-integration-3129'
$secretPath=Join-Path $runtime 'test-operator.dpapi'
if(Test-Path -LiteralPath $secretPath){Write-Host 'Credencial de teste R20.3 já preparada.';return}
if(-not (Test-Path -LiteralPath (Join-Path $runtime 'database-ready.json'))){throw 'Base R20.3 sem prova de restauração.'}
$bytes=New-Object byte[] 32
$rng=[Security.Cryptography.RandomNumberGenerator]::Create()
try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
$newPassword=[Convert]::ToBase64String($bytes)
[Array]::Clear($bytes,0,$bytes.Length)
$adminSecret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$adminPassword=[System.Net.NetworkCredential]::new('',$adminSecret).Password
$escaped=[uri]::EscapeDataString($adminPassword)
$env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$escaped@127.0.0.1:$($config.Port)/$database"
$env:TR_CONTROL_LOCAL_ADMIN_PASSWORD=$newPassword
try{
 & node (Join-Path $app 'scripts\local-admin.mjs') reset 'admin@trcontrol.local.test'
 if($LASTEXITCODE -ne 0){throw 'Redefinição do usuário sintético falhou.'}
 $protected=ConvertTo-SecureString -String $newPassword -AsPlainText -Force | ConvertFrom-SecureString
 [IO.File]::WriteAllText($secretPath,$protected,[Text.UTF8Encoding]::new($true))
 Write-Host 'Credencial de teste R20.3 preparada e protegida por DPAPI CurrentUser.'
}finally{
 Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL,Env:TR_CONTROL_LOCAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
 $newPassword=$null;$adminPassword=$null
}
