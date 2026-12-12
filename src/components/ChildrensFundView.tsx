import React, { useMemo, useState } from 'react';
import { Plus, CheckCircle2, AlertCircle, Lock, Clock, MapPin, ShieldAlert } from 'lucide-react';
import {
  BankAccount,
  ChildAllocationRow,
  ChildBeneficiary,
  CurrencyCode,
  GovernanceDecision,
  formatCents,
  mulDivHalfUp,
  parseCurrencyToCents,
} from '../ledger/governedLedger';
import {
  CORRIDOR_LOCATIONS,
  ChildTransactionRecord,
  isWithinChildCurfew,
} from '../ledger/childrenCurfew';
import { formatCurrentLocalTimeHHmm } from '../ledger/securityMonitor';
import { AuthSession, SecurityAction, hasRolePermission, requiresStepUpConfirmation } from '../ledger/securityPolicy';

interface ChildrensFundViewProps {
  session: AuthSession;
  revenueAccount: BankAccount | undefined;
  childrensFundAccount: BankAccount | undefined;
  companyReserveAccount: BankAccount | undefined;
  childrenList: ChildBeneficiary[];
  allocations: ChildAllocationRow[];
  childTransactions: ChildTransactionRecord[];
  currency: CurrencyCode;
  onRunProfitSplit: (input: {
    fiscalYear: string;
    annualNetProfitCents: number;
    authorizedBy: string;
    stepUpConfirmed: boolean;
  }) => { ok: true; childCents: number; companyCents: number } | { ok: false; message: string };
  onExecuteChildTransaction: (input: {
    childId: string;
    amountCents: number;
    purpose: string;
    localTimeHHmm: string;
    locationId: string;
  }) => {
    ok: boolean;
    decision: GovernanceDecision;
    message: string;
  };
  onToggleChildActive: (childId: string) => void;
  onToggleChildNeeds: (childId: string) => void;
  onAddChild: (child: ChildBeneficiary) => void;
  onSwitchLogin: () => void;
}

