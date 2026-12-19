-- A tagged lot represents part of the existing physical balance. Assigning a
-- lot never creates stock. Number, expiry and movement provenance travel together.
create table public.stock_lots (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  product_id uuid not null, location_id uuid not null,
  code text not null check (length(trim(code)) between 1 and 64),
  expires date not null check(isfinite(expires)),
  quantity numeric(18,4) not null default 0 check(quantity>=0),
  unique(location_id,product_id,code),
  foreign key(company_id,branch_id,location_id) references public.stock_locations(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id)
);
create index stock_lots_expiring on public.stock_lots(branch_id,expires,product_id) where quantity>0;
create table public.stock_lot_events (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.stock_lots(id),
  movement_id uuid references public.stock_movements(id),
  quantity numeric(18,4) not null check(quantity<>0),
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique(movement_id,lot_id)
);
create index lot_event_history on public.stock_lot_events(lot_id,created_at);
alter table public.stock_lots enable row level security;
alter table public.stock_lot_events enable row level security;
revoke all on public.stock_lots,public.stock_lot_events from public,authenticated;

create function public.tag_stock_lot(p_co uuid,p_br uuid,p_product uuid,p_location uuid,p_code text,
  p_expires date,p_qty numeric,p_movement uuid)
returns uuid language plpgsql set search_path='' as $$
declare v_qty numeric; v_id uuid;
begin
  if p_qty is null or p_qty<=0 or p_qty<>round(p_qty,4) or p_qty>999999999 or
    nullif(trim(p_code),'') is null or p_expires is null then raise exception 'invalid lot'; end if;
  select quantity into v_qty from public.stock_balances where company_id=p_co and branch_id=p_br
    and product_id=p_product and location_id=p_location for update;
  if not found or p_qty+(select coalesce(sum(quantity),0) from public.stock_lots
    where product_id=p_product and location_id=p_location)>v_qty then raise exception 'lot exceeds stock'; end if;
  insert into public.stock_lots(company_id,branch_id,product_id,location_id,code,expires,quantity)
    values(p_co,p_br,p_product,p_location,upper(trim(p_code)),p_expires,p_qty)
    on conflict(location_id,product_id,code) do update set quantity=public.stock_lots.quantity+excluded.quantity
      where public.stock_lots.expires=excluded.expires returning id into v_id;
  if v_id is null then raise exception 'lot date conflict'; end if;
  insert into public.stock_lot_events(lot_id,movement_id,quantity,actor_id) values(v_id,p_movement,p_qty,auth.uid());
  return v_id;
end; $$;
revoke all on function public.tag_stock_lot(uuid,uuid,uuid,uuid,text,date,numeric,uuid) from public,authenticated;

-- Every source workflow already holds the physical balance lock. Apply FEFO
-- under that lock so the till, transfers, assembly and stock adjustments agree.
create function public.apply_stock_lots() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_row record; v_wanted uuid; v_take numeric; v_left numeric:=abs(new.quantity_delta);
  v_original uuid; v_line uuid; v_remaining numeric; v_day date;
  v_dest uuid; v_target uuid; v_location uuid;
