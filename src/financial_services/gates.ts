import {
  AuthorizationRecord,
  FinancialAccountRecord,
  FinancialGateResult,
  ISO4217Currency,
  RegisteredParticipant,
  SettlementRecord,
  SwiGateDecision,
  SwiGatewayDecision,
} from './contracts';
import { CURRENCY_REGISTRY } from './currency';
import { canParticipantTransact } from './registration';

export interface FinancialGateEvaluationInput {
  operation: 'DEPOSIT' | 'WITHDRAWAL';
  customer?: RegisteredParticipant;
  partner?: RegisteredParticipant;
  serviceProvider?: RegisteredParticipant;
  financialInstitution?: RegisteredParticipant;
  account?: FinancialAccountRecord;
  requestedCurrency: ISO4217Currency;
  minorUnits: number;
  acceptedQuoteCurrencyMatch: boolean;
  authorization?: AuthorizationRecord;
  destinationReference?: string;
  executionIntegrityIntact: boolean;
  isSystemHalted: boolean;
  idempotencySeenBefore: boolean;
  settlementRecord?: SettlementRecord;
  ledgerReconciled: boolean;
  nowIso?: string;
}

export function resolveFinalDecision(gates: FinancialGateResult[]): {
  decision: SwiGatewayDecision;
  blockingGate: FinancialGateResult | null;
} {
  const failed = gates.find((g) => g.outcome === 'FAIL');
  if (failed) {
    return { decision: 'REFUSE', blockingGate: failed };
  }
  const unknown = gates.find((g) => g.outcome === 'UNKNOWN');
  if (unknown) {
    // Critical invariant: UNKNOWN must NEVER silently become permission
    return { decision: 'HOLD_INVESTIGATE', blockingGate: unknown };
  }
  const pending = gates.find((g) => g.outcome === 'PENDING');
  if (pending) {
    return { decision: 'HOLD', blockingGate: pending };
  }
  return { decision: 'ALLOW', blockingGate: null };
}

