param([ValidateSet('Activate','Restart','Status','Access')][string]$Action='Status')

$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or $config.User -ne 'admin@trcontrol.local.test'){throw 'Instância de origem não corresponde à base sintética R16.'}
$database='tr_control_r19_business_20261212'
$build='.next-r19-business-r9'
$runtime=Join-Path $app '.local-demo\r19-business-3125'
$marker=Join-Path $runtime 'database-ready.json'
$seedMarker=Join-Path $runtime 'demo-seed-ready.json'
$backup=Join-Path $app 'dist\recovery\r19-prechange-20261212\tr-control-r18-before-r19.dump'
$backupManifest=Join-Path $app 'dist\recovery\r19-prechange-20261212\backup-manifest.json'
$migration=Join-Path $app 'supabase\migrations\202612100021_cash_session_breakdown.sql'
$commercialMigration=Join-Path $app 'supabase\migrations\202612100022_commercial_documents.sql'
$revisionMigration=Join-Path $app 'supabase\migrations\202612100023_quote_revision.sql'
$sellerMigration=Join-Path $app 'supabase\migrations\202612100024_sales_performance.sql'
$commercialSellerMigration=Join-Path $app 'supabase\migrations\202612100025_commercial_seller.sql'
$nfeMigration=Join-Path $app 'supabase\migrations\202612100026_nfe_import.sql'
$port=3125
$health="http://127.0.0.1:$port/api/local/status"
function Test-Health {
  try{$response=Invoke-RestMethod -Uri $health -TimeoutSec 2;return $response.server -eq 'available' -and $response.database -eq 'available'}catch{return $false}
}
if($Action -eq 'Access'){
  $credentialPath=Join-Path $instance 'secrets\operator.dpapi'
  if(-not (Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $credentialPath)){throw 'Base R19 ou credencial sintética não encontrada.'}
  $protected=Get-Content -LiteralPath $credentialPath -Raw | ConvertTo-SecureString
  $demoPassword=[System.Net.NetworkCredential]::new('',$protected).Password
  try{
    Write-Host "Prévia R19: http://127.0.0.1:$port/login"
    Write-Host 'Usuário: admin@trcontrol.local.test'
    Write-Host "Senha sintética local: $demoPassword"
  }finally{$demoPassword=$null}
  return
}
if($Action -eq 'Status'){
  Write-Host "Prévia R19: $(if(Test-Health){'ativa'}else{'indisponível'})"
  return
}
if(-not (Test-Path -LiteralPath (Join-Path $app $build))){throw 'Compilação R19 não encontrada.'}
if(-not (Test-Path -LiteralPath $backup) -or -not (Test-Path -LiteralPath $backupManifest)){throw 'Dump de recuperação R18 e manifesto são obrigatórios antes de ativar a R19.'}
$manifest=Get-Content -LiteralPath $backupManifest -Raw | ConvertFrom-Json
if($manifest.database -ne 'tr_control_r18_supreme_20261212' -or $manifest.catalogLines -lt 100 -or
  (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $manifest.dumpHash){throw 'Dump R18 ou checksum divergente.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
& (Join-Path $bin 'pg_ctl.exe') status -D (Join-Path $instance 'data') *> $null
if($LASTEXITCODE -ne 0){
  & (Join-Path $bin 'pg_ctl.exe') -D (Join-Path $instance 'data') -l (Join-Path $instance 'logs\postgres.log') -o "-h 127.0.0.1 -p $($config.Port)" -w start
  if($LASTEXITCODE -ne 0){throw 'PostgreSQL local da demonstração não iniciou.'}
}
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$env:PGCONNECT_TIMEOUT='5'
try{
  $exists=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d postgres -At -v ON_ERROR_STOP=1 -c "select count(*) from pg_database where datname='$database'"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível consultar o PostgreSQL local.'}
  if($exists -eq '0'){
    & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p $config.Port -U postgres $database
    if($LASTEXITCODE -ne 0){throw 'Não foi possível criar a base R19.'}
    & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $config.Port -U postgres -d $database $backup
    if($LASTEXITCODE -ne 0){throw 'A restauração falhou. A base parcial foi preservada para diagnóstico.'}
    $counts=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select (select count(*) from products),(select count(*) from customers),(select count(*) from suppliers),(select count(*) from sales)"
    if($LASTEXITCODE -ne 0 -or $counts -notmatch '^\d+\|\d+\|\d+\|\d+$'){throw 'A base restaurada não passou na contagem inicial.'}
    [pscustomobject]@{database=$database;sourceBackup=(Split-Path $backup -Leaf);sourceHash=$manifest.dumpHash;counts=$counts;createdUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding UTF8
    Write-Host "Base sintética R19 isolada criada: $counts (produtos|clientes|fornecedores|vendas)."
  }elseif(-not (Test-Path -LiteralPath $marker)){
    throw 'Base R19 existente sem marcador de restauração concluída. Nenhuma alteração foi feita.'
  }
  $applied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.cash_session_breakdown(uuid)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar a migração de caixa R19.'}
  if($applied -ne 't'){
    if(-not (Test-Path -LiteralPath $migration)){throw 'Migração de caixa R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $migration
    if($LASTEXITCODE -ne 0){throw 'Migração de caixa R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Migração de caixa aplicada somente à base sintética R19.'
  }
  $commercialApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.convert_order_to_cash_sale(uuid,uuid)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar a migração comercial R19.'}
  if($commercialApplied -ne 't'){
    if(-not (Test-Path -LiteralPath $commercialMigration)){throw 'Migração comercial R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $commercialMigration
    if($LASTEXITCODE -ne 0){throw 'Migração comercial R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Orçamentos e pedidos aplicados somente à base sintética R19.'
  }
  $revisionApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.revise_quote(uuid,timestamp with time zone,uuid,date,jsonb,bigint,bigint,bigint,text)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar a revisão de orçamentos R19.'}
  if($revisionApplied -ne 't'){
    if(-not (Test-Path -LiteralPath $revisionMigration)){throw 'Migração de revisão R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $revisionMigration
    if($LASTEXITCODE -ne 0){throw 'Migração de revisão R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Edição e duplicação de orçamentos aplicadas somente à base sintética R19.'
  }
  $sellerApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.salesperson_performance(uuid,uuid,date,date)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar vendedores R19.'}
  if($sellerApplied -ne 't'){
    if(-not (Test-Path -LiteralPath $sellerMigration)){throw 'Migração de vendedores R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $sellerMigration
    if($LASTEXITCODE -ne 0){throw 'Migração de vendedores R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Vendedores e comissões estimadas aplicados somente à base sintética R19.'
  }
  $commercialSellerApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.convert_order_to_cash_sale_with_seller(uuid,uuid)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar o vínculo comercial do vendedor R19.'}
  if($commercialSellerApplied -ne 't'){
    if(-not (Test-Path -LiteralPath $commercialSellerMigration)){throw 'Migração comercial do vendedor R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $commercialSellerMigration
    if($LASTEXITCODE -ne 0){throw 'Migração comercial do vendedor R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Vendedor vinculado a orçamentos, pedidos e vendas na base sintética R19.'
  }
  $nfeApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.stage_nfe_import(uuid,uuid,jsonb,text,text)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar a migração XML R19.'}
  if($nfeApplied -ne 't'){
    if(-not (Test-Path -LiteralPath $nfeMigration)){throw 'Migração XML R19 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $nfeMigration
    if($LASTEXITCODE -ne 0){throw 'Migração XML R19 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Importação XML aplicada somente à base sintética R19.'
  }
  if(-not (Test-Path -LiteralPath $seedMarker)){
    $escapedPassword=[uri]::EscapeDataString($env:PGPASSWORD)
    $env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$escapedPassword@127.0.0.1:$($config.Port)/$database"
    try{
      & node (Join-Path $app 'scripts\seed-r19-business.mjs')
      if($LASTEXITCODE -ne 0){throw 'Carga sintética R19 falhou; a prévia não foi iniciada.'}
      [pscustomobject]@{database=$database;seed='seed-r19-business.mjs';createdUtc=(Get-Date).ToUniversalTime().ToString('o')} |
        ConvertTo-Json | Set-Content -LiteralPath $seedMarker -Encoding UTF8
    }finally{Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL -ErrorAction SilentlyContinue}
  }
}finally{Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue}
if($Action -eq 'Restart' -and (Test-Health)){
  $pidFile=Join-Path $runtime 'next.pid'
  if(-not (Test-Path -LiteralPath $pidFile)){throw 'PID da prévia R19 não encontrado; nenhuma parada foi feita.'}
  $previewPid=[int](Get-Content -LiteralPath $pidFile -Raw)
  $listener=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
  $processInfo=Get-CimInstance Win32_Process -Filter "ProcessId=$previewPid" -ErrorAction Stop
  $command=[string]$processInfo.CommandLine
  if($listener.OwningProcess -ne $previewPid -or -not $command.Contains('node_modules\next\dist\bin\next') -or -not $command.Contains('-p 3125')){throw 'Processo na porta R19 não corresponde à prévia registrada; nenhuma parada foi feita.'}
  Stop-Process -Id $previewPid -Force
  for($attempt=0;$attempt -lt 20 -and @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0;$attempt++){Start-Sleep -Milliseconds 250}
  Write-Host 'Processo anterior da prévia R19 encerrado.'
}
if(Test-Health){Write-Host "Prévia R19 já ativa em http://127.0.0.1:$port";Start-Process -FilePath 'explorer.exe' -ArgumentList "http://127.0.0.1:$port/login";return}
$occupied=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0
if($occupied){throw "Porta $port ocupada. Nenhum processo foi encerrado."}
$runtimeSecret=Get-Content -LiteralPath (Join-Path $instance 'secrets\runtime.dpapi') -Raw | ConvertTo-SecureString
$runtimePassword=[System.Net.NetworkCredential]::new('',$runtimeSecret).Password
$env:TR_CONTROL_MODE='local'
$env:TR_CONTROL_LOCAL_DATABASE_URL="postgresql://tr_control_runtime:$runtimePassword@127.0.0.1:$($config.Port)/$database"
$env:TR_CONTROL_BUILD_DIST_DIR=$build
$node=(Get-Command node -ErrorAction Stop).Source
$next=Join-Path $app 'node_modules\next\dist\bin\next'
try{
  $process=Start-Process -FilePath $node -ArgumentList @("`"$next`"",'start','-H','127.0.0.1','-p',[string]$port) -WorkingDirectory $app -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'next.out.log') -RedirectStandardError (Join-Path $runtime 'next.err.log')
  [string]$process.Id | Set-Content -LiteralPath (Join-Path $runtime 'next.pid')
}finally{Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR -ErrorAction SilentlyContinue}
for($attempt=0;$attempt -lt 30;$attempt++){
  if(Test-Health){Write-Host "Prévia sintética R19 ativa em http://127.0.0.1:$port (PID $($process.Id)).";Start-Process -FilePath 'explorer.exe' -ArgumentList "http://127.0.0.1:$port/login";return}
  if($process.HasExited){break}
  Start-Sleep -Milliseconds 500
}
throw "A prévia R19 não ficou saudável. Consulte $runtime."


