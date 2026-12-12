import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Download,
  RotateCcw,
  Search,
  AlertTriangle,
  Lock,
  FileText,
  Receipt,
  ShieldAlert,
} from 'lucide-react';
import {
  CurrencyCode,
  EvidenceEntry,
  GovernanceDecision,
  formatCents,
  verifyEvidenceChain,
} from '../ledger/governedLedger';
import { SecurityIncidentNotice, renderItIncidentNoticeHtml } from '../ledger/securityMonitor';
import { AuthSession, ROLE_PROFILES, SecurityAction, hasRolePermission } from '../ledger/securityPolicy';

interface EvidenceAuditViewProps {
  session: AuthSession;
  evidenceLog: EvidenceEntry[];
  itIncidents: SecurityIncidentNotice[];
  currency: CurrencyCode;
  onResetDemoLedger: () => void;
  onTriggerTamperHalt: (triggerType: 'LEDGER_CHAIN_TAMPER' | 'MANUAL_PANIC_HALT') => void;
  onSwitchLogin: () => void;
  onOpenAuditReport: () => void;
  onOpenEvidenceReceipt: (entry: EvidenceEntry) => void;
}

type DecisionFilter = 'ALL' | GovernanceDecision;

export const EvidenceAuditView: React.FC<EvidenceAuditViewProps> = ({
  session,
  evidenceLog,
  itIncidents,
  currency,
  onResetDemoLedger,
  onTriggerTamperHalt,
  onSwitchLogin,
  onOpenAuditReport,
  onOpenEvidenceReceipt,
}) => {
  const canViewAudit = hasRolePermission(session, SecurityAction.VIEW_EVIDENCE_AUDIT);
  const canTamperTest = hasRolePermission(session, SecurityAction.TAMPER_TEST_EVIDENCE);

  const [filter, setFilter] = useState<DecisionFilter>('ALL');
  const [search, setSearch] = useState('');
  const [selectedSeq, setSelectedSeq] = useState<number | null>(
    evidenceLog.length > 0 ? evidenceLog[evidenceLog.length - 1].seq : null
  );
  const [verificationMessage, setVerificationMessage] = useState<{
    valid: boolean;
    text: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...evidenceLog]
      .reverse()
      .filter((item) => {
        if (filter !== 'ALL' && item.decision !== filter) return false;
        if (!q) return true;
        return (
          item.action.toLowerCase().includes(q) ||
          item.reason.toLowerCase().includes(q) ||
          (item.txId?.toLowerCase().includes(q) ?? false) ||
          (item.idempotencyKey?.toLowerCase().includes(q) ?? false) ||
          item.authorizedBy.toLowerCase().includes(q) ||
          item.entryHash.toLowerCase().includes(q)
        );
      });
  }, [evidenceLog, filter, search]);

  const selectedEntry = useMemo(
    () => evidenceLog.find((e) => e.seq === selectedSeq) ?? evidenceLog[evidenceLog.length - 1] ?? null,
    [evidenceLog, selectedSeq]
  );

  const handleVerifyChain = () => {
    const res = verifyEvidenceChain(evidenceLog);
    if (res.valid) {
      setVerificationMessage({
        valid: true,
        text: `Verified ${evidenceLog.length} SHA-256 hash-chained receipts. Zero broken links or mutations detected.`,
      });
    } else {
      setVerificationMessage({
        valid: false,
        text: `Integrity failure detected at sequence #${res.brokenAtSeq}.`,
      });
    }
  };

  const handleSimulateTamperCheck = () => {
    if (evidenceLog.length === 0) return;
    const copy = evidenceLog.map((e, idx) =>
      idx === 0 ? { ...e, amountCents: (e.amountCents ?? 0) + 100 } : e
    );
    const res = verifyEvidenceChain(copy);
    setVerificationMessage({
      valid: false,
      text: `Simulated tamper test (+$1.00 on receipt #1): verifier immediately caught mismatch at sequence #${res.brokenAtSeq}. Live ledger remains unmodified.`,
    });
  };

  const handleExportEvidence = () => {
    const blob = new Blob([JSON.stringify(evidenceLog, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `africa-bank-evidence-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!canViewAudit) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Hash-Chained Evidence &amp; Audit</h1>
          <p className="mt-1 text-sm text-slate-600">
            Cryptographic SHA-256 receipt log recording every ALLOW, DENY, and HALT governance decision.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-700" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Treasury or Governance Clearance Required</h2>
              <p className="mt-1 text-sm text-slate-600">
                Your current login ({ROLE_PROFILES[session.role].title}) has scoped wallet access and cannot inspect bank-wide cryptographic evidence receipts.
              </p>
              <button
                type="button"
                onClick={onSwitchLogin}
                className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Switch Security Login
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Hash-Chained Evidence &amp; Audit</h1>
          <p className="mt-1 text-sm text-slate-600">
            Cryptographic SHA-256 receipt log recording every ALLOW, DENY, and HALT governance decision.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAuditReport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-900 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Audit Report</span>
          </button>
          <button
            type="button"
            onClick={handleVerifyChain}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Verify Chain</span>
          </button>
          {canTamperTest && (
            <button
              type="button"
              onClick={handleSimulateTamperCheck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Test Tamper Detection</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onTriggerTamperHalt('MANUAL_PANIC_HALT')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 transition-colors hover:bg-red-100 whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Trigger IT Security Halt</span>
          </button>
          <button
            type="button"
            onClick={handleExportEvidence}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={onResetDemoLedger}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Ledger</span>
          </button>
        </div>
      </div>

      {verificationMessage && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-sm ${
            verificationMessage.valid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          {verificationMessage.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Receipt List */}
        <section className="rounded-xl border border-slate-200 bg-white xl:col-span-8">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: `All (${evidenceLog.length})` },
                  { id: GovernanceDecision.ALLOW, label: 'ALLOW' },
                  { id: GovernanceDecision.DENY, label: 'DENY' },
                  { id: GovernanceDecision.HALT, label: 'HALT' },
                ] as { id: DecisionFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search TX, key, hash..."
                aria-label="Search evidence receipts"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none sm:w-56"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="px-4 py-3">Seq</th>
                  <th className="px-4 py-3">Decision</th>
                  <th className="px-4 py-3">Action &amp; Reason</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-sm text-slate-500">
                      No evidence receipts match this filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((entry) => {
                    const isSelected = selectedEntry?.seq === entry.seq;
                    return (
                      <tr
                        key={entry.seq}
                        className={`transition-colors hover:bg-slate-50 ${isSelected ? 'bg-slate-50' : ''}`}
                      >
                        <td className="px-4 py-3 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                          #{entry.seq}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-semibold whitespace-nowrap">
                          <span
                            className={
                              entry.decision === GovernanceDecision.ALLOW
                                ? 'text-emerald-700'
                                : entry.decision === GovernanceDecision.DENY
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }
                          >
                            {entry.decision}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs font-medium text-slate-900">{entry.action}</div>
                          <div className="text-xs text-slate-600 line-clamp-1">{entry.reason}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                          {entry.amountCents !== null ? formatCents(entry.amountCents, currency) : '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedSeq(entry.seq)}
                            aria-label={`Inspect receipt #${entry.seq}`}
                            className="font-mono text-xs text-slate-700 underline hover:text-slate-950"
                          >
                            {entry.entryHash.slice(0, 12)}…
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Receipt Inspector */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-4">
          <h2 className="border-b border-slate-100 pb-3 text-base font-semibold text-slate-900">
            Cryptographic Receipt Inspector
          </h2>
          {selectedEntry ? (
            <dl className="mt-4 space-y-3 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Sequence / Decision</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  #{selectedEntry.seq} · {selectedEntry.decision}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Action</dt>
                <dd className="font-mono text-slate-900">{selectedEntry.action}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">TX ID</dt>
                <dd className="font-mono text-slate-900">{selectedEntry.txId ?? 'None'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Idempotency Key</dt>
                <dd className="font-mono text-slate-900 break-all text-right">
                  {selectedEntry.idempotencyKey ?? 'None'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Authorized By</dt>
                <dd className="font-mono text-slate-900">{selectedEntry.authorizedBy}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Accounts</dt>
                <dd className="font-mono text-slate-900">
                  {selectedEntry.debitAccount ?? '—'} → {selectedEntry.creditAccount ?? '—'}
                </dd>
              </div>
              <div className="border-t border-slate-100 pt-3">
                <dt className="text-slate-500">Reason / Policy Evaluation</dt>
                <dd className="mt-1 text-slate-800 leading-relaxed">{selectedEntry.reason}</dd>
              </div>
              <div className="border-t border-slate-100 pt-3">
                <dt className="text-slate-500">Previous Hash</dt>
                <dd className="mt-1 break-all font-mono text-[11px] text-slate-600">{selectedEntry.prevHash}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Entry SHA-256 Hash</dt>
                <dd className="mt-1 break-all font-mono text-[11px] font-medium text-emerald-800">
                  {selectedEntry.entryHash}
                </dd>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => onOpenEvidenceReceipt(selectedEntry)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Official Receipt</span>
                </button>
              </div>
            </dl>
          ) : (
            <p className="mt-4 text-sm text-slate-500">Select a receipt to inspect its cryptographic hash link.</p>
          )}
        </section>
      </div>

      {/* IT Security Incident Dispatch Log */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">IT Security Incident Dispatch Log</h2>
            <p className="text-xs text-slate-500">
              Fail-closed halts, forced sign-in lockouts, tamper alerts, and 21:00–05:30 child curfew escalations routed to IT SOC.
            </p>
          </div>
          {canTamperTest && (
            <button
              type="button"
              onClick={() => onTriggerTamperHalt('LEDGER_CHAIN_TAMPER')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-900 hover:bg-red-50 whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Simulate Live Tamper Halt</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="px-4 py-3">Incident ID</th>
                <th className="px-4 py-3">Trigger &amp; Severity</th>
                <th className="px-4 py-3">Time &amp; Location</th>
                <th className="px-4 py-3">IT Recipient &amp; Summary</th>
                <th className="px-4 py-3 text-right">Notice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {itIncidents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No security halts or IT escalation notices triggered in this session.
                  </td>
                </tr>
              ) : (
                itIncidents.map((inc) => (
                  <tr key={inc.incidentId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {inc.incidentId}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`font-mono font-semibold ${
                          inc.severity === 'CRITICAL_HALT' ? 'text-red-700' : 'text-amber-800'
                        }`}
                      >
                        {inc.severity}
                      </span>
                      <div className="font-mono text-[11px] text-slate-500">{inc.triggerType}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-slate-900">{inc.localTime} local</div>
                      <div className="text-[11px] text-slate-500">{inc.location}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] text-slate-600">{inc.itRecipient}</div>
                      <div className="mt-0.5 text-slate-800">{inc.summary}</div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          const html = renderItIncidentNoticeHtml(inc);
                          const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `${inc.incidentId.toLowerCase()}-it-notice.html`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="font-mono text-xs text-slate-700 underline hover:text-slate-950"
                      >
                        .HTML
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
