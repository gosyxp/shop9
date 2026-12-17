'use client';
import Link from 'next/link';
import {useActionState,useCallback,useEffect,useState,useRef} from 'react';
import {useRouter} from 'next/navigation';
import {z} from 'zod';
import {visitAction} from '@/app/visit-actions';
import {syncCashDraft} from '@/app/contingency-actions';
import {formatMoney} from '@/lib/money';
import type {CashDraft} from '@/lib/cash-draft';
import {list,queueName,transact} from '@/lib/cash-queue';

export type Visit={id:string;name:string;customer_id:string;started_at:string;finished_at:string|null;
  purpose:'sale'|'quote'|'support';outcome:'served'|'follow_up'|'cancelled'|null};
const labels={sale:'Venda',quote:'Orçamento',support:'Pós-venda',served:'Atendido',follow_up:'Retornar',cancelled:'Cancelado'};
const date=(value:string,timeZone:string)=>new Date(value).toLocaleString('pt-BR',{timeZone,dateStyle:'short',timeStyle:'short'});
type Branch={company:string;branch:string;zone:string};
export function Visits({company,branch,zone,customers,visits,term}:Branch&{
  customers:{id:string;name:string}[];visits:Visit[];term:string
}){
  const active=visits.find(v=>v.outcome===null);
  const history=visits.filter(v=>v.outcome).slice(0,20);
  const [result,submit,busy]=useActionState(visitAction,{});
  const [key,change]=useState('');
  useEffect(()=>{queueMicrotask(()=>change(crypto.randomUUID()))},[active?.id]);
  const base=`/app/${company}/${branch}`;
  return <>
    <section className="hub-panel">
      <h2>{active?'Em atendimento':'Iniciar atendimento'}</h2>
      <p>O check-in registra o cliente e o horário desta filial, sem coletar localização. Encerre o atendimento aqui depois de voltar do caixa.</p>
      {!active&&<form className="hub-row" action={base+'/pos/mobile/service'} method="get">
        <label>Localizar cliente<input name="q" type="search" defaultValue={term} maxLength={160} placeholder="Nome do cliente"/></label>
        <button className="secondary">Pesquisar</button>
        <Link href={base+'/customers'} className="hub-link">Clientes</Link>
      </form>}
      <form action={submit} key={(active?.id??'new')+term}>
        <input type="hidden" name="company" value={company}/><input type="hidden" name="branch" value={branch}/>
        <input type="hidden" name="operation" value={active?'finish':'start'}/>
        <input type="hidden" name="key" value={active?.id??key}/>
        {active?<><input type="hidden" name="customer" value={active.customer_id}/>
          <div className="hub-note mb-4"><strong>{active.name}</strong><p>{labels[active.purpose]} · Início em {date(active.started_at,zone)}</p>
            <Link className="hub-link" href={base+'/pos?'+new URLSearchParams({customer:active.customer_id,customerName:active.name})}>Abrir cliente no caixa</Link></div>
          <div className="hub-row"><label>Resultado<select name="reason" defaultValue="served">
            <option value="served">Atendido</option><option value="follow_up">Retornar</option><option value="cancelled">Cancelado</option>
          </select></label><button disabled={busy}>Encerrar atendimento</button></div>
        </>:customers.length?<div className="hub-row"><label className="grow">Cliente<select name="customer" required defaultValue="">
          <option value="">Selecione um cliente</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
        <label>Motivo<select name="reason" defaultValue="sale">
          <option value="sale">Venda</option><option value="quote">Orçamento</option><option value="support">Pós-venda</option>
        </select></label>
        <button disabled={busy||!key}>Iniciar check-in</button></div>:<p>Nenhum cliente ativo encontrado. Pesquise novamente ou cadastre o cliente.</p>}
      </form>
      {result.error&&<p role="alert" className="negative">{result.error}</p>}
      {result.message&&<p role="status" className="positive">{result.message}</p>}
    </section>
    <section className="hub-panel">
      <h2>Meus últimos atendimentos</h2>
      {history.length===0&&<p>Nenhum atendimento encerrado nesta filial.</p>}
      {history.map(v=><div className="hub-entry" key={v.id}>
        <div><strong>{v.name} · {labels[v.purpose]}</strong><small>{date(v.started_at,zone)} até {date(v.finished_at!,zone)}</small></div>
        <span className="hub-chip">{labels[v.outcome!]}</span>
      </div>)}
    </section>
  </>;
}

export function MobileQueue({company,branch,zone,training,operator,enabled}:Branch&{training:string;operator:string;enabled:boolean}){
  const name=queueName(training,company,branch,operator);
  const [drafts,setDrafts]=useState<CashDraft[]>();
  const [message,notify]=useState(''),[error,fail]=useState(''),[busy,working]=useState(false);
  const locked=useRef(false),router=useRouter();
  const read=useCallback(async()=>{
    const rows=await list(name);
    if(rows.some(r=>r.companyId!==company||r.branchId!==branch||r.operatorId!==operator))throw Error('Fila divergente.');
    return rows;
  },[name,company,branch,operator]);
  const loadError='Não foi possível consultar as pendências. Preserve o armazenamento deste navegador.';
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    void read().then(rows=>{
      if(active&&!locked.current)setDrafts(rows);
    },()=>{if(active&&!locked.current)fail(loadError)});
    return ()=>{active=false};
  },[enabled,read]);
  async function refresh(send:boolean){
    if(locked.current)return;
    locked.current=true;working(true);notify('');fail('');
    let completed=0;
    try{
      const rows=enabled?await read():[];
      if(send&&enabled)for(const draft of rows){
        const result=await syncCashDraft(draft);
        if(!z.uuid().safeParse(result.saleId).success){
          fail(result.error||'Venda sem confirmação. Confira o caixa.');break;
        }
        await transact(name,'readwrite',store=>store.delete(draft.requestKey));
        completed++;
      }
      if(enabled)setDrafts(await read());
      if(send)notify(`Vendas confirmadas nesta tentativa · ${completed}`);
      router.refresh();
    }catch{fail('Confira o histórico antes de repetir. Preserve os dados deste navegador.')}
    finally{working(false);locked.current=false}
  }
  return <section className="hub-panel">
    <h2>{enabled?'Pendências deste dispositivo':'Movimento da filial'}</h2>
    {enabled?<><p>Esta fila contém vendas simples em dinheiro deste operador. O saldo só muda após a confirmação no caixa. Revise os valores antes de sincronizar.</p>
      {drafts&&<strong>{drafts.length} pendente(s) · {formatMoney(drafts.reduce((total,row)=>total+row.totalCents,0))}</strong>}
      {drafts?.map(d=><div className="hub-entry" key={d.requestKey}>
        <div><strong>{date(d.savedAt,zone)} · {d.requestKey.slice(0,8)}</strong>
        <small>{d.items.length} produto(s) · Dinheiro</small></div><strong>{formatMoney(d.totalCents)}</strong>
      </div>)}</>:<p>Este terminal opera diretamente no servidor. O armazenamento de vendas pendentes está desativado.</p>}
    <div className="hub-row">
      {enabled&&<button type="button" disabled={busy||!drafts?.length} onClick={()=>void refresh(true)}>Sincronizar vendas</button>}
      <button type="button" className="secondary" disabled={busy} onClick={()=>void refresh(false)}>Atualizar movimento</button>
      <Link className="hub-link" href={`/app/${company}/${branch}/pos#historico`}>Histórico do caixa</Link>
    </div>
    {error&&<strong role="alert" className="negative">{error}</strong>}
    {(busy||message)&&<p role="status">{busy?'Conferindo a fila…':message}</p>}
  </section>;
}
