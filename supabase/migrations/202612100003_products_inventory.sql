-- TR Control 02-05: branch catalog, immutable stock journal and guarded workflows.
create extension if not exists pg_trgm;
create extension if not exists unaccent;
create or replace function public.search_fold(p_text text) returns text language sql immutable strict set search_path = public,extensions as $$
  select lower(unaccent(p_text));
$$;

create table public.product_categories (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) between 2 and 100), parent_id uuid,
  created_at timestamptz not null default now(), unique(company_id,id), unique(company_id,name),
  foreign key (company_id,parent_id) references public.product_categories(company_id,id)
);
create table public.product_brands (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) between 2 and 100),
  created_at timestamptz not null default now(), unique(company_id,id), unique(company_id,name)
);
alter table public.products
  add column internal_code text,
  add column description text,
  add column category_id uuid,
  add column brand_id uuid,
  add column reference text,
  add column keywords text[] not null default '{}',
  add column acquisition_cost_cents bigint check (acquisition_cost_cents >= 0),
  add column wholesale_price_cents bigint check (wholesale_price_cents >= 0),
  add column minimum_quantity numeric(18,4) not null default 0 check (minimum_quantity >= 0),
  add column maximum_quantity numeric(18,4) check (maximum_quantity >= 0),
  add column reorder_point numeric(18,4) check (reorder_point >= 0),
  add column weight_kg numeric(12,4) check (weight_kg >= 0),
  add column dimensions jsonb not null default '{}'::jsonb,
  add column segment_attributes jsonb not null default '{}'::jsonb,
  add column ncm text check (ncm is null or ncm ~ '^[0-9]{8}$'),
  add column cest text check (cest is null or cest ~ '^[0-9]{7}$'),
  add column fiscal_origin text,
  add column search_text text generated always as (public.search_fold(coalesce(name,'') || ' ' || coalesce(sku,'') || ' ' || coalesce(internal_code,'') || ' ' || coalesce(barcode,'') || ' ' || coalesce(reference,''))) stored,
  add constraint products_category_fk foreign key(company_id,category_id) references public.product_categories(company_id,id),
  add constraint products_brand_fk foreign key(company_id,brand_id) references public.product_brands(company_id,id),
  add constraint products_min_max check (maximum_quantity is null or maximum_quantity >= minimum_quantity),
  add constraint products_dimensions_object check (jsonb_typeof(dimensions) = 'object'),
  add constraint products_attributes_object check (jsonb_typeof(segment_attributes) = 'object');
alter table public.stock_balances add column average_cost_cents numeric(18,4) check(average_cost_cents>=0);
create unique index products_internal_code_scope on public.products(company_id,branch_id,internal_code) where internal_code is not null;
create index products_search_trgm on public.products using gin(search_text gin_trgm_ops);
create index products_catalog_order on public.products(company_id,branch_id,active,name,id);
create index products_category_scope on public.products(company_id,branch_id,category_id);

