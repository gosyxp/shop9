
'use client';

import Link from 'next/link';
import {useRef,useState} from 'react';
import {requestCoverage} from '@/app/coverage-actions';
import {ExportCsvButton} from '@/components/export-csv-button';
import {formatMoney} from '@/lib/money';

type Row={id:string;name:string;sku:string|null;unit:string;on_hand:number;available:number;expired:number;pending:number;ordered:number;
  sold:number;daily:number;days_left:number|null;trigger_level:number;target:number;capped:boolean;suggested:number;estimated_cents:number|null};
type Options={history:number;lead:number;safety:number;cycle:number;co:string;br:string};
const quantity=(n:number)=>n.toLocaleString('pt-BR',{maximumFractionDigits:4});

export function CoverageList({items,options,page}:{items:Row[];options:Options;page:number}){
  const [status,show]=useState<{error?:string;message?:string}>({});
  const [busy,setBusy]=useState('');
  const base=`/app/${options.co}/${options.br}`;
  const keys=useRef(new Map<string,string>());
  const request=async(row:Row)=>{
    if(busy||!window.confirm(`Solicitar ${quantity(row.suggested)} ${row.unit} de ${row.name} para cotação? A aprovação e a compra ficam para a próxima etapa.`))return;
    const tag=row.id+'-'+row.suggested;
    const request=keys.current.get(tag)??crypto.randomUUID();
    keys.current.set(tag,request);
    setBusy(row.id);show({});
    try{
      const result=await requestCoverage({...options,request,quantity:row.suggested,product:row.id});
      if(result.error)show({error:result.error});
      else{
        keys.current.delete(tag);
        show({message:`Solicitação de ${row.name} registrada. Confira em Compras para cotar e aprovar.`});
      }
    }catch{show({error:'Sem confirmação. Confira a lista de compras antes de repetir.'})}
    finally{setBusy('')}
  };
  return <section className="hub-panel">
    <div className="hub-head"><h2>Produtos da página {page}</h2>
      {items.length>0&&<ExportCsvButton filename={`reposicao-pagina-${page}.csv`}
        rows={[['Código','Produto','Unidade','Vendas líquidas','Média diária','Saldo','Disponível','Cobertura em dias',
          'Pendentes','Já pedidos','Ponto','Alvo','Sugerido','Custo estimado em centavos'],
          ...items.map(r=>[r.sku,r.name,r.unit,r.sold,r.daily,r.on_hand,r.available,r.days_left,r.pending,r.ordered,
            r.trigger_level,r.target,r.suggested,r.estimated_cents])]}/>}</div>
    {status.error&&<div className="hub-status" role="alert">{status.error}</div>}
    {status.message&&<div className="hub-status" role="status">{status.message}</div>}
    {!items.length&&<p>Não há itens para os filtros desta página.</p>}
    {items.map(r=><article key={r.id} className="hub-entry">
      <div>
        <Link className="hub-link" href={base+'/products/'+r.id}>{r.name} · {r.sku||r.unit}</Link>
        <p>Saldo de {quantity(r.on_hand)} {r.unit} · {r.days_left===null?'sem vendas líquidas':quantity(r.days_left)+' dias de cobertura'}</p>
        {r.expired>0&&<small className="negative">{quantity(r.expired)} vencidos · {quantity(r.available)} disponíveis para vender</small>}
        <small>{quantity(r.sold)} {r.unit} vendidos no período · média de {quantity(r.daily)} por dia</small>
        <small>Em aberto {quantity(r.pending)} {r.unit}, dos quais {quantity(r.ordered)} já pedidos ao fornecedor</small>
        <small>Ponto de reposição {quantity(r.trigger_level)} · alvo {quantity(r.target)}</small>
        {r.capped&&<strong className="negative">O máximo cadastrado limita a cobertura. Revise o produto.</strong>}
      </div>
      <div>
        {r.suggested>0?<><strong>{quantity(r.suggested)} {r.unit} para repor</strong>
          <small>{r.estimated_cents==null?'Custo não informado':formatMoney(r.estimated_cents)+' estimados'}</small>
          <button type="button" className="mt-2" disabled={!!busy} onClick={()=>request(r)}>{busy===r.id?'Registrando…':'Solicitar cotação'}</button></>:
          <span className="hub-chip">{!r.sold&&!r.target?'Defina o máximo no produto':'Sem nova solicitação'}</span>}
      </div>
    </article>)}
  </section>;
}
