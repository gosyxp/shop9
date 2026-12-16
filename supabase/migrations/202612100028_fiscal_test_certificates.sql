-- R20.1: protected local test-certificate metadata. Never a production fiscal credential.
create table public.fiscal_test_certificates(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,branch_id uuid not null,storage_id uuid not null unique,
 thumbprint text not null check(thumbprint ~ '^[A-Fa-f0-9]{40}$'),
 subject text not null check(length(subject) between 10 and 500),
 issuer text not null check(length(issuer) between 10 and 500),
 not_before timestamptz not null,not_after timestamptz not null,
 active boolean not null default true,test_only boolean not null default true check(test_only),
 created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 deactivated_by uuid references auth.users(id),deactivated_at timestamptz,
 unique(company_id,branch_id,id),unique(company_id,branch_id,thumbprint),
 foreign key(company_id,branch_id) references public.branches(company_id,id),
 check(not_after>not_before),
 check((active and deactivated_at is null and deactivated_by is null) or
  (not active and deactivated_at is not null and deactivated_by is not null)));
create unique index fiscal_test_one_active_per_branch on public.fiscal_test_certificates(company_id,branch_id) where active;
create table public.fiscal_test_certificate_events(
 id bigint generated always as identity primary key,company_id uuid not null,branch_id uuid not null,
 certificate_id uuid not null,kind text not null check(kind in ('installed','deactivated','signature_test')),
 result text not null check(result in ('ok','failed')),
 actor_id uuid not null references auth.users(id),created_at timestamptz not null default now(),
 foreign key(company_id,branch_id,certificate_id) references public.fiscal_test_certificates(company_id,branch_id,id));
create index fiscal_test_certificate_events_scope on public.fiscal_test_certificate_events(company_id,branch_id,created_at desc);
alter table public.fiscal_test_certificates enable row level security;
alter table public.fiscal_test_certificate_events enable row level security;
create policy fiscal_test_certificates_read on public.fiscal_test_certificates for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_test_certificate_events_read on public.fiscal_test_certificate_events for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_test_certificates,public.fiscal_test_certificate_events to authenticated;

create function public.register_fiscal_test_certificate(p_company_id uuid,p_branch_id uuid,p_storage_id uuid,
 p_thumbprint text,p_subject text,p_issuer text,p_not_before timestamptz,p_not_after timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'certificate permission denied' using errcode='42501';end if;
 if p_storage_id is null or p_thumbprint !~ '^[A-Fa-f0-9]{40}$'
  or p_subject not like '%TR CONTROL TEST ONLY%' or p_subject<>p_issuer
  or length(p_subject)>500 or p_not_before>now() or p_not_after<=now()
  then raise exception 'invalid test certificate metadata';end if;
 update public.fiscal_test_certificates set active=false,deactivated_by=auth.uid(),deactivated_at=clock_timestamp()
  where company_id=p_company_id and branch_id=p_branch_id and active;
 insert into public.fiscal_test_certificates(company_id,branch_id,storage_id,thumbprint,subject,issuer,
  not_before,not_after,created_by)
 values(p_company_id,p_branch_id,p_storage_id,upper(p_thumbprint),p_subject,p_issuer,
  p_not_before,p_not_after,auth.uid()) returning id into v_id;
 insert into public.fiscal_test_certificate_events(company_id,branch_id,certificate_id,kind,result,actor_id)
 values(p_company_id,p_branch_id,v_id,'installed','ok',auth.uid());
 return v_id;
end;$$;
revoke all on function public.register_fiscal_test_certificate(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz) from public;
grant execute on function public.register_fiscal_test_certificate(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz) to authenticated;

create function public.record_fiscal_test_signature(p_certificate_id uuid,p_result text)
returns void language plpgsql security definer set search_path='' as $$
declare v_cert public.fiscal_test_certificates%rowtype;
begin
 select * into v_cert from public.fiscal_test_certificates where id=p_certificate_id;
 if not found or not public.has_pos_permission(v_cert.company_id,v_cert.branch_id,'pos.manage') then
  raise exception 'certificate unavailable' using errcode='42501';end if;
 if not v_cert.active or p_result not in ('ok','failed') then raise exception 'invalid signature test event';end if;
 insert into public.fiscal_test_certificate_events(company_id,branch_id,certificate_id,kind,result,actor_id)
 values(v_cert.company_id,v_cert.branch_id,v_cert.id,'signature_test',p_result,auth.uid());
end;$$;
revoke all on function public.record_fiscal_test_signature(uuid,text) from public;
grant execute on function public.record_fiscal_test_signature(uuid,text) to authenticated;

create function public.deactivate_fiscal_test_certificate(p_certificate_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_cert public.fiscal_test_certificates%rowtype;
begin
 select * into v_cert from public.fiscal_test_certificates where id=p_certificate_id for update;
 if not found or not public.has_pos_permission(v_cert.company_id,v_cert.branch_id,'pos.manage') then
  raise exception 'certificate unavailable' using errcode='42501';end if;
 if not v_cert.active then return;end if;
 update public.fiscal_test_certificates set active=false,deactivated_by=auth.uid(),deactivated_at=clock_timestamp()
  where id=p_certificate_id;
 insert into public.fiscal_test_certificate_events(company_id,branch_id,certificate_id,kind,result,actor_id)
 values(v_cert.company_id,v_cert.branch_id,v_cert.id,'deactivated','ok',auth.uid());
end;$$;
revoke all on function public.deactivate_fiscal_test_certificate(uuid) from public;
grant execute on function public.deactivate_fiscal_test_certificate(uuid) to authenticated;
