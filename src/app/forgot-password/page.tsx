import { Brand } from '@/components/brand';
import Link from 'next/link';
import { PasswordResetRequestForm } from '@/components/password-recovery-forms';

export const metadata = { title: 'Recuperar senha' };

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const local = process.env.TR_CONTROL_MODE === 'local';
  return <main className="min-h-screen bg-[#f5f7fb] p-6"><Brand href="/login" /><section className="mx-auto mt-20 max-w-md rounded-3xl border border-[#e8ecf3] bg-white p-8 shadow-sm"><h1 className="text-3xl font-semibold tracking-[-.04em] text-[#111827]">Recuperar senha</h1><p className="mb-8 mt-3 text-sm leading-6 text-[#66738b]">{local?'Solicite ao administrador do servidor local a redefinição da sua senha.':'Informe seu e-mail para receber as instruções de recuperação.'}</p>{!local && error === 'invalid-link' && <p role="alert" className="mb-5 rounded-xl bg-[#fff1f2] p-3 text-sm text-[#b42318]">O link expirou ou é inválido. Solicite outro e-mail.</p>}{local?<Link href="/login" className="font-semibold text-[#005DB8]">Voltar ao login</Link>:<PasswordResetRequestForm />}</section></main>;
}
