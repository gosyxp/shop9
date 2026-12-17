-- Credit offsets and return vouchers share the return transaction.
alter table public.sale_returns drop constraint sale_returns_refund_method_check,
  add constraint sale_returns_refund_method_check check(refund_method in ('cash','pix','credit_card','debit_card','on_account','voucher')),
  add column credit_offset_cents bigint check(credit_offset_cents between 0 and refund_cents),
  add column voucher_code uuid unique;
alter table public.sale_payments drop constraint sale_payments_method_check,
  add constraint sale_payments_method_check check(method in ('cash','pix','credit_card','debit_card','on_account','voucher')),
  add column voucher_return_id uuid,
  add foreign key(company_id,branch_id,voucher_return_id) references public.sale_returns(company_id,branch_id,id),
  add check((method='voucher')=(voucher_return_id is not null));
create index voucher_use on public.sale_payments(voucher_return_id) where voucher_return_id is not null;

-- Distinct from the minimum stock. Until a manager sets a threshold the
-- standard price still applies, including on existing installations.
alter table public.products add column wholesale_from numeric(18,4) check(wholesale_from>0);
grant select(wholesale_from) on public.products to authenticated;

create or replace function public.return_sale(p_sale_id uuid,p_lines jsonb,p_refund_method text,
  p_refund_cents bigint,p_session_id uuid,p_reason text,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype; v_existing public.sale_returns%rowtype;
  v_offset bigint:=0;v_pending bigint;v_apply bigint;v_credit record;v_average numeric;
  v_line public.sale_lines%rowtype; v_item jsonb; v_id uuid; v_return_line uuid;
  v_qty numeric(18,4); v_prior numeric(18,4); v_max numeric:=0; v_all boolean:=true;
  v_prior_refunds bigint; v_refund bigint; v_location uuid; v_before numeric(18,4);
  v_account uuid; v_entry uuid; v_session public.cash_sessions%rowtype; v_balance bigint; v_payload jsonb;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
  then raise exception 'sale return denied' using errcode='42501'; end if;
  if p_request_key is null or p_refund_method not in ('cash','pix','credit_card','debit_card','on_account','voucher')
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
  if p_refund_method in ('cash','on_account') and v_pending>0 then
    select * into v_session from public.cash_sessions where id=p_session_id
      and company_id=v_sale.company_id and branch_id=v_sale.branch_id for update;
    if not found or v_session.status<>'open' then raise exception 'open cash session required'; end if;
    select coalesce(sum(delta_cents),0) into v_balance from public.cash_movements where session_id=p_session_id;
    if v_balance<v_pending then raise exception 'insufficient cash'; end if;
  end if;
  insert into public.sale_returns(company_id,branch_id,sale_id,cash_session_id,actor_id,
    refund_method,refund_cents,reason,request_key,request_payload,credit_offset_cents,voucher_code)
  values(v_sale.company_id,v_sale.branch_id,p_sale_id,p_session_id,auth.uid(),
    p_refund_method,p_refund_cents,trim(p_reason),p_request_key,v_payload,v_offset,case when p_refund_method='voucher' then gen_random_uuid() end) returning id into v_id;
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
    -v_pending,'Devolução da venda '||p_sale_id,v_id,auth.uid());
  if p_refund_method in ('cash','on_account') then
    insert into public.cash_movements(company_id,branch_id,session_id,actor_id,kind,
      delta_cents,reason,request_key)
    values(v_sale.company_id,v_sale.branch_id,p_session_id,auth.uid(),'refund_cash',
      -v_pending,trim(p_reason),v_id);
  end if;
  end if;
  if v_all then update public.sales set status='cancelled',cancelled_at=now(),
    cancel_reason=trim(p_reason) where id=p_sale_id; end if;
  return v_id;
