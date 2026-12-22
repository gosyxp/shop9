'use client';

import {useEffect,useRef,useState} from 'react';
import {Plus,X} from 'lucide-react';
import Link from 'next/link';
import {registerQuick} from '@/app/workspace-actions';
import {adjustedPrice,basePath,decimalBR,type DeskScope} from '@/lib/desk';
import {formatMoney,parseMoney} from '@/lib/money';
import {askForm,useOperation,value} from './shared';

const choices={product:'Produto',customer:'Cliente',supplier:'Fornecedor',expense:'Conta a pagar',income:'Conta a receber'};
type Choice=keyof typeof choices;
const trigger='tr-v3-add';
export function QuickButton({caption=''}:{caption?:string}){
  return <button type="button" className="tr-v3-add" aria-label={caption||'Cadastro rápido'} title="Cadastro rápido"
    onClick={()=>window.dispatchEvent(new Event(trigger))}><Plus size={19}/>{caption}</button>;
}

export function QuickAdd({scope}:{scope:DeskScope}){
  const sheet=useRef<HTMLDialogElement>(null);
  const [action,set]=useState<Choice>('product');
  const [show,toggle]=useState(false);
  useEffect(()=>{
    const open=()=>{toggle(true);if(!sheet.current?.open)sheet.current?.showModal()};
    window.addEventListener(trigger,open);
    return ()=>window.removeEventListener(trigger,open);
  },[]);
  return <dialog ref={sheet} className="tr-v3-dialog" aria-labelledby="tr-v3-dialog-title" onClose={()=>toggle(false)}>
    {show&&<div className="tr-control-ledger ops">
      <div className="hub-head"><h2 id="tr-v3-dialog-title">Cadastro rápido</h2>
        <button type="button" className="secondary" aria-label="Fechar cadastro" onClick={()=>sheet.current?.close()}><X size={18}/></button></div>
      <QuickForm key={action} scope={scope} action={action} set={set} close={()=>sheet.current?.close()}/>
    </div>}
  </dialog>;
}
function QuickForm({scope,action,set,close}:{scope:DeskScope;action:Choice;set:(next:Choice)=>void;close:()=>void}){
  const op=useOperation<Choice>(scope,registerQuick),base=basePath(scope);
  const [saved,remember]=useState('');
  const [cost,editCost]=useState(''),[price,editPrice]=useState(''),[margin,editMargin]=useState('');
  const product=action==='product',title=action==='income'||action==='expense';
  const target=adjustedPrice(0,parseMoney(cost),'margin',margin);
  const today=new Intl.DateTimeFormat('sv-SE').format(new Date());
  const submit=askForm((f,form)=>{
    let body:unknown={name:value(f,'name')};
    let notice=choices[action]+' cadastrado com sucesso.',question:string|undefined;
    if(product){
      const purchase=cost?parseMoney(cost):null,sale=parseMoney(price);
      if((cost&&purchase==null)||sale==null)return op.fail('Confira os preços. Use até duas casas decimais.');
      if(purchase!=null&&sale<purchase)question='O preço de venda está abaixo do custo. Cadastrar mesmo assim?';
      body={name:value(f,'name'),sku:value(f,'sku'),barcode:value(f,'barcode'),unit:value(f,'unit'),price:sale,cost:purchase};
    }
    if(title){
      const amount=parseMoney(value(f,'amount'));
      if(!amount)return op.fail('Informe um valor positivo em reais.');
      body={description:value(f,'description'),party:value(f,'party'),amount,due:value(f,'due')};
      notice=choices[action]+' registrada.';
      question='Registrar '+choices[action].toLowerCase()+' de '+formatMoney(amount)+'?';
    }
    remember('');
    op.run(action,body,notice,question,receipt=>{
      form.reset();editCost('');editPrice('');editMargin('');
      if(receipt.id)remember(title?'/finance/desk?entry='+receipt.id:action==='customer'?'/customers/'+receipt.id:
        product?'/stock/desk?product='+receipt.id:'/stock/desk?supplier='+receipt.id);
    });
  });
  return <>
    <div className="ops-toggle">{Object.entries(choices).map(([key,label])=>
      <button key={key} className="secondary" type="button" disabled={op.pending}
        aria-pressed={key===action} onClick={()=>set(key as Choice)}>{label}</button>)}</div>
    {op.notice}
    {saved&&<Link className="hub-link" href={base+saved} onClick={close}>{action==='supplier'?'Ver cotações':'Abrir registro'}</Link>}
    <form onSubmit={submit} className="ops-stack">
      {title?<div className="hub-grid">
        <label>Descrição<input name="description" required minLength={3} maxLength={200}/></label>
        <label>Valor (R$)<input name="amount" required inputMode="decimal" placeholder="0,00"/></label>
        <label>Vencimento<input name="due" type="date" min="1900-01-01" max="2200-12-31" required defaultValue={today}/></label>
        <label>Cliente ou fornecedor<input name="party" maxLength={160}/></label>
      </div>:<label>Nome<input name="name" minLength={2} maxLength={product?200:160} required/></label>}
      {product&&<>
        <div className="hub-grid">
          <label>SKU<input name="sku" maxLength={80} required/></label>
          <label>Unidade<input name="unit" maxLength={12} defaultValue="UN" required/></label>
          <label>Código de barras<input name="barcode" maxLength={80}/></label>
          <label>Custo (R$)<input inputMode="decimal" value={cost} onChange={e=>editCost(e.target.value)}/></label>
          <label>Margem desejada (%)<input inputMode="decimal" value={margin} onChange={e=>editMargin(e.target.value)}/></label>
          <label>Preço (R$)<input inputMode="decimal" required value={price} onChange={e=>editPrice(e.target.value)}/></label>
        </div>
        {margin&&<div className="hub-row">{target==null?<small>Informe o custo e uma margem de 0 a 99,99%.</small>:
          <button className="secondary" type="button" onClick={()=>editPrice(decimalBR(target))}>Usar preço de {formatMoney(target)}</button>}</div>}
        <small>O produto começa com saldo zero. Registre a entrada pela ficha de estoque ou na compra.</small>
      </>}
      {action==='customer'&&<small>O cadastro começa sem limite de crédito. Ajuste na ficha do cliente quando necessário.</small>}
      <div className="hub-head"><button type="submit" disabled={op.pending}>Salvar {choices[action].toLowerCase()}</button>
        <button type="button" className="secondary" onClick={close}>Voltar à tela</button></div>
    </form>
  </>;
}
