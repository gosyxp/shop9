-- Append-only manual matching of bank transactions to statement lines.
alter table public.financial_transactions add constraint financial_transactions_scope_id
  unique(company_id,branch_id,id);
create table public.financial_reconciliations(
  id uuid primary key default gen_random_uuid(), company_id uuid not null,branch_id uuid not null,
  transaction_id uuid not null unique, account_id uuid not null,
  bank_reference text not null check(length(trim(bank_reference)) between 4 and 120),
  statement_date date not null, amount_cents bigint not null check(amount_cents<>0),
  actor_id uuid not null references auth.users(id),request_key uuid not null unique,
  created_at timestamptz not null default now(),
  foreign key(company_id,branch_id,transaction_id)
    references public.financial_transactions(company_id,branch_id,id),
  foreign key(company_id,branch_id,account_id)
    references public.financial_accounts(company_id,branch_id,id)
);
create index financial_reconciliations_scope on public.financial_reconciliations(company_id,branch_id,created_at desc);
alter table public.financial_reconciliations enable row level security;
create policy financial_reconciliations_read on public.financial_reconciliations for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'finance.read'));
grant select on public.financial_reconciliations to authenticated;
create trigger financial_reconciliations_immutable before update or delete on public.financial_reconciliations
  for each row execute function public.deny_pos_journal_mutation();

create or replace function public.reconcile_bank_transaction(p_transaction_id uuid,p_bank_reference text,
  p_statement_date date,p_amount_cents bigint,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_tx public.financial_transactions%rowtype;v_account public.financial_accounts%rowtype;
  v_existing public.financial_reconciliations%rowtype;v_id uuid;
begin
  if p_request_key is null or p_statement_date is null or p_amount_cents is null
    or length(trim(coalesce(p_bank_reference,''))) not between 4 and 120 then
    raise exception 'invalid bank reconciliation'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.financial_reconciliations where request_key=p_request_key;
  if found then
    if v_existing.transaction_id=p_transaction_id and v_existing.bank_reference=trim(p_bank_reference)
      and v_existing.statement_date=p_statement_date and v_existing.amount_cents=p_amount_cents
      and public.has_branch_permission(v_existing.company_id,v_existing.branch_id,'finance.write')
    then return v_existing.id; end if;
    raise exception 'idempotency key reused' using errcode='42501';
  end if;
  select * into v_tx from public.financial_transactions where id=p_transaction_id for update;
  if not found or not public.has_branch_permission(v_tx.company_id,v_tx.branch_id,'finance.write') then
    raise exception 'bank transaction unavailable' using errcode='42501'; end if;
  select * into v_account from public.financial_accounts where id=v_tx.account_id
    and company_id=v_tx.company_id and branch_id=v_tx.branch_id;
  if not found or v_account.kind<>'bank' or v_tx.delta_cents<>p_amount_cents then
    raise exception 'statement does not match bank transaction'; end if;
  if exists(select 1 from public.financial_reconciliations where transaction_id=p_transaction_id) then
    raise exception 'bank transaction already reconciled'; end if;
  insert into public.financial_reconciliations(company_id,branch_id,transaction_id,account_id,
    bank_reference,statement_date,amount_cents,actor_id,request_key)
  values(v_tx.company_id,v_tx.branch_id,v_tx.id,v_account.id,trim(p_bank_reference),
    p_statement_date,p_amount_cents,auth.uid(),p_request_key) returning id into v_id;
  insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,new_data)
  values(v_tx.company_id,v_tx.branch_id,auth.uid(),'financial_reconciliations',v_id::text,
    'INSERT',jsonb_build_object('transaction_id',v_tx.id,'statement_date',p_statement_date));
  return v_id;
end; $$;
revoke all on function public.reconcile_bank_transaction(uuid,text,date,bigint,uuid) from public;
grant execute on function public.reconcile_bank_transaction(uuid,text,date,bigint,uuid) to authenticated;

create or replace function public.unreconciled_bank_transactions(p_company_id uuid,p_branch_id uuid,
  p_limit integer default 50) returns table(id uuid,account_name text,delta_cents bigint,
  description text,created_at timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'bank reconciliation denied' using errcode='42501'; end if;
  if p_limit not between 1 and 100 then raise exception 'invalid limit'; end if;
  return query select tx.id,a.name,tx.delta_cents,tx.description,tx.created_at
    from public.financial_transactions tx join public.financial_accounts a
      on a.id=tx.account_id and a.company_id=tx.company_id and a.branch_id=tx.branch_id
    where tx.company_id=p_company_id and tx.branch_id=p_branch_id and a.kind='bank'
      and not exists(select 1 from public.financial_reconciliations r where r.transaction_id=tx.id)
    order by tx.created_at desc,tx.id desc limit p_limit;
end; $$;
revoke all on function public.unreconciled_bank_transactions(uuid,uuid,integer) from public;
grant execute on function public.unreconciled_bank_transactions(uuid,uuid,integer) to authenticated;
