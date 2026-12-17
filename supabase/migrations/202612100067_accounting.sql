-- NULL is the original expense rule, including preserved demo snapshots.
alter table public.financial_recurring_rules add column kind public.financial_kind;
grant select(kind) on public.financial_recurring_rules to authenticated;
create or replace function public.create_recurring_rule(p_company_id uuid,p_branch_id uuid,
  p_description text,p_amount_cents bigint,p_day_of_month integer,p_starts_on date,p_ends_on date,
  p_category text,p_counterparty text,p_request_key uuid,p_kind public.financial_kind)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_existing public.financial_recurring_rules%rowtype;v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'recurring expense permission denied' using errcode='42501'; end if;
  if p_kind is null or p_request_key is null or length(trim(coalesce(p_description,''))) not between 3 and 200
    or p_amount_cents is null or p_amount_cents<=0 or p_day_of_month not between 1 and 31
    or p_starts_on is null or p_starts_on<(now() at time zone public.company_timezone(p_company_id))::date or (p_ends_on is not null and p_ends_on<p_starts_on)
    or length(coalesce(p_category,''))>80 or length(coalesce(p_counterparty,''))>160 then
    raise exception 'invalid recurring expense'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.financial_recurring_rules where request_key=p_request_key;
  if found then
    if v_existing.kind=p_kind and v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id
      and v_existing.description=trim(p_description) and v_existing.amount_cents=p_amount_cents
      and v_existing.day_of_month=p_day_of_month and v_existing.starts_on=p_starts_on
      and v_existing.ends_on is not distinct from p_ends_on
      and v_existing.category is not distinct from nullif(trim(p_category),'')
      and v_existing.counterparty is not distinct from nullif(trim(p_counterparty),'')
    then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  insert into public.financial_recurring_rules(company_id,branch_id,description,amount_cents,
    day_of_month,starts_on,ends_on,category,counterparty,request_key,created_by,kind)
  values(p_company_id,p_branch_id,trim(p_description),p_amount_cents,p_day_of_month,p_starts_on,
    p_ends_on,nullif(trim(p_category),''),nullif(trim(p_counterparty),''),p_request_key,auth.uid(),p_kind)
    returning id into v_id;
  insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,new_data)
  values(p_company_id,p_branch_id,auth.uid(),'financial_recurring_rules',v_id::text,'INSERT',
    jsonb_build_object('amount_cents',p_amount_cents,'day_of_month',p_day_of_month));
  return v_id;
end; $$;
revoke all on function public.create_recurring_rule(uuid,uuid,text,bigint,integer,date,date,text,text,uuid,public.financial_kind) from public;
grant execute on function public.create_recurring_rule(uuid,uuid,text,bigint,integer,date,date,text,text,uuid,public.financial_kind) to authenticated;

create or replace function public.generate_recurring_expenses(p_company_id uuid,p_branch_id uuid,p_through date)
returns integer language plpgsql security definer set search_path='' as $$
declare v_rule public.financial_recurring_rules%rowtype;v_month date;v_due date;v_last date;v_created integer:=0;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'recurring generation denied' using errcode='42501'; end if;
  if p_through is null or p_through<(now() at time zone public.company_timezone(p_company_id))::date or p_through>(current_date+interval '12 months')::date then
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
      values(p_company_id,p_branch_id,coalesce(v_rule.kind,'expense'),v_rule.description,v_rule.amount_cents,v_due,
        v_rule.counterparty,v_rule.category,'recurring',v_rule.id,auth.uid())
      on conflict(recurring_rule_id,due_at) do nothing;
      if found then v_created:=v_created+1; end if;
    end loop;
  end loop;
  return v_created;
end; $$;
revoke all on function public.generate_recurring_expenses(uuid,uuid,date) from public;
grant execute on function public.generate_recurring_expenses(uuid,uuid,date) to authenticated;

