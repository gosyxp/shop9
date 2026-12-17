-- Pending orders can be corrected before confirmation. Keep the same number,
-- quote link and original creation key. No sale, payment or stock movement.
create function public.revise_pending_order(
  p_company_id uuid,p_branch_id uuid,p_order_id uuid,p_expected_updated_at timestamptz,
  p_customer_id uuid,p_delivery_due date,p_items jsonb,p_discount_cents bigint,
  p_surcharge_cents bigint,p_shipping_cents bigint,p_notes text,p_seller_id uuid,
  p_payment_terms text,p_delivery_terms text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_order public.commercial_documents%rowtype;
  v_product public.products%rowtype;
  v_item record;
  v_amount bigint;
  v_subtotal bigint:=0;
  v_total bigint;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'order revision denied' using errcode='42501'; end if;
  select * into v_order from public.commercial_documents where id=p_order_id
    and company_id=p_company_id and branch_id=p_branch_id and kind='order' for update;
  if not found or v_order.status<>'pending' or v_order.updated_at is distinct from p_expected_updated_at
    then raise exception 'order changed; reload before editing'; end if;
  if p_delivery_due is null or p_delivery_due<current_date or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 100
    or coalesce(p_discount_cents,-1)<0 or coalesce(p_shipping_cents,-1)<0 or coalesce(p_surcharge_cents,-1)<0
    then raise exception 'invalid order revision'; end if;
  perform 1 from public.customers where company_id=p_company_id and id=p_customer_id and active for share;
  if not found then raise exception 'customer unavailable'; end if;
  if p_seller_id is not null then
    perform 1 from public.salespeople where id=p_seller_id and company_id=p_company_id
      and branch_id=p_branch_id and active for share;
    if not found then raise exception 'seller unavailable'; end if;
  end if;

  delete from public.commercial_document_lines where document_id=p_order_id;
  for v_item in select * from jsonb_to_recordset(p_items)
    as item(product_id uuid,quantity numeric,discount_cents bigint) loop
    if v_item.quantity is null or v_item.quantity<=0 or v_item.quantity>999999
      or v_item.quantity<>round(v_item.quantity,4) or coalesce(v_item.discount_cents,-1)<0
      then raise exception 'invalid order line'; end if;
    select * into v_product from public.products where id=v_item.product_id
      and company_id=p_company_id and branch_id=p_branch_id and active for share;
    if not found then raise exception 'product unavailable'; end if;
    v_amount:=round(v_item.quantity*v_product.sale_price_cents)::bigint-v_item.discount_cents;
    if v_amount<0 then raise exception 'discount exceeds line'; end if;
    insert into public.commercial_document_lines(company_id,branch_id,document_id,product_id,
      product_name,unit,quantity,unit_price_cents,discount_cents,total_cents)
    values(p_company_id,p_branch_id,p_order_id,v_product.id,v_product.name,v_product.unit,
      v_item.quantity,v_product.sale_price_cents,v_item.discount_cents,v_amount);
    v_subtotal:=v_subtotal+v_amount;
  end loop;
  v_total:=v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents;
  if p_discount_cents>v_subtotal or v_total<=0 then raise exception 'invalid order total'; end if;
  update public.commercial_documents set customer_id=p_customer_id,seller_id=p_seller_id,
    delivery_due=p_delivery_due,discount_cents=p_discount_cents,surcharge_cents=p_surcharge_cents,
    shipping_cents=p_shipping_cents,total_cents=v_total,notes=coalesce(p_notes,''),
    payment_terms=trim(coalesce(p_payment_terms,'')),delivery_terms=trim(coalesce(p_delivery_terms,'')),
    updated_at=greatest(clock_timestamp(),v_order.updated_at+interval '1 microsecond')
    where id=p_order_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id,details)
    values(p_company_id,p_branch_id,p_order_id,'pending','pending',auth.uid(),
      jsonb_build_object('action','revised','previous_total_cents',v_order.total_cents,'new_total_cents',v_total));
  return p_order_id;
end; $$;
revoke all on function public.revise_pending_order(uuid,uuid,uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text,text) from public;
grant execute on function public.revise_pending_order(uuid,uuid,uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,text,text) to authenticated;

-- Repeating a conversion must not overwrite terms that were later revised.
create or replace function public.convert_quote_to_order_with_terms(p_quote_id uuid,p_delivery_due date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype; v_id uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote' for update;
  if v_quote.status='converted' then
    return public.convert_quote_to_order(p_quote_id,p_delivery_due);
  end if;
  v_id:=public.convert_quote_to_order_with_seller(p_quote_id,p_delivery_due);
  update public.commercial_documents set payment_terms=v_quote.payment_terms,delivery_terms=v_quote.delivery_terms
    where id=v_id;
  return v_id;
end; $$;