end; $$;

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
  v_line record; v_payment_id uuid;v_voucher public.sale_returns%rowtype;v_used bigint;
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
    if v_item->>'price_basis'='wholesale' then
      if v_product.wholesale_from is null or v_qty<v_product.wholesale_from or v_product.wholesale_price_cents is null
        or v_product.wholesale_price_cents<=0 or v_product.wholesale_price_cents>v_product.sale_price_cents
        then raise exception 'product price changed';end if;
      v_product.sale_price_cents:=v_product.wholesale_price_cents;
    end if;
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
    if v_method not in ('cash','pix','credit_card','debit_card','on_account','voucher')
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
    v_voucher.id:=null;
    if v_method='voucher' then
      select * into v_voucher from public.sale_returns where voucher_code=(v_payment->>'voucher_code')::uuid
        and company_id=p_company_id and branch_id=p_branch_id and refund_method='voucher' for update;
      if not found then raise exception 'invalid exchange voucher';end if;
      select coalesce(sum(amount_cents),0) into v_used from public.sale_payments where voucher_return_id=v_voucher.id;
      if v_amount>v_voucher.refund_cents-v_used then raise exception 'exchange voucher exceeds balance';end if;
    end if;
    insert into public.sale_payments(company_id,branch_id,sale_id,method,amount_cents,recorded_by,voucher_return_id)
    values(p_company_id,p_branch_id,v_id,v_method,v_amount,auth.uid(),v_voucher.id) returning id into v_payment_id;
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

