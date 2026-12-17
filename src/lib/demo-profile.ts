import type { PGlite } from '@electric-sql/pglite';
import { syntheticCnpj } from './nfe-key.ts';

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
