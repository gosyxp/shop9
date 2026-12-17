'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { stageNfeImport, type NfeState } from '@/app/nfe-actions';

export function NfeUploadForm({companyId,branchId}:{companyId:string;branchId:string}){
  const [state,action,pending]=useActionState(stageNfeImport,{} as NfeState);
  const router=useRouter();
  useEffect(()=>{if(state.id)router.push(`/app/${companyId}/${branchId}/nfe-imports/${state.id}`);},[state.id,router,companyId,branchId]);
  return <form action={action} className="rounded-2xl border border-[#dce5f1] bg-white p-6 shadow-sm">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <h2 className="text-lg font-bold text-[#0b1b34]">Preparar XML de entrada</h2>
    <p className="mt-1 text-sm text-[#61728a]">O arquivo é lido no servidor local. Nesta etapa o estoque e o financeiro não mudam.</p>
    <p className="mt-2 text-sm text-[#61728a]">Confira o CNPJ ou CPF do destinatário no <Link className="font-semibold underline" href={`/app/${companyId}/${branchId}/fiscal`}>cadastro fiscal da filial</Link> antes de importar.</p>
    <label className="mt-5 block text-sm font-semibold">Arquivo XML NF-e<input required name="file" type="file" accept=".xml,text/xml,application/xml" className="mt-2 block w-full rounded-xl border border-[#cbd6e5] p-3"/></label>
    {state.error&&<p role="alert" className="mt-3 text-sm font-semibold text-[#b42318]">{state.error}</p>}
    <button disabled={pending} className="mt-5 rounded-xl bg-[#075bc5] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{pending?'Lendo XML…':'Conferir produtos e valores'}</button>
  </form>;
}
