-- On-demand training set. Live installations cannot generate example entries.
alter table public.financial_entries add column training_batch uuid;
create unique index finance_training_once on public.financial_entries(company_id,branch_id,training_batch)
  where training_batch is not null;
alter table public.financial_accounts add column training_bank boolean check(training_bank is null or (training_bank and kind='bank'));
create unique index finance_training_bank on public.financial_accounts(company_id,branch_id) where training_bank and active;
grant select(training_bank) on public.financial_accounts to authenticated;

create function public.prepare_finance_exercise(p_company_id uuid,p_branch_id uuid,p_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_today date;v_receivable uuid;v_expense uuid;v_account uuid;v_seq int:=0;
begin
  if not public.is_demo_ledger() or p_key is null or not public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
   or not public.has_branch_permission(p_company_id,p_branch_id,'finance.write') then raise exception 'finance training unavailable' using errcode='42501';end if;
  perform pg_advisory_xact_lock(hashtextextended('finance-exercise:'||p_branch_id::text,0));
  select id into v_receivable from public.financial_entries where company_id=p_company_id and branch_id=p_branch_id and training_batch=p_key;
  if found then return v_receivable;end if;
  select id into v_account from public.financial_accounts where company_id=p_company_id and branch_id=p_branch_id and training_bank and active;
  while v_account is null loop
    insert into public.financial_accounts(company_id,branch_id,name,kind,training_bank)
     values(p_company_id,p_branch_id,'Banco Escola · treino'||case when v_seq=0 then '' else ' '||v_seq end,'bank',true)
     on conflict do nothing returning id into v_account;
    v_seq:=v_seq+1;
    if v_seq>100 then raise exception 'training account unavailable';end if;
  end loop;
  v_today:=(clock_timestamp() at time zone public.company_timezone(p_company_id))::date;
  v_receivable:=public.create_financial_entry(p_company_id,p_branch_id,'income','Mensalidade · treino '||left(p_key::text,6),10990,
    v_today+5,'Cliente de teste','Serviços',1,gen_random_uuid());
  update public.financial_entries set training_batch=p_key where id=v_receivable;
  v_expense:=public.create_financial_entry(p_company_id,p_branch_id,'expense','Material de embalagem · treino '||left(p_key::text,6),2350,
    v_today,'Fornecedor de teste','Embalagem',1,gen_random_uuid());
  perform public.settle_financial_entry(v_expense,v_account,2350,0,0,gen_random_uuid());
  return v_receivable;
end;$$;
revoke all on function public.prepare_finance_exercise(uuid,uuid,uuid) from public;
grant execute on function public.prepare_finance_exercise(uuid,uuid,uuid) to authenticated;
