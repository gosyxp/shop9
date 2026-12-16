import assert from 'node:assert/strict';
import { assertSettlementMatchesIntent, PaymentUnavailableError, UnconfiguredPaymentProvider,
  type PaymentIntent, type SettlementEvidence } from '../src/lib/payment-provider.ts';

const intent: PaymentIntent = {
  id: 'attempt-1', companyId: 'company-1', branchId: 'branch-1', saleRequestKey: 'sale-1',
  method: 'pix', amountCents: 4990, providerId: 'psp-test', externalReference: 'TXID-1',
};
const settled: SettlementEvidence = {
  providerId: 'psp-test', externalReference: 'TXID-1', providerTransactionId: 'E2E-1',
  companyId: 'company-1', branchId: 'branch-1', method: 'pix', amountCents: 4990,
  settledAt: '2026-12-13T12:00:00-03:00', source: 'provider_query', status: 'settled',
};
assert.doesNotThrow(() => assertSettlementMatchesIntent(intent, settled));
for (const mismatch of [
  { amountCents: 4900 }, { branchId: 'other-branch' }, { companyId: 'other-company' },
  { externalReference: 'other-txid' }, { providerId: 'other-psp' }, { method: 'credit_card' as const },
  { status: 'pending' as const }, { providerTransactionId: '' }, { settledAt: 'invalid' },
]) assert.throws(() => assertSettlementMatchesIntent(intent, { ...settled, ...mismatch }));
const provider = new UnconfiguredPaymentProvider();
assert.equal(provider.methods.size, 0);
await assert.rejects(provider.createCharge(intent), PaymentUnavailableError);
await assert.rejects(provider.lookup(intent), PaymentUnavailableError);
await assert.rejects(provider.verifyNotification(new Uint8Array(), new Headers()), PaymentUnavailableError);
console.log('Contrato de pagamento: 9 divergências recusadas; provedor ausente bloqueado.');
