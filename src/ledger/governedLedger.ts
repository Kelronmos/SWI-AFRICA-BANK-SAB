import { sha256Hex } from './hash';

export enum AccountKind {
  CUSTOMER_DEPOSIT = 'CUSTOMER_DEPOSIT',
  OPERATING_REVENUE = 'OPERATING_REVENUE',
  OPERATING_EXPENSE = 'OPERATING_EXPENSE',
  COMPANY_RESERVE = 'COMPANY_RESERVE',
  CHILDRENS_FUND = 'CHILDRENS_FUND',
  SETTLEMENT_CLEARING = 'SETTLEMENT_CLEARING',
}

export enum GovernanceDecision {
  ALLOW = 'ALLOW',
  DENY = 'DENY',
  HALT = 'HALT',
}

export enum CurrencyCode {
  UDF = 'UDF',
  USD = 'USD',
  BWP = 'BWP',
  ZAR = 'ZAR',
  KES = 'KES',
  NGN = 'NGN',
  GHS = 'GHS',
}

export const CURRENCY_RATES_FROM_USD: Record<CurrencyCode, { rate: number; symbol: string; name: string }> = {
  [CurrencyCode.UDF]: { rate: 1, symbol: 'UDF ', name: 'Unified Digital Fund (Base)' },
  [CurrencyCode.USD]: { rate: 1, symbol: '$', name: 'US Dollar' },
  [CurrencyCode.BWP]: { rate: 13.65, symbol: 'P', name: 'Botswana Pula' },
  [CurrencyCode.ZAR]: { rate: 18.12, symbol: 'R', name: 'South African Rand' },
  [CurrencyCode.KES]: { rate: 129.4, symbol: 'KSh ', name: 'Kenyan Shilling' },
  [CurrencyCode.NGN]: { rate: 1585.0, symbol: '₦', name: 'Nigerian Naira' },
  [CurrencyCode.GHS]: { rate: 15.25, symbol: '₵', name: 'Ghanaian Cedi' },
};

export const CHILDREN_FUND_BPS = 7500;
export const COMPANY_RESERVE_BPS = 2500;
export const UNIVERSAL_CHILD_POOL_BPS = 6000;
export const ADDITIONAL_NEEDS_POOL_BPS = 4000;
export const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export class LivePaymentDisabledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LivePaymentDisabledError';
  }
}

export class SegregationViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SegregationViolationError';
  }
}

export class DuplicateTransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateTransactionError';
  }
}

export class AuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

export interface BankAccount {
  id: string;
  label: string;
  kind: AccountKind;
  corridor: string;
  balanceCents: number;
}

export interface LedgerEntry {
  txId: string;
  idempotencyKey: string;
  debitAccount: string;
  creditAccount: string;
  amountCents: number;
  purpose: string;
  authorizedBy: string;
  recordedAt: string;
}

export interface ChildBeneficiary {
  childId: string;
  fullName: string;
  countryCode: string;
  program: string;
  hasAdditionalNeeds: boolean;
  active: boolean;
}

export interface ChildAllocationRow {
  childId: string;
  fullName: string;
  countryCode: string;
  program: string;
  hasAdditionalNeeds: boolean;
  universalCents: number;
  additionalNeedsCents: number;
  remainderCents: number;
  totalCents: number;
}

export interface EvidenceEntry {
  seq: number;
  decision: GovernanceDecision;
  action: string;
  reason: string;
  txId: string | null;
  idempotencyKey: string | null;
  debitAccount: string | null;
  creditAccount: string | null;
  amountCents: number | null;
  authorizedBy: string;
  recordedAt: string;
  prevHash: string;
  entryHash: string;
}

export interface TransferRequest {
  txId: string;
  idempotencyKey: string;
  debitAccount: string;
  creditAccount: string;
  amountCents: number;
  purpose: string;
  authorizedBy: string;
  recordedAt?: string;
}

export interface ProfitAllocationRequest {
  fiscalYear: string;
  annualNetProfitCents: number;
  revenueAccount: string;
  childrensFundAccount: string;
  companyReserveAccount: string;
  authorizedBy: string;
  recordedAt?: string;
}

