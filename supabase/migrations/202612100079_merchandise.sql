create table public.shelf_addresses (
  company_id uuid not null, branch_id uuid not null, product_id uuid primary key,
  aisle text not null check(length(aisle)<=40),
  shelf text not null check(length(shelf)<=40),
  slot text not null check(length(slot)<=40),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id)
);
create table public.kit_parts (
  company_id uuid not null, branch_id uuid not null,
  kit_id uuid not null, component_id uuid not null,
  quantity numeric(18,4) not null check(quantity>0 and quantity<=999999),
  primary key(kit_id,component_id), check(kit_id<>component_id),
  foreign key(company_id,branch_id,kit_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,branch_id,component_id) references public.products(company_id,branch_id,id)
);
create table public.supplier_offers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  product_id uuid not null, supplier_id uuid not null,
  price bigint not null check(price between 1 and 99999999999),
  actor_id uuid not null references auth.users(id),
  quoted_at timestamptz not null default clock_timestamp(),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,supplier_id) references public.suppliers(company_id,id)
);
create index offers_by_supplier on public.supplier_offers(branch_id,product_id,supplier_id,quoted_at desc);
alter table public.shelf_addresses enable row level security;
alter table public.kit_parts enable row level security;
alter table public.supplier_offers enable row level security;
revoke all on public.shelf_addresses,public.kit_parts,public.supplier_offers from public,authenticated;

-- Quotes captured on the comparison screen, buying workflow and allocated
-- unit costs from confirmed XMLs. Never mix units before conversion.
create function public.current_offers(p_co uuid,p_br uuid)
returns table(product uuid,supplier uuid,name text,price bigint,quoted timestamptz,
  previous bigint,source text) language sql stable set search_path='' as $$
  with history as (
    select o.product_id,o.supplier_id,s.name,o.price,o.quoted_at,o.id,'Cotação' as source
    from public.supplier_offers o join public.suppliers s on s.id=o.supplier_id and s.active
    where o.company_id=p_co and o.branch_id=p_br
    union all
    select r.product_id,s.id,s.name,q.unit_cost_cents,q.quoted_at,q.id,'Compras'
    from public.purchase_quotes q join public.purchase_requests r on r.id=q.request_id
      join public.suppliers s on s.id=q.supplier_id and s.active
    where q.company_id=p_co and q.branch_id=p_br
    union all
    select l.resolved_product_id,s.id,coalesce(s.name,n.supplier_name),
      round(l.allocated_cents/l.received_quantity)::bigint,n.imported_at,l.id,'NF-e'
    from public.nfe_import_lines l join public.nfe_imports n on n.id=l.import_id
      left join lateral (select * from public.suppliers a where a.company_id=p_co
        and (a.tax_id=n.supplier_tax_id or (a.tax_id is null and lower(a.name)=lower(n.supplier_name)))
        order by a.tax_id nulls last,a.id limit 1) s on true
    where l.company_id=p_co and l.branch_id=p_br and n.status='imported' and l.received_quantity>0
      and l.allocated_cents>0 and s.active is not false
  ), ranked as (
    select *,row_number() over w as position,lead(price) over w as prior from history where price>0
    window w as (partition by product_id,supplier_id,name order by quoted_at desc,id)
  )
  select product_id,supplier_id,name,price,quoted_at,prior,source from ranked where position=1;
$$;
revoke all on function public.current_offers(uuid,uuid) from public,authenticated;

create function public.change_catalog_prices(p_co uuid,p_br uuid,p_rows jsonb,p_undo uuid)
returns jsonb language plpgsql set search_path='' as $$
declare v_line record; v_rows jsonb:='[]'; v_price bigint; v_cost bigint; v_version timestamptz;
begin
  if not public.has_branch_permission(p_co,p_br,'products.write') then raise exception 'catalog permission denied'; end if;
  if p_undo is not null then
    select result->'rows' into p_rows from public.operation_journal where company_id=p_co and branch_id=p_br
      and id=p_undo and action='stock.prices' for update;
    if not found or exists(select 1 from public.operation_journal where action='stock.undoPrices'
      and result->>'reverses'=p_undo::text) then raise exception 'price changed'; end if;
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 or
    (select count(distinct id) from jsonb_to_recordset(p_rows) x(id uuid))<>jsonb_array_length(p_rows)
    then raise exception 'invalid price list'; end if;
  for v_line in select * from jsonb_to_recordset(p_rows)
      x(id uuid,old bigint,price bigint,cost bigint,version timestamptz) order by id loop
    if v_line.price is null or v_line.price not between 0 and 99999999999 or v_line.old is null
      or v_line.price=v_line.old then raise exception 'invalid price list'; end if;
    select sale_price_cents,acquisition_cost_cents,updated_at into v_price,v_cost,v_version
      from public.products where id=v_line.id and company_id=p_co and branch_id=p_br and active for update;
    if not found or v_price<>(case when p_undo is null then v_line.old else v_line.price end)
      or (p_undo is not null and v_line.version is distinct from v_version)
      or (p_undo is null and v_line.cost is not null and v_line.cost is distinct from v_cost)
      then raise exception 'price changed'; end if;
    update public.products set sale_price_cents=case when p_undo is null then v_line.price else v_line.old end,
      updated_at=clock_timestamp() where id=v_line.id returning updated_at into v_version;
    v_rows:=v_rows||jsonb_build_array(jsonb_build_object('id',v_line.id,'price',v_line.price,
      'old',v_line.old,'version',v_version));
  end loop;
  return jsonb_build_object('rows',v_rows,'count',jsonb_array_length(v_rows),'reverses',p_undo);
