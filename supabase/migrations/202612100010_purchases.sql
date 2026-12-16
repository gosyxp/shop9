-- Purchase workflow: one product per request, with explicit approval and receipt.
-- Stock and payable creation share the receipt transaction.
create table public.suppliers (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  name text not null check(length(trim(name)) between 2 and 160),
  tax_id text, active boolean not null default true, created_at timestamptz not null default now(),
  unique(company_id,id), unique(company_id,name)
);
create table public.purchase_requests (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  product_id uuid not null, quantity numeric(18,4) not null check(quantity>0),
  received_quantity numeric(18,4) not null default 0 check(received_quantity>=0 and received_quantity<=quantity),
  origin text not null check(origin in ('manual','replenishment')),
  status text not null default 'requested' check(status in ('requested','approved','ordered','partial','received','cancelled')),
  selected_quote_id uuid, requested_by uuid not null references auth.users(id),
  approved_by uuid references auth.users(id), approved_at timestamptz, ordered_at timestamptz,
  request_key uuid not null unique, created_at timestamptz not null default now(),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create table public.purchase_quotes (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  request_id uuid not null, supplier_id uuid not null,
  unit_cost_cents bigint not null check(unit_cost_cents>0),
  quoted_at timestamptz not null default now(), quoted_by uuid not null references auth.users(id),
  unique(company_id,branch_id,request_id,id), unique(request_id,supplier_id),
  foreign key(company_id,branch_id,request_id) references public.purchase_requests(company_id,branch_id,id),
  foreign key(company_id,supplier_id) references public.suppliers(company_id,id)
);
alter table public.purchase_requests add constraint purchase_selected_quote_fk
  foreign key(company_id,branch_id,id,selected_quote_id)
  references public.purchase_quotes(company_id,branch_id,request_id,id);
create table public.purchase_receipts (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  request_id uuid not null, location_id uuid not null, product_id uuid not null,
  quantity numeric(18,4) not null check(quantity>0),
  unit_cost_cents bigint not null check(unit_cost_cents>0),
  amount_cents bigint not null check(amount_cents>0),
  movement_id uuid not null unique references public.stock_movements(id),
  financial_entry_id uuid not null unique references public.financial_entries(id),
  request_key uuid not null unique, received_by uuid not null references auth.users(id),
  received_at timestamptz not null default now(),
  foreign key(company_id,branch_id,request_id) references public.purchase_requests(company_id,branch_id,id),
  foreign key(company_id,branch_id,location_id) references public.stock_locations(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id)
);
create index purchase_requests_scope on public.purchase_requests(company_id,branch_id,created_at desc);
create index purchase_requests_product on public.purchase_requests(product_id,status);
create index purchase_quotes_request on public.purchase_quotes(request_id,quoted_at desc);
create index purchase_receipts_request on public.purchase_receipts(request_id,received_at desc);
create index suppliers_name on public.suppliers(company_id,name);
alter table public.suppliers enable row level security;
alter table public.purchase_requests enable row level security;
alter table public.purchase_quotes enable row level security;
alter table public.purchase_receipts enable row level security;
create policy suppliers_read on public.suppliers for select to authenticated
  using(public.has_company_permission(company_id,'stock.write'));
create policy purchase_requests_read on public.purchase_requests for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy purchase_quotes_read on public.purchase_quotes for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy purchase_receipts_read on public.purchase_receipts for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
grant select on public.suppliers,public.purchase_requests,public.purchase_quotes,public.purchase_receipts to authenticated;
alter table public.financial_entries drop constraint financial_entries_source_kind_check;
alter table public.financial_entries add constraint financial_entries_source_kind_check
  check(source_kind in ('manual','sale_payment','sale_refund','manual_reversal','purchase_receipt'));
create trigger audit_suppliers after insert or update on public.suppliers
  for each row execute function public.audit_operational_change();
create trigger audit_purchase_requests after insert or update on public.purchase_requests
  for each row execute function public.audit_operational_change();
create trigger audit_purchase_quotes after insert on public.purchase_quotes
  for each row execute function public.audit_operational_change();
create trigger audit_purchase_receipts after insert on public.purchase_receipts
  for each row execute function public.audit_operational_change();

-- A generic stock reversal must not orphan commercial or financial documents.
create or replace function public.guard_commercial_stock_reversal()
returns trigger language plpgsql set search_path='' as $$
declare v_kind public.stock_movement_kind;
begin
  if new.kind='reversal' then
    select kind into v_kind from public.stock_movements where id=new.reversal_of;
    if v_kind in ('purchase','sale','return','transfer_in','transfer_out') then
      raise exception 'commercial stock reversal requires source workflow' using errcode='42501';
    end if;
  end if;
  return new;
end; $$;
create trigger guard_commercial_stock_reversal before insert on public.stock_movements
  for each row execute function public.guard_commercial_stock_reversal();

create or replace function public.create_supplier(p_company_id uuid,p_branch_id uuid,p_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'purchase permission denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 160 then raise exception 'invalid supplier'; end if;
  insert into public.suppliers(company_id,name) values(p_company_id,trim(p_name)) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.create_supplier(uuid,uuid,text) from public;
grant execute on function public.create_supplier(uuid,uuid,text) to authenticated;

create or replace function public.create_purchase_request(p_company_id uuid,p_branch_id uuid,
  p_product_id uuid,p_quantity numeric,p_origin text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_existing public.purchase_requests%rowtype;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'purchase permission denied' using errcode='42501'; end if;
  if p_request_key is null or p_quantity is null or p_quantity<=0 or p_quantity<>round(p_quantity,4)
    or p_origin not in ('manual','replenishment') then raise exception 'invalid request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.purchase_requests where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id
      and v_existing.product_id=p_product_id and v_existing.quantity=p_quantity and v_existing.origin=p_origin
      then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  perform 1 from public.products where id=p_product_id and company_id=p_company_id
    and branch_id=p_branch_id and active and kind='product';
  if not found then raise exception 'product unavailable'; end if;
  if p_origin='replenishment' then
    perform 1 from public.stock_replenishment(p_company_id,p_branch_id,100) where product_id=p_product_id;
    if not found then raise exception 'replenishment no longer required'; end if;
  end if;
  insert into public.purchase_requests(company_id,branch_id,product_id,quantity,origin,requested_by,request_key)
  values(p_company_id,p_branch_id,p_product_id,p_quantity,p_origin,auth.uid(),p_request_key)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.create_purchase_request(uuid,uuid,uuid,numeric,text,uuid) from public;
grant execute on function public.create_purchase_request(uuid,uuid,uuid,numeric,text,uuid) to authenticated;

create or replace function public.quote_purchase(p_request_id uuid,p_supplier_id uuid,p_unit_cost_cents bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_request public.purchase_requests%rowtype; v_id uuid;
begin
  select * into v_request from public.purchase_requests where id=p_request_id for update;
  if not found or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'stock.write')
    then raise exception 'purchase permission denied' using errcode='42501'; end if;
  if v_request.status<>'requested' or p_unit_cost_cents is null or p_unit_cost_cents<=0
    then raise exception 'quote unavailable'; end if;
  perform 1 from public.suppliers where id=p_supplier_id and company_id=v_request.company_id and active;
  if not found then raise exception 'supplier unavailable'; end if;
  insert into public.purchase_quotes(company_id,branch_id,request_id,supplier_id,unit_cost_cents,quoted_by)
  values(v_request.company_id,v_request.branch_id,p_request_id,p_supplier_id,p_unit_cost_cents,auth.uid())
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.quote_purchase(uuid,uuid,bigint) from public;
grant execute on function public.quote_purchase(uuid,uuid,bigint) to authenticated;

create or replace function public.advance_purchase(p_request_id uuid,p_action text,p_quote_id uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_request public.purchase_requests%rowtype;
begin
  select * into v_request from public.purchase_requests where id=p_request_id for update;
  if not found or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'stock.write')
    then raise exception 'purchase permission denied' using errcode='42501'; end if;
  if p_action='approve' and v_request.status='requested' then
    perform 1 from public.purchase_quotes where id=p_quote_id and request_id=p_request_id;
    if not found then raise exception 'quote unavailable'; end if;
    update public.purchase_requests set status='approved',selected_quote_id=p_quote_id,
      approved_by=auth.uid(),approved_at=now() where id=p_request_id;
  elsif p_action='order' and v_request.status='approved' then
    update public.purchase_requests set status='ordered',ordered_at=now() where id=p_request_id;
  elsif p_action='cancel' and v_request.status in ('requested','approved','ordered') then
    update public.purchase_requests set status='cancelled' where id=p_request_id;
  else raise exception 'invalid purchase transition'; end if;
end; $$;
revoke all on function public.advance_purchase(uuid,text,uuid) from public;
grant execute on function public.advance_purchase(uuid,text,uuid) to authenticated;

create or replace function public.receive_purchase(p_request_id uuid,p_quantity numeric,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_request public.purchase_requests%rowtype; v_quote public.purchase_quotes%rowtype;
  v_existing public.purchase_receipts%rowtype; v_location uuid; v_before numeric(18,4); v_average numeric(18,4);
  v_movement uuid; v_entry uuid; v_receipt uuid; v_amount bigint; v_unit text; v_supplier text;
begin
  if p_request_key is null or p_quantity is null or p_quantity<=0 or p_quantity<>round(p_quantity,4)
    then raise exception 'invalid receipt'; end if;
  select * into v_request from public.purchase_requests where id=p_request_id for update;
  if not found or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'stock.write')
    or not public.has_branch_permission(v_request.company_id,v_request.branch_id,'finance.write')
    then raise exception 'purchase permission denied' using errcode='42501'; end if;
  select * into v_existing from public.purchase_receipts where request_key=p_request_key;
  if found then
    if v_existing.request_id=p_request_id and v_existing.quantity=p_quantity then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  if v_request.status not in ('ordered','partial') or p_quantity>v_request.quantity-v_request.received_quantity
    then raise exception 'receipt exceeds order'; end if;
  select * into v_quote from public.purchase_quotes where id=v_request.selected_quote_id;
  select name into v_supplier from public.suppliers where id=v_quote.supplier_id;
  select unit into v_unit from public.products where id=v_request.product_id and active and kind='product';
  if not found then raise exception 'product unavailable'; end if;
  select id into v_location from public.stock_locations where company_id=v_request.company_id
    and branch_id=v_request.branch_id order by created_at,id limit 1;
  if v_location is null then raise exception 'stock location unavailable'; end if;
  v_amount:=round(p_quantity*v_quote.unit_cost_cents)::bigint;
  if v_amount<=0 then raise exception 'receipt amount too small'; end if;
  insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
  values(v_request.company_id,v_request.branch_id,v_location,v_request.product_id,0)
  on conflict(location_id,product_id) do nothing;
  select quantity,average_cost_cents into v_before,v_average from public.stock_balances
    where location_id=v_location and product_id=v_request.product_id for update;
  update public.stock_balances set quantity=v_before+p_quantity,
    average_cost_cents=case when v_before=0 or v_average is null then v_quote.unit_cost_cents
      else round((v_before*v_average+p_quantity*v_quote.unit_cost_cents)/(v_before+p_quantity),4) end,
    updated_at=now() where location_id=v_location and product_id=v_request.product_id;
  insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,
    balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,correlation_id)
  values(v_request.company_id,v_request.branch_id,v_location,v_request.product_id,'purchase',p_quantity,
    v_before,v_before+p_quantity,v_quote.unit_cost_cents,v_amount,v_unit,auth.uid(),p_request_id::text,p_request_key)
  returning id into v_movement;
  insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,counterparty,
    category,source_kind,created_by)
  values(v_request.company_id,v_request.branch_id,'expense','Compra '||p_request_id::text,
    v_amount,v_supplier,'Compras','purchase_receipt',auth.uid()) returning id into v_entry;
  insert into public.purchase_receipts(company_id,branch_id,request_id,location_id,product_id,quantity,
    unit_cost_cents,amount_cents,movement_id,financial_entry_id,request_key,received_by)
  values(v_request.company_id,v_request.branch_id,p_request_id,v_location,v_request.product_id,p_quantity,
    v_quote.unit_cost_cents,v_amount,v_movement,v_entry,p_request_key,auth.uid()) returning id into v_receipt;
  update public.purchase_requests set received_quantity=received_quantity+p_quantity,
    status=case when received_quantity+p_quantity=quantity then 'received' else 'partial' end
    where id=p_request_id;
  return v_receipt;
end; $$;
revoke all on function public.receive_purchase(uuid,numeric,uuid) from public;
grant execute on function public.receive_purchase(uuid,numeric,uuid) to authenticated;
