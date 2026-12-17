'use client';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {FileCheck2,ScanLine,Download} from 'lucide-react';
import {stageNfeImport} from '@/app/nfe-actions';
import {readNfeKey,sampleInvoice} from '@/lib/nfe-key';
import {CodePhoto} from './code-photo';

export function NfeReader({companyId,branchId,taxId,demo}:{companyId:string;branchId:string;taxId:string;demo:boolean}){
  const [input,setInput]=useState(''),[message,setMessage]=useState(''),[key,setKey]=useState<ReturnType<typeof readNfeKey>>();
  const [pending,start]=useTransition(),router=useRouter();
  const base=`/app/${companyId}/${branchId}/nfe-imports`;
  function read(value:string){
    setInput(value);setMessage('');setKey(undefined);
    try{setKey(readNfeKey(value))}catch(e){setMessage((e as Error).message)}
  }
  function example(download:boolean){
    setMessage('');
    const n=crypto.getRandomValues(new Uint32Array(1))[0]%999999999+1;
    const file=new File([sampleInvoice(taxId,n)],`NF-e-exemplo-${n}.xml`,{type:'application/xml'});
    if(download){
      const a=document.createElement('a');a.download=file.name;a.href=URL.createObjectURL(file);a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }else start(async()=>{
      const form=new FormData();form.set('company_id',companyId);form.set('branch_id',branchId);form.set('file',file);
      const result=await stageNfeImport({},form);
      if(result.id)router.push(`${base}/${result.id}`);
      else setMessage(result.error??'Não foi possível preparar o exemplo.');
    });
  }
  return <section className="grid gap-4 lg:grid-cols-2">
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-bold"><ScanLine className="text-blue-700"/>Ler chave de acesso</h2>
      <p className="mt-2 text-sm text-slate-600">Use um leitor USB, a foto do código de barras ou o QR Code. A foto é processada neste dispositivo.</p>
      <form onSubmit={e=>{e.preventDefault();read(input)}} className="mt-4 flex flex-wrap gap-2">
        <input aria-label="Chave da nota ou QR Code" className="min-w-0 grow rounded-xl border border-slate-300 p-3" value={input}
          placeholder="44 dígitos ou texto do QR Code" maxLength={2048} onChange={e=>{setInput(e.target.value);setKey(undefined);setMessage('')}}/>
        <button className="rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white">Conferir</button>
        <CodePhoto onRead={read}/>
      </form>
      {key&&<div role="status" className="mt-3 space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
        <strong>{key.model==='55'?'NF-e':'NFC-e'} {key.number} · Série {key.series} · {key.month}</strong>
        <p>Emitente {key.issuer}</p><p>A chave identifica a nota. Para receber produtos, carregue o XML modelo 55.</p>
        <Link href={`${base}?chave=${key.key}`} className="block font-bold text-blue-700">Buscar na filial</Link>
      </div>}
      {message&&<p className="mt-3 text-sm text-red-800" role="alert">{message}</p>}
    </div>
    {demo?<div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-blue-950">
      <h2 className="flex items-center gap-2 text-lg font-bold"><FileCheck2 size={23}/>Nota de exemplo · R$ 70,01</h2>
      <p className="my-2">Café e leite com frete, desconto e duas parcelas. Confira o rateio antes de receber.</p>
      <p className="text-sm">Destinatário fictício da filial <b>{taxId}</b>. Use apenas XML de teste (tpAmb 2). Na sala, os convidados podem abrir o arquivo.</p>
      <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={pending||!taxId} onClick={()=>example(false)} className="rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-60">{pending?'Preparando…':'Testar com esta nota'}</button>
      <button type="button" disabled={!taxId} onClick={()=>example(true)} className="inline-flex items-center gap-2 rounded-xl border border-blue-300 bg-white px-4 py-3 font-semibold text-blue-800"><Download size={17}/>Baixar XML</button></div>
    </div>:<div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-bold">Conferência da filial</h2><p>Destinatário esperado {taxId||'a cadastrar'}. O XML precisa estar no nome desta filial. Importar uma nota não substitui a consulta da autorização fiscal.</p></div>}
  </section>;
}
