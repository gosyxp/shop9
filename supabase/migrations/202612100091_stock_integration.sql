-- A till only issues goods from the first location. Return the same quantity
-- that can actually be sold. Reading a balance must never expose lot costs.
create function public.sellable_stock(p_company_id uuid,p_branch_id uuid,p_filter jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_day date; v_loc uuid; v_data jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501'; end if;
  if jsonb_typeof(p_filter->'ids') is distinct from 'array' or jsonb_array_length(p_filter->'ids')>500
    then raise exception 'invalid stock selection'; end if;
  v_day:=(now() at time zone public.company_timezone(p_company_id))::date;
  select id into v_loc from public.stock_locations where company_id=p_company_id and branch_id=p_branch_id
    order by created_at,id limit 1;
  select coalesce(jsonb_object_agg(b.product_id::text,b.quantity-coalesce(
    (select sum(l.quantity) from public.stock_lots l where l.product_id=b.product_id and l.location_id=v_loc
      and l.expires<v_day and l.quantity>0),0)),'{}') into v_data
    from public.stock_balances b where b.company_id=p_company_id and b.branch_id=p_branch_id and b.location_id=v_loc
      and b.product_id in (select value::uuid from jsonb_array_elements_text(p_filter->'ids'));
  return v_data;
end; $$;
revoke all on function public.sellable_stock(uuid,uuid,jsonb) from public;
grant execute on function public.sellable_stock(uuid,uuid,jsonb) to authenticated;

-- Purchases received through the traditional order page must use the same
-- base cost as scanned purchases. Average inventory cost stays in balances.
create function public.refresh_purchase_cost() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.products set acquisition_cost_cents=new.unit_cost_cents,updated_at=clock_timestamp()
    where id=new.product_id and company_id=new.company_id and branch_id=new.branch_id
      and acquisition_cost_cents is distinct from new.unit_cost_cents;
  return new;
end; $$;
revoke all on function public.refresh_purchase_cost() from public,authenticated;
create trigger update_last_cost after insert on public.purchase_receipts
  for each row execute function public.refresh_purchase_cost();

-- The existing XML workflow checks the recipient, totals, line conversions
-- and idempotency. Attach lots in its transaction, after conversion. A
-- conflicting expiry aborts stock, payables and the status change together.
create function public.tag_invoice_lots() returns trigger
language plpgsql security definer set search_path='' as $$
declare r record; k uuid:=gen_random_uuid(); n int:=0;
begin
  if old.status='imported' or new.status<>'imported' or new.confirmation_payload->>'version' is distinct from '4'
    then return new; end if;
  for r in select l.resolved_product_id product,l.received_quantity qty,l.stock_movement_id movement,
      m.location_id loc,nullif(trim(x.lot),'') lot,x.expires
    from jsonb_to_recordset(new.confirmation_payload->'links') x(line_id uuid,lot text,expires date)
    join public.nfe_import_lines l on l.id=x.line_id and l.import_id=new.id
    join public.stock_movements m on m.id=l.stock_movement_id and m.company_id=new.company_id and m.branch_id=new.branch_id
    where nullif(trim(x.lot),'') is not null or x.expires is not null order by l.number loop
    if r.lot is null or r.expires is null or r.expires not between date '1900-01-01' and date '2200-12-31'
      then raise exception 'invalid invoice lot'; end if;
    perform public.tag_stock_lot(new.company_id,new.branch_id,r.product,r.loc,r.lot,r.expires,r.qty,r.movement);
    n:=n+1;
  end loop;
  perform public.claim_operation(new.company_id,new.branch_id,k,'stock.invoice',jsonb_build_object('id',new.id));
  perform public.finish_operation(k,jsonb_build_object('id',new.id,'count',jsonb_array_length(new.confirmation_payload->'links'),
    'lots',n,'total',new.invoice_total_cents));
  return new;
end; $$;
revoke all on function public.tag_invoice_lots() from public,authenticated;
create trigger attach_invoice_lots after update of status on public.nfe_imports
  for each row execute function public.tag_invoice_lots();
