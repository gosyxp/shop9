-- R19: local NF-e supplier XML staging and atomic receipt. This does not authorize or issue tax documents.
create table public.nfe_imports(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  access_key text not null check(access_key ~ '^[0-9]{44}$'),
  supplier_name text not null,supplier_tax_id text not null check(supplier_tax_id ~ '^[0-9]{14}$'),
  invoice_number text,issued_at text,invoice_total_cents bigint not null check(invoice_total_cents>0),
  original_xml text not null,xml_sha256 text not null check(xml_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'staged' check(status in ('staged','imported')),
  confirmation_payload jsonb,uploaded_by uuid not null references auth.users(id),
  imported_by uuid references auth.users(id),created_at timestamptz not null default now(),imported_at timestamptz,
  unique(company_id,access_key),unique(company_id,branch_id,id),
  foreign key(company_id,branch_id) references public.branches(company_id,id));
create table public.nfe_import_lines(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  import_id uuid not null,number integer not null check(number between 1 and 990),
  supplier_code text not null,name text not null,barcode text,unit text not null,ncm text,
  quantity numeric(18,4) not null check(quantity>0),unit_cost_cents bigint not null check(unit_cost_cents>0),
  total_cents bigint not null check(total_cents>0),suggested_product_id uuid,resolved_product_id uuid,
  unique(import_id,number),
  foreign key(company_id,branch_id,import_id) references public.nfe_imports(company_id,branch_id,id),
  foreign key(company_id,branch_id,suggested_product_id) references public.products(company_id,branch_id,id),
  foreign key(company_id,branch_id,resolved_product_id) references public.products(company_id,branch_id,id));
create table public.nfe_supplier_product_links(
  company_id uuid not null,branch_id uuid not null,supplier_id uuid not null,
  supplier_code text not null,product_id uuid not null,
  primary key(company_id,branch_id,supplier_id,supplier_code),
  foreign key(company_id,supplier_id) references public.suppliers(company_id,id),
  foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id));
create index nfe_imports_scope on public.nfe_imports(company_id,branch_id,created_at desc);
create index nfe_import_lines_import on public.nfe_import_lines(import_id,number);
alter table public.nfe_imports enable row level security;
alter table public.nfe_import_lines enable row level security;
alter table public.nfe_supplier_product_links enable row level security;
create policy nfe_imports_read on public.nfe_imports for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy nfe_import_lines_read on public.nfe_import_lines for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy nfe_links_read on public.nfe_supplier_product_links for select to authenticated
  using(public.has_branch_permission(company_id,branch_id,'stock.write'));
grant select on public.nfe_imports,public.nfe_import_lines,public.nfe_supplier_product_links to authenticated;

