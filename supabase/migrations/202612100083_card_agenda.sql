-- The existing POS posts the gross payment to a clearing account. Reserve
-- that balance until the actual transfer. Never book another sale at deposit.
create table public.card_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  name text not null check(length(trim(name)) between 2 and 80),
  method text not null check(method in ('credit_card','debit_card')),
  fee_bps integer not null check(fee_bps between 0 and 9999),
  delay_days integer not null check(delay_days between 0 and 365),
  preferred boolean not null default false,
  unique(branch_id,method,name),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
create unique index preferred_card_plan on public.card_plans(branch_id,method) where preferred;
create table public.card_conditions (
  payment_id uuid primary key references public.sale_payments(id),
  name text not null, fee_bps integer not null check(fee_bps between 0 and 9999),
  delay_days integer not null check(delay_days between 0 and 365)
);
create table public.card_checks (
  id uuid primary key references public.operation_journal(id),
  payment_id uuid not null references public.sale_payments(id),
  part int not null check(part>=0),
  gross bigint not null check(gross<>0),
  expected bigint not null, actual bigint not null,
  account_id uuid not null references public.financial_accounts(id),
  actor_id uuid not null references auth.users(id),
  confirmed boolean not null,
  reason text check(length(reason)<=250),
  created_at timestamptz not null default clock_timestamp()
);
create unique index single_card_deposit on public.card_checks(payment_id,part) where confirmed and part>0;
create index payment_checks on public.card_checks(payment_id,part,created_at desc);
alter table public.card_plans enable row level security;
alter table public.card_conditions enable row level security;
alter table public.card_checks enable row level security;
revoke all on public.card_plans,public.card_conditions,public.card_checks from public,authenticated;

create function public.freeze_card_plan() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.method in ('credit_card','debit_card') then
    insert into public.card_conditions(payment_id,name,fee_bps,delay_days)
      select new.id,name,fee_bps,delay_days from public.card_plans where branch_id=new.branch_id
        and method=new.method and preferred;
  end if;
  return new;
end; $$;
revoke all on function public.freeze_card_plan() from public,authenticated;
create trigger freeze_card_plan after insert on public.sale_payments for each row execute function public.freeze_card_plan();

-- Refunds consume the last outstanding instalments first. When already paid,
-- they appear as a separate debit to the acquirer, never as a second refund.
create function public.card_agenda(p_co uuid,p_br uuid,p_payment uuid default null)
returns table(payment uuid,sale uuid,method text,reference text,provider text,fee_bps int,
  part int,parts int,due date,gross bigint,fee bigint,net bigint,reviewed bigint,ready boolean)
language sql stable set search_path='' as $$
  with charges as (
    select p.id,p.sale_id,p.method,p.amount_cents as original,p.recorded_at,
      t.reference,least(p.amount_cents,t.installments)::integer as parts,
      c.name,c.fee_bps as rate,coalesce(c.delay_days,case when p.method='credit_card' then 30 else 1 end) as delay,
      (p.recorded_at at time zone public.company_timezone(p_co))::date as day,
      (p.amount_cents-coalesce(r.refunded,0)-coalesce(a.sent,0))::bigint as pending,
      coalesce(a.paid,0) as paid,r.last_refund
    from public.sale_payments p join public.tender_attempts t on t.id=p.tender_id and t.status='posted'
      left join public.card_conditions c on c.payment_id=p.id
      left join lateral (select sum(coalesce(electronic_cents,refund_cents)) refunded,
        max((created_at at time zone public.company_timezone(p_co))::date) last_refund
        from public.sale_returns where tender_id=p.tender_id) r on true
      left join lateral (select sum(gross) sent,max(part) paid from public.card_checks
        where payment_id=p.id and confirmed) a on true
    where p.company_id=p_co and p.branch_id=p_br and p.method in ('credit_card','debit_card')
      and (p_payment is null or p.id=p_payment)
  ), pieces as (
    select c.*,n,
      (original/parts)*(n-1)+least(n-1,original%parts) as prior,
      (original/parts)*(n-1-paid)+least(n-1,original%parts)-least(paid,original%parts) as offset_due,
      original/parts+case when n<=original%parts then 1 else 0 end as piece
    from charges c cross join lateral generate_series(paid+1,parts) n where pending>0
  ), left_to_pay as (
    select id,sale_id,method,reference,name,rate,n,parts,day+delay+30*(n-1) as due,
      least(piece,pending-offset_due) as gross,prior,n=paid+1 as ready from pieces where pending>offset_due
    union all
    select id,sale_id,method,reference,name,rate,0,parts,last_refund,pending,0,true from charges where pending<0
  ), amounts as (
    select l.*,case when n=0 then 0 else
      round((prior+gross)::numeric*coalesce(rate,0)/10000)::bigint-round(prior::numeric*coalesce(rate,0)/10000)::bigint end as fee
    from left_to_pay l
  )
  select a.id,a.sale_id,a.method,a.reference,a.name,a.rate,a.n,a.parts,a.due,a.gross,a.fee,a.gross-a.fee,
    r.actual,a.ready from amounts a left join lateral (
      select actual from public.card_checks where payment_id=a.id and part=a.n and not confirmed
        and gross=a.gross and expected=a.gross-a.fee order by created_at desc limit 1
    ) r on true;
