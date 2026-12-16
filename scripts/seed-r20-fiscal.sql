-- Synthetic R20 showcase only. Run against the isolated R20 database after migration 027.
\set ON_ERROR_STOP on
begin;
select cm.user_id::text as demo_user from public.company_memberships cm
 where cm.role in ('owner','admin','manager') and cm.status='active' limit 1 \gset
select set_config('request.jwt.claim.sub', :'demo_user', false);
set role authenticated;
do $$
declare v_company uuid;v_branch uuid;v_profile uuid;v_product uuid;v_sale uuid;
 v_stock_before bigint;v_finance_before bigint;v_cash_before bigint;
begin
 select cm.company_id,b.id into strict v_company,v_branch
 from public.company_memberships cm join public.branches b on b.company_id=cm.company_id
 where cm.user_id=auth.uid() and cm.status='active' limit 1;
 select count(*) into v_stock_before from public.stock_movements where company_id=v_company and branch_id=v_branch;
 select count(*) into v_finance_before from public.financial_entries where company_id=v_company and branch_id=v_branch;
 select count(*) into v_cash_before from public.cash_movements where company_id=v_company and branch_id=v_branch;
 perform public.save_fiscal_establishment(v_company,v_branch,'TR Control Demonstração Fiscal',null,null,null,'BA',null,null,null,null);
 select id into v_profile from public.fiscal_tax_profiles where company_id=v_company and branch_id=v_branch and name='Perfil demonstrativo sem tributação' limit 1;
 if v_profile is null then
  v_profile:=public.save_fiscal_tax_profile(v_company,v_branch,null,'Perfil demonstrativo sem tributação','internal_sale',null,current_date,null,'Simulação local; revisão contábil obrigatória','Sem CFOP ou tributos configurados.');
 end if;
 select id into v_product from public.products where company_id=v_company and branch_id=v_branch and sku='DEMO-001' limit 1;
 if v_product is not null then
  perform public.save_fiscal_product(v_company,v_branch,v_product,null,null,null,null,'UN','UN',1,v_profile);
 end if;
 select id into v_sale from public.sales where company_id=v_company and branch_id=v_branch and status='completed' and total_cents=1890 order by completed_at desc limit 1;
 if v_sale is not null then
  perform public.create_fiscal_draft_from_sale(v_company,v_branch,v_sale,'55');
  perform public.create_fiscal_draft_from_sale(v_company,v_branch,v_sale,'65');
 end if;
 if (select count(*) from public.stock_movements where company_id=v_company and branch_id=v_branch)<>v_stock_before
  or (select count(*) from public.financial_entries where company_id=v_company and branch_id=v_branch)<>v_finance_before
  or (select count(*) from public.cash_movements where company_id=v_company and branch_id=v_branch)<>v_cash_before
 then raise exception 'Fiscal seed unexpectedly modified stock, finance, or cash';end if;
end;$$;
reset role;
commit;
select (select count(*) from public.fiscal_establishments) as establishments,
 (select count(*) from public.fiscal_tax_profiles) as profiles,
 (select count(*) from public.fiscal_product_data) as products,
 (select count(*) from public.fiscal_drafts) as drafts;
