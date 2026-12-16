-- TR Control: tenant and branch isolation. Apply with Supabase CLI or SQL editor.
create extension if not exists pgcrypto;

create type public.member_role as enum ('owner', 'admin', 'manager', 'operator', 'viewer');
create type public.member_status as enum ('active', 'invited', 'suspended');
create type public.financial_kind as enum ('income', 'expense');
create type public.financial_status as enum ('open', 'settled', 'cancelled');

create or replace function public.is_valid_tax_id(p_value text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare v_length integer := length(p_value); v_position integer; v_index integer; v_sum integer; v_digit integer; v_weights integer[];
begin
  if p_value !~ '^[0-9]{11}([0-9]{3})?$' or p_value ~ '^([0-9])\1+$' then return false; end if;
  if v_length = 11 then
    for v_position in 9..10 loop
      v_sum := 0;
      for v_index in 1..v_position loop
        v_sum := v_sum + substring(p_value from v_index for 1)::integer * (v_position + 2 - v_index);
      end loop;
      v_digit := mod(mod(v_sum * 10, 11), 10);
      if substring(p_value from v_position + 1 for 1)::integer <> v_digit then return false; end if;
    end loop;
  else
    for v_position in 12..13 loop
      v_weights := case when v_position = 12 then array[5,4,3,2,9,8,7,6,5,4,3,2] else array[6,5,4,3,2,9,8,7,6,5,4,3,2] end;
      v_sum := 0;
      for v_index in 1..v_position loop
        v_sum := v_sum + substring(p_value from v_index for 1)::integer * v_weights[v_index];
      end loop;
      v_digit := 11 - mod(v_sum, 11);
      if v_digit >= 10 then v_digit := 0; end if;
      if substring(p_value from v_position + 1 for 1)::integer <> v_digit then return false; end if;
    end loop;
  end if;
  return true;
end; $$;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  tax_id text not null unique check (public.is_valid_tax_id(tax_id)),
  legal_name text not null check (length(trim(legal_name)) between 2 and 160),
  trade_name text not null check (length(trim(trade_name)) between 2 and 120),
  segment text not null check (segment in ('supermarket','grocery','bakery','electrical','construction','furniture','fashion','technology','auto_parts','distribution','pet','variety','services','general')),
  logo_path text,
  address jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  code text not null,
  name text not null check (length(trim(name)) between 2 and 120),
  tax_id text,
  address jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, code)
);

create table public.company_memberships (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'viewer',
  status public.member_status not null default 'active',
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table public.branch_memberships (
  company_id uuid not null,
  branch_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (branch_id, user_id),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete cascade,
  foreign key (company_id, user_id) references public.company_memberships(company_id, user_id) on delete cascade
);

create table public.company_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  features jsonb not null default '{}'::jsonb,
  fiscal jsonb not null default '{}'::jsonb,
  locale text not null default 'pt-BR',
  timezone text not null default 'America/Sao_Paulo',
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  company_id uuid primary key references public.companies(id) on delete cascade,
  plan_code text not null default 'starter',
  status text not null default 'trial' check (status in ('trial','active','past_due','cancelled')),
  trial_ends_at timestamptz,
  current_period_ends_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  branch_id uuid not null,
  sku text,
  barcode text,
  name text not null check (length(trim(name)) between 2 and 200),
  kind text not null default 'product' check (kind in ('product','service')),
  unit text not null default 'UN',
  sale_price_cents bigint not null default 0 check (sale_price_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, branch_id, sku),
  unique (company_id, branch_id, barcode),
  unique (company_id, branch_id, id),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict
);

create table public.stock_locations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  branch_id uuid not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (company_id, branch_id, id),
  unique (branch_id, name),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict
);

create table public.stock_balances (
  company_id uuid not null,
  branch_id uuid not null,
  location_id uuid not null,
  product_id uuid not null,
  quantity numeric(18,4) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (location_id, product_id),
  foreign key (company_id, branch_id, location_id) references public.stock_locations(company_id, branch_id, id) on delete restrict,
  foreign key (company_id, branch_id, product_id) references public.products(company_id, branch_id, id) on delete restrict
);

create table public.financial_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  branch_id uuid not null,
  kind public.financial_kind not null,
  status public.financial_status not null default 'open',
  description text not null,
  amount_cents bigint not null check (amount_cents > 0),
  due_at date,
  settled_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  check ((status = 'settled') = (settled_at is not null))
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id),
  branch_id uuid,
  actor_id uuid references auth.users(id),
  entity text not null,
  entity_id text not null,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now(),
  foreign key (company_id, branch_id) references public.branches(company_id, id)
);

create index on public.company_memberships (user_id, status);
create index on public.branch_memberships (user_id, branch_id);
create index on public.branches (company_id, active);
create index on public.products (company_id, branch_id, active);
create index on public.financial_entries (company_id, branch_id, status, created_at desc);
create index on public.audit_events (company_id, branch_id, created_at desc);

