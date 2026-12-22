-- Receive several scanned products or submit the reviewed count in one commit.
-- The existing purchase ledger creates both the stock and the corresponding bill.
create function public.scanned_stock(p_co uuid,p_br uuid,p_loc uuid,p_action text,p_body jsonb,p_key uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_reference text:=case when p_action='receive' then 'Compra '||upper(left(replace(p_key::text,'-',''),12)) end;
  v_rows jsonb:=p_body->'rows'; v_supplier uuid:=(p_body->>'supplier')::uuid;
  v_count uuid:=(p_body->>'inventory')::uuid; v_due date:=(p_body->>'due')::date;
  v_item record; v_line public.inventory_count_lines%rowtype; v_product uuid;
  v_receipt public.purchase_receipts%rowtype; v_receipt_id uuid; v_request uuid; v_quote uuid; v_move uuid;
  v_total bigint:=0; v_ids jsonb:='[]'; v_new jsonb; v_reason text:=trim(p_body->>'reason');
begin
  if jsonb_typeof(v_rows) is distinct from 'array' or jsonb_array_length(v_rows) not between 1 and 150 then
    raise exception 'invalid scan'; end if;
  if p_action='count' then
    perform 1 from public.inventory_counts where id=v_count and company_id=p_co and branch_id=p_br
      and status in ('open','review') for update;
    if not found then raise exception 'count changed'; end if;
  elsif p_action='receive' then
    if not public.has_branch_permission(p_co,p_br,'finance.write') or v_due is null or not isfinite(v_due)
      or not exists(select 1 from public.suppliers where id=v_supplier and company_id=p_co and active)
      then raise exception 'invalid supplier or date'; end if;
  elsif length(coalesce(v_reason,'')) not between 3 and 200 then raise exception 'invalid reason'; end if;
  for v_item in select * from jsonb_to_recordset(v_rows) x(id uuid,qty numeric,cost bigint,lot text,expires date,
      line uuid,first numeric,second numeric,create_product jsonb) order by id,line loop
    if v_item.qty is null or v_item.qty<0 or v_item.qty>999999999 or v_item.qty<>round(v_item.qty,4) then
      raise exception 'invalid quantity'; end if;
    v_product:=v_item.id;
    if p_action='count' then
      select * into v_line from public.inventory_count_lines where count_id=v_count and id=v_item.line
        and product_id=v_product and location_id=p_loc for update;
      if not found or v_line.first_quantity is distinct from v_item.first or
        v_line.second_quantity is distinct from v_item.second then raise exception 'count changed'; end if;
      perform public.count_inventory_line(v_count,v_item.line,v_item.qty,v_line.first_quantity is not null);
      continue;
    end if;
    if v_item.qty=0 or v_item.cost is null or v_item.cost not between 1 and 99999999999 or
      v_item.qty*v_item.cost>9999999999999 then raise exception 'invalid cost or quantity'; end if;
    if v_product is null then
      v_new:=v_item.create_product;
      if length(coalesce(trim(v_new->>'sku'),'')) not between 1 and 80 or length(coalesce(v_new->>'barcode',''))>80
        or length(coalesce(trim(v_new->>'unit'),'')) not between 1 and 12
        or coalesce((v_new->>'price')::bigint,-1) not between 0 and 99999999999 then raise exception 'invalid product'; end if;
      v_product:=public.create_product_with_opening(p_co,p_br,jsonb_build_object('name',v_new->>'name',
        'sku',v_new->>'sku','barcode',v_new->>'barcode','unit',upper(trim(v_new->>'unit')),
        'sale_price_cents',(v_new->>'price')::bigint,'acquisition_cost_cents',v_item.cost),0);
    end if;
    perform 1 from public.products where id=v_product and company_id=p_co and branch_id=p_br
      and active and kind='product' for update;
    if not found then raise exception 'product unavailable'; end if;
    if p_action='receive' then
      v_request:=public.create_purchase_request(p_co,p_br,v_product,v_item.qty,'manual',gen_random_uuid());
      v_quote:=public.quote_purchase(v_request,v_supplier,v_item.cost);
      perform public.advance_purchase(v_request,'approve',v_quote);
      perform public.advance_purchase(v_request,'order');
      v_receipt_id:=public.receive_purchase(v_request,v_item.qty,gen_random_uuid());
      select * into v_receipt from public.purchase_receipts where id=v_receipt_id;
      v_move:=v_receipt.movement_id;
      if v_move is null then raise exception 'receipt unavailable'; end if;
      update public.financial_entries set due_at=v_due,description=v_reference||' · '||
        left((select name from public.products where id=v_product),120)
        where id=v_receipt.financial_entry_id;
      v_total:=v_total+v_receipt.amount_cents;
    else
      v_move:=public.record_stock_movement(p_co,p_br,p_loc,v_product,'adjustment_in',v_item.qty,
        v_item.cost,v_reason,null,gen_random_uuid());
    end if;
    if nullif(trim(v_item.lot),'') is not null or v_item.expires is not null then
      perform public.tag_stock_lot(p_co,p_br,v_product,p_loc,v_item.lot,v_item.expires,v_item.qty,v_move);
    end if;
    v_ids:=v_ids||jsonb_build_array(v_move);
  end loop;
  return jsonb_build_object('count',jsonb_array_length(v_rows),'total',v_total,'movements',v_ids,'reference',v_reference);
end; $$;
revoke all on function public.scanned_stock(uuid,uuid,uuid,text,jsonb,uuid) from public,authenticated;

create function public.order_replenishment(p_co uuid,p_br uuid,p_rows jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare v_row record; v_quote uuid; v_request uuid; v_ids jsonb:='[]'; v_total bigint:=0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'invalid order'; end if;
  for v_row in select * from jsonb_to_recordset(p_rows) x(id uuid,qty numeric,supplier uuid,price bigint) order by id loop
    if v_row.price is null or v_row.price not between 1 and 99999999999 or v_row.qty*v_row.price>9999999999999 then
      raise exception 'invalid order'; end if;
    -- Same defaults as the quick recommendation. The detailed planning screen
    -- retains the configurable lead time, reserve and horizon.
    v_request:=public.request_stock_coverage(p_co,p_br,v_row.id,30,7,3,15,v_row.qty,gen_random_uuid());
    v_quote:=public.quote_purchase(v_request,v_row.supplier,v_row.price);
    perform public.advance_purchase(v_request,'approve',v_quote);
    perform public.advance_purchase(v_request,'order');
    v_total:=v_total+round(v_row.price*v_row.qty);
    v_ids:=v_ids||jsonb_build_array(v_request);
  end loop;
  return jsonb_build_object('count',jsonb_array_length(p_rows),'total',v_total,'requests',v_ids);
end; $$;
revoke all on function public.order_replenishment(uuid,uuid,jsonb) from public,authenticated;

create function public.stock_operation(p_company_id uuid,p_branch_id uuid,p_action text,p_payload jsonb,p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id; d constant jsonb:=p_payload;
  v_result jsonb; v_product uuid; v_location uuid; v_id uuid; v_to uuid; v_other uuid;
  v_qty numeric; v_kind text; v_reason text; v_old public.stock_movements%rowtype;
begin
  if not public.has_branch_permission(co,br,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  if length(d::text)>350000 then raise exception 'invalid operation'; end if;
  v_result:=public.claim_operation(co,br,p_key,'stock.'||p_action,d);
  if v_result is not null then return v_result; end if;
  select id into v_location from public.stock_locations where company_id=co and branch_id=br order by created_at,id limit 1;
  if v_location is null then raise exception 'location unavailable'; end if;
  v_product:=(d->>'product')::uuid;
  v_qty:=(d->>'qty')::numeric;
  if p_action in ('address','lot','loss','transfer','offer') then
    perform 1 from public.products where id=v_product and company_id=co and branch_id=br
      and kind='product' and active for update;
    if not found then raise exception 'product unavailable'; end if;
  end if;
  if p_action in ('lot','loss','transfer') and (v_qty is null or v_qty<=0 or v_qty>999999999 or v_qty<>round(v_qty,4))
    then raise exception 'invalid quantity'; end if;
  case
    when p_action='supplier' then
      v_id:=public.create_supplier(co,br,d->>'name');
    when p_action='offer' then
      perform 1 from public.suppliers where company_id=co and id=(d->>'supplier')::uuid and active;
      if not found then raise exception 'supplier unavailable'; end if;
      insert into public.supplier_offers(company_id,branch_id,product_id,supplier_id,price,actor_id)
        values(co,br,v_product,(d->>'supplier')::uuid,(d->>'price')::bigint,auth.uid()) returning id into v_id;
    when p_action='order' then v_result:=public.order_replenishment(co,br,d->'rows');
    when p_action='address' then
      insert into public.shelf_addresses values(co,br,v_product,trim(d->>'aisle'),trim(d->>'shelf'),trim(d->>'slot'))
        on conflict(product_id) do update set aisle=excluded.aisle,shelf=excluded.shelf,slot=excluded.slot;
    when p_action='lot' then
      v_id:=public.tag_stock_lot(co,br,v_product,v_location,d->>'lot',(d->>'expires')::date,v_qty,null);
    when p_action='loss' then
      v_reason:=trim(d->>'reason'); v_kind:=d->>'kind';
      if length(coalesce(v_reason,'')) not between 3 and 200 or coalesce(v_kind,'') not in ('damage','loss','expiry')
        then raise exception 'invalid reason'; end if;
      v_id:=public.record_stock_movement(co,br,v_location,v_product,v_kind::public.stock_movement_kind,
        -v_qty,null,v_reason,'lot:'||(d->>'lotId')::uuid,p_key);
    when p_action='reverse' then
      select * into v_old from public.stock_movements where company_id=co and branch_id=br
        and id=(d->>'movement')::uuid and kind in ('loss','expiry','damage','adjustment_in','adjustment_out')
        and coalesce(reason,'') not like 'Inventário %' for update;
      if not found or exists(select 1 from public.stock_movements where reversal_of=v_old.id)
        then raise exception 'invalid reversal'; end if;
      v_id:=public.record_stock_movement(co,br,v_old.location_id,v_old.product_id,'reversal',-v_old.quantity_delta,
        null,'Estorno de '||v_old.id,null,p_key,v_old.id);
      v_product:=v_old.product_id;
    when p_action='transfer' then
      v_to:=(d->>'branch')::uuid;
      select dst.id into v_other from public.products src join public.products dst on src.sku=dst.sku
        and src.unit=dst.unit and dst.kind='product' and dst.active and dst.branch_id=v_to and dst.company_id=co
        where src.id=v_product;
      if v_other is null then raise exception 'transfer products incompatible'; end if;
      v_id:=public.request_stock_transfer(co,br,v_to,v_product,v_other,v_qty);
      perform public.advance_stock_transfer(v_id,'approve');
      perform public.advance_stock_transfer(v_id,'pick');
      perform public.advance_stock_transfer(v_id,'ship');
    when p_action in ('prices','undoPrices') then
      if p_action='undoPrices' and d->>'operation' is null then raise exception 'invalid operation'; end if;
      v_result:=public.change_catalog_prices(co,br,d->'rows',case when p_action='undoPrices' then (d->>'operation')::uuid end);
    when p_action in ('kit','assemble') then
      v_result:=public.manage_kit(co,br,v_product,v_location,p_key,d,p_action='assemble');
    when p_action='openCount' then
      v_id:=public.open_inventory(co,br,trim(d->>'title'),coalesce((d->>'blind')::boolean,true));
    when p_action in ('receive','intake','count') then
      v_result:=public.scanned_stock(co,br,v_location,p_action,d,p_key);
    else raise exception 'invalid operation';
  end case;
  return public.finish_operation(p_key,coalesce(v_result,jsonb_build_object('id',v_id,'product',v_product,'count',1)));
end; $$;
revoke all on function public.stock_operation(uuid,uuid,text,jsonb,uuid) from public;
grant execute on function public.stock_operation(uuid,uuid,text,jsonb,uuid) to authenticated;
