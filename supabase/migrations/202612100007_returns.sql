create table public.sale_returns(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  sale_id uuid not null, cash_session_id uuid, actor_id uuid not null references auth.users(id),
  refund_method text not null check(refund_method in ('cash','pix','credit_card','debit_card')),
  refund_cents bigint not null check(refund_cents>0), reason text not null check(length(trim(reason))>=5),
  request_key uuid not null unique, request_payload jsonb not null,
  created_at timestamptz not null default now(),
  unique(company_id,branch_id,id),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id),
  foreign key(company_id,branch_id,cash_session_id) references public.cash_sessions(company_id,branch_id,id));
create table public.sale_return_lines(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  return_id uuid not null, sale_line_id uuid not null references public.sale_lines(id),
  quantity numeric(18,4) not null check(quantity>0),
  unique(return_id,sale_line_id),
  foreign key(company_id,branch_id,return_id) references public.sale_returns(company_id,branch_id,id));
create index sale_returns_sale on public.sale_returns(sale_id,created_at);
create index sale_return_lines_line on public.sale_return_lines(sale_line_id);
alter table public.sale_returns enable row level security;
alter table public.sale_return_lines enable row level security;
alter table public.financial_entries add column sale_return_id uuid unique
  references public.sale_returns(id);
create policy sale_returns_read on public.sale_returns for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
create policy sale_return_lines_read on public.sale_return_lines for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
grant select on public.sale_returns,public.sale_return_lines to authenticated;
create trigger sale_returns_immutable before update or delete on public.sale_returns
  for each row execute function public.deny_pos_journal_mutation();
create trigger sale_return_lines_immutable before update or delete on public.sale_return_lines
  for each row execute function public.deny_pos_journal_mutation();

