'use client';

import { useActionState } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import { createCompany } from '@/app/actions';
import { segments } from '@/lib/segments';

const input = 'h-12 w-full rounded-xl border border-[#dfe5ef] bg-white px-4 text-sm outline-none transition focus:border-[#007BFF] focus:ring-4 focus:ring-[#007BFF1c]';

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createCompany, {});
  return <form action={action} className="grid gap-5 sm:grid-cols-2">
    <label className="block text-sm font-semibold text-[#273550]">Nome fantasia<input name="trade_name" required minLength={2} maxLength={120} placeholder="Como seus clientes conhecem a empresa" className={`mt-2 ${input}`} /></label>
    <label className="block text-sm font-semibold text-[#273550]">Razão social<input name="legal_name" required minLength={2} maxLength={160} placeholder="Nome registrado" className={`mt-2 ${input}`} /></label>
    <label className="block text-sm font-semibold text-[#273550]">CPF ou CNPJ<input name="tax_id" required inputMode="numeric" placeholder="Somente números ou formatado" className={`mt-2 ${input}`} /></label>
    <label className="block text-sm font-semibold text-[#273550]">Segmento<select name="segment" required defaultValue="" className={`mt-2 ${input}`}><option value="" disabled>Selecione o segmento</option>{segments.map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label>
    <label className="block text-sm font-semibold text-[#273550] sm:col-span-2">Nome da primeira filial<input name="branch_name" required minLength={2} maxLength={120} defaultValue="Matriz" className={`mt-2 ${input}`} /></label>
    {state.error && <p role="alert" className="rounded-xl bg-[#fff1f2] px-4 py-3 text-sm text-[#b42318] sm:col-span-2">{state.error}</p>}
    <button disabled={pending} className="mt-2 flex h-12 items-center justify-center gap-2 rounded-xl bg-[#0065D1] px-6 text-sm font-bold text-white shadow-[0_10px_25px_#007BFF2f] hover:bg-[#2857df] disabled:opacity-60 sm:col-span-2">{pending ? <LoaderCircle className="animate-spin" size={18} /> : <>Criar empresa e começar <ArrowRight size={18} /></>}</button>
  </form>;
}
