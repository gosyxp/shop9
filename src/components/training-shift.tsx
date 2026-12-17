
'use client';
import {useState} from 'react';
import {prepareShift} from '@/app/training-actions';
import Link from 'next/link';

export function TrainingShift({company,branch,empty=false,fromPos=false}:{company:string;branch:string;empty?:boolean;fromPos?:boolean}){
  const [status,feedback]=useState<{error?:string;success?:string}>({});
  const [busy,disable]=useState(false);
  async function run(){
    if(busy)return;
    disable(true);feedback({});
    try{
      const result=await prepareShift(company,branch);
      if(result.error)feedback({error:result.error});
      else feedback({success:result.count?'Seis produtos de treino cadastrados. Caixa disponível.':'Caixa de teste disponível.'});
    }catch{feedback({error:'Sem confirmação. Confira o caixa da filial antes de repetir.'})}
    finally{disable(false)}
  }
  return <div className="tr-training-shift">
    <div>
      <strong>{empty?'Prepare a padaria para o primeiro teste':'Abra um caixa para testar as vendas'}</strong>
      <p>{empty&&'Cadastre os seis produtos de exemplo e o saldo inicial de estoque. '}
        Um caixa novo começa com R$ 0,00. Se já houver um caixa aberto, o saldo será mantido.</p>
      {status.error&&<p role="alert">{status.error}</p>}
      {status.success&&<p role="status">{status.success}</p>}
    </div>
    <button type="button" onClick={run} disabled={busy}>{busy?'Preparando…':empty?'Preparar padaria e caixa':'Preparar caixa de teste'}</button>
    {fromPos&&<Link href={`/app/${company}/${branch}/training`}>Ver roteiro</Link>}
  </div>;
}