create or replace function public.cancel_suspended_sale(p_sale_id uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
  then raise exception 'sale cancellation denied' using errcode='42501'; end if;
  if v_sale.status='cancelled' then return v_sale.id; end if;
  if v_sale.status<>'suspended' or length(trim(coalesce(p_reason,'')))<5
  then raise exception 'invalid suspended cancellation'; end if;
  update public.sales set status='cancelled',cancelled_at=now(),cancel_reason=trim(p_reason)
    where id=p_sale_id;
  return p_sale_id;
end; $$;
revoke all on function public.cancel_suspended_sale(uuid,text) from public;
grant execute on function public.cancel_suspended_sale(uuid,text) to authenticated;

create or replace function public.return_sale(p_sale_id uuid,p_lines jsonb,p_refund_method text,
  p_refund_cents bigint,p_session_id uuid,p_reason text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype; v_existing public.sale_returns%rowtype;
  v_line public.sale_lines%rowtype; v_item jsonb; v_id uuid; v_return_line uuid;
  v_qty numeric(18,4); v_prior numeric(18,4); v_max numeric:=0; v_all boolean:=true;
  v_prior_refunds bigint; v_refund bigint; v_location uuid; v_before numeric(18,4);
  v_account uuid; v_entry uuid; v_session public.cash_sessions%rowtype; v_balance bigint; v_payload jsonb;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
  then raise exception 'sale return denied' using errcode='42501'; end if;
  if p_request_key is null or p_refund_method not in ('cash','pix','credit_card','debit_card')
    or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines) not between 1 and 100
    or length(trim(coalesce(p_reason,'')))<5 then raise exception 'invalid return'; end if;
  v_payload:=jsonb_build_object('lines',p_lines,'method',p_refund_method,'amount',p_refund_cents,
    'session',p_session_id,'reason',trim(p_reason));
  select * into v_existing from public.sale_returns where request_key=p_request_key;
  if found then
    if v_existing.sale_id=p_sale_id and v_existing.request_payload=v_payload
    then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  if v_sale.status<>'completed' then raise exception 'completed sale required'; end if;
  if exists(select 1 from public.sale_payments where sale_id=p_sale_id and method='on_account')
  then raise exception 'credit sale return requires receivable workflow'; end if;
  if p_refund_cents is null or p_refund_cents<=0 then raise exception 'invalid refund amount'; end if;
  select coalesce(sum(refund_cents),0) into v_prior_refunds from public.sale_returns where sale_id=p_sale_id;
  if v_prior_refunds+p_refund_cents>v_sale.total_cents then raise exception 'refund exceeds sale'; end if;
  select id into v_location from public.stock_locations where company_id=v_sale.company_id
    and branch_id=v_sale.branch_id and name='Principal';
  if v_location is null then raise exception 'principal location unavailable'; end if;
  if p_refund_method='cash' then
    select * into v_session from public.cash_sessions where id=p_session_id
      and company_id=v_sale.company_id and branch_id=v_sale.branch_id for update;
    if not found or v_session.status<>'open' then raise exception 'open cash session required'; end if;
    select coalesce(sum(delta_cents),0) into v_balance from public.cash_movements where session_id=p_session_id;
    if v_balance<p_refund_cents then raise exception 'insufficient cash'; end if;
  end if;
  insert into public.sale_returns(company_id,branch_id,sale_id,cash_session_id,actor_id,
    refund_method,refund_cents,reason,request_key,request_payload)
  values(v_sale.company_id,v_sale.branch_id,p_sale_id,p_session_id,auth.uid(),
    p_refund_method,p_refund_cents,trim(p_reason),p_request_key,v_payload) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_item)<>'object' then raise exception 'invalid return line'; end if;
    select * into v_line from public.sale_lines where id=(v_item->>'sale_line_id')::uuid
      and sale_id=p_sale_id for share;
    if not found then raise exception 'sale line unavailable'; end if;
    v_qty:=(v_item->>'quantity')::numeric;
    select coalesce(sum(quantity),0) into v_prior from public.sale_return_lines where sale_line_id=v_line.id;
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4)
      or v_qty+v_prior>v_line.quantity then raise exception 'return quantity exceeds sale'; end if;
    if v_sale.subtotal_cents>0 then
      v_max:=v_max+(v_line.total_cents*v_qty/v_line.quantity)*v_sale.total_cents/v_sale.subtotal_cents;
    end if;
    insert into public.sale_return_lines(company_id,branch_id,return_id,sale_line_id,quantity)
    values(v_sale.company_id,v_sale.branch_id,v_id,v_line.id,v_qty) returning id into v_return_line;
    if exists(select 1 from public.stock_movements where correlation_id=v_line.id and kind='sale') then
      select quantity into v_before from public.stock_balances
        where location_id=v_location and product_id=v_line.product_id for update;
      update public.stock_balances set quantity=v_before+v_qty,updated_at=now()
        where location_id=v_location and product_id=v_line.product_id;
      insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,
        quantity_delta,balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,
        actor_id,source_document,reason,correlation_id)
      values(v_sale.company_id,v_sale.branch_id,v_location,v_line.product_id,'return',
        v_qty,v_before,v_before+v_qty,case when v_line.cost_cents is null then null else round(v_line.cost_cents)::bigint end,
        case when v_line.cost_cents is null then null else round(v_qty*v_line.cost_cents)::bigint end,
        v_line.unit,auth.uid(),'return:'||v_id,trim(p_reason),v_return_line);
    end if;
  end loop;
  select not exists(select 1 from public.sale_lines l where l.sale_id=p_sale_id
    and l.quantity>(select coalesce(sum(rl.quantity),0) from public.sale_return_lines rl where rl.sale_line_id=l.id))
    into v_all;
  if v_all then
    if v_prior_refunds+p_refund_cents<>v_sale.total_cents then raise exception 'full return must refund remaining total'; end if;
  elsif p_refund_cents>floor(v_max) then raise exception 'refund exceeds returned items'; end if;
  v_account:=public.default_financial_account(v_sale.company_id,v_sale.branch_id,p_refund_method);
  insert into public.financial_entries(company_id,branch_id,kind,status,description,
    amount_cents,settled_at,source_kind,sale_return_id)
  values(v_sale.company_id,v_sale.branch_id,'expense','settled','Devolução da venda '||p_sale_id,
    p_refund_cents,now(),'sale_refund',v_id) returning id into v_entry;
  insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
    delta_cents,description,correlation_id,actor_id)
  values(v_sale.company_id,v_sale.branch_id,v_account,v_entry,'settlement',
    -p_refund_cents,'Devolução da venda '||p_sale_id,v_id,auth.uid());
  if p_refund_method='cash' then
    insert into public.cash_movements(company_id,branch_id,session_id,actor_id,kind,
      delta_cents,reason,request_key)
    values(v_sale.company_id,v_sale.branch_id,p_session_id,auth.uid(),'refund_cash',
      -p_refund_cents,trim(p_reason),v_id);
  end if;
  if v_all then update public.sales set status='cancelled',cancelled_at=now(),
    cancel_reason=trim(p_reason) where id=p_sale_id; end if;
  return v_id;
end; $$;
revoke all on function public.return_sale(uuid,jsonb,text,bigint,uuid,text,uuid) from public;
grant execute on function public.return_sale(uuid,jsonb,text,bigint,uuid,text,uuid) to authenticated;
