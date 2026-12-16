-- Local-first PDV. All monetary values are integer cents.
create or replace function public.has_pos_permission(p_company_id uuid,p_branch_id uuid,p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.branches b
    join public.company_memberships m on m.company_id=b.company_id
    where b.company_id=p_company_id and b.id=p_branch_id and b.active
      and m.user_id=(select auth.uid()) and m.status='active'
      and (m.role in ('owner','admin') or exists(
        select 1 from public.branch_memberships bm
        where bm.company_id=p_company_id and bm.branch_id=p_branch_id and bm.user_id=m.user_id
      ))
      and (m.role in ('owner','admin','manager')
        or (m.role='operator' and p_permission in ('pos.read','pos.sell','cash.operate')))
  );
$$;
revoke all on function public.has_pos_permission(uuid,uuid,text) from public;
grant execute on function public.has_pos_permission(uuid,uuid,text) to authenticated;

create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  register_name text not null check(length(trim(register_name)) between 2 and 80),
  operator_id uuid not null references auth.users(id),
  status text not null default 'open' check(status in ('open','closed')),
  opening_cents bigint not null check(opening_cents>=0),
  expected_cents bigint, counted_cents bigint, variance_cents bigint,
  opened_at timestamptz not null default now(), closed_at timestamptz,
  closed_by uuid references auth.users(id),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id) references public.branches(company_id,id),
  check ((status='open' and closed_at is null and counted_cents is null)
    or (status='closed' and closed_at is not null and counted_cents is not null
      and expected_cents is not null and variance_cents=counted_cents-expected_cents))
);
create unique index cash_one_open_register on public.cash_sessions(company_id,branch_id,lower(register_name)) where status='open';
create index cash_sessions_scope on public.cash_sessions(company_id,branch_id,opened_at desc);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, cash_session_id uuid not null,
  operator_id uuid not null references auth.users(id),
  customer_name text,
  status text not null check(status in ('suspended','completed','cancelled')),
  subtotal_cents bigint not null default 0 check(subtotal_cents>=0),
  discount_cents bigint not null default 0 check(discount_cents>=0),
  surcharge_cents bigint not null default 0 check(surcharge_cents>=0),
  total_cents bigint not null default 0 check(total_cents>=0),
  request_key uuid not null, completion_key uuid,
  request_payload jsonb not null, completion_payload jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz, cancelled_at timestamptz, cancel_reason text,
  unique(company_id,branch_id,id),
  unique(company_id,branch_id,request_key),
  unique(company_id,branch_id,completion_key),
  foreign key(company_id,branch_id,cash_session_id) references public.cash_sessions(company_id,branch_id,id),
  check(total_cents=subtotal_cents-discount_cents+surcharge_cents),
  check((status='suspended' and completed_at is null and cancelled_at is null)
    or (status='completed' and completed_at is not null and cancelled_at is null)
    or (status='cancelled' and cancelled_at is not null))
);
create index sales_scope_time on public.sales(company_id,branch_id,created_at desc);

create table public.sale_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, sale_id uuid not null,
  product_id uuid not null, product_name text not null, unit text not null,
  quantity numeric(18,4) not null check(quantity>0),
  unit_price_cents bigint not null check(unit_price_cents>=0),
  discount_cents bigint not null default 0 check(discount_cents>=0),
  total_cents bigint not null check(total_cents>=0),
  cost_cents numeric(18,4),
  unique(sale_id,product_id),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
  check(total_cents=round(quantity*unit_price_cents)::bigint-discount_cents)
);
create index sale_lines_product on public.sale_lines(company_id,branch_id,product_id);

create table public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, sale_id uuid not null,
  method text not null check(method in ('cash','pix','credit_card','debit_card','on_account')),
  amount_cents bigint not null check(amount_cents>0),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now(),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id)
);
create index sale_payments_sale on public.sale_payments(sale_id);