-- SECURITY DEFINER helpers are deliberately small and derive identity from auth.uid().
create or replace function public.is_company_member(p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function public.has_company_permission(p_company_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_memberships m
    where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.status = 'active'
    and (
      m.role in ('owner','admin')
      or (m.role = 'manager' and p_permission in ('company.read','branch.read','products.read','products.write','stock.read','stock.write','finance.read','finance.write','members.read'))
      or (m.role = 'operator' and p_permission in ('company.read','branch.read','products.read','stock.read'))
      or (m.role = 'viewer' and p_permission in ('company.read','branch.read','products.read','stock.read'))
    )
  );
$$;

create or replace function public.has_branch_permission(p_company_id uuid, p_branch_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.branches b join public.company_memberships m on m.company_id = b.company_id
    where b.id = p_branch_id and b.company_id = p_company_id and b.active
      and m.user_id = (select auth.uid()) and m.status = 'active'
      and (m.role in ('owner','admin') or exists (
        select 1 from public.branch_memberships bm
        where bm.company_id = p_company_id and bm.branch_id = p_branch_id and bm.user_id = m.user_id
      ))
      and public.has_company_permission(p_company_id, p_permission)
  );
$$;

revoke all on function public.is_company_member(uuid) from public;
revoke all on function public.has_company_permission(uuid,text) from public;
revoke all on function public.has_branch_permission(uuid,uuid,text) from public;
grant execute on function public.is_company_member(uuid) to authenticated;
grant execute on function public.has_company_permission(uuid,text) to authenticated;
grant execute on function public.has_branch_permission(uuid,uuid,text) to authenticated;

alter table public.companies enable row level security;
alter table public.branches enable row level security;
alter table public.company_memberships enable row level security;
alter table public.branch_memberships enable row level security;
alter table public.company_settings enable row level security;
alter table public.subscriptions enable row level security;
alter table public.products enable row level security;
alter table public.stock_locations enable row level security;
alter table public.stock_balances enable row level security;
alter table public.financial_entries enable row level security;
alter table public.audit_events enable row level security;

create policy companies_read on public.companies for select to authenticated using (public.has_company_permission(id,'company.read'));
create policy companies_update on public.companies for update to authenticated using (public.has_company_permission(id,'company.write')) with check (public.has_company_permission(id,'company.write'));
create policy branches_read on public.branches for select to authenticated using (public.has_branch_permission(company_id,id,'branch.read'));
-- Branch creation is transactional through create_branch_with_location().
create policy memberships_read on public.company_memberships for select to authenticated using (user_id = (select auth.uid()) or public.has_company_permission(company_id,'members.read'));
-- Membership mutations must go through explicit server-side workflows to prevent role escalation.
create policy branch_memberships_read on public.branch_memberships for select to authenticated using (user_id = (select auth.uid()) or public.has_company_permission(company_id,'members.read'));
create policy settings_read on public.company_settings for select to authenticated using (public.has_company_permission(company_id,'company.write'));
create policy settings_update on public.company_settings for update to authenticated using (public.has_company_permission(company_id,'company.write')) with check (public.has_company_permission(company_id,'company.write'));
create policy subscriptions_read on public.subscriptions for select to authenticated using (public.has_company_permission(company_id,'company.read'));
create policy products_read on public.products for select to authenticated using (public.has_branch_permission(company_id,branch_id,'products.read'));
create policy products_insert on public.products for insert to authenticated with check (public.has_branch_permission(company_id,branch_id,'products.write'));
create policy products_update on public.products for update to authenticated using (public.has_branch_permission(company_id,branch_id,'products.write')) with check (public.has_branch_permission(company_id,branch_id,'products.write'));
create policy locations_read on public.stock_locations for select to authenticated using (public.has_branch_permission(company_id,branch_id,'stock.read'));
create policy locations_write on public.stock_locations for all to authenticated using (public.has_branch_permission(company_id,branch_id,'stock.write')) with check (public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy balances_read on public.stock_balances for select to authenticated using (public.has_branch_permission(company_id,branch_id,'stock.read'));
create policy balances_write on public.stock_balances for all to authenticated using (public.has_branch_permission(company_id,branch_id,'stock.write')) with check (public.has_branch_permission(company_id,branch_id,'stock.write'));
create policy finance_read on public.financial_entries for select to authenticated using (public.has_branch_permission(company_id,branch_id,'finance.read'));
create policy finance_insert on public.financial_entries for insert to authenticated with check (public.has_branch_permission(company_id,branch_id,'finance.write') and created_by = (select auth.uid()));
create policy finance_update on public.financial_entries for update to authenticated using (public.has_branch_permission(company_id,branch_id,'finance.write')) with check (public.has_branch_permission(company_id,branch_id,'finance.write'));
create policy audit_read on public.audit_events for select to authenticated using (public.has_company_permission(company_id,'audit.read') and (branch_id is null or public.has_branch_permission(company_id,branch_id,'branch.read')));

create or replace function public.audit_operational_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_row jsonb; v_previous jsonb;
begin
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_previous := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  insert into public.audit_events (company_id,branch_id,actor_id,entity,entity_id,action,old_data,new_data)
  values ((v_row->>'company_id')::uuid,(v_row->>'branch_id')::uuid,auth.uid(),tg_table_name,v_row->>'id',tg_op,v_previous,
    case when tg_op = 'DELETE' then null else v_row end);
  return coalesce(new,old);
end; $$;

create trigger audit_product_changes after insert or update or delete on public.products
for each row execute function public.audit_operational_change();
create trigger audit_financial_changes after insert or update or delete on public.financial_entries
for each row execute function public.audit_operational_change();

create or replace function public.financial_summary(p_company_id uuid, p_branch_id uuid)
returns table(income_cents numeric, expense_cents numeric)
language sql stable security invoker set search_path = '' as $$
  select
    coalesce(sum(amount_cents) filter (where kind = 'income'), 0),
    coalesce(sum(amount_cents) filter (where kind = 'expense'), 0)
  from public.financial_entries
  where company_id = p_company_id and branch_id = p_branch_id and status = 'settled'
    and public.has_branch_permission(p_company_id,p_branch_id,'finance.read');
$$;
revoke all on function public.financial_summary(uuid,uuid) from public;
grant execute on function public.financial_summary(uuid,uuid) to authenticated;

create or replace function public.create_company_with_branch(
  p_trade_name text, p_legal_name text, p_tax_id text, p_segment text, p_branch_name text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_company_id uuid; v_branch_id uuid; v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if length(trim(p_trade_name)) not between 2 and 120 or length(trim(p_legal_name)) not between 2 and 160
    or length(trim(p_branch_name)) not between 2 and 120 or not public.is_valid_tax_id(p_tax_id)
    or p_segment not in ('supermarket','grocery','bakery','electrical','construction','furniture','fashion','technology','auto_parts','distribution','pet','variety','services','general')
  then raise exception 'invalid company details'; end if;
  insert into public.companies (trade_name,legal_name,tax_id,segment) values (trim(p_trade_name),trim(p_legal_name),p_tax_id,p_segment) returning id into v_company_id;
  insert into public.company_memberships (company_id,user_id,role) values (v_company_id,v_user_id,'owner');
  insert into public.branches (company_id,code,name) values (v_company_id,'MATRIZ',trim(p_branch_name)) returning id into v_branch_id;
  insert into public.company_settings (company_id) values (v_company_id);
  insert into public.subscriptions (company_id,trial_ends_at) values (v_company_id,now() + interval '14 days');
  insert into public.stock_locations (company_id,branch_id,name) values (v_company_id,v_branch_id,'Principal');
  return jsonb_build_object('company_id',v_company_id,'branch_id',v_branch_id);
end; $$;

revoke all on function public.create_company_with_branch(text,text,text,text,text) from public;
grant execute on function public.create_company_with_branch(text,text,text,text,text) to authenticated;

create or replace function public.create_branch_with_location(p_company_id uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_branch_id uuid;
begin
  if not public.has_company_permission(p_company_id,'branch.write') then raise exception 'permission denied'; end if;
  if p_name is null or length(trim(p_name)) not between 2 and 120 then raise exception 'invalid branch name'; end if;
  insert into public.branches (company_id,code,name)
  values (p_company_id,'BR-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),trim(p_name))
  returning id into v_branch_id;
  insert into public.stock_locations (company_id,branch_id,name) values (p_company_id,v_branch_id,'Principal');
  return v_branch_id;
end; $$;

revoke all on function public.create_branch_with_location(uuid,text) from public;
grant execute on function public.create_branch_with_location(uuid,text) to authenticated;

-- Private logos; path must start with the tenant UUID. Signed URLs should be issued server-side.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('company-logos','company-logos',false,5242880,array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do nothing;
create policy logos_read on storage.objects for select to authenticated using (bucket_id = 'company-logos' and case when split_part(name,'/',1) ~ '^[0-9a-fA-F-]{36}$' then public.is_company_member((split_part(name,'/',1))::uuid) else false end);
create policy logos_insert on storage.objects for insert to authenticated with check (bucket_id = 'company-logos' and case when split_part(name,'/',1) ~ '^[0-9a-fA-F-]{36}$' then public.has_company_permission((split_part(name,'/',1))::uuid,'company.write') else false end);
create policy logos_update on storage.objects for update to authenticated using (bucket_id = 'company-logos' and case when split_part(name,'/',1) ~ '^[0-9a-fA-F-]{36}$' then public.has_company_permission((split_part(name,'/',1))::uuid,'company.write') else false end) with check (bucket_id = 'company-logos' and case when split_part(name,'/',1) ~ '^[0-9a-fA-F-]{36}$' then public.has_company_permission((split_part(name,'/',1))::uuid,'company.write') else false end);
create policy logos_delete on storage.objects for delete to authenticated using (bucket_id = 'company-logos' and case when split_part(name,'/',1) ~ '^[0-9a-fA-F-]{36}$' then public.has_company_permission((split_part(name,'/',1))::uuid,'company.write') else false end);
