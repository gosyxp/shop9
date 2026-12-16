-- R21: never book electronic settlement before a provider confirmation is
-- durably linked to the sale. The provider-specific confirmation flow is
-- intentionally unavailable until a PSP/TEF is selected and integrated.
create function public.block_unconfirmed_electronic_payment()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.method in ('pix','credit_card','debit_card') then
    raise exception 'electronic payment confirmation unavailable' using errcode='23514';
  end if;
  return new;
end; $$;

create trigger sale_payments_require_confirmation
before insert or update on public.sale_payments
for each row execute function public.block_unconfirmed_electronic_payment();

create function public.block_unconfirmed_electronic_refund()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.refund_method in ('pix','credit_card','debit_card') then
    raise exception 'electronic refund confirmation unavailable' using errcode='23514';
  end if;
  return new;
end; $$;

create trigger sale_returns_require_confirmation
before insert or update on public.sale_returns
for each row execute function public.block_unconfirmed_electronic_refund();
