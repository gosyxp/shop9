-- A manager binds a seller record to an active operator account in the same
-- branch. Once bound, new documents and sales must carry that seller.
alter table public.salespeople add column operator_user_id uuid references auth.users(id);
create unique index salespeople_one_operator_per_branch
  on public.salespeople(company_id,branch_id,operator_user_id) where operator_user_id is not null;

create function public.assign_salesperson_operator(p_company_id uuid,p_branch_id uuid,p_seller_id uuid,p_user_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'seller assignment denied' using errcode='42501';end if;
  if p_user_id is not null and not exists(
    select 1 from public.company_memberships m join public.branch_memberships bm
      on bm.company_id=m.company_id and bm.user_id=m.user_id
    where m.company_id=p_company_id and bm.branch_id=p_branch_id and m.user_id=p_user_id
      and m.role='operator' and m.status='active')
    then raise exception 'operator unavailable in branch';end if;
  update public.salespeople set operator_user_id=p_user_id,updated_at=clock_timestamp()
    where id=p_seller_id and company_id=p_company_id and branch_id=p_branch_id
      and (active or p_user_id is null) returning id into v_id;
  if v_id is null then raise exception 'seller unavailable';end if;
  return v_id;
end; $$;
revoke all on function public.assign_salesperson_operator(uuid,uuid,uuid,uuid) from public;
grant execute on function public.assign_salesperson_operator(uuid,uuid,uuid,uuid) to authenticated;

create function public.operator_account_options(p_company_id uuid,p_branch_id uuid)
returns table(user_id uuid,label text)
language plpgsql stable security definer set search_path='' as $$
declare v_user record;v_label text;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'operator list denied' using errcode='42501';end if;
  for v_user in select m.user_id from public.company_memberships m
    join public.branch_memberships bm on bm.company_id=m.company_id and bm.user_id=m.user_id
    where m.company_id=p_company_id and bm.branch_id=p_branch_id and m.role='operator' and m.status='active'
    order by m.user_id loop
    v_label:=null;
    if pg_catalog.to_regclass('local_control.users') is not null then
      execute 'select email from local_control.users where id=$1' into v_label using v_user.user_id;
    end if;
    if v_label is null then
      select to_jsonb(u)->>'email' into v_label from auth.users u where u.id=v_user.user_id;
    end if;
    user_id:=v_user.user_id;
    label:=coalesce(nullif(v_label,''),v_user.user_id::text);
    return next;
  end loop;
end; $$;
revoke all on function public.operator_account_options(uuid,uuid) from public;
grant execute on function public.operator_account_options(uuid,uuid) to authenticated;

create function public.current_salesperson(p_company_id uuid,p_branch_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select s.id from public.salespeople s where s.company_id=p_company_id and s.branch_id=p_branch_id
    and s.operator_user_id=auth.uid()
    and public.has_pos_permission(p_company_id,p_branch_id,'pos.read') limit 1;
$$;
revoke all on function public.current_salesperson(uuid,uuid) from public;
grant execute on function public.current_salesperson(uuid,uuid) to authenticated;

create function public.guard_operator_seller()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_user uuid;v_assigned uuid;v_seller uuid;
begin
  if tg_table_name='sales' then
    select operator_id,seller_id into v_user,v_seller from public.sales where id=new.id;
  else
    select created_by,seller_id into v_user,v_seller from public.commercial_documents where id=new.id;
  end if;
  if v_user is null then return null;end if;
  select s.id into v_assigned from public.salespeople s
    join public.company_memberships m on m.company_id=s.company_id and m.user_id=s.operator_user_id
    join public.branch_memberships bm on bm.company_id=s.company_id and bm.branch_id=s.branch_id
      and bm.user_id=s.operator_user_id
    where s.company_id=new.company_id and s.branch_id=new.branch_id and s.operator_user_id=v_user
      and m.role='operator' and m.status='active';
  if v_assigned is not null and v_seller is distinct from v_assigned
    then raise exception 'assigned seller required' using errcode='42501';end if;
  return null;
end; $$;
create constraint trigger sales_operator_seller after insert or update of seller_id on public.sales
  deferrable initially deferred for each row execute function public.guard_operator_seller();
create constraint trigger documents_operator_seller after insert or update of seller_id on public.commercial_documents
  deferrable initially deferred for each row execute function public.guard_operator_seller();
