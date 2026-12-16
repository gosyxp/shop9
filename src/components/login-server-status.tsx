'use client';

import { useEffect, useState } from 'react';
import { Database, Wifi } from 'lucide-react';

export function LoginServerStatus({local}:{local:boolean}){
  const [status,setStatus]=useState<'checking'|'available'|'unavailable'>(local?'checking':'unavailable');
  useEffect(()=>{
    if(!local)return;
    let active=true;
    const check=async()=>{
      try{const response=await fetch('/api/local/status',{cache:'no-store'});if(active)setStatus(response.ok?'available':'unavailable');}
      catch{if(active)setStatus('unavailable');}
    };
    void check();
    const timer=setInterval(check,15000);
    return()=>{active=false;clearInterval(timer);};
  },[local]);
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs" role="status"><span className={`inline-flex items-center gap-2 font-semibold ${status==='available'?'text-[#047857]':status==='checking'?'text-[#8a6700]':'text-[#b42318]'}`}><Database size={15}/>{local?status==='available'?'Servidor local disponível':status==='checking'?'Verificando servidor local':'Servidor local indisponível':'Acesso remoto'}</span>{local&&<span className="inline-flex items-center gap-2 text-[#66738b]"><Wifi size={15}/>A internet não é necessária para o modo local</span>}</div>;
}
