create function public.stock_console(p_company_id uuid,p_branch_id uuid,p_filter jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id; f constant jsonb:=p_filter;
  v_day date; v_page int:=coalesce((f->>'page')::int,1); v_size int:=coalesce((f->>'size')::int,32);
  v_query text:=public.search_fold(trim(coalesce(f->>'q',''))); v_view text:=coalesce(f->>'view','all');
  v_category uuid:=nullif(f->>'category','')::uuid; v_supplier uuid:=nullif(f->>'supplier','')::uuid;
  v_product uuid:=nullif(f->>'product','')::uuid; v_data jsonb; v_loc uuid;
begin
  if not public.has_branch_permission(co,br,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  if length(v_query)>120 or v_page not between 1 and 100000 or v_size not between 1 and 500 then raise exception 'invalid filter'; end if;
  v_day:=(now() at time zone public.company_timezone(co))::date;
  select id into v_loc from public.stock_locations where company_id=co and branch_id=br order by created_at,id limit 1;
  with offers as (
    select product,jsonb_agg(to_jsonb(o)-'product' order by price,quoted desc,name) as options,
      bool_or(price>previous) as increased, bool_or(supplier=v_supplier) as relevant
      from public.current_offers(co,br) o group by product
  ), turnover as (
    select d.*,sum(d.revenue) over() as total,
      sum(d.revenue) over(order by d.revenue desc,d.id)-d.revenue as prior
    from public.product_demand(co,br,30,7,3,15) d
  ), last_activity as (
    select product_id,max(occurred_at) as last_move,
      max(occurred_at) filter(where kind='sale') as last_sale
    from public.stock_movements where company_id=co and branch_id=br group by product_id
  ), catalog as (
    select t.*,p.name,p.sku,p.barcode,p.internal_code,p.unit,p.sale_price_cents as price,p.acquisition_cost_cents as purchase,
      p.category_id,c.name as category,p.search_text,p.minimum_quantity as minimum,p.maximum_quantity as maximum,
      s.aisle,s.shelf,s.slot,coalesce(o.options,'[]') as offers,coalesce(o.increased,false) as increased,o.relevant,
      case when revenue=0 then 'C' when prior<total*0.8 then 'A' when prior<total*0.95 then 'B' else 'C' end abc,
      coalesce(m.last_sale,p.created_at)<now()-interval '90 days' and on_hand>0 as idle,
      p.sale_price_cents<coalesce(p.acquisition_cost_cents,0) as below,
      exists(select 1 from public.kit_parts k where k.kit_id=p.id) as kit,
      coalesce(b.quantity,0) as local_qty,m.last_move
    from turnover t join public.products p on p.id=t.id left join public.product_categories c on c.id=p.category_id
      left join public.shelf_addresses s on s.product_id=p.id left join offers o on o.product=p.id
      left join last_activity m on m.product_id=p.id
      left join public.stock_balances b on b.product_id=p.id and b.location_id=v_loc
  ), filtered as (
    select * from catalog where (v_product is null or id=v_product)
      and (v_category is null or category_id=v_category) and (v_supplier is null or relevant)
      and (v_query='' or strpos(search_text,v_query)>0
        or strpos(public.search_fold(concat_ws(' ',category,aisle,shelf,slot)),v_query)>0
        or exists(select 1 from public.stock_lots l where l.product_id=catalog.id and l.quantity>0
          and strpos(public.search_fold(l.code),v_query)>0))
      and case v_view when 'buy' then suggested>0 when 'short' then available<=0 or days_left<=7
        when 'lots' then expiring>0 when 'expired' then expired>0 when 'idle' then idle when 'below' then below
        when 'kit' then kit when 'higher' then increased when 'A' then abc='A' when 'B' then abc='B' when 'C' then abc='C'
        else true end
  ), selection as (
    select *,row_number() over(order by
      case when v_query<>'' and v_query in (public.search_fold(sku),public.search_fold(barcode),public.search_fold(internal_code)) then 0 else 1 end,
      case when v_view in ('lots','expired') then expires end,
      case when f->>'sort'='abc' then revenue end desc,
      case when f->>'sort'='days' then days_left end,
      name,id) as n from filtered order by n limit v_size offset (v_page-1)*v_size
  )
  select jsonb_build_object('today',v_day,'count',(select count(*) from filtered),
    'metrics',(select jsonb_build_object('products',count(*),'value',coalesce(sum(book_value),0),
      'unpriced',count(*) filter(where book_value is null),
      'short',count(*) filter(where available<=0 or days_left<=7),
      'expired',count(*) filter(where expired>0),'lots',count(*) filter(where expiring>0),
      'below',count(*) filter(where below),'higher',count(*) filter(where increased),
      'idle',count(*) filter(where idle),'tied',coalesce(sum(book_value) filter(where idle),0),
      'buy',count(*) filter(where suggested>0),'needed',coalesce(sum(round(suggested*coalesce((offers#>>'{0,price}')::numeric,purchase))),0),
      'unknown',count(*) filter(where suggested>0 and purchase is null and offers='[]')) from catalog),
    'items',coalesce((select jsonb_agg((to_jsonb(x)-'search_text'-'n'-'prior'-'total'-'relevant') order by x.n) from selection x),'[]'),
    'suppliers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from public.suppliers
      where company_id=co and active),'[]'),
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name)
      from public.product_categories where company_id=co),'[]'),
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name)
      from public.branches where company_id=co and id<>br and public.has_branch_permission(co,id,'stock.write')),'[]'),
    'inventory',(select jsonb_build_object('id',id,'title',title,'blind',blind) from public.inventory_counts
      where company_id=co and branch_id=br and status in ('open','review') limit 1),
    'prices',coalesce((select jsonb_agg(to_jsonb(j) order by j.created desc) from (
      select a.id,a.created_at as created,a.result->'count' as count,a.actor_id=auth.uid() as mine,
        exists(select 1 from public.operation_journal b where b.action='stock.undoPrices'
          and b.result->>'reverses'=a.id::text) as undone
      from public.operation_journal a where a.company_id=co and a.branch_id=br and a.action='stock.prices'
      order by a.created_at desc limit 12) j),'[]')) into v_data;
  return v_data;
