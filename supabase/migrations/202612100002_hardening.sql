-- Non-destructive hardening for installations that already applied the foundation.

-- Logos are displayed by browsers. Disallow active SVG content in uploaded files.
update storage.buckets
set allowed_mime_types = array['image/png','image/jpeg','image/webp']
where id = 'company-logos';

-- Preserve the audit trail when an Auth user is removed; identity retention still needs a policy.
alter table public.audit_events drop constraint if exists audit_events_actor_id_fkey;
alter table public.audit_events
  add constraint audit_events_actor_id_fkey foreign key (actor_id) references auth.users(id) on delete set null;

create or replace function public.audit_operational_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_new jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
begin
  if tg_table_name = 'financial_entries' then
    v_old := v_old - 'description';
    v_new := v_new - 'description';
  end if;
  insert into public.audit_events (company_id,branch_id,actor_id,entity,entity_id,action,old_data,new_data)
  values ((v_row->>'company_id')::uuid,(v_row->>'branch_id')::uuid,auth.uid(),tg_table_name,v_row->>'id',tg_op,v_old,v_new);
  return coalesce(new,old);
end; $$;

create or replace function public.audit_administrative_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_new jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_company_id uuid;
  v_branch_id uuid;
begin
  v_company_id := case when tg_table_name = 'companies' then (v_row->>'id')::uuid else (v_row->>'company_id')::uuid end;
  v_branch_id := case when tg_table_name = 'branches' then (v_row->>'id')::uuid
    when tg_table_name = 'branch_memberships' then (v_row->>'branch_id')::uuid else null end;
  if tg_table_name in ('companies','branches') then
    v_old := v_old - 'tax_id' - 'address' - 'logo_path';
    v_new := v_new - 'tax_id' - 'address' - 'logo_path';
  end if;
  insert into public.audit_events (company_id,branch_id,actor_id,entity,entity_id,action,old_data,new_data)
  values (v_company_id,v_branch_id,auth.uid(),tg_table_name,
    case when tg_table_name = 'companies' then v_row->>'id'
      when tg_table_name = 'branches' then v_row->>'id'
      when tg_table_name = 'company_memberships' then v_row->>'user_id'
      when tg_table_name = 'branch_memberships' then (v_row->>'branch_id') || ':' || (v_row->>'user_id')
      else v_row->>'company_id' end,
    tg_op,v_old,v_new);
  return coalesce(new,old);
end; $$;

create trigger audit_company_admin after insert or update on public.companies
for each row execute function public.audit_administrative_change();
create trigger audit_branch_admin after insert or update on public.branches
for each row execute function public.audit_administrative_change();
create trigger audit_membership_admin after insert or update or delete on public.company_memberships
for each row execute function public.audit_administrative_change();
create trigger audit_branch_membership_admin after insert or update or delete on public.branch_memberships
for each row execute function public.audit_administrative_change();
create trigger audit_settings_admin after update on public.company_settings
for each row execute function public.audit_administrative_change();