create function public.stage_nfe_import(p_company_id uuid,p_branch_id uuid,p_document jsonb,p_xml text,p_sha256 text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_existing public.nfe_imports%rowtype;v_item jsonb;v_product uuid;v_supplier uuid;
  v_count integer:=0;v_total bigint:=0;v_qty numeric(18,4);v_cost bigint;v_amount bigint;
  v_key text;p_name text;p_tax text;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'stock.write') then
    raise exception 'XML import permission denied' using errcode='42501';end if;
  v_key:=p_document->>'access_key';p_name:=p_document->>'supplier_name';p_tax:=p_document->>'supplier_tax_id';
  if p_xml is null or octet_length(p_xml)>1048576 or octet_length(p_xml)<100
    or p_sha256 is null or p_sha256<>encode(public.digest(convert_to(p_xml,'UTF8'),'sha256'),'hex')
    or v_key !~ '^[0-9]{44}$' or p_tax !~ '^[0-9]{14}$'
    or length(trim(coalesce(p_name,''))) not between 2 and 160
    or jsonb_typeof(p_document->'items')<>'array' or jsonb_array_length(p_document->'items') not between 1 and 100
    or (p_document->>'invoice_total_cents')::bigint<=0
    then raise exception 'invalid XML import';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_key,0));
  select * into v_existing from public.nfe_imports where company_id=p_company_id and access_key=v_key;
  if found then
    if v_existing.branch_id=p_branch_id and v_existing.xml_sha256=p_sha256 and v_existing.status='staged'
      then return v_existing.id;end if;
    raise exception 'NF-e key already imported or differs from staged XML';
  end if;
  insert into public.nfe_imports(company_id,branch_id,access_key,supplier_name,supplier_tax_id,
    invoice_number,issued_at,invoice_total_cents,original_xml,xml_sha256,uploaded_by)
  values(p_company_id,p_branch_id,v_key,trim(p_name),p_tax,p_document->>'invoice_number',
    p_document->>'issued_at',(p_document->>'invoice_total_cents')::bigint,p_xml,p_sha256,auth.uid())
  returning id into v_id;
  select id into v_supplier from public.suppliers where company_id=p_company_id and tax_id=p_tax limit 1;
  for v_item in select value from jsonb_array_elements(p_document->'items') loop
    v_qty:=(v_item->>'quantity')::numeric;v_cost:=(v_item->>'unit_cost_cents')::bigint;
    v_amount:=(v_item->>'total_cents')::bigint;
    if v_qty is null or v_qty<=0 or v_qty<>round(v_qty,4) or v_cost is null or v_cost<=0
      or v_amount is null or v_amount<=0 or v_amount<>round(v_qty*v_cost)::bigint
      or length(coalesce(v_item->>'supplier_code','')) not between 1 and 60
      or length(coalesce(v_item->>'name','')) not between 2 and 160
      or length(coalesce(v_item->>'unit','')) not between 1 and 12
      or ((v_item->>'ncm') is not null and (v_item->>'ncm')<>'' and (v_item->>'ncm') !~ '^[0-9]{8}$')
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
      quantity,unit_cost_cents,total_cents,suggested_product_id)
    values(p_company_id,p_branch_id,v_id,(v_item->>'number')::int,v_item->>'supplier_code',
      v_item->>'name',nullif(v_item->>'barcode',''),v_item->>'unit',nullif(v_item->>'ncm',''),
      v_qty,v_cost,v_amount,v_product);
    v_count:=v_count+1;v_total:=v_total+v_amount;
  end loop;
  if v_count<>jsonb_array_length(p_document->'items') or v_total<>(p_document->>'invoice_total_cents')::bigint
    then raise exception 'invoice total differs from item totals';end if;
  return v_id;
end; $$;
revoke all on function public.stage_nfe_import(uuid,uuid,jsonb,text,text) from public;
grant execute on function public.stage_nfe_import(uuid,uuid,jsonb,text,text) to authenticated;

create function public.confirm_nfe_import(p_import_id uuid,p_mappings jsonb,p_authorize_payable boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_import public.nfe_imports%rowtype;v_line public.nfe_import_lines%rowtype;v_mapping jsonb;
  v_supplier uuid;v_product uuid;v_request uuid;v_quote uuid;v_receipt uuid;v_price bigint;
  v_count integer:=0;v_payload jsonb;
begin
  select * into v_import from public.nfe_imports where id=p_import_id for update;
  if not found or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'stock.write')
    or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'finance.write')
    then raise exception 'XML confirmation permission denied' using errcode='42501';end if;
  if p_authorize_payable is distinct from true then raise exception 'payable authorization required';end if;
  if jsonb_typeof(p_mappings)<>'array' or jsonb_array_length(p_mappings)<>
    (select count(*) from public.nfe_import_lines where import_id=p_import_id) then raise exception 'invalid XML mappings';end if;
  v_payload:=p_mappings;
  if v_import.status='imported' then
    if v_import.confirmation_payload=v_payload then return v_import.id;end if;
    raise exception 'NF-e already imported with different mapping';
  end if;
  select id into v_supplier from public.suppliers where company_id=v_import.company_id
    and tax_id=v_import.supplier_tax_id and active limit 1;
  if v_supplier is null then
    select id into v_supplier from public.suppliers where company_id=v_import.company_id
      and name=v_import.supplier_name and active limit 1;
  end if;
  if v_supplier is null then
    v_supplier:=public.create_supplier(v_import.company_id,v_import.branch_id,v_import.supplier_name);
    update public.suppliers set tax_id=v_import.supplier_tax_id where id=v_supplier;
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
    v_count:=v_count+1;
  end loop;
  update public.nfe_imports set status='imported',confirmation_payload=v_payload,
    imported_by=auth.uid(),imported_at=now() where id=p_import_id;
  return p_import_id;
end; $$;
revoke all on function public.confirm_nfe_import(uuid,jsonb,boolean) from public;
grant execute on function public.confirm_nfe_import(uuid,jsonb,boolean) to authenticated;
