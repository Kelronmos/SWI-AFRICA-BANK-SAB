import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, CheckCircle2, Lock, RefreshCw, Receipt, ShieldCheck } from 'lucide-react';
import {
  BankAccount,
  CurrencyCode,
  EvidenceEntry,
  formatCents,
  parseCurrencyToCents,
} from '../ledger/governedLedger';
import {
  AuthSession,
  SecurityAction,
  SecurityRole,
  canViewAccount,
  hasRolePermission,
  requiresStepUpConfirmation,
} from '../ledger/securityPolicy';

interface TransfersGuardrailsViewProps {
  session: AuthSession;
  accounts: BankAccount[];
  currency: CurrencyCode;
  lastIdempotencyKey: string | null;
  onExecuteTransfer: (input: {
    debitAccount: string;
    creditAccount: string;
    amountCents: number;
    purpose: string;
    authorizedBy: string;
    idempotencyKey: string;
    stepUpConfirmed: boolean;
  }) => { ok: true; txId: string; receiptHash: string } | { ok: false; errorType: string; message: string; receiptHash?: string };
  onTestLiveRail: (rail: string, reference: string, authorizedBy: string) => {
    decision: 'HALT';
    message: string;
    receiptHash?: string;
  };
  latestEvidence: EvidenceEntry | undefined;
  onOpenEvidenceReceipt: (entry: EvidenceEntry) => void;
}

