-- Operators may prepare special discounts; a manager approves the exact suspended cart.
create table public.sale_discount_approvals(
  id uuid primary key default gen_random_uuid(), company_id uuid not null, branch_id uuid not null,
  sale_id uuid not null unique, approved_items jsonb not null,
  approved_discount_cents bigint not null check(approved_discount_cents>=0),
  approved_by uuid not null references auth.users(id), approved_at timestamptz not null default now(),
  foreign key(company_id,branch_id,sale_id) references public.sales(company_id,branch_id,id)
);
alter table public.sale_discount_approvals enable row level security;
create policy sale_discount_approvals_read on public.sale_discount_approvals for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.read'));
grant select(id,company_id,branch_id,sale_id,approved_by,approved_at)
  on public.sale_discount_approvals to authenticated;
create trigger audit_sale_discount_approval after insert on public.sale_discount_approvals
  for each row execute function public.audit_operational_change();

create or replace function public.approve_sale_discount(p_sale_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype; v_id uuid;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
    then raise exception 'discount approval denied' using errcode='42501'; end if;
  if v_sale.status<>'suspended' then raise exception 'suspended sale required'; end if;
  insert into public.sale_discount_approvals(company_id,branch_id,sale_id,approved_items,
    approved_discount_cents,approved_by)
  values(v_sale.company_id,v_sale.branch_id,p_sale_id,v_sale.request_payload->'items',
    (v_sale.request_payload->>'discount')::bigint,auth.uid())
  on conflict(sale_id) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.sale_discount_approvals where sale_id=p_sale_id; end if;
  return v_id;
end; $$;
revoke all on function public.approve_sale_discount(uuid) from public;
grant execute on function public.approve_sale_discount(uuid) to authenticated;

create or replace function public.guard_operator_discount()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_role public.member_role; v_gross numeric; v_line_discount numeric;
  v_approval public.sale_discount_approvals%rowtype;
begin
  if old.status='suspended' and new.status='completed' then
    select role into v_role from public.company_memberships
      where company_id=new.company_id and user_id=auth.uid() and status='active';
    if v_role='operator' then
      select coalesce(sum(quantity*unit_price_cents),0),coalesce(sum(discount_cents),0)
        into v_gross,v_line_discount from public.sale_lines where sale_id=new.id;
      if (v_line_discount+new.discount_cents)*100>v_gross*10 then
        select * into v_approval from public.sale_discount_approvals where sale_id=new.id;
        if not found or new.completion_payload is null
          or v_approval.approved_items<>new.completion_payload->'items'
          or v_approval.approved_discount_cents<>new.discount_cents
        then raise exception 'manager discount approval required' using errcode='42501'; end if;
      end if;
    end if;
  end if;
  return new;
end; $$;
create trigger guard_operator_discount before update of status on public.sales
  for each row execute function public.guard_operator_discount();

create or replace function public.guard_suspended_sale_owner()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status='suspended' and new.status='suspended' and old.operator_id<>auth.uid()
    and not public.has_pos_permission(old.company_id,old.branch_id,'pos.manage')
  then raise exception 'suspended sale belongs to another operator' using errcode='42501'; end if;
  return new;
end; $$;
create trigger guard_suspended_sale_owner before update of cash_session_id,operator_id on public.sales
  for each row execute function public.guard_suspended_sale_owner();
