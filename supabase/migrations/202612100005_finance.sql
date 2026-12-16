-- Finance ledger. Integer cents; settlement and reversal journals are append-only.
alter table public.financial_entries
  add column counterparty text,
  add column category text,
  add column paid_cents bigint not null default 0 check(paid_cents>=0 and paid_cents<=amount_cents),
  add column reversed_at timestamptz,
  add column request_key uuid,
  add column request_payload jsonb,
  add column installment_number integer,
  add column installment_count integer,
  add constraint financial_installment_key unique(request_key,installment_number);
alter table public.financial_entries drop constraint financial_entries_check;
update public.financial_entries set paid_cents=amount_cents where status='settled';
alter table public.financial_entries add constraint financial_entry_state check(
  (status='settled' and paid_cents=amount_cents and settled_at is not null)
  or (status='open' and paid_cents<amount_cents and settled_at is null)
  or (status='cancelled'));
alter table public.financial_entries drop constraint financial_entries_source_kind_check;
alter table public.financial_entries add constraint financial_entries_source_kind_check
  check(source_kind in ('manual','sale_payment','sale_refund','manual_reversal'));
drop policy finance_insert on public.financial_entries;
drop policy finance_update on public.financial_entries;
revoke insert,update,delete on public.financial_entries from authenticated;

create table public.financial_accounts(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  name text not null check(length(trim(name)) between 2 and 80),
  kind text not null check(kind in ('cash','bank','other')),
  active boolean not null default true, created_at timestamptz not null default now(),
  unique(company_id,branch_id,id), unique(company_id,branch_id,name),
  foreign key(company_id,branch_id) references public.branches(company_id,id));
create table public.financial_transactions(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  account_id uuid not null, entry_id uuid, kind text not null
    check(kind in ('settlement','reversal','transfer','adjustment')),
  delta_cents bigint not null check(delta_cents<>0),
  description text not null, correlation_id uuid not null,
  actor_id uuid references auth.users(id), created_at timestamptz not null default now(),
  unique(account_id,correlation_id,kind),
  foreign key(company_id,branch_id,account_id) references public.financial_accounts(company_id,branch_id,id),
  foreign key(entry_id) references public.financial_entries(id));
create index financial_transactions_account on public.financial_transactions(account_id,created_at);
create table public.financial_settlements(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  entry_id uuid not null references public.financial_entries(id),
  account_id uuid not null, amount_cents bigint not null check(amount_cents>0),
  discount_cents bigint not null default 0 check(discount_cents>=0),
  interest_cents bigint not null default 0 check(interest_cents>=0),
  request_key uuid not null unique, actor_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(company_id,branch_id,account_id) references public.financial_accounts(company_id,branch_id,id));
create index financial_settlements_entry on public.financial_settlements(entry_id,created_at);
alter table public.financial_accounts enable row level security;
alter table public.financial_transactions enable row level security;
alter table public.financial_settlements enable row level security;
create policy financial_accounts_read on public.financial_accounts for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'finance.read'));
create policy financial_transactions_read on public.financial_transactions for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'finance.read'));
create policy financial_settlements_read on public.financial_settlements for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'finance.read'));
grant select on public.financial_accounts,public.financial_transactions,public.financial_settlements to authenticated;
create trigger financial_transactions_immutable before update or delete on public.financial_transactions
  for each row execute function public.deny_pos_journal_mutation();
create trigger financial_settlements_immutable before update or delete on public.financial_settlements
  for each row execute function public.deny_pos_journal_mutation();

create or replace function public.default_financial_account(p_company_id uuid,p_branch_id uuid,p_kind text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_name text;
begin
  v_name:=case when p_kind='cash' then 'Dinheiro' else 'Recebimentos manuais' end;
  insert into public.financial_accounts(company_id,branch_id,name,kind)
  values(p_company_id,p_branch_id,v_name,case when p_kind='cash' then 'cash' else 'other' end)
  on conflict(company_id,branch_id,name) do nothing;
  select id into v_id from public.financial_accounts
    where company_id=p_company_id and branch_id=p_branch_id and name=v_name;
  return v_id;
end; $$;
revoke all on function public.default_financial_account(uuid,uuid,text) from public,authenticated;

create or replace function public.post_sale_finance() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_method text; v_account uuid;
begin
  if new.source_kind='sale_payment' and new.status='settled' then
    select method into v_method from public.sale_payments where id=new.sale_payment_id;
    v_account:=public.default_financial_account(new.company_id,new.branch_id,v_method);
    insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
      delta_cents,description,correlation_id,actor_id)
    values(new.company_id,new.branch_id,v_account,new.id,'settlement',new.amount_cents,
      new.description,new.id,new.created_by);
  end if;
  return new;
end; $$;
create or replace function public.set_sale_paid() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.source_kind in ('sale_payment','sale_refund') and new.status='settled' then new.paid_cents:=new.amount_cents; end if;
  return new;
