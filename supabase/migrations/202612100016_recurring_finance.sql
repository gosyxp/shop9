-- Monthly expense rules. Generation is explicit until a trusted scheduler is configured.
create table public.financial_recurring_rules(
  id uuid primary key default gen_random_uuid(), company_id uuid not null,branch_id uuid not null,
  description text not null check(length(trim(description)) between 3 and 200),
  amount_cents bigint not null check(amount_cents>0),day_of_month integer not null check(day_of_month between 1 and 31),
  starts_on date not null,ends_on date,category text,counterparty text,
  active boolean not null default true,request_key uuid not null unique,
  created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id) references public.branches(company_id,id),
  check(ends_on is null or ends_on>=starts_on)
);
create index financial_recurring_scope on public.financial_recurring_rules(company_id,branch_id,active);
alter table public.financial_recurring_rules enable row level security;
create policy financial_recurring_read on public.financial_recurring_rules for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'finance.read'));
grant select on public.financial_recurring_rules to authenticated;
alter table public.financial_entries add column recurring_rule_id uuid,
  add constraint financial_recurring_entry_fk foreign key(company_id,branch_id,recurring_rule_id)
    references public.financial_recurring_rules(company_id,branch_id,id),
  add constraint financial_recurring_due_unique unique(recurring_rule_id,due_at);
alter table public.financial_entries drop constraint financial_entries_source_kind_check;
alter table public.financial_entries add constraint financial_entries_source_kind_check
  check(source_kind in ('manual','sale_payment','sale_refund','manual_reversal','purchase_receipt','recurring'));

create or replace function public.create_recurring_expense(p_company_id uuid,p_branch_id uuid,
  p_description text,p_amount_cents bigint,p_day_of_month integer,p_starts_on date,p_ends_on date,
  p_category text,p_counterparty text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_existing public.financial_recurring_rules%rowtype;v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'recurring expense permission denied' using errcode='42501'; end if;
  if p_request_key is null or length(trim(coalesce(p_description,''))) not between 3 and 200
    or p_amount_cents is null or p_amount_cents<=0 or p_day_of_month not between 1 and 31
    or p_starts_on is null or p_starts_on<current_date or (p_ends_on is not null and p_ends_on<p_starts_on)
    or length(coalesce(p_category,''))>80 or length(coalesce(p_counterparty,''))>160 then
    raise exception 'invalid recurring expense'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.financial_recurring_rules where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id
      and v_existing.description=trim(p_description) and v_existing.amount_cents=p_amount_cents
      and v_existing.day_of_month=p_day_of_month and v_existing.starts_on=p_starts_on
      and v_existing.ends_on is not distinct from p_ends_on
      and v_existing.category is not distinct from nullif(trim(p_category),'')
      and v_existing.counterparty is not distinct from nullif(trim(p_counterparty),'')
    then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  insert into public.financial_recurring_rules(company_id,branch_id,description,amount_cents,
    day_of_month,starts_on,ends_on,category,counterparty,request_key,created_by)
  values(p_company_id,p_branch_id,trim(p_description),p_amount_cents,p_day_of_month,p_starts_on,
    p_ends_on,nullif(trim(p_category),''),nullif(trim(p_counterparty),''),p_request_key,auth.uid())
    returning id into v_id;
  insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,new_data)
  values(p_company_id,p_branch_id,auth.uid(),'financial_recurring_rules',v_id::text,'INSERT',
    jsonb_build_object('amount_cents',p_amount_cents,'day_of_month',p_day_of_month));
  return v_id;
end; $$;
revoke all on function public.create_recurring_expense(uuid,uuid,text,bigint,integer,date,date,text,text,uuid) from public;
grant execute on function public.create_recurring_expense(uuid,uuid,text,bigint,integer,date,date,text,text,uuid) to authenticated;

create or replace function public.generate_recurring_expenses(p_company_id uuid,p_branch_id uuid,p_through date)
returns integer language plpgsql security definer set search_path='' as $$
declare v_rule public.financial_recurring_rules%rowtype;v_month date;v_due date;v_last date;v_created integer:=0;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'recurring generation denied' using errcode='42501'; end if;
  if p_through is null or p_through<current_date or p_through>(current_date+interval '12 months')::date then
    raise exception 'invalid generation horizon'; end if;
  for v_rule in select * from public.financial_recurring_rules
    where company_id=p_company_id and branch_id=p_branch_id and active and starts_on<=p_through
    order by id for update loop
    for v_month in select generate_series(date_trunc('month',v_rule.starts_on)::date,
      date_trunc('month',p_through)::date,interval '1 month')::date loop
      v_last:=(v_month+interval '1 month - 1 day')::date;
      v_due:=make_date(extract(year from v_month)::int,extract(month from v_month)::int,
        least(v_rule.day_of_month,extract(day from v_last)::int));
      if v_due<v_rule.starts_on or v_due>p_through or (v_rule.ends_on is not null and v_due>v_rule.ends_on)
      then continue; end if;
      insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,due_at,
        counterparty,category,source_kind,recurring_rule_id,created_by)
      values(p_company_id,p_branch_id,'expense',v_rule.description,v_rule.amount_cents,v_due,
        v_rule.counterparty,v_rule.category,'recurring',v_rule.id,auth.uid())
      on conflict(recurring_rule_id,due_at) do nothing;
      if found then v_created:=v_created+1; end if;
    end loop;
  end loop;
  return v_created;
end; $$;
revoke all on function public.generate_recurring_expenses(uuid,uuid,date) from public;
grant execute on function public.generate_recurring_expenses(uuid,uuid,date) to authenticated;

create or replace function public.set_recurring_expense_active(p_rule_id uuid,p_active boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_rule public.financial_recurring_rules%rowtype;
begin
  select * into v_rule from public.financial_recurring_rules where id=p_rule_id for update;
  if not found or not public.has_branch_permission(v_rule.company_id,v_rule.branch_id,'finance.write')
    or p_active is null then raise exception 'recurring rule unavailable' using errcode='42501'; end if;
  if v_rule.active=p_active then return p_rule_id; end if;
  update public.financial_recurring_rules set active=p_active where id=p_rule_id;
  insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,old_data,new_data)
  values(v_rule.company_id,v_rule.branch_id,auth.uid(),'financial_recurring_rules',p_rule_id::text,
    'UPDATE',jsonb_build_object('active',v_rule.active),jsonb_build_object('active',p_active));
  return p_rule_id;
end; $$;
revoke all on function public.set_recurring_expense_active(uuid,boolean) from public;
grant execute on function public.set_recurring_expense_active(uuid,boolean) to authenticated;
