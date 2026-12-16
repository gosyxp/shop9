-- R20.2 controlled DF-e responses only. Official retrieval requires an authorized A1 certificate.
create table public.fiscal_dfe_checkpoints(
 company_id uuid not null,branch_id uuid not null,
 environment text not null check(environment='synthetic'),
 ult_nsu char(15) not null default '000000000000000' check(ult_nsu ~ '^[0-9]{15}$'),
 max_nsu char(15) not null default '000000000000000' check(max_nsu ~ '^[0-9]{15}$'),
 last_status text check(last_status in ('137','138','656')),
 next_poll_at timestamptz,last_response_hash char(64),updated_at timestamptz not null default now(),
 primary key(company_id,branch_id,environment),
 foreign key(company_id,branch_id) references public.branches(company_id,id),
 check(ult_nsu<=max_nsu)
);
create table public.fiscal_dfe_inbox(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,branch_id uuid not null,environment text not null check(environment='synthetic'),
 nsu char(15) not null check(nsu ~ '^[0-9]{15}$'),
 schema_name text not null check(length(schema_name) between 1 and 100),
 xml_content text not null check(octet_length(xml_content) between 1 and 2097152),
 sha256 char(64) not null check(sha256 ~ '^[A-Fa-f0-9]{64}$'),
 source text not null default 'controlled_fixture' check(source='controlled_fixture'),
 received_at timestamptz not null default now(),
 unique(company_id,branch_id,environment,nsu),
 foreign key(company_id,branch_id,environment) references public.fiscal_dfe_checkpoints(company_id,branch_id,environment)
);
create index fiscal_dfe_inbox_branch on public.fiscal_dfe_inbox(company_id,branch_id,received_at desc);
alter table public.fiscal_dfe_checkpoints enable row level security;
alter table public.fiscal_dfe_inbox enable row level security;
create policy fiscal_dfe_checkpoints_read on public.fiscal_dfe_checkpoints for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
create policy fiscal_dfe_inbox_read on public.fiscal_dfe_inbox for select to authenticated
 using(public.has_pos_permission(company_id,branch_id,'pos.manage'));
grant select on public.fiscal_dfe_checkpoints,public.fiscal_dfe_inbox to authenticated;

-- Local administrative worker only. A response is committed atomically with its documents.
create function public.record_controlled_dfe_response(
 p_company_id uuid,p_branch_id uuid,p_status text,p_ult_nsu char(15),p_max_nsu char(15),
 p_response_hash char(64),p_documents jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare v_current public.fiscal_dfe_checkpoints%rowtype;v_doc jsonb;v_inserted integer:=0;
begin
 if p_status not in ('137','138','656') or p_ult_nsu !~ '^[0-9]{15}$' or p_max_nsu !~ '^[0-9]{15}$'
  or p_ult_nsu>p_max_nsu or p_response_hash !~ '^[A-Fa-f0-9]{64}$'
  or jsonb_typeof(p_documents)<>'array' or jsonb_array_length(p_documents)>50
  then raise exception 'invalid controlled DF-e response';end if;
 if p_status<>'138' and jsonb_array_length(p_documents)>0 then raise exception 'documents on non-document status';end if;
 insert into public.fiscal_dfe_checkpoints(company_id,branch_id,environment)
 values(p_company_id,p_branch_id,'synthetic') on conflict do nothing;
 select * into v_current from public.fiscal_dfe_checkpoints
 where company_id=p_company_id and branch_id=p_branch_id and environment='synthetic' for update;
 if p_ult_nsu<v_current.ult_nsu then raise exception 'DF-e checkpoint regression';end if;
 if v_current.next_poll_at>clock_timestamp() and v_current.last_response_hash<>p_response_hash
  then raise exception 'DF-e cooldown active';end if;
 for v_doc in select value from jsonb_array_elements(p_documents) loop
  if (v_doc->>'nsu') !~ '^[0-9]{15}$' or (v_doc->>'nsu')>p_ult_nsu
   or (v_doc->>'schema') !~ '^[A-Za-z0-9_.-]{1,100}$'
   or octet_length(v_doc->>'xml') not between 1 and 2097152
   or (v_doc->>'sha256') !~ '^[A-Fa-f0-9]{64}$'
   then raise exception 'invalid controlled DF-e document';end if;
  insert into public.fiscal_dfe_inbox(company_id,branch_id,environment,nsu,schema_name,xml_content,sha256)
  values(p_company_id,p_branch_id,'synthetic',v_doc->>'nsu',v_doc->>'schema',v_doc->>'xml',v_doc->>'sha256')
  on conflict(company_id,branch_id,environment,nsu) do nothing;
  if found then v_inserted:=v_inserted+1;end if;
 end loop;
 update public.fiscal_dfe_checkpoints set ult_nsu=p_ult_nsu,max_nsu=p_max_nsu,last_status=p_status,
  last_response_hash=p_response_hash,next_poll_at=case when p_status in ('137','656')
   then clock_timestamp()+interval '1 hour' else null end,updated_at=clock_timestamp()
 where company_id=p_company_id and branch_id=p_branch_id and environment='synthetic';
 return v_inserted;
end;$$;
revoke all on function public.record_controlled_dfe_response(uuid,uuid,text,char(15),char(15),char(64),jsonb) from public,authenticated;
