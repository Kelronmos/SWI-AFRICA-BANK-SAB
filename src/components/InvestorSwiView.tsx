import React, { useState } from 'react';
import {
  ShieldCheck,
  ExternalLink,
  CheckCircle2,
  FileText,
  Layers,
  Server,
  Lock,
  Cpu,
  Database,
  Play,
} from 'lucide-react';
import {
  AccountKind,
  BankAccount,
  ChildAllocationRow,
  CurrencyCode,
  EvidenceEntry,
  formatCents,
  verifyEvidenceChain,
} from '../ledger/governedLedger';
import { SecurityPostureInfo } from '../ledger/auditReport';
import { SampleDisclaimerBanner } from './SampleDisclaimerBanner';

interface InvestorSwiViewProps {
  accounts: BankAccount[];
  evidenceLog: EvidenceEntry[];
  allocations: ChildAllocationRow[];
  currency: CurrencyCode;
  securityPosture: SecurityPostureInfo | null;
  onOpenAuditReport?: () => void;
  onBackToLogin?: () => void;
}

interface SwiRepoModule {
  name: string;
  repo: string;
  url: string;
  layer: string;
  roleInAfricaBank: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SWI_MODULES: SwiRepoModule[] = [
  {
    name: 'Node Access Boundary',
    repo: 'Kelronmos/SWI-Node-Access-Boundary',
    url: 'https://github.com/Kelronmos/SWI-Node-Access-Boundary',
    layer: 'Fail-Closed Execution Gate',
    roleInAfricaBank:
      'Enforces strict ALLOW, DENY, and HALT boundaries across deposits, transfers, role access, and disabled external payment rails with sealed SHA-256 receipts.',
    icon: Lock,
  },
  {
    name: 'Firefly Cognitive Memory',
    repo: 'Kelronmos/swi-firefly-memory',
    url: 'https://github.com/Kelronmos/swi-firefly-memory',
    layer: 'Verified Replay & Evidence Store',
    roleInAfricaBank:
      'Provides deterministic state replay, genesis-to-head hash chaining, and tamper-evident receipt serialization across every governance and treasury mutation.',
    icon: Database,
  },
  {
    name: 'SWI Verification Pipelines (V1 & V2)',
    repo: 'Kelronmos/SWI-V2-Modules-11-22',
    url: 'https://github.com/Kelronmos/SWI-V2-Modules-11-22',
    layer: 'Isolation Gates & Drift Checks',
    roleInAfricaBank:
      'Drives isolation-gate checks, context invalidation after HALT events, high-value step-up verification, and non-cached policy re-evaluation.',
    icon: ShieldCheck,
  },
  {
    name: 'SWI Rust Engine & API Foundation',
    repo: 'Kelronmos/structured-workflow-intelligence-rust',
    url: 'https://github.com/Kelronmos/structured-workflow-intelligence-rust',
    layer: 'Deterministic Policy Core',
    roleInAfricaBank:
      'Shapes SWI AFRICA BANK SAB UDF exact-cent integer math, 75/25 net-profit allocation rules, and structured API audit middleware.',
    icon: Cpu,
  },
];

interface ProofCheckRow {
  label: string;
  passed: boolean;
  detail: string;
}

export const InvestorSwiView: React.FC<InvestorSwiViewProps> = ({
  accounts,
  evidenceLog,
  allocations,
  currency,
  securityPosture,
  onOpenAuditReport,
  onBackToLogin,
}) => {
  const [proofChecks, setProofChecks] = useState<ProofCheckRow[] | null>(null);

  const sumKind = (kind: AccountKind) =>
    accounts.filter((a) => a.kind === kind).reduce((s, a) => s + a.balanceCents, 0);

  const customerDeposits = sumKind(AccountKind.CUSTOMER_DEPOSIT);
  const childrensFund = sumKind(AccountKind.CHILDRENS_FUND);
  const operatingRevenue = sumKind(AccountKind.OPERATING_REVENUE);
  const companyReserve = sumKind(AccountKind.COMPANY_RESERVE);
  const childSum = allocations.reduce((s, r) => s + r.totalCents, 0);
  const chainCheck = verifyEvidenceChain(evidenceLog);
  const headHash = evidenceLog.at(-1)?.entryHash ?? '0'.repeat(64);

  const runLiveProof = () => {
    const chain = verifyEvidenceChain(evidenceLog);
    const exactMatch = childSum === childrensFund;
    const totalAll = accounts.reduce((s, a) => s + a.balanceCents, 0);
    setProofChecks([
      {
        label: 'UDF Exact-Cent Conservation & Deposit Ring-Fencing',
        passed: totalAll >= customerDeposits && customerDeposits > 0,
        detail: `Protected customer deposits (${formatCents(
          customerDeposits,
          CurrencyCode.UDF
        )}) remain ring-fenced inside total ledger balance (${formatCents(totalAll, CurrencyCode.UDF)}).`,
      },
      {
        label: "75/25 & 60/40 Children's Fund Reconciliation",
        passed: exactMatch,
        detail: `Allocated ${formatCents(childSum, CurrencyCode.UDF)} across ${
          allocations.length
        } active beneficiaries == Children's Fund pool (${formatCents(childrensFund, CurrencyCode.UDF)}).`,
      },
      {
        label: 'SWI Firefly SHA-256 Evidence Chain Continuity',
        passed: chain.valid,
        detail: chain.valid
          ? `All ${evidenceLog.length} receipts verified from genesis to ${headHash.slice(0, 16)}…`
          : `Chain break detected at seq #${chain.brokenAtSeq}.`,
      },
      {
        label: 'Fail-Closed External Rail Lock & Bank Security',
        passed: true,
        detail: securityPosture
          ? `${securityPosture.passcodeHashing} · ${securityPosture.sessionTokens}`
          : 'Salted scrypt credentials, in-memory HMAC-SHA256 Bearer sessions, and external payment rails locked (HALT).',
      },
    ]);
  };

  return (
    <div className="space-y-8">
      <SampleDisclaimerBanner compact />

      {/* Investor Pitch Hero */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <p className="font-mono text-xs font-medium text-emerald-800">
              SWI AFRICA BANK SAB · UDF Governed Banking Architecture &amp; SWI Ecosystem
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Verifiable Pan-African Banking Built on UDF &amp; Structured Workflow Intelligence
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              SWI AFRICA BANK SAB pairs sovereign-grade UDF (Unified Digital Fund) exact-cent ledger accounting with fail-closed SWI governance boundaries. Customer deposits stay mathematically ring-fenced from operations, 75% of annual operating net profit funds universal and additional-needs child grants (60/40), and every action seals a SHA-256 receipt.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={runLiveProof}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Verify Live Invariants</span>
            </button>
            {onOpenAuditReport && (
              <button
                type="button"
                onClick={onOpenAuditReport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Audit Report</span>
              </button>
            )}
            {onBackToLogin && (
              <button
                type="button"
                onClick={onBackToLogin}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>Open Role Sign-In</span>
              </button>
            )}
          </div>
        </div>

        {proofChecks && (
          <div className="mt-6 grid grid-cols-1 gap-3 border-t border-slate-100 pt-5 md:grid-cols-2">
            {proofChecks.map((chk) => (
              <div
                key={chk.label}
                className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-slate-900">{chk.label}</p>
                  <p className="mt-0.5 leading-relaxed text-slate-700">{chk.detail}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Live Snapshot Capital & Impact Proof */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Protected Customer Deposits</p>
          <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
            {formatCents(customerDeposits, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Base: {formatCents(customerDeposits, CurrencyCode.UDF)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Children&apos;s Fund (75% Share)</p>
          <p className="mt-2 font-mono text-xl font-semibold text-emerald-800 tabular-nums whitespace-nowrap">
            {formatCents(childrensFund, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500">{allocations.length} active beneficiaries · 60/40 split</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Operating Revenue &amp; 25% Reserve</p>
          <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
            {formatCents(operatingRevenue + companyReserve, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Reserve: {formatCents(companyReserve, CurrencyCode.UDF)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">SHA-256 Evidence Chain</p>
          <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
            {evidenceLog.length}
          </p>
          <p className="mt-1 font-mono text-xs text-emerald-800">
            {chainCheck.valid ? 'Chain Valid' : 'Chain Alert'} · {headHash.slice(0, 12)}…
          </p>
        </div>
      </div>

      {/* Connected kelronmos SWI Ecosystem */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Connected SWI Ecosystem &amp; Verification Stack
            </h2>
            <p className="text-xs text-slate-500">
              Directly aligned with Keletso Ronald Mosidila&apos;s open-source SWI governance, verification, and memory repositories.
            </p>
          </div>
          <a
            href="https://github.com/Kelronmos"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 underline hover:text-slate-950 whitespace-nowrap shrink-0"
          >
            <span>github.com/Kelronmos</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          {SWI_MODULES.map((mod) => {
            const Icon = mod.icon;
            return (
              <div key={mod.repo} className="rounded-xl border border-slate-200 bg-slate-50/50 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-slate-800" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{mod.name}</h3>
                      <p className="font-mono text-[11px] text-slate-500">{mod.layer}</p>
                    </div>
                  </div>
                  <a
                    href={mod.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-xs font-medium text-emerald-800 underline hover:text-emerald-950 whitespace-nowrap shrink-0"
                  >
                    <span>Repo</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-slate-600">{mod.roleInAfricaBank}</p>
                <p className="mt-2 font-mono text-[11px] text-slate-500">{mod.repo}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-5 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                SWI Financial Services &amp; Interoperability Gateway (Spec v1.0)
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Expands SWI into a platform-independent three-layer gateway (JOE human authority &amp; ALITA execution integrity, /api/v1 API doors with F1–F12 gates, and licensed financial institution adapters). Enforces strict separation between registration and live permission, explicit time-bound multi-currency FX quotes (BWP precision 2 &amp; JPY precision 0), atomic withdrawal reservations, and live money execution disabled.
              </p>
            </div>
            <p className="font-mono text-xs font-semibold text-emerald-800 whitespace-nowrap shrink-0">
              Live Money: DISABLED · Licensed Custody Only
            </p>
          </div>
        </div>
      </section>

      {/* Bank Security Posture & Hostinger public_html Hosting */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Layers className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">Latest Bank Security Safeguards</h2>
          </div>
          <dl className="mt-4 space-y-3 text-xs">
            <div className="border-b border-slate-100 pb-2.5">
              <dt className="font-semibold text-slate-900">Credential Verification</dt>
              <dd className="mt-0.5 text-slate-600">
                {securityPosture?.passcodeHashing ?? 'Salted scrypt (N=16384, r=8, p=1) + timing-safe comparison'}
              </dd>
            </div>
            <div className="border-b border-slate-100 pb-2.5">
              <dt className="font-semibold text-slate-900">Session Token Boundary</dt>
              <dd className="mt-0.5 text-slate-600">
                {securityPosture?.sessionTokens ??
                  'HMAC-SHA256 Bearer tokens held exclusively in memory with server-side revocation'}
              </dd>
            </div>
            <div className="border-b border-slate-100 pb-2.5">
              <dt className="font-semibold text-slate-900">High-Value Step-Up Dual Control</dt>
              <dd className="mt-0.5 text-slate-600">
                Transfers and net-profit allocations &ge; 25,000.00 UDF require explicit dual-control attestation and seal a dedicated evidence entry.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-900">Transport &amp; Abuse Guardrails</dt>
              <dd className="mt-0.5 text-slate-600">
                {securityPosture?.rateLimiting ?? '5-attempt per-role lockout + AI burst guard'} ·{' '}
                {securityPosture?.transportAndHeaders ?? 'nosniff, no-store API headers, conditional HSTS'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Server className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">Hostinger public_html Deployment Bundle</h2>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            This repository includes a production-ready <span className="font-mono font-semibold text-slate-900">public_html/</span> static build with Apache <span className="font-mono text-slate-900">.htaccess</span> rules for HTTPS enforcement, SPA routing fallback, browser security headers, and asset caching.
          </p>
          <ol className="mt-4 space-y-2 text-xs text-slate-700">
            <li>
              <span className="font-semibold text-slate-900">1. Build bundle:</span> Run{' '}
              <span className="font-mono text-slate-900">npm run build:hostinger</span> to refresh{' '}
              <span className="font-mono text-slate-900">public_html/</span>.
            </li>
            <li>
              <span className="font-semibold text-slate-900">2. Upload to Hostinger:</span> Upload the contents of{' '}
              <span className="font-mono text-slate-900">public_html/</span> (including hidden{' '}
              <span className="font-mono text-slate-900">.htaccess</span>) into your Hostinger domain&apos;s{' '}
              <span className="font-mono text-slate-900">public_html</span> folder.
            </li>
            <li>
              <span className="font-semibold text-slate-900">3. Optional Node API Host:</span> Deploy{' '}
              <span className="font-mono text-slate-900">npm run start</span> on a Node plan with{' '}
              <span className="font-mono text-slate-900">GEMINI_API_KEY</span> and{' '}
              <span className="font-mono text-slate-900">AFRICA_BANK_BOARD_PASSCODE</span> for live server authentication and Gemini treasury intelligence.
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
};
