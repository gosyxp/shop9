$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$folder=Join-Path $app 'dist\recovery\r201-current-20261213'
$manifest=Get-Content -LiteralPath (Join-Path $folder 'backup-manifest.json') -Raw | ConvertFrom-Json
$archive=Join-Path $folder 'source-r201-current.zip'
$dump=Join-Path $folder 'tr-control-r201-current.dump'
if($manifest.database -ne 'tr_control_r201_fiscal_master_20261212' -or
  $manifest.sourceHash -ne (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -or
  $manifest.dumpHash -ne (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash -or
  $manifest.catalogLines -lt 900){throw 'Manifesto ou hashes R20.1 divergentes.'}
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância local inesperada.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$database='tr_control_r201_recovery_check_20261213'
try{
 $exists=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p 55462 -U postgres -d postgres -At -v ON_ERROR_STOP=1 -c "select count(*) from pg_database where datname='$database'"
 if($LASTEXITCODE -ne 0){throw 'Consulta de base local falhou.'}
 if($exists -ne '0'){throw 'Base de validação já existe; restauração recusada para preservar dados.'}
 & (Join-Path $bin 'createdb.exe') -w -h 127.0.0.1 -p 55462 -U postgres $database
 if($LASTEXITCODE -ne 0){throw 'Criação da base de validação falhou.'}
 & (Join-Path $bin 'pg_restore.exe') --exit-on-error --no-owner -w -h 127.0.0.1 -p 55462 -U postgres -d $database $dump
 if($LASTEXITCODE -ne 0){throw 'Restauração R20.1 falhou; base isolada preservada para diagnóstico.'}
 $result=& (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p 55462 -U postgres -d $database -At -v ON_ERROR_STOP=1 -c "select (select count(*) from products),(select count(*) from customers),(select count(*) from suppliers),(select count(*) from sales),(select count(*) from fiscal_test_certificates where active),position('between 1 and 150' in pg_get_functiondef('public.stage_nfe_import(uuid,uuid,jsonb,text,text)'::regprocedure))>0"
 if($LASTEXITCODE -ne 0 -or $result -notmatch '^103\|3\|3\|3\|1\|t$'){throw "Restauração inconsistente: $result"}
 Write-Host "Backup R20.1 restaurado e validado em $database : $result (produtos|clientes|fornecedores|vendas|certificado de teste|150 itens)."
}finally{Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue}
