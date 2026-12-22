'use client';

import Link from 'next/link';
import {useMemo,useState} from 'react';
import {importProductsBatch} from '@/app/import-actions';
import {catalogReview,columns,fields,guessMapping,parseCsv,type Mapping} from '@/lib/stock-sheet';
import {countLabel,amount,dateBR} from '@/lib/desk';
import {formatMoney as money} from '@/lib/money';
import {operationId} from './operations/shared';

type Source={name:string;rows:string[][];date1904:boolean;keys:string[]};
const card='tr-card min-w-0 rounded-2xl border border-[#e3e9f1] bg-white p-5';
export function CsvImport({companyId,branchId}:{companyId:string;branchId:string}){
  const [file,load]=useState<Source|null>(null),[mapping,assign]=useState<Mapping>(()=>guessMapping([]));
  const [error,fail]=useState(''),[done,progress]=useState(0),[busy,wait]=useState(false);
  const {issues,products}=useMemo(()=>file?catalogReview(file.rows,mapping,file.date1904):{issues:[],products:[]},[file,mapping]);
  const headers=file?.rows[0]??[],opening=products.filter(p=>p.qty),below=products.filter(p=>p.price!=null&&p.cost!=null&&p.price<p.cost);
  const complete=done>0&&done===products.length;
  async function choose(input?:File){
    load(null);fail('');progress(0);
    if(!input)return;
    wait(true);
    try{
      if(input.size>2_000_000)throw Error('Arquivo acima de 2 MB.');
      if(input.name.length>160)throw Error('Reduza o nome do arquivo para até 160 caracteres.');
      if(!/\.(?:xlsx|csv)$/i.test(input.name))throw Error('Escolha Excel (.xlsx) ou CSV.');
      const parsed=/\.xlsx$/i.test(input.name)?
        (await import('@/lib/workbook')).firstWorksheet(new Uint8Array(await input.arrayBuffer())):
        {rows:parseCsv(await input.text()),date1904:false};
      if(parsed.rows.length<2||parsed.rows.length>5001)throw Error('O arquivo deve conter cabeçalho e até 5.000 produtos.');
      assign(guessMapping(parsed.rows[0]));
      load({...parsed,name:input.name,keys:Array.from({length:Math.ceil((parsed.rows.length-1)/500)},operationId)});
    }catch(cause){fail(cause instanceof Error?cause.message:'Arquivo inválido.')}
    finally{wait(false)}
  }
  async function submit(){
    if(!file||busy||complete||issues.length||!products.length)return;
    if(!window.confirm('Cadastrar '+countLabel(products.length-done,'produto')+' nesta filial? Os saldos iniciais serão registrados no estoque sem gerar contas a pagar.'))return;
    wait(true);fail('');
    try{
      for(let i=done;i<products.length;i+=500){
        const rows=products.slice(i,i+500);
        const result=await importProductsBatch({company:companyId,branch:branchId,file:file.name,key:file.keys[i/500],rows});
        if(result.error||result.imported!==rows.length){
          fail('Linhas '+(i+2)+' a '+(i+rows.length+1)+' · '+(result.error||'Não foi possível concluir o lote.'));return;
        }
        progress(i+rows.length);
      }
    }catch{fail('Não foi possível confirmar o lote. Tente novamente nesta página para conferir a mesma operação.')}
    finally{wait(false)}
  }
  return <div className="min-w-0 space-y-5">
    <section className={card}>
      <label className="block text-sm font-semibold">Selecione Excel (.xlsx) ou CSV (até 2 MB e 5.000 linhas)
        <input type="file" disabled={busy} accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="mt-3 block w-full min-w-0 text-sm" onChange={event=>{
            const file=event.target.files?.[0];event.currentTarget.value='';void choose(file);
          }}/>
      </label>
      <button className="mt-4 text-sm font-bold text-blue-700 underline" type="button" onClick={async()=>{
        const {downloadSheet}=await import('@/lib/workbook');
        downloadSheet('Modelo de produtos',[Object.values(columns),
          ['Café 250 g','CAF-025','0012345678905','UN',16.90,11.50,12,4,20,'A','03','02','CAF-01','31/12/2099']]);
      }}>Baixar modelo Excel</button>
      <p className="mt-2 text-sm">Use a primeira aba visível, sem fórmulas. Mantenha SKU e barras como texto para preservar os zeros à esquerda.</p>
      <p className="mt-2 text-sm">Preencha nome e preço de venda. A unidade padrão é UN. Informe o saldo inicial só na abertura do estoque. Para lotes, inclua também a validade em dia/mês/ano.</p>
    </section>
    {file&&!complete&&<>
      <section className={card}>
        <h2 className="font-semibold">Mapeamento de colunas</h2>
        <p className="mt-2 text-sm">Confira os campos encontrados. Os demais podem ficar sem coluna.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map(key=><label key={key} className="min-w-0 text-xs font-semibold">{columns[key]}
            <select value={mapping[key]} disabled={busy||done>0} onChange={event=>assign({...mapping,[key]:Number(event.target.value)})}
              className="mt-2 h-10 w-full rounded-xl border border-[#dce5ef] bg-white px-3 text-sm">
              <option value={-1}>{key==='name'||key==='price'?'Escolha a coluna':'Sem coluna'}</option>
              {headers.map((header,i)=><option key={i} value={i}>{header||'Coluna '+(i+1)}</option>)}
            </select>
          </label>)}
        </div>
      </section>
      <section className={card+' overflow-hidden'}>
        <h2 className="font-semibold">Pré-visualização · {products.length} linhas</h2>
        <p className="my-3 text-sm">{countLabel(opening.length,'produto')} com saldo inicial · {products.filter(p=>p.lot).length} com lote.
          {!!below.length&&<> Confira {below.length} com preço abaixo do custo.</>}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr>{fields.filter(k=>mapping[k]>=0).map(k=><th key={k} className="border-b p-2">{columns[k]}</th>)}</tr></thead>
            <tbody>{products.slice(done,done+10).map((row,index)=><tr key={index}>
              {fields.filter(k=>mapping[k]>=0).map(k=><td key={k} className="border-b p-2">
                {k==='price'||k==='cost'?money(row[k]):k==='expires'?dateBR(row.expires):
                  k==='qty'||k==='minimum'||k==='maximum'?row[k]==null?'—':amount(row[k]):row[k]||'—'}
              </td>)}
            </tr>)}</tbody>
          </table>
        </div>
        {issues.length>0&&<div role="alert" className="mt-4 rounded-xl bg-[#fff1f2] p-4 text-xs text-[#b42318]">
          {issues.slice(0,10).map((issue,i)=><p key={i}>{issue}</p>)}{issues.length>10&&<p>Mais {countLabel(issues.length-10,'erro')}.</p>}
        </div>}
        <button type="button" disabled={busy||issues.length>0} onClick={submit}
          className="mt-5 rounded-xl bg-[#0065D1] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">
          {busy?'Importando…':done?'Continuar importação':'Confirmar importação'}
        </button>
      </section>
    </>}
    {error&&<p role="alert" className="text-sm font-semibold text-[#b42318]">{error}</p>}
    {done>0&&<div role="status" className={card}>
      <b>{done} de {countLabel(products.length,'produto importado','produtos importados')}.</b>
      <Link className="ml-3 inline-block text-sm underline" href={`/app/${companyId}/${branchId}/stock/desk`}>Conferir no estoque</Link>
    </div>}
  </div>;
}
