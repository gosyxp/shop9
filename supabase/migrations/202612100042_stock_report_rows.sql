-- Full branch stock position for a bounded, authenticated PDF export.
create or replace function public.stock_report_rows(p_company_id uuid,p_branch_id uuid,p_limit integer default 500,p_offset integer default 0)
returns table(product_name text,sku text,unit text,on_hand numeric,minimum_quantity numeric,status text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.read') then
    raise exception 'stock permission denied' using errcode='42501';
  end if;
  if p_limit is null or p_limit<1 or p_limit>500 or p_offset is null or p_offset<0 or p_offset>5000 then
    raise exception 'invalid report page';
  end if;
  return query
    select p.name,p.sku,p.unit,coalesce(sum(b.quantity),0)::numeric,p.minimum_quantity,
      case when coalesce(sum(b.quantity),0)<=0 then 'Sem estoque'
        when coalesce(sum(b.quantity),0)<=p.minimum_quantity then 'Crítico'
        else 'Regular' end
    from public.products p
    left join public.stock_balances b on b.company_id=p.company_id and b.branch_id=p.branch_id and b.product_id=p.id
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active and p.kind='product'
    group by p.id
    order by p.name,p.id
    limit p_limit offset p_offset;
end; $$;
revoke all on function public.stock_report_rows(uuid,uuid,integer,integer) from public;
grant execute on function public.stock_report_rows(uuid,uuid,integer,integer) to authenticated;
