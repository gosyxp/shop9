import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getScope} from '@/lib/scope';
import {demoCashScope} from '@/lib/demo-enabled';
import {formatMoney} from '@/lib/money';
import {Visits,MobileQueue,type Visit} from '@/components/mobile-service';
import '../../../finance/control/control.css';

export const metadata={title:'Atendimento e sincronização'};
export default async function MobileService({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{q?:string;tab?:string}>}){
  const {companyId:company,branchId:branch}=await params,filters=await searchParams;
  const {supabase,user,membership}=await getScope(company,branch);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const term=typeof filters.q==='string'?filters.q.trim().slice(0,160):'',sync=filters.tab==='sync';
  const scope={p_company_id:company,p_branch_id:branch};
  const [activity,customers]=await Promise.all([supabase.rpc('mobile_activity',scope),
    sync?null:supabase.rpc('search_customers',{...scope,p_query:term,p_limit:100})]);
  if(!activity.data||activity.error||customers?.error)throw Error('Não foi possível abrir os atendimentos.');
  const {zone,gross,refunds,sold,visits}=activity.data as {zone:string;gross:number;refunds:number;sold:number;visits:Visit[]};
  const training=demoCashScope();
  const enabled=!!training||(process.env.TR_CONTROL_MODE==='local'&&process.env.TR_CONTROL_CASH_CONTINGENCY==='1');
  const base=`/app/${company}/${branch}/pos/mobile`;
  return <main className="tr-control-ledger">
    <header><div><Link className="hub-link" href={base}>PDV Móvel</Link>
      <h1>{sync?'Sincronização do caixa':'Check-in de clientes'}</h1>
      <p>{sync?'Confira as vendas e o resultado do dia na filial.':'Acompanhe um cliente de cada vez nesta filial.'}</p></div>
      <Link className="hub-link" href={base+'/service'+(sync?'':'?tab=sync')}>{sync?'Atendimentos':'Conferir pendências'}</Link>
    </header>
    {sync?<><div className="hub-grid phone-activity">
      <div className="hub-metric"><span>Vendas concluídas hoje</span><strong>{sold}</strong></div>
      <div className="hub-metric"><span>Devoluções hoje</span><strong>{formatMoney(refunds)}</strong></div>
      <div className="hub-metric"><span>Vendas líquidas de hoje</span><strong>{formatMoney(gross-refunds)}</strong></div>
    </div><MobileQueue company={company} branch={branch} zone={zone} training={training} enabled={enabled} operator={user.id}/></>:
      <Visits company={company} branch={branch} zone={zone} term={term} visits={visits} customers={customers?.data??[]}/>}
  </main>;
}
