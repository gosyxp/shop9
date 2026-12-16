import { redirect } from 'next/navigation';
import { getMemberships } from '@/lib/auth';
import { stationBranchId } from '@/lib/station-branch';

export default async function AppHome() {
  const assignedBranch = await stationBranchId();
  const { supabase, memberships } = await getMemberships();
  if (!memberships.length) redirect('/onboarding');
  let query = supabase.from('branches')
    .select('id,company_id').in('company_id', memberships.map(member => member.company_id));
  if (assignedBranch) query = query.eq('id', assignedBranch);
  const { data: branches, error } = await query.order('created_at').limit(1);
  if (error) throw new Error('Não foi possível selecionar a filial.');
  if (branches?.[0]) redirect(`/app/${branches[0].company_id}/${branches[0].id}`);
  redirect('/app/access-denied');
}
