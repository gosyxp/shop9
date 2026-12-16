-- Bounded management indicators from real commercial records.
create or replace function public.executive_scope_summary(p_company_id uuid,p_branch_id uuid,
  p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_zone text; v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read')
    or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'executive summary denied' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then
    raise exception 'invalid period'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  select jsonb_build_object(
    'pending_purchases',(select count(*) from public.purchase_requests r
      where r.company_id=p_company_id and r.branch_id=p_branch_id
        and r.status in ('requested','approved','ordered','partial')),
    'top_customers',(select coalesce(jsonb_agg(jsonb_build_object(
      'customer_id',id,'name',name,'sales',sales,'revenue_cents',revenue_cents)
      order by revenue_cents desc),'[]'::jsonb) from (
        select c.id,c.name,count(*) as sales,
          sum(s.total_cents-coalesce(refunds.refund_cents,0)) as revenue_cents
        from public.sales s join public.customers c on c.company_id=s.company_id and c.id=s.customer_id
        left join lateral(select sum(sr.refund_cents) as refund_cents from public.sale_returns sr
          where sr.sale_id=s.id) refunds on true
        where s.company_id=p_company_id and s.branch_id=p_branch_id and s.status='completed'
          and (s.completed_at at time zone v_zone)::date between p_from and p_to
        group by c.id,c.name order by revenue_cents desc,c.name limit 5
      ) ranked),
    'top_suppliers',(select coalesce(jsonb_agg(jsonb_build_object(
      'supplier_id',id,'name',name,'receipts',receipts,'amount_cents',amount_cents)
      order by amount_cents desc),'[]'::jsonb) from (
        select supplier.id,supplier.name,count(*) as receipts,sum(pr.amount_cents) as amount_cents
        from public.purchase_receipts pr
        join public.purchase_requests request on request.id=pr.request_id
        join public.purchase_quotes quote on quote.id=request.selected_quote_id
        join public.suppliers supplier on supplier.company_id=pr.company_id and supplier.id=quote.supplier_id
        where pr.company_id=p_company_id and pr.branch_id=p_branch_id
          and (pr.received_at at time zone v_zone)::date between p_from and p_to
        group by supplier.id,supplier.name order by amount_cents desc,supplier.name limit 5
      ) ranked)
  ) into v_result;
  return v_result;
end; $$;
revoke all on function public.executive_scope_summary(uuid,uuid,date,date) from public;
grant execute on function public.executive_scope_summary(uuid,uuid,date,date) to authenticated;
