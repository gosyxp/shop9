import {InboxImport} from '@/components/inbox-import';
import {demoEnabled} from '@/lib/demo-enabled';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getScope} from '@/lib/scope';
import {formatMoney} from '@/lib/money';

export const metadata={title:'Caixa DF-e · simulação local'};
export default async function FiscalInbox({params}:{params:Promise<{companyId:string;branchId:string}>}){
 const {companyId,branchId}=await params,{supabase,membership}=await getScope(companyId,branchId);
 if(!['owner','admin','manager'].includes(membership.role))notFound();
 const [{data:checkpoint,error:checkpointError},{data:documents,error:documentsError}]=await Promise.all([
  supabase.from('fiscal_dfe_checkpoints').select('ult_nsu,max_nsu,last_status,next_poll_at,updated_at')
   .eq('company_id',companyId).eq('branch_id',branchId).eq('environment','synthetic').maybeSingle(),
  supabase.from('fiscal_dfe_inbox').select('id,nsu,schema_name,sha256,source,received_at,supplier_name,supplier_cnpj,issued_at,document_number,series,access_key,total_cents,availability,import_state')
   .eq('company_id',companyId).eq('branch_id',branchId).eq('environment','synthetic')
   .order('received_at',{ascending:false}).limit(100),
 ]);
 if(checkpointError||documentsError)throw new Error('Caixa DF-e indisponível.');
 const keys=(documents??[]).map(d=>d.access_key).filter(Boolean);
 const links=keys.length?await supabase.from('nfe_imports').select('id,access_key,status').eq('company_id',companyId).eq('branch_id',branchId).in('access_key',keys):null;
 if(links?.error)throw Error('Não foi possível conferir o histórico de entradas.');
 const imports=new Map<string,{id:string;status:string}>((links?.data??[]).map(d=>[d.access_key,d]));
 const base=`/app/${companyId}/${branchId}`;
 return <main className="space-y-5 pb-10 text-[#0b1b34]">
  <Link href={`${base}/fiscal`} className="text-sm font-bold text-[#075bc5]">← Central fiscal</Link>
  <header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Nota Inteligente Pro · laboratório</p>
   <h1 className="mt-1 text-3xl font-bold">Caixa de entrada DF-e</h1>
   <p className="mt-2 text-sm text-[#61728a]">Somente respostas controladas nesta demonstração. Nenhum documento foi consultado na SEFAZ.</p></header>
  <section className="grid gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950 md:grid-cols-3">
   <p><strong>Último NSU</strong><br/>{checkpoint?.ult_nsu??'Não iniciado'}</p>
   <p><strong>Maior NSU informado</strong><br/>{checkpoint?.max_nsu??'Não iniciado'}</p>
   <p><strong>Próxima consulta</strong><br/>{checkpoint?.next_poll_at?new Date(checkpoint.next_poll_at).toLocaleString('pt-BR'):'Sem consulta agendada'}</p>
  </section>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="text-xl font-bold">Documentos de ensaio</h2>
   <p className="mb-4 mt-1 text-sm text-[#61728a]">Baixe o XML sintético para conferência e importe pela tela de entrada fiscal quando aplicável. Resumos DF-e não equivalem ao XML completo da nota.</p>
   <div className="overflow-x-auto"><table className="w-full min-w-[1150px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Fornecedor / CNPJ</th><th className="p-3">Emissão</th><th className="p-3">Número / série</th><th className="p-3">Chave / NSU</th><th className="p-3">Valor</th><th className="p-3">Disponibilidade</th><th className="p-3">Importação</th><th className="p-3">Ação</th></tr></thead>
   <tbody>{(documents??[]).map(doc=><tr key={doc.id} className="border-t"><td className="p-3"><strong className="block">{doc.supplier_name??'Não identificado'}</strong><small>{doc.supplier_cnpj??'CNPJ não informado'}</small></td><td className="p-3">{doc.issued_at?new Date(doc.issued_at).toLocaleString('pt-BR'):'—'}</td><td className="p-3">{doc.document_number??'—'} / {doc.series??'—'}</td><td className="p-3 font-mono text-xs"><span className="block">{doc.access_key??'Chave não disponível'}</span><span>NSU {doc.nsu}</span></td><td className="p-3 font-bold">{doc.total_cents===null?'—':formatMoney(doc.total_cents)}</td><td className="p-3">{doc.availability==='summary_only'?'Somente resumo':doc.availability==='xml_available'?'XML disponível':'Pendente'}</td><td className="p-3">{imports.has(doc.access_key)?(imports.get(doc.access_key)?.status==='imported'?'Recebido':'Em conferência'):doc.import_state==='not_imported'?'Não importado':doc.import_state==='duplicate'?'Duplicado':'Importado'}</td><td className="p-3">{imports.has(doc.access_key)?<Link className="mb-2 block font-bold text-blue-700" href={`${base}/nfe-imports/${imports.get(doc.access_key)!.id}`}>Ver entrada</Link>:demoEnabled()&&doc.availability==='xml_available'?<InboxImport company={companyId} branch={branchId} doc={doc.id}/>:null}<a href={`${base}/fiscal/inbox/${doc.id}/xml`} className="font-bold text-[#075bc5]">Baixar XML</a><small className="mt-1 block font-mono text-[10px]">SHA-256 {doc.sha256.slice(0,12)}…</small></td></tr>)}</tbody></table></div>
   {!documents?.length&&<p className="py-5 text-sm text-[#61728a]">Nenhuma resposta DF-e controlada foi importada.</p>}
  </section>
  <Link href={`${base}/nfe-imports`} className="inline-flex rounded-lg bg-[#075bc5] px-4 py-2 text-sm font-bold text-white">Abrir importação de XML</Link>
 </main>;
}
