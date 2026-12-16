-- Durable, scope-specific number reservation for synthetic fiscal exercises only.
create table public.fiscal_number_sequences(
 company_id uuid not null,branch_id uuid not null,environment text not null check(environment='synthetic'),
 model text not null check(model in ('55','65')),series integer not null check(series between 1 and 999),
 next_number integer not null default 1 check(next_number between 1 and 1000000000),
 updated_at timestamptz not null default now(),
 primary key(company_id,branch_id,environment,model,series),
 foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create table public.fiscal_number_assignments(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,branch_id uuid not null,draft_id uuid not null,
 environment text not null check(environment='synthetic'),
 model text not null check(model in ('55','65')),series integer not null check(series between 1 and 999),
 number integer not null check(number between 1 and 999999999),
 reserved_by uuid not null references auth.users(id),reserved_at timestamptz not null default now(),
 unique(company_id,branch_id,draft_id),unique(company_id,branch_id,environment,model,series,number),
 foreign key(company_id,branch_id,draft_id) references public.fiscal_drafts(company_id,branch_id,id),
 foreign key(company_id,branch_id,environment,model,series)
  references public.fiscal_number_sequences(company_id,branch_id,environment,model,series)
);
create index fiscal_number_assignments_scope on public.fiscal_number_assignments(company_id,branch_id,reserved_at desc);
alter table public.fiscal_number_sequences enable row level security;
alter table public.fiscal_number_assignments enable row level security;
create policy fiscal_number_sequences_read on public.fiscal_number_sequences for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_number_assignments_read on public.fiscal_number_assignments for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_number_sequences,public.fiscal_number_assignments to authenticated;

create function public.reserve_synthetic_fiscal_number(p_company_id uuid,p_branch_id uuid,p_draft_id uuid,p_series integer)
returns integer language plpgsql security definer set search_path='' as $$
declare v_draft public.fiscal_drafts%rowtype;v_existing public.fiscal_number_assignments%rowtype;v_number integer;
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'fiscal number permission denied' using errcode='42501';end if;
 if p_series not between 1 and 999 then raise exception 'invalid fiscal series';end if;
 select * into v_draft from public.fiscal_drafts where id=p_draft_id and company_id=p_company_id
  and branch_id=p_branch_id and environment='synthetic' and authority_status='not_submitted';
 if not found then raise exception 'synthetic draft unavailable';end if;
 select * into v_existing from public.fiscal_number_assignments where draft_id=p_draft_id
  and company_id=p_company_id and branch_id=p_branch_id;
 if found then
  if v_existing.series<>p_series then raise exception 'fiscal series cannot change after reservation';end if;
  return v_existing.number;
 end if;
 insert into public.fiscal_number_sequences(company_id,branch_id,environment,model,series)
 values(p_company_id,p_branch_id,'synthetic',v_draft.model,p_series) on conflict do nothing;
 select next_number into v_number from public.fiscal_number_sequences where company_id=p_company_id
  and branch_id=p_branch_id and environment='synthetic' and model=v_draft.model and series=p_series for update;
 -- Recheck after locking: another terminal may have reserved this draft meanwhile.
 select * into v_existing from public.fiscal_number_assignments where draft_id=p_draft_id
  and company_id=p_company_id and branch_id=p_branch_id;
 if found then
  if v_existing.series<>p_series then raise exception 'fiscal series cannot change after reservation';end if;
  return v_existing.number;
 end if;
 if v_number>999999999 then raise exception 'fiscal number range exhausted';end if;
 insert into public.fiscal_number_assignments(company_id,branch_id,draft_id,environment,model,series,number,reserved_by)
 values(p_company_id,p_branch_id,p_draft_id,'synthetic',v_draft.model,p_series,v_number,auth.uid());
 update public.fiscal_number_sequences set next_number=v_number+1,updated_at=clock_timestamp()
 where company_id=p_company_id and branch_id=p_branch_id and environment='synthetic'
  and model=v_draft.model and series=p_series;
 return v_number;
end;$$;
revoke all on function public.reserve_synthetic_fiscal_number(uuid,uuid,uuid,integer) from public;
grant execute on function public.reserve_synthetic_fiscal_number(uuid,uuid,uuid,integer) to authenticated;
