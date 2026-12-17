'use client';
import Link from 'next/link';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {saveCatalog,type CatalogState,type VariantBatch} from '@/app/catalog-actions';
import {formatMoney,lineAmountCents} from '@/lib/money';
import {scaleCode} from '@/lib/scale';

export type CatalogItem={id:string;name:string;sku:string|null;unit:string;kind:string;sale_price_cents:number;
  variant_parent:string|null;variant_color:string;variant_size:string;wholesale_from:number|null;wholesale_price_cents:number|null;
  similar_group:string|null;scale_plu:string|null};
type Props={company:string;branch:string;base:string;item:CatalogItem;related:{id:string;name:string}[];variants:(CatalogItem&{stock:number})[]};
const split=(v:string)=>Array.from(new Set(v.split(/[,;]/).map(x=>x.trim()).filter(Boolean)));
const br=(n:number)=>n.toLocaleString('pt-BR',{maximumFractionDigits:4});

export function CatalogManager({company,branch,base,item:p,variants,related}:Props){
  const router=useRouter();
  const [info,show]=useState<CatalogState>({}),[busy,setBusy]=useState(false);
  const [batch,edit]=useState<VariantBatch>(),[grams,setGrams]=useState('290');
  const scale=p.kind==='product'&&p.unit==='KG';
  const code=p.scale_plu?scaleCode(p.scale_plu,Number(grams)):null;
  const go=(id:string)=>base+'/catalog?id='+id;
  const colors=Array.from(new Set(variants.map(i=>i.variant_color))),sizes=Array.from(new Set(variants.map(i=>i.variant_size)));
  const cols=new Map(variants.map(v=>[JSON.stringify([v.variant_color,v.variant_size]),v]));
  async function run(values:FormData|VariantBatch){
    if(busy)return;
    show({});setBusy(true);
    try{
      const result=await saveCatalog(company,branch,p.id,values);
      show(result);
      if(result.success){
        if(!(values instanceof FormData))edit(undefined);
        router.refresh();
      }
    }catch{show({error:'Confira a conexão e atualize a página antes de repetir.'})}finally{setBusy(false)}
  }
  const draft=(form:FormData)=>{
    const color=split(String(form.get('colors'))),size=split(String(form.get('sizes'))),prefix=String(form.get('prefix')).trim().toUpperCase();
    if(!color.length||!size.length||color.length*size.length>80||color.some(c=>c.length>30)||size.some(s=>s.length>24)||!/^[A-Z0-9_-]{1,55}$/.test(prefix)){
      show({error:'Use até 80 combinações e um prefixo com letras, números, hífen ou sublinhado.'});return;
    }
    const opening=Number(form.get('opening'));
    const cells=color.flatMap((color,i)=>size.map((size,j)=>({color,size,sku:`${prefix}-${String(i+1).padStart(2,'0')}${String(j+1).padStart(2,'0')}`,barcode:'',opening})));
    edit({action:'variants',key:crypto.randomUUID(),cells});show({});
  };
  return <>
    {(info.success||info.error)&&<div className="hub-status" role={info.error?'alert':'status'}>{info.error??info.success}</div>}
    <section className="hub-panel">
      <div className="hub-head"><div><h2>{p.name}</h2><p>{p.sku||'Sem SKU'} · Preço atual {formatMoney(p.sale_price_cents)} / {p.unit}</p></div>
        <div className="hub-row"><Link className="hub-link" href={base+'/'+p.id}>Ver ficha</Link>
          <Link className="hub-link" href={base+'/labels?product='+p.id}>Etiquetas</Link></div></div>
      <form key={[p.wholesale_from,p.wholesale_price_cents,p.similar_group,p.scale_plu].join(':')} className="hub-row"
        onSubmit={e=>{e.preventDefault();void run(new FormData(e.currentTarget))}}>
        <label>Atacado por {p.unit} (R$)<input inputMode="decimal" name="price" defaultValue={p.wholesale_price_cents?(p.wholesale_price_cents/100).toFixed(2).replace('.',','):''} placeholder="0,00"/></label>
        <label>A partir de ({p.unit})<input inputMode="decimal" name="minimum" defaultValue={p.wholesale_from?br(Number(p.wholesale_from)).replaceAll('.',''):''} placeholder="Ex. 6"/></label>
        <label>Grupo de similares<input maxLength={64} name="group" defaultValue={p.similar_group??''} placeholder="Ex. LEITE-1L"/></label>
        {scale&&<label>PLU de balança<input name="plu" pattern="[0-9]{5}" inputMode="numeric" defaultValue={p.scale_plu??''} placeholder="5 dígitos" maxLength={5}/></label>}
        <button disabled={busy}>Salvar regras</button>
      </form>
      <p>O caixa aplica o preço de atacado ao atingir a quantidade indicada. Deixe a quantidade vazia para desativar.
        Produtos com o mesmo grupo aparecem como alternativas no PDV.</p>
      {related.length>0&&<div className="hub-row"><b>Relacionados</b>{related.map(i=><Link className="hub-link" key={i.id} href={go(i.id)}>{i.name}</Link>)}</div>}
      {scale&&<div className="hub-note"><strong>Etiqueta de peso EAN-13</strong>
        <p>Prefixo 20, cinco dígitos do produto, cinco do peso em gramas e dígito de controle. A leitura usa o peso e o preço vigente no caixa.</p>
        {p.scale_plu&&<div className="hub-row mt-3">
          <label>Peso em gramas<input type="number" min={1} max={99999} step={1} value={grams} onChange={e=>setGrams(e.target.value)}/></label>
          {code?<><div><b className="select-all">{code}</b><p>Varejo · {formatMoney(lineAmountCents(Number(grams)/1000,p.sale_price_cents))}</p></div>
            <Link className="hub-link" href={base+'/catalog/scale?id='+p.id+'&grams='+grams}>Baixar etiqueta de 50 mm</Link></>:<p>Use de 1 a 99.999 g.</p>}
        </div>}
      </div>}
    </section>
    {variants.length>0&&<section className="hub-panel"><div className="hub-head"><h2>Saldo por cor e tamanho</h2>
      <span className="hub-chip">{variants.length} variações · {br(variants.reduce((s,i)=>s+i.stock,0))} {p.unit}</span></div>
      <div className="hub-scroll"><table><thead><tr><th>Cor</th>{sizes.map(s=><th key={s}>{s}</th>)}</tr></thead>
        <tbody>{colors.map(c=><tr key={c}><th>{c}</th>{sizes.map(s=>{
          const i=cols.get(JSON.stringify([c,s]));
          return <td key={s}>{i?<Link className="hub-link" href={go(i.id)} aria-label={`${c} ${s} saldo ${br(i.stock)}`}>
            {br(i.stock)} <small className="block">{i.sku}</small></Link>:'—'}</td>;
        })}</tr>)}</tbody>
      </table></div>
      {p.variant_parent&&<Link className="hub-link" href={go(p.variant_parent)}>Voltar ao produto modelo</Link>}
    </section>}
    {!p.variant_parent&&p.kind==='product'&&<section className="hub-panel"><h2>Criar variações</h2>
      <p>Use vírgulas para separar as opções. Cada combinação recebe um SKU e saldo inicial independente. O saldo do modelo permanece o mesmo.</p>
      <form className="hub-row" onSubmit={e=>{e.preventDefault();draft(new FormData(e.currentTarget))}}>
        <label>Prefixo dos códigos<input name="prefix" required maxLength={55} defaultValue={p.sku?.replace(/[^A-Za-z0-9_-]/g,'').slice(0,52)||'REF'}/></label>
        <label>Cores<input name="colors" required maxLength={240} placeholder="Azul, Preto"/></label>
        <label>Tamanhos<input name="sizes" required maxLength={180} placeholder="P, M, G"/></label>
        <label>Saldo por variação<input name="opening" type="number" min="0" max="999999" step={p.unit==='UN'?1:.0001} required defaultValue="0"/></label>
        <button className="secondary" disabled={busy}>Montar grade</button>
      </form>
      {batch&&<form key={batch.key} className="space-y-4" onSubmit={e=>{
        e.preventDefault();const data=new FormData(e.currentTarget);
        void run({...batch,cells:batch.cells.map((cell,n)=>({...cell,sku:String(data.get('sku'+n)),barcode:String(data.get('code'+n)),opening:Number(data.get('qty'+n))}))});
      }}>
        <div className="hub-scroll"><table className="min-w-[630px]"><thead><tr><th>Cor e tamanho</th><th>SKU</th><th>Barras (opcional)</th><th>Saldo inicial</th></tr></thead>
          <tbody>{batch.cells.map((i,n)=><tr key={n}><td>{i.color} · {i.size}</td>
            <td><input required name={'sku'+n} maxLength={80} aria-label={'SKU '+i.color+' '+i.size} defaultValue={i.sku}/></td>
            <td><input name={'code'+n} maxLength={80} aria-label={'Barras '+i.color+' '+i.size}/></td>
            <td><input required type="number" min="0" max="999999" step={p.unit==='UN'?1:.0001} name={'qty'+n} aria-label={'Saldo '+i.color+' '+i.size} defaultValue={i.opening}/></td>
          </tr>)}</tbody></table></div>
        <div className="hub-row"><button disabled={busy}>Cadastrar {batch.cells.length} variação(ões)</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>edit(undefined)}>Descartar prévia</button></div>
        {info.error&&<p className="negative">{info.error}</p>}
      </form>}
    </section>}
  </>;
}