end; $$;
create trigger set_sale_paid before insert on public.financial_entries
for each row execute function public.set_sale_paid();
create trigger post_sale_finance after insert on public.financial_entries
for each row execute function public.post_sale_finance();
insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
  delta_cents,description,correlation_id,actor_id)
select e.company_id,e.branch_id,public.default_financial_account(e.company_id,e.branch_id,p.method),
  e.id,'settlement',e.amount_cents,e.description,e.id,e.created_by
from public.financial_entries e join public.sale_payments p on p.id=e.sale_payment_id
where e.status='settled' and e.source_kind='sale_payment'
on conflict do nothing;

create or replace function public.create_financial_entry(p_company_id uuid,p_branch_id uuid,
  p_kind public.financial_kind,p_description text,p_amount_cents bigint,p_due_at date,
  p_counterparty text,p_category text,p_installments integer,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_first uuid; v_part bigint; v_n integer; v_payload jsonb; v_existing jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'finance permission denied' using errcode='42501'; end if;
  if p_kind is null or p_amount_cents is null or p_amount_cents<=0 or p_installments not between 1 and 48
    or length(trim(coalesce(p_description,''))) not between 3 and 200 or p_request_key is null
    or length(coalesce(p_counterparty,''))>160 or length(coalesce(p_category,''))>80
  then raise exception 'invalid financial entry'; end if;
  v_payload:=jsonb_build_object('company',p_company_id,'branch',p_branch_id,'kind',p_kind,
    'description',trim(p_description),'amount',p_amount_cents,'due',p_due_at,
    'counterparty',nullif(trim(p_counterparty),''),'category',nullif(trim(p_category),''),
    'installments',p_installments);
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select id,request_payload into v_id,v_existing from public.financial_entries
    where request_key=p_request_key and installment_number=1;
  if found then
    if v_existing=v_payload then return v_id; end if;
    raise exception 'idempotency key reused';
  end if;
  for v_n in 1..p_installments loop
    v_part:=p_amount_cents/p_installments + case when v_n<=p_amount_cents%p_installments then 1 else 0 end;
    if v_part<=0 then raise exception 'installment amount too small'; end if;
    insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,due_at,
      counterparty,category,request_key,request_payload,installment_number,installment_count)
    values(p_company_id,p_branch_id,p_kind,trim(p_description),v_part,
      case when p_due_at is null then null else (p_due_at+(v_n-1)*interval '1 month')::date end,
      nullif(trim(p_counterparty),''),nullif(trim(p_category),''),p_request_key,v_payload,v_n,p_installments)
    returning id into v_id;
    if v_n=1 then v_first:=v_id; end if;
  end loop;
  return v_first;
end; $$;
revoke all on function public.create_financial_entry(uuid,uuid,public.financial_kind,text,bigint,date,text,text,integer,uuid) from public;
grant execute on function public.create_financial_entry(uuid,uuid,public.financial_kind,text,bigint,date,text,text,integer,uuid) to authenticated;

create or replace function public.create_financial_account(p_company_id uuid,p_branch_id uuid,
  p_name text,p_kind text) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'finance permission denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 80 or p_kind not in ('cash','bank','other')
  then raise exception 'invalid account'; end if;
  insert into public.financial_accounts(company_id,branch_id,name,kind)
  values(p_company_id,p_branch_id,trim(p_name),p_kind) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.create_financial_account(uuid,uuid,text,text) from public;
grant execute on function public.create_financial_account(uuid,uuid,text,text) to authenticated;

create or replace function public.settle_financial_entry(p_entry_id uuid,p_account_id uuid,
  p_principal_cents bigint,p_discount_cents bigint,p_interest_cents bigint,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_entry public.financial_entries%rowtype; v_account public.financial_accounts%rowtype;
  v_existing public.financial_settlements%rowtype; v_id uuid; v_delta bigint;
begin
  select * into v_entry from public.financial_entries where id=p_entry_id for update;
  if not found or not public.has_branch_permission(v_entry.company_id,v_entry.branch_id,'finance.write')
  then raise exception 'finance permission denied' using errcode='42501'; end if;
  select * into v_account from public.financial_accounts where id=p_account_id and active;
  if not found or v_account.company_id<>v_entry.company_id or v_account.branch_id<>v_entry.branch_id
  then raise exception 'account unavailable'; end if;
  if p_request_key is null or p_principal_cents is null or p_principal_cents<=0
    or p_discount_cents is null or p_discount_cents<0 or p_interest_cents is null or p_interest_cents<0
  then raise exception 'invalid settlement'; end if;
  select * into v_existing from public.financial_settlements where request_key=p_request_key;
  if found then
    if v_existing.entry_id=p_entry_id and v_existing.account_id=p_account_id
      and v_existing.amount_cents=p_principal_cents and v_existing.discount_cents=p_discount_cents
      and v_existing.interest_cents=p_interest_cents then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  if v_entry.status<>'open' or p_principal_cents>v_entry.amount_cents-v_entry.paid_cents
    or p_discount_cents>=p_principal_cents then raise exception 'settlement exceeds open balance'; end if;
  v_delta:=p_principal_cents-p_discount_cents+p_interest_cents;
  insert into public.financial_settlements(company_id,branch_id,entry_id,account_id,amount_cents,
    discount_cents,interest_cents,request_key,actor_id)
  values(v_entry.company_id,v_entry.branch_id,p_entry_id,p_account_id,p_principal_cents,
    p_discount_cents,p_interest_cents,p_request_key,auth.uid()) returning id into v_id;
  insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
    delta_cents,description,correlation_id,actor_id)
  values(v_entry.company_id,v_entry.branch_id,p_account_id,p_entry_id,'settlement',
    case when v_entry.kind='expense' then -v_delta else v_delta end,
    v_entry.description,v_id,auth.uid());
  update public.financial_entries set paid_cents=paid_cents+p_principal_cents,
    status=case when paid_cents+p_principal_cents=amount_cents then 'settled'::public.financial_status
      else 'open'::public.financial_status end,
    settled_at=case when paid_cents+p_principal_cents=amount_cents then now() else null end
  where id=p_entry_id;
  return v_id;
