-- Restore the operational alert RPC on databases that applied the original
-- management migration before this function was introduced.
create or replace function public.operational_alerts(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock read denied' using errcode='42501';
  end if;
  select jsonb_build_object(
    'stagnant_products',(select count(*) from public.products p
      where p.company_id=p_company_id and p.branch_id=p_branch_id
        and p.active and p.kind='product' and p.created_at<=now()-interval '90 days'
        and not exists(select 1 from public.stock_movements m
          where m.product_id=p.id and m.occurred_at>=now()-interval '90 days')),
    'pending_transfers',(select count(*) from public.stock_transfers t
      where t.company_id=p_company_id and (t.from_branch_id=p_branch_id or t.to_branch_id=p_branch_id)
        and t.status not in ('completed','cancelled')),
    'pending_inventories',(select count(*) from public.inventory_counts i
      where i.company_id=p_company_id and i.branch_id=p_branch_id
        and i.status in ('open','review','approved'))
  ) into v_result;
  return v_result;
end; $$;
revoke all on function public.operational_alerts(uuid,uuid) from public;
grant execute on function public.operational_alerts(uuid,uuid) to authenticated;

create or replace function public.stock_stagnant_products(
  p_company_id uuid,p_branch_id uuid,p_limit integer default 50
)
returns table(product_id uuid,product_name text,last_movement_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock read denied' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid limit'; end if;
  return query select p.id,p.name,
    (select max(m.occurred_at) from public.stock_movements m where m.product_id=p.id)
    from public.products p
    where p.company_id=p_company_id and p.branch_id=p_branch_id
      and p.active and p.kind='product' and p.created_at<=now()-interval '90 days'
      and not exists(select 1 from public.stock_movements m
        where m.product_id=p.id and m.occurred_at>=now()-interval '90 days')
    order by p.name,p.id limit p_limit;
end; $$;
revoke all on function public.stock_stagnant_products(uuid,uuid,integer) from public;
grant execute on function public.stock_stagnant_products(uuid,uuid,integer) to authenticated;
