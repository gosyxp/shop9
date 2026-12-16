-- R19: seller is distinct from the cash operator. Commission is estimated from completed sales.
create table public.salespeople(
  id uuid primary key default gen_random_uuid(),company_id uuid not null,branch_id uuid not null,
  code text not null check(length(trim(code)) between 1 and 30),
  name text not null check(length(trim(name)) between 2 and 160),
  contact text not null default '' check(length(contact)<=160),active boolean not null default true,
  monthly_goal_cents bigint not null default 0 check(monthly_goal_cents>=0),
  commission_percent numeric(5,2) not null default 0 check(commission_percent between 0 and 100),
  commission_fixed_cents bigint not null default 0 check(commission_fixed_cents>=0),
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(company_id,branch_id,id),unique(company_id,branch_id,code),
  foreign key(company_id,branch_id) references public.branches(company_id,id));
create index salespeople_scope on public.salespeople(company_id,branch_id,active,name);
alter table public.salespeople enable row level security;
create policy salespeople_read on public.salespeople for select to authenticated
  using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.salespeople to authenticated;

create function public.salesperson_options(p_company_id uuid,p_branch_id uuid)
returns table(id uuid,code text,name text,active boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.read') then
    raise exception 'seller options permission denied' using errcode='42501';end if;
  return query select sp.id,sp.code,sp.name,sp.active from public.salespeople sp
    where sp.company_id=p_company_id and sp.branch_id=p_branch_id order by sp.name;
end; $$;
revoke all on function public.salesperson_options(uuid,uuid) from public;
grant execute on function public.salesperson_options(uuid,uuid) to authenticated;

alter table public.sales add column seller_id uuid,
  add column seller_commission_percent numeric(5,2) not null default 0,
  add column seller_commission_fixed_cents bigint not null default 0,
  add constraint sales_seller_scope_fk foreign key(company_id,branch_id,seller_id)
    references public.salespeople(company_id,branch_id,id);
create index sales_seller_period on public.sales(company_id,branch_id,seller_id,completed_at)
  where status='completed' and seller_id is not null;

create function public.upsert_salesperson(p_company_id uuid,p_branch_id uuid,p_id uuid,p_code text,p_name text,
  p_contact text,p_active boolean,p_monthly_goal_cents bigint,p_commission_percent numeric,p_commission_fixed_cents bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    then raise exception 'seller permission denied' using errcode='42501';end if;
  if length(trim(coalesce(p_code,''))) not between 1 and 30 or length(trim(coalesce(p_name,''))) not between 2 and 160
    or length(coalesce(p_contact,''))>160 or p_active is null or p_monthly_goal_cents is null
    or p_monthly_goal_cents<0 or p_commission_percent is null or p_commission_percent<0
    or p_commission_percent>100 or p_commission_fixed_cents is null or p_commission_fixed_cents<0
    then raise exception 'invalid seller';end if;
  if p_id is null then
    insert into public.salespeople(company_id,branch_id,code,name,contact,active,monthly_goal_cents,
      commission_percent,commission_fixed_cents)
    values(p_company_id,p_branch_id,upper(trim(p_code)),trim(p_name),trim(coalesce(p_contact,'')),p_active,
      p_monthly_goal_cents,p_commission_percent,p_commission_fixed_cents) returning id into v_id;
  else
    update public.salespeople set code=upper(trim(p_code)),name=trim(p_name),contact=trim(coalesce(p_contact,'')),
      active=p_active,monthly_goal_cents=p_monthly_goal_cents,commission_percent=p_commission_percent,
      commission_fixed_cents=p_commission_fixed_cents,updated_at=clock_timestamp()
    where id=p_id and company_id=p_company_id and branch_id=p_branch_id returning id into v_id;
    if v_id is null then raise exception 'seller unavailable';end if;
  end if;
  return v_id;
end; $$;
revoke all on function public.upsert_salesperson(uuid,uuid,uuid,text,text,text,boolean,bigint,numeric,bigint) from public;
grant execute on function public.upsert_salesperson(uuid,uuid,uuid,text,text,text,boolean,bigint,numeric,bigint) to authenticated;

create function public.save_sale_with_seller(p_company_id uuid,p_branch_id uuid,p_session_id uuid,p_mode text,
  p_items jsonb,p_payments jsonb,p_customer_id uuid,p_customer_name text,p_discount_cents bigint,
  p_surcharge_cents bigint,p_due_at date,p_request_key uuid,p_resume_id uuid,p_seller_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_seller public.salespeople%rowtype;v_existing public.sales%rowtype;v_sale public.sales%rowtype;v_id uuid;
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.sell') then
    raise exception 'sale permission denied' using errcode='42501';end if;
  select * into v_existing from public.sales where company_id=p_company_id and branch_id=p_branch_id
    and (request_key=p_request_key or completion_key=p_request_key or id=p_resume_id) for update;
  if p_seller_id is not null then
    select * into v_seller from public.salespeople where id=p_seller_id and company_id=p_company_id
      and branch_id=p_branch_id and (active or (v_existing.id is not null and v_existing.status='suspended'
        and v_existing.seller_id=p_seller_id)) for share;
    if not found then raise exception 'seller unavailable';end if;
  end if;
  if v_existing.id is not null and v_existing.seller_id is distinct from p_seller_id and (v_existing.status<>'suspended' or v_existing.seller_id is not null)
    then raise exception 'sale seller mismatch';end if;
  if p_customer_id is not null then
    v_id:=public.save_sale_with_customer(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      p_customer_id,p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  else
    v_id:=public.save_sale(p_company_id,p_branch_id,p_session_id,p_mode,p_items,p_payments,
      nullif(trim(coalesce(p_customer_name,'')),''),p_discount_cents,p_surcharge_cents,p_due_at,p_request_key,p_resume_id);
  end if;
  select * into v_sale from public.sales where id=v_id for update;
  if v_sale.seller_id is distinct from p_seller_id and v_sale.seller_id is not null
    then raise exception 'sale seller mismatch';end if;
  if p_seller_id is not null and v_sale.seller_id is null then
    update public.sales set seller_id=p_seller_id,
      seller_commission_percent=case when status='completed' then v_seller.commission_percent else 0 end,
      seller_commission_fixed_cents=case when status='completed' then v_seller.commission_fixed_cents else 0 end
    where id=v_id;
  elsif p_seller_id is not null and v_existing.id is not null and v_existing.status='suspended'
    and v_sale.status='completed' then
    update public.sales set seller_commission_percent=v_seller.commission_percent,
      seller_commission_fixed_cents=v_seller.commission_fixed_cents where id=v_id;
  end if;
  return v_id;
end; $$;
revoke all on function public.save_sale_with_seller(uuid,uuid,uuid,text,jsonb,jsonb,uuid,text,bigint,bigint,date,uuid,uuid,uuid) from public;
grant execute on function public.save_sale_with_seller(uuid,uuid,uuid,text,jsonb,jsonb,uuid,text,bigint,bigint,date,uuid,uuid,uuid) to authenticated;

create function public.salesperson_performance(p_company_id uuid,p_branch_id uuid,p_start date,p_end date)
returns table(seller_id uuid,seller_name text,sale_count bigint,gross_cents bigint,refund_cents bigint,
  net_cents bigint,ticket_cents bigint,goal_cents bigint,commission_estimated_cents bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage') then
    raise exception 'seller performance permission denied' using errcode='42501';end if;
  if p_start is null or p_end is null or p_end<p_start or p_end>p_start+interval '366 days'
    then raise exception 'invalid period';end if;
  return query
  with sale_net as (
    select s.seller_id,s.id,s.total_cents,coalesce(sum(r.refund_cents),0)::bigint as refunds,
      greatest(s.total_cents-coalesce(sum(r.refund_cents),0),0)::bigint as net,
      s.seller_commission_percent,s.seller_commission_fixed_cents
    from public.sales s left join public.sale_returns r on r.sale_id=s.id
    where s.company_id=p_company_id and s.branch_id=p_branch_id and s.status='completed'
      and s.seller_id is not null
      and s.completed_at>=(p_start::timestamp at time zone 'America/Sao_Paulo')
      and s.completed_at<((p_end+1)::timestamp at time zone 'America/Sao_Paulo')
    group by s.id)
  select sp.id,sp.name,count(sn.id)::bigint,coalesce(sum(sn.total_cents),0)::bigint,
    coalesce(sum(sn.refunds),0)::bigint,coalesce(sum(sn.net),0)::bigint,
    case when count(sn.id)>0 then round(sum(sn.net)::numeric/count(sn.id))::bigint else 0 end,
    sp.monthly_goal_cents,
    coalesce(sum(round(sn.net*sn.seller_commission_percent/100)::bigint+
      case when sn.total_cents>0 then round(sn.seller_commission_fixed_cents*sn.net::numeric/sn.total_cents)::bigint else 0 end),0)::bigint
  from public.salespeople sp left join sale_net sn on sn.seller_id=sp.id
  where sp.company_id=p_company_id and sp.branch_id=p_branch_id
  group by sp.id order by coalesce(sum(sn.net),0) desc,sp.name;
end; $$;
revoke all on function public.salesperson_performance(uuid,uuid,date,date) from public;
grant execute on function public.salesperson_performance(uuid,uuid,date,date) to authenticated;
