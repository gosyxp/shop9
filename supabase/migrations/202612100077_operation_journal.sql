-- Private, branch-scoped receipts. They make retries safe even when an entire
-- group of changes is committed just before the client loses its connection.
create table public.operation_journal (
  id uuid primary key,
  company_id uuid not null,
  branch_id uuid not null,
  actor_id uuid not null references auth.users(id),
  action text not null check(length(action) between 2 and 60),
  payload_hash bytea not null,
  result jsonb,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create index operation_history on public.operation_journal(company_id,branch_id,created_at desc);
alter table public.operation_journal enable row level security;
revoke all on public.operation_journal from public,authenticated;

-- No direct grants. Only called after the domain permission check. No file
-- contents, free-form customer data or external credentials in this journal.
create function public.claim_operation(p_co uuid,p_br uuid,p_key uuid,p_action text,p_body jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare v_old public.operation_journal%rowtype; v_hash bytea;
begin
  if auth.uid() is null or p_key is null or p_action is null or jsonb_typeof(p_body) is distinct from 'object' then
    raise exception 'invalid operation'; end if;
  v_hash:=sha256(convert_to(p_body::text,'UTF8'));
  insert into public.operation_journal(id,company_id,branch_id,actor_id,action,payload_hash)
    values(p_key,p_co,p_br,auth.uid(),p_action,v_hash) on conflict(id) do nothing;
  if found then return null; end if;
  select * into v_old from public.operation_journal where id=p_key;
  if v_old.company_id=p_co and v_old.branch_id=p_br and v_old.actor_id=auth.uid()
    and v_old.action=p_action and v_old.payload_hash=v_hash and v_old.result is not null then
    return v_old.result; end if;
  raise exception 'operation key reused';
end; $$;
revoke all on function public.claim_operation(uuid,uuid,uuid,text,jsonb) from public,authenticated;

create function public.finish_operation(p_key uuid,p_result jsonb)
returns jsonb language plpgsql set search_path='' as $$
begin
  update public.operation_journal set result=p_result where id=p_key and actor_id=auth.uid() and result is null;
  if not found or p_result is null then raise exception 'invalid receipt'; end if;
  return p_result;
end; $$;
revoke all on function public.finish_operation(uuid,jsonb) from public,authenticated;
