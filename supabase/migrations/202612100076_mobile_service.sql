-- An operator records the customer's visit explicitly. No location is collected.
create table public.customer_visits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,branch_id uuid not null,customer_id uuid not null,
  operator_id uuid not null references auth.users(id),request_key uuid not null unique,
  purpose text not null check(purpose in ('sale','quote','support')),
  outcome text check(outcome in ('served','follow_up','cancelled')),
  started_at timestamptz not null default clock_timestamp(),finished_at timestamptz,
  foreign key(company_id,branch_id) references public.branches(company_id,id),
  foreign key(company_id,customer_id) references public.customers(company_id,id),
  check((outcome is null)=(finished_at is null)),
  check(finished_at is null or finished_at>=started_at)
);
create unique index visit_one_active on public.customer_visits(company_id,branch_id,operator_id) where finished_at is null;
create index visit_recent on public.customer_visits(company_id,branch_id,operator_id,started_at desc);
alter table public.customer_visits enable row level security;
create policy visits_own on public.customer_visits for select to authenticated using
  (operator_id=auth.uid() and public.has_pos_permission(company_id,branch_id,'pos.sell'));
revoke all on public.customer_visits from public,authenticated;
grant select(id,company_id,branch_id,operator_id,customer_id,purpose,outcome,started_at,finished_at)
  on public.customer_visits to authenticated;

create function public.record_customer_visit(p_company_id uuid,p_branch_id uuid,p_action text,
  p_customer_id uuid,p_key uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.customer_visits%rowtype;
begin
  if actor is null or not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell')
    then raise exception 'visit denied' using errcode='42501';end if;
  if p_key is null or p_customer_id is null or p_reason is null then raise exception 'invalid visit';end if;
  perform pg_advisory_xact_lock(hashtextextended('visit:'||p_branch_id::text||':'||actor::text,0));
  if p_action='start' and p_reason in ('sale','quote','support') then
    select * into v from public.customer_visits where request_key=p_key;
    if found then
      if v.operator_id=actor and v.company_id=p_company_id and v.branch_id=p_branch_id
        and v.customer_id=p_customer_id and v.purpose=p_reason then return v.id;end if;
      raise exception 'visit key mismatch';
    end if;
    perform 1 from public.customers where id=p_customer_id and company_id=p_company_id and active for share;
    if not found then raise exception 'customer unavailable';end if;
    if exists(select from public.customer_visits where company_id=p_company_id and branch_id=p_branch_id
      and operator_id=actor and finished_at is null) then raise exception 'another visit open';end if;
    insert into public.customer_visits(company_id,branch_id,operator_id,customer_id,request_key,purpose)
      values(p_company_id,p_branch_id,actor,p_customer_id,p_key,p_reason) returning * into v;
  elsif p_action='finish' and p_reason in ('served','follow_up','cancelled') then
    select * into v from public.customer_visits where id=p_key and company_id=p_company_id and branch_id=p_branch_id
      and customer_id=p_customer_id and operator_id=actor for update;
    if not found then raise exception 'visit unavailable';end if;
    if v.outcome=p_reason then return v.id;end if;
    if v.outcome is not null then raise exception 'visit already closed';end if;
    update public.customer_visits set outcome=p_reason,finished_at=clock_timestamp() where id=v.id;
  else raise exception 'invalid visit';end if;
  return v.id;
end;$$;
revoke all on function public.record_customer_visit(uuid,uuid,text,uuid,uuid,text) from public;
grant execute on function public.record_customer_visit(uuid,uuid,text,uuid,uuid,text) to authenticated;

create function public.mobile_activity(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();zone_name text;today date;start_at timestamptz;end_at timestamptz;
begin
  if actor is null or not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell')
    then raise exception 'visit denied' using errcode='42501';end if;
  zone_name:=public.company_timezone(p_company_id);
  today:=(now() at time zone zone_name)::date;
  start_at:=today::timestamp at time zone zone_name;
  end_at:=(today+1)::timestamp at time zone zone_name;
  return (with tickets as (
    select id,total_cents from public.sales where company_id=p_company_id and branch_id=p_branch_id
      and completed_at>=start_at and completed_at<end_at
  ), visits as (
    select v.id,v.customer_id,c.name,v.purpose,v.outcome,v.started_at,v.finished_at
      from public.customer_visits v join public.customers c on c.id=v.customer_id and c.company_id=v.company_id
      where v.company_id=p_company_id and v.branch_id=p_branch_id and v.operator_id=actor
      order by (v.finished_at is null) desc,v.started_at desc,v.id limit 21
  ) select jsonb_build_object('zone',zone_name,'gross',coalesce((select sum(total_cents) from tickets),0),
    'refunds',coalesce((select sum(refund_cents) from public.sale_returns where company_id=p_company_id and branch_id=p_branch_id
      and created_at>=start_at and created_at<end_at),0),
    'sold',(select count(*) from tickets),'customers',(select count(*) from public.customers where company_id=p_company_id and active),
    'visits',coalesce((select jsonb_agg(v order by (v.finished_at is null) desc,v.started_at desc,v.id) from visits v),'[]'::jsonb)));
end;$$;
revoke all on function public.mobile_activity(uuid,uuid) from public;
grant execute on function public.mobile_activity(uuid,uuid) to authenticated;
