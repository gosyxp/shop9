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
  -- One supplier code has a single product link. Only merge new lines when their
  -- identity and chosen retail price agree. The cost and quantity remain per line.
  if exists (
    select 1 from jsonb_array_elements(p_mappings) x
    join public.nfe_import_lines l on l.import_id=p_import_id and l.id=(x->>'line_id')::uuid
    group by l.supplier_code having count(distinct
      case when nullif(x->>'product_id','') is not null then jsonb_build_array('existing',x->>'product_id')
      else jsonb_build_array('new',l.name,l.unit,l.barcode,l.ncm,(x->>'sale_price_cents')::bigint) end
    )>1
  ) then raise exception 'inconsistent repeated supplier code'; end if;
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
      select resolved_product_id into v_product from public.nfe_import_lines
        where import_id=p_import_id and supplier_code=v_line.supplier_code and resolved_product_id is not null
        order by number limit 1;
      if v_product is null then
        v_product:=public.create_product_with_opening(v_import.company_id,v_import.branch_id,
          jsonb_build_object('name',v_line.name,'sku','NFE-'||substring(md5(v_import.access_key||':'||v_line.supplier_code),1,16),
            'barcode',v_line.barcode,'unit',v_line.unit,'kind','product','sale_price_cents',v_price,
            'acquisition_cost_cents',v_line.unit_cost_cents,'ncm',v_line.ncm,
            'description','Produto cadastrado pela importacao local de NF-e',
            'segment_attributes',jsonb_build_object('xml_import',true,'supplier_code',v_line.supplier_code)),0);
      end if;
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
