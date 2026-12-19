'use client';

import {useEffect,useRef,useState} from 'react';
import {ScanBarcode} from 'lucide-react';
import {CodePhoto,decodeFrame} from '@/components/code-photo';
import {scanStock} from '@/app/stock-desk-actions';
import type {DeskScope} from '@/lib/desk';
import type {ScanMatch} from '@/lib/stock-desk';


function Camera({read,stop}:{read:(code:string)=>void;stop:()=>void}){
  const video=useRef<HTMLVideoElement>(null);
  const [error,fail]=useState('');
  const onRead=useRef(read);
  useEffect(()=>{onRead.current=read},[read]);
  useEffect(()=>{
    let cancelled=false,stream:MediaStream|undefined,timer:number|undefined;
    const el=video.current!;
    function close(){stream?.getTracks().forEach(t=>t.stop());el.srcObject=null;window.clearTimeout(timer)}
    const capture=async()=>{
      if(cancelled)return;
      if(el.readyState>=2&&el.videoWidth){
        try{
          const code=await decodeFrame(el,el.videoWidth,el.videoHeight);
          if(!cancelled&&code){close();onRead.current(code);return}
        }catch{/* Most frames between reads have no complete barcode. */}
      }
      if(!cancelled)timer=window.setTimeout(capture,320);
    };
    (async()=>{
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
        if(cancelled){close();return}
        el.srcObject=stream;await el.play();
        if(!cancelled)void capture();
      }catch{close();if(!cancelled)fail('A câmera está indisponível. Verifique a permissão e a conexão local segura ou use uma foto.')}
    })();
    return ()=>{cancelled=true;close()};
  },[]);
  return <div className="ops-camera">
    <video ref={video} autoPlay playsInline muted hidden={!!error} aria-label="Câmera de código de barras"/>
    {error?<p role="alert">{error}</p>:<p>Aproxime o código. A câmera fecha após cada leitura para evitar duplicidade.</p>}
    <button type="button" onClick={stop} className="secondary">Fechar câmera</button>
  </div>;
}

export function Lookup({scope,inventory=null,onPick,onNew,label='Buscar produto',camera=false,disabled=false}:{
  scope:DeskScope;inventory?:string|null;onPick:(row:ScanMatch)=>void;onNew?:(code:string)=>void;
  label?:string;camera?:boolean;disabled?:boolean;
}){
  const [busy,setBusy]=useState(false),[live,setLive]=useState(false),[error,fail]=useState('');
  const [results,set]=useState<ScanMatch[]>([]),[term,remember]=useState('');
  const field=useRef<HTMLInputElement>(null);
  const pick=(row:ScanMatch)=>{
    if(inventory&&!row.line){fail('Produto fora da contagem atual. Confira o depósito ou reabra o inventário.');return}
    if(field.current)field.current.value='';
    fail('');remember('');set([]);onPick(row);
  };
  async function lookup(raw:string){
    const q=raw.trim();
    if(!q||busy||disabled)return;
    setLive(false);setBusy(true);fail('');remember('');set([]);
    try{
      const {items,error}=await scanStock({...scope,q,inventory});
      if(error){fail(error);return}
      const exact=items.filter(i=>i.exact);
      if(exact.length===1)pick(exact[0]);
      else if(!items.length){fail('Nenhum produto encontrado nesta filial.');remember(q)}
      else set(items);
    }catch{fail('Não foi possível consultar o catálogo. Tente novamente.')}
    finally{setBusy(false);window.setTimeout(()=>field.current?.focus({preventScroll:true}),0)}
  }
  return <div className="ops-stack">
    <form className="hub-row" onSubmit={e=>{e.preventDefault();void lookup(field.current?.value??'')}}>
      <label className="ops-grow">{label}<input type="search" ref={field} required maxLength={120}
        name="term" disabled={busy||live||disabled} autoComplete="off" placeholder="Código de barras, SKU ou nome"/></label>
      <button disabled={busy||live||disabled}>{busy?'Buscando…':'Localizar'}</button>
    </form>
    {camera&&!live&&!busy&&!disabled&&<div className="hub-row">
      <button type="button" onClick={()=>setLive(true)} className="secondary ops-inline"><ScanBarcode size={19}/> Ler pela câmera</button>
      <CodePhoto onRead={code=>void lookup(code)}/>
    </div>}
    {live&&<Camera read={code=>void lookup(code)} stop={()=>setLive(false)}/>}
    {error&&<span className="negative" role="alert">{error}</span>}
    {term&&onNew&&<button type="button" className="secondary" onClick={()=>onNew(term)}>Cadastrar durante a entrada</button>}
    {results.length>0&&<div className="ops-results">{results.map(p=><button key={p.id} type="button" className="secondary"
      onClick={()=>pick(p)}>{p.name} · {p.sku||p.barcode||p.unit}</button>)}</div>}
  </div>;
}
