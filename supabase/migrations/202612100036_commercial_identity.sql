-- R22: company identity and logo stay with the PostgreSQL backup and work offline.
create table public.company_commercial_profiles(
  company_id uuid primary key references public.companies(id) on delete cascade,
  phone text not null default '' check(length(phone)<=40),
  whatsapp text not null default '' check(length(whatsapp)<=40),
  email text not null default '' check(length(email)<=254),
  thank_you text not null default '' check(length(thank_you)<=500),
  default_quote_notes text not null default '' check(length(default_quote_notes)<=1000),
  quote_validity_days integer not null default 7 check(quote_validity_days between 1 and 365),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.company_commercial_profiles enable row level security;
create policy company_commercial_profiles_read on public.company_commercial_profiles for select to authenticated
  using(public.is_company_member(company_id));
grant select on public.company_commercial_profiles to authenticated;

create table public.company_brand_assets(
  company_id uuid primary key references public.companies(id) on delete cascade,
  mime_type text not null check(mime_type='image/png'),
  image_data bytea not null check(octet_length(image_data) between 1 and 2097152),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.company_brand_assets enable row level security;
create policy company_brand_assets_read on public.company_brand_assets for select to authenticated
  using(public.is_company_member(company_id));

create function public.save_company_commercial_profile(p_company_id uuid,p_trade_name text,p_legal_name text,
  p_tax_id text,p_address jsonb,p_phone text,p_whatsapp text,p_email text,p_thank_you text,
  p_default_quote_notes text,p_quote_validity_days integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_address jsonb;
begin
  if not public.has_company_permission(p_company_id,'company.write')
    then raise exception 'company profile permission denied' using errcode='42501';end if;
  if length(trim(coalesce(p_trade_name,''))) not between 2 and 120
    or length(trim(coalesce(p_legal_name,''))) not between 2 and 160
    or not public.is_valid_tax_id(trim(coalesce(p_tax_id,'')))
    or jsonb_typeof(p_address)<>'object'
    or length(trim(coalesce(p_phone,'')))>40 or length(trim(coalesce(p_whatsapp,'')))>40
    or length(trim(coalesce(p_email,'')))>254 or length(trim(coalesce(p_thank_you,'')))>500
    or length(trim(coalesce(p_default_quote_notes,'')))>1000
    or p_quote_validity_days not between 1 and 365
    then raise exception 'invalid company commercial profile';end if;
  v_address:=jsonb_build_object(
    'street',left(trim(coalesce(p_address->>'street','')),160),
    'number',left(trim(coalesce(p_address->>'number','')),30),
    'neighborhood',left(trim(coalesce(p_address->>'neighborhood','')),100),
    'city',left(trim(coalesce(p_address->>'city','')),100),
    'state',left(trim(coalesce(p_address->>'state','')),2),
    'postal_code',left(trim(coalesce(p_address->>'postal_code','')),12));
  update public.companies set trade_name=trim(p_trade_name),legal_name=trim(p_legal_name),
    tax_id=trim(p_tax_id),address=v_address,updated_at=clock_timestamp() where id=p_company_id;
  insert into public.company_commercial_profiles(company_id,phone,whatsapp,email,thank_you,
    default_quote_notes,quote_validity_days,updated_by)
  values(p_company_id,trim(coalesce(p_phone,'')),trim(coalesce(p_whatsapp,'')),trim(coalesce(p_email,'')),
    trim(coalesce(p_thank_you,'')),trim(coalesce(p_default_quote_notes,'')),p_quote_validity_days,auth.uid())
  on conflict(company_id) do update set phone=excluded.phone,whatsapp=excluded.whatsapp,email=excluded.email,
    thank_you=excluded.thank_you,default_quote_notes=excluded.default_quote_notes,
    quote_validity_days=excluded.quote_validity_days,updated_by=auth.uid(),updated_at=clock_timestamp();
  return p_company_id;
end; $$;
revoke all on function public.save_company_commercial_profile(uuid,text,text,text,jsonb,text,text,text,text,text,integer) from public;
grant execute on function public.save_company_commercial_profile(uuid,text,text,text,jsonb,text,text,text,text,text,integer) to authenticated;

create function public.save_company_logo(p_company_id uuid,p_base64 text)
returns text language plpgsql security definer set search_path='' as $$
declare v_image bytea;v_sha text;
begin
  if not public.has_company_permission(p_company_id,'company.write')
    then raise exception 'company logo permission denied' using errcode='42501';end if;
  if p_base64 is null or length(p_base64)>2800000 then raise exception 'invalid company logo';end if;
  v_image:=decode(p_base64,'base64');
  if octet_length(v_image) not between 1 and 2097152
    or substring(v_image from 1 for 8)<>decode('89504e470d0a1a0a','hex')
    then raise exception 'invalid company logo';end if;
  v_sha:=encode(public.digest(v_image,'sha256'),'hex');
  insert into public.company_brand_assets(company_id,mime_type,image_data,sha256,updated_by)
  values(p_company_id,'image/png',v_image,v_sha,auth.uid())
  on conflict(company_id) do update set image_data=excluded.image_data,sha256=excluded.sha256,
    updated_by=auth.uid(),updated_at=clock_timestamp();
  return v_sha;
end; $$;
revoke all on function public.save_company_logo(uuid,text) from public;
grant execute on function public.save_company_logo(uuid,text) to authenticated;

create function public.company_logo_data(p_company_id uuid)
returns table(data_base64 text,sha256 text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_company_member(p_company_id)
    then raise exception 'company logo access denied' using errcode='42501';end if;
  return query select replace(encode(a.image_data,'base64'),E'\n',''),a.sha256 from public.company_brand_assets a
    where a.company_id=p_company_id;
end; $$;
revoke all on function public.company_logo_data(uuid) from public;
grant execute on function public.company_logo_data(uuid) to authenticated;
