-- Prefer words near the start of a product name for short operational queries.
create or replace function public.search_products(p_company_id uuid,p_branch_id uuid,p_query text,p_limit integer default 30,p_offset integer default 0)
returns table(id uuid,name text,sku text,barcode text,unit text,sale_price_cents bigint,active boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_query text := public.search_fold(trim(coalesce(p_query,'')));
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.read') then raise exception 'product permission denied' using errcode='42501'; end if;
  if length(v_query)>120 or p_limit not between 1 and 50 or p_offset not between 0 and 100000 then raise exception 'invalid search page'; end if;
  return query select p.id,p.name,p.sku,p.barcode,p.unit,p.sale_price_cents,p.active
  from public.products p
  where p.company_id=p_company_id and p.branch_id=p_branch_id and p.active
    and (v_query='' or p.search_text like '%'||v_query||'%'
      or exists(select 1 from public.product_categories c where c.id=p.category_id and public.search_fold(c.name) like '%'||v_query||'%')
      or exists(select 1 from public.product_brands b where b.id=p.brand_id and public.search_fold(b.name) like '%'||v_query||'%')
      or exists(select 1 from unnest(p.keywords) k where public.search_fold(k) like '%'||v_query||'%'))
  order by case when p.barcode=v_query or p.sku=v_query or p.internal_code=v_query then 0
    when p.search_text=v_query or p.search_text like v_query||' %' then 1
    when p.search_text like v_query||'%' then 2
    when p.search_text like '% '||v_query||'%' then 3 else 4 end,
    case when v_query='' then 0 else nullif(position(v_query in p.search_text),0) end nulls last,
    p.name,p.id
  limit p_limit offset p_offset;
end; $$;
revoke all on function public.search_products(uuid,uuid,text,integer,integer) from public;
grant execute on function public.search_products(uuid,uuid,text,integer,integer) to authenticated;
