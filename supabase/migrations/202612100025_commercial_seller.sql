-- R19: seller follows quote -> order -> cash sale without changing the journal twice.
alter table public.commercial_documents add column seller_id uuid,
  add constraint commercial_document_seller_scope_fk foreign key(company_id,branch_id,seller_id)
    references public.salespeople(company_id,branch_id,id);

create function public.create_quote_with_seller(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_request_key uuid,p_seller_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_current uuid;
begin
  if p_seller_id is not null and not exists(select 1 from public.salespeople where id=p_seller_id
    and company_id=p_company_id and branch_id=p_branch_id and active) then raise exception 'seller unavailable';end if;
  v_id:=public.create_quote(p_company_id,p_branch_id,p_customer_id,p_valid_until,p_items,p_discount_cents,
    p_surcharge_cents,p_shipping_cents,p_notes,p_request_key);
  select seller_id into v_current from public.commercial_documents where id=v_id for update;
  if v_current is not null and v_current is distinct from p_seller_id then raise exception 'quote seller mismatch';end if;
  if v_current is null and p_seller_id is not null then
    update public.commercial_documents set seller_id=p_seller_id where id=v_id;
  end if;
  return v_id;
end; $$;
revoke all on function public.create_quote_with_seller(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid) from public;
grant execute on function public.create_quote_with_seller(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid) to authenticated;

create function public.revise_quote_with_seller(p_quote_id uuid,p_expected_updated_at timestamptz,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_seller_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_id uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote';
  if not found then raise exception 'quote unavailable';end if;
  if p_seller_id is not null and not exists(select 1 from public.salespeople where id=p_seller_id
    and company_id=v_quote.company_id and branch_id=v_quote.branch_id
    and (active or (v_quote.status='draft' and v_quote.seller_id=p_seller_id)))
    then raise exception 'seller unavailable';end if;
  v_id:=public.revise_quote(p_quote_id,p_expected_updated_at,p_customer_id,p_valid_until,p_items,
    p_discount_cents,p_surcharge_cents,p_shipping_cents,p_notes);
  update public.commercial_documents set seller_id=p_seller_id where id=v_id;
  return v_id;
end; $$;
revoke all on function public.revise_quote_with_seller(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid) from public;
grant execute on function public.revise_quote_with_seller(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid) to authenticated;

create function public.duplicate_quote_with_seller(p_quote_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_seller uuid;v_new uuid;v_current uuid;
begin
  select seller_id into v_seller from public.commercial_documents where id=p_quote_id and kind='quote';
  if v_seller is not null and not exists(select 1 from public.salespeople where id=v_seller and active)
    then raise exception 'seller unavailable';end if;
  v_new:=public.duplicate_quote(p_quote_id,p_request_key);
  select seller_id into v_current from public.commercial_documents where id=v_new for update;
  if v_current is not null and v_current is distinct from v_seller then raise exception 'quote seller mismatch';end if;
  if v_current is null and v_seller is not null then
    update public.commercial_documents set seller_id=v_seller where id=v_new;
  end if;
  return v_new;
end; $$;
revoke all on function public.duplicate_quote_with_seller(uuid,uuid) from public;
grant execute on function public.duplicate_quote_with_seller(uuid,uuid) to authenticated;

create function public.convert_quote_to_order_with_seller(p_quote_id uuid,p_delivery_due date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_seller uuid;v_order uuid;v_current uuid;
begin
  select seller_id into v_seller from public.commercial_documents where id=p_quote_id and kind='quote';
  v_order:=public.convert_quote_to_order(p_quote_id,p_delivery_due);
  select seller_id into v_current from public.commercial_documents where id=v_order for update;
  if v_current is not null and v_current is distinct from v_seller then raise exception 'order seller mismatch';end if;
  if v_current is null and v_seller is not null then
    update public.commercial_documents set seller_id=v_seller where id=v_order;
  end if;
  return v_order;
end; $$;
revoke all on function public.convert_quote_to_order_with_seller(uuid,date) from public;
grant execute on function public.convert_quote_to_order_with_seller(uuid,date) to authenticated;

create function public.convert_order_to_cash_sale_with_seller(p_order_id uuid,p_session_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_order public.commercial_documents%rowtype;v_seller public.salespeople%rowtype;v_sale public.sales%rowtype;v_id uuid;
begin
  select * into v_order from public.commercial_documents where id=p_order_id and kind='order';
  if not found then raise exception 'order unavailable';end if;
  if v_order.seller_id is not null then
    select * into v_seller from public.salespeople where id=v_order.seller_id and company_id=v_order.company_id
      and branch_id=v_order.branch_id for share;
    if not found then raise exception 'seller unavailable';end if;
  end if;
  v_id:=public.convert_order_to_cash_sale(p_order_id,p_session_id);
  select * into v_sale from public.sales where id=v_id for update;
  if v_sale.seller_id is distinct from v_order.seller_id and v_sale.seller_id is not null
    then raise exception 'sale seller mismatch';end if;
  if v_sale.seller_id is null and v_order.seller_id is not null then
    update public.sales set seller_id=v_order.seller_id,seller_commission_percent=v_seller.commission_percent,
      seller_commission_fixed_cents=v_seller.commission_fixed_cents where id=v_id;
  end if;
  return v_id;
end; $$;
revoke all on function public.convert_order_to_cash_sale_with_seller(uuid,uuid) from public;
grant execute on function public.convert_order_to_cash_sale_with_seller(uuid,uuid) to authenticated;
