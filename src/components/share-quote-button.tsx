'use client';

import { useState } from 'react';
import { MessageCircle, Share2 } from 'lucide-react';

type Props={message:string;pdfUrl:string;number:string};

export function ShareQuoteButton({message,pdfUrl,number}:Props){
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [prepared,setPrepared]=useState<File|null>(null);
  const sharePdf=async()=>{
    if(busy)return;
    setBusy(true);
    setNotice('');
    const fallback=()=>{
      window.location.assign(pdfUrl);
      setNotice('Anexe o PDF baixado à conversa no WhatsApp.');
    };
    try{
      if(!navigator.share||!navigator.canShare){fallback();return;}
      let file=prepared;
      if(!file){
        const response=await fetch(pdfUrl,{cache:'no-store'});
        if(!response.ok||!response.headers.get('content-type')?.includes('application/pdf')){
          setNotice('Não foi possível gerar o PDF. Abra a visualização para conferir.');
          return;
        }
        file=new File([await response.blob()],`orcamento-${number}.pdf`,{type:'application/pdf'});
      }
      if(!navigator.canShare({files:[file]})){fallback();return;}
      // A slow PDF render can outlive the browser's transient user activation.
      if(!prepared&&navigator.userActivation&&!navigator.userActivation.isActive){
        setPrepared(file);
        setNotice('PDF pronto. Toque novamente para escolher o aplicativo.');
        return;
      }
      setPrepared(null);
      await navigator.share({files:[file],title:`Orçamento #${number}`});
    }catch(error){
      if(!(error instanceof DOMException&&error.name==='AbortError')){
        setNotice('Não foi possível compartilhar. Baixe o PDF e anexe à conversa.');
      }
    }finally{setBusy(false);}
  };
  return <>
    <button type="button" className="quote-share-button" disabled={busy} onClick={sharePdf}>
      <Share2 size={17}/> {busy?'Preparando PDF…':'Compartilhar PDF'}
    </button>
    <button type="button" className="quote-share-button" onClick={()=>{
      const url=`https://wa.me/?text=${encodeURIComponent(message)}`;
      window.open(url,'_blank','noopener,noreferrer');
    }}><MessageCircle size={17}/> Enviar resumo no WhatsApp</button>
    {notice&&<small role="status" className="max-w-xs">{notice}</small>}
  </>;
}
