-- Reject malformed tenant prefixes without attempting a UUID cast inside RLS.
create or replace function public.logo_company_id(p_path text) returns uuid
language sql immutable set search_path='' as $$
  select case when split_part(p_path,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_path,'/',1)::uuid else null::uuid end
$$;
revoke all on function public.logo_company_id(text) from public;
grant execute on function public.logo_company_id(text) to authenticated;
drop policy logos_read on storage.objects;
drop policy logos_insert on storage.objects;
drop policy logos_update on storage.objects;
drop policy logos_delete on storage.objects;
create policy logos_read on storage.objects for select to authenticated
  using(bucket_id='company-logos' and public.is_company_member(public.logo_company_id(name)));
create policy logos_insert on storage.objects for insert to authenticated
  with check(bucket_id='company-logos' and public.has_company_permission(public.logo_company_id(name),'company.write'));
create policy logos_update on storage.objects for update to authenticated
  using(bucket_id='company-logos' and public.has_company_permission(public.logo_company_id(name),'company.write'))
  with check(bucket_id='company-logos' and public.has_company_permission(public.logo_company_id(name),'company.write'));
create policy logos_delete on storage.objects for delete to authenticated
  using(bucket_id='company-logos' and public.has_company_permission(public.logo_company_id(name),'company.write'));
