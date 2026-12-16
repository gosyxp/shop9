import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';

export const metadata={title:'Etiquetas de produtos'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{q?:string;product?:string}>};
export default async function ProductLabels({params,searchParams}:Props){
  const {companyId,branchId}=await params,{q='',product=''}=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const term=q.trim().slice(0,80);
  let query=supabase.from('products').select('id,name,sku,barcode,sale_price_cents').eq('company_id',companyId)
    .eq('branch_id',branchId).eq('active',true).eq('kind','product').order('name').limit(100);
  if(product&&z.uuid().safeParse(product).success&&!term)query=query.eq('id',product);
  else if(term){
    const matches=await supabase.rpc('search_products',{p_company_id:companyId,p_branch_id:branchId,p_query:term,p_limit:50,p_offset:0});
    if(matches.error)throw new Error('Não foi possível pesquisar produtos para etiquetas.');
    query=query.in('id',(matches.data??[]).map((row:{id:string})=>row.id));
  }
  const {data,error}=await query;
  if(error)throw new Error('Não foi possível carregar produtos para etiquetas.');
  const base=`/app/${companyId}/${branchId}/products`;
  return <main className="space-y-5"><Link href={base} className="text-sm font-bold text-[#075bc5]">← Produtos</Link>
    <header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Impressão local</p><h1 className="mt-1 text-3xl font-bold">Etiquetas de produtos</h1><p className="mt-2 text-sm text-[#61728a]">Selecione produtos e quantidades. O PDF abre para prévia e impressão. Código de barras EAN-13 válido é desenhado no próprio arquivo; outros códigos são exibidos como texto.</p></header>
    <form method="get" className="flex gap-2"><input name="q" type="search" defaultValue={term} placeholder="Pesquisar pelo nome" className="min-w-0 flex-1 rounded-xl border border-[#cbd6e5] bg-white p-3 text-sm"/><button className="rounded-xl bg-[#075bc5] px-5 py-3 text-sm font-bold text-white">Pesquisar</button></form>
    <form action={`${base}/labels/pdf`} method="post" target="_blank" className="space-y-4">
      <label className="block text-sm font-semibold">Modelo<select name="size" className="mt-1 block w-full max-w-xs rounded-xl border border-[#cbd6e5] bg-white p-3"><option value="a4">A4 · 63 × 38 mm, em folha</option><option value="thermal40">Térmica · 40 × 30 mm</option><option value="thermal50">Térmica · 50 × 30 mm</option></select></label>
      <p className="text-xs text-[#61728a]">Até 100 produtos por pesquisa e 240 etiquetas por PDF. Ajuste a escala da impressora para 100% ao imprimir.</p>
      <div className="overflow-x-auto rounded-2xl border border-[#dce5f1] bg-white"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Selecionar</th><th className="p-3">Produto</th><th className="p-3">Preço</th><th className="p-3">Quantidade</th></tr></thead><tbody>{(data??[]).map(row=><tr key={row.id} className="border-t"><td className="p-3"><input type="checkbox" name="product" value={row.id} defaultChecked={product===row.id} aria-label={`Selecionar ${row.name}`}/></td><td className="p-3"><strong>{row.name}</strong><small className="block text-[#61728a]">{row.sku||'Sem SKU'} · {row.barcode||'Sem GTIN'}</small></td><td className="p-3 font-bold">{formatMoney(row.sale_price_cents)}</td><td className="p-3"><input name={`quantity:${row.id}`} type="number" min="1" max="100" defaultValue="1" aria-label={`Quantidade de etiquetas de ${row.name}`} className="w-20 rounded-lg border border-[#cbd6e5] p-2"/></td></tr>)}</tbody></table>{!data?.length&&<p className="p-5 text-sm text-[#61728a]">Nenhum produto encontrado nesta filial.</p>}</div>
      <button className="rounded-xl bg-[#075bc5] px-6 py-3 text-sm font-bold text-white">Abrir prévia em PDF</button>
    </form>
    <p className="text-xs text-[#61728a]">A geração do PDF foi testada localmente. A impressão em equipamento convencional ou térmico ainda exige homologação física.</p>
  </main>;
}
