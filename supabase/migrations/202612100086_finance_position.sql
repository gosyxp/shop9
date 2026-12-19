-- A cash forecast is separate from the accrual result. In particular, do
-- not add clearing-account balances and future card deposits together.
create function public.branch_position(p_co uuid,p_br uuid,p_month date,p_today date,p_statement boolean default false)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  v_zone text:=public.company_timezone(p_co); v_next date:=(p_month+interval '1 month')::date;
  v_report jsonb; v_prior jsonb; v_sales bigint; v_other bigint; v_cost bigint; v_previous bigint; v_prior_cost numeric;
  v_prior_missing bigint; v_loss bigint; v_missing bigint; v_data jsonb; v_target jsonb;
begin
  v_report:=public.management_month(p_co,p_br,p_month);
  v_sales:=(v_report->>'sales')::bigint-(v_report->>'returns')::bigint;
  v_cost:=(v_report->>'cost')::bigint;
  select coalesce(sum(case when x.kind='income' then x.amount else -x.amount end),0)
    into v_other from jsonb_to_recordset(v_report->'groups') x(kind text,amount bigint);
  -- Both margins attribute returns to the month of the refund.
  v_prior:=public.management_month(p_co,p_br,(p_month-interval '1 month')::date);
  v_previous:=(v_prior->>'sales')::bigint-(v_prior->>'returns')::bigint;
  v_prior_cost:=(v_prior->>'cost')::bigint;
  v_prior_missing:=(v_prior->>'missing')::bigint;
  select coalesce(sum(case when m.kind='reversal' then -m.total_cost_cents else m.total_cost_cents end),0),
      count(*) filter(where m.total_cost_cents is null)
    into v_loss,v_missing from public.stock_movements m left join public.stock_movements r on m.reversal_of=r.id
    where m.company_id=p_co and m.branch_id=p_br and coalesce(r.kind,m.kind) in ('loss','damage','expiry')
      and m.occurred_at>=p_month::timestamp at time zone v_zone and m.occurred_at<v_next::timestamp at time zone v_zone;
  select jsonb_build_object('sales',sales_goal,'fixed',fixed_cost,'margin',margin_bps,
    'breakEven',ceil(fixed_cost::numeric*10000/margin_bps))
    into v_target from public.monthly_targets where company_id=p_co and branch_id=p_br and month=p_month;
  with dues as materialized (select * from public.open_dues(p_co,p_br)),
  cards as materialized (select * from public.card_agenda(p_co,p_br)),
  schedule as (
    select due,case when kind='income' then amount else 0 end incoming,
      case when kind='expense' then amount else 0 end outgoing,0::bigint as credit from dues
    union all select due,0,0,net from cards
  ), calendar as (
    select due as day,sum(incoming) as incoming,sum(outgoing) as outgoing,sum(credit) as cards,count(*) as count
      from schedule where due>=p_month and due<v_next group by due
  ), projected as (
    -- No optimistic assumption that a delinquent customer will pay today.
    -- Delayed debits or bills without a due date are reserved immediately.
    select greatest(coalesce(due,p_today),p_today) as day,
      sum(case when due>=p_today then incoming else 0 end) as incoming,
      sum(outgoing) as outgoing,sum(case when due>=p_today or credit<0 then credit else 0 end) as cards
    from schedule where due is null or due<=p_today+90 group by 1
  ), accounts as (
    select a.id,a.name,a.kind,a.pos_method,coalesce(sum(t.delta_cents),0) as balance
    from public.financial_accounts a left join public.financial_transactions t on t.account_id=a.id
    where a.company_id=p_co and a.branch_id=p_br group by a.id
  ), summary as (
    select coalesce(sum(incoming),0) as receivable,coalesce(sum(outgoing),0) as payable,
      coalesce(sum(incoming) filter(where due<p_today),0) as delinquent,
      coalesce(sum(outgoing) filter(where due<p_today),0) as overdue,
      coalesce(sum(incoming) filter(where due is null),0) as undated_in,
      coalesce(sum(outgoing) filter(where due is null),0) as undated_out,
      coalesce(sum(credit) filter(where due<p_today and credit>0),0) as late_cards,
      coalesce(sum(credit),0) as cards
      from schedule
  ), fees as (
    select coalesce(sum(c.fee),0) as pending,count(*) filter(where c.provider is null) as unknown
      from cards c join public.sale_payments p on p.id=c.payment
      where (p.recorded_at at time zone v_zone)::date between p_month and v_next-1
  ), applied as (
    select coalesce(sum(c.gross-c.actual),0) as paid from public.card_checks c
      join public.sale_payments p on p.id=c.payment_id where c.confirmed and p.branch_id=p_br
      and (p.recorded_at at time zone v_zone)::date between p_month and v_next-1
  ), position as (
    select coalesce((select sum(balance) from accounts where kind in ('cash','bank')),0)
      -coalesce((select sum(gross) from cards),0) as available,
      (select count(*) from cards where reviewed is not null and reviewed<>net) as discrepancies,
      (select count(*) from public.cash_sessions s where s.branch_id=p_br and s.status='closed' and s.variance_cents<>0
        and not exists(select 1 from public.cash_reviews where session_id=s.id)) as cash_issues
  )
  select to_jsonb(s)||to_jsonb(a)||jsonb_build_object(
    'id',p_br,'name',(select name from public.branches where id=p_br),
    'fees',fees.pending+applied.paid,'uncertain',fees.unknown,'sales',v_sales,'cost',v_cost,'loss',v_loss,
    'profit',v_sales-v_cost+v_other+(v_report->>'interest')::bigint-v_loss-fees.pending-applied.paid,
    'missing',(v_report->>'missing')::bigint+v_missing,'target',v_target,
    'previousSales',v_previous,'previousCost',v_prior_cost,'previousMissing',v_prior_missing,
    'calendar',coalesce((select jsonb_agg(x order by day) from calendar x),'[]'),
    'forecast',coalesce((select jsonb_agg(x order by day) from projected x),'[]')
  ) into v_data from summary s cross join position a cross join fees cross join applied;
  -- Only the monthly statement needs the full account and seller breakdown.
  if p_statement then
    v_data:=v_data||jsonb_build_object('statement',v_report||jsonb_build_object(
      'loss',v_loss,'fees',v_data->'fees','uncertain',v_data->'uncertain','missing',v_data->'missing','profit',v_data->'profit'));
  end if;
  return v_data;
end; $$;
revoke all on function public.branch_position(uuid,uuid,date,date,boolean) from public,authenticated;

create function public.finance_position(p_company_id uuid,p_branch_id uuid,p_month date,p_all boolean default false,p_statement boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_day date;v_month date;v_data jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance permission denied' using errcode='42501'; end if;
  v_day:=(now() at time zone public.company_timezone(p_company_id))::date;
  v_month:=coalesce(p_month,date_trunc('month',v_day)::date);
  if not isfinite(v_month) or extract(day from v_month)<>1 or extract(year from v_month) not between 1900 and 2200
    then raise exception 'invalid month'; end if;
  select jsonb_build_object('today',v_day,'month',v_month,'branches',jsonb_agg(
    public.branch_position(p_company_id,b.id,v_month,v_day,p_statement and not p_all) order by b.name,b.id))
    into v_data from public.branches b where b.company_id=p_company_id and b.active
    and (b.id=p_branch_id or p_all) and public.has_branch_permission(p_company_id,b.id,'finance.read');
  return v_data;
end; $$;
revoke all on function public.finance_position(uuid,uuid,date,boolean,boolean) from public;
grant execute on function public.finance_position(uuid,uuid,date,boolean,boolean) to authenticated;
