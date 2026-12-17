'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth';
import { segments } from '@/lib/segments';
import { isValidTaxId } from '@/lib/tax-id';
import { getSiteUrl } from '@/lib/site-url';
import { stationBranchId } from '@/lib/station-branch';

export type FormState = { error?: string; message?: string };

const loginSchema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email()), password: z.string().min(1) });
export async function signIn(_state: FormState, form: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: 'Informe um e-mail e uma senha válidos.' };
  const supabase = await createClient();
  let error: { message: string } | null;
  try { ({ error } = await supabase.auth.signInWithPassword(parsed.data)); }
  catch (cause) { return { error: cause instanceof Error && cause.message.includes('HTTPS')
    ? cause.message : 'Servidor ou banco local indisponível. Tente novamente após a recuperação.' }; }
  if (error) return { error: 'E-mail ou senha inválidos.' };
  redirect(form.get('destino') === 'pdv' ? '/pdv' : '/app');
}

const registerSchema = loginSchema.extend({ password: z.string().min(8) });
export async function signUp(_state: FormState, form: FormData): Promise<FormState> {
  if (process.env.TR_CONTROL_MODE === 'local') return { error: 'Cadastros locais exigem autorização administrativa.' };
  const parsed = registerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: 'Use um e-mail válido e senha de ao menos 8 caracteres.' };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp(parsed.data);
  if (error) return { error: 'Não foi possível criar a conta. Verifique os dados e tente novamente.' };
  if (!data.session) return { message: 'Conta criada. Confirme seu e-mail e depois entre.' };
  redirect('/onboarding');
}

export async function signOut() {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error('Não foi possível encerrar a sessão. Tente novamente.');
  redirect('/login');
}

const resetRequestSchema = z.object({ email: z.email() });
export async function requestPasswordReset(_state: FormState, form: FormData): Promise<FormState> {
  if (process.env.TR_CONTROL_MODE === 'local') return { error: 'Solicite a recuperação ao administrador do servidor local.' };
  const parsed = resetRequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: 'Informe um e-mail válido.' };
  let redirectTo: string;
  try { redirectTo = new URL('/auth/callback', getSiteUrl()).toString(); }
  catch { return { error: 'Recuperação indisponível neste ambiente. Tente novamente mais tarde.' }; }
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo });
  if (error) return { error: 'Não foi possível processar a solicitação agora. Tente novamente mais tarde.' };
  return { message: 'Se o e-mail estiver cadastrado, você receberá instruções para redefinir sua senha.' };
}

const resetPasswordSchema = z.object({
  password: z.string().min(8),
  confirmation: z.string().min(8),
}).refine(value => value.password === value.confirmation);
export async function updatePassword(_state: FormState, form: FormData): Promise<FormState> {
  if (process.env.TR_CONTROL_MODE === 'local') return { error: 'Use a recuperação administrativa local.' };
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: 'Use pelo menos 8 caracteres e confirme a mesma senha.' };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: 'O link expirou. Solicite uma nova recuperação.' };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: 'Não foi possível atualizar a senha. Verifique os requisitos e tente novamente.' };
  const { error: signOutError } = await supabase.auth.signOut();
  if (signOutError) return { error: 'Senha atualizada, mas não foi possível encerrar a sessão. Encerre-a manualmente.' };
  return { message: 'Senha atualizada. Entre novamente com a nova senha.' };
}

const companySchema = z.object({
  trade_name: z.string().trim().min(2).max(120),
  legal_name: z.string().trim().min(2).max(160),
  tax_id: z.string().transform(v => v.replace(/\D/g, '')).refine(isValidTaxId),
  segment: z.enum(segments.map(([id]) => id) as [string, ...string[]]),
  branch_name: z.string().trim().min(2).max(120),
});

export async function createCompany(_state: FormState, form: FormData): Promise<FormState> {
  if (await stationBranchId()) return { error: 'Use o computador servidor para cadastrar uma nova empresa.' };
  const parsed = companySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: 'Confira os dados da empresa, CPF/CNPJ e filial.' };
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc('create_company_with_branch', {
    p_trade_name: parsed.data.trade_name,
    p_legal_name: parsed.data.legal_name,
    p_tax_id: parsed.data.tax_id,
    p_segment: parsed.data.segment,
    p_branch_name: parsed.data.branch_name,
  });
  if (error) return { error: error.code === '23505' ? 'Este CPF/CNPJ já está cadastrado.' : 'Não foi possível criar a empresa. Tente novamente.' };
  if (!data || typeof data !== 'object' || !('company_id' in data) || !('branch_id' in data)) return { error: 'Resposta inesperada ao criar empresa.' };
  redirect(`/app/${data.company_id}/${data.branch_id}`);
}

export async function createBranch(form: FormData) {
  if (await stationBranchId()) redirect('/app/companies?error=denied');
  const companyId = z.uuid().safeParse(form.get('company_id'));
  const name = z.string().trim().min(2).max(120).safeParse(form.get('name'));
  if (!companyId.success || !name.success) redirect('/app/companies?error=invalid');
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc('create_branch_with_location', { p_company_id: companyId.data, p_name: name.data });
  if (error || !data) redirect('/app/companies?error=denied');
  redirect(`/app/${companyId.data}/${data}`);
}
