import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getScope} from '@/lib/scope';

export const metadata={title:'Fila fiscal · ensaio local'};
type Job={id:string;draft_id:string;kind:string;state:string;environment:string;provider:string;attempts:number;created_at:string;updated_at:string};
const stateLabel:Record<string,string>={queued:'Aguardando processamento local',leased:'Em processamento local',needs_reconcile:'Requer reconciliação',validated_synthetic:'Validado em ensaio',rejected:'Recusado no ensaio',blocked:'Bloqueado'};

export default async function FiscalQueue({params}:{params:Promise<{companyId:string;branchId:string}>}){
 const {companyId,branchId}=await params,{supabase,membership}=await getScope(companyId,branchId);
 if(!['owner','admin','manager'].includes(membership.role))notFound();
 const {data,error}=await supabase.from('fiscal_execution_jobs')
  .select('id,draft_id,kind,state,environment,provider,attempts,created_at,updated_at')
  .eq('company_id',companyId).eq('branch_id',branchId).eq('environment','synthetic')
  .order('created_at',{ascending:false}).limit(100);
 if(error)throw new Error('Fila fiscal sintética indisponível.');
 const rows=(data??[]) as Job[],base=`/app/${companyId}/${branchId}/fiscal`;
 return <main className="space-y-5 pb-10 text-[#0b1b34]">
  <Link href={base} className="text-sm font-bold text-[#075bc5]">← Central fiscal</Link>
  <header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Fiscal Intelligence · laboratório</p><h1 className="mt-1 text-3xl font-bold">Fila fiscal sintética</h1><p className="mt-2 text-sm text-[#61728a]">Tarefas persistentes de preparação. Não há transmissão, consulta de protocolo ou autorização oficial.</p></header>
  <section className="grid gap-3 sm:grid-cols-3">{[['Aguardando',rows.filter(row=>row.state==='queued').length],['Reconciliar',rows.filter(row=>row.state==='needs_reconcile').length],['Ensaios concluídos',rows.filter(row=>row.state==='validated_synthetic').length]].map(([label,value])=><div key={label} className="rounded-xl border border-[#dce5f1] bg-white p-4"><small className="block text-[#61728a]">{label}</small><strong className="text-2xl">{value}</strong></div>)}</section>
  <section className="overflow-x-auto rounded-2xl border border-[#dce5f1] bg-white p-5"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Rascunho</th><th className="p-3">Operação</th><th className="p-3">Estado</th><th className="p-3">Tentativas</th><th className="p-3">Registrado</th><th className="p-3">Próxima ação</th></tr></thead><tbody>{rows.map(row=><tr key={row.id} className="border-t"><td className="p-3"><Link className="font-bold text-[#075bc5]" href={`${base}/${row.draft_id}`}>{row.draft_id.slice(0,8)}</Link></td><td className="p-3">{row.kind==='prepare'?'Preparação':'Operação bloqueada'}</td><td className="p-3">{stateLabel[row.state]??'Estado desconhecido'}</td><td className="p-3">{row.attempts}</td><td className="p-3">{new Date(row.created_at).toLocaleString('pt-BR')}</td><td className="p-3">{row.state==='needs_reconcile'?'Conferência manual necessária':row.state==='queued'?'Aguardar worker de ensaio':'Consultar trilha local'}</td></tr>)}</tbody></table>{rows.length===0&&<p className="p-5 text-sm text-[#61728a]">Nenhuma tarefa de preparação registrada. Abra um rascunho sintético para iniciar.</p>}</section>
 </main>;
}
