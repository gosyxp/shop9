import assert from 'node:assert/strict';
import { PaymentSimulator } from './fixtures/payment-simulator.mts';
import { assertSettlementMatchesIntent, PaymentUnavailableError, UnconfiguredPaymentProvider,
  type PaymentIntent, type SettlementEvidence } from '../src/lib/payment-provider.ts';

const intent: PaymentIntent = {
  id: 'attempt-1', companyId: 'company-1', branchId: 'branch-1', saleRequestKey: 'sale-1',
  method: 'pix', amountCents: 4990, providerId: 'psp-test', externalReference: 'TXID-1',
};
const settled: SettlementEvidence = {
  intentId: intent.id, saleRequestKey: intent.saleRequestKey,
  providerId: 'psp-test', externalReference: 'TXID-1', providerTransactionId: 'E2E-1',
  companyId: 'company-1', branchId: 'branch-1', method: 'pix', amountCents: 4990,
  settledAt: '2026-12-13T12:00:00-03:00', source: 'provider_query', status: 'settled',
};
assert.doesNotThrow(() => assertSettlementMatchesIntent(intent, settled));
for (const mismatch of [
  { amountCents: 4900 }, { branchId: 'other-branch' }, { companyId: 'other-company' },
  { externalReference: 'other-txid' }, { providerId: 'other-psp' }, { method: 'credit_card' as const },
  { status: 'pending' as const }, { providerTransactionId: '' }, { settledAt: 'invalid' },
  { intentId: 'other-attempt' }, { saleRequestKey:'other-sale' }, { source:'simulation' as const },
]) assert.throws(() => assertSettlementMatchesIntent(intent, { ...settled, ...mismatch }));
const provider = new UnconfiguredPaymentProvider();
assert.equal(provider.methods.size, 0);
await assert.rejects(provider.createCharge(intent), PaymentUnavailableError);
await assert.rejects(provider.lookup(intent), PaymentUnavailableError);
await assert.rejects(provider.cancelCharge(intent), PaymentUnavailableError);
await assert.rejects(provider.verifyNotification(new Uint8Array(), new Headers()), PaymentUnavailableError);

let now=Date.parse('2026-12-17T12:00:00Z');
const simulator=new PaymentSimulator(()=>now);
const attempt=(id:string,method:PaymentIntent['method']):PaymentIntent=>({
  ...intent,providerId:simulator.id,id,method,externalReference:'DEMO-'+id,saleRequestKey:'sale-'+id,
});
for(const method of ['pix','credit_card','debit_card'] as const){
  const purchase=attempt('ok-'+method,method);
  assert.equal(await simulator.lookup(purchase),null);
  const original=await simulator.createCharge(purchase);
  const pending=await simulator.lookup(purchase);
  assert.ok(pending && pending.status==='pending' && pending.settledAt===null);
  assert.deepEqual(await simulator.createCharge({...purchase}),original);
  assert.deepEqual(await simulator.lookup(purchase),pending);
  await assert.rejects(simulator.createCharge({...purchase,amountCents:100}),/não corresponde/);
  await assert.rejects(simulator.createCharge({...purchase,id:'duplicate'}),/Referência/);
  assert.equal(original.pixCopyPaste,null);
  if(method==='pix'){
    assert.ok(original.expiresAt);
    assert.match(original.testQrText??'',/^TR CONTROL TESTE SEM VALOR SIM-[0-9a-f-]+$/);
  }else assert.equal(original.testQrText,null);
  assert.equal(await simulator.reconcile(purchase,pending),'pending');
  simulator.decide(purchase,'settled');
  await assert.rejects(simulator.reconcile(purchase,pending),/desatualizado/);
  const {body,headers}=simulator.notification(purchase);
  assert.equal(await simulator.verifyNotification(body,new Headers()),null);
  assert.equal(await simulator.verifyNotification(new Uint8Array(),headers),null);
  const verified=await simulator.verifyNotification(body,headers);
  assert.ok(verified);
  assert.throws(()=>assertSettlementMatchesIntent(purchase,verified),/liquidação real/);
  assert.throws(()=>assertSettlementMatchesIntent(purchase,{...verified,source:'provider_query'}),/liquidação real/);
  await assert.rejects(simulator.reconcile(purchase,{...verified,providerTransactionId:'other'}),/divergente/);
  await assert.rejects(simulator.reconcile(purchase,{...verified,amountCents:123}),/não corresponde/);
  assert.equal(await simulator.reconcile(purchase,verified),'matched');
  const replay=await simulator.verifyNotification(body,headers);
  assert.ok(replay);
  assert.equal(await simulator.reconcile(purchase,replay),'duplicate');
  await assert.rejects(simulator.cancelCharge(purchase),/pendentes/);

  const cancelled=attempt('cancel-'+method,method);
  await simulator.createCharge(cancelled);
  const result=await simulator.cancelCharge(cancelled);
  assert.equal(await simulator.reconcile(cancelled,result),'cancelled');
  assert.deepEqual(await simulator.cancelCharge(cancelled),result);
  assert.throws(()=>simulator.decide(cancelled,'settled'),/encerrada/);
}
const card=attempt('declined','credit_card');
await simulator.createCharge(card);
simulator.decide(card,'failed');
const decline=await simulator.lookup(card);
assert.ok(decline && !decline.settledAt);
assert.equal(await simulator.reconcile(card,decline),'failed');
const expired=attempt('expired','pix');
await simulator.createCharge(expired);
now+=300_000;
assert.equal((await simulator.lookup(expired))?.status,'expired');
assert.throws(()=>simulator.decide(expired,'settled'),/encerrada/);
const offline=attempt('offline','debit_card');
await simulator.createCharge(offline);
simulator.decide(offline,'settled');
const recovered=await simulator.lookup(offline);
assert.ok(recovered);
assert.equal(await simulator.reconcile(offline,recovered),'matched','Consulta recupera confirmação sem notificação.');
console.log('Pix e cartões simulados. Tentativas, expiração, recusa, cancelamento, reenvio e conciliação conferidos. Nenhuma venda liberada.');
