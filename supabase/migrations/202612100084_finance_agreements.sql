-- An agreement is a schedule for the remaining principal of one title.
-- Its original sale, prior settlements, customer and audit records are kept.
create table public.debt_agreements (
  id uuid primary key references public.operation_journal(id),
  entry_id uuid not null references public.financial_entries(id),
  principal bigint not null,
  paid_before bigint not null check(paid_before>=0),
  first_due date not null check(isfinite(first_due)),
  parts int not null check(parts between 1 and 48),
  check(principal>=parts),
  reason text not null check(length(trim(reason)) between 5 and 250),
  created_at timestamptz not null default clock_timestamp()
);
create index current_agreement on public.debt_agreements(entry_id,created_at desc);
create table public.finance_documents (
  id uuid primary key references public.operation_journal(id),
  entry_id uuid not null references public.financial_entries(id),
  name text not null check(length(trim(name)) between 1 and 120),
  mime text not null check(mime in ('application/pdf','image/png','image/jpeg')),
  content bytea not null check(octet_length(content) between 16 and 524288),
  unique(entry_id,name)
);
create table public.collection_contacts (
  id uuid primary key references public.operation_journal(id),
  entry_id uuid not null references public.financial_entries(id),
  next_date date check(isfinite(next_date)),
  note text not null check(length(trim(note)) between 3 and 300),
  created_at timestamptz not null default clock_timestamp()
);
create index contact_history on public.collection_contacts(entry_id,created_at desc);
create table public.cash_reviews (
  id uuid primary key references public.operation_journal(id),
  session_id uuid not null unique references public.cash_sessions(id),
  reason text not null check(length(trim(reason)) between 5 and 250)
);
create table public.partner_draws (
  id uuid primary key references public.operation_journal(id),
  account_id uuid not null references public.financial_accounts(id),
  partner text not null check(length(trim(partner)) between 2 and 120),
  amount bigint not null check(amount>0), reason text not null check(length(trim(reason)) between 3 and 200),
  reversed_by uuid unique references public.operation_journal(id)
);
create table public.monthly_targets (
  company_id uuid not null, branch_id uuid not null,
  month date not null check(isfinite(month) and extract(day from month)=1),
  sales_goal bigint not null check(sales_goal>0), fixed_cost bigint not null check(fixed_cost>=0),
  margin_bps int not null check(margin_bps between 1 and 10000),
  primary key(branch_id,month),
  foreign key(company_id,branch_id) references public.branches(company_id,id)
);
alter table public.debt_agreements enable row level security;
alter table public.finance_documents enable row level security;
alter table public.collection_contacts enable row level security;
alter table public.cash_reviews enable row level security;
alter table public.partner_draws enable row level security;
alter table public.monthly_targets enable row level security;
revoke all on public.debt_agreements,public.finance_documents,public.collection_contacts,public.cash_reviews,
  public.partner_draws,public.monthly_targets from public,authenticated;

-- Bound each instalment by both payments to date and reductions in principal
-- (for example a partial credit return). Never turn a refund into new debt.
create function public.agreement_parts(p_entry uuid,p_total bigint,p_paid bigint)
returns table(part int,parts int,due date,remaining bigint) language sql stable set search_path='' as $$
  with a as (select * from public.debt_agreements where entry_id=p_entry order by created_at desc limit 1),
  spans as (
    select n,parts,(first_due+(n-1)*interval '1 month')::date due,
      paid_before+(principal/parts)*(n-1)+least(n-1,principal%parts) as start_at,
      paid_before+(principal/parts)*n+least(n,principal%parts) as end_at
    from a cross join lateral generate_series(1,parts) n
  )
  select n,parts,due,least(end_at,p_total)-greatest(start_at,p_paid) from spans
    where least(end_at,p_total)>greatest(start_at,p_paid) order by n;
$$;
revoke all on function public.agreement_parts(uuid,bigint,bigint) from public,authenticated;

create function public.advance_agreement() returns trigger language plpgsql security definer set search_path='' as $$
declare v_date date;
begin
  if new.status='open' then
    select due into v_date from public.agreement_parts(new.id,new.amount_cents,new.paid_cents) order by part limit 1;
    if found then new.due_at:=v_date; end if;
  end if;
  return new;
end; $$;
revoke all on function public.advance_agreement() from public,authenticated;
create trigger advance_agreement before update of amount_cents,paid_cents on public.financial_entries
  for each row execute function public.advance_agreement();

create function public.open_dues(p_co uuid,p_br uuid)
returns table(entry_id uuid,kind public.financial_kind,part int,parts int,due date,amount bigint)
language sql stable set search_path='' as $$
  select e.id,e.kind,coalesce(a.part,e.installment_number,1),coalesce(a.parts,e.installment_count,1),
    coalesce(a.due,e.due_at),coalesce(a.remaining,e.amount_cents-e.paid_cents)
    from public.financial_entries e left join lateral public.agreement_parts(e.id,e.amount_cents,e.paid_cents) a on true
    where e.company_id=p_co and e.branch_id=p_br and e.status='open';
$$;
revoke all on function public.open_dues(uuid,uuid) from public,authenticated;
