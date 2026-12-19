-- Preserve the V2 API and grants. Split renegotiated amounts by actual due date in every report.
CREATE OR REPLACE FUNCTION public.management_month(p_company_id uuid, p_branch_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select due as day,sum(case when kind='income' then amount else 0 end) incoming,
      sum(case when kind='expense' then amount else 0 end) outgoing
    from public.open_dues(p_company_id,p_branch_id) where due>=p_month and due<v_next group by due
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
end; $function$;

CREATE OR REPLACE FUNCTION public.finance_scope_summary(p_company_id uuid, p_branch_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_zone text; v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance read denied' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid period'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  select jsonb_build_object(
    'balance_cents',(select coalesce(sum(delta_cents),0) from public.financial_transactions
      where company_id=p_company_id and branch_id=p_branch_id),
    'receipts_cents',(select coalesce(sum(t.delta_cents),0) from public.financial_transactions t
      join public.financial_entries e on e.id=t.entry_id where t.company_id=p_company_id
      and t.branch_id=p_branch_id and e.kind='income'
      and (t.created_at at time zone v_zone)::date between p_from and p_to),
    'expenses_cents',(select coalesce(-sum(t.delta_cents),0) from public.financial_transactions t
      join public.financial_entries e on e.id=t.entry_id where t.company_id=p_company_id
      and t.branch_id=p_branch_id and e.kind='expense'
      and (t.created_at at time zone v_zone)::date between p_from and p_to),
    'receivable_cents',(select coalesce(sum(amount_cents-paid_cents),0) from public.financial_entries
      where company_id=p_company_id and branch_id=p_branch_id and kind='income' and status='open'),
    'payable_cents',(select coalesce(sum(amount_cents-paid_cents),0) from public.financial_entries
      where company_id=p_company_id and branch_id=p_branch_id and kind='expense' and status='open'),
    'overdue_cents',(select coalesce(sum(amount),0) from public.open_dues(p_company_id,p_branch_id)
      where due<(now() at time zone v_zone)::date),
    'projection_cents',(select coalesce(sum(case when kind='income' then amount else -amount end),0)
      from public.open_dues(p_company_id,p_branch_id) where due between (now() at time zone v_zone)::date
        and (now() at time zone v_zone)::date+30)
  ) into v_result;
  return v_result;
end; $function$;

CREATE OR REPLACE FUNCTION public.finance_titanium_overview(p_company_id uuid, p_branch_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_zone text;v_sales jsonb;v_opening bigint;v_closing bigint;v_balance bigint;
  v_receipts bigint;v_payments bigint;v_operating bigint;v_due_in bigint;v_due_out bigint;
  v_position jsonb; v_in_30 bigint;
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
  select coalesce(sum(e.amount) filter(where e.kind='income'
      and e.due between v_today and v_today+30),0),
    coalesce(sum(e.amount) filter(where e.kind='expense'
      and e.due between v_today and v_today+30),0),
    coalesce(sum(e.amount) filter(where e.kind='income'
      and e.due<v_today),0),
    coalesce(sum(e.amount) filter(where e.kind='expense'
      and e.due<v_today),0)
    into v_due_in,v_due_out,v_overdue_in,v_overdue_out
  from public.open_dues(p_company_id,p_branch_id) e;
  -- Keep historical ledger fields for exports. Use the exact V3 schedule
  -- for available cash, net deposits and the forward-looking UI.
  v_position:=public.branch_position(p_company_id,p_branch_id,date_trunc('month',v_today)::date,v_today);
  select coalesce(sum(d.incoming+d.cards-d.outgoing),0) into v_in_30
    from jsonb_to_recordset(v_position->'forecast') d(day date,incoming bigint,cards bigint,outgoing bigint)
    where d.day<=v_today+30;
  return jsonb_build_object(
    'from',p_from,'to',p_to,'sales_cents',(v_sales->>'revenue_cents')::bigint,
    'gross_margin_cents',v_margin,'operating_expenses_cents',v_operating,
    'managerial_result_cents',case when v_margin is null then null else v_margin-v_operating end,
    'opening_balance_cents',v_opening,'closing_balance_cents',v_closing,
    'current_balance_cents',v_balance,'receipts_cents',v_receipts,'payments_cents',v_payments,
    'due_receivables_30d_cents',v_due_in,'due_payables_30d_cents',v_due_out,
    'overdue_receivables_cents',v_overdue_in,'overdue_payables_cents',v_overdue_out,
    'available_cents',(v_position->>'available')::bigint,'pending_cards_cents',(v_position->>'cards')::bigint,
    'cash_projection_cents',(v_position->>'available')::bigint+v_in_30,
    'projected_balance_30d_cents',v_balance+v_due_in-v_due_out);
end; $function$;
