'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { requestPasswordReset, updatePassword } from '@/app/actions';

const inputClass = 'mt-2 h-12 w-full rounded-xl border border-[#dfe5ef] bg-white px-4 text-sm outline-none focus:border-[#007BFF] focus:ring-4 focus:ring-[#007BFF1c]';
const buttonClass = 'mt-5 h-12 w-full rounded-xl bg-[#0065D1] text-sm font-bold text-white disabled:opacity-60';

export function PasswordResetRequestForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, {});
  return <form action={action} className="space-y-4">
    <label className="block text-sm font-semibold text-[#273550]">E-mail profissional<input name="email" type="email" autoComplete="email" required className={inputClass} /></label>
    {state.error && <p role="alert" className="text-sm text-[#b42318]">{state.error}</p>}
    {state.message && <p role="status" className="text-sm text-[#047857]">{state.message}</p>}
    <button disabled={pending} className={buttonClass}>{pending ? 'Enviando...' : 'Enviar instruções'}</button>
    <Link href="/login" className="block text-center text-sm font-semibold text-[#005DB8]">Voltar ao acesso</Link>
  </form>;
}

export function PasswordUpdateForm() {
  const [state, action, pending] = useActionState(updatePassword, {});
  return <form action={action} className="space-y-4">
    {!state.message && <><label className="block text-sm font-semibold text-[#273550]">Nova senha<input name="password" type="password" autoComplete="new-password" minLength={8} required className={inputClass} /></label>
      <label className="block text-sm font-semibold text-[#273550]">Confirme a nova senha<input name="confirmation" type="password" autoComplete="new-password" minLength={8} required className={inputClass} /></label>
      {state.error && <p role="alert" className="text-sm text-[#b42318]">{state.error}</p>}
      <button disabled={pending} className={buttonClass}>{pending ? 'Atualizando...' : 'Atualizar senha'}</button></>}
    {state.message && <p role="status" className="text-sm text-[#047857]">{state.message}</p>}
    <Link href="/login" className="block text-center text-sm font-semibold text-[#005DB8]">Ir para o acesso</Link>
  </form>;
}
