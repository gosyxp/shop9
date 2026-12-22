import Link from 'next/link';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {ChartNoAxesCombined,Landmark,Tags,ReceiptText,UsersRound} from 'lucide-react';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {FinanceHub, type HubData} from '@/components/finance-hub';
import {quoteDateInput} from '@/lib/quote-date';
import './control.css';

export const metadata={title:'Controladoria'};
const tabs=[['dre','DRE e fluxo',ChartNoAxesCombined],['centros','Plano e centros',Tags],['comissoes','Comissões',UsersRound],
  ['banco','Conciliar extrato',Landmark],['cobrancas','Boletos',ReceiptText]] as const;
type Input={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{tab?:string;month?:string;page?:string;q?:string}>};
export default async function Control({params,searchParams}:Input){
  const {companyId,branchId}=await params,{supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const filters=await searchParams;
  const scope={p_company_id:companyId,p_branch_id:branchId};
  const zone=await supabase.rpc('company_timezone',{p_company_id:companyId});
  if(zone.error)throw Error('Não foi possível conferir o fuso da loja.');
  const timestamp=new Date();
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:String(zone.data),year:'numeric',month:'2-digit',day:'2-digit'}).format(timestamp);
  const month=z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).catch(today.slice(0,7)).parse(filters.month);
  const tab=tabs.find(t=>t[0]===filters.tab)?.[0]??'dre',demo=demoEnabled();
  const page=z.coerce.number().int().min(1).max(20000).catch(1).parse(filters.page);
  const q=z.string().trim().max(120).catch('').parse(filters.q);
  const from=(page-1)*50;
  const entries=supabase.from('financial_entries').select('id,kind,description,amount_cents,paid_cents,source_kind,counterparty,center_id,ledger_id,due_at,created_at',{count:'exact'}).eq('company_id',companyId).eq('branch_id',branchId);
  if(tab==='cobrancas')entries.eq('kind','income').eq('status','open');else entries.neq('status','cancelled').in('source_kind',['manual','recurring']);
  if(q)entries.ilike('description','%'+q.replace(/[\\%_]/g,ch=>'\\'+ch)+'%');
  const [report,accounts,dimensions,records,tx,slips,closedSlips,attempts]=await Promise.all([
    tab==='dre'?supabase.rpc('finance_position',{...scope,p_month:month+'-01',p_all:false,p_statement:true}):
      supabase.rpc('management_month',{...scope,p_month:month+'-01'}),
    supabase.from('financial_accounts').select('id,name,training_bank').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).eq('kind','bank').order('name'),
    supabase.from('finance_dimensions').select('id,kind,name,code').eq('company_id',companyId).eq('branch_id',branchId).order('code'),
    entries.order('created_at',{ascending:false}).order('id').range(from,from+49),
    tab==='banco'?supabase.rpc('pending_matches',{...scope,p_month:month+'-01'}):null,
    demo&&tab==='cobrancas'?supabase.from('collection_slips').select('id,entry_id,reference,amount_cents,due_at,status').eq('company_id',companyId).eq('branch_id',branchId).eq('status','issued').order('due_at').order('id').limit(251):null,
    demo&&tab==='cobrancas'?supabase.from('collection_slips').select('id,entry_id,reference,amount_cents,due_at,status').eq('company_id',companyId).eq('branch_id',branchId).neq('status','issued').order('created_at',{ascending:false}).order('id').limit(20):null,
    demo&&tab==='banco'?supabase.from('tender_attempts').select('id,reference,status,amount_cents,method,sale_id,expires_at,installments').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(30):null,
  ]);
  if([report,accounts,dimensions,records,tx,slips,closedSlips,attempts].some(r=>r?.error))throw Error('Os dados de controladoria estão indisponíveis.');
  const datedRows=<T extends {due_at:string|null}>(items:T[])=>items.map(row=>({...row,due_at:quoteDateInput(row.due_at)}));
  const schedule=demo&&tab==='cobrancas'?await supabase.rpc('billing_schedule',{
    ...scope,p_selection:{ids:(records.data??[]).map(row=>row.id)}
  }):null;
  if(schedule?.error)throw Error('Não foi possível conferir as parcelas em aberto.');
  const data:HubData={billing:schedule?.data??{},companyId,branchId,month,today,demo,tab,asOf:timestamp.valueOf(),accounts:[...(accounts.data??[])].sort((a,b)=>Number(!!b.training_bank)-Number(!!a.training_bank)),dimensions:dimensions.data??[],entries:datedRows(records.data??[]),
    report:tab==='dre'?report.data.branches[0].statement:report.data,transactions:tx?.data??[],slips:datedRows([...(slips?.data??[]),...(closedSlips?.data??[])]),attempts:attempts?.data??[]};
  const base=`/app/${companyId}/${branchId}/finance`,dated=['dre','comissoes','banco'].includes(tab);
  const href=(tab:string,n=1,filter='')=>`${base}/control?${new URLSearchParams({month,tab,page:String(n),q:filter})}`;
  return <main className="tr-control-ledger">
    <header><div><Link className="hub-link" href={base}>Tesouraria</Link>
      <h1>Controladoria</h1>
      <p>Resultados, compromissos e movimentos da filial.</p></div>
      <form method="get" className="hub-row print:hidden"><input type="hidden" name="tab" value={tab}/>
        {dated?<label>Mês de referência<input type="month" min="2000-01" max="2099-12" name="month" defaultValue={month} required/></label>
          :<label>Buscar título<input name="q" type="search" defaultValue={q} placeholder="Descrição" maxLength={120}/></label>}
        <button>Consultar</button>
      </form>
    </header>
    <nav className="hub-tabs print:hidden" aria-label="Controladoria">{tabs.map(([id,label,Icon])=>
      <Link key={id} href={href(id)} aria-current={tab===id?'page':undefined}><Icon size={19}/>{label}</Link>)}</nav>
    <FinanceHub data={data} key={tab+month+page+q}/>
    {!dated&&<nav className="hub-row print:hidden">
      {page>1&&<Link href={href(tab,page-1,q)}>Anterior</Link>}<p>{records.count??0} títulos · página {page}</p>
      {page*50<(records.count??0)&&<Link href={href(tab,page+1,q)}>Próxima página</Link>}
    </nav>}
  </main>;
}
