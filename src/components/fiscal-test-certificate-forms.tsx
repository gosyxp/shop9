'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createFiscalTestCertificate, importFiscalTestCertificate, signFiscalTestDocument, deactivateFiscalTestCertificate, type CertificateState } from '@/app/fiscal-certificate-actions';

const button='rounded-xl bg-[#075bc5] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50';
function Scope({companyId,branchId,certificateId}:{companyId:string;branchId:string;certificateId?:string}){
 return <><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>{certificateId&&<input type="hidden" name="certificate_id" value={certificateId}/>}</>;
}
function Feedback({state}:{state:CertificateState}){return <>{state.error&&<p role="alert" className="mt-3 text-sm font-semibold text-[#b42318]">{state.error}</p>}{state.success&&<p role="status" className="mt-3 text-sm font-semibold text-[#047a45]">{state.success}</p>}</>;}
function useRefresh(success?:string){const router=useRouter();useEffect(()=>{if(success)router.refresh();},[success,router]);}
export function CreateTestCertificate({companyId,branchId}:{companyId:string;branchId:string}){
 const [state,action,pending]=useActionState(createFiscalTestCertificate,{});useRefresh(state.success);
 return <form action={action} className="rounded-2xl border border-[#dce5f1] bg-white p-5"><Scope companyId={companyId} branchId={branchId}/><h2 className="text-lg font-bold">Gerar certificado sintético</h2><p className="mt-1 text-sm text-[#61728a]">Cria um certificado autoassinado com validade de 30 dias, exclusivo do laboratório local. A chave fica protegida por DPAPI no servidor.</p><button disabled={pending} className={`${button} mt-4`}>{pending?'Gerando...':'Criar certificado de teste'}</button><Feedback state={state}/></form>;
}
export function ImportTestCertificate({companyId,branchId}:{companyId:string;branchId:string}){
 const [state,action,pending]=useActionState(importFiscalTestCertificate,{});useRefresh(state.success);
 return <form action={action} autoComplete="off" className="rounded-2xl border border-[#dce5f1] bg-white p-5"><Scope companyId={companyId} branchId={branchId}/><h2 className="text-lg font-bold">Importar PFX/P12 de teste</h2><p className="mt-1 text-sm text-[#61728a]">Aceita somente certificado autoassinado identificado como TR CONTROL TEST ONLY. Não envie um certificado real nesta demonstração.</p><label className="mt-4 block text-xs font-semibold">Arquivo de teste<input required name="file" type="file" accept=".pfx,.p12" className="mt-1 block w-full rounded-lg border border-[#cdd9e9] p-2 text-sm"/></label><label className="mt-3 block text-xs font-semibold">Senha do PFX de teste<input name="password" type="password" maxLength={256} autoComplete="off" className="mt-1 block w-full rounded-lg border border-[#cdd9e9] p-2 text-sm"/></label><button disabled={pending} className={`${button} mt-4`}>{pending?'Validando...':'Validar e proteger teste'}</button><Feedback state={state}/></form>;
}
export function CertificateTestActions({companyId,branchId,certificateId,active}:{companyId:string;branchId:string;certificateId:string;active:boolean}){
 const [signState,signAction,signPending]=useActionState(signFiscalTestDocument,{});
 const [offState,offAction,offPending]=useActionState(deactivateFiscalTestCertificate,{});useRefresh(signState.success??offState.success);
 return <div className="flex flex-wrap gap-3">{active&&<form action={signAction}><Scope companyId={companyId} branchId={branchId} certificateId={certificateId}/><button disabled={signPending} className={button}>{signPending?'Assinando...':'Testar assinatura local'}</button><Feedback state={signState}/></form>}{active&&<form action={offAction}><Scope companyId={companyId} branchId={branchId} certificateId={certificateId}/><button disabled={offPending} className="rounded-xl border border-red-300 px-4 py-2.5 text-sm font-bold text-red-700 disabled:opacity-50">{offPending?'Desativando...':'Desativar teste'}</button><Feedback state={offState}/></form>}</div>;
}
