-- Only the local PGlite bootstrap creates this isolated marker. Never use a
-- cookie, request header, form field or custom session variable as a mode switch.
create function public.is_demo_ledger() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if to_regclass('tr_sandbox.isolated') is null then return false; end if;
  return exists(select from tr_sandbox.isolated where id);
end; $$;
revoke all on function public.is_demo_ledger() from public,authenticated;

create table public.tender_attempts(
  id uuid primary key default gen_random_uuid(), company_id uuid not null,branch_id uuid not null,
  operator_id uuid not null references auth.users(id),request_key uuid not null,
  method text not null check(method in ('pix','credit_card','debit_card')),
  provider text not null, reference text not null unique,amount_cents bigint not null check(amount_cents>0),
  installments int not null check(installments between 1 and 12 and (method='credit_card' or installments=1)),
  status text not null check(status in ('pending','approved','expired','cancelled','declined','posting','posted')),
  payload jsonb not null, created_at timestamptz not null default now(),
  expires_at timestamptz not null, decided_at timestamptz,posted_at timestamptz,sale_id uuid,
  foreign key(company_id,branch_id) references public.branches(company_id,id),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id),
  check((status='posted')=(sale_id is not null and posted_at is not null))
);
create index tender_scope on public.tender_attempts(company_id,branch_id,created_at desc);
create unique index tender_active on public.tender_attempts(request_key)
  where status in ('pending','approved','posting','posted');
alter table public.tender_attempts enable row level security;
create policy tender_read on public.tender_attempts for select to authenticated using (
  (operator_id=auth.uid() and public.has_pos_permission(company_id,branch_id,'pos.sell'))
  or public.has_branch_permission(company_id,branch_id,'finance.read'));
revoke all on public.tender_attempts from public,authenticated;
grant select(id,company_id,branch_id,operator_id,request_key,method,provider,reference,amount_cents,installments,
  status,created_at,expires_at,decided_at,posted_at,sale_id) on public.tender_attempts to authenticated;
alter table public.sale_payments add column tender_id uuid unique references public.tender_attempts(id);
alter table public.sale_returns add column tender_id uuid references public.tender_attempts(id);

