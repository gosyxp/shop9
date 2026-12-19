-- Explicit opt-in only. A live database has no isolated demo marker, even
-- if a caller manages to render a button or invokes the RPC directly.
create function public.v3_practice(p_company_id uuid,p_branch_id uuid,p_create boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id; k uuid:=gen_random_uuid();
  v_day date; v_existing jsonb; v_item uuid; v_alt uuid; v_loc uuid; v_supplier uuid; v_better uuid; v_plan uuid;
  v_session uuid; v_order jsonb; v_tender uuid; v_sale uuid; v_payment uuid; v_code text:='V3-'||upper(left(k::text,6));
begin
  if not public.is_demo_ledger() or not public.has_branch_permission(co,br,'stock.write')
    or not public.has_branch_permission(co,br,'finance.write') or not public.has_pos_permission(co,br,'pos.manage')
    then raise exception 'demo only' using errcode='42501'; end if;
  if p_create then perform pg_advisory_xact_lock(hashtextextended('v3 practice:'||br::text,0)); end if;
  select result into v_existing from public.operation_journal where company_id=co and branch_id=br
    and action='demo.practice' limit 1;
  if found then return v_existing; end if;
  if p_create is not true then return jsonb_build_object('ready',false); end if;
  perform public.claim_operation(co,br,k,'demo.practice','{}');
  v_day:=(now() at time zone public.company_timezone(co))::date;
  select id into v_loc from public.stock_locations where company_id=co and branch_id=br order by created_at,id limit 1;
  -- Keep the same SKU across demo branches to allow a transfer exercise.
  if not exists(select 1 from public.products where company_id=co and branch_id=br and sku in ('V3-MIX','V3-CHA'))
    then v_code:='V3'; end if;
  v_item:=public.create_product_with_opening(co,br,jsonb_build_object('name','Mix de frutas · treino V3',
    'sku',v_code||'-MIX','unit','UN','sale_price_cents',1000,'acquisition_cost_cents',600,
    'minimum_quantity',5,'maximum_quantity',20),14);
  v_alt:=public.create_product_with_opening(co,br,jsonb_build_object('name','Chá gelado · treino V3',
    'sku',v_code||'-CHA','unit','UN','sale_price_cents',450,'acquisition_cost_cents',500,
    'minimum_quantity',3,'maximum_quantity',10),0);
  insert into public.shelf_addresses values(co,br,v_item,'02','B','03');
  insert into public.suppliers(company_id,name) values(co,'Serra · treino V3'),(co,'Vale · treino V3')
    on conflict(company_id,name) do nothing;
  select id into v_supplier from public.suppliers where company_id=co and name='Serra · treino V3';
  select id into v_better from public.suppliers where company_id=co and name='Vale · treino V3';
  insert into public.supplier_offers(company_id,branch_id,product_id,supplier_id,price,actor_id,quoted_at) values
    (co,br,v_item,v_supplier,600,auth.uid(),now()-interval '10 days'),
    (co,br,v_item,v_supplier,660,auth.uid(),now()),
    (co,br,v_item,v_better,590,auth.uid(),now()),
    (co,br,v_alt,v_better,500,auth.uid(),now());
  perform public.create_financial_entry(co,br,'income','Mensalidade · treino V3',12505,v_day-9,
    'Cliente Exemplo','Treino V3',1,gen_random_uuid());
  perform public.create_financial_entry(co,br,'expense','Serviço mensal · treino V3',36001,v_day+3,
    'Fornecedor Exemplo','Treino V3',3,gen_random_uuid());
  insert into public.monthly_targets(company_id,branch_id,month,sales_goal,fixed_cost,margin_bps)
    values(co,br,date_trunc('month',v_day)::date,180000,25000,3500)
    on conflict(branch_id,month) do nothing;
  -- A dedicated demonstration checkout never touches an operator's session.
  v_session:=public.open_cash_session(co,br,'Cartões · treino V3 · '||left(k::text,8),0);
  v_order:=jsonb_build_object('p_company_id',co,'p_branch_id',br,'p_session_id',v_session,
    'p_request_key',gen_random_uuid(),'p_mode','complete','p_discount_cents',0,'p_surcharge_cents',0,'installments',2,
    'p_items',jsonb_build_array(jsonb_build_object('product_id',v_item,'unit','UN','quantity',12,
      'unit_price_cents',1000,'discount_cents',0)),
    'p_payments',jsonb_build_array(jsonb_build_object('method','credit_card','amount_cents',12000)));
  v_tender:=(public.demo_tender(v_order,'begin',null)->>'id')::uuid;
  perform public.demo_tender(v_order,'approved',v_tender);
  v_sale:=(public.demo_tender(v_order,'post',v_tender)->>'sale_id')::uuid;
  perform public.close_cash_session(v_session,0);
  select id into v_payment from public.sale_payments where sale_id=v_sale and method='credit_card';
  insert into public.card_plans(company_id,branch_id,name,method,fee_bps,delay_days)
    values(co,br,'Treino V3 · '||left(k::text,6),'credit_card',250,0) returning id into v_plan;
  perform public.card_operation(co,br,'assign',jsonb_build_object('payment',v_payment,'plan',v_plan),gen_random_uuid());
  perform public.tag_stock_lot(co,br,v_item,v_loc,'TREINO-V3-'||to_char(v_day,'YYYYMMDD'),v_day+6,2,null);
  return public.finish_operation(k,jsonb_build_object('ready',true,'product',v_item,'second',v_alt,
    'sale',v_sale,'sku',v_code||'-MIX'));
end; $$;
revoke all on function public.v3_practice(uuid,uuid,boolean) from public;
grant execute on function public.v3_practice(uuid,uuid,boolean) to authenticated;