export const TransfersGuardrailsView: React.FC<TransfersGuardrailsViewProps> = ({
  session,
  accounts,
  currency,
  lastIdempotencyKey,
  onExecuteTransfer,
  onTestLiveRail,
  latestEvidence,
  onOpenEvidenceReceipt,
}) => {
  const debitableAccounts = useMemo(
    () => accounts.filter((a) => canViewAccount(session, a.id)),
    [accounts, session]
  );

  const [debitAccount, setDebitAccount] = useState(
    () => session.scopedAccountId ?? debitableAccounts[0]?.id ?? 'CUST-BW-001'
  );
  const [creditAccount, setCreditAccount] = useState('SETTLE-SADC-01');
  const [amountInput, setAmountInput] = useState('12500.00');
  const [purpose, setPurpose] = useState('Cross-border clearing settlement (BW -> ZA)');
  const [authorizedBy, setAuthorizedBy] = useState(session.operatorId);
  const [idempotencyKey, setIdempotencyKey] = useState(() => `IDEMP-${Date.now().toString(36).toUpperCase()}`);

  useEffect(() => {
    setAuthorizedBy(session.operatorId);
    if (session.role === SecurityRole.CUSTOMER && session.scopedAccountId) {
      setDebitAccount(session.scopedAccountId);
    }
  }, [session]);

  const canTestLiveRail = hasRolePermission(session, SecurityAction.TEST_LIVE_RAIL);

  const [transferResult, setTransferResult] = useState<{
    status: 'ALLOW' | 'DENY';
    title: string;
    detail: string;
    receiptHash?: string;
  } | null>(null);

  const [railName, setRailName] = useState('EXTERNAL_CARD_RAIL');
  const [railReference, setRailReference] = useState('PAY-LIVE-2026-001');
  const [railResult, setRailResult] = useState<{
    message: string;
    receiptHash?: string;
  } | null>(null);

  const [stepUpConfirmed, setStepUpConfirmed] = useState(false);

  const parsedAmountCents = useMemo(() => {
    try {
      return parseCurrencyToCents(amountInput);
    } catch {
      return 0;
    }
  }, [amountInput]);
  const needsStepUp = requiresStepUpConfirmation(parsedAmountCents);

  const regenerateKey = () => {
    setIdempotencyKey(`IDEMP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`);
  };

  const handleTransferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let cents: number;
    try {
      cents = parseCurrencyToCents(amountInput);
    } catch (err: unknown) {
      setTransferResult({
        status: 'DENY',
        title: 'Validation Error',
        detail: err instanceof Error ? err.message : 'Invalid transfer amount.',
      });
      return;
    }

    if (requiresStepUpConfirmation(cents) && !stepUpConfirmed) {
      setTransferResult({
        status: 'DENY',
        title: 'High-Value Step-Up Attestation Required',
        detail: 'Transfers of 25,000.00 UDF or higher require explicit high-value step-up confirmation.',
      });
      return;
    }

    const res = onExecuteTransfer({
      debitAccount,
      creditAccount,
      amountCents: cents,
      purpose: purpose.trim() || 'Governed ledger transfer',
      authorizedBy,
      idempotencyKey,
      stepUpConfirmed,
    });

    if (res.ok) {
      setTransferResult({
        status: 'ALLOW',
        title: `Transfer Allowed (${res.txId})`,
        detail: `Moved ${formatCents(cents, currency)} from ${debitAccount} to ${creditAccount} with hash-chained receipt.`,
        receiptHash: res.receiptHash,
      });
      setStepUpConfirmed(false);
    } else {
      setTransferResult({
        status: 'DENY',
        title: `Transfer Blocked (${res.errorType})`,
        detail: res.message,
        receiptHash: res.receiptHash,
      });
    }
  };

  const handleLoadSegregationTest = () => {
    setDebitAccount('CUST-BW-001');
    setCreditAccount('CHILD-FUND');
    setAmountInput('5000.00');
    setPurpose('Attempted customer deposit sweep into Children Fund');
    setAuthorizedBy('TREASURY-OFFICER-KM');
    regenerateKey();
    setTransferResult(null);
  };

  const handleLoadValidTest = () => {
    setDebitAccount('CUST-BW-001');
    setCreditAccount('SETTLE-SADC-01');
    setAmountInput('10000.00');
    setPurpose('SADC corridor settlement clearing transfer');
    setAuthorizedBy('TREASURY-OFFICER-KM');
    regenerateKey();
    setTransferResult(null);
  };

  const handleReplayLastKey = () => {
    if (lastIdempotencyKey) {
      setIdempotencyKey(lastIdempotencyKey);
      setTransferResult(null);
    }
  };

  const handleTriggerLiveRail = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onTestLiveRail(railName, railReference.trim() || 'PAY-REF-001', authorizedBy || 'OPERATOR');
    setRailResult({
      message: res.message,
      receiptHash: res.receiptHash,
    });
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Governed Transfers &amp; Rail Guardrails</h1>
        <p className="mt-1 text-sm text-slate-600">
          Every ledger transfer enforces deposit segregation, idempotency replay protection, explicit human authorization, and fail-closed external rail locks.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Transfer Execution Form */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="border-b border-slate-100 pb-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Post Governed Ledger Transfer</h2>
                <p className="text-xs text-slate-500">Test compliant flows or verify fail-closed invariant rejections.</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLoadValidTest}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Preset: Valid Settlement
                </button>
                <button
                  type="button"
                  onClick={handleLoadSegregationTest}
                  className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  Preset: Test Deposit Block
                </button>
              </div>
            </div>
          </div>

          <form onSubmit={handleTransferSubmit} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="debit-account" className="block text-xs font-medium text-slate-700">
                  Debit Account (Source)
                </label>
                <select
                  id="debit-account"
                  value={debitAccount}
                  onChange={(e) => setDebitAccount(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  {debitableAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.id} — {formatCents(acc.balanceCents, currency)} ({acc.kind})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="credit-account" className="block text-xs font-medium text-slate-700">
                  Credit Account (Destination)
                </label>
                <select
                  id="credit-account"
                  value={creditAccount}
                  onChange={(e) => setCreditAccount(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.id} — {acc.label} ({acc.kind})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="transfer-amount" className="block text-xs font-medium text-slate-700">
                  Amount (UDF Base)
                </label>
                <input
                  id="transfer-amount"
                  type="text"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="authorized-by" className="block text-xs font-medium text-slate-700">
                  Human / Governance Authorization ID
                </label>
                <input
                  id="authorized-by"
                  type="text"
                  value={authorizedBy}
                  onChange={(e) => setAuthorizedBy(e.target.value)}
                  placeholder="TREASURY-OFFICER-KM"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="transfer-purpose" className="block text-xs font-medium text-slate-700">
                Transfer Purpose
              </label>
              <input
                id="transfer-purpose"
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="idempotency-key" className="block text-xs font-medium text-slate-700">
                  Idempotency Key
                </label>
                <div className="flex items-center gap-3">
                  {lastIdempotencyKey && (
                    <button
                      type="button"
                      onClick={handleReplayLastKey}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                    >
                      Reuse last key
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={regenerateKey}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>New key</span>
                  </button>
                </div>
              </div>
              <input
                id="idempotency-key"
                type="text"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            {needsStepUp && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>High-Value Step-Up Dual Control (&ge; 25,000.00 UDF)</span>
                </div>
                <label className="mt-2 flex items-start gap-2.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={stepUpConfirmed}
                    onChange={(e) => setStepUpConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    I verify operator clearance ({session.operatorId}) and confirm dual-control execution for this high-value UDF transfer.
                  </span>
                </label>
              </div>
            )}

            {transferResult && (
              <div
                role="status"
                className={`rounded-lg border p-4 text-sm ${
                  transferResult.status === 'ALLOW'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-red-200 bg-red-50 text-red-950'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {transferResult.status === 'ALLOW' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{transferResult.title}</p>
                      {latestEvidence && (
                        <button
                          type="button"
                          onClick={() => onOpenEvidenceReceipt(latestEvidence)}
                          className="inline-flex items-center gap-1 rounded-md border border-current/25 bg-white/80 px-2.5 py-1 text-xs font-medium text-slate-900 hover:bg-white whitespace-nowrap shrink-0"
                        >
                          <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View Official Receipt</span>
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs opacity-90">{transferResult.detail}</p>
                    {transferResult.receiptHash && (
                      <p className="mt-2 truncate font-mono text-xs opacity-80">
                        Receipt SHA-256: {transferResult.receiptHash}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Execute Governed Transfer
              </button>
            </div>
          </form>
        </section>

        {/* Live Payment Rail Guard & Invariants */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">External Live-Rail Guard</h2>
                <p className="text-xs text-slate-500">Fail-closed boundary: external payment rails are disabled.</p>
              </div>
              <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />
            </div>

            {canTestLiveRail ? (
              <form onSubmit={handleTriggerLiveRail} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="rail-select" className="block text-xs font-medium text-slate-700">
                    External Payment Rail
                  </label>
                  <select
                    id="rail-select"
                    value={railName}
                    onChange={(e) => setRailName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    <option value="EXTERNAL_CARD_RAIL">EXTERNAL_CARD_RAIL</option>
                    <option value="SWIFT_LIVE_WIRE">SWIFT_LIVE_WIRE</option>
                    <option value="MOBILE_MONEY_DISPATCH">MOBILE_MONEY_DISPATCH</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="rail-ref" className="block text-xs font-medium text-slate-700">
                    External Reference
                  </label>
                  <input
                    id="rail-ref"
                    type="text"
                    value={railReference}
                    onChange={(e) => setRailReference(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-900 transition-colors hover:bg-red-100 whitespace-nowrap"
                >
                  Test Fail-Closed Live Rail Block
                </button>
              </form>
            ) : (
              <p className="mt-4 text-xs leading-relaxed text-slate-600">
                External payment rail controls are locked and require Treasury Officer or Governance Board clearance.
              </p>
            )}

            {railResult && (
              <div role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                <p className="font-semibold">Decision: HALT (LivePaymentDisabledError)</p>
                <p className="mt-1">{railResult.message}</p>
                {railResult.receiptHash && (
                  <p className="mt-1.5 truncate font-mono opacity-80">Receipt: {railResult.receiptHash}</p>
                )}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Enforced Ledger Invariants</h2>
            <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600">
              <li>
                <span className="font-semibold text-slate-900">01. Deposit Ring-Fencing:</span> Customer deposits can never fund the Children&apos;s Fund or Company Reserve.
              </li>
              <li>
                <span className="font-semibold text-slate-900">02. Revenue-Only Impact:</span> The Children&apos;s Fund accepts credits solely from Operating Revenue or internal reallocations.
              </li>
              <li>
                <span className="font-semibold text-slate-900">03. Idempotency Lock:</span> Replayed keys raise a duplicate rejection without mutating balances.
              </li>
              <li>
                <span className="font-semibold text-slate-900">04. Receipt Chaining:</span> Every ALLOW, DENY, and HALT event seals a SHA-256 link to the prior receipt.
              </li>
            </ol>
            {latestEvidence && (
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
                Latest chain head: <span className="font-mono text-slate-800">#{latestEvidence.seq} · {latestEvidence.entryHash.slice(0, 16)}…</span>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
