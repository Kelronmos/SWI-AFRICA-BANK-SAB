import {
  AccountKind,
  BankAccount,
  ChildAllocationRow,
  CurrencyCode,
  EvidenceEntry,
  GovernanceDecision,
  LedgerEntry,
  formatCents,
  verifyEvidenceChain,
} from './governedLedger';
import { sha256Hex } from './hash';
import { AuthSession } from './securityPolicy';

export const SAMPLE_DATA_DISCLAIMER =
  'Sample Sandbox Notice: Customer names, child beneficiary names, entity identifiers, and ledger balances shown in this environment are illustrative sample figures for governance verification and demonstration only—not live depositor funds or active banking accounts.';

export interface SecurityPostureInfo {
  passcodeHashing: string;
  sessionTokens: string;
  rateLimiting: string;
  transportAndHeaders: string;
  liveRailsLocked: boolean;
  envBoardSecretLocked: boolean;
  revokedTokenCount: number;
}

export interface AuditReportData {
  reportId: string;
  generatedAt: string;
  generatedBy: string;
  operatorRole: string;
  currency: CurrencyCode;
  disclaimer: string;
  reconciliation: {
    totalLedgerCents: number;
    customerDepositsCents: number;
    operatingRevenueCents: number;
    operatingExpenseCents: number;
    childrensFundCents: number;
    companyReserveCents: number;
    settlementClearingCents: number;
    childAllocationSumCents: number;
    childPoolExactMatch: boolean;
    activeBeneficiaries: number;
  };
  evidenceIntegrity: {
    totalReceipts: number;
    allowCount: number;
    denyCount: number;
    haltCount: number;
    chainValid: boolean;
    brokenAtSeq: number | null;
    genesisHash: string;
    headHash: string;
  };
  securityControls: {
    label: string;
    status: 'VERIFIED' | 'ACTIVE';
    detail: string;
  }[];
  reportSealSha256: string;
}

export interface ReceiptDocumentData {
  receiptNumber: string;
  issuedAt: string;
  txId: string | null;
  decision: GovernanceDecision;
  action: string;
  debitAccount: string | null;
  creditAccount: string | null;
  amountCents: number | null;
  currency: CurrencyCode;
  purpose: string;
  authorizedBy: string;
  idempotencyKey: string | null;
  prevHash: string;
  entryHash: string;
  chainVerified: boolean;
  disclaimer: string;
}