create table public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, session_id uuid not null,
  sale_payment_id uuid, actor_id uuid not null references auth.users(id),
  kind text not null check(kind in ('opening','supply','withdrawal','sale_cash','refund_cash')),
  delta_cents bigint not null check(delta_cents<>0),
  reason text, request_key uuid not null unique,
  created_at timestamptz not null default now(),
  foreign key(company_id,branch_id,session_id) references public.cash_sessions(company_id,branch_id,id),
  foreign key(company_id,branch_id,sale_payment_id) references public.sale_payments(company_id,branch_id,id),
  check((kind in ('opening','supply','sale_cash') and delta_cents>0)
    or (kind in ('withdrawal','refund_cash') and delta_cents<0))
);
create index cash_movements_session on public.cash_movements(session_id,created_at);

alter table public.financial_entries
  add column sale_payment_id uuid unique,
  add column source_kind text not null default 'manual' check(source_kind in ('manual','sale_payment','sale_refund')),
  add column reversal_of uuid references public.financial_entries(id),
  add constraint financial_sale_payment_scope_fk foreign key(company_id,branch_id,sale_payment_id)
    references public.sale_payments(company_id,branch_id,id);

alter table public.cash_sessions enable row level security;
alter table public.sales enable row level security;
alter table public.sale_lines enable row level security;
alter table public.sale_payments enable row level security;
alter table public.cash_movements enable row level security;
create policy cash_sessions_read on public.cash_sessions for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy sales_read on public.sales for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy sale_lines_read on public.sale_lines for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy sale_payments_read on public.sale_payments for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy cash_movements_read on public.cash_movements for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
grant select on public.cash_sessions,public.sales,public.sale_lines,public.sale_payments,public.cash_movements to authenticated;
revoke select on public.sale_lines from authenticated;
grant select(id,company_id,branch_id,sale_id,product_id,product_name,unit,quantity,
  unit_price_cents,discount_cents,total_cents) on public.sale_lines to authenticated;

create or replace function public.deny_pos_journal_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'commercial journal is immutable' using errcode='42501'; end; $$;
create trigger cash_movements_immutable before update or delete on public.cash_movements
for each row execute function public.deny_pos_journal_mutation();
create trigger sale_payments_immutable before update or delete on public.sale_payments
for each row execute function public.deny_pos_journal_mutation();

create or replace function public.open_cash_session(
  p_company_id uuid,p_branch_id uuid,p_register_name text,p_opening_cents bigint
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'cash.operate') then
    raise exception 'cash permission denied' using errcode='42501';
  end if;
  if p_opening_cents is null or p_opening_cents<0 or length(trim(coalesce(p_register_name,''))) not between 2 and 80 then
    raise exception 'invalid cash opening';
  end if;
  insert into public.cash_sessions(company_id,branch_id,register_name,operator_id,opening_cents)
  values(p_company_id,p_branch_id,trim(p_register_name),auth.uid(),p_opening_cents) returning id into v_id;
  if p_opening_cents>0 then
    insert into public.cash_movements(company_id,branch_id,session_id,actor_id,kind,delta_cents,reason,request_key)
    values(p_company_id,p_branch_id,v_id,auth.uid(),'opening',p_opening_cents,'Saldo inicial',gen_random_uuid());
  end if;
  return v_id;
end; $$;
revoke all on function public.open_cash_session(uuid,uuid,text,bigint) from public;
grant execute on function public.open_cash_session(uuid,uuid,text,bigint) to authenticated;

