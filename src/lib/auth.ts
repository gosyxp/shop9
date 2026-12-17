import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export async function requireUser(destination?: 'pdv') {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect(destination === 'pdv' ? '/login?destino=pdv' : '/login');
  return { supabase, user };
}

export type Membership = {
  company_id: string;
  role: 'owner' | 'admin' | 'manager' | 'operator' | 'viewer';
  company: { id: string; trade_name: string; legal_name: string; segment: string } | null;
};

export async function getMemberships(destination?: 'pdv') {
  const { supabase, user } = await requireUser(destination);
  const { data, error } = await supabase.from('company_memberships')
    .select('company_id,role,company:companies(id,trade_name,legal_name,segment)')
    .eq('user_id', user.id).eq('status', 'active');
  if (error) throw new Error('Não foi possível carregar suas empresas.');
  return { supabase, user, memberships: (data ?? []) as unknown as Membership[] };
}
