import {
  DoubleEntryJournal,
  DoubleEntryLeg,
  FinancialAccountRecord,
  ISO4217Currency,
  ReservationRecord,
} from './contracts';
import { getCurrencySpec, formatMinorUnits } from './currency';

export class DoubleEntryImbalanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DoubleEntryImbalanceError';
  }
}

export class InsufficientAvailableFundsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientAvailableFundsError';
  }
}

export class DoubleEntryFinancialLedger {
  private accounts: Map<string, FinancialAccountRecord>;
  private journals: DoubleEntryJournal[];
  private reservations: Map<string, ReservationRecord>;

  constructor(initial?: {
    accounts?: FinancialAccountRecord[];
    journals?: DoubleEntryJournal[];
    reservations?: ReservationRecord[];
  }) {
    this.accounts = new Map();
    for (const acc of initial?.accounts ?? []) {
      this.accounts.set(acc.accountId, { ...acc, authorizedPartnerIds: [...acc.authorizedPartnerIds] });
    }
    this.journals = (initial?.journals ?? []).map((j) => ({
      ...j,
      legs: j.legs.map((l) => ({ ...l })),
    }));
    this.reservations = new Map();
    for (const r of initial?.reservations ?? []) {
      this.reservations.set(r.reservationId, { ...r });
    }
  }

  public clone(): DoubleEntryFinancialLedger {
    return new DoubleEntryFinancialLedger(this.toSnapshot());
  }

  public toSnapshot(): {
    accounts: FinancialAccountRecord[];
    journals: DoubleEntryJournal[];
    reservations: ReservationRecord[];
  } {
    return {
      accounts: Array.from(this.accounts.values()).map((a) => ({
        ...a,
        authorizedPartnerIds: [...a.authorizedPartnerIds],
      })),
      journals: this.journals.map((j) => ({
        ...j,
        legs: j.legs.map((l) => ({ ...l })),
      })),
      reservations: Array.from(this.reservations.values()).map((r) => ({ ...r })),
    };
  }

  public getAccounts(): FinancialAccountRecord[] {
    return Array.from(this.accounts.values()).map((a) => ({
      ...a,
      authorizedPartnerIds: [...a.authorizedPartnerIds],
    }));
  }

  public getAccount(accountId: string): FinancialAccountRecord | undefined {
    const acc = this.accounts.get(accountId);
    return acc ? { ...acc, authorizedPartnerIds: [...acc.authorizedPartnerIds] } : undefined;
  }

  public getJournals(): DoubleEntryJournal[] {
    return this.journals.map((j) => ({ ...j, legs: j.legs.map((l) => ({ ...l })) }));
  }

  public getReservations(): ReservationRecord[] {
    return Array.from(this.reservations.values()).map((r) => ({ ...r }));
  }

  public getAvailableMinorUnits(accountId: string): number {
    const acc = this.accounts.get(accountId);
    if (!acc) {
      throw new Error(`Account ${accountId} does not exist`);
    }
    return acc.postedMinorUnits - acc.reservedMinorUnits;
  }

  public createAccount(input: {
    accountId: string;
    ownerRegistrationId: string;
    partnerId: string | null;
    authorizedPartnerIds?: string[];
    label: string;
    currency: ISO4217Currency;
    initialPostedMinorUnits?: number;
    nowIso?: string;
  }): FinancialAccountRecord {
    if (this.accounts.has(input.accountId)) {
      throw new Error(`Account already exists: ${input.accountId}`);
    }
    const spec = getCurrencySpec(input.currency);
    const posted = input.initialPostedMinorUnits ?? 0;
    if (!Number.isSafeInteger(posted) || posted < 0) {
      throw new Error('Initial balance must be non-negative integer minor units');
    }
    const record: FinancialAccountRecord = {
      accountId: input.accountId,
      ownerRegistrationId: input.ownerRegistrationId,
      partnerId: input.partnerId,
      authorizedPartnerIds: input.authorizedPartnerIds ? [...input.authorizedPartnerIds] : input.partnerId ? [input.partnerId] : [],
      label: input.label,
      currency: input.currency,
      precision: spec.precision,
      postedMinorUnits: posted,
      reservedMinorUnits: 0,
      pendingDepositMinorUnits: 0,
      pendingWithdrawalMinorUnits: 0,
      completedWithdrawalMinorUnits: 0,
      reversedDisputedMinorUnits: 0,
      status: 'ACTIVE',
      createdAt: input.nowIso ?? new Date().toISOString(),
    };
    this.accounts.set(record.accountId, record);
    return { ...record, authorizedPartnerIds: [...record.authorizedPartnerIds] };
  }

