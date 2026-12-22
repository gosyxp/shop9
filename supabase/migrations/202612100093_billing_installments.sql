-- A training slip is for the NEXT outstanding instalment only. No bank connection.
create function public.billing_schedule(p_company_id uuid,p_branch_id uuid,p_selection jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_due jsonb;
begin
  if not public.is_demo_ledger() or not public.has_branch_permission(p_company_id,p_branch_id,'finance.read')
    then raise exception 'demonstration unavailable' using errcode='42501';end if;
  if jsonb_typeof(p_selection->'ids') is distinct from 'array' or jsonb_array_length(p_selection->'ids')>50
    then raise exception 'invalid billing selection';end if;
  select coalesce(jsonb_object_agg(e.id,jsonb_build_object('amount',a.remaining,'part',a.part,'parts',a.parts)),'{}')
    into v_due from public.financial_entries e cross join lateral (
      select * from public.agreement_parts(e.id,e.amount_cents,e.paid_cents) order by part limit 1
    ) a
    where e.company_id=p_company_id and e.branch_id=p_branch_id and e.kind='income' and e.status='open'
      and e.id in (select value::uuid from jsonb_array_elements_text(p_selection->'ids'));
  return v_due;
end; $$;
revoke all on function public.billing_schedule(uuid,uuid,jsonb) from public;
grant execute on function public.billing_schedule(uuid,uuid,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.demo_collection(p_company_id uuid, p_branch_id uuid, p_action text, p_entry uuid, p_slip uuid, p_amount bigint, p_account uuid, p_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entry public.financial_entries%rowtype;v_doc public.collection_slips%rowtype;v_settlement uuid; v_next bigint;
begin
  if not public.is_demo_ledger() or not public.has_branch_permission(p_company_id,p_branch_id,'finance.write')
    then raise exception 'demonstration unavailable' using errcode='42501';end if;
  select * into v_entry from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id
    and id=p_entry and kind='income' for update;
  if not found or p_key is null then raise exception 'entry unavailable';end if;
  select remaining into v_next from public.agreement_parts(v_entry.id,v_entry.amount_cents,v_entry.paid_cents)
    order by part limit 1;
  v_next:=coalesce(v_next,v_entry.amount_cents-v_entry.paid_cents);
  if p_action='issue' then
    select * into v_doc from public.collection_slips where request_key=p_key;
    if found then
      if v_doc.entry_id=p_entry and v_doc.amount_cents=p_amount then return v_doc.id;end if;
      raise exception 'idempotency key reused';
    end if;
    if v_entry.status<>'open' or v_next is distinct from p_amount
      or v_entry.due_at is null then raise exception 'slip balance changed';end if;
    insert into public.collection_slips(company_id,branch_id,entry_id,amount_cents,due_at,provider,reference,status,request_key)
    values(p_company_id,p_branch_id,p_entry,p_amount,v_entry.due_at,'tr-control-simulation',
      'TR-TESTE-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,14)),'issued',p_key) returning id into v_doc.id;
  else
    select * into v_doc from public.collection_slips where id=p_slip and entry_id=p_entry and provider='tr-control-simulation'
      and company_id=p_company_id and branch_id=p_branch_id for update;
    if not found or v_doc.amount_cents is distinct from p_amount then raise exception 'slip mismatch';end if;
    if p_action='cancel' then
      if v_doc.status='paid' then raise exception 'slip already paid';end if;
      update public.collection_slips set status='cancelled',resolved_at=now() where id=v_doc.id and status='issued';
    elsif p_action='settle' then
      if v_doc.status='paid' and exists(select from public.financial_settlements
        where id=v_doc.settlement_id and request_key=p_key and account_id=p_account) then return v_doc.id;end if;
      if v_doc.status<>'issued' or v_entry.status<>'open' or v_next<>v_doc.amount_cents
        or v_entry.due_at is distinct from v_doc.due_at then raise exception 'slip balance changed';end if;
      if not exists(select from public.financial_accounts where id=p_account and kind='bank' and active and
          company_id=p_company_id and branch_id=p_branch_id) then raise exception 'bank account unavailable';end if;
      v_settlement:=public.settle_financial_entry(p_entry,p_account,p_amount,0,0,p_key);
      update public.collection_slips set status='paid',settlement_id=v_settlement,resolved_at=now() where id=v_doc.id;
    else raise exception 'invalid slip operation';end if;
  end if;
  return v_doc.id;
end; $function$;

-- Any change to the underlying principal or date invalidates the issued slip,
-- even when the new full balance happens to match the old instalment.
create or replace function public.stale_slip() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status<>'open' or new.amount_cents is distinct from old.amount_cents
    or new.paid_cents is distinct from old.paid_cents or new.due_at is distinct from old.due_at then
    update public.collection_slips set status='cancelled',resolved_at=now()
      where entry_id=new.id and provider='tr-control-simulation' and status='issued';
  end if;
  return new;
end; $$;
