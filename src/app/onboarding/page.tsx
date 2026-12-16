import { redirect } from 'next/navigation';
import { Building2, Check, ShieldCheck } from 'lucide-react';
import { Brand } from '@/components/brand';
import { OnboardingForm } from '@/components/onboarding-form';
import { getMemberships } from '@/lib/auth';

export const metadata = { title: 'Configurar empresa' };

export default async function OnboardingPage() {
  const { memberships } = await getMemberships();
  if (memberships.length) redirect('/app');
  return <main className="min-h-screen bg-[#f5f7fb]"><header className="border-b border-[#e8ecf3] bg-white px-6 py-5 sm:px-12"><Brand /></header><div className="mx-auto grid max-w-6xl gap-12 px-6 py-14 lg:grid-cols-[.72fr_1.28fr] lg:gap-20 lg:py-24"><section className="pt-2"><span className="text-xs font-bold uppercase tracking-[.18em] text-[#005DB8]">Primeiros passos</span><h1 className="mt-4 text-4xl font-semibold leading-tight tracking-[-.06em] sm:text-5xl">Seu negócio merece uma gestão melhor.</h1><p className="mt-5 max-w-sm text-sm leading-7 text-[#66738b]">Configure sua empresa e comece com uma base segura para crescer. Você poderá adicionar filiais e equipe conforme sua operação evoluir.</p><div className="mt-10 space-y-4">{['Dados isolados e protegidos', 'Estrutura preparada para filiais', 'Recursos adaptados ao seu segmento'].map(item => <div key={item} className="flex items-center gap-3 text-sm text-[#3b4a64]"><span className="grid size-8 place-items-center rounded-full bg-[#e8efff] text-[#005DB8]"><Check size={16} /></span>{item}</div>)}</div></section><section className="rounded-[28px] border border-[#e9edf5] bg-white p-6 shadow-[0_25px_80px_#182c5a0a] sm:p-10"><div className="mb-8 flex size-12 items-center justify-center rounded-2xl bg-[#eaf0ff] text-[#005DB8]"><Building2 size={24} /></div><h2 className="text-2xl font-semibold tracking-[-.045em]">Cadastre sua empresa</h2><p className="mb-8 mt-2 text-sm text-[#66738b]">Preencha os dados essenciais para criar seu espaço de trabalho.</p><OnboardingForm /><div className="mt-7 flex items-start gap-2 text-xs leading-5 text-[#9aa6b8]"><ShieldCheck size={16} className="shrink-0" /> Seus dados serão acessíveis apenas às pessoas autorizadas da sua empresa.</div></section></div></main>;
}