create or replace function public.record_cash_operation(
  p_session_id uuid,p_kind text,p_amount_cents bigint,p_reason text,p_request_key uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_session public.cash_sessions%rowtype; v_existing public.cash_movements%rowtype; v_id uuid; v_balance bigint;
begin
  select * into v_session from public.cash_sessions where id=p_session_id for update;
  if not found or not public.has_pos_permission(v_session.company_id,v_session.branch_id,'pos.manage') then
    raise exception 'cash permission denied' using errcode='42501';
  end if;
  if v_session.status<>'open' or p_kind not in ('supply','withdrawal') or p_amount_cents is null
    or p_amount_cents<=0 or length(trim(coalesce(p_reason,'')))<3 or p_request_key is null then
    raise exception 'invalid cash operation';
  end if;
  select * into v_existing from public.cash_movements where request_key=p_request_key;
  if found then
    if v_existing.session_id=p_session_id and v_existing.kind=p_kind
      and abs(v_existing.delta_cents)=p_amount_cents and v_existing.reason=trim(p_reason)
    then return v_existing.id; end if;
    raise exception 'idempotency key reused with different operation';
  end if;
  select coalesce(sum(delta_cents),0) into v_balance from public.cash_movements where session_id=p_session_id;
  if p_kind='withdrawal' and v_balance<p_amount_cents then raise exception 'insufficient cash'; end if;
  insert into public.cash_movements(company_id,branch_id,session_id,actor_id,kind,delta_cents,reason,request_key)
  values(v_session.company_id,v_session.branch_id,p_session_id,auth.uid(),p_kind,
    case when p_kind='withdrawal' then -p_amount_cents else p_amount_cents end,trim(p_reason),p_request_key)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_cash_operation(uuid,text,bigint,text,uuid) from public;
grant execute on function public.record_cash_operation(uuid,text,bigint,text,uuid) to authenticated;

create or replace function public.close_cash_session(p_session_id uuid,p_counted_cents bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session public.cash_sessions%rowtype; v_expected bigint;
begin
  select * into v_session from public.cash_sessions where id=p_session_id for update;
  if not found or not public.has_pos_permission(v_session.company_id,v_session.branch_id,'cash.operate')
    or (v_session.operator_id<>auth.uid() and not public.has_pos_permission(v_session.company_id,v_session.branch_id,'pos.manage')) then
    raise exception 'cash permission denied' using errcode='42501';
  end if;
  if v_session.status<>'open' or p_counted_cents is null or p_counted_cents<0 then raise exception 'invalid cash close'; end if;
  select coalesce(sum(delta_cents),0) into v_expected from public.cash_movements where session_id=p_session_id;
  update public.cash_sessions set status='closed',counted_cents=p_counted_cents,expected_cents=v_expected,
    variance_cents=p_counted_cents-v_expected,closed_at=now(),closed_by=auth.uid() where id=p_session_id;
  return jsonb_build_object('expected_cents',v_expected,'counted_cents',p_counted_cents,'variance_cents',p_counted_cents-v_expected);
end; $$;
revoke all on function public.close_cash_session(uuid,bigint) from public;
grant execute on function public.close_cash_session(uuid,bigint) to authenticated;

create or replace function public.save_sale(
  p_company_id uuid,p_branch_id uuid,p_session_id uuid,p_mode text,
  p_items jsonb,p_payments jsonb,p_customer_name text,p_discount_cents bigint,
  p_surcharge_cents bigint,p_due_at date,p_request_key uuid,p_resume_id uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_session public.cash_sessions%rowtype; v_sale public.sales%rowtype;
  v_payload jsonb; v_id uuid; v_item jsonb; v_payment jsonb; v_product public.products%rowtype;
  v_line_id uuid; v_qty numeric(18,4); v_discount bigint; v_base bigint; v_subtotal bigint:=0;
  v_total bigint; v_paid bigint:=0; v_amount bigint; v_method text;
  v_location uuid; v_before numeric(18,4); v_average numeric(18,4);
  v_line record; v_payment_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then
    raise exception 'sale permission denied' using errcode='42501';
  end if;
  if p_mode not in ('suspend','complete') or p_request_key is null
    or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 100
    or (p_mode='complete' and (jsonb_typeof(p_payments)<>'array' or jsonb_array_length(p_payments) not between 1 and 10))
    or (p_mode='suspend' and p_resume_id is not null)
    or p_discount_cents is null or p_discount_cents<0 or p_surcharge_cents is null or p_surcharge_cents<0
    or length(coalesce(p_customer_name,''))>160 then raise exception 'invalid sale input'; end if;
  v_payload:=jsonb_build_object('mode',p_mode,'items',p_items,'payments',p_payments,
    'customer',p_customer_name,'discount',p_discount_cents,'surcharge',p_surcharge_cents,'due',p_due_at);
  select * into v_sale from public.sales
    where company_id=p_company_id and branch_id=p_branch_id
      and (request_key=p_request_key or completion_key=p_request_key) for update;
  if found then
    if (v_sale.request_key=p_request_key and v_sale.request_payload=v_payload and
      ((p_mode='suspend' and v_sale.status='suspended') or (p_mode='complete' and v_sale.status='completed')))
      or (v_sale.completion_key=p_request_key and v_sale.completion_payload=v_payload and v_sale.status='completed')
    then return v_sale.id; end if;
    raise exception 'idempotency key reused with different operation';
  end if;
  select * into v_session from public.cash_sessions
    where company_id=p_company_id and branch_id=p_branch_id and id=p_session_id for update;
  if not found or v_session.status<>'open'
    or (v_session.operator_id<>auth.uid() and not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage'))
  then raise exception 'cash session unavailable' using errcode='42501'; end if;
  if p_resume_id is null then
    insert into public.sales(company_id,branch_id,cash_session_id,operator_id,customer_name,status,
      request_key,request_payload)
    values(p_company_id,p_branch_id,p_session_id,auth.uid(),nullif(trim(p_customer_name),''),
      'suspended',p_request_key,v_payload) returning id into v_id;
  else
    select * into v_sale from public.sales
      where company_id=p_company_id and branch_id=p_branch_id and id=p_resume_id for update;
    if not found or v_sale.status<>'suspended' then raise exception 'suspended sale unavailable'; end if;
    v_id:=v_sale.id;
    delete from public.sale_lines where sale_id=v_id;
    update public.sales set cash_session_id=p_session_id,operator_id=auth.uid(),
      customer_name=nullif(trim(p_customer_name),'') where id=v_id;
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item)<>'object' then raise exception 'invalid sale item'; end if;
    v_qty:=(v_item->>'quantity')::numeric;
    v_discount:=coalesce((v_item->>'discount_cents')::bigint,0);
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_discount<0 then
      raise exception 'invalid sale item quantity or discount';
    end if;
    select * into v_product from public.products
      where company_id=p_company_id and branch_id=p_branch_id
        and id=(v_item->>'product_id')::uuid and active for share;
    if not found then raise exception 'product unavailable'; end if;
    v_base:=round(v_qty*v_product.sale_price_cents)::bigint;
    if v_discount>v_base then raise exception 'discount exceeds item value'; end if;
    insert into public.sale_lines(company_id,branch_id,sale_id,product_id,product_name,unit,
      quantity,unit_price_cents,discount_cents,total_cents)
    values(p_company_id,p_branch_id,v_id,v_product.id,v_product.name,v_product.unit,
      v_qty,v_product.sale_price_cents,v_discount,v_base-v_discount)
    returning id into v_line_id;
    v_subtotal:=v_subtotal+v_base-v_discount;
  end loop;
  if p_discount_cents>v_subtotal then raise exception 'discount exceeds sale value'; end if;
  v_total:=v_subtotal-p_discount_cents+p_surcharge_cents;
  if v_total<=0 then raise exception 'sale total must be positive'; end if;
  if p_mode='suspend' then
    update public.sales set subtotal_cents=v_subtotal,discount_cents=p_discount_cents,
      surcharge_cents=p_surcharge_cents,total_cents=v_total where id=v_id;
    return v_id;
  end if;
  for v_payment in select value from jsonb_array_elements(p_payments) loop
    if jsonb_typeof(v_payment)<>'object' then raise exception 'invalid payment'; end if;
    v_method:=v_payment->>'method';
    v_amount:=(v_payment->>'amount_cents')::bigint;
    if v_method not in ('cash','pix','credit_card','debit_card','on_account')
      or v_amount is null or v_amount<=0 then raise exception 'invalid payment'; end if;
    if v_method='on_account' and (nullif(trim(p_customer_name),'') is null or p_due_at is null)
    then raise exception 'customer and due date required for receivable'; end if;
    v_paid:=v_paid+v_amount;
  end loop;
  if v_paid<>v_total then raise exception 'payments do not match sale total'; end if;
  select id into v_location from public.stock_locations
    where company_id=p_company_id and branch_id=p_branch_id and name='Principal';
  if v_location is null then raise exception 'principal stock location unavailable'; end if;
  for v_line in select l.*,p.kind as product_kind from public.sale_lines l
    join public.products p on p.id=l.product_id where l.sale_id=v_id order by l.product_id loop
    if v_line.product_kind='product' then
      insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
      values(p_company_id,p_branch_id,v_location,v_line.product_id,0)
      on conflict(location_id,product_id) do nothing;
      select quantity,average_cost_cents into v_before,v_average from public.stock_balances
        where location_id=v_location and product_id=v_line.product_id for update;
      if v_before<v_line.quantity then raise exception 'insufficient stock'; end if;
      update public.stock_balances set quantity=v_before-v_line.quantity,updated_at=now()
        where location_id=v_location and product_id=v_line.product_id;
      update public.sale_lines set cost_cents=v_average where id=v_line.id;
      insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,
        quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,
        actor_id,source_document,reason,correlation_id)
      values(p_company_id,p_branch_id,v_location,v_line.product_id,'sale',
        -v_line.quantity,v_before,v_before-v_line.quantity,
        case when v_average is null then null else round(v_average)::bigint end,
        case when v_average is null then null else round(v_line.quantity*v_average)::bigint end,
        v_line.unit,auth.uid(),'sale:'||v_id,'Venda concluída',v_line.id);
    end if;
  end loop;
  for v_payment in select value from jsonb_array_elements(p_payments) loop
    v_method:=v_payment->>'method'; v_amount:=(v_payment->>'amount_cents')::bigint;
    insert into public.sale_payments(company_id,branch_id,sale_id,method,amount_cents,recorded_by)
    values(p_company_id,p_branch_id,v_id,v_method,v_amount,auth.uid()) returning id into v_payment_id;
    if v_method='cash' then
      insert into public.cash_movements(company_id,branch_id,session_id,sale_payment_id,actor_id,
        kind,delta_cents,reason,request_key)
      values(p_company_id,p_branch_id,p_session_id,v_payment_id,auth.uid(),
        'sale_cash',v_amount,'Pagamento da venda',gen_random_uuid());
    end if;
    insert into public.financial_entries(company_id,branch_id,kind,status,description,
      amount_cents,due_at,settled_at,sale_payment_id,source_kind)
    values(p_company_id,p_branch_id,'income',
      case when v_method='on_account' then 'open'::public.financial_status else 'settled'::public.financial_status end,
      'Venda '||v_id,v_amount,
      case when v_method='on_account' then p_due_at else null end,
      case when v_method='on_account' then null else now() end,v_payment_id,'sale_payment');
  end loop;
  update public.sales set status='completed',subtotal_cents=v_subtotal,discount_cents=p_discount_cents,
    surcharge_cents=p_surcharge_cents,total_cents=v_total,completed_at=now(),
    completion_key=case when p_resume_id is null then null else p_request_key end,
    completion_payload=case when p_resume_id is null then null else v_payload end
    where id=v_id;
  return v_id;
end; $$;
revoke all on function public.save_sale(uuid,uuid,uuid,text,jsonb,jsonb,text,bigint,bigint,date,uuid,uuid) from public;
grant execute on function public.save_sale(uuid,uuid,uuid,text,jsonb,jsonb,text,bigint,bigint,date,uuid,uuid) to authenticated;