end; $$;
revoke all on function public.settle_financial_entry(uuid,uuid,bigint,bigint,bigint,uuid) from public;
grant execute on function public.settle_financial_entry(uuid,uuid,bigint,bigint,bigint,uuid) to authenticated;

create or replace function public.reverse_financial_entry(p_entry_id uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_entry public.financial_entries%rowtype; v_tx public.financial_transactions%rowtype;
begin
  select * into v_entry from public.financial_entries where id=p_entry_id for update;
  if not found or not public.has_branch_permission(v_entry.company_id,v_entry.branch_id,'finance.write')
  then raise exception 'finance permission denied' using errcode='42501'; end if;
  if v_entry.status='cancelled' then return v_entry.id; end if;
  if v_entry.source_kind<>'manual' or length(trim(coalesce(p_reason,'')))<5
  then raise exception 'manual entry and reason required'; end if;
  for v_tx in select * from public.financial_transactions where entry_id=p_entry_id and kind='settlement' loop
    insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
      delta_cents,description,correlation_id,actor_id)
    values(v_tx.company_id,v_tx.branch_id,v_tx.account_id,p_entry_id,'reversal',
      -v_tx.delta_cents,trim(p_reason),v_tx.id,auth.uid());
  end loop;
  update public.financial_entries set status='cancelled',settled_at=null,reversed_at=now()
    where id=p_entry_id;
  return p_entry_id;
end; $$;
revoke all on function public.reverse_financial_entry(uuid,text) from public;
grant execute on function public.reverse_financial_entry(uuid,text) to authenticated;

create or replace function public.transfer_financial_account(p_from uuid,p_to uuid,p_amount_cents bigint,
  p_reason text,p_request_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare v_from public.financial_accounts%rowtype; v_to public.financial_accounts%rowtype;
  v_balance bigint; v_id uuid; v_existing public.financial_transactions%rowtype;
begin
  if p_request_key is null then raise exception 'invalid transfer'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  perform id from public.financial_accounts where id in (p_from,p_to) order by id for update;
  select * into v_from from public.financial_accounts where id=p_from for update;
  select * into v_to from public.financial_accounts where id=p_to for update;
  if v_from.id is null or v_to.id is null or v_from.id=v_to.id or not v_from.active or not v_to.active
    or v_from.company_id<>v_to.company_id or v_from.branch_id<>v_to.branch_id
    or not public.has_branch_permission(v_from.company_id,v_from.branch_id,'finance.write')
  then raise exception 'account transfer denied' using errcode='42501'; end if;
  if p_amount_cents is null or p_amount_cents<=0 or length(trim(coalesce(p_reason,'')))<3
    or p_request_key is null then raise exception 'invalid transfer'; end if;
  select * into v_existing from public.financial_transactions where account_id=p_from
    and correlation_id=p_request_key and kind='transfer';
  if found then
    if v_existing.delta_cents=-p_amount_cents and v_existing.description=trim(p_reason)
      and exists(select 1 from public.financial_transactions where account_id=p_to
        and correlation_id=p_request_key and kind='transfer' and delta_cents=p_amount_cents)
    then return p_request_key; end if;
    raise exception 'idempotency key reused';
  end if;
  select coalesce(sum(delta_cents),0) into v_balance from public.financial_transactions where account_id=p_from;
  if v_balance<p_amount_cents then raise exception 'insufficient account balance'; end if;
  insert into public.financial_transactions(company_id,branch_id,account_id,kind,delta_cents,
    description,correlation_id,actor_id)
  values(v_from.company_id,v_from.branch_id,p_from,'transfer',-p_amount_cents,trim(p_reason),p_request_key,auth.uid()),
    (v_from.company_id,v_from.branch_id,p_to,'transfer',p_amount_cents,trim(p_reason),p_request_key,auth.uid());
  return p_request_key;
end; $$;
revoke all on function public.transfer_financial_account(uuid,uuid,bigint,text,uuid) from public;
grant execute on function public.transfer_financial_account(uuid,uuid,bigint,text,uuid) to authenticated;
