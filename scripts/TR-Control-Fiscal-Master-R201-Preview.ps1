param([ValidateSet('Activate','Restart','Status')][string]$Action='Status')

$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or $config.User -ne 'admin@trcontrol.local.test'){throw 'Instância de origem não corresponde à demonstração sintética.'}
$database='tr_control_r201_fiscal_master_20261212'
$build='.next-r201-fiscal-master-r3'
$port=3127
$runtime=Join-Path $app '.local-demo\r201-fiscal-master-3127'
$marker=Join-Path $runtime 'database-ready.json'
$seedMarker=Join-Path $runtime 'certificate-seed-ready.json'
$backup=Join-Path $app 'dist\recovery\r201-prechange-20261212\tr-control-r20-current.dump'
$manifestPath=Join-Path $app 'dist\recovery\r201-prechange-20261212\backup-manifest.json'
$migration=Join-Path $app 'supabase\migrations\202612100028_fiscal_test_certificates.sql'
$bulkMigration=Join-Path $app 'supabase\migrations\202612100029_nfe_150_items.sql'
$health="http://127.0.0.1:$port/api/local/status"
function Test-Health{try{$r=Invoke-RestMethod -Uri $health -TimeoutSec 2;return $r.server -eq 'available' -and $r.database -eq 'available'}catch{return $false}}
if($Action -eq 'Status'){Write-Host "Prévia R20.1: $(if(Test-Health){'ativa'}else{'indisponível'}) — http://127.0.0.1:$port/login";return}
if(-not (Test-Path -LiteralPath (Join-Path $app $build))){throw 'Build R20.1 ausente.'}
if(-not (Test-Path -LiteralPath $backup) -or -not (Test-Path -LiteralPath $manifestPath)){throw 'Backup R20 validado é obrigatório.'}
$manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if($manifest.database -ne 'tr_control_r20_fiscal_20261212' -or $manifest.catalogLines -lt 900 -or (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $manifest.dumpHash){throw 'Backup R20 ou checksum divergente.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
& (Join-Path $bin 'pg_ctl.exe') status -D (Join-Path $instance 'data') *> $null
if($LASTEXITCODE -ne 0){& (Join-Path $bin 'pg_ctl.exe') -D (Join-Path $instance 'data') -l (Join-Path $instance 'logs\postgres.log') -o "-h 127.0.0.1 -p $($config.Port)" -w start;if($LASTEXITCODE -ne 0){throw 'PostgreSQL local indisponível.'}}
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$env:PGCONNECT_TIMEOUT='5'
try{
 $exists=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d postgres -At -v ON_ERROR_STOP=1 -c "select count(*) from pg_database where datname='$database'"
 if($LASTEXITCODE -ne 0){throw 'Consulta local de base falhou.'}
 if($exists -eq '0'){
  & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p $config.Port -U postgres $database
  if($LASTEXITCODE -ne 0){throw 'Criação da base R20.1 falhou.'}
  & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $config.Port -U postgres -d $database $backup
  if($LASTEXITCODE -ne 0){throw 'Restauração R20.1 falhou; base parcial preservada para diagnóstico.'}
  $counts=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select (select count(*) from products),(select count(*) from customers),(select count(*) from suppliers),(select count(*) from sales)"
  if($LASTEXITCODE -ne 0 -or $counts -notmatch '^\d+\|\d+\|\d+\|\d+$'){throw 'Contagem de restauração inválida.'}
  [pscustomobject]@{database=$database;sourceBackup=(Split-Path $backup -Leaf);sourceHash=$manifest.dumpHash;counts=$counts;createdUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding UTF8
  Write-Host "Base R20.1 isolada restaurada: $counts (produtos|clientes|fornecedores|vendas)."
 }elseif(-not (Test-Path -LiteralPath $marker)){throw 'Base R20.1 existente sem prova de restauração. Nenhuma alteração foi feita.'}
 $applied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.fiscal_test_certificates') is not null"
 if($LASTEXITCODE -ne 0){throw 'Verificação da migração fiscal falhou.'}
 if($applied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $migration
  if($LASTEXITCODE -ne 0){throw 'Migração R20.1 falhou.'}
  Write-Host 'Migração de certificados de teste aplicada à base R20.1 sintética.'
 }
 $bulkApplied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select position('between 1 and 150' in pg_get_functiondef('public.stage_nfe_import(uuid,uuid,jsonb,text,text)'::regprocedure))>0"
 if($LASTEXITCODE -ne 0){throw 'Verificação da migração de 150 itens falhou.'}
 if($bulkApplied -ne 't'){
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database --single-transaction -v ON_ERROR_STOP=1 -f $bulkMigration
  if($LASTEXITCODE -ne 0){throw 'Migração R20.1 de 150 itens falhou.'}
  Write-Host 'Limite de 150 itens aplicado à base R20.1 sintética.'
 }
 if(-not (Test-Path -LiteralPath $seedMarker)){
  $escapedPassword=[uri]::EscapeDataString($env:PGPASSWORD)
  $env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL="postgresql://postgres:$escapedPassword@127.0.0.1:$($config.Port)/$database"
  try{& node (Join-Path $app 'scripts\seed-r201-certificate.mjs');if($LASTEXITCODE -ne 0){throw 'Carga de certificado sintético R20.1 falhou.'}}
  finally{Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL -ErrorAction SilentlyContinue}
  [pscustomobject]@{database=$database;seed='seed-r201-certificate.mjs';createdUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $seedMarker -Encoding UTF8
 }
}finally{Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue}
if($Action -eq 'Restart' -and (Test-Health)){
 $pidFile=Join-Path $runtime 'next.pid';if(-not (Test-Path -LiteralPath $pidFile)){throw 'PID R20.1 ausente; nenhuma parada foi feita.'}
 $previewPid=[int](Get-Content -LiteralPath $pidFile -Raw)
 $listener=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
 $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$previewPid" -ErrorAction Stop
 if($listener.OwningProcess -ne $previewPid -or -not ([string]$proc.CommandLine).Contains('node_modules\next\dist\bin\next') -or -not ([string]$proc.CommandLine).Contains('-p 3127')){throw 'Processo da porta não corresponde à prévia R20.1.'}
 Stop-Process -Id $previewPid -Force
 for($i=0;$i -lt 20 -and @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0;$i++){Start-Sleep -Milliseconds 250}
}
if(Test-Health){Write-Host "Prévia R20.1 ativa em http://127.0.0.1:$port/login";return}
if(@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0){throw "Porta $port ocupada. Nenhum processo foi encerrado."}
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
for($i=0;$i -lt 40;$i++){
 if(Test-Health){Write-Host "Prévia R20.1 sintética ativa em http://127.0.0.1:$port/login (PID $($process.Id)).";return}
 if($process.HasExited){break}
 Start-Sleep -Milliseconds 500
}
throw "Prévia R20.1 não ficou saudável. Consulte $runtime."
