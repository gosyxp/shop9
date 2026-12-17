-- A confirmation must describe the exact document and lines the manager saw.
-- Return the timestamp as text: both pg and the browser truncate Date to milliseconds.
create function public.commercial_document_detail(
  p_company_id uuid, p_branch_id uuid, p_document_id uuid, p_kind text
) returns jsonb language sql stable security invoker set search_path='' as $$
  select (to_jsonb(d) - 'request_key' - 'request_payload') || jsonb_build_object(
    'updated_at', to_char(d.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'customer', (select to_jsonb(c) from public.commercial_customer_summary(d.id) c),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.id)
      from public.commercial_document_lines l where l.document_id=d.id), '[]'::jsonb)
  )
  from public.commercial_documents d
  where d.company_id=p_company_id and d.branch_id=p_branch_id and d.id=p_document_id and d.kind=p_kind;
$$;
revoke all on function public.commercial_document_detail(uuid,uuid,uuid,text) from public;
grant execute on function public.commercial_document_detail(uuid,uuid,uuid,text) to authenticated;

-- Keep the lock across the version check and the existing business operation.
create function public.manage_commercial_document(
  p_company_id uuid, p_branch_id uuid, p_document_id uuid, p_kind text, p_expected_updated_at timestamptz,
  p_action text, p_session_id uuid default null, p_delivery_due date default null
) returns uuid language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
  v_doc public.commercial_documents%rowtype;
begin
  if auth.uid() is null or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'commercial action denied' using errcode='42501';
  end if;
  select * into v_doc from public.commercial_documents where id=p_document_id and kind=p_kind
    and company_id=p_company_id and branch_id=p_branch_id for update;
  if not found or v_doc.updated_at is distinct from p_expected_updated_at then
    raise exception 'commercial document changed';
  end if;
  perform set_config('TimeZone',public.company_timezone(p_company_id),true);
  if p_kind='quote' then
    if p_action='sell' then
      return public.convert_quote_to_cash_sale_with_seller(v_doc.id,p_session_id);
    elsif p_action='order' then
      return public.convert_quote_to_order_with_terms(v_doc.id,p_delivery_due);
    elsif p_action in ('sent','approved','rejected','cancelled','expired') then
      if p_action in ('approved','sent') and v_doc.valid_until<current_date then
        raise exception 'quote unavailable for conversion';
      end if;
      return public.transition_quote(v_doc.id,p_action);
    end if;
  elsif p_kind='order' then
    if p_action='sell' then
      return public.convert_order_to_cash_sale_with_seller(v_doc.id,p_session_id);
    elsif p_action in ('confirmed','picking','ready','delivered','cancelled') then
      return public.transition_order(v_doc.id,p_action);
    end if;
  end if;
  raise exception 'invalid commercial action';
end; $$;
revoke all on function public.manage_commercial_document(uuid,uuid,uuid,text,timestamptz,text,uuid,date) from public;
grant execute on function public.manage_commercial_document(uuid,uuid,uuid,text,timestamptz,text,uuid,date) to authenticated;

-- The old two-argument RPC remains safe for older clients. A previous conversion
-- is either a completed receipt (retry) or a separate order that must be reviewed.
create or replace function public.convert_quote_to_cash_sale_with_seller(p_quote_id uuid,p_session_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_quote public.commercial_documents%rowtype;
  v_order_id uuid;
  v_sale_id uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote' for update;
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.manage')
    then raise exception 'quote sale conversion denied' using errcode='42501'; end if;
  if v_quote.status='converted' then
    select sale_id into v_sale_id from public.commercial_documents
      where source_quote_id=p_quote_id and kind='order' and status='converted' for update;
    if v_sale_id is not null then return v_sale_id; end if;
    raise exception 'quote already converted to order';
  end if;
  if v_quote.status<>'approved' or v_quote.valid_until<current_date
    then raise exception 'quote unavailable for sale'; end if;
  v_order_id:=public.convert_quote_to_order_with_terms(p_quote_id,current_date);
  perform public.transition_order(v_order_id,'confirmed');
  return public.convert_order_to_cash_sale_with_seller(v_order_id,p_session_id);
end; $$;

-- Compare every line while holding product locks. Equal totals can hide
-- offsetting price changes, which would affect partial returns.
create or replace function public.convert_order_to_cash_sale(p_order_id uuid,p_session_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_order public.commercial_documents%rowtype;
  v_items jsonb;
  v_sale uuid;
  v_total bigint;
  v_line record;
begin
  select * into v_order from public.commercial_documents where id=p_order_id and kind='order' for update;
  if not found or not public.has_pos_permission(v_order.company_id,v_order.branch_id,'pos.manage')
    then raise exception 'sale conversion denied' using errcode='42501'; end if;
  if v_order.status='converted' then return v_order.sale_id; end if;
  if v_order.status not in ('confirmed','picking','ready','delivered')
    then raise exception 'order unavailable for sale'; end if;
  for v_line in
    select p.sale_price_cents, p.unit, l.unit_price_cents, l.unit as order_unit
    from public.commercial_document_lines l join public.products p on p.id=l.product_id
    where l.document_id=p_order_id order by p.id for share of p
  loop
    if v_line.sale_price_cents is distinct from v_line.unit_price_cents or v_line.unit<>v_line.order_unit then
      raise exception 'product prices changed; review order before sale';
    end if;
  end loop;
  select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,
      'discount_cents',discount_cents) order by id)
    into v_items from public.commercial_document_lines where document_id=p_order_id;
  v_sale:=public.save_sale_with_customer(v_order.company_id,v_order.branch_id,p_session_id,'complete',v_items,
    jsonb_build_array(jsonb_build_object('method','cash','amount_cents',v_order.total_cents)),
    v_order.customer_id,v_order.discount_cents,v_order.surcharge_cents+v_order.shipping_cents,null,v_order.id,null);
  select total_cents into v_total from public.sales where id=v_sale;
  if v_total is distinct from v_order.total_cents then raise exception 'product prices changed; review order before sale'; end if;
  update public.commercial_documents set status='converted',sale_id=v_sale,updated_at=now() where id=p_order_id;
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id)
  values(v_order.company_id,v_order.branch_id,v_order.id,v_order.status,'converted',auth.uid());
  return v_sale;
end; $$;
