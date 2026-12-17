-- Transfers require a positive, branch-scoped match. A missing SKU is never a match.
-- Recheck at each step, including requests made before this migration. If the check
-- fails at shipping or receipt the stock movement rolls back with the transition.
create function public.check_transfer_products()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status in ('cancelled','completed') then return new; end if;
  perform 1 from public.products src
    join public.products dst on dst.company_id=src.company_id and dst.sku=src.sku
      and dst.unit=src.unit and dst.kind='product' and dst.active
      and (src.barcode is null or dst.barcode is null or src.barcode=dst.barcode)
    where src.company_id=new.company_id and src.id=new.from_product_id and src.branch_id=new.from_branch_id
      and dst.id=new.to_product_id and dst.branch_id=new.to_branch_id
      and src.kind='product' and src.active and nullif(btrim(src.sku),'') is not null
    for share of src,dst;
  if not found then raise exception 'transfer products incompatible'; end if;
  return new;
end; $$;
revoke all on function public.check_transfer_products() from public;
create trigger check_transfer_products before insert or update of status on public.stock_transfers
  for each row execute function public.check_transfer_products();

create or replace function public.record_stock_movement(
  p_company_id uuid,p_branch_id uuid,p_location_id uuid,p_product_id uuid,
  p_kind public.stock_movement_kind,p_quantity numeric,p_unit_cost_cents bigint,
  p_reason text,p_source_document text,p_correlation_id uuid,p_reversal_of uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_product public.products%rowtype; v_before numeric(18,4); v_after numeric(18,4); v_id uuid; v_original public.stock_movements%rowtype;
  v_average numeric(18,4); v_cost numeric(18,4); v_value numeric; v_total bigint;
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
    if not found or v_original.kind in ('transfer_out','transfer_in','purchase','sale','return','reversal') or p_quantity <> -v_original.quantity_delta then raise exception 'invalid reversal'; end if;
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
  -- A reversal cancels the original total (including fractional-cent rounding).
  -- Applying today's average instead changes the value of the remaining receipts.
  v_total := case when p_kind='reversal' then v_original.total_cost_cents
                  when v_cost is not null then round(abs(p_quantity)*v_cost)::bigint end;
  if p_kind='reversal' and v_total is not null and (v_average is not null or v_before=0) then
    -- Weighted cost was computed before rounding the entry to whole cents.
    -- Undo that same amount for fractional units. If an older movement's unit
    -- cost was itself rounded and cannot explain its total, keep the posted value.
    v_value := coalesce(v_before*v_average,0) +
      case when v_cost is not null and round(abs(p_quantity)*v_cost)=v_total
        then p_quantity*v_cost else sign(p_quantity)*v_total end;
    if round(v_value)<0 or (v_after=0 and round(v_value)<>0) then
      raise exception 'reversal leaves inconsistent stock value';
    end if;
    v_average := case when v_after=0 then null else round(greatest(0,v_value)/v_after,4) end;
  elsif p_quantity>0 and v_cost is not null then
    v_average := case when v_before=0 or v_average is null then v_cost else round((v_before*v_average+p_quantity*v_cost)/v_after,4) end;
  end if;
  update public.stock_balances set quantity=v_after,average_cost_cents=v_average,updated_at=now() where location_id=p_location_id and product_id=p_product_id;
  insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,reason,correlation_id,reversal_of)
  values(p_company_id,p_branch_id,p_location_id,p_product_id,p_kind,p_quantity,v_before,v_after,v_cost,
    v_total,
    v_product.unit,auth.uid(),p_source_document,p_reason,p_correlation_id,p_reversal_of)
  returning id into v_id;
  return v_id;
end; $$;

create or replace function public.approve_inventory(p_count_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count public.inventory_counts%rowtype; v_line public.inventory_count_lines%rowtype; v_current numeric(18,4); v_last uuid; v_delta numeric(18,4); v_adjusted integer:=0;
begin
  select * into v_count from public.inventory_counts where id=p_count_id for update;
  if not found or v_count.status not in ('open','review') or not public.has_branch_permission(v_count.company_id,v_count.branch_id,'stock.write') then raise exception 'inventory permission denied' using errcode='42501'; end if;
  if exists(select 1 from public.inventory_count_lines where count_id=p_count_id and first_quantity is null) then raise exception 'unfinished count'; end if;
  for v_line in select * from public.inventory_count_lines where count_id=p_count_id order by product_id,location_id loop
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
  -- New balances have a foreign key to the location. Lock the parent rows
  -- after the existing balances, so new products cannot slip past this final check.
  perform 1 from public.branches where company_id=v_count.company_id and id=v_count.branch_id for update;
  perform 1 from public.stock_locations where company_id=v_count.company_id and branch_id=v_count.branch_id
    order by id for update;
  if exists (
    select 1 from public.stock_balances b
    where b.company_id=v_count.company_id and b.branch_id=v_count.branch_id
      and not exists (select 1 from public.inventory_count_lines l
        where l.count_id=p_count_id and l.location_id=b.location_id and l.product_id=b.product_id)
  ) then raise exception 'stock changed during count'; end if;
  update public.inventory_counts set status='closed',approved_by=auth.uid(),approved_at=now(),closed_at=now() where id=p_count_id;
  return v_adjusted;
end; $$;

-- Use the same matching rules in the picker. Both products must be visible
-- through RLS, and the operator needs write permission in both branches.
create function public.stock_transfer_options(
  p_company_id uuid, p_from_branch uuid, p_to_branch uuid, p_search text, p_offset integer
) returns table(from_id uuid,to_id uuid,from_name text,to_name text,sku text,unit text)
language sql stable security invoker set search_path='' as $$
  select src.id,dst.id,src.name,dst.name,src.sku,src.unit
  from public.products src
  join public.products dst on dst.company_id=src.company_id and dst.sku=src.sku
    and dst.unit=src.unit and dst.kind='product' and dst.active
    and (src.barcode is null or dst.barcode is null or src.barcode=dst.barcode)
  where src.company_id=p_company_id and src.branch_id=p_from_branch and dst.branch_id=p_to_branch
    and p_from_branch<>p_to_branch and src.kind='product' and src.active and nullif(btrim(src.sku),'') is not null
    and public.has_branch_permission(p_company_id,p_from_branch,'stock.write')
    and public.has_branch_permission(p_company_id,p_to_branch,'stock.write')
    and (coalesce(trim(p_search),'')='' or
      strpos(public.search_fold(src.name||' '||src.sku||' '||dst.name),public.search_fold(trim(p_search)))>0)
  order by src.name,src.id limit 51 offset greatest(0,p_offset);
$$;
revoke all on function public.stock_transfer_options(uuid,uuid,uuid,text,integer) from public;
grant execute on function public.stock_transfer_options(uuid,uuid,uuid,text,integer) to authenticated;
