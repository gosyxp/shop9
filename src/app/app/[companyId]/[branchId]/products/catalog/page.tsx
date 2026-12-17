import Link from 'next/link';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {CatalogManager,type CatalogItem} from '@/components/catalog-manager';
import '../../finance/control/control.css';

export const metadata={title:'Grade e preços'};
type Input={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{q?:string;id?:string;page?:string}>};
export default async function CatalogPage({params,searchParams}:Input){
  const {companyId:co,branchId:br}=await params,{supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const f=await searchParams,q=z.string().trim().max(120).catch('').parse(f.q);
  const base=`/app/${co}/${br}/products`,page=z.coerce.number().int().min(1).max(3000).catch(1).parse(f.page);
  const search=await supabase.rpc('search_products',{p_company_id:co,p_branch_id:br,p_query:q,p_limit:30,p_offset:(page-1)*30});
  if(search.error)throw Error('Pesquisa de produtos indisponível.');
  const options=(search.data??[]) as {id:string;name:string;sku:string|null}[];
  const id=z.uuid().safeParse(f.id).success?f.id:options[0]?.id;
  const fields='id,name,kind,unit,sku,sale_price_cents,wholesale_price_cents,wholesale_from,similar_group,scale_plu,variant_parent,variant_color,variant_size';
  const scoped=()=>supabase.from('products').select(fields).eq('company_id',co).eq('branch_id',br).eq('active',true);
  const selected=id?await scoped().eq('id',id).maybeSingle():null;
  if(selected?.error)throw Error('Confira o cadastro do produto.');
  const product=selected?.data as CatalogItem|undefined;
  const root=product?.variant_parent??product?.id;
  const variants=root?await scoped().eq('variant_parent',root).order('variant_color').order('variant_size').limit(1000):null;
  const siblings=product?await supabase.rpc('catalog_selection',{p_company_id:co,p_branch_id:br,p_source:product.id,p_filter:'similar'}):null;
  const list=(variants?.data??[]) as CatalogItem[];
  const quantities=list.length?await supabase.from('stock_balances').select('product_id,quantity')
    .eq('company_id',co).eq('branch_id',br).in('product_id',list.map(i=>i.id)):null;
  if(variants?.error||quantities?.error||siblings?.error)throw Error('Não foi possível carregar os saldos e os produtos relacionados.');
  const balance=new Map<string,number>();
  for(const row of quantities?.data??[])balance.set(row.product_id,(balance.get(row.product_id)??0)+Number(row.quantity));
  const change=(page:number)=>base+'/catalog?'+new URLSearchParams({q,page:String(page)});
  return <main className="tr-control-ledger">
    <header><div><Link href={base} className="hub-link">Produtos</Link>
      <h1>Grade e preços</h1><p>Escolha um produto para configurar preços, similares, balança ou variações.</p></div>
      <Link className="hub-link" href={base+'/labels'}>Imprimir etiquetas →</Link></header>
    <section className="hub-panel">
      <div className="hub-row">
        <form className="hub-row" method="get"><label>Localizar produto<input name="q" type="search" placeholder="Nome ou código" defaultValue={q} maxLength={120}/></label>
          <button>Pesquisar</button></form>
        {options.length>0&&<form className="hub-row" method="get">
          <input type="hidden" name="q" value={q}/><input type="hidden" name="page" value={page}/>
          <label>Produto<select key={q+page+id} name="id" defaultValue={id} className="max-w-96">
            {product&&!options.some(i=>i.id===id)&&<option value={id}>{product.name}</option>}
            {options.map(i=><option key={i.id} value={i.id}>{i.name} · {i.sku??i.id.slice(0,8)}</option>)}
          </select></label><button className="secondary">Abrir produto</button></form>}
      </div>
      <nav className="hub-row">{page>1&&<Link href={change(page-1)}>Voltar</Link>}
        {options.length===30&&<Link href={change(page+1)}>Ver mais produtos</Link>}</nav>
      {!product&&<p>Produto indisponível. Confira o nome, o código ou a filial.</p>}
    </section>
    {product&&<CatalogManager key={product.id} base={base} company={co} branch={br} item={product}
      related={siblings?.data??[]} variants={list.map(v=>({...v,stock:balance.get(v.id)??0}))}/>}
  </main>;
}
