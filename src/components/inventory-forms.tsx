'use client';

import { useActionState } from 'react';
import { inventoryAction, type StockState } from '@/app/stock-actions';

type Scope={companyId:string;branchId:string;countId?:string};
const field='h-10 min-w-0 rounded-lg border border-[#bdcde1] px-3 text-sm';
const button='min-h-10 rounded-lg bg-[#005db8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

function Fields({companyId,branchId,countId}:Scope){
  return <>
    <input type="hidden" name="company_id" value={companyId}/>
    <input type="hidden" name="branch_id" value={branchId}/>
    {countId&&<input type="hidden" name="count_id" value={countId}/>}
  </>;
}

function Feedback({state}:{state:StockState}){
  if(state.error)return <p role="alert" className="w-full text-sm font-semibold text-[#b42318]">{state.error}</p>;
  return state.message?<p role="status" className="text-xs font-semibold text-[#047857]">{state.message}</p>:null;
}

export function StartInventory(props:Scope){
  const [state,action,pending]=useActionState(inventoryAction,{});
  return <form action={action} className="tr-card mt-6 flex flex-wrap items-end gap-4 rounded-2xl border border-[#e3e9f1] bg-white p-5">
    <Fields {...props}/>
    <input type="hidden" name="intent" value="open"/>
    <label className="grid min-w-48 flex-1 gap-2 text-sm font-semibold">Nome da contagem
      <input name="title" required minLength={2} maxLength={120} placeholder="Ex. Contagem semanal" className={field}/>
    </label>
    <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" name="blind" defaultChecked/>Contagem cega</label>
    <button disabled={pending} className={button}>Abrir contagem</button>
    <Feedback state={state}/>
  </form>;
}

export function InventoryLineForm(props:Scope&{lineId:string;name:string;counted:boolean}){
  const [state,action,pending]=useActionState(inventoryAction,{});
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <Fields {...props}/>
    <input type="hidden" name="intent" value="count"/>
    <input type="hidden" name="line_id" value={props.lineId}/>
    <input name="quantity" inputMode="decimal" pattern="[0-9]{1,14}([.,][0-9]{1,4})?" placeholder="Qtd."
      required aria-label={`Contagem de ${props.name}`} className={`${field} w-28`}/>
    <select name="second" aria-label="Etapa da contagem" className={field}>
      <option value="false">1ª</option><option disabled={!props.counted} value="true">2ª</option>
    </select>
    <button className={button} disabled={pending}>Salvar</button>
    <Feedback state={state}/>
  </form>;
}

export function FinishInventory(props:Scope&{ready:boolean}){
  const [state,action,pending]=useActionState(inventoryAction,{});
  return <div className="mt-5 space-y-4 border-t border-[#e3e9f1] pt-5">
    <form action={action}>
      <Fields {...props}/><input type="hidden" name="intent" value="approve"/>
      <button disabled={!props.ready||pending} className={button}>Aprovar e ajustar divergências</button>
    </form>
    <Feedback state={state}/>
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-[#a63221]">Cancelar ou reiniciar a contagem</summary>
      <p className="my-3 text-sm">A contagem cancelada fica no histórico. Reabrir inicia uma nova contagem com os saldos atuais, sem copiar os valores digitados.</p>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <Fields {...props}/>
        <label className="grid min-w-48 flex-1 gap-2 text-sm font-semibold">Motivo do cancelamento
          <input name="reason" required minLength={3} maxLength={500} className={field}/>
        </label>
        <button disabled={pending} name="intent" value="cancel" className="min-h-10 rounded-lg border border-[#a63221] px-3 text-sm font-semibold text-[#a63221]">Cancelar contagem</button>
        <button disabled={pending} name="intent" value="reopen" className={button}>Cancelar e reabrir</button>
      </form>
    </details>
  </div>;
}
