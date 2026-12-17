-- A mixed refund produces one return, one financial entry and up to two
-- settlement transactions. Old electronic returns were always 100% electronic.
alter table public.sale_returns add column electronic_cents bigint
  check(electronic_cents is null or (refund_method in ('pix','credit_card','debit_card')
    and electronic_cents between 1 and refund_cents));
grant select(electronic_cents) on public.sale_returns to authenticated;

create or replace function public.block_unconfirmed_electronic_refund()
returns trigger language plpgsql security definer set search_path='' as $$
declare v public.tender_attempts%rowtype;
begin
  if new.refund_method in ('pix','credit_card','debit_card') then
    if not public.is_demo_ledger() then raise exception 'electronic refund confirmation unavailable' using errcode='23514';end if;
    select * into v from public.tender_attempts where sale_id=new.sale_id and method=new.refund_method
      and company_id=new.company_id and branch_id=new.branch_id and status='posted'
      and provider='tr-control-simulation' for update;
    if not found or new.electronic_cents is null or new.electronic_cents+
        coalesce((select sum(coalesce(electronic_cents,refund_cents)) from public.sale_returns where tender_id=v.id),0)>v.amount_cents
      or (new.electronic_cents<new.refund_cents and new.cash_session_id is null)
      then raise exception 'electronic refund exceeds settled tender';end if;
    new.tender_id:=v.id;
  end if;
  return new;
end; $$;

