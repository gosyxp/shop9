-- Preserve the version token as text. A JavaScript Date would discard the
-- final three digits of PostgreSQL timestamps before optimistic locking.
create function public.commercial_edit_snapshot(
  p_company_id uuid, p_branch_id uuid, p_document_id uuid, p_kind text
) returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',d.id, 'updated_at',to_char(d.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'customer_id',d.customer_id, 'seller_id',d.seller_id,
    'valid_until',coalesce(d.valid_until,d.delivery_due),
    'discount_cents',d.discount_cents, 'surcharge_cents',d.surcharge_cents,
    'shipping_cents',d.shipping_cents, 'notes',d.notes, 'payment_terms',d.payment_terms,
    'delivery_terms',d.delivery_terms, 'lines',coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_id',l.product_id,'quantity',l.quantity,'discount_cents',l.discount_cents
      ) order by l.id)
      from public.commercial_document_lines l where l.document_id=d.id
    ),'[]'::jsonb)
  ) from public.commercial_documents d
  where d.company_id=p_company_id and d.branch_id=p_branch_id and d.id=p_document_id
    and d.kind=p_kind and public.has_pos_permission(p_company_id,p_branch_id,'pos.manage')
    and ((d.kind='quote' and d.status='draft') or (d.kind='order' and d.status='pending'));
$$;
revoke all on function public.commercial_edit_snapshot(uuid,uuid,uuid,text) from public;
grant execute on function public.commercial_edit_snapshot(uuid,uuid,uuid,text) to authenticated;
