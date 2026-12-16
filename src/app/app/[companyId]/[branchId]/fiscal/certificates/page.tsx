import Link from 'next/link';
import { notFound } from 'next/navigation';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { CreateTestCertificate, ImportTestCertificate, CertificateTestActions } from '@/components/fiscal-test-certificate-forms';

export const metadata={title:'Certificate Center · laboratório'};
type Cert={id:string;thumbprint:string;subject:string;issuer:string;not_before:string;not_after:string;active:boolean;test_only:boolean;created_at:string};
export default async function CertificateCenter({params}:{params:Promise<{companyId:string;branchId:string}>}){
 const {companyId,branchId}=await params,{supabase,membership}=await getScope(companyId,branchId);
 if(!['owner','admin','manager'].includes(membership.role))notFound();
 const [certificates,events]=await Promise.all([
  supabase.from('fiscal_test_certificates').select('id,thumbprint,subject,issuer,not_before,not_after,active,test_only,created_at').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}),
  supabase.from('fiscal_test_certificate_events').select('id,certificate_id,kind,result,created_at').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(30),
 ]);
 if(certificates.error||events.error)throw new Error('Certificate Center indisponível. Verifique a migração R20.1.');
 const certs=(certificates.data??[]) as Cert[];
 return <main className="space-y-6 pb-10 text-[#0b1b34]"><Link href={`/app/${companyId}/${branchId}/fiscal`} className="text-sm font-bold text-[#075bc5]">← Central fiscal</Link><header className="flex items-center gap-4"><span className="grid size-14 place-items-center rounded-2xl bg-[#eaf2ff] text-[#075bc5]"><KeyRound size={28}/></span><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Fiscal Intelligence Master · R20.1</p><h1 className="text-3xl font-bold">Certificate Center</h1><p className="text-sm text-[#61728a]">Laboratório local de certificados sintéticos e assinatura verificável.</p></div></header>
  <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950"><div className="flex gap-3"><ShieldAlert className="shrink-0"/><div><h2 className="font-bold">Somente ensaio local</h2><p className="mt-1 text-sm">Este módulo rejeita certificados reais e não transmite XML à SEFAZ. A proteção DPAPI usa a conta Windows que executa o servidor; operação como serviço exigirá validação específica da identidade e permissões. A assinatura produz apenas um documento de teste interno.</p></div></div></section>
  <div className="grid gap-4 xl:grid-cols-2"><CreateTestCertificate companyId={companyId} branchId={branchId}/><ImportTestCertificate companyId={companyId} branchId={branchId}/></div>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-4 text-xl font-bold">Certificados cadastrados</h2><div className="space-y-3">{certs.map(cert=><article key={cert.id} className="rounded-xl border border-[#dce5f1] p-4"><div className="flex flex-wrap justify-between gap-3"><div><strong className="block">{cert.subject}</strong><small className="text-[#61728a]">Emissor: {cert.issuer}</small><small className="mt-1 block font-mono text-[#61728a]">SHA-1 thumbprint: {cert.thumbprint}</small></div><span className={`h-fit rounded-full px-3 py-1 text-xs font-bold ${cert.active?'bg-emerald-100 text-emerald-800':'bg-slate-100 text-slate-600'}`}>{cert.active?'Teste ativo':'Desativado'}</span></div><div className="my-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-[#61728a]"><span>Válido de {new Date(cert.not_before).toLocaleDateString('pt-BR')} até {new Date(cert.not_after).toLocaleDateString('pt-BR')}</span><span>Instalado em {new Date(cert.created_at).toLocaleString('pt-BR')}</span></div><CertificateTestActions companyId={companyId} branchId={branchId} certificateId={cert.id} active={cert.active}/></article>)}{!certs.length&&<p className="text-sm text-[#61728a]">Nenhum certificado sintético cadastrado nesta filial.</p>}</div></section>
  <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-3 text-xl font-bold">Trilha administrativa</h2><div className="space-y-1 text-sm">{(events.data??[]).map(event=><p key={event.id} className="border-b py-2">{new Date(event.created_at).toLocaleString('pt-BR')} · {event.kind==='installed'?'Instalado':event.kind==='deactivated'?'Desativado':'Assinatura de teste'} · {event.result==='ok'?'Concluído':'Falhou'}</p>)}{!events.data?.length&&<p className="text-[#61728a]">Sem eventos de certificado.</p>}</div></section>
 </main>;
}
