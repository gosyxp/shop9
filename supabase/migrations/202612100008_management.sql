-- Aggregates for the manager view; no UI-side truncation of financial totals.
create or replace function public.finance_scope_summary(p_company_id uuid,p_branch_id uuid,
  p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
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
    'overdue_cents',(select coalesce(sum(amount_cents-paid_cents),0) from public.financial_entries
      where company_id=p_company_id and branch_id=p_branch_id and status='open'
        and due_at<(now() at time zone v_zone)::date),
    'projection_cents',(select coalesce(sum(case when kind='income' then 1 else -1 end*(amount_cents-paid_cents)),0)
      from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id
      and status='open' and due_at between (now() at time zone v_zone)::date
        and (now() at time zone v_zone)::date+30)
  ) into v_result;
  return v_result;
end; $$;
revoke all on function public.finance_scope_summary(uuid,uuid,date,date) from public;
grant execute on function public.finance_scope_summary(uuid,uuid,date,date) to authenticated;

create or replace function public.account_balances(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance read denied' using errcode='42501'; end if;
  select coalesce(jsonb_object_agg(a.id,coalesce(t.balance,0)),'{}'::jsonb) into v_result
  from public.financial_accounts a left join lateral (
    select sum(delta_cents) as balance from public.financial_transactions where account_id=a.id
  ) t on true where a.company_id=p_company_id and a.branch_id=p_branch_id;
  return v_result;
end; $$;
revoke all on function public.account_balances(uuid,uuid) from public;
grant execute on function public.account_balances(uuid,uuid) to authenticated;

create or replace function public.sales_scope_summary(p_company_id uuid,p_branch_id uuid,
  p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text; v_result jsonb;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'sales summary denied' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid period'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  with scoped as (
    select s.*,s.total_cents-coalesce(r.refunds,0) as net_total_cents
    from public.sales s left join lateral (select sum(refund_cents) as refunds
      from public.sale_returns where sale_id=s.id) r on true
    where s.company_id=p_company_id and s.branch_id=p_branch_id
      and s.status='completed' and (s.completed_at at time zone v_zone)::date between p_from and p_to
  ), totals as (
    select count(*) as sale_count,coalesce(sum(net_total_cents),0) as revenue_cents,
      coalesce(round(avg(net_total_cents)),0) as average_ticket_cents from scoped
  ), costs as (
    select sum((l.quantity-coalesce(r.returned,0))*l.cost_cents) as cost_cents,
      count(*) filter(where l.cost_cents is null and l.quantity>coalesce(r.returned,0)) as unknown_cost_lines
    from public.sale_lines l join scoped s on s.id=l.sale_id
    left join lateral (select sum(quantity) as returned from public.sale_return_lines where sale_line_id=l.id) r on true
  ), products as (
    select coalesce(jsonb_agg(jsonb_build_object('name',name,'quantity',quantity,'revenue_cents',revenue_cents)
      order by quantity desc),'[]'::jsonb) as items from (
        select l.product_name as name,sum(l.quantity-coalesce(r.returned,0)) as quantity,
          sum(l.total_cents*(l.quantity-coalesce(r.returned,0))/l.quantity) as revenue_cents
        from public.sale_lines l join scoped s on s.id=l.sale_id
        left join lateral (select sum(quantity) as returned from public.sale_return_lines where sale_line_id=l.id) r on true
        group by l.product_name order by quantity desc limit 5
      ) x
  ), operators as (
    select coalesce(jsonb_agg(jsonb_build_object('operator_id',operator_id,'sales',sales,
      'revenue_cents',revenue_cents) order by revenue_cents desc),'[]'::jsonb) as items from (
        select operator_id,count(*) as sales,sum(net_total_cents) as revenue_cents
        from scoped group by operator_id order by revenue_cents desc limit 10
      ) x
  ), days as (
    select coalesce(jsonb_agg(jsonb_build_object('day',day,'sales',sales,
      'revenue_cents',revenue_cents) order by day),'[]'::jsonb) as items from (
        select (completed_at at time zone v_zone)::date as day,count(*) as sales,sum(net_total_cents) as revenue_cents
        from scoped group by 1 order by 1
      ) x
  ) select jsonb_build_object('sale_count',totals.sale_count,'revenue_cents',totals.revenue_cents,
    'average_ticket_cents',totals.average_ticket_cents,
    'margin_cents',case when costs.unknown_cost_lines=0 then totals.revenue_cents-coalesce(round(costs.cost_cents),0) else null end,
    'unknown_cost_lines',costs.unknown_cost_lines,'top_products',products.items,
    'operators',operators.items,'days',days.items)
    into v_result from totals,costs,products,operators,days;
  return v_result;
end; $$;
revoke all on function public.sales_scope_summary(uuid,uuid,date,date) from public;
grant execute on function public.sales_scope_summary(uuid,uuid,date,date) to authenticated;

create or replace function public.sales_company_summary(p_company_id uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text; v_result jsonb;
begin
  if not public.has_company_permission(p_company_id,'finance.read') then
    raise exception 'company sales denied' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid period'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  select coalesce(jsonb_agg(jsonb_build_object('branch_id',branch_id,'name',name,
    'sales',sales,'revenue_cents',revenue_cents) order by revenue_cents desc),'[]'::jsonb)
  into v_result from (
    select b.id as branch_id,b.name,count(s.id) as sales,
      coalesce(sum(s.total_cents-coalesce(r.refunds,0)),0) as revenue_cents
    from public.branches b left join public.sales s on s.branch_id=b.id and s.company_id=b.company_id
      and s.status='completed' and (s.completed_at at time zone v_zone)::date between p_from and p_to
    left join lateral (select sum(refund_cents) as refunds from public.sale_returns where sale_id=s.id) r on true
    where b.company_id=p_company_id and public.has_pos_permission(p_company_id,b.id,'pos.manage')
    group by b.id,b.name
  ) x;
  return v_result;
end; $$;
revoke all on function public.sales_company_summary(uuid,date,date) from public;
grant execute on function public.sales_company_summary(uuid,date,date) to authenticated;

create or replace function public.operational_alerts(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock read denied' using errcode='42501'; end if;
  select jsonb_build_object(
    'stagnant_products',(select count(*) from public.products p where p.company_id=p_company_id
      and p.branch_id=p_branch_id and p.active and p.kind='product' and not exists(
        select 1 from public.stock_movements m where m.product_id=p.id
          and m.occurred_at>=now()-interval '90 days')),
    'pending_transfers',(select count(*) from public.stock_transfers t where t.company_id=p_company_id
      and (t.from_branch_id=p_branch_id or t.to_branch_id=p_branch_id)
      and t.status not in ('completed','cancelled')),
    'pending_inventories',(select count(*) from public.inventory_counts i where i.company_id=p_company_id
      and i.branch_id=p_branch_id and i.status in ('open','review','approved'))
  ) into v_result;
  return v_result;
end; $$;
revoke all on function public.operational_alerts(uuid,uuid) from public;
grant execute on function public.operational_alerts(uuid,uuid) to authenticated;
