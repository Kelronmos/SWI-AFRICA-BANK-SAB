import test from 'node:test';
import assert from 'node:assert/strict';
import { CurrencyCode, GovernanceDecision } from './governedLedger';
import { createSeededAfricaBankLedger } from './seedData';
import {
  SAMPLE_DATA_DISCLAIMER,
  buildAuditReport,
  buildReceiptFromLedgerEntry,
  escapeHtml,
  renderAuditReportHtml,
  renderReceiptHtml,
} from './auditReport';
import { AuthSession, SecurityRole } from './securityPolicy';

const boardSession: AuthSession = {
  operatorId: 'GOV-BOARD-01',
  displayName: 'Governance Board & Auditor',
  role: SecurityRole.GOVERNANCE_BOARD,
  scopedAccountId: null,
  issuedAt: '2026-12-12T00:00:00.000Z',
  expiresAt: '2026-12-12T02:00:00.000Z',
};

test('audit report verifies seeded UDF balances, 60/40 child pool exact match, and SHA-256 chain', () => {
  const ledger = createSeededAfricaBankLedger();
  const accounts = ledger.getAccounts();
  const entries = ledger.getEntries();
  const evidenceLog = ledger.getEvidenceLog();
  const childFund = accounts.find((a) => a.id === 'CHILD-FUND')?.balanceCents ?? 0;
  const allocations = ledger.computeChildAllocations(childFund);

  const report = buildAuditReport({
    accounts,
    entries,
    evidenceLog,
    allocations,
    currency: CurrencyCode.UDF,
    session: boardSession,
    generatedAt: '2026-12-12T02:00:00.000Z',
  });

  assert.equal(report.currency, CurrencyCode.UDF);
  assert.equal(report.reconciliation.childPoolExactMatch, true);
  assert.equal(report.reconciliation.childrensFundCents, 75000000);
  assert.equal(report.reconciliation.companyReserveCents, 25000000);
  assert.equal(report.evidenceIntegrity.chainValid, true);
  assert.equal(report.disclaimer, SAMPLE_DATA_DISCLAIMER);
  assert.match(report.reportSealSha256, /^[a-f0-9]{64}$/);
});

test('HTML receipt and audit exports neutralize script tags and include disclaimer', () => {
  const ledger = createSeededAfricaBankLedger();
  const entry = ledger.postTransfer({
    txId: 'TX-XSS-TEST',
    idempotencyKey: 'KEY-XSS-TEST',
    debitAccount: 'CUST-BW-001',
    creditAccount: 'SETTLE-SADC-01',
    amountCents: 10000,
    purpose: '<script>alert(1)</script> Trade clearing',
    authorizedBy: 'TREASURY-OFFICER-KM',
  });

  const receipt = buildReceiptFromLedgerEntry(entry, ledger.getEvidenceLog(), CurrencyCode.UDF);
  assert.equal(receipt.decision, GovernanceDecision.ALLOW);
  assert.equal(receipt.chainVerified, true);

  const html = renderReceiptHtml(receipt);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(html.includes('UDF 100.00'), true);
  assert.equal(html.includes('illustrative sample figures'), true);

  assert.equal(escapeHtml('<img src=x onerror=1>'), '&lt;img src=x onerror=1&gt;');

  const accounts = ledger.getAccounts();
  const allocations = ledger.computeChildAllocations(
    accounts.find((a) => a.id === 'CHILD-FUND')?.balanceCents ?? 0
  );
  const report = buildAuditReport({
    accounts,
    entries: ledger.getEntries(),
    evidenceLog: ledger.getEvidenceLog(),
    allocations,
    currency: CurrencyCode.UDF,
    session: boardSession,
  });
  const reportHtml = renderAuditReportHtml(report, accounts, allocations);
  assert.equal(reportHtml.includes('illustrative sample figures'), true);
  assert.equal(reportHtml.includes('PASS (EXACT CENT MATCH)'), true);
});
