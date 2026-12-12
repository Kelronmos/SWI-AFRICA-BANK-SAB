import { sha256Hex } from '../ledger/hash';
import {
  ApiDoorContract,
  ApiResponseEnvelope,
  AuthorizationRecord,
  DepositInstruction,
  DoubleEntryJournal,
  EntityKind,
  ExchangeQuote,
  FinancialAccountRecord,
  FinancialEvidenceRecord,
  ISO4217Currency,
  RegisteredParticipant,
  RegistrationLifecycleState,
  SettlementRecord,
  SwiGatewayDecision,
  WithdrawalInstruction,
} from './contracts';
import {
  assertMatchingCurrency,
  convertWithQuote,
  createExplicitFxQuote,
  createMonetaryAmount,
} from './currency';
import {
  createRegistrationApplication,
  transitionRegistrationState,
} from './registration';
import { DoubleEntryFinancialLedger } from './ledger';
import {
  evaluateFinancialGates,
  evaluatePreExecutionGates,
} from './gates';
import {
  AdapterWebhookPayload,
  BUILTIN_ADAPTER_CAPABILITIES,
  PaymentProviderAdapter,
  computeWebhookSignature,
  canonicalizeWebhook,
  createProviderAdapter,
} from './adapters';

export const API_DOORS_CATALOG: ApiDoorContract[] = [
  {
    door: 'Identity',
    method: 'POST',
    endpoint: '/api/v1/identity/verify',
    proposedDoorPath: '/api/v1/identity',
    responsibility: 'Verify customer/entity identity with minimal evidence reference',
    requiredAccess: 'Governance Board / Treasury Officer',
    gatesChecked: 'F1',
  },
  {
    door: 'Registration',
    method: 'POST',
    endpoint: '/api/v1/registration',
    proposedDoorPath: '/api/v1/registration',
    responsibility: 'Customer, organization, and institution onboarding + lifecycle state transitions',
    requiredAccess: 'Authenticated onboarding / Reviewer',
    gatesChecked: 'F1, F3',
  },
  {
    door: 'Services',
    method: 'POST',
    endpoint: '/api/v1/providers',
    proposedDoorPath: '/api/v1/providers',
    responsibility: 'Service provider registration & capability activation (REGISTERED != ACTIVE)',
    requiredAccess: 'Registered Org / Governance Approval',
    gatesChecked: 'F3, F10',
  },
  {
    door: 'Deposits',
    method: 'POST',
    endpoint: '/api/v1/deposits',
    proposedDoorPath: '/api/v1/deposits',
    responsibility: 'Incoming payment requests with JOE/ALITA validation & idempotency',
    requiredAccess: 'Account Owner / Scoped Partner (deposits:create)',
    gatesChecked: 'F1–F12',
  },
  {
    door: 'Withdrawals',
    method: 'POST',
    endpoint: '/api/v1/withdrawals',
    proposedDoorPath: '/api/v1/withdrawals',
    responsibility: 'Outgoing payment requests with atomic reservations & destination guard',
    requiredAccess: 'Account Owner / Scoped Partner (withdrawals:create)',
    gatesChecked: 'F1–F12',
  },
  {
    door: 'Balances',
    method: 'GET',
    endpoint: '/api/v1/accounts',
    proposedDoorPath: '/api/v1/accounts',
    responsibility: 'Multi-currency account creation and available/reserved balance queries',
    requiredAccess: 'Owner / Authorized Partner (accounts:read)',
    gatesChecked: 'F2, F4, F5',
  },
  {
    door: 'Ledger',
    method: 'GET',
    endpoint: '/api/v1/ledger',
    proposedDoorPath: '/api/v1/ledger',
    responsibility: 'Immutable double-entry journals and per-currency trial balances',
    requiredAccess: 'Treasury Officer / Governance Board / Scoped Partner',
    gatesChecked: 'F12',
  },
  {
    door: 'Partners',
    method: 'POST',
    endpoint: '/api/v1/partners',
    proposedDoorPath: '/api/v1/partners',
    responsibility: 'External platform registration, requested vs approved scopes, & isolation',
    requiredAccess: 'Partner onboarding / Governance Board approval',
    gatesChecked: 'F2',
  },
  {
    door: 'Webhooks',
    method: 'POST',
    endpoint: '/api/v1/webhooks/:provider',
    proposedDoorPath: '/api/v1/webhooks',
    responsibility: 'HMAC-SHA256 authenticated external callbacks with timestamp & nonce replay guard',
    requiredAccess: 'Authenticated Provider Signature',
    gatesChecked: 'F8, F9, F11',
  },
  {
    door: 'Evidence',
    method: 'GET',
    endpoint: '/api/v1/evidence',
    proposedDoorPath: '/api/v1/evidence',
    responsibility: 'Hash-chained audit trail & transaction evidence inspection',
    requiredAccess: 'Authorized Auditor / Scoped Operator',
    gatesChecked: 'F8, F11, F12',
  },
  {
    door: 'Authorization',
    method: 'POST',
    endpoint: '/api/v1/authorization',
    proposedDoorPath: '/api/v1/authorization',
    responsibility: 'Evaluate F1–F12 SWI permission gates (PASS / PENDING / UNKNOWN / FAIL)',
    requiredAccess: 'SWI Gateway Client',
    gatesChecked: 'F1–F12',
  },
  {
    door: 'FX Quotes',
    method: 'POST',
    endpoint: '/api/v1/fx/quotes',
    proposedDoorPath: '/api/v1/fx/quotes',
    responsibility: 'Explicit time-bound currency quote issuance & customer acceptance',
    requiredAccess: 'Authorized Application / Account Owner',
    gatesChecked: 'F6',
  },
  {
    door: 'Reconciliation',
    method: 'POST',
    endpoint: '/api/v1/reconciliation',
    proposedDoorPath: '/api/v1/reconciliation',
    responsibility: 'Independent provider statement vs ledger reconciliation for UNKNOWN / delayed tx',
    requiredAccess: 'Treasury Officer / Governance Board',
    gatesChecked: 'F11, F12',
  },
];

export interface SwiEngineSnapshot {
  participants: RegisteredParticipant[];
  ledger: ReturnType<DoubleEntryFinancialLedger['toSnapshot']>;
  authorizations: AuthorizationRecord[];
  quotes: ExchangeQuote[];
  deposits: DepositInstruction[];
  withdrawals: WithdrawalInstruction[];
  settlements: SettlementRecord[];
  evidence: FinancialEvidenceRecord[];
  idempotencyMap: Record<string, string>;
  consumedWebhookNonces: string[];
  systemHalted: boolean;
}

export interface ExecutionActor {
  actorId: string;
  actorRole: string;
  partnerId?: string | null;
}

export class SwiFinancialServicesEngine {
  private participants: Map<string, RegisteredParticipant>;
  private ledger: DoubleEntryFinancialLedger;
  private authorizations: Map<string, AuthorizationRecord>;
  private quotes: Map<string, ExchangeQuote>;
  private deposits: Map<string, DepositInstruction>;
  private withdrawals: Map<string, WithdrawalInstruction>;
  private settlements: Map<string, SettlementRecord>;
  private evidence: FinancialEvidenceRecord[];
  private idempotencyMap: Map<string, string>;
  private consumedWebhookNonces: Set<string>;
  private adapters: Map<string, PaymentProviderAdapter>;
  private systemHalted: boolean;
  private webhookSigningSecret: string;

  constructor(initial?: Partial<SwiEngineSnapshot>, webhookSigningSecret = 'sandbox-provider-hmac-key') {
    this.participants = new Map();
    for (const p of initial?.participants ?? []) {
      this.participants.set(p.registrationId, {
        ...p,
        requestedScopes: [...p.requestedScopes],
        approvedScopes: [...p.approvedScopes],
        supportedCurrencies: [...p.supportedCurrencies],
        transitions: p.transitions.map((t) => ({ ...t })),
      });
    }
    this.ledger = new DoubleEntryFinancialLedger(initial?.ledger);
    this.authorizations = new Map((initial?.authorizations ?? []).map((a) => [a.authorizationId, { ...a }]));
    this.quotes = new Map((initial?.quotes ?? []).map((q) => [q.quoteId, { ...q }]));
    this.deposits = new Map((initial?.deposits ?? []).map((d) => [d.transactionId, { ...d }]));
    this.withdrawals = new Map((initial?.withdrawals ?? []).map((w) => [w.transactionId, { ...w }]));
    this.settlements = new Map((initial?.settlements ?? []).map((s) => [s.settlementId, { ...s }]));
    this.evidence = (initial?.evidence ?? []).map((e) => ({ ...e }));
    this.idempotencyMap = new Map(Object.entries(initial?.idempotencyMap ?? {}));
    this.consumedWebhookNonces = new Set(initial?.consumedWebhookNonces ?? []);
    this.systemHalted = Boolean(initial?.systemHalted);
    this.webhookSigningSecret = webhookSigningSecret;

    this.adapters = new Map();
    for (const cap of BUILTIN_ADAPTER_CAPABILITIES) {
      this.adapters.set(cap.providerId, createProviderAdapter(cap));
    }
  }

