'use client';

import { useActionState, useState } from 'react';
import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { signIn, signUp } from '@/app/actions';

export function AuthForm({ local = false, pdv = false }: { local?: boolean; pdv?: boolean }) {
  const [register, setRegister] = useState(false);
  const [visible, setVisible] = useState(false);
  const [loginState, loginAction, loginPending] = useActionState(signIn, {});
  const [registerState, registerAction, registerPending] = useActionState(signUp, {});
  const state = register && !local ? registerState : loginState;
  const pending = register && !local ? registerPending : loginPending;

  return <form action={register && !local ? registerAction : loginAction} className="space-y-5">
    {pdv && !register && <input type="hidden" name="destino" value="pdv" />}
    <div><label htmlFor="email" className="mb-2 block text-sm font-semibold text-[#273550]">E-mail profissional</label><input id="email" name="email" type="email" autoComplete="email" required placeholder="voce@empresa.com.br" className="h-12 w-full rounded-xl border border-[#dfe5ef] bg-white px-4 text-sm outline-none transition focus:border-[#007BFF] focus:ring-4 focus:ring-[#007BFF1c]" /></div>
    <div><label htmlFor="password" className="mb-2 block text-sm font-semibold text-[#273550]">Senha</label><div className="relative"><input id="password" name="password" type={visible ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : 1} placeholder={register ? 'Mínimo de 8 caracteres' : 'Sua senha'} className="h-12 w-full rounded-xl border border-[#dfe5ef] bg-white px-4 pr-12 text-sm outline-none transition focus:border-[#007BFF] focus:ring-4 focus:ring-[#007BFF1c]" /><button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} className="absolute right-4 top-3.5 text-[#8190a7]">{visible ? <EyeOff size={19} /> : <Eye size={19} />}</button></div></div>
    {state.error && <p role="alert" className="rounded-xl bg-[#fff1f2] px-4 py-3 text-sm text-[#b42318]">{state.error}</p>}
    {state.message && <p role="status" className="rounded-xl bg-[#e9f9f2] px-4 py-3 text-sm text-[#047857]">{state.message}</p>}
    <button disabled={pending} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0065D1] text-sm font-bold text-white shadow-[0_10px_25px_#007BFF2f] transition hover:bg-[#2857df] disabled:opacity-60">{pending ? <LoaderCircle className="animate-spin" size={18} /> : <>{register ? 'Criar minha conta' : 'Entrar no TR Control'}<ArrowRight size={18} /></>}</button>
    {!register && !local && <p className="text-center text-sm"><Link href="/forgot-password" className="font-semibold text-[#005DB8] hover:underline">Esqueceu a senha?</Link></p>}
    {!local && <p className="text-center text-sm text-[#66738b]">{register ? 'Já possui uma conta?' : 'Primeiro acesso?'} <button type="button" onClick={() => setRegister(!register)} className="font-bold text-[#005DB8] hover:underline">{register ? 'Entrar' : 'Criar conta'}</button></p>}
  </form>;
}
