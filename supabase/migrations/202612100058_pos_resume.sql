-- Keep suspended customers, prices and retry identities consistent.
create or replace function public.attach_customer_context()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_customer uuid; v_text text;
begin
  v_text:=nullif(current_setting('tr_control.customer_id',true),'');
  -- Resuming without a customer used to change just the display name, leaving the
  -- previous account on the receipt and in the financial ledger.
  if tg_op='UPDATE' and old.customer_id is not null and old.customer_id is distinct from v_text::uuid
    then raise exception 'customer cannot change on suspended sale'; end if;
  if v_text is null then return new; end if;
  v_customer:=v_text::uuid;
  perform 1 from public.customers where id=v_customer and company_id=new.company_id and active;
  if not found then raise exception 'customer unavailable'; end if;
  new.customer_id:=v_customer;
  return new;
end; $$;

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
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
    and (request_key=p_request_key or completion_key=p_request_key) for update;
  if found then
    -- A lost response must be recoverable after a rename or deactivation. Keep
    -- the original customer's identity and the name used on that exact receipt.
    if v_existing.customer_id is distinct from p_customer_id then raise exception 'sale customer mismatch'; end if;
    if v_existing.operator_id is distinct from auth.uid() or v_existing.cash_session_id is distinct from p_session_id
      or (p_resume_id is not null and p_resume_id<>v_existing.id) then
      raise exception 'idempotency key reused with different operation';
    end if;
    return public.save_sale(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      (case when v_existing.request_key=p_request_key then v_existing.request_payload
        else v_existing.completion_payload end)->>'customer',
      p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  end if;
  if p_resume_id is not null then
    select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
      and id=p_resume_id for update;
    if not found or v_existing.status<>'suspended' then raise exception 'suspended sale unavailable'; end if;
    if v_existing.customer_id is not null and v_existing.customer_id<>p_customer_id then
      raise exception 'sale customer mismatch'; end if;
  end if;
  select * into v_customer from public.customers where id=p_customer_id
    and company_id=p_company_id and active for update;
  if not found then raise exception 'customer unavailable'; end if;
  if p_mode='complete' then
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
      select sale_price_cents,unit into v_product from public.products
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
