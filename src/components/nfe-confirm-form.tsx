'use client';

import {useActionState,useEffect,useMemo,useState} from 'react';
import {useRouter} from 'next/navigation';
import {Search} from 'lucide-react';
import {confirmNfeImport,type NfeState} from '@/app/nfe-actions';
import {scanStock} from '@/app/stock-desk-actions';
import {formatMoney,parseMoney} from '@/lib/money';
import {adjustedPrice,amount,decimalBR,grossMargin} from '@/lib/desk';

type Line={allocated?:number;id:string;number:number;name:string;supplier_code:string;barcode:string|null;ncm:string|null;
  quantity:number;unit:string;unit_cost_cents:number;total_cents:number;icms_cents:number;ipi_cents:number;
  pis_cents:number;cofins_cents:number;suggested_product_id:string|null};
type Product={unit:string;id:string;name:string;sku:string|null};
type Props={companyId:string;branchId:string;importId:string;lines:Line[];products:Product[];receiptBlockedReason?:string};
const keyOf=(line:Line)=>'supplier:'+line.supplier_code;
const unitCost=(line:Line)=>Math.max(1,Math.round(Number(line.allocated??line.total_cents)/Number(line.quantity)));

function FindProduct({co,br,line,onPick}:{co:string;br:string;line:Line;onPick:(p:Product)=>void}){
  const [q,set]=useState(''),[busy,lock]=useState(false),[error,warn]=useState('');
  const [options,list]=useState<Product[]>([]);
  async function run(){
    if(!q.trim()||busy)return;
    warn('');list([]);lock(true);
    try{
      const {items,error}=await scanStock({co,br,q:q.trim(),inventory:null});
      list(items);
      if(error||!items.length)warn(error||'Sem correspondência. Experimente parte do nome ou código.');
    }catch{warn('Não foi possível consultar os produtos da filial.')}
    finally{lock(false)}
  }
  return <details>
    <summary>Procurar outro cadastro</summary>
    <div className="hub-row">
      <label className="ops-grow">Nome, SKU ou código de barras
        <input type="search" maxLength={120} aria-label={'Pesquisar cadastro do item '+line.number} value={q}
          onChange={e=>{set(e.target.value);list([])}} disabled={busy}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void run()}}}/></label>
      <button type="button" className="secondary" disabled={!q.trim()||busy} onClick={run}><Search size={16}/> Buscar no catálogo</button>
    </div>
    {error&&<small role="status">{error}</small>}
    <div className="ops-results">{options.map(p=>
      <button key={p.id} type="button" className="secondary" onClick={e=>{
        onPick(p);set('');list([]);e.currentTarget.closest('details')?.removeAttribute('open');
      }}>{p.name} · {p.sku||p.unit}</button>)}</div>
  </details>;
}

function InvoiceLot({item}:{item:Line}){
  const [lot,set]=useState(''),[date,pick]=useState('');
  return <details>
    <summary>Lote e validade{lot?' · '+lot:' (opcional)'}</summary>
    <div className="hub-grid">
      <label>Lote do item {item.number}
        <input name={'lot:'+item.id} maxLength={64} required={!!date} value={lot} onChange={e=>set(e.target.value)}/></label>
      <label>Validade do item {item.number}
        <input name={'expires:'+item.id} type="date" min="1900-01-01" max="2200-12-31" value={date}
          required={!!lot.trim()} onChange={e=>pick(e.target.value)}/></label>
    </div>
    <small>A linha inteira será atribuída a esse lote, após a conversão da unidade. Se houver mais de um lote, deixe em branco e divida o saldo pela ficha de estoque.</small>
  </details>;
}

