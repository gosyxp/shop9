'use server';

import { revalidatePath } from 'next/cache';
import {demoEnabled} from '@/lib/demo-enabled';
import { getScope } from '@/lib/scope';
import { cashDraft, cashDraftArgs } from '@/lib/cash-draft';

export async function syncCashDraft(input: unknown) {
  if (!demoEnabled()&&(process.env.TR_CONTROL_MODE !== 'local' || process.env.TR_CONTROL_CASH_CONTINGENCY !== '1'))
    return { error: 'Contingência desativada.' };
  const parsed = cashDraft.safeParse(input);
  if (!parsed.success) return { error: 'Pendência inválida. Solicite a conferência da gerência.' };
  const draft = parsed.data;
  const { supabase, user, membership } = await getScope(draft.companyId, draft.branchId);
  if (user.id !== draft.operatorId || !['owner','admin','manager','operator'].includes(membership.role))
    return { error: 'Use a sessão do operador que registrou a pendência.' };
  const { data, error } = await supabase.rpc('sync_cash_draft', cashDraftArgs(draft));
  if (error || !data) {
    const reason = error?.message ?? '';
    if (reason.includes('unit changed')) return { error: 'Unidade alterada. Confira a venda com a gerência.' };
    if (reason.includes('price changed')) return { error: 'Preço alterado. Confira a venda com a gerência.' };
    if (reason.includes('insufficient stock')||reason.includes('expired stock')) return { error: 'Estoque insuficiente. Solicite conferência.' };
    if (reason.includes('cash session')) return { error: 'Caixa indisponível. Solicite conferência.' };
    return { error: 'Venda sem confirmação. Confira o caixa e tente novamente.' };
  }
  revalidatePath('/app/' + draft.companyId + '/' + draft.branchId, 'layout');
  revalidatePath('/app/' + draft.companyId + '/' + draft.branchId + '/pos');
  return { saleId: String(data) };
}