create type public.stock_movement_kind as enum ('opening','purchase','sale','return','transfer_out','transfer_in','adjustment_in','adjustment_out','loss','damage','expiry','internal_use','production','reversal');
create table public.stock_movements (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  location_id uuid not null, product_id uuid not null,
  kind public.stock_movement_kind not null, quantity_delta numeric(18,4) not null check (quantity_delta <> 0),
  balance_before numeric(18,4) not null, balance_after numeric(18,4) not null,
  unit_cost_cents bigint check (unit_cost_cents >= 0), total_cost_cents bigint check (total_cost_cents >= 0),
  unit text not null, occurred_at timestamptz not null default now(), actor_id uuid not null references auth.users(id),
  source_document text, reason text, notes text, correlation_id uuid not null,
  reversal_of uuid unique references public.stock_movements(id),
  created_at timestamptz not null default now(),
  foreign key(company_id,branch_id,location_id) references public.stock_locations(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  check (balance_after = balance_before + quantity_delta),
  check ((kind in ('opening','purchase','return','transfer_in','adjustment_in','production') and quantity_delta > 0)
    or (kind in ('sale','transfer_out','adjustment_out','loss','damage','expiry','internal_use') and quantity_delta < 0)
    or kind = 'reversal')
);
create index stock_movements_scope_time on public.stock_movements(company_id,branch_id,occurred_at desc,id);
create index stock_movements_product_time on public.stock_movements(product_id,occurred_at desc);
create index stock_movements_correlation on public.stock_movements(correlation_id);
create unique index stock_movements_single_request on public.stock_movements(correlation_id) where kind not in ('transfer_out','transfer_in');

create table public.inventory_counts (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  status text not null default 'open' check(status in ('open','review','approved','closed','cancelled')),
  blind boolean not null default true, title text not null check(length(trim(title)) between 2 and 120),
  opened_by uuid not null references auth.users(id), opened_at timestamptz not null default now(),
  approved_by uuid references auth.users(id), approved_at timestamptz,
  closed_at timestamptz,
  unique(company_id,branch_id,id), foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create table public.inventory_count_lines (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  count_id uuid not null, product_id uuid not null, location_id uuid not null,
  expected_quantity numeric(18,4) not null, first_quantity numeric(18,4) check(first_quantity >= 0),
  second_quantity numeric(18,4) check(second_quantity >= 0),
  expected_last_movement_id uuid,
  unique(count_id,product_id,location_id),
  foreign key(company_id,branch_id,count_id) references public.inventory_counts(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,branch_id,location_id) references public.stock_locations(company_id,branch_id,id)
);
create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  from_branch_id uuid not null, to_branch_id uuid not null,
  from_product_id uuid not null, to_product_id uuid not null,
  quantity numeric(18,4) not null check(quantity > 0),
  unit_cost_cents numeric(18,4) check(unit_cost_cents>=0),
  status text not null default 'requested' check(status in ('requested','approved','picked','shipped','received','completed','cancelled')),
  correlation_id uuid not null unique, requested_by uuid not null references auth.users(id),
  approved_by uuid references auth.users(id), shipped_at timestamptz, received_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(company_id,from_branch_id,from_product_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,to_branch_id,to_product_id) references public.products(company_id,branch_id,id),
  check(from_branch_id <> to_branch_id)
);
create index stock_transfers_scope on public.stock_transfers(company_id,status,created_at desc);
grant select,insert,update,delete on public.product_categories,public.product_brands,public.stock_movements,
  public.inventory_counts,public.inventory_count_lines,public.stock_transfers to authenticated;

-- Direct balance writes are forbidden; only guarded RPCs may mutate stock.
drop policy balances_write on public.stock_balances;
revoke insert, update, delete on public.stock_balances from authenticated;

alter table public.product_categories enable row level security;
alter table public.product_brands enable row level security;
alter table public.stock_movements enable row level security;
alter table public.inventory_counts enable row level security;
alter table public.inventory_count_lines enable row level security;
alter table public.stock_transfers enable row level security;
create policy categories_read on public.product_categories for select to authenticated using(public.has_company_permission(company_id,'products.read'));
create policy categories_write on public.product_categories for all to authenticated using(public.has_company_permission(company_id,'products.write')) with check(public.has_company_permission(company_id,'products.write'));
create policy brands_read on public.product_brands for select to authenticated using(public.has_company_permission(company_id,'products.read'));
create policy brands_write on public.product_brands for all to authenticated using(public.has_company_permission(company_id,'products.write')) with check(public.has_company_permission(company_id,'products.write'));
create policy stock_movements_read on public.stock_movements for select to authenticated using(public.has_branch_permission(company_id,branch_id,'stock.read'));
create policy inventory_counts_read on public.inventory_counts for select to authenticated using(public.has_branch_permission(company_id,branch_id,'stock.read'));
create policy inventory_lines_read on public.inventory_count_lines for select to authenticated using(public.has_branch_permission(company_id,branch_id,'stock.read'));
create policy transfers_read on public.stock_transfers for select to authenticated using(public.has_branch_permission(company_id,from_branch_id,'stock.read') or public.has_branch_permission(company_id,to_branch_id,'stock.read'));
revoke insert,update,delete on public.stock_movements,public.inventory_counts,public.inventory_count_lines,public.stock_transfers from authenticated;
revoke select on public.stock_transfers from authenticated;
grant select(id,company_id,from_branch_id,to_branch_id,from_product_id,to_product_id,quantity,status,correlation_id,requested_by,approved_by,shipped_at,received_at,created_at)
  on public.stock_transfers to authenticated;

create or replace function public.record_stock_movement(
  p_company_id uuid,p_branch_id uuid,p_location_id uuid,p_product_id uuid,
  p_kind public.stock_movement_kind,p_quantity numeric,p_unit_cost_cents bigint,
  p_reason text,p_source_document text,p_correlation_id uuid,p_reversal_of uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_product public.products%rowtype; v_before numeric(18,4); v_after numeric(18,4); v_id uuid; v_original public.stock_movements%rowtype;
  v_average numeric(18,4); v_cost numeric(18,4);
begin
  if auth.uid() is null or not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  if p_quantity = 0 or p_quantity is null or p_quantity <> round(p_quantity,4) then raise exception 'invalid quantity'; end if;
  if p_kind in ('sale','purchase','transfer_out','transfer_in') then raise exception 'commercial source must use dedicated workflow' using errcode='42501'; end if;
  if p_correlation_id is null then raise exception 'correlation required'; end if;
  select * into v_product from public.products where company_id=p_company_id and branch_id=p_branch_id and id=p_product_id and active;
  if not found or v_product.kind='service' then raise exception 'stock product unavailable'; end if;
  perform 1 from public.stock_locations where company_id=p_company_id and branch_id=p_branch_id and id=p_location_id;
  if not found then raise exception 'location unavailable'; end if;
  if p_kind='reversal' then
    select * into v_original from public.stock_movements where id=p_reversal_of and company_id=p_company_id and branch_id=p_branch_id and product_id=p_product_id and location_id=p_location_id;
    if not found or v_original.kind in ('transfer_out','transfer_in') or p_quantity <> -v_original.quantity_delta then raise exception 'invalid reversal'; end if;
  elsif p_reversal_of is not null then raise exception 'reversal reference not allowed'; end if;
  if (p_kind in ('opening','return','adjustment_in','production') and p_quantity < 0)
     or (p_kind in ('adjustment_out','loss','damage','expiry','internal_use') and p_quantity > 0) then raise exception 'quantity sign mismatch'; end if;
  insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
  values(p_company_id,p_branch_id,p_location_id,p_product_id,0)
  on conflict(location_id,product_id) do nothing;
  select quantity,average_cost_cents into v_before,v_average from public.stock_balances where location_id=p_location_id and product_id=p_product_id for update;
  if p_kind='opening' and exists(select 1 from public.stock_movements where product_id=p_product_id and location_id=p_location_id) then
    raise exception 'opening movement already recorded for this product and location';
  end if;
  v_after := v_before+p_quantity;
  if v_after < 0 then raise exception 'insufficient stock'; end if;
  v_cost := case when p_kind='reversal' then v_original.unit_cost_cents else coalesce(p_unit_cost_cents,v_average) end;
  if p_quantity>0 and v_cost is not null then
    v_average := case when v_before=0 or v_average is null then v_cost else round((v_before*v_average+p_quantity*v_cost)/v_after,4) end;
  end if;
  update public.stock_balances set quantity=v_after,average_cost_cents=v_average,updated_at=now() where location_id=p_location_id and product_id=p_product_id;
  insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,reason,correlation_id,reversal_of)
  values(p_company_id,p_branch_id,p_location_id,p_product_id,p_kind,p_quantity,v_before,v_after,v_cost,
    case when v_cost is null then null else round(abs(p_quantity)*v_cost)::bigint end,
    v_product.unit,auth.uid(),p_source_document,p_reason,p_correlation_id,p_reversal_of)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_stock_movement(uuid,uuid,uuid,uuid,public.stock_movement_kind,numeric,bigint,text,text,uuid,uuid) from public;
grant execute on function public.record_stock_movement(uuid,uuid,uuid,uuid,public.stock_movement_kind,numeric,bigint,text,text,uuid,uuid) to authenticated;

-- Search uses unaccent when available and a bounded, server-side page.
create or replace function public.search_products(p_company_id uuid,p_branch_id uuid,p_query text,p_limit integer default 30,p_offset integer default 0)
returns table(id uuid,name text,sku text,barcode text,unit text,sale_price_cents bigint,active boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_query text := public.search_fold(trim(coalesce(p_query,'')));
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.read') then raise exception 'product permission denied' using errcode='42501'; end if;
  if length(v_query)>120 or p_limit not between 1 and 50 or p_offset not between 0 and 100000 then raise exception 'invalid search page'; end if;
  return query select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents,p.active
  from public.products p
  where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active
    and (v_query='' or p.search_text like '%'||v_query||'%'
      or exists(select 1 from public.product_categories c where c.id=p.category_id and public.search_fold(c.name) like '%'||v_query||'%')
      or exists(select 1 from public.product_brands b where b.id=p.brand_id and public.search_fold(b.name) like '%'||v_query||'%')
      or exists(select 1 from unnest(p.keywords) k where public.search_fold(k) like '%'||v_query||'%'))
  order by case when p.barcode=v_query or p.sku=v_query or p.internal_code=v_query then 0
    when p.search_text=v_query or p.search_text like v_query||' %' then 1
    when p.search_text like v_query||'%' then 2
    when p.search_text like '% '||v_query||'%' then 3 else 4 end,p.name,p.id
  limit p_limit offset p_offset;
end; $$;
revoke all on function public.search_products(uuid,uuid,text,integer,integer) from public;
grant execute on function public.search_products(uuid,uuid,text,integer,integer) to authenticated;

-- Keep immutable journal rows and audit changes to product metadata.
create or replace function public.deny_stock_journal_mutation() returns trigger language plpgsql set search_path = '' as $$ begin raise exception 'stock journal is immutable' using errcode='42501'; end; $$;
create trigger stock_journal_immutable before update or delete on public.stock_movements for each row execute function public.deny_stock_journal_mutation();
revoke select on public.stock_movements from authenticated;
grant select(id,company_id,branch_id,location_id,product_id,kind,quantity_delta,balance_before,balance_after,unit,occurred_at,actor_id,source_document,reason,notes,correlation_id,reversal_of,created_at)
on public.stock_movements to authenticated;
revoke select on public.stock_balances from authenticated;
grant select(company_id,branch_id,location_id,product_id,quantity,updated_at) on public.stock_balances to authenticated;

-- Existing products.read includes operator/viewer; cost is granted only through a guarded RPC.
revoke select on public.products from authenticated;
grant select(id,company_id,branch_id,sku,barcode,name,kind,unit,sale_price_cents,active,created_at,updated_at,
  internal_code,description,category_id,brand_id,reference,keywords,wholesale_price_cents,minimum_quantity,
  maximum_quantity,reorder_point,weight_kg,dimensions,segment_attributes,ncm,cest,fiscal_origin,search_text)
  on public.products to authenticated;
create or replace function public.product_cost(p_company_id uuid,p_branch_id uuid,p_product_id uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare v_cost bigint;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'cost permission denied' using errcode='42501'; end if;
  select acquisition_cost_cents into v_cost from public.products where company_id=p_company_id and branch_id=p_branch_id and id=p_product_id;
  return v_cost;
end; $$;
revoke all on function public.product_cost(uuid,uuid,uuid) from public;
grant execute on function public.product_cost(uuid,uuid,uuid) to authenticated;

-- Product import records each attempted batch; no silent replacement.
create table public.product_imports (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  filename text not null, status text not null check(status in ('completed','rejected')),
  total_rows integer not null, imported_rows integer not null, errors jsonb not null default '[]'::jsonb,
  actor_id uuid not null references auth.users(id), created_at timestamptz not null default now(),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
alter table public.product_imports enable row level security;
grant select on public.product_imports to authenticated;
create policy product_imports_read on public.product_imports for select to authenticated using(public.has_branch_permission(company_id,branch_id,'products.read'));
revoke insert,update,delete on public.product_imports from authenticated;
create or replace function public.import_products(p_company_id uuid,p_branch_id uuid,p_filename text,p_rows jsonb)
returns table(import_id uuid, imported integer) language plpgsql security definer set search_path = '' as $$
declare v_row jsonb; v_count integer := 0; v_id uuid; v_sku text; v_barcode text;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.write') then raise exception 'product permission denied' using errcode='42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'invalid import batch'; end if;
  if length(p_filename) not between 1 and 160 then raise exception 'invalid filename'; end if;
  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_sku := nullif(trim(v_row->>'sku'),''); v_barcode := nullif(trim(v_row->>'barcode'),'');
    if length(trim(coalesce(v_row->>'name',''))) not between 2 and 200 then raise exception 'invalid product name on row %',v_count+1; end if;
    if v_sku is not null and exists(select 1 from public.products where company_id=p_company_id and branch_id=p_branch_id and sku=v_sku) then raise exception 'duplicate sku on row %',v_count+1; end if;
    if v_barcode is not null and exists(select 1 from public.products where company_id=p_company_id and branch_id=p_branch_id and barcode=v_barcode) then raise exception 'duplicate barcode on row %',v_count+1; end if;
    insert into public.products(company_id,branch_id,name,sku,barcode,unit,sale_price_cents)
    values(p_company_id,p_branch_id,trim(v_row->>'name'),v_sku,v_barcode,coalesce(nullif(trim(v_row->>'unit'),''),'UN'),
      coalesce((v_row->>'sale_price_cents')::bigint,0));
    v_count := v_count+1;
  end loop;
  insert into public.product_imports(company_id,branch_id,filename,status,total_rows,imported_rows,actor_id)
  values(p_company_id,p_branch_id,p_filename,'completed',v_count,v_count,auth.uid()) returning id into v_id;
  return query select v_id,v_count;
end; $$;
revoke all on function public.import_products(uuid,uuid,text,jsonb) from public;
grant execute on function public.import_products(uuid,uuid,text,jsonb) to authenticated;

-- Inventory: snapshot, blind count, second count, approval with concurrent-movement check.
create or replace function public.open_inventory(p_company_id uuid,p_branch_id uuid,p_title text,p_blind boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  insert into public.inventory_counts(company_id,branch_id,title,blind,opened_by)
  values(p_company_id,p_branch_id,p_title,p_blind,auth.uid()) returning id into v_id;
  insert into public.inventory_count_lines(company_id,branch_id,count_id,product_id,location_id,expected_quantity,expected_last_movement_id)
  select b.company_id,b.branch_id,v_id,b.product_id,b.location_id,b.quantity,
    (select m.id from public.stock_movements m where m.product_id=b.product_id and m.location_id=b.location_id order by m.occurred_at desc,m.id desc limit 1)
  from public.stock_balances b where b.company_id=p_company_id and b.branch_id=p_branch_id;
  return v_id;
end; $$;
create or replace function public.count_inventory_line(p_count_id uuid,p_line_id uuid,p_quantity numeric,p_second boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_count public.inventory_counts%rowtype;
begin
  select * into v_count from public.inventory_counts where id=p_count_id;
  if not found or v_count.status not in ('open','review') or not public.has_branch_permission(v_count.company_id,v_count.branch_id,'stock.write') then raise exception 'inventory permission denied' using errcode='42501'; end if;
  if p_quantity is null or p_quantity<0 or p_quantity<>round(p_quantity,4) then raise exception 'invalid count quantity'; end if;
  if p_second then
    update public.inventory_count_lines set second_quantity=p_quantity where id=p_line_id and count_id=p_count_id;
  else
    update public.inventory_count_lines set first_quantity=p_quantity where id=p_line_id and count_id=p_count_id;
  end if;
  if not found then raise exception 'inventory line unavailable'; end if;
  update public.inventory_counts set status='review' where id=p_count_id;
end; $$;
create or replace function public.approve_inventory(p_count_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count public.inventory_counts%rowtype; v_line public.inventory_count_lines%rowtype; v_current numeric(18,4); v_last uuid; v_delta numeric(18,4); v_adjusted integer:=0;
begin
  select * into v_count from public.inventory_counts where id=p_count_id for update;
  if not found or v_count.status not in ('open','review') or not public.has_branch_permission(v_count.company_id,v_count.branch_id,'stock.write') then raise exception 'inventory permission denied' using errcode='42501'; end if;
  if exists(select 1 from public.inventory_count_lines where count_id=p_count_id and first_quantity is null) then raise exception 'unfinished count'; end if;
  for v_line in select * from public.inventory_count_lines where count_id=p_count_id order by id loop
    select quantity into v_current from public.stock_balances where location_id=v_line.location_id and product_id=v_line.product_id for update;
    select id into v_last from public.stock_movements where location_id=v_line.location_id and product_id=v_line.product_id order by occurred_at desc,id desc limit 1;
    if v_current is distinct from v_line.expected_quantity or v_last is distinct from v_line.expected_last_movement_id then raise exception 'stock changed during count'; end if;
    v_delta := coalesce(v_line.second_quantity,v_line.first_quantity)-v_current;
    if v_delta<>0 then
      perform public.record_stock_movement(v_count.company_id,v_count.branch_id,v_line.location_id,v_line.product_id,
        case when v_delta>0 then 'adjustment_in'::public.stock_movement_kind else 'adjustment_out'::public.stock_movement_kind end,
        v_delta,null,'Inventário '||p_count_id,null,gen_random_uuid());
      v_adjusted:=v_adjusted+1;
    end if;
  end loop;
  update public.inventory_counts set status='closed',approved_by=auth.uid(),approved_at=now(),closed_at=now() where id=p_count_id;
  return v_adjusted;
end; $$;
revoke all on function public.open_inventory(uuid,uuid,text,boolean),public.count_inventory_line(uuid,uuid,numeric,boolean),public.approve_inventory(uuid) from public;
grant execute on function public.open_inventory(uuid,uuid,text,boolean),public.count_inventory_line(uuid,uuid,numeric,boolean),public.approve_inventory(uuid) to authenticated;

-- Transfer custody: stock leaves source when shipped and reaches destination only on receipt.
create or replace function public.request_stock_transfer(p_company_id uuid,p_from_branch uuid,p_to_branch uuid,p_from_product uuid,p_to_product uuid,p_quantity numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_from public.products%rowtype; v_to public.products%rowtype;
begin
  if p_from_branch=p_to_branch or p_quantity<=0 or p_quantity<>round(p_quantity,4) then raise exception 'invalid transfer'; end if;
  if not public.has_branch_permission(p_company_id,p_from_branch,'stock.write') or not public.has_branch_permission(p_company_id,p_to_branch,'stock.write') then raise exception 'transfer permission denied' using errcode='42501'; end if;
  select * into v_from from public.products where id=p_from_product and company_id=p_company_id and branch_id=p_from_branch and active;
  select * into v_to from public.products where id=p_to_product and company_id=p_company_id and branch_id=p_to_branch and active;
  if v_from.id is null or v_to.id is null or v_from.kind='service' or v_to.kind='service' or v_from.unit<>v_to.unit or (v_from.sku is not null and v_to.sku<>v_from.sku) then raise exception 'transfer products incompatible'; end if;
  insert into public.stock_transfers(company_id,from_branch_id,to_branch_id,from_product_id,to_product_id,quantity,correlation_id,requested_by)
  values(p_company_id,p_from_branch,p_to_branch,p_from_product,p_to_product,p_quantity,gen_random_uuid(),auth.uid()) returning id into v_id;
  return v_id;
end; $$;
create or replace function public.advance_stock_transfer(p_id uuid,p_action text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_transfer public.stock_transfers%rowtype; v_source uuid; v_target uuid; v_before numeric(18,4); v_after numeric(18,4); v_unit text; v_cost numeric(18,4); v_target_cost numeric(18,4);
begin
  select * into v_transfer from public.stock_transfers where id=p_id for update;
  if not found then raise exception 'transfer unavailable'; end if;
  if p_action in ('approve','pick','ship','cancel') then
    if not public.has_branch_permission(v_transfer.company_id,v_transfer.from_branch_id,'stock.write') then raise exception 'source permission denied' using errcode='42501'; end if;
  else
    if not public.has_branch_permission(v_transfer.company_id,v_transfer.to_branch_id,'stock.write') then raise exception 'destination permission denied' using errcode='42501'; end if;
  end if;
  if p_action='approve' and v_transfer.status='requested' then
    update public.stock_transfers set status='approved',approved_by=auth.uid() where id=p_id;
  elsif p_action='pick' and v_transfer.status='approved' then
    update public.stock_transfers set status='picked' where id=p_id;
  elsif p_action='ship' and v_transfer.status='picked' then
    select id into v_source from public.stock_locations where company_id=v_transfer.company_id and branch_id=v_transfer.from_branch_id order by created_at,id limit 1;
    if v_source is null then raise exception 'source location unavailable'; end if;
    select unit into v_unit from public.products where id=v_transfer.from_product_id;
    select quantity,average_cost_cents into v_before,v_cost from public.stock_balances where location_id=v_source and product_id=v_transfer.from_product_id for update;
    if coalesce(v_before,0)<v_transfer.quantity then raise exception 'insufficient stock'; end if;
    v_after:=v_before-v_transfer.quantity;
    update public.stock_balances set quantity=v_after,updated_at=now() where location_id=v_source and product_id=v_transfer.from_product_id;
    insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,reason,correlation_id)
    values(v_transfer.company_id,v_transfer.from_branch_id,v_source,v_transfer.from_product_id,'transfer_out',-v_transfer.quantity,v_before,v_after,round(v_cost)::bigint,
      case when v_cost is null then null else round(v_transfer.quantity*v_cost)::bigint end,v_unit,auth.uid(),'Transferência '||p_id,v_transfer.correlation_id);
    update public.stock_transfers set status='shipped',shipped_at=now(),unit_cost_cents=v_cost where id=p_id;
  elsif p_action='receive' and v_transfer.status='shipped' then
    select id into v_target from public.stock_locations where company_id=v_transfer.company_id and branch_id=v_transfer.to_branch_id order by created_at,id limit 1;
    if v_target is null then raise exception 'destination location unavailable'; end if;
    select unit into v_unit from public.products where id=v_transfer.to_product_id;
    insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
    values(v_transfer.company_id,v_transfer.to_branch_id,v_target,v_transfer.to_product_id,0) on conflict(location_id,product_id) do nothing;
    select quantity,average_cost_cents into v_before,v_target_cost from public.stock_balances where location_id=v_target and product_id=v_transfer.to_product_id for update;
    v_after:=v_before+v_transfer.quantity;
    if v_transfer.unit_cost_cents is not null then
      v_target_cost:=case when v_before=0 or v_target_cost is null then v_transfer.unit_cost_cents
        else round((v_before*v_target_cost+v_transfer.quantity*v_transfer.unit_cost_cents)/v_after,4) end;
    end if;
    update public.stock_balances set quantity=v_after,average_cost_cents=v_target_cost,updated_at=now() where location_id=v_target and product_id=v_transfer.to_product_id;
    insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,reason,correlation_id)
    values(v_transfer.company_id,v_transfer.to_branch_id,v_target,v_transfer.to_product_id,'transfer_in',v_transfer.quantity,v_before,v_after,round(v_transfer.unit_cost_cents)::bigint,
      case when v_transfer.unit_cost_cents is null then null else round(v_transfer.quantity*v_transfer.unit_cost_cents)::bigint end,v_unit,auth.uid(),'Transferência '||p_id,v_transfer.correlation_id);
    update public.stock_transfers set status='received',received_at=now() where id=p_id;
  elsif p_action='complete' and v_transfer.status='received' then
    update public.stock_transfers set status='completed' where id=p_id;
  elsif p_action='cancel' and v_transfer.status in ('requested','approved','picked') then
    update public.stock_transfers set status='cancelled' where id=p_id;
  else raise exception 'invalid transfer transition'; end if;
  return (select status from public.stock_transfers where id=p_id);
end; $$;
revoke all on function public.request_stock_transfer(uuid,uuid,uuid,uuid,uuid,numeric),public.advance_stock_transfer(uuid,text) from public;
grant execute on function public.request_stock_transfer(uuid,uuid,uuid,uuid,uuid,numeric),public.advance_stock_transfer(uuid,text) to authenticated;

create or replace function public.create_product_with_opening(p_company_id uuid,p_branch_id uuid,p_product jsonb,p_opening_quantity numeric default 0)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_location uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.write') then raise exception 'product permission denied' using errcode='42501'; end if;
  if jsonb_typeof(p_product)<>'object' or length(trim(coalesce(p_product->>'name',''))) not between 2 and 200 then raise exception 'invalid product'; end if;
  if p_opening_quantity<0 or p_opening_quantity<>round(p_opening_quantity,4) then raise exception 'invalid opening quantity'; end if;
  if p_opening_quantity>0 and not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  insert into public.products(company_id,branch_id,name,description,sku,internal_code,barcode,kind,unit,category_id,brand_id,reference,
    sale_price_cents,wholesale_price_cents,acquisition_cost_cents,minimum_quantity,maximum_quantity,reorder_point,ncm,cest,fiscal_origin,segment_attributes)
  values(p_company_id,p_branch_id,trim(p_product->>'name'),nullif(trim(p_product->>'description'),''),nullif(trim(p_product->>'sku'),''),
    nullif(trim(p_product->>'internal_code'),''),nullif(trim(p_product->>'barcode'),''),coalesce(nullif(p_product->>'kind',''),'product'),
    coalesce(nullif(trim(p_product->>'unit'),''),'UN'),nullif(p_product->>'category_id','')::uuid,nullif(p_product->>'brand_id','')::uuid,
    nullif(trim(p_product->>'reference'),''),coalesce((p_product->>'sale_price_cents')::bigint,0),
    nullif(p_product->>'wholesale_price_cents','')::bigint,nullif(p_product->>'acquisition_cost_cents','')::bigint,
    coalesce((p_product->>'minimum_quantity')::numeric,0),nullif(p_product->>'maximum_quantity','')::numeric,
    nullif(p_product->>'reorder_point','')::numeric,nullif(p_product->>'ncm',''),nullif(p_product->>'cest',''),
    nullif(p_product->>'fiscal_origin',''),coalesce(p_product->'segment_attributes','{}'::jsonb)) returning id into v_id;
  if p_opening_quantity>0 then
    if p_product->>'kind'='service' then raise exception 'service has no stock'; end if;
    select id into v_location from public.stock_locations where company_id=p_company_id and branch_id=p_branch_id order by created_at,id limit 1;
    if v_location is null then raise exception 'stock location unavailable'; end if;
    perform public.record_stock_movement(p_company_id,p_branch_id,v_location,v_id,'opening',p_opening_quantity,
      nullif(p_product->>'acquisition_cost_cents','')::bigint,'Saldo inicial',null,gen_random_uuid());
  end if;
  return v_id;
end; $$;
revoke all on function public.create_product_with_opening(uuid,uuid,jsonb,numeric) from public;
grant execute on function public.create_product_with_opening(uuid,uuid,jsonb,numeric) to authenticated;

create or replace function public.stock_dashboard(p_company_id uuid,p_branch_id uuid)
returns table(active_products bigint,out_of_stock bigint,critical bigint,over_max bigint,known_value_cents numeric,unknown_cost_products bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then raise exception 'stock permission denied' using errcode='42501'; end if;
  return query with totals as (
    select p.id,p.minimum_quantity,p.maximum_quantity,coalesce(sum(b.quantity),0) as qty,
      sum(b.quantity*b.average_cost_cents) filter(where b.average_cost_cents is not null) as known_value,
      count(*) filter(where b.quantity>0 and b.average_cost_cents is null) as missing_cost
    from public.products p left join public.stock_balances b on b.product_id=p.id
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and p.kind='product'
    group by p.id
  ) select count(*)::bigint,count(*) filter(where qty=0)::bigint,
    count(*) filter(where qty>0 and qty<=minimum_quantity)::bigint,
    count(*) filter(where maximum_quantity is not null and qty>maximum_quantity)::bigint,
    case when public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then coalesce(round(sum(known_value)),0) end,
    case when public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then coalesce(sum(missing_cost),0)::bigint end from totals;
end; $$;
revoke all on function public.stock_dashboard(uuid,uuid) from public;
grant execute on function public.stock_dashboard(uuid,uuid) to authenticated;

create or replace function public.dashboard_period(p_company_id uuid,p_branch_id uuid,p_from date,p_to date)
returns table(receipts_cents numeric,expenses_cents numeric,receivable_cents numeric,payable_cents numeric,stock_in numeric,stock_out numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_timezone text;
begin
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid period'; end if;
  if not public.has_branch_permission(p_company_id,p_branch_id,'branch.read') then raise exception 'branch permission denied' using errcode='42501'; end if;
  select timezone into v_timezone from public.company_settings where company_id=p_company_id;
  return query select
    case when public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
      coalesce((select sum(amount_cents) from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and kind='income' and status='settled' and (settled_at at time zone v_timezone)::date between p_from and p_to),0) end,
    case when public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
      coalesce((select sum(amount_cents) from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and kind='expense' and status='settled' and (settled_at at time zone v_timezone)::date between p_from and p_to),0) end,
    case when public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
      coalesce((select sum(amount_cents) from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and kind='income' and status='open'),0) end,
    case when public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
      coalesce((select sum(amount_cents) from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and kind='expense' and status='open'),0) end,
    coalesce((select sum(quantity_delta) from public.stock_movements where company_id=p_company_id and branch_id=p_branch_id and quantity_delta>0 and (occurred_at at time zone v_timezone)::date between p_from and p_to),0),
    coalesce((select sum(-quantity_delta) from public.stock_movements where company_id=p_company_id and branch_id=p_branch_id and quantity_delta<0 and (occurred_at at time zone v_timezone)::date between p_from and p_to),0);
end; $$;
revoke all on function public.dashboard_period(uuid,uuid,date,date) from public;
grant execute on function public.dashboard_period(uuid,uuid,date,date) to authenticated;
create or replace function public.company_timezone(p_company_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_timezone text;
begin
  if not public.has_company_permission(p_company_id,'company.read') then raise exception 'company permission denied' using errcode='42501'; end if;
  select timezone into v_timezone from public.company_settings where company_id=p_company_id;
  return coalesce(v_timezone,'America/Sao_Paulo');
end; $$;
revoke all on function public.company_timezone(uuid) from public;
grant execute on function public.company_timezone(uuid) to authenticated;
