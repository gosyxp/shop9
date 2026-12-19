-- Aggregate once per SKU. Physical counts and inventory value include expired
-- goods until disposal. Availability and reorder checks exclude them.
create function public.branch_stock(p_co uuid,p_br uuid,p_ids uuid[] default null)
returns table(id uuid,name text,sku text,unit text,minimum_quantity numeric,maximum_quantity numeric,
  reorder_point numeric,on_hand numeric,available numeric,updated timestamptz,known_value numeric,missing_cost bigint)
language sql stable set search_path='' as $$
  with balances as (
    select b.product_id,sum(b.quantity) qty,max(b.updated_at) as updated,
      sum(b.quantity*b.average_cost_cents) filter(where b.average_cost_cents is not null) as known_value,
      count(*) filter(where b.quantity>0 and b.average_cost_cents is null) as missing_cost
    from public.stock_balances b where b.company_id=p_co and b.branch_id=p_br
      and (p_ids is null or b.product_id=any(p_ids)) group by b.product_id
  ), expired as (
    select l.product_id,sum(l.quantity) qty from public.stock_lots l
      where l.company_id=p_co and l.branch_id=p_br and l.quantity>0 and (p_ids is null or l.product_id=any(p_ids))
        and l.expires<(now() at time zone public.company_timezone(p_co))::date group by l.product_id
  )
  select p.id,p.name,p.sku,p.unit,p.minimum_quantity,p.maximum_quantity,p.reorder_point,
    coalesce(b.qty,0),coalesce(b.qty,0)-coalesce(l.qty,0),b.updated,b.known_value,coalesce(b.missing_cost,0)
    from public.products p left join balances b on b.product_id=p.id left join expired l on l.product_id=p.id
    where p.company_id=p_co and p.branch_id=p_br and p.kind='product' and p.active and (p_ids is null or p.id=any(p_ids));
$$;
revoke all on function public.branch_stock(uuid,uuid,uuid[]) from public,authenticated;

