import { demoEnabled } from '@/lib/demo-enabled';
import { NfeReader } from '@/components/nfe-reader';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { NfeUploadForm } from '@/components/nfe-upload-form';
import { NfeBatchUploadForm } from '@/components/nfe-batch-upload-form';

export const metadata={title:'Importar XML NF-e'};
export default async function NfeImportsPage({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{chave?:string}>}){
  const {companyId,branchId}=await params,{supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const {chave}=await searchParams;
  const [branch,fiscal]=await Promise.all([
    supabase.from('branches').select('tax_id').eq('company_id',companyId).eq('id',branchId).maybeSingle(),
    supabase.from('fiscal_establishments').select('cnpj').eq('company_id',companyId).eq('branch_id',branchId).maybeSingle(),
  ]);
  const list=supabase.from('nfe_imports').select('id,access_key,supplier_name,invoice_number,invoice_total_cents,status,created_at').eq('company_id',companyId).eq('branch_id',branchId);
  if(chave)list.eq('access_key',chave);
  const {data,error}=await list.order('created_at',{ascending:false}).limit(50);
  if(error)throw new Error('Importações indisponíveis.');
  return <main className="space-y-6"><header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Compras / XML</p><h1 className="mt-1 text-3xl font-bold text-[#0b1b34]">Leitor de notas fiscais</h1><p className="mt-1 text-sm text-[#61728a]">Entrada local de compras com conferência de produtos, estoque e conta a pagar. Importar XML não confirma sua autenticidade fiscal.</p></header>
    <Link className="inline-flex rounded-lg border border-blue-200 px-4 py-2 text-sm font-bold text-blue-700" href={`/app/${companyId}/${branchId}/fiscal/inbox`}>Ver caixa de entrada DF-e</Link>
    <NfeReader segment={membership.company!.segment} companyId={companyId} branchId={branchId} taxId={fiscal.data?.cnpj??branch.data?.tax_id??''} demo={demoEnabled()}/>
    <div className="grid gap-4 xl:grid-cols-2"><NfeUploadForm companyId={companyId} branchId={branchId}/><NfeBatchUploadForm companyId={companyId} branchId={branchId}/></div><section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-3 text-lg font-bold">Notas da filial</h2>{chave&&<Link className="mb-4 block font-semibold text-blue-700" href={`/app/${companyId}/${branchId}/nfe-imports`}>Limpar busca por chave</Link>}<div className="space-y-2">{(data??[]).map(row=><Link key={row.id} href={`/app/${companyId}/${branchId}/nfe-imports/${row.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e1e8f2] p-4 text-sm hover:bg-[#f1f6ff]"><span><strong>{row.supplier_name}</strong><small className="block break-all text-[#61728a]">NF-e {row.invoice_number} · chave {row.access_key}</small></span><span className="font-bold">{formatMoney(row.invoice_total_cents)}</span><span className={row.status==='imported'?'text-[#047a45]':'text-[#a66200]'}>{row.status==='imported'?'Recebida':'Aguardando conferência'}</span></Link>)}{!data?.length&&<p className="text-sm text-[#61728a]">{chave?'Nenhuma nota desta filial encontrada para a chave informada.':'Nenhum XML preparado.'}</p>}</div></section></main>;
}
