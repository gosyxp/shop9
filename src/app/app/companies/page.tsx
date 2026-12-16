import Link from 'next/link';
import { Building2, ChevronRight, Plus } from 'lucide-react';
import { createBranch, signOut } from '@/app/actions';
import { Brand } from '@/components/brand';
import { getMemberships } from '@/lib/auth';
import { roleLabels } from '@/lib/roles';
import { stationBranchId } from '@/lib/station-branch';

export const metadata = { title: 'Empresas e filiais' };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const assignedBranch = await stationBranchId();
  const { supabase, memberships } = await getMemberships();
  const { error } = await searchParams;
  const { data: accessibleBranches, error: branchesError } = memberships.length
    ? await supabase.from('branches').select('id,name,code,company_id').in('company_id', memberships.map(item => item.company_id)).order('created_at')
    : { data: [], error: null };
  if (branchesError) throw new Error('Não foi possível carregar as filiais.');
  const companies = memberships.map(membership => ({
    ...membership,
    branches: (accessibleBranches ?? []).filter(branch => branch.company_id === membership.company_id && (!assignedBranch || branch.id === assignedBranch)),
  })).filter(membership => !assignedBranch || membership.branches.length > 0);
  return <main className="min-h-screen bg-[#f5f7fb]"><header className="flex items-center justify-between border-b border-[#e8ecf3] bg-white px-6 py-5 sm:px-10"><Brand /><form action={signOut}><button className="text-sm font-semibold text-[#71809a]">Sair</button></form></header><div className="mx-auto max-w-4xl px-6 py-14"><div className="mb-8 flex items-center gap-3"><div className="grid size-12 place-items-center rounded-2xl bg-[#eaf0ff] text-[#005DB8]"><Building2 size={24} /></div><div><h1 className="text-3xl font-semibold tracking-[-.05em]">Empresas e filiais</h1><p className="mt-1 text-sm text-[#66738b]">Escolha o ambiente em que deseja trabalhar.</p></div></div>{error && <p className="mb-5 rounded-xl bg-[#fff3ec] px-4 py-3 text-sm text-[#ab6040]">{error === 'invalid' ? 'Confira o nome da filial.' : 'Não foi possível criar a filial. Verifique suas permissões.'}</p>}<div className="space-y-5">{companies.map(({ company, company_id, role, branches }) => <section key={company_id} className="rounded-2xl border border-[#e8ecf3] bg-white p-6 shadow-sm"><div className="flex items-center gap-3"><div className="grid size-11 place-items-center rounded-xl bg-[#071426] text-xs font-bold text-white">{company?.trade_name.slice(0,2).toUpperCase()}</div><div><h2 className="font-semibold">{company?.trade_name}</h2><p className="mt-1 text-xs text-[#66738b]">{company?.legal_name} · {roleLabels[role]}</p></div></div><div className="mt-5 space-y-2">{branches.map(branch => <Link key={branch.id} href={`/app/${company_id}/${branch.id}`} className="flex items-center justify-between rounded-xl border border-[#edf0f5] px-4 py-3 text-sm font-medium text-[#3b4b65] hover:border-[#b7caff] hover:bg-[#f8faff]"><span>{branch.name}</span><ChevronRight size={17} className="text-[#66738b]" /></Link>)}</div>{!assignedBranch && ['owner','admin'].includes(role) && <form action={createBranch} className="mt-4 flex flex-wrap gap-2"><input type="hidden" name="company_id" value={company_id} /><input name="name" required minLength={2} maxLength={120} placeholder="Nome da nova filial" aria-label="Nome da nova filial" className="h-10 min-w-0 flex-1 rounded-xl border border-[#dfe5ef] px-3 text-sm outline-none focus:border-[#007BFF]" /><button className="inline-flex h-10 items-center gap-1 rounded-xl bg-[#eef3ff] px-4 text-xs font-bold text-[#005DB8]"><Plus size={15} /> Adicionar filial</button></form>}</section>)}</div></div></main>;
}