create function public.stock_listing(p_company_id uuid,p_branch_id uuid,p_filter jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_limit int:=coalesce((p_filter->>'limit')::int,100);
  v_offset int:=coalesce((p_filter->>'offset')::int,0);
  v_recent boolean:=coalesce((p_filter->>'recent')::boolean,false);
  v_ids uuid[];v_rows jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501'; end if;
  if v_limit not between 1 and 500 or v_offset not between 0 and 5000 then raise exception 'invalid report page';end if;
  if p_filter?'ids' then
    if jsonb_typeof(p_filter->'ids') is distinct from 'array' or jsonb_array_length(p_filter->'ids')>500
      then raise exception 'invalid stock selection'; end if;
    v_ids:=array(select value::uuid from jsonb_array_elements_text(p_filter->'ids'));
  end if;
  with items as (
    select b.id,b.name as product_name,b.sku,b.unit,b.on_hand,b.available,b.minimum_quantity,
      case when b.available<=0 then 'Sem estoque' when b.available<=b.minimum_quantity then 'Crítico' else 'Regular' end as status,
      row_number() over(order by array_position(v_ids,b.id),case when v_recent then b.updated end desc,b.name,b.id) n
    from public.branch_stock(p_company_id,p_branch_id,v_ids) b
      where not v_recent or b.updated is not null order by n limit v_limit offset v_offset
  )
  select coalesce(jsonb_agg(to_jsonb(i)-'n' order by i.n),'[]') into v_rows from items i;
  return v_rows;
end; $$;
revoke all on function public.stock_listing(uuid,uuid,jsonb) from public;
grant execute on function public.stock_listing(uuid,uuid,jsonb) to authenticated;

create or replace function public.stock_dashboard(p_company_id uuid,p_branch_id uuid)
returns table(active_products bigint,out_of_stock bigint,critical bigint,over_max bigint,
  known_value_cents numeric,unknown_cost_products bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501';end if;
  return query select count(*),count(*) filter(where available<=0),
    count(*) filter(where available>0 and available<=minimum_quantity),
    count(*) filter(where maximum_quantity is not null and on_hand>maximum_quantity),
    case when public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then coalesce(round(sum(known_value)),0) end,
    case when public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then count(*) filter(where missing_cost>0) end
    from public.branch_stock(p_company_id,p_branch_id);
end; $$;

create or replace function public.stock_replenishment(p_company_id uuid,p_branch_id uuid,p_limit integer default 50)
returns table(product_id uuid,product_name text,unit text,on_hand numeric,minimum_quantity numeric,maximum_quantity numeric,
  reorder_point numeric,suggested_quantity numeric)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501'; end if;
  if coalesce(p_limit,0) not between 1 and 100 then raise exception 'invalid limit'; end if;
  return query
    with pending as (
      select r.product_id,sum(r.quantity-r.received_quantity) qty from public.purchase_requests r
        where r.company_id=p_company_id and r.branch_id=p_branch_id and r.status in ('requested','approved','ordered','partial')
        group by r.product_id
    )
    select p.id,p.name,p.unit,p.available,p.minimum_quantity,p.maximum_quantity,p.reorder_point,
      p.maximum_quantity-p.available-coalesce(r.qty,0) from public.branch_stock(p_company_id,p_branch_id) p
    left join pending r on r.product_id=p.id
    where p.available+coalesce(r.qty,0)<=coalesce(p.reorder_point,p.minimum_quantity)
      and (p.maximum_quantity is null or p.maximum_quantity>p.available+coalesce(r.qty,0))
    order by p.available,p.name,p.id limit p_limit;
end; $$;

create or replace function public.stock_report_rows(p_company_id uuid,p_branch_id uuid,p_limit integer default 500,p_offset integer default 0)
returns table(product_name text,sku text,unit text,on_hand numeric,minimum_quantity numeric,status text)
language plpgsql stable security definer set search_path='' as $$
begin
  if p_limit is null or p_offset is null then raise exception 'invalid report page';end if;
  return query select x.product_name,x.sku,x.unit,x.on_hand,x.minimum_quantity,x.status
    from jsonb_to_recordset(public.stock_listing(p_company_id,p_branch_id,jsonb_build_object('limit',p_limit,'offset',p_offset)))
      as x(product_name text,sku text,unit text,on_hand numeric,minimum_quantity numeric,status text);
end; $$;

CREATE OR REPLACE FUNCTION public.create_purchase_request(p_company_id uuid, p_branch_id uuid, p_product_id uuid, p_quantity numeric, p_origin text, p_request_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_existing public.purchase_requests%rowtype;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'purchase permission denied' using errcode='42501'; end if;
  if p_request_key is null or p_quantity is null or p_quantity<=0 or p_quantity<>round(p_quantity,4)
    or p_origin not in ('manual','replenishment') then raise exception 'invalid request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.purchase_requests where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id
      and v_existing.product_id=p_product_id and v_existing.quantity=p_quantity and v_existing.origin=p_origin
      then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  perform 1 from public.products where id=p_product_id and company_id=p_company_id
    and branch_id=p_branch_id and active and kind='product' for update;
  if not found then raise exception 'product unavailable'; end if;
  if p_origin='replenishment' then
    perform 1 from public.branch_stock(p_company_id,p_branch_id,array[p_product_id]) p
      cross join lateral (select coalesce(sum(quantity-received_quantity),0) qty from public.purchase_requests r
        where r.product_id=p.id and r.status in ('requested','approved','ordered','partial')) r
      where p.available+r.qty<=coalesce(p.reorder_point,p.minimum_quantity)
        and p.maximum_quantity is not null and p.available+r.qty+p_quantity<=p.maximum_quantity;
    if not found then raise exception 'replenishment no longer required'; end if;
  end if;
  insert into public.purchase_requests(company_id,branch_id,product_id,quantity,origin,requested_by,request_key)
  values(p_company_id,p_branch_id,p_product_id,p_quantity,p_origin,auth.uid(),p_request_key)
  returning id into v_id;
  return v_id;
end; $function$;
