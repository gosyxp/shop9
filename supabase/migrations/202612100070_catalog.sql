-- A variant is a complete product. Inventory, prices and returns keep their
-- existing product ID. The template stays separate and never donates stock.
alter table public.products
  add column variant_parent uuid,add column variant_color text,add column variant_size text,
  add column similar_group text check(length(similar_group) between 1 and 64),
  add column scale_plu text check(scale_plu is null or (scale_plu ~ '^[0-9]{5}$' and unit='KG' and kind='product')),
  add foreign key(company_id,branch_id,variant_parent) references public.products(company_id,branch_id,id),
  add check((variant_parent is null and variant_color is null and variant_size is null) or
     (variant_parent is not null and variant_parent<>id and variant_color is not null and variant_size is not null
      and length(variant_color) between 1 and 30 and length(variant_size) between 1 and 24));
grant select(variant_parent,variant_color,variant_size,similar_group,scale_plu) on public.products to authenticated;
create unique index products_scale on public.products(company_id,branch_id,scale_plu) where scale_plu is not null;
create unique index products_variants on public.products(variant_parent,lower(variant_color),lower(variant_size)) where variant_parent is not null;
create index products_similar on public.products(company_id,branch_id,similar_group) where similar_group is not null;
create table public.variant_batches(
  company_id uuid not null,branch_id uuid not null,template_id uuid not null,request_key uuid not null,
  payload jsonb not null,created_at timestamptz not null default now(),created_by uuid not null references auth.users(id),
  primary key(company_id,branch_id,request_key),
  foreign key(company_id,branch_id,template_id) references public.products(company_id,branch_id,id));
alter table public.variant_batches enable row level security;
create policy variants_read on public.variant_batches for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'products.write'));
grant select on public.variant_batches to authenticated;
revoke insert,update,delete on public.variant_batches from authenticated;

