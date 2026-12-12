import React, { useState } from 'react';
import { Send, Sparkles, AlertCircle, Lock } from 'lucide-react';
import {
  BankAccount,
  ChildAllocationRow,
  CurrencyCode,
  EvidenceEntry,
  LedgerEntry,
  formatCents,
  verifyEvidenceChain,
} from '../ledger/governedLedger';
import { AuthSession, ROLE_PROFILES, SecurityAction, hasRolePermission } from '../ledger/securityPolicy';

interface TreasuryAdvisorViewProps {
  session: AuthSession;
  authToken: string;
  accounts: BankAccount[];
  entries: LedgerEntry[];
  evidenceLog: EvidenceEntry[];
  allocations: ChildAllocationRow[];
  currency: CurrencyCode;
  onSwitchLogin: () => void;
}

interface GeminiAnalysisResult {
  summary: string;
  complianceStatus: string;
  childFundInsight: string;
  recommendedActions: string[];
}

interface AdvisorHistoryItem {
  id: string;
  question: string;
  model: string;
  analysis: GeminiAnalysisResult;
  timestamp: string;
}

const QUICK_PROMPTS = [
  'Audit our current deposit segregation compliance and summarize any blocked attempts.',
  "Summarize the Children's Fund impact across African countries under the 60/40 distribution.",
  'How much Operating Revenue remains unallocated, and what would a 75/25 split yield?',
  'Explain how our hash-chained evidence log and live-rail guard protect depositor balances.',
];

export const TreasuryAdvisorView: React.FC<TreasuryAdvisorViewProps> = ({
  session,
  authToken,
  accounts,
  entries,
  evidenceLog,
  allocations,
  currency,
  onSwitchLogin,
}) => {
  const canQueryAdvisor = hasRolePermission(session, SecurityAction.QUERY_AI_ADVISOR);

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<AdvisorHistoryItem[]>([]);

  const buildLedgerSummaryPayload = () => {
    const chain = verifyEvidenceChain(evidenceLog);
    return {
      displayCurrency: currency,
      livePaymentsEnabled: false,
      evidenceChainValid: chain.valid,
      evidenceReceiptCount: evidenceLog.length,
      accounts: accounts.map((a) => ({
        id: a.id,
        label: a.label,
        kind: a.kind,
        corridor: a.corridor,
        balanceUSD: formatCents(a.balanceCents, CurrencyCode.USD),
        balanceCents: a.balanceCents,
      })),
      recentTransactions: entries.slice(-8).map((e) => ({
        txId: e.txId,
        debitAccount: e.debitAccount,
        creditAccount: e.creditAccount,
        amountUSD: formatCents(e.amountCents, CurrencyCode.USD),
        purpose: e.purpose,
        authorizedBy: e.authorizedBy,
      })),
      recentGovernanceEvents: evidenceLog.slice(-10).map((ev) => ({
        seq: ev.seq,
        decision: ev.decision,
        action: ev.action,
        reason: ev.reason,
        authorizedBy: ev.authorizedBy,
      })),
      childBeneficiarySummary: {
        activeCount: allocations.length,
        byCountry: allocations.reduce<Record<string, { count: number; totalUSD: string }>>((acc, row) => {
          const existing = acc[row.countryCode];
          const prevCents = existing
            ? Number(existing.totalUSD.replace(/[$,]/g, '')) * 100
            : 0;
          const nextCents = Math.round(prevCents) + row.totalCents;
          acc[row.countryCode] = {
            count: (existing?.count ?? 0) + 1,
            totalUSD: formatCents(nextCents, CurrencyCode.USD),
          };
          return acc;
        }, {}),
      },
    };
  };

  const runAnalysis = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) {
      setError('Enter a treasury or governance question first.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/gemini/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          question: trimmed,
          ledgerSummary: buildLedgerSummaryPayload(),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || `Request failed with status ${response.status}`);
      }

      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          question: trimmed,
          model: data.model ?? 'gemini-4-hydrogen',
          analysis: data.analysis,
          timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        },
        ...prev,
      ]);
      setQuestion('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to complete Gemini treasury analysis.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnalysis(question);
  };

  if (!canQueryAdvisor) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Treasury &amp; Governance AI Advisor</h1>
          <p className="mt-1 text-sm text-slate-600">
            Server-side Gemini intelligence grounded in your live SWI AFRICA BANK SAB ledger balances, segregation rules, and child impact allocations.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-700" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Treasury or Governance Clearance Required</h2>
              <p className="mt-1 text-sm text-slate-600">
                Your current login ({ROLE_PROFILES[session.role].title}) cannot query bank-wide treasury audits. Sign in as a Treasury Officer or Governance Board member to use the AI Advisor.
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
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Treasury &amp; Governance AI Advisor</h1>
        <p className="mt-1 text-sm text-slate-600">
          Server-side Gemini intelligence grounded in your live SWI AFRICA BANK SAB ledger balances, segregation rules, and child impact allocations.
        </p>
      </div>

      {/* Query Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <form onSubmit={handleSubmit} className="space-y-4">
          <label htmlFor="advisor-question" className="block text-sm font-semibold text-slate-900">
            Ask the Treasury Analyst
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="advisor-question"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Audit our deposit segregation and summarize Children's Fund impact..."
              className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>{loading ? 'Analyzing…' : 'Analyze Ledger'}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                disabled={loading}
                onClick={() => void runAnalysis(qp)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
              >
                {qp}
              </button>
            ))}
          </div>
        </form>

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Loading Skeleton */}
      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-6" aria-busy="true">
          <div className="h-4 w-48 animate-pulse rounded bg-slate-200" />
          <div className="mt-4 space-y-2.5">
            <div className="h-3.5 w-full animate-pulse rounded bg-slate-100" />
            <div className="h-3.5 w-5/6 animate-pulse rounded bg-slate-100" />
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      )}

      {/* Results History */}
      {history.length === 0 && !loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <Sparkles className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">Ready for Live Ledger Analysis</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Ask a question above or choose a quick briefing prompt to inspect real segregation compliance, profit split projections, and country-level child allocations.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {history.map((item) => (
            <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
                <h2 className="text-base font-semibold text-slate-900">{item.question}</h2>
                <span className="font-mono text-xs text-slate-500">
                  {item.model} · {item.timestamp}
                </span>
              </div>

              <div className="mt-4 space-y-5 text-sm">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Executive Summary</h3>
                  <p className="mt-1.5 leading-relaxed text-slate-800">{item.analysis.summary}</p>
                </div>

                <div className="grid grid-cols-1 gap-5 border-t border-slate-100 pt-4 md:grid-cols-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Compliance &amp; Segregation Status
                    </h3>
                    <p className="mt-1.5 leading-relaxed text-slate-700">{item.analysis.complianceStatus}</p>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Children&apos;s Fund (75/25 &amp; 60/40) Insight
                    </h3>
                    <p className="mt-1.5 leading-relaxed text-slate-700">{item.analysis.childFundInsight}</p>
                  </div>
                </div>

                {item.analysis.recommendedActions?.length > 0 && (
                  <div className="border-t border-slate-100 pt-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Recommended Governance Actions
                    </h3>
                    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-slate-700">
                      {item.analysis.recommendedActions.map((act, idx) => (
                        <li key={idx}>{act}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
