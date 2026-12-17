-- Invoice lines and installments are independent dimensions: a purchase of
-- 150 items in 2 installments must create exactly 2 payables and 150 movements.
alter table public.nfe_import_lines
  add column received_quantity numeric(18,4) check(received_quantity>0),
  add column allocated_cents bigint check(allocated_cents>0),
  add column stock_movement_id uuid unique references public.stock_movements(id);
alter table public.financial_entries
  add column nfe_import_id uuid,
  add column nfe_installment text,
  add foreign key(company_id,branch_id,nfe_import_id) references public.nfe_imports(company_id,branch_id,id),
  add unique(nfe_import_id,nfe_installment);

-- Keep the guard for the legacy routine. For allocated receipts verify the
-- actual journals inside the same transaction, independent of the user interface.
create or replace function public.guard_nfe_receipt_totals() returns trigger
language plpgsql set search_path='' as $$
declare v_details jsonb;
begin
  if old.status='staged' and new.status='imported' then
    v_details:=new.invoice_details;
    if v_details is null then raise exception 'NF-e must be prepared with current reader';end if;
    if new.confirmation_payload->>'version'='4' then
      if new.invoice_total_cents is distinct from (select sum(f.amount_cents)
           from public.financial_entries f where f.nfe_import_id=new.id and f.kind='expense' and f.source_kind='purchase_receipt')
        or new.invoice_total_cents is distinct from (select sum(l.allocated_cents) from public.nfe_import_lines l where l.import_id=new.id)
        or exists(select from public.nfe_import_lines l left join public.stock_movements m on m.id=l.stock_movement_id
          where l.import_id=new.id and (m.id is null or m.product_id is distinct from l.resolved_product_id or m.kind<>'purchase'
            or m.total_cost_cents is distinct from l.allocated_cents or m.quantity_delta is distinct from l.received_quantity)) then
        raise exception 'NF-e allocation inconsistent';
      end if;
      return new;
    end if;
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

