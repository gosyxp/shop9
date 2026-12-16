-- A direct commercial order is pending until management confirms it. Creating
-- it does not reserve or debit stock, create income, or collect a payment.
create function public.create_direct_order(p_company_id uuid,p_branch_id uuid,p_customer_id uuid,
  p_delivery_due date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,p_shipping_cents bigint,
  p_notes text,p_request_key uuid,p_seller_id uuid,p_payment_terms text,p_delivery_terms text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing public.commercial_documents%rowtype;v_item jsonb;v_product public.products%rowtype;
  v_payload jsonb;v_qty numeric(18,4);v_discount bigint;v_base bigint;v_subtotal bigint:=0;
  v_payment text:=trim(coalesce(p_payment_terms,''));v_delivery text:=trim(coalesce(p_delivery_terms,''));
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell')
    then raise exception 'order permission denied' using errcode='42501';end if;
  if p_request_key is null or p_delivery_due is null or p_delivery_due<current_date
    or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 100
    or p_discount_cents is null or p_discount_cents<0 or p_surcharge_cents is null or p_surcharge_cents<0
    or p_shipping_cents is null or p_shipping_cents<0 or length(coalesce(p_notes,''))>2000
    or length(v_payment)>500 or length(v_delivery)>500
    then raise exception 'invalid order';end if;
  perform 1 from public.customers where company_id=p_company_id and id=p_customer_id and active;
  if not found then raise exception 'customer unavailable';end if;
  if p_seller_id is not null and not exists(select 1 from public.salespeople
    where id=p_seller_id and company_id=p_company_id and branch_id=p_branch_id and active)
    then raise exception 'seller unavailable';end if;
  v_payload:=jsonb_build_object('customer',p_customer_id,'delivery_due',p_delivery_due,'items',p_items,
    'discount',p_discount_cents,'surcharge',p_surcharge_cents,'shipping',p_shipping_cents,
    'notes',coalesce(p_notes,''),'seller',p_seller_id,'payment',v_payment,'delivery',v_delivery);
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select * into v_existing from public.commercial_documents where request_key=p_request_key for update;
  if found then
    if v_existing.company_id=p_company_id and v_existing.branch_id=p_branch_id
      and v_existing.kind='order' and v_existing.source_quote_id is null
      and v_existing.request_payload=v_payload and v_existing.created_by=auth.uid()
      then return v_existing.id;end if;
    raise exception 'idempotency key reused';
  end if;
  insert into public.commercial_documents(company_id,branch_id,kind,status,customer_id,delivery_due,
    discount_cents,surcharge_cents,shipping_cents,total_cents,notes,request_key,request_payload,
    created_by,seller_id,payment_terms,delivery_terms)
  values(p_company_id,p_branch_id,'order','pending',p_customer_id,p_delivery_due,p_discount_cents,
    p_surcharge_cents,p_shipping_cents,1,coalesce(p_notes,''),p_request_key,v_payload,
    auth.uid(),p_seller_id,v_payment,v_delivery) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item)<>'object' then raise exception 'invalid order line';end if;
    v_qty:=(v_item->>'quantity')::numeric;
    v_discount:=coalesce((v_item->>'discount_cents')::bigint,0);
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_discount<0
      then raise exception 'invalid order line';end if;
    select * into v_product from public.products where company_id=p_company_id and branch_id=p_branch_id
      and id=(v_item->>'product_id')::uuid and active for share;
    if not found then raise exception 'product unavailable';end if;
    v_base:=round(v_qty*v_product.sale_price_cents)::bigint;
    if v_discount>v_base then raise exception 'discount exceeds line';end if;
    insert into public.commercial_document_lines(company_id,branch_id,document_id,product_id,product_name,unit,
      quantity,unit_price_cents,discount_cents,total_cents)
    values(p_company_id,p_branch_id,v_id,v_product.id,v_product.name,v_product.unit,v_qty,v_product.sale_price_cents,
      v_discount,v_base-v_discount);
    v_subtotal:=v_subtotal+v_base-v_discount;
  end loop;
  if p_discount_cents>v_subtotal or v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents<=0
    then raise exception 'invalid order total';end if;
  update public.commercial_documents set total_cents=v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents
    where id=v_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,to_status,actor_id)
  values(p_company_id,p_branch_id,v_id,'pending',auth.uid());
  return v_id;
end; $$;
revoke all on function public.create_direct_order(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text,text) from public;
grant execute on function public.create_direct_order(uuid,uuid,uuid,date,jsonb,bigint,bigint,bigint,text,uuid,uuid,text,text) to authenticated;
