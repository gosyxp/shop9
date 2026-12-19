create function public.finance_console(p_company_id uuid,p_branch_id uuid,p_filter jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id; f constant jsonb:=p_filter;
  v_tab text:=f->>'tab'; v_view text:=coalesce(f->>'view','open');
  v_kind text:=coalesce(f->>'kind','all');v_q text:=public.search_fold(trim(coalesce(f->>'q','')));
  v_id uuid:=nullif(f->>'entry','')::uuid;v_day date:=nullif(f->>'day','')::date;
  v_page int:=coalesce((f->>'page')::int,1);v_size int:=coalesce((f->>'size')::int,30);
  v_today date;v_month date;v_next date;v_zone text;
  v_accounts jsonb;v_result jsonb;v_receipt jsonb;
begin
  if not public.has_branch_permission(co,br,'finance.read') then raise exception 'finance permission denied' using errcode='42501';end if;
  if v_page not between 1 and 100000 or v_size not between 1 and 500 or length(v_q)>120 then
    raise exception 'invalid financial filter'; end if;
  v_zone:=public.company_timezone(co);v_today:=(now() at time zone v_zone)::date;
  v_month:=coalesce(nullif(f->>'month','')::date,date_trunc('month',v_today)::date);
  if not isfinite(v_month) or extract(day from v_month)<>1 or extract(year from v_month) not between 1900 and 2200
    then raise exception 'invalid month'; end if;
  v_next:=(v_month+interval '1 month')::date;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind,'method',a.pos_method,
    'balance',coalesce((select sum(delta_cents) from public.financial_transactions where account_id=a.id),0))
    order by a.name),'[]') into v_accounts from public.financial_accounts a where a.company_id=co and a.branch_id=br
    and a.active and coalesce(a.pos_method,'') not in ('credit_card','debit_card','voucher');
  if v_tab in ('entries','late','calendar') or v_id is not null then
    with dues as materialized (select * from public.open_dues(co,br)), due_totals as (
      select entry_id,sum(amount) filter(where due=v_day) as chosen,
        sum(amount) filter(where due<v_today) as late from dues group by entry_id
    ), matches as (
      select e.id,e.kind,e.description,e.status,e.due_at as due,e.amount_cents as amount,e.paid_cents as paid,
        e.counterparty,e.category,e.customer_id,c.name as customer,c.phone,e.source_kind as source,
        e.installment_number as part,e.installment_count as parts,e.created_at as created,
        e.source_kind='manual' and e.commission_seller_id is null and e.nfe_import_id is null and e.status<>'cancelled'
          and not exists(select 1 from public.financial_transactions t join public.financial_reconciliations r
            on r.transaction_id=t.id where t.entry_id=e.id) as reversible,
        exists(select from public.debt_agreements a where a.entry_id=e.id) as agreement,
        (select next_date from public.collection_contacts where entry_id=e.id order by created_at desc limit 1) as follow_up,
        u.chosen as selected,coalesce(u.late,0) as late
      from public.financial_entries e left join public.customers c on c.id=e.customer_id left join due_totals u on u.entry_id=e.id
      where e.company_id=co and e.branch_id=br and (v_id=e.id or (v_id is null and
        (v_tab<>'calendar' or (v_day is not null and e.status='open')) and
        (v_kind='all' or e.kind::text=v_kind) and (v_q='' or strpos(public.search_fold(concat_ws(' ',e.description,e.counterparty,
          e.category,e.id::text,c.name,c.phone)),v_q)>0) and
        case when v_tab='late' then e.kind='income' and e.status='open' and e.due_at<v_today
          when v_view='overdue' then e.status='open' and e.due_at<v_today
          when v_view='today' then e.status='open' and e.due_at=v_today
          when v_view='undated' then e.status='open' and e.due_at is null
          when v_view='all' then true else e.status::text=v_view end))
    ), filtered as (
      select * from matches where v_day is null or selected is not null
    ), ages as (
      select case when v_today-u.due<=7 then 1 when v_today-u.due<=30 then 8
        when v_today-u.due<=60 then 31 else 61 end as lower_bound,
        count(*) as count,sum(u.amount) as amount
      from filtered t join dues u on u.entry_id=t.id where v_tab='late' and u.due<v_today group by 1
    ), selected as (
      select * from filtered order by (status='open') desc,due nulls last,id limit v_size offset (v_page-1)*v_size
    ), items as (
      select s.*,
        coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'size',octet_length(d.content)) order by name)
          from public.finance_documents d where d.entry_id=s.id),'[]') as files,
        coalesce((select jsonb_agg(jsonb_build_object('note',a.note,'next',a.next_date,'at',a.created_at) order by created_at desc)
          from public.collection_contacts a where a.entry_id=s.id),'[]') as contacts,
        coalesce((select jsonb_agg(to_jsonb(a) order by a.part)
          from public.agreement_parts(s.id,s.amount,s.paid) a where s.status='open'),'[]') as schedule,
        coalesce((select jsonb_agg(jsonb_build_object('reason',a.reason,'amount',a.principal,'parts',a.parts,
          'due',a.first_due,'at',a.created_at) order by created_at desc) from public.debt_agreements a where a.entry_id=s.id),'[]') as terms
      from selected s
    )
    select jsonb_build_object('count',(select count(*) from filtered),
      'ages',coalesce((select jsonb_object_agg(lower_bound,jsonb_build_object('count',count,'amount',amount)) from ages),'{}'),
      'entries',coalesce((select jsonb_agg(to_jsonb(i) order by (status='open') desc,due nulls last,id) from items i),'[]'))
      into v_result;
  elsif v_tab='profit' then
    with results as (
      select p.name,p.sku,p.kind,p.id,p.unit,r.sold,r.revenue,r.cost,r.revenue-r.cost as profit
      from public.item_results(co,br,v_month,v_next-1) r join public.products p on p.id=r.product
      where v_q='' or strpos(p.search_text,v_q)>0
    ), page as (
      select * from results order by profit desc nulls last,name,id limit v_size offset (v_page-1)*v_size
    )
    select jsonb_build_object('count',(select count(*) from results),
      'items',coalesce((select jsonb_agg(to_jsonb(x) order by profit desc nulls last,name,id) from page x),'[]'))
      into v_result;
  elsif v_tab='cash' then
    with sessions as (
      select s.id,s.register_name as name,s.closed_at,s.expected_cents as expected,s.counted_cents as counted,
        s.variance_cents as variance,r.reason from public.cash_sessions s left join public.cash_reviews r on r.session_id=s.id
      where s.company_id=co and s.branch_id=br and s.status='closed'
    ), page as (
      select * from sessions order by (variance<>0 and reason is null) desc,closed_at desc,id
      limit v_size offset (v_page-1)*v_size
    )
    select jsonb_build_object('count',(select count(*) from sessions),
      'sessions',coalesce((select jsonb_agg(to_jsonb(x) order by (variance<>0 and reason is null) desc,closed_at desc,id)
        from page x),'[]'),
      'draws',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'created',j.created_at,'account',a.name,
        'partner',w.partner,'amount',w.amount,'reason',w.reason,'reversed',w.reversed_by is not null) order by j.created_at desc)
        from public.partner_draws w join public.operation_journal j on j.id=w.id join public.financial_accounts a on a.id=w.account_id
        where j.company_id=co and j.branch_id=br and (j.created_at at time zone v_zone)::date between v_month and v_next-1),'[]'))
      into v_result;
  end if;
  if v_tab in ('cards','calendar') then
    with pending as (select * from public.card_agenda(co,br) where (v_tab='cards' or due=v_day)
      and (v_q='' or strpos(public.search_fold(concat_ws(' ',reference,provider,sale::text)),v_q)>0)),
    page as (select * from pending order by (reviewed is not null) desc,due,payment,part
      limit v_size offset (v_page-1)*v_size)
    select jsonb_build_object('cardCount',(select count(*) from pending),
      'cards',coalesce((select jsonb_agg(to_jsonb(x) order by (reviewed is not null) desc,due,payment,part) from page x),'[]'),
      'plans',coalesce((select jsonb_agg(to_jsonb(p) order by preferred desc,name) from public.card_plans p
        where company_id=co and branch_id=br),'[]'),
      'deposits',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'reference',t.reference,'part',c.part,
        'gross',c.gross,'actual',c.actual,'expected',c.expected,'account',a.name,'at',c.created_at,'reason',c.reason)
        order by c.created_at desc) from public.card_checks c join public.sale_payments p on p.id=c.payment_id
        join public.tender_attempts t on t.id=p.tender_id join public.financial_accounts a on a.id=c.account_id
        where p.company_id=co and p.branch_id=br and c.confirmed and (c.created_at at time zone v_zone)::date
        between v_month and v_next-1),'[]')) into v_receipt;
  end if;
  return jsonb_build_object('accounts',v_accounts,'today',v_today,'month',v_month)
    ||coalesce(v_result,'{}')||coalesce(v_receipt,'{}');
end; $$;
revoke all on function public.finance_console(uuid,uuid,jsonb) from public;
grant execute on function public.finance_console(uuid,uuid,jsonb) to authenticated;
