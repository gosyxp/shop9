import { z } from 'zod';
import { lineAmountCents } from './money.ts';

const line = z.object({
  product_id: z.uuid(), unit_price_cents: z.int().positive(),
  // Already queued drafts from the previous version have no unit.
  unit: z.string().min(1).max(40).optional(),
  quantity: z.number().positive().max(999999), discount_cents: z.literal(0),
});
export const cashDraft = z.object({
  companyId: z.uuid(), branchId: z.uuid(), operatorId: z.uuid(), sessionId: z.uuid(),
  requestKey: z.uuid(), sellerId: z.uuid().nullable(), totalCents: z.int().positive(),
  items: z.array(line).min(1).max(100), savedAt: z.iso.datetime(),
}).strict().refine(draft => {
  const amounts = draft.items.map(item => lineAmountCents(item.quantity, item.unit_price_cents));
  return new Set(draft.items.map(item => item.product_id)).size === draft.items.length &&
    amounts.every(amount => amount !== null && amount > 0) &&
    amounts.reduce<number>((total, amount) => total + (amount ?? 0), 0) === draft.totalCents;
}, 'Valor ou quantidade inválida.');

export type CashDraft = z.infer<typeof cashDraft>;
export function cashDraftArgs(draft: CashDraft) {
  return {
    p_company_id: draft.companyId, p_branch_id: draft.branchId, p_session_id: draft.sessionId,
    p_items: draft.items, p_seller_id: draft.sellerId, p_total: draft.totalCents,
    p_request_key: draft.requestKey,
  };
}