create or replace function public.return_sale(p_sale_id uuid,p_lines jsonb,p_refund_method text,
  p_refund_cents bigint,p_session_id uuid,p_reason text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype; v_existing public.sale_returns%rowtype;
  v_offset bigint:=0;v_pending bigint;v_apply bigint;v_credit record;v_average numeric;
  v_line public.sale_lines%rowtype; v_item jsonb; v_id uuid; v_return_line uuid;
  v_qty numeric; v_prior numeric(18,4); v_max numeric:=0; v_all boolean:=true;
  v_prior_refunds bigint; v_electronic bigint; v_cash bigint:=0; v_available bigint; v_location uuid; v_before numeric(18,4);
  v_account uuid; v_entry uuid; v_session public.cash_sessions%rowtype; v_balance bigint; v_payload jsonb;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
  then raise exception 'sale return denied' using errcode='42501'; end if;
  if p_request_key is null or p_refund_method is null or p_refund_method not in ('cash','pix','credit_card','debit_card','on_account','voucher')
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100
    or length(trim(coalesce(p_reason,''))) not between 5 and 200 then raise exception 'invalid return'; end if;
  v_payload:=jsonb_build_object('lines',p_lines,'method',p_refund_method,'amount',p_refund_cents,
    'session',p_session_id,'reason',trim(p_reason));
  select * into v_existing from public.sale_returns where request_key=p_request_key;
  if found then
    if v_existing.sale_id=p_sale_id and v_existing.request_payload=v_payload
    then return v_existing.id; end if;
    raise exception 'idempotency key reused';
  end if;
  if v_sale.status<>'completed' then raise exception 'completed sale required'; end if;

  if p_refund_cents is null or p_refund_cents<=0 then raise exception 'invalid refund amount'; end if;
  select coalesce(sum(refund_cents),0) into v_prior_refunds from public.sale_returns where sale_id=p_sale_id;
  if v_prior_refunds+p_refund_cents>v_sale.total_cents then raise exception 'refund exceeds sale'; end if;
  select id into v_location from public.stock_locations where company_id=v_sale.company_id
    and branch_id=v_sale.branch_id and name='Principal';
  if v_location is null then raise exception 'principal location unavailable'; end if;
  -- A return first reduces the outstanding receivable. Never move that
  -- non-cash portion through a bank account or cash drawer.
  for v_credit in select e.id,e.paid_cents,e.amount_cents from public.financial_entries e
    join public.sale_payments p on p.id=e.sale_payment_id
    where p.sale_id=p_sale_id and p.method='on_account' and e.status='open'
    order by e.due_at,e.id for update of e loop
    if p_refund_method<>'on_account' then raise exception 'credit sale requires offset';end if;
    v_apply:=least(p_refund_cents-v_offset,v_credit.amount_cents-v_credit.paid_cents);
    if v_apply>0 then
      if v_apply=v_credit.amount_cents then
        update public.financial_entries set status='cancelled',reversed_at=now() where id=v_credit.id;
      else
        update public.financial_entries set amount_cents=amount_cents-v_apply,
          status=case when paid_cents=amount_cents-v_apply then 'settled'::public.financial_status else status end,
          settled_at=case when paid_cents=amount_cents-v_apply then now() else null end where id=v_credit.id;
      end if;
      v_offset:=v_offset+v_apply;
    end if;
  end loop;
  if p_refund_method='on_account' and not exists(select from public.sale_payments where sale_id=p_sale_id and method='on_account')
    then raise exception 'credit sale required';end if;
  v_pending:=p_refund_cents-v_offset;
  if p_refund_method in ('cash','on_account') then v_cash:=v_pending;
  elsif p_refund_method in ('pix','credit_card','debit_card') then
    if not public.is_demo_ledger() then raise exception 'electronic refund confirmation unavailable' using errcode='23514';end if;
    -- Serialize using the original sale and provider transaction. A posted
    -- attempt cannot be refunded twice, even if two managers are connected.
    select t.amount_cents-coalesce((select sum(coalesce(r.electronic_cents,r.refund_cents))
        from public.sale_returns r where r.tender_id=t.id),0)
      into v_available from public.tender_attempts t
      where t.company_id=v_sale.company_id and t.branch_id=v_sale.branch_id and t.sale_id=p_sale_id
        and t.status='posted' and t.method=p_refund_method and t.provider='tr-control-simulation' for update;
    if not found or v_available<=0 then raise exception 'electronic refund exceeds settled tender';end if;
    v_electronic:=least(v_pending,v_available);
    v_cash:=v_pending-v_electronic;
    if v_cash>0 and v_cash>(select coalesce(sum(amount_cents),0) from public.sale_payments
          where sale_id=p_sale_id and method='cash')-
        (select coalesce(sum(case when refund_method='cash' then refund_cents
            when electronic_cents is not null then refund_cents-electronic_cents else 0 end),0)
          from public.sale_returns where sale_id=p_sale_id)
      then raise exception 'refund exceeds cash paid';end if;
  end if;
  if v_cash>0 then
    select * into v_session from public.cash_sessions where id=p_session_id
      and company_id=v_sale.company_id and branch_id=v_sale.branch_id for update;
    if not found or v_session.status<>'open' then raise exception 'open cash session required'; end if;
    select coalesce(sum(delta_cents),0) into v_balance from public.cash_movements where session_id=p_session_id;
    if v_balance<v_cash then raise exception 'insufficient cash'; end if;
  end if;
  insert into public.sale_returns(company_id,branch_id,sale_id,cash_session_id,actor_id,
    refund_method,refund_cents,reason,request_key,request_payload,credit_offset_cents,electronic_cents,voucher_code)
  values(v_sale.company_id,v_sale.branch_id,p_sale_id,case when v_cash>0 then p_session_id end,auth.uid(),
    p_refund_method,p_refund_cents,trim(p_reason),p_request_key,v_payload,v_offset,v_electronic,case when p_refund_method='voucher' then gen_random_uuid() end) returning id into v_id;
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
      select quantity,average_cost_cents into v_before,v_average from public.stock_balances
        where location_id=v_location and product_id=v_line.product_id for update;
      update public.stock_balances set quantity=v_before+v_qty,
        average_cost_cents=case when v_line.cost_cents is null then v_average
          when v_average is null then v_line.cost_cents
          else round((v_before*v_average+v_qty*v_line.cost_cents)/(v_before+v_qty),4) end,updated_at=now()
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
  if v_pending>0 then
  v_account:=public.default_financial_account(v_sale.company_id,v_sale.branch_id,case when p_refund_method='on_account' then 'cash' else p_refund_method end);
  insert into public.financial_entries(company_id,branch_id,kind,status,description,
    amount_cents,settled_at,source_kind,sale_return_id)
  values(v_sale.company_id,v_sale.branch_id,'expense','settled','Devolução da venda '||p_sale_id,
    v_pending,now(),'sale_refund',v_id) returning id into v_entry;
  insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
    delta_cents,description,correlation_id,actor_id)
  values(v_sale.company_id,v_sale.branch_id,v_account,v_entry,'settlement',
    -coalesce(v_electronic,v_pending),'Devolução da venda '||p_sale_id,v_id,auth.uid());
  if v_cash>0 and v_electronic is not null then
    v_account:=public.default_financial_account(v_sale.company_id,v_sale.branch_id,'cash');
    insert into public.financial_transactions(company_id,branch_id,account_id,entry_id,kind,
      delta_cents,description,correlation_id,actor_id)
    values(v_sale.company_id,v_sale.branch_id,v_account,v_entry,'settlement',
      -v_cash,'Parcela em dinheiro da devolução '||p_sale_id,v_id,auth.uid());
  end if;
  if v_cash>0 then
    insert into public.cash_movements(company_id,branch_id,session_id,actor_id,kind,
      delta_cents,reason,request_key)
    values(v_sale.company_id,v_sale.branch_id,p_session_id,auth.uid(),'refund_cash',
      -v_cash,trim(p_reason),v_id);
  end if;
  end if;
  if v_all then update public.sales set status='cancelled',cancelled_at=now(),
    cancel_reason=trim(p_reason) where id=p_sale_id; end if;
  return v_id;
end; $$;
