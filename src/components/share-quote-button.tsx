'use client';

import { MessageCircle } from 'lucide-react';

export function ShareQuoteButton({message}:{message:string}){
  return <button type="button" className="quote-share-button" onClick={()=>{
    const url=`https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url,'_blank','noopener,noreferrer');
  }}><MessageCircle size={17}/> Enviar resumo no WhatsApp</button>;
}
