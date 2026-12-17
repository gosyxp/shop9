-- Preserve already posted invoices. Old staged XML can be resubmitted with
-- the same hash and key to add the verified recipient without a second receipt.
alter table public.nfe_imports add column recipient_tax_id text
  check(recipient_tax_id is null or public.is_valid_tax_id(recipient_tax_id));
create index suppliers_tax_lookup on public.suppliers(company_id,tax_id) where tax_id is not null;

create function public.check_nfe_identity(p_company uuid,p_branch uuid,p_recipient text,
  p_supplier text,p_key text,p_xml text)
returns void language plpgsql set search_path='' as $$
declare
  v_registered text;v_branch_tax text;v_xml xml;v_info xml[];v_id xml[];v_emit xml[];v_dest xml[];
begin
  if p_recipient is null or not public.is_valid_tax_id(p_recipient) then
    raise exception 'NF-e recipient missing or invalid';end if;
  if p_supplier is null or length(p_supplier)<>14 or not public.is_valid_tax_id(p_supplier) then
    raise exception 'NF-e supplier tax ID invalid';end if;
  -- The establishment is specific to the selected branch. Never fall back
  -- to another establishment or the company-wide tax ID in a branch network.
  select tax_id into v_branch_tax from public.branches
    where company_id=p_company and id=p_branch and active for share;
  if not found then raise exception 'NF-e branch unavailable';end if;
  select cnpj into v_registered from public.fiscal_establishments
    where company_id=p_company and branch_id=p_branch for share;
  v_registered:=coalesce(v_registered,v_branch_tax);
  if v_registered is null or not public.is_valid_tax_id(v_registered) then
    raise exception 'NF-e branch tax ID missing';end if;
  if v_registered<>p_recipient then raise exception 'NF-e recipient differs from branch';end if;

  if p_xml is null or octet_length(p_xml) not between 100 and 1048576 or p_xml ~* '<!DOCTYPE' then
    raise exception 'invalid XML import';end if;
  v_xml:=xmlparse(document p_xml);
  v_info:=xpath('/*[local-name()="NFe"]/*[local-name()="infNFe"] | /*[local-name()="nfeProc"]/*[local-name()="NFe"]/*[local-name()="infNFe"]',v_xml);
  if cardinality(v_info)<>1 then raise exception 'invalid XML import';end if;
  v_id:=xpath('/*/@Id',v_info[1]);
  v_emit:=xpath('/*/*[local-name()="emit"]/*[local-name()="CNPJ"]/text()',v_info[1]);
  v_dest:=xpath('/*/*[local-name()="dest"]/*[local-name()="CNPJ" or local-name()="CPF"]/text()',v_info[1]);
  if cardinality(v_id)<>1 or v_id[1]::text is distinct from 'NFe'||p_key
    or cardinality(v_emit)<>1 or v_emit[1]::text<>p_supplier
    or cardinality(v_dest)<>1 or v_dest[1]::text<>p_recipient then
    raise exception 'NF-e XML identity mismatch';end if;
  if (select count(*)>1 or coalesce(bool_or(not active),false)
        from public.suppliers where company_id=p_company and tax_id=p_supplier) then
    raise exception 'NF-e supplier ambiguous or inactive';end if;
end; $$;
revoke all on function public.check_nfe_identity(uuid,uuid,text,text,text,text) from public,authenticated;

create or replace function public.stage_nfe_import_v3(p_company_id uuid,p_branch_id uuid,p_document jsonb,p_xml text,p_sha256 text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_details jsonb;v_item jsonb;v_key text;v_value text;v_old_branch uuid;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'XML import permission denied' using errcode='42501';end if;
  perform public.check_nfe_identity(p_company_id,p_branch_id,p_document->>'recipient_tax_id',
    p_document->>'supplier_tax_id',p_document->>'access_key',p_xml);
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
  -- Re-uploading an unposted legacy invoice to its correct branch requires
  -- the original bytes and permission on both sides. Drop old product suggestions.
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||(p_document->>'access_key'),0));
  select branch_id,id into v_old_branch,v_id from public.nfe_imports
    where company_id=p_company_id and access_key=p_document->>'access_key'
      and status='staged' and recipient_tax_id is null and branch_id<>p_branch_id
      and xml_sha256=p_sha256 and original_xml=p_xml for update;
  if found and public.has_branch_permission(p_company_id,v_old_branch,'stock.write') then
    with moved as (
      update public.nfe_imports set branch_id=p_branch_id where id=v_id returning id
    )
    update public.nfe_import_lines l set branch_id=p_branch_id,suggested_product_id=null
      from moved where l.import_id=moved.id;
    insert into public.audit_events(company_id,branch_id,actor_id,entity,entity_id,action,old_data,new_data)
    values(p_company_id,p_branch_id,auth.uid(),'nfe_imports',v_id::text,'UPDATE',
      jsonb_build_object('branch_id',v_old_branch),jsonb_build_object('branch_id',p_branch_id));
  end if;
  v_id:=public.stage_nfe_import(p_company_id,p_branch_id,p_document,p_xml,p_sha256);
  update public.nfe_imports set invoice_details=v_details,recipient_tax_id=p_document->>'recipient_tax_id'
    where id=v_id and status='staged'
    and supplier_tax_id=p_document->>'supplier_tax_id'
    and (recipient_tax_id is null or recipient_tax_id=p_document->>'recipient_tax_id')
    and (invoice_details is null or invoice_details=v_details);
  if not found then raise exception 'staged invoice details differ';end if;
  return v_id;
