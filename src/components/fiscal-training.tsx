'use client';
import Link from 'next/link';
import {useActionState,useEffect,useState} from 'react';
import {FileDown,FileCheck,ShieldAlert} from 'lucide-react';
import {simulateFiscalStep,type TrainingResponse} from '@/app/fiscal-training-actions';
import {fiscalStatus,type TrainingEvent} from '@/lib/fiscal-training';

export function FiscalTraining({company,branch,draft,events}:{company:string;branch:string;draft:string;events:TrainingEvent[]}){
  const [state,action,saving]=useActionState<TrainingResponse,FormData>(simulateFiscalStep,{});
  const [key,setKey]=useState('');
  const last=events.at(-1),status=last?.result;
  const file=`/app/${company}/${branch}/fiscal/${draft}/exercise`;
  const approved=status==='approved',cancelled=status==='cancelled',rejected=status==='rejected';
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()))},[last?.step]);
  return <section className="rounded-2xl border border-blue-200 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="mb-1 text-xs font-bold uppercase tracking-widest text-blue-700">Treinamento · sem valor fiscal</p>
        <h2 className="text-xl font-bold">{status?fiscalStatus[status]:'Simular emissão'}</h2></div>
      {last&&<div className="flex flex-wrap gap-4 text-sm font-semibold text-blue-700">
        <Link className="flex gap-1" href={file+'?format=pdf'}><FileDown size={18}/> PDF do exercício</Link>
        <Link className="flex gap-1" href={file+'?format=xml'}><FileDown size={18}/> XML de treino</Link></div>}
    </div>
    <p className="mt-2 text-sm text-slate-600">O exercício usa a numeração de ensaio da filial. Nenhum dado é enviado à SEFAZ.
      O cancelamento da simulação preserva a venda, o caixa e o estoque.</p>
    {rejected&&<div className="mt-4 flex items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><ShieldAlert size={20}/>
      Rejeição de ensaio por cadastro incompleto. Confira os dados do produto, descreva o ajuste e reenvie.</div>}
    {status==='contingency'&&<p className="mt-3 text-sm text-amber-900">O exercício aguarda reenvio. Retome quando simular a volta da conexão.</p>}
    {!cancelled&&<form action={action} className="mt-4 space-y-3" key={last?.step??0}>
      {Object.entries({company,branch,draft,step:last?.step??0,key}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
      <label className="block text-sm font-semibold">{approved?'Justificativa para cancelar (mínimo de 15 caracteres)':rejected?'Ajuste feito (mínimo de 5 caracteres)':'Observação do exercício (opcional)'}
        <input className="mt-2 block w-full rounded-lg border border-slate-300 p-3 font-normal" name="note" maxLength={250} required={approved||rejected} minLength={approved?15:rejected?5:0}/></label>
      <div className="flex flex-wrap gap-3 text-sm font-bold">
        {approved?<button name="result" value="cancelled" disabled={!key||saving} className="rounded-lg bg-red-700 px-4 py-3 text-white">Simular cancelamento</button>:<>
          <button name="result" value="approved" disabled={!key||saving} className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-3 text-white">
            <FileCheck size={18}/>{status?'Reenviar e simular autorização':'Simular autorização'}</button>
          <button name="result" value="rejected" disabled={!key||saving} className="rounded-lg border border-slate-300 px-4 py-3">Simular rejeição</button>
          {status!=='contingency'&&<button name="result" value="contingency" disabled={!key||saving} className="rounded-lg border border-slate-300 px-4 py-3">Entrar em contingência</button>}
        </>}
      </div>
    </form>}
    {state.error&&<p className="mt-3 text-sm font-bold text-red-700" role="alert">{state.error}</p>}
    {state.success&&<p className="mt-3 text-sm text-emerald-700" role="status">{state.success}</p>}
    {events.length>0&&<ol className="mt-4 space-y-2">{events.map(e=><li key={e.id} className="border-t border-slate-200 pt-2 text-sm">
      <b>{e.step} · {fiscalStatus[e.result]}</b> · {new Date(e.created_at).toLocaleString('pt-BR')}
      {e.note&&<p className="break-words text-slate-600">{e.note}</p>}
    </li>)}</ol>}
  </section>;
}
