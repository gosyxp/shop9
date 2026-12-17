'use client';
import { useActionState, useEffect, useState } from 'react';
import { cancelSuspendedSale, returnSale, type PosState } from '@/app/pos-actions';
import { formatMoney,parseMoney } from '@/lib/money';

type Line={id:string;product_name:string;unit:string;quantity:number;returned:number;total_cents:number};
type Session={id:string;register_name:string};
export function ReturnPanel({companyId,branchId,saleId,status,lines,sessions,refunded,total,methods,demo,subtotal,electronicBalance}:{
  companyId:string;branchId:string;saleId:string;status:string;lines:Line[];sessions:Session[];refunded:number;total:number;methods:string[];electronicBalance:Record<string,number>;demo:boolean;subtotal:number;local?:boolean;
}){
  const [state,action,pending]=useActionState<PosState,FormData>(returnSale,{});
  const [cancelState,cancelAction,cancelPending]=useActionState<PosState,FormData>(cancelSuspendedSale,{});
  const [quantities,setQty]=useState<Record<string,string>>({});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>{setQty({});setKey(crypto.randomUUID())});},[state]);
  const credit=methods.includes('on_account');
  const available=[...new Set(methods.filter(m=>demo&&['pix','credit_card','debit_card'].includes(m)&&electronicBalance[m]>0))];
  const [method,selectMethod]=useState(credit?'on_account':available[0]??'cash');
  const remaining=lines.filter(line=>line.returned<line.quantity);
  const qty=(id:string)=>Number((quantities[id]||'0').replace(',','.'));
  const entire=remaining.every(line=>Math.abs(line.quantity-line.returned-qty(line.id))<0.00001);
  const prorated=remaining.reduce((s,l)=>s+l.total_cents*qty(l.id)/l.quantity,0)*total/Math.max(1,subtotal);
  const estimate=entire?total-refunded:Math.min(total-refunded,Math.floor(prorated+1e-7));
  const [edited,edit]=useState<{limit:number;amount:string}>();
  const value=edited?.limit===estimate?edited.amount:estimate>0?(estimate/100).toFixed(2).replace('.',','):'';
  const requested=parseMoney(value)??0;
  const split=available.includes(method)&&requested>electronicBalance[method]&&methods.includes('cash');
  if(status==='cancelled')return null;
  const input='mt-1 block w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 py-2 text-sm';
  if(status==='suspended')return <section className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5 print:hidden"><h2 className="font-semibold">Cancelar venda suspensa</h2><form action={cancelAction} className="mt-3 flex flex-wrap items-end gap-3"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="sale_id" value={saleId}/><label className="min-w-[250px] flex-1 text-xs">Justificativa<input name="reason" required minLength={5} maxLength={200} className={input}/></label><button disabled={cancelPending} className="rounded-lg bg-[#b42318] px-4 py-2.5 text-xs font-semibold text-white">Cancelar</button></form>{cancelState.error&&<p role="alert" className="mt-2 text-xs text-[#b42318]">{cancelState.error}</p>}{cancelState.message&&<p role="status" className="mt-2 text-xs text-[#047857]">{cancelState.message}</p>}</section>;
  return <section className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5 print:hidden">
    <h2 className="font-semibold">Troca ou devolução</h2>
    <p className="mt-2 text-sm">Saldo da venda {formatMoney(total-refunded)}. Informe as quantidades que voltam ao estoque.</p>
    <form action={action} key={key} className="mt-4 grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
      <input type="hidden" name="sale_id" value={saleId}/><input type="hidden" name="request_key" value={key}/>
      {remaining.map(line=><label key={line.id} className="text-sm">{line.product_name} · até {Number((line.quantity-line.returned).toFixed(4))} {line.unit}
        <input name={`quantity:${line.id}`} inputMode="decimal" placeholder="0" className={input}
          value={quantities[line.id]??''} onChange={e=>setQty({...quantities,[line.id]:e.target.value})}/></label>)}
      <label className="text-sm">Destino do valor<select name="refund_method" className={input} value={method} onChange={e=>selectMethod(e.target.value)}>
        {credit?<option value="on_account">Abater conta do cliente</option>:<>
          <option value="cash">Dinheiro</option><option value="voucher">Gerar vale-troca</option>
          {available.map(m=><option key={m} value={m}>Estorno de teste · {m==='pix'?'Pix':m==='credit_card'?'Crédito':'Débito'}</option>)}
        </>}
      </select></label>
      {credit&&<p className="text-sm sm:col-span-2">O valor reduz o saldo a receber. Se exceder a dívida, a diferença sai do caixa selecionado.</p>}
      {split&&<p className="text-sm font-semibold sm:col-span-2" role="status">Estorno eletrônico de {formatMoney(electronicBalance[method])} e saída de {formatMoney(requested-electronicBalance[method])} em dinheiro. Selecione o caixa para a diferença.</p>}
      {method==='cash'||credit||split?<label className="text-sm">Caixa {credit?'para eventual diferença':'aberto'}
        <select name="session_id" required={!credit} className={input}><option value="">Selecione</option>
          {sessions.map(s=><option key={s.id} value={s.id}>{s.register_name}</option>)}
        </select></label>:<input type="hidden" name="session_id" value=""/>}
      <label className="text-sm">Valor a devolver (R$)
        <input key={String(estimate)} name="refund" required inputMode="decimal" placeholder="0,00" className={input}
          value={value} onChange={event=>edit({limit:estimate,amount:event.target.value})}/></label>
      {requested>estimate&&<p className="text-sm sm:col-span-2" role="alert">Valor acima do saldo dos itens devolvidos.</p>}
      {entire&&requested<estimate&&<p className="text-sm sm:col-span-2" role="alert">Para a devolução total, informe o saldo de {formatMoney(estimate)}.</p>}
      <label className="text-sm sm:col-span-2">Justificativa<input name="reason" required minLength={5} maxLength={200} className={input}/></label>
      <div className="sm:col-span-2"><button disabled={pending||!key||!(estimate>0)||requested<=0||requested>estimate||(entire&&requested!==estimate)} className="rounded-lg bg-[#0065D1] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">
        {pending?'Registrando…':method==='voucher'?'Receber e gerar vale-troca':'Confirmar devolução'}</button></div>
      {state.error&&<p role="alert" className="text-sm text-[#b42318] sm:col-span-2">{state.error}</p>}
      {state.message&&<p role="status" className="text-sm text-[#047857]">{state.message}</p>}
    </form>
  </section>;
}
