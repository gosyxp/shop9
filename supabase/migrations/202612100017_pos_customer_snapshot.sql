-- Read-only POS customer summary. Credit exposure follows the same company scope
-- used by save_sale_with_customer; no write privileges or payment state change.
create or replace function public.pos_customer_snapshot(
  p_company_id uuid,p_branch_id uuid,p_customer_id uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_customer public.customers%rowtype; v_debt bigint; v_overdue bigint;
  v_last timestamptz; v_sales bigint;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'customer finance permission denied' using errcode='42501';
  end if;
  select * into v_customer from public.customers
    where company_id=p_company_id and id=p_customer_id and active;
  if not found then raise exception 'customer unavailable'; end if;
  select coalesce(sum(e.amount_cents-e.paid_cents),0)::bigint,
    coalesce(sum(e.amount_cents-e.paid_cents) filter (where e.due_at<current_date),0)::bigint
  into v_debt,v_overdue from public.financial_entries e
  where e.company_id=p_company_id and e.customer_id=p_customer_id
    and e.kind='income' and e.status='open';
  select max(s.completed_at),count(*) into v_last,v_sales from public.sales s
  where s.company_id=p_company_id and s.branch_id=p_branch_id
    and s.customer_id=p_customer_id and s.status='completed';
  return jsonb_build_object('id',v_customer.id,'name',v_customer.name,
    'credit_limit_cents',v_customer.credit_limit_cents,
    'credit_available_cents',greatest(0,v_customer.credit_limit_cents-v_debt),
    'debt_cents',v_debt,'overdue_cents',v_overdue,
    'last_purchase',v_last,'sales_in_branch',v_sales,
    'price_table',null);
end; $$;
revoke all on function public.pos_customer_snapshot(uuid,uuid,uuid) from public;
grant execute on function public.pos_customer_snapshot(uuid,uuid,uuid) to authenticated;