  public toSnapshot(): SwiEngineSnapshot {
    const idemp: Record<string, string> = {};
    for (const [k, v] of this.idempotencyMap.entries()) {
      idemp[k] = v;
    }
    return {
      participants: Array.from(this.participants.values()),
      ledger: this.ledger.toSnapshot(),
      authorizations: Array.from(this.authorizations.values()),
      quotes: Array.from(this.quotes.values()),
      deposits: Array.from(this.deposits.values()),
      withdrawals: Array.from(this.withdrawals.values()),
      settlements: Array.from(this.settlements.values()),
      evidence: [...this.evidence],
      idempotencyMap: idemp,
      consumedWebhookNonces: Array.from(this.consumedWebhookNonces),
      systemHalted: this.systemHalted,
    };
  }

  public clone(): SwiFinancialServicesEngine {
    return new SwiFinancialServicesEngine(this.toSnapshot(), this.webhookSigningSecret);
  }

  private appendEvidence(input: {
    action: string;
    decision: SwiGatewayDecision;
    reasonCode: string;
    detail: string;
    actorId: string;
    transactionId?: string | null;
    nowIso?: string;
  }): FinancialEvidenceRecord {
    const seq = this.evidence.length + 1;
    const prevHash = this.evidence.length > 0 ? this.evidence[this.evidence.length - 1].entryHash : '0'.repeat(64);
    const recordedAt = input.nowIso ?? new Date().toISOString();
    const base = {
      evidenceId: `EV-FS-${String(seq).padStart(4, '0')}`,
      seq,
      action: input.action,
      decision: input.decision,
      reasonCode: input.reasonCode,
      detail: input.detail,
      actorId: input.actorId,
      transactionId: input.transactionId ?? null,
      prevHash,
      recordedAt,
    };
    const entry: FinancialEvidenceRecord = {
      ...base,
      entryHash: sha256Hex(JSON.stringify(base)),
    };
    this.evidence.push(entry);
    return entry;
  }

  private envelope<T>(
    status: string,
    decision: SwiGatewayDecision | 'NOT_EVALUATED',
    reasonCode: string | null,
    evidenceHash: string | null,
    transactionId: string | null,
    data?: T
  ): ApiResponseEnvelope<T> {
    return {
      request_id: `req_${sha256Hex(`${Date.now()}:${Math.random()}`).slice(0, 14)}`,
      transaction_id: transactionId,
      status,
      decision,
      reason_code: reasonCode,
      evidence_reference: evidenceHash,
      created_at: new Date().toISOString(),
      data,
    };
  }

  public setSystemHalted(halted: boolean): void {
    this.systemHalted = halted;
  }

  public getParticipants(): RegisteredParticipant[] {
    return Array.from(this.participants.values());
  }

  public getParticipant(id: string): RegisteredParticipant | undefined {
    return this.participants.get(id);
  }

  public getAccounts(partnerFilterId?: string | null): FinancialAccountRecord[] {
    const all = this.ledger.getAccounts();
    if (!partnerFilterId) return all;
    return all.filter((a) => a.authorizedPartnerIds.includes(partnerFilterId));
  }

  public getJournals(): DoubleEntryJournal[] {
    return this.ledger.getJournals();
  }

  public getTrialBalances() {
    return this.ledger.getTrialBalanceByCurrency();
  }

  public getQuotes(): ExchangeQuote[] {
    return Array.from(this.quotes.values());
  }

  public getDeposits(): DepositInstruction[] {
    return Array.from(this.deposits.values());
  }

  public getWithdrawals(): WithdrawalInstruction[] {
    return Array.from(this.withdrawals.values());
  }

  public getEvidence(): FinancialEvidenceRecord[] {
    return [...this.evidence];
  }

  public getAdapterCapabilities() {
    return Array.from(this.adapters.values()).map((a) => a.capabilities());
  }

