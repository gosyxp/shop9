'use client';

import Link from 'next/link';
import {useState,useEffect} from 'react';
import {BookmarkPlus,X} from 'lucide-react';
import {type DeskScope} from '@/lib/desk';
import {askForm,value} from './shared';

type View={label:string;query:string};
export function SavedFilters({scope,path,query}:{scope:DeskScope;path:string;query:string}){
  const key='tr:filters:'+scope.employee+':'+path;
  const [views,set]=useState<View[]>([]);
  const [error,warn]=useState('');
  useEffect(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem(key)||'[]');
      if(Array.isArray(saved))queueMicrotask(()=>set(saved.filter(v=>typeof v?.label==='string'&&typeof v.query==='string'&&
        v.query.startsWith('?')&&v.query.length<3000).slice(0,15)));
    }catch{/* No saved views on this device. */}
  },[key]);
  const persist=(next:View[])=>{
    try{localStorage.setItem(key,JSON.stringify(next));set(next);warn('')}
    catch{warn('O navegador bloqueou o armazenamento das preferências.')}
  };
  return <details className="ops-filters">
    <summary><BookmarkPlus size={17}/> Meus filtros{views.length>0?' · '+views.length:''}</summary>
    <div className="hub-row">{views.map(v=><span className="hub-chip" key={v.label}>
      <Link className="hub-link" href={path+v.query}>{v.label}</Link>
      <button className="secondary" type="button" aria-label={'Excluir filtro '+v.label}
        onClick={()=>persist(views.filter(i=>i!==v))}><X size={15}/></button></span>)}</div>
    <form className="hub-row" onSubmit={askForm((f,node)=>{
      const label=value(f,'label');if(!label)return;
      const next=views.filter(v=>v.label!==label);
      if(next.length>=15){warn('Remova um filtro antes de salvar outro.');return}
      persist([{label,query:query||'?'},...next]);node.reset();
    })}>
      <label>Nome do filtro aplicado<input name="label" placeholder="Minha conferência" required maxLength={45}/></label>
      <button className="secondary">Salvar filtro atual</button>
    </form>
    <small>Salvo neste navegador para seu perfil e filial. O mesmo nome atualiza o filtro.</small>
    {error&&<div role="alert">{error}</div>}
  </details>;
}
