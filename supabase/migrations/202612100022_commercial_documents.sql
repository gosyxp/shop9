-- R19: local commercial documents; only a confirmed sale affects stock and finance.
create table public.commercial_documents(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,branch_id uuid not null,
  document_number bigint generated always as identity,
  kind text not null check(kind in ('quote','order')),
  status text not null,
  customer_id uuid not null,
  valid_until date,delivery_due date,
  discount_cents bigint not null default 0 check(discount_cents>=0),
  surcharge_cents bigint not null default 0 check(surcharge_cents>=0),
  shipping_cents bigint not null default 0 check(shipping_cents>=0),
  total_cents bigint not null check(total_cents>0),
  notes text not null default '' check(length(notes)<=2000),
  source_quote_id uuid unique,
  sale_id uuid unique,
  request_key uuid unique,
  request_payload jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id) references public.branches(company_id,id),
  foreign key(company_id,customer_id) references public.customers(company_id,id),
  foreign key(company_id,branch_id,source_quote_id) references public.commercial_documents(company_id,branch_id,id),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id),
  check((kind='quote' and status in ('draft','sent','approved','rejected','expired','converted','cancelled') and valid_until is not null and delivery_due is null and source_quote_id is null)
    or (kind='order' and status in ('pending','confirmed','picking','ready','delivered','converted','cancelled'))),
  check(kind='quote' or ((status='converted')=(sale_id is not null)))
);
create index commercial_documents_scope on public.commercial_documents(company_id,branch_id,kind,created_at desc);
create table public.commercial_document_lines(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  document_id uuid not null,product_id uuid not null,product_name text not null,unit text not null,
  quantity numeric(18,4) not null check(quantity>0),unit_price_cents bigint not null check(unit_price_cents>=0),
  discount_cents bigint not null default 0 check(discount_cents>=0),
  total_cents bigint not null check(total_cents>=0),
  unique(document_id,product_id),
  foreign key(company_id,branch_id,document_id) references public.commercial_documents(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  check(total_cents=round(quantity*unit_price_cents)::bigint-discount_cents)
);
create index commercial_document_lines_scope on public.commercial_document_lines(document_id);
create table public.commercial_document_events(
  id bigint generated always as identity primary key,company_id uuid not null,branch_id uuid not null,
  document_id uuid not null,from_status text,to_status text not null,actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(company_id,branch_id,document_id) references public.commercial_documents(company_id,branch_id,id)
);
create index commercial_document_events_scope on public.commercial_document_events(document_id,created_at);
alter table public.commercial_documents enable row level security;
alter table public.commercial_document_lines enable row level security;
alter table public.commercial_document_events enable row level security;
create policy commercial_documents_read on public.commercial_documents for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy commercial_document_lines_read on public.commercial_document_lines for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy commercial_document_events_read on public.commercial_document_events for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
grant select on public.commercial_documents,public.commercial_document_lines,public.commercial_document_events to authenticated;

create function public.create_quote(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,p_valid_until date,
  p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,p_notes text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing public.commercial_documents%rowtype;v_item jsonb;v_product public.products%rowtype;v_payload jsonb;
  v_qty numeric(18,4);v_discount bigint;v_base bigint;v_subtotal bigint:=0;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then raise exception 'quote permission denied' using errcode='42501';end if;
  if p_request_key is null or p_valid_until<current_date or p_valid_until is null
    or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 100
    or p_discount_cents is null or p_discount_cents<0 or p_surcharge_cents is null or p_surcharge_cents<0
    or p_shipping_cents is null or p_shipping_cents<0 or length(coalesce(p_notes,''))>2000
  then raise exception 'invalid quote';end if;
  perform 1 from public.customers where company_id=p_company_id and id=p_customer_id and active;
  if not found then raise exception 'customer unavailable';end if;
  v_payload:=jsonb_build_object('customer',p_customer_id,'valid_until',p_valid_until,'items',p_items,
    'discount',p_discount_cents,'surcharge',p_surcharge_cents,'shipping',p_shipping_cents,'notes',coalesce(p_notes,''));
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.commercial_documents where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id and v_existing.kind='quote'
      and v_existing.request_payload=v_payload then return v_existing.id;end if;
    raise exception 'idempotency key reused';
  end if;
  insert into public.commercial_documents(company_id,branch_id,kind,status,customer_id,valid_until,
    discount_cents,surcharge_cents,shipping_cents,total_cents,notes,request_key,request_payload,created_by)
  values(p_company_id,p_branch_id,'quote','draft',p_customer_id,p_valid_until,p_discount_cents,
    p_surcharge_cents,p_shipping_cents,1,coalesce(p_notes,''),p_request_key,v_payload,auth.uid()) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item)<>'object' then raise exception 'invalid quote line';end if;
    v_qty:=(v_item->>'quantity')::numeric;v_discount:=coalesce((v_item->>'discount_cents')::bigint,0);
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_discount<0 then raise exception 'invalid quote line';end if;
    select * into v_product from public.products where company_id=p_company_id and branch_id=p_branch_id
      and id=(v_item->>'product_id')::uuid and active for share;
    if not found then raise exception 'product unavailable';end if;
    v_base:=round(v_qty*v_product.sale_price_cents)::bigint;
    if v_discount>v_base then raise exception 'discount exceeds line';end if;
    insert into public.commercial_document_lines(company_id,branch_id,document_id,product_id,product_name,unit,
      quantity,unit_price_cents,discount_cents,total_cents)
    values(p_company_id,p_branch_id,v_id,v_product.id,v_product.name,v_product.unit,v_qty,v_product.sale_price_cents,
      v_discount,v_base-v_discount);
    v_subtotal:=v_subtotal+v_base-v_discount;
  end loop;
  if p_discount_cents>v_subtotal or v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents<=0
    then raise exception 'invalid quote total';end if;
  update public.commercial_documents set total_cents=v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents where id=v_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,to_status,actor_id)
  values(p_company_id,p_branch_id,v_id,'draft',auth.uid());
  return v_id;
