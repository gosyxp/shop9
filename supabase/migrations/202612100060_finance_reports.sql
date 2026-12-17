-- A display name is not a posting rule. Keep valid defaults already in use,
-- without changing an existing account's type or rewriting any journal entries.
alter table public.financial_accounts add column pos_default boolean not null default false;
create unique index financial_accounts_active_default on public.financial_accounts(company_id,branch_id,kind)
  where pos_default and active;

update public.financial_accounts set pos_default=true where active and
  ((name='Dinheiro' and kind='cash') or (name='Recebimentos manuais' and kind='other'));

create or replace function public.default_financial_account(p_company_id uuid,p_branch_id uuid,p_kind text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_kind text := case when p_kind='cash' then 'cash' else 'other' end;
  v_name text := case when p_kind='cash' then 'Dinheiro' else 'Recebimentos manuais' end;
  v_suffix integer := 0;
begin
  select id into v_id from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id
    and kind=v_kind and pos_default and active;
  if found then return v_id; end if;

  -- Serialize initial provisioning only. The unique index also protects against
  -- concurrent first sales and the name may be taken by a manually created bank.
  perform pg_advisory_xact_lock(hashtextextended('pos-account:'||p_branch_id::text||':'||v_kind,0));
  loop
    select id into v_id from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id
      and kind=v_kind and pos_default and active;
    if found then return v_id; end if;
    insert into public.financial_accounts(company_id,branch_id,name,kind,pos_default)
    values(p_company_id,p_branch_id,
      case when v_suffix=0 then v_name when v_suffix=1 then v_name||' (PDV)'
        else v_name||' (PDV '||v_suffix::text||')' end,v_kind,true)
    on conflict do nothing returning id into v_id;
    if found then return v_id; end if;
    v_suffix:=v_suffix+1;
  end loop;
end; $$;
revoke all on function public.default_financial_account(uuid,uuid,text) from public,authenticated;

-- The commercial cards share the company calendar used by sales and finance.
-- Convert the two local midnights separately, including days with clock changes.
create function public.commercial_period_counts(p_company_id uuid,p_branch_id uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_zone text;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'report permission denied' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid period'; end if;
  v_zone:=public.company_timezone(p_company_id);
  return (select jsonb_build_object(
    'quotes',count(*) filter(where kind='quote'),
    'approved',count(*) filter(where kind='quote' and status='approved'),
    'orders',count(*) filter(where kind='order'))
    from public.commercial_documents where company_id=p_company_id and branch_id=p_branch_id
      and created_at >= (p_from::timestamp at time zone v_zone)
      and created_at < ((p_to+1)::timestamp at time zone v_zone));
end; $$;
revoke all on function public.commercial_period_counts(uuid,uuid,date,date) from public;
grant execute on function public.commercial_period_counts(uuid,uuid,date,date) to authenticated;

-- A refund has a settlement in the transaction journal even though it does not
-- go through the manual payment form.
create index financial_transactions_settlement_entry on public.financial_transactions(entry_id)
  where kind='settlement';

create or replace function public.expense_insights(
  p_company_id uuid,p_branch_id uuid,p_query text default '',p_category text default '',
  p_responsible text default '',p_payment text default 'all',
  p_from date default null,p_to date default null,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_today date;v_zone text;v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance permission denied' using errcode='42501';
  end if;
  if length(coalesce(p_query,''))>120 or length(coalesce(p_category,''))>80
    or length(coalesce(p_responsible,''))>120 or p_payment not in ('all','open','cash','bank','other')
    or p_payment is null or p_limit not between 1 and 200 or p_limit is null
    or (p_from is null)<>(p_to is null) or (p_from is not null and (p_to<p_from or p_to-p_from>366))
  then raise exception 'invalid expense query'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  v_today:=(now() at time zone coalesce(v_zone,'America/Sao_Paulo'))::date;
  with filtered as (
    select e.id,e.description,e.category,e.responsible_name,e.expense_note,e.amount_cents,
      e.status,e.paid_cents,e.created_at,
      public.expense_day(e.source_kind,e.occurred_on,e.due_at,e.created_at,v_zone) as expense_day,
      case when e.source_kind='sale_refund' and exists (
        select 1 from public.sale_returns r where r.id=e.sale_return_id and r.refund_method='cash'
      ) then 'cash' else coalesce((
        select case when count(distinct a.kind)>1 then 'mixed' else min(a.kind) end
        from public.financial_transactions t join public.financial_accounts a on a.id=t.account_id
        where t.entry_id=e.id and t.kind='settlement'
      ),case when e.status='open' then 'open' else 'other' end) end as payment_kind
    from public.financial_entries e
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='expense'
      and e.status<>'cancelled'
      and (nullif(trim(p_query),'') is null or position(lower(trim(p_query)) in lower(e.description||' '||coalesce(e.category,'')))>0)
      and (nullif(trim(p_category),'') is null or lower(e.category)=lower(trim(p_category)))
      and (nullif(trim(p_responsible),'') is null or position(lower(trim(p_responsible)) in lower(coalesce(e.responsible_name,'')))>0)
  ), matched as (
    select * from filtered where p_payment='all' or (p_payment='open' and status='open') or (p_payment<>'open' and p_payment=payment_kind)
  ), totals as (
    select count(*) as total_count,
      coalesce(sum(amount_cents) filter(where expense_day=v_today),0) as today_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('week',v_today::timestamp)::date and expense_day<=v_today),0) as week_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('month',v_today::timestamp)::date and expense_day<=v_today),0) as month_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('year',v_today::timestamp)::date and expense_day<=v_today),0) as year_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('month',v_today::timestamp)::date-interval '1 month'
        and expense_day<date_trunc('month',v_today::timestamp)::date),0) as prior_month_cents,
      count(*) filter(where (p_from is null or expense_day between p_from and p_to)) as period_count
    from matched
  ), limited as (
    select id,description,category,responsible_name,expense_note,amount_cents,status,paid_cents,expense_day,payment_kind
    from matched where p_from is null or expense_day between p_from and p_to
    order by expense_day desc,created_at desc,id desc limit p_limit
  ) select jsonb_build_object('total_count',t.total_count,'period_count',t.period_count,
      'today_cents',t.today_cents,'week_cents',t.week_cents,'month_cents',t.month_cents,
      'year_cents',t.year_cents,'prior_month_cents',t.prior_month_cents,
      'rows',coalesce((select jsonb_agg(to_jsonb(l) order by l.expense_day desc,l.id desc) from limited l),'[]'::jsonb))
    into v_result from totals t;
  return v_result;
end; $$;
revoke all on function public.expense_insights(uuid,uuid,text,text,text,text,date,date,integer) from public;
grant execute on function public.expense_insights(uuid,uuid,text,text,text,text,date,date,integer) to authenticated;
