-- R20.2: durable local preparation queue. No official submission or authorization.
create table public.fiscal_execution_jobs(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,branch_id uuid not null,draft_id uuid not null,
 kind text not null check(kind in ('prepare','submit','consult')),
 environment text not null default 'synthetic' check(environment in ('synthetic','homologation')),
 provider text not null default 'local' check(provider in ('local','sefaz_ba','nuvem_fiscal','focus_nfe','tecnospeed')),
 state text not null default 'queued' check(state in ('queued','leased','needs_reconcile','validated_synthetic','rejected','blocked')),
 request_key uuid not null,attempts integer not null default 0 check(attempts>=0),
 lease_token uuid,lease_until timestamptz,result jsonb not null default '{}'::jsonb,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(company_id,branch_id,id),unique(company_id,branch_id,request_key),
 foreign key(company_id,branch_id,draft_id) references public.fiscal_drafts(company_id,branch_id,id),
 foreign key(company_id,branch_id) references public.branches(company_id,id),
 check((state='leased' and lease_token is not null and lease_until is not null) or
       (state<>'leased' and lease_token is null and lease_until is null)),
 check((environment='synthetic' and provider='local') or
       (environment='homologation' and provider<>'local')),
 check(kind<>'submit' or environment='homologation')
);
create unique index fiscal_execution_one_active_per_draft on public.fiscal_execution_jobs(draft_id,kind,environment)
 where state in ('queued','leased','needs_reconcile');
create index fiscal_execution_ready on public.fiscal_execution_jobs(state,created_at) where state='queued';
create table public.fiscal_execution_events(
 id bigint generated always as identity primary key,
 company_id uuid not null,branch_id uuid not null,job_id uuid not null,
 kind text not null check(kind in ('queued','claimed','lease_expired','validated_synthetic','rejected','blocked')),
 details jsonb not null default '{}'::jsonb,created_at timestamptz not null default now(),
 foreign key(company_id,branch_id,job_id) references public.fiscal_execution_jobs(company_id,branch_id,id)
);
create index fiscal_execution_events_job on public.fiscal_execution_events(job_id,created_at);
alter table public.fiscal_execution_jobs enable row level security;
alter table public.fiscal_execution_events enable row level security;
create policy fiscal_execution_jobs_read on public.fiscal_execution_jobs for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_execution_events_read on public.fiscal_execution_events for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_execution_jobs,public.fiscal_execution_events to authenticated;

create function public.enqueue_fiscal_preparation(p_company_id uuid,p_branch_id uuid,p_draft_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_draft public.fiscal_drafts%rowtype;
begin
 if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
  raise exception 'fiscal queue permission denied' using errcode='42501';end if;
 if p_request_key is null then raise exception 'request key required';end if;
 select * into v_draft from public.fiscal_drafts where id=p_draft_id and company_id=p_company_id
  and branch_id=p_branch_id and environment='synthetic' and authority_status='not_submitted';
 if not found then raise exception 'synthetic draft outside scope';end if;
 select id into v_id from public.fiscal_execution_jobs where company_id=p_company_id
  and branch_id=p_branch_id and request_key=p_request_key;
 if found then
  if not exists(select 1 from public.fiscal_execution_jobs where id=v_id and draft_id=p_draft_id and kind='prepare')
   then raise exception 'request key reused for different draft';end if;
  return v_id;
 end if;
 insert into public.fiscal_execution_jobs(company_id,branch_id,draft_id,kind,request_key,created_by)
 values(p_company_id,p_branch_id,p_draft_id,'prepare',p_request_key,auth.uid())
 returning id into v_id;
 insert into public.fiscal_execution_events(company_id,branch_id,job_id,kind)
 values(p_company_id,p_branch_id,v_id,'queued');
 return v_id;
end;$$;
revoke all on function public.enqueue_fiscal_preparation(uuid,uuid,uuid,uuid) from public;
grant execute on function public.enqueue_fiscal_preparation(uuid,uuid,uuid,uuid) to authenticated;

-- Called only by the local PostgreSQL administrative worker, not by authenticated terminals.
create function public.claim_fiscal_preparation(p_lease_token uuid,p_seconds integer default 60)
returns public.fiscal_execution_jobs language plpgsql security definer set search_path='' as $$
declare v_job public.fiscal_execution_jobs%rowtype;
begin
 if p_lease_token is null or p_seconds not between 10 and 300 then raise exception 'invalid fiscal lease';end if;
 update public.fiscal_execution_jobs set state='needs_reconcile',lease_token=null,lease_until=null,
  updated_at=clock_timestamp() where state='leased' and lease_until<clock_timestamp();
 insert into public.fiscal_execution_events(company_id,branch_id,job_id,kind)
 select company_id,branch_id,id,'lease_expired' from public.fiscal_execution_jobs
 where state='needs_reconcile' and not exists(select 1 from public.fiscal_execution_events e
   where e.job_id=fiscal_execution_jobs.id and e.kind='lease_expired');
 select * into v_job from public.fiscal_execution_jobs where state='queued' and kind='prepare'
  and environment='synthetic' order by created_at,id for update skip locked limit 1;
 if not found then return null;end if;
 update public.fiscal_execution_jobs set state='leased',lease_token=p_lease_token,
  lease_until=clock_timestamp()+make_interval(secs=>p_seconds),attempts=attempts+1,
  updated_at=clock_timestamp() where id=v_job.id returning * into v_job;
 insert into public.fiscal_execution_events(company_id,branch_id,job_id,kind)
 values(v_job.company_id,v_job.branch_id,v_job.id,'claimed');
 return v_job;
end;$$;
revoke all on function public.claim_fiscal_preparation(uuid,integer) from public,authenticated;

create function public.finish_fiscal_preparation(p_job_id uuid,p_lease_token uuid,p_result jsonb,p_valid boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_job public.fiscal_execution_jobs%rowtype;v_state text;
begin
 select * into v_job from public.fiscal_execution_jobs where id=p_job_id for update;
 if not found or v_job.state<>'leased' or v_job.lease_token is distinct from p_lease_token
  or v_job.kind<>'prepare' or v_job.environment<>'synthetic' then raise exception 'fiscal lease unavailable';end if;
 if p_result is null or jsonb_typeof(p_result)<>'object' or pg_column_size(p_result)>16384
  then raise exception 'invalid fiscal result';end if;
 v_state:=case when p_valid then 'validated_synthetic' else 'rejected' end;
 update public.fiscal_execution_jobs set state=v_state,lease_token=null,lease_until=null,
  result=p_result,updated_at=clock_timestamp() where id=p_job_id;
 insert into public.fiscal_execution_events(company_id,branch_id,job_id,kind,details)
 values(v_job.company_id,v_job.branch_id,v_job.id,v_state,p_result);
end;$$;
revoke all on function public.finish_fiscal_preparation(uuid,uuid,jsonb,boolean) from public,authenticated;
