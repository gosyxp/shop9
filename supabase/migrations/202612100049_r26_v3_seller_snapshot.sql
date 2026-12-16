-- Only an operator linked to a seller can read their own monthly indicators.
create function public.my_salesperson_snapshot(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_seller public.salespeople%rowtype;v_zone text;v_start timestamptz;v_end timestamptz;
  v_sales bigint;v_gross bigint;v_refunds bigint;v_net bigint;v_commission bigint;
  v_quotes bigint;v_orders bigint;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.read')
    then raise exception 'seller snapshot denied' using errcode='42501';end if;
  select * into v_seller from public.salespeople s
    where s.company_id=p_company_id and s.branch_id=p_branch_id and s.operator_user_id=auth.uid();
  if not found then return null;end if;
  v_zone:=public.company_timezone(p_company_id);
  v_start:=date_trunc('month',now() at time zone v_zone) at time zone v_zone;
  v_end:=(date_trunc('month',now() at time zone v_zone)+interval '1 month') at time zone v_zone;
  select count(*),coalesce(sum(t.total_cents),0),coalesce(sum(t.refunds),0),
    coalesce(sum(t.net),0),coalesce(sum(
      round(t.net*t.seller_commission_percent/100)::bigint+
      case when t.total_cents>0 then round(t.seller_commission_fixed_cents*t.net::numeric/t.total_cents)::bigint else 0 end
    ),0)
    into v_sales,v_gross,v_refunds,v_net,v_commission
  from (select s.id,s.total_cents,coalesce(sum(r.refund_cents),0)::bigint refunds,
      greatest(s.total_cents-coalesce(sum(r.refund_cents),0),0)::bigint net,
      s.seller_commission_percent,s.seller_commission_fixed_cents
    from public.sales s left join public.sale_returns r on r.sale_id=s.id
    where s.company_id=p_company_id and s.branch_id=p_branch_id and s.seller_id=v_seller.id
      and s.status='completed' and s.completed_at>=v_start and s.completed_at<v_end
    group by s.id) t;
  select count(*) filter(where d.kind='quote'),count(*) filter(where d.kind='order')
    into v_quotes,v_orders from public.commercial_documents d
    where d.company_id=p_company_id and d.branch_id=p_branch_id and d.created_by=auth.uid()
      and d.created_at>=v_start and d.created_at<v_end;
  return jsonb_build_object('seller_id',v_seller.id,'seller_name',v_seller.name,
    'goal_cents',v_seller.monthly_goal_cents,'sales_count',v_sales,'gross_cents',v_gross,
    'refund_cents',v_refunds,'net_cents',v_net,'commission_estimated_cents',v_commission,
    'quotes_count',v_quotes,'orders_count',v_orders,'month_start',v_start);
end; $$;
revoke all on function public.my_salesperson_snapshot(uuid,uuid) from public;
grant execute on function public.my_salesperson_snapshot(uuid,uuid) to authenticated;
