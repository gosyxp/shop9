import { cache } from 'react';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getMemberships } from '@/lib/auth';
import { stationBranchId } from '@/lib/station-branch';

export const getScope = cache(async (companyId: string, branchId: string) => {
  if (!z.uuid().safeParse(companyId).success || !z.uuid().safeParse(branchId).success) notFound();
  const assignedBranch = await stationBranchId();
  if (assignedBranch && assignedBranch !== branchId) notFound();
  const { supabase, user, memberships } = await getMemberships();
  const membership = memberships.find(item => item.company_id === companyId);
  if (!membership?.company) notFound();
  const { data: branch, error } = await supabase.from('branches').select('id,name,company_id').eq('company_id', companyId).eq('id', branchId).maybeSingle();
  if (error) throw new Error('Não foi possível validar a filial.');
  if (!branch) notFound();
  return { supabase, user, membership, branch };
});
