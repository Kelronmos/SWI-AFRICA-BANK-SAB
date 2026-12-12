import React, { useEffect, useMemo, useState } from 'react';
import { Search, Plus, ArrowUpRight, ShieldCheck, Receipt } from 'lucide-react';
import {
  AccountKind,
  BankAccount,
  CurrencyCode,
  EvidenceEntry,
  GovernanceDecision,
  LedgerEntry,
  formatCents,
  parseCurrencyToCents,
  verifyEvidenceChain,
} from '../ledger/governedLedger';
import { AuthSession, SecurityRole, canViewAccount } from '../ledger/securityPolicy';

interface OverviewViewProps {
  session: AuthSession;
  accounts: BankAccount[];
  entries: LedgerEntry[];
  evidenceLog: EvidenceEntry[];
  currency: CurrencyCode;
  onNavigate: (
    tab:
      | 'overview'
      | 'bank-office'
      | 'help-desk'
      | 'transfers'
      | 'childrens-fund'
      | 'evidence'
      | 'advisor'
      | 'investor'
  ) => void;
  onDepositToAccount: (accountId: string, amountCents: number, authorizedBy: string, note: string) => void;
  onOpenReceipt: (entry: LedgerEntry) => void;
}

const KIND_LABELS: Record<AccountKind, string> = {
  [AccountKind.CUSTOMER_DEPOSIT]: 'Customer Deposit',
  [AccountKind.OPERATING_REVENUE]: 'Operating Revenue',
  [AccountKind.OPERATING_EXPENSE]: 'Operating Expense',
  [AccountKind.COMPANY_RESERVE]: 'Company Reserve',
  [AccountKind.CHILDRENS_FUND]: "Children's Fund",
  [AccountKind.SETTLEMENT_CLEARING]: 'Settlement Clearing',
};

type AccountFilter = 'ALL' | 'DEPOSIT' | 'REVENUE_OPS' | 'IMPACT_RESERVE' | 'CLEARING';

