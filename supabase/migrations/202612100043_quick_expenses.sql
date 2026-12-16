-- One-step manual expense with an optional payment in the same transaction.
alter table public.financial_entries add column occurred_on date;
alter table public.financial_entries add column expense_note text;
alter table public.financial_entries add column quick_expense_payload jsonb;
alter table public.financial_entries add constraint expense_note_length check(expense_note is null or length(expense_note)<=500);
grant select(occurred_on,expense_note) on public.financial_entries to authenticated;
create index financial_expense_day on public.financial_entries(company_id,branch_id,occurred_on)
  where kind='expense' and status<>'cancelled';

create function public.record_quick_expense(
  p_company_id uuid,p_branch_id uuid,p_description text,p_category text,
  p_amount_cents bigint,p_day date,p_payment_mode text,p_account_id uuid,
  p_responsible text,p_note text,p_request_key uuid,p_settlement_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_account uuid;v_existing jsonb;v_payload jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then
    raise exception 'finance permission denied' using errcode='42501';
  end if;
  if p_request_key is null or p_day is null or p_amount_cents is null or p_amount_cents<=0
    or p_payment_mode not in ('open','cash','account') or p_payment_mode is null
    or length(trim(coalesce(p_description,''))) not between 3 and 200
    or length(trim(coalesce(p_category,''))) not between 2 and 80
    or length(coalesce(p_responsible,''))>120 or length(coalesce(p_note,''))>500
    or (p_payment_mode='account' and p_account_id is null)
    or (p_payment_mode<>'account' and p_account_id is not null)
    or (p_payment_mode<>'open' and p_settlement_key is null)
    or (p_payment_mode='open' and p_settlement_key is not null)
  then raise exception 'invalid quick expense'; end if;
  v_payload:=jsonb_build_object('company',p_company_id,'branch',p_branch_id,
    'description',trim(p_description),'category',trim(p_category),'amount',p_amount_cents,
    'day',p_day,'mode',p_payment_mode,'account',p_account_id,
    'responsible',nullif(trim(p_responsible),''),'note',nullif(trim(p_note),''),
    'settlement',p_settlement_key);
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
  select id,quick_expense_payload into v_id,v_existing from public.financial_entries
    where request_key=p_request_key and installment_number=1;
  if found then
    if v_existing=v_payload then return v_id; end if;
    raise exception 'idempotency key reused';
  end if;
  v_id:=public.create_financial_entry_with_responsible(p_company_id,p_branch_id,'expense',
    trim(p_description),p_amount_cents,p_day,'',trim(p_category),1,p_request_key,p_responsible);
  update public.financial_entries set occurred_on=p_day,expense_note=nullif(trim(p_note),''),
    quick_expense_payload=v_payload where id=v_id;
  if p_payment_mode<>'open' then
    if p_payment_mode='cash' then
      v_account:=public.default_financial_account(p_company_id,p_branch_id,'cash');
      if not exists(select 1 from public.financial_accounts where id=v_account and kind='cash' and active)
      then raise exception 'cash account unavailable'; end if;
    else
      v_account:=p_account_id;
    end if;
    perform public.settle_financial_entry(v_id,v_account,p_amount_cents,0,0,p_settlement_key);
  end if;
  return v_id;
end; $$;
revoke all on function public.record_quick_expense(uuid,uuid,text,text,bigint,date,text,uuid,text,text,uuid,uuid) from public;
grant execute on function public.record_quick_expense(uuid,uuid,text,text,bigint,date,text,uuid,text,text,uuid,uuid) to authenticated;

create function public.expense_insights(
  p_company_id uuid,p_branch_id uuid,p_query text default '',p_category text default '',
  p_responsible text default '',p_payment text default 'all',
  p_from date default null,p_to date default null,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_today date;v_zone text;v_result jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then
    raise exception 'finance permission denied' using errcode='42501';
  end if;
  if length(coalesce(p_query,''))>120 or length(coalesce(p_category,''))>80
    or length(coalesce(p_responsible,''))>120 or p_payment not in ('all','open','cash','bank','other')
    or p_payment is null or p_limit not between 1 and 200 or p_limit is null
    or (p_from is null)<>(p_to is null) or (p_from is not null and (p_to<p_from or p_to-p_from>366))
  then raise exception 'invalid expense query'; end if;
  select timezone into v_zone from public.company_settings where company_id=p_company_id;
  v_today:=(now() at time zone coalesce(v_zone,'America/Sao_Paulo'))::date;
  with filtered as (
    select e.id,e.description,e.category,e.responsible_name,e.expense_note,e.amount_cents,
      e.status,e.paid_cents,e.created_at,
      coalesce(e.occurred_on,(e.created_at at time zone coalesce(v_zone,'America/Sao_Paulo'))::date) as expense_day,
      coalesce((select case when count(distinct a.kind)>1 then 'mixed' else min(a.kind) end
        from public.financial_settlements s join public.financial_accounts a on a.id=s.account_id
        where s.entry_id=e.id),'open') as payment_kind
    from public.financial_entries e
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='expense'
      and e.status<>'cancelled'
      and (nullif(trim(p_query),'') is null or position(lower(trim(p_query)) in lower(e.description||' '||coalesce(e.category,'')))>0)
      and (nullif(trim(p_category),'') is null or lower(e.category)=lower(trim(p_category)))
      and (nullif(trim(p_responsible),'') is null or position(lower(trim(p_responsible)) in lower(coalesce(e.responsible_name,'')))>0)
  ), matched as (
    select * from filtered where p_payment='all' or p_payment=payment_kind
  ), totals as (
    select count(*) as total_count,
      coalesce(sum(amount_cents) filter(where expense_day=v_today),0) as today_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('week',v_today::timestamp)::date and expense_day<=v_today),0) as week_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('month',v_today::timestamp)::date and expense_day<=v_today),0) as month_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('year',v_today::timestamp)::date and expense_day<=v_today),0) as year_cents,
      coalesce(sum(amount_cents) filter(where expense_day>=date_trunc('month',v_today::timestamp)::date-interval '1 month'
        and expense_day<date_trunc('month',v_today::timestamp)::date),0) as prior_month_cents,
      count(*) filter(where (p_from is null or expense_day between p_from and p_to)) as period_count
    from matched
  ), limited as (
    select id,description,category,responsible_name,expense_note,amount_cents,status,paid_cents,expense_day,payment_kind
    from matched where p_from is null or expense_day between p_from and p_to
    order by expense_day desc,created_at desc,id desc limit p_limit
  ) select jsonb_build_object('total_count',t.total_count,'period_count',t.period_count,
      'today_cents',t.today_cents,'week_cents',t.week_cents,'month_cents',t.month_cents,
      'year_cents',t.year_cents,'prior_month_cents',t.prior_month_cents,
      'rows',coalesce((select jsonb_agg(to_jsonb(l) order by l.expense_day desc,l.id desc) from limited l),'[]'::jsonb))
    into v_result from totals t;
  return v_result;
end; $$;
revoke all on function public.expense_insights(uuid,uuid,text,text,text,text,date,date,integer) from public;
grant execute on function public.expense_insights(uuid,uuid,text,text,text,text,date,date,integer) to authenticated;