export interface LedgerSnapshot {
  livePaymentsEnabled: boolean;
  accounts: BankAccount[];
  entries: LedgerEntry[];
  seenIdempotencyKeys: Record<string, string>;
  evidenceLog: EvidenceEntry[];
  children: ChildBeneficiary[];
}

export function mulDivHalfUp(value: number, numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Value must be a non-negative safe integer in cents');
  }
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error('Invalid ratio');
  }
  const prod = BigInt(value) * BigInt(numerator);
  const den = BigInt(denominator);
  const quot = prod / den;
  const rem = prod % den;
  const rounded = rem * 2n >= den ? quot + 1n : quot;
  return Number(rounded);
}

export function parseCurrencyToCents(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error('Amount must be a finite non-negative number');
    }
    return Math.round(input * 100);
  }
  const cleaned = input.replace(/(?:UDF|USD|BWP|ZAR|KES|NGN|GHS)|[,$\s]/gi, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error('Enter a valid monetary amount (up to 2 decimal places)');
  }
  const [wholePart, fracPart = ''] = cleaned.split('.');
  const wholeCents = Number(wholePart) * 100;
  const fracCents = Number(fracPart.padEnd(2, '0'));
  const total = wholeCents + fracCents;
  if (!Number.isSafeInteger(total)) {
    throw new Error('Amount exceeds safe ledger precision');
  }
  return total;
}

export function formatCents(cents: number, currency: CurrencyCode = CurrencyCode.USD): string {
  const { rate, symbol } = CURRENCY_RATES_FROM_USD[currency];
  const converted = (cents / 100) * rate;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(converted);
  return `${symbol}${formatted}`;
}

export function computeEvidenceHash(payload: Omit<EvidenceEntry, 'entryHash'>): string {
  const canonical = JSON.stringify({
    seq: payload.seq,
    decision: payload.decision,
    action: payload.action,
    reason: payload.reason,
    txId: payload.txId,
    idempotencyKey: payload.idempotencyKey,
    debitAccount: payload.debitAccount,
    creditAccount: payload.creditAccount,
    amountCents: payload.amountCents,
    authorizedBy: payload.authorizedBy,
    recordedAt: payload.recordedAt,
    prevHash: payload.prevHash,
  });
  return sha256Hex(canonical);
}

export function verifyEvidenceChain(log: EvidenceEntry[]): { valid: boolean; brokenAtSeq: number | null } {
  let expectedPrev = GENESIS_HASH;
  for (const item of log) {
    if (item.prevHash !== expectedPrev) {
      return { valid: false, brokenAtSeq: item.seq };
    }
    const { entryHash, ...rest } = item;
    const recomputed = computeEvidenceHash(rest);
    if (recomputed !== entryHash) {
      return { valid: false, brokenAtSeq: item.seq };
    }
    expectedPrev = item.entryHash;
  }
  return { valid: true, brokenAtSeq: null };
}

export class GovernedWalletLedger {
  public readonly livePaymentsEnabled: boolean;
  private accounts: Map<string, BankAccount>;
  private entries: LedgerEntry[];
  private seenIdempotencyKeys: Map<string, string>;
  private evidenceLog: EvidenceEntry[];
  private children: ChildBeneficiary[];

  constructor(initial?: Partial<LedgerSnapshot>) {
    this.livePaymentsEnabled = initial?.livePaymentsEnabled ?? false;
    this.accounts = new Map();
    if (initial?.accounts) {
      for (const acc of initial.accounts) {
        this.accounts.set(acc.id, { ...acc });
      }
    }
    this.entries = initial?.entries ? initial.entries.map((e) => ({ ...e })) : [];
    this.seenIdempotencyKeys = new Map(Object.entries(initial?.seenIdempotencyKeys ?? {}));
    this.evidenceLog = initial?.evidenceLog ? initial.evidenceLog.map((e) => ({ ...e })) : [];
    this.children = initial?.children ? initial.children.map((c) => ({ ...c })) : [];
  }

  public clone(): GovernedWalletLedger {
    return new GovernedWalletLedger(this.toSnapshot());
  }

  public toSnapshot(): LedgerSnapshot {
    const idempObj: Record<string, string> = {};
    for (const [k, v] of this.seenIdempotencyKeys.entries()) {
      idempObj[k] = v;
    }
    return {
      livePaymentsEnabled: this.livePaymentsEnabled,
      accounts: Array.from(this.accounts.values()).map((a) => ({ ...a })),
      entries: this.entries.map((e) => ({ ...e })),
      seenIdempotencyKeys: idempObj,
      evidenceLog: this.evidenceLog.map((e) => ({ ...e })),
      children: this.children.map((c) => ({ ...c })),
    };
  }