create function public.demo_tender(p_order jsonb,p_action text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare co uuid:=(p_order->>'p_company_id')::uuid; br uuid:=(p_order->>'p_branch_id')::uuid;
  k uuid:=(p_order->>'p_request_key')::uuid; v public.tender_attempts%rowtype; pay jsonb;
  parts int:=coalesce((p_order->>'installments')::int,1); sale uuid;
begin
  if not public.is_demo_ledger() or not public.has_pos_permission(co,br,'pos.sell')
    then raise exception 'demonstration unavailable' using errcode='42501';end if;
  if k is null or p_order->>'p_mode' is distinct from 'complete' or p_action is null
    or p_action not in ('begin','approved','cancelled','expired','declined','post')
    or jsonb_typeof(p_order->'p_payments') is distinct from 'array'
    or jsonb_typeof(p_order->'p_items') is distinct from 'array'
    or jsonb_array_length(p_order->'p_items') not between 1 and 100
    or jsonb_array_length(p_order->'p_payments') not between 1 and 2
    or (select count(*) from jsonb_array_elements(p_order->'p_payments') p where p->>'method' in ('pix','credit_card','debit_card'))<>1
    or exists(select from jsonb_array_elements(p_order->'p_payments') p where p->>'method' not in ('cash','pix','credit_card','debit_card'))
    then raise exception 'invalid demo order';end if;
  select p into pay from jsonb_array_elements(p_order->'p_payments') p where p->>'method'<>'cash';
  if (pay->>'amount_cents')::bigint<parts then raise exception 'invalid installments';end if;
  perform pg_advisory_xact_lock(hashtextextended(k::text,0));
  if p_action='begin' then
    if not exists(select from public.cash_sessions where id=(p_order->>'p_session_id')::uuid
        and company_id=co and branch_id=br and status='open' and
        (operator_id=auth.uid() or public.has_pos_permission(co,br,'pos.manage'))) then raise exception 'cash session unavailable';end if;
    if exists(select from public.sales where request_key=k or completion_key=k) then raise exception 'idempotency key reused';end if;
    select * into v from public.tender_attempts where request_key=k and status in ('pending','approved') for update;
    if found then
      if v.operator_id<>auth.uid() or v.company_id<>co or v.branch_id<>br then raise exception 'tender mismatch';end if;
      if v.payload<>p_order or v.expires_at<=clock_timestamp() then
        update public.tender_attempts set status=case when v.expires_at<=clock_timestamp() then 'expired' else 'cancelled' end,
          decided_at=now() where id=v.id;
        v.id:=null;
      end if;
    end if;
    if v.id is null then
      insert into public.tender_attempts(company_id,branch_id,operator_id,request_key,method,provider,reference,
        amount_cents,installments,status,payload,expires_at)
      values(co,br,auth.uid(),k,pay->>'method','tr-control-simulation',
        'TESTE-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),(pay->>'amount_cents')::bigint,
        parts,'pending',p_order,clock_timestamp()+interval '5 minutes') returning * into v;
    end if;
  else
    select * into v from public.tender_attempts where id=p_id for update;
    if not found or v.provider<>'tr-control-simulation' or v.operator_id<>auth.uid() or v.payload<>p_order
      then raise exception 'tender mismatch';end if;
    if v.status in ('pending','approved') and v.expires_at<=clock_timestamp() then
      update public.tender_attempts set status='expired',decided_at=now() where id=v.id returning * into v;
    elsif p_action='post' then
      if v.status='posted' then return jsonb_build_object('status',v.status,'sale_id',v.sale_id);end if;
      if v.status<>'approved' then raise exception 'unapproved tender';end if;
      update public.tender_attempts set status='posting' where id=v.id;
      perform set_config('tr.tender_id',v.id::text,true);
      sale:=public.save_sale_with_seller(co,br,(p_order->>'p_session_id')::uuid,'complete',
        p_order->'p_items',p_order->'p_payments',(p_order->>'p_customer_id')::uuid,p_order->>'p_customer_name',
        (p_order->>'p_discount_cents')::bigint,(p_order->>'p_surcharge_cents')::bigint,(p_order->>'p_due_at')::date,
        k,(p_order->>'p_resume_id')::uuid,(p_order->>'p_seller_id')::uuid);
      perform set_config('tr.tender_id','',true);
      if not exists(select from public.sale_payments where tender_id=v.id and sale_id=sale) then raise exception 'tender mismatch';end if;
      update public.tender_attempts set status='posted',posted_at=now(),sale_id=sale where id=v.id returning * into v;
    elsif v.status='pending' or (v.status='approved' and p_action='cancelled') then
      update public.tender_attempts set status=p_action,decided_at=now() where id=v.id returning * into v;
    elsif v.status<>p_action then raise exception 'tender already decided';end if;
  end if;
  return jsonb_build_object('id',v.id,'status',v.status,'reference',v.reference,'expires_at',v.expires_at,'sale_id',v.sale_id);
end; $$;
revoke all on function public.demo_tender(jsonb,text,uuid) from public;
grant execute on function public.demo_tender(jsonb,text,uuid) to authenticated;

create or replace function public.block_unconfirmed_electronic_payment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.method in ('pix','credit_card','debit_card') then
    if not public.is_demo_ledger() then raise exception 'electronic payment confirmation unavailable' using errcode='23514';end if;
    new.tender_id:=nullif(current_setting('tr.tender_id',true),'')::uuid;
    if not exists(select from public.tender_attempts t join public.sales s on s.id=new.sale_id
        and s.company_id=t.company_id and s.branch_id=t.branch_id
      where t.id=new.tender_id and t.provider='tr-control-simulation' and t.status='posting'
        and t.company_id=new.company_id and t.branch_id=new.branch_id and t.operator_id=auth.uid()
        and t.method=new.method and t.amount_cents=new.amount_cents and t.operator_id=new.recorded_by
        and (t.payload->>'p_session_id')::uuid=s.cash_session_id)
      then raise exception 'electronic payment confirmation unavailable' using errcode='23514';end if;
  end if;
  return new;
end; $$;
create or replace function public.block_unconfirmed_electronic_refund()
returns trigger language plpgsql security definer set search_path='' as $$
declare v public.tender_attempts%rowtype;
begin
  if new.refund_method in ('pix','credit_card','debit_card') then
    if not public.is_demo_ledger() then raise exception 'electronic refund confirmation unavailable' using errcode='23514';end if;
    select * into v from public.tender_attempts where sale_id=new.sale_id and method=new.refund_method
      and company_id=new.company_id and branch_id=new.branch_id and status='posted'
      and provider='tr-control-simulation' for update;
    if not found or new.refund_cents+coalesce((select sum(refund_cents) from public.sale_returns where tender_id=v.id),0)>v.amount_cents
      then raise exception 'electronic refund exceeds settled tender';end if;
    new.tender_id:=v.id;
  end if;
  return new;
end; $$;

-- Keep the cash and manual default rules established in migration 060.
-- Never use the name of a user-created account to route a payment.
alter table public.financial_accounts add column pos_method text
  check(pos_method is null or (pos_method in ('pix','credit_card','debit_card','voucher') and not pos_default));
create unique index financial_accounts_active_method on public.financial_accounts(company_id,branch_id,pos_method)
  where active and pos_method is not null;

create or replace function public.default_financial_account(p_company_id uuid,p_branch_id uuid,p_kind text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;v_name text;v_kind text;v_suffix int:=0;
  v_method text:=case when p_kind in ('pix','credit_card','debit_card','voucher') then p_kind end;
begin
  v_name:=case p_kind when 'cash' then 'Dinheiro' when 'voucher' then 'Vales de troca' when 'pix' then 'Pix · demonstração'
    when 'credit_card' then 'TEF crédito · demonstração' when 'debit_card' then 'TEF débito · demonstração' else 'Recebimentos manuais' end;
  v_kind:=case when p_kind='cash' then 'cash' when p_kind in ('pix','credit_card','debit_card') then 'bank' else 'other' end;
  loop
    select id into v_id from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id
      and kind=v_kind and active and (case when v_method is null then pos_default else pos_method=v_method end);
    if found then return v_id;end if;
    if v_suffix=0 then
      perform pg_advisory_xact_lock(hashtextextended('pos-account:'||p_branch_id::text||':'||coalesce(v_method,v_kind),0));
    end if;
    insert into public.financial_accounts(company_id,branch_id,name,kind,pos_default,pos_method)
      values(p_company_id,p_branch_id,case when v_suffix=0 then v_name when v_suffix=1 then v_name||' (PDV)'
        else v_name||' (PDV '||v_suffix::text||')' end,v_kind,v_method is null,v_method)
      on conflict do nothing returning id into v_id;
    if found then return v_id;end if;
    v_suffix:=v_suffix+1;
  end loop;
end; $$;
revoke all on function public.default_financial_account(uuid,uuid,text) from public,authenticated;
