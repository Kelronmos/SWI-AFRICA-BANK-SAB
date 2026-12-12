import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AccountKind,
  AuthorizationError,
  ChildBeneficiary,
  CurrencyCode,
  DuplicateTransactionError,
  GovernanceDecision,
  GovernedWalletLedger,
  LivePaymentDisabledError,
  SegregationViolationError,
  formatCents,
  mulDivHalfUp,
  parseCurrencyToCents,
  verifyEvidenceChain,
} from './governedLedger';

function buildPrototypeLedger(): GovernedWalletLedger {
  const ledger = new GovernedWalletLedger({ livePaymentsEnabled: false });
  ledger.createAccount('CUST-001', AccountKind.CUSTOMER_DEPOSIT, 50000000); // $500,000.00
  ledger.createAccount('REV-2026', AccountKind.OPERATING_REVENUE, 100000000); // $1,000,000.00
  ledger.createAccount('CHILD-FUND', AccountKind.CHILDRENS_FUND, 0);
  ledger.createAccount('COMP-RES', AccountKind.COMPANY_RESERVE, 0);
  ledger.createAccount('SETTLE-01', AccountKind.SETTLEMENT_CLEARING, 0);
  return ledger;
}

test('75/25 annual net profit split reconciles to the exact cent', () => {
  const ledger = buildPrototypeLedger();
  ledger.allocateAnnualNetProfit({
    fiscalYear: 'FY2026',
    annualNetProfitCents: 100000000,
    revenueAccount: 'REV-2026',
    childrensFundAccount: 'CHILD-FUND',
    companyReserveAccount: 'COMP-RES',
    authorizedBy: 'GOV-BOARD-01',
  });

  assert.equal(ledger.getAccount('CHILD-FUND')?.balanceCents, 75000000);
  assert.equal(ledger.getAccount('COMP-RES')?.balanceCents, 25000000);
  assert.equal(ledger.getAccount('REV-2026')?.balanceCents, 0);
  assert.equal(ledger.reconcileTotalBalance(150000000), true);
});

test('customer deposits can never fund CHILDRENS_FUND or COMPANY_RESERVE', () => {
  const ledger = buildPrototypeLedger();

  assert.throws(
    () =>
      ledger.postTransfer({
        txId: 'TX-BAD-1',
        idempotencyKey: 'IDEMP-BAD-1',
        debitAccount: 'CUST-001',
        creditAccount: 'CHILD-FUND',
        amountCents: 100000,
        purpose: 'invalid deposit sweep',
        authorizedBy: 'GOV-BOARD-01',
      }),
    SegregationViolationError
  );

  assert.throws(
    () =>
      ledger.postTransfer({
        txId: 'TX-BAD-2',
        idempotencyKey: 'IDEMP-BAD-2',
        debitAccount: 'CUST-001',
        creditAccount: 'COMP-RES',
        amountCents: 100000,
        purpose: 'invalid reserve sweep',
        authorizedBy: 'GOV-BOARD-01',
      }),
    SegregationViolationError
  );

  assert.equal(ledger.getAccount('CUST-001')?.balanceCents, 50000000);
  assert.equal(ledger.getAccount('CHILD-FUND')?.balanceCents, 0);
  assert.equal(ledger.getAccount('COMP-RES')?.balanceCents, 0);

  const evidence = ledger.getEvidenceLog();
  assert.equal(evidence.length, 2);
  assert.equal(evidence[0].decision, GovernanceDecision.DENY);
  assert.equal(evidence[1].decision, GovernanceDecision.DENY);
});

test('universal child eligibility (60%) and additional needs support (40%) reconcile exactly', () => {
  const ledger = buildPrototypeLedger();
  const children: ChildBeneficiary[] = [
    { childId: 'C-1', fullName: 'Child 1', countryCode: 'BW', program: 'Ed', hasAdditionalNeeds: false, active: true },
    { childId: 'C-2', fullName: 'Child 2', countryCode: 'BW', program: 'Care', hasAdditionalNeeds: true, active: true },
    { childId: 'C-3', fullName: 'Child 3', countryCode: 'ZA', program: 'Ed', hasAdditionalNeeds: false, active: true },
    { childId: 'C-4', fullName: 'Child 4', countryCode: 'KE', program: 'Care', hasAdditionalNeeds: true, active: true },
  ];

  const rows = ledger.computeChildAllocations(75000000, children);
  const byId = Object.fromEntries(rows.map((r) => [r.childId, r.totalCents]));
  assert.equal(byId['C-1'], 11250000);
  assert.equal(byId['C-3'], 11250000);
  assert.equal(byId['C-2'], 26250000);
  assert.equal(byId['C-4'], 26250000);
  assert.equal(
    rows.reduce((sum, r) => sum + r.totalCents, 0),
    75000000
  );
});

