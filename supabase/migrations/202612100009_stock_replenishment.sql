-- Scoped replenishment advice. This function never writes stock or purchase orders.
create index if not exists stock_balances_product_scope
  on public.stock_balances(company_id,branch_id,product_id);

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
    select p.id,p.name,p.unit,coalesce(sum(b.quantity),0)::numeric,
      p.minimum_quantity,p.maximum_quantity,p.reorder_point,
      case when p.maximum_quantity is not null and p.maximum_quantity > coalesce(sum(b.quantity),0)
        then (p.maximum_quantity-coalesce(sum(b.quantity),0))::numeric else null end
    from public.products p
    left join public.stock_balances b on b.company_id=p.company_id and b.branch_id=p.branch_id and b.product_id=p.id
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and p.kind='product'
    group by p.id
    having coalesce(sum(b.quantity),0) <= coalesce(p.reorder_point,p.minimum_quantity)
      and (p.maximum_quantity is null or p.maximum_quantity > coalesce(sum(b.quantity),0))
    order by coalesce(sum(b.quantity),0) asc,p.name asc
    limit p_limit;
end; $$;
revoke all on function public.stock_replenishment(uuid,uuid,integer) from public;
grant execute on function public.stock_replenishment(uuid,uuid,integer) to authenticated;