$$;
revoke all on function public.card_agenda(uuid,uuid,uuid) from public,authenticated;

create function public.card_operation(p_co uuid,p_br uuid,p_action text,d jsonb,p_key uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_plan public.card_plans%rowtype; v_payment public.sale_payments%rowtype; v_row record;
  v_account uuid:=(d->>'account')::uuid; v_source uuid; v_actual bigint:=(d->>'actual')::bigint;
  v_note text:=nullif(trim(d->>'reason'),''); v_ready bool; v_sale uuid;
begin
  if p_action='plan' then
    perform pg_advisory_xact_lock(hashtextextended('plan:'||p_br::text,0));
    if coalesce((d->>'preferred')::boolean,false) then
      update public.card_plans set preferred=false where branch_id=p_br and method=d->>'method' and preferred;
    end if;
    insert into public.card_plans(company_id,branch_id,name,method,fee_bps,delay_days,preferred)
      values(p_co,p_br,trim(d->>'name'),d->>'method',(d->>'rate')::int,(d->>'delay')::int,
        coalesce((d->>'preferred')::boolean,false))
      on conflict(branch_id,method,name) do update set fee_bps=excluded.fee_bps,delay_days=excluded.delay_days,
        preferred=excluded.preferred returning * into v_plan;
    return jsonb_build_object('id',v_plan.id);
  end if;
  -- Same sale lock order as return_sale. A receipt cannot race a refund.
  select sale_id into v_sale from public.sale_payments where company_id=p_co and branch_id=p_br
    and id=(d->>'payment')::uuid and method in ('credit_card','debit_card');
  if not found then raise exception 'payment unavailable'; end if;
  perform 1 from public.sales where id=v_sale for update;
  select * into v_payment from public.sale_payments where id=(d->>'payment')::uuid for update;
  if p_action='assign' then
    select * into v_plan from public.card_plans where id=(d->>'plan')::uuid and branch_id=p_br and method=v_payment.method;
    if not found or exists(select 1 from public.card_checks where payment_id=v_payment.id and confirmed)
      then raise exception 'plan unavailable'; end if;
    insert into public.card_conditions values(v_payment.id,v_plan.name,v_plan.fee_bps,v_plan.delay_days)
      on conflict(payment_id) do update set name=excluded.name,fee_bps=excluded.fee_bps,delay_days=excluded.delay_days;
    return jsonb_build_object('id',v_payment.id);
  end if;
  select * into v_row from public.card_agenda(p_co,p_br,v_payment.id) where part=(d->>'part')::int;
  if not found or not v_row.ready or v_row.net is distinct from (d->>'expected')::bigint
    or v_row.gross is distinct from (d->>'gross')::bigint then raise exception 'card agenda changed'; end if;
  if v_actual is null or (v_row.gross>0 and v_actual not between 0 and v_row.gross)
    or (v_row.gross<0 and v_actual<>v_row.gross) then raise exception 'invalid deposit'; end if;
  select t.account_id into v_source from public.financial_transactions t
    join public.financial_entries e on e.id=t.entry_id where e.sale_payment_id=v_payment.id and t.kind='settlement';
  if not found or not exists(select 1 from public.financial_accounts where company_id=p_co and branch_id=p_br
    and id=v_account and active and kind in ('bank','cash') and pos_method is null and id<>v_source)
    then raise exception 'account unavailable'; end if;
  v_ready:=v_actual=v_row.net or (v_row.reviewed is not distinct from v_actual and coalesce(length(v_note),0)>=5);
  insert into public.card_checks(id,payment_id,part,gross,expected,actual,account_id,actor_id,confirmed,reason)
    values(p_key,v_payment.id,v_row.part,v_row.gross,v_row.net,v_actual,v_account,auth.uid(),v_ready,v_note);
  if v_ready then
    insert into public.financial_transactions(company_id,branch_id,account_id,kind,delta_cents,description,correlation_id,actor_id)
      values(p_co,p_br,v_source,'transfer',-v_row.gross,'Baixa de cartão · '||v_row.reference,p_key,auth.uid());
    if v_actual<>0 then
      insert into public.financial_transactions(company_id,branch_id,account_id,kind,delta_cents,description,correlation_id,actor_id)
        values(p_co,p_br,v_account,'transfer',v_actual,'Repasse de cartão · '||v_row.reference,p_key,auth.uid());
    end if;
  end if;
  return jsonb_build_object('confirmed',v_ready,'difference',v_actual-v_row.net,'total',v_actual);
end; $$;
revoke all on function public.card_operation(uuid,uuid,text,jsonb,uuid) from public,authenticated;
