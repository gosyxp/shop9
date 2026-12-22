create function public.finance_batches(p_co uuid,p_br uuid,p_action text,d jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_rows jsonb:=d->'rows'; v_account uuid:=(d->>'account')::uuid; r record; e public.financial_entries%rowtype;
  v_id uuid; v_count int:=0; v_total bigint:=0;
begin
  if jsonb_typeof(v_rows) is distinct from 'array' or jsonb_array_length(v_rows) not between 1 and 150
    then raise exception 'invalid batch'; end if;
  if p_action='create' then
    for r in select * from jsonb_to_recordset(v_rows) x(kind public.financial_kind,description text,
        amount bigint,due date,party text,category text,parts int) loop
      if r.due is null or not isfinite(r.due) or r.amount is null or r.amount not between 1 and 99999999999
        or r.due<date '1900-01-01' or r.due+(r.parts-1)*interval '1 month'>date '2200-12-31'
        or r.parts is null or r.parts not between 1 and 48 or r.amount<r.parts or v_count+r.parts>500
        then raise exception 'invalid instalments'; end if;
      v_id:=public.create_financial_entry(p_co,p_br,r.kind,r.description,r.amount,r.due,r.party,r.category,r.parts,gen_random_uuid());
      v_count:=v_count+r.parts;v_total:=v_total+r.amount;
    end loop;
  else
    if not exists(select 1 from public.financial_accounts where id=v_account and company_id=p_co and
      branch_id=p_br and active and coalesce(pos_method,'') not in ('credit_card','debit_card','voucher'))
      then raise exception 'account unavailable'; end if;
    if (select count(distinct id) from jsonb_to_recordset(v_rows) x(id uuid))<>jsonb_array_length(v_rows)
      then raise exception 'duplicate entry'; end if;
    for r in select * from jsonb_to_recordset(v_rows) x(id uuid,expected bigint,amount bigint,due date) order by id loop
      select * into e from public.financial_entries where company_id=p_co and branch_id=p_br and id=r.id for update;
      if not found or e.kind::text is distinct from d->>'kind' or e.status<>'open'
        or e.amount_cents-e.paid_cents is distinct from r.expected or r.due is distinct from e.due_at
        or r.amount is null or r.amount<=0 or r.amount>r.expected then raise exception 'entry changed'; end if;
      v_id:=public.settle_financial_entry(e.id,v_account,r.amount,0,0,gen_random_uuid());
      v_count:=v_count+1;v_total:=v_total+r.amount;
    end loop;
  end if;
  return jsonb_build_object('id',v_id,'count',v_count,'total',v_total);
end; $$;
revoke all on function public.finance_batches(uuid,uuid,text,jsonb) from public,authenticated;

create function public.partner_operation(p_co uuid,p_br uuid,p_key uuid,d jsonb,p_reverse boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  v_row public.partner_draws%rowtype; v_amount bigint:=(d->>'amount')::bigint;
  v_account uuid:=(d->>'account')::uuid; v_balance numeric;
begin
  if not exists(select 1 from public.company_memberships where company_id=p_co and user_id=auth.uid()
    and role in ('owner','admin') and status='active') then raise exception 'owner required' using errcode='42501'; end if;
  if p_reverse then
    select w.* into v_row from public.partner_draws w join public.operation_journal j on j.id=w.id
      where w.id=(d->>'draw')::uuid and j.company_id=p_co and j.branch_id=p_br and w.reversed_by is null for update of w;
    if not found or exists(select 1 from public.financial_transactions t join public.financial_reconciliations r on r.transaction_id=t.id
      where t.correlation_id=v_row.id) then raise exception 'draw not reversible'; end if;
    update public.partner_draws set reversed_by=p_key where id=v_row.id;
    insert into public.financial_transactions(company_id,branch_id,account_id,kind,delta_cents,description,correlation_id,actor_id)
      values(p_co,p_br,v_row.account_id,'reversal',v_row.amount,'Estorno de retirada · '||v_row.partner,p_key,auth.uid());
  else
    perform 1 from public.financial_accounts where id=v_account and company_id=p_co and branch_id=p_br and active
      and kind in ('cash','bank') and pos_method is null for update;
    if not found then raise exception 'account unavailable'; end if;
    select coalesce(sum(delta_cents),0) into v_balance from public.financial_transactions where account_id=v_account;
    if v_amount is null or v_amount not between 1 and 99999999999 or v_amount>v_balance
      then raise exception 'insufficient account balance'; end if;
    insert into public.partner_draws(id,account_id,partner,amount,reason)
      values(p_key,v_account,trim(d->>'partner'),v_amount,trim(d->>'reason'));
    insert into public.financial_transactions(company_id,branch_id,account_id,kind,delta_cents,description,correlation_id,actor_id)
      values(p_co,p_br,v_account,'adjustment',-v_amount,'Retirada · '||trim(d->>'partner'),p_key,auth.uid());
  end if;
  return jsonb_build_object('id',p_key);
end; $$;
revoke all on function public.partner_operation(uuid,uuid,uuid,jsonb,boolean) from public,authenticated;

create function public.finance_operation(p_company_id uuid,p_branch_id uuid,p_action text,p_payload jsonb,p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id; d constant jsonb:=p_payload;
  v_result jsonb; v_id uuid; e public.financial_entries%rowtype; v_due date; v_file bytea; v_mime text;
  v_day date:=(now() at time zone public.company_timezone(p_company_id))::date;
begin
  if not public.has_branch_permission(co,br,'finance.write') then raise exception 'finance permission denied' using errcode='42501'; end if;
  if length(d::text)>750000 then raise exception 'file too large'; end if;
  v_result:=public.claim_operation(co,br,p_key,'finance.'||p_action,d);
  if v_result is not null then return v_result; end if;
  if p_action in ('renegotiate','due','contact','document','cancel') then
    select * into e from public.financial_entries where company_id=co and branch_id=br and id=(d->>'entry')::uuid for update;
    if not found or e.status='cancelled' then raise exception 'entry changed'; end if;
    if p_action not in ('document','cancel') and (e.status<>'open'
      or (d->>'expected')::bigint is distinct from e.amount_cents-e.paid_cents or (d->>'prior')::date is distinct from e.due_at)
      then raise exception 'entry changed'; end if;
  end if;
  case
    when p_action in ('create','settle') then v_result:=public.finance_batches(co,br,p_action,d);
    when p_action='renegotiate' then
      v_due:=(d->>'due')::date;
      if v_due is null or v_due<v_day or not isfinite(v_due) or
        v_due+((d->>'parts')::int-1)*interval '1 month'>date '2200-12-31' then raise exception 'invalid agreement date'; end if;
      insert into public.debt_agreements(id,entry_id,principal,paid_before,first_due,parts,reason)
        values(p_key,e.id,e.amount_cents-e.paid_cents,e.paid_cents,v_due,(d->>'parts')::int,trim(d->>'reason'));
      update public.financial_entries set due_at=v_due where id=e.id;
      update public.collection_slips set status='cancelled',resolved_at=now()
        where entry_id=e.id and provider='tr-control-simulation' and status='issued';
    when p_action='due' then
      v_due:=(d->>'due')::date;
      if v_due is null or v_due not between date '1900-01-01' and date '2200-12-31' or exists(select 1 from public.debt_agreements where entry_id=e.id)
        then raise exception 'agreement exists'; end if;
      update public.financial_entries set due_at=v_due where id=e.id;
    when p_action='contact' then
      if e.kind<>'income' then raise exception 'income required'; end if;
      insert into public.collection_contacts(id,entry_id,next_date,note)
        values(p_key,e.id,(d->>'next')::date,trim(d->>'note'));
    when p_action='document' then
      v_mime:=d->>'mime';v_file:=decode(d->>'content','base64');
      if not coalesce(case v_mime when 'application/pdf' then substring(v_file,1,5)=decode('255044462d','hex')
        when 'image/png' then substring(v_file,1,8)=decode('89504e470d0a1a0a','hex')
        when 'image/jpeg' then substring(v_file,1,3)=decode('ffd8ff','hex') else false end,false)
        or (select count(*) from public.finance_documents where entry_id=e.id)>=5 then raise exception 'invalid document'; end if;
      insert into public.finance_documents(id,entry_id,name,mime,content) values(p_key,e.id,trim(d->>'name'),v_mime,v_file);
    when p_action='cancel' then
      if e.source_kind<>'manual' or e.commission_seller_id is not null or e.nfe_import_id is not null
        or e.paid_cents is distinct from (d->>'paid')::bigint or e.amount_cents is distinct from (d->>'amount')::bigint
        or exists(select 1 from public.financial_transactions t join public.financial_reconciliations r on t.id=r.transaction_id
          where t.entry_id=e.id) then raise exception 'cannot cancel entry'; end if;
      v_id:=public.reverse_financial_entry(e.id,trim(d->>'reason'));
    when p_action='review' then
      perform 1 from public.cash_sessions where company_id=co and branch_id=br and id=(d->>'session')::uuid
        and status='closed' and variance_cents<>0 and variance_cents=(d->>'variance')::bigint for update;
      if not found or not public.has_pos_permission(co,br,'pos.manage') then raise exception 'invalid cash review'; end if;
      insert into public.cash_reviews(id,session_id,reason) values(p_key,(d->>'session')::uuid,trim(d->>'reason'));
    when p_action='target' then
      insert into public.monthly_targets(company_id,branch_id,month,sales_goal,fixed_cost,margin_bps)
        values(co,br,(d->>'month')::date,(d->>'sales')::bigint,(d->>'fixed')::bigint,(d->>'margin')::int)
        on conflict(branch_id,month) do update set sales_goal=excluded.sales_goal,fixed_cost=excluded.fixed_cost,margin_bps=excluded.margin_bps;
    when p_action in ('draw','undoDraw') then v_result:=public.partner_operation(co,br,p_key,d,p_action='undoDraw');
    when p_action in ('plan','assign','deposit') then v_result:=public.card_operation(co,br,p_action,d,p_key);
    when p_action='account' then v_id:=public.create_financial_account(co,br,d->>'name',d->>'kind');
    else raise exception 'invalid financial action';
  end case;
  v_result:=coalesce(v_result,jsonb_build_object('id',coalesce(v_id,p_key)));
  if e.id is not null then v_result:=v_result||jsonb_build_object('entry',e.id); end if;
  return public.finish_operation(p_key,v_result);
end; $$;
revoke all on function public.finance_operation(uuid,uuid,text,jsonb,uuid) from public;
grant execute on function public.finance_operation(uuid,uuid,text,jsonb,uuid) to authenticated;

create function public.read_finance_document(p_company_id uuid,p_branch_id uuid,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_data jsonb;
begin
  if not public.has_branch_permission(p_company_id,p_branch_id,'finance.read') then raise exception 'finance permission denied' using errcode='42501'; end if;
  select jsonb_build_object('name',f.name,'mime',f.mime,'content',encode(f.content,'base64')) into v_data
    from public.finance_documents f join public.financial_entries e on e.id=f.entry_id
    where f.id=p_id and e.company_id=p_company_id and e.branch_id=p_branch_id;
  return v_data;
end; $$;
revoke all on function public.read_finance_document(uuid,uuid,uuid) from public;
grant execute on function public.read_finance_document(uuid,uuid,uuid) to authenticated;