create or replace function public.salesperson_performance(p_company_id uuid,p_branch_id uuid,p_start date,p_end date)
returns table(seller_id uuid,seller_name text,sale_count bigint,gross_cents bigint,refund_cents bigint,
  net_cents bigint,ticket_cents bigint,goal_cents bigint,commission_estimated_cents bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'seller performance permission denied' using errcode='42501';end if;
  if p_start is null or p_end is null or p_end<p_start or p_end>p_start+interval '366 days'
    then raise exception 'invalid period';end if;
  return query
  with sale_net as (
    select s.seller_id,s.id,s.total_cents,coalesce(sum(r.refund_cents),0)::bigint as refunds,
      greatest(s.total_cents-coalesce(sum(r.refund_cents),0),0)::bigint as net,
      s.seller_commission_percent,s.seller_commission_fixed_cents
    from public.sales s left join public.sale_returns r on r.sale_id=s.id
    where s.company_id=p_company_id and s.branch_id=p_branch_id and s.status='completed'
      and s.seller_id is not null
      and s.completed_at>=(p_start::timestamp at time zone public.company_timezone(p_company_id))
      and s.completed_at<((p_end+1)::timestamp at time zone public.company_timezone(p_company_id))
    group by s.id)
  select sp.id,sp.name,count(sn.id)::bigint,coalesce(sum(sn.total_cents),0)::bigint,
    coalesce(sum(sn.refunds),0)::bigint,coalesce(sum(sn.net),0)::bigint,
    case when count(sn.id)>0 then round(sum(sn.net)::numeric/count(sn.id))::bigint else 0 end,
    sp.monthly_goal_cents,
    coalesce(sum(round(sn.net*sn.seller_commission_percent/100)::bigint+
      case when sn.total_cents>0 then round(sn.seller_commission_fixed_cents*sn.net::numeric/sn.total_cents)::bigint else 0 end),0)::bigint
  from public.salespeople sp left join sale_net sn on sn.seller_id=sp.id
  where sp.company_id=p_company_id and sp.branch_id=p_branch_id
  group by sp.id order by coalesce(sum(sn.net),0) desc,sp.name;
end; $$;

create table public.finance_dimensions(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  kind text not null check(kind in ('center','income','expense')),
  code text not null check(code ~ '^[A-Z0-9][A-Z0-9.-]{0,19}$'),name text not null check(length(trim(name)) between 2 and 80),
  created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references auth.users(id),
  unique(company_id,branch_id,id),unique(company_id,branch_id,kind,code),
  foreign key(company_id,branch_id) references public.branches(company_id,id));
alter table public.finance_dimensions enable row level security;
create policy dimensions_read on public.finance_dimensions for select to authenticated
 using(public.has_branch_permission(company_id,branch_id,'finance.read'));
grant select on public.finance_dimensions to authenticated;
alter table public.financial_entries
  add column center_id uuid,add column ledger_id uuid,add column commission_seller_id uuid,add column commission_month date,
  add foreign key(company_id,branch_id,center_id) references public.finance_dimensions(company_id,branch_id,id),
  add foreign key(company_id,branch_id,ledger_id) references public.finance_dimensions(company_id,branch_id,id),
  add foreign key(company_id,branch_id,commission_seller_id) references public.salespeople(company_id,branch_id,id);
grant select(center_id,ledger_id,commission_seller_id,commission_month,nfe_import_id,nfe_installment) on public.financial_entries to authenticated;
create index finance_commission_lookup on public.financial_entries(company_id,branch_id,commission_seller_id,commission_month) where commission_seller_id is not null;

create function public.configure_ledger(p_company_id uuid,p_branch_id uuid,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_kind text;v_center uuid:=(p_data->>'center')::uuid;v_plan uuid:=(p_data->>'plan')::uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then raise exception 'finance denied' using errcode='42501';end if;
  if p_data->>'action'='dimension' then
    insert into public.finance_dimensions(company_id,branch_id,kind,code,name)
    values(p_company_id,p_branch_id,p_data->>'kind',upper(trim(p_data->>'code')),trim(p_data->>'name'))
    on conflict(company_id,branch_id,kind,code) do nothing returning id into v_id;
    if not found then raise exception 'duplicate dimension';end if;
  elsif p_data->>'action'='classify' then
    select id,kind into v_id,v_kind from public.financial_entries where id=(p_data->>'entry')::uuid and
      company_id=p_company_id and branch_id=p_branch_id and status<>'cancelled' for update;
    if not found or (v_center is not null and not exists(select from public.finance_dimensions where id=v_center
        and kind='center' and company_id=p_company_id and branch_id=p_branch_id))
      or (v_plan is not null and not exists(select from public.finance_dimensions where id=v_plan and kind=v_kind
        and company_id=p_company_id and branch_id=p_branch_id)) then raise exception 'invalid financial dimension';end if;
    update public.financial_entries set center_id=v_center,ledger_id=v_plan where id=v_id;
  else raise exception 'invalid ledger operation';end if;
  return v_id;
end; $$;
revoke all on function public.configure_ledger(uuid,uuid,jsonb) from public;
grant execute on function public.configure_ledger(uuid,uuid,jsonb) to authenticated;

create function public.book_commission(p_company_id uuid,p_branch_id uuid,p_seller_id uuid,p_month date,
  p_amount bigint,p_due date,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_name text;v_earned bigint;v_posted bigint;v_previous public.financial_entries%rowtype;v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') or
     not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then raise exception 'commission denied' using errcode='42501';end if;
  if p_request_key is null or p_due is null or p_amount is null or p_month is null or extract(day from p_month)<>1 or p_amount=0
    then raise exception 'invalid commission';end if;
  select name into v_name from public.salespeople where id=p_seller_id and company_id=p_company_id and branch_id=p_branch_id for update;
  if not found then raise exception 'seller unavailable';end if;
  select * into v_previous from public.financial_entries where request_key=p_request_key and installment_number=1;
  if found then
    if v_previous.commission_seller_id=p_seller_id and v_previous.commission_month=p_month and v_previous.due_at=p_due
      and v_previous.amount_cents=abs(p_amount) and (v_previous.kind='expense')=(p_amount>0) then return v_previous.id;end if;
    raise exception 'idempotency key reused';
  end if;
  select commission_estimated_cents into v_earned from public.salesperson_performance(p_company_id,p_branch_id,
    p_month,(p_month+interval '1 month - 1 day')::date) where seller_id=p_seller_id;
  select coalesce(sum(case when kind='expense' then amount_cents else -amount_cents end),0) into v_posted
    from public.financial_entries where commission_seller_id=p_seller_id and commission_month=p_month and status<>'cancelled';
  if (v_earned-v_posted) is distinct from p_amount then raise exception 'commission changed';end if;
  insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,due_at,counterparty,
    category,source_kind,occurred_on,request_key,installment_number,installment_count,commission_seller_id,commission_month)
  values(p_company_id,p_branch_id,case when p_amount>0 then 'expense'::public.financial_kind else 'income'::public.financial_kind end,
    case when p_amount>0 then 'Comissão ' else 'Ajuste de comissão ' end||to_char(p_month,'MM/YYYY')||' · '||v_name,
    abs(p_amount),p_due,v_name,'Comissões','manual',p_month,p_request_key,1,1,p_seller_id,p_month) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.book_commission(uuid,uuid,uuid,date,bigint,date,uuid) from public;
grant execute on function public.book_commission(uuid,uuid,uuid,date,bigint,date,uuid) to authenticated;

-- Managerial accrual P&L and cash forecast use different sources. Do not
-- double-count stock purchases or receivables posted by a sale.
create function public.management_month(p_company_id uuid,p_branch_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text;v_next date;v_start timestamptz;v_end timestamptz;report jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') or
     not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then raise exception 'finance denied' using errcode='42501';end if;
  if p_month is null or extract(day from p_month)<>1 then raise exception 'month required';end if;
  v_zone:=public.company_timezone(p_company_id);
  v_next:=(p_month+interval '1 month')::date;
  v_start:=p_month::timestamp at time zone v_zone;v_end:=v_next::timestamp at time zone v_zone;
  with orders as (
    select total_cents from public.sales where company_id=p_company_id and branch_id=p_branch_id
      and completed_at>=v_start and completed_at<v_end
  ), refunds as (
    select refund_cents from public.sale_returns where company_id=p_company_id and branch_id=p_branch_id
      and created_at>=v_start and created_at<v_end
  ), cost as (
    select sum(case m.kind when 'sale' then m.total_cost_cents else -m.total_cost_cents end) cmv,
      count(*) filter(where m.total_cost_cents is null) missing from public.stock_movements m
      where m.company_id=p_company_id and m.branch_id=p_branch_id and m.kind in ('sale','return')
        and m.occurred_at>=v_start and m.occurred_at<v_end
  ), operating as (
    select e.kind,e.amount_cents,coalesce(c.code||' · '||c.name,'Sem centro') center_name,
      coalesce(a.code||' · '||a.name,nullif(trim(e.category),''),'Sem conta') account_name
    from public.financial_entries e
    left join public.finance_dimensions c on e.center_id=c.id left join public.finance_dimensions a on e.ledger_id=a.id
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.status<>'cancelled' and e.source_kind in ('manual','recurring')
      and public.expense_day(e.source_kind,e.occurred_on,e.due_at,e.created_at,v_zone) between p_month and v_next-1
  ), categories as (
    select center_name,account_name,kind,sum(amount_cents) amount from operating group by center_name,account_name,kind
  ), flows as (
    select due_at as day,sum(case when kind='income' then amount_cents-paid_cents else 0 end) incoming,
      sum(case when kind='expense' then amount_cents-paid_cents else 0 end) outgoing
    from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and status='open'
      and due_at>=p_month and due_at<v_next group by due_at
  ), cash as (
    select (t.created_at at time zone v_zone)::date as day,sum(t.delta_cents) delta
    from public.financial_transactions t join public.financial_accounts a on a.id=t.account_id
    where t.company_id=p_company_id and t.branch_id=p_branch_id and a.kind in ('cash','bank') and t.created_at<v_end group by 1
  ), projection as (
    select d::date as day,coalesce(f.incoming,0) incoming,coalesce(f.outgoing,0) outgoing,coalesce(c.delta,0) actual
    from generate_series(p_month::timestamp,(v_next-1)::timestamp,interval '1 day') d
    left join flows f on f.day=d::date left join cash c on c.day=d::date
  ), sellers as (
    select sp.*,
      coalesce((select sum(case when e.kind='expense' then e.amount_cents else -e.amount_cents end)
        from public.financial_entries e where e.commission_seller_id=sp.seller_id and e.commission_month=p_month and e.status<>'cancelled'),0) as booked,
      coalesce((select sum(case when e.kind='expense' then e.paid_cents else -e.paid_cents end)
        from public.financial_entries e where e.commission_seller_id=sp.seller_id and e.commission_month=p_month and e.status<>'cancelled'),0) as settled
      from public.salesperson_performance(p_company_id,p_branch_id,p_month,v_next-1) sp
  ), interest as (
    select coalesce(sum((fs.interest_cents-fs.discount_cents)*case e.kind when 'income' then 1 else -1 end),0) amount
    from public.financial_settlements fs join public.financial_entries e on e.id=fs.entry_id
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.status<>'cancelled' and fs.created_at>=v_start and fs.created_at<v_end
  )
  select jsonb_build_object('sales',coalesce((select sum(total_cents) from orders),0),
    'returns',coalesce((select sum(refund_cents) from refunds),0),
    'cost',coalesce((select cmv from cost),0),'missing',(select missing from cost),'interest',(select amount from interest),
    'opening',coalesce((select sum(delta) from cash where day<p_month),0),
    'groups',coalesce((select jsonb_agg(g order by g.center_name,g.account_name,g.kind) from categories g),'[]'::jsonb),
    'days',(select jsonb_agg(d order by day) from projection d),
    'sellers',coalesce((select jsonb_agg(s order by net_cents desc,seller_name) from sellers s),'[]'::jsonb)) into report;
  return report;
end; $$;
revoke all on function public.management_month(uuid,uuid,date) from public;
grant execute on function public.management_month(uuid,uuid,date) to authenticated;
