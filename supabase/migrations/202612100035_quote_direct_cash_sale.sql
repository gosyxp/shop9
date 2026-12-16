-- An approved quote may be collected immediately in cash. The existing sale
-- function performs the final price, stock, cash-session and finance checks.
-- PostgreSQL rolls the order conversion back if any of those checks fail.
alter table public.commercial_documents add column payment_terms text not null default ''
  check(length(payment_terms)<=500);

create function public.create_quote_with_terms(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_request_key uuid,p_seller_id uuid,p_payment_terms text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing uuid;v_terms text:=trim(coalesce(p_payment_terms,''));v_saved_terms text;
begin
  if length(v_terms)>500 then raise exception 'invalid payment terms';end if;
  if p_request_key is null then raise exception 'invalid quote key';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select id,payment_terms into v_existing,v_saved_terms from public.commercial_documents
    where request_key=p_request_key for update;
  if v_existing is not null and v_saved_terms is distinct from v_terms
    then raise exception 'idempotency key reused';end if;
  v_id:=public.create_quote_with_seller(p_company_id,p_branch_id,p_customer_id,p_valid_until,p_items,
    p_discount_cents,p_surcharge_cents,p_shipping_cents,p_notes,p_request_key,p_seller_id);
  if v_existing is null then update public.commercial_documents set payment_terms=v_terms where id=v_id;end if;
  return v_id;
end; $$;
revoke all on function public.create_quote_with_terms(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text) from public;
grant execute on function public.create_quote_with_terms(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text) to authenticated;

create function public.revise_quote_with_terms(p_quote_id uuid,p_expected_updated_at timestamptz,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_seller_id uuid,p_payment_terms text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_terms text:=trim(coalesce(p_payment_terms,''));
begin
  if length(v_terms)>500 then raise exception 'invalid payment terms';end if;
  v_id:=public.revise_quote_with_seller(p_quote_id,p_expected_updated_at,p_customer_id,p_valid_until,p_items,
    p_discount_cents,p_surcharge_cents,p_shipping_cents,p_notes,p_seller_id);
  update public.commercial_documents set payment_terms=v_terms,updated_at=clock_timestamp() where id=v_id;
  return v_id;
end; $$;
revoke all on function public.revise_quote_with_terms(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text) from public;
grant execute on function public.revise_quote_with_terms(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text) to authenticated;

create function public.duplicate_quote_with_terms(p_quote_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing uuid;v_terms text;v_saved_terms text;
begin
  if p_request_key is null then raise exception 'invalid quote key';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select payment_terms into v_terms from public.commercial_documents where id=p_quote_id and kind='quote';
  select id,payment_terms into v_existing,v_saved_terms from public.commercial_documents
    where request_key=p_request_key for update;
  if v_existing is not null and v_saved_terms is distinct from v_terms
    then raise exception 'idempotency key reused';end if;
  v_id:=public.duplicate_quote_with_seller(p_quote_id,p_request_key);
  if v_existing is null then update public.commercial_documents set payment_terms=v_terms where id=v_id;end if;
  return v_id;
end; $$;
revoke all on function public.duplicate_quote_with_terms(uuid,uuid) from public;
grant execute on function public.duplicate_quote_with_terms(uuid,uuid) to authenticated;

create function public.convert_quote_to_order_with_terms(p_quote_id uuid,p_delivery_due date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_terms text;
begin
  select payment_terms into v_terms from public.commercial_documents where id=p_quote_id and kind='quote';
  v_id:=public.convert_quote_to_order_with_seller(p_quote_id,p_delivery_due);
  update public.commercial_documents set payment_terms=v_terms where id=v_id and payment_terms is distinct from v_terms;
  return v_id;
end; $$;
revoke all on function public.convert_quote_to_order_with_terms(uuid,date) from public;
grant execute on function public.convert_quote_to_order_with_terms(uuid,date) to authenticated;

create function public.quote_customer_summary(p_quote_id uuid)
returns table(name text,tax_id text,phone text)
language plpgsql stable security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote';
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.read')
    then raise exception 'quote customer access denied' using errcode='42501';end if;
  return query select c.name,c.tax_id,c.phone from public.customers c
    where c.company_id=v_quote.company_id and c.id=v_quote.customer_id;
end; $$;
revoke all on function public.quote_customer_summary(uuid) from public;
grant execute on function public.quote_customer_summary(uuid) to authenticated;

create function public.convert_quote_to_cash_sale_with_seller(p_quote_id uuid,p_session_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_order public.commercial_documents%rowtype;v_order_id uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote' for update;
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.manage')
    then raise exception 'quote sale conversion denied' using errcode='42501';end if;
  if v_quote.status='converted' then
    select * into v_order from public.commercial_documents where source_quote_id=p_quote_id and kind='order' for update;
    if not found then raise exception 'converted quote missing order';end if;
  else
    if v_quote.status<>'approved' or v_quote.valid_until<current_date
      then raise exception 'quote unavailable for sale';end if;
    v_order_id:=public.convert_quote_to_order_with_terms(p_quote_id,current_date);
    select * into v_order from public.commercial_documents where id=v_order_id for update;
  end if;
  if v_order.status='converted' then return v_order.sale_id;end if;
  if v_order.status='pending' then
    perform public.transition_order(v_order.id,'confirmed');
  elsif v_order.status not in ('confirmed','picking','ready','delivered') then
    raise exception 'order unavailable for sale';
  end if;
  return public.convert_order_to_cash_sale_with_seller(v_order.id,p_session_id);
end; $$;
revoke all on function public.convert_quote_to_cash_sale_with_seller(uuid,uuid) from public;
grant execute on function public.convert_quote_to_cash_sale_with_seller(uuid,uuid) to authenticated;
