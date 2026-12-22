import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { CsvImport } from '@/components/csv-import';
export const metadata={title:'Importar produtos'};
export default async function ImportPage({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return <p className="tr-card rounded-2xl bg-white p-8">Seu perfil não pode importar produtos.</p>;
  const {data:history,error}=await supabase.from('product_imports').select('id,filename,total_rows,imported_rows,created_at').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(20);
  if(error)throw new Error('Não foi possível carregar o histórico de importações.');
  return <main className="mx-auto max-w-4xl"><Link href={`/app/${companyId}/${branchId}/products`} className="text-xs font-semibold text-[#005DB8]">← Produtos</Link><h1 className="mt-5 text-3xl font-semibold tracking-[-.05em]">Importar produtos por Excel ou CSV</h1><p className="mb-6 mt-2 text-sm text-[#71809a]">Baixe o <a href="/modelo-produtos.csv" download className="font-semibold text-[#005DB8] underline">modelo CSV</a>, confira as colunas e confirme. Cada lote de até 500 linhas é confirmado em conjunto. Produtos existentes são preservados.</p><CsvImport companyId={companyId} branchId={branchId}/><section className="tr-card mt-8 rounded-2xl border border-[#e3e9f1] bg-white p-6"><h2 className="font-semibold">Histórico recente</h2>{history?.length?history.map(item=><div key={item.id} className="flex justify-between gap-3 border-b border-[#edf1f6] py-3 text-sm"><span>{item.filename}</span><span>{item.imported_rows}/{item.total_rows} · {new Date(item.created_at).toLocaleDateString('pt-BR')}</span></div>):<p className="mt-4 text-sm text-[#71809a]">Nenhuma importação registrada.</p>}</section></main>;
}
