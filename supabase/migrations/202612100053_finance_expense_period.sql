-- A rule can generate a whole year in advance. Attribute each recurring
-- expense to its own due date. A quick expense uses the date the manager chose.
create function public.expense_day(p_source text,p_occurred date,p_due date,p_created timestamptz,p_zone text)
returns date language sql immutable set search_path='' as $$
  select coalesce(p_occurred,case when p_source='recurring' then p_due end,
    (p_created at time zone coalesce(p_zone,'America/Sao_Paulo'))::date)
$$;
revoke all on function public.expense_day(text,date,date,timestamptz,text) from public,authenticated;

-- Use the same local calendar in the screen, CSV and managerial result.
create function public.finance_expense_month(p_company_id uuid,p_branch_id uuid,p_month date,
  p_category text default '',p_status text default 'all')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text;v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance permission denied' using errcode='42501';end if;
  if p_month is null or extract(day from p_month)<>1 or p_status is null
    or p_status not in ('all','open','settled') or length(coalesce(p_category,''))>80 then
    raise exception 'invalid expense month filters';end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  with expenses as (
    select e.id,e.description,e.amount_cents,e.paid_cents,e.due_at,e.counterparty,e.category,
      e.responsible_name,e.status,e.created_at,
      public.expense_day(e.source_kind,e.occurred_on,e.due_at,e.created_at,v_zone) as expense_day
    from public.financial_entries e
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='expense'
      and e.status<>'cancelled' and (p_status='all' or e.status::text=p_status)
      and (nullif(trim(p_category),'') is null or lower(e.category)=lower(trim(p_category)))
  ), matched as (
    select * from expenses where expense_day>=p_month and expense_day<(p_month+interval '1 month')::date
  ), limited as (
    select * from matched order by expense_day desc,created_at desc,id desc limit 1000
  )
  select jsonb_build_object('count',(select count(*) from matched),
    'rows',coalesce((select jsonb_agg(to_jsonb(l) order by expense_day desc,created_at desc,id desc) from limited l),'[]'::jsonb))
    into v_result;
  return v_result;
end; $$;
revoke all on function public.finance_expense_month(uuid,uuid,date,text,text) from public;
grant execute on function public.finance_expense_month(uuid,uuid,date,text,text) to authenticated;

create or replace function public.finance_titanium_overview(p_company_id uuid,p_branch_id uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text;v_sales jsonb;v_opening bigint;v_closing bigint;v_balance bigint;
  v_receipts bigint;v_payments bigint;v_operating bigint;v_due_in bigint;v_due_out bigint;
  v_overdue_in bigint;v_overdue_out bigint;v_margin bigint;v_today date;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read')
    or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'finance overview denied' using errcode='42501';end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then
    raise exception 'invalid finance period';end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  if v_zone is null then raise exception 'company timezone unavailable';end if;
  v_today:=(now() at time zone v_zone)::date;
  v_sales:=public.sales_scope_summary(p_company_id,p_branch_id,p_from,p_to);
  v_margin:=(v_sales->>'margin_cents')::bigint;
  select coalesce(sum(t.delta_cents) filter(where (t.created_at at time zone v_zone)::date<p_from),0),
    coalesce(sum(t.delta_cents) filter(where (t.created_at at time zone v_zone)::date<=p_to),0),
    coalesce(sum(t.delta_cents),0),
    coalesce(sum(t.delta_cents) filter(where e.kind='income' and
      (t.created_at at time zone v_zone)::date between p_from and p_to),0),
    coalesce(-sum(t.delta_cents) filter(where e.kind='expense' and
      (t.created_at at time zone v_zone)::date between p_from and p_to),0)
    into v_opening,v_closing,v_balance,v_receipts,v_payments
  from public.financial_transactions t left join public.financial_entries e on e.id=t.entry_id
  where t.company_id=p_company_id and t.branch_id=p_branch_id;
  select coalesce(sum(e.amount_cents),0) into v_operating from public.financial_entries e
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='expense'
      and e.source_kind in ('manual','recurring') and e.status<>'cancelled'
      and public.expense_day(e.source_kind,e.occurred_on,e.due_at,e.created_at,v_zone) between p_from and p_to;
  select coalesce(sum(e.amount_cents-e.paid_cents) filter(where e.kind='income'
      and e.due_at between v_today and v_today+30),0),
    coalesce(sum(e.amount_cents-e.paid_cents) filter(where e.kind='expense'
      and e.due_at between v_today and v_today+30),0),
    coalesce(sum(e.amount_cents-e.paid_cents) filter(where e.kind='income'
      and e.due_at<v_today),0),
    coalesce(sum(e.amount_cents-e.paid_cents) filter(where e.kind='expense'
      and e.due_at<v_today),0)
    into v_due_in,v_due_out,v_overdue_in,v_overdue_out
  from public.financial_entries e where e.company_id=p_company_id and e.branch_id=p_branch_id
    and e.status='open';
  return jsonb_build_object(
    'from',p_from,'to',p_to,'sales_cents',(v_sales->>'revenue_cents')::bigint,
    'gross_margin_cents',v_margin,'operating_expenses_cents',v_operating,
    'managerial_result_cents',case when v_margin is null then null else v_margin-v_operating end,
    'opening_balance_cents',v_opening,'closing_balance_cents',v_closing,
    'current_balance_cents',v_balance,'receipts_cents',v_receipts,'payments_cents',v_payments,
    'due_receivables_30d_cents',v_due_in,'due_payables_30d_cents',v_due_out,
    'overdue_receivables_cents',v_overdue_in,'overdue_payables_cents',v_overdue_out,
    'projected_balance_30d_cents',v_balance+v_due_in-v_due_out);
end; $$;
revoke all on function public.finance_titanium_overview(uuid,uuid,date,date) from public;
grant execute on function public.finance_titanium_overview(uuid,uuid,date,date) to authenticated;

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
      coalesce((select case when count(distinct a.kind)>1 then 'mixed' else min(a.kind) end
        from public.financial_settlements s join public.financial_accounts a on a.id=s.account_id
        where s.entry_id=e.id),'open') as payment_kind
    from public.financial_entries e
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='expense'
      and e.status<>'cancelled'
      and (nullif(trim(p_query),'') is null or position(lower(trim(p_query)) in lower(e.description||' '||coalesce(e.category,'')))>0)
      and (nullif(trim(p_category),'') is null or lower(e.category)=lower(trim(p_category)))
      and (nullif(trim(p_responsible),'') is null or position(lower(trim(p_responsible)) in lower(coalesce(e.responsible_name,'')))>0)
  ), matched as (
    select * from filtered where p_payment='all' or (p_payment='open' and status='open') or p_payment=payment_kind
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
