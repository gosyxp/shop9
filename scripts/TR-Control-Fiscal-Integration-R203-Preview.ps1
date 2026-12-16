param([ValidateSet('Activate','Status')][string]$Action='Status')

$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or $config.User -ne 'admin@trcontrol.local.test'){
 throw 'Instância local inesperada; ativação recusada.'
}
$database='tr_control_r203_fiscal_integration_20261213'
$build='.next-r203-fiscal-integration-r3'
$port=3129
$runtime=Join-Path $app '.local-demo\r203-fiscal-integration-3129'
$marker=Join-Path $runtime 'database-ready.json'
$backup=Join-Path $app 'dist\recovery\r203-prechange-20261213\tr-control-r202-current.dump'
$manifestPath=Join-Path $app 'dist\recovery\r203-prechange-20261213\backup-manifest.json'
$migration=Join-Path $app 'supabase\migrations\202612100030_fiscal_execution_queue.sql'
$dfeMigration=Join-Path $app 'supabase\migrations\202612100031_fiscal_dfe_checkpoint.sql'
$numberMigration=Join-Path $app 'supabase\migrations\202612100032_fiscal_numbering_synthetic.sql'
$metadataMigration=Join-Path $app 'supabase\migrations\202612100033_fiscal_dfe_summary_metadata.sql'
$health="http://127.0.0.1:$port/api/local/status"
function Test-Health {
 try {$r=Invoke-RestMethod -Uri $health -TimeoutSec 2; return $r.server -eq 'available' -and $r.database -eq 'available'} catch {return $false}
}
if($Action -eq 'Status'){
 Write-Host "Prévia R20.3: $(if(Test-Health){'ativa'}else{'indisponível'}) — http://127.0.0.1:$port/login"
 return
}
if(-not (Test-Path -LiteralPath (Join-Path $app $build))){throw 'Build isolado R20.3 ausente.'}
if(-not (Test-Path -LiteralPath $backup) -or -not (Test-Path -LiteralPath $manifestPath)){throw 'Backup R20.1 ausente.'}
$manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if($manifest.database -ne 'tr_control_r202_fiscal_execution_20261213' -or $manifest.catalogLines -lt 900 -or
 (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $manifest.dumpHash){throw 'Checksum ou catálogo do backup R20.1 divergente.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
& (Join-Path $bin 'pg_ctl.exe') status -D (Join-Path $instance 'data') *> $null
if($LASTEXITCODE -ne 0){
 & (Join-Path $bin 'pg_ctl.exe') -D (Join-Path $instance 'data') -l (Join-Path $instance 'logs\postgres.log') -o "-h 127.0.0.1 -p $($config.Port)" -w start
 if($LASTEXITCODE -ne 0){throw 'PostgreSQL local indisponível.'}
}
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$env:PGCONNECT_TIMEOUT='5'
try {
 $exists=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d postgres -At -v ON_ERROR_STOP=1 -c "select count(*) from pg_database where datname='$database'"
 if($LASTEXITCODE -ne 0){throw 'Consulta de base local falhou.'}
 if($exists -eq '0'){
  & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p $config.Port -U postgres $database
  if($LASTEXITCODE -ne 0){throw 'Criação da base R20.3 falhou.'}
  & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $config.Port -U postgres -d $database $backup
  if($LASTEXITCODE -ne 0){throw 'Restauração da base R20.3 falhou; base parcial preservada para diagnóstico.'}
  $counts=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select (select count(*) from products),(select count(*) from customers),(select count(*) from suppliers),(select count(*) from sales)"
  if($LASTEXITCODE -ne 0 -or $counts -notmatch '^\d+\|\d+\|\d+\|\d+$'){throw 'Contagem de restauração inválida.'}
  [pscustomobject]@{database=$database;sourceHash=$manifest.dumpHash;counts=$counts;createdUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding UTF8
  Write-Host "Base R20.3 restaurada: $counts (produtos|clientes|fornecedores|vendas)."
 } elseif(-not (Test-Path -LiteralPath $marker)){throw 'Base R20.3 existente sem prova de restauração; nenhuma alteração aplicada.'}
 $applied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.fiscal_execution_jobs') is not null"
 if($LASTEXITCODE -ne 0){throw 'Verificação de migração R20.3 falhou.'}
 if($applied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $migration
  if($LASTEXITCODE -ne 0){throw 'Migração R20.3 falhou.'}
  Write-Host 'Fila de preparação sintética aplicada à base R20.3.'
 }
 $dfeApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.fiscal_dfe_checkpoints') is not null"
 if($LASTEXITCODE -ne 0){throw 'Verificação da migração DF-e falhou.'}
 if($dfeApplied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $dfeMigration
  if($LASTEXITCODE -ne 0){throw 'Migração DF-e R20.3 falhou.'}
  Write-Host 'Checkpoint e caixa de entrada DF-e sintéticos aplicados à base R20.3.'
 }
 $numberApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.fiscal_number_sequences') is not null"
 if($LASTEXITCODE -ne 0){throw 'Verificação da migração de numeração falhou.'}
 if($numberApplied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $numberMigration
  if($LASTEXITCODE -ne 0){throw 'Migração de numeração R20.3 falhou.'}
  Write-Host 'Numeração fiscal sintética aplicada à base R20.3.'
 }
 $metadataApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select exists(select 1 from information_schema.columns where table_schema='public' and table_name='fiscal_dfe_inbox' and column_name='supplier_cnpj')"
 if($LASTEXITCODE -ne 0){throw 'Verificação da migração de metadados DF-e falhou.'}
 if($metadataApplied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $metadataMigration
  if($LASTEXITCODE -ne 0){throw 'Migração de metadados DF-e R20.3 falhou.'}
  Write-Host 'Metadados de resumo DF-e aplicados à base R20.3.'
 }
} finally {Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue}
if(Test-Health){Write-Host "Prévia R20.3 ativa em http://127.0.0.1:$port/login";return}
if(@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0){throw "Porta $port ocupada; nenhum processo foi encerrado."}
$runtimeSecret=Get-Content -LiteralPath (Join-Path $instance 'secrets\runtime.dpapi') -Raw | ConvertTo-SecureString
$runtimePassword=[System.Net.NetworkCredential]::new('',$runtimeSecret).Password
$env:TR_CONTROL_MODE='local'
$env:TR_CONTROL_LOCAL_DATABASE_URL="postgresql://tr_control_runtime:$runtimePassword@127.0.0.1:$($config.Port)/$database"
$env:TR_CONTROL_BUILD_DIST_DIR=$build
$node=(Get-Command node -ErrorAction Stop).Source
$next=Join-Path $app 'node_modules\next\dist\bin\next'
try {
 $process=Start-Process -FilePath $node -ArgumentList @("`"$next`"",'start','-H','127.0.0.1','-p',[string]$port) -WorkingDirectory $app -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'next.out.log') -RedirectStandardError (Join-Path $runtime 'next.err.log')
 [string]$process.Id | Set-Content -LiteralPath (Join-Path $runtime 'next.pid')
} finally {Remove-Item Env:TR_CONTROL_MODE,Env:TR_CONTROL_LOCAL_DATABASE_URL,Env:TR_CONTROL_BUILD_DIST_DIR -ErrorAction SilentlyContinue}
for($i=0;$i -lt 40;$i++){
 if(Test-Health){Write-Host "Prévia R20.3 sintética ativa em http://127.0.0.1:$port/login (PID $($process.Id)).";return}
 if($process.HasExited){break}
 Start-Sleep -Milliseconds 500
}
throw "Prévia R20.3 não ficou saudável. Consulte $runtime."
