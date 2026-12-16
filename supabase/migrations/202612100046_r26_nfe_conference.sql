-- R26: stage valid invoices with header adjustments and high-precision unit prices.
-- The existing receipt flow can account only for the exact sum of item receipts;
-- adjusted invoices remain staged until an allocation workflow is implemented.
alter table public.nfe_imports add column product_total_cents bigint check(product_total_cents>0);
alter table public.nfe_import_lines
  add column icms_cents bigint not null default 0 check(icms_cents>=0),
  add column ipi_cents bigint not null default 0 check(ipi_cents>=0),
  add column pis_cents bigint not null default 0 check(pis_cents>=0),
  add column cofins_cents bigint not null default 0 check(cofins_cents>=0);

create or replace function public.stage_nfe_import(p_company_id uuid,p_branch_id uuid,p_document jsonb,p_xml text,p_sha256 text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing public.nfe_imports%rowtype;v_item jsonb;v_product uuid;v_supplier uuid;
  v_count integer:=0;v_total bigint:=0;v_qty numeric(18,4);v_cost bigint;v_amount bigint;v_raw numeric;
  v_key text;p_name text;p_tax text;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'XML import permission denied' using errcode='42501';end if;
  v_key:=p_document->>'access_key';p_name:=p_document->>'supplier_name';p_tax:=p_document->>'supplier_tax_id';
  if p_xml is null or octet_length(p_xml)>1048576 or octet_length(p_xml)<100
    or p_sha256 is null or p_sha256<>encode(public.digest(convert_to(p_xml,'UTF8'),'sha256'),'hex')
    or v_key !~ '^[0-9]{44}$' or p_tax !~ '^[0-9]{14}$'
    or length(trim(coalesce(p_name,''))) not between 2 and 160
    or jsonb_typeof(p_document->'items')<>'array' or jsonb_array_length(p_document->'items') not between 1 and 150
    or (p_document->>'invoice_total_cents')::bigint<=0
    or (p_document->>'product_total_cents')::bigint<=0
    then raise exception 'invalid XML import';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_key,0));
  select * into v_existing from public.nfe_imports where company_id=p_company_id and access_key=v_key;
  if found then
    if v_existing.branch_id=p_branch_id and v_existing.xml_sha256=p_sha256 and v_existing.status='staged'
      then return v_existing.id;end if;
    raise exception 'NF-e key already imported or differs from staged XML';
  end if;
  insert into public.nfe_imports(company_id,branch_id,access_key,supplier_name,supplier_tax_id,
    invoice_number,issued_at,invoice_total_cents,product_total_cents,original_xml,xml_sha256,uploaded_by)
  values(p_company_id,p_branch_id,v_key,trim(p_name),p_tax,p_document->>'invoice_number',
    p_document->>'issued_at',(p_document->>'invoice_total_cents')::bigint,
    (p_document->>'product_total_cents')::bigint,p_xml,p_sha256,auth.uid())
  returning id into v_id;
  select id into v_supplier from public.suppliers where company_id=p_company_id and tax_id=p_tax limit 1;
  for v_item in select value from jsonb_array_elements(p_document->'items') loop
    v_qty:=(v_item->>'quantity')::numeric;v_cost:=(v_item->>'unit_cost_cents')::bigint;
    v_amount:=(v_item->>'total_cents')::bigint;v_raw:=(v_item->>'unit_cost_raw')::numeric;
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_cost is null or v_cost<=0
      or v_amount is null or v_amount<=0 or v_raw is null or v_raw<=0
      or abs(v_amount-round(v_qty*v_raw*100)::bigint)>2
      or v_cost<>round(v_raw*100)::bigint
      or length(coalesce(v_item->>'supplier_code','')) not between 1 and 60
      or length(coalesce(v_item->>'name','')) not between 2 and 160
      or length(coalesce(v_item->>'unit','')) not between 1 and 12
      or ((v_item->>'ncm') is not null and (v_item->>'ncm')<>'' and (v_item->>'ncm') !~ '^[0-9]{8}$')
      or coalesce((v_item->>'icms_cents')::bigint,-1)<0
      or coalesce((v_item->>'ipi_cents')::bigint,-1)<0
      or coalesce((v_item->>'pis_cents')::bigint,-1)<0
      or coalesce((v_item->>'cofins_cents')::bigint,-1)<0
      then raise exception 'invalid XML line';end if;
    v_product:=null;
    if v_supplier is not null then
      select product_id into v_product from public.nfe_supplier_product_links
        where company_id=p_company_id and branch_id=p_branch_id and supplier_id=v_supplier
        and supplier_code=v_item->>'supplier_code';
    end if;
    if v_product is null and coalesce(v_item->>'barcode','')<>'' then
      select id into v_product from public.products where company_id=p_company_id and branch_id=p_branch_id
        and barcode=v_item->>'barcode' and active limit 1;
    end if;
    if v_product is null then
      select id into v_product from public.products where company_id=p_company_id and branch_id=p_branch_id
        and (sku=v_item->>'supplier_code' or internal_code=v_item->>'supplier_code') and active limit 1;
    end if;
    insert into public.nfe_import_lines(company_id,branch_id,import_id,number,supplier_code,name,barcode,unit,ncm,
      quantity,unit_cost_cents,total_cents,suggested_product_id,icms_cents,ipi_cents,pis_cents,cofins_cents)
    values(p_company_id,p_branch_id,v_id,(v_item->>'number')::int,v_item->>'supplier_code',
      v_item->>'name',nullif(v_item->>'barcode',''),v_item->>'unit',nullif(v_item->>'ncm',''),
      v_qty,v_cost,v_amount,v_product,(v_item->>'icms_cents')::bigint,(v_item->>'ipi_cents')::bigint,
      (v_item->>'pis_cents')::bigint,(v_item->>'cofins_cents')::bigint);
    v_count:=v_count+1;v_total:=v_total+v_amount;
  end loop;
  if v_count<>jsonb_array_length(p_document->'items') or v_total<>(p_document->>'product_total_cents')::bigint
    then raise exception 'product total differs from item totals';end if;
  return v_id;
end; $$;

create function public.guard_nfe_receipt_totals() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status='staged' and new.status='imported' then
    if new.invoice_total_cents<>coalesce(new.product_total_cents,
      (select sum(total_cents) from public.nfe_import_lines where import_id=new.id))
      or exists(select 1 from public.nfe_import_lines where import_id=new.id
        and total_cents<>round(quantity*unit_cost_cents)::bigint)
      then raise exception 'NF-e totals require allocation before receipt';end if;
  end if;
  return new;
end; $$;
create trigger guard_nfe_receipt_totals before update of status on public.nfe_imports
  for each row execute function public.guard_nfe_receipt_totals();
