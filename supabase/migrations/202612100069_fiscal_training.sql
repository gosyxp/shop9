-- Exercise events are append-only and separate from fiscal authority status.
-- They never enqueue work for a certificate, bank or government endpoint.
create table public.fiscal_training_events(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,branch_id uuid not null,draft_id uuid not null,
  step int not null check(step between 1 and 200),
  result text not null check(result in ('approved','rejected','contingency','cancelled')),
  note text not null check(length(note)<=250),
  actor_id uuid not null references auth.users(id),created_at timestamptz not null default clock_timestamp(),
  request_key uuid not null,unique(company_id,branch_id,request_key),unique(draft_id,step),
  foreign key(company_id,branch_id,draft_id) references public.fiscal_drafts(company_id,branch_id,id));
create index fiscal_training_recent on public.fiscal_training_events(company_id,branch_id,created_at desc);
alter table public.fiscal_training_events enable row level security;
create policy fiscal_training_events_read on public.fiscal_training_events for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_training_events to authenticated;
revoke insert,update,delete on public.fiscal_training_events from authenticated;

create function public.simulate_fiscal_step(p_company_id uuid,p_branch_id uuid,p_draft_id uuid,
  p_result text,p_note text,p_step integer,p_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  d public.fiscal_drafts%rowtype;
  latest public.fiscal_training_events%rowtype;
  v_id uuid;v_series int;v_state text;detail text:=btrim(coalesce(p_note,''));
begin
  if not public.is_demo_ledger() or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'fiscal training unavailable' using errcode='42501';end if;
  if p_result is null or p_result not in ('approved','rejected','contingency','cancelled')
    or p_key is null or p_step is null or p_step not between 0 and 199 or length(detail)>250
    or (p_result='cancelled' and length(detail)<15) then raise exception 'invalid fiscal training event';end if;
  select * into d from public.fiscal_drafts where company_id=p_company_id and branch_id=p_branch_id
    and id=p_draft_id and environment='synthetic' and authority_status='not_submitted' for update;
  if not found then raise exception 'training draft unavailable';end if;
  select * into latest from public.fiscal_training_events where company_id=p_company_id and branch_id=p_branch_id
    and request_key=p_key;
  if found then
    if latest.draft_id<>p_draft_id or latest.result<>p_result or latest.note<>detail
      or latest.step<>p_step+1 or latest.actor_id<>auth.uid() then raise exception 'training request mismatch';end if;
    return latest.id;
  end if;
  select * into latest from public.fiscal_training_events where draft_id=d.id order by step desc limit 1;
  v_state:=coalesce(latest.result,'draft');
  if p_step<>coalesce(latest.step,0) then raise exception 'stale exercise';end if;
  if v_state='cancelled' or (v_state='approved')<>(p_result='cancelled') or
     (v_state='contingency' and p_result='contingency') or
     (v_state='rejected' and p_result<>'rejected' and length(detail)<5)
    then raise exception 'invalid training transition';end if;
  perform 1 from public.sales s where s.id=d.source_sale_id and s.company_id=d.company_id and s.branch_id=d.branch_id
    and s.total_cents=d.total_cents and (p_result='cancelled' or s.status='completed') for update;
  if not found then raise exception 'training sale unavailable';end if;
  if p_result<>'cancelled' and exists(
    select from public.fiscal_drafts x cross join lateral (
      select result from public.fiscal_training_events where draft_id=x.id order by step desc limit 1
    ) e where x.company_id=p_company_id and x.branch_id=p_branch_id and x.source_sale_id=d.source_sale_id
      and x.id<>d.id and e.result in('approved','contingency')
  ) then raise exception 'another training model in use';end if;
  select series into v_series from public.fiscal_number_assignments where draft_id=d.id and
    company_id=d.company_id and branch_id=d.branch_id;
  perform public.reserve_synthetic_fiscal_number(d.company_id,d.branch_id,d.id,coalesce(v_series,1));
  insert into public.fiscal_training_events(company_id,branch_id,draft_id,step,result,note,request_key,actor_id)
    values(d.company_id,d.branch_id,d.id,p_step+1,p_result,detail,p_key,auth.uid()) returning id into v_id;
  return v_id;
end;$$;
revoke all on function public.simulate_fiscal_step(uuid,uuid,uuid,text,text,integer,uuid) from public;
grant execute on function public.simulate_fiscal_step(uuid,uuid,uuid,text,text,integer,uuid) to authenticated;
