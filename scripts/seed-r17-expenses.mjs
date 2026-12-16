import pg from 'pg';

const connectionString=process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if(!connectionString)throw new Error('Conexão administrativa local ausente.');
const url=new URL(connectionString);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/tr_control_r17_supreme_20261212')throw new Error('Carga recusada fora da base sintética R17.');
const company='b70afbe8-567f-4614-8655-fcd043a00fe7';
const branch='000463c2-25ac-4d2b-bb42-27f990bf5ef6';
const entries=[
  {description:'DEMO Combustível — veículo de entregas',amount:12000,due:'2026-12-15',counterparty:'DEMO Posto Modelo',responsible:'DEMO Motorista',key:'f17e0001-2026-4000-8000-000000000001'},
  {description:'DEMO Combustível — visitas comerciais',amount:8500,due:'2026-12-20',counterparty:'DEMO Posto Modelo',responsible:'DEMO Consultor',key:'f17e0002-2026-4000-8000-000000000002'},
];
const db=new pg.Client({connectionString,connectionTimeoutMillis:5000});
try{
  await db.connect();
  const actor=await db.query("select user_id from public.company_memberships where company_id=$1 and role in ('owner','admin') and status='active' order by created_at limit 1",[company]);
  if(!actor.rows.length)throw new Error('Operador autorizado não encontrado.');
  await db.query('begin');
  await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[actor.rows[0].user_id]);
  for(const item of entries){
    await db.query("select public.create_financial_entry_with_responsible($1,$2,'expense',$3,$4,$5,$6,'COMBUSTÍVEL',1,$7,$8)",
      [company,branch,item.description,item.amount,item.due,item.counterparty,item.key,item.responsible]);
  }
  const result=await db.query("select count(*)::int as count,coalesce(sum(amount_cents),0)::bigint as total,count(responsible_name)::int as responsible_count from public.financial_entries where company_id=$1 and branch_id=$2 and category='COMBUSTÍVEL' and status<>'cancelled'",[company,branch]);
  if(result.rows[0].count!==2||Number(result.rows[0].total)!==20500||result.rows[0].responsible_count!==2)throw new Error('Despesas sintéticas divergem da carga esperada.');
  await db.query('commit');
  console.log('Duas despesas sintéticas COMBUSTÍVEL registradas por rotina financeira autorizada; total R$ 205,00 em aberto.');
}catch(error){try{await db.query('rollback');}catch{}console.error(error instanceof Error?error.message:'Falha na carga financeira.');process.exitCode=1;}finally{await db.end();}