end; $$;
revoke all on function public.create_quote(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid) from public;
grant execute on function public.create_quote(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid) to authenticated;

create function public.transition_quote(p_document_id uuid,p_status text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_doc public.commercial_documents%rowtype;
begin
  select * into v_doc from public.commercial_documents where id=p_document_id and kind='quote' for update;
  if not found or not public.has_pos_permission(v_doc.company_id,v_doc.branch_id,'pos.manage') then raise exception 'quote transition denied' using errcode='42501';end if;
  if v_doc.status=p_status then return v_doc.id;end if;
  if not ((v_doc.status='draft' and p_status in ('sent','approved','cancelled'))
    or (v_doc.status='sent' and p_status in ('approved','rejected','cancelled'))
    or (v_doc.status='approved' and p_status='cancelled')
    or (v_doc.status in ('draft','sent','approved') and p_status='expired' and v_doc.valid_until<current_date))
  then raise exception 'invalid quote transition';end if;
  update public.commercial_documents set status=p_status,updated_at=now() where id=v_doc.id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id)
  values(v_doc.company_id,v_doc.branch_id,v_doc.id,v_doc.status,p_status,auth.uid());
  return v_doc.id;
end; $$;
revoke all on function public.transition_quote(uuid,text) from public;
grant execute on function public.transition_quote(uuid,text) to authenticated;