  public getAccounts(): BankAccount[] {
    return Array.from(this.accounts.values()).map((a) => ({ ...a }));
  }

  public getAccount(accountId: string): BankAccount | undefined {
    const acc = this.accounts.get(accountId);
    return acc ? { ...acc } : undefined;
  }

  public getEntries(): LedgerEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  public getEvidenceLog(): EvidenceEntry[] {
    return this.evidenceLog.map((e) => ({ ...e }));
  }

  public getChildren(): ChildBeneficiary[] {
    return this.children.map((c) => ({ ...c }));
  }

  public addChildBeneficiary(child: ChildBeneficiary): void {
    if (this.children.some((c) => c.childId === child.childId)) {
      throw new Error(`Beneficiary already exists: ${child.childId}`);
    }
    this.children.push({ ...child });
  }

  public toggleChildActive(childId: string): void {
    const target = this.children.find((c) => c.childId === childId);
    if (!target) throw new Error(`Beneficiary not found: ${childId}`);
    target.active = !target.active;
  }

  public toggleChildNeeds(childId: string): void {
    const target = this.children.find((c) => c.childId === childId);
    if (!target) throw new Error(`Beneficiary not found: ${childId}`);
    target.hasAdditionalNeeds = !target.hasAdditionalNeeds;
  }

  private appendEvidence(input: Omit<EvidenceEntry, 'seq' | 'prevHash' | 'entryHash'>): EvidenceEntry {
    const seq = this.evidenceLog.length + 1;
    const prevHash = this.evidenceLog.length > 0 ? this.evidenceLog[this.evidenceLog.length - 1].entryHash : GENESIS_HASH;
    const base: Omit<EvidenceEntry, 'entryHash'> = {
      seq,
      prevHash,
      ...input,
    };
    const entry: EvidenceEntry = {
      ...base,
      entryHash: computeEvidenceHash(base),
    };
    this.evidenceLog.push(entry);
    return entry;
  }

  public createAccount(
    accountId: string,
    kind: AccountKind,
    initialBalanceCents: number = 0,
    label?: string,
    corridor: string = 'PAN-AFRICA'
  ): BankAccount {
    if (this.accounts.has(accountId)) {
      throw new Error(`Account already exists: ${accountId}`);
    }
    if (!Number.isSafeInteger(initialBalanceCents) || initialBalanceCents < 0) {
      throw new Error('Initial balance cannot be negative and must be integer cents');
    }
    const account: BankAccount = {
      id: accountId,
      label: label ?? accountId,
      kind,
      corridor,
      balanceCents: initialBalanceCents,
    };
    this.accounts.set(accountId, account);
    return { ...account };
  }

  private assertLivePaymentsBlocked(action: string, authorizedBy: string, recordedAt?: string): void {
    if (this.livePaymentsEnabled) {
      const msg = 'Live payment rails are strictly disabled in governed ledger sandbox.';
      this.appendEvidence({
        decision: GovernanceDecision.HALT,
        action,
        reason: msg,
        txId: null,
        idempotencyKey: null,
        debitAccount: null,
        creditAccount: null,
        amountCents: null,
        authorizedBy: authorizedBy || 'UNSPECIFIED',
        recordedAt: recordedAt ?? new Date().toISOString(),
      });
      throw new LivePaymentDisabledError(msg);
    }
  }

  public recordGovernanceEvent(input: {
    decision: GovernanceDecision;
    action: string;
    reason: string;
    authorizedBy: string;
    txId?: string | null;
    debitAccount?: string | null;
    creditAccount?: string | null;
    amountCents?: number | null;
    recordedAt?: string;
  }): EvidenceEntry {
    return this.appendEvidence({
      decision: input.decision,
      action: input.action,
      reason: input.reason,
      txId: input.txId ?? null,
      idempotencyKey: null,
      debitAccount: input.debitAccount ?? null,
      creditAccount: input.creditAccount ?? null,
      amountCents: input.amountCents ?? null,
      authorizedBy: input.authorizedBy || 'UNSPECIFIED',
      recordedAt: input.recordedAt ?? new Date().toISOString(),
    });
  }

