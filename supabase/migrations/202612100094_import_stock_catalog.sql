-- A row creates a new product. Opening balances are movements, never
-- replacements of live stock. A repeated token returns the same batch.
create function public.import_stock_catalog(p_company_id uuid,p_branch_id uuid,p_key uuid,p_filename text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id;
  v_result jsonb; v_count int:=0; v_loc uuid; v_product uuid; v_move uuid; v_batch uuid; v record;
begin
  if not public.has_branch_permission(co,br,'products.write') or not public.has_branch_permission(co,br,'stock.write')
    then raise exception 'catalog permission denied' using errcode='42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 or
    length(trim(coalesce(p_filename,''))) not between 1 and 160 then raise exception 'invalid import batch'; end if;
  v_result:=public.claim_operation(co,br,p_key,'stock.import',jsonb_build_object('name',p_filename,'rows',p_rows));
  if v_result is not null then return v_result; end if;
  select id into v_loc from public.stock_locations where company_id=co and branch_id=br order by created_at,id limit 1;
  for v in select * from jsonb_to_recordset(p_rows) x(name text,sku text,barcode text,unit text,price bigint,
      cost bigint,qty numeric,minimum numeric,maximum numeric,aisle text,shelf text,slot text,lot text,expires date) loop
    if v.price is null or v.price not between 0 and 99999999999 or v.cost not between 0 and 99999999999
      or v.qty is null or v.qty not between 0 and 999999999 or round(v.qty,4)<>v.qty
      or v.minimum is null or v.minimum not between 0 and 999999999 or round(v.minimum,4)<>v.minimum
      or v.maximum not between v.minimum and 999999999 or round(v.maximum,4)<>v.maximum
      or length(v.sku)>80 or length(v.barcode)>80 or length(v.unit)>12
      or v.qty*coalesce(v.cost,0)>9999999999999
      or (nullif(trim(v.lot),'') is null)<>(v.expires is null)
      or (v.expires is not null and (v.qty=0 or v.expires not between date '1900-01-01' and date '2200-12-31'))
      then raise exception 'invalid product at row %',v_count+1; end if;
    v_product:=public.create_product_with_opening(co,br,jsonb_build_object('name',v.name,'sku',v.sku,'unit',upper(v.unit),
      'barcode',v.barcode,'sale_price_cents',v.price,'acquisition_cost_cents',v.cost,
      'minimum_quantity',v.minimum,'maximum_quantity',v.maximum),0);
    if v.qty>0 then
      if v_loc is null then raise exception 'stock location unavailable';end if;
      v_move:=public.record_stock_movement(co,br,v_loc,v_product,'opening',v.qty,v.cost,
        'Saldo inicial por planilha',null,gen_random_uuid());
      if v.expires is not null then
        perform public.tag_stock_lot(co,br,v_product,v_loc,v.lot,v.expires,v.qty,v_move);
      end if;
    end if;
    if length(trim(concat(v.aisle,v.shelf,v.slot)))>0 then
      insert into public.shelf_addresses(company_id,branch_id,product_id,aisle,shelf,slot)
        values(co,br,v_product,coalesce(trim(v.aisle),''),coalesce(trim(v.shelf),''),coalesce(trim(v.slot),''));
    end if;
    v_count:=v_count+1;
  end loop;
  insert into public.product_imports(company_id,branch_id,filename,status,total_rows,imported_rows,actor_id)
    values(co,br,trim(p_filename),'completed',v_count,v_count,auth.uid()) returning id into v_batch;
  return public.finish_operation(p_key,jsonb_build_object('count',v_count,'id',v_batch));
end; $$;
revoke all on function public.import_stock_catalog(uuid,uuid,uuid,text,jsonb) from public;
grant execute on function public.import_stock_catalog(uuid,uuid,uuid,text,jsonb) to authenticated;
