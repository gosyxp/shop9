'use client';

import Link from 'next/link';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {usePathname,useRouter} from 'next/navigation';
import {ArrowDown,ArrowUp,Star} from 'lucide-react';
import {basePath,type DeskScope} from '@/lib/desk';
import {blocks,popular,preferenceId,readPreferences,shortcuts,workspacePath,type Preferences,type Section} from '@/lib/workspace';

const updates='tr-v3-settings';
const session=new Map<string,string>();
function subscribe(callback:()=>void){
  window.addEventListener('storage',callback);window.addEventListener(updates,callback);
  return ()=>{window.removeEventListener('storage',callback);window.removeEventListener(updates,callback)};
}
const empty=()=>'';
function get(id:string){
  if(session.has(id))return session.get(id)!;
  try{return localStorage.getItem(id)||''}catch{return ''}
}
export type PersonalProps={scope:DeskScope;role:string;demo:boolean};
export function usePersonal({scope,role,demo}:PersonalProps){
  const key=preferenceId(scope);
  const options=useMemo(()=>shortcuts(role,demo),[role,demo]);
  const raw=useSyncExternalStore(subscribe,()=>get(key),empty);
  const prefs=useMemo(()=>readPreferences(raw,options),[raw,options]);
  const change=useCallback((apply:(p:Preferences)=>Preferences)=>{
    const result=JSON.stringify(apply(readPreferences(get(key),options)));
    try{localStorage.setItem(key,result);session.delete(key)}
    catch{session.set(key,result)}
    window.dispatchEvent(new Event(updates));
  },[key,options]);
  return {prefs,options,change,temporary:session.has(key)};
}
export type Personal=ReturnType<typeof usePersonal>;

export function useWorkspaceNavigation(props:PersonalProps){
  const info=usePersonal(props);
  const {options,change,prefs}=info;
  const path=usePathname(),router=useRouter(),base=basePath(props.scope);
  const active=workspacePath(path,base,options),previous=useRef('');
  useEffect(()=>{
    if(previous.current===path)return;
    previous.current=path;
    if(active)change(p=>({...p,visits:{...p.visits,[active]:(p.visits[active]||0)+1}}));
  },[active,path,change]);
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.repeat||e.isComposing||!e.altKey||!e.shiftKey||e.ctrlKey||e.metaKey||
        document.querySelector('dialog[open]')||(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable]')))return;
      const letter=e.code.replace(/^(Key|Digit)/,'');
      const href=Object.keys(prefs.keys).find(k=>prefs.keys[k]===letter);
      if(!href)return;
      e.preventDefault();
      router.push(base+'/'+href);
    };
    window.addEventListener('keydown',handler);
    return ()=>window.removeEventListener('keydown',handler);
  },[prefs.keys,router,base]);
  return info;
}

export function FavoriteLinks({info,base,frequent=false}:{info:Personal;base:string;frequent?:boolean}){
  const {options,prefs}=info;
  const selected=frequent?popular(prefs):prefs.favorites;
  return <div className="ops-chips">{selected.length?selected.map(s=>{
    const entry=options.find(o=>o.slug===s);
    return entry?<Link key={s} href={base+'/'+s} className="hub-link">{entry.label}
      {prefs.keys[s]&&<kbd>Alt ⇧ {prefs.keys[s]}</kbd>}</Link>:null;
  }):<small>{frequent?'Os módulos mais usados aparecem aqui conforme você navega.':'Escolha seus favoritos em Personalizar.'}</small>}</div>;
}

