'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { syncCashDraft } from '@/app/contingency-actions';
import { cashDraft, type CashDraft } from '@/lib/cash-draft';
import { formatMoney } from '@/lib/money';

type Props = {
  enabled: boolean; training:string; hold:(value:boolean)=>void; eligible: boolean; companyId: string; branchId: string; operatorId: string;
  sessionId: string; requestKey: string; sellerId: string | null; totalCents: number;
  discountCents: number; surchargeCents: number; customerId: string | null; customerName?: string;
  items: Array<{product_id: string; name: string; unit: string; quantity: number; unit_price_cents: number; discount_cents: number}>;
  onSaved: () => void;
};

// A successful request is not a durable write until the IndexedDB transaction commits.
function transact<T>(name: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pending', {keyPath:'requestKey'});
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('pending', mode, {durability:'strict'});
        const request = operation(tx.objectStore('pending'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

async function list(name: string) {
  const rows = await transact(name,'readonly',store => store.getAll());
  return rows.map(row => cashDraft.parse(row)).sort((a,b) => a.savedAt.localeCompare(b.savedAt));
}
export function OfflineCashSale(props: Props) {
  const { enabled, training, hold, companyId, branchId, operatorId, eligible, customerId, customerName, surchargeCents, discountCents } = props;
  const name = [training?'tr-cash-training-v1-'+training:'tr-cash-v1',companyId,branchId,operatorId].join(':');
  const [pending,setPending] = useState<CashDraft[]>([]);
  const [down,setDown] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const locked = useRef(false);
  const blocked = useRef(false);
  useEffect(()=>{
    hold(down||busy);
    window.dispatchEvent(new CustomEvent('tr-cash-pending',{detail:[...new Set(pending.map(row=>row.sessionId))]}));
  },[busy,down,hold,pending]);

  const sync = useCallback(async (manual=false) => {
    if (!enabled || locked.current) return;
    locked.current = true;
    try {
      const queue = await list(name);
      setPending(queue);
      // Training queues are never replayed on mount, or by online events.
      // Reconnection is an explicit step even after a browser restart.
      if(training&&!manual){
        if(queue.length)setDown(true);
        return;
      }
      let healthy=!!training;
      if(!training)try {
        const response = await fetch('/api/local/status',{cache:'no-store', signal:AbortSignal.timeout(4500)});
        healthy = response.ok && (await response.json()).database === 'available';
      } catch { /* offline until next check */ }
      if(!healthy){setDown(true);return}
      if(!queue.length){
        setDown(false);
        if(training&&manual)setNotice('Conexão simulada restabelecida. Nenhuma pendência nesta fila.');
        return;
      }
      if(blocked.current&&!manual)return;
      setDown(false);
      setBusy(true);
      blocked.current = false;
      for (const row of queue) {
        const result = await syncCashDraft(row);
        if (!z.uuid().safeParse(result.saleId).success) {
          blocked.current = true;
          if(training)setDown(true);
          setNotice(result.error || 'Venda sem confirmação. Confira a pendência.');
          break;
        }
        await transact(name,'readwrite',store => store.delete(row.requestKey));
        setNotice(training?'Venda de teste confirmada. Confira o histórico do caixa.':
          'Venda confirmada pelo servidor. Confira o histórico antes de fechar o caixa.');
        setPending(current => current.filter(item => item.requestKey !== row.requestKey));
      }
    } catch {
      if(training&&manual)setDown(true);
      setNotice('Falha ao consultar ou sincronizar pendências. Preserve os dados do navegador e confira o histórico.');
    } finally { locked.current = false; setBusy(false); }
  }, [enabled,name,training]);

  useEffect(() => {
    if (!enabled) return;
    const check = () => { void sync(); };
    const first = window.setTimeout(check,0);
    if(training)return ()=>window.clearTimeout(first);
    const poll = window.setInterval(check,20000);
    window.addEventListener('online',check);
    window.addEventListener('offline',check);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      window.removeEventListener('online',check);
      window.removeEventListener('offline',check);
    };
  }, [enabled,sync,training]);

  if (!enabled) return null;
  const allowed = eligible && !customerId && !customerName?.trim() && surchargeCents===0 && discountCents===0;
  async function save() {
    if (!down || !allowed || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const row = cashDraft.parse({
        companyId,branchId,operatorId,sessionId:props.sessionId,requestKey:props.requestKey,
        sellerId:props.sellerId,items:props.items,totalCents:props.totalCents,savedAt:new Date().toISOString(),
      });
      await transact(name,'readwrite',store => store.add(row));
      setPending(current => [...current,row]);
      setNotice('Aguardando o servidor. Estoque e pagamento ainda não confirmados.');
      props.onSaved();
    } catch {
      setNotice('Não foi possível confirmar a gravação local. Verifique as pendências antes de repetir.');
    } finally { setBusy(false); locked.current = false; }
  }
  if (!training&&!down && !pending.length && !notice) return null;
  const discard=async()=>{
    if(!training||locked.current||!window.confirm('Descartar os exercícios pendentes deste operador? Confira antes o histórico. Vendas confirmadas permanecem no caixa.'))return;
    locked.current=true;setBusy(true);
    try{
      for(const row of pending)await transact(name,'readwrite',store=>store.delete(row.requestKey));
      setPending([]);setDown(false);setNotice('Exercícios pendentes removidos.');
    }catch{setNotice('Confira se ainda existem pendências neste navegador.')}
    finally{setBusy(false);locked.current=false}
  };
  if(training&&!down&&!pending.length&&!busy)return <div className="tr-cash-exercise">
    <button type="button" className="tr-cash-switch" onClick={()=>{setDown(true);setNotice('')}}>Simular queda do servidor</button>
    {notice&&<p role="status">{notice}</p>}
  </div>;
  return <aside aria-label="Contingência do caixa" className="my-2 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">
    <strong>{training?'Queda simulada':down ? 'Servidor indisponível' : 'Contingência do caixa'} · {pending.length} pendente(s)</strong>
    {down && <p className="my-2">Apenas venda nova em dinheiro, no varejo, sem cliente, trocas ou ajustes. O estoque não é reservado. Aguarde a confirmação antes da entrega.</p>}
    {pending.length>0 && <details className="my-2">
      <summary>Conferir pendências deste operador</summary>
      <p>Não limpe os dados nem feche o caixa antes da sincronização.</p>
      {pending.map(row => <p key={row.requestKey}>{new Date(row.savedAt).toLocaleString('pt-BR')} · {formatMoney(row.totalCents)} · {row.requestKey.slice(0,8)}</p>)}
    </details>}
    {notice && <p role="status" className="my-2">{notice}</p>}
    {down && <button type="button" disabled={busy||!allowed} onClick={save} className="rounded bg-amber-950 px-3 py-2 text-white disabled:opacity-50">Guardar pendência</button>}
    <button type="button" disabled={busy} onClick={()=>void sync(true)} className="px-3 py-2 underline">{busy?'Aguarde…':training?'Restabelecer e sincronizar':'Conferir conexão e sincronizar'}</button>
    {!!training&&pending.length>0&&<button type="button" disabled={busy} onClick={discard} className="underline">Descartar exercícios pendentes</button>}
  </aside>;
}