  public getAdapter(providerId: string): PaymentProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  public registerParticipant(input: {
    registrationId?: string;
    kind: EntityKind;
    legalName: string;
    countryCode: string;
    categoryOrCapability: string;
    requestedScopes?: string[];
    callbackUrl?: string | null;
    supportedCurrencies?: ISO4217Currency[];
    actor: ExecutionActor;
  }): ApiResponseEnvelope<RegisteredParticipant> {
    const id =
      input.registrationId?.trim() ||
      `REG-${input.kind.slice(0, 3)}-${(this.participants.size + 101).toString()}`;
    if (this.participants.has(id)) {
      const ev = this.appendEvidence({
        action: 'REGISTRATION_DUPLICATE',
        decision: 'REFUSE',
        reasonCode: 'DUPLICATE_REGISTRATION_ID',
        detail: `Registration ID ${id} already exists.`,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'DUPLICATE_REGISTRATION_ID', ev.entryHash, null);
    }

    try {
      const created = createRegistrationApplication({
        registrationId: id,
        kind: input.kind,
        legalName: input.legalName,
        countryCode: input.countryCode,
        categoryOrCapability: input.categoryOrCapability,
        requestedScopes: input.requestedScopes,
        callbackUrl: input.callbackUrl,
        supportedCurrencies: input.supportedCurrencies,
        createdBy: input.actor.actorId,
      });
      this.participants.set(created.registrationId, created);
      const ev = this.appendEvidence({
        action: 'REGISTRATION_RECEIVED',
        decision: 'ALLOW',
        reasonCode: 'APPLICATION_RECEIVED',
        detail: `Registered ${created.kind} ${created.registrationId} (${created.legalName}) in APPLICATION_RECEIVED. Live access remains disabled.`,
        actorId: input.actor.actorId,
      });
      return this.envelope('APPLICATION_RECEIVED', 'ALLOW', 'APPLICATION_RECEIVED', ev.entryHash, null, created);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid registration request.';
      const ev = this.appendEvidence({
        action: 'REGISTRATION_INVALID',
        decision: 'REFUSE',
        reasonCode: 'INVALID_REGISTRATION_PAYLOAD',
        detail: msg,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'INVALID_REGISTRATION_PAYLOAD', ev.entryHash, null);
    }
  }

  public advanceRegistration(input: {
    registrationId: string;
    targetState: RegistrationLifecycleState;
    evidenceRef: string;
    reason: string;
    approvedScopes?: string[];
    identityEvidenceRef?: string;
    actor: ExecutionActor;
  }): ApiResponseEnvelope<RegisteredParticipant> {
    const target = this.participants.get(input.registrationId);
    if (!target) {
      const ev = this.appendEvidence({
        action: 'REGISTRATION_TRANSITION',
        decision: 'REFUSE',
        reasonCode: 'REGISTRATION_NOT_FOUND',
        detail: `Unknown registrationId ${input.registrationId}.`,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'REGISTRATION_NOT_FOUND', ev.entryHash, null);
    }

    try {
      const updated = transitionRegistrationState({
        participant: target,
        targetState: input.targetState,
        authorityId: input.actor.actorId,
        authorityRole: input.actor.actorRole,
        evidenceRef: input.evidenceRef,
        reason: input.reason,
        approvedScopes: input.approvedScopes,
        identityEvidenceRef: input.identityEvidenceRef,
      });
      this.participants.set(updated.registrationId, updated);
      const ev = this.appendEvidence({
        action: 'REGISTRATION_STATE_CHANGE',
        decision: 'ALLOW',
        reasonCode: updated.state,
        detail: `${updated.registrationId} moved to ${updated.state} by ${input.actor.actorId} (${input.reason}).`,
        actorId: input.actor.actorId,
      });
      return this.envelope(updated.state, 'ALLOW', updated.state, ev.entryHash, null, updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Registration transition refused.';
      const ev = this.appendEvidence({
        action: 'REGISTRATION_ESCALATION_BLOCKED',
        decision: 'REFUSE',
        reasonCode: 'AUTHORITY_OR_LIFECYCLE_VIOLATION',
        detail: msg,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'AUTHORITY_OR_LIFECYCLE_VIOLATION', ev.entryHash, null, target);
    }
  }

  public createAccount(input: {
    accountId: string;
    ownerRegistrationId: string;
    partnerId: string | null;
    label: string;
    currency: ISO4217Currency;
    initialPostedMinorUnits?: number;
    actor: ExecutionActor;
  }): ApiResponseEnvelope<FinancialAccountRecord> {
    const owner = this.participants.get(input.ownerRegistrationId);
    if (!owner || !owner.verified || !owner.approved) {
      const ev = this.appendEvidence({
        action: 'ACCOUNT_OPEN_DENIED',
        decision: 'REFUSE',
        reasonCode: 'OWNER_NOT_APPROVED',
        detail: `Customer ${input.ownerRegistrationId} must be APPROVED before opening a governed financial account.`,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'OWNER_NOT_APPROVED', ev.entryHash, null);
    }
    try {
      const created = this.ledger.createAccount({
        accountId: input.accountId,
        ownerRegistrationId: input.ownerRegistrationId,
        partnerId: input.partnerId,
        authorizedPartnerIds: input.partnerId ? [input.partnerId] : [],
        label: input.label,
        currency: input.currency,
        initialPostedMinorUnits: input.initialPostedMinorUnits ?? 0,
      });
      const ev = this.appendEvidence({
        action: 'ACCOUNT_CREATED',
        decision: 'ALLOW',
        reasonCode: 'ACCOUNT_ACTIVE',
        detail: `Opened ${created.currency} account ${created.accountId} for ${owner.registrationId}.`,
        actorId: input.actor.actorId,
      });
      return this.envelope('ACTIVE', 'ALLOW', 'ACCOUNT_ACTIVE', ev.entryHash, null, created);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create account';
      const ev = this.appendEvidence({
        action: 'ACCOUNT_CREATE_FAILED',
        decision: 'REFUSE',
        reasonCode: 'ACCOUNT_CREATE_ERROR',
        detail: msg,
        actorId: input.actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'ACCOUNT_CREATE_ERROR', ev.entryHash, null);
    }
  }

  public issueAuthorization(input: {
    authorizationId?: string;
    accountId: string;
    actionType: AuthorizationRecord['actionType'];
    destinationReference: string | null;
    currency: ISO4217Currency;
    minorUnits: number;
    authorizedBy: string;
    ttlSeconds?: number;
    nowIso?: string;
  }): AuthorizationRecord {
    const nowMs = Date.parse(input.nowIso ?? new Date().toISOString());
    const id =
      input.authorizationId?.trim() ||
      `AUTH-${sha256Hex(`${input.accountId}:${nowMs}:${Math.random()}`).slice(0, 10).toUpperCase()}`;
    const record: AuthorizationRecord = {
      authorizationId: id,
      accountId: input.accountId,
      actionType: input.actionType,
      destinationReference: input.destinationReference,
      currency: input.currency,
      minorUnits: input.minorUnits,
      authorizedBy: input.authorizedBy,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + Math.max(10, input.ttlSeconds ?? 300) * 1000).toISOString(),
      invalidated: false,
      invalidationReason: null,
    };
    this.authorizations.set(id, record);
    return record;
  }

  public createAndOptionallyAcceptQuote(input: {
    accountId: string;
    fromCurrency: ISO4217Currency;
    toCurrency: ISO4217Currency;
    acceptImmediately?: boolean;
    ttlSeconds?: number;
    actor: ExecutionActor;
    nowIso?: string;
  }): ApiResponseEnvelope<ExchangeQuote> {
    const quoteId = `FXQ-${(this.quotes.size + 101).toString()}`;
    const quote = createExplicitFxQuote({
      quoteId,
      accountId: input.accountId,
      fromCurrency: input.fromCurrency,
      toCurrency: input.toCurrency,
      ttlSeconds: input.ttlSeconds,
      nowIso: input.nowIso,
    });
    if (input.acceptImmediately) {
      quote.accepted = true;
      quote.acceptedBy = input.actor.actorId;
      quote.acceptedAt = input.nowIso ?? new Date().toISOString();
    }
    this.quotes.set(quote.quoteId, quote);
    const ev = this.appendEvidence({
      action: 'FX_QUOTE_ISSUED',
      decision: 'ALLOW',
      reasonCode: quote.accepted ? 'FX_QUOTE_ACCEPTED' : 'FX_QUOTE_PENDING_ACCEPTANCE',
      detail: `FX quote ${quote.quoteId} (${quote.displayRate}, source=${quote.rateSource}, expires=${quote.expiresAt}).`,
      actorId: input.actor.actorId,
      nowIso: input.nowIso,
    });
    return this.envelope(
      quote.accepted ? 'ACCEPTED' : 'QUOTED',
      'ALLOW',
      quote.accepted ? 'FX_QUOTE_ACCEPTED' : 'FX_QUOTE_PENDING_ACCEPTANCE',
      ev.entryHash,
      null,
      quote
    );
  }

  public acceptFxQuote(quoteId: string, actor: ExecutionActor, nowIso?: string): ApiResponseEnvelope<ExchangeQuote> {
    const q = this.quotes.get(quoteId);
    if (!q) {
      const ev = this.appendEvidence({
        action: 'FX_QUOTE_ACCEPT',
        decision: 'REFUSE',
        reasonCode: 'FX_QUOTE_NOT_FOUND',
        detail: `Quote ${quoteId} not found.`,
        actorId: actor.actorId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'FX_QUOTE_NOT_FOUND', ev.entryHash, null);
    }
    const nowMs = Date.parse(nowIso ?? new Date().toISOString());
    if (nowMs > Date.parse(q.expiresAt)) {
      const ev = this.appendEvidence({
        action: 'FX_QUOTE_EXPIRED',
        decision: 'REFUSE',
        reasonCode: 'FX_QUOTE_EXPIRED',
        detail: `Quote ${q.quoteId} expired at ${q.expiresAt}.`,
        actorId: actor.actorId,
      });
      return this.envelope('EXPIRED', 'REFUSE', 'FX_QUOTE_EXPIRED', ev.entryHash, null, q);
    }
    q.accepted = true;
    q.acceptedBy = actor.actorId;
    q.acceptedAt = new Date(nowMs).toISOString();
    const ev = this.appendEvidence({
      action: 'FX_QUOTE_ACCEPTED',
      decision: 'ALLOW',
      reasonCode: 'FX_QUOTE_ACCEPTED',
      detail: `Customer accepted quote ${q.quoteId} (${q.displayRate}).`,
      actorId: actor.actorId,
    });
    return this.envelope('ACCEPTED', 'ALLOW', 'FX_QUOTE_ACCEPTED', ev.entryHash, null, q);
  }

  public executeDeposit(input: {
    accountId: string;
    amountMinorUnits: number;
    currency: ISO4217Currency;
    providerId: string;
    idempotencyKey: string;
    purpose: string;
    callbackReference?: string;
    authorizationId?: string;
    fxQuoteId?: string;
    simulateOutcome?: 'CONFIRMED' | 'TIMEOUT_UNKNOWN' | 'REFUSED' | 'PENDING_DELAYED_WEBHOOK';
    actor: ExecutionActor;
    nowIso?: string;
  }): ApiResponseEnvelope<DepositInstruction> {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const idempSeen = this.idempotencyMap.has(`DEP:${input.idempotencyKey}`);
    if (idempSeen) {
      const priorTxId = this.idempotencyMap.get(`DEP:${input.idempotencyKey}`) ?? null;
      const prior = priorTxId ? this.deposits.get(priorTxId) : undefined;
      const ev = this.appendEvidence({
        action: 'DEPOSIT_IDEMPOTENCY_BLOCK',
        decision: 'REFUSE',
        reasonCode: 'DUPLICATE_IDEMPOTENCY_KEY',
        detail: `Duplicate deposit idempotency_key=${input.idempotencyKey} blocked (prior tx=${priorTxId}).`,
        actorId: input.actor.actorId,
        transactionId: priorTxId,
        nowIso,
      });
      return this.envelope('DUPLICATE_BLOCKED', 'REFUSE', 'DUPLICATE_IDEMPOTENCY_KEY', ev.entryHash, priorTxId, prior);
    }

    const account = this.ledger.getAccount(input.accountId);
    const customer = account ? this.participants.get(account.ownerRegistrationId) : undefined;
    const partner = input.actor.partnerId ? this.participants.get(input.actor.partnerId) : undefined;
    const providerInstitution = Array.from(this.participants.values()).find(
      (p) => p.kind === 'FINANCIAL_INSTITUTION' && (p.custodyPartnerRef === input.providerId || p.registrationId === input.providerId)
    );
    const adapter = this.adapters.get(input.providerId);

    // Explicit currency conversion check (no silent conversion)
    let targetMinorUnits = input.amountMinorUnits;
    let quoteMatched = account?.currency === input.currency;
    if (account && account.currency !== input.currency && input.fxQuoteId) {
      const q = this.quotes.get(input.fxQuoteId);
      if (q && q.fromCurrency === input.currency && q.toCurrency === account.currency) {
        try {
          const conv = convertWithQuote(input.amountMinorUnits, q, nowIso);
          targetMinorUnits = conv.convertedMinorUnits;
          quoteMatched = true;
        } catch {
          quoteMatched = false;
        }
      }
    }

    const authRecord = input.authorizationId
      ? this.authorizations.get(input.authorizationId)
      : this.issueAuthorization({
          accountId: input.accountId,
          actionType: 'DEPOSIT',
          destinationReference: input.providerId,
          currency: input.currency,
          minorUnits: input.amountMinorUnits,
          authorizedBy: input.actor.actorId,
          nowIso,
        });

    const pre = evaluatePreExecutionGates({
      operation: 'DEPOSIT',
      customer,
      partner,
      serviceProvider: customer,
      financialInstitution: providerInstitution,
      account,
      requestedCurrency: input.currency,
      minorUnits: input.amountMinorUnits,
      acceptedQuoteCurrencyMatch: quoteMatched,
      authorization: authRecord,
      executionIntegrityIntact: Boolean(adapter),
      isSystemHalted: this.systemHalted,
      idempotencySeenBefore: false,
      ledgerReconciled: false,
      nowIso,
    });

    const txId = `DEP-${(this.deposits.size + 1001).toString()}`;
    if (pre.decision !== 'ALLOW' || !account || !adapter) {
      const ev = this.appendEvidence({
        action: 'DEPOSIT_REFUSED',
        decision: pre.decision,
        reasonCode: pre.blockingGate?.name ?? 'PRE_EXECUTION_REFUSED',
        detail: pre.blockingGate?.detail ?? 'Pre-execution gates blocked deposit.',
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });
      const refused: DepositInstruction = {
        transactionId: txId,
        accountId: input.accountId,
        amount: createMonetaryAmount(input.currency, input.amountMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        idempotencyKey: input.idempotencyKey,
        purpose: input.purpose,
        callbackReference: input.callbackReference ?? '',
        state: 'REFUSED',
        authorizationId: authRecord?.authorizationId ?? 'MISSING',
        providerReference: null,
        gates: pre.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.deposits.set(txId, refused);
      return this.envelope('REFUSED', pre.decision, pre.blockingGate?.name ?? 'REFUSED', ev.entryHash, txId, refused);
    }

    // Reserve idempotency and track pending deposit (not yet credited to available balance!)
    this.idempotencyMap.set(`DEP:${input.idempotencyKey}`, txId);
    this.ledger.recordPendingDeposit(account.accountId, targetMinorUnits);

    const govSeal = sha256Hex(`SWI-SEAL:${txId}:${input.idempotencyKey}:${authRecord!.authorizationId}`);
    const providerRes = adapter.createDeposit(
      {
        transactionId: txId,
        accountId: account.accountId,
        currency: account.currency,
        minorUnits: targetMinorUnits,
        idempotencyKey: input.idempotencyKey,
        swiGovernanceSeal: govSeal,
        simulateOutcome: input.simulateOutcome,
      },
      { verifiedSealToken: govSeal }
    );

    if (providerRes.outcome === 'REFUSED') {
      this.ledger.failOrReversePendingDeposit(account.accountId, targetMinorUnits, false);
      const ev = this.appendEvidence({
        action: 'DEPOSIT_PROVIDER_REFUSED',
        decision: 'REFUSE',
        reasonCode: providerRes.rawStatusCode,
        detail: providerRes.message,
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });
      const rec: DepositInstruction = {
        transactionId: txId,
        accountId: account.accountId,
        amount: createMonetaryAmount(account.currency, targetMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        idempotencyKey: input.idempotencyKey,
        purpose: input.purpose,
        callbackReference: input.callbackReference ?? '',
        state: 'REFUSED',
        authorizationId: authRecord!.authorizationId,
        providerReference: providerRes.providerReference,
        gates: pre.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.deposits.set(txId, rec);
      return this.envelope('REFUSED', 'REFUSE', providerRes.rawStatusCode, ev.entryHash, txId, rec);
    }

    if (providerRes.outcome === 'UNKNOWN' || providerRes.outcome === 'PENDING') {
      const settlement: SettlementRecord = {
        settlementId: `STL-${this.settlements.size + 1}`,
        transactionId: txId,
        providerId: input.providerId,
        providerReference: providerRes.providerReference,
        currency: account.currency,
        minorUnits: targetMinorUnits,
        verified: false,
        reconciled: false,
        outcome: 'UNKNOWN',
        signatureVerified: false,
        evidenceHash: govSeal,
        recordedAt: nowIso,
      };
      this.settlements.set(settlement.settlementId, settlement);

      const evaluated = evaluateFinancialGates({
        operation: 'DEPOSIT',
        customer,
        partner,
        serviceProvider: customer,
        financialInstitution: providerInstitution,
        account,
        requestedCurrency: input.currency,
        minorUnits: input.amountMinorUnits,
        acceptedQuoteCurrencyMatch: quoteMatched,
        authorization: authRecord,
        executionIntegrityIntact: true,
        isSystemHalted: this.systemHalted,
        idempotencySeenBefore: false,
        settlementRecord: providerRes.outcome === 'UNKNOWN' ? settlement : undefined,
        ledgerReconciled: false,
        nowIso,
      });

      const decision: SwiGatewayDecision = providerRes.outcome === 'UNKNOWN' ? 'HOLD_INVESTIGATE' : 'HOLD';
      const ev = this.appendEvidence({
        action: providerRes.outcome === 'UNKNOWN' ? 'DEPOSIT_UNKNOWN_HOLD' : 'DEPOSIT_PENDING_PROVIDER',
        decision,
        reasonCode: providerRes.rawStatusCode,
        detail: `${providerRes.message} Balance NOT credited until settlement is independently confirmed.`,
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });

      const rec: DepositInstruction = {
        transactionId: txId,
        accountId: account.accountId,
        amount: createMonetaryAmount(account.currency, targetMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        idempotencyKey: input.idempotencyKey,
        purpose: input.purpose,
        callbackReference: input.callbackReference ?? '',
        state: providerRes.outcome === 'UNKNOWN' ? 'UNKNOWN' : 'PENDING_PROVIDER',
        authorizationId: authRecord!.authorizationId,
        providerReference: providerRes.providerReference,
        gates: evaluated.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.deposits.set(txId, rec);
      return this.envelope(rec.state, decision, providerRes.rawStatusCode, ev.entryHash, txId, rec);
    }

    // Confirmed settlement -> reconcile and post balanced double-entry journal
    const settleHash = sha256Hex(`${txId}:${providerRes.providerReference}:CONFIRMED`);
    this.ledger.finalizeConfirmedDeposit({
      accountId: account.accountId,
      currency: account.currency,
      minorUnits: targetMinorUnits,
      txId,
      providerAccountCode: input.providerId,
      evidenceHash: settleHash,
      authorizedBy: authRecord!.authorizedBy,
    });

    const settlement: SettlementRecord = {
      settlementId: `STL-${this.settlements.size + 1}`,
      transactionId: txId,
      providerId: input.providerId,
      providerReference: providerRes.providerReference,
      currency: account.currency,
      minorUnits: targetMinorUnits,
      verified: true,
      reconciled: true,
      outcome: 'CONFIRMED',
      signatureVerified: true,
      evidenceHash: settleHash,
      recordedAt: nowIso,
    };
    this.settlements.set(settlement.settlementId, settlement);

    const post = evaluateFinancialGates({
      operation: 'DEPOSIT',
      customer,
      partner,
      serviceProvider: customer,
      financialInstitution: providerInstitution,
      account: this.ledger.getAccount(account.accountId),
      requestedCurrency: account.currency,
      minorUnits: targetMinorUnits,
      acceptedQuoteCurrencyMatch: true,
      authorization: authRecord,
      executionIntegrityIntact: true,
      isSystemHalted: this.systemHalted,
      idempotencySeenBefore: false,
      settlementRecord: settlement,
      ledgerReconciled: true,
      nowIso,
    });

    const ev = this.appendEvidence({
      action: 'DEPOSIT_RECONCILED',
      decision: 'ALLOW',
      reasonCode: 'RECONCILED',
      detail: `Deposit ${txId} verified (${providerRes.providerReference}) and double-entry posted.`,
      actorId: input.actor.actorId,
      transactionId: txId,
      nowIso,
    });

    const finalized: DepositInstruction = {
      transactionId: txId,
      accountId: account.accountId,
      amount: createMonetaryAmount(account.currency, targetMinorUnits),
      providerId: input.providerId,
      partnerId: input.actor.partnerId ?? null,
      idempotencyKey: input.idempotencyKey,
      purpose: input.purpose,
      callbackReference: input.callbackReference ?? '',
      state: 'RECONCILED',
      authorizationId: authRecord!.authorizationId,
      providerReference: providerRes.providerReference,
      gates: post.gates,
      evidenceReference: ev.entryHash,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.deposits.set(txId, finalized);
    return this.envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, txId, finalized);
  }

  public executeWithdrawal(input: {
    accountId: string;
    amountMinorUnits: number;
    currency: ISO4217Currency;
    providerId: string;
    destinationReference: string;
    idempotencyKey: string;
    authorizationId?: string;
    simulateOutcome?: 'CONFIRMED' | 'TIMEOUT_UNKNOWN' | 'REFUSED' | 'PENDING_DELAYED_WEBHOOK';
    actor: ExecutionActor;
    nowIso?: string;
  }): ApiResponseEnvelope<WithdrawalInstruction> {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const idempKey = `WDR:${input.idempotencyKey}`;
    if (this.idempotencyMap.has(idempKey)) {
      const priorTxId = this.idempotencyMap.get(idempKey) ?? null;
      const prior = priorTxId ? this.withdrawals.get(priorTxId) : undefined;
      const ev = this.appendEvidence({
        action: 'WITHDRAWAL_IDEMPOTENCY_BLOCK',
        decision: 'REFUSE',
        reasonCode: 'DUPLICATE_IDEMPOTENCY_KEY',
        detail: `Duplicate withdrawal idempotency_key=${input.idempotencyKey} refused (prior tx=${priorTxId}).`,
        actorId: input.actor.actorId,
        transactionId: priorTxId,
        nowIso,
      });
      return this.envelope('DUPLICATE_BLOCKED', 'REFUSE', 'DUPLICATE_IDEMPOTENCY_KEY', ev.entryHash, priorTxId, prior);
    }

    const account = this.ledger.getAccount(input.accountId);
    const customer = account ? this.participants.get(account.ownerRegistrationId) : undefined;
    const partner = input.actor.partnerId ? this.participants.get(input.actor.partnerId) : undefined;
    const providerInstitution = Array.from(this.participants.values()).find(
      (p) => p.kind === 'FINANCIAL_INSTITUTION' && (p.custodyPartnerRef === input.providerId || p.registrationId === input.providerId)
    );
    const adapter = this.adapters.get(input.providerId);

    const authRecord = input.authorizationId
      ? this.authorizations.get(input.authorizationId)
      : this.issueAuthorization({
          accountId: input.accountId,
          actionType: 'WITHDRAWAL',
          destinationReference: input.destinationReference,
          currency: input.currency,
          minorUnits: input.amountMinorUnits,
          authorizedBy: input.actor.actorId,
          nowIso,
        });

    try {
      if (account) {
        assertMatchingCurrency(account.currency, input.currency, 'withdrawal');
      }
    } catch {
      // Handled cleanly inside gate F6 below
    }

    const pre = evaluatePreExecutionGates({
      operation: 'WITHDRAWAL',
      customer,
      partner,
      serviceProvider: customer,
      financialInstitution: providerInstitution,
      account,
      requestedCurrency: input.currency,
      minorUnits: input.amountMinorUnits,
      acceptedQuoteCurrencyMatch: Boolean(account && account.currency === input.currency),
      authorization: authRecord,
      destinationReference: input.destinationReference,
      executionIntegrityIntact: Boolean(adapter),
      isSystemHalted: this.systemHalted,
      idempotencySeenBefore: false,
      ledgerReconciled: false,
      nowIso,
    });

    const txId = `WDR-${(this.withdrawals.size + 1001).toString()}`;
    if (pre.decision !== 'ALLOW' || !account || !adapter) {
      // If destination changed relative to authorization, explicitly invalidate that authorization
      if (
        authRecord &&
        authRecord.destinationReference &&
        authRecord.destinationReference !== input.destinationReference
      ) {
        authRecord.invalidated = true;
        authRecord.invalidationReason = 'Destination changed after authorization; mandatory revalidation required.';
      }
      const ev = this.appendEvidence({
        action: 'WITHDRAWAL_REFUSED',
        decision: pre.decision,
        reasonCode: pre.blockingGate?.name ?? 'PRE_EXECUTION_REFUSED',
        detail: pre.blockingGate?.detail ?? 'Pre-execution gates refused withdrawal.',
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });
      const refused: WithdrawalInstruction = {
        transactionId: txId,
        accountId: input.accountId,
        amount: createMonetaryAmount(input.currency, input.amountMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        destinationReference: input.destinationReference,
        verifiedDestinationHash: sha256Hex(input.destinationReference),
        idempotencyKey: input.idempotencyKey,
        authorizationId: authRecord?.authorizationId ?? 'MISSING',
        reservationId: null,
        state: 'REFUSED',
        providerReference: null,
        gates: pre.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.withdrawals.set(txId, refused);
      return this.envelope('REFUSED', pre.decision, pre.blockingGate?.name ?? 'REFUSED', ev.entryHash, txId, refused);
    }

    // Lock idempotency and reserve funds atomically BEFORE submitting to provider
    this.idempotencyMap.set(idempKey, txId);
    const reservationId = `RSV-${txId}`;
    try {
      this.ledger.reserveFundsForWithdrawal({
        reservationId,
        accountId: account.accountId,
        txId,
        currency: account.currency,
        minorUnits: input.amountMinorUnits,
        nowIso,
      });
    } catch (err: unknown) {
      this.idempotencyMap.delete(idempKey);
      const msg = err instanceof Error ? err.message : 'Atomic reservation failed';
      const ev = this.appendEvidence({
        action: 'WITHDRAWAL_RESERVATION_FAILED',
        decision: 'REFUSE',
        reasonCode: 'INSUFFICIENT_AVAILABLE_FUNDS',
        detail: msg,
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });
      return this.envelope('REFUSED', 'REFUSE', 'INSUFFICIENT_AVAILABLE_FUNDS', ev.entryHash, txId);
    }

    const govSeal = sha256Hex(`SWI-SEAL:${txId}:${input.idempotencyKey}:${authRecord!.authorizationId}`);
    const providerRes = adapter.createWithdrawal(
      {
        transactionId: txId,
        accountId: account.accountId,
        currency: account.currency,
        minorUnits: input.amountMinorUnits,
        destinationReference: input.destinationReference,
        idempotencyKey: input.idempotencyKey,
        swiGovernanceSeal: govSeal,
        simulateOutcome: input.simulateOutcome,
      },
      { verifiedSealToken: govSeal }
    );

    if (providerRes.outcome === 'REFUSED') {
      // Provider refused cleanly -> release reservation & preserve evidence
      this.ledger.releaseWithdrawalReservation({
        reservationId,
        reason: providerRes.message,
        evidenceHash: govSeal,
        authorizedBy: input.actor.actorId,
        markReversed: true,
        nowIso,
      });
      const ev = this.appendEvidence({
        action: 'WITHDRAWAL_PROVIDER_REFUSED',
        decision: 'REFUSE',
        reasonCode: providerRes.rawStatusCode,
        detail: `${providerRes.message} Reservation ${reservationId} safely released.`,
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });
      const rec: WithdrawalInstruction = {
        transactionId: txId,
        accountId: account.accountId,
        amount: createMonetaryAmount(account.currency, input.amountMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        destinationReference: input.destinationReference,
        verifiedDestinationHash: sha256Hex(input.destinationReference),
        idempotencyKey: input.idempotencyKey,
        authorizationId: authRecord!.authorizationId,
        reservationId,
        state: 'REFUSED',
        providerReference: providerRes.providerReference,
        gates: pre.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.withdrawals.set(txId, rec);
      return this.envelope('REFUSED', 'REFUSE', providerRes.rawStatusCode, ev.entryHash, txId, rec);
    }

    if (providerRes.outcome === 'UNKNOWN' || providerRes.outcome === 'PENDING') {
      // CRITICAL INVARIANT: timeout / unknown MUST NOT auto-release funds! Keep RESERVED & HOLD.
      const settlement: SettlementRecord = {
        settlementId: `STL-${this.settlements.size + 1}`,
        transactionId: txId,
        providerId: input.providerId,
        providerReference: providerRes.providerReference,
        currency: account.currency,
        minorUnits: input.amountMinorUnits,
        verified: false,
        reconciled: false,
        outcome: 'UNKNOWN',
        signatureVerified: false,
        evidenceHash: govSeal,
        recordedAt: nowIso,
      };
      this.settlements.set(settlement.settlementId, settlement);

      const evaluated = evaluateFinancialGates({
        operation: 'WITHDRAWAL',
        customer,
        partner,
        serviceProvider: customer,
        financialInstitution: providerInstitution,
        account: this.ledger.getAccount(account.accountId),
        requestedCurrency: account.currency,
        minorUnits: input.amountMinorUnits,
        acceptedQuoteCurrencyMatch: true,
        authorization: authRecord,
        destinationReference: input.destinationReference,
        executionIntegrityIntact: true,
        isSystemHalted: this.systemHalted,
        idempotencySeenBefore: false,
        settlementRecord: providerRes.outcome === 'UNKNOWN' ? settlement : undefined,
        ledgerReconciled: false,
        nowIso,
      });

      const decision: SwiGatewayDecision = providerRes.outcome === 'UNKNOWN' ? 'HOLD_INVESTIGATE' : 'HOLD';
      const ev = this.appendEvidence({
        action: providerRes.outcome === 'UNKNOWN' ? 'WITHDRAWAL_TIMEOUT_HOLD' : 'WITHDRAWAL_PROVIDER_PENDING',
        decision,
        reasonCode: providerRes.rawStatusCode,
        detail: `${providerRes.message} Reservation ${reservationId} retained in RESERVED state pending reconciliation.`,
        actorId: input.actor.actorId,
        transactionId: txId,
        nowIso,
      });

      const rec: WithdrawalInstruction = {
        transactionId: txId,
        accountId: account.accountId,
        amount: createMonetaryAmount(account.currency, input.amountMinorUnits),
        providerId: input.providerId,
        partnerId: input.actor.partnerId ?? null,
        destinationReference: input.destinationReference,
        verifiedDestinationHash: sha256Hex(input.destinationReference),
        idempotencyKey: input.idempotencyKey,
        authorizationId: authRecord!.authorizationId,
        reservationId,
        state: providerRes.outcome === 'UNKNOWN' ? 'UNKNOWN' : 'PROVIDER_PENDING',
        providerReference: providerRes.providerReference,
        gates: evaluated.gates,
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.withdrawals.set(txId, rec);
      return this.envelope(rec.state, decision, providerRes.rawStatusCode, ev.entryHash, txId, rec);
    }

    // Confirmed settlement -> finalize reservation into posted balanced journal
    const settleHash = sha256Hex(`${txId}:${providerRes.providerReference}:SETTLED`);
    this.ledger.finalizeWithdrawalReservation({
      reservationId,
      providerAccountCode: input.providerId,
      evidenceHash: settleHash,
      authorizedBy: authRecord!.authorizedBy,
      nowIso,
    });

    const settlement: SettlementRecord = {
      settlementId: `STL-${this.settlements.size + 1}`,
      transactionId: txId,
      providerId: input.providerId,
      providerReference: providerRes.providerReference,
      currency: account.currency,
      minorUnits: input.amountMinorUnits,
      verified: true,
      reconciled: true,
      outcome: 'CONFIRMED',
      signatureVerified: true,
      evidenceHash: settleHash,
      recordedAt: nowIso,
    };
    this.settlements.set(settlement.settlementId, settlement);

    const post = evaluateFinancialGates({
      operation: 'WITHDRAWAL',
      customer,
      partner,
      serviceProvider: customer,
      financialInstitution: providerInstitution,
      account: this.ledger.getAccount(account.accountId),
      requestedCurrency: account.currency,
      minorUnits: input.amountMinorUnits,
      acceptedQuoteCurrencyMatch: true,
      authorization: authRecord,
      destinationReference: input.destinationReference,
      executionIntegrityIntact: true,
      isSystemHalted: this.systemHalted,
      idempotencySeenBefore: false,
      settlementRecord: settlement,
      ledgerReconciled: true,
      nowIso,
    });

    const ev = this.appendEvidence({
      action: 'WITHDRAWAL_RECONCILED',
      decision: 'ALLOW',
      reasonCode: 'RECONCILED',
      detail: `Withdrawal ${txId} reconciled (${providerRes.providerReference}); reservation finalized cleanly.`,
      actorId: input.actor.actorId,
      transactionId: txId,
      nowIso,
    });

    const finalized: WithdrawalInstruction = {
      transactionId: txId,
      accountId: account.accountId,
      amount: createMonetaryAmount(account.currency, input.amountMinorUnits),
      providerId: input.providerId,
      partnerId: input.actor.partnerId ?? null,
      destinationReference: input.destinationReference,
      verifiedDestinationHash: sha256Hex(input.destinationReference),
      idempotencyKey: input.idempotencyKey,
      authorizationId: authRecord!.authorizationId,
      reservationId,
      state: 'RECONCILED',
      providerReference: providerRes.providerReference,
      gates: post.gates,
      evidenceReference: ev.entryHash,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.withdrawals.set(txId, finalized);
    return this.envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, txId, finalized);
  }

  public signWebhookPayload(payload: AdapterWebhookPayload): string {
    return computeWebhookSignature(this.webhookSigningSecret, canonicalizeWebhook(payload));
  }

  public processProviderWebhook(input: {
    payload: AdapterWebhookPayload;
    signatureHex: string;
    nowIso?: string;
  }): ApiResponseEnvelope {
    const adapter = this.adapters.get(input.payload.providerId);
    if (!adapter) {
      const ev = this.appendEvidence({
        action: 'WEBHOOK_UNKNOWN_PROVIDER',
        decision: 'REFUSE',
        reasonCode: 'UNKNOWN_PROVIDER',
        detail: `Webhook rejected: unknown provider ${input.payload.providerId}.`,
        actorId: input.payload.providerId,
        transactionId: input.payload.transactionId,
      });
      return this.envelope('REFUSED', 'REFUSE', 'UNKNOWN_PROVIDER', ev.entryHash, input.payload.transactionId);
    }

    const sigCheck = adapter.verifyWebhook(
      input.payload,
      input.signatureHex,
      this.webhookSigningSecret,
      this.consumedWebhookNonces,
      input.nowIso
    );
    if (!sigCheck.ok) {
      const ev = this.appendEvidence({
        action: 'WEBHOOK_REJECTED',
        decision: 'REFUSE',
        reasonCode: sigCheck.reasonCode,
        detail: sigCheck.reason,
        actorId: input.payload.providerId,
        transactionId: input.payload.transactionId,
      });
      return this.envelope('REFUSED', 'REFUSE', sigCheck.reasonCode, ev.entryHash, input.payload.transactionId);
    }

    // Valid authenticated webhook notifies reconciliation — never manufactures balance on its own without matching pending instruction!
    const outcome =
      input.payload.status === 'SETTLED' ? 'CONFIRMED' : input.payload.status === 'REFUSED' ? 'REFUSED' : 'UNKNOWN';
    return this.reconcileTransaction({
      transactionId: input.payload.transactionId,
      observedOutcome: outcome,
      actor: { actorId: `WEBHOOK:${input.payload.providerId}`, actorRole: 'TREASURY_OFFICER' },
      nowIso: input.nowIso,
    });
  }

  public reconcileTransaction(input: {
    transactionId: string;
    observedOutcome?: 'CONFIRMED' | 'REFUSED' | 'UNKNOWN';
    actor: ExecutionActor;
    nowIso?: string;
  }): ApiResponseEnvelope {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const dep = this.deposits.get(input.transactionId);
    if (dep) {
      if (dep.state === 'RECONCILED') {
        const ev = this.appendEvidence({
          action: 'RECONCILE_ALREADY_SETTLED',
          decision: 'ALLOW',
          reasonCode: 'IDEMPOTENT_RECONCILED',
          detail: `Deposit ${dep.transactionId} is already reconciled. No duplicate posting.`,
          actorId: input.actor.actorId,
          transactionId: dep.transactionId,
          nowIso,
        });
        return this.envelope('RECONCILED', 'ALLOW', 'IDEMPOTENT_RECONCILED', ev.entryHash, dep.transactionId, dep);
      }

      const outcome = input.observedOutcome ?? 'CONFIRMED';
      if (outcome === 'CONFIRMED') {
        const settleHash = sha256Hex(`${dep.transactionId}:RECONCILE:${nowIso}`);
        this.ledger.finalizeConfirmedDeposit({
          accountId: dep.accountId,
          currency: dep.amount.currency,
          minorUnits: dep.amount.minorUnits,
          txId: dep.transactionId,
          providerAccountCode: dep.providerId,
          evidenceHash: settleHash,
          authorizedBy: input.actor.actorId,
        });
        const updated: DepositInstruction = {
          ...dep,
          state: 'RECONCILED',
          evidenceReference: settleHash,
          updatedAt: nowIso,
        };
        this.deposits.set(dep.transactionId, updated);
        const ev = this.appendEvidence({
          action: 'DEPOSIT_RECONCILED_LATE',
          decision: 'ALLOW',
          reasonCode: 'RECONCILED',
          detail: `Pending/unknown deposit ${dep.transactionId} verified against provider statement and posted cleanly.`,
          actorId: input.actor.actorId,
          transactionId: dep.transactionId,
          nowIso,
        });
        return this.envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, dep.transactionId, updated);
      }

      if (outcome === 'REFUSED') {
        this.ledger.failOrReversePendingDeposit(dep.accountId, dep.amount.minorUnits, true);
        const updated: DepositInstruction = { ...dep, state: 'REFUSED', updatedAt: nowIso };
        this.deposits.set(dep.transactionId, updated);
        const ev = this.appendEvidence({
          action: 'DEPOSIT_RECONCILED_REFUSED',
          decision: 'REFUSE',
          reasonCode: 'PROVIDER_CONFIRMED_FAILURE',
          detail: `Deposit ${dep.transactionId} confirmed failed during reconciliation.`,
          actorId: input.actor.actorId,
          transactionId: dep.transactionId,
          nowIso,
        });
        return this.envelope('REFUSED', 'REFUSE', 'PROVIDER_CONFIRMED_FAILURE', ev.entryHash, dep.transactionId, updated);
      }

      const ev = this.appendEvidence({
        action: 'DEPOSIT_RECONCILE_STILL_UNKNOWN',
        decision: 'HOLD_INVESTIGATE',
        reasonCode: 'PROVIDER_UNKNOWN',
        detail: `Deposit ${dep.transactionId} remains UNKNOWN after reconciliation; held safely.`,
        actorId: input.actor.actorId,
        transactionId: dep.transactionId,
        nowIso,
      });
      return this.envelope('UNKNOWN', 'HOLD_INVESTIGATE', 'PROVIDER_UNKNOWN', ev.entryHash, dep.transactionId, dep);
    }

    const wdr = this.withdrawals.get(input.transactionId);
    if (wdr) {
      if (wdr.state === 'RECONCILED') {
        const ev = this.appendEvidence({
          action: 'RECONCILE_ALREADY_SETTLED',
          decision: 'ALLOW',
          reasonCode: 'IDEMPOTENT_RECONCILED',
          detail: `Withdrawal ${wdr.transactionId} is already reconciled. No duplicate settlement.`,
          actorId: input.actor.actorId,
          transactionId: wdr.transactionId,
          nowIso,
        });
        return this.envelope('RECONCILED', 'ALLOW', 'IDEMPOTENT_RECONCILED', ev.entryHash, wdr.transactionId, wdr);
      }
      const outcome = input.observedOutcome ?? 'CONFIRMED';
      if (outcome === 'CONFIRMED' && wdr.reservationId) {
        const settleHash = sha256Hex(`${wdr.transactionId}:RECONCILE:${nowIso}`);
        this.ledger.finalizeWithdrawalReservation({
          reservationId: wdr.reservationId,
          providerAccountCode: wdr.providerId,
          evidenceHash: settleHash,
          authorizedBy: input.actor.actorId,
          nowIso,
        });
        const updated: WithdrawalInstruction = {
          ...wdr,
          state: 'RECONCILED',
          evidenceReference: settleHash,
          updatedAt: nowIso,
        };
        this.withdrawals.set(wdr.transactionId, updated);
        const ev = this.appendEvidence({
          action: 'WITHDRAWAL_RECONCILED_FROM_HOLD',
          decision: 'ALLOW',
          reasonCode: 'RECONCILED',
          detail: `Held withdrawal ${wdr.transactionId} reconciled with provider evidence; reservation ${wdr.reservationId} finalized.`,
          actorId: input.actor.actorId,
          transactionId: wdr.transactionId,
          nowIso,
        });
        return this.envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, wdr.transactionId, updated);
      }
      if (outcome === 'REFUSED' && wdr.reservationId) {
        const releaseHash = sha256Hex(`${wdr.transactionId}:RELEASE:${nowIso}`);
        this.ledger.releaseWithdrawalReservation({
          reservationId: wdr.reservationId,
          reason: 'Provider statement confirmed non-execution',
          evidenceHash: releaseHash,
          authorizedBy: input.actor.actorId,
          markReversed: true,
          nowIso,
        });
        const updated: WithdrawalInstruction = {
          ...wdr,
          state: 'REVERSED',
          evidenceReference: releaseHash,
          updatedAt: nowIso,
        };
        this.withdrawals.set(wdr.transactionId, updated);
        const ev = this.appendEvidence({
          action: 'WITHDRAWAL_RESERVATION_RELEASED',
          decision: 'REFUSE',
          reasonCode: 'PROVIDER_CONFIRMED_REFUSAL',
          detail: `Reconciliation confirmed withdrawal ${wdr.transactionId} did not settle; reservation ${wdr.reservationId} released back to available balance.`,
          actorId: input.actor.actorId,
          transactionId: wdr.transactionId,
          nowIso,
        });
        return this.envelope('REVERSED', 'REFUSE', 'PROVIDER_CONFIRMED_REFUSAL', ev.entryHash, wdr.transactionId, updated);
      }
      const ev = this.appendEvidence({
        action: 'WITHDRAWAL_STILL_UNKNOWN',
        decision: 'HOLD_INVESTIGATE',
        reasonCode: 'PROVIDER_UNKNOWN',
        detail: `Withdrawal ${wdr.transactionId} stays in HOLD with funds reserved until provider proof arrives.`,
        actorId: input.actor.actorId,
        transactionId: wdr.transactionId,
        nowIso,
      });
      return this.envelope('UNKNOWN', 'HOLD_INVESTIGATE', 'PROVIDER_UNKNOWN', ev.entryHash, wdr.transactionId, wdr);
    }

    const ev = this.appendEvidence({
      action: 'RECONCILE_NOT_FOUND',
      decision: 'REFUSE',
      reasonCode: 'TRANSACTION_NOT_FOUND',
      detail: `Transaction ${input.transactionId} was not found for reconciliation.`,
      actorId: input.actor.actorId,
      transactionId: input.transactionId,
    });
    return this.envelope('NOT_FOUND', 'REFUSE', 'TRANSACTION_NOT_FOUND', ev.entryHash, input.transactionId);
  }

  public evaluateAuthorizationDoor(input: {
    operation: 'DEPOSIT' | 'WITHDRAWAL';
    accountId: string;
    currency: ISO4217Currency;
    minorUnits: number;
    providerId: string;
    partnerId?: string | null;
    destinationReference?: string;
    simulatedProviderResponse?: 'CONFIRMED' | 'UNKNOWN' | 'PENDING' | 'REFUSED';
    actor: ExecutionActor;
  }): ApiResponseEnvelope {
    const account = this.ledger.getAccount(input.accountId);
    const customer = account ? this.participants.get(account.ownerRegistrationId) : undefined;
    const partner = input.partnerId ? this.participants.get(input.partnerId) : undefined;
    const provider = Array.from(this.participants.values()).find(
      (p) => p.kind === 'FINANCIAL_INSTITUTION' && (p.custodyPartnerRef === input.providerId || p.registrationId === input.providerId)
    );
    const authRecord = this.issueAuthorization({
      accountId: input.accountId,
      actionType: input.operation,
      destinationReference: input.destinationReference ?? input.providerId,
      currency: input.currency,
      minorUnits: input.minorUnits,
      authorizedBy: input.actor.actorId,
    });
    const simOutcome = input.simulatedProviderResponse ?? 'CONFIRMED';
    const settlementMock: SettlementRecord | undefined =
      simOutcome === 'PENDING'
        ? undefined
        : {
            settlementId: 'EVAL-ONLY',
            transactionId: 'EVAL-ONLY',
            providerId: input.providerId,
            providerReference: 'EVAL-REF',
            currency: input.currency,
            minorUnits: input.minorUnits,
            verified: simOutcome === 'CONFIRMED',
            reconciled: simOutcome === 'CONFIRMED',
            outcome: simOutcome,
            signatureVerified: simOutcome === 'CONFIRMED',
            evidenceHash: 'EVAL-ONLY',
            recordedAt: new Date().toISOString(),
          };

    const res = evaluateFinancialGates({
      operation: input.operation,
      customer,
      partner,
      serviceProvider: customer,
      financialInstitution: provider,
      account,
      requestedCurrency: input.currency,
      minorUnits: input.minorUnits,
      acceptedQuoteCurrencyMatch: Boolean(account && account.currency === input.currency),
      authorization: authRecord,
      destinationReference: input.destinationReference,
      executionIntegrityIntact: true,
      isSystemHalted: this.systemHalted,
      idempotencySeenBefore: false,
      settlementRecord: settlementMock,
      ledgerReconciled: simOutcome === 'CONFIRMED',
    });

    const ev = this.appendEvidence({
      action: 'AUTHORIZATION_EVALUATED',
      decision: res.decision,
      reasonCode: res.blockingGate?.name ?? 'ALL_GATES_PASSED',
      detail: `Evaluated ${input.operation} F1–F12 for ${input.accountId}: ${res.decision}.`,
      actorId: input.actor.actorId,
    });

    return this.envelope(
      res.decision === 'ALLOW' ? 'AUTHORIZED' : res.decision,
      res.decision,
      res.blockingGate?.name ?? 'ALL_GATES_PASSED',
      ev.entryHash,
      null,
      res
    );
  }
}

export function createSeededFinancialServicesEngine(): SwiFinancialServicesEngine {
  const board: ExecutionActor = { actorId: 'GOV-BOARD-01', actorRole: 'GOVERNANCE_BOARD' };
  const engine = new SwiFinancialServicesEngine();

  // 1. Seed approved Customer (Botswana & Pan-Africa)
  engine.registerParticipant({
    registrationId: 'REG-CUST-BW01',
    kind: 'CUSTOMER',
    legalName: 'Gaborone SME & Household (Sample)',
    countryCode: 'BW',
    categoryOrCapability: 'Retail & SME Depositor',
    supportedCurrencies: ['BWP', 'UDF', 'USD'],
    actor: { actorId: 'HOLDER-CUST-BW-001', actorRole: 'APPLICANT' },
  });
  for (const [targetState, ref] of [
    ['IDENTITY_PENDING', 'KYC-INIT-BW01'],
    ['IDENTITY_VERIFIED', 'KYC-OMANG-VERIFIED-01'],
    ['COMPLIANCE_REVIEW', 'AML-SADC-CLEAR-01'],
    ['APPROVED', 'BOARD-APPROVE-BW01'],
    ['SERVICE_ENABLED', 'SWI-ACTIVATE-BW01'],
  ] as const) {
    engine.advanceRegistration({
      registrationId: 'REG-CUST-BW01',
      targetState,
      evidenceRef: ref,
      reason: `Verified onboarding stage ${targetState}`,
      identityEvidenceRef: 'KYC-OMANG-VERIFIED-01',
      actor: board,
    });
  }

  // 2. Seed Licensed Financial Institutions (Custody & Settlement Partners)
  for (const fi of [
    {
      id: 'ADAPTER-FNB-BW-SANDBOX',
      name: 'First National Bank Botswana (Licensed Custody Partner)',
      country: 'BW',
      capability: 'Licensed Commercial Custody & BWP/ZAR/USD Clearing',
      currencies: ['BWP', 'ZAR', 'USD', 'UDF'] as ISO4217Currency[],
    },
    {
      id: 'ADAPTER-MOMO-PAN-SANDBOX',
      name: 'Orange Money Botswana / M-Pesa Trust (Licensed MoMo Partner)',
      country: 'BW',
      capability: 'Licensed Mobile Money Trust Settlement',
      currencies: ['BWP', 'KES', 'GHS', 'NGN', 'UDF'] as ISO4217Currency[],
    },
    {
      id: 'ADAPTER-GPAY-SANDBOX',
      name: 'Google Pay Payment Orchestration Adapter (Acquirer-Backed)',
      country: 'US',
      capability: 'Tokenized Card Capture Orchestration',
      currencies: ['BWP', 'USD', 'EUR', 'ZAR', 'UDF'] as ISO4217Currency[],
    },
  ]) {
    engine.registerParticipant({
      registrationId: fi.id,
      kind: 'FINANCIAL_INSTITUTION',
      legalName: fi.name,
      countryCode: fi.country,
      categoryOrCapability: fi.capability,
      supportedCurrencies: fi.currencies,
      actor: { actorId: `INST-${fi.id}`, actorRole: 'APPLICANT' },
    });
    for (const st of ['IDENTITY_PENDING', 'IDENTITY_VERIFIED', 'COMPLIANCE_REVIEW', 'APPROVED', 'SERVICE_ENABLED'] as const) {
      engine.advanceRegistration({
        registrationId: fi.id,
        targetState: st,
        evidenceRef: `LIC-${fi.id}-${st}`,
        reason: `Verified institutional custody license & settlement terms (${st})`,
        actor: board,
      });
    }
  }

  // 3. Seed Scoped Platform Partner (Google AI Studio Client App & External Commerce Platform)
  engine.registerParticipant({
    registrationId: 'PARTNER-AISTUDIO-SAB',
    kind: 'PARTNER',
    legalName: 'SWI AFRICA BANK SAB Web Platform',
    countryCode: 'BW',
    categoryOrCapability: 'Connected Banking Web Application',
    requestedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create', 'transactions:read'],
    callbackUrl: 'https://sab.example.invalid/webhooks/swi',
    supportedCurrencies: ['BWP', 'UDF', 'USD'],
    actor: { actorId: 'PLATFORM-OP-01', actorRole: 'APPLICANT' },
  });
  for (const st of ['IDENTITY_PENDING', 'IDENTITY_VERIFIED', 'COMPLIANCE_REVIEW', 'APPROVED'] as const) {
    engine.advanceRegistration({
      registrationId: 'PARTNER-AISTUDIO-SAB',
      targetState: st,
      evidenceRef: `PTR-${st}`,
      reason: `Platform agreement & technical security check (${st})`,
      actor: board,
    });
  }
  engine.advanceRegistration({
    registrationId: 'PARTNER-AISTUDIO-SAB',
    targetState: 'SERVICE_ENABLED',
    evidenceRef: 'PTR-SCOPES-LOCKED',
    reason: 'Enabled with least-privilege scopes; live access disabled.',
    approvedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create', 'transactions:read'],
    actor: board,
  });

  // 4. Seed Pending Service Provider (demonstrating REGISTERED != ACTIVE invariant)
  engine.registerParticipant({
    registrationId: 'PROV-KAGISO-SOLAR-01',
    kind: 'SERVICE_PROVIDER',
    legalName: 'Kagiso Clean Energy Coop (Sample)',
    countryCode: 'BW',
    categoryOrCapability: 'Utility & Merchant Service Provider',
    requestedScopes: ['registration:read', 'transactions:read'],
    supportedCurrencies: ['BWP'],
    actor: { actorId: 'PROV-OWNER-BW', actorRole: 'APPLICANT' },
  });

  // 5. Seed Multi-Currency Governed Accounts (BWP initial + USD + JPY precision-0)
  engine.createAccount({
    accountId: 'ACCT-BW-BWP-001',
    ownerRegistrationId: 'REG-CUST-BW01',
    partnerId: 'PARTNER-AISTUDIO-SAB',
    label: 'Botswana Pula Primary Wallet (Sample)',
    currency: 'BWP',
    initialPostedMinorUnits: 250_000, // P 2,500.00
    actor: board,
  });
  engine.createAccount({
    accountId: 'ACCT-BW-USD-002',
    ownerRegistrationId: 'REG-CUST-BW01',
    partnerId: 'PARTNER-AISTUDIO-SAB',
    label: 'Cross-Border Settlement USD Wallet (Sample)',
    currency: 'USD',
    initialPostedMinorUnits: 50_000, // $500.00
    actor: board,
  });

  // Seed one reconciled BWP deposit so journals and balances show realistic initial state
  engine.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 15_000, // P 150.00
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    idempotencyKey: 'SEED-DEP-BWP-001',
    purpose: 'Initial synthetic FNB Botswana Pula deposit',
    callbackReference: 'seed-fnb-001',
    simulateOutcome: 'CONFIRMED',
    actor: { actorId: 'GOV-BOARD-01', actorRole: 'GOVERNANCE_BOARD', partnerId: 'PARTNER-AISTUDIO-SAB' },
  });

  return engine;
}

export function buildOpenApiSpecification() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'SWI Financial Services & Interoperability Gateway API',
      version: '1.0.0',
      summary:
        'Platform-independent financial governance gateway operating under JOE (authorization) and ALITA (execution integrity). Live money execution is disabled.',
    },
    servers: [{ url: '/api/v1', description: 'SWI Gateway v1 (Sandbox / Governance Verification)' }],
    paths: Object.fromEntries(
      API_DOORS_CATALOG.map((door) => [
        door.endpoint.replace('/api/v1', ''),
        {
          [door.method.toLowerCase()]: {
            summary: `${door.door} — ${door.responsibility}`,
            description: `Access: ${door.requiredAccess} · SWI Gates: ${door.gatesChecked}`,
            responses: {
              '200': { description: 'Standard SWI API Response Envelope' },
              '403': { description: 'SWI Governance Gate REFUSE or insufficient RBAC/partner scope' },
            },
          },
        },
      ])
    ),
  };
}
