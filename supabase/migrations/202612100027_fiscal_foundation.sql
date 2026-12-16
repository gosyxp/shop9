-- R20 fiscal foundation: synthetic drafts only; no authorization or transmission.
create table public.fiscal_establishments(
 company_id uuid not null,branch_id uuid not null,legal_name text not null default '',cnpj text,
 state_registration text,tax_regime text check(tax_regime in ('simples','normal','mei')),
 uf text check(uf ~ '^[A-Z]{2}$'),city_ibge text check(city_ibge ~ '^[0-9]{7}$'),
 postal_code text check(postal_code ~ '^[0-9]{8}$'),street text,street_number text,
 environment text not null default 'synthetic' check(environment='synthetic'),
 updated_by uuid references auth.users(id),updated_at timestamptz not null default now(),
 primary key(company_id,branch_id),foreign key(company_id,branch_id) references public.branches(company_id,id),
 check(cnpj is null or public.is_valid_tax_id(cnpj)));
create table public.fiscal_tax_profiles(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
 name text not null check(length(trim(name)) between 2 and 120),
 operation text not null check(operation in ('internal_sale','interstate_sale','purchase')),
 cfop text check(cfop ~ '^[0-9]{4}$'),cst_icms text,csosn text,cst_pis text,cst_cofins text,
 cst_ibs_cbs text,classification_ibs_cbs text,effective_from date not null,effective_until date,
 accountant_reviewed boolean not null default false,legal_basis text not null default '',notes text not null default '',
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 unique(company_id,branch_id,id),foreign key(company_id,branch_id) references public.branches(company_id,id),
 check(effective_until is null or effective_until>=effective_from));
create table public.fiscal_product_data(
 company_id uuid not null,branch_id uuid not null,product_id uuid not null,
 ncm text check(ncm ~ '^[0-9]{8}$'),cest text check(cest ~ '^[0-9]{7}$'),
 origin text check(origin ~ '^[0-8]$'),gtin text check(gtin ~ '^[0-9]{8,14}$'),
 commercial_unit text,taxable_unit text,unit_conversion numeric(18,6) check(unit_conversion>0),
 profile_id uuid,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 primary key(company_id,branch_id,product_id),
 foreign key(company_id,branch_id,product_id) references public.products(company_id,branch_id,id),
 foreign key(company_id,branch_id,profile_id) references public.fiscal_tax_profiles(company_id,branch_id,id));
create table public.fiscal_drafts(
 id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
 model text not null check(model in ('55','65')),
 environment text not null default 'synthetic' check(environment='synthetic'),
 status text not null default 'draft' check(status='draft'),
 authority_status text not null default 'not_submitted' check(authority_status='not_submitted'),
 source_sale_id uuid not null,total_cents bigint not null check(total_cents>0),
 items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items)>0),
 created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(company_id,branch_id,id),unique(company_id,branch_id,source_sale_id,model),
 foreign key(company_id,branch_id,source_sale_id) references public.sales(company_id,branch_id,id),
 foreign key(company_id,branch_id) references public.branches(company_id,id));
create table public.fiscal_draft_events(
 id bigint generated always as identity primary key,company_id uuid not null,branch_id uuid not null,
 draft_id uuid not null,kind text not null check(kind in ('created','checked')),
 details jsonb not null default '{}'::jsonb,actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 foreign key(company_id,branch_id,draft_id) references public.fiscal_drafts(company_id,branch_id,id));
create index fiscal_profiles_scope on public.fiscal_tax_profiles(company_id,branch_id,effective_from desc);
create index fiscal_drafts_scope on public.fiscal_drafts(company_id,branch_id,created_at desc);
create index fiscal_draft_events_draft on public.fiscal_draft_events(draft_id,created_at);
alter table public.fiscal_establishments enable row level security;
alter table public.fiscal_tax_profiles enable row level security;
alter table public.fiscal_product_data enable row level security;
alter table public.fiscal_drafts enable row level security;
alter table public.fiscal_draft_events enable row level security;
create policy fiscal_establishments_read on public.fiscal_establishments for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_profiles_read on public.fiscal_tax_profiles for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_products_read on public.fiscal_product_data for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_drafts_read on public.fiscal_drafts for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_events_read on public.fiscal_draft_events for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_establishments,public.fiscal_tax_profiles,public.fiscal_product_data,
 public.fiscal_drafts,public.fiscal_draft_events to authenticated;

