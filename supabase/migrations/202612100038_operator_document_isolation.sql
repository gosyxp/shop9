-- Operators may inspect their own sales and commercial documents. Managers
-- retain branch-wide access. Helper functions run with the table owner so
-- child-table policies can check ownership without recursive RLS evaluation.
create function public.can_read_sale(p_sale_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.sales s where s.id=p_sale_id
    and public.has_pos_permission(s.company_id,s.branch_id,'pos.read')
    and (public.has_pos_permission(s.company_id,s.branch_id,'pos.manage') or s.operator_id=auth.uid()));
$$;
revoke all on function public.can_read_sale(uuid) from public;
grant execute on function public.can_read_sale(uuid) to authenticated;

create function public.can_read_commercial_document(p_document_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.commercial_documents d
    where d.id=p_document_id and public.has_pos_permission(d.company_id,d.branch_id,'pos.read')
      and (public.has_pos_permission(d.company_id,d.branch_id,'pos.manage')
        or d.created_by=auth.uid()
        or (d.kind='order' and exists(select 1 from public.commercial_documents q
          where q.id=d.source_quote_id and q.company_id=d.company_id and q.branch_id=d.branch_id
            and q.kind='quote' and q.created_by=auth.uid()))));
$$;
revoke all on function public.can_read_commercial_document(uuid) from public;
grant execute on function public.can_read_commercial_document(uuid) to authenticated;

create function public.can_read_cash_session(p_session_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.cash_sessions s where s.id=p_session_id
    and public.has_pos_permission(s.company_id,s.branch_id,'pos.read')
    and (public.has_pos_permission(s.company_id,s.branch_id,'pos.manage') or s.operator_id=auth.uid()));
$$;
revoke all on function public.can_read_cash_session(uuid) from public;
grant execute on function public.can_read_cash_session(uuid) to authenticated;

drop policy sales_read on public.sales;
create policy sales_read on public.sales for select to authenticated
  using(public.can_read_sale(id));
drop policy sale_lines_read on public.sale_lines;
create policy sale_lines_read on public.sale_lines for select to authenticated
  using(public.can_read_sale(sale_id));
drop policy sale_payments_read on public.sale_payments;
create policy sale_payments_read on public.sale_payments for select to authenticated
  using(public.can_read_sale(sale_id));
drop policy sale_returns_read on public.sale_returns;
create policy sale_returns_read on public.sale_returns for select to authenticated
  using(public.can_read_sale(sale_id));
drop policy sale_return_lines_read on public.sale_return_lines;
create policy sale_return_lines_read on public.sale_return_lines for select to authenticated
  using(exists(select 1 from public.sale_returns r where r.id=return_id and public.can_read_sale(r.sale_id)));
drop policy sale_discount_approvals_read on public.sale_discount_approvals;
create policy sale_discount_approvals_read on public.sale_discount_approvals for select to authenticated
  using(public.can_read_sale(sale_id));
drop policy cash_sessions_read on public.cash_sessions;
create policy cash_sessions_read on public.cash_sessions for select to authenticated
  using(public.can_read_cash_session(id));
drop policy cash_movements_read on public.cash_movements;
create policy cash_movements_read on public.cash_movements for select to authenticated
  using(public.can_read_cash_session(session_id));

drop policy commercial_documents_read on public.commercial_documents;
create policy commercial_documents_read on public.commercial_documents for select to authenticated
  using(public.can_read_commercial_document(id));
drop policy commercial_document_lines_read on public.commercial_document_lines;
create policy commercial_document_lines_read on public.commercial_document_lines for select to authenticated
  using(public.can_read_commercial_document(document_id));
drop policy commercial_document_events_read on public.commercial_document_events;
create policy commercial_document_events_read on public.commercial_document_events for select to authenticated
  using(public.can_read_commercial_document(document_id));

create or replace function public.quote_customer_summary(p_quote_id uuid)
returns table(name text,tax_id text,phone text)
language plpgsql stable security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote';
  if not found or not public.can_read_commercial_document(p_quote_id)
    then raise exception 'quote customer access denied' using errcode='42501';end if;
  return query select c.name,c.tax_id,c.phone from public.customers c
    where c.company_id=v_quote.company_id and c.id=v_quote.customer_id;
end; $$;

create or replace function public.duplicate_quote(p_quote_id uuid,p_request_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_quote public.commercial_documents%rowtype;v_items jsonb;v_new uuid;
begin
  select * into v_quote from public.commercial_documents where id=p_quote_id and kind='quote';
  if not found or not public.has_pos_permission(v_quote.company_id,v_quote.branch_id,'pos.sell')
    or not public.can_read_commercial_document(p_quote_id)
    then raise exception 'quote duplication denied' using errcode='42501';end if;
  select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,'discount_cents',discount_cents) order by id)
    into v_items from public.commercial_document_lines where document_id=p_quote_id;
  v_new:=public.create_quote(v_quote.company_id,v_quote.branch_id,v_quote.customer_id,
    greatest(current_date+7,coalesce(v_quote.valid_until,current_date+7)),v_items,v_quote.discount_cents,
    v_quote.surcharge_cents,v_quote.shipping_cents,v_quote.notes,p_request_key);
  insert into public.commercial_document_events(company_id,branch_id,document_id,from_status,to_status,actor_id,details)
  select company_id,branch_id,id,'draft','draft',auth.uid(),jsonb_build_object('action','duplicated','source_quote_id',p_quote_id)
  from public.commercial_documents where id=v_new
    and not exists(select 1 from public.commercial_document_events
      where document_id=v_new and details->>'action'='duplicated');
  return v_new;
end; $$;