create or replace function public.receive_nfe_allocated(p_import_id uuid,p_mappings jsonb,p_authorize_payable boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_import public.nfe_imports%rowtype;v_line public.nfe_import_lines%rowtype;v_mapping jsonb;
  v_supplier uuid;v_product uuid;v_location uuid;v_movement uuid;v_price bigint;
  v_payload jsonb;v_name text;v_detail jsonb;v_dups jsonb;v_dup jsonb;v_index integer:=0;
  v_base bigint:=0;v_posted bigint:=0;v_allocated bigint;v_unit text;v_factor numeric;v_qty numeric;v_cost bigint;
  v_before numeric;v_average numeric;v_sum bigint;
begin
  select * into v_import from public.nfe_imports where id=p_import_id for update;
  if not found or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'stock.write')
    or not public.has_branch_permission(v_import.company_id,v_import.branch_id,'finance.write')
    then raise exception 'XML confirmation permission denied' using errcode='42501';end if;
  if p_authorize_payable is distinct from true then raise exception 'payable authorization required';end if;
  if jsonb_typeof(p_mappings) is distinct from 'array' or jsonb_array_length(p_mappings)<>
    (select count(*) from public.nfe_import_lines where import_id=p_import_id) then raise exception 'invalid XML mappings';end if;
  v_payload:=jsonb_build_object('version',4,'links',p_mappings);
  if v_import.status='imported' then
    if v_import.confirmation_payload=v_payload then return v_import.id;end if;
    raise exception 'NF-e already imported with different mapping';
  end if;
  perform public.check_nfe_identity(v_import.company_id,v_import.branch_id,v_import.recipient_tax_id,
    v_import.supplier_tax_id,v_import.access_key,v_import.original_xml);
  v_detail:=v_import.invoice_details;
  v_dups:=v_detail->'installments';
  if v_detail is null or jsonb_typeof(v_dups) is distinct from 'array' or jsonb_array_length(v_dups)>120
    or v_import.product_total_cents is null or v_import.product_total_cents<>(select sum(total_cents) from public.nfe_import_lines where import_id=p_import_id)
    or v_import.invoice_total_cents is distinct from v_import.product_total_cents
      +(v_detail->>'freight_cents')::bigint+(v_detail->>'insurance_cents')::bigint-(v_detail->>'discount_cents')::bigint
      +(v_detail->>'other_cents')::bigint+(v_detail->>'ipi_cents')::bigint+(v_detail->>'st_cents')::bigint
      +(v_detail->>'fcp_st_cents')::bigint+(v_detail->>'import_tax_cents')::bigint+(v_detail->>'returned_ipi_cents')::bigint
    then raise exception 'invoice components do not balance';end if;
  if jsonb_array_length(v_dups)=0 then
    v_dups:=jsonb_build_array(jsonb_build_object('number','001','amount_cents',v_import.invoice_total_cents,'due_on',current_date));
  end if;
  select sum((d->>'amount_cents')::bigint) into v_sum from jsonb_array_elements(v_dups) d;
  if v_sum is distinct from v_import.invoice_total_cents or
    jsonb_array_length(v_dups)<>(select count(distinct d->>'number') from jsonb_array_elements(v_dups) d)
    or exists(select from jsonb_array_elements(v_dups) d where nullif(trim(d->>'number'),'') is null
      or d->>'amount_cents' is null or (d->>'amount_cents')::bigint<=0 or (d->>'due_on')::date is null)
    then raise exception 'invoice installments do not balance';end if;
  select id into v_location from public.stock_locations where company_id=v_import.company_id
    and branch_id=v_import.branch_id order by created_at,id limit 1;
  if v_location is null then raise exception 'stock location unavailable';end if;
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
  for v_mapping in select x from jsonb_array_elements(p_mappings) x
    left join public.nfe_import_lines l on l.import_id=p_import_id and l.id=(x->>'line_id')::uuid
    order by l.number loop
    select * into v_line from public.nfe_import_lines where id=(v_mapping->>'line_id')::uuid
      and import_id=p_import_id for update;
    if not found then raise exception 'XML line mapping outside import';end if;
    if v_line.resolved_product_id is not null then raise exception 'XML line mapped twice';end if;
    -- Rounded cumulative proportions allocate every cent exactly once.
    v_base:=v_base+v_line.total_cents;
    v_allocated:=round(v_base::numeric*v_import.invoice_total_cents/v_import.product_total_cents)-v_posted;
    v_posted:=v_posted+v_allocated;
    v_factor:=coalesce((v_mapping->>'factor')::numeric,1);
    v_qty:=v_line.quantity*v_factor;
    if v_allocated<=0 or v_factor<=0 or v_factor>1000000 or v_factor<>round(v_factor,4)
      or v_qty<>round(v_qty,4) or v_qty<=0 then raise exception 'invalid NF-e conversion or allocation';end if;
    v_cost:=round(v_allocated/v_qty);
    v_product:=null;
    if coalesce(v_mapping->>'product_id','')<>'' then
      v_product:=(v_mapping->>'product_id')::uuid;
      perform 1 from public.products where id=v_product and company_id=v_import.company_id
        and branch_id=v_import.branch_id and active and kind='product';
      if not found then raise exception 'mapped product unavailable';end if;
    else
      v_price:=(v_mapping->>'sale_price_cents')::bigint;
      if v_price is null or v_price<greatest(1,v_cost) then raise exception 'sale price below cost';end if;
      select resolved_product_id into v_product from public.nfe_import_lines
        where import_id=p_import_id and supplier_code=v_line.supplier_code and resolved_product_id is not null
        order by number limit 1;
      if v_product is null then
        v_product:=public.create_product_with_opening(v_import.company_id,v_import.branch_id,
          jsonb_build_object('name',v_line.name,'sku','NFE-'||substring(md5(v_import.access_key||':'||v_line.supplier_code),1,16),
            'barcode',v_line.barcode,'unit',v_line.unit,'kind','product','sale_price_cents',v_price,
            'acquisition_cost_cents',v_cost,'ncm',v_line.ncm,
            'description','Produto cadastrado pela importacao local de NF-e',
            'segment_attributes',jsonb_build_object('xml_import',true,'supplier_code',v_line.supplier_code)),0);
      end if;
    end if;
    select unit into v_unit from public.products where id=v_product and active and kind='product' for update;
    if not found then raise exception 'mapped product unavailable';end if;
    if (upper(trim(v_unit))=upper(trim(v_line.unit)) and v_factor<>1) or
       (upper(trim(v_unit))<>upper(trim(v_line.unit)) and
        (nullif(v_mapping->>'factor','') is null or v_mapping->>'confirm_unit' is distinct from v_unit))
       then raise exception 'NF-e unit conversion required';end if;
    insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
      values(v_import.company_id,v_import.branch_id,v_location,v_product,0) on conflict(location_id,product_id) do nothing;
    select quantity,average_cost_cents into v_before,v_average from public.stock_balances
      where location_id=v_location and product_id=v_product for update;
    update public.stock_balances set quantity=v_before+v_qty,
      average_cost_cents=case when v_before=0 or v_average is null then round(v_allocated/v_qty,4)
        else round((v_before*v_average+v_allocated)/(v_before+v_qty),4) end,
      updated_at=now() where location_id=v_location and product_id=v_product;
    insert into public.stock_movements(company_id,branch_id,location_id,product_id,kind,quantity_delta,
      balance_before,balance_after,unit_cost_cents,total_cost_cents,unit,actor_id,source_document,correlation_id)
    values(v_import.company_id,v_import.branch_id,v_location,v_product,'purchase',v_qty,v_before,v_before+v_qty,
      v_cost,v_allocated,v_unit,auth.uid(),v_import.access_key,v_line.id) returning id into v_movement;
    update public.products set acquisition_cost_cents=v_cost where id=v_product;
    update public.nfe_import_lines set resolved_product_id=v_product,received_quantity=v_qty,
      allocated_cents=v_allocated,stock_movement_id=v_movement where id=v_line.id;
    insert into public.nfe_supplier_product_links(company_id,branch_id,supplier_id,supplier_code,product_id)
    values(v_import.company_id,v_import.branch_id,v_supplier,v_line.supplier_code,v_product)
    on conflict(company_id,branch_id,supplier_id,supplier_code) do update set product_id=excluded.product_id;
  end loop;
  for v_dup in select value from jsonb_array_elements(v_dups) loop
    v_index:=v_index+1;
    insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,counterparty,category,
      source_kind,created_by,due_at,installment_number,installment_count,nfe_import_id,nfe_installment)
    values(v_import.company_id,v_import.branch_id,'expense','NF-e '||coalesce(v_import.invoice_number,'')||' · '||(v_dup->>'number'),
      (v_dup->>'amount_cents')::bigint,v_import.supplier_name,'Compras','purchase_receipt',auth.uid(),
      (v_dup->>'due_on')::date,v_index,jsonb_array_length(v_dups),v_import.id,v_dup->>'number');
  end loop;
  update public.nfe_imports set status='imported',confirmation_payload=v_payload,
    imported_by=auth.uid(),imported_at=now() where id=p_import_id;
  return p_import_id;
end; $$;
revoke all on function public.receive_nfe_allocated(uuid,jsonb,boolean) from public;
grant execute on function public.receive_nfe_allocated(uuid,jsonb,boolean) to authenticated;