create function public.save_fiscal_establishment(p_company_id uuid,p_branch_id uuid,p_legal_name text,
 p_cnpj text,p_state_registration text,p_tax_regime text,p_uf text,p_city_ibge text,
 p_postal_code text,p_street text,p_street_number text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'fiscal settings permission denied' using errcode='42501';end if;
 if length(trim(coalesce(p_legal_name,''))) not between 2 and 160
  or (p_cnpj is not null and not public.is_valid_tax_id(p_cnpj))
  or (p_uf is not null and p_uf !~ '^[A-Z]{2}$')
  or (p_city_ibge is not null and p_city_ibge !~ '^[0-9]{7}$')
  or (p_postal_code is not null and p_postal_code !~ '^[0-9]{8}$')
  or (p_tax_regime is not null and p_tax_regime not in ('simples','normal','mei'))
  then raise exception 'invalid fiscal settings';end if;
 insert into public.fiscal_establishments(company_id,branch_id,legal_name,cnpj,state_registration,
  tax_regime,uf,city_ibge,postal_code,street,street_number,updated_by)
 values(p_company_id,p_branch_id,trim(p_legal_name),p_cnpj,nullif(trim(coalesce(p_state_registration,'')),''),
  p_tax_regime,p_uf,p_city_ibge,p_postal_code,nullif(trim(coalesce(p_street,'')),''),
  nullif(trim(coalesce(p_street_number,'')),''),auth.uid())
 on conflict(company_id,branch_id) do update set legal_name=excluded.legal_name,cnpj=excluded.cnpj,
  state_registration=excluded.state_registration,tax_regime=excluded.tax_regime,uf=excluded.uf,
  city_ibge=excluded.city_ibge,postal_code=excluded.postal_code,street=excluded.street,
  street_number=excluded.street_number,updated_by=auth.uid(),updated_at=clock_timestamp();
end;$$;
revoke all on function public.save_fiscal_establishment(uuid,uuid,text,text,text,text,text,text,text,text,text) from public;
grant execute on function public.save_fiscal_establishment(uuid,uuid,text,text,text,text,text,text,text,text,text) to authenticated;

create function public.save_fiscal_tax_profile(p_company_id uuid,p_branch_id uuid,p_id uuid,
 p_name text,p_operation text,p_cfop text,p_effective_from date,p_effective_until date,
 p_legal_basis text,p_notes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'tax profile permission denied' using errcode='42501';end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 120
  or p_operation not in ('internal_sale','interstate_sale','purchase')
  or (p_cfop is not null and p_cfop !~ '^[0-9]{4}$')
  or p_effective_from is null or (p_effective_until is not null and p_effective_until<p_effective_from)
  or length(coalesce(p_legal_basis,''))>500 or length(coalesce(p_notes,''))>1000
  then raise exception 'invalid tax profile';end if;
 if p_id is null then
  insert into public.fiscal_tax_profiles(company_id,branch_id,name,operation,cfop,effective_from,
   effective_until,legal_basis,notes,updated_by)
  values(p_company_id,p_branch_id,trim(p_name),p_operation,p_cfop,p_effective_from,
   p_effective_until,coalesce(p_legal_basis,''),coalesce(p_notes,''),auth.uid()) returning id into v_id;
 else
  update public.fiscal_tax_profiles set name=trim(p_name),operation=p_operation,cfop=p_cfop,
   effective_from=p_effective_from,effective_until=p_effective_until,
   legal_basis=coalesce(p_legal_basis,''),notes=coalesce(p_notes,''),
   accountant_reviewed=false,updated_by=auth.uid(),updated_at=clock_timestamp()
  where id=p_id and company_id=p_company_id and branch_id=p_branch_id returning id into v_id;
  if v_id is null then raise exception 'tax profile outside fiscal scope';end if;
 end if;
 return v_id;
end;$$;
revoke all on function public.save_fiscal_tax_profile(uuid,uuid,uuid,text,text,text,date,date,text,text) from public;
grant execute on function public.save_fiscal_tax_profile(uuid,uuid,uuid,text,text,text,date,date,text,text) to authenticated;

create function public.save_fiscal_product(p_company_id uuid,p_branch_id uuid,p_product_id uuid,
 p_ncm text,p_cest text,p_origin text,p_gtin text,p_commercial_unit text,p_taxable_unit text,
 p_unit_conversion numeric,p_profile_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'fiscal product permission denied' using errcode='42501';end if;
 if (p_ncm is not null and p_ncm !~ '^[0-9]{8}$') or (p_cest is not null and p_cest !~ '^[0-9]{7}$')
  or (p_origin is not null and p_origin !~ '^[0-8]$')
  or (p_gtin is not null and p_gtin !~ '^[0-9]{8,14}$')
  or (p_unit_conversion is not null and p_unit_conversion<=0)
  then raise exception 'invalid fiscal product';end if;
 if not exists(select 1 from public.products where id=p_product_id and company_id=p_company_id and branch_id=p_branch_id)
  then raise exception 'product outside fiscal scope';end if;
 if p_profile_id is not null and not exists(select 1 from public.fiscal_tax_profiles
  where id=p_profile_id and company_id=p_company_id and branch_id=p_branch_id)
  then raise exception 'tax profile outside fiscal scope';end if;
 insert into public.fiscal_product_data(company_id,branch_id,product_id,ncm,cest,origin,gtin,
  commercial_unit,taxable_unit,unit_conversion,profile_id,updated_by)
 values(p_company_id,p_branch_id,p_product_id,p_ncm,p_cest,p_origin,p_gtin,p_commercial_unit,
  p_taxable_unit,p_unit_conversion,p_profile_id,auth.uid())
 on conflict(company_id,branch_id,product_id) do update set ncm=excluded.ncm,cest=excluded.cest,
  origin=excluded.origin,gtin=excluded.gtin,commercial_unit=excluded.commercial_unit,
  taxable_unit=excluded.taxable_unit,unit_conversion=excluded.unit_conversion,
  profile_id=excluded.profile_id,updated_by=auth.uid(),updated_at=clock_timestamp();
end;$$;
revoke all on function public.save_fiscal_product(uuid,uuid,uuid,text,text,text,text,text,text,numeric,uuid) from public;
grant execute on function public.save_fiscal_product(uuid,uuid,uuid,text,text,text,text,text,text,numeric,uuid) to authenticated;

create function public.create_fiscal_draft_from_sale(p_company_id uuid,p_branch_id uuid,p_sale_id uuid,p_model text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype;v_items jsonb;v_id uuid;
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'fiscal draft permission denied' using errcode='42501';end if;
 if p_model not in ('55','65') then raise exception 'invalid fiscal model';end if;
 select * into v_sale from public.sales where id=p_sale_id and company_id=p_company_id
  and branch_id=p_branch_id and status='completed';
 if not found then raise exception 'completed sale unavailable';end if;
 select jsonb_agg(jsonb_build_object('product_id',product_id,'name',product_name,'unit',unit,
  'quantity',quantity,'unit_price_cents',unit_price_cents,'discount_cents',discount_cents,
  'total_cents',total_cents) order by id) into v_items
  from public.sale_lines where sale_id=p_sale_id and company_id=p_company_id and branch_id=p_branch_id;
 if v_items is null then raise exception 'sale has no items';end if;
 insert into public.fiscal_drafts(company_id,branch_id,model,source_sale_id,total_cents,items,created_by)
  values(p_company_id,p_branch_id,p_model,p_sale_id,v_sale.total_cents,v_items,auth.uid())
  on conflict(company_id,branch_id,source_sale_id,model) do nothing returning id into v_id;
 if v_id is null then
  select id into v_id from public.fiscal_drafts where company_id=p_company_id and branch_id=p_branch_id
   and source_sale_id=p_sale_id and model=p_model;
 else
  insert into public.fiscal_draft_events(company_id,branch_id,draft_id,kind,actor_id)
   values(p_company_id,p_branch_id,v_id,'created',auth.uid());
 end if;
 return v_id;
end;$$;
revoke all on function public.create_fiscal_draft_from_sale(uuid,uuid,uuid,text) from public;
grant execute on function public.create_fiscal_draft_from_sale(uuid,uuid,uuid,text) to authenticated;

create function public.fiscal_draft_check(p_draft_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_draft public.fiscal_drafts%rowtype;v_est public.fiscal_establishments%rowtype;
 v_missing_products integer;v_issues jsonb:='[]'::jsonb;
begin
 select * into v_draft from public.fiscal_drafts where id=p_draft_id;
 if not found or not public.has_pos_permission(v_draft.company_id,v_draft.branch_id,'pos.manage') then
  raise exception 'fiscal draft unavailable' using errcode='42501';end if;
 select * into v_est from public.fiscal_establishments where company_id=v_draft.company_id and branch_id=v_draft.branch_id;
 if v_est.company_id is null or v_est.cnpj is null or v_est.tax_regime is null or v_est.uf is null
  or v_est.city_ibge is null or v_est.postal_code is null or v_est.street is null then
  v_issues:=v_issues||jsonb_build_array('Cadastro fiscal do estabelecimento incompleto');end if;
 select count(*) into v_missing_products from jsonb_array_elements(v_draft.items) item
  left join public.fiscal_product_data fp on fp.company_id=v_draft.company_id and fp.branch_id=v_draft.branch_id
   and fp.product_id=(item->>'product_id')::uuid
  where fp.ncm is null or fp.origin is null or fp.profile_id is null;
 if v_missing_products>0 then
  v_issues:=v_issues||jsonb_build_array(v_missing_products||' produto(s) sem NCM, origem ou perfil fiscal');end if;
 v_issues:=v_issues||jsonb_build_array('Schema oficial, certificado e credenciamento não configurados');
 return jsonb_build_object('document_id',v_draft.id,'environment','synthetic','authority_status','not_submitted',
  'ready_for_authority',false,'issues',v_issues);
end;$$;
revoke all on function public.fiscal_draft_check(uuid) from public;
grant execute on function public.fiscal_draft_check(uuid) to authenticated;
