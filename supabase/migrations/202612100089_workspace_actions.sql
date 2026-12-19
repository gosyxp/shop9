-- Small forms in the shell reuse the same catalog and customer validators
-- as their full-page equivalents. Replaying a successful save is safe.
create function public.quick_registration(p_company_id uuid,p_branch_id uuid,p_action text,p_payload jsonb,p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare co constant uuid:=p_company_id; br constant uuid:=p_branch_id; d constant jsonb:=p_payload;
  v_result jsonb; v_id uuid; v_cost bigint; v_price bigint;
begin
  if not public.has_branch_permission(co,br,'products.write') then raise exception 'registration denied' using errcode='42501'; end if;
  v_result:=public.claim_operation(co,br,p_key,'new.'||p_action,d);
  if v_result is not null then return v_result; end if;
  if p_action='product' then
    v_cost:=(d->>'cost')::bigint; v_price:=(d->>'price')::bigint;
    if length(trim(coalesce(d->>'sku',''))) not between 1 and 80 or length(coalesce(d->>'barcode',''))>80
      or length(trim(coalesce(d->>'unit',''))) not between 1 and 12 or coalesce(v_price,-1) not between 0 and 99999999999
      or v_cost not between 0 and 99999999999 then raise exception 'invalid quick product'; end if;
    v_id:=public.create_product_with_opening(co,br,jsonb_build_object('name',d->>'name','sku',d->>'sku',
      'barcode',d->>'barcode','unit',upper(trim(d->>'unit')),'sale_price_cents',v_price,'acquisition_cost_cents',v_cost),0);
  elsif p_action='customer' then
    v_id:=public.create_customer(co,br,d->>'name',0,p_key);
  elsif p_action='supplier' then
    v_id:=public.create_supplier(co,br,d->>'name');
  else raise exception 'invalid quick registration'; end if;
  return public.finish_operation(p_key,jsonb_build_object('id',v_id,'count',1));
end; $$;
revoke all on function public.quick_registration(uuid,uuid,text,jsonb,uuid) from public;
grant execute on function public.quick_registration(uuid,uuid,text,jsonb,uuid) to authenticated;

-- Only safe receipt metadata is returned. No original payloads, document
-- bytes or before/after snapshots with contact information.
create function public.workspace_history(p_company_id uuid,p_branch_id uuid,p_group text,p_page int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare co constant uuid:=p_company_id; br constant uuid:=p_branch_id; v_data jsonb;
begin
  if not (public.has_branch_permission(co,br,'stock.write') and public.has_branch_permission(co,br,'finance.read'))
    then raise exception 'history denied' using errcode='42501'; end if;
  if coalesce(p_page,0) not between 1 and 100000 then raise exception 'invalid history page'; end if;
  with events as (
    select id::text,actor_id as actor,actor_id=auth.uid() as mine,created_at as at,action,
      result->>'id' as ref,result->>'product' as product,result->>'entry' as entry,
      (result->>'count')::numeric as count,(result->>'total')::numeric as total,
      result->>'reverses' as original,
      action='stock.prices' and not exists(select 1 from public.operation_journal u where
        u.action='stock.undoPrices' and u.result->>'reverses'=j.id::text) as can_check
    from public.operation_journal j where company_id=co and branch_id=br and result is not null
      and (p_group='' or split_part(action,'.',1)=p_group)
    union all
    select a.id::text,a.actor_id,a.actor_id=auth.uid(),a.created_at,'audit.'||a.entity||'.'||a.action,
      left(a.entity_id,80),null,null,null,null,null,false from public.audit_events a
      where p_group='audit' and a.company_id=co and a.branch_id=br
  ), selected as (
    select * from events order by at desc,id desc limit 30 offset (p_page-1)*30
  )
  select jsonb_build_object('count',(select count(*) from events),
    'items',coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc,x.id desc) from selected x),'[]')) into v_data;
  return v_data;
end; $$;
revoke all on function public.workspace_history(uuid,uuid,text,int) from public;
grant execute on function public.workspace_history(uuid,uuid,text,int) to authenticated;
