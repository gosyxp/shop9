-- R18: private, local-capable product photographs. Only RPCs mutate image bytes.
create table public.product_photos (
  product_id uuid primary key references public.products(id) on delete cascade,
  company_id uuid not null,
  branch_id uuid not null,
  full_webp bytea not null,
  thumb_webp bytea not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);
create index product_photos_scope on public.product_photos(company_id,branch_id);
alter table public.product_photos enable row level security;
create policy product_photos_read on public.product_photos for select to authenticated
  using (public.has_branch_permission(company_id,branch_id,'products.read'));
revoke all on public.product_photos from authenticated;
grant select(product_id,company_id,branch_id,updated_at) on public.product_photos to authenticated;

create function public.save_product_photo(p_company_id uuid,p_branch_id uuid,p_product_id uuid,
  p_full_base64 text,p_thumb_base64 text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_full bytea; v_thumb bytea;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.write') then
    raise exception 'product write denied' using errcode='42501'; end if;
  if not exists (select 1 from public.products where id=p_product_id and company_id=p_company_id and branch_id=p_branch_id)
  then raise exception 'product not found' using errcode='P0002'; end if;
  if p_full_base64 is null or p_thumb_base64 is null or length(p_full_base64)>1400000 or length(p_thumb_base64)>220000
  then raise exception 'photo too large or missing'; end if;
  v_full:=decode(p_full_base64,'base64'); v_thumb:=decode(p_thumb_base64,'base64');
  if octet_length(v_full) not between 32 and 1000000 or octet_length(v_thumb) not between 32 and 150000
    or encode(substring(v_full from 1 for 4),'hex')<>'52494646'
    or encode(substring(v_full from 9 for 4),'hex')<>'57454250'
    or encode(substring(v_thumb from 1 for 4),'hex')<>'52494646'
    or encode(substring(v_thumb from 9 for 4),'hex')<>'57454250'
  then raise exception 'invalid webp photo'; end if;
  insert into public.product_photos(product_id,company_id,branch_id,full_webp,thumb_webp,updated_by)
  values(p_product_id,p_company_id,p_branch_id,v_full,v_thumb,(select auth.uid()))
  on conflict(product_id) do update set full_webp=excluded.full_webp,thumb_webp=excluded.thumb_webp,
    updated_at=now(),updated_by=excluded.updated_by;
  return p_product_id;
end; $$;
revoke all on function public.save_product_photo(uuid,uuid,uuid,text,text) from public;
grant execute on function public.save_product_photo(uuid,uuid,uuid,text,text) to authenticated;

create function public.read_product_photo(p_company_id uuid,p_branch_id uuid,p_product_id uuid,p_size text)
returns text language plpgsql security definer set search_path='' as $$
declare v_image bytea;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.read') then
    raise exception 'product read denied' using errcode='42501'; end if;
  if p_size not in ('full','thumb') then raise exception 'invalid photo size'; end if;
  select case when p_size='full' then full_webp else thumb_webp end into v_image
    from public.product_photos where product_id=p_product_id and company_id=p_company_id and branch_id=p_branch_id;
  return case when v_image is null then null else encode(v_image,'base64') end;
end; $$;
revoke all on function public.read_product_photo(uuid,uuid,uuid,text) from public;
grant execute on function public.read_product_photo(uuid,uuid,uuid,text) to authenticated;

create function public.delete_product_photo(p_company_id uuid,p_branch_id uuid,p_product_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'products.write') then
    raise exception 'product write denied' using errcode='42501'; end if;
  delete from public.product_photos where product_id=p_product_id and company_id=p_company_id and branch_id=p_branch_id;
  get diagnostics v_count=row_count;
  return v_count>0;
end; $$;
revoke all on function public.delete_product_photo(uuid,uuid,uuid) from public;
grant execute on function public.delete_product_photo(uuid,uuid,uuid) to authenticated;
