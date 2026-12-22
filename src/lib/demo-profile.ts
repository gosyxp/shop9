import type { PGlite } from '@electric-sql/pglite';
import { invoiceExample,sampleInvoice,syntheticCnpj } from './nfe-key.ts';

// Called only when bootstrapping an isolated in-browser or portable demo.
// There is no equivalent flag, RPC or user-controlled session setting on a live store.
export async function prepareDemoProfile(db:PGlite){
  await db.exec(`create schema if not exists tr_sandbox;
    revoke all on schema tr_sandbox from public,authenticated;
    create table if not exists tr_sandbox.isolated(id boolean primary key check(id));
    insert into tr_sandbox.isolated values(true) on conflict do nothing;`);
  const branches=(await db.query<{id:string}>('select id from public.branches order by id')).rows;
  for(const [index,branch] of branches.entries()) {
    await db.query('update public.branches set tax_id=$1 where id=$2 and tax_id is null',[syntheticCnpj(9101+index),branch.id]);
  }
}

/** Stable synthetic fixtures. A shared room can link to them again after reloading. */
export async function prepareTrainingInbox(db:PGlite){
  const branches=(await db.query<{id:string;company_id:string;tax_id:string;segment:string}>(`select b.id,b.company_id,b.tax_id,c.segment from public.branches b join public.companies c on c.id=b.company_id
    where b.tax_id is not null and public.is_demo_ledger() and not exists(
      select from public.fiscal_dfe_checkpoints f where b.company_id=f.company_id and b.id=f.branch_id
    ) order by b.id`)).rows;
  for(const b of branches){
    const number=100000000+parseInt(b.id.slice(0,7),16);
    const xml=sampleInvoice(b.tax_id,number,new Date('2026-12-15T13:00:00Z'),b.segment);
    const key=xml.match(/Id="NFe(\d{44})"/)?.[1];
    if(!key)throw Error('Chave de demonstração indisponível.');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(xml))),v=>v.toString(16).padStart(2,'0')).join('');
    await db.transaction(async tx=>{
      await tx.query(`insert into public.fiscal_dfe_checkpoints(company_id,branch_id,environment,ult_nsu,max_nsu,last_status)
        values($1,$2,'synthetic','000000000000001','000000000000001','138') on conflict do nothing`,[b.company_id,b.id]);
      await tx.query(`insert into public.fiscal_dfe_inbox(id,company_id,branch_id,environment,nsu,schema_name,xml_content,sha256,
        supplier_cnpj,supplier_name,access_key,issued_at,total_cents,document_number,series,availability)
        values(overlay(overlay(md5('trcontrol:inbox:'||$2::uuid::text) placing '4' from 13 for 1) placing 'a' from 17 for 1)::uuid,$1,$2,'synthetic','000000000000001','treinamento_NFe.xml',$3,$4,
          $5,'Distribuidora Escola · Demonstração',$6,'2026-12-15T10:00:00-03:00',$8,$7,1,'xml_available') on conflict do nothing`,
        [b.company_id,b.id,xml,hash,syntheticCnpj(9042),key,number,invoiceExample(b.segment).total]);
    });
  }
}