export const ChildrensFundView: React.FC<ChildrensFundViewProps> = ({
  session,
  revenueAccount,
  childrensFundAccount,
  companyReserveAccount,
  childrenList,
  allocations,
  childTransactions,
  currency,
  onRunProfitSplit,
  onExecuteChildTransaction,
  onToggleChildActive,
  onToggleChildNeeds,
  onAddChild,
  onSwitchLogin,
}) => {
  const canRunSplit = hasRolePermission(session, SecurityAction.RUN_PROFIT_SPLIT);
  const canManageBeneficiaries = hasRolePermission(session, SecurityAction.MANAGE_BENEFICIARIES);
  const canExecuteChildTx = hasRolePermission(session, SecurityAction.EXECUTE_CHILD_TX);

  const [fiscalYear, setFiscalYear] = useState('FY2026-Q1');
  const [profitInput, setProfitInput] = useState('100000.00');
  const [authorizedBy, setAuthorizedBy] = useState(session.operatorId);
  const [stepUpConfirmed, setStepUpConfirmed] = useState(false);
  const [splitStatus, setSplitStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const [selectedChildId, setSelectedChildId] = useState(childrenList[0]?.childId ?? 'CH-BW-001');
  const [childTxAmount, setChildTxAmount] = useState('250.00');
  const [childTxPurpose, setChildTxPurpose] = useState('School tuition & nutrition stipend');
  const [childTxTime, setChildTxTime] = useState(() => formatCurrentLocalTimeHHmm());
  const [childTxLocationId, setChildTxLocationId] = useState(CORRIDOR_LOCATIONS[0].id);
  const [childTxStatus, setChildTxStatus] = useState<{
    ok: boolean;
    decision: GovernanceDecision;
    message: string;
  } | null>(null);

  const [countryFilter, setCountryFilter] = useState('ALL');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCountry, setNewCountry] = useState('BW');
  const [newProgram, setNewProgram] = useState('');
  const [newNeeds, setNewNeeds] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const fundBalanceCents = childrensFundAccount?.balanceCents ?? 0;
  const universalPoolCents = mulDivHalfUp(fundBalanceCents, 6000, 10000);
  const needsPoolCents = fundBalanceCents - universalPoolCents;

  const previewProfitCents = useMemo(() => {
    try {
      return parseCurrencyToCents(profitInput);
    } catch {
      return 0;
    }
  }, [profitInput]);

  const previewChildCents = mulDivHalfUp(previewProfitCents, 7500, 10000);
  const previewReserveCents = previewProfitCents - previewChildCents;

  const countries = useMemo(() => {
    const set = new Set(childrenList.map((c) => c.countryCode));
    return ['ALL', ...Array.from(set).sort()];
  }, [childrenList]);

  const allocationById = useMemo(
    () => new Map(allocations.map((row) => [row.childId, row])),
    [allocations]
  );

  const filteredChildren = useMemo(() => {
    return childrenList.filter((c) => (countryFilter === 'ALL' ? true : c.countryCode === countryFilter));
  }, [childrenList, countryFilter]);

  const totalAllocatedCents = useMemo(
    () => allocations.reduce((sum, r) => sum + r.totalCents, 0),
    [allocations]
  );

  const handleRunSplit = (e: React.FormEvent) => {
    e.preventDefault();
    setSplitStatus(null);
    let cents: number;
    try {
      cents = parseCurrencyToCents(profitInput);
    } catch (err: unknown) {
      setSplitStatus({ ok: false, message: err instanceof Error ? err.message : 'Invalid profit amount.' });
      return;
    }

    if (requiresStepUpConfirmation(cents) && !stepUpConfirmed) {
      setSplitStatus({
        ok: false,
        message: 'Allocations of 25,000.00 UDF or higher require explicit high-value step-up confirmation.',
      });
      return;
    }

    const res = onRunProfitSplit({
      fiscalYear: fiscalYear.trim(),
      annualNetProfitCents: cents,
      authorizedBy: authorizedBy.trim(),
      stepUpConfirmed,
    });

    if (res.ok) {
      setSplitStatus({
        ok: true,
        message: `Allocated ${formatCents(res.childCents, currency)} (75%) to Children's Fund and ${formatCents(
          res.companyCents,
          currency
        )} (25%) to Company Reserve.`,
      });
      setStepUpConfirmed(false);
    } else {
      setSplitStatus({ ok: false, message: res.message });
    }
  };

  const handleAddChildSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    if (!newName.trim() || !newProgram.trim()) {
      setAddError('Full name and program title are required.');
      return;
    }
    const id = `CH-${newCountry}-${String(childrenList.length + 1).padStart(3, '0')}`;
    onAddChild({
      childId: id,
      fullName: newName.trim(),
      countryCode: newCountry,
      program: newProgram.trim(),
      hasAdditionalNeeds: newNeeds,
      active: true,
    });
    setNewName('');
    setNewProgram('');
    setNewNeeds(false);
    setShowAddForm(false);
  };

  const curfewActive = isWithinChildCurfew(childTxTime);

  const handleChildTxSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setChildTxStatus(null);
    let cents: number;
    try {
      cents = parseCurrencyToCents(childTxAmount);
    } catch (err: unknown) {
      setChildTxStatus({
        ok: false,
        decision: GovernanceDecision.DENY,
        message: err instanceof Error ? err.message : 'Enter a valid UDF disbursement amount.',
      });
      return;
    }

    const res = onExecuteChildTransaction({
      childId: selectedChildId,
      amountCents: cents,
      purpose: childTxPurpose.trim() || 'Child beneficiary education & nutrition support',
      localTimeHHmm: childTxTime.trim(),
      locationId: childTxLocationId,
    });
    setChildTxStatus(res);
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Children&apos;s Fund (75/25 Split &amp; 60/40 Distribution)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          75% of annual operating net profit funds universal Pan-African child allocations (60%) and additional-needs support (40%).
        </p>
      </div>

      {/* Top Split & Pool Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="border-b border-slate-100 pb-4">
            <h2 className="text-base font-semibold text-slate-900">Execute 75 / 25 Net Profit Allocation</h2>
            <p className="text-xs text-slate-500">
              Available Operating Revenue ({revenueAccount?.id ?? 'REV-2026'}):{' '}
              <span className="font-mono font-medium text-slate-900 tabular-nums">
                {formatCents(revenueAccount?.balanceCents ?? 0, currency)}
              </span>
            </p>
          </div>

          {!canRunSplit ? (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5">
              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-700" aria-hidden="true" />
                <div className="flex-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Governance Board Clearance Required
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Allocating 75% / 25% annual operating net profit requires Tier 3 Governance Board clearance. You can inspect the current distribution below or switch security login.
                  </p>
                  <button
                    type="button"
                    onClick={onSwitchLogin}
                    className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Switch Security Login
                  </button>
                </div>
              </div>
            </div>
          ) : (
          <form onSubmit={handleRunSplit} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="fiscal-year" className="block text-xs font-medium text-slate-700">
                  Fiscal Period Key
                </label>
                <input
                  id="fiscal-year"
                  type="text"
                  value={fiscalYear}
                  onChange={(e) => setFiscalYear(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="profit-amount" className="block text-xs font-medium text-slate-700">
                  Net Profit (UDF Base)
                </label>
                <input
                  id="profit-amount"
                  type="text"
                  value={profitInput}
                  onChange={(e) => setProfitInput(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="board-auth" className="block text-xs font-medium text-slate-700">
                  Board Authorization
                </label>
                <input
                  id="board-auth"
                  type="text"
                  value={authorizedBy}
                  onChange={(e) => setAuthorizedBy(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">75% to Children&apos;s Fund</p>
                <p className="mt-1 font-mono text-lg font-semibold text-emerald-800 tabular-nums">
                  {formatCents(previewChildCents, currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">25% to Company Reserve</p>
                <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {formatCents(previewReserveCents, currency)}
                </p>
              </div>
            </div>

            {splitStatus && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border p-3.5 text-sm ${
                  splitStatus.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-red-200 bg-red-50 text-red-950'
                }`}
              >
                {splitStatus.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                )}
                <span>{splitStatus.message}</span>
              </div>
            )}

            {requiresStepUpConfirmation(previewProfitCents) && (
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={stepUpConfirmed}
                  onChange={(e) => setStepUpConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  Confirm Governance Board step-up authorization ({session.operatorId}) for high-value profit allocation (&ge; 25,000.00 UDF).
                </span>
              </label>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-900 whitespace-nowrap shrink-0"
              >
                Run 75/25 Profit Allocation
              </button>
            </div>
          </form>
          )}
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Current Fund Balances &amp; 60/40 Split</h2>
            <p className="mt-1 text-xs text-slate-500">Exact cent distribution across active registered beneficiaries.</p>

            <div className="mt-5 space-y-4">
              <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
                <span className="text-sm text-slate-600">Total Children&apos;s Fund</span>
                <span className="font-mono text-lg font-semibold text-emerald-800 tabular-nums">
                  {formatCents(fundBalanceCents, currency)}
                </span>
              </div>
              <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
                <span className="text-sm text-slate-600">Universal Pool (60%)</span>
                <span className="font-mono text-sm font-medium text-slate-900 tabular-nums">
                  {formatCents(universalPoolCents, currency)}
                </span>
              </div>
              <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
                <span className="text-sm text-slate-600">Additional Needs Pool (40%)</span>
                <span className="font-mono text-sm font-medium text-slate-900 tabular-nums">
                  {formatCents(needsPoolCents, currency)}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-slate-600">Company Reserve (25% share)</span>
                <span className="font-mono text-sm font-medium text-slate-900 tabular-nums">
                  {formatCents(companyReserveAccount?.balanceCents ?? 0, currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600">
            Reconciliation Check:{' '}
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {formatCents(totalAllocatedCents, currency)} == {formatCents(fundBalanceCents, currency)}
            </span>
          </div>
        </section>
      </div>

      {/* Child Beneficiary Transaction Desk (Time, Location & 21:00–05:30 Curfew) */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Child Beneficiary Transaction Desk (Time, Location &amp; 21:00–05:30 Curfew)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Every child disbursement logs local corridor time and GPS coordinates. Transactions between{' '}
              <span className="font-mono font-semibold text-slate-900">21:00 and 05:30</span> or outside the beneficiary&apos;s country corridor are blocked fail-closed.
            </p>
          </div>
          <div className="font-mono text-xs font-semibold whitespace-nowrap shrink-0">
            {curfewActive ? (
              <span className="inline-flex items-center gap-1.5 text-red-700">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>Curfew Active (21:00–05:30 Blocked)</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-800">
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>Daytime Window Permitted (05:30–20:59)</span>
              </span>
            )}
          </div>
        </div>

        <div className="p-5">
          {!canExecuteChildTx ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              Your active login cannot initiate Children&apos;s Fund disbursements. Use Demo User, Treasury Officer, or Governance Board to test Time, Location &amp; Curfew enforcement.
            </div>
          ) : (
            <form onSubmit={handleChildTxSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label htmlFor="child-tx-beneficiary" className="block text-xs font-medium text-slate-700">
                    Child Beneficiary
                  </label>
                  <select
                    id="child-tx-beneficiary"
                    value={selectedChildId}
                    onChange={(e) => setSelectedChildId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {childrenList.map((child) => (
                      <option key={child.childId} value={child.childId}>
                        {child.fullName} ({child.childId} · {child.countryCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="child-tx-location" className="block text-xs font-medium text-slate-700">
                    Corridor Location &amp; GPS Coords
                  </label>
                  <select
                    id="child-tx-location"
                    value={childTxLocationId}
                    onChange={(e) => setChildTxLocationId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {CORRIDOR_LOCATIONS.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.city}, {loc.countryCode} ({loc.latitude.toFixed(2)}, {loc.longitude.toFixed(2)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="child-tx-time" className="block text-xs font-medium text-slate-700">
                    Local Corridor Time (24h · Curfew 21:00–05:30)
                  </label>
                  <input
                    id="child-tx-time"
                    type="time"
                    value={childTxTime}
                    onChange={(e) => setChildTxTime(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setChildTxTime(formatCurrentLocalTimeHHmm())}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:bg-slate-50"
                    >
                      Now (Live)
                    </button>
                    <button
                      type="button"
                      onClick={() => setChildTxTime('10:30')}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-900 hover:bg-emerald-100"
                    >
                      Day 10:30
                    </button>
                    <button
                      type="button"
                      onClick={() => setChildTxTime('21:30')}
                      className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-900 hover:bg-red-100"
                    >
                      Curfew 21:30
                    </button>
                    <button
                      type="button"
                      onClick={() => setChildTxTime('04:45')}
                      className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-900 hover:bg-red-100"
                    >
                      Night 04:45
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="child-tx-amount" className="block text-xs font-medium text-slate-700">
                    Disbursement Amount ({currency})
                  </label>
                  <input
                    id="child-tx-amount"
                    type="text"
                    value={childTxAmount}
                    onChange={(e) => setChildTxAmount(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label htmlFor="child-tx-purpose" className="block text-xs font-medium text-slate-700">
                    Disbursement Purpose
                  </label>
                  <input
                    id="child-tx-purpose"
                    type="text"
                    value={childTxPurpose}
                    onChange={(e) => setChildTxPurpose(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Execute Child Transaction
                </button>
              </div>

              {childTxStatus && (
                <div
                  role="status"
                  className={`flex items-start gap-2 rounded-lg border p-3.5 text-xs ${
                    childTxStatus.decision === GovernanceDecision.ALLOW
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : childTxStatus.decision === GovernanceDecision.HALT
                        ? 'border-red-200 bg-red-50 text-red-950'
                        : 'border-amber-200 bg-amber-50 text-amber-950'
                  }`}
                >
                  {childTxStatus.decision === GovernanceDecision.ALLOW ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  )}
                  <div>
                    <p className="font-mono font-semibold">{childTxStatus.decision}</p>
                    <p className="mt-0.5">{childTxStatus.message}</p>
                  </div>
                </div>
              )}
            </form>
          )}
        </div>

        <div className="overflow-x-auto border-t border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="px-4 py-3">TX ID</th>
                <th className="px-4 py-3">Beneficiary</th>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Location &amp; Coordinates</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Decision &amp; Guardrail Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {childTransactions.map((tx) => (
                <tr key={tx.txId} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">{tx.txId}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="font-medium text-slate-900">{tx.childName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{tx.childId}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {tx.localTimeHHmm}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center gap-1 font-medium text-slate-800">
                      <MapPin className="h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
                      <span>{tx.locationLabel}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{tx.coordinates}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCents(tx.amountCents, currency)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`font-mono font-semibold ${
                        tx.decision === GovernanceDecision.ALLOW
                          ? 'text-emerald-700'
                          : tx.decision === GovernanceDecision.HALT
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {tx.decision}
                    </span>
                    <div className="mt-0.5 text-slate-700">{tx.reason}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Beneficiary Registry & Distribution Table */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-4 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Pan-African Child Beneficiary Registry</h2>
            <p className="text-xs text-slate-500">
              {allocations.length} active beneficiaries · Rounding remainders reconcile onto the first active beneficiary.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {countries.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setCountryFilter(code)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    countryFilter === code ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {code === 'ALL' ? 'All Countries' : code}
                </button>
              ))}
            </div>
            {canManageBeneficiaries && (
              <button
                type="button"
                onClick={() => setShowAddForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Beneficiary</span>
              </button>
            )}
          </div>
        </div>

        {canManageBeneficiaries && showAddForm && (
          <form onSubmit={handleAddChildSubmit} className="border-b border-slate-200 bg-slate-50/70 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="child-name" className="block text-xs font-medium text-slate-700">
                  Beneficiary Name
                </label>
                <input
                  id="child-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Tshepo Molefe"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="child-country" className="block text-xs font-medium text-slate-700">
                  Country Code
                </label>
                <select
                  id="child-country"
                  value={newCountry}
                  onChange={(e) => setNewCountry(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="BW">BW — Botswana</option>
                  <option value="ZA">ZA — South Africa</option>
                  <option value="KE">KE — Kenya</option>
                  <option value="NG">NG — Nigeria</option>
                  <option value="GH">GH — Ghana</option>
                  <option value="RW">RW — Rwanda</option>
                  <option value="TZ">TZ — Tanzania</option>
                </select>
              </div>
              <div>
                <label htmlFor="child-program" className="block text-xs font-medium text-slate-700">
                  Program / Support Track
                </label>
                <input
                  id="child-program"
                  type="text"
                  value={newProgram}
                  onChange={(e) => setNewProgram(e.target.value)}
                  placeholder="Primary STEM & Nutrition"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div className="flex items-end gap-3">
                <label className="flex items-center gap-2 pb-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={newNeeds}
                    onChange={(e) => setNewNeeds(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>Additional needs support</span>
                </label>
                <button
                  type="submit"
                  className="ml-auto rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Save Beneficiary
                </button>
              </div>
            </div>
            {addError && <p className="mt-2 text-xs text-red-700">{addError}</p>}
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Beneficiary</th>
                <th className="px-5 py-3">Program</th>
                <th className="px-5 py-3">Eligibility &amp; Needs</th>
                <th className="px-5 py-3 text-right">Universal (60%)</th>
                <th className="px-5 py-3 text-right">Needs (40%)</th>
                <th className="px-5 py-3 text-right">Total Share ({currency})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredChildren.map((child) => {
                const row = allocationById.get(child.childId);
                return (
                  <tr key={child.childId} className={`hover:bg-slate-50/70 ${!child.active ? 'opacity-55' : ''}`}>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{child.fullName}</div>
                      <div className="font-mono text-xs text-slate-500">
                        {child.childId} · {child.countryCode}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-slate-700">{child.program}</td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      {canManageBeneficiaries ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onToggleChildActive(child.childId)}
                            aria-label={`Toggle active status for ${child.fullName}`}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                              child.active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {child.active ? 'Active' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleChildNeeds(child.childId)}
                            aria-label={`Toggle additional needs for ${child.fullName}`}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                              child.hasAdditionalNeeds
                                ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {child.hasAdditionalNeeds ? 'Additional Needs' : 'Standard'}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-600">
                          <span className={child.active ? 'font-medium text-emerald-800' : 'text-slate-500'}>
                            {child.active ? 'Active' : 'Paused'}
                          </span>
                          {' · '}
                          <span className={child.hasAdditionalNeeds ? 'font-medium text-amber-900' : 'text-slate-600'}>
                            {child.hasAdditionalNeeds ? 'Additional Needs' : 'Standard'}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {row ? formatCents(row.universalCents + row.remainderCents, currency) : formatCents(0, currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {row ? formatCents(row.additionalNeedsCents, currency) : formatCents(0, currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {row ? formatCents(row.totalCents, currency) : formatCents(0, currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
