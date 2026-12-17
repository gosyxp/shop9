-- The receipt rows, not their fetch order, define the cart reviewed by management.
-- Compare fixed-point amounts and quantities, keeping even identical lines separate.
create function public.discount_cart(p_sale_id uuid, p_surcharge bigint)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('surcharge', p_surcharge, 'lines', jsonb_agg(item order by item))
  from (
    select jsonb_build_array(product_id, quantity, unit, unit_price_cents, discount_cents) as item
    from public.sale_lines where sale_id=p_sale_id
  ) items having count(*)>0;
$$;
revoke all on function public.discount_cart(uuid,bigint) from public,authenticated;

alter table public.sale_discount_approvals add column approved_cart jsonb;
-- Completed sales and the original approval payload remain untouched. For a parked
-- sale the historical unit and price come from its receipt, never today's catalog.
update public.sale_discount_approvals a
set approved_cart=public.discount_cart(s.id,s.surcharge_cents)
from public.sales s where s.id=a.sale_id and s.status='suspended';

create or replace function public.approve_sale_discount(p_sale_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sale public.sales%rowtype; v_id uuid;
begin
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found or not public.has_pos_permission(v_sale.company_id,v_sale.branch_id,'pos.manage')
    then raise exception 'discount approval denied' using errcode='42501'; end if;
  if v_sale.status<>'suspended' then raise exception 'suspended sale required'; end if;
  insert into public.sale_discount_approvals(company_id,branch_id,sale_id,approved_items,
    approved_discount_cents,approved_by,approved_cart)
  values(v_sale.company_id,v_sale.branch_id,p_sale_id,v_sale.request_payload->'items',
    v_sale.discount_cents,auth.uid(),public.discount_cart(p_sale_id,v_sale.surcharge_cents))
  on conflict(sale_id) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.sale_discount_approvals where sale_id=p_sale_id; end if;
  return v_id;
end; $$;

create or replace function public.guard_operator_discount()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_role public.member_role; v_gross numeric; v_line_discount numeric;
  v_approval public.sale_discount_approvals%rowtype;
begin
  if old.status='suspended' and new.status='completed' then
    select role into v_role from public.company_memberships
      where company_id=new.company_id and user_id=auth.uid() and status='active';
    if v_role='operator' then
      select coalesce(sum(total_cents+discount_cents),0),coalesce(sum(discount_cents),0)
        into v_gross,v_line_discount from public.sale_lines where sale_id=new.id;
      if (v_line_discount+new.discount_cents)*100>v_gross*10 then
        select * into v_approval from public.sale_discount_approvals where sale_id=new.id;
        if not found or new.completion_payload is null then
          raise exception 'manager discount approval required' using errcode='42501';
        end if;
        if v_approval.approved_cart is null
          or v_approval.approved_cart is distinct from public.discount_cart(new.id,new.surcharge_cents)
          or v_approval.approved_discount_cents<>new.discount_cents then
          raise exception 'approved discount cart changed' using errcode='42501';
        end if;
      end if;
    end if;
  end if;
  return new;
end; $$;