export function evaluateFinancialGates(input: FinancialGateEvaluationInput): {
  gates: FinancialGateResult[];
  decision: SwiGatewayDecision;
  blockingGate: FinancialGateResult | null;
} {
  const nowMs = Date.parse(input.nowIso ?? new Date().toISOString());

  // F1: IDENTITY_BOUND
  const f1: FinancialGateResult = (() => {
    if (!input.customer) {
      return {
        code: 'F1',
        name: 'IDENTITY_BOUND',
        question: 'Is the customer or organization identified?',
        outcome: 'FAIL',
        detail: 'Customer identity registration record is missing.',
      };
    }
    if (!input.customer.verified) {
      return {
        code: 'F1',
        name: 'IDENTITY_BOUND',
        question: 'Is the customer or organization identified?',
        outcome: input.customer.state === 'IDENTITY_PENDING' ? 'PENDING' : 'FAIL',
        detail: `Customer ${input.customer.registrationId} is in ${input.customer.state} (identity not verified).`,
      };
    }
    return {
      code: 'F1',
      name: 'IDENTITY_BOUND',
      question: 'Is the customer or organization identified?',
      outcome: 'PASS',
      detail: `Verified identity ${input.customer.registrationId} (${input.customer.identityEvidenceRef ?? 'KYC-MIN'}).`,
    };
  })();

  // F2: PARTNER_BOUND
  const f2: FinancialGateResult = (() => {
    if (!input.partner) {
      return {
        code: 'F2',
        name: 'PARTNER_BOUND',
        question: 'Is the external integration recognized?',
        outcome: 'PASS',
        detail: 'Direct governed operator session (no third-party partner relay required).',
      };
    }
    if (!canParticipantTransact(input.partner)) {
      return {
        code: 'F2',
        name: 'PARTNER_BOUND',
        question: 'Is the external integration recognized?',
        outcome: input.partner.state === 'COMPLIANCE_REVIEW' ? 'PENDING' : 'FAIL',
        detail: `Partner ${input.partner.registrationId} is ${input.partner.state} (must be SERVICE_ENABLED).`,
      };
    }
    const neededScope = input.operation === 'DEPOSIT' ? 'deposits:create' : 'withdrawals:create';
    if (!input.partner.approvedScopes.includes(neededScope)) {
      return {
        code: 'F2',
        name: 'PARTNER_BOUND',
        question: 'Is the external integration recognized?',
        outcome: 'FAIL',
        detail: `Partner ${input.partner.registrationId} lacks approved scope ${neededScope}.`,
      };
    }
    if (
      input.account &&
      !input.account.authorizedPartnerIds.includes(input.partner.registrationId)
    ) {
      return {
        code: 'F2',
        name: 'PARTNER_BOUND',
        question: 'Is the external integration recognized?',
        outcome: 'FAIL',
        detail: `Partner isolation enforced: ${input.partner.registrationId} is not authorized on account ${input.account.accountId}.`,
      };
    }
    return {
      code: 'F2',
      name: 'PARTNER_BOUND',
      question: 'Is the external integration recognized?',
      outcome: 'PASS',
      detail: `Partner ${input.partner.registrationId} authorized with scope ${neededScope}.`,
    };
  })();

  // F3: SERVICE_AUTHORIZED
  const f3: FinancialGateResult = (() => {
    const entity = input.serviceProvider ?? input.customer;
    if (!entity || !canParticipantTransact(entity)) {
      return {
        code: 'F3',
        name: 'SERVICE_AUTHORIZED',
        question: 'Is the requested service permitted?',
        outcome: 'FAIL',
        detail: `REGISTERED != ACTIVE invariant: entity ${entity?.registrationId ?? 'unknown'} is not SERVICE_ENABLED.`,
      };
    }
    return {
      code: 'F3',
      name: 'SERVICE_AUTHORIZED',
      question: 'Is the requested service permitted?',
      outcome: 'PASS',
      detail: `Service capability active for ${entity.registrationId}.`,
    };
  })();

  // F4: ACCOUNT_BOUND
  const f4: FinancialGateResult = (() => {
    if (!input.account) {
      return {
        code: 'F4',
        name: 'ACCOUNT_BOUND',
        question: 'Is the correct account identified?',
        outcome: 'FAIL',
        detail: 'Target customer account not found.',
      };
    }
    if (input.account.status !== 'ACTIVE') {
      return {
        code: 'F4',
        name: 'ACCOUNT_BOUND',
        question: 'Is the correct account identified?',
        outcome: 'FAIL',
        detail: `Account ${input.account.accountId} status is ${input.account.status}.`,
      };
    }
    if (input.customer && input.account.ownerRegistrationId !== input.customer.registrationId) {
      return {
        code: 'F4',
        name: 'ACCOUNT_BOUND',
        question: 'Is the correct account identified?',
        outcome: 'FAIL',
        detail: `Ownership mismatch: account ${input.account.accountId} does not belong to ${input.customer.registrationId}.`,
      };
    }
    return {
      code: 'F4',
      name: 'ACCOUNT_BOUND',
      question: 'Is the correct account identified?',
      outcome: 'PASS',
      detail: `Account ${input.account.accountId} bound cleanly to owner.`,
    };
  })();

  // F5: FUNDS_VALIDATED
  const f5: FinancialGateResult = (() => {
    if (!Number.isSafeInteger(input.minorUnits) || input.minorUnits <= 0) {
      return {
        code: 'F5',
        name: 'FUNDS_VALIDATED',
        question: 'Are the available funds established?',
        outcome: 'FAIL',
        detail: 'Instruction amount must be positive integer minor units.',
      };
    }
    if (input.operation === 'DEPOSIT') {
      return {
        code: 'F5',
        name: 'FUNDS_VALIDATED',
        question: 'Are the available funds established?',
        outcome: 'PASS',
        detail: 'Inbound deposit validated for licensed provider initiation.',
      };
    }
    if (!input.account) {
      return {
        code: 'F5',
        name: 'FUNDS_VALIDATED',
        question: 'Are the available funds established?',
        outcome: 'FAIL',
        detail: 'No account available for withdrawal liquidity check.',
      };
    }
    const available = input.account.postedMinorUnits - input.account.reservedMinorUnits;
    if (available < input.minorUnits) {
      return {
        code: 'F5',
        name: 'FUNDS_VALIDATED',
        question: 'Are the available funds established?',
        outcome: 'FAIL',
        detail: `Available balance (${available}) is below requested withdrawal (${input.minorUnits}).`,
      };
    }
    return {
      code: 'F5',
      name: 'FUNDS_VALIDATED',
      question: 'Are the available funds established?',
      outcome: 'PASS',
      detail: `Available funds verified (${available} minor units >= ${input.minorUnits}).`,
    };
  })();

  // F6: CURRENCY_VALIDATED
  const f6: FinancialGateResult = (() => {
    if (!CURRENCY_REGISTRY[input.requestedCurrency]) {
      return {
        code: 'F6',
        name: 'CURRENCY_VALIDATED',
        question: 'Is the currency and conversion explicit?',
        outcome: 'FAIL',
        detail: `Unsupported currency ${input.requestedCurrency}.`,
      };
    }
    if (input.account && input.account.currency !== input.requestedCurrency && !input.acceptedQuoteCurrencyMatch) {
      return {
        code: 'F6',
        name: 'CURRENCY_VALIDATED',
        question: 'Is the currency and conversion explicit?',
        outcome: 'FAIL',
        detail: `Currency invariant: ${input.requestedCurrency} != ${input.account.currency}. Explicit accepted FX quote required.`,
      };
    }
    return {
      code: 'F6',
      name: 'CURRENCY_VALIDATED',
      question: 'Is the currency and conversion explicit?',
      outcome: 'PASS',
      detail: `Currency ${input.requestedCurrency} (precision ${CURRENCY_REGISTRY[input.requestedCurrency].precision}) validated explicitly.`,
    };
  })();

  // F7: HUMAN_AUTHORITY_BOUND (JOE)
  const f7: FinancialGateResult = (() => {
    if (!input.authorization) {
      return {
        code: 'F7',
        name: 'HUMAN_AUTHORITY_BOUND',
        question: 'Is the consequential action authorized?',
        outcome: 'FAIL',
        detail: 'JOE authorization record is missing.',
      };
    }
    if (input.authorization.invalidated) {
      return {
        code: 'F7',
        name: 'HUMAN_AUTHORITY_BOUND',
        question: 'Is the consequential action authorized?',
        outcome: 'FAIL',
        detail: `Authorization ${input.authorization.authorizationId} invalidated: ${input.authorization.invalidationReason ?? 'conditions changed'}.`,
      };
    }
    if (nowMs > Date.parse(input.authorization.expiresAt)) {
      return {
        code: 'F7',
        name: 'HUMAN_AUTHORITY_BOUND',
        question: 'Is the consequential action authorized?',
        outcome: 'FAIL',
        detail: `Authorization ${input.authorization.authorizationId} expired at ${input.authorization.expiresAt}.`,
      };
    }
    if (
      input.operation === 'WITHDRAWAL' &&
      input.authorization.destinationReference &&
      input.destinationReference &&
      input.authorization.destinationReference !== input.destinationReference
    ) {
      return {
        code: 'F7',
        name: 'HUMAN_AUTHORITY_BOUND',
        question: 'Is the consequential action authorized?',
        outcome: 'FAIL',
        detail: `Withdrawal destination changed (${input.authorization.destinationReference} -> ${input.destinationReference}). Mandatory revalidation triggered.`,
      };
    }
    return {
      code: 'F7',
      name: 'HUMAN_AUTHORITY_BOUND',
      question: 'Is the consequential action authorized?',
      outcome: 'PASS',
      detail: `JOE authorized by ${input.authorization.authorizedBy} (valid until ${input.authorization.expiresAt}).`,
    };
  })();

  // F8: EXECUTION_INTEGRITY (ALITA)
  const f8: FinancialGateResult = (() => {
    if (input.isSystemHalted) {
      return {
        code: 'F8',
        name: 'EXECUTION_INTEGRITY',
        question: 'Are workflow and execution conditions intact?',
        outcome: 'FAIL',
        detail: 'Execution blocked: system is currently in fail-closed HALT state.',
      };
    }
    if (!input.executionIntegrityIntact) {
      return {
        code: 'F8',
        name: 'EXECUTION_INTEGRITY',
        question: 'Are workflow and execution conditions intact?',
        outcome: 'FAIL',
        detail: 'ALITA integrity verification failed.',
      };
    }
    return {
      code: 'F8',
      name: 'EXECUTION_INTEGRITY',
      question: 'Are workflow and execution conditions intact?',
      outcome: 'PASS',
      detail: 'ALITA execution integrity verified.',
    };
  })();

  // F9: REPLAY_VALID
  const f9: FinancialGateResult = (() => {
    if (input.idempotencySeenBefore) {
      return {
        code: 'F9',
        name: 'REPLAY_VALID',
        question: 'Is this a new, valid transaction request?',
        outcome: 'FAIL',
        detail: 'Duplicate idempotency_key detected: replay / double execution blocked.',
      };
    }
    return {
      code: 'F9',
      name: 'REPLAY_VALID',
      question: 'Is this a new, valid transaction request?',
      outcome: 'PASS',
      detail: 'Fresh idempotency key and non-replayed request validated.',
    };
  })();

  // F10: PROVIDER_AUTHORIZED
  const f10: FinancialGateResult = (() => {
    if (!input.financialInstitution) {
      return {
        code: 'F10',
        name: 'PROVIDER_AUTHORIZED',
        question: 'Is the receiving institution approved for this operation?',
        outcome: 'FAIL',
        detail: 'Licensed custody/settlement financial institution not registered.',
      };
    }
    if (!canParticipantTransact(input.financialInstitution)) {
      return {
        code: 'F10',
        name: 'PROVIDER_AUTHORIZED',
        question: 'Is the receiving institution approved for this operation?',
        outcome: 'FAIL',
        detail: `Provider ${input.financialInstitution.registrationId} is ${input.financialInstitution.state}.`,
      };
    }
    if (!input.financialInstitution.supportedCurrencies.includes(input.requestedCurrency)) {
      return {
        code: 'F10',
        name: 'PROVIDER_AUTHORIZED',
        question: 'Is the receiving institution approved for this operation?',
        outcome: 'FAIL',
        detail: `Provider ${input.financialInstitution.registrationId} does not support ${input.requestedCurrency}.`,
      };
    }
    return {
      code: 'F10',
      name: 'PROVIDER_AUTHORIZED',
      question: 'Is the receiving institution approved for this operation?',
      outcome: 'PASS',
      detail: `Licensed institution ${input.financialInstitution.legalName} approved for ${input.requestedCurrency}.`,
    };
  })();

  // F11: SETTLEMENT_VERIFIED
  const f11: FinancialGateResult = (() => {
    if (!input.settlementRecord) {
      return {
        code: 'F11',
        name: 'SETTLEMENT_VERIFIED',
        question: 'Is settlement supported by provider evidence?',
        outcome: 'PENDING',
        detail: 'Awaiting independent provider confirmation / settlement proof.',
      };
    }
    if (input.settlementRecord.outcome === 'UNKNOWN') {
      return {
        code: 'F11',
        name: 'SETTLEMENT_VERIFIED',
        question: 'Is settlement supported by provider evidence?',
        outcome: 'UNKNOWN',
        detail: 'Provider response timed out / UNKNOWN. Transaction placed in HOLD for reconciliation.',
      };
    }
    if (input.settlementRecord.outcome === 'REFUSED' || !input.settlementRecord.verified) {
      return {
        code: 'F11',
        name: 'SETTLEMENT_VERIFIED',
        question: 'Is settlement supported by provider evidence?',
        outcome: 'FAIL',
        detail: 'Provider refused settlement or evidence could not be verified.',
      };
    }
    return {
      code: 'F11',
      name: 'SETTLEMENT_VERIFIED',
      question: 'Is settlement supported by provider evidence?',
      outcome: 'PASS',
      detail: `Provider settlement verified (${input.settlementRecord.providerReference}).`,
    };
  })();

  // F12: LEDGER_RECONCILED
  const f12: FinancialGateResult = (() => {
    if (!input.ledgerReconciled) {
      return {
        code: 'F12',
        name: 'LEDGER_RECONCILED',
        question: 'Does the accounting record agree with the verified outcome?',
        outcome: input.settlementRecord?.outcome === 'UNKNOWN' ? 'UNKNOWN' : 'PENDING',
        detail: 'Awaiting reconciled double-entry journal confirmation.',
      };
    }
    return {
      code: 'F12',
      name: 'LEDGER_RECONCILED',
      question: 'Does the accounting record agree with the verified outcome?',
      outcome: 'PASS',
      detail: 'Double-entry journal matches independent settlement record.',
    };
  })();

  const gates = [f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11, f12];
  const resolved = resolveFinalDecision(gates);
  return { gates, ...resolved };
}

export function evaluatePreExecutionGates(input: FinancialGateEvaluationInput): {
  gates: FinancialGateResult[];
  decision: SwiGatewayDecision;
  blockingGate: FinancialGateResult | null;
} {
  // Pre-execution evaluates F1 through F10 before provider submission
  const full = evaluateFinancialGates(input);
  const preGates = full.gates.slice(0, 10);
  const resolved = resolveFinalDecision(preGates);
  return {
    gates: full.gates,
    decision: resolved.decision,
    blockingGate: resolved.blockingGate,
  };
}
