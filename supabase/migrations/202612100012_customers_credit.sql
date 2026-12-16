-- Registered customers and branch-safe credit control for on-account sales.
create table public.customers(
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  name text not null check(length(trim(name)) between 2 and 160),
  tax_id text, email text, phone text,
  classification text not null default 'regular' check(classification in ('regular','preferred','wholesale')),
  preferences jsonb not null default '{}'::jsonb check(jsonb_typeof(preferences)='object'),
  credit_limit_cents bigint not null default 0 check(credit_limit_cents>=0),
  request_key uuid not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(company_id,id)
);
create unique index customers_tax_scope on public.customers(company_id,tax_id) where tax_id is not null;
create index customers_name_scope on public.customers(company_id,name,id);
alter table public.sales add column customer_id uuid,
  add constraint sales_customer_fk foreign key(company_id,customer_id) references public.customers(company_id,id);
create index sales_customer_period on public.sales(company_id,customer_id,completed_at desc) where customer_id is not null;
alter table public.financial_entries add column customer_id uuid,
  add constraint financial_customer_fk foreign key(company_id,customer_id) references public.customers(company_id,id);
create index financial_customer_open on public.financial_entries(company_id,customer_id,status,due_at) where customer_id is not null;
alter table public.customers enable row level security;
create policy customers_read on public.customers for select to authenticated
  using(public.has_company_permission(company_id,'finance.read'));
grant select on public.customers to authenticated;
grant select(customer_id) on public.sales,public.financial_entries to authenticated;

create or replace function public.audit_customer_change()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.audit_events(company_id,actor_id,entity,entity_id,action,old_data,new_data)
  values(new.company_id,auth.uid(),'customers',new.id::text,tg_op,
    case when tg_op='INSERT' then null else jsonb_build_object('classification',old.classification,'credit_limit_cents',old.credit_limit_cents,'active',old.active) end,
    jsonb_build_object('classification',new.classification,'credit_limit_cents',new.credit_limit_cents,'active',new.active));
  return new;
end; $$;
create trigger audit_customer after insert or update on public.customers
  for each row execute function public.audit_customer_change();

