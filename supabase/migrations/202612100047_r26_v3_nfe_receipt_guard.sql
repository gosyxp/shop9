-- R26 V3: retain the invoice composition and keep unsupported accounting out of stock/finance.
alter table public.nfe_imports add column invoice_details jsonb;

create function public.stage_nfe_import_v3(p_company_id uuid,p_branch_id uuid,p_document jsonb,p_xml text,p_sha256 text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_details jsonb;v_item jsonb;v_key text;v_value text;
begin
  v_details:=p_document->'invoice_details';
  if jsonb_typeof(v_details)<>'object' or jsonb_typeof(v_details->'installments')<>'array'
    or jsonb_array_length(v_details->'installments')>120 then
    raise exception 'invalid invoice details';end if;
  foreach v_key in array array['freight_cents','insurance_cents','discount_cents','other_cents',
    'ipi_cents','st_cents','fcp_st_cents','import_tax_cents','returned_ipi_cents'] loop
    v_value:=v_details->>v_key;
    if v_value is null or v_value !~ '^[0-9]{1,15}$' then raise exception 'invalid invoice component';end if;
  end loop;
  for v_item in select value from jsonb_array_elements(v_details->'installments') loop
    if length(coalesce(v_item->>'number','')) not between 1 and 20
      or (v_item->>'due_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (v_item->>'amount_cents') !~ '^[0-9]{1,15}$'
      or (v_item->>'amount_cents')::bigint<=0 then
      raise exception 'invalid invoice installment';end if;
  end loop;
  v_id:=public.stage_nfe_import(p_company_id,p_branch_id,p_document,p_xml,p_sha256);
  update public.nfe_imports set invoice_details=v_details where id=v_id and status='staged'
    and (invoice_details is null or invoice_details=v_details);
  if not found then raise exception 'staged invoice details differ';end if;
  return v_id;
end; $$;
revoke all on function public.stage_nfe_import_v3(uuid,uuid,jsonb,text,text) from public;
grant execute on function public.stage_nfe_import_v3(uuid,uuid,jsonb,text,text) to authenticated;
revoke execute on function public.stage_nfe_import(uuid,uuid,jsonb,text,text) from authenticated;

create or replace function public.guard_nfe_receipt_totals() returns trigger
language plpgsql set search_path='' as $$
declare v_details jsonb;
begin
  if old.status='staged' and new.status='imported' then
    v_details:=new.invoice_details;
    if v_details is null then raise exception 'NF-e must be prepared with current reader';end if;
    if new.invoice_total_cents<>coalesce(new.product_total_cents,
      (select sum(total_cents) from public.nfe_import_lines where import_id=new.id))
      or exists(select 1 from public.nfe_import_lines where import_id=new.id
        and total_cents<>round(quantity*unit_cost_cents)::bigint)
      then raise exception 'NF-e totals require allocation before receipt';end if;
    if jsonb_array_length(v_details->'installments')>0 or
      coalesce((v_details->>'freight_cents')::bigint,0)<>0 or
      coalesce((v_details->>'insurance_cents')::bigint,0)<>0 or
      coalesce((v_details->>'discount_cents')::bigint,0)<>0 or
      coalesce((v_details->>'other_cents')::bigint,0)<>0 or
      coalesce((v_details->>'ipi_cents')::bigint,0)<>0 or
      coalesce((v_details->>'st_cents')::bigint,0)<>0 or
      coalesce((v_details->>'fcp_st_cents')::bigint,0)<>0 or
      coalesce((v_details->>'import_tax_cents')::bigint,0)<>0 or
      coalesce((v_details->>'returned_ipi_cents')::bigint,0)<>0
      then raise exception 'NF-e components require allocation before receipt';end if;
    if exists(select 1 from public.nfe_import_lines l join public.products p on p.id=l.resolved_product_id
      where l.import_id=new.id and upper(trim(l.unit))<>upper(trim(p.unit)))
      then raise exception 'NF-e unit conversion required before receipt';end if;
  end if;
  return new;
end; $$;
