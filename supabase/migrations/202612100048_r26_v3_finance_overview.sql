-- R26 V3: bounded, branch-scoped management view. Sales, cash and commitments stay separate.
create function public.finance_titanium_overview(p_company_id uuid,p_branch_id uuid,p_from date,p_to date)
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
      and e.source_kind='manual' and e.status<>'cancelled'
      and (e.created_at at time zone v_zone)::date between p_from and p_to;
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
