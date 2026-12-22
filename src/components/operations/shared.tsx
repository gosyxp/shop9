'use client';

import Link from 'next/link';
import {useRef,useState,useTransition} from 'react';
import type {DeskScope,Receipt} from '@/lib/desk';

// Browsers expose getRandomValues even when a trusted store LAN uses HTTP.
export function operationId(){
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&0x0f)|0x40;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('');
}

export function useOperation<T extends string>(scope:DeskScope,submit:(data:unknown)=>Promise<Receipt>){
  const [status,set]=useState<{error?:string;message?:string}>({});
  const [pending,start]=useTransition();
  const lock=useRef(false);
  const retry=useRef<{tag:string;key:string}|null>(null);
  function run(action:T,body:unknown,message:string,question?:string,done?:(r:Receipt)=>void){
    if(lock.current||pending||(question&&!window.confirm(question)))return;
    const tag=JSON.stringify([scope.co,scope.br,action,body]);
    const key=retry.current?.tag===tag?retry.current.key:operationId();
    lock.current=true;retry.current={tag,key};set({});
    start(async()=>{
      try{
        const result=await submit({co:scope.co,br:scope.br,key,action,body});
        if(result.error)set({error:result.error});
        else {retry.current=null;set({message});done?.(result)}
      }catch{set({error:'Sem confirmação. Confira o histórico antes de repetir. A mesma tentativa mantém o identificador.'})}
      finally{lock.current=false}
    });
  }
  const notice=(pending||status.error||status.message)?
    <div className="hub-status ops-status" role={status.error?'alert':'status'}><span>{pending?'Registrando…':status.error||status.message}</span>
      {!pending&&<button onClick={()=>set({})} type="button" aria-label="Fechar aviso">×</button>}</div>:null;
  return {run,pending,notice,fail:(error:string)=>set({error}),message:(message:string)=>set({message})};
}
export type Operation<T extends string>=ReturnType<typeof useOperation<T>>;

export function Pager({page,count,size,href}:{page:number;count:number;size:number;href:(page:number)=>string}){
  if(page===1&&count<=size)return null;
  return <nav className="hub-head" aria-label="Paginação">
    {page>1?<Link href={href(page-1)}>Anterior</Link>:<span/>}
    <small>Página {page} de {Math.max(1,Math.ceil(count/size))} · {count} registros</small>
    {page*size<count?<Link href={href(page+1)}>Próxima</Link>:<span/>}
  </nav>;
}
export function value(form:FormData,name:string){return String(form.get(name)??'').trim()}
export function askForm(callback:(form:FormData,element:HTMLFormElement)=>void){
  return (e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();callback(new FormData(e.currentTarget),e.currentTarget)};
}
