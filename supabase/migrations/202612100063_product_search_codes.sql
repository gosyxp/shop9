-- Rank the actual code before a name prefix. The folded query alone cannot
-- match uppercase SKUs. Treat SQL pattern characters as literal scanner input.
create or replace function public.search_products(
  p_company_id uuid,p_branch_id uuid,p_query text,p_limit integer default 30,p_offset integer default 0
) returns table(id uuid,name text,sku text,barcode text,unit text,sale_price_cents bigint,active boolean)
language plpgsql stable security definer set search_path='' as $$
declare
  v_code text := trim(coalesce(p_query,''));
  v_query text := public.search_fold(v_code);
  v_pattern text := replace(replace(replace(v_query,'!','!!'),'%','!%'),'_','!_');
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.read') then
    raise exception 'product permission denied' using errcode='42501';
  end if;
  if length(v_query)>120 or p_limit is null or p_limit not between 1 and 50
    or p_offset is null or p_offset not between 0 and 100000 then raise exception 'invalid search page'; end if;
  if v_query='' then
    return query select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents,p.active
      from public.products p where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active
      order by p.name,p.id limit p_limit offset p_offset;
    return;
  end if;
  return query
    select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents,p.active
    from public.products p
    where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active
      and (p.search_text like '%'||v_pattern||'%' escape '!'
        or (p.category_id is not null and exists(select 1 from public.product_categories c
          where c.id=p.category_id and public.search_fold(c.name) like '%'||v_pattern||'%' escape '!'))
        or (p.brand_id is not null and exists(select 1 from public.product_brands b
          where b.id=p.brand_id and public.search_fold(b.name) like '%'||v_pattern||'%' escape '!'))
        or (cardinality(p.keywords)>0 and exists(select 1 from unnest(p.keywords) k
          where public.search_fold(k) like '%'||v_pattern||'%' escape '!')))
    order by case
      when p.barcode=v_code or p.sku=v_code or p.internal_code=v_code then 0
      when lower(p.sku)=lower(v_code) or lower(p.internal_code)=lower(v_code) then 1
      when p.search_text=v_query or p.search_text like v_pattern||' %' escape '!' then 2
      when p.search_text like v_pattern||'%' escape '!' then 3
      when p.search_text like '% '||v_pattern||'%' escape '!' then 4 else 5 end,
      nullif(position(v_query in p.search_text),0) nulls last,p.name,p.id
    limit p_limit offset p_offset;
end; $$;
