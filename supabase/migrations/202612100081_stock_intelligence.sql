-- Allocate the net sale total by the value of units retained by the customer.
-- Cumulative rounding conserves cents for mixed baskets and partial refunds.
create function public.item_results(p_co uuid,p_br uuid,p_start date,p_end date)
returns table(product uuid,sold numeric,revenue numeric,cost numeric,unknown bigint)
language sql stable set search_path='' as $$
  with scope as (
    select s.id,s.total_cents-coalesce((select sum(refund_cents) from public.sale_returns where sale_id=s.id),0) as net
    from public.sales s where s.company_id=p_co and s.branch_id=p_br and s.status='completed'
      and s.completed_at>=p_start::timestamp at time zone public.company_timezone(p_co)
      and s.completed_at<(p_end+1)::timestamp at time zone public.company_timezone(p_co) and s.completed_at<=now()
  ), lines as (
    select s.id,l.product_id,l.cost_cents,s.net,l.quantity-coalesce(r.qty,0) as qty,
      l.total_cents*(l.quantity-coalesce(r.qty,0))/l.quantity as weight
    from scope s join public.sale_lines l on l.sale_id=s.id
      left join lateral (select sum(quantity) qty from public.sale_return_lines where sale_line_id=l.id) r on true
    where l.quantity>coalesce(r.qty,0)
  ), weighted as (
    select *,case when sum(weight) over(partition by id)>0 then weight else qty end w from lines
  ), ranked as (
    select *,sum(w) over(partition by id order by product_id) as running,sum(w) over(partition by id) as total
    from weighted
  )
  select product_id,sum(qty),sum(round(net*running/total)-round(net*(running-w)/total)),
    case when count(*)=count(cost_cents) then round(sum(qty*cost_cents)) end,
    count(*) filter(where cost_cents is null)
    from ranked group by product_id;
$$;
revoke all on function public.item_results(uuid,uuid,date,date) from public,authenticated;

-- One calculation for the dashboard, the detailed planner and the locked
-- order check. Expired stock stays on the physical count but is unsellable.
create function public.product_demand(p_co uuid,p_br uuid,p_history int,p_lead int,
  p_safety int,p_cycle int,p_id uuid default null)
returns table(id uuid,on_hand numeric,available numeric,pending numeric,ordered numeric,sold numeric,daily numeric,
  days_left numeric,trigger_level numeric,target numeric,capped boolean,suggested numeric,
  revenue numeric,cost numeric,expires date,expiring numeric,expired numeric,book_value numeric)
language sql stable set search_path='' as $$
  with today as (select (now() at time zone public.company_timezone(p_co))::date as day),
  stock as (
    select product_id,sum(quantity) qty,case when count(*) filter(where average_cost_cents is null and quantity>0)=0
      then coalesce(round(sum(quantity*average_cost_cents)),0) end valuation
    from public.stock_balances where company_id=p_co and branch_id=p_br and (p_id is null or product_id=p_id) group by product_id
  ), lots as (
    select product_id,min(expires) filter(where expires>=day) expires,sum(quantity) filter(where expires<day) expired,
      sum(quantity) filter(where expires between day and day+30) expiring
    from public.stock_lots cross join today where company_id=p_co and branch_id=p_br and quantity>0
      and (p_id is null or product_id=p_id) group by product_id
  ), incoming as (
    select product_id,sum(quantity-received_quantity) qty,
      sum(quantity-received_quantity) filter(where status in ('ordered','partial')) en_route
    from public.purchase_requests where company_id=p_co and branch_id=p_br and (p_id is null or product_id=p_id)
      and status in ('requested','approved','ordered','partial') group by product_id
  ), movement as (
    select * from today cross join lateral public.item_results(p_co,p_br,day-p_history+1,day)
  ), catalog as (
    select p.id,p.minimum_quantity,p.reorder_point,p.maximum_quantity,
      case when p.unit in ('UN','PC','PÇ','CX','PAR','PCT','KIT','UND','DZ','FD') then 1 else 10000 end factor,
      coalesce(b.qty,0) as on_hand,coalesce(b.qty,0)-coalesce(l.expired,0) as available,
      coalesce(i.qty,0) as pending,coalesce(i.en_route,0) as ordered,coalesce(s.sold,0) as sold,
      coalesce(s.revenue,0) as revenue,s.cost,l.expires,coalesce(l.expiring,0) expiring,coalesce(l.expired,0) expired,
      case when b.qty is null then 0 else b.valuation end as book_value
    from public.products p left join stock b on b.product_id=p.id left join incoming i on i.product_id=p.id
      left join movement s on s.product=p.id left join lots l on l.product_id=p.id
    where p.company_id=p_co and p.branch_id=p_br and p.active and p.kind='product' and (p_id is null or p.id=p_id)
  ), plan as (
    select *,greatest(minimum_quantity,coalesce(reorder_point,0),
      ceil(sold*(p_lead+p_safety)*factor/p_history)/factor) as trigger_level,
      ceil(sold*(p_lead+p_safety+p_cycle)*factor/p_history)/factor demand_target from catalog
  ), targets as (
    select *,coalesce(maximum_quantity,greatest(demand_target,trigger_level)) as target from plan
  )
  select id,on_hand,available,pending,ordered,sold,round(sold/p_history,4),
    case when sold>0 then round(available*p_history/sold,1) end,trigger_level,target,
    maximum_quantity is not null and maximum_quantity<greatest(demand_target,trigger_level),
    case when available+pending<=trigger_level then floor(greatest(0,target-available-pending)*factor)/factor else 0 end,
    revenue,cost,expires,expiring,expired,book_value from targets;
$$;
revoke all on function public.product_demand(uuid,uuid,int,int,int,int,uuid) from public,authenticated;

create or replace function public.stock_coverage(p_company_id uuid,p_branch_id uuid,
    p_history integer,p_lead integer,p_safety integer,p_cycle integer,p_search text,p_page integer,
    p_product_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_data jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'coverage permission denied' using errcode='42501';end if;
  if coalesce(p_history,0) not between 1 and 365 or coalesce(p_lead,-1) not between 0 and 180
    or coalesce(p_safety,-1) not between 0 and 90 or coalesce(p_cycle,0) not between 1 and 180
    or coalesce(p_page,0) not between 1 and 50000 or p_search is null or length(p_search)>120
    then raise exception 'invalid coverage';end if;
  with items as (
    select d.*,p.name,p.sku,p.unit,round(d.suggested*p.acquisition_cost_cents) as estimated_cents
      from public.product_demand(p_company_id,p_branch_id,p_history,p_lead,p_safety,p_cycle,p_product_id) d
      join public.products p on p.id=d.id
      where trim(p_search)='' or strpos(p.search_text,public.search_fold(trim(p_search)))>0
  ), selection as (
    select * from items order by (suggested>0) desc,days_left nulls last,name,id limit 30 offset (p_page-1)*30
  )
  select jsonb_build_object('count',(select count(*) from items),
    'short',(select count(*) from items where suggested>0),
    'estimated',(select coalesce(sum(estimated_cents),0) from items),
    'unpriced',(select count(*) from items where suggested>0 and estimated_cents is null),
    'items',coalesce((select jsonb_agg(to_jsonb(x) order by (x.suggested>0) desc,x.days_left nulls last,x.name,x.id)
      from selection x),'[]')) into v_data;
  return v_data;
end; $$;
