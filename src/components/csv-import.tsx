'use client';
import { useState } from 'react';
import { importProductsBatch } from '@/app/import-actions';

type Field='name'|'sku'|'barcode'|'unit'|'price';
const fields:[Field,string][]=[['name','Nome'],['sku','SKU'],['barcode','Código de barras'],['unit','Unidade'],['price','Preço de venda']];
function parseCsv(text:string){
  const result:string[][]=[];let row:string[]=[];let cell='';let quoted=false;
  const first=text.split(/\r?\n/,1)[0];const delimiter=(first.match(/;/g)?.length??0)>(first.match(/,/g)?.length??0)?';':',';
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(char==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(char===delimiter&&!quoted){row.push(cell);cell='';}
    else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(value=>value.trim()))result.push(row);row=[];cell='';}
    else cell+=char;
  }
  if(quoted)throw new Error('CSV contém aspas não fechadas.');
  row.push(cell);if(row.some(value=>value.trim()))result.push(row);
  return result;
}
export function CsvImport({companyId,branchId}:{companyId:string;branchId:string}){
  const [filename,setFilename]=useState('');const [rows,setRows]=useState<string[][]>([]);
  const [mapping,setMapping]=useState<Record<Field,number>>({name:0,sku:1,barcode:2,unit:3,price:4});
  const [error,setError]=useState('');const [message,setMessage]=useState('');const [busy,setBusy]=useState(false);
  const headers=rows[0]??[];const data=rows.slice(1);
  const converted=data.map(row=>Object.fromEntries(fields.map(([field])=>[field,row[mapping[field]]?.trim()??''])) as Record<Field,string>);
  const duplicates=new Set<string>();const issues:string[]=[];
  converted.forEach((row,index)=>{
    if(row.name.length<2)issues.push(`Linha ${index+2}: nome obrigatório.`);
    if(!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(row.price))issues.push(`Linha ${index+2}: preço inválido.`);
    for(const key of ['sku','barcode'] as const){const value=row[key];if(value){const marker=`${key}:${value}`;if(duplicates.has(marker))issues.push(`Linha ${index+2}: ${key} duplicado no arquivo.`);duplicates.add(marker);}}
  });
  async function submit(){
    if(issues.length||!converted.length)return;
    setBusy(true);setError('');let imported=0;
    try{for(let offset=0;offset<converted.length;offset+=500){const batch=converted.slice(offset,offset+500);const result=await importProductsBatch(companyId,branchId,filename,batch);imported+=result.imported;setMessage(`${imported} de ${converted.length} produtos importados.`);}}
    catch(cause){setError(`${cause instanceof Error?cause.message:'Importação interrompida.'} ${imported} produto(s) confirmados em lotes anteriores.`);}
    finally{setBusy(false);}
  }
  return <div className="space-y-5"><div className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-6"><label className="block text-sm font-semibold">Selecione Excel (.xlsx) ou CSV (até 2 MB e 5.000 linhas)<input type="file" disabled={busy} accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mt-3 block w-full text-sm" onChange={async event=>{setRows([]);setFilename('');setError('');setMessage('');const file=event.target.files?.[0];event.currentTarget.value='';if(!file)return;if(file.size>2_000_000){setError('Arquivo acima de 2 MB.');return;}try{const parsed=/\.xlsx$/i.test(file.name)?(await import('@/lib/workbook')).readWorkbook(new Uint8Array(await file.arrayBuffer())):parseCsv(await file.text());if(parsed.length<2||parsed.length>5001)throw new Error('O arquivo deve conter cabeçalho e até 5.000 produtos.');setFilename(file.name);setRows(parsed);}catch(cause){setError(cause instanceof Error?cause.message:'Arquivo inválido.');}}}/></label>
    <button className="mt-4 text-sm font-bold text-blue-700 underline" type="button" onClick={async()=>{
      const {downloadSheet}=await import('@/lib/workbook');
      downloadSheet('Modelo de produtos',[fields.map(pair=>pair[1]),['Café 250 g','CAF-025','0012345678905','UN',16.90]]);
    }}>Baixar modelo Excel</button>
    <p className="mt-2 text-sm">Use a primeira aba, sem fórmulas. Mantenha SKU e barras como texto para preservar os zeros à esquerda.</p></div>
    {rows.length>0&&<><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-6"><h2 className="font-semibold">Mapeamento de colunas</h2><div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(([field,label])=><label key={field} className="text-xs font-semibold">{label}<select value={mapping[field]} onChange={event=>setMapping({...mapping,[field]:Number(event.target.value)})} className="mt-2 h-10 w-full rounded-xl border border-[#dce5ef] bg-white px-3 text-sm">{headers.map((header,index)=><option key={`${header}-${index}`} value={index}>{header||`Coluna ${index+1}`}</option>)}</select></label>)}</div></section><section className="tr-card overflow-hidden rounded-2xl border border-[#e3e9f1] bg-white p-6"><h2 className="font-semibold">Pré-visualização · {data.length} linhas</h2><div className="mt-4 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{fields.map(([,label])=><th key={label} className="border-b p-2">{label}</th>)}</tr></thead><tbody>{converted.slice(0,10).map((row,index)=><tr key={index}>{fields.map(([field])=><td key={field} className="border-b p-2">{row[field]||'—'}</td>)}</tr>)}</tbody></table></div>{issues.length>0&&<div role="alert" className="mt-4 rounded-xl bg-[#fff1f2] p-4 text-xs text-[#b42318]">{issues.slice(0,10).map(issue=><p key={issue}>{issue}</p>)}{issues.length>10&&<p>Mais {issues.length-10} erro(s).</p>}</div>}<button type="button" disabled={busy||issues.length>0} onClick={submit} className="mt-5 rounded-xl bg-[#0065D1] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{busy?'Importando...':'Confirmar importação'}</button></section></>}
    {error&&<p role="alert" className="text-sm text-[#b42318]">{error}</p>}{message&&<p role="status" className="text-sm text-[#047857]">{message}</p>}
  </div>;
}