end; $$;
revoke all on function public.stock_console(uuid,uuid,jsonb) from public;
grant execute on function public.stock_console(uuid,uuid,jsonb) to authenticated;

-- Small lookup for repeated camera/USB reads. Blind inventories deliberately
-- omit both the expected quantity and the current physical balance.
create function public.stock_scan(p_company_id uuid,p_branch_id uuid,p_query text,p_count uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_loc uuid; v_result jsonb; v_code text:=trim(p_query); v_q text:=public.search_fold(v_code);
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'stock permission denied' using errcode='42501'; end if;
  if coalesce(length(v_q),0) not between 1 and 120 then raise exception 'invalid query'; end if;
  select id into v_loc from public.stock_locations where company_id=p_company_id and branch_id=p_branch_id
    order by created_at,id limit 1;
  if p_count is not null and not exists(select 1 from public.inventory_counts where id=p_count and company_id=p_company_id
    and branch_id=p_branch_id and status in ('open','review')) then raise exception 'count changed'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by exact desc,name,id),'[]') into v_result from (
    select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents as price,p.acquisition_cost_cents as cost,
      l.id as line,l.first_quantity as first,l.second_quantity as second,
      coalesce(v_code in (p.barcode,p.sku,p.internal_code),false) as exact
    from public.products p left join public.inventory_count_lines l on l.count_id=p_count
      and l.product_id=p.id and l.location_id=v_loc
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and p.kind='product'
      and (v_code in (p.barcode,p.sku,p.internal_code) or strpos(p.search_text,v_q)>0)
    order by exact desc,p.name,p.id limit 25
  ) x;
  return v_result;
end; $$;
revoke all on function public.stock_scan(uuid,uuid,text,uuid) from public;
grant execute on function public.stock_scan(uuid,uuid,text,uuid) to authenticated;

create function public.product_story(p_company_id uuid,p_branch_id uuid,p_product uuid,p_page int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_data jsonb; v_loc uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'stock permission denied' using errcode='42501'; end if;
  if coalesce(p_page,0) not between 1 and 100000 or not exists(select 1 from public.products where id=p_product
    and company_id=p_company_id and branch_id=p_branch_id) then raise exception 'product unavailable'; end if;
  select id into v_loc from public.stock_locations where company_id=p_company_id and branch_id=p_branch_id order by created_at,id limit 1;
  with history as (
    select m.id,m.kind,m.reason,m.source_document as reference,m.occurred_at as at,m.quantity_delta as qty,
      m.balance_before as before,m.balance_after as after,m.total_cost_cents as total,m.actor_id as actor,
      m.actor_id=auth.uid() as mine,loc.name as location,
      m.kind in ('damage','loss','expiry','adjustment_in','adjustment_out')
        and coalesce(m.reason,'') not like 'Inventário %' and not exists(
          select 1 from public.stock_movements r where r.reversal_of=m.id) as reversible,
      (select string_agg(l.code||' ('||trim_scale(e.quantity)||')',', ' order by l.expires,l.code)
        from public.stock_lot_events e join public.stock_lots l on l.id=e.lot_id where e.movement_id=m.id) as lots
    from public.stock_movements m join public.stock_locations loc on loc.id=m.location_id
    where m.product_id=p_product and m.branch_id=p_branch_id order by m.occurred_at desc,m.id desc limit 30 offset (p_page-1)*30
  )
  select jsonb_build_object('count',(select count(*) from public.stock_movements where product_id=p_product),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.at desc,h.id desc) from history h),'[]'),
    'lots',coalesce((select jsonb_agg(jsonb_build_object('id',id,'lot',code,'expires',expires,'qty',quantity) order by expires,id)
      from public.stock_lots where product_id=p_product and location_id=v_loc and quantity>0),'[]'),
    'parts',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,'qty',k.quantity,
      'cost',b.average_cost_cents,'stock',coalesce(b.quantity,0)-coalesce((select sum(quantity) from public.stock_lots
        where product_id=p.id and location_id=v_loc and expires<(now() at time zone public.company_timezone(p_company_id))::date),0))
        order by p.id) from public.kit_parts k join public.products p on p.id=k.component_id
      left join public.stock_balances b on b.product_id=p.id and b.location_id=v_loc where k.kit_id=p_product),'[]'),
    'destinations',coalesce((select jsonb_agg(d.branch_id) from public.products s join public.products d on d.sku=s.sku
      and d.company_id=s.company_id and d.unit=s.unit and d.active and d.kind='product'
      and (s.barcode is null or d.barcode is null or s.barcode=d.barcode) and d.branch_id<>s.branch_id
      where s.id=p_product and public.has_branch_permission(d.company_id,d.branch_id,'stock.write')),'[]'),
    'last_cost',(select unit_cost_cents from public.stock_movements where product_id=p_product and kind='purchase'
      order by occurred_at desc,id desc limit 1)) into v_data;
  return v_data;
end; $$;
revoke all on function public.product_story(uuid,uuid,uuid,int) from public;
grant execute on function public.product_story(uuid,uuid,uuid,int) to authenticated;
