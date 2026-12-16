-- Parsed metadata for controlled DF-e summaries. This does not certify the XML or authorize a note.
alter table public.fiscal_dfe_inbox
 add column supplier_cnpj char(14) check(supplier_cnpj ~ '^[0-9]{14}$'),
 add column supplier_name text check(length(supplier_name) between 1 and 160),
 add column access_key char(44) check(access_key ~ '^[0-9]{44}$'),
 add column issued_at timestamptz,
 add column total_cents bigint check(total_cents>=0),
 add column document_number integer check(document_number between 0 and 999999999),
 add column series integer check(series between 0 and 999),
 add column availability text not null default 'pending' check(availability in ('pending','summary_only','xml_available')),
 add column import_state text not null default 'not_imported' check(import_state in ('not_imported','imported','duplicate'));
create index fiscal_dfe_inbox_access_key on public.fiscal_dfe_inbox(company_id,branch_id,access_key)
 where access_key is not null;
