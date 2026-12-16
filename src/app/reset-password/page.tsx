import { redirect } from 'next/navigation';
import { Brand } from '@/components/brand';
import { PasswordUpdateForm } from '@/components/password-recovery-forms';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Definir nova senha' };

export default async function ResetPasswordPage() {
  if (process.env.TR_CONTROL_MODE === 'local') redirect('/login');
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/forgot-password?error=invalid-link');
  return <main className="min-h-screen bg-[#f5f7fb] p-6"><Brand href="/login" /><section className="mx-auto mt-20 max-w-md rounded-3xl border border-[#e8ecf3] bg-white p-8 shadow-sm"><h1 className="text-3xl font-semibold tracking-[-.04em] text-[#111827]">Definir nova senha</h1><p className="mb-8 mt-3 text-sm leading-6 text-[#66738b]">Escolha uma nova senha para sua conta.</p><PasswordUpdateForm /></section></main>;
}