  /**
   * Hard Double-Entry Invariant:
   * - Minimum 2 legs (must include at least 1 DEBIT and 1 CREDIT).
   * - All legs within a journal must match currency.
   * - DEBIT_TOTAL === CREDIT_TOTAL in integer minor units.
   */
  public postBalancedJournal(input: {
    journalId: string;
    txId: string;
    currency: ISO4217Currency;
    purpose: string;
    legs: DoubleEntryLeg[];
    linkedJournalId?: string | null;
    evidenceHash: string;
    authorizedBy: string;
    recordedAt?: string;
  }): DoubleEntryJournal {
    if (!input.legs || input.legs.length < 2) {
      throw new DoubleEntryImbalanceError('Journal must contain at least one debit leg and one credit leg.');
    }

    let debitTotal = 0;
    let creditTotal = 0;
    for (const leg of input.legs) {
      if (leg.currency !== input.currency) {
        throw new DoubleEntryImbalanceError(
          `Single journal currency mismatch (${leg.currency} inside ${input.currency} journal). Cross-currency requires linked journals.`
        );
      }
      if (!Number.isSafeInteger(leg.minorUnits) || leg.minorUnits <= 0) {
        throw new DoubleEntryImbalanceError('Journal leg amount must be positive integer minor units.');
      }
      if (leg.side === 'DEBIT') debitTotal += leg.minorUnits;
      if (leg.side === 'CREDIT') creditTotal += leg.minorUnits;
    }

    if (debitTotal === 0 || creditTotal === 0 || debitTotal !== creditTotal) {
      throw new DoubleEntryImbalanceError(
        `Imbalanced ${input.currency} journal blocked: DEBIT_TOTAL (${debitTotal}) != CREDIT_TOTAL (${creditTotal}).`
      );
    }

    const journal: DoubleEntryJournal = {
      journalId: input.journalId,
      txId: input.txId,
      currency: input.currency,
      purpose: input.purpose,
      legs: input.legs.map((l) => ({ ...l })),
      linkedJournalId: input.linkedJournalId ?? null,
      evidenceHash: input.evidenceHash,
      authorizedBy: input.authorizedBy,
      recordedAt: input.recordedAt ?? new Date().toISOString(),
    };
    this.journals.push(journal);
    return journal;
  }

  public recordPendingDeposit(accountId: string, minorUnits: number): void {
    const acc = this.accounts.get(accountId);
    if (!acc) throw new Error(`Account ${accountId} not found`);
    acc.pendingDepositMinorUnits += minorUnits;
  }

