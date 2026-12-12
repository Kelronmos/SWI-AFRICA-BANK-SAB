export type SwiGateDecision = 'PASS' | 'PENDING' | 'UNKNOWN' | 'FAIL';

export type SwiGatewayDecision = 'ALLOW' | 'HOLD' | 'HOLD_INVESTIGATE' | 'REFUSE';

export type ISO4217Currency = 'BWP' | 'UDF' | 'USD' | 'EUR' | 'ZAR' | 'KES' | 'NGN' | 'GHS' | 'JPY';

export type EntityKind = 'CUSTOMER' | 'SERVICE_PROVIDER' | 'PARTNER' | 'FINANCIAL_INSTITUTION';

export type RegistrationLifecycleState =
  | 'APPLICATION_RECEIVED'
  | 'IDENTITY_PENDING'
  | 'IDENTITY_VERIFIED'
  | 'COMPLIANCE_REVIEW'
  | 'APPROVED'
  | 'SERVICE_ENABLED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'UNDER_REVIEW';

export type DepositLifecycleState =
  | 'RECEIVED'
  | 'VALIDATING'
  | 'PENDING_PROVIDER'
  | 'PROVIDER_CONFIRMED'
  | 'RECONCILED'
  | 'REFUSED'
  | 'EXPIRED'
  | 'DISPUTED'
  | 'UNKNOWN';

export type WithdrawalLifecycleState =
  | 'RECEIVED'
  | 'VALIDATING'
  | 'AUTHORIZATION_PENDING'
  | 'RESERVED'
  | 'PROVIDER_PENDING'
  | 'SETTLED'
  | 'RECONCILED'
  | 'REFUSED'
  | 'REVERSED'
  | 'UNKNOWN';

export type LedgerBucket =
  | 'PENDING_DEPOSITS'
  | 'CONFIRMED_DEPOSITS'
  | 'AVAILABLE_BALANCE'
  | 'RESERVED_BALANCE'
  | 'PENDING_WITHDRAWALS'
  | 'COMPLETED_WITHDRAWALS'
  | 'REVERSED_DISPUTED';

export interface CurrencySpec {
  code: ISO4217Currency;
  name: string;
  symbol: string;
  precision: 0 | 2;
  rateFromUsd: number;
}

export interface MonetaryAmount {
  currency: ISO4217Currency;
  minorUnits: number;
  precision: 0 | 2;
}

export interface ExchangeQuote {
  quoteId: string;
  fromCurrency: ISO4217Currency;
  toCurrency: ISO4217Currency;
  rateNumerator: number;
  rateDenominator: number;
  displayRate: string;
  feeMinorUnits: number;
  rateSource: string;
  accountId: string;
  createdAt: string;
  expiresAt: string;
  accepted: boolean;
  acceptedBy: string | null;
  acceptedAt: string | null;
}

export interface RegistrationTransition {
  fromState: RegistrationLifecycleState | null;
  toState: RegistrationLifecycleState;
  authorityId: string;
  authorityRole: string;
  evidenceRef: string;
  reason: string;
  timestamp: string;
}

export interface RegisteredParticipant {
  registrationId: string;
  kind: EntityKind;
  legalName: string;
  countryCode: string;
  categoryOrCapability: string;
  state: RegistrationLifecycleState;
  verified: boolean;
  approved: boolean;
  authorized: boolean;
  serviceActive: boolean;
  liveAccess: false; // Live execution remains disabled in v1.0 architecture
  requestedScopes: string[];
  approvedScopes: string[];
  callbackUrl: string | null;
  supportedCurrencies: ISO4217Currency[];
  custodyPartnerRef: string | null;
  identityEvidenceRef: string | null;
  createdBy: string;
  createdAt: string;
  transitions: RegistrationTransition[];
}