create function public.convert_quote_to_order(p_quote_id uuid,p_delivery_due date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_order uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote' for update;
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.manage') then raise exception 'order conversion denied' using errcode='42501';end if;
  if v_quote.status='converted' then
    select id into v_order from public.commercial_documents where source_quote_id=p_quote_id;
    if v_order is null then raise exception 'converted quote missing order';end if;
    return v_order;
  end if;
  if v_quote.status<>'approved' or v_quote.valid_until<current_date or p_delivery_due is null or p_delivery_due<current_date
    then raise exception 'quote unavailable for conversion';end if;
  insert into public.commercial_documents(company_id,branch_id,kind,status,customer_id,delivery_due,
    discount_cents,surcharge_cents,shipping_cents,total_cents,notes,source_quote_id,created_by)
  values(v_quote.company_id,v_quote.branch_id,'order','pending',v_quote.customer_id,p_delivery_due,
    v_quote.discount_cents,v_quote.surcharge_cents,v_quote.shipping_cents,v_quote.total_cents,v_quote.notes,v_quote.id,auth.uid())
  returning id into v_order;
  insert into public.commercial_document_lines(company_id,branch_id,document_id,product_id,product_name,unit,
    quantity,unit_price_cents,discount_cents,total_cents)
  select company_id,branch_id,v_order,product_id,product_name,unit,quantity,unit_price_cents,discount_cents,total_cents
  from public.commercial_document_lines where document_id=v_quote.id;
  update public.commercial_documents set status='converted',updated_at=now() where id=v_quote.id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id)
  values(v_quote.company_id,v_quote.branch_id,v_quote.id,'approved','converted',auth.uid()),
    (v_quote.company_id,v_quote.branch_id,v_order,null,'pending',auth.uid());
  return v_order;
end; $$;
revoke all on function public.convert_quote_to_order(uuid,date) from public;
grant execute on function public.convert_quote_to_order(uuid,date) to authenticated;

create function public.transition_order(p_document_id uuid,p_status text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_doc public.commercial_documents%rowtype;
begin
  select * into v_doc from public.commercial_documents where id=p_document_id and kind='order' for update;
  if not found or not public.has_pos_permission(v_doc.company_id,v_doc.branch_id,'pos.manage') then raise exception 'order transition denied' using errcode='42501';end if;
  if v_doc.status=p_status then return v_doc.id;end if;
  if not ((v_doc.status='pending' and p_status in ('confirmed','cancelled'))
    or (v_doc.status='confirmed' and p_status in ('picking','cancelled'))
    or (v_doc.status='picking' and p_status in ('ready','cancelled'))
    or (v_doc.status='ready' and p_status in ('delivered','cancelled')))
  then raise exception 'invalid order transition';end if;
  update public.commercial_documents set status=p_status,updated_at=now() where id=v_doc.id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id)
  values(v_doc.company_id,v_doc.branch_id,v_doc.id,v_doc.status,p_status,auth.uid());
  return v_doc.id;
end; $$;
revoke all on function public.transition_order(uuid,text) from public;
grant execute on function public.transition_order(uuid,text) to authenticated;

create function public.convert_order_to_cash_sale(p_order_id uuid,p_session_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_order public.commercial_documents%rowtype;v_items jsonb;v_sale uuid;v_total bigint;
begin
  select * into v_order from public.commercial_documents where id=p_order_id and kind='order' for update;
  if not found or not public.has_pos_permission(v_order.company_id,v_order.branch_id,'pos.manage') then raise exception 'sale conversion denied' using errcode='42501';end if;
  if v_order.status='converted' then return v_order.sale_id;end if;
  if v_order.status not in ('confirmed','picking','ready','delivered') then raise exception 'order unavailable for sale';end if;
  select coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,'discount_cents',discount_cents) order by id),'[]'::jsonb)
    into v_items from public.commercial_document_lines where document_id=p_order_id;
  v_sale:=public.save_sale_with_customer(v_order.company_id,v_order.branch_id,p_session_id,'complete',v_items,
    jsonb_build_array(jsonb_build_object('method','cash','amount_cents',v_order.total_cents)),
    v_order.customer_id,v_order.discount_cents,v_order.surcharge_cents+v_order.shipping_cents,null,v_order.id,null);
  select total_cents into v_total from public.sales where id=v_sale;
  if v_total<>v_order.total_cents then raise exception 'product prices changed; review order before sale';end if;
  update public.commercial_documents set status='converted',sale_id=v_sale,updated_at=now() where id=p_order_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id)
  values(v_order.company_id,v_order.branch_id,v_order.id,v_order.status,'converted',auth.uid());
  return v_sale;
end; $$;
revoke all on function public.convert_order_to_cash_sale(uuid,uuid) from public;
grant execute on function public.convert_order_to_cash_sale(uuid,uuid) to authenticated;
