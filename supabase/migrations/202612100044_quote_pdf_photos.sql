alter table public.company_commercial_profiles
  add column quote_pdf_photos boolean not null default false;

create function public.set_quote_pdf_photos(p_company_id uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.has_company_permission(p_company_id,'company.write') then
    raise exception 'company profile permission denied' using errcode='42501';
  end if;
  if p_enabled is null then raise exception 'invalid photo preference'; end if;
  insert into public.company_commercial_profiles(company_id,quote_pdf_photos,updated_by)
  values(p_company_id,p_enabled,auth.uid())
  on conflict(company_id) do update set quote_pdf_photos=excluded.quote_pdf_photos,
    updated_by=auth.uid(),updated_at=clock_timestamp();
  return p_enabled;
end; $$;
revoke all on function public.set_quote_pdf_photos(uuid,boolean) from public;
grant execute on function public.set_quote_pdf_photos(uuid,boolean) to authenticated;
