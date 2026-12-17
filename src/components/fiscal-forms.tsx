'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { reserveSyntheticFiscalNumber, saveFiscalProduct, saveFiscalProfile, saveFiscalSettings, validateFiscalXml, type FiscalActionState } from '@/app/fiscal-actions';

type Establishment={legal_name:string;cnpj:string|null;state_registration:string|null;tax_regime:string|null;uf:string|null;city_ibge:string|null;postal_code:string|null;street:string|null;street_number:string|null};
type Profile={id:string;name:string;operation:string;cfop:string|null;effective_from:string;effective_until:string|null;legal_basis:string;notes:string};
type Product={id:string;name:string;sku:string|null};
type ProductFiscal={product_id:string;ncm:string|null;cest:string|null;origin:string|null;gtin:string|null;commercial_unit:string|null;taxable_unit:string|null;unit_conversion:number|null;profile_id:string|null};
const input='mt-1 block h-10 w-full rounded-lg border border-[#cdd9e9] bg-white px-3 text-sm text-[#0b1b34]';
function Feedback({state}:{state:FiscalActionState}){return <>{state.error&&<p role="alert" className="col-span-full rounded-lg bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}{state.success&&<p role="status" className="col-span-full rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{state.success}</p>}</>;}
function Scope({companyId,branchId}:{companyId:string;branchId:string}){return <><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/></>;}
function useRefresh(success?:string){const router=useRouter();useEffect(()=>{if(success)router.refresh();},[success,router]);}
export function FiscalNumberForm({companyId,branchId,draftId}:{companyId:string;branchId:string;draftId:string}){
 const [state,action,pending]=useActionState(reserveSyntheticFiscalNumber,{});useRefresh(state.success);
 return <form action={action} className="flex flex-wrap items-end gap-3"><Scope companyId={companyId} branchId={branchId}/>
  <input type="hidden" name="draft_id" value={draftId}/>
  <label className="text-xs font-semibold">Série de ensaio<input className={`${input} w-28`} name="series" type="number" min="1" max="999" defaultValue="1" required/></label>
  <button disabled={pending} className="h-10 rounded-lg bg-[#075bc5] px-4 text-sm font-bold text-white disabled:opacity-50">{pending?'Reservando...':'Reservar número sintético'}</button>
  <Feedback state={state}/></form>;
}
export function FiscalXsdForm({companyId,branchId}:{companyId:string;branchId:string}){
 const [state,action,pending]=useActionState(validateFiscalXml,{});
 return <form action={action} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
  <Scope companyId={companyId} branchId={branchId}/>
  <label className="text-xs font-semibold">Tipo de XML<select className={input} name="kind" defaultValue="55"><option value="55">NF-e modelo 55</option><option value="65">NFC-e modelo 65</option><option value="event">Detalhe de evento do pacote 010i</option></select></label>
  <label className="text-xs font-semibold">Código de evento (quando aplicável)<input className={input} name="event_code" inputMode="numeric" maxLength={6} placeholder="211134"/></label>
  <label className="text-xs font-semibold md:col-span-2">Arquivo XML<input className="mt-1 block w-full rounded-lg border border-[#cdd9e9] p-2 text-sm" name="file" type="file" accept=".xml" required/></label>
  <button disabled={pending} className="rounded-lg bg-[#075bc5] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{pending?'Validando...':'Validar XSD local'}</button>
  {state.error&&<p role="alert" className="text-sm text-red-700 md:col-span-3">{state.error}</p>}
  {state.valid!==undefined&&<div role="status" className="text-sm md:col-span-3"><strong>{state.valid?'Estrutura aceita':'Estrutura recusada'} pelo {state.package}</strong><p>Validação estrutural local; sem assinatura, transmissão ou autorização fiscal.</p>{!!state.issues?.length&&<ul className="mt-2 list-disc pl-5">{state.issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>}</div>}
 </form>;
}
export function FiscalSettingsForm({companyId,branchId,value}:{companyId:string;branchId:string;value?:Establishment|null}){
 const [state,action,pending]=useActionState(saveFiscalSettings,{});useRefresh(state.success);
 return <form action={action} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Scope companyId={companyId} branchId={branchId}/>
  <label className="text-xs font-semibold md:col-span-2">Razão social<input className={input} name="legal_name" required maxLength={160} defaultValue={value?.legal_name??''}/></label>
  <label className="text-xs font-semibold">CNPJ ou CPF da filial (sintético)<input className={input} name="cnpj" inputMode="numeric" pattern="[0-9]{11}([0-9]{3})?" maxLength={14} placeholder="Somente números" defaultValue={value?.cnpj??''}/><span className="block mt-1 font-normal">Usado para conferir o destinatário do XML de entrada.</span></label>
  <label className="text-xs font-semibold">Inscrição estadual<input className={input} name="state_registration" maxLength={30} defaultValue={value?.state_registration??''}/></label>
  <label className="text-xs font-semibold">Regime tributário<select className={input} name="tax_regime" defaultValue={value?.tax_regime??''}><option value="">Selecionar</option><option value="simples">Simples Nacional</option><option value="normal">Regime normal</option><option value="mei">MEI</option></select></label>
  <label className="text-xs font-semibold">UF<input className={input} name="uf" maxLength={2} defaultValue={value?.uf??''} placeholder="BA"/></label>
  <label className="text-xs font-semibold">Código IBGE do município<input className={input} name="city_ibge" inputMode="numeric" maxLength={7} defaultValue={value?.city_ibge??''}/></label>
  <label className="text-xs font-semibold">CEP<input className={input} name="postal_code" inputMode="numeric" maxLength={8} defaultValue={value?.postal_code??''}/></label>
  <label className="text-xs font-semibold md:col-span-2">Logradouro<input className={input} name="street" maxLength={160} defaultValue={value?.street??''}/></label>
  <label className="text-xs font-semibold">Número<input className={input} name="street_number" maxLength={30} defaultValue={value?.street_number??''}/></label>
  <div className="flex items-end"><button disabled={pending} className="h-10 rounded-lg bg-[#075bc5] px-5 text-sm font-bold text-white disabled:opacity-50">{pending?'Salvando...':'Salvar estabelecimento'}</button></div><Feedback state={state}/>
 </form>;
}
export function FiscalProfileForm({companyId,branchId,profile}:{companyId:string;branchId:string;profile?:Profile}){
 const [state,action,pending]=useActionState(saveFiscalProfile,{});useRefresh(state.success);
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
 const today=`${parts.year}-${parts.month}-${parts.day}`;
 return <form action={action} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Scope companyId={companyId} branchId={branchId}/><input type="hidden" name="id" value={profile?.id??''}/>
  <label className="text-xs font-semibold md:col-span-2">Nome do perfil<input className={input} name="name" required maxLength={120} defaultValue={profile?.name??''}/></label>
  <label className="text-xs font-semibold">Operação<select className={input} name="operation" defaultValue={profile?.operation??'internal_sale'}><option value="internal_sale">Venda interna</option><option value="interstate_sale">Venda interestadual</option><option value="purchase">Compra</option></select></label>
  <label className="text-xs font-semibold">CFOP a revisar<input className={input} name="cfop" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={profile?.cfop??''}/></label>
  <label className="text-xs font-semibold">Início da vigência<input className={input} name="effective_from" type="date" required defaultValue={profile?.effective_from??today}/></label>
  <label className="text-xs font-semibold">Fim da vigência<input className={input} name="effective_until" type="date" defaultValue={profile?.effective_until??''}/></label>
  <label className="text-xs font-semibold md:col-span-2">Fundamento legal informado pelo contador<input className={input} name="legal_basis" maxLength={500} defaultValue={profile?.legal_basis??''}/></label>
  <label className="text-xs font-semibold md:col-span-2">Observações<input className={input} name="notes" maxLength={1000} defaultValue={profile?.notes??''}/></label>
  <div className="flex items-end"><button disabled={pending} className="h-10 rounded-lg bg-[#075bc5] px-5 text-sm font-bold text-white disabled:opacity-50">{pending?'Salvando...':profile?'Atualizar perfil':'Criar perfil'}</button></div><Feedback state={state}/>
 </form>;
}
export function FiscalProductForm({companyId,branchId,products,profiles,records}:{companyId:string;branchId:string;products:Product[];profiles:Profile[];records:ProductFiscal[]}){
 const [state,action,pending]=useActionState(saveFiscalProduct,{});useRefresh(state.success);
 return <form action={action} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Scope companyId={companyId} branchId={branchId}/>
  <label className="text-xs font-semibold md:col-span-2">Produto<select className={input} name="product_id" required onChange={event=>{const row=records.find(item=>item.product_id===event.target.value);const form=event.currentTarget.form;if(!form)return;for(const field of ['ncm','cest','origin','gtin','commercial_unit','taxable_unit','unit_conversion','profile_id'] as const){const el=form.elements.namedItem(field) as HTMLInputElement|HTMLSelectElement|null;if(el)el.value=row?.[field]?.toString()??'';}}}><option value="">Selecione um produto</option>{products.map(row=><option key={row.id} value={row.id}>{row.sku??'—'} · {row.name}</option>)}</select></label>
  <label className="text-xs font-semibold">Perfil fiscal<select className={input} name="profile_id"><option value="">A definir</option>{profiles.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
  <label className="text-xs font-semibold">NCM<input className={input} name="ncm" inputMode="numeric" pattern="[0-9]{8}" maxLength={8}/></label>
  <label className="text-xs font-semibold">CEST<input className={input} name="cest" inputMode="numeric" pattern="[0-9]{7}" maxLength={7}/></label>
  <label className="text-xs font-semibold">Origem<select className={input} name="origin"><option value="">A definir</option>{Array.from({length:9},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label>
  <label className="text-xs font-semibold">GTIN<input className={input} name="gtin" inputMode="numeric" maxLength={14}/></label>
  <label className="text-xs font-semibold">Unidade comercial<input className={input} name="commercial_unit" maxLength={6}/></label>
  <label className="text-xs font-semibold">Unidade tributável<input className={input} name="taxable_unit" maxLength={6}/></label>
  <label className="text-xs font-semibold">Conversão<input className={input} name="unit_conversion" inputMode="decimal" placeholder="1,000000"/></label>
  <div className="flex items-end"><button disabled={pending} className="h-10 rounded-lg bg-[#075bc5] px-5 text-sm font-bold text-white disabled:opacity-50">{pending?'Salvando...':'Salvar produto fiscal'}</button></div><Feedback state={state}/>
 </form>;
}
