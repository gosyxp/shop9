import Link from 'next/link';
import { movementLabel } from '@/lib/stock-labels';
import { getScope } from '@/lib/scope';
import { StockMovementForm } from '@/components/stock-movement-form';
import { reverseMovement } from '@/app/stock-actions';

export const metadata={title:'Movimentações'};
export default async function Movements({params,searchParams}:{searchParams:Promise<{notice?:string}>;params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  const canWrite=['owner','admin','manager'].includes(membership.role);
  const [movements,products,locations]=await Promise.all([
    supabase.from('stock_movements').select('id,kind,quantity_delta,balance_before,balance_after,unit,occurred_at,reason,product_id,products(name)').eq('company_id',companyId).eq('branch_id',branchId).order('occurred_at',{ascending:false}).limit(100),
    supabase.from('products').select('id,name').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).eq('kind','product').order('name').limit(500),
    supabase.from('stock_locations').select('id,name').eq('company_id',companyId).eq('branch_id',branchId).order('name'),
  ]);
  if(movements.error||products.error||locations.error)throw new Error('Não foi possível carregar movimentações.');
  const {notice}=await searchParams;
  const ids=(movements.data??[]).map(row=>row.id);
  const reversals=canWrite&&ids.length?await supabase.from('stock_movements').select('reversal_of')
    .eq('company_id',companyId).eq('branch_id',branchId).in('reversal_of',ids):null;
  if(reversals?.error)throw new Error('Não foi possível conferir os estornos.');
  const reversed=new Set(reversals?.data?.map(row=>row.reversal_of));
  return <main><Link href={`/app/${companyId}/${branchId}/stock`} className="text-xs font-semibold text-[#005DB8]">← Estoque</Link><h1 className="mt-4 text-3xl font-semibold tracking-[-.05em]">Livro de movimentações</h1>{notice==='reversal'&&<p role="alert" className="mt-3 text-sm text-amber-900">Estorno recusado. Confira se o movimento já foi estornado e se o saldo e o custo permitem a operação.</p>}<p className="mt-2 text-sm text-[#71809a]">Cada lançamento conserva o saldo anterior e posterior. Correções são compensatórias.</p>{canWrite&&<div className="mt-6"><StockMovementForm companyId={companyId} branchId={branchId} products={products.data??[]} locations={locations.data??[]}/></div>}<section className="tr-card mt-6 overflow-hidden rounded-2xl border border-[#e3e9f1] bg-white"><div className="border-b border-[#edf1f6] p-5 text-sm font-semibold">Registros recentes</div>{(movements.data??[]).length?movements.data?.map(row=>{const product=Array.isArray(row.products)?row.products[0]:row.products as {name:string}|null;return <div key={row.id} className="grid gap-2 border-b border-[#edf1f6] px-5 py-4 text-sm md:grid-cols-[1fr_2fr_1fr_1fr_auto]"><span>{new Date(row.occurred_at).toLocaleString('pt-BR')}</span><span><strong>{product?.name??'Produto'}</strong><small className="block text-[#71809a]">{movementLabel(row.kind)} · {row.reason||'—'}</small></span><strong className={Number(row.quantity_delta)>0?'text-[#047857]':'text-[#b42318]'}>{row.quantity_delta} {row.unit}</strong><span>{row.balance_before} → {row.balance_after}</span>{reversed.has(row.id)&&<span className="text-xs">Estornado</span>}{canWrite&&!reversed.has(row.id)&&!['purchase','sale','return','transfer_in','transfer_out','reversal'].includes(row.kind)&&<form action={reverseMovement}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="movement_id" value={row.id}/><button className="text-xs font-semibold text-[#005DB8]">Estornar</button></form>}</div>}):<p className="p-6 text-sm text-[#71809a]">Nenhuma movimentação.</p>}</section></main>;
}
