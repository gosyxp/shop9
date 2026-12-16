param([string]$Destination='dist\recovery\r202-current-20261213')

$ErrorActionPreference='Stop'
$app=(Resolve-Path -LiteralPath (Split-Path $PSScriptRoot -Parent)).Path
$target=[IO.Path]::GetFullPath((Join-Path $app $Destination))
$recovery=[IO.Path]::GetFullPath((Join-Path $app 'dist\recovery'))
if(-not $target.StartsWith($recovery+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Destino fora da pasta de recuperação.'}
if(-not (Test-Path -LiteralPath $target)){New-Item -ItemType Directory -Path $target | Out-Null}

$paths=@('src','supabase','scripts','assets','public','docs','package.json','package-lock.json','tsconfig.json','next.config.ts','AGENTS.md')
foreach($path in $paths){if(-not (Test-Path -LiteralPath (Join-Path $app $path))){throw "Fonte ausente: $path"}}
$archive=Join-Path $target 'source-r202-current.zip'
if(-not (Test-Path -LiteralPath $archive)){
  Push-Location $app
  try{Compress-Archive -Path $paths -DestinationPath $archive -CompressionLevel Optimal -ErrorAction Stop}finally{Pop-Location}
}
if((Get-Item -LiteralPath $archive).Length -lt 100000){throw 'Arquivo de fonte incompleto.'}

$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância local inesperada; dump recusado.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
$data=Join-Path $instance 'data'
& (Join-Path $bin 'pg_ctl.exe') status -D $data *> $null
if($LASTEXITCODE -ne 0){
  & (Join-Path $bin 'pg_ctl.exe') -D $data -l (Join-Path $instance 'logs\postgres.log') -o "-h 127.0.0.1 -p $($config.Port)" -w start
  if($LASTEXITCODE -ne 0){throw 'PostgreSQL local da demonstração não iniciou.'}
}
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$dump=Join-Path $target 'tr-control-r202-current.dump'
if(Test-Path -LiteralPath $dump){
  if((Get-Item -LiteralPath $dump).Length -ne 0){throw 'Dump R20.2 já existe; nenhum arquivo foi substituído.'}
  Remove-Item -LiteralPath $dump
}
try{
  & (Join-Path $bin 'pg_dump.exe') -w -h 127.0.0.1 -p 55462 -U postgres -d tr_control_r202_fiscal_execution_20261213 -Fc -f $dump
  if($LASTEXITCODE -ne 0){throw 'Dump R20.2 falhou.'}
  $catalog=& (Join-Path $bin 'pg_restore.exe') --list $dump
  if($LASTEXITCODE -ne 0 -or @($catalog).Count -lt 100){throw 'Catálogo do dump R20.2 inválido.'}
}finally{Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue}
foreach($path in @($archive,$dump)){
  $file=Get-Item -LiteralPath $path
  $hash=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  Write-Host "$($file.Name) | $($file.Length) bytes | SHA256 $hash"
}
$manifest=[pscustomobject]@{
  database='tr_control_r202_fiscal_execution_20261213'
  sourceHash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  dumpHash=(Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash
  catalogLines=@($catalog).Count
  createdUtc=(Get-Date).ToUniversalTime().ToString('o')
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $target 'backup-manifest.json') -Encoding UTF8
Write-Host "Catálogo do dump R20.2: $(@($catalog).Count) linhas."