  public finalizeConfirmedDeposit(input: {
    accountId: string;
    currency: ISO4217Currency;
    minorUnits: number;
    txId: string;
    providerAccountCode: string;
    evidenceHash: string;
    authorizedBy: string;
  }): DoubleEntryJournal {
    const acc = this.accounts.get(input.accountId);
    if (!acc) throw new Error(`Account ${input.accountId} not found`);
    if (acc.currency !== input.currency) {
      throw new Error(`Currency mismatch: account ${acc.accountId} holds ${acc.currency}, not ${input.currency}`);
    }

    const journal = this.postBalancedJournal({
      journalId: `JRN-DEP-${this.journals.length + 1}`,
      txId: input.txId,
      currency: input.currency,
      purpose: `Confirmed deposit settled by ${input.providerAccountCode}`,
      legs: [
        {
          ledgerAccountCode: `CLEARING:${input.providerAccountCode}:${input.currency}`,
          side: 'DEBIT',
          currency: input.currency,
          minorUnits: input.minorUnits,
        },
        {
          ledgerAccountCode: `LIABILITY:CUSTOMER:${acc.accountId}:${input.currency}`,
          side: 'CREDIT',
          currency: input.currency,
          minorUnits: input.minorUnits,
        },
      ],
      evidenceHash: input.evidenceHash,
      authorizedBy: input.authorizedBy,
    });

    acc.pendingDepositMinorUnits = Math.max(0, acc.pendingDepositMinorUnits - input.minorUnits);
    acc.postedMinorUnits += input.minorUnits;
    return journal;
  }

  public failOrReversePendingDeposit(accountId: string, minorUnits: number, markDisputed = false): void {
    const acc = this.accounts.get(accountId);
    if (!acc) return;
    acc.pendingDepositMinorUnits = Math.max(0, acc.pendingDepositMinorUnits - minorUnits);
    if (markDisputed) {
      acc.reversedDisputedMinorUnits += minorUnits;
    }
  }

