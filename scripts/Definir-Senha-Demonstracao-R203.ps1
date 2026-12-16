$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or
   $config.User -ne 'admin@trcontrol.local.test'){
 throw 'Instância local inesperada. A senha não foi alterada.'
}
$database='tr_control_r203_fiscal_integration_20261213'
$marker=Join-Path $app '.local-demo\r203-fiscal-integration-3129\database-ready.json'
if(-not (Test-Path -LiteralPath $marker)){throw 'A base isolada R20.3 não está preparada.'}
Write-Host 'Defina uma senha exclusiva para admin@trcontrol.local.test na demonstração R20.3.'
$first=Read-Host 'Nova senha (mínimo de 14 caracteres)' -AsSecureString
$second=Read-Host 'Confirme a nova senha' -AsSecureString
$password=[Net.NetworkCredential]::new('',$first).Password
$confirmation=[Net.NetworkCredential]::new('',$second).Password
try{
 if($password.Length -lt 14){throw 'A senha deve ter ao menos 14 caracteres.'}
 if($password -cne $confirmation){throw 'As senhas informadas não coincidem.'}
 $adminSecret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
 $adminPassword=[Net.NetworkCredential]::new('',$adminSecret).Password
 $escaped=[uri]::EscapeDataString($adminPassword)
 $env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$escaped@127.0.0.1:$($config.Port)/$database"
 $env:TR_CONTROL_LOCAL_ADMIN_PASSWORD=$password
 try{
  & node (Join-Path $app 'scripts\local-admin.mjs') reset 'admin@trcontrol.local.test'
  if($LASTEXITCODE -ne 0){throw 'Não foi possível alterar a senha nesta base local.'}
 }finally{
  Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL,Env:TR_CONTROL_LOCAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  $adminPassword=$null
 }
 Write-Host 'Senha da demonstração R20.3 definida. Use o atalho na área de trabalho para abrir o login.'
}finally{$password=$null;$confirmation=$null}
