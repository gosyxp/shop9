import {notFound} from 'next/navigation';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {stockTabs,stockViews,type StockData,type Story} from '@/lib/stock-desk';
import {StockDesk} from '@/components/operations/stock-desk';
import '../../finance/control/control.css';
import '@/components/operations/operations.css';

export const metadata={title:'Central de estoque'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Record<string,string|undefined>>};
const page=z.coerce.number().int().min(1).max(100000).catch(1);
const id=z.uuid().catch('');
const options=(table:Record<string,string>,fallback:string)=>z.string().refine(s=>Object.hasOwn(table,s)).catch(fallback);

export default async function StockDeskPage({params,searchParams}:Props){
  const {companyId:co,branchId:br}=await params;
  const {supabase,membership,user,branch}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const raw=await searchParams;
  const tab=options(stockTabs,'list').parse(raw.tab);
  const filter={
    tab,page:page.parse(raw.page),history:page.parse(raw.history),product:id.parse(raw.product),
    q:z.string().trim().max(120).catch('').parse(raw.q),
    view:options(stockViews,tab==='buy'?'buy':'all').parse(raw.view),
    sort:z.enum(['name','abc','days']).catch(tab==='analysis'?'abc':tab==='buy'?'days':'name').parse(raw.sort),
    category:id.parse(raw.category),supplier:id.parse(raw.supplier),
  };
  if(filter.product){filter.q='';filter.page=1;filter.view='all';filter.supplier='';filter.category=''}
  const args={p_company_id:co,p_branch_id:br};
  const {data,error}=await supabase.rpc('stock_console',{...args,p_filter:filter});
  if(!data||error)throw Error('Falha na consulta do estoque da filial.');
  let detail:Story|null=null;
  if(filter.product){
    if(!data.items.length)notFound();
    const result=await supabase.rpc('product_story',{...args,p_product:filter.product,p_page:filter.history});
    if(result.error||!result.data)throw Error('Não foi possível carregar os movimentos.');
    detail=result.data as Story;
  }
  return <StockDesk key={JSON.stringify([co,br,filter])} scope={{co,br,employee:user.id}} branch={branch.name}
    data={data as StockData} filter={filter} story={detail}/>;
}
