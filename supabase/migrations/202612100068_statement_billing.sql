-- Do not rewrite old manual identifiers when introducing the statement reader.
create function public.guard_statement_identity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.account_id::text||':'||trim(new.bank_reference),0));
  if exists(select from public.financial_reconciliations where account_id=new.account_id and bank_reference=trim(new.bank_reference))
    then raise exception 'statement reference already used';end if;
  return new;
end; $$;
create trigger unique_statement_reference before insert on public.financial_reconciliations
 for each row execute function public.guard_statement_identity();

create function public.match_bank_statement(p_company_id uuid,p_branch_id uuid,p_account_id uuid,p_rows jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare v_row jsonb;v_tx public.financial_transactions%rowtype;v_n int:=0;v_zone text;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write')
    or not exists(select from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id and id=p_account_id and active and kind='bank')
    then raise exception 'bank account unavailable' using errcode='42501';end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 250
    then raise exception 'invalid statement';end if;
  v_zone:=public.company_timezone(p_company_id);
  for v_row in select value from jsonb_array_elements(p_rows) order by value->>'transaction_id' loop
    select * into v_tx from public.financial_transactions where id=(v_row->>'transaction_id')::uuid and account_id=p_account_id
      and company_id=p_company_id and branch_id=p_branch_id for update;
    if not found or abs((v_tx.created_at at time zone v_zone)::date-(v_row->>'date')::date)>5
      or (v_row->>'amount')::bigint is distinct from v_tx.delta_cents then raise exception 'divergent transaction';end if;
    perform public.reconcile_bank_transaction(v_tx.id,v_row->>'reference',(v_row->>'date')::date,
      (v_row->>'amount')::bigint,(v_row->>'request')::uuid);
    v_n:=v_n+1;
  end loop;
  return v_n;
end; $$;
revoke all on function public.match_bank_statement(uuid,uuid,uuid,jsonb) from public;
grant execute on function public.match_bank_statement(uuid,uuid,uuid,jsonb) to authenticated;

create table public.collection_slips(
  id uuid primary key default gen_random_uuid(), company_id uuid not null,branch_id uuid not null,
  entry_id uuid not null references public.financial_entries(id), amount_cents bigint not null check(amount_cents>0),
  due_at date not null,provider text not null,reference text not null unique,
  status text not null check(status in ('issued','paid','cancelled')),request_key uuid unique not null,
  created_by uuid not null default auth.uid() references auth.users(id),created_at timestamptz not null default now(),
  resolved_at timestamptz,settlement_id uuid unique references public.financial_settlements(id),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create unique index active_slip on public.collection_slips(entry_id) where status='issued';
alter table public.collection_slips enable row level security;
create policy collection_slips_read on public.collection_slips for select to authenticated
 using(public.has_branch_permission(company_id,branch_id,'finance.read'));
grant select on public.collection_slips to authenticated;
create trigger audit_collection_slips after insert or update on public.collection_slips for each row execute function public.audit_operational_change();

create function public.demo_collection(p_company_id uuid,p_branch_id uuid,p_action text,p_entry uuid,
  p_slip uuid,p_amount bigint,p_account uuid,p_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_entry public.financial_entries%rowtype;v_doc public.collection_slips%rowtype;v_settlement uuid;
begin
  if not public.is_demo_ledger() or not public.has_branch_permission(p_company_id,p_branch_id,'finance.write')
    then raise exception 'demonstration unavailable' using errcode='42501';end if;
  select * into v_entry from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id
    and id=p_entry and kind='income' for update;
  if not found or p_key is null then raise exception 'entry unavailable';end if;
  if p_action='issue' then
    select * into v_doc from public.collection_slips where request_key=p_key;
    if found then
      if v_doc.entry_id=p_entry and v_doc.amount_cents=p_amount then return v_doc.id;end if;
      raise exception 'idempotency key reused';
    end if;
    if v_entry.status<>'open' or v_entry.amount_cents-v_entry.paid_cents is distinct from p_amount
      or v_entry.due_at is null then raise exception 'slip balance changed';end if;
    insert into public.collection_slips(company_id,branch_id,entry_id,amount_cents,due_at,provider,reference,status,request_key)
    values(p_company_id,p_branch_id,p_entry,p_amount,v_entry.due_at,'tr-control-simulation',
      'TR-TESTE-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,14)),'issued',p_key) returning id into v_doc.id;
  else
    select * into v_doc from public.collection_slips where id=p_slip and entry_id=p_entry and provider='tr-control-simulation'
      and company_id=p_company_id and branch_id=p_branch_id for update;
    if not found or v_doc.amount_cents is distinct from p_amount then raise exception 'slip mismatch';end if;
    if p_action='cancel' then
      if v_doc.status='paid' then raise exception 'slip already paid';end if;
      update public.collection_slips set status='cancelled',resolved_at=now() where id=v_doc.id and status='issued';
    elsif p_action='settle' then
      if v_doc.status='paid' and exists(select from public.financial_settlements
        where id=v_doc.settlement_id and request_key=p_key and account_id=p_account) then return v_doc.id;end if;
      if v_doc.status<>'issued' or v_entry.status<>'open' or v_entry.amount_cents-v_entry.paid_cents<>v_doc.amount_cents
        or v_entry.due_at is distinct from v_doc.due_at then raise exception 'slip balance changed';end if;
      if not exists(select from public.financial_accounts where id=p_account and kind='bank' and active and
          company_id=p_company_id and branch_id=p_branch_id) then raise exception 'bank account unavailable';end if;
      v_settlement:=public.settle_financial_entry(p_entry,p_account,p_amount,0,0,p_key);
      update public.collection_slips set status='paid',settlement_id=v_settlement,resolved_at=now() where id=v_doc.id;
    else raise exception 'invalid slip operation';end if;
  end if;
  return v_doc.id;
end; $$;
revoke all on function public.demo_collection(uuid,uuid,text,uuid,uuid,bigint,uuid,uuid) from public;
grant execute on function public.demo_collection(uuid,uuid,text,uuid,uuid,bigint,uuid,uuid) to authenticated;

-- Any separate settlement or return changing the balance voids an outstanding simulated slip.
create function public.stale_slip() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.collection_slips set status='cancelled',resolved_at=now() where entry_id=new.id
    and provider='tr-control-simulation' and status='issued'
    and (new.status<>'open' or new.amount_cents-new.paid_cents<>amount_cents or due_at is distinct from new.due_at);
  return new;
end; $$;
create trigger expire_slip after update of amount_cents,paid_cents,due_at,status on public.financial_entries
 for each row execute function public.stale_slip();

create function public.demo_collection_batch(p_company_id uuid,p_branch_id uuid,p_account uuid,p_items jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare i jsonb;n int:=0;
begin
  if not public.is_demo_ledger() or not public.has_branch_permission(p_company_id,p_branch_id,'finance.write')
    then raise exception 'demonstration unavailable' using errcode='42501';end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 250
    or (select count(distinct x->>'id') from jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items)
    then raise exception 'invalid batch';end if;
  for i in select value from jsonb_array_elements(p_items) order by value->>'entry_id' loop
    if not exists(select from public.collection_slips where id=(i->>'id')::uuid and reference=i->>'reference'
       and due_at=(i->>'due_at')::date and company_id=p_company_id and branch_id=p_branch_id)
       then raise exception 'slip mismatch';end if;
    perform public.demo_collection(p_company_id,p_branch_id,'settle',(i->>'entry_id')::uuid,
      (i->>'id')::uuid,(i->>'amount_cents')::bigint,p_account,(i->>'key')::uuid);
    n:=n+1;
  end loop;
  return n;
end; $$;
revoke all on function public.demo_collection_batch(uuid,uuid,uuid,jsonb) from public;
grant execute on function public.demo_collection_batch(uuid,uuid,uuid,jsonb) to authenticated;

create function public.pending_matches(p_company_id uuid,p_branch_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text;result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then raise exception 'finance denied' using errcode='42501';end if;
  v_zone:=public.company_timezone(p_company_id);
  select coalesce(jsonb_agg(tx),'[]'::jsonb) into result from (
    select t.id,t.account_id,(t.created_at at time zone v_zone)::date as day,t.delta_cents,t.description
    from public.financial_transactions t join public.financial_accounts a on a.id=t.account_id
    left join public.financial_reconciliations r on r.transaction_id=t.id
    where t.company_id=p_company_id and t.branch_id=p_branch_id and a.kind='bank' and a.active and r.id is null
      and t.created_at>=((p_month-5)::timestamp at time zone v_zone)
      and t.created_at<((p_month+interval '1 month 5 days') at time zone v_zone)
    order by t.created_at desc,t.id limit 2000
  ) tx;
  return result;
end; $$;
revoke all on function public.pending_matches(uuid,uuid,date) from public;
grant execute on function public.pending_matches(uuid,uuid,date) to authenticated;
