'use client';
import {useActionState,useEffect} from 'react';
import {useRouter} from 'next/navigation';
import {stageInboxDocument,type NfeState} from '@/app/nfe-actions';
export function InboxImport({company,branch,doc}:{company:string;branch:string;doc:string}){
  const [state,action,pending]=useActionState<NfeState,FormData>(stageInboxDocument,{});
  const router=useRouter();
  useEffect(()=>{if(state.id)router.push(`/app/${company}/${branch}/nfe-imports/${state.id}`)},[state.id,router,company,branch]);
  return <form action={action} className="mb-3">
    {Object.entries({company_id:company,branch_id:branch,doc}).map(([k,v])=><input type="hidden" key={k} name={k} value={v}/>)}
    <button className="rounded-lg bg-blue-700 px-3 py-2 font-bold text-white" disabled={pending}>Conferir entrada</button>
    {state.error&&<p role="alert" className="text-sm text-red-700">{state.error}</p>}
  </form>;
}
