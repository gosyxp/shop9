-- R19: a cash count is scoped to exactly one session. No historical journal is changed.
create function public.cash_session_breakdown(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_session public.cash_sessions%rowtype; v_result jsonb;
begin
  select * into v_session from public.cash_sessions where id=p_session_id;
  if not found or not public.has_pos_permission(v_session.company_id,v_session.branch_id,'pos.read')
    or (v_session.operator_id<>auth.uid() and not public.has_pos_permission(v_session.company_id,v_session.branch_id,'pos.manage'))
  then raise exception 'cash session read denied' using errcode='42501'; end if;
  select jsonb_build_object(
    'session_id',v_session.id,
    'operator_id',v_session.operator_id,
    'opening_cents',coalesce(sum(delta_cents) filter(where kind='opening'),0),
    'sale_cash_cents',coalesce(sum(delta_cents) filter(where kind='sale_cash'),0),
    'supply_cents',coalesce(sum(delta_cents) filter(where kind='supply'),0),
    'withdrawal_cents',-coalesce(sum(delta_cents) filter(where kind='withdrawal'),0),
    'refund_cents',-coalesce(sum(delta_cents) filter(where kind='refund_cash'),0),
    'expected_cents',coalesce(sum(delta_cents),0),
    'movement_count',count(*)) into v_result
  from public.cash_movements where session_id=p_session_id;
  return v_result;
end; $$;
revoke all on function public.cash_session_breakdown(uuid) from public;
grant execute on function public.cash_session_breakdown(uuid) to authenticated;
