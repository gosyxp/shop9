import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Brand } from '@/components/brand';
import { getMemberships } from '@/lib/auth';
import { stationBranchId } from '@/lib/station-branch';

export const metadata = { title: 'Escolher frente de caixa' };

export default async function PdvShortcutPage() {
  const assignedBranch = await stationBranchId();
  const { supabase, memberships } = await getMemberships('pdv');
  if (!memberships.length) redirect('/onboarding');

  const allowedCompanies = memberships
    .filter(member => member.role !== 'viewer')
    .map(member => member.company_id);
  if (!allowedCompanies.length) redirect('/app/access-denied');

  const { data, error } = await supabase.from('branches')
    .select('id,name,company_id')
    .in('company_id', allowedCompanies)
    .eq('active', true)
    .order('name');
  if (error) throw new Error('Não foi possível carregar as filiais para o PDV.');
  const branches = (data ?? []).filter(branch => !assignedBranch || branch.id === assignedBranch);
  if (branches.length === 1) redirect(`/app/${branches[0].company_id}/${branches[0].id}/pos`);

  return <main className="min-h-screen bg-[#f5f7fb]">
    <header className="border-b border-[#e8ecf3] bg-white px-6 py-5 sm:px-10"><Brand /></header>
    <div className="mx-auto max-w-3xl px-6 py-14">
      <h1 className="text-3xl font-semibold tracking-[-.05em]">Escolha a filial do PDV</h1>
      <p className="mt-2 text-sm text-[#66738b]">Selecione a frente de caixa que deseja abrir.</p>
      {branches.length ? <div className="mt-8 space-y-3">{branches.map(branch => {
        const company = memberships.find(member => member.company_id === branch.company_id)?.company;
        return <Link key={branch.id} href={`/app/${branch.company_id}/${branch.id}/pos`}
          className="block rounded-2xl border border-[#e8ecf3] bg-white px-5 py-4 hover:border-[#b7caff] hover:bg-[#f8faff]">
          <strong className="block text-sm text-[#1e2b45]">{branch.name}</strong>
          <span className="mt-1 block text-xs text-[#66738b]">{company?.trade_name}</span>
        </Link>;
      })}</div> : <p className="mt-8 rounded-xl border border-[#e8ecf3] bg-white p-5 text-sm text-[#66738b]">Nenhuma filial disponível para este operador.</p>}
    </div>
  </main>;
}
