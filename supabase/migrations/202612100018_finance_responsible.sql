-- R17: optional accountable person on manual financial entries.
alter table public.financial_entries
  add column if not exists responsible_name text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='financial_responsible_name_length' and conrelid='public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_responsible_name_length
      check (responsible_name is null or length(responsible_name) between 1 and 120);
  end if;
end $$;

grant select(responsible_name) on public.financial_entries to authenticated;

create or replace function public.create_financial_entry_with_responsible(
  p_company_id uuid,p_branch_id uuid,p_kind public.financial_kind,
  p_description text,p_amount_cents bigint,p_due_at date,p_counterparty text,
  p_category text,p_installments integer,p_request_key uuid,p_responsible_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_name text:=nullif(trim(p_responsible_name),'');
begin
  if length(coalesce(p_responsible_name,''))>120 or length(coalesce(v_name,''))>120 then
    raise exception 'invalid responsible name';
  end if;
  v_id:=public.create_financial_entry(p_company_id,p_branch_id,p_kind,p_description,
    p_amount_cents,p_due_at,p_counterparty,p_category,p_installments,p_request_key);
  if v_name is not null then
    update public.financial_entries set responsible_name=v_name
      where company_id=p_company_id and branch_id=p_branch_id and request_key=p_request_key
        and source_kind='manual' and responsible_name is null;
    if exists (select 1 from public.financial_entries
      where company_id=p_company_id and branch_id=p_branch_id and request_key=p_request_key
        and responsible_name is distinct from v_name) then
      raise exception 'responsible name conflicts with existing request';
    end if;
  end if;
  return v_id;
end; $$;

revoke all on function public.create_financial_entry_with_responsible(uuid,uuid,public.financial_kind,text,bigint,date,text,text,integer,uuid,text) from public;
grant execute on function public.create_financial_entry_with_responsible(uuid,uuid,public.financial_kind,text,bigint,date,text,text,integer,uuid,text) to authenticated;
