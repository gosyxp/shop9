'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { Camera, Package, Trash2 } from 'lucide-react';
import { productPhotoUrl } from '@/lib/product-photo-url';

export function ProductPhotoManager({company,branch,product,name,initialPhoto,canWrite}:{company:string;branch:string;product:string;name:string;initialPhoto:boolean;canWrite:boolean}){
  const router=useRouter();
  const fileRef=useRef<HTMLInputElement>(null);
  const [hasPhoto,setHasPhoto]=useState(initialPhoto);
  const [version,setVersion]=useState(0);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const url=`${productPhotoUrl(company,branch,product,'full')}&v=${version}`;
  async function upload(file:File){
    setBusy(true);setMessage('');
    const body=new FormData();body.set('company',company);body.set('branch',branch);body.set('product',product);body.set('file',file);
    try{
      const response=await fetch('/api/products/photo',{method:'POST',body,cache:'no-store'});
      const result=await response.json() as {error?:string};
      if(!response.ok)throw new Error(result.error??'Não foi possível salvar a fotografia.');
      setHasPhoto(true);setVersion(value=>value+1);setMessage('Fotografia salva.');router.refresh();
    }catch(error){setMessage(error instanceof Error?error.message:'Falha no envio.');}
    finally{setBusy(false);if(fileRef.current)fileRef.current.value='';}
  }
  async function remove(){
    if(!window.confirm('Remover a fotografia deste produto?'))return;
    setBusy(true);setMessage('');
    try{
      const response=await fetch(productPhotoUrl(company,branch,product),{method:'DELETE',cache:'no-store'});
      const result=await response.json() as {error?:string};
      if(!response.ok)throw new Error(result.error??'Não foi possível remover a fotografia.');
      setHasPhoto(false);setMessage('Fotografia removida.');router.refresh();
    }catch(error){setMessage(error instanceof Error?error.message:'Falha ao remover.');}
    finally{setBusy(false);}
  }
  return <section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-6" aria-label="Fotografia do produto">
    <h2 className="font-semibold">Fotografia</h2>
    <div className="mt-4 flex h-56 items-center justify-center overflow-hidden rounded-xl bg-[#f1f5f9]">
      {hasPhoto?<Image unoptimized src={url} width={320} height={220} alt={`Fotografia de ${name}`} className="h-full w-full object-contain"/>:<Package size={60} className="text-[#9aacca]" aria-label="Produto sem fotografia"/>}
    </div>
    {canWrite&&<div className="mt-4 flex flex-wrap gap-2"><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#0065D1] px-4 py-2 text-xs font-semibold text-white"><Camera size={16}/>{hasPhoto?'Alterar fotografia':'Adicionar fotografia'}<input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(file)void upload(file);}}/></label>{hasPhoto&&<button type="button" disabled={busy} onClick={()=>void remove()} className="inline-flex items-center gap-2 rounded-lg border border-[#dfbcc1] px-4 py-2 text-xs font-semibold text-[#a12633]"><Trash2 size={16}/>Remover</button>}</div>}
    <p className="mt-3 text-xs text-[#71809a]">JPEG, PNG ou WebP até 5 MB. A imagem é comprimida, armazenada no banco local e exibida apenas a usuários autorizados.</p>
    {message&&<p role="status" className="mt-2 text-xs">{message}</p>}
  </section>;
}
