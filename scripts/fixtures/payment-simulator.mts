/** Test double only. No network, payment credentials, QR payments, POS or database. */
import { randomUUID } from 'node:crypto';
import {
  assertPaymentIdentity,
  SIMULATION_PROVIDER_ID,
  type ChargeInstructions,
  type ElectronicMethod,
  type PaymentIntent,
  type PaymentProvider,
  type SettlementEvidence,
} from '../../src/lib/payment-provider.ts';

type Instructions = ChargeInstructions & { testQrText: string | null };
type Attempt = {
  instructions: Instructions;
  evidence: SettlementEvidence;
};
type Notification = {body: Uint8Array; headers: Headers};

export class PaymentSimulator implements PaymentProvider {
  readonly id = SIMULATION_PROVIDER_ID;
  readonly methods = new Set<ElectronicMethod>(['pix','credit_card','debit_card']);
  private readonly attempts = new Map<string,Attempt>();
  private readonly references = new Set<string>();
  private readonly notifications = new Map<string,SettlementEvidence>();
  private readonly reconciled = new Set<string>();
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  private attempt(intent: PaymentIntent) {
    const current = this.attempts.get(intent.id);
    if (!current) throw new Error('Tentativa desconhecida.');
    assertPaymentIdentity(intent,current.evidence);
    if (current.evidence.status === 'pending' && current.instructions.expiresAt &&
        this.now() >= Date.parse(current.instructions.expiresAt)) current.evidence.status='expired';
    return current;
  }

  async createCharge(intent: PaymentIntent): Promise<Instructions> {
    if (intent.providerId !== this.id || !this.methods.has(intent.method))
      throw new Error('Meio ou provedor indisponível no simulador.');
    if (this.attempts.has(intent.id)) return {...this.attempt(intent).instructions};
    if (this.references.has(intent.externalReference)) throw new Error('Referência já usada por outra tentativa.');
    const evidence: SettlementEvidence = {
      intentId:intent.id,saleRequestKey:intent.saleRequestKey,companyId:intent.companyId,branchId:intent.branchId,
      providerId:this.id,externalReference:intent.externalReference,providerTransactionId:'SIM-'+randomUUID(),
      method:intent.method,amountCents:intent.amountCents,settledAt:null,status:'pending',source:'simulation',
    };
    assertPaymentIdentity(intent,evidence);
    const pix=intent.method==='pix';
    const instructions: Instructions = {
      externalReference:intent.externalReference,
      expiresAt:pix?new Date(this.now()+5*60_000).toISOString():null,
      // This is a test label to encode, never an EMV payload or a payment URL.
      testQrText:pix?'TR CONTROL TESTE SEM VALOR '+evidence.providerTransactionId:null,
      pixCopyPaste:null,receiptText:null,
    };
    this.references.add(intent.externalReference);
    this.attempts.set(intent.id,{instructions,evidence});
    return {...instructions};
  }

  async lookup(intent: PaymentIntent) {
    return this.attempts.has(intent.id)?{...this.attempt(intent).evidence}:null;
  }

  async cancelCharge(intent: PaymentIntent) {
    const {evidence}=this.attempt(intent);
    if (evidence.status==='pending') evidence.status='cancelled';
    if (evidence.status!=='cancelled') throw new Error('Apenas tentativas pendentes podem ser canceladas.');
    return {...evidence};
  }

  /** Simulate the acquirer decision independently of notification delivery. */
  decide(intent: PaymentIntent, status: 'failed' | 'settled') {
    const {evidence}=this.attempt(intent);
    if (evidence.status!=='pending') throw new Error('Tentativa encerrada.');
    evidence.status=status;
    evidence.settledAt=status==='settled'?new Date(this.now()).toISOString():null;
  }

  notification(intent: PaymentIntent): Notification {
    const id=randomUUID();
    const {evidence}=this.attempt(intent);
    this.notifications.set(id,{...evidence});
    return {body:new TextEncoder().encode(JSON.stringify(evidence)),headers:new Headers({'X-Test-Event':id})};
  }

  /** Only recognizes exact messages previously emitted by this test instance. */
  async verifyNotification(body:Uint8Array,headers:Headers) {
    const sent=this.notifications.get(headers.get('X-Test-Event')??'');
    if(!sent || new TextDecoder().decode(body)!==JSON.stringify(sent))return null;
    return {...sent};
  }

  /** Compare received data against the latest independent provider status. */
  async reconcile(intent:PaymentIntent,evidence:SettlementEvidence) {
    assertPaymentIdentity(intent,evidence);
    const live=await this.lookup(intent);
    if(!live || evidence.source!=='simulation' || evidence.providerTransactionId!==live.providerTransactionId ||
       evidence.status!==live.status || evidence.settledAt!==live.settledAt)
      throw new Error('Evento divergente ou desatualizado.');
    if(live.status!=='settled')return live.status;
    if(this.reconciled.has(live.providerTransactionId))return 'duplicate';
    this.reconciled.add(live.providerTransactionId);
    return 'matched';
  }
}
