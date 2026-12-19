'use client';

import Link from 'next/link';
import {useState} from 'react';
import {MapPin,Boxes,History,CalendarClock,PackageMinus,Truck} from 'lucide-react';
import type {StockFilter,StockItem,Story} from '@/lib/stock-desk';
import {shelf} from '@/lib/stock-desk';
import {countLabel,amount,basePath,decimalBR,dateBR,grossMargin,momentBR,parseQuantity} from '@/lib/desk';
import {formatMoney as money,parseMoney,lineAmountCents} from '@/lib/money';
import {movementLabel} from '@/lib/stock-labels';
import {Lookup} from './lookup';
import {SupplierForm} from './stock-scanner';
import {Pager,askForm,value} from './shared';
import type {StockTools} from './stock-desk';

type Detail=StockTools&{row:StockItem;story:Story};
export function ProductCard(props:Detail&{page:number;href:(changes:Partial<StockFilter>)=>string}){
  const {scope,data,op,row:p,story,page,href}=props;
  const base=basePath(scope);
  const untagged=Number((p.local_qty-story.lots.reduce((n,l)=>n+l.qty,0)).toFixed(4));
  const [sent,rememberDestination]=useState('');
  const [kitOpen,expandKit]=useState(false);
  const targets=data.branches.filter(b=>story.destinations.includes(b.id));
  const highlight=[
    ['Disponível',amount(p.available)+' '+p.unit],['Físico',amount(p.on_hand)+' '+p.unit],
    ['Média por dia',amount(p.daily)],['Cobertura',p.days_left==null?'Sem giro':amount(p.days_left)+' dias'],
    ['Último custo',money(story.last_cost??p.purchase)],['Preço de venda',money(p.price)],
    ['Margem bruta',grossMargin(p.price,p.purchase)],['Repor',amount(p.suggested)+' '+p.unit],
  ];
  return <>
    <section className="hub-panel">
      <div className="hub-head">
        <div><h2>{p.name}</h2><small>{[p.sku,p.barcode,p.category,'Classe '+p.abc].filter(Boolean).join(' · ')}</small></div>
        <Link className="hub-link" href={base+'/products/'+p.id}>Editar cadastro</Link>
      </div>
      <div className="ops-facts">{highlight.map(([label,number])=><div key={label}><small>{label}</small><strong>{number}</strong></div>)}</div>
      <div className="hub-head">
        <span className="ops-inline"><MapPin size={18}/>{shelf(p)||'Endereço ainda não cadastrado'}</span>
        <Link className="hub-link" href={base+'/products/labels?product='+p.id}>Imprimir etiquetas</Link>
      </div>
      {p.expired>0&&<strong className="negative">{amount(p.expired)} {p.unit} vencidos fora do saldo vendável.</strong>}
      {p.below&&<strong className="negative">Preço de venda abaixo do custo de aquisição de {money(p.purchase)}.</strong>}
      <details><summary>Alterar endereço</summary>
        <form className="hub-grid" onSubmit={askForm(f=>op.run('address',{product:p.id,aisle:value(f,'aisle'),shelf:value(f,'shelf'),slot:value(f,'slot')},'Endereço atualizado.'))}>
          <label>Corredor<input name="aisle" maxLength={40} defaultValue={p.aisle||''}/></label>
          <label>Prateleira<input name="shelf" maxLength={40} defaultValue={p.shelf||''}/></label>
          <label>Posição<input name="slot" maxLength={40} defaultValue={p.slot||''}/></label>
          <button disabled={op.pending}>Salvar endereço</button>
        </form>
      </details>
    </section>
    <Offers {...props}/>
    <section className="hub-panel" id="lotes">
      <div className="hub-head"><h2 className="ops-inline"><CalendarClock size={20}/> Lotes e validade</h2><strong>{amount(untagged)} {p.unit} sem lote no depósito principal</strong></div>
      <p>As saídas consomem os lotes que vencem primeiro. O saldo sem lote vem em seguida.</p>
      {story.lots.map(l=><div className="hub-entry" key={l.id}><div><strong>{l.lot}</strong>
        <small className={l.expires<data.today?'negative':''}>{l.expires<data.today?'Vencido em ':'Validade '}{dateBR(l.expires)}</small></div>
        <strong>{amount(l.qty)} {p.unit}</strong></div>)}
      {untagged>0&&<form className="hub-grid" onSubmit={askForm((f,node)=>{
        const qty=parseQuantity(value(f,'qty'));if(!qty||qty>untagged)return op.fail('Use até '+amount(untagged)+' '+p.unit+' sem identificação.');
        op.run('lot',{product:p.id,qty,lot:value(f,'lot'),expires:value(f,'expires')},'Lote identificado. O saldo físico foi mantido.',
          'Identificar '+amount(qty)+' '+p.unit+' do saldo existente com esse lote e validade?',()=>node.reset());
      })}>
        <label>Lote<input name="lot" maxLength={64} required/></label><label>Validade<input type="date" name="expires" required/></label>
        <label>Quantidade já em estoque<input name="qty" inputMode="decimal" required/></label>
        <button disabled={op.pending}>Identificar lote</button>
      </form>}
      {p.local_qty>0&&<details><summary><PackageMinus size={18}/> Registrar perda, avaria ou vencimento</summary>
        <form className="hub-grid" onSubmit={askForm((f,node)=>{
          const qty=parseQuantity(value(f,'qty'));if(!qty)return op.fail('Informe a quantidade perdida.');
          op.run('loss',{product:p.id,qty,lotId:value(f,'lotId')||undefined,kind:value(f,'kind'),reason:value(f,'reason')},
            'Saída registrada com justificativa.',`Retirar ${amount(qty)} ${p.unit} de ${p.name} do estoque?`,()=>node.reset());
        })}>
          <label>Tipo de baixa<select name="kind"><option value="loss">Perda</option><option value="damage">Avaria</option><option value="expiry">Vencimento</option></select></label>
          <label>Lote da baixa<select name="lotId"><option value="">Primeiros a vencer</option>
            {story.lots.map(l=><option key={l.id} value={l.id}>{l.lot} · {amount(l.qty)} {p.unit}</option>)}</select></label>
          <label>Quantidade da baixa<input required name="qty" inputMode="decimal"/></label>
          <label>Motivo<input name="reason" minLength={3} maxLength={200} required/></label>
          <button disabled={op.pending}>Registrar saída</button>
        </form>
      </details>}
    </section>
    <section className="hub-panel">
      <details><summary><Truck size={18}/> Transferência rápida</summary>
        <p>Expede do depósito principal. A filial de destino confirma o recebimento em Transferências.</p>
        {targets.length?<form className="hub-row" onSubmit={askForm((f,node)=>{
          const qty=parseQuantity(value(f,'qty'));if(!qty)return op.fail('Informe quanto deseja transferir.');
          const branch=value(f,'branch');
          op.run('transfer',{product:p.id,branch,qty},'Transferência expedida. Aguarde a conferência no destino.',
            'Expedir '+amount(qty)+' '+p.unit+' para '+targets.find(b=>b.id===branch)?.name+'?',()=>{rememberDestination(branch);node.reset()});
        })}>
          <label>Filial de destino<select name="branch">{targets.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          <label>Quantidade para transferir<input name="qty" inputMode="decimal" required/></label>
          <button disabled={op.pending}>Expedir transferência</button>
        </form>:<p>Cadastre o mesmo SKU com unidade e barras compatíveis em outra filial autorizada.</p>}
        <Link className="hub-link" href={base+'/stock/transfers'}>Acompanhar transferências</Link>
      </details>
      {sent&&targets.some(b=>b.id===sent)&&<Link className="hub-link" href={basePath({...scope,br:sent})+'/stock/transfers?pending=1'}>
        Conferir recebimento em {targets.find(b=>b.id===sent)?.name}</Link>}
      <Kit key={JSON.stringify(story.parts)} {...props} expanded={kitOpen} toggle={expandKit}/>
    </section>
    <section className="hub-panel" id="historico">
      <h2 className="ops-inline"><History size={20}/> Histórico · {story.count} movimentos</h2>
      {!story.history.length&&<p>Ainda não houve movimentação.</p>}
      {story.history.map(h=><article key={h.id} className="hub-entry">
        <div><strong>{movementLabel(h.kind)} · {h.qty>0?'+':''}{amount(h.qty)} {p.unit}</strong>
          <small>{momentBR(h.at)} · {h.location} · {h.mine?'Você':'Usuário '+h.actor.slice(0,8)}</small>
          {h.lots&&<small>Lotes · {h.lots}</small>}
          {(h.reason||h.reference)&&<small>{h.reason||h.reference}</small>}
          <details><summary>Referências</summary><small>Movimento {h.id}</small><small>{h.reference}</small><small>Responsável {h.actor}</small></details></div>
        <div><strong>{amount(h.before)} para {amount(h.after)} {p.unit}</strong><small>Custo total {money(h.total)}</small></div>
        {h.reversible&&<button className="secondary" disabled={op.pending} onClick={()=>op.run('reverse',{movement:h.id},
          'Estorno lançado no histórico.','Criar lançamento inverso de '+amount(Math.abs(h.qty))+' '+p.unit+' mantendo o registro original?')}>Desfazer</button>}
      </article>)}
      <Pager count={story.count} page={page} size={30} href={history=>href({history})+'#historico'}/>
    </section>
  </>;
}

function Offers({scope,op,row:p,data}:Detail){
  const [supplier,pick]=useState(p.offers.find(o=>o.supplier)?.supplier||'');
  const selected=p.offers.find(o=>o.supplier===supplier);
  return <section className="hub-panel" id="comprar">
    <div className="hub-head"><h2>Fornecedores e reposição</h2><Link href={basePath(scope)+'/purchases'} className="hub-link">Compras em andamento</Link></div>
    <p>O menor preço é calculado pela última oferta de cada fornecedor. Confira a data, o frete e a unidade antes de pedir.</p>
    {p.offers.map((o,i)=><article className="hub-entry" key={o.supplier||o.name}>
      <div><strong>{o.name}</strong>{i===0&&<span className="hub-chip"> Menor preço</span>}
        <small>{o.source} · {momentBR(o.quoted)}</small></div>
      <div><strong>{money(o.price)} / {p.unit}</strong>
        {o.previous!=null&&<small className={o.price>o.previous?'negative':''}>Antes {money(o.previous)} · {amount(Math.round((o.price/o.previous-1)*1000)/10)}%</small>}</div>
      {o.supplier&&<button className="secondary" aria-pressed={supplier===o.supplier} type="button" onClick={()=>pick(o.supplier!)}>{supplier===o.supplier?'Selecionado':'Selecionar'}</button>}
    </article>)}
    {!p.offers.length&&<p>Sem cotações para este produto. Registre um preço para iniciar a comparação.</p>}
    <SupplierForm op={op} onAdd={pick}/>
    <form className="ops-stack" onSubmit={e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const price=parseMoney(value(f,'price'));
      if(!price)return op.fail('Informe o preço cotado por unidade.');
      if((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='order'){
        const total=money(lineAmountCents(p.suggested,price));
        op.run('order',{rows:[{id:p.id,supplier,price,qty:p.suggested}]},'Pedido criado. O estoque e a conta serão lançados no recebimento.',
          'Registrar pedido de '+amount(p.suggested)+' '+p.unit+' de '+p.name+' por '+total+'? Não há envio ao fornecedor.');
      }else op.run('offer',{product:p.id,supplier,price},'Cotação registrada.');
    }}>
      <div className="hub-grid">
        <label>Fornecedor<select required value={supplier} onChange={e=>pick(e.target.value)}><option value="">Escolha o fornecedor</option>
          {data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Preço cotado por {p.unit} (R$)<input key={supplier+':'+selected?.price} name="price" inputMode="decimal" required defaultValue={decimalBR(selected?.price??p.purchase)}/></label>
        <button disabled={op.pending} type="submit" value="quote" className="secondary">Registrar cotação</button>
      </div>
      <div className="hub-head"><div><strong>{p.suggested?'Repor '+amount(p.suggested)+' '+p.unit:'Sem nova compra sugerida'}</strong>
        <small className="block">Meta de {amount(p.target)} · {amount(p.pending)} em aberto · {amount(p.ordered)} já pedidos</small></div>
        {p.suggested>0&&<button type="submit" value="order" disabled={op.pending}>Gerar pedido de compra</button>}</div>
    </form>
    <Link href={basePath(scope)+'/purchases/coverage?q='+encodeURIComponent(p.sku||p.name)} className="hub-link">Simular outros prazos de reposição</Link>
  </section>;
}

function Kit({scope,op,row:p,story,expanded,toggle}:Detail&{expanded:boolean;toggle:(v:boolean)=>void}){
  const [parts,set]=useState(story.parts.map(c=>({...c,qty:String(c.qty)})));
  const composition=parts.map(c=>({id:c.id,qty:parseQuantity(c.qty)}));
  const prior=story.parts.map(c=>({id:c.id,qty:c.qty}));
  const changed=JSON.stringify(composition)!==JSON.stringify(prior);
  const possible=Math.min(...story.parts.map(c=>Math.floor((c.stock+1e-9)/c.qty)));
  return <details open={expanded} onToggle={event=>toggle(event.currentTarget.open)}>
    <summary><Boxes size={18}/> Composição e montagem de kit · {story.parts.length} componentes</summary>
    <p>Defina o consumo para produzir uma unidade de {p.name}. A montagem baixa os componentes e adiciona o kit pronto. Na venda, sai apenas o kit.</p>
    <Lookup scope={scope} label="Adicionar componente" disabled={op.pending} onPick={row=>{
      if(row.id===p.id||parts.some(c=>c.id===row.id))return op.fail('Escolha um produto diferente ou ajuste a quantidade existente.');
      set([...parts,{...row,qty:'1',stock:0}]);
    }}/>
    {parts.map(c=><div className="hub-entry" key={c.id}>
      <div><strong>{c.name} · {c.unit}</strong>
        {prior.some(x=>x.id===c.id)&&<small>{amount(c.stock)} disponíveis · custo médio {money(c.cost)}</small>}</div>
      <label>Consumo por kit<input aria-label={'Consumo de '+c.name} inputMode="decimal" value={c.qty}
        onChange={e=>set(parts.map(x=>x!==c?x:{...x,qty:e.target.value}))}/></label>
      <button className="secondary" type="button" onClick={()=>set(parts.filter(i=>i!==c))}>Remover</button>
    </div>)}
    <button type="button" disabled={!changed||op.pending} onClick={()=>{
      if(composition.some(c=>!c.qty))return op.fail('Confira o consumo de cada componente.');
      op.run('kit',{product:p.id,parts:composition},'Composição salva.',composition.length?undefined:'Remover a composição? O saldo já produzido será mantido.');
    }}>Salvar composição</button>
    {prior.length>0&&!changed&&<>
      <p>O saldo permite montar até {countLabel(possible,'kit')}. A validade acompanha o componente que vence primeiro, salvo se você informar uma data anterior.</p>
      <form className="hub-grid" onSubmit={askForm((f,node)=>{
        const qty=Number(value(f,'qty'));
        op.run('assemble',{product:p.id,parts:prior,qty,lot:value(f,'lot')||undefined,expires:value(f,'expires')||undefined},
          'Kits montados e componentes baixados.',`Montar ${countLabel(qty,'unidade')} agora? Esta operação movimenta todos os componentes. Não é possível estornar apenas uma peça.`,()=>node.reset());
      })}>
        <label>Quantidade de kits<input name="qty" required type="number" min="1" max={possible} defaultValue={1}/></label>
        <label>Lote do kit (opcional)<input name="lot" maxLength={64}/></label>
        <label>Validade do kit (opcional)<input name="expires" type="date"/></label>
        <button disabled={op.pending||possible<1}>Montar kits</button>
      </form>
    </>}
  </details>;
}
