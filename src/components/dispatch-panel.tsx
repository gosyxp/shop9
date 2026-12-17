'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {saveCarrier,saveDispatch,type DispatchResponse} from '@/app/delivery-actions';
import {formatQuoteDate,quoteDateInput} from '@/lib/quote-date';

export type Carrier={id:string;name:string;contact:string};
export type Dispatch={state:'planned'|'shipped'|'delivered'|'returned';tracking:string;packages:number;step:number;
  gross_kg:number;net_kg:number;eta:string;payer:string;destination:string;note:string;carrier_id:string;created_at:string};
const names={planned:'Planejada',shipped:'Em transporte',delivered:'Entregue',returned:'Devolvida à origem'};
type Scope={company:string;branch:string};
export function CarrierForm({company,branch}:{company:string;branch:string}){
  const [info,show]=useState<DispatchResponse>(),[busy,setBusy]=useState(false);
  const router=useRouter();
  return <form className="hub-row" onSubmit={async e=>{
    e.preventDefault();const el=e.currentTarget;setBusy(true);
    try{const result=await saveCarrier(company,branch,new FormData(el));show(result);if(result.id){el.reset();router.refresh()}}
    catch{show({error:'Atualize a página e confira a lista antes de repetir.'})}finally{setBusy(false)}
  }}>
    <label>Transportadora<input name="name" minLength={2} maxLength={100} required placeholder="Nome ou entrega própria"/></label>
    <label>Contato (opcional)<input name="contact" maxLength={100}/></label>
    <button className="secondary" disabled={busy}>Cadastrar transportadora</button>
    {info&&<strong role={info.error?'alert':'status'}>{info.error??info.message}</strong>}
  </form>;
}
export function DispatchPanel({company,branch,order,updated,status,delivery,due,events,carriers}:Scope&{
  order:string;updated:string;status:string;delivery:string;due:string;carriers:Carrier[];events:Dispatch[];
}){
  const [info,show]=useState<DispatchResponse>(),[busy,setBusy]=useState(false);
  const router=useRouter(),last=events[0],canShip=['ready','converted'].includes(status),shipped=last?.state==='shipped';
  const closed=['cancelled','delivered'].includes(status)||last?.state==='delivered';
  const carrier=(id:string)=>carriers.find(c=>c.id===id);
  return <section className="tr-control-ledger">
    <div className="hub-panel">
      <div className="hub-head"><h2>Expedição</h2><span className="hub-chip">{status==='cancelled'?'Pedido cancelado':last?names[last.state]:status==='delivered'?'Entregue':'Sem expedição'}</span></div>
      {last&&<div className="hub-note">
        <strong>{carrier(last.carrier_id)?.name} · {last.packages} volume(s) · {Number(last.gross_kg).toLocaleString('pt-BR')} kg</strong>
        <p>{last.destination} · Previsão {formatQuoteDate(last.eta)} · Frete por conta {last.payer==='store'?'da loja':last.payer==='customer'?'do cliente':'de terceiro'}</p>
        <p>{last.tracking&&'Rastreio '+last.tracking} {carrier(last.carrier_id)?.contact}</p>
      </div>}
      {!closed&&<>
        {!shipped&&<details className="print:hidden" open={!carriers.length}><summary className="mb-2 cursor-pointer font-semibold">Nova transportadora ou entrega própria</summary>
          <CarrierForm company={company} branch={branch}/></details>}
        {carriers.length>0&&<form className="space-y-4 print:hidden" key={last?.step??0} onSubmit={async e=>{
          e.preventDefault();if(busy)return;
          const form=new FormData(e.currentTarget,(e.nativeEvent as SubmitEvent).submitter);
          form.set('step',String(last?.step??0));form.set('key',crypto.randomUUID());setBusy(true);show(undefined);
          try{const result=await saveDispatch(company,branch,order,updated,form);show(result);if(!result.error)router.refresh()}
          catch{show({error:'Confira a conexão e o histórico antes de repetir.'})}finally{setBusy(false)}
        }}>
          <div className="hub-grid" hidden={shipped} style={shipped?{display:'none'}:undefined}>
            <label>Transportadora<select name="carrier" defaultValue={last?.carrier_id??''} required>
              <option value="">Selecione</option>{carriers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
            <label>Responsável pelo frete<select name="payer" defaultValue={last?.payer??'store'}>
              <option value="store">Loja</option><option value="customer">Cliente</option><option value="third_party">Terceiro</option>
            </select></label>
            <label>Volumes<input name="packages" type="number" min="1" max="9999" required defaultValue={last?.packages??1}/></label>
            <label>Peso bruto (kg)<input name="gross" type="number" min=".001" step=".001" required defaultValue={last?.gross_kg}/></label>
            <label>Peso líquido (kg)<input name="net" type="number" min="0" step=".001" required defaultValue={last?.net_kg??0}/></label>
            <label>Previsão de entrega<input name="eta" type="date" required defaultValue={quoteDateInput(last?.eta??due)}/></label>
            <label>Destino<input name="destination" required maxLength={200} minLength={3} defaultValue={last?.destination??delivery.slice(0,200)}/></label>
            <label>Código de rastreio<input name="tracking" maxLength={80} defaultValue={last?.tracking}/></label>
          </div>
          <label>Observação da etapa<input name="note" maxLength={180} placeholder={shipped?'Quem recebeu ou motivo da devolução':'Observação opcional'}/></label>
          <div className="hub-row">
            {shipped?<><button name="state" value="delivered" disabled={busy}>Confirmar entrega</button>
              <button className="secondary" name="state" value="returned" disabled={busy}>Registrar retorno do transporte</button></>:
              <><button name="state" value="planned" disabled={busy}>Salvar expedição</button>
                {canShip&&last?.state!=='returned'&&<button name="state" value="shipped" disabled={busy}>Despachar volumes</button>}</>}
          </div>
          <p>{shipped?'O retorno do transporte não efetua uma devolução de venda. Para repor estoque ou estornar, abra o comprovante da venda.':
            last?.state==='returned'?'Salve a nova expedição antes de reenviar.':!canShip?'O despacho fica disponível quando o pedido estiver pronto ou convertido em venda.':'O valor do frete é o registrado no pedido.'}</p>
        </form>}
      </>}
      {info&&<strong role={info.error?'alert':'status'} className={info.error?'negative':'positive'}>{info.error??info.message}</strong>}
      {events.length>0&&<details><summary className="cursor-pointer font-semibold">Histórico da entrega</summary>
        {events.map(e=><div key={e.step} className="hub-entry"><strong>{names[e.state]} · {carrier(e.carrier_id)?.name}</strong>
          <small>{new Date(e.created_at).toLocaleString('pt-BR')}</small><span>{e.note}</span></div>)}</details>}
    </div>
  </section>;
}
