-- Logistics follows the commercial order. Recording a dispatch or a return
-- never settles a payment or moves stock. Commercial conversion remains unique.
create table public.carriers(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  name text not null check(length(btrim(name)) between 2 and 100),
  contact text not null default '' check(length(contact)<=100),
  created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
  unique(company_id,branch_id,id),foreign key(company_id,branch_id) references public.branches(company_id,id));
create unique index carriers_branch_name on public.carriers(company_id,branch_id,lower(name));
create table public.dispatch_events(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,order_id uuid not null,
  carrier_id uuid not null,step integer not null check(step>0),request_key uuid not null,
  state text not null check(state in ('planned','shipped','delivered','returned')),
  payer text not null check(payer in ('store','customer','third_party')),
  packages int not null check(packages between 1 and 9999),
  gross_kg numeric(12,3) not null check(gross_kg>0),net_kg numeric(12,3) not null check(net_kg>=0 and net_kg<=gross_kg),
  tracking text not null check(length(tracking)<=80),eta date not null,
  destination text not null check(length(destination) between 3 and 200),
  note text not null check(length(note)<=180),created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references auth.users(id),payload jsonb not null,
  unique(order_id,step),unique(company_id,branch_id,request_key),
  foreign key(company_id,branch_id,carrier_id) references public.carriers(company_id,branch_id,id),
  foreign key(company_id,branch_id,order_id) references public.commercial_documents(company_id,branch_id,id));
create index dispatch_recent on public.dispatch_events(company_id,branch_id,created_at desc);
create table public.channel_orders(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  channel text not null check(length(channel) between 2 and 50),
  external_id text not null check(external_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  order_id uuid not null unique,payload jsonb not null,created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),unique(company_id,branch_id,channel,external_id),
  foreign key(company_id,branch_id,order_id) references public.commercial_documents(company_id,branch_id,id));
