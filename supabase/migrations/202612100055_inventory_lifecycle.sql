alter table public.inventory_counts
  add column cancelled_by uuid references auth.users(id),
  add column cancellation_reason text check(length(trim(cancellation_reason)) between 3 and 500),
  add column reopened_from uuid,
  add foreign key(company_id,branch_id,reopened_from)
    references public.inventory_counts(company_id,branch_id,id);
create index inventory_lines_by_count on public.inventory_count_lines(count_id,id);

create or replace function public.open_inventory(p_company_id uuid,p_branch_id uuid,p_title text,p_blind boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then raise exception 'stock permission denied' using errcode='42501'; end if;
  -- Serialize concurrent opens without rewriting any pre-existing inventory.
  perform 1 from public.branches where company_id=p_company_id and id=p_branch_id for update;
  if not found then raise exception 'branch unavailable'; end if;
  if exists(select 1 from public.inventory_counts where company_id=p_company_id
      and branch_id=p_branch_id and status in ('open','review'))
    then raise exception 'active inventory exists'; end if;
  insert into public.inventory_counts(company_id,branch_id,title,blind,opened_by)
  values(p_company_id,p_branch_id,p_title,p_blind,auth.uid()) returning id into v_id;
  insert into public.inventory_count_lines(company_id,branch_id,count_id,product_id,location_id,expected_quantity,expected_last_movement_id)
  select b.company_id,b.branch_id,v_id,b.product_id,b.location_id,b.quantity,
    (select m.id from public.stock_movements m where m.product_id=b.product_id and m.location_id=b.location_id order by m.occurred_at desc,m.id desc limit 1)
  from public.stock_balances b where b.company_id=p_company_id and b.branch_id=p_branch_id;
  return v_id;
end; $$;
create or replace function public.count_inventory_line(p_count_id uuid,p_line_id uuid,p_quantity numeric,p_second boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_count public.inventory_counts%rowtype;
begin
  select * into v_count from public.inventory_counts where id=p_count_id for update;
  if not found or v_count.status not in ('open','review') or not public.has_branch_permission(v_count.company_id,v_count.branch_id,'stock.write') then raise exception 'inventory permission denied' using errcode='42501'; end if;
  if p_quantity is null or p_quantity<0 or p_quantity<>round(p_quantity,4) then raise exception 'invalid count quantity'; end if;
  if p_second then
    update public.inventory_count_lines set second_quantity=p_quantity where id=p_line_id and count_id=p_count_id;
  else
    update public.inventory_count_lines set first_quantity=p_quantity where id=p_line_id and count_id=p_count_id;
  end if;
  if not found then raise exception 'inventory line unavailable'; end if;
  update public.inventory_counts set status='review' where id=p_count_id;
end; $$;

-- A cancellation never changes stock. Starting over captures a fresh baseline
-- under a different identifier, in the same transaction as cancellation.
create function public.cancel_inventory(
  p_company_id uuid,p_branch_id uuid,p_count_id uuid,p_reason text,p_reopen boolean default false
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_count public.inventory_counts%rowtype;
  v_next uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write')
    then raise exception 'inventory permission denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'invalid cancellation reason'; end if;
  select * into v_count from public.inventory_counts
    where company_id=p_company_id and branch_id=p_branch_id and id=p_count_id for update;
  if not found or v_count.status not in ('open','review') then raise exception 'inventory no longer open'; end if;
  update public.inventory_counts set status='cancelled',closed_at=clock_timestamp(),
    cancelled_by=auth.uid(),cancellation_reason=trim(p_reason) where id=p_count_id;
  if p_reopen then
    v_next:=public.open_inventory(p_company_id,p_branch_id,v_count.title,v_count.blind);
    update public.inventory_counts set reopened_from=p_count_id where id=v_next;
    return v_next;
  end if;
  return p_count_id;
end; $$;
revoke all on function public.cancel_inventory(uuid,uuid,uuid,text,boolean) from public;
grant execute on function public.cancel_inventory(uuid,uuid,uuid,text,boolean) to authenticated;

create function public.inventory_progress(p_count_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('total',count(*),'counted',count(first_quantity))
  from public.inventory_count_lines where count_id=p_count_id;
$$;
revoke all on function public.inventory_progress(uuid) from public;
grant execute on function public.inventory_progress(uuid) to authenticated;