export const OverviewView: React.FC<OverviewViewProps> = ({
  session,
  accounts,
  entries,
  evidenceLog,
  currency,
  onNavigate,
  onDepositToAccount,
  onOpenReceipt,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<AccountFilter>('ALL');
  const [showDepositForm, setShowDepositForm] = useState(false);

  const visibleAccounts = useMemo(
    () => accounts.filter((a) => canViewAccount(session, a.id)),
    [accounts, session]
  );

  const depositAccounts = useMemo(
    () =>
      visibleAccounts.filter(
        (a) => a.kind === AccountKind.CUSTOMER_DEPOSIT || a.kind === AccountKind.OPERATING_REVENUE
      ),
    [visibleAccounts]
  );

  const [depositAccountId, setDepositAccountId] = useState(
    () => depositAccounts[0]?.id ?? 'CUST-BW-001'
  );
  const [depositAmount, setDepositAmount] = useState('15000.00');
  const [depositAuth, setDepositAuth] = useState(session.operatorId);
  const [depositNote, setDepositNote] = useState('Inbound SME liquidity deposit');
  const [depositError, setDepositError] = useState<string | null>(null);
  const [depositSuccess, setDepositSuccess] = useState<string | null>(null);

  useEffect(() => {
    setDepositAuth(session.operatorId);
    if (depositAccounts.length > 0 && !depositAccounts.some((a) => a.id === depositAccountId)) {
      setDepositAccountId(depositAccounts[0].id);
    }
  }, [session, depositAccounts, depositAccountId]);

  const totals = useMemo(() => {
    let customerDeposits = 0;
    let childrensFund = 0;
    let operatingRevenue = 0;
    let companyReserve = 0;
    let totalLedger = 0;

    for (const acc of visibleAccounts) {
      totalLedger += acc.balanceCents;
      if (acc.kind === AccountKind.CUSTOMER_DEPOSIT) customerDeposits += acc.balanceCents;
    }

    for (const acc of accounts) {
      if (acc.kind === AccountKind.CHILDRENS_FUND) childrensFund += acc.balanceCents;
      if (acc.kind === AccountKind.OPERATING_REVENUE) operatingRevenue += acc.balanceCents;
      if (acc.kind === AccountKind.COMPANY_RESERVE) companyReserve += acc.balanceCents;
    }

    const chainCheck = verifyEvidenceChain(evidenceLog);
    const blockedCount = evidenceLog.filter(
      (e) => e.decision === GovernanceDecision.DENY || e.decision === GovernanceDecision.HALT
    ).length;

    return {
      customerDeposits,
      childrensFund,
      operatingRevenue,
      companyReserve,
      totalLedger,
      chainValid: chainCheck.valid,
      blockedCount,
    };
  }, [accounts, visibleAccounts, evidenceLog]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleAccounts.filter((acc) => {
      if (filter === 'DEPOSIT' && acc.kind !== AccountKind.CUSTOMER_DEPOSIT) return false;
      if (
        filter === 'REVENUE_OPS' &&
        acc.kind !== AccountKind.OPERATING_REVENUE &&
        acc.kind !== AccountKind.OPERATING_EXPENSE
      ) {
        return false;
      }
      if (
        filter === 'IMPACT_RESERVE' &&
        acc.kind !== AccountKind.CHILDRENS_FUND &&
        acc.kind !== AccountKind.COMPANY_RESERVE
      ) {
        return false;
      }
      if (filter === 'CLEARING' && acc.kind !== AccountKind.SETTLEMENT_CLEARING) return false;

      if (!q) return true;
      return (
        acc.id.toLowerCase().includes(q) ||
        acc.label.toLowerCase().includes(q) ||
        acc.corridor.toLowerCase().includes(q) ||
        KIND_LABELS[acc.kind].toLowerCase().includes(q)
      );
    });
  }, [visibleAccounts, filter, search]);

  const recentEntries = useMemo(() => {
    const scoped =
      session.role === SecurityRole.CUSTOMER && session.scopedAccountId
        ? entries.filter(
            (e) =>
              e.debitAccount === session.scopedAccountId ||
              e.creditAccount === session.scopedAccountId
          )
        : entries;
    return [...scoped].reverse().slice(0, 6);
  }, [entries, session]);

  const handleDepositSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDepositError(null);
    setDepositSuccess(null);
    try {
      const cents = parseCurrencyToCents(depositAmount);
      if (cents <= 0) {
        setDepositError('Deposit amount must be greater than zero.');
        return;
      }
      if (!depositAuth.trim()) {
        setDepositError('Authorization identifier is required.');
        return;
      }
      onDepositToAccount(depositAccountId, cents, depositAuth.trim(), depositNote.trim() || 'Governed funding entry');
      setDepositSuccess(`Recorded ${formatCents(cents, CurrencyCode.UDF)} into ${depositAccountId}.`);
      setShowDepositForm(false);
    } catch (err: unknown) {
      setDepositError(err instanceof Error ? err.message : 'Unable to record deposit.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Intro & Actions Strip */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Treasury & Segregated Accounts</h1>
          <p className="mt-1 text-sm text-slate-600">
            Exact-cent ledger separating customer deposits from operating revenue, 25% reserve, and the 75% Children&apos;s Fund.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setShowDepositForm((prev) => !prev);
              setDepositError(null);
              setDepositSuccess(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Record Deposit</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('transfers')}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <span>New Transfer</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {depositSuccess && (
        <div
          role="status"
          className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <span>{depositSuccess}</span>
          <button
            type="button"
            onClick={() => setDepositSuccess(null)}
            className="text-xs font-medium text-emerald-800 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {showDepositForm && (
        <form
          onSubmit={handleDepositSubmit}
          className="rounded-xl border border-slate-200 bg-white p-6"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Record Segregated Deposit / Revenue Credit</h2>
              <p className="text-xs text-slate-500">
                Credits a customer deposit wallet or operating revenue pool with an explicit authorization receipt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDepositForm(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="deposit-account" className="block text-xs font-medium text-slate-700">
                Target Account
              </label>
              <select
                id="deposit-account"
                value={depositAccountId}
                onChange={(e) => setDepositAccountId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {depositAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.id} ({KIND_LABELS[acc.kind]})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="deposit-amount" className="block text-xs font-medium text-slate-700">
                Amount (UDF Base)
              </label>
              <input
                id="deposit-amount"
                type="text"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
                placeholder="15000.00"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="deposit-auth" className="block text-xs font-medium text-slate-700">
                Authorized By
              </label>
              <input
                id="deposit-auth"
                type="text"
                value={depositAuth}
                onChange={(e) => setDepositAuth(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="deposit-note" className="block text-xs font-medium text-slate-700">
                Purpose Note
              </label>
              <input
                id="deposit-note"
                type="text"
                value={depositNote}
                onChange={(e) => setDepositNote(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
          {depositError && <p className="mt-3 text-sm text-red-700">{depositError}</p>}
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-900 whitespace-nowrap shrink-0"
            >
              Commit Deposit Entry
            </button>
          </div>
        </form>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Customer Deposits (Protected)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatCents(totals.customerDeposits, currency)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">Ring-fenced from Fund &amp; Reserve</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Children&apos;s Fund Pool (75%)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-emerald-800 tabular-nums">
            {formatCents(totals.childrensFund, currency)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">Funded solely by Operating Revenue</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Unallocated Revenue &amp; Reserve</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatCents(totals.operatingRevenue + totals.companyReserve, currency)}
          </p>
          <p className="mt-1.5 font-mono text-xs text-slate-500 tabular-nums">
            Rev {formatCents(totals.operatingRevenue, currency)} · Res {formatCents(totals.companyReserve, currency)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Evidence Receipts</p>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {evidenceLog.length}
            </p>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {totals.chainValid ? 'Chain Verified' : 'Chain Error'}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-xs text-slate-500 tabular-nums">
            {totals.blockedCount} fail-closed blocks · Live rails off
          </p>
        </div>
      </div>

      {/* Segregated Accounts Table */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-4 border-b border-slate-200 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Segregated Ledger Accounts</h2>
            <p className="text-xs text-slate-500">
              Total Reconciled Balance: <span className="font-mono font-medium text-slate-800 tabular-nums">{formatCents(totals.totalLedger, currency)}</span>
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'DEPOSIT', label: 'Deposits' },
                  { id: 'REVENUE_OPS', label: 'Revenue & Ops' },
                  { id: 'IMPACT_RESERVE', label: "Children & Reserve" },
                  { id: 'CLEARING', label: 'Clearing' },
                ] as { id: AccountFilter; label: string }[]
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
                placeholder="Filter accounts..."
                aria-label="Filter accounts"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none sm:w-56"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Account ID</th>
                <th className="px-5 py-3">Account Name &amp; Corridor</th>
                <th className="px-5 py-3">Segregation Class</th>
                <th className="px-5 py-3 text-right">Balance ({currency})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-500">
                    No ledger accounts match your current filter.{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('ALL');
                        setSearch('');
                      }}
                      className="font-medium text-slate-900 underline"
                    >
                      Reset filters
                    </button>
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => (
                  <tr key={acc.id} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {acc.id}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900">{acc.label}</div>
                      <div className="text-xs text-slate-500">{acc.corridor}</div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                      {KIND_LABELS[acc.kind]}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCents(acc.balanceCents, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent Governed Transfers */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recent Governed Transfers</h2>
            <p className="text-xs text-slate-500">Every entry includes an idempotency key and governance authorization ID.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('evidence')}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 underline whitespace-nowrap shrink-0"
          >
            View full evidence chain
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Transaction</th>
                <th className="px-5 py-3">Flow</th>
                <th className="px-5 py-3">Purpose &amp; Authorization</th>
                <th className="px-5 py-3 text-right">Amount ({currency})</th>
                <th className="px-5 py-3 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-slate-500">
                    No ledger entries recorded yet.
                  </td>
                </tr>
              ) : (
                recentEntries.map((entry) => (
                  <tr key={entry.txId} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="font-mono text-xs font-medium text-slate-900">{entry.txId}</div>
                      <div className="font-mono text-xs text-slate-500">{entry.idempotencyKey}</div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {entry.debitAccount} → {entry.creditAccount}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="text-sm text-slate-900">{entry.purpose}</div>
                      <div className="text-xs text-slate-500">
                        Authorized by {entry.authorizedBy} · {new Date(entry.recordedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCents(entry.amountCents, currency)}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenReceipt(entry)}
                        aria-label={`View official receipt for ${entry.txId}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-950"
                      >
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Receipt</span>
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
