
-- Demand is the net quantity still sold from completed sales in the local
-- calendar window. Counting every open purchase prevents a second request
-- while the first one is quoted, approved, ordered or partially received.
create function public.stock_coverage(p_company_id uuid,p_branch_id uuid,
    p_history integer,p_lead integer,p_safety integer,p_cycle integer,p_search text,p_page integer,
    p_product_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_start timestamptz;v_data jsonb;v_zone text;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'coverage permission denied' using errcode='42501';end if;
  if coalesce(p_history,0) not between 1 and 365 or coalesce(p_lead,-1) not between 0 and 180
    or coalesce(p_safety,-1) not between 0 and 90 or coalesce(p_cycle,0) not between 1 and 180
    or coalesce(p_page,0) not between 1 and 50000 or p_search is null or length(p_search)>120
    then raise exception 'invalid coverage';end if;
  v_zone:=public.company_timezone(p_company_id);
  v_start:=(((now() at time zone v_zone)::date-p_history+1)::timestamp at time zone v_zone);
  with catalog as (
    select id,name,sku,unit,minimum_quantity,maximum_quantity,reorder_point,acquisition_cost_cents,
      case when unit in ('UN','PC','PÇ','CX','PAR','PCT','KIT','UND','DZ','FD') then 1 else 10000 end precision_factor
    from public.products
    where company_id=p_company_id and branch_id=p_branch_id and active and kind='product'
    and (p_product_id is null or id=p_product_id)
    and (trim(p_search)='' or strpos(search_text,public.search_fold(trim(p_search)))>0)
  ), stock as (
    select product_id,sum(quantity) qty from public.stock_balances
    where company_id=p_company_id and branch_id=p_branch_id group by product_id
  ), incoming as (
    select product_id,sum(quantity-received_quantity) qty,
      sum(quantity-received_quantity) filter(where status in ('ordered','partial')) en_route
    from public.purchase_requests where company_id=p_company_id and branch_id=p_branch_id
      and status in ('requested','approved','ordered','partial') group by product_id
  ), sold as (
    select l.product_id,sum(greatest(0,l.quantity-coalesce(r.amount,0))) qty
    from public.sales s join public.sale_lines l on l.sale_id=s.id
    left join lateral (select sum(quantity) amount from public.sale_return_lines where sale_line_id=l.id) r on true
    where s.company_id=p_company_id and s.branch_id=p_branch_id and s.status='completed'
      and s.completed_at>=v_start and s.completed_at<=now()
    group by l.product_id
  ), summary as (
    select c.*,coalesce(b.qty,0) as on_hand,coalesce(i.qty,0) as pending,coalesce(i.en_route,0) as ordered,
      coalesce(s.qty,0) as sold,
      greatest(minimum_quantity,coalesce(reorder_point,0),
        ceil(coalesce(s.qty,0)*(p_lead+p_safety)*precision_factor/p_history)/precision_factor) as trigger_level,
      ceil(coalesce(s.qty,0)*(p_lead+p_safety+p_cycle)*precision_factor/p_history)/precision_factor demand_target
    from catalog c left join stock b on b.product_id=c.id left join incoming i on i.product_id=c.id
      left join sold s on s.product_id=c.id
  ), plan as (
    select id,name,sku,unit,on_hand,pending,ordered,sold,
      round(sold/p_history,4) daily,
      case when sold>0 then round(on_hand*p_history/sold,1) end days_left,
      trigger_level,acquisition_cost_cents,
      case when maximum_quantity is null then greatest(demand_target,trigger_level)
        else maximum_quantity end target,
      maximum_quantity is not null and maximum_quantity<greatest(demand_target,trigger_level) as capped,
      precision_factor
    from summary
  ), quantities as (
    select *,case when on_hand+pending<=trigger_level
      then floor(greatest(0,target-on_hand-pending)*precision_factor)/precision_factor else 0 end suggested
    from plan
  ), selection as (
    select id,name,sku,unit,on_hand,pending,ordered,sold,daily,days_left,trigger_level,target,capped,suggested,
      round(suggested*acquisition_cost_cents) as estimated_cents
    from quantities order by (suggested>0) desc,days_left nulls last,name,id
    limit 30 offset (p_page-1)*30
  )
  select jsonb_build_object('count',(select count(*) from quantities),
    'short',(select count(*) from quantities where suggested>0),
    'estimated',(select coalesce(sum(round(suggested*acquisition_cost_cents)),0) from quantities),
    'unpriced',(select count(*) from quantities where suggested>0 and acquisition_cost_cents is null),
    'items',coalesce((select jsonb_agg(to_jsonb(x) order by (x.suggested>0) desc,x.days_left nulls last,x.name,x.id) from selection x),'[]')) into v_data;
  return v_data;
end;$$;
revoke all on function public.stock_coverage(uuid,uuid,int,int,int,int,text,int,uuid) from public;
grant execute on function public.stock_coverage(uuid,uuid,int,int,int,int,text,int,uuid) to authenticated;

create function public.request_stock_coverage(p_company_id uuid,p_branch_id uuid,p_product_id uuid,
    p_history int,p_lead int,p_safety int,p_cycle int,p_quantity numeric,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_plan jsonb;v_existing public.purchase_requests%rowtype;v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'coverage permission denied' using errcode='42501';end if;
  if p_request_key is null or p_product_id is null or p_quantity is null or p_quantity<=0
    or p_quantity>999999999 or p_quantity<>round(p_quantity,4) then raise exception 'invalid coverage quantity';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.purchase_requests where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id and v_existing.requested_by=auth.uid()
      and v_existing.origin='replenishment' and v_existing.product_id=p_product_id and v_existing.quantity=p_quantity
      then return v_existing.id;end if;
    raise exception 'coverage key reused';
  end if;
  perform 1 from public.products where company_id=p_company_id and branch_id=p_branch_id and id=p_product_id
    and active and kind='product' for update;
  if not found then raise exception 'coverage unavailable';end if;
  v_plan:=public.stock_coverage(p_company_id,p_branch_id,p_history,p_lead,p_safety,p_cycle,'',1,p_product_id);
  if (v_plan#>>'{items,0,suggested}')::numeric is distinct from p_quantity then
    raise exception 'coverage changed';end if;
  insert into public.purchase_requests(company_id,branch_id,product_id,quantity,origin,requested_by,request_key)
    values(p_company_id,p_branch_id,p_product_id,p_quantity,'replenishment',auth.uid(),p_request_key)
    returning id into v_id;
  return v_id;
end;$$;
revoke all on function public.request_stock_coverage(uuid,uuid,uuid,int,int,int,int,numeric,uuid) from public;
grant execute on function public.request_stock_coverage(uuid,uuid,uuid,int,int,int,int,numeric,uuid) to authenticated;

-- Keep the original stock screen in sync with outstanding purchases.
create or replace function public.stock_replenishment(
  p_company_id uuid, p_branch_id uuid, p_limit integer default 50
)
returns table(
  product_id uuid, product_name text, unit text, on_hand numeric,
  minimum_quantity numeric, maximum_quantity numeric, reorder_point numeric,
  suggested_quantity numeric
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'invalid limit';
  end if;
  return query
    with balance as (
      select b.product_id,sum(b.quantity) qty from public.stock_balances b where b.company_id=p_company_id
        and b.branch_id=p_branch_id group by b.product_id
    ), pending as (
      select r.product_id,sum(r.quantity-r.received_quantity) qty from public.purchase_requests r
        where r.company_id=p_company_id and r.branch_id=p_branch_id and r.status in ('requested','approved','ordered','partial')
        group by r.product_id
    )
    select p.id,p.name,p.unit,coalesce(b.qty,0),p.minimum_quantity,p.maximum_quantity,p.reorder_point,
      p.maximum_quantity-coalesce(b.qty,0)-coalesce(r.qty,0) from public.products p
    left join balance b on b.product_id=p.id left join pending r on r.product_id=p.id
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and p.kind='product'
      and coalesce(b.qty,0)+coalesce(r.qty,0)<=coalesce(p.reorder_point,p.minimum_quantity)
      and (p.maximum_quantity is null or p.maximum_quantity>coalesce(b.qty,0)+coalesce(r.qty,0))
    order by coalesce(b.qty,0),p.name,p.id limit p_limit;
end; $$;

create or replace function public.create_purchase_request(p_company_id uuid,p_branch_id uuid,
  p_product_id uuid,p_quantity numeric,p_origin text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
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
    perform 1 from public.products p
      cross join lateral (select coalesce(sum(quantity),0) qty from public.stock_balances b where b.product_id=p.id) b
      cross join lateral (select coalesce(sum(quantity-received_quantity),0) qty from public.purchase_requests r
        where r.product_id=p.id and r.status in ('requested','approved','ordered','partial')) r
      where p.id=p_product_id and b.qty+r.qty<=coalesce(p.reorder_point,p.minimum_quantity)
        and p.maximum_quantity is not null and b.qty+r.qty+p_quantity<=p.maximum_quantity;
    if not found then raise exception 'replenishment no longer required'; end if;
  end if;
  insert into public.purchase_requests(company_id,branch_id,product_id,quantity,origin,requested_by,request_key)
  values(p_company_id,p_branch_id,p_product_id,p_quantity,p_origin,auth.uid(),p_request_key)
  returning id into v_id;
  return v_id;
end; $$;