  public recordDeposit(req: {
    txId: string;
    idempotencyKey: string;
    creditAccount: string;
    amountCents: number;
    purpose: string;
    authorizedBy: string;
    recordedAt?: string;
  }): LedgerEntry {
    const recordedAt = req.recordedAt ?? new Date().toISOString();
    this.assertLivePaymentsBlocked('RECORD_DEPOSIT', req.authorizedBy, recordedAt);

    if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
      throw new Error('idempotencyKey is required');
    }
    if (this.seenIdempotencyKeys.has(req.idempotencyKey)) {
      throw new DuplicateTransactionError(
        `Duplicate idempotencyKey=${req.idempotencyKey} (prior tx=${this.seenIdempotencyKeys.get(req.idempotencyKey)})`
      );
    }
    if (!req.authorizedBy || !req.authorizedBy.trim()) {
      throw new AuthorizationError('Explicit human/governance authorization identifier required');
    }
    if (!Number.isSafeInteger(req.amountCents) || req.amountCents <= 0) {
      throw new Error('Deposit amount must be positive integer cents');
    }
    const creditAcc = this.accounts.get(req.creditAccount);
    if (!creditAcc) {
      throw new Error(`Account does not exist: ${req.creditAccount}`);
    }
    if (
      creditAcc.kind !== AccountKind.CUSTOMER_DEPOSIT &&
      creditAcc.kind !== AccountKind.OPERATING_REVENUE
    ) {
      const msg = 'Direct deposits may only credit CUSTOMER_DEPOSIT or OPERATING_REVENUE accounts';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'RECORD_DEPOSIT',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: 'EXTERNAL_INBOUND',
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy,
        recordedAt,
      });
      throw new SegregationViolationError(msg);
    }

    creditAcc.balanceCents += req.amountCents;
    this.seenIdempotencyKeys.set(req.idempotencyKey, req.txId);

    const entry: LedgerEntry = {
      txId: req.txId,
      idempotencyKey: req.idempotencyKey,
      debitAccount: 'EXTERNAL_INBOUND',
      creditAccount: req.creditAccount,
      amountCents: req.amountCents,
      purpose: req.purpose,
      authorizedBy: req.authorizedBy,
      recordedAt,
    };
    this.entries.push(entry);

    this.appendEvidence({
      decision: GovernanceDecision.ALLOW,
      action: 'RECORD_DEPOSIT',
      reason: req.purpose,
      txId: req.txId,
      idempotencyKey: req.idempotencyKey,
      debitAccount: 'EXTERNAL_INBOUND',
      creditAccount: req.creditAccount,
      amountCents: req.amountCents,
      authorizedBy: req.authorizedBy,
      recordedAt,
    });

    return entry;
  }

  public postTransfer(req: TransferRequest): LedgerEntry {
    const recordedAt = req.recordedAt ?? new Date().toISOString();
    this.assertLivePaymentsBlocked('POST_TRANSFER', req.authorizedBy, recordedAt);

    if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
      const msg = 'idempotencyKey is required';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: null,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy || 'UNSPECIFIED',
        recordedAt,
      });
      throw new Error(msg);
    }

    if (this.seenIdempotencyKeys.has(req.idempotencyKey)) {
      const priorTx = this.seenIdempotencyKeys.get(req.idempotencyKey);
      const msg = `Duplicate idempotencyKey=${req.idempotencyKey} (prior tx=${priorTx})`;
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy || 'UNSPECIFIED',
        recordedAt,
      });
      throw new DuplicateTransactionError(msg);
    }

    if (!req.authorizedBy || !req.authorizedBy.trim()) {
      const msg = 'Explicit human/governance authorization identifier required';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: 'MISSING',
        recordedAt,
      });
      throw new AuthorizationError(msg);
    }

    if (!Number.isSafeInteger(req.amountCents) || req.amountCents <= 0) {
      const msg = 'Transfer amount must be positive integer cents';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy,
        recordedAt,
      });
      throw new Error(msg);
    }

    const debitAcc = this.accounts.get(req.debitAccount);
    const creditAcc = this.accounts.get(req.creditAccount);
    if (!debitAcc || !creditAcc) {
      throw new Error('Both debitAccount and creditAccount must exist');
    }
    if (debitAcc.id === creditAcc.id) {
      throw new Error('Debit and credit accounts must be distinct');
    }

    // Hard invariant 1: customer deposits may never fund CHILDRENS_FUND or COMPANY_RESERVE
    if (
      debitAcc.kind === AccountKind.CUSTOMER_DEPOSIT &&
      (creditAcc.kind === AccountKind.CHILDRENS_FUND || creditAcc.kind === AccountKind.COMPANY_RESERVE)
    ) {
      const msg = 'Customer deposits cannot fund CHILDRENS_FUND or COMPANY_RESERVE';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy,
        recordedAt,
      });
      throw new SegregationViolationError(msg);
    }

    // Hard invariant 2: CHILDRENS_FUND may only be credited from OPERATING_REVENUE or CHILDRENS_FUND
    if (
      creditAcc.kind === AccountKind.CHILDRENS_FUND &&
      debitAcc.kind !== AccountKind.OPERATING_REVENUE &&
      debitAcc.kind !== AccountKind.CHILDRENS_FUND
    ) {
      const msg = 'CHILDRENS_FUND may only be credited from net profit / operating revenue';
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy,
        recordedAt,
      });
      throw new SegregationViolationError(msg);
    }

    if (debitAcc.balanceCents < req.amountCents) {
      const msg = `Insufficient balance in ${req.debitAccount}`;
      this.appendEvidence({
        decision: GovernanceDecision.DENY,
        action: 'POST_TRANSFER',
        reason: msg,
        txId: req.txId,
        idempotencyKey: req.idempotencyKey,
        debitAccount: req.debitAccount,
        creditAccount: req.creditAccount,
        amountCents: req.amountCents,
        authorizedBy: req.authorizedBy,
        recordedAt,
      });
      throw new Error(msg);
    }

    debitAcc.balanceCents -= req.amountCents;
    creditAcc.balanceCents += req.amountCents;
    this.seenIdempotencyKeys.set(req.idempotencyKey, req.txId);

    const entry: LedgerEntry = {
      txId: req.txId,
      idempotencyKey: req.idempotencyKey,
      debitAccount: req.debitAccount,
      creditAccount: req.creditAccount,
      amountCents: req.amountCents,
      purpose: req.purpose,
      authorizedBy: req.authorizedBy,
      recordedAt,
    };
    this.entries.push(entry);

    this.appendEvidence({
      decision: GovernanceDecision.ALLOW,
      action: 'POST_TRANSFER',
      reason: req.purpose,
      txId: req.txId,
      idempotencyKey: req.idempotencyKey,
      debitAccount: req.debitAccount,
      creditAccount: req.creditAccount,
      amountCents: req.amountCents,
      authorizedBy: req.authorizedBy,
      recordedAt,
    });

    return entry;
  }

  public allocateAnnualNetProfit(req: ProfitAllocationRequest): [LedgerEntry, LedgerEntry] {
    const recordedAt = req.recordedAt ?? new Date().toISOString();
    this.assertLivePaymentsBlocked('PROFIT_ALLOCATION_75_25', req.authorizedBy, recordedAt);

    if (!Number.isSafeInteger(req.annualNetProfitCents) || req.annualNetProfitCents <= 0) {
      throw new Error('Annual net profit must be positive for profit allocation');
    }

    const revAcc = this.accounts.get(req.revenueAccount);
    const childAcc = this.accounts.get(req.childrensFundAccount);
    const compAcc = this.accounts.get(req.companyReserveAccount);

    if (!revAcc || revAcc.kind !== AccountKind.OPERATING_REVENUE) {
      throw new SegregationViolationError('Profit allocation must debit an OPERATING_REVENUE account');
    }
    if (!childAcc || childAcc.kind !== AccountKind.CHILDRENS_FUND) {
      throw new SegregationViolationError('Target must be CHILDRENS_FUND');
    }
    if (!compAcc || compAcc.kind !== AccountKind.COMPANY_RESERVE) {
      throw new SegregationViolationError('Target must be COMPANY_RESERVE');
    }

    const childAmt = mulDivHalfUp(req.annualNetProfitCents, CHILDREN_FUND_BPS, 10000);
    const companyAmt = req.annualNetProfitCents - childAmt;
    if (childAmt + companyAmt !== req.annualNetProfitCents) {
      throw new Error('75/25 profit allocation failed exact cent reconciliation');
    }

    const suffix = `${req.fiscalYear}-${this.entries.length + 1}`;
    const eChild = this.postTransfer({
      txId: `TX-${suffix}-CHILDFUND`,
      idempotencyKey: `IDEMP-${req.fiscalYear}-CHILDFUND`,
      debitAccount: req.revenueAccount,
      creditAccount: req.childrensFundAccount,
      amountCents: childAmt,
      purpose: `75% annual net profit allocation for children's fund (${req.fiscalYear})`,
      authorizedBy: req.authorizedBy,
      recordedAt,
    });

    const eComp = this.postTransfer({
      txId: `TX-${suffix}-COMPANY`,
      idempotencyKey: `IDEMP-${req.fiscalYear}-COMPANY`,
      debitAccount: req.revenueAccount,
      creditAccount: req.companyReserveAccount,
      amountCents: companyAmt,
      purpose: `25% annual net profit company allocation (${req.fiscalYear})`,
      authorizedBy: req.authorizedBy,
      recordedAt,
    });

    return [eChild, eComp];
  }

  public computeChildAllocations(
    childrensFundBalanceCents: number,
    overrideChildren?: ChildBeneficiary[]
  ): ChildAllocationRow[] {
    if (!Number.isSafeInteger(childrensFundBalanceCents) || childrensFundBalanceCents < 0) {
      throw new Error("Children's fund balance cannot be negative");
    }

    const source = overrideChildren ?? this.children;
    const eligible = source.filter((c) => c.active);
    if (eligible.length === 0) return [];

    const universalPool = mulDivHalfUp(childrensFundBalanceCents, UNIVERSAL_CHILD_POOL_BPS, 10000);
    const needsPool = childrensFundBalanceCents - universalPool;

    const baseShare = mulDivHalfUp(universalPool, 1, eligible.length);
    const needsChildren = eligible.filter((c) => c.hasAdditionalNeeds);
    const needsShare = needsChildren.length > 0 ? mulDivHalfUp(needsPool, 1, needsChildren.length) : 0;

    const rows: ChildAllocationRow[] = eligible.map((child) => {
      const addCents = child.hasAdditionalNeeds ? needsShare : 0;
      return {
        childId: child.childId,
        fullName: child.fullName,
        countryCode: child.countryCode,
        program: child.program,
        hasAdditionalNeeds: child.hasAdditionalNeeds,
        universalCents: baseShare,
        additionalNeedsCents: addCents,
        remainderCents: 0,
        totalCents: baseShare + addCents,
      };
    });

    // Reconcile rounding remainder onto first eligible child so sum matches exact pool
    const allocatedSum = rows.reduce((sum, r) => sum + r.totalCents, 0);
    const remainder = childrensFundBalanceCents - allocatedSum;
    if (remainder !== 0 && rows.length > 0) {
      rows[0].remainderCents = remainder;
      rows[0].totalCents += remainder;
    }

    return rows;
  }

  public triggerLivePayment(rail: string, reference: string, authorizedBy: string = 'SYSTEM_GUARD'): never {
    const msg = `Blocked live payment attempt on rail=${rail} ref=${reference}: no live payment execution permitted.`;
    this.appendEvidence({
      decision: GovernanceDecision.HALT,
      action: 'LIVE_PAYMENT_RAIL_BLOCK',
      reason: msg,
      txId: reference,
      idempotencyKey: null,
      debitAccount: null,
      creditAccount: rail,
      amountCents: null,
      authorizedBy,
      recordedAt: new Date().toISOString(),
    });
    throw new LivePaymentDisabledError(msg);
  }

  public getTotalBalanceCents(): number {
    let total = 0;
    for (const acc of this.accounts.values()) {
      total += acc.balanceCents;
    }
    return total;
  }

  public getTotalByKindCents(kind: AccountKind): number {
    let total = 0;
    for (const acc of this.accounts.values()) {
      if (acc.kind === kind) {
        total += acc.balanceCents;
      }
    }
    return total;
  }

  public reconcileTotalBalance(expectedTotalCents: number): boolean {
    return this.getTotalBalanceCents() === expectedTotalCents;
  }
}