end; $$;
revoke all on function public.change_catalog_prices(uuid,uuid,jsonb,uuid) from public,authenticated;

-- Assembly makes a separate, saleable article. Only assembly consumes parts.
-- The till then consumes the finished article exactly once.
create function public.manage_kit(p_co uuid,p_br uuid,p_kit uuid,p_loc uuid,p_key uuid,p_body jsonb,p_build boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_parts jsonb:=p_body->'parts'; v_line record; v_qty numeric; v_amount numeric;
  v_cost numeric; v_total numeric:=0; v_count integer:=0; v_old numeric; v_avg numeric;
  v_id uuid; v_unit text; v_expiry date; v_code text:=nullif(trim(p_body->>'lot'),'');
begin
  perform pg_advisory_xact_lock(hashtextextended('kit:'||p_br::text,0));
  select unit into v_unit from public.products where company_id=p_co and branch_id=p_br and id=p_kit
    and active and kind='product' for update;
  if not found then raise exception 'invalid kit'; end if;
  if not p_build then
    if jsonb_typeof(v_parts) is distinct from 'array' or jsonb_array_length(v_parts)>60 then raise exception 'invalid kit'; end if;
    delete from public.kit_parts where kit_id=p_kit;
    for v_line in select * from jsonb_to_recordset(v_parts) x(id uuid,qty numeric) order by id loop
      if v_line.qty is null or v_line.qty<>round(v_line.qty,4) or v_line.id=p_kit or
        not exists(select 1 from public.products where company_id=p_co and branch_id=p_br and id=v_line.id
          and active and kind='product') then raise exception 'invalid kit'; end if;
      insert into public.kit_parts values(p_co,p_br,p_kit,v_line.id,v_line.qty);
    end loop;
    if exists(with recursive tree(id) as (
      select component_id from public.kit_parts where kit_id=p_kit
      union select k.component_id from public.kit_parts k join tree t on t.id=k.kit_id
    ) select 1 from tree where id=p_kit) then raise exception 'kit cycle'; end if;
    return jsonb_build_object('product',p_kit,'count',jsonb_array_length(v_parts));
  end if;
  v_qty:=(p_body->>'qty')::numeric;
  if v_qty is null or v_qty<>trunc(v_qty) or v_qty not between 1 and 999999 then raise exception 'invalid kit'; end if;
  if (select jsonb_agg(jsonb_build_object('id',component_id,'qty',quantity) order by component_id)
      from public.kit_parts where kit_id=p_kit) is distinct from v_parts then raise exception 'kit changed'; end if;
  for v_line in select * from public.kit_parts where kit_id=p_kit order by component_id loop
    v_amount:=v_line.quantity*v_qty;
    select b.average_cost_cents into v_cost from public.stock_balances b where b.product_id=v_line.component_id
      and b.location_id=p_loc and b.quantity>=v_amount for update;
    if not found then raise exception 'insufficient stock'; end if;
    if v_cost is null then raise exception 'unknown kit cost'; end if;
    v_id:=public.record_stock_movement(p_co,p_br,p_loc,v_line.component_id,'internal_use',-v_amount,
      null,'Montagem de kit','kit:'||p_key,gen_random_uuid());
    v_total:=v_total+round(v_cost*v_amount);
    v_count:=v_count+1;
  end loop;
  if v_count=0 then raise exception 'invalid kit'; end if;
  select min(l.expires) into v_expiry from public.stock_movements m
    join public.stock_lot_events e on e.movement_id=m.id join public.stock_lots l on l.id=e.lot_id
    where m.source_document='kit:'||p_key and m.branch_id=p_br;
  if nullif(p_body->>'expires','') is not null then
    if v_code is null or (p_body->>'expires')::date>v_expiry then raise exception 'invalid kit expiry'; end if;
    v_expiry:=(p_body->>'expires')::date;
  end if;
  insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
    values(p_co,p_br,p_loc,p_kit,0) on conflict(location_id,product_id) do nothing;
  select quantity,average_cost_cents into v_old,v_avg from public.stock_balances
    where location_id=p_loc and product_id=p_kit for update;
  update public.stock_balances set quantity=v_old+v_qty,updated_at=now(),
    average_cost_cents=case when v_old=0 or v_avg is null then round(v_total/v_qty,4)
      else round((v_avg*v_old+v_total)/(v_old+v_qty),4) end where location_id=p_loc and product_id=p_kit;
  insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,
    balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,reason,correlation_id)
    values(p_co,p_br,p_loc,p_kit,'production',v_qty,v_old,v_old+v_qty,round(v_total/v_qty),v_total,
    v_unit,auth.uid(),'kit:'||p_key,'Montagem de kit',p_key) returning id into v_id;
  if v_expiry is not null or v_code is not null then
    perform public.tag_stock_lot(p_co,p_br,p_kit,p_loc,coalesce(v_code,'KIT-'||p_key),v_expiry,v_qty,v_id);
  end if;
  update public.products set acquisition_cost_cents=round(v_total/v_qty),updated_at=clock_timestamp() where id=p_kit;
  return jsonb_build_object('product',p_kit,'count',v_qty,'cost',v_total,'movement',v_id);
end; $$;
revoke all on function public.manage_kit(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) from public,authenticated;
