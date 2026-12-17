'use client';

import { useActionState, useEffect, useState } from 'react';
import { cashAction, type CashState } from '@/app/pos-actions';
import { formatMoney } from '@/lib/money';

export type CashSession={
  id:string;register_name:string;operator_id:string;status:string;opening_cents:number;
  expected_cents:number|null;counted_cents:number|null;variance_cents:number|null;
  opened_at:string;closed_at:string|null;
};
export type CashBreakdown={session_id:string;operator_id:string;opening_cents:number;sale_cash_cents:number;supply_cents:number;withdrawal_cents:number;refund_cents:number;expected_cents:number;movement_count:number};
const initial:CashState={};

function CashForm({companyId,branchId,intent,sessionId,manager}:{
  companyId:string;branchId:string;intent:'open'|'supply'|'withdrawal'|'close';sessionId?:string;manager:boolean;
}){
  const [key,setKey]=useState('');
  const [waiting,setWaiting]=useState(false);
  useEffect(()=>{
    if(intent!=='close'||!sessionId)return;
    function changed(e:Event){
      const sessions=(e as CustomEvent<string[]>).detail;
      setWaiting(!!sessionId&&sessions.includes(sessionId));
    }
    window.addEventListener('tr-cash-pending',changed);
    return ()=>window.removeEventListener('tr-cash-pending',changed);
  },[intent,sessionId]);
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  const [state,action,pending]=useActionState(async (previous:CashState,form:FormData)=>{
    const result=await cashAction(previous,form);
    // Retries keep their key. Two successful withdrawals may have identical messages.
    if(result.message)setKey(crypto.randomUUID());
    return result;
  },initial);
  if((intent==='supply'||intent==='withdrawal')&&!manager)return null;
  const title={open:'Abrir caixa',supply:'Suprimento',withdrawal:'Sangria',close:'Fechar caixa'}[intent];
  return <form action={action} className="grid gap-3 rounded-xl border border-[#e3e9f1] p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="intent" value={intent}/><input type="hidden" name="session_id" value={sessionId??''}/>
    <input type="hidden" name="request_key" value={key}/>
    {intent==='open'&&<label className="text-xs font-semibold">Nome do caixa<input name="register_name" required minLength={2} maxLength={80} placeholder="Ex.: Caixa principal" className="mt-2 h-10 w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 text-sm"/></label>}
    <label className="text-xs font-semibold">{intent==='close'?'Dinheiro contado':'Valor em dinheiro'}
      <input name="amount" required inputMode="decimal" placeholder="0,00" defaultValue={intent==='open'?'0,00':undefined} className="mt-2 h-10 w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 text-sm"/>
    </label>
    {(intent==='supply'||intent==='withdrawal')&&<label className="text-xs font-semibold">Motivo<input name="reason" required minLength={3} maxLength={200} className="mt-2 h-10 w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 text-sm"/></label>}
    <button disabled={pending||!key||waiting} className="h-10 rounded-lg bg-[#0065D1] px-4 text-xs font-bold text-white disabled:opacity-50">{pending?'Registrando...':title}</button>
    {waiting&&<p role="status" className="text-sm sm:col-span-3">Sincronize as pendências deste caixa antes de fechar.</p>}
    {state.error&&<p role="alert" className="text-xs text-[#b42318] sm:col-span-3">{state.error}</p>}
    {state.message&&<p role="status" className="text-xs text-[#047857] sm:col-span-3">{state.message}</p>}
  </form>;
}

export function CashPanel({companyId,branchId,sessions,manager,breakdowns}:{
  companyId:string;branchId:string;sessions:CashSession[];manager:boolean;breakdowns:CashBreakdown[];
}){
  const open=sessions.filter(session=>session.status==='open');
  return <section className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Caixa</h2><span className="text-xs text-[#71809a]">{open.length} aberto(s)</span></div>
    <div className="mt-4"><CashForm companyId={companyId} branchId={branchId} intent="open" manager={manager}/></div>
    {open.map(session=><div key={session.id} className="mt-5 border-t border-[#e3e9f1] pt-5">
      <div className="mb-3 flex flex-wrap justify-between gap-2 text-sm"><strong>{session.register_name}</strong><span>Saldo inicial: {formatMoney(session.opening_cents)}</span></div>
      {breakdowns.find(item=>item.session_id===session.id) && <div className="mb-4 rounded-xl border border-[#b8d5fa] bg-[#eef6ff] p-4 text-sm text-[#142a49]" aria-label={`Conferência da sessão ${session.register_name}`}>
        {(() => {const value=breakdowns.find(item=>item.session_id===session.id)!;return <><strong className="block text-base">Dinheiro esperado neste caixa: {formatMoney(value.expected_cents)}</strong><p className="mt-1 text-xs">Somente movimentos desta sessão. Não inclua vendas ou dinheiro de outro caixa na contagem.</p><div className="mt-3 grid gap-2 sm:grid-cols-3 xl:grid-cols-5"><span>Abertura <b className="block">{formatMoney(value.opening_cents)}</b></span><span>Vendas em dinheiro <b className="block">{formatMoney(value.sale_cash_cents)}</b></span><span>Suprimentos <b className="block">{formatMoney(value.supply_cents)}</b></span><span>Sangrias <b className="block">− {formatMoney(value.withdrawal_cents)}</b></span><span>Devoluções <b className="block">− {formatMoney(value.refund_cents)}</b></span></div></>})()}
      </div>}
      <div className="grid gap-3 xl:grid-cols-3">
        <CashForm companyId={companyId} branchId={branchId} sessionId={session.id} intent="supply" manager={manager}/>
        <CashForm companyId={companyId} branchId={branchId} sessionId={session.id} intent="withdrawal" manager={manager}/>
        <CashForm companyId={companyId} branchId={branchId} sessionId={session.id} intent="close" manager={manager}/>
      </div>
    </div>)}
    <details className="mt-5 text-sm"><summary className="cursor-pointer font-semibold">Histórico de sessões</summary>
      <div className="mt-3 space-y-2">{sessions.map(session=><div key={session.id} className="flex flex-wrap justify-between gap-2 border-b border-[#e3e9f1] py-2">
        <span>{session.register_name} · {new Date(session.opened_at).toLocaleString('pt-BR')}</span>
        <span>{session.status==='open'?'Aberto':`Fechado · conferido ${formatMoney(session.counted_cents)} · diferença ${formatMoney(session.variance_cents)}`}</span>
      </div>)}</div>
    </details>
  </section>;
}
