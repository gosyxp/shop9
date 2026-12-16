import { AppShell } from '@/components/app-shell';
import { getScope } from '@/lib/scope';
import { roleLabels } from '@/lib/roles';

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ companyId: string; branchId: string }> }) {
  const { companyId, branchId } = await params;
  const { user, membership, branch } = await getScope(companyId, branchId);
  const demo = (process.env.NODE_ENV === 'development' && process.env.TR_CONTROL_DEMO === '1') ||
    (process.env.TR_CONTROL_DEMO_PORTABLE === '1' && process.env.HOSTNAME === '127.0.0.1');
  return <AppShell companyId={companyId} branchId={branchId} companyName={membership.company!.trade_name} branchName={branch.name} email={user.email ?? 'Usuário'} role={roleLabels[membership.role]} roleKey={membership.role} demo={demo} local={process.env.TR_CONTROL_MODE === 'local'}>{children}</AppShell>;
}
