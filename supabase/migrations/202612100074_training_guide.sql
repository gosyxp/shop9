
-- The demo bootstrap, never a request flag, owns tr_sandbox.isolated.
-- The training guide observes scoped records, including exercises done by a
-- second tester. Opening it does not change the store.
create function public.training_progress(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare co uuid:=p_company_id;br uuid:=p_branch_id;
begin
  if not public.is_demo_ledger() or not public.has_pos_permission(co,br,'pos.manage')
    or not public.has_branch_permission(co,br,'finance.read') then
    raise exception 'training unavailable' using errcode='42501';end if;
  return jsonb_build_object(
    'open',exists(select from public.cash_sessions where company_id=co and branch_id=br and status='open'),
    'empty',not exists(select from public.products where company_id=co and branch_id=br),
    'receipts',(select count(*) from public.nfe_imports where company_id=co and branch_id=br and status='imported'),
    'electronic',(select count(*) from public.tender_attempts where company_id=co and branch_id=br and status='posted'),
    'returns',(select count(*) from public.sale_returns where company_id=co and branch_id=br),
    'bills',(select count(*) from public.collection_slips where company_id=co and branch_id=br and status='paid'),
    'matches',(select count(*) from public.financial_reconciliations where company_id=co and branch_id=br),
    'centers',(select count(*) from public.financial_entries where company_id=co and branch_id=br and status<>'cancelled'
      and center_id is not null and ledger_id is not null),
    'commissions',(select count(*) from public.financial_entries where company_id=co and branch_id=br
      and commission_seller_id is not null and status<>'cancelled'),
    'recurring',(select count(*) from public.financial_recurring_rules where company_id=co and branch_id=br and kind='income'),
    'fiscal',(select count(distinct draft_id) from public.fiscal_training_events where company_id=co and branch_id=br and result='approved'),
    'varieties',(select count(*) from public.products where company_id=co and branch_id=br and variant_parent is not null),
    'pricing',(select count(*) from public.products where company_id=co and branch_id=br and wholesale_from is not null),
    'orders',(select count(*) from public.channel_orders where company_id=co and branch_id=br),
    'delivery',(select count(distinct order_id) from public.dispatch_events where company_id=co and branch_id=br and state='delivered'),
    'purchases',(select count(*) from public.purchase_requests where company_id=co and branch_id=br
      and origin='replenishment' and status<>'cancelled')
  );
end;$$;
revoke all on function public.training_progress(uuid,uuid) from public;
grant execute on function public.training_progress(uuid,uuid) to authenticated;

-- The original sample contained no products at the second bakery. Fill only an
-- empty bakery, preserving custom items. Existing open shifts remain untouched.
create function public.prepare_training_register(p_company_id uuid,p_branch_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare co uuid:=p_company_id;br uuid:=p_branch_id; sid uuid;created integer:=0;item record;
begin
  if not public.is_demo_ledger() or not public.has_pos_permission(co,br,'pos.manage') or
    not public.has_branch_permission(co,br,'stock.write') then raise exception 'training unavailable' using errcode='42501';end if;
  perform pg_advisory_xact_lock(hashtextextended('prepare-register:'||br::text,0));
  if exists(select from public.companies where id=co and segment='bakery')
    and not exists(select from public.products where company_id=co and branch_id=br) then
    for item in select * from (values
      ('Pão Francês','PAD-001','KG',1800,100),('Pão Doce','PAD-002','UN',450,40),
      ('Bolo de Milho','PAD-003','UN',400,40),('Café','PAD-004','UN',500,40),
      ('Leite Integral','PAD-005','UN',650,40),('Refrigerante','PAD-006','UN',600,40)
    ) as p(product_name,sku,unit,price,opening) loop
      perform public.create_product_with_opening(co,br,jsonb_build_object('name',item.product_name,'sku',item.sku,
        'unit',item.unit,'sale_price_cents',item.price,'acquisition_cost_cents',item.price/2),item.opening);
      created:=created+1;
    end loop;
  end if;
  select id into sid from public.cash_sessions where company_id=co and branch_id=br and status='open'
    order by opened_at desc,id limit 1 for update;
  if sid is null then sid:=public.open_cash_session(co,br,'Caixa de treinamento',0);end if;
  return jsonb_build_object('id',sid,'products',created);
end;$$;
revoke all on function public.prepare_training_register(uuid,uuid) from public;
grant execute on function public.prepare_training_register(uuid,uuid) to authenticated;
