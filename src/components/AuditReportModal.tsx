import React, { useEffect } from 'react';
import { X, Download, Printer, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { BankAccount, ChildAllocationRow, CurrencyCode, formatCents } from '../ledger/governedLedger';
import { AuditReportData, renderAuditReportHtml } from '../ledger/auditReport';

interface AuditReportModalProps {
  report: AuditReportData | null;
  accounts: BankAccount[];
  allocations: ChildAllocationRow[];
  onClose: () => void;
}

export const AuditReportModal: React.FC<AuditReportModalProps> = ({
  report,
  accounts,
  allocations,
  onClose,
}) => {
  useEffect(() => {
    if (!report) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [report, onClose]);

  if (!report) return null;

  const fmt = (cents: number) =>
    report.currency === CurrencyCode.UDF
      ? formatCents(cents, CurrencyCode.UDF)
      : `${formatCents(cents, CurrencyCode.UDF)} (${formatCents(cents, report.currency)})`;

  const handleDownloadHtml = () => {
    const html = renderAuditReportHtml(report, accounts, allocations);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.reportId.toLowerCase()}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify({ report, accounts, allocations }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.reportId.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-report-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div>
            <h2 id="audit-report-title" className="text-lg font-bold tracking-tight text-slate-900">
              Governed Ledger &amp; Bank Security Audit Report
            </h2>
            <p className="mt-1 font-mono text-xs text-slate-500">
              {report.reportId} · Prepared by {report.generatedBy} · {new Date(report.generatedAt).toLocaleString()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit report dialog"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-6 p-6">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950">
            {report.disclaimer}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Total Reconciled Balance</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {fmt(report.reconciliation.totalLedgerCents)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Customer Deposits (Ring-Fenced)</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {fmt(report.reconciliation.customerDepositsCents)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Children&apos;s Fund (75% Share)</p>
              <p className="mt-1 font-mono text-base font-bold text-emerald-800 tabular-nums">
                {fmt(report.reconciliation.childrensFundCents)}
              </p>
            </div>
          </div>

          <section>
            <h3 className="text-sm font-semibold text-slate-900">Ledger &amp; 60/40 Distribution Reconciliation</h3>
            <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <th className="px-4 py-2.5 font-medium text-slate-600">Operating Revenue Pool</th>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-900 tabular-nums">
                      {fmt(report.reconciliation.operatingRevenueCents)}
                    </td>
                  </tr>
                  <tr>
                    <th className="px-4 py-2.5 font-medium text-slate-600">Company Reserve (25% Share)</th>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-900 tabular-nums">
                      {fmt(report.reconciliation.companyReserveCents)}
                    </td>
                  </tr>
                  <tr>
                    <th className="px-4 py-2.5 font-medium text-slate-600">
                      60/40 Child Allocation Match ({report.reconciliation.activeBeneficiaries} active beneficiaries)
                    </th>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-800">
                      {report.reconciliation.childPoolExactMatch ? 'PASS · Exact Cent Match' : 'ALERT · Mismatch'}
                    </td>
                  </tr>
                  <tr>
                    <th className="px-4 py-2.5 font-medium text-slate-600">Evidence Chain Status</th>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-900">
                      {report.evidenceIntegrity.totalReceipts} receipts · ALLOW {report.evidenceIntegrity.allowCount} · DENY{' '}
                      {report.evidenceIntegrity.denyCount} · HALT {report.evidenceIntegrity.haltCount}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>Verified Bank Security Controls</span>
            </h3>
            <div className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
              {report.securityControls.map((ctrl) => (
                <div key={ctrl.label} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{ctrl.label}</p>
                    <p className="mt-0.5 text-slate-600">{ctrl.detail}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {ctrl.status}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-[11px] text-slate-700">
            <div>Chain Head Hash: {report.evidenceIntegrity.headHash}</div>
            <div className="mt-1">Report Seal SHA-256: {report.reportSealSha256}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Report</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download JSON</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download Audit Report (.html)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
