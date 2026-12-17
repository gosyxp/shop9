import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import sharp from 'sharp';
import crypto from 'node:crypto';

// Isolated PostgreSQL test double for Supabase's auth and storage schemas.
// It exercises the project migration and PostgreSQL RLS; it does not emulate Auth HTTP sessions.
const db = new PGlite({ extensions: { pgcrypto, pg_trgm, unaccent } });
let assertions = 0;
const verify = (actual, expected, label) => {
  assert.deepEqual(actual, expected, label);
  assertions++;
};
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const identity = async (userId, work) => {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
  try { return await work(); }
  finally { await db.exec('reset role'); }
};
const denied = async (work, label) => {
  let blocked = false;
  try { await work(); } catch { blocked = true; }
  verify(blocked, true, label);
};
const makeCpf = prefix => {
  const values = [...prefix].map(Number);
  for (let position = 9; position <= 10; position++) {
    const sum = values.reduce((total, digit, index) => total + digit * (position + 1 - index), 0);
    values.push(((sum * 10) % 11) % 10);
  }
  return values.join('');
};

try {
  await db.exec(`
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create schema storage;
    create table storage.buckets (
      id text primary key, name text not null, public boolean not null,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage, public to authenticated;
    grant execute on function auth.uid() to authenticated;
  `);
  const migrationDir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrationDir)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrationDir), 'utf8'));
    if (file === '202612100001_foundation.sql') await db.exec(`
      grant select, insert, update, delete on all tables in schema public to authenticated;
      grant usage, select on all sequences in schema public to authenticated;
      grant select, insert, update, delete on storage.objects to authenticated;
    `);
  }
  const rlsTables = Number((await one("select count(*)::int as total from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity")).total);
  const policyCount = Number((await one("select count(*)::int as total from pg_policies where schemaname in ('public','storage')")).total);
  const indexCount = Number((await one("select count(*)::int as total from pg_indexes where schemaname='public'")).total);
  verify(rlsTables >= 17, true, 'RLS habilitada nas tabelas públicas da fundação e expansão');
  verify(policyCount >= 20, true, 'políticas RLS presentes');

  const users = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',
  ];
  for (const id of users) await db.query('insert into auth.users(id) values ($1)', [id]);
  const createCompany = (user, name, taxId) => identity(user, async () => {
    const result = await one('select public.create_company_with_branch($1,$2,$3,$4,$5) as scope', [name, `${name} Ltda`, taxId, 'general', 'Matriz']);
    return result.scope;
  });
  const a = await createCompany(users[0], 'Empresa Alfa Fictícia', makeCpf('000000001'));
  const b = await createCompany(users[1], 'Empresa Beta Fictícia', makeCpf('000000002'));
  const branchA2 = await identity(users[0], async () => (await one('select public.create_branch_with_location($1,$2) as id', [a.company_id, 'Filial A2'])).id);
  const branchB2 = await identity(users[1], async () => (await one('select public.create_branch_with_location($1,$2) as id', [b.company_id, 'Filial B2'])).id);
  verify((await rows('select company_id,count(*)::int as total from public.branches group by company_id')).map(r => r.total).sort(), [2, 2], 'duas empresas com duas filiais');

  // Fixtures: A manager sees only A1; an A2 operator has read-only scope.
  await db.query("insert into public.company_memberships(company_id,user_id,role) values ($1,$2,'manager'),($1,$3,'operator')", [a.company_id, users[2], users[3]]);
  await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values ($1,$2,$3),($1,$4,$5)', [a.company_id, a.branch_id, users[2], branchA2, users[3]]);
  await db.query("insert into public.company_memberships(company_id,user_id,role) values ($1,$2,'viewer')", [b.company_id, users[4]]);
  await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values ($1,$2,$3)', [b.company_id, branchB2, users[4]]);
  await identity(users[0], async () => {
    await db.query('insert into public.products(company_id,branch_id,name,sku) values ($1,$2,$3,$4),($1,$5,$6,$7)', [a.company_id, a.branch_id, 'Produto A1', 'A1', branchA2, 'Produto A2', 'A2']);
    const account=(await one("select public.create_financial_account($1,$2,'Conta teste','bank') as id",[a.company_id,a.branch_id])).id;
    const entry=(await one("select public.create_financial_entry($1,$2,'income','Recebimento teste',12500,null,null,null,1,$3) as id",[a.company_id,a.branch_id,crypto.randomUUID()])).id;
    await db.query('select public.settle_financial_entry($1,$2,12500,0,0,$3)',[entry,account,crypto.randomUUID()]);
  });
  await identity(users[1], async () => {
    await db.query('insert into public.products(company_id,branch_id,name,sku) values ($1,$2,$3,$4),($1,$5,$6,$7)', [b.company_id, b.branch_id, 'Produto B1', 'B1', branchB2, 'Produto B2', 'B2']);
    const account=(await one("select public.create_financial_account($1,$2,'Conta teste','bank') as id",[b.company_id,b.branch_id])).id;
    const entry=(await one("select public.create_financial_entry($1,$2,'income','Recebimento teste B',9900,null,null,null,1,$3) as id",[b.company_id,b.branch_id,crypto.randomUUID()])).id;
    await db.query('select public.settle_financial_entry($1,$2,9900,0,0,$3)',[entry,account,crypto.randomUUID()]);
  });

  const photoProduct=(await one("select id from public.products where company_id=$1 and sku='A1'",[a.company_id])).id;
  const photoBytes=(await sharp({create:{width:40,height:40,channels:3,background:'#2563eb'}}).webp().toBuffer()).toString('base64');
  await identity(users[0],async()=>{
    await db.query('select public.save_product_photo($1,$2,$3,$4,$4)',[a.company_id,a.branch_id,photoProduct,photoBytes]);
    verify(Buffer.from((await one("select public.read_product_photo($1,$2,$3,'thumb') as photo",[a.company_id,a.branch_id,photoProduct])).photo,'base64').equals(Buffer.from(photoBytes,'base64')),true,'fotografia local legível pelo proprietário');
    verify((await rows('select product_id from public.product_photos')).length,1,'metadados da fotografia respeitam RLS');
    await denied(()=>db.query('select full_webp from public.product_photos'),'bytes privados não expostos por tabela');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query("select public.read_product_photo($1,$2,$3,'full')",[a.company_id,a.branch_id,photoProduct]),'foto de outra empresa bloqueada');
    verify((await rows('select product_id from public.product_photos')).length,0,'foto de outra empresa invisível');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.delete_product_photo($1,$2,$3)',[a.company_id,a.branch_id,photoProduct]),'operador sem permissão não remove foto');
  });
  await identity(users[0],async()=>{
    verify((await one('select public.delete_product_photo($1,$2,$3) as removed',[a.company_id,a.branch_id,photoProduct])).removed,true,'remoção autorizada da fotografia');
    verify((await one("select public.read_product_photo($1,$2,$3,'full') as photo",[a.company_id,a.branch_id,photoProduct])).photo,null,'fotografia removida não é servida');
  });

  await identity(users[0], async () => {
    verify((await rows('select id from public.companies')).length, 1, 'proprietário A não lê empresa B');
    verify((await rows('select id from public.branches')).length, 2, 'proprietário A lê suas filiais');
    verify((await rows('select id from public.products')).length, 2, 'proprietário A não lê produtos B');
    await denied(() => db.query('select public.create_branch_with_location($1,$2)', [b.company_id, 'Intrusa']), 'proprietário A não cria filial em B');
    await denied(() => db.query('insert into public.products(company_id,branch_id,name) values ($1,$2,$3)', [a.company_id, b.branch_id, 'Produto cruzado']), 'FK composta impede filial de outra empresa');
    verify((await rows('select id from public.financial_entries')).length, 1, 'financeiro B invisível para A');
    verify(Number((await one('select income_cents from public.financial_summary($1,$2)', [a.company_id, a.branch_id])).income_cents), 12500, 'resumo financeiro A1 correto');
    verify(Number((await one('select income_cents from public.financial_summary($1,$2)', [b.company_id, b.branch_id])).income_cents), 0, 'resumo financeiro B bloqueado para A');
    verify((await rows('select id from public.audit_events where company_id=$1', [b.company_id])).length, 0, 'auditoria B invisível para A');
    await denied(() => db.query("insert into public.company_memberships(company_id,user_id,role) values ($1,$2,'owner')", [b.company_id, users[0]]), 'inserção de papel em B bloqueada');
    await db.query("insert into storage.objects(bucket_id,name) values ('company-logos',$1)", [`${a.company_id}/logo.png`]);
    await denied(() => db.query("insert into storage.objects(bucket_id,name) values ('company-logos',$1)", [`${b.company_id}/logo.png`]), 'logo de B não pode ser enviado por A');
    verify((await one("select public.logo_company_id('------------------------------------') as id")).id,null,
      'prefixo de Storage malformado não dispara conversão UUID');
    await denied(() => db.query("insert into storage.objects(bucket_id,name) values ('company-logos',$1)",
      ['------------------------------------/logo.png']),'Storage rejeita prefixo malformado');
  });
  await identity(users[1], async () => {
    verify((await rows('select id from public.companies')).length, 1, 'proprietário B não lê empresa A');
    verify((await rows('select id from public.products')).length, 2, 'proprietário B não lê produtos A');
  });
  await identity(users[2], async () => {
    verify((await rows('select id from public.branches')).length, 1, 'gestor vê apenas filial A1');
    verify((await rows('select id from public.products')).length, 1, 'gestor vê apenas produto A1');
    await db.query('insert into public.products(company_id,branch_id,name) values ($1,$2,$3)', [a.company_id, a.branch_id, 'Produto autorizado']);
    await denied(() => db.query('insert into public.products(company_id,branch_id,name) values ($1,$2,$3)', [a.company_id, branchA2, 'Produto proibido']), 'gestor não escreve em A2');
    const escalation = await db.query("update public.company_memberships set role='owner' where company_id=$1 and user_id=$2 returning role", [a.company_id, users[2]]);
    verify(escalation.rows.length, 0, 'RLS bloqueia atualização de papel');
    verify((await one('select role from public.company_memberships where company_id=$1 and user_id=$2', [a.company_id, users[2]])).role, 'manager', 'papel permanece manager');
    await denied(() => db.query('select public.create_branch_with_location($1,$2)', [a.company_id, 'Não autorizada']), 'gestor não cria filial');
    verify((await rows('select id from public.audit_events')).length, 0, 'gestor não lê auditoria administrativa');
    await denied(() => db.query("insert into storage.objects(bucket_id,name) values ('company-logos',$1)", [`${a.company_id}/manager.png`]), 'gestor não envia logo sem permissão');
  });
  await identity(users[3], async () => {
    verify((await rows('select id from public.branches')).length, 1, 'operador vê apenas filial A2');
    verify((await rows('select id from public.products')).length, 1, 'operador vê apenas produto A2');
    await denied(() => db.query('insert into public.products(company_id,branch_id,name) values ($1,$2,$3)', [a.company_id, branchA2, 'Sem permissão']), 'operador não escreve produto');
    verify((await rows('select id from public.financial_entries')).length, 0, 'operador não lê financeiro');
    await denied(() => db.query("insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents) values ($1,$2,'income','Sem permissão',100)", [a.company_id, branchA2]), 'operador não lança financeiro');
  });
  await identity(users[4], async () => {
    verify((await rows('select id from public.companies')).length, 1, 'leitor B não vê empresa A');
    verify((await rows('select id from public.branches')).length, 1, 'leitor B vê apenas filial B2');
    verify((await rows('select id from public.products')).length, 1, 'leitor B vê apenas produto B2');
    await denied(() => db.query('insert into public.products(company_id,branch_id,name) values ($1,$2,$3)', [b.company_id, branchB2, 'Somente leitura']), 'leitor B não escreve');
  });
  verify((await one("select allowed_mime_types from storage.buckets where id='company-logos'")).allowed_mime_types.includes('image/svg+xml'), false, 'SVG não permitido para logos');
  verify((await rows('select id from public.audit_events')).length >= 8, true, 'auditoria registra alterações operacionais e administrativas');
  verify((await rows("select id from public.audit_events where entity='companies' and action='INSERT'")).length, 2, 'criação de empresas auditada');
  verify((await rows("select id from public.audit_events where entity='branches' and action='INSERT'")).length, 4, 'criação de filiais auditada');
  verify((await one("select new_data ? 'description' as contains_description from public.audit_events where entity='financial_entries' limit 1")).contains_description, false, 'descrição financeira omitida da auditoria');
  verify((await one("select confdeltype from pg_constraint where conname='audit_events_actor_id_fkey'")).confdeltype, 'n', 'exclusão de usuário anula referência no audit log');
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2", [a.company_id, users[2]]);
  await identity(users[2], async () => {
    verify((await rows('select id from public.branches')).length, 0, 'suspensão revoga acesso a filiais');
    verify((await rows('select id from public.products')).length, 0, 'suspensão revoga leitura de produtos');
  });
  await db.query('delete from public.branch_memberships where branch_id=$1 and user_id=$2', [branchA2, users[3]]);
  await identity(users[3], async () => {
    verify((await rows('select id from public.branches')).length, 0, 'remoção da filial revoga acesso do operador');
  });
  // Product, search and stock workflows added by phase 02-05.
  const locationA1 = (await one('select id from public.stock_locations where branch_id=$1', [a.branch_id])).id;
  const productA1 = await identity(users[0], async () => (await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,$4) as id',
    [a.company_id,a.branch_id,JSON.stringify({name:'Açúcar cristal',sku:'ACUCAR-1',barcode:'7891234567890',unit:'KG',sale_price_cents:550,acquisition_cost_cents:250}),10],
  )).id);
  const productA2 = await identity(users[0], async () => (await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,$4) as id',
    [a.company_id,branchA2,JSON.stringify({name:'Açúcar cristal',sku:'ACUCAR-1',unit:'KG',sale_price_cents:550}),0],
  )).id);
  await identity(users[0], async () => {
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),10,'abertura gera saldo');
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'opening',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,1,250,'Segunda abertura',null,crypto.randomUUID()]),'abertura duplicada bloqueada');
    verify(Number((await one('select known_value_cents from public.stock_dashboard($1,$2)',[a.company_id,a.branch_id])).known_value_cents),2500,'valorização de abertura');
    await db.query('update public.products set minimum_quantity=12,maximum_quantity=20,reorder_point=12 where id=$1',[productA1]);
    verify(Number((await one('select suggested_quantity from public.stock_replenishment($1,$2,$3) where product_id=$4',[a.company_id,a.branch_id,50,productA1])).suggested_quantity),10,'reposição completa saldo até máximo');
    await db.query('update public.products set maximum_quantity=null where id=$1',[productA1]);
    verify((await one('select suggested_quantity from public.stock_replenishment($1,$2,$3) where product_id=$4',[a.company_id,a.branch_id,50,productA1])).suggested_quantity,null,'sem máximo não inventa quantidade');
    await db.query('update public.products set minimum_quantity=10,maximum_quantity=10,reorder_point=12 where id=$1',[productA1]);
    verify((await rows('select product_id from public.stock_replenishment($1,$2,$3) where product_id=$4',[a.company_id,a.branch_id,50,productA1])).length,0,'produto no máximo não recebe sugestão');
    await db.query('update public.products set minimum_quantity=0,maximum_quantity=null,reorder_point=null where id=$1',[productA1]);
    verify((await rows('select id from public.search_products($1,$2,$3,$4,$5)',[a.company_id,a.branch_id,'acucar',30,0])).length,1,'busca sem acento');
    verify((await rows('select id from public.search_products($1,$2,$3,$4,$5)',[a.company_id,a.branch_id,'ACUCAR-1',30,0])).length,1,'busca por SKU');
    verify((await rows('select id from public.search_products($1,$2,$3,$4,$5)',[a.company_id,a.branch_id,'7891234567890',30,0])).length,1,'busca por código de barras');
    verify((await rows('select id from public.search_products($1,$2,$3,$4,$5)',[a.company_id,branchA2,'acucar',30,0])).some(row=>row.id===productA2),true,
      'busca encontra produto sem movimentação de estoque');
    verify((await rows('select quantity from public.stock_balances where product_id=$1',[productA2])).length,0,
      'produto sem movimentação depende de saldo zero na consulta');
    await denied(()=>db.query('select id from public.search_products($1,$2,$3,$4,$5)',[b.company_id,b.branch_id,'acucar',30,0]),'busca cruzada bloqueada');
    await denied(()=>db.query('update public.stock_balances set quantity=999 where product_id=$1',[productA1]),'saldo não aceita atualização direta');
    const movementId=(await one("select public.record_stock_movement($1,$2,$3,$4,'adjustment_out',$5,$6,$7,$8,$9) as id",[a.company_id,a.branch_id,locationA1,productA1,-3,null,'Ajuste de teste',null,crypto.randomUUID()])).id;
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),7,'saída subtrai saldo');
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'adjustment_out',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,-100,null,'Negativo',null,crypto.randomUUID()]),'saída não permite saldo negativo');
    await denied(()=>db.query('update public.stock_movements set quantity_delta=9 where id=$1',[movementId]),'livro de estoque imutável');
    await db.query("select public.record_stock_movement($1,$2,$3,$4,'reversal',$5,$6,$7,$8,$9,$10)",[a.company_id,a.branch_id,locationA1,productA1,3,null,'Estorno',null,crypto.randomUUID(),movementId]);
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),10,'estorno restaura saldo');
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'reversal',$5,$6,$7,$8,$9,$10)",[a.company_id,a.branch_id,locationA1,productA1,3,null,'Estorno duplicado',null,crypto.randomUUID(),movementId]),'estorno duplicado bloqueado');
    const countId=(await one('select public.open_inventory($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Contagem de teste',true])).id;
    const lineId=(await one('select id from public.inventory_count_lines where count_id=$1 and product_id=$2',[countId,productA1])).id;
    await db.query('select public.count_inventory_line($1,$2,$3,$4)',[countId,lineId,9,false]);
    await db.query('select public.count_inventory_line($1,$2,$3,$4)',[countId,lineId,9,true]);
    await db.query('select public.approve_inventory($1)',[countId]);
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),9,'inventário ajusta saldo');
    const transferId=(await one('select public.request_stock_transfer($1,$2,$3,$4,$5,$6) as id',[a.company_id,a.branch_id,branchA2,productA1,productA2,4])).id;
    for(const action of ['approve','pick','ship']) await db.query('select public.advance_stock_transfer($1,$2)',[transferId,action]);
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),5,'expedição reduz origem');
    verify((await rows('select product_id from public.stock_balances where product_id=$1',[productA2])).length,0,'em trânsito não duplica destino');
    for(const action of ['receive','complete']) await db.query('select public.advance_stock_transfer($1,$2)',[transferId,action]);
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA2])).quantity),4,'recebimento aumenta destino');
    verify((await one('select status from public.stock_transfers where id=$1',[transferId])).status,'completed','transferência conclui');
    verify(Number((await one('select known_value_cents from public.stock_dashboard($1,$2)',[a.company_id,branchA2])).known_value_cents),1000,'custo acompanha transferência');
    const newReceipt=crypto.randomUUID();
    await db.query("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,1,500,'Entrada para custo médio',null,newReceipt]);
    verify(Number((await one('select known_value_cents from public.stock_dashboard($1,$2)',[a.company_id,a.branch_id])).known_value_cents),1750,'custo médio ponderado após entrada');
    const exportRows=await rows('select * from public.stock_report_rows($1,$2,$3,$4)',[a.company_id,a.branch_id,500,0]);
    verify(exportRows.some(row=>row.product_name&&row.on_hand!==null),true,'relatório de estoque inclui saldo de produto');
    verify((await rows('select * from public.stock_report_rows($1,$2,$3,$4)',[a.company_id,a.branch_id,1,1])).length<=1,true,'relatório de estoque aceita paginação');
    await denied(()=>db.query('select * from public.stock_report_rows($1,$2,$3,$4)',[a.company_id,a.branch_id,501,0]),'relatório de estoque recusa página excessiva');
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,1,500,'Repetição da operação',null,newReceipt]),'correlação duplicada rejeitada');
    const staleCount=(await one('select public.open_inventory($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Contagem concorrente',true])).id;
    const staleLine=(await one('select id from public.inventory_count_lines where count_id=$1 and product_id=$2',[staleCount,productA1])).id;
    await db.query('select public.count_inventory_line($1,$2,$3,$4)',[staleCount,staleLine,5,false]);
    await db.query("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,1,null,'Movimento concorrente',null,crypto.randomUUID()]);
    await denied(()=>db.query('select public.approve_inventory($1)',[staleCount]),'inventário recusa saldo alterado durante contagem');
    await denied(()=>db.query('select public.advance_stock_transfer($1,$2)',[transferId,'ship']),'transferência não expede duas vezes');
    const imported=await rows('select * from public.import_products($1,$2,$3,$4::jsonb)',[a.company_id,a.branch_id,'test.csv',JSON.stringify([{name:'Sal refinado',sku:'SAL-1',unit:'UN',sale_price_cents:450}])]);
    verify(imported[0].imported,1,'importação registra produto');
    await denied(()=>db.query('select * from public.import_products($1,$2,$3,$4::jsonb)',[a.company_id,a.branch_id,'duplicate.csv',JSON.stringify([{name:'Sal refinado',sku:'SAL-1',unit:'UN',sale_price_cents:450}])]),'importação duplicada rejeitada');
  });
  await identity(users[4], async () => {
    await denied(()=>db.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[a.company_id,a.branch_id,JSON.stringify({name:'Invasor'}),0]),'tenant B não cria produto em A');
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',$5,$6,$7,$8,$9)",[a.company_id,a.branch_id,locationA1,productA1,1,null,'Invasor',null,crypto.randomUUID()]),'tenant B não movimenta A');
    await denied(()=>db.query('select * from public.stock_replenishment($1,$2,$3)',[a.company_id,a.branch_id,50]),'tenant B não vê reposição de A');
    await denied(()=>db.query('select * from public.stock_report_rows($1,$2,$3,$4)',[a.company_id,a.branch_id,500,0]),'tenant B não exporta estoque de A');
  });
  await identity(users[4], async () => {
    await denied(()=>db.query('select public.product_cost($1,$2,$3)',[b.company_id,branchB2,productA2]),'leitor não consulta custo');
    await denied(()=>db.query('select average_cost_cents from public.stock_balances where product_id=$1',[productA2]),'coluna de custo protegida');
    await denied(()=>db.query('select unit_cost_cents from public.stock_movements where product_id=$1',[productA2]),'custo do movimento protegido');
    await denied(()=>db.query('select unit_cost_cents from public.stock_transfers where to_product_id=$1',[productA2]),'custo de transferência protegido');
    verify((await one('select known_value_cents from public.stock_dashboard($1,$2)',[b.company_id,branchB2])).known_value_cents,null,'resumo oculta valorização do leitor');
  });
  // PDV: atomic stock, split cash payments, idempotency and cash close.
  const sessionId=await identity(users[0],async()=>(await one(
    'select public.open_cash_session($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Caixa principal',1000])).id);
  await identity(users[0],async()=>{
    const before=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    const items=JSON.stringify([{product_id:productA1,quantity:2,discount_cents:0}]);
    const payments=JSON.stringify([{method:'cash',amount_cents:600},{method:'cash',amount_cents:500}]);
    const key=crypto.randomUUID();
    const saleSql='select public.save_sale($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id';
    const args=[a.company_id,a.branch_id,sessionId,'complete',items,payments,null,0,0,null,key,null];
    const saleId=(await one(saleSql,args)).id;
    verify((await one('select status from public.sales where id=$1',[saleId])).status,'completed','venda concluída');
    verify(Number((await one('select total_cents from public.sales where id=$1',[saleId])).total_cents),1100,'total calculado pelo banco');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),before-2,'venda baixa estoque');
    verify((await rows('select id from public.sale_payments where sale_id=$1',[saleId])).length,2,'pagamento dividido registrado');
    verify((await rows("select id from public.financial_entries where source_kind='sale_payment' and sale_payment_id in (select id from public.sale_payments where sale_id=$1)",[saleId])).length,2,'pagamentos integram financeiro');
    verify((await one(saleSql,args)).id,saleId,'reenvio idempotente');
    verify((await rows('select id from public.stock_movements where source_document=$1',['sale:'+saleId])).length,1,'reenvio não duplica baixa');
    await denied(()=>db.query(saleSql,[...args.slice(0,5),JSON.stringify([{method:'cash',amount_cents:1100}]),...args.slice(6)]),'chave idempotente não aceita outro pagamento');
    await denied(()=>db.query(saleSql,[a.company_id,a.branch_id,sessionId,'complete',
      JSON.stringify([{product_id:productA1,quantity:999}]),JSON.stringify([{method:'cash',amount_cents:549450}]),
      null,0,0,null,crypto.randomUUID(),null]),'estoque insuficiente impede venda');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),before-2,'falha preserva saldo');
    const suspended=(await one(saleSql,[a.company_id,a.branch_id,sessionId,'suspend',
      JSON.stringify([{product_id:productA1,quantity:1}]),'[]',null,0,0,null,crypto.randomUUID(),null])).id;
    verify((await one('select status from public.sales where id=$1',[suspended])).status,'suspended','venda suspensa');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),before-2,'suspensão não baixa estoque');
    verify((await one(saleSql,[a.company_id,a.branch_id,sessionId,'complete',
      JSON.stringify([{product_id:productA1,quantity:1}]),JSON.stringify([{method:'cash',amount_cents:550}]),
      null,0,0,null,crypto.randomUUID(),suspended])).id,suspended,'retomada conclui mesma venda');
    const customerId=(await one('select public.create_customer($1,$2,$3,$4,$5) as id',
      [a.company_id,a.branch_id,'Cliente de teste',5000,crypto.randomUUID()])).id;
    await denied(()=>db.query(saleSql,[a.company_id,a.branch_id,sessionId,'complete',
      JSON.stringify([{product_id:productA1,quantity:1}]),JSON.stringify([{method:'on_account',amount_cents:550}]),
      'Nome livre',0,0,'2026-12-20',crypto.randomUUID(),null]),'crédito sem cadastro não contorna limite');
    const receivable=(await one('select public.save_sale_with_customer($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id',[a.company_id,a.branch_id,sessionId,'complete',
      JSON.stringify([{product_id:productA1,quantity:1}]),JSON.stringify([{method:'on_account',amount_cents:550}]),
      customerId,0,0,'2026-12-20',crypto.randomUUID(),null])).id;
    verify((await one('select status from public.financial_entries where sale_payment_id in (select id from public.sale_payments where sale_id=$1)',[receivable])).status,'open','venda a prazo cria recebível');
    await denied(()=>db.query('update public.cash_movements set delta_cents=999 where session_id=$1',[sessionId]),'livro de caixa imutável');
    const supplyKey=crypto.randomUUID();
    const supply=(await one('select public.record_cash_operation($1,$2,$3,$4,$5) as id',[sessionId,'supply',500,'Troco adicional',supplyKey])).id;
    verify((await one('select public.record_cash_operation($1,$2,$3,$4,$5) as id',[sessionId,'supply',500,'Troco adicional',supplyKey])).id,supply,'suprimento idempotente');
    await db.query('select public.record_cash_operation($1,$2,$3,$4,$5)',[sessionId,'withdrawal',200,'Sangria gerencial',crypto.randomUUID()]);
    await denied(()=>db.query('select public.record_cash_operation($1,$2,$3,$4,$5)',[sessionId,'withdrawal',99999,'Sangria excessiva',crypto.randomUUID()]),'sangria limitada ao saldo');
    const saleLine=(await one('select id from public.sale_lines where sale_id=$1',[saleId])).id;
    const returnSql='select public.return_sale($1,$2::jsonb,$3,$4,$5,$6,$7) as id';
    const firstReturn=[saleId,JSON.stringify([{sale_line_id:saleLine,quantity:1}]),'cash',550,sessionId,'Devolução parcial',crypto.randomUUID()];
    const returnId=(await one(returnSql,firstReturn)).id;
    verify((await one(returnSql,firstReturn)).id,returnId,'devolução idempotente');
    verify((await one('select status from public.sales where id=$1',[saleId])).status,'completed','devolução parcial mantém venda concluída');
    await denied(()=>db.query(returnSql,[saleId,JSON.stringify([{sale_line_id:saleLine,quantity:2}]),'cash',1100,sessionId,'Excesso de itens',crypto.randomUUID()]),'devolução não excede quantidade');
    await db.query(returnSql,[saleId,JSON.stringify([{sale_line_id:saleLine,quantity:1}]),'cash',550,sessionId,'Devolução final',crypto.randomUUID()]);
    verify((await one('select status from public.sales where id=$1',[saleId])).status,'cancelled','devolução total cancela venda');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),before-2,'devolução recompõe estoque da venda');
    verify((await rows("select id from public.financial_entries where source_kind='sale_refund'")).length,2,'devoluções integram financeiro');
    const close=(await one('select public.close_cash_session($1,$2) as result',[sessionId,1850])).result;
    verify(Number(close.expected_cents),1850,'fechamento calcula dinheiro esperado');
    verify(Number(close.variance_cents),0,'fechamento registra divergência');
    await denied(()=>db.query('select public.close_cash_session($1,$2)',[sessionId,1900]),'caixa não fecha duas vezes');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query('select public.open_cash_session($1,$2,$3,$4)',[a.company_id,a.branch_id,'Caixa intruso',0]),'outra empresa não abre caixa');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.open_cash_session($1,$2,$3,$4)',[a.company_id,branchA2,'Caixa sem filial',0]),'operador sem associação não abre caixa');
  });
  const businessDate=(await one('select (now() at time zone timezone)::date::text as business_date from public.company_settings where company_id=$1',[a.company_id])).business_date;
  await identity(users[0],async()=>{
    const account=(await one("select id from public.financial_accounts where company_id=$1 and branch_id=$2 and name='Conta teste'",[a.company_id,a.branch_id])).id;
    const key=crypto.randomUUID();
    const create='select public.create_financial_entry($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id';
    const args=[a.company_id,a.branch_id,'income','Serviço parcelado',10001,'2026-12-20','Cliente teste','Serviços',3,key];
    const entry=(await one(create,args)).id;
    verify((await one(create,args)).id,entry,'lançamento parcelado idempotente');
    verify((await rows('select amount_cents from public.financial_entries where request_key=$1 order by installment_number',[key])).map(r=>Number(r.amount_cents)),[3334,3334,3333],'parcelas fecham total em centavos');
    const responsibleKey=crypto.randomUUID();
    const responsibleArgs=[a.company_id,a.branch_id,'expense','Combustível de teste',20500,'2026-12-20','Posto de teste','COMBUSTÍVEL',2,responsibleKey,'Operador de teste'];
    const withResponsible='select public.create_financial_entry_with_responsible($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as id';
    const responsibleEntry=(await one(withResponsible,responsibleArgs)).id;
    verify((await one(withResponsible,responsibleArgs)).id,responsibleEntry,'despesa com responsável é idempotente');
    verify((await rows('select responsible_name from public.financial_entries where request_key=$1',[responsibleKey])).map(r=>r.responsible_name),['Operador de teste','Operador de teste'],'responsável acompanha todas as parcelas');
    await denied(()=>db.query(withResponsible,[...responsibleArgs.slice(0,-1),'Outra pessoa']),'mesma chave não altera responsável financeiro');
    const paymentKey=crypto.randomUUID();
    const settlement=(await one('select public.settle_financial_entry($1,$2,$3,$4,$5,$6) as id',[entry,account,1000,50,20,paymentKey])).id;
    verify((await one('select public.settle_financial_entry($1,$2,$3,$4,$5,$6) as id',[entry,account,1000,50,20,paymentKey])).id,settlement,'liquidação parcial idempotente');
    verify(Number((await one('select paid_cents from public.financial_entries where id=$1',[entry])).paid_cents),1000,'liquidação parcial mantém saldo');
    await denied(()=>db.query('select public.settle_financial_entry($1,$2,$3,$4,$5,$6)',[entry,account,5000,0,0,crypto.randomUUID()]),'liquidação não excede título');
    await db.query('select public.settle_financial_entry($1,$2,$3,$4,$5,$6)',[entry,account,2334,0,0,crypto.randomUUID()]);
    verify((await one('select status from public.financial_entries where id=$1',[entry])).status,'settled','título liquidado integralmente');
    const before=Number((await one('select coalesce(sum(delta_cents),0) as total from public.financial_transactions where entry_id=$1',[entry])).total);
    verify(before,3304,'desconto e juros alteram caixa, não principal');
    await db.query('select public.reverse_financial_entry($1,$2)',[entry,'Lançamento duplicado']);
    verify(Number((await one('select coalesce(sum(delta_cents),0) as total from public.financial_transactions where entry_id=$1',[entry])).total),0,'estorno compensa livro financeiro');
    const target=(await one("select public.create_financial_account($1,$2,'Conta destino','bank') as id",[a.company_id,a.branch_id])).id;
    const transfer=crypto.randomUUID();
    await db.query('select public.transfer_financial_account($1,$2,$3,$4,$5)',[account,target,1000,'Transferência teste',transfer]);
    verify((await rows("select id from public.financial_transactions where kind='transfer' and correlation_id=$1",[transfer])).length,2,'transferência tem duas pernas');
    verify((await one('select public.sales_scope_summary($1,$2,$3::date,$3::date) as data',[a.company_id,a.branch_id,businessDate])).data.sale_count,2,'painel comercial exclui venda devolvida');
    verify((await one('select public.finance_scope_summary($1,$2,$3::date,$3::date) as data',[a.company_id,a.branch_id,businessDate])).data.balance_cents!==undefined,true,'painel financeiro usa livro integral');
    verify((await one('select public.sales_company_summary($1,$2::date,$2::date) as data',[a.company_id,businessDate])).data.length,2,'vendas por filial usam filiais autorizadas');
    verify((await one('select public.operational_alerts($1,$2) as data',[a.company_id,a.branch_id])).data.pending_inventories!==undefined,true,'alertas operacionais consultam dados reais');
    const dormant=(await one("insert into public.products(company_id,branch_id,name,sku,created_at) values($1,$2,'Produto parado R24','PARADO-R24',now()-interval '91 days') returning id",
      [a.company_id,a.branch_id])).id;
    verify(Number((await one('select public.operational_alerts($1,$2) as data',[a.company_id,a.branch_id])).data.stagnant_products),1,
      'alerta conta somente produto antigo sem movimentação recente');
    verify((await rows('select product_id from public.stock_stagnant_products($1,$2,50)',[a.company_id,a.branch_id])).map(row=>row.product_id),[dormant],
      'alerta abre o produto correspondente');
    await denied(()=>db.query('select * from public.stock_stagnant_products($1,$2,0)',[a.company_id,a.branch_id]),
      'lista de baixa movimentação recusa limite inválido');
    await db.query('update public.products set active=false where id=$1',[dormant]);
  });
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[a.company_id,users[2]]);
  await identity(users[2],async()=>{
    verify((await one('select public.sales_company_summary($1,$2::date,$2::date) as data',[a.company_id,businessDate])).data.length,1,'gestor vê somente filial vinculada no consolidado');
  });
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[a.company_id,users[2]]);
  await identity(users[1],async()=>{
    await denied(()=>db.query('select public.sales_scope_summary($1,$2,$3::date,$3::date)',[a.company_id,a.branch_id,businessDate]),'painel comercial isolado por empresa');
    await denied(()=>db.query('select * from public.stock_stagnant_products($1,$2,50)',[a.company_id,a.branch_id]),
      'alerta de baixa movimentação isolado por empresa');
  });
  // Purchases: a suggestion requires a manual request, approval, order and receipt.
  await identity(users[0],async()=>{
    await db.query('update public.products set minimum_quantity=9,maximum_quantity=20,reorder_point=9 where id=$1',[productA1]);
    const advice=await one('select suggested_quantity from public.stock_replenishment($1,$2,50) where product_id=$3',[a.company_id,a.branch_id,productA1]);
    verify(Number(advice.suggested_quantity)>0,true,'reposição sugere quantidade antes da solicitação');
    const starting=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    const key=crypto.randomUUID();
    const requestSql='select public.create_purchase_request($1,$2,$3,$4,$5,$6) as id';
    const args=[a.company_id,a.branch_id,productA1,8,'replenishment',key];
    const request=(await one(requestSql,args)).id;
    verify((await one(requestSql,args)).id,request,'solicitação de reposição idempotente');
    verify((await one('select status from public.purchase_requests where id=$1',[request])).status,'requested','sugestão não aprova compra automaticamente');
    await denied(()=>db.query(requestSql,[...args.slice(0,3),9,'replenishment',key]),'chave de solicitação não aceita outros dados');
    const supplier=(await one('select public.create_supplier($1,$2,$3) as id',[a.company_id,a.branch_id,'Fornecedor Alfa'])).id;
    const quote=(await one('select public.quote_purchase($1,$2,$3) as id',[request,supplier,320])).id;
    verify((await one('select count(*)::int as total from public.purchase_quotes where request_id=$1',[request])).total,1,'cotação vinculada ao pedido');
    await denied(()=>db.query('select public.advance_purchase($1,$2,$3)',[request,'approve',crypto.randomUUID()]),'cotação de fora não aprova');
    await db.query('select public.advance_purchase($1,$2,$3)',[request,'approve',quote]);
    verify((await one('select status from public.purchase_requests where id=$1',[request])).status,'approved','aprovação explícita');
    await denied(()=>db.query('select public.receive_purchase($1,$2,$3)',[request,2,crypto.randomUUID()]),'não recebe antes de emitir pedido');
    await db.query('select public.advance_purchase($1,$2)',[request,'order']);
    const receiptKey=crypto.randomUUID();
    const receipt=(await one('select public.receive_purchase($1,$2,$3) as id',[request,3,receiptKey])).id;
    verify((await one('select public.receive_purchase($1,$2,$3) as id',[request,3,receiptKey])).id,receipt,'recebimento idempotente');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),starting+3,'recebimento parcial soma estoque uma vez');
    verify((await one('select status from public.purchase_requests where id=$1',[request])).status,'partial','pedido permanece parcial');
    verify(Number((await one('select amount_cents from public.purchase_receipts where id=$1',[receipt])).amount_cents),960,'custo do recebimento em centavos');
    verify((await one("select status from public.financial_entries where id=(select financial_entry_id from public.purchase_receipts where id=$1)",[receipt])).status,'open','recebimento cria conta a pagar');
    await denied(()=>db.query('select public.receive_purchase($1,$2,$3)',[request,6,crypto.randomUUID()]),'recebimento excessivo bloqueado');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),starting+3,'falha de recebimento preserva saldo');
    await db.query('select public.receive_purchase($1,$2,$3)',[request,5,crypto.randomUUID()]);
    verify((await one('select status from public.purchase_requests where id=$1',[request])).status,'received','pedido concluído após recebimento integral');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),starting+8,'recebimento integral soma apenas quantidade autorizada');
    verify((await rows('select id from public.purchase_receipts where request_id=$1',[request])).length,2,'histórico de custos preserva dois recebimentos');
    await denied(()=>db.query('select public.receive_purchase($1,$2,$3)',[request,1,crypto.randomUUID()]),'pedido recebido não recebe novamente');
    await denied(()=>db.query('update public.stock_movements set quantity_delta=99 where id=(select movement_id from public.purchase_receipts where id=$1)',[receipt]),'livro da compra permanece imutável');
    const purchaseMovement=(await one('select movement_id from public.purchase_receipts where id=$1',[receipt])).movement_id;
    await denied(()=>db.query("select public.record_stock_movement($1,$2,$3,$4,'reversal',$5,$6,$7,$8,$9,$10)",
      [a.company_id,a.branch_id,locationA1,productA1,-3,null,'Estorno comercial indevido',null,crypto.randomUUID(),purchaseMovement]),
      'estorno genérico não desliga compra do financeiro');
    await denied(()=>db.query('select public.create_purchase_request($1,$2,$3,$4,$5,$6)',[a.company_id,branchA2,productA1,1,'manual',crypto.randomUUID()]),'produto de outra filial não entra na solicitação');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.purchase_requests')).length,0,'empresa B não lê compras A');
    verify((await rows('select id from public.suppliers')).length,0,'empresa B não lê fornecedores A');
    await denied(()=>db.query('select public.create_purchase_request($1,$2,$3,$4,$5,$6)',[a.company_id,a.branch_id,productA1,1,'manual',crypto.randomUUID()]),'empresa B não solicita compra em A');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.create_supplier($1,$2,$3)',[a.company_id,branchA2,'Fornecedor intruso']),'operador sem filial não cadastra fornecedor');
  });
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[a.company_id,users[3]]);
  await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values($1,$2,$3)',[a.company_id,a.branch_id,users[3]]);
  const operatorSession=await identity(users[3],async()=>
    (await one('select public.open_cash_session($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Caixa operador',0])).id);
  const specialItems=JSON.stringify([{product_id:productA1,quantity:1,discount_cents:100}]);
  const specialSale='select public.save_sale($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id';
  let suspendedDiscount;
  await identity(users[3],async()=>{
    await denied(()=>db.query(specialSale,[a.company_id,a.branch_id,operatorSession,'complete',specialItems,
      JSON.stringify([{method:'cash',amount_cents:450}]),null,0,0,null,crypto.randomUUID(),null]),
      'operador não conclui desconto especial sem aprovação');
    suspendedDiscount=(await one(specialSale,[a.company_id,a.branch_id,operatorSession,'suspend',specialItems,
      '[]',null,0,0,null,crypto.randomUUID(),null])).id;
    verify((await one('select status from public.sales where id=$1',[suspendedDiscount])).status,'suspended','desconto especial pode aguardar aprovação');
    await denied(()=>db.query(specialSale,[a.company_id,a.branch_id,operatorSession,'complete',specialItems,
      JSON.stringify([{method:'cash',amount_cents:450}]),null,0,0,null,crypto.randomUUID(),suspendedDiscount]),
      'retomada sem aprovação continua bloqueada');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query('select public.approve_sale_discount($1)',[suspendedDiscount]),'outra empresa não aprova desconto');
  });
  await identity(users[0],async()=>{
    const approval=(await one('select public.approve_sale_discount($1) as id',[suspendedDiscount])).id;
    verify((await one('select public.approve_sale_discount($1) as id',[suspendedDiscount])).id,approval,'aprovação gerencial idempotente');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query(specialSale,[a.company_id,a.branch_id,operatorSession,'complete',
      JSON.stringify([{product_id:productA1,quantity:2,discount_cents:200}]),
      JSON.stringify([{method:'cash',amount_cents:900}]),null,0,0,null,crypto.randomUUID(),suspendedDiscount]),
      'aprovação não libera carrinho alterado');
    const completed=(await one(specialSale,[a.company_id,a.branch_id,operatorSession,'complete',specialItems,
      JSON.stringify([{method:'cash',amount_cents:450}]),null,0,0,null,crypto.randomUUID(),suspendedDiscount])).id;
    verify(completed,suspendedDiscount,'venda aprovada conclui a mesma suspensão');
    verify((await one('select status from public.sales where id=$1',[suspendedDiscount])).status,'completed','desconto aprovado fica auditável');
  });
  const creditCustomer=await identity(users[0],async()=>
    (await one('select public.create_customer($1,$2,$3,$4,$5) as id',
      [a.company_id,a.branch_id,'Cliente Caderneta',500,crypto.randomUUID()])).id);
  const creditSaleSql='select public.save_sale_with_customer($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id';
  const creditItems=JSON.stringify([{product_id:productA1,quantity:1}]);
  const creditPayments=JSON.stringify([{method:'on_account',amount_cents:550}]);
  const creditArgs=()=>[a.company_id,a.branch_id,operatorSession,'complete',creditItems,creditPayments,
    creditCustomer,0,0,'2026-12-20',crypto.randomUUID(),null];
  await identity(users[3],async()=>{
    await denied(()=>db.query(creditSaleSql,creditArgs()),'limite de crédito insuficiente bloqueia venda');
    verify((await rows('select id,name from public.search_customers($1,$2,$3,$4)',
      [a.company_id,a.branch_id,'Caderneta',50])).some(row=>row.id===creditCustomer),true,
      'operador encontra cliente sem consultar limite financeiro');
    await denied(()=>db.query('select public.create_customer($1,$2,$3,$4,$5)',
      [a.company_id,a.branch_id,'Cadastro indevido',0,crypto.randomUUID()]),'operador não altera cadastro de cliente');
  });
  await identity(users[0],async()=>{
    await db.query('select public.update_customer($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)',
      [a.company_id,a.branch_id,creditCustomer,'Cliente Caderneta','','','regular','{}',1000,true]);
  });
  const firstCredit=await identity(users[3],async()=>
    (await one(creditSaleSql,creditArgs())).id);
  await identity(users[3],async()=>{
    await denied(()=>db.query(creditSaleSql,creditArgs()),'dívida em aberto consome limite de crédito');
  });
  await identity(users[0],async()=>{
    const entry=(await one('select id,customer_id from public.financial_entries where sale_payment_id in (select id from public.sale_payments where sale_id=$1)',[firstCredit]));
    verify(entry.customer_id,creditCustomer,'recebível vinculado ao cadastro');
    const account=(await one("select id from public.financial_accounts where company_id=$1 and branch_id=$2 and name='Conta teste'",[a.company_id,a.branch_id])).id;
    await db.query('select public.settle_financial_entry($1,$2,$3,$4,$5,$6)',[entry.id,account,100,0,0,crypto.randomUUID()]);
  });
  await identity(users[3],async()=>{
    await db.query(creditSaleSql,creditArgs());
  });
  await identity(users[0],async()=>{
    const metrics=(await one('select public.customer_metrics($1,$2,$3) as data',[a.company_id,a.branch_id,creditCustomer])).data;
    verify(Number(metrics.sales),2,'caderneta conta vendas concluídas');
    verify(Number(metrics.average_ticket_cents),550,'ticket médio do cliente calculado');
    verify(Number(metrics.debt_cents),1000,'dívida considera recebimento parcial');
    const snapshot=(await one('select public.pos_customer_snapshot($1,$2,$3) as data',
      [a.company_id,a.branch_id,creditCustomer])).data;
    verify(Number(snapshot.debt_cents),1000,'PDV mostra dívida de toda a empresa');
    verify(Number(snapshot.credit_available_cents),0,'PDV não apresenta crédito fictício disponível');
    verify(Number(snapshot.sales_in_branch),2,'histórico do PDV usa a filial');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.pos_customer_snapshot($1,$2,$3)',
      [a.company_id,a.branch_id,creditCustomer]),'operador não consulta finanças do cliente no PDV');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.customers where id=$1',[creditCustomer])).length,0,'cliente de A invisível para B');
    await denied(()=>db.query('select public.customer_metrics($1,$2,$3)',
      [a.company_id,a.branch_id,creditCustomer]),'métrica de cliente isolada por empresa');
    await denied(()=>db.query('select public.pos_customer_snapshot($1,$2,$3)',
      [a.company_id,a.branch_id,creditCustomer]),'resumo do PDV isolado por empresa');
  });
  const executiveSql='select public.executive_scope_summary($1,$2,$3,$4) as data';
  await identity(users[0],async()=>{
    const data=(await one(executiveSql,[a.company_id,a.branch_id,'2026-01-01','2026-12-31'])).data;
    verify(Number(data.pending_purchases),0,'dashboard conta pedidos ainda pendentes');
    verify(data.top_customers.some(customer=>customer.customer_id===creditCustomer),true,
      'ranking de clientes deriva das vendas vinculadas');
    verify(data.top_suppliers.some(supplier=>supplier.name==='Fornecedor Alfa' && Number(supplier.amount_cents)===2560),true,
      'ranking de fornecedores deriva dos recebimentos de compra');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query(executiveSql,[a.company_id,a.branch_id,'2026-01-01','2026-12-31']),
      'dashboard executivo não expõe dados de outra empresa');
  });
  const bankTransaction=(await one('select id from public.financial_transactions where company_id=$1 and branch_id=$2 and delta_cents=12500',
    [a.company_id,a.branch_id])).id;
  await identity(users[0],async()=>{
    verify((await rows('select id from public.unreconciled_bank_transactions($1,$2,$3)',
      [a.company_id,a.branch_id,100])).some(item=>item.id===bankTransaction),true,
    'transação bancária aparece para conciliação');
    const key=crypto.randomUUID();
    const sql='select public.reconcile_bank_transaction($1,$2,$3,$4,$5) as id';
    await denied(()=>db.query(sql,[bankTransaction,'EXTRATO-001','2026-12-10',12400,crypto.randomUUID()]),
      'conciliação rejeita valor diferente do livro');
    const reconciliation=(await one(sql,[bankTransaction,'EXTRATO-001','2026-12-10',12500,key])).id;
    verify((await one(sql,[bankTransaction,'EXTRATO-001','2026-12-10',12500,key])).id,reconciliation,
      'conciliação bancária idempotente');
    await denied(()=>db.query(sql,[bankTransaction,'EXTRATO-002','2026-12-10',12500,crypto.randomUUID()]),
      'mesma transação não concilia duas vezes');
    verify((await rows('select id from public.unreconciled_bank_transactions($1,$2,$3)',
      [a.company_id,a.branch_id,100])).some(item=>item.id===bankTransaction),false,
    'transação conciliada sai da fila');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.financial_reconciliations')).length,0,
      'outra empresa não lê conciliação');
    await denied(()=>db.query('select public.reconcile_bank_transaction($1,$2,$3,$4,$5)',
      [bankTransaction,'EXTRATO-BETA','2026-12-10',12500,crypto.randomUUID()]),
      'outra empresa não concilia transação de A');
  });
  const recurrenceDates=await one("select current_date::text as starts_on,(current_date+interval '2 months')::date::text as through_on");
  const recurrenceSql='select public.create_recurring_expense($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id';
  const recurrenceArgs=[a.company_id,a.branch_id,'Aluguel mensal',120000,15,
    recurrenceDates.starts_on,null,'Aluguel','Locador teste',crypto.randomUUID()];
  await identity(users[0],async()=>{
    const rule=(await one(recurrenceSql,recurrenceArgs)).id;
    verify((await one(recurrenceSql,recurrenceArgs)).id,rule,'regra mensal idempotente');
    const created=(await one('select public.generate_recurring_expenses($1,$2,$3) as total',
      [a.company_id,a.branch_id,recurrenceDates.through_on])).total;
    verify(created>0,true,'geração cria contas a pagar mensais');
    verify((await one('select public.generate_recurring_expenses($1,$2,$3) as total',
      [a.company_id,a.branch_id,recurrenceDates.through_on])).total,0,
      'nova execução não duplica vencimentos');
    verify((await rows("select id from public.financial_entries where recurring_rule_id=$1 and source_kind='recurring' and amount_cents=120000",
      [rule])).length,created,'cada vencimento tem origem e valor rastreáveis');
    await db.query('select public.set_recurring_expense_active($1,$2)',[rule,false]);
    verify((await one('select active from public.financial_recurring_rules where id=$1',[rule])).active,false,
      'regra mensal pode ser pausada');
    verify((await one('select public.generate_recurring_expenses($1,$2,$3) as total',
      [a.company_id,a.branch_id,recurrenceDates.through_on])).total,0,
      'regra pausada não gera títulos');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.financial_recurring_rules')).length,0,
      'outra empresa não lê recorrências');
    await denied(()=>db.query('select public.generate_recurring_expenses($1,$2,$3)',
      [a.company_id,a.branch_id,recurrenceDates.through_on]),'outra empresa não gera despesas de A');
  });
  await identity(users[0],async()=>{
    for(const name of ['DEMO Aparador para sala','DEMO Caixa sanitária','DEMO Sabão em pó','DEMO Sabonete','DEMO Sal refinado','DEMO Sardinha']){
      await db.query('insert into public.products(company_id,branch_id,name) values($1,$2,$3)',[a.company_id,a.branch_id,name]);
    }
    const names=(await rows("select name from public.search_products($1,$2,'SA',10,0)",[a.company_id,a.branch_id])).map(row=>row.name);
    verify(['DEMO Sabão em pó','DEMO Sabonete','DEMO Sal refinado','DEMO Sardinha'].every(name=>names.includes(name)),true,'SA apresenta os quatro produtos pedidos entre os dez primeiros');
    verify(names.indexOf('DEMO Sardinha')<names.indexOf('DEMO Aparador para sala'),true,'prefixo vem antes de menção tardia no nome');
  });
  // R19: two independent cash sessions, two different operators and intentional variance.
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[a.company_id,users[2]]);
  const parallelA=await identity(users[0],async()=>(await one('select public.open_cash_session($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Caixa R19 A',1000])).id);
  const parallelB=await identity(users[2],async()=>(await one('select public.open_cash_session($1,$2,$3,$4) as id',[a.company_id,a.branch_id,'Caixa R19 B',2000])).id);
  const parallelSale=async(user,session)=>identity(user,async()=>{
    const id=(await one('select public.save_sale($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id',[
      a.company_id,a.branch_id,session,'complete',JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),
      JSON.stringify([{method:'cash',amount_cents:550}]),null,0,0,null,crypto.randomUUID(),null])).id;
    return id;
  });
  const saleA=await parallelSale(users[0],parallelA);
  const saleB=await parallelSale(users[2],parallelB);
  verify((await one('select cash_session_id from public.sales where id=$1',[saleA])).cash_session_id,parallelA,'venda A vinculada ao caixa A');
  verify((await one('select cash_session_id from public.sales where id=$1',[saleB])).cash_session_id,parallelB,'venda B vinculada ao caixa B');
  await identity(users[2],async()=>{
    await db.query('select public.record_cash_operation($1,$2,$3,$4,$5)',[parallelB,'supply',300,'Troco caixa B',crypto.randomUUID()]);
    await db.query('select public.record_cash_operation($1,$2,$3,$4,$5)',[parallelB,'withdrawal',150,'Sangria caixa B',crypto.randomUUID()]);
  });
  await identity(users[0],async()=>{
    const summaryA=(await one('select public.cash_session_breakdown($1) as value',[parallelA])).value;
    const summaryB=(await one('select public.cash_session_breakdown($1) as value',[parallelB])).value;
    verify(Number(summaryA.expected_cents),1550,'caixa A não inclui venda de B');
    verify(Number(summaryB.expected_cents),2700,'caixa B contém abertura, venda, suprimento e sangria próprios');
    verify(Number(summaryB.sale_cash_cents),550,'venda em dinheiro B isolada');
    verify(Number(summaryB.supply_cents),300,'suprimento B isolado');
    verify(Number(summaryB.withdrawal_cents),150,'sangria B isolada');
    verify(Number((await one('select public.close_cash_session($1,$2) as value',[parallelA,1550])).value.variance_cents),0,'caixa A fecha sem diferença');
  });
  await identity(users[2],async()=>{
    verify(Number((await one('select public.close_cash_session($1,$2) as value',[parallelB,2710])).value.variance_cents),10,'caixa B preserva diferença intencional');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query('select public.cash_session_breakdown($1)',[parallelA]),'outra empresa não lê o caixa A');
  });
  // R19: quote -> order -> cash sale, with stock and finance only at the sale.
  const quoteCustomer=await identity(users[0],async()=>(await one('select public.create_customer($1,$2,$3,$4,$5) as id',
    [a.company_id,a.branch_id,'Cliente orçamento R19',0,crypto.randomUUID()])).id);
  const quoteSession=await identity(users[0],async()=>(await one('select public.open_cash_session($1,$2,$3,$4) as id',
    [a.company_id,a.branch_id,'Caixa orçamento R19',1000])).id);
  await identity(users[0],async()=>{
    const beforeStock=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    const beforeMovements=(await rows('select id from public.stock_movements where product_id=$1',[productA1])).length;
    const beforePayments=(await rows('select id from public.sale_payments')).length;
    const future=(await one("select (current_date+10)::text as day")).day;
    const line=JSON.stringify([{product_id:productA1,quantity:2,discount_cents:0}]);
    const key=crypto.randomUUID();
    const args=[a.company_id,a.branch_id,quoteCustomer,future,line,0,0,0,'DEMO orçamento',key];
    const create='select public.create_quote($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10) as id';
    const quote=(await one(create,args)).id;
    verify((await one(create,args)).id,quote,'criação de orçamento idempotente');
    const revisionQuote=(await one(create,[a.company_id,a.branch_id,quoteCustomer,future,
      JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),0,0,0,'DEMO revisão',crypto.randomUUID()])).id;
    const revisionVersion=(await one('select updated_at from public.commercial_documents where id=$1',[revisionQuote])).updated_at;
    const revise='select public.revise_quote($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) as id';
    verify((await one(revise,[revisionQuote,revisionVersion,quoteCustomer,future,line,0,0,0,'DEMO revisão editada'])).id,
      revisionQuote,'rascunho editado mantém número e identidade');
    verify(Number((await one('select total_cents from public.commercial_documents where id=$1',[revisionQuote])).total_cents),1100,
      'edição recalcula preço no banco');
    await denied(()=>db.query(revise,[revisionQuote,revisionVersion,quoteCustomer,future,line,0,0,0,'DEMO edição antiga']),
      'edição concorrente com versão antiga bloqueada');
    const duplicationKey=crypto.randomUUID();
    const duplicated=(await one('select public.duplicate_quote($1,$2) as id',[revisionQuote,duplicationKey])).id;
    verify((await one('select public.duplicate_quote($1,$2) as id',[revisionQuote,duplicationKey])).id,duplicated,
      'duplicação idempotente');
    verify((await rows("select id from public.commercial_document_events where document_id=$1 and details->>'action'='duplicated'",[duplicated])).length,1,
      'duplicação registra origem uma vez');
    verify((await one('select status from public.commercial_documents where id=$1',[duplicated])).status,'draft',
      'duplicata começa em rascunho');
    await db.query('select public.transition_quote($1,$2)',[revisionQuote,'approved']);
    const approvedVersion=(await one('select updated_at from public.commercial_documents where id=$1',[revisionQuote])).updated_at;
    await denied(()=>db.query(revise,[revisionQuote,approvedVersion,
      quoteCustomer,future,line,0,0,0,'DEMO edição proibida']),'orçamento aprovado é imutável');
    await denied(()=>db.query(create,[...args.slice(0,4),JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),...args.slice(5)]),'chave de orçamento recusa itens diferentes');
    verify(Number((await one('select total_cents from public.commercial_documents where id=$1',[quote])).total_cents),1100,'orçamento usa preços do banco');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),beforeStock,'orçamento não reserva ou baixa estoque');
    verify((await rows('select id from public.sale_payments')).length,beforePayments,'orçamento não gera pagamento');
    await db.query('select public.transition_quote($1,$2)',[quote,'approved']);
    const order=(await one('select public.convert_quote_to_order($1,$2) as id',[quote,future])).id;
    verify((await one('select public.convert_quote_to_order($1,$2) as id',[quote,future])).id,order,'conversão em pedido idempotente');
    verify((await rows('select id from public.commercial_documents where source_quote_id=$1',[quote])).length,1,'orçamento gera um único pedido');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),beforeStock,'pedido não baixa estoque');
    await db.query('select public.transition_order($1,$2)',[order,'confirmed']);
    const sale=(await one('select public.convert_order_to_cash_sale($1,$2) as id',[order,quoteSession])).id;
    verify((await one('select public.convert_order_to_cash_sale($1,$2) as id',[order,quoteSession])).id,sale,'conversão em venda idempotente');
    verify(Number((await one('select total_cents from public.sales where id=$1',[sale])).total_cents),1100,'venda conserva o total do pedido');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),beforeStock-2,'conversão baixa estoque uma vez');
    verify((await rows('select id from public.stock_movements where product_id=$1',[productA1])).length,beforeMovements+1,'conversão registra uma movimentação');
    verify((await rows('select id from public.sale_payments')).length,beforePayments+1,'conversão registra um pagamento');
    verify((await rows('select id from public.commercial_document_events where document_id=$1',[quote])).length,3,'histórico de orçamento registra criação, aprovação e conversão');
    await denied(()=>db.query('select public.transition_order($1,$2)',[order,'cancelled']),'pedido convertido não pode ser cancelado');
    const secondQuote=(await one(create,[a.company_id,a.branch_id,quoteCustomer,future,line,0,0,0,'DEMO preço variável',crypto.randomUUID()])).id;
    await db.query('select public.transition_quote($1,$2)',[secondQuote,'approved']);
    const secondOrder=(await one('select public.convert_quote_to_order($1,$2) as id',[secondQuote,future])).id;
    await db.query('select public.transition_order($1,$2)',[secondOrder,'confirmed']);
    const stockBeforePriceChange=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    await db.query('update public.products set sale_price_cents=600 where id=$1',[productA1]);
    await denied(()=>db.query('select public.convert_order_to_cash_sale($1,$2)',[secondOrder,quoteSession]),'mudança de preço exige revisão antes da venda');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),stockBeforePriceChange,'falha por preço não baixa estoque');
    verify((await one('select status from public.commercial_documents where id=$1',[secondOrder])).status,'confirmed','falha por preço preserva pedido');
    await db.query('update public.products set sale_price_cents=550 where id=$1',[productA1]);
    const seller=(await one('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
      [a.company_id,a.branch_id,null,'VEN-01','Vendedor sintético R19','demo@local.test',true,10000,10,100])).id;
    const sellerItem=JSON.stringify([{product_id:productA1,quantity:2,discount_cents:0}]);
    const sellerPayments=JSON.stringify([{method:'cash',amount_cents:1100}]);
    const sellerRequestKey=crypto.randomUUID();
    const sellerSaleArgs=[a.company_id,a.branch_id,quoteSession,'complete',sellerItem,sellerPayments,null,null,0,0,null,sellerRequestKey,null,seller];
    const saveSellerSale='select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14) as id';
    const sellerSale=(await one(saveSellerSale,sellerSaleArgs)).id;
    verify((await one('select seller_id from public.sales where id=$1',[sellerSale])).seller_id,seller,
      'venda associa vendedor separado do operador');
    await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.company_id,a.branch_id,seller,'VEN-01','Vendedor sintético R19','demo@local.test',true,10000,20,100]);
    verify((await one(saveSellerSale,sellerSaleArgs)).id,sellerSale,'reenvio da venda com vendedor é idempotente');
    verify(Number((await one('select seller_commission_percent from public.sales where id=$1',[sellerSale])).seller_commission_percent),10,
      'regra de comissão da venda não muda após alteração cadastral');
    await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.company_id,a.branch_id,seller,'VEN-01','Vendedor sintético R19','demo@local.test',true,10000,10,100]);
    const period=(await one("select (current_date-1)::text as start,(current_date+1)::text as finish"));
    const performance=()=>one('select * from public.salesperson_performance($1,$2,$3,$4) where seller_id=$5',
      [a.company_id,a.branch_id,period.start,period.finish,seller]);
    verify(Number((await performance()).net_cents),1100,'ranking usa venda concluída');
    verify(Number((await performance()).commission_estimated_cents),210,'comissão percentual e fixa calculada sobre venda');
    const sellerLine=(await one('select id from public.sale_lines where sale_id=$1',[sellerSale])).id;
    await db.query('select public.return_sale($1,$2::jsonb,$3,$4,$5,$6,$7)',
      [sellerSale,JSON.stringify([{sale_line_id:sellerLine,quantity:1}]),'cash',550,quoteSession,'Devolução sintética R19',crypto.randomUUID()]);
    verify(Number((await performance()).net_cents),550,'ranking desconta devolução');
    verify(Number((await performance()).commission_estimated_cents),105,'comissão estimada desconta devolução');
    const sellerQuote=(await one('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
      [a.company_id,a.branch_id,quoteCustomer,future,JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),
        0,0,0,'DEMO orçamento com vendedor',crypto.randomUUID(),seller])).id;
    verify((await one('select seller_id from public.commercial_documents where id=$1',[sellerQuote])).seller_id,seller,
      'orçamento associa vendedor');
    const sellerQuoteCopy=(await one('select public.duplicate_quote_with_seller($1,$2) as id',
      [sellerQuote,crypto.randomUUID()])).id;
    verify((await one('select seller_id from public.commercial_documents where id=$1',[sellerQuoteCopy])).seller_id,seller,
      'duplicação conserva vendedor');
    await db.query('select public.transition_quote($1,$2)',[sellerQuote,'approved']);
    const sellerOrder=(await one('select public.convert_quote_to_order_with_seller($1,$2) as id',[sellerQuote,future])).id;
    verify((await one('select seller_id from public.commercial_documents where id=$1',[sellerOrder])).seller_id,seller,
      'pedido conserva vendedor');
    await db.query('select public.transition_order($1,$2)',[sellerOrder,'confirmed']);
    const sellerOrderSale=(await one('select public.convert_order_to_cash_sale_with_seller($1,$2) as id',[sellerOrder,quoteSession])).id;
    verify((await one('select seller_id from public.sales where id=$1',[sellerOrderSale])).seller_id,seller,
      'conversão em venda conserva vendedor');
    verify((await one('select public.convert_order_to_cash_sale_with_seller($1,$2) as id',[sellerOrder,quoteSession])).id,
      sellerOrderSale,'conversão com vendedor é idempotente');
    verify(Number((await performance()).net_cents),1100,'ranking inclui venda originada de pedido');
    verify(Number((await performance()).commission_estimated_cents),260,
      'comissão inclui venda originada de pedido e devolução anterior');
    const directLine=JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]);
    const directQuote=(await one('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
      [a.company_id,a.branch_id,quoteCustomer,future,directLine,0,0,0,'DEMO venda direta do orçamento',crypto.randomUUID(),seller])).id;
    const directStock=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    const directPayments=(await rows('select id from public.sale_payments')).length;
    await db.query('select public.transition_quote($1,$2)',[directQuote,'approved']);
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),directStock,
      'orçamento aprovado não movimenta estoque');
    const directSale=(await one('select public.convert_quote_to_cash_sale_with_seller($1,$2) as id',[directQuote,quoteSession])).id;
    verify((await one('select public.convert_quote_to_cash_sale_with_seller($1,$2) as id',[directQuote,quoteSession])).id,directSale,
      'venda direta de orçamento é idempotente');
    verify((await rows('select id from public.commercial_documents where source_quote_id=$1',[directQuote])).length,1,
      'venda direta cria um único pedido de origem');
    verify((await one('select seller_id from public.sales where id=$1',[directSale])).seller_id,seller,
      'venda direta conserva vendedor');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),directStock-1,
      'venda direta baixa estoque uma vez');
    verify((await rows('select id from public.sale_payments')).length,directPayments+1,
      'venda direta registra um único pagamento');
    const staleQuote=(await one('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
      [a.company_id,a.branch_id,quoteCustomer,future,directLine,0,0,0,'DEMO orçamento vencido',crypto.randomUUID(),seller])).id;
    await db.query('select public.transition_quote($1,$2)',[staleQuote,'approved']);
    await db.exec('reset role');
    await db.query('update public.commercial_documents set valid_until=current_date-1 where id=$1',[staleQuote]);
    await db.exec('set role authenticated');
    await denied(()=>db.query('select public.convert_quote_to_cash_sale_with_seller($1,$2)',[staleQuote,quoteSession]),
      'orçamento vencido não vira venda');
    const noStockLine=JSON.stringify([{product_id:productA1,quantity:directStock+100,discount_cents:0}]);
    const noStockQuote=(await one('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
      [a.company_id,a.branch_id,quoteCustomer,future,noStockLine,0,0,0,'DEMO estoque insuficiente',crypto.randomUUID(),seller])).id;
    await db.query('select public.transition_quote($1,$2)',[noStockQuote,'approved']);
    await denied(()=>db.query('select public.convert_quote_to_cash_sale_with_seller($1,$2)',[noStockQuote,quoteSession]),
      'venda direta exige estoque disponível');
    verify((await rows('select id from public.commercial_documents where source_quote_id=$1',[noStockQuote])).length,0,
      'falha de estoque desfaz conversão em pedido');
    const changedPriceQuote=(await one('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
      [a.company_id,a.branch_id,quoteCustomer,future,directLine,0,0,0,'DEMO preço alterado',crypto.randomUUID(),seller])).id;
    await db.query('select public.transition_quote($1,$2)',[changedPriceQuote,'approved']);
    const priceCheckStock=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    await db.query('update public.products set sale_price_cents=600 where id=$1',[productA1]);
    await denied(()=>db.query('select public.convert_quote_to_cash_sale_with_seller($1,$2)',[changedPriceQuote,quoteSession]),
      'venda direta exige preço vigente igual à proposta');
    verify((await rows('select id from public.commercial_documents where source_quote_id=$1',[changedPriceQuote])).length,0,
      'falha de preço desfaz pedido intermediário');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),priceCheckStock,
      'falha de preço não movimenta estoque');
    await db.query('update public.products set sale_price_cents=550 where id=$1',[productA1]);
    const termsKey=crypto.randomUUID();
    const termsArgs=[a.company_id,a.branch_id,quoteCustomer,future,directLine,0,0,0,
      'Entrega combinada',termsKey,seller,'À vista na entrega','Retirada na loja'];
    const createTerms='select public.create_quote_with_delivery($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) as id';
    const termsQuote=(await one(createTerms,termsArgs)).id;
    verify((await one(createTerms,termsArgs)).id,termsQuote,'orçamento com condições idempotente');
    await denied(()=>db.query(createTerms,[...termsArgs.slice(0,11),'30 dias',termsArgs[12]]),
      'chave não altera condições de pagamento');
    await denied(()=>db.query(createTerms,[...termsArgs.slice(0,12),'Entrega expressa']),
      'chave não altera condições de entrega');
    verify((await one('select payment_terms from public.commercial_documents where id=$1',[termsQuote])).payment_terms,
      'À vista na entrega','condições comerciais persistidas');
    verify((await one('select delivery_terms from public.commercial_documents where id=$1',[termsQuote])).delivery_terms,
      'Retirada na loja','condições de entrega persistidas');
    verify((await one('select name from public.quote_customer_summary($1)',[termsQuote])).name,
      'Cliente orçamento R19','identificação do cliente autorizada no orçamento');
    const termsVersion=(await one('select updated_at from public.commercial_documents where id=$1',[termsQuote])).updated_at;
    await db.query('select public.revise_quote_with_delivery($1,$2,$3,$4::date,$5::jsonb,$6,$7,$8,$9,$10,$11,$12)',
      [termsQuote,termsVersion,quoteCustomer,future,directLine,0,0,0,'Entrega combinada',seller,'Dinheiro na retirada','Entrega em 5 dias']);
    const termsCopy=(await one('select public.duplicate_quote_with_delivery($1,$2) as id',[termsQuote,crypto.randomUUID()])).id;
    verify((await one('select payment_terms from public.commercial_documents where id=$1',[termsCopy])).payment_terms,
      'Dinheiro na retirada','duplicação conserva condições comerciais');
    verify((await one('select delivery_terms from public.commercial_documents where id=$1',[termsCopy])).delivery_terms,
      'Entrega em 5 dias','duplicação conserva condições de entrega');
    await db.query('select public.transition_quote($1,$2)',[termsQuote,'approved']);
    const termsOrder=(await one('select public.convert_quote_to_order_with_terms($1,$2) as id',[termsQuote,future])).id;
    verify((await one('select payment_terms from public.commercial_documents where id=$1',[termsOrder])).payment_terms,
      'Dinheiro na retirada','pedido conserva condições comerciais');
    verify((await one('select delivery_terms from public.commercial_documents where id=$1',[termsOrder])).delivery_terms,
      'Entrega em 5 dias','pedido conserva condições de entrega');
    await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.company_id,a.branch_id,seller,'VEN-01','Vendedor sintético R19','demo@local.test',false,10000,10,100]);
    await denied(()=>db.query('select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14)',
      [a.company_id,a.branch_id,quoteSession,'complete',sellerItem,sellerPayments,null,null,0,0,null,crypto.randomUUID(),null,seller]),
      'vendedor inativo não recebe novas vendas');
  });
  const operatorVisibleSeller=await identity(users[0],async()=>(await one('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
    [a.company_id,a.branch_id,null,'A1-02','Vendedor filial A1','',true,0,7,0])).id);
  await identity(users[3],async()=>{
    verify((await rows('select id from public.salespeople')).length,0,'operador não lê regras de comissão');
    const options=await rows('select * from public.salesperson_options($1,$2)',[a.company_id,a.branch_id]);
    verify(options.some(item=>item.id===operatorVisibleSeller),true,'operador consulta vendedores da filial');
    await denied(()=>db.query('select * from public.salesperson_performance($1,$2,$3,$4)',
      [a.company_id,a.branch_id,'2026-12-01','2026-12-31']),'operador não consulta comissões');
  });
  await identity(users[0],async()=>{
    const recipient='11222333000181',supplierTaxId='04252011000110';
    await db.query('select public.save_fiscal_establishment($1,$2,$3,$4,null,null,null,null,null,null,null)',
      [a.company_id,a.branch_id,'Empresa sintética',recipient]);
    const xmlKey='12345678901234567890123456789012345678901234';
    const xml=`<?xml version="1.0"?><NFe><infNFe Id="NFe${xmlKey}"><emit><CNPJ>${supplierTaxId}</CNPJ><xNome>Fornecedor sintetico R19</xNome></emit><dest><CNPJ>${recipient}</CNPJ></dest><det nItem="1"><prod><cProd>XML-TEST-1</cProd><xProd>Produto XML sintetico</xProd><qCom>2</qCom><vUnCom>3.00</vUnCom><vProd>6.00</vProd></prod></det></infNFe></NFe>`;
    const hash=crypto.createHash('sha256').update(xml).digest('hex');
    const parsed={access_key:xmlKey,supplier_name:'Fornecedor sintetico R19',supplier_tax_id:supplierTaxId,recipient_tax_id:recipient,
      invoice_number:'1',issued_at:'2026-12-12T12:00:00-03:00',invoice_total_cents:600,product_total_cents:600,
      invoice_details:{freight_cents:0,insurance_cents:0,discount_cents:0,other_cents:0,ipi_cents:0,
        st_cents:0,fcp_st_cents:0,import_tax_cents:0,returned_ipi_cents:0,installments:[]},
      items:[{number:1,supplier_code:'XML-TEST-1',name:'Produto XML sintetico',unit:'UN',barcode:'',ncm:'',
        quantity:'2',unit_cost_raw:'3.00',unit_cost_cents:300,total_cents:600,
        icms_cents:0,ipi_cents:0,pis_cents:0,cofins_cents:0}]};
    const beforeStock=(await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length;
    const beforeFinance=(await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length;
    const stage='select public.stage_nfe_import_v3($1,$2,$3::jsonb,$4,$5) as id';
    const importId=(await one(stage,[a.company_id,a.branch_id,JSON.stringify(parsed),xml,hash])).id;
    verify((await one(stage,[a.company_id,a.branch_id,JSON.stringify(parsed),xml,hash])).id,importId,'XML repetido em conferencia e idempotente');
    const lineId=(await one('select id from public.nfe_import_lines where import_id=$1',[importId])).id;
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,beforeStock,
      'conferencia XML nao altera estoque');
    verify((await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,beforeFinance,
      'conferencia XML nao gera conta a pagar');
    const mapping=JSON.stringify([{line_id:lineId,product_id:null,sale_price_cents:500}]);
    await denied(()=>db.query('select public.confirm_nfe_import($1,$2::jsonb,$3)',[importId,mapping,false]),
      'XML exige autorizacao explicita de conta a pagar');
    await denied(()=>db.query('select public.confirm_nfe_import($1,$2::jsonb,$3)',
      [importId,JSON.stringify([{line_id:lineId,product_id:null,sale_price_cents:100}]),true]),
      'falha parcial XML desfaz novo produto e recebimento');
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,beforeStock,
      'falha XML preserva estoque');
    verify((await one('select public.confirm_nfe_import($1,$2::jsonb,$3) as id',[importId,mapping,true])).id,importId,
      'XML importado apos autorizacao');
    verify((await one('select public.confirm_nfe_import($1,$2::jsonb,$3) as id',[importId,mapping,true])).id,importId,
      'reimportacao identica nao duplica movimentos');
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,beforeStock+1,
      'XML cria uma entrada de estoque');
    verify((await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,beforeFinance+1,
      'XML cria uma conta a pagar');
    verify((await one('select status from public.nfe_imports where id=$1',[importId])).status,'imported','XML registra estado importado');
    await denied(()=>db.query(stage,[a.company_id,a.branch_id,JSON.stringify(parsed),xml,hash]),
      'chave fiscal importada nao pode ser preparada novamente');
    const bulkKey='22345678901234567890123456789012345678901234';
    const bulkXml=`<?xml version="1.0"?><NFe><infNFe Id="NFe${bulkKey}"><emit><CNPJ>${supplierTaxId}</CNPJ></emit><dest><CNPJ>${recipient}</CNPJ></dest></infNFe></NFe>`;
    const bulkHash=crypto.createHash('sha256').update(bulkXml).digest('hex');
    const bulkItems=Array.from({length:150},(_,index)=>({number:index+1,supplier_code:`XML-BULK-${index+1}`,
      name:`Produto sintetico ${index+1}`,unit:'UN',barcode:'',ncm:'',quantity:'1',unit_cost_raw:'1.00',
      unit_cost_cents:100,total_cents:100,icms_cents:0,ipi_cents:0,pis_cents:0,cofins_cents:0}));
    const bulkDocument={...parsed,access_key:bulkKey,invoice_total_cents:15000,product_total_cents:15000,items:bulkItems};
    const bulkBeforeStock=(await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length;
    const bulkBeforeFinance=(await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length;
    const bulkId=(await one(stage,[a.company_id,a.branch_id,JSON.stringify(bulkDocument),bulkXml,bulkHash])).id;
    verify(Number((await one('select count(*)::int as n from public.nfe_import_lines where import_id=$1',[bulkId])).n),150,
      'XML aceita 150 itens na conferencia');
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,
      bulkBeforeStock,'XML de 150 itens nao altera estoque antes da confirmacao');
    verify((await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,
      bulkBeforeFinance,'XML de 150 itens nao gera financeiro antes da confirmacao');
    await denied(()=>db.query(stage,[a.company_id,a.branch_id,JSON.stringify({...bulkDocument,items:[...bulkItems,bulkItems[0]]}),bulkXml,bulkHash]),
      'XML de 151 itens e bloqueado');
    const bulkBeforeProducts=(await one('select count(*)::int as n from public.products where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n;
    const bulkLines=await rows('select id from public.nfe_import_lines where import_id=$1 order by number',[bulkId]);
    const bulkMappings=JSON.stringify(bulkLines.map(line=>({line_id:line.id,product_id:null,sale_price_cents:200})));
    verify((await one('select public.confirm_nfe_import($1,$2::jsonb,$3) as id',[bulkId,bulkMappings,true])).id,bulkId,
      'XML de 150 itens confirmado em transacao');
    verify((await one('select count(*)::int as n from public.products where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n,
      bulkBeforeProducts+150,'XML confirmou 150 novos produtos');
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,
      bulkBeforeStock+150,'XML confirmou 150 entradas de estoque');
    verify((await rows('select id from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,
      bulkBeforeFinance+150,'XML confirmou 150 contas a pagar');
    verify((await one('select public.confirm_nfe_import($1,$2::jsonb,$3) as id',[bulkId,bulkMappings,true])).id,bulkId,
      'repeticao do lote de 150 itens e idempotente');
    verify((await rows('select id from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).length,
      bulkBeforeStock+150,'repeticao nao duplica entradas de estoque');
  });
  const fiscalSale=await one("select id,total_cents from public.sales where company_id=$1 and branch_id=$2 and status='completed' order by completed_at limit 1",[a.company_id,a.branch_id]);
  const fiscalProduct=(await one('select product_id from public.sale_lines where sale_id=$1 limit 1',[fiscalSale.id])).product_id;
  let fiscalDraft;
  await identity(users[0],async()=>{
    const beforeStock=(await one('select count(*)::int as n from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n;
    const beforeFinance=(await one('select count(*)::int as n from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n;
    fiscalDraft=(await one('select public.create_fiscal_draft_from_sale($1,$2,$3,$4) as id',[a.company_id,a.branch_id,fiscalSale.id,'65'])).id;
    verify((await one('select public.create_fiscal_draft_from_sale($1,$2,$3,$4) as id',[a.company_id,a.branch_id,fiscalSale.id,'65'])).id,
      fiscalDraft,'rascunho fiscal idempotente para a mesma venda e modelo');
    const draft=await one('select model,environment,status,authority_status,total_cents,items from public.fiscal_drafts where id=$1',[fiscalDraft]);
    verify([draft.model,draft.environment,draft.status,draft.authority_status],['65','synthetic','draft','not_submitted'],
      'rascunho sintético não declara autorização');
    verify(Number(draft.total_cents),Number(fiscalSale.total_cents),'rascunho usa total real da venda');
    verify(draft.items.length>0,true,'rascunho preserva itens da venda');
    const initial=(await one('select public.fiscal_draft_check($1) as result',[fiscalDraft])).result;
    verify(initial.ready_for_authority,false,'checagem local nunca libera transmissão oficial');
    verify(initial.issues.some(issue=>issue.includes('Cadastro fiscal')),true,'checagem aponta emitente incompleto');
    await denied(()=>db.query('select public.create_fiscal_draft_from_sale($1,$2,$3,$4)',[a.company_id,a.branch_id,fiscalSale.id,'99']),
      'modelo fiscal desconhecido bloqueado');
    await denied(()=>db.query("update public.fiscal_drafts set authority_status='authorized' where id=$1",[fiscalDraft]),
      'papel comercial não altera autorização fiscal diretamente');
    await denied(()=>db.query('select public.save_fiscal_establishment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [a.company_id,a.branch_id,'Empresa sintética','00000000000000',null,'simples','BA','2927408','40000000','Rua Demo','1']),
      'CNPJ inválido rejeitado para cadastro fiscal');
    await db.query('select public.save_fiscal_establishment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [a.company_id,a.branch_id,'Empresa sintética','11222333000181',null,'simples','BA','2927408','40000000','Rua Demo','1']);
    verify((await one('select environment from public.fiscal_establishments where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).environment,
      'synthetic','cadastro fiscal limitado a ambiente sintético');
    await denied(()=>db.query('select public.save_fiscal_tax_profile($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.company_id,a.branch_id,null,'Perfil demo','internal_sale','X999','2026-12-12',null,'','']),
      'CFOP malformado rejeitado');
    const profile=(await one('select public.save_fiscal_tax_profile($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
      [a.company_id,a.branch_id,null,'Perfil para revisão','internal_sale',null,'2026-12-12',null,'Conferir com contador','Sem alíquota presumida'])).id;
    await db.query('select public.save_fiscal_product($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [a.company_id,a.branch_id,fiscalProduct,'85365090',null,'0',null,'UN','UN',1,profile]);
    verify((await one('select profile_id from public.fiscal_product_data where product_id=$1',[fiscalProduct])).profile_id,profile,
      'produto vinculado ao perfil da mesma filial');
    await denied(()=>db.query('select public.save_fiscal_product($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [a.company_id,branchA2,fiscalProduct,'85365090',null,'0',null,'UN','UN',1,profile]),
      'produto de outra filial não recebe dados fiscais');
    const after=(await one('select public.fiscal_draft_check($1) as result',[fiscalDraft])).result;
    verify(after.issues.some(issue=>issue.includes('Schema oficial')),true,'pendência oficial persiste após cadastro local');
    verify((await one('select count(*)::int as n from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n,
      beforeStock,'rascunho fiscal não duplica estoque');
    verify((await one('select count(*)::int as n from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n,
      beforeFinance,'rascunho fiscal não duplica financeiro');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.fiscal_drafts')).length,0,'outra empresa não lê rascunhos fiscais');
    await denied(()=>db.query('select public.fiscal_draft_check($1)',[fiscalDraft]),'outra empresa não consulta rascunho fiscal');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.create_fiscal_draft_from_sale($1,$2,$3,$4)',
      [a.company_id,a.branch_id,fiscalSale.id,'55']),'operador não cria rascunho fiscal');
  });
  const certSubject='CN=TR CONTROL TEST ONLY, O=TR DESIGN DEMO';
  const certDates=[new Date(Date.now()-86400000).toISOString(),new Date(Date.now()+30*86400000).toISOString()];
  const certArgs=[a.company_id,a.branch_id,crypto.randomUUID(),'A'.repeat(40),certSubject,certSubject,...certDates];
  let certificateId;
  await identity(users[0],async()=>{
    await denied(()=>db.query('insert into public.fiscal_test_certificates(company_id,branch_id,storage_id,thumbprint,subject,issuer,not_before,not_after,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [...certArgs,users[0]]),'papel autenticado não grava metadados de certificado diretamente');
    await denied(()=>db.query('select public.register_fiscal_test_certificate($1,$2,$3,$4,$5,$6,$7,$8)',
      [a.company_id,a.branch_id,crypto.randomUUID(),'B'.repeat(40),'CN=Certificado Real','CN=Certificado Real',...certDates]),
      'registro fiscal rejeita certificado não marcado como teste');
    certificateId=(await one('select public.register_fiscal_test_certificate($1,$2,$3,$4,$5,$6,$7,$8) as id',certArgs)).id;
    verify((await one('select active,test_only from public.fiscal_test_certificates where id=$1',[certificateId])),
      {active:true,test_only:true},'certificado sintético ativo e nunca de produção');
    verify((await rows('select kind from public.fiscal_test_certificate_events where certificate_id=$1',[certificateId])).map(row=>row.kind),
      ['installed'],'instalação do certificado registrada em trilha');
    await db.query('select public.record_fiscal_test_signature($1,$2)',[certificateId,'ok']);
    verify((await rows('select kind from public.fiscal_test_certificate_events where certificate_id=$1',[certificateId])).length,
      2,'ensaio de assinatura registrado sem chave privada');
    await denied(()=>db.query('select public.register_fiscal_test_certificate($1,$2,$3,$4,$5,$6,$7,$8)',
      [a.company_id,a.branch_id,crypto.randomUUID(),'A'.repeat(40),certSubject,certSubject,...certDates]),
      'thumbprint duplicado não substitui certificado');
    verify((await one('select active from public.fiscal_test_certificates where id=$1',[certificateId])).active,true,
      'falha de substituição preserva certificado ativo');
    await db.query('select public.deactivate_fiscal_test_certificate($1)',[certificateId]);
    verify((await one('select active from public.fiscal_test_certificates where id=$1',[certificateId])).active,false,
      'desativação impede uso posterior');
    await denied(()=>db.query('select public.record_fiscal_test_signature($1,$2)',[certificateId,'ok']),
      'certificado desativado não registra nova assinatura');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.fiscal_test_certificates')).length,0,
      'outra empresa não lê certificados de teste');
    await denied(()=>db.query('select public.deactivate_fiscal_test_certificate($1)',[certificateId]),
      'outra empresa não desativa certificado');
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query('select public.register_fiscal_test_certificate($1,$2,$3,$4,$5,$6,$7,$8)',
      [a.company_id,branchA2,crypto.randomUUID(),'C'.repeat(40),certSubject,certSubject,...certDates]),
      'operador não instala certificado fiscal');
  });
  const queueKey=crypto.randomUUID();
  const queueSql='select public.enqueue_fiscal_preparation($1,$2,$3,$4) as id';
  const beforeQueueStock=(await one('select count(*)::int as n from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n;
  const beforeQueueFinance=(await one('select count(*)::int as n from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n;
  const queueId=await identity(users[0],async()=>{
    const id=(await one(queueSql,[a.company_id,a.branch_id,fiscalDraft,queueKey])).id;
    verify((await one(queueSql,[a.company_id,a.branch_id,fiscalDraft,queueKey])).id,id,
      'fila fiscal aceita chave idempotente');
    await denied(()=>db.query("update public.fiscal_execution_jobs set state='validated_synthetic' where id=$1",[id]),
      'gestor não altera estado da fila diretamente');
    await denied(()=>db.query('select public.claim_fiscal_preparation($1,$2)',[crypto.randomUUID(),60]),
      'terminal não reivindica tarefa fiscal');
    return id;
  });
  await identity(users[3],async()=>{
    await denied(()=>db.query(queueSql,[a.company_id,a.branch_id,fiscalDraft,crypto.randomUUID()]),
      'operador não enfileira preparação fiscal');
    verify((await rows('select id from public.fiscal_execution_jobs')).length,0,
      'operador não lê fila fiscal');
  });
  const lease=crypto.randomUUID();
  const claimed=(await one('select (public.claim_fiscal_preparation($1,$2)).*',[lease,60]));
  verify(claimed.id,queueId,'worker local reivindica tarefa sintética');
  verify((await one('select attempts from public.fiscal_execution_jobs where id=$1',[queueId])).attempts,1,
    'worker registra tentativa');
  await denied(()=>db.query('select public.finish_fiscal_preparation($1,$2,$3::jsonb,$4)',
    [queueId,crypto.randomUUID(),JSON.stringify({schema:'PL_010i_v1.02'}),true]),
    'token incorreto não conclui tarefa');
  await db.query('select public.finish_fiscal_preparation($1,$2,$3::jsonb,$4)',
    [queueId,lease,JSON.stringify({schema:'PL_010i_v1.02',official_authorization:false}),true]);
  verify((await one('select state from public.fiscal_execution_jobs where id=$1',[queueId])).state,
    'validated_synthetic','fila marca somente validação sintética');
  verify((await one('select authority_status from public.fiscal_drafts where id=$1',[fiscalDraft])).authority_status,
    'not_submitted','fila não inventa autorização fiscal');
  verify((await one('select count(*)::int as n from public.stock_movements where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n,
    beforeQueueStock,'fila fiscal não duplica estoque');
  verify((await one('select count(*)::int as n from public.financial_entries where company_id=$1 and branch_id=$2',[a.company_id,a.branch_id])).n,
    beforeQueueFinance,'fila fiscal não duplica financeiro');
  const crashId=await identity(users[0],async()=>(await one(queueSql,
    [a.company_id,a.branch_id,fiscalDraft,crypto.randomUUID()])).id);
  const crashLease=crypto.randomUUID();
  verify((await one('select (public.claim_fiscal_preparation($1,$2)).id as id',[crashLease,10])).id,
    crashId,'tarefa seguinte reivindicada');
  await db.query("update public.fiscal_execution_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[crashId]);
  await one('select public.claim_fiscal_preparation($1,$2)',[crypto.randomUUID(),60]);
  verify((await one('select state from public.fiscal_execution_jobs where id=$1',[crashId])).state,
    'needs_reconcile','timeout exige consulta antes de nova tentativa');
  await denied(()=>db.query('select public.finish_fiscal_preparation($1,$2,$3::jsonb,$4)',
    [crashId,crashLease,JSON.stringify({}),true]),'lease expirada não conclui tarefa');
  const dfeSql='select public.record_controlled_dfe_response($1,$2,$3,$4,$5,$6,$7::jsonb) as inserted';
  const zero='000000000000000',oneNsu='000000000000001',hash='a'.repeat(64);
  const dfeDoc=JSON.stringify([{nsu:oneNsu,schema:'resNFe_v1.01.xsd',xml:'<resNFe/>',sha256:'b'.repeat(64)}]);
  await identity(users[0],async()=>{
    await denied(()=>db.query(dfeSql,[a.company_id,a.branch_id,'138',oneNsu,oneNsu,hash,dfeDoc]),
      'terminal não grava resposta DF-e controlada');
  });
  verify((await one(dfeSql,[a.company_id,a.branch_id,'138',oneNsu,oneNsu,hash,dfeDoc])).inserted,1,
    'resposta DF-e controlada persiste documento e checkpoint');
  verify((await one(dfeSql,[a.company_id,a.branch_id,'138',oneNsu,oneNsu,hash,dfeDoc])).inserted,0,
    'repetição de resposta DF-e não duplica documento');
  verify((await one('select availability,import_state from public.fiscal_dfe_inbox where company_id=$1 and branch_id=$2 and nsu=$3',
    [a.company_id,a.branch_id,oneNsu])),{availability:'pending',import_state:'not_imported'},
    'resumo DF-e começa pendente sem inventar XML completo');
  await db.query(`update public.fiscal_dfe_inbox set supplier_cnpj=$4,supplier_name=$5,
    access_key=$6,issued_at=$7,total_cents=$8,document_number=$9,series=$10,availability='summary_only'
    where company_id=$1 and branch_id=$2 and nsu=$3`,
    [a.company_id,a.branch_id,oneNsu,'11222333000181','FORNECEDOR SINTETICO','1'.repeat(44),
      '2026-12-13T09:00:00-03:00',1890,111111111,111]);
  verify((await one('select supplier_cnpj,supplier_name,total_cents,document_number,series,availability from public.fiscal_dfe_inbox where company_id=$1 and branch_id=$2 and nsu=$3',
    [a.company_id,a.branch_id,oneNsu])),{
      supplier_cnpj:'11222333000181',supplier_name:'FORNECEDOR SINTETICO',total_cents:1890,
      document_number:111111111,series:111,availability:'summary_only'},
    'metadados de resumo DF-e persistem sem mudar estado de importação');
  await identity(users[0],async()=>{
    await denied(()=>db.query("update public.fiscal_dfe_inbox set availability='xml_available' where company_id=$1 and branch_id=$2 and nsu=$3",
      [a.company_id,a.branch_id,oneNsu]),'terminal não promove resumo a XML completo');
  });
  verify((await one('select ult_nsu from public.fiscal_dfe_checkpoints where company_id=$1 and branch_id=$2',
    [a.company_id,a.branch_id])).ult_nsu,oneNsu,'último NSU persistido');
  await denied(()=>db.query(dfeSql,[a.company_id,a.branch_id,'138',zero,oneNsu,hash,'[]']),
    'checkpoint DF-e não retrocede');
  await denied(()=>db.query(dfeSql,[a.company_id,a.branch_id,'137',oneNsu,oneNsu,hash,dfeDoc]),
    'status sem documentos não aceita XML');
  verify((await one(dfeSql,[a.company_id,a.branch_id,'137',oneNsu,oneNsu,hash,'[]'])).inserted,0,
    'status 137 não adiciona documento');
  verify((await one('select next_poll_at>clock_timestamp() as cooldown from public.fiscal_dfe_checkpoints where company_id=$1 and branch_id=$2',
    [a.company_id,a.branch_id])).cooldown,true,'status 137 impõe espera');
  await denied(()=>db.query(dfeSql,[a.company_id,a.branch_id,'138',oneNsu,oneNsu,'c'.repeat(64),'[]']),
    'consulta DF-e durante cooldown é bloqueada');
  await identity(users[1],async()=>{
    verify((await rows('select nsu from public.fiscal_dfe_inbox')).length,0,'outra empresa não lê caixa DF-e');
  });
  const reserve='select public.reserve_synthetic_fiscal_number($1,$2,$3,$4) as number';
  const secondSale=await one("select id from public.sales where company_id=$1 and branch_id=$2 and status='completed' and id<>$3 order by completed_at limit 1",
    [a.company_id,a.branch_id,fiscalSale.id]);
  verify(Boolean(secondSale),true,'segunda venda sintética disponível para numeração');
  await identity(users[0],async()=>{
    const secondDraft=(await one('select public.create_fiscal_draft_from_sale($1,$2,$3,$4) as id',
      [a.company_id,a.branch_id,secondSale.id,'65'])).id;
    const model55=(await one('select public.create_fiscal_draft_from_sale($1,$2,$3,$4) as id',
      [a.company_id,a.branch_id,fiscalSale.id,'55'])).id;
    verify((await one(reserve,[a.company_id,a.branch_id,fiscalDraft,1])).number,1,
      'primeira numeração NFC-e sintética reservada');
    verify((await one(reserve,[a.company_id,a.branch_id,fiscalDraft,1])).number,1,
      'reserva repetida é idempotente');
    verify((await one(reserve,[a.company_id,a.branch_id,secondDraft,1])).number,2,
      'segunda NFC-e recebe número seguinte');
    verify((await one(reserve,[a.company_id,a.branch_id,model55,1])).number,1,
      'modelo NF-e possui sequência separada');
    await denied(()=>db.query(reserve,[a.company_id,a.branch_id,fiscalDraft,2]),
      'série reservada não pode mudar');
    await denied(()=>db.query(reserve,[a.company_id,branchA2,fiscalDraft,1]),
      'numeração de outra filial bloqueada');
    await denied(()=>db.query('update public.fiscal_number_assignments set number=99 where draft_id=$1',[fiscalDraft]),
      'terminal não altera numeração diretamente');
    verify((await one('select next_number from public.fiscal_number_sequences where company_id=$1 and branch_id=$2 and model=$3 and series=1',
      [a.company_id,a.branch_id,'65'])).next_number,3,'sequência persiste próximo número');
  });
  await identity(users[1],async()=>{
    verify((await rows('select id from public.fiscal_number_assignments')).length,0,
      'outra empresa não lê numeração fiscal');
  });
  const foreignQuote=(await one("select id from public.commercial_documents where notes='DEMO orçamento' and kind='quote'")).id;
  await identity(users[1],async()=>{
    verify((await rows('select id from public.commercial_documents')).length,0,'outra empresa não lê orçamentos nem pedidos');
    verify((await rows('select id from public.salespeople')).length,0,'outra empresa não lê vendedores');
    await denied(()=>db.query('select public.transition_quote($1,$2)',[foreignQuote,'approved']),'outra empresa não altera documentos comerciais');
    await denied(()=>db.query('select * from public.quote_customer_summary($1)',[foreignQuote]),
      'outra empresa não lê cliente do orçamento');
    await denied(()=>db.query('select public.convert_quote_to_cash_sale_with_seller($1,$2)',[foreignQuote,quoteSession]),
      'outra empresa não converte orçamento em venda');
    await denied(()=>db.query('select * from public.salesperson_performance($1,$2,$3,$4)',
      [a.company_id,a.branch_id,'2026-12-01','2026-12-31']),'outra empresa não lê ranking de vendedores');
  });
  const logoPng=await sharp({create:{width:8,height:4,channels:4,background:'#0c9de8'}}).png().toBuffer();
  const logoBase64=logoPng.toString('base64');
  const companyA=await one('select trade_name,legal_name,tax_id from public.companies where id=$1',[a.company_id]);
  await identity(users[0],async()=>{
    await db.query('select public.save_company_commercial_profile($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)',
      [a.company_id,companyA.trade_name,companyA.legal_name,companyA.tax_id,
        JSON.stringify({street:'Rua Comercial',number:'22',city:'São Paulo',state:'SP'}),
        '1130000000','11999990000','teste@empresa.local','Agradecemos sua preferência',
        'Entrega conforme combinado',21]);
    verify((await one('select quote_validity_days from public.company_commercial_profiles where company_id=$1',[a.company_id])).quote_validity_days,
      21,'validade padrão da empresa gravada');
    const sha=(await one('select public.save_company_logo($1,$2) as sha',[a.company_id,logoBase64])).sha;
    verify(sha,crypto.createHash('sha256').update(logoPng).digest('hex'),'logotipo recebe SHA-256 do conteúdo');
    verify((await one('select data_base64 from public.company_logo_data($1)',[a.company_id])).data_base64,logoBase64,
      'logotipo recuperado da base sem internet');
    await denied(()=>db.query('select public.save_company_logo($1,$2)',[a.company_id,'aW52YWxpZG8=']),
      'arquivo sem assinatura PNG rejeitado');
  });
  await identity(users[2],async()=>{
    await denied(()=>db.query('select public.save_company_logo($1,$2)',[a.company_id,logoBase64]),
      'gerente não substitui marca da empresa');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query('select * from public.company_logo_data($1)',[a.company_id]),
      'outra empresa não acessa logotipo');
    verify((await rows('select company_id from public.company_commercial_profiles')).length,0,
      'outra empresa não lê identidade comercial');
  });
  // R23: database policies, not only the UI, isolate operator records.
  const isolatedOperator='00000000-0000-4000-8000-000000000066';
  await db.query('insert into auth.users(id) values($1)',[isolatedOperator]);
  await db.query("insert into public.company_memberships(company_id,user_id,role) values($1,$2,'operator')",
    [a.company_id,isolatedOperator]);
  await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values($1,$2,$3)',
    [a.company_id,a.branch_id,isolatedOperator]);
  const ownerSale=(await one('select id from public.sales where company_id=$1 and branch_id=$2 and operator_id=$3 limit 1',
    [a.company_id,a.branch_id,users[0]])).id;
  const financeBeforeOperator=(await one('select count(*)::int as n from public.financial_entries where company_id=$1',[a.company_id])).n;
  await identity(isolatedOperator,async()=>{
    verify((await rows('select id from public.sales where id=$1',[ownerSale])).length,0,
      'operador não lê venda de outro operador no banco');
    verify((await rows('select id from public.sale_lines where sale_id=$1',[ownerSale])).length,0,
      'operador não lê itens da venda alheia');
    verify((await rows('select id from public.sale_payments where sale_id=$1',[ownerSale])).length,0,
      'operador não lê pagamentos da venda alheia');
    verify((await rows('select id from public.commercial_documents where id=$1',[foreignQuote])).length,0,
      'operador não lê orçamento alheio');
    verify((await rows('select id from public.commercial_document_lines where document_id=$1',[foreignQuote])).length,0,
      'operador não lê itens do orçamento alheio');
    await denied(()=>db.query('select * from public.quote_customer_summary($1)',[foreignQuote]),
      'operador não consulta cliente do orçamento alheio');
    await denied(()=>db.query('select * from public.commercial_customer_summary($1)',[foreignQuote]),
      'resumo comercial não expõe cliente de documento alheio');
    await denied(()=>db.query('select public.duplicate_quote($1,$2)',[foreignQuote,crypto.randomUUID()]),
      'operador não duplica orçamento alheio pelo RPC antigo');
    const ownSession=(await one('select public.open_cash_session($1,$2,$3,$4) as id',
      [a.company_id,a.branch_id,'Caixa isolado R23',0])).id;
    verify((await rows('select id from public.cash_sessions where id=$1',[quoteSession])).length,0,
      'operador não lê caixa de outro operador');
    const unitPrice=Number((await one('select sale_price_cents from public.products where id=$1',[productA1])).sale_price_cents);
    const ownSale=(await one('select public.save_sale($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12) as id',
      [a.company_id,a.branch_id,ownSession,'complete',JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),
        JSON.stringify([{method:'cash',amount_cents:unitPrice}]),null,0,0,null,crypto.randomUUID(),null])).id;
    verify((await rows('select id from public.sales where id=$1',[ownSale])).length,1,
      'operador lê sua própria venda');
    verify((await rows('select id from public.sale_lines where sale_id=$1',[ownSale])).length,1,
      'operador lê os itens da própria venda');
    verify((await rows('select id from public.sale_payments where sale_id=$1',[ownSale])).length,1,
      'operador lê pagamento da própria venda');
    const ownQuote=(await one('select public.create_quote_with_delivery($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) as id',
      [a.company_id,a.branch_id,quoteCustomer,'2099-01-01',
        JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),0,0,0,
        'Proposta própria R23',crypto.randomUUID(),null,'Dinheiro','Retirada na loja'])).id;
    verify((await rows('select id from public.commercial_documents where id=$1',[ownQuote])).length,1,
      'operador lê seu próprio orçamento');
    verify((await rows('select id from public.commercial_document_lines where document_id=$1',[ownQuote])).length,1,
      'operador lê itens do próprio orçamento');
    verify((await one('select name from public.quote_customer_summary($1)',[ownQuote])).name,
      'Cliente orçamento R19','operador consulta cliente do próprio orçamento');
    const orderKey=crypto.randomUUID();
    const orderItems=JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]);
    const orderSql='select public.create_direct_order($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) as id';
    const orderArgs=[a.company_id,a.branch_id,quoteCustomer,'2099-01-01',orderItems,0,0,0,
      'Pedido direto R23',orderKey,null,'Dinheiro na entrega','Retirada na loja'];
    const stockBefore=Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity);
    const directOrder=(await one(orderSql,orderArgs)).id;
    verify((await one(orderSql,orderArgs)).id,directOrder,'pedido direto idempotente');
    verify((await one('select status from public.commercial_documents where id=$1',[directOrder])).status,
      'pending','pedido direto inicia pendente');
    verify((await one('select delivery_terms from public.commercial_documents where id=$1',[directOrder])).delivery_terms,
      'Retirada na loja','pedido direto preserva retirada');
    verify((await one('select name from public.commercial_customer_summary($1)',[directOrder])).name,
      'Cliente orçamento R19','pedido próprio fornece cliente ao PDF');
    verify((await rows('select id from public.commercial_document_lines where document_id=$1',[directOrder])).length,
      1,'pedido direto registra itens');
    verify(Number((await one('select quantity from public.stock_balances where product_id=$1',[productA1])).quantity),
      stockBefore,'pedido direto não movimenta estoque');
    await denied(()=>db.query(orderSql,[...orderArgs.slice(0,12),'Entrega diferente']),
      'chave de pedido direto rejeita dados diferentes');
  });
  await identity(users[0],async()=>{
    verify((await rows('select id from public.sales where operator_id=$1',[isolatedOperator])).length,1,
      'proprietário continua vendo vendas da filial');
    verify((await one('select count(*)::int as n from public.financial_entries where company_id=$1',[a.company_id])).n,
      financeBeforeOperator+1,'pedido direto não cria financeiro após uma venda em dinheiro');
  });
  await identity(users[2],async()=>{
    verify((await rows('select user_id from public.operator_account_options($1,$2)',[a.company_id,a.branch_id]))
      .some(row=>row.user_id===isolatedOperator),true,'gestor lista contas de operadores da filial');
    verify((await one('select public.assign_salesperson_operator($1,$2,$3,$4) as id',
      [a.company_id,a.branch_id,operatorVisibleSeller,isolatedOperator])).id,operatorVisibleSeller,
      'gestor vincula conta ao vendedor');
    await denied(()=>db.query('select public.assign_salesperson_operator($1,$2,$3,$4)',
      [a.company_id,branchA2,operatorVisibleSeller,isolatedOperator]),'vínculo cruzado de filial bloqueado');
  });
  await identity(isolatedOperator,async()=>{
    verify((await one('select public.current_salesperson($1,$2) as id',[a.company_id,a.branch_id])).id,
      operatorVisibleSeller,'operador recebe vendedor vinculado automaticamente');
    await denied(()=>db.query('select public.assign_salesperson_operator($1,$2,$3,$4)',
      [a.company_id,a.branch_id,operatorVisibleSeller,null]),'operador não altera o próprio vínculo');
    const linkedSession=(await one('select id from public.cash_sessions where operator_id=$1 and status=$2',
      [isolatedOperator,'open'])).id;
    const unitPrice=Number((await one('select sale_price_cents from public.products where id=$1',[productA1])).sale_price_cents);
    const items=JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]);
    const payments=JSON.stringify([{method:'cash',amount_cents:unitPrice}]);
    await denied(()=>db.query('select public.save_sale($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12)',
      [a.company_id,a.branch_id,linkedSession,'complete',items,payments,null,0,0,null,crypto.randomUUID(),null]),
      'vendedor vinculado não pode ser omitido na venda');
    const linkedSale=(await one('select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14) as id',
      [a.company_id,a.branch_id,linkedSession,'complete',items,payments,null,null,0,0,null,
        crypto.randomUUID(),null,operatorVisibleSeller])).id;
    verify((await one('select seller_id from public.sales where id=$1',[linkedSale])).seller_id,
      operatorVisibleSeller,'venda registra vendedor vinculado');
    const orderArgs=[a.company_id,a.branch_id,quoteCustomer,'2099-01-01',items,0,0,0,
      'Pedido vinculado R23',crypto.randomUUID(),null,'Dinheiro','Entrega na loja'];
    await denied(()=>db.query('select public.create_direct_order($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13)',orderArgs),
      'pedido não aceita vendedor omitido após vínculo');
    const linkedOrder=(await one('select public.create_direct_order($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) as id',
      [...orderArgs.slice(0,10),operatorVisibleSeller,...orderArgs.slice(11)])).id;
    verify((await one('select seller_id from public.commercial_documents where id=$1',[linkedOrder])).seller_id,
      operatorVisibleSeller,'pedido direto registra vendedor vinculado');
  });
  await identity(users[2],async()=>{
    await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.company_id,a.branch_id,operatorVisibleSeller,'A1-02','Vendedor filial A1','',false,0,7,0]);
  });
  await identity(isolatedOperator,async()=>{
    verify((await one('select public.current_salesperson($1,$2) as id',[a.company_id,a.branch_id])).id,
      operatorVisibleSeller,'vendedor inativo ainda permanece vinculado até decisão gerencial');
    const linkedSession=(await one('select id from public.cash_sessions where operator_id=$1 and status=$2',
      [isolatedOperator,'open'])).id;
    await denied(()=>db.query('select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14)',
      [a.company_id,a.branch_id,linkedSession,'complete',
        JSON.stringify([{product_id:productA1,quantity:1,discount_cents:0}]),
        JSON.stringify([{method:'cash',amount_cents:550}]),null,null,0,0,null,crypto.randomUUID(),null,operatorVisibleSeller]),
      'vendedor inativo vinculado não recebe nova venda');
  });
  // R24: quick expense and payment are atomic and search uses real ledger rows.
  const expenseDay=new Date((await one("select (now() at time zone 'America/Sao_Paulo')::date as day")).day).toISOString().slice(0,10);
  const expenseSql='select public.record_quick_expense($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as id';
  const expenseKey=crypto.randomUUID(),settleKey=crypto.randomUUID();
  const expenseArgs=[a.company_id,a.branch_id,'Gasolina R24','Combustível',15000,expenseDay,
    'cash',null,'Tiago Reis','Abastecimento sintético',expenseKey,settleKey];
  await identity(users[0],async()=>{
    const id=(await one(expenseSql,expenseArgs)).id;
    verify((await one(expenseSql,expenseArgs)).id,id,'despesa rápida idempotente');
    const entry=await one('select status,paid_cents,occurred_on,expense_note from public.financial_entries where id=$1',[id]);
    verify(entry.status,'settled','despesa paga na mesma transação');
    verify(Number(entry.paid_cents),15000,'despesa paga integralmente');
    verify(new Date(entry.occurred_on).toISOString().slice(0,10),expenseDay,'data da despesa preservada');
    verify(entry.expense_note,'Abastecimento sintético','observação preservada');
    verify((await rows('select id from public.financial_settlements where entry_id=$1',[id])).length,1,
      'despesa repetida não duplica pagamento');
    verify((await rows('select id from public.financial_transactions where entry_id=$1',[id])).length,1,
      'despesa paga gera uma movimentação financeira');
    await denied(()=>db.query(expenseSql,[...expenseArgs.slice(0,4),16000,...expenseArgs.slice(5)]),
      'chave de despesa recusa valor alterado');
    const insight=(await one('select public.expense_insights($1,$2,$3,$4,$5,$6,$7,$8,$9) as data',
      [a.company_id,a.branch_id,'Gasolina R24','','','cash',null,null,100])).data;
    verify(Number(insight.today_cents),15000,'pesquisa soma gasto de hoje');
    verify(Number(insight.month_cents),15000,'pesquisa soma gasto do mês');
    verify(insight.rows[0].payment_kind,'cash','pesquisa identifica dinheiro');
    verify(Number(insight.period_count),1,'pesquisa retorna ocorrência individual');
    const pendingKey=crypto.randomUUID();
    const pending=(await one(expenseSql,[a.company_id,a.branch_id,'Água R24','Utilidades',4300,expenseDay,
      'open',null,'','',pendingKey,null])).id;
    verify((await one('select status from public.financial_entries where id=$1',[pending])).status,'open',
      'despesa pendente não simula pagamento');
    verify((await rows('select id from public.financial_transactions where entry_id=$1',[pending])).length,0,
      'despesa pendente não movimenta conta');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query(expenseSql,[...expenseArgs.slice(0,10),crypto.randomUUID(),crypto.randomUUID()]),
      'outra empresa não registra despesa em A');
    await denied(()=>db.query('select public.expense_insights($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [a.company_id,a.branch_id,'Gasolina','','','all',null,null,100]),
      'outra empresa não consulta despesas de A');
  });
  await identity(isolatedOperator,async()=>{
    await denied(()=>db.query(expenseSql,[...expenseArgs.slice(0,10),crypto.randomUUID(),crypto.randomUUID()]),
      'operador sem permissão financeira não registra despesa');
  });
  await identity(users[0],async()=>{
    verify((await one('select public.set_quote_pdf_photos($1,true) as enabled',[a.company_id])).enabled,true,
      'proprietário ativa fotos padrão do PDF');
    verify((await one('select quote_pdf_photos from public.company_commercial_profiles where company_id=$1',
      [a.company_id])).quote_pdf_photos,true,'preferência de fotos persiste na empresa');
  });
  await identity(users[2],async()=>{
    await denied(()=>db.query('select public.set_quote_pdf_photos($1,false)',[a.company_id]),
      'gerente não altera preferência de identidade');
  });
  await identity(users[1],async()=>{
    await denied(()=>db.query('select public.set_quote_pdf_photos($1,false)',[a.company_id]),
      'outra empresa não altera fotos do PDF');
  });
  console.log(`Migrações PostgreSQL aplicadas em memória; ${assertions} verificações passaram. RLS: ${rlsTables} tabelas; políticas: ${policyCount}; índices públicos: ${indexCount}.`);
} finally {
  await db.close();
}