export interface FinancialAccountRecord {
  accountId: string;
  ownerRegistrationId: string;
  partnerId: string | null;
  authorizedPartnerIds: string[];
  label: string;
  currency: ISO4217Currency;
  precision: 0 | 2;
  postedMinorUnits: number;
  reservedMinorUnits: number;
  pendingDepositMinorUnits: number;
  pendingWithdrawalMinorUnits: number;
  completedWithdrawalMinorUnits: number;
  reversedDisputedMinorUnits: number;
  status: 'ACTIVE' | 'FROZEN' | 'CLOSED';
  createdAt: string;
}

export interface DoubleEntryLeg {
  ledgerAccountCode: string;
  side: 'DEBIT' | 'CREDIT';
  currency: ISO4217Currency;
  minorUnits: number;
}

export interface DoubleEntryJournal {
  journalId: string;
  txId: string;
  currency: ISO4217Currency;
  purpose: string;
  legs: DoubleEntryLeg[];
  linkedJournalId: string | null;
  evidenceHash: string;
  authorizedBy: string;
  recordedAt: string;
}

export interface ReservationRecord {
  reservationId: string;
  accountId: string;
  txId: string;
  currency: ISO4217Currency;
  minorUnits: number;
  status: 'ACTIVE' | 'FINALIZED' | 'RELEASED';
  createdAt: string;
  updatedAt: string;
}

export interface FinancialGateResult {
  code: 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9' | 'F10' | 'F11' | 'F12';
  name: string;
  question: string;
  outcome: SwiGateDecision;
  detail: string;
}

export interface AuthorizationRecord {
  authorizationId: string;
  accountId: string;
  actionType: 'DEPOSIT' | 'WITHDRAWAL' | 'FX_CONVERSION' | 'SERVICE_ENABLE';
  destinationReference: string | null;
  currency: ISO4217Currency;
  minorUnits: number;
  authorizedBy: string;
  issuedAt: string;
  expiresAt: string;
  invalidated: boolean;
  invalidationReason: string | null;
}

export interface DepositInstruction {
  transactionId: string;
  accountId: string;
  amount: MonetaryAmount;
  providerId: string;
  partnerId: string | null;
  idempotencyKey: string;
  purpose: string;
  callbackReference: string;
  state: DepositLifecycleState;
  authorizationId: string;
  providerReference: string | null;
  gates: FinancialGateResult[];
  evidenceReference: string;
  createdAt: string;
  updatedAt: string;
}

export interface WithdrawalInstruction {
  transactionId: string;
  accountId: string;
  amount: MonetaryAmount;
  providerId: string;
  partnerId: string | null;
  destinationReference: string;
  verifiedDestinationHash: string;
  idempotencyKey: string;
  authorizationId: string;
  reservationId: string | null;
  state: WithdrawalLifecycleState;
  providerReference: string | null;
  gates: FinancialGateResult[];
  evidenceReference: string;
  createdAt: string;
  updatedAt: string;
}

export interface SettlementRecord {
  settlementId: string;
  transactionId: string;
  providerId: string;
  providerReference: string;
  currency: ISO4217Currency;
  minorUnits: number;
  verified: boolean;
  reconciled: boolean;
  outcome: 'CONFIRMED' | 'REFUSED' | 'UNKNOWN';
  signatureVerified: boolean;
  evidenceHash: string;
  recordedAt: string;
}

export interface FinancialEvidenceRecord {
  evidenceId: string;
  seq: number;
  action: string;
  decision: SwiGatewayDecision;
  reasonCode: string;
  detail: string;
  actorId: string;
  transactionId: string | null;
  prevHash: string;
  entryHash: string;
  recordedAt: string;
}

export interface ApiResponseEnvelope<T = unknown> {
  request_id: string;
  transaction_id: string | null;
  status: string;
  decision: SwiGatewayDecision | 'NOT_EVALUATED';
  reason_code: string | null;
  evidence_reference: string | null;
  created_at: string;
  data?: T;
}

export interface ApiDoorContract {
  door: string;
  method: 'GET' | 'POST';
  endpoint: string;
  proposedDoorPath: string;
  responsibility: string;
  requiredAccess: string;
  gatesChecked: string;
}