begin
  if new.kind='reversal' then
    if exists(select 1 from public.stock_movements where id=new.reversal_of and source_document like 'kit:%') then
      raise exception 'cannot reverse kit part'; end if;
    for v_row in select * from public.stock_lot_events where movement_id=new.reversal_of loop
      update public.stock_lots set quantity=quantity-v_row.quantity
        where id=v_row.lot_id and quantity>=v_row.quantity;
      if not found then raise exception 'lot changed'; end if;
      insert into public.stock_lot_events(lot_id,movement_id,quantity,actor_id)
        values(v_row.lot_id,new.id,-v_row.quantity,new.actor_id);
    end loop;
  elsif new.kind='transfer_in' then
    for v_row in select b.code,b.expires,-e.quantity as qty from public.stock_movements m
      join public.stock_lot_events e on e.movement_id=m.id join public.stock_lots b on b.id=e.lot_id
      where m.company_id=new.company_id and m.kind='transfer_out' and m.correlation_id=new.correlation_id loop
      perform public.tag_stock_lot(new.company_id,new.branch_id,new.product_id,new.location_id,
        v_row.code,v_row.expires,v_row.qty,new.id);
    end loop;
  elsif new.kind='return' and new.source_document like 'return:%' then
    -- A second partial return must skip the units already restored by the first.
    select m.id,r.sale_line_id into v_original,v_line from public.sale_return_lines r
      join public.stock_movements m on m.correlation_id=r.sale_line_id and m.kind='sale'
      where r.id=new.correlation_id and m.product_id=new.product_id and m.location_id=new.location_id;
    for v_row in select b.code,b.expires,b.id,-e.quantity as qty from public.stock_lot_events e
      join public.stock_lots b on b.id=e.lot_id where e.movement_id=v_original order by b.expires,b.id loop
      select v_row.qty-coalesce(sum(e.quantity),0) into v_remaining from public.sale_return_lines r
        join public.stock_movements m on m.correlation_id=r.id and m.kind='return'
        join public.stock_lot_events e on e.movement_id=m.id and e.lot_id=v_row.id
        where r.sale_line_id=v_line;
      v_take:=least(v_left,v_remaining);
      if v_take>0 then
        perform public.tag_stock_lot(new.company_id,new.branch_id,new.product_id,new.location_id,
          v_row.code,v_row.expires,v_take,new.id);
        v_left:=v_left-v_take;
      end if;
      exit when v_left=0;
    end loop;
  elsif new.quantity_delta<0 then
    if new.kind='transfer_out' then
      select t.to_branch_id,t.to_product_id,l.id into v_dest,v_target,v_location
        from public.stock_transfers t join public.stock_locations l
          on l.branch_id=t.to_branch_id and l.company_id=t.company_id
        where t.correlation_id=new.correlation_id and t.from_product_id=new.product_id
          and t.from_branch_id=new.branch_id and t.company_id=new.company_id and t.status='picked'
        order by l.created_at,l.id limit 1;
      if not found then raise exception 'destination location unavailable';end if;
    end if;
    if new.source_document like 'lot:%' then v_wanted:=substr(new.source_document,5)::uuid; end if;
    if new.kind in ('sale','transfer_out') or new.source_document like 'kit:%' then
      v_day:=(now() at time zone public.company_timezone(new.company_id))::date;
    end if;
    for v_row in select * from public.stock_lots b where b.product_id=new.product_id
      and b.location_id=new.location_id and b.quantity>0 and (v_wanted is null or b.id=v_wanted)
      and (v_day is null or b.expires>=v_day) order by b.expires,b.id for update loop
      v_take:=least(v_left,v_row.quantity);
      if new.kind='transfer_out' then
        -- Reserve only the batch identity. The receiving branch gains no units
        -- until it accepts delivery. Resolve conflicting dates before shipping.
        insert into public.stock_lots(company_id,branch_id,product_id,location_id,code,expires,quantity)
          values(new.company_id,v_dest,v_target,v_location,v_row.code,v_row.expires,0)
          on conflict(location_id,product_id,code) do update set expires=excluded.expires
            where public.stock_lots.expires=excluded.expires;
        if not found then raise exception 'destination lot date conflict';end if;
      end if;
      update public.stock_lots set quantity=quantity-v_take where id=v_row.id;
      insert into public.stock_lot_events(lot_id,movement_id,quantity,actor_id)
        values(v_row.id,new.id,-v_take,new.actor_id);
      v_left:=v_left-v_take;
      exit when v_left=0;
    end loop;
    if v_wanted is not null and v_left>0 then raise exception 'insufficient lot'; end if;
  end if;
  if new.balance_after<(select coalesce(sum(quantity),0) from public.stock_lots
    where product_id=new.product_id and location_id=new.location_id) then
    if v_day is not null then raise exception 'expired stock unavailable'; end if;
    raise exception 'lot changed';
  end if;
  return new;
end; $$;
revoke all on function public.apply_stock_lots() from public,authenticated;
create trigger allocate_stock_lots after insert on public.stock_movements
  for each row execute function public.apply_stock_lots();
