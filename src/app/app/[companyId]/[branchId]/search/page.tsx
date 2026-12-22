import Link from 'next/link';
import {z} from 'zod';
import {Search} from 'lucide-react';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {formatMoney} from '@/lib/money';
import {makeQuery} from '@/lib/desk';
import {resultPath,searchLabels,shortcuts,type Results,type SearchKind} from '@/lib/workspace';
import {SavedFilters} from '@/components/operations/saved-filters';
import '../finance/control/control.css';
import '@/components/operations/operations.css';

export const metadata={title:'Busca geral'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Record<string,string|undefined>>};
const normalized=(s:string)=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();

export default async function SearchPage({params,searchParams}:Props){
  const {companyId:co,branchId:br}=await params;
  const {supabase,user,membership,branch}=await getScope(co,br);
  const manager=['owner','admin','manager'].includes(membership.role);
  const raw=await searchParams,base='/app/'+co+'/'+br,path=base+'/search';
  const q=z.string().trim().max(120).catch('').parse(raw.q);
  const group=z.string().refine(g=>Object.hasOwn(searchLabels,g)).catch('').parse(raw.group);
  const page=group?z.coerce.number().int().min(1).max(100000).catch(1).parse(raw.page):1;
  let rows:Results={};
  if(q){
    const result=await supabase.rpc('workspace_search',{p_company_id:co,p_branch_id:br,p_query:q,p_group:group,p_page:page});
    if(result.error||!result.data)throw Error('A busca não pôde ser concluída.');
    rows=result.data as Results;
  }
  const modules=group?[]:shortcuts(membership.role,demoEnabled()).filter(m=>normalized(m.label).includes(normalized(q)));
  const groups=(Object.keys(searchLabels) as SearchKind[]).filter(k=>rows[k]?.count);
  const href=(g:string,n=1)=>path+makeQuery({q,group:g,page:n});
  return <main className="tr-control-ledger ops" data-desk="search">
    <header><div><h1>Busca geral</h1><p>{branch.name} · Registros e funções disponíveis para seu perfil</p></div>
      <Link className="hub-link" href={base+'/overview'}>Meu painel</Link></header>
    <section className="hub-panel">
      <form method="get" action={path} className="hub-row">
        <label className="ops-grow">Pesquisar na filial<input key={q} name="q" type="search" defaultValue={q} required maxLength={120}
          placeholder={manager?'Ex. SKU, telefone, conta, lote ou NF-e':'Nome, função ou código'}/></label>
        <button><Search size={17}/> Buscar</button>
      </form>
      {q&&<div className="hub-head"><SavedFilters scope={{employee:user.id,co,br}} path={path} query={makeQuery({q,group})}/>
        <Link className="hub-link" href={group?href(''):path}>{group?'Mostrar todos os grupos':'Limpar busca'}</Link></div>}
      {modules.length>0&&<><h2>Funções</h2><div className="ops-chips">{modules.map(m=>
        <Link className="hub-link" key={m.slug} href={base+'/'+m.slug}>{m.label}</Link>)}</div></>}
      {q&&!modules.length&&!groups.length&&<p>Nenhum resultado para “{q}”. Tente uma parte do nome ou do código.</p>}
    </section>
    {groups.map(k=>{
      const {items,count}=rows[k]!;
      return <section className="hub-panel" key={k}>
        <div className="hub-head"><h2>{searchLabels[k]} · {count}</h2>
          {!group&&count>items.length&&<Link className="hub-link" href={href(k)}>Ver os {count} resultados</Link>}</div>
        {items.map(r=><article key={r.id} className="hub-head ops-hit">
          <div><Link className="hub-link" href={base+'/'+resultPath(k,r,manager)}>{r.title}</Link>
            <small>{r.detail}</small></div>
          <div className="ops-chips">{r.amount!=null&&<strong>{formatMoney(r.amount)}</strong>}
            {manager&&k==='product'&&<Link className="hub-link" href={base+'/stock/desk?q='+encodeURIComponent(r.title.slice(0,120))}>Estoque</Link>}</div>
        </article>)}
        {group&&<nav className="hub-head" aria-label="Páginas de resultados">
          {page>1&&<Link href={href(k,page-1)}>Anterior</Link>}<small>Página {page} de {Math.ceil(count/30)}</small>
          {page*30<count&&<Link href={href(k,page+1)}>Próxima</Link>}
        </nav>}
      </section>;
    })}
  </main>;
}