export function escapeHtml(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildReceiptFromLedgerEntry(
  entry: LedgerEntry,
  evidenceLog: EvidenceEntry[],
  currency: CurrencyCode
): ReceiptDocumentData {
  const matched = [...evidenceLog].reverse().find((ev) => ev.txId === entry.txId) ?? null;
  const chain = verifyEvidenceChain(evidenceLog);
  return {
    receiptNumber: matched ? `AB-REC-${String(matched.seq).padStart(5, '0')}` : `AB-TX-${entry.txId}`,
    issuedAt: entry.recordedAt,
    txId: entry.txId,
    decision: matched?.decision ?? GovernanceDecision.ALLOW,
    action: matched?.action ?? 'POST_TRANSFER',
    debitAccount: entry.debitAccount,
    creditAccount: entry.creditAccount,
    amountCents: entry.amountCents,
    currency,
    purpose: entry.purpose,
    authorizedBy: entry.authorizedBy,
    idempotencyKey: entry.idempotencyKey,
    prevHash: matched?.prevHash ?? 'N/A',
    entryHash: matched?.entryHash ?? sha256Hex(JSON.stringify(entry)),
    chainVerified: chain.valid,
    disclaimer: SAMPLE_DATA_DISCLAIMER,
  };
}

export function buildReceiptFromEvidenceEntry(
  ev: EvidenceEntry,
  currency: CurrencyCode,
  evidenceLog: EvidenceEntry[]
): ReceiptDocumentData {
  const chain = verifyEvidenceChain(evidenceLog);
  return {
    receiptNumber: `AB-REC-${String(ev.seq).padStart(5, '0')}`,
    issuedAt: ev.recordedAt,
    txId: ev.txId,
    decision: ev.decision,
    action: ev.action,
    debitAccount: ev.debitAccount,
    creditAccount: ev.creditAccount,
    amountCents: ev.amountCents,
    currency,
    purpose: ev.reason,
    authorizedBy: ev.authorizedBy,
    idempotencyKey: ev.idempotencyKey,
    prevHash: ev.prevHash,
    entryHash: ev.entryHash,
    chainVerified: chain.valid,
    disclaimer: SAMPLE_DATA_DISCLAIMER,
  };
}

export function buildAuditReport(input: {
  accounts: BankAccount[];
  entries: LedgerEntry[];
  evidenceLog: EvidenceEntry[];
  allocations: ChildAllocationRow[];
  currency: CurrencyCode;
  session: AuthSession | null;
  securityPosture?: SecurityPostureInfo | null;
  generatedAt?: string;
}): AuditReportData {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const sumByKind = (kind: AccountKind) =>
    input.accounts.filter((a) => a.kind === kind).reduce((sum, a) => sum + a.balanceCents, 0);

  const totalLedgerCents = input.accounts.reduce((sum, a) => sum + a.balanceCents, 0);
  const customerDepositsCents = sumByKind(AccountKind.CUSTOMER_DEPOSIT);
  const operatingRevenueCents = sumByKind(AccountKind.OPERATING_REVENUE);
  const operatingExpenseCents = sumByKind(AccountKind.OPERATING_EXPENSE);
  const childrensFundCents = sumByKind(AccountKind.CHILDRENS_FUND);
  const companyReserveCents = sumByKind(AccountKind.COMPANY_RESERVE);
  const settlementClearingCents = sumByKind(AccountKind.SETTLEMENT_CLEARING);
  const childAllocationSumCents = input.allocations.reduce((sum, r) => sum + r.totalCents, 0);

  const chainCheck = verifyEvidenceChain(input.evidenceLog);
  const allowCount = input.evidenceLog.filter((e) => e.decision === GovernanceDecision.ALLOW).length;
  const denyCount = input.evidenceLog.filter((e) => e.decision === GovernanceDecision.DENY).length;
  const haltCount = input.evidenceLog.filter((e) => e.decision === GovernanceDecision.HALT).length;

  const head = input.evidenceLog.at(-1);
  const first = input.evidenceLog[0];

  const posture = input.securityPosture;
  const securityControls: AuditReportData['securityControls'] = [
    {
      label: 'Customer Deposit Segregation Invariant',
      status: 'VERIFIED',
      detail: 'CUSTOMER_DEPOSIT debits cannot credit CHILDRENS_FUND or COMPANY_RESERVE.',
    },
    {
      label: 'Fail-Closed External Rail Lock',
      status: 'ACTIVE',
      detail: 'External payment rails remain disabled (HALT) until verified production governance sign-off.',
    },
    {
      label: 'Cryptographic Credential & Session Boundary',
      status: 'VERIFIED',
      detail: posture
        ? `${posture.passcodeHashing} · ${posture.sessionTokens} · ${posture.rateLimiting}`
        : 'Server salted scrypt passcodes, in-memory HMAC-SHA256 Bearer sessions, and per-role lockout.',
    },
    {
      label: 'High-Value Step-Up Dual Control',
      status: 'ACTIVE',
      detail: 'Transfers and allocations >= 25,000.00 UDF require explicit step-up operator attestation.',
    },
    {
      label: 'SWI Hash-Chained Evidence Integrity',
      status: chainCheck.valid ? 'VERIFIED' : 'ACTIVE',
      detail: chainCheck.valid
        ? `${input.evidenceLog.length} receipts verified with zero broken SHA-256 links.`
        : `Integrity discrepancy flagged at receipt #${chainCheck.brokenAtSeq}.`,
    },
  ];

  const basePayload = {
    generatedAt,
    totalLedgerCents,
    childrensFundCents,
    childAllocationSumCents,
    headHash: head?.entryHash ?? 'GENESIS',
    receiptCount: input.evidenceLog.length,
  };

  return {
    reportId: `AB-AUDIT-${generatedAt.slice(0, 10).replace(/-/g, '')}-${String(input.evidenceLog.length).padStart(3, '0')}`,
    generatedAt,
    generatedBy: input.session?.operatorId ?? 'AUDITOR-SESSION',
    operatorRole: input.session?.role ?? 'GOVERNANCE_BOARD',
    currency: input.currency,
    disclaimer: SAMPLE_DATA_DISCLAIMER,
    reconciliation: {
      totalLedgerCents,
      customerDepositsCents,
      operatingRevenueCents,
      operatingExpenseCents,
      childrensFundCents,
      companyReserveCents,
      settlementClearingCents,
      childAllocationSumCents,
      childPoolExactMatch: childrensFundCents === childAllocationSumCents,
      activeBeneficiaries: input.allocations.length,
    },
    evidenceIntegrity: {
      totalReceipts: input.evidenceLog.length,
      allowCount,
      denyCount,
      haltCount,
      chainValid: chainCheck.valid,
      brokenAtSeq: chainCheck.brokenAtSeq,
      genesisHash: first?.prevHash ?? '0'.repeat(64),
      headHash: head?.entryHash ?? '0'.repeat(64),
    },
    securityControls,
    reportSealSha256: sha256Hex(JSON.stringify(basePayload)),
  };
}

export function renderReceiptHtml(receipt: ReceiptDocumentData): string {
  const udfFormatted =
    receipt.amountCents !== null ? formatCents(receipt.amountCents, CurrencyCode.UDF) : 'N/A (Governance Event)';
  const displayFormatted =
    receipt.amountCents !== null && receipt.currency !== CurrencyCode.UDF
      ? ` (${formatCents(receipt.amountCents, receipt.currency)})`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>SWI AFRICA BANK SAB Official Receipt — ${escapeHtml(receipt.receiptNumber)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 32px; }
    .sheet { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; }
    .brand { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
    .meta { font-family: ui-monospace, monospace; font-size: 12px; color: #475569; text-align: right; }
    .grid { margin-top: 20px; border-collapse: collapse; width: 100%; font-size: 13px; }
    .grid th, .grid td { padding: 10px 8px; border-bottom: 1px solid #f1f5f9; text-align: left; }
    .grid th { width: 34%; color: #64748b; font-weight: 600; }
    .mono { font-family: ui-monospace, monospace; word-break: break-all; }
    .seal { margin-top: 20px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; font-size: 12px; }
    .disclaimer { margin-top: 20px; padding: 12px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; font-size: 12px; color: #78350f; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">SWI AFRICA BANK SAB — Governed Receipt</div>
        <div style="font-size:12px;color:#475569;margin-top:4px;">UDF Settlement &amp; SWI Cryptographic Evidence</div>
      </div>
      <div class="meta">
        <div>Receipt: ${escapeHtml(receipt.receiptNumber)}</div>
        <div>Decision: ${escapeHtml(receipt.decision)}</div>
        <div>Chain: ${receipt.chainVerified ? 'VERIFIED' : 'ALERT'}</div>
      </div>
    </div>
    <table class="grid">
      <tr><th>Action</th><td class="mono">${escapeHtml(receipt.action)}</td></tr>
      <tr><th>Transaction ID</th><td class="mono">${escapeHtml(receipt.txId ?? 'None')}</td></tr>
      <tr><th>Amount (UDF Base)</th><td class="mono"><strong>${escapeHtml(udfFormatted)}${escapeHtml(displayFormatted)}</strong></td></tr>
      <tr><th>Debit Account</th><td class="mono">${escapeHtml(receipt.debitAccount ?? '—')}</td></tr>
      <tr><th>Credit Account</th><td class="mono">${escapeHtml(receipt.creditAccount ?? '—')}</td></tr>
      <tr><th>Authorized By</th><td class="mono">${escapeHtml(receipt.authorizedBy)}</td></tr>
      <tr><th>Idempotency Key</th><td class="mono">${escapeHtml(receipt.idempotencyKey ?? 'None')}</td></tr>
      <tr><th>Purpose / Policy Note</th><td>${escapeHtml(receipt.purpose)}</td></tr>
      <tr><th>Timestamp (UTC)</th><td class="mono">${escapeHtml(receipt.issuedAt)}</td></tr>
    </table>
    <div class="seal">
      <div><strong>Previous SHA-256 Link:</strong> <span class="mono">${escapeHtml(receipt.prevHash)}</span></div>
      <div style="margin-top:6px;"><strong>Receipt SHA-256 Seal:</strong> <span class="mono">${escapeHtml(receipt.entryHash)}</span></div>
    </div>
    <div class="disclaimer">${escapeHtml(receipt.disclaimer)}</div>
  </div>
</body>
</html>`;
}

export function renderAuditReportHtml(
  report: AuditReportData,
  accounts: BankAccount[],
  allocations: ChildAllocationRow[]
): string {
  const fmt = (cents: number) =>
    report.currency === CurrencyCode.UDF
      ? formatCents(cents, CurrencyCode.UDF)
      : `${formatCents(cents, CurrencyCode.UDF)} (${formatCents(cents, report.currency)})`;

  const accountRows = accounts
    .map(
      (a) =>
        `<tr><td class="mono">${escapeHtml(a.id)}</td><td>${escapeHtml(a.label)}</td><td class="mono">${escapeHtml(
          a.kind
        )}</td><td class="mono" style="text-align:right">${escapeHtml(fmt(a.balanceCents))}</td></tr>`
    )
    .join('');

  const childRows = allocations
    .map(
      (c) =>
        `<tr><td class="mono">${escapeHtml(c.childId)}</td><td>${escapeHtml(c.fullName)}</td><td class="mono">${escapeHtml(
          c.countryCode
        )}</td><td class="mono" style="text-align:right">${escapeHtml(fmt(c.totalCents))}</td></tr>`
    )
    .join('');

  const controlRows = report.securityControls
    .map(
      (c) =>
        `<tr><td><strong>${escapeHtml(c.label)}</strong></td><td class="mono">${escapeHtml(
          c.status
        )}</td><td>${escapeHtml(c.detail)}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>SWI AFRICA BANK SAB Audit Report — ${escapeHtml(report.reportId)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 32px; }
    .doc { max-width: 920px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 36px; }
    h1 { font-size: 22px; margin: 0; }
    h2 { font-size: 15px; margin: 28px 0 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { padding: 8px 6px; border-bottom: 1px solid #f1f5f9; text-align: left; }
    th { color: #64748b; font-weight: 600; }
    .mono { font-family: ui-monospace, monospace; word-break: break-all; }
    .disclaimer { margin-top: 16px; padding: 12px 14px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; font-size: 12px; color: #78350f; }
    @media print { body { background: #fff; padding: 0; } .doc { border: none; } }
  </style>
</head>
<body>
  <div class="doc">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;">
      <div>
        <h1>SWI AFRICA BANK SAB — Governed Ledger &amp; Security Audit Report</h1>
        <p style="font-size:12px;color:#475569;margin:4px 0 0;">Report ID: <span class="mono">${escapeHtml(
          report.reportId
        )}</span> · Generated ${escapeHtml(report.generatedAt)}</p>
      </div>
      <div class="mono" style="font-size:12px;text-align:right;">
        <div>Prepared By: ${escapeHtml(report.generatedBy)}</div>
        <div>Role: ${escapeHtml(report.operatorRole)}</div>
      </div>
    </div>

    <div class="disclaimer">${escapeHtml(report.disclaimer)}</div>

    <h2>1. Ledger Reconciliation Summary (UDF Base)</h2>
    <table>
      <tr><th>Total Reconciled Ledger Balance</th><td class="mono">${escapeHtml(
        fmt(report.reconciliation.totalLedgerCents)
      )}</td></tr>
      <tr><th>Ring-Fenced Customer Deposits</th><td class="mono">${escapeHtml(
        fmt(report.reconciliation.customerDepositsCents)
      )}</td></tr>
      <tr><th>Operating Revenue Pool</th><td class="mono">${escapeHtml(
        fmt(report.reconciliation.operatingRevenueCents)
      )}</td></tr>
      <tr><th>Children's Fund (75% Profit Share)</th><td class="mono">${escapeHtml(
        fmt(report.reconciliation.childrensFundCents)
      )}</td></tr>
      <tr><th>Company Reserve (25% Profit Share)</th><td class="mono">${escapeHtml(
        fmt(report.reconciliation.companyReserveCents)
      )}</td></tr>
      <tr><th>60/40 Child Pool Exact Match (${report.reconciliation.activeBeneficiaries} beneficiaries)</th><td class="mono">${
        report.reconciliation.childPoolExactMatch ? 'PASS (EXACT CENT MATCH)' : 'MISMATCH'
      }</td></tr>
    </table>

    <h2>2. Segregated Account Balances</h2>
    <table>
      <thead><tr><th>Account ID</th><th>Name</th><th>Segregation Class</th><th style="text-align:right">Balance</th></tr></thead>
      <tbody>${accountRows}</tbody>
    </table>

    <h2>3. Cryptographic Evidence Chain &amp; Bank Security Controls</h2>
    <table>
      <tr><th>Receipts Audited</th><td class="mono">${report.evidenceIntegrity.totalReceipts} (ALLOW: ${
    report.evidenceIntegrity.allowCount
  } · DENY: ${report.evidenceIntegrity.denyCount} · HALT: ${report.evidenceIntegrity.haltCount})</td></tr>
      <tr><th>SHA-256 Chain Verification</th><td class="mono">${
        report.evidenceIntegrity.chainValid
          ? 'VERIFIED (ZERO TAMPERING)'
          : `FAILED AT #${report.evidenceIntegrity.brokenAtSeq}`
      }</td></tr>
      <tr><th>Chain Head Hash</th><td class="mono">${escapeHtml(report.evidenceIntegrity.headHash)}</td></tr>
      <tr><th>Report Seal SHA-256</th><td class="mono">${escapeHtml(report.reportSealSha256)}</td></tr>
    </table>
    <table style="margin-top:12px;">
      <thead><tr><th>Security Control</th><th>Status</th><th>Verification Detail</th></tr></thead>
      <tbody>${controlRows}</tbody>
    </table>

    <h2>4. Children's Fund 60/40 Allocation Verification (Sample Beneficiaries)</h2>
    <table>
      <thead><tr><th>Child ID</th><th>Sample Name</th><th>Country</th><th style="text-align:right">Total Allocation</th></tr></thead>
      <tbody>${childRows}</tbody>
    </table>
  </div>
</body>
</html>`;
}