export function NfeConfirmForm({companyId,branchId,importId,lines,products,receiptBlockedReason}:Props){
  const [state,action,pending]=useActionState(confirmNfeImport,{} as NfeState);
  const router=useRouter();
  const [selected,choose]=useState<Record<string,string>>({});
  const [found,add]=useState<Record<string,Product>>({});
  const [prices,edit]=useState<Record<string,string>>({});
  const [margin,change]=useState('30');
  const byId=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]);
  const groups=useMemo(()=>{
    const map=new Map<string,{cost:number;count:number}>();
    for(const line of lines){
      const key=keyOf(line),group=map.get(key);
      map.set(key,{cost:Math.max(unitCost(line),group?.cost||0),count:(group?.count||0)+1});
    }
    return map;
  },[lines]);
  const choice=(l:Line)=>selected[keyOf(l)]??l.suggested_product_id??'new';
  const fresh=new Set(lines.filter(l=>choice(l)==='new').map(keyOf));
  const valid=adjustedPrice(0,100,'margin',margin)!=null;
  const recalculate=()=>{
    if(Object.keys(prices).length&&!window.confirm('Substituir os preços digitados dos produtos novos pela margem informada?'))return;
    const next={...prices};
    for(const key of fresh)next[key]=decimalBR(adjustedPrice(0,groups.get(key)!.cost,'margin',margin));
    edit(next);
  };
  useEffect(()=>{if(state.success)router.refresh()},[state.success,router]);
  return <form action={action} className="tr-control-ledger ops">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="import_id" value={importId}/>
    <section className="hub-panel">
      <h2>Conferência de produtos</h2>
      <p>{lines.length} item(ns) · {fresh.size} cadastro(s) novo(s). Cada código do fornecedor usa o mesmo vínculo e preço nas linhas repetidas.</p>
      {!!fresh.size&&<>
        <div className="hub-row">
          <label>Margem bruta dos novos produtos (%)<input inputMode="decimal" value={margin} onChange={e=>change(e.target.value)}/></label>
          <button type="button" className="secondary" disabled={!valid||pending} onClick={recalculate}>Aplicar margem aos novos</button>
        </div>
        <small>{!valid?'Informe uma margem de 0 a 99,99%.':
          'A sugestão inicial usa 30% de margem sobre o preço de venda e o custo unitário com rateio. Para códigos repetidos, usamos o maior custo. Confira antes de salvar.'}</small>
      </>}
    </section>
    {lines.map(line=>{
      const key=keyOf(line),picked=choice(line),group=groups.get(key)!;
      const product=found[picked]??byId.get(picked);
      const conversion=product&&product.unit.toUpperCase()!==line.unit.toUpperCase();
      const price=prices[key]??decimalBR(adjustedPrice(0,group.cost,'margin','30'));
      const cents=parseMoney(price);
      const listed=products.slice(0,30);
      if(product&&!listed.some(p=>p.id===product.id))listed.unshift(product);
      return <section key={line.id} className="hub-panel">
        <div className="hub-head">
          <div><h3>{line.number} · {line.name}</h3>
            <small>Código {line.supplier_code} · GTIN {line.barcode||'não informado'} · NCM {line.ncm||'não informado'}</small></div>
          <strong>{amount(line.quantity)} {line.unit} · {formatMoney(line.allocated??line.total_cents)} com rateio</strong>
        </div>
        <div className="hub-grid">
          <label>Vincular cadastro
            <select name={'product:'+line.id} aria-label={'Vínculo do item '+line.number} value={picked}
              onChange={e=>choose({...selected,[key]:e.target.value})}>
              <option value="new">Criar produto novo</option>
              {listed.map(p=><option key={p.id} value={p.id}>{p.sku?p.sku+' · ':''}{p.name} ({p.unit})</option>)}
            </select>
          </label>
          {conversion&&<label>Quantos {product.unit} por {line.unit}?
            <input key={picked} required name={'factor:'+line.id} inputMode="decimal"/>
            <input type="hidden" name={'confirm_unit:'+line.id} value={product.unit}/>
          </label>}
          {picked==='new'&&<label>Preço de venda novo (R$)
            <input name={'price:'+line.id} aria-label={'Preço de venda de '+line.name} required inputMode="decimal" value={price}
              onChange={e=>edit({...prices,[key]:e.target.value})}/></label>}
        </div>
        {picked==='new'?<p>Custo por {line.unit} após rateio · {formatMoney(unitCost(line))} · Margem {grossMargin(cents||0,unitCost(line))}
          {(!cents||cents<group.cost)&&<strong className="negative"> · Cubra o custo de {formatMoney(group.cost)}.</strong>}</p>:
          picked===line.suggested_product_id?<small className="positive">Correspondência sugerida. Confira antes de confirmar.</small>:null}
        {group.count>1&&<small>O código aparece em {group.count} linhas. A alteração vale para todas elas.</small>}
        <FindProduct co={companyId} br={branchId} line={line} onPick={p=>{add({...found,[p.id]:p});choose({...selected,[key]:p.id})}}/>
        <InvoiceLot item={line}/>
        <details><summary>Valores e tributos do XML</summary>
          <p>Custo unitário {formatMoney(line.unit_cost_cents)} · Total {formatMoney(line.total_cents)} · ICMS {formatMoney(line.icms_cents)}
            {' · '}IPI {formatMoney(line.ipi_cents)} · PIS {formatMoney(line.pis_cents)} · COFINS {formatMoney(line.cofins_cents)}</p>
        </details>
      </section>;
    })}
    <label className="ops-check hub-note"><input required type="checkbox" name="authorize_payable" value="yes"/>
      <span>Autorizo receber os itens no estoque e gerar a conta a pagar correspondente. Conferi fornecedor, produtos, quantidades e valores. Esta importação não confirma a validade fiscal da NF-e.</span></label>
    {state.error&&<p role="alert" className="negative">{state.error}</p>}
    <button disabled={pending||!!receiptBlockedReason}>{pending?'Processando…':'Confirmar recebimento e conta a pagar'}</button>
  </form>;
}
