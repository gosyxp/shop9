import {demoEnabled} from '@/lib/demo-enabled';
import {FiscalTraining} from '@/components/fiscal-training';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { FiscalNumberForm } from '@/components/fiscal-forms';
import { enqueueSyntheticFiscalPreparation } from '@/app/fiscal-actions';

export const metadata={title:'Rascunho fiscal · simulação'};
type Item={product_id:string;name:string;unit:string;quantity:number;unit_price_cents:number;discount_cents:number;total_cents:number};
export default async function FiscalDraftPage({params}:{params:Promise<{companyId:string;branchId:string;draftId:string}>}){
 const {companyId,branchId,draftId}=await params,{supabase,membership}=await getScope(companyId,branchId);
 if(!['owner','admin','manager'].includes(membership.role))notFound();
 const {data:draft,error}=await supabase.from('fiscal_drafts').select('id,model,environment,status,authority_status,source_sale_id,total_cents,items,created_at').eq('company_id',companyId).eq('branch_id',branchId).eq('id',draftId).maybeSingle();
 if(error||!draft)notFound();
 const demo=demoEnabled();
 const [{data:check,error:checkError},{data:events,error:eventError},{data:assignment,error:numberError},training]=await Promise.all([
  supabase.rpc('fiscal_draft_check',{p_draft_id:draftId}),
  supabase.from('fiscal_draft_events').select('id,kind,created_at').eq('company_id',companyId).eq('branch_id',branchId).eq('draft_id',draftId).order('created_at'),
  supabase.from('fiscal_number_assignments').select('series,number,reserved_at').eq('company_id',companyId).eq('branch_id',branchId).eq('draft_id',draftId).maybeSingle(),
  demo?supabase.from('fiscal_training_events').select('id,result,step,note,created_at').eq('company_id',companyId).eq('branch_id',branchId).eq('draft_id',draftId).order('step'):null,
 ]);
 if(checkError||eventError||numberError||training?.error)throw new Error('Não foi possível verificar o rascunho fiscal.');
 const issues=Array.isArray(check?.issues)?check.issues as string[]:[],items=draft.items as Item[];
 return <main className="space-y-6 pb-10 text-[#0b1b34]"><Link href={`/app/${companyId}/${branchId}/fiscal`} className="text-sm font-bold text-[#075bc5]">← Central fiscal</Link><header className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Fiscal Intelligence · simulação local</p><h1 className="mt-1 text-3xl font-bold">Rascunho {draft.model==='55'?'NF-e':'NFC-e'}</h1><p className="mt-1 text-sm text-[#61728a]">Criado em {new Date(draft.created_at).toLocaleString('pt-BR')} · venda {draft.source_sale_id.slice(0,8)}</p></div><span className="rounded-full bg-amber-100 px-4 py-2 text-xs font-bold text-amber-900">NÃO ENVIADO À SEFAZ</span></header>
  <section className="grid gap-3 md:grid-cols-4">{[['Modelo',draft.model],['Ambiente','Sintético'],['Estado','Rascunho'],['Valor da venda',formatMoney(draft.total_cents)]].map(([label,value])=><div key={label} className="rounded-xl border border-[#dce5f1] bg-white p-4"><small className="block text-[#61728a]">{label}</small><strong>{value}</strong></div>)}</section>
  {demo&&<FiscalTraining company={companyId} branch={branchId} draft={draftId} events={training?.data??[]}/>}
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-4 text-xl font-bold">Itens da venda original</h2><div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Produto</th><th className="p-3">Quantidade</th><th className="p-3">Unidade</th><th className="p-3">Preço</th><th className="p-3">Desconto</th><th className="p-3">Total</th></tr></thead><tbody>{items.map((item,index)=><tr key={item.product_id+index} className="border-t"><td className="p-3">{item.name}</td><td className="p-3">{item.quantity}</td><td className="p-3">{item.unit}</td><td className="p-3">{formatMoney(item.unit_price_cents)}</td><td className="p-3">{formatMoney(item.discount_cents)}</td><td className="p-3 font-bold">{formatMoney(item.total_cents)}</td></tr>)}</tbody></table></div><p className="mt-3 text-xs text-[#61728a]">Valores copiados da venda, sem cálculo tributário ou efeito contábil novo.</p></section>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="text-xl font-bold">Numeração de ensaio</h2><p className="mt-1 text-sm text-[#61728a]">Reserva persistente por empresa, filial, modelo e série. Não é numeração fiscal oficial.</p>{assignment?<p className="mt-3 font-bold text-[#075bc5]">Série {assignment.series} · número {assignment.number}</p>:<div className="mt-4"><FiscalNumberForm companyId={companyId} branchId={branchId} draftId={draftId}/></div>}</section>
  <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5"><h2 className="text-xl font-bold text-amber-900">Verificação de preparo</h2><p className="mt-1 text-sm text-amber-900">Esta verificação não autoriza emissão. Pendências atuais:</p><ul className="mt-3 list-inside list-disc space-y-1 text-sm text-amber-900">{issues.map(issue=><li key={issue}>{issue}</li>)}</ul><p className="mt-4 text-xs font-bold text-amber-900">{assignment?'Número de ensaio reservado;':'Sem número reservado;'} sem chave de acesso, XML fiscal completo, protocolo ou DANFE.</p></section>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="text-xl font-bold">Fila de preparação local</h2><p className="mt-1 text-sm text-[#61728a]">Registra uma tarefa durável e idempotente para ensaio. Nenhuma transmissão ou autorização é executada.</p><form action={enqueueSyntheticFiscalPreparation} className="mt-4"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="draft_id" value={draftId}/><button className="rounded-lg bg-[#075bc5] px-4 py-2 text-sm font-bold text-white">Registrar na fila sintética</button></form></section>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-3 text-xl font-bold">Trilha local</h2>{(events??[]).map(event=><p key={event.id} className="border-b py-2 text-sm">{new Date(event.created_at).toLocaleString('pt-BR')} · {event.kind==='created'?'Rascunho criado':'Verificação'}</p>)}</section>
 </main>;
}