create function public.configure_catalog_item(p_company_id uuid,p_branch_id uuid,p_product_id uuid,p_data jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare
  t public.products%rowtype;v_old public.variant_batches%rowtype;
  i jsonb;v_color text;v_size text;v_qty numeric;v_price bigint;v_sku text;v_code text;
  v_group text;v_plu text;v_id uuid;v_key uuid;n int:=0;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.write')
    then raise exception 'catalog permission denied' using errcode='42501';end if;
  select * into t from public.products where company_id=p_company_id and branch_id=p_branch_id and id=p_product_id and active for update;
  if not found then raise exception 'catalog unavailable';end if;
  if p_data->>'action'='pricing' then
    v_qty:=(p_data->>'minimum')::numeric;v_price:=(p_data->>'cents')::bigint;
    v_group:=nullif(upper(btrim(p_data->>'group')),'');v_plu:=nullif(btrim(p_data->>'plu'),'');
    if (v_qty is not null and (v_price is null or v_qty<=0 or v_qty>999999 or v_qty<>round(v_qty,4)
      or (t.unit='UN' and trunc(v_qty)<>v_qty))) or (v_price is not null and (v_price<=0 or v_price>t.sale_price_cents))
      or (v_plu is not null and (v_plu!~'^[0-9]{5}$' or t.unit<>'KG' or t.kind<>'product'))
      or length(v_group)>64 then raise exception 'invalid catalog rules';end if;
    update public.products set wholesale_from=v_qty,wholesale_price_cents=v_price,similar_group=v_group,
      scale_plu=v_plu,updated_at=clock_timestamp() where id=t.id;
    return 1;
  end if;
  if p_data->>'action' is distinct from 'variants' or t.variant_parent is not null or t.kind<>'product'
    or jsonb_typeof(p_data->'cells') is distinct from 'array' or jsonb_array_length(p_data->'cells') not between 1 and 80
    or not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'invalid variant batch';end if;
  v_key:=(p_data->>'key')::uuid;
  if v_key is null then raise exception 'variant key required';end if;
  select * into v_old from public.variant_batches where company_id=t.company_id and branch_id=t.branch_id and request_key=v_key;
  if found then
    if v_old.template_id<>t.id or v_old.payload<>p_data then raise exception 'variant request mismatch';end if;
    return jsonb_array_length(p_data->'cells');
  end if;
  insert into public.variant_batches(company_id,branch_id,template_id,request_key,payload,created_by)
    values(t.company_id,t.branch_id,t.id,v_key,p_data,auth.uid());
  for i in select value from jsonb_array_elements(p_data->'cells') loop
    v_color:=btrim(i->>'color');v_size:=btrim(i->>'size');v_sku:=btrim(i->>'sku');v_code:=nullif(btrim(i->>'barcode'),'');
    v_qty:=(i->>'opening')::numeric;
    if coalesce(length(v_color),0) not between 1 and 30 or coalesce(length(v_size),0) not between 1 and 24
      or coalesce(v_sku,'')!~'^[a-zA-Z0-9_-][a-zA-Z0-9._/-]{0,79}$' or length(v_code)>80
      or v_qty is null or v_qty<0 or v_qty>999999 or v_qty<>round(v_qty,4) or (t.unit='UN' and v_qty<>trunc(v_qty))
      then raise exception 'invalid variant cell';end if;
    if exists(select from public.products x where x.company_id=t.company_id and x.branch_id=t.branch_id
      and (lower(x.sku)=lower(v_sku) or x.barcode=v_sku or lower(x.internal_code)=lower(v_sku)
        or v_code in (x.barcode,x.sku,x.internal_code))) then raise exception 'duplicate catalog code';end if;
    v_id:=public.create_product_with_opening(t.company_id,t.branch_id,
      jsonb_build_object('name',left(t.name,138)||' · '||v_color||' / '||v_size,
        'description',t.description,'sku',v_sku,'barcode',v_code,'reference',t.sku,'unit',t.unit,
        'sale_price_cents',t.sale_price_cents,'wholesale_price_cents',t.wholesale_price_cents,
        'acquisition_cost_cents',t.acquisition_cost_cents,'category_id',t.category_id,'brand_id',t.brand_id,
        'minimum_quantity',t.minimum_quantity,'maximum_quantity',t.maximum_quantity,'reorder_point',t.reorder_point,
        'segment_attributes',t.segment_attributes,'ncm',t.ncm,'cest',t.cest,'fiscal_origin',t.fiscal_origin),v_qty);
    update public.products set variant_parent=t.id,variant_color=v_color,variant_size=v_size,
      similar_group=t.similar_group,wholesale_from=t.wholesale_from where id=v_id;
    n:=n+1;
  end loop;
  return n;
end; $$;
revoke all on function public.configure_catalog_item(uuid,uuid,uuid,jsonb) from public;
grant execute on function public.configure_catalog_item(uuid,uuid,uuid,jsonb) to authenticated;

-- Return only fields already available in the scoped search. No cost or sales
-- volume is disclosed to the checkout role.
create function public.catalog_selection(p_company_id uuid,p_branch_id uuid,p_filter text,p_source uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t public.products%rowtype;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.read')
    then raise exception 'catalog permission denied' using errcode='42501';end if;
  if p_filter='similar' then
    select * into t from public.products where company_id=p_company_id and branch_id=p_branch_id and id=p_source and active;
    if not found then return '[]'::jsonb;end if;
  elsif p_filter is null or p_filter not in ('popular','bulk') then raise exception 'invalid catalog filter';end if;
  return (with ranking as (
    select l.product_id,count(distinct s.id) n from public.sales s join public.sale_lines l on l.sale_id=s.id
      where p_filter='popular' and s.company_id=p_company_id and s.branch_id=p_branch_id and s.status='completed'
      and s.completed_at>=now()-interval '30 days' group by l.product_id
  ),choices as (
    select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents,p.active,r.n
    from public.products p left join ranking r on r.product_id=p.id
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and (
      (p_filter='popular' and r.n>0) or
      (p_filter='similar' and p.id<>t.id and (p.similar_group=t.similar_group or
        p.variant_parent=coalesce(t.variant_parent,t.id) or p.id=t.variant_parent)) or
      (p_filter='bulk' and p.wholesale_from is not null and p.wholesale_price_cents between 1 and p.sale_price_cents)
    ) order by r.n desc nulls last,p.name,p.id limit 30
  ) select coalesce(jsonb_agg(to_jsonb(c)-'n' order by n desc nulls last,name,id),'[]'::jsonb) from choices c);
end;$$;
revoke all on function public.catalog_selection(uuid,uuid,text,uuid) from public;
grant execute on function public.catalog_selection(uuid,uuid,text,uuid) to authenticated;
