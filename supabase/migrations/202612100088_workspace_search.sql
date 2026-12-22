-- The search never returns raw documents, file contents or customer credit.
-- Contact fields and lot/address matches are only searchable by managers.
create function public.workspace_search(p_company_id uuid,p_branch_id uuid,p_query text,p_group text default '',p_page int default 1)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  co constant uuid:=p_company_id; br constant uuid:=p_branch_id;
  q text:=public.search_fold(trim(p_query)); digits text:=regexp_replace(p_query,'[^0-9]','','g');
  sell boolean:=public.has_pos_permission(co,br,'pos.sell');
  manage boolean:=public.has_branch_permission(co,br,'stock.write');
  finance boolean:=public.has_branch_permission(co,br,'finance.read');
  v_size int:=case when p_group='' then 5 else 30 end; v_data jsonb;
begin
  if not public.has_branch_permission(co,br,'products.read') then
    raise exception 'search permission denied' using errcode='42501'; end if;
  if coalesce(length(q),0) not between 1 and 120 or coalesce(p_page,0) not between 1 and 100000
    then raise exception 'invalid search'; end if;
  with matches(kind,id,title,detail,amount,ranking) as (
    select 'product',p.id,p.name,concat_ws(' · ',p.sku,p.barcode,p.unit,case when not p.active then 'Inativo' end),
      p.sale_price_cents,case when q in (public.search_fold(p.sku),public.search_fold(p.barcode),public.search_fold(p.internal_code)) then 0
        when p.active then 1 else 2 end
    from public.products p where p.company_id=co and p.branch_id=br and
      (strpos(p.search_text,q)>0 or strpos(public.search_fold(concat_ws(' ',p.id,p.description,p.reference,p.ncm)),q)>0
        or (manage and (exists(select 1 from public.stock_lots l where l.product_id=p.id and strpos(public.search_fold(l.code),q)>0)
          or exists(select 1 from public.shelf_addresses a where a.product_id=p.id
            and strpos(public.search_fold(concat_ws(' ',a.aisle,a.shelf,a.slot)),q)>0))))
    union all
    select 'customer',c.id,c.name,case when finance then coalesce(c.phone,'Cadastro do cliente') else 'Central do vendedor' end,
      null,1 from public.customers c where sell and c.company_id=co and c.active and
      (strpos(public.search_fold(c.name),q)>0 or (finance and
        (strpos(public.search_fold(concat_ws(' ',c.phone,c.tax_id,c.email,c.id)),q)>0 or
        (length(digits)>=4 and (strpos(regexp_replace(c.phone,'[^0-9]','','g'),digits)>0
          or strpos(regexp_replace(c.tax_id,'[^0-9]','','g'),digits)>0)))))
    union all
    select d.kind::text,d.id,'Nº '||d.document_number,coalesce(c.name,'Consumidor'),d.total_cents,1
    from public.commercial_documents d left join public.customers c on c.id=d.customer_id
      where sell and d.company_id=co and d.branch_id=br and public.can_read_commercial_document(d.id)
        and strpos(public.search_fold(concat_ws(' ',d.document_number,d.id,c.name,d.payment_terms,d.delivery_terms)),q)>0
    union all
    select 'sale',s.id,'Venda '||left(s.id::text,8),coalesce(c.name,s.customer_name,'Consumidor'),s.total_cents,1
    from public.sales s left join public.customers c on c.id=s.customer_id
      where sell and s.company_id=co and s.branch_id=br and public.can_read_sale(s.id)
        and strpos(public.search_fold(concat_ws(' ',s.id,c.name,s.customer_name,(s.completed_at at time zone public.company_timezone(co))::date)),q)>0
    union all
    select 'entry',e.id,e.description,concat_ws(' · ',case e.kind when 'expense' then 'Pagar' else 'Receber' end,
      coalesce(c.name,e.counterparty),case e.status when 'cancelled' then 'Cancelado' when 'settled' then 'Liquidado'
        else coalesce(to_char(e.due_at,'DD/MM/YYYY'),'Sem data') end),
      case when e.status='open' then e.amount_cents-e.paid_cents else e.amount_cents end,case when e.status='open' then 1 else 2 end
    from public.financial_entries e left join public.customers c on c.id=e.customer_id
      where finance and e.company_id=co and e.branch_id=br and strpos(public.search_fold(concat_ws(' ',e.description,e.id,
        e.category,e.counterparty,e.expense_note,e.responsible_name,c.name,e.due_at,to_char(e.due_at,'DD/MM/YYYY'))),q)>0
    union all
    select 'supplier',s.id,s.name,'Produtos e cotações',null,1 from public.suppliers s
      where manage and s.company_id=co and s.active and strpos(public.search_fold(concat_ws(' ',s.name,s.tax_id,s.id)),q)>0
    union all
    select 'purchase',r.id,p.name,concat_ws(' · ',r.quantity||' '||p.unit,s.name,left(r.id::text,8)),null,1
    from public.purchase_requests r join public.products p on r.product_id=p.id
      left join public.purchase_quotes l on l.id=r.selected_quote_id left join public.suppliers s on s.id=l.supplier_id
      where manage and r.company_id=co and r.branch_id=br and
        (strpos(public.search_fold(concat_ws(' ',r.id,s.name)),q)>0 or strpos(p.search_text,q)>0)
    union all
    select 'invoice',n.id,'NF-e '||n.invoice_number,n.supplier_name,n.invoice_total_cents,1
    from public.nfe_imports n where manage and n.company_id=co and n.branch_id=br and
      (strpos(public.search_fold(concat_ws(' ',n.supplier_name,n.supplier_tax_id,n.invoice_number,n.access_key,n.id)),q)>0
        or (length(digits)=44 and n.access_key=digits))
    union all
    select 'fiscal',d.id,'Modelo '||d.model,'Venda '||left(d.source_sale_id::text,8),d.total_cents,1
    from public.fiscal_drafts d where manage and d.company_id=co and d.branch_id=br
      and strpos(concat_ws(' ',d.id,d.source_sale_id),q)>0
  ), ranked as (
    select kind,id,title,detail,amount,row_number() over(partition by kind order by ranking,title,id) as n
      from matches where p_group='' or kind=p_group
  ), grouped as (
    select kind,count(*) as count,coalesce(jsonb_agg(to_jsonb(r)-'kind'-'n' order by n)
      filter(where n>(p_page-1)*v_size and n<=p_page*v_size),'[]') as items from ranked r group by kind
  )
  select coalesce(jsonb_object_agg(kind,jsonb_build_object('count',count,'items',items)),'{}') into v_data from grouped;
  return v_data;
end; $$;
revoke all on function public.workspace_search(uuid,uuid,text,text,int) from public;
grant execute on function public.workspace_search(uuid,uuid,text,text,int) to authenticated;