  /**
   * Atomic reservation invariant:
   * Checks AVAILABLE_BALANCE = POSTED_BALANCE - RESERVED_BALANCE and increments RESERVED atomically.
   */
  public reserveFundsForWithdrawal(input: {
    reservationId: string;
    accountId: string;
    txId: string;
    currency: ISO4217Currency;
    minorUnits: number;
    nowIso?: string;
  }): ReservationRecord {
    const acc = this.accounts.get(input.accountId);
    if (!acc) throw new Error(`Account ${input.accountId} not found`);
    if (acc.currency !== input.currency) {
      throw new Error(`Account ${acc.accountId} is denominated in ${acc.currency}, not ${input.currency}`);
    }
    if (!Number.isSafeInteger(input.minorUnits) || input.minorUnits <= 0) {
      throw new Error('Reservation amount must be positive minor units.');
    }

    const available = acc.postedMinorUnits - acc.reservedMinorUnits;
    if (available < input.minorUnits) {
      throw new InsufficientAvailableFundsError(
        `Insufficient available balance in ${acc.accountId}: available ${formatMinorUnits(
          available,
          acc.currency
        )}, requested ${formatMinorUnits(input.minorUnits, acc.currency)}.`
      );
    }

    acc.reservedMinorUnits += input.minorUnits;
    acc.pendingWithdrawalMinorUnits += input.minorUnits;

    const nowIso = input.nowIso ?? new Date().toISOString();
    const res: ReservationRecord = {
      reservationId: input.reservationId,
      accountId: input.accountId,
      txId: input.txId,
      currency: input.currency,
      minorUnits: input.minorUnits,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.reservations.set(res.reservationId, res);
    return { ...res };
  }

  public finalizeWithdrawalReservation(input: {
    reservationId: string;
    providerAccountCode: string;
    evidenceHash: string;
    authorizedBy: string;
    nowIso?: string;
  }): DoubleEntryJournal {
    const res = this.reservations.get(input.reservationId);
    if (!res) throw new Error(`Reservation ${input.reservationId} not found`);
    if (res.status !== 'ACTIVE') {
      throw new Error(`Reservation ${res.reservationId} is already ${res.status}`);
    }
    const acc = this.accounts.get(res.accountId);
    if (!acc) throw new Error(`Account ${res.accountId} not found`);

    const journal = this.postBalancedJournal({
      journalId: `JRN-WDR-${this.journals.length + 1}`,
      txId: res.txId,
      currency: res.currency,
      purpose: `Reconciled withdrawal via ${input.providerAccountCode}`,
      legs: [
        {
          ledgerAccountCode: `LIABILITY:CUSTOMER:${acc.accountId}:${res.currency}`,
          side: 'DEBIT',
          currency: res.currency,
          minorUnits: res.minorUnits,
        },
        {
          ledgerAccountCode: `CLEARING:${input.providerAccountCode}:${res.currency}`,
          side: 'CREDIT',
          currency: res.currency,
          minorUnits: res.minorUnits,
        },
      ],
      evidenceHash: input.evidenceHash,
      authorizedBy: input.authorizedBy,
      recordedAt: input.nowIso,
    });

    acc.reservedMinorUnits = Math.max(0, acc.reservedMinorUnits - res.minorUnits);
    acc.pendingWithdrawalMinorUnits = Math.max(0, acc.pendingWithdrawalMinorUnits - res.minorUnits);
    acc.postedMinorUnits -= res.minorUnits;
    acc.completedWithdrawalMinorUnits += res.minorUnits;

    res.status = 'FINALIZED';
    res.updatedAt = input.nowIso ?? new Date().toISOString();
    return journal;
  }

  public releaseWithdrawalReservation(input: {
    reservationId: string;
    reason: string;
    evidenceHash: string;
    authorizedBy: string;
    markReversed?: boolean;
    nowIso?: string;
  }): ReservationRecord {
    const res = this.reservations.get(input.reservationId);
    if (!res) throw new Error(`Reservation ${input.reservationId} not found`);
    if (res.status !== 'ACTIVE') {
      throw new Error(`Reservation ${res.reservationId} is already ${res.status}`);
    }
    const acc = this.accounts.get(res.accountId);
    if (!acc) throw new Error(`Account ${res.accountId} not found`);

    acc.reservedMinorUnits = Math.max(0, acc.reservedMinorUnits - res.minorUnits);
    acc.pendingWithdrawalMinorUnits = Math.max(0, acc.pendingWithdrawalMinorUnits - res.minorUnits);
    if (input.markReversed) {
      acc.reversedDisputedMinorUnits += res.minorUnits;
    }

    res.status = 'RELEASED';
    res.updatedAt = input.nowIso ?? new Date().toISOString();
    return { ...res };
  }

  public postCompensatingReversal(input: {
    originalJournalId: string;
    txId: string;
    reason: string;
    evidenceHash: string;
    authorizedBy: string;
    nowIso?: string;
  }): DoubleEntryJournal {
    const original = this.journals.find((j) => j.journalId === input.originalJournalId);
    if (!original) {
      throw new Error(`Original journal ${input.originalJournalId} not found for reversal.`);
    }
    // REVERSAL != DELETION: flip DEBIT/CREDIT legs and reference the original journal
    const reversedLegs: DoubleEntryLeg[] = original.legs.map((leg) => ({
      ...leg,
      side: leg.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    }));

    return this.postBalancedJournal({
      journalId: `JRN-REV-${this.journals.length + 1}`,
      txId: input.txId,
      currency: original.currency,
      purpose: `REVERSAL (${original.journalId}): ${input.reason}`,
      legs: reversedLegs,
      linkedJournalId: original.journalId,
      evidenceHash: input.evidenceHash,
      authorizedBy: input.authorizedBy,
      recordedAt: input.nowIso,
    });
  }

  public getTrialBalanceByCurrency(): Record<ISO4217Currency, { debits: number; credits: number; balanced: boolean }> {
    const summary = {} as Record<ISO4217Currency, { debits: number; credits: number; balanced: boolean }>;
    for (const journal of this.journals) {
      if (!summary[journal.currency]) {
        summary[journal.currency] = { debits: 0, credits: 0, balanced: true };
      }
      for (const leg of journal.legs) {
        if (leg.side === 'DEBIT') summary[journal.currency].debits += leg.minorUnits;
        if (leg.side === 'CREDIT') summary[journal.currency].credits += leg.minorUnits;
      }
      summary[journal.currency].balanced =
        summary[journal.currency].debits === summary[journal.currency].credits;
    }
    return summary;
  }
}
