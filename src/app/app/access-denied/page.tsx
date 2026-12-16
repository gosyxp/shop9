import { ShieldAlert } from 'lucide-react';
import { signOut } from '@/app/actions';
import { Brand } from '@/components/brand';
import { getMemberships } from '@/lib/auth';

export const metadata = { title: 'Acesso a filial pendente' };

export default async function AccessDeniedPage() {
  await getMemberships();
  return <main className="min-h-screen bg-[#f5f7fb]"><header className="border-b border-[#e8ecf3] bg-white px-6 py-5"><Brand /></header><section className="mx-auto mt-20 max-w-lg rounded-3xl border border-[#e8ecf3] bg-white p-8 shadow-sm"><div className="mb-6 grid size-12 place-items-center rounded-xl bg-[#fff2e8] text-[#b77335]"><ShieldAlert size={24} /></div><h1 className="text-2xl font-semibold tracking-[-.04em]">Acesso à filial pendente</h1><p className="mt-3 text-sm leading-6 text-[#66738b]">Sua conta está vinculada a uma empresa, mas ainda não há uma filial ativa liberada para você. Peça ao administrador da empresa para revisar seu acesso.</p><form action={signOut}><button className="mt-7 rounded-xl bg-[#0065D1] px-5 py-3 text-sm font-semibold text-white">Sair da conta</button></form></section></main>;
}
