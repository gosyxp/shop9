param([ValidateSet('Activate','Restart','Status','Access')][string]$Action='Status')

$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462 -or $config.User -ne 'admin@trcontrol.local.test'){throw 'Instância de origem não corresponde à base sintética R16.'}
$database='tr_control_r18_supreme_20261212'
$build='.next-r18-supreme-r2'
$runtime=Join-Path $app '.local-demo\r18-supreme-3124'
$marker=Join-Path $runtime 'database-ready.json'
$searchMarker=Join-Path $runtime 'search-r18-applied.json'
$backup=Join-Path $app 'dist\recovery\r18-prechange-20261212-152503\tr-control-r17-before-r18.dump'
$migration=Join-Path $app 'supabase\migrations\202612100019_product_photos.sql'
$searchMigration=Join-Path $app 'supabase\migrations\202612100020_search_prefix_r18.sql'
$expectedHash='F1DF634B0C8F1D80DEF1D1942A22FDB42172CBA9531F3066F9F1A45D13C12178'
$port=3124
$health="http://127.0.0.1:$port/api/local/status"
function Test-Health {
  try{$response=Invoke-RestMethod -Uri $health -TimeoutSec 2;return $response.server -eq 'available' -and $response.database -eq 'available'}catch{return $false}
}
if($Action -eq 'Access'){
  $credentialPath=Join-Path $instance 'secrets\operator.dpapi'
  if(-not (Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $credentialPath)){throw 'Base R18 ou credencial sintética não encontrada.'}
  $protected=Get-Content -LiteralPath $credentialPath -Raw | ConvertTo-SecureString
  $demoPassword=[System.Net.NetworkCredential]::new('',$protected).Password
  try{
    Write-Host "Prévia R18: http://127.0.0.1:$port/login"
    Write-Host 'Usuário: admin@trcontrol.local.test'
    Write-Host "Senha sintética local: $demoPassword"
  }finally{$demoPassword=$null}
  return
}
if($Action -eq 'Status'){
  Write-Host "Prévia R18: $(if(Test-Health){'ativa'}else{'indisponível'})"
  return
}
if(-not (Test-Path -LiteralPath (Join-Path $app $build))){throw 'Compilação R18 não encontrada.'}
if(-not (Test-Path -LiteralPath $backup) -or (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $expectedHash){throw 'Backup de origem ausente ou checksum divergente.'}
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
    if($LASTEXITCODE -ne 0){throw 'Não foi possível criar a base R18.'}
    & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p $config.Port -U postgres -d $database $backup
    if($LASTEXITCODE -ne 0){throw 'A restauração falhou. A base parcial foi preservada para diagnóstico.'}
    $counts=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select (select count(*) from products),(select count(*) from customers),(select count(*) from suppliers),(select count(*) from sales)"
    if($LASTEXITCODE -ne 0 -or $counts -notmatch '^\d+\|\d+\|\d+\|\d+$'){throw 'A base restaurada não passou na contagem inicial.'}
    [pscustomobject]@{database=$database;sourceBackup=(Split-Path $backup -Leaf);sourceHash=$expectedHash;counts=$counts;createdUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding UTF8
    Write-Host "Base sintética R18 isolada criada: $counts (produtos|clientes|fornecedores|vendas)."
  }elseif(-not (Test-Path -LiteralPath $marker)){
    throw 'Base R18 existente sem marcador de restauração concluída. Nenhuma alteração foi feita.'
  }
  $applied=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select to_regprocedure('public.save_product_photo(uuid,uuid,uuid,text,text)') is not null"
  if($LASTEXITCODE -ne 0){throw 'Não foi possível verificar a migração de fotografias R18.'}
  if($applied -ne 't'){
    if(-not (Test-Path -LiteralPath $migration)){throw 'Migração de fotografias R18 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -v ON_ERROR_STOP=1 -f $migration
    if($LASTEXITCODE -ne 0){throw 'Migração de fotografias R18 falhou; a prévia foi preservada para diagnóstico.'}
    Write-Host 'Migração de fotografias aplicada somente à base sintética R18.'
  }
  if(-not (Test-Path -LiteralPath $searchMarker)){
    if(-not (Test-Path -LiteralPath $searchMigration)){throw 'Migração de pesquisa R18 ausente.'}
    & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d $database -v ON_ERROR_STOP=1 -f $searchMigration
    if($LASTEXITCODE -ne 0){throw 'Migração de pesquisa R18 falhou; a prévia foi preservada para diagnóstico.'}
    [pscustomobject]@{database=$database;migration=(Split-Path $searchMigration -Leaf);appliedUtc=(Get-Date).ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $searchMarker -Encoding UTF8
    Write-Host 'Ordenação de pesquisa R18 aplicada somente à base sintética R18.'
  }
}finally{Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue}
if($Action -eq 'Restart' -and (Test-Health)){
  $pidFile=Join-Path $runtime 'next.pid'
  if(-not (Test-Path -LiteralPath $pidFile)){throw 'PID da prévia R18 não encontrado; nenhuma parada foi feita.'}
  $previewPid=[int](Get-Content -LiteralPath $pidFile -Raw)
  $listener=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
  $processInfo=Get-CimInstance Win32_Process -Filter "ProcessId=$previewPid" -ErrorAction Stop
  $command=[string]$processInfo.CommandLine
  if($listener.OwningProcess -ne $previewPid -or -not $command.Contains('node_modules\next\dist\bin\next') -or -not $command.Contains('-p 3124')){throw 'Processo na porta R18 não corresponde à prévia registrada; nenhuma parada foi feita.'}
  Stop-Process -Id $previewPid -Force
  for($attempt=0;$attempt -lt 20 -and @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count -gt 0;$attempt++){Start-Sleep -Milliseconds 250}
  Write-Host 'Processo anterior da prévia R18 encerrado.'
}
if(Test-Health){Write-Host "Prévia R18 já ativa em http://127.0.0.1:$port";Start-Process -FilePath 'explorer.exe' -ArgumentList "http://127.0.0.1:$port/login";return}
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
  if(Test-Health){Write-Host "Prévia sintética R18 ativa em http://127.0.0.1:$port (PID $($process.Id)).";Start-Process -FilePath 'explorer.exe' -ArgumentList "http://127.0.0.1:$port/login";return}
  if($process.HasExited){break}
  Start-Sleep -Milliseconds 500
}
throw "A prévia R18 não ficou saudável. Consulte $runtime."