create or replace function public.create_customer(p_company_id uuid,p_branch_id uuid,p_name text,
  p_credit_limit_cents bigint,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_existing public.customers%rowtype;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'customer permission denied' using errcode='42501'; end if;
  if p_request_key is null or length(trim(coalesce(p_name,''))) not between 2 and 160 or p_credit_limit_cents is null
    or p_credit_limit_cents<0 then raise exception 'invalid customer'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.customers where request_key=p_request_key;
  if found then
    if v_existing.company_id=p_company_id and v_existing.name=trim(p_name)
      and v_existing.credit_limit_cents=p_credit_limit_cents then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  insert into public.customers(company_id,name,credit_limit_cents,request_key)
    values(p_company_id,trim(p_name),p_credit_limit_cents,p_request_key) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.create_customer(uuid,uuid,text,bigint,uuid) from public;
grant execute on function public.create_customer(uuid,uuid,text,bigint,uuid) to authenticated;

create or replace function public.update_customer(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,
  p_name text,p_email text,p_phone text,p_classification text,p_preferences jsonb,
  p_credit_limit_cents bigint,p_active boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'customer permission denied' using errcode='42501'; end if;
  if length(trim(coalesce(p_name,''))) not between 2 and 160
    or length(coalesce(p_email,''))>254 or length(coalesce(p_phone,''))>40
    or p_classification not in ('regular','preferred','wholesale')
    or jsonb_typeof(p_preferences)<>'object' or p_credit_limit_cents is null or p_credit_limit_cents<0
    or p_active is null then raise exception 'invalid customer'; end if;
  update public.customers set name=trim(p_name),email=nullif(trim(p_email),''),
    phone=nullif(trim(p_phone),''),classification=p_classification,
    preferences=p_preferences,credit_limit_cents=p_credit_limit_cents,active=p_active,updated_at=now()
  where company_id=p_company_id and id=p_customer_id;
  if not found then raise exception 'customer unavailable'; end if;
end; $$;
revoke all on function public.update_customer(uuid,uuid,uuid,text,text,text,text,jsonb,bigint,boolean) from public;
grant execute on function public.update_customer(uuid,uuid,uuid,text,text,text,text,jsonb,bigint,boolean) to authenticated;

create or replace function public.search_customers(p_company_id uuid,p_branch_id uuid,p_query text,p_limit integer default 50)
returns table(id uuid,name text) language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then
    raise exception 'customer search denied' using errcode='42501'; end if;
  if p_limit not between 1 and 100 then raise exception 'invalid limit'; end if;
  return query select c.id,c.name from public.customers c
    where c.company_id=p_company_id and c.active
      and (coalesce(trim(p_query),'')='' or c.name ilike '%'||replace(replace(trim(p_query),'%','\%'),'_','\_')||'%' escape '\')
    order by c.name,c.id limit p_limit;
end; $$;
revoke all on function public.search_customers(uuid,uuid,text,integer) from public;
grant execute on function public.search_customers(uuid,uuid,text,integer) to authenticated;

create or replace function public.attach_customer_context()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_customer uuid; v_text text;
begin
  v_text:=nullif(current_setting('tr_control.customer_id',true),'');
  if v_text is null then return new; end if;
  v_customer:=v_text::uuid;
  perform 1 from public.customers where id=v_customer and company_id=new.company_id and active;
  if not found then raise exception 'customer unavailable'; end if;
  if tg_op='UPDATE' and old.customer_id is not null and old.customer_id<>v_customer
    then raise exception 'customer cannot change on suspended sale'; end if;
  new.customer_id:=v_customer;
  return new;
end; $$;
create trigger attach_sale_customer_insert before insert on public.sales
  for each row execute function public.attach_customer_context();
create trigger attach_sale_customer_resume before update of customer_name on public.sales
  for each row execute function public.attach_customer_context();

create or replace function public.guard_credit_payment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.method='on_account' and not exists(
    select 1 from public.sales s join public.customers c on c.company_id=s.company_id and c.id=s.customer_id
    where s.id=new.sale_id and c.active)
  then raise exception 'registered customer required for credit sale' using errcode='42501'; end if;
  return new;
end; $$;
create trigger guard_credit_payment before insert on public.sale_payments
  for each row execute function public.guard_credit_payment();

create or replace function public.set_financial_customer()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.sale_payment_id is not null then
    select s.customer_id into new.customer_id from public.sale_payments p
      join public.sales s on s.id=p.sale_id where p.id=new.sale_payment_id;
  end if;
  return new;
end; $$;
create trigger set_financial_customer before insert on public.financial_entries
  for each row execute function public.set_financial_customer();

create or replace function public.save_sale_with_customer(
  p_company_id uuid,p_branch_id uuid,p_session_id uuid,p_mode text,
  p_items jsonb,p_payments jsonb,p_customer_id uuid,p_discount_cents bigint,
  p_surcharge_cents bigint,p_due_at date,p_request_key uuid,p_resume_id uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_customer public.customers%rowtype; v_credit bigint; v_debt bigint; v_existing public.sales%rowtype;
  v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then
    raise exception 'sale permission denied' using errcode='42501'; end if;
  if p_customer_id is null then
    return public.save_sale(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      null,p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  end if;
  select * into v_customer from public.customers where id=p_customer_id
    and company_id=p_company_id and active for update;
  if not found then raise exception 'customer unavailable'; end if;
  select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
    and (request_key=p_request_key or completion_key=p_request_key or id=p_resume_id) for update;
  if found and v_existing.customer_id is distinct from p_customer_id then
    raise exception 'sale customer mismatch'; end if;
  if p_mode='complete' and (not found or v_existing.status<>'completed') then
    select coalesce(sum((item->>'amount_cents')::bigint),0) into v_credit
      from jsonb_array_elements(p_payments) item where item->>'method'='on_account';
    if v_credit>0 then
      select coalesce(sum(amount_cents-paid_cents),0) into v_debt from public.financial_entries
        where company_id=p_company_id and customer_id=p_customer_id and kind='income' and status='open';
      if v_customer.credit_limit_cents<v_debt+v_credit then
        raise exception 'customer credit limit exceeded' using errcode='42501'; end if;
    end if;
  end if;
  perform set_config('tr_control.customer_id',p_customer_id::text,true);
  v_id:=public.save_sale(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
    v_customer.name,p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  perform set_config('tr_control.customer_id','',true);
  return v_id;
end; $$;
revoke all on function public.save_sale_with_customer(uuid,uuid,uuid,text,jsonb,jsonb,uuid,bigint,bigint,date,uuid,uuid) from public;
grant execute on function public.save_sale_with_customer(uuid,uuid,uuid,text,jsonb,jsonb,uuid,bigint,bigint,date,uuid,uuid) to authenticated;

create or replace function public.customer_metrics(p_company_id uuid,p_branch_id uuid,p_customer_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'customer metrics denied' using errcode='42501'; end if;
  perform 1 from public.customers where company_id=p_company_id and id=p_customer_id;
  if not found then raise exception 'customer unavailable'; end if;
  select jsonb_build_object(
    'sales',count(*),'revenue_cents',coalesce(sum(s.total_cents-coalesce(r.refunds,0)),0),
    'average_ticket_cents',coalesce(round(avg(s.total_cents-coalesce(r.refunds,0))),0),
    'last_purchase',max(s.completed_at),
    'debt_cents',(select coalesce(sum(amount_cents-paid_cents),0) from public.financial_entries e
      where e.company_id=p_company_id and e.branch_id=p_branch_id and e.customer_id=p_customer_id and e.kind='income' and e.status='open')
  ) into v_result from public.sales s
  left join lateral(select sum(refund_cents) as refunds from public.sale_returns where sale_id=s.id) r on true
  where s.company_id=p_company_id and s.branch_id=p_branch_id and s.customer_id=p_customer_id and s.status='completed';
  return v_result;
end; $$;
revoke all on function public.customer_metrics(uuid,uuid,uuid) from public;
grant execute on function public.customer_metrics(uuid,uuid,uuid) to authenticated;
