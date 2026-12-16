create function public.commercial_customer_summary(p_document_id uuid)
returns table(name text,tax_id text,phone text)
language plpgsql stable security definer set search_path='' as $$
declare v_document public.commercial_documents%rowtype;
begin
  select * into v_document from public.commercial_documents where id=p_document_id;
  if not found or not public.can_read_commercial_document(p_document_id)
    then raise exception 'commercial customer access denied' using errcode='42501';end if;
  return query select c.name,c.tax_id,c.phone from public.customers c
    where c.company_id=v_document.company_id and c.id=v_document.customer_id;
end; $$;
revoke all on function public.commercial_customer_summary(uuid) from public;
grant execute on function public.commercial_customer_summary(uuid) to authenticated;