end; $$;
revoke all on function public.stage_nfe_import_v3(uuid,uuid,jsonb,text,text) from public;
grant execute on function public.stage_nfe_import_v3(uuid,uuid,jsonb,text,text) to authenticated;

create or replace function public.confirm_nfe_import(p_import_id uuid,p_mappings jsonb,p_authorize_payable boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_import public.nfe_imports%rowtype;v_line public.nfe_import_lines%rowtype;v_mapping jsonb;
  v_supplier uuid;v_product uuid;v_request uuid;v_quote uuid;v_receipt uuid;v_price bigint;
  v_payload jsonb;v_name text;
begin
  select * into v_import from public.nfe_imports where id=p_import_id for update;
  if not found or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'stock.write')
    or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'finance.write')
    then raise exception 'XML confirmation permission denied' using errcode='42501';end if;
  if p_authorize_payable is distinct from true then raise exception 'payable authorization required';end if;
  if jsonb_typeof(p_mappings) is distinct from 'array' or jsonb_array_length(p_mappings)<>
    (select count(*) from public.nfe_import_lines where import_id=p_import_id) then raise exception 'invalid XML mappings';end if;
  v_payload:=p_mappings;
  if v_import.status='imported' then
    if v_import.confirmation_payload=v_payload then return v_import.id;end if;
    raise exception 'NF-e already imported with different mapping';
  end if;
  perform public.check_nfe_identity(v_import.company_id,v_import.branch_id,v_import.recipient_tax_id,
    v_import.supplier_tax_id,v_import.access_key,v_import.original_xml);
  -- No name-based match. Serialize first receipts from the same supplier.
  perform pg_advisory_xact_lock(hashtextextended(v_import.company_id::text||':issuer:'||v_import.supplier_tax_id,0));
  select id into v_supplier from public.suppliers
    where company_id=v_import.company_id and tax_id=v_import.supplier_tax_id and active for share;
  if v_supplier is null then
    v_name:=v_import.supplier_name;
    -- Preserve manual suppliers and the existing uniqueness of display names.
    if exists(select 1 from public.suppliers where company_id=v_import.company_id and name=v_name) then
      v_name:=left(v_name,143)||' ('||v_import.supplier_tax_id||')';
    end if;
    insert into public.suppliers(company_id,name,tax_id)
      values(v_import.company_id,v_name,v_import.supplier_tax_id) returning id into v_supplier;
  end if;
  for v_mapping in select value from jsonb_array_elements(p_mappings) loop
    select * into v_line from public.nfe_import_lines where id=(v_mapping->>'line_id')::uuid
      and import_id=p_import_id for update;
    if not found then raise exception 'XML line mapping outside import';end if;
    if v_line.resolved_product_id is not null then raise exception 'XML line mapped twice';end if;
    v_product:=null;
    if coalesce(v_mapping->>'product_id','')<>'' then
      v_product:=(v_mapping->>'product_id')::uuid;
      perform 1 from public.products where id=v_product and company_id=v_import.company_id
        and branch_id=v_import.branch_id and active and kind='product';
      if not found then raise exception 'mapped product unavailable';end if;
    else
      v_price:=(v_mapping->>'sale_price_cents')::bigint;
      if v_price is null or v_price<v_line.unit_cost_cents then raise exception 'sale price below cost';end if;
      v_product:=public.create_product_with_opening(v_import.company_id,v_import.branch_id,
        jsonb_build_object('name',v_line.name,'sku','NFE-'||substring(md5(v_import.access_key||':'||v_line.supplier_code),1,16),
          'barcode',v_line.barcode,'unit',v_line.unit,'kind','product','sale_price_cents',v_price,
          'acquisition_cost_cents',v_line.unit_cost_cents,'ncm',v_line.ncm,
          'description','Produto cadastrado pela importacao local de NF-e',
          'segment_attributes',jsonb_build_object('xml_import',true,'supplier_code',v_line.supplier_code)),0);
    end if;
    v_request:=public.create_purchase_request(v_import.company_id,v_import.branch_id,v_product,
      v_line.quantity,'manual',gen_random_uuid());
    v_quote:=public.quote_purchase(v_request,v_supplier,v_line.unit_cost_cents);
    perform public.advance_purchase(v_request,'approve',v_quote);
    perform public.advance_purchase(v_request,'order',null);
    v_receipt:=public.receive_purchase(v_request,v_line.quantity,gen_random_uuid());
    update public.products set acquisition_cost_cents=v_line.unit_cost_cents where id=v_product;
    update public.nfe_import_lines set resolved_product_id=v_product where id=v_line.id;
    insert into public.nfe_supplier_product_links(company_id,branch_id,supplier_id,supplier_code,product_id)
    values(v_import.company_id,v_import.branch_id,v_supplier,v_line.supplier_code,v_product)
    on conflict(company_id,branch_id,supplier_id,supplier_code) do update set product_id=excluded.product_id;
  end loop;
  update public.nfe_imports set status='imported',confirmation_payload=v_payload,
    imported_by=auth.uid(),imported_at=now() where id=p_import_id;
  return p_import_id;
end; $$;
revoke all on function public.confirm_nfe_import(uuid,jsonb,boolean) from public;
grant execute on function public.confirm_nfe_import(uuid,jsonb,boolean) to authenticated;