test('rounding remainder reconciles onto first eligible child without exceeding pool', () => {
  const ledger = buildPrototypeLedger();
  const children: ChildBeneficiary[] = [
    { childId: 'C-1', fullName: 'A', countryCode: 'BW', program: 'Ed', hasAdditionalNeeds: false, active: true },
    { childId: 'C-2', fullName: 'B', countryCode: 'ZA', program: 'Ed', hasAdditionalNeeds: false, active: true },
    { childId: 'C-3', fullName: 'C', countryCode: 'KE', program: 'Ed', hasAdditionalNeeds: true, active: true },
  ];
  const rows = ledger.computeChildAllocations(1000, children); // $10.00
  assert.equal(
    rows.reduce((sum, r) => sum + r.totalCents, 0),
    1000
  );
});

test('duplicate idempotency key and missing authorization are blocked', () => {
  const ledger = buildPrototypeLedger();

  assert.throws(
    () =>
      ledger.postTransfer({
        txId: 'TX-NO-AUTH',
        idempotencyKey: 'KEY-NO-AUTH',
        debitAccount: 'CUST-001',
        creditAccount: 'SETTLE-01',
        amountCents: 10000,
        purpose: 'unauthorized attempt',
        authorizedBy: '   ',
      }),
    AuthorizationError
  );

  ledger.postTransfer({
    txId: 'TX-1',
    idempotencyKey: 'KEY-1',
    debitAccount: 'REV-2026',
    creditAccount: 'CHILD-FUND',
    amountCents: 10000,
    purpose: 'first post',
    authorizedBy: 'GOV-BOARD-01',
  });

  assert.throws(
    () =>
      ledger.postTransfer({
        txId: 'TX-2',
        idempotencyKey: 'KEY-1',
        debitAccount: 'REV-2026',
        creditAccount: 'CHILD-FUND',
        amountCents: 10000,
        purpose: 'duplicate replay',
        authorizedBy: 'GOV-BOARD-01',
      }),
    DuplicateTransactionError
  );

  assert.equal(ledger.getAccount('CHILD-FUND')?.balanceCents, 10000);
});

test('live payment execution is fail-closed and logs HALT evidence', () => {
  const ledger = buildPrototypeLedger();
  assert.throws(() => ledger.triggerLivePayment('EXTERNAL_CARD_RAIL', 'PAY-001'), LivePaymentDisabledError);
  const last = ledger.getEvidenceLog().at(-1);
  assert.equal(last?.decision, GovernanceDecision.HALT);
  assert.equal(last?.txId, 'PAY-001');
});

test('SHA-256 hash-chained evidence verifies integrity and detects tampering', () => {
  const ledger = buildPrototypeLedger();
  ledger.postTransfer({
    txId: 'TX-10',
    idempotencyKey: 'KEY-10',
    debitAccount: 'CUST-001',
    creditAccount: 'SETTLE-01',
    amountCents: 25000,
    purpose: 'corridor settlement',
    authorizedBy: 'OFFICER-01',
  });

  assert.throws(() => ledger.triggerLivePayment('SWIFT_LIVE', 'PAY-999'), LivePaymentDisabledError);

  const log = ledger.getEvidenceLog();
  assert.equal(verifyEvidenceChain(log).valid, true);

  // Tamper with entry 1
  const tampered = log.map((e, idx) => (idx === 0 ? { ...e, amountCents: 999999 } : e));
  const check = verifyEvidenceChain(tampered);
  assert.equal(check.valid, false);
  assert.equal(check.brokenAtSeq, 1);
});

test('currency parsing, UDF formatting, and half-up math are exact', () => {
  assert.equal(parseCurrencyToCents('1250.50'), 125050);
  assert.equal(parseCurrencyToCents('$1,000.05'), 100005);
  assert.equal(parseCurrencyToCents('UDF 25,000.00'), 2500000);
  assert.equal(formatCents(2500000, CurrencyCode.UDF), 'UDF 25,000.00');
  assert.equal(mulDivHalfUp(101, 7500, 10000), 76); // 75.75 -> 76
});
