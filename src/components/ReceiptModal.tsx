import React, { useEffect } from 'react';
import { X, Download, Printer, ShieldCheck } from 'lucide-react';
import { CurrencyCode, GovernanceDecision, formatCents } from '../ledger/governedLedger';
import { ReceiptDocumentData, renderReceiptHtml } from '../ledger/auditReport';

interface ReceiptModalProps {
  receipt: ReceiptDocumentData | null;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ receipt, onClose }) => {
  useEffect(() => {
    if (!receipt) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [receipt, onClose]);

  if (!receipt) return null;

  const handleDownloadHtml = () => {
    const html = renderReceiptHtml(receipt);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${receipt.receiptNumber.toLowerCase()}-receipt.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${receipt.receiptNumber.toLowerCase()}-receipt.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const decisionColor =
    receipt.decision === GovernanceDecision.ALLOW
      ? 'text-emerald-800'
      : receipt.decision === GovernanceDecision.DENY
        ? 'text-amber-800'
        : 'text-red-800';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div>
            <h2 id="receipt-modal-title" className="text-lg font-bold tracking-tight text-slate-900">
              Official Governed Transaction Receipt
            </h2>
            <p className="mt-1 font-mono text-xs text-slate-500">
              {receipt.receiptNumber} · Decision:{' '}
              <span className={`font-semibold ${decisionColor}`}>{receipt.decision}</span> ·{' '}
              {receipt.chainVerified ? 'SHA-256 Chain Verified' : 'Chain Alert'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt dialog"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-500">Settled Base Amount (UDF)</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {receipt.amountCents !== null
                  ? formatCents(receipt.amountCents, CurrencyCode.UDF)
                  : 'Governance Event (No Fund Movement)'}
              </p>
              {receipt.amountCents !== null && receipt.currency !== CurrencyCode.UDF && (
                <p className="font-mono text-sm text-slate-600 tabular-nums">
                  ({formatCents(receipt.amountCents, receipt.currency)} display equivalent)
                </p>
              )}
            </div>
          </div>

          <dl className="divide-y divide-slate-100 text-xs">
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Action</dt>
              <dd className="font-mono font-medium text-slate-900">{receipt.action}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Transaction ID</dt>
              <dd className="font-mono text-slate-900">{receipt.txId ?? 'None'}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Account Flow</dt>
              <dd className="font-mono text-slate-900">
                {receipt.debitAccount ?? '—'} → {receipt.creditAccount ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Authorized By</dt>
              <dd className="font-mono text-slate-900">{receipt.authorizedBy}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Idempotency Key</dt>
              <dd className="font-mono text-slate-900 break-all text-right">
                {receipt.idempotencyKey ?? 'None'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Timestamp (UTC)</dt>
              <dd className="font-mono text-slate-900">{receipt.issuedAt}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-slate-500">Purpose / Policy Note</dt>
              <dd className="mt-1 text-sm text-slate-800">{receipt.purpose}</dd>
            </div>
          </dl>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-[11px]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>SWI Hash-Chained Cryptographic Seal</span>
            </div>
            <div>
              <span className="text-slate-500">Prev Hash: </span>
              <span className="font-mono break-all text-slate-700">{receipt.prevHash}</span>
            </div>
            <div>
              <span className="text-slate-500">Entry SHA-256: </span>
              <span className="font-mono break-all font-medium text-emerald-800">{receipt.entryHash}</span>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
            {receipt.disclaimer}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Receipt</span>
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
            <span>Download Official Receipt (.html)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
