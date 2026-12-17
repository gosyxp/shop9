'use client';

import {useEffect,useRef,useState} from 'react';
import {CreditCard,ScanQrCode} from 'lucide-react';
import {simulateTender,type TenderState} from '@/app/pos-actions';
import {formatMoney} from '@/lib/money';

export const paymentNames={cash:'Dinheiro',pix:'Pix',credit_card:'Cartão de crédito',debit_card:'Cartão de débito',on_account:'A prazo',voucher:'Vale-troca'};
type Props={method:string;amount:number;ready:boolean;referenceKey:string;
  onChange:(event:{order:string;tender:TenderState}|null)=>void;
  tender?:TenderState;installments:number;setParts:(n:number)=>void};

export function DemoTender({method,amount,ready,referenceKey,onChange,tender,installments,setParts}:Props){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[qr,setQR]=useState('');
  const dialog=useRef<HTMLDialogElement>(null),button=useRef<HTMLButtonElement>(null);
  const pix=method==='pix',approved=tender?.status==='approved';
  const title=paymentNames[method as keyof typeof paymentNames];
  useEffect(()=>{
    if(tender?.status!=='pending')return;
    let closed=false;
    const node=dialog.current;
    if(node&&!node.open)node.showModal();
    if(pix)void import('@zxing/library').then(({QRCodeWriter,BarcodeFormat})=>{
      const matrix=new QRCodeWriter().encode('TR CONTROL - SIMULACAO SEM VALOR - '+tender.reference,BarcodeFormat.QR_CODE,0,0,new Map());
      const canvas=document.createElement('canvas');const scale=5;
      canvas.width=matrix.getWidth()*scale;canvas.height=matrix.getHeight()*scale;
      const ctx=canvas.getContext('2d');if(!ctx)return;
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#061730';
      for(let x=0;x<matrix.getWidth();x++)for(let y=0;y<matrix.getHeight();y++)if(matrix.get(x,y))ctx.fillRect(x*scale,y*scale,scale,scale);
      if(!closed)setQR(canvas.toDataURL());
    }).catch(()=>{ /* The reference is always available as text. */ });
    return ()=>{closed=true;node?.close()};
  },[tender,pix]);
  async function decide(action:string){
    const form=button.current?.form;
    if(!form||busy)return;
    setBusy(true);setError('');
    try{
      const result=await simulateTender(new FormData(form),action,tender?.id);
      if(result.tender){
        onChange({order:referenceKey,tender:result.tender});
        if(result.tender.status!=='pending')dialog.current?.close();
      }else {setError(result.error||'Confirmação indisponível.');dialog.current?.close();onChange(null)}
    }catch{setError('Conexão interrompida. Confira o histórico antes de tentar novamente.')}
    finally{setBusy(false)}
  }
  const status=tender?.status,notice=status&&({pending:'Pendente',approved:'Aprovado. Finalize a venda.',declined:'Recusado. Escolha outro meio ou tente novamente.',cancelled:'Tentativa cancelada.',expired:'Tentativa expirada.'})[status];
  return <div className="tr-tender">
    {method==='credit_card'&&<label>Parcelas no cartão
      <select name="installments" disabled={busy} value={installments} onChange={e=>setParts(Number(e.target.value))}>
        {Array.from({length:12},(_,i)=><option key={i} value={i+1}>{i+1}x sem juros</option>)}
      </select></label>}
    <button ref={button} type="button" className="tr-start" disabled={!ready||busy} onClick={()=>{setQR('');void decide(approved?'cancelled':'begin')}}>
      {pix?<ScanQrCode size={19}/>:<CreditCard size={19}/>}{busy?'Consultando…':approved?'Cancelar aprovação':pix?'Gerar Pix de teste':'Simular TEF'}
    </button>
    <p role="status">{error||notice||'Simulação sem cobrança. Valide o pagamento antes de finalizar.'}
      {tender&&<small className="block">{tender.reference}</small>}</p>
    <dialog ref={dialog} aria-label="Simulador de pagamentos" onCancel={e=>{e.preventDefault();void decide('cancelled')}}>
      <strong className="tr-test-tag">DEMONSTRAÇÃO · SEM COBRANÇA</strong>
      <h3>{title} {method==='credit_card'&&`· ${installments}x`}</h3>
      <strong className="tr-pay-total">{formatMoney(amount)}</strong>
      {pix&&qr&&<div className="tr-test-qr" style={{backgroundImage:`url(${qr})`}} role="img" aria-label="QR Code de treinamento sem valor bancário"/>}
      <p>{pix?'O QR contém apenas a referência de teste.':'TEF de treinamento. Não use cartão ou senha.'}</p>
      <p>{tender?.reference} · até {tender&&new Date(tender.expires_at).toLocaleTimeString('pt-BR')}</p>
      <div className="tr-tender-actions">
        <button type="button" disabled={busy} className="tr-approve" onClick={()=>void decide('approved')}>Simular aprovação</button>
        <button type="button" disabled={busy} onClick={()=>void decide('declined')}>Recusar</button>
        <button type="button" disabled={busy} onClick={()=>void decide('expired')}>Expirar</button>
        <button type="button" disabled={busy} onClick={()=>void decide('cancelled')}>Cancelar</button>
      </div>
      {error&&<p role="alert">{error}</p>}
    </dialog>
  </div>;
}
