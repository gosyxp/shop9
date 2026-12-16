-- R19: revisions are restricted to drafts and preserve the document number.
alter table public.commercial_document_events add column details jsonb not null default '{}'::jsonb;

create function public.revise_quote(p_quote_id uuid,p_expected_updated_at timestamptz,p_customer_id uuid,
  p_valid_until date,p_items jsonb,p_discount_cents bigint,p_surcharge_cents bigint,
  p_shipping_cents bigint,p_notes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_item jsonb;v_product public.products%rowtype;
  v_qty numeric(18,4);v_discount bigint;v_base bigint;v_subtotal bigint:=0;v_total bigint;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote' for update;
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.manage')
    then raise exception 'quote revision denied' using errcode='42501';end if;
  if v_quote.status<>'draft' or p_expected_updated_at is distinct from v_quote.updated_at
    then raise exception 'quote changed; reload before editing';end if;
  if p_valid_until is null or p_valid_until<current_date or jsonb_typeof(p_items)<>'array'
    or jsonb_array_length(p_items) not between 1 and 100 or p_discount_cents is null or p_discount_cents<0
    or p_surcharge_cents is null or p_surcharge_cents<0 or p_shipping_cents is null or p_shipping_cents<0
    or length(coalesce(p_notes,''))>2000 then raise exception 'invalid quote revision';end if;
  perform 1 from public.customers where company_id=v_quote.company_id and id=p_customer_id and active;
  if not found then raise exception 'customer unavailable';end if;
  delete from public.commercial_document_lines where document_id=p_quote_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item)<>'object' then raise exception 'invalid quote line';end if;
    v_qty:=(v_item->>'quantity')::numeric;v_discount:=coalesce((v_item->>'discount_cents')::bigint,0);
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_discount<0 then raise exception 'invalid quote line';end if;
    select * into v_product from public.products where company_id=v_quote.company_id and branch_id=v_quote.branch_id
      and id=(v_item->>'product_id')::uuid and active for share;
    if not found then raise exception 'product unavailable';end if;
    v_base:=round(v_qty*v_product.sale_price_cents)::bigint;
    if v_discount>v_base then raise exception 'discount exceeds line';end if;
    insert into public.commercial_document_lines(company_id,branch_id,document_id,product_id,product_name,unit,
      quantity,unit_price_cents,discount_cents,total_cents)
    values(v_quote.company_id,v_quote.branch_id,p_quote_id,v_product.id,v_product.name,v_product.unit,
      v_qty,v_product.sale_price_cents,v_discount,v_base-v_discount);
    v_subtotal:=v_subtotal+v_base-v_discount;
  end loop;
  v_total:=v_subtotal-p_discount_cents+p_surcharge_cents+p_shipping_cents;
  if p_discount_cents>v_subtotal or v_total<=0 then raise exception 'invalid quote total';end if;
  update public.commercial_documents set customer_id=p_customer_id,valid_until=p_valid_until,
    discount_cents=p_discount_cents,surcharge_cents=p_surcharge_cents,shipping_cents=p_shipping_cents,
    total_cents=v_total,notes=coalesce(p_notes,''),updated_at=clock_timestamp() where id=p_quote_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id,details)
  values(v_quote.company_id,v_quote.branch_id,p_quote_id,'draft','draft',auth.uid(),
    jsonb_build_object('action','revised','previous_total_cents',v_quote.total_cents,'new_total_cents',v_total));
  return p_quote_id;
end; $$;
revoke all on function public.revise_quote(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text) from public;
grant execute on function public.revise_quote(uuid,timestamptz,uuid,date,jsonb,bigint,bigint,bigint,text) to authenticated;

create function public.duplicate_quote(p_quote_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_items jsonb;v_new uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote';
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.sell')
    then raise exception 'quote duplication denied' using errcode='42501';end if;
  select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,'discount_cents',discount_cents) order by id)
    into v_items from public.commercial_document_lines where document_id=p_quote_id;
  v_new:=public.create_quote(v_quote.company_id,v_quote.branch_id,v_quote.customer_id,
    greatest(current_date+7,coalesce(v_quote.valid_until,current_date+7)),v_items,v_quote.discount_cents,
    v_quote.surcharge_cents,v_quote.shipping_cents,v_quote.notes,p_request_key);
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id,details)
  select company_id,branch_id,id,'draft','draft',auth.uid(),jsonb_build_object('action','duplicated','source_quote_id',p_quote_id)
  from public.commercial_documents where id=v_new
    and not exists(select 1 from public.commercial_document_events
      where document_id=v_new and details->>'action'='duplicated');
  return v_new;
end; $$;
revoke all on function public.duplicate_quote(uuid,uuid) from public;
grant execute on function public.duplicate_quote(uuid,uuid) to authenticated;
