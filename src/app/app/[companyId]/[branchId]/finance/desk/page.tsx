import {notFound} from 'next/navigation';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {stationBranchId} from '@/lib/station-branch';
import {entryViews,financeTabs,type FinanceData,type Position} from '@/lib/finance-desk';
import {FinanceDesk} from '@/components/operations/finance-desk';
import '../control/control.css';
import '@/components/operations/operations.css';

export const metadata={title:'Central financeira'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Record<string,string|undefined>>};
const date=z.iso.date().refine(d=>d>='1900-01-01'&&d<='2200-12-31').catch('');
const allowed=(map:Record<string,string>,def:string)=>z.string().refine(k=>Object.hasOwn(map,k)).catch(def);

export default async function FinanceDeskPage({params,searchParams}:Props){
  const {companyId:co,branchId:br}=await params;
  const {supabase,user,membership,branch}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const raw=await searchParams,canCombine=!(await stationBranchId());
  const entry=z.uuid().catch('').parse(raw.entry);
  const tab=entry?'entries':allowed(financeTabs,'summary').parse(raw.tab);
  const all=canCombine&&raw.all==='1'&&['summary','calendar'].includes(tab)?'1':'';
  const args={p_company_id:co,p_branch_id:br};
  const month=date.parse((typeof raw.month==='string'?raw.month.slice(0,7):'')+'-01');
  const day=date.parse(raw.day);
  const filter={
    tab,all,entry,month,day:tab==='calendar'&&day.slice(0,7)===month.slice(0,7)?day:'',
    page:entry?1:z.coerce.number().int().min(1).max(100000).catch(1).parse(raw.page),
    q:z.string().trim().max(120).catch('').parse(raw.q),
    kind:tab==='late'?'income':z.enum(['all','income','expense']).catch('all').parse(raw.kind),
    view:tab==='calendar'?'open':allowed(entryViews,'open').parse(raw.view),
  };
  const [summary,detail]=await Promise.all([
    supabase.rpc('finance_position',{...args,p_month:month||null,p_all:all==='1'}),
    supabase.rpc('finance_console',{...args,p_filter:all?{tab:'summary',month}:filter}),
  ]);
  if(!summary.data||summary.error||!detail.data||detail.error)throw Error('Não foi possível consultar a posição financeira.');
  const position=summary.data as Position;
  filter.month=position.month;
  if(entry&&!detail.data.entries?.length)notFound();
  return <FinanceDesk key={JSON.stringify([co,br,filter])} scope={{co,br,employee:user.id}} canCombine={canCombine}
    owner={['owner','admin'].includes(membership.role)} company={membership.company!.trade_name} branch={branch.name}
    filter={filter} position={position} data={detail.data as FinanceData}/>;
}
