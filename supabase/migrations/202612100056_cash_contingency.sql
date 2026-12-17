-- Replay a simple cash receipt through the same stock, payment and seller checks as the online POS.
create function public.sync_cash_draft(p_company_id uuid, p_branch_id uuid, p_session_id uuid,
  p_items jsonb, p_seller_id uuid, p_total bigint, p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_previous public.sales%rowtype;
  v_lines jsonb;
  v_item jsonb;
  v_price bigint;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') or auth.uid() is null
    then raise exception 'sale permission denied' using errcode='42501'; end if;
  if p_total is null or p_total<=0 or p_request_key is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid draft'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text, 0));
  select * into v_previous from public.sales where company_id=p_company_id and branch_id=p_branch_id
    and (request_key=p_request_key or completion_key=p_request_key) for update;
  if found and (v_previous.operator_id is distinct from auth.uid()
    or v_previous.cash_session_id is distinct from p_session_id or v_previous.status <> 'completed')
    then raise exception 'draft conflict'; end if;
  -- A retry after a lost response must still work after a later price change.
  for v_item in select value from jsonb_array_elements(p_items) order by value->>'product_id' loop
    if (v_item->>'discount_cents')::bigint is distinct from 0 or (v_item->>'unit_price_cents') is null
      then raise exception 'invalid draft'; end if;
    if v_previous.id is null then
      select sale_price_cents into v_price from public.products
        where company_id=p_company_id and branch_id=p_branch_id and id=(v_item->>'product_id')::uuid and active for share;
    else
      select unit_price_cents into v_price from public.sale_lines
        where sale_id=v_previous.id and product_id=(v_item->>'product_id')::uuid;
    end if;
    if v_price is distinct from (v_item->>'unit_price_cents')::bigint then raise exception 'draft price changed'; end if;
  end loop;
  select jsonb_agg(value-'unit_price_cents' order by ordinality) into v_lines
    from jsonb_array_elements(p_items) with ordinality;
  return public.save_sale_with_seller(p_company_id,p_branch_id,p_session_id,'complete',v_lines,
    jsonb_build_array(jsonb_build_object('method','cash','amount_cents',p_total)),
    null,null,0,0,null,p_request_key,null,p_seller_id);
end; $$;
revoke all on function public.sync_cash_draft(uuid,uuid,uuid,jsonb,uuid,bigint,uuid) from public;
grant execute on function public.sync_cash_draft(uuid,uuid,uuid,jsonb,uuid,bigint,uuid) to authenticated;
