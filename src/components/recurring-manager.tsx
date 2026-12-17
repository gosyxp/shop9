'use client';
import { useActionState, useEffect, useState } from 'react';
import { recurringAction, type RecurringState } from '@/app/recurring-actions';
import { formatMoney } from '@/lib/money';

type Rule={kind:string|null;id:string;description:string;amount_cents:number;day_of_month:number;active:boolean;starts_on:string;ends_on:string|null};
const field='mt-1 block w-full rounded-lg border border-[#dce5ef] bg-white px-3 py-2 text-sm';
function Base({companyId,branchId,intent}:{companyId:string;branchId:string;intent:string}){
  return <><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="intent" value={intent}/></>;
}
function ToggleRule({companyId,branchId,rule}:{companyId:string;branchId:string;rule:Rule}){
  const [state,action,pending]=useActionState<RecurringState,FormData>(recurringAction,{});
  return <form action={action} className="flex flex-wrap items-center gap-2"><Base companyId={companyId} branchId={branchId} intent="toggle"/><input type="hidden" name="rule_id" value={rule.id}/><input type="hidden" name="active" value={rule.active?'false':'true'}/><button disabled={pending} className="rounded-lg border border-[#cbd5e1] px-3 py-1.5 text-xs font-semibold">{pending?'Salvando...':rule.active?'Pausar':'Reativar'}</button>{state.error&&<span role="alert" className="text-xs text-[#b42318]">{state.error}</span>}</form>;
}
export function RecurringManager({companyId,branchId,rules}:{companyId:string;branchId:string;rules:Rule[]}){
  const [createState,createAction,creating]=useActionState<RecurringState,FormData>(recurringAction,{});
  const [generateState,generateAction,generating]=useActionState<RecurringState,FormData>(recurringAction,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(createState.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[createState]);
  return <section id="recorrencias" className="tr-card scroll-mt-24 rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="text-lg font-semibold">Contas recorrentes</h2><p className="mt-1 text-xs text-[#71809a]">Cadastre a regra e gere títulos até a data escolhida. Você escolhe quando gerar. Repetir o período mantém apenas um título por mês e regra. Nos meses mais curtos, o vencimento passa para o último dia.</p>
    <form action={createAction} className="mt-4 grid gap-3 text-xs sm:grid-cols-2"><Base companyId={companyId} branchId={branchId} intent="create"/><input type="hidden" name="request_key" value={key}/>
      <label>Natureza<select name="kind" className={field}><option value="expense">A pagar</option><option value="income">A receber</option></select></label>
      <label>Descrição<input name="description" required minLength={3} maxLength={200} className={field}/></label><label>Valor mensal (R$)<input name="amount" required inputMode="decimal" className={field}/></label>
      <label>Dia do vencimento<input name="day_of_month" required type="number" min="1" max="31" className={field}/></label><label>Primeiro dia válido<input name="starts_on" required type="date" className={field}/></label>
      <label>Encerrar após (opcional)<input name="ends_on" type="date" className={field}/></label><label>Categoria<input name="category" maxLength={80} className={field}/></label>
      <label>Fornecedor ou cliente<input name="counterparty" maxLength={160} className={field}/></label><div className="flex items-end"><button disabled={creating||!key} className="rounded-lg bg-[#0065D1] px-4 py-2.5 font-semibold text-white disabled:opacity-50">{creating?'Salvando...':'Criar regra'}</button></div>
      {createState.error&&<p role="alert" className="text-[#b42318] sm:col-span-2">{createState.error}</p>}{createState.message&&<p role="status" className="text-[#047857] sm:col-span-2">{createState.message}</p>}
    </form>
    <form action={generateAction} className="mt-5 flex flex-wrap items-end gap-3 border-t border-[#edf1f6] pt-5 text-xs"><Base companyId={companyId} branchId={branchId} intent="generate"/><label>Gerar vencimentos até<input name="through" type="date" required className={field}/></label><button disabled={generating} className="rounded-lg border border-[#0065D1] px-4 py-2.5 font-semibold text-[#005DB8]">{generating?'Gerando...':'Gerar contas a pagar e a receber'}</button>{generateState.error&&<span role="alert" className="text-[#b42318]">{generateState.error}</span>}{generateState.message&&<span role="status" className="text-[#047857]">{generateState.message}</span>}</form>
    {rules.length?<div className="mt-5 divide-y divide-[#edf1f6]">{rules.map(rule=><div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><strong>{rule.kind==='income'?'A receber':'A pagar'} · {rule.description}</strong><p className="text-xs text-[#71809a]">{formatMoney(rule.amount_cents)} · dia {rule.day_of_month} · {rule.active?'Ativa':'Pausada'} · desde {String(rule.starts_on).slice(0,10).split(`-`).reverse().join(`/`)}</p></div><ToggleRule companyId={companyId} branchId={branchId} rule={rule}/></div>)}</div>:<p className="mt-5 text-sm text-[#71809a]">Nenhuma regra mensal cadastrada.</p>}
  </section>;
}