create index channel_orders_recent on public.channel_orders(company_id,branch_id,created_at desc);
alter table public.carriers enable row level security;
alter table public.dispatch_events enable row level security;
alter table public.channel_orders enable row level security;
create policy carrier_read on public.carriers for select to authenticated
  using (public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy dispatch_read on public.dispatch_events for select to authenticated
  using (public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy channel_read on public.channel_orders for select to authenticated
  using (public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.carriers,public.dispatch_events,public.channel_orders to authenticated;
revoke insert,update,delete on public.carriers,public.dispatch_events,public.channel_orders from authenticated;
create function public.register_carrier(p_company_id uuid,p_branch_id uuid,p_name text,p_contact text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then raise exception 'carrier access denied' using errcode='42501';end if;
  insert into public.carriers(company_id,branch_id,name,contact,created_by)
    values(p_company_id,p_branch_id,btrim(p_name),btrim(coalesce(p_contact,'')),auth.uid()) returning id into v_id;
  return v_id;
end;$$;
revoke all on function public.register_carrier(uuid,uuid,text,text) from public;
grant execute on function public.register_carrier(uuid,uuid,text,text) to authenticated;

create function public.save_order_dispatch(p_company_id uuid,p_branch_id uuid,p_order_id uuid,p_expected timestamptz,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  d public.commercial_documents%rowtype;last_shipment public.dispatch_events%rowtype;
  v_state text:=p_data->>'state';v_key uuid:=(p_data->>'key')::uuid;v_id uuid;
  v_step int:=(p_data->>'step')::int;v_carrier uuid:=(p_data->>'carrier')::uuid;
  v_note text:=btrim(coalesce(p_data->>'note',''));v_prev text;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then raise exception 'dispatch denied' using errcode='42501';end if;
  select * into d from public.commercial_documents where id=p_order_id and company_id=p_company_id
    and branch_id=p_branch_id and kind='order' for update;
  if not found then raise exception 'order unavailable';end if;
  select * into last_shipment from public.dispatch_events where company_id=p_company_id and branch_id=p_branch_id and request_key=v_key;
  if found then
    if last_shipment.order_id<>p_order_id or last_shipment.payload<>p_data or last_shipment.created_by<>auth.uid()
      then raise exception 'dispatch request mismatch';end if;
    return last_shipment.id;
  end if;
  select * into last_shipment from public.dispatch_events where order_id=p_order_id order by step desc limit 1;
  if d.updated_at is distinct from p_expected or v_step is distinct from coalesce(last_shipment.step,0)
    then raise exception 'dispatch stale';end if;
  v_prev:=coalesce(last_shipment.state,'planned');
  if d.status in ('cancelled','delivered') or (v_state='planned' and v_prev not in ('planned','returned'))
    or (v_state='shipped' and (d.status not in ('ready','converted') or v_prev not in ('planned','shipped')))
    or (v_state in ('delivered','returned') and (v_prev<>'shipped' or d.status not in ('ready','converted')))
    or (v_state='returned' and length(v_note)<4)
    then raise exception 'invalid dispatch transition';end if;
  if v_state in ('delivered','returned') and (last_shipment.payload-array['key','note','step','state']) is distinct from
    (p_data-array['key','note','step','state']) then raise exception 'dispatch fields changed';end if;
  if (p_data->>'gross')::numeric<>round((p_data->>'gross')::numeric,3) or
     (p_data->>'net')::numeric<>round((p_data->>'net')::numeric,3) then raise exception 'invalid weight';end if;
  insert into public.dispatch_events(company_id,branch_id,order_id,carrier_id,step,request_key,state,payer,packages,
     gross_kg,net_kg,tracking,eta,destination,note,created_by,payload)
    values(p_company_id,p_branch_id,p_order_id,v_carrier,v_step+1,v_key,v_state,p_data->>'payer',(p_data->>'packages')::int,
      (p_data->>'gross')::numeric,(p_data->>'net')::numeric,btrim(coalesce(p_data->>'tracking','')),(p_data->>'eta')::date,
      btrim(p_data->>'destination'),v_note,auth.uid(),p_data)
    returning id into v_id;
  if v_state='delivered' and d.status='ready' then perform public.transition_order(p_order_id,'delivered');end if;
  return v_id;
end;$$;
revoke all on function public.save_order_dispatch(uuid,uuid,uuid,timestamptz,jsonb) from public;
grant execute on function public.save_order_dispatch(uuid,uuid,uuid,timestamptz,jsonb) to authenticated;

create function public.guard_dispatch_status() returns trigger language plpgsql security definer set search_path='' as $$
declare v_last text;
begin
  if new.kind='order' and old.status<>new.status and new.status in ('cancelled','delivered') then
    select state into v_last from public.dispatch_events where order_id=new.id order by step desc limit 1;
    if (new.status='cancelled' and v_last='shipped') or
       (new.status='delivered' and v_last is not null and v_last<>'delivered') then
      raise exception 'dispatch in progress';end if;
  end if;
  return new;
end;$$;
revoke all on function public.guard_dispatch_status() from public,authenticated;
create trigger order_dispatch_status before update of status on public.commercial_documents
  for each row execute function public.guard_dispatch_status();

-- Explicit manual test imports. Signing/authentication of live webhook events
-- and payment capture belong to a future provider, never to this endpoint.
create function public.import_training_order(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  i jsonb;items jsonb:='[]';prod public.products%rowtype;old_order public.channel_orders%rowtype;
  v_id uuid;v_channel text:=lower(btrim(p_payload->>'channel'));v_ref text:=btrim(p_payload->>'reference');
  qty numeric;delivery date:=(p_payload->>'due')::date;freight bigint:=(p_payload->>'shipping')::bigint;
begin
  if not public.is_demo_ledger() or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'training order unavailable' using errcode='42501';end if;
  if v_channel is null or v_channel!~'^[a-z0-9][a-z0-9_-]{1,49}$' or v_ref is null
    or v_ref!~'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' or delivery is null or freight is null or freight not between 0 and 99999999
    or jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items') not between 1 and 100
    or p_customer_id is null or length(p_payload::text)>120000 then raise exception 'invalid channel order';end if;
  perform pg_advisory_xact_lock(hashtextextended('channel:'||p_branch_id::text||':'||v_channel||':'||v_ref,0));
  select * into old_order from public.channel_orders where company_id=p_company_id and branch_id=p_branch_id and channel=v_channel and external_id=v_ref;
  if found then
    if old_order.payload<>jsonb_build_object('customer',p_customer_id,'order',p_payload)
      then raise exception 'external order mismatch';end if;
    return old_order.order_id;
  end if;
  perform set_config('TimeZone',public.company_timezone(p_company_id),true);
  if delivery<current_date or delivery>current_date+730 then raise exception 'invalid delivery date';end if;
  for i in select value from jsonb_array_elements(p_payload->'items') loop
    select * into prod from public.products where company_id=p_company_id and branch_id=p_branch_id
      and active and sku=i->>'sku' and kind='product' for share;
    if not found or prod.sale_price_cents<=0 then raise exception 'unknown SKU';end if;
    qty:=(i->>'quantity')::numeric;
    if qty is null or qty<=0 or qty>999999 or qty<>round(qty,4) or (prod.unit='UN' and qty<>trunc(qty))
      or (i->>'price')::bigint is distinct from prod.sale_price_cents then raise exception 'channel quantity or price changed';end if;
    -- This is an availability check, never a reservation. Conversion to sale
    -- still checks stock atomically, including concurrent orders at the till.
    if round(qty*prod.sale_price_cents)<1 or qty>coalesce((select sum(b.quantity) from public.stock_balances b
      where b.product_id=prod.id and b.company_id=p_company_id and b.branch_id=p_branch_id),0)
      then raise exception 'channel stock or subtotal unavailable';end if;
    if exists(select from jsonb_array_elements(items) x where (x->>'product_id')::uuid=prod.id)
      then raise exception 'repeated SKU';end if;
    items:=items||jsonb_build_array(jsonb_build_object('product_id',prod.id,'quantity',qty,'discount_cents',0));
  end loop;
  v_id:=public.create_direct_order(p_company_id,p_branch_id,p_customer_id,delivery,items,0,0,freight,
    'Treinamento · '||v_channel||' · pedido '||v_ref,gen_random_uuid(),null,'Pagamento pendente · sem cobrança no canal',
    coalesce(p_payload->>'delivery',''));
  insert into public.channel_orders(company_id,branch_id,channel,external_id,order_id,payload,created_by)
    values(p_company_id,p_branch_id,v_channel,v_ref,v_id,jsonb_build_object('customer',p_customer_id,'order',p_payload),auth.uid());
  return v_id;
end;$$;
revoke all on function public.import_training_order(uuid,uuid,uuid,jsonb) from public;
grant execute on function public.import_training_order(uuid,uuid,uuid,jsonb) to authenticated;

create function public.channel_catalog(p_company_id uuid,p_branch_id uuid,p_cursor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then raise exception 'catalog denied' using errcode='42501';end if;
  return (select coalesce(jsonb_agg(x order by id),'[]'::jsonb) from (
    select p.id,p.sku,p.barcode,p.name,p.unit,p.variant_size as size,p.variant_color as color,p.sale_price_cents as price,
      p.active,case when p.active then greatest(0,coalesce((select sum(b.quantity) from public.stock_balances b where b.product_id=p.id
        and b.company_id=p.company_id and b.branch_id=p.branch_id),0)) else 0 end as stock
    from public.products p where p.company_id=p_company_id and p.branch_id=p_branch_id and p.kind='product'
      and p.sku is not null and (p_cursor is null or p.id>p_cursor) order by p.id limit 500
  ) x);
end;$$;
revoke all on function public.channel_catalog(uuid,uuid,uuid) from public;
grant execute on function public.channel_catalog(uuid,uuid,uuid) to authenticated;
