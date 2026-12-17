/** Provider boundary for R21. UI state is never settlement evidence. */
export type ElectronicMethod = 'pix' | 'credit_card' | 'debit_card';
export const SIMULATION_PROVIDER_ID = 'tr-control-simulation';

export type PaymentIntent = {
  id: string;
  companyId: string;
  branchId: string;
  saleRequestKey: string;
  method: ElectronicMethod;
  amountCents: number;
  providerId: string;
  externalReference: string;
};

export type ChargeInstructions = {
  externalReference: string;
  expiresAt: string | null;
  /** Only a PSP-generated dynamic Pix payload may be displayed here. */
  pixCopyPaste: string | null;
  receiptText: string | null;
};

export type SettlementEvidence = {
  intentId: string;
  saleRequestKey: string;
  providerId: string;
  externalReference: string;
  providerTransactionId: string;
  companyId: string;
  branchId: string;
  method: ElectronicMethod;
  amountCents: number;
  settledAt: string | null;
  source: 'authenticated_webhook' | 'provider_query' | 'tef_response' | 'simulation';
  status: 'settled' | 'pending' | 'failed' | 'cancelled' | 'expired';
};

export interface PaymentProvider {
  readonly id: string;
  readonly methods: ReadonlySet<ElectronicMethod>;
  createCharge(intent: PaymentIntent): Promise<ChargeInstructions>;
  /** Cancel a pending attempt. Settled transactions require a separate refund flow. */
  cancelCharge(intent: PaymentIntent): Promise<SettlementEvidence>;
  lookup(intent: PaymentIntent): Promise<SettlementEvidence | null>;
  verifyNotification(body: Uint8Array, headers: Headers): Promise<SettlementEvidence | null>;
}

export class PaymentUnavailableError extends Error {
  constructor(message = 'Provedor de pagamento ainda não configurado.') {
    super(message);
    this.name = 'PaymentUnavailableError';
  }
}

/** Safe default until a real PSP/TEF adapter and credentials are configured. */
export class UnconfiguredPaymentProvider implements PaymentProvider {
  readonly id = 'unconfigured';
  readonly methods = new Set<ElectronicMethod>();
  async createCharge(_intent: PaymentIntent): Promise<ChargeInstructions> {
    void _intent;
    throw new PaymentUnavailableError();
  }
  async lookup(_intent: PaymentIntent): Promise<SettlementEvidence | null> {
    void _intent;
    throw new PaymentUnavailableError();
  }
  async cancelCharge(_intent: PaymentIntent): Promise<SettlementEvidence> {
    void _intent;
    throw new PaymentUnavailableError();
  }
  async verifyNotification(_body: Uint8Array, _headers: Headers): Promise<SettlementEvidence | null> {
    void _body; void _headers;
    throw new PaymentUnavailableError();
  }
}

/** Validate evidence already authenticated and fetched by a provider adapter. */
export function assertPaymentIdentity(intent: PaymentIntent, evidence: SettlementEvidence): void {
  if (![intent.id,intent.saleRequestKey,intent.providerId,intent.companyId,intent.branchId].every(value=>value?.trim()))
    throw new Error('Identificação da tentativa incompleta.');
  if (!evidence.providerTransactionId.trim() || !evidence.externalReference.trim())
    throw new Error('Identificadores da liquidação ausentes.');
  if (evidence.intentId !== intent.id || evidence.saleRequestKey !== intent.saleRequestKey ||
      evidence.providerId !== intent.providerId ||
      evidence.externalReference !== intent.externalReference ||
      evidence.companyId !== intent.companyId || evidence.branchId !== intent.branchId ||
      evidence.method !== intent.method || evidence.amountCents !== intent.amountCents)
    throw new Error('Confirmação eletrônica não corresponde à cobrança.');
  if (!Number.isSafeInteger(evidence.amountCents) || evidence.amountCents <= 0)
    throw new Error('Valor de pagamento inválido.');
}

/** An in-memory rehearsal can never release a production sale. */
export function assertSettlementMatchesIntent(intent: PaymentIntent, evidence: SettlementEvidence): void {
  if (intent.providerId===SIMULATION_PROVIDER_ID || evidence.providerId===SIMULATION_PROVIDER_ID ||
      !['authenticated_webhook','provider_query','tef_response'].includes(evidence.source))
    throw new Error('Origem de confirmação indisponível para liquidação real.');
  if (evidence.status !== 'settled') throw new Error('Pagamento eletrônico não liquidado.');
  assertPaymentIdentity(intent,evidence);
  if (!evidence.settledAt || !Number.isFinite(Date.parse(evidence.settledAt)))
    throw new Error('Data de liquidação inválida.');
}
