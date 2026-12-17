import { redirect } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, ChartNoAxesCombined, Layers3, ShieldCheck, Sparkles } from 'lucide-react';
import { Brand } from '@/components/brand';
import { BrandMark } from '@/components/brand-mark';
import { AuthForm } from '@/components/auth-form';
import { LoginServerStatus } from '@/components/login-server-status';
import { demoEnabled } from '@/lib/demo-enabled';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Acessar' };
export const dynamic = 'force-dynamic';

export default async function LoginPage({searchParams}:{searchParams:Promise<{destino?:string}>}) {
  const pdv=(await searchParams).destino==='pdv';
  const local = process.env.TR_CONTROL_MODE === 'local';
  const demo = demoEnabled();
  if (local || (!demo && process.env.NEXT_PUBLIC_SUPABASE_URL &&
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY))) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) redirect(pdv?'/pdv':'/app');
  }
  return <main className="grid min-h-screen lg:grid-cols-[1.04fr_.96fr]">
    <section className="relative hidden overflow-hidden bg-[#071426] px-12 py-10 text-white lg:flex lg:flex-col xl:px-20">
      <div className="absolute -right-40 -top-28 size-[480px] rounded-full bg-[#0065D1] opacity-[.13] blur-[90px]" />
      <div className="absolute -bottom-44 -left-32 size-[500px] rounded-full bg-[#00C8FF] opacity-[.16] blur-[100px]" />
      <div className="relative"><Brand light /></div>
      <div className="relative my-auto max-w-xl py-20">
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-[#00C8FF]"><Sparkles size={14} /> TR Control · Supreme Edition</div>
        <Image src="/brand/tr-control-dark.svg" alt="TR Control — Supreme Professional Edition. Seu comércio não pode parar." width={1000} height={280} sizes="(max-width: 1280px) 45vw, 570px" className="w-full max-w-[570px]" priority />
        <h1 className="mt-7 text-3xl font-bold leading-tight tracking-[-.04em]">Gestão inteligente.<br/><span className="text-[#61d8ff]">Operação com identidade própria.</span></h1><p className="mt-4 max-w-md text-base leading-7 text-[#aebbd1]">Vendas, produtos, estoque e finanças em uma operação local integrada.</p>
        <div className="mt-12 grid grid-cols-3 gap-3">
          {[{ icon: Layers3, title: 'Operação', detail: 'em um só lugar' }, { icon: ChartNoAxesCombined, title: 'Visão', detail: 'em tempo real' }, { icon: ShieldCheck, title: 'Dados', detail: 'protegidos' }].map(({ icon: Icon, title, detail }) => <div key={title} className="rounded-2xl border border-white/10 bg-white/[.045] p-4 backdrop-blur"><Icon size={22} className="mb-5 text-[#00C8FF]" /><div className="text-sm font-semibold">{title}</div><div className="mt-1 text-xs text-[#95a3bc]">{detail}</div></div>)}
        </div>
      </div>
      <div className="relative flex items-center justify-between text-xs text-[#aebbd1]"><span>© {new Date().getFullYear()} TR Design</span><span className="inline-flex items-center gap-1">Gestão completa. Controle inteligente. <ArrowUpRight size={13} /></span></div>
    </section>
    <section className="flex min-h-screen flex-col bg-[#fbfcff] px-6 py-7 sm:px-12 lg:px-16 xl:px-24"><div className="lg:hidden"><Brand /></div><div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-16"><div className="mb-8"><BrandMark size={56} /></div><span className="mb-2 text-xs font-bold uppercase tracking-[.18em] text-[#005DB8]">TR Design · Supreme Edition</span><h2 className="text-[2.5rem] font-semibold leading-tight tracking-[-.055em] text-[#111827]">Sua gestão começa aqui.</h2><p className="mb-7 mt-3 text-sm leading-6 text-[#66738b]">{demo?'Explore as empresas de exemplo e os fluxos de atendimento.':'Entre com seu usuário e senha para acessar os estabelecimentos autorizados.'}</p>{demo?<div className="rounded-2xl border border-[#cfe0f7] bg-[#eef6ff] p-5"><strong className="text-sm">Ambiente local de demonstração</strong><p className="mt-2 text-xs leading-5 text-[#536780]">Dados sintéticos, sem conexão com Supabase remoto. Este modo só abre no computador local.</p><Link href={pdv?'/pdv':'/app'} className="mt-4 inline-block rounded-xl bg-[#0065D1] px-5 py-3 text-xs font-bold text-white">Explorar demonstração</Link></div>:<AuthForm local={local} pdv={pdv} />}<div className="mt-8 border-t border-[#e9edf5] pt-5">{!demo&&<LoginServerStatus local={local}/>}<p className="mt-3 text-xs text-[#66738b]">TR Control 0.1.0 · prévia local Supreme</p></div></div></section>
  </main>;
}