create or replace function public.save_sale_with_seller(p_company_id uuid,p_branch_id uuid,p_session_id uuid,p_mode text,
  p_items jsonb,p_payments jsonb,p_customer_id uuid,p_customer_name text,p_discount_cents bigint,
  p_surcharge_cents bigint,p_due_at date,p_request_key uuid,p_resume_id uuid,p_seller_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_seller public.salespeople%rowtype;v_existing public.sales%rowtype;v_sale public.sales%rowtype;v_id uuid;
  v_item jsonb; v_product record; v_parked record;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then
    raise exception 'sale permission denied' using errcode='42501';end if;
  if p_request_key is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid sale input'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
    and (request_key=p_request_key or completion_key=p_request_key) for update;
  if found and (p_resume_id is not null and p_resume_id<>v_existing.id) then
    raise exception 'idempotency key reused with different operation';
  end if;
  if not found and p_resume_id is not null then
    select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
      and id=p_resume_id for update;
    if not found or v_existing.status<>'suspended' then raise exception 'suspended sale unavailable'; end if;
  end if;
  if v_existing.id is not null and (v_existing.request_key=p_request_key or v_existing.completion_key=p_request_key) then
    -- Only the original cashier, session, customer and seller may replay a key.
    -- save_sale still verifies the complete stored payload before returning the receipt.
    if v_existing.operator_id is distinct from auth.uid()
      or v_existing.cash_session_id is distinct from p_session_id
      or v_existing.customer_id is distinct from p_customer_id
      or v_existing.seller_id is distinct from p_seller_id then
      raise exception 'idempotency key reused with different operation';
    end if;
    -- The canonical approval payload omits price and unit. On retries validate
    -- those optional fields against the receipt, even after a catalog change.
    if exists (
      select 1 from jsonb_array_elements(p_items) i
      where (i ? 'unit_price_cents' or i ? 'unit') and not exists (
        select 1 from public.sale_lines l where l.sale_id=v_existing.id
          and l.product_id=(i->>'product_id')::uuid
          and (not (i ? 'unit') or i->>'unit'=l.unit)
          and (not (i ? 'unit_price_cents') or (i->>'unit_price_cents')::bigint=l.unit_price_cents)
      )
    ) then raise exception 'idempotency key reused with different operation'; end if;
  else
    -- Check what was displayed, including offsetting changes with an unchanged total.
    -- Older terminals send no price. A parked line is then the last price confirmed.
    for v_item in select value from jsonb_array_elements(p_items) order by value->>'product_id' loop
      select case when v_item->>'price_basis'='wholesale' and (v_item->>'quantity')::numeric>=wholesale_from
        then wholesale_price_cents else sale_price_cents end as sale_price_cents,unit into v_product from public.products
        where company_id=p_company_id and branch_id=p_branch_id
          and id=(v_item->>'product_id')::uuid and active for share;
      if not found then raise exception 'product unavailable'; end if;
      if v_item ? 'unit' and v_item->>'unit' is distinct from v_product.unit
        then raise exception 'product unit changed'; end if;
      if v_item ? 'unit_price_cents' then
        if v_product.sale_price_cents is distinct from (v_item->>'unit_price_cents')::bigint
          then raise exception 'product price changed'; end if;
      elsif v_existing.status='suspended' and p_resume_id=v_existing.id then
        select unit_price_cents,unit into v_parked from public.sale_lines
          where sale_id=p_resume_id and product_id=(v_item->>'product_id')::uuid;
        if found and (v_product.sale_price_cents<>v_parked.unit_price_cents or v_product.unit<>v_parked.unit)
          then raise exception 'product price changed'; end if;
      end if;
    end loop;
  end if;
  -- Keep the canonical payload shared with sync_cash_draft and pre-upgrade discount approvals.
  select jsonb_agg(value-'unit_price_cents'-'unit' order by ordinality) into p_items
    from jsonb_array_elements(p_items) with ordinality;
  if p_seller_id is not null then
    select * into v_seller from public.salespeople where id=p_seller_id and company_id=p_company_id
      and branch_id=p_branch_id and (active or (v_existing.status in ('suspended','completed')
        and v_existing.seller_id=p_seller_id)) for share;
    if not found then raise exception 'seller unavailable';end if;
  end if;
  if v_existing.id is not null and v_existing.seller_id is distinct from p_seller_id and (v_existing.status<>'suspended' or v_existing.seller_id is not null)
    then raise exception 'sale seller mismatch';end if;
  if p_customer_id is not null then
    v_id:=public.save_sale_with_customer(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      p_customer_id,p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  else
    v_id:=public.save_sale(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      nullif(trim(coalesce(p_customer_name,'')),''),p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  end if;
  select * into v_sale from public.sales where id=v_id for update;
  if v_sale.seller_id is distinct from p_seller_id and v_sale.seller_id is not null
    then raise exception 'sale seller mismatch';end if;
  if p_seller_id is not null and v_sale.seller_id is null then
    update public.sales set seller_id=p_seller_id,
      seller_commission_percent=case when status='completed' then v_seller.commission_percent else 0 end,
      seller_commission_fixed_cents=case when status='completed' then v_seller.commission_fixed_cents else 0 end
    where id=v_id;
  elsif p_seller_id is not null and v_existing.id is not null and v_existing.status='suspended'
    and v_sale.status='completed' then
    update public.sales set seller_commission_percent=v_seller.commission_percent,
      seller_commission_fixed_cents=v_seller.commission_fixed_cents where id=v_id;
  end if;
  return v_id;
end; $$;

create or replace function public.default_financial_account(p_company_id uuid,p_branch_id uuid,p_kind text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_name text; v_kind text;
begin
  v_name:=case p_kind when 'cash' then 'Dinheiro' when 'voucher' then 'Vales de troca' when 'pix' then 'Pix · demonstração'
    when 'credit_card' then 'TEF crédito · demonstração' when 'debit_card' then 'TEF débito · demonstração' else 'Recebimentos manuais' end;
  v_kind:=case when p_kind='cash' then 'cash' when p_kind in ('pix','credit_card','debit_card') then 'bank' else 'other' end;
  insert into public.financial_accounts(company_id,branch_id,name,kind) values(p_company_id,p_branch_id,v_name,v_kind)
    on conflict(company_id,branch_id,name) do nothing;
  select id into v_id from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id and name=v_name and kind=v_kind and active;
  if v_id is null then raise exception 'financial account unavailable';end if;
  return v_id;
end; $$;
