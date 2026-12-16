$ErrorActionPreference='Stop'
$instance=Join-Path $env:LOCALAPPDATA 'TR Control\R16-preview-20261212'
$config=Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
if($config.Database -ne 'tr_control_verify_0d47f32049bc' -or $config.Port -ne 55462){throw 'Instância local inesperada.'}
$bin=(Resolve-Path -LiteralPath $config.PgBin).Path
$secret=Get-Content -LiteralPath (Join-Path $instance 'secrets\postgres.dpapi') -Raw | ConvertTo-SecureString
$env:PGPASSWORD=[System.Net.NetworkCredential]::new('',$secret).Password
$query=@'
begin transaction read only;
select 'SESSION' as record_type,cs.id::text as id,cs.register_name as label,cs.status,cs.opening_cents,cs.expected_cents,cs.counted_cents,cs.variance_cents from public.cash_sessions cs order by cs.opened_at;
select 'SALE' as record_type,s.id::text as id,cs.register_name as label,s.status,s.total_cents,s.cash_session_id::text as session_id,s.completed_at from public.sales s join public.cash_sessions cs on cs.id=s.cash_session_id order by s.completed_at;
select 'MOVEMENT' as record_type,m.id::text as id,cs.register_name as label,m.kind,m.delta_cents,m.sale_payment_id::text as payment_id,m.created_at from public.cash_movements m join public.cash_sessions cs on cs.id=m.session_id order by m.created_at;
rollback;
'@
try{
  & (Join-Path $bin 'psql.exe') -w -h 127.0.0.1 -p $config.Port -U postgres -d tr_control_r18_supreme_20261212 -P pager=off -v ON_ERROR_STOP=1 -c $query
  if($LASTEXITCODE -ne 0){throw 'Auditoria R18 falhou.'}
}finally{Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue}
