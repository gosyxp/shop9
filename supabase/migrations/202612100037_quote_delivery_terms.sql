-- Delivery conditions are commercial terms, separate from the order due date.
alter table public.commercial_documents add column delivery_terms text not null default ''
  check (length(delivery_terms) <= 500);

create function public.create_quote_with_delivery(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_request_key uuid,p_seller_id uuid,p_payment_terms text,p_delivery_terms text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing uuid;v_saved text;v_terms text:=trim(coalesce(p_delivery_terms,''));
begin
  if length(v_terms)>500 then raise exception 'invalid delivery terms';end if;
  if p_request_key is null then raise exception 'invalid quote key';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select id,delivery_terms into v_existing,v_saved from public.commercial_documents
    where request_key=p_request_key for update;
  if v_existing is not null and v_saved is distinct from v_terms
    then raise exception 'idempotency key reused';end if;
  v_id:=public.create_quote_with_terms(p_company_id,p_branch_id,p_customer_id,p_valid_until,p_items,
    p_discount_cents,p_surcharge_cents,p_shipping_cents,p_notes,p_request_key,p_seller_id,p_payment_terms);
  if v_existing is null then update public.commercial_documents set delivery_terms=v_terms where id=v_id;end if;
  return v_id;
end; $$;
revoke all on function public.create_quote_with_delivery(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text,text) from public;
grant execute on function public.create_quote_with_delivery(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text,text) to authenticated;

create function public.revise_quote_with_delivery(p_quote_id uuid,p_expected_updated_at timestamptz,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_seller_id uuid,p_payment_terms text,p_delivery_terms text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_terms text:=trim(coalesce(p_delivery_terms,''));
begin
  if length(v_terms)>500 then raise exception 'invalid delivery terms';end if;
  v_id:=public.revise_quote_with_terms(p_quote_id,p_expected_updated_at,p_customer_id,p_valid_until,p_items,
    p_discount_cents,p_surcharge_cents,p_shipping_cents,p_notes,p_seller_id,p_payment_terms);
  update public.commercial_documents set delivery_terms=v_terms,updated_at=clock_timestamp() where id=v_id;
  return v_id;
end; $$;
revoke all on function public.revise_quote_with_delivery(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text,text) from public;
grant execute on function public.revise_quote_with_delivery(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text,text) to authenticated;

create function public.duplicate_quote_with_delivery(p_quote_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing uuid;v_terms text;v_saved text;
begin
  if p_request_key is null then raise exception 'invalid quote key';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select delivery_terms into v_terms from public.commercial_documents where id=p_quote_id and kind='quote';
  select id,delivery_terms into v_existing,v_saved from public.commercial_documents
    where request_key=p_request_key for update;
  if v_existing is not null and v_saved is distinct from coalesce(v_terms,'')
    then raise exception 'idempotency key reused';end if;
  v_id:=public.duplicate_quote_with_terms(p_quote_id,p_request_key);
  if v_existing is null then update public.commercial_documents set delivery_terms=coalesce(v_terms,'') where id=v_id;end if;
  return v_id;
end; $$;
revoke all on function public.duplicate_quote_with_delivery(uuid,uuid) from public;
grant execute on function public.duplicate_quote_with_delivery(uuid,uuid) to authenticated;

-- The immediate cash conversion also calls this function, so delivery terms
-- must be copied here rather than only in the UI's order action.
create or replace function public.convert_quote_to_order_with_terms(p_quote_id uuid,p_delivery_due date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_payment text;v_delivery text;
begin
  select payment_terms,delivery_terms into v_payment,v_delivery
    from public.commercial_documents where id=p_quote_id and kind='quote';
  v_id:=public.convert_quote_to_order_with_seller(p_quote_id,p_delivery_due);
  update public.commercial_documents set payment_terms=coalesce(v_payment,''),delivery_terms=coalesce(v_delivery,'')
    where id=v_id and (payment_terms is distinct from coalesce(v_payment,'')
      or delivery_terms is distinct from coalesce(v_delivery,''));
  return v_id;
end; $$;
