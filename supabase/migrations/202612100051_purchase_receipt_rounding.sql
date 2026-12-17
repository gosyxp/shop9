-- Reconcile partial deliveries without rewriting historical stock or financial journals.
create or replace function public.receive_purchase(p_request_id uuid,p_quantity numeric,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_request public.purchase_requests%rowtype; v_quote public.purchase_quotes%rowtype;
  v_existing public.purchase_receipts%rowtype; v_location uuid; v_before numeric(18,4); v_average numeric(18,4);
  v_movement uuid; v_entry uuid; v_receipt uuid; v_amount bigint; v_cumulative bigint; v_paid_before bigint; v_unit text; v_supplier text;
begin
  if p_request_key is null or p_quantity is null or p_quantity<=0 or p_quantity<>round(p_quantity,4)
    then raise exception 'invalid receipt'; end if;
  select * into v_request from public.purchase_requests where id=p_request_id for update;
  if not found or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'stock.write')
    or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'finance.write')
    then raise exception 'purchase permission denied' using errcode='42501'; end if;
  select * into v_existing from public.purchase_receipts where request_key=p_request_key;
  if found then
    if v_existing.request_id=p_request_id and v_existing.quantity=p_quantity then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  if v_request.status not in ('ordered','partial') or p_quantity>v_request.quantity-v_request.received_quantity
    then raise exception 'receipt exceeds order'; end if;
  select * into v_quote from public.purchase_quotes where id=v_request.selected_quote_id;
  select name into v_supplier from public.suppliers where id=v_quote.supplier_id;
  select unit into v_unit from public.products where id=v_request.product_id and active and kind='product';
  if not found then raise exception 'product unavailable'; end if;
  select id into v_location from public.stock_locations where company_id=v_request.company_id
    and branch_id=v_request.branch_id order by created_at,id limit 1;
  if v_location is null then raise exception 'stock location unavailable'; end if;
  -- The request row is locked. Deduct the actual journal, including older
  -- partial receipts rounded separately, from the cumulative quoted cost.
  select coalesce(sum(amount_cents),0) into v_paid_before
    from public.purchase_receipts where request_id=p_request_id;
  v_cumulative:=round((v_request.received_quantity+p_quantity)*v_quote.unit_cost_cents)::bigint;
  v_amount:=v_cumulative-v_paid_before;
  -- Every receipt requires a positive payable. Leave at least one cent for
  -- any remainder, or ask the operator to combine these quantities.
  if v_amount<=0 or (v_request.received_quantity+p_quantity<v_request.quantity
    and v_cumulative>=round(v_request.quantity*v_quote.unit_cost_cents))
    then raise exception 'receipt amount too small'; end if;
  insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
  values(v_request.company_id,v_request.branch_id,v_location,v_request.product_id,0)
  on conflict(location_id,product_id) do nothing;
  select quantity,average_cost_cents into v_before,v_average from public.stock_balances
    where location_id=v_location and product_id=v_request.product_id for update;
  update public.stock_balances set quantity=v_before+p_quantity,
    average_cost_cents=case when v_before=0 or v_average is null then v_quote.unit_cost_cents
      else round((v_before*v_average+p_quantity*v_quote.unit_cost_cents)/(v_before+p_quantity),4) end,
    updated_at=now() where location_id=v_location and product_id=v_request.product_id;
  insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,
    balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,correlation_id)
  values(v_request.company_id,v_request.branch_id,v_location,v_request.product_id,'purchase',p_quantity,
    v_before,v_before+p_quantity,v_quote.unit_cost_cents,v_amount,v_unit,auth.uid(),p_request_id::text,p_request_key)
  returning id into v_movement;
  insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,counterparty,
    category,source_kind,created_by)
  values(v_request.company_id,v_request.branch_id,'expense','Compra '||p_request_id::text,
    v_amount,v_supplier,'Compras','purchase_receipt',auth.uid()) returning id into v_entry;
  insert into public.purchase_receipts(company_id,branch_id,request_id,location_id,product_id,quantity,
    unit_cost_cents,amount_cents,movement_id,financial_entry_id,request_key,received_by)
  values(v_request.company_id,v_request.branch_id,p_request_id,v_location,v_request.product_id,p_quantity,
    v_quote.unit_cost_cents,v_amount,v_movement,v_entry,p_request_key,auth.uid()) returning id into v_receipt;
  update public.purchase_requests set received_quantity=received_quantity+p_quantity,
    status=case when received_quantity+p_quantity=quantity then 'received' else 'partial' end
    where id=p_request_id;
  return v_receipt;
end; $$;
revoke all on function public.receive_purchase(uuid,numeric,uuid) from public;
grant execute on function public.receive_purchase(uuid,numeric,uuid) to authenticated;
