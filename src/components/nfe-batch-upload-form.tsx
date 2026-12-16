'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { stageNfeBatch } from '@/app/nfe-actions';

export function NfeBatchUploadForm({companyId,branchId}:{companyId:string;branchId:string}){
 const [state,action,pending]=useActionState(stageNfeBatch,{});
 return <form action={action} className="rounded-2xl border border-[#dce5f1] bg-white p-6 shadow-sm">
  <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
  <h2 className="text-lg font-bold text-[#0b1b34]">Preparar múltiplos XML</h2>
  <p className="mt-1 text-sm text-[#61728a]">Até 10 arquivos, cada um com até 1 MB. Cada nota é preparada separadamente; nenhum estoque ou lançamento financeiro muda até a conferência individual.</p>
  <label className="mt-5 block text-sm font-semibold">Arquivos XML NF-e<input required multiple name="files" type="file" accept=".xml,text/xml,application/xml" className="mt-2 block w-full rounded-xl border border-[#cbd6e5] p-3"/></label>
  {state.error&&<p role="alert" className="mt-3 text-sm font-semibold text-[#b42318]">{state.error}</p>}
  {state.results&&<div className="mt-4 space-y-2" role="status">{state.results.map((result,index)=><div key={`${result.name}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#dce5f1] p-3 text-sm"><span className="break-all font-semibold">{result.name}</span>{result.id?<Link href={`/app/${companyId}/${branchId}/nfe-imports/${result.id}`} className="font-bold text-[#075bc5]">Conferir nota →</Link>:<span className="text-[#b42318]">{result.error}</span>}</div>)}</div>}
  <button disabled={pending} className="mt-5 rounded-xl bg-[#075bc5] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{pending?'Preparando XML…':'Preparar arquivos'}</button>
 </form>;
}
