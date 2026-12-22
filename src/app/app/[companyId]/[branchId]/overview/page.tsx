import {notFound} from 'next/navigation';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {type Position,totalPosition} from '@/lib/finance-desk';
import type {StockData} from '@/lib/stock-desk';
import {notices} from '@/lib/workspace-alerts';
import type {Practice,HistoryData} from '@/lib/workspace';
import {Overview,type Summary} from '@/components/operations/overview';
import '../finance/control/control.css';
import '@/components/operations/operations.css';

export const metadata={title:'Meu painel'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Record<string,string|undefined>>};

export default async function OverviewPage({params,searchParams}:Props){
  const {companyId:co,branchId:br}=await params;
  const {supabase,membership,user,branch}=await getScope(co,br);
  const manager=['owner','admin','manager'].includes(membership.role);
  const raw=await searchParams,demo=demoEnabled();
  const tab=z.enum(['home','alerts','history','settings']).catch('home').parse(raw.tab);
  if(!manager&&['alerts','history'].includes(tab))notFound();
  const args={p_company_id:co,p_branch_id:br};
  const group=z.enum(['stock','finance','new','demo','audit','']).catch('').parse(raw.group);
  const page=z.coerce.number().int().min(1).max(100000).catch(1).parse(raw.page);
  let summary:Summary|null=null,history:HistoryData|null=null;
  if(tab==='history'){
    const result=await supabase.rpc('workspace_history',{...args,p_group:group,p_page:page});
    if(result.error||!result.data)throw Error('Falha ao consultar o histórico.');
    history=result.data as HistoryData;
  }
  if(manager&&['home','alerts'].includes(tab)){
    const [cash,stock,practice]=await Promise.all([
      supabase.rpc('finance_position',{...args,p_month:null,p_all:false}),
      supabase.rpc('stock_console',{...args,p_filter:{view:'buy',size:5,sort:'days'}}),
      demo?supabase.rpc('v3_practice',{...args,p_create:false}):null,
    ]);
    if(!cash.data||cash.error||!stock.data||stock.error)throw Error('Não foi possível atualizar os indicadores da filial.');
    const {metrics,items}=stock.data as StockData;
    const higher=metrics.higher?await supabase.rpc('stock_console',{...args,p_filter:{view:'higher',size:5}}):null;
    const position=cash.data as Position;
    const totals=totalPosition(position);
    summary={metrics,items,totals,month:position.month,today:position.today,
      alerts:notices(metrics,totals,higher?.data?.items||[]),practice:practice?.data as Practice||null};
  }
  return <Overview key={[co,br,tab,page,group].join('/')} scope={{co,br,employee:user.id}}
    manager={manager} demo={demo} role={membership.role} branch={branch.name}
    summary={summary} tab={tab} history={history} group={group} page={page}/>;
}