export function Personalize({info,manager}:{info:Personal;manager:boolean}){
  const {prefs,options,change,temporary}=info;
  const [warning,set]=useState('');
  function favorite(slug:string){
    set('');
    if(!prefs.favorites.includes(slug)&&prefs.favorites.length>=12)return set('Use até 12 favoritos. Retire um para adicionar outro.');
    change(p=>({...p,favorites:p.favorites.includes(slug)?p.favorites.filter(s=>s!==slug):[...p.favorites,slug]}));
  }
  function move(slug:string,by:number){
    change(p=>{
      const list=p.favorites.slice(),i=list.indexOf(slug);
      if(i<0||i+by<0||i+by>=list.length)return p;
      list.splice(i,1);list.splice(i+by,0,slug);return {...p,favorites:list};
    });
  }
  function assign(slug:string,key:string){
    const used=options.find(o=>prefs.keys[o.slug]===key&&o.slug!==slug);
    if(used)return set('Essa tecla já está em uso por '+used.label+'. Escolha outra.');
    set('');change(p=>({...p,keys:{...p.keys,[slug]:key}}));
  }
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2>Meu ambiente</h2><div className="ops-toggle">
        {['Simplificado','Avançado'].map((v,i)=><button key={v} className="secondary" aria-pressed={prefs.simple===(i===0)}
          onClick={()=>change(p=>({...p,simple:i===0}))}>{v}</button>)}
      </div></div>
      <p>O menu simplificado mostra os módulos principais e seus favoritos. A busca continua disponível para todas as funções do seu perfil.</p>
      <h3>Blocos do painel</h3>
      <div className="ops-chips">{(Object.keys(blocks) as Section[]).filter(k=>manager||k==='popular').map(k=>
        <label key={k} className="ops-inline"><input type="checkbox" checked={!prefs.hidden.includes(k)}
          onChange={()=>change(p=>({...p,hidden:p.hidden.includes(k)?p.hidden.filter(x=>x!==k):[...p.hidden,k]}))}/>{blocks[k]}</label>)}</div>
      <small>{temporary?'Armazenamento indisponível. As preferências valem apenas para esta sessão.':
        'Preferências salvas neste dispositivo para seu usuário e filial. A frequência de uso registra apenas o nome do módulo e o número de acessos.'}</small>
      <div className="hub-row">
        <button className="secondary" onClick={()=>change(p=>({...p,visits:{}}))}>Zerar frequência</button>
        <button className="secondary" onClick={()=>{if(confirm('Restaurar o menu, os atalhos e os blocos padrão?')){set('');change(()=>readPreferences('',options))}}}>Restaurar padrão</button>
      </div>
    </section>
    <section className="hub-panel"><h2>Favoritos e atalhos</h2>
      <p>Marque até 12 funções e ajuste a ordem. Para usar um atalho fora dos campos de digitação, pressione Alt + Shift e a tecla escolhida.</p>
      {warning&&<div role="alert" className="ops-status hub-status negative">{warning}</div>}
      <div className="ops-prefs">{options.slice().sort((a,b)=>(prefs.favorites.indexOf(a.slug)+13)%13-(prefs.favorites.indexOf(b.slug)+13)%13)
        .map(({slug,label})=>{
          const i=prefs.favorites.indexOf(slug);
          return <div className="hub-head" key={slug}>
            <button type="button" className="secondary" aria-pressed={i>=0} onClick={()=>favorite(slug)}>
              <Star size={16} fill={i>=0?'currentColor':'none'}/>{label}</button>
            <div className="ops-chips">
              {i>=0&&<>
                <button type="button" className="secondary" aria-label={'Subir '+label} disabled={!i} onClick={()=>move(slug,-1)}><ArrowUp size={15}/></button>
                <button type="button" className="secondary" aria-label={'Descer '+label} disabled={i===prefs.favorites.length-1} onClick={()=>move(slug,1)}><ArrowDown size={15}/></button>
              </>}
              <select aria-label={'Atalho de '+label} value={prefs.keys[slug]||''} onChange={e=>assign(slug,e.target.value)}>
                <option value="">Sem atalho</option>
                {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789').map(k=><option key={k} value={k}>Alt ⇧ {k}</option>)}
              </select>
            </div>
          </div>;
        })}</div>
    </section>
  </>;
}
