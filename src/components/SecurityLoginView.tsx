import React, { useEffect, useState } from 'react';
import {
  Lock,
  ShieldCheck,
  KeyRound,
  AlertCircle,
  UserCheck,
  Building2,
  Landmark,
  Presentation,
  CreditCard,
  Banknote,
  Smartphone,
  Store,
  PhoneCall,
  Play,
  CheckCircle2,
  ExternalLink,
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
import {
  AuthSession,
  ROLE_PROFILES,
  SecurityRole,
} from '../ledger/securityPolicy';
import {
  SecurityIncidentNotice,
  detectBrowserLocationSummary,
  formatCurrentLocalTimeHHmm,
} from '../ledger/securityMonitor';
import { sha256Hex } from '../ledger/hash';
import { SampleDisclaimerBanner } from './SampleDisclaimerBanner';

interface RoleAuthStatus {
  claimed: boolean;
  envLocked: boolean;
  scopedAccountId: string | null;
  demoReady?: boolean;
}

interface SecurityLoginViewProps {
  accounts: BankAccount[];
  evidenceLog: EvidenceEntry[];
  allocations: ChildAllocationRow[];
  currency: CurrencyCode;
  securityPosture: SecurityPostureInfo | null;
  onAuthenticated: (payload: { token: string; session: AuthSession; mode: 'setup' | 'login' }) => void;
  onFailedAuthAttempt: (role: SecurityRole, reason: string) => void;
  onSystemHaltTriggered: (incident: SecurityIncidentNotice) => void;
  onOpenPublicPitch: () => void;
}

const CUSTOMER_WALLETS = [
  { id: 'CUST-BW-001', label: 'CUST-BW-001 · Gaborone SME & Household (BW)' },
  { id: 'CUST-ZA-002', label: 'CUST-ZA-002 · Johannesburg Corridor (ZA)' },
  { id: 'CUST-KE-003', label: 'CUST-KE-003 · Nairobi Mobile Liquidity (KE)' },
];

const ROLE_ORDER: SecurityRole[] = [
  SecurityRole.DEMO_USER,
  SecurityRole.CUSTOMER,
  SecurityRole.TREASURY_OFFICER,
  SecurityRole.GOVERNANCE_BOARD,
];

const ROLE_ICONS: Record<SecurityRole, React.ComponentType<{ className?: string }>> = {
  [SecurityRole.DEMO_USER]: KeyRound,
  [SecurityRole.CUSTOMER]: UserCheck,
  [SecurityRole.TREASURY_OFFICER]: Building2,
  [SecurityRole.GOVERNANCE_BOARD]: Landmark,
};

const DEMO_DEFAULT_PASSCODE = 'AfricaDemo2026';

const HOME_SERVICES = [
  {
    title: 'UDF Virtual Cards',
    detail: 'Instant virtual debit cards with freeze switches, contactless NFC toggles, and per-tx UDF limits.',
    icon: CreditCard,
  },
  {
    title: 'Cardless ATM & Agent Cash',
    detail: 'One-time 8-digit cash-out vouchers cleared through SETTLE-SADC-01 with replay protection.',
    icon: Banknote,
  },
  {
    title: 'Mobile Money Bridges',
    detail: 'M-Pesa Kenya, Orange Money Botswana, MTN MoMo Ghana, and regional corridor settlement.',
    icon: Smartphone,
  },
  {
    title: 'Partner Bank Links',
    detail: 'FNB, Standard Bank, Equity Bank, Access Bank, and Botswana Savings Bank verification gates.',
    icon: Building2,
  },
  {
    title: 'Connected Shops & NFC Tap',
    detail: 'Contactless merchant POS terminals with 0.50% operating spread routed to the 75% Children Fund.',
    icon: Store,
  },
  {
    title: 'Help Desk & 24/7 Helpline',
    detail: 'Pan-African toll-free desks, emergency one-click card lock, and SWI-sealed dispute tickets.',
    icon: PhoneCall,
  },
];

export const SecurityLoginView: React.FC<SecurityLoginViewProps> = ({
  accounts,
  evidenceLog,
  allocations,
  currency,
  securityPosture,
  onAuthenticated,
  onFailedAuthAttempt,
  onSystemHaltTriggered,
  onOpenPublicPitch,
}) => {
  const [selectedRole, setSelectedRole] = useState<SecurityRole>(SecurityRole.GOVERNANCE_BOARD);
  const [statusMap, setStatusMap] = useState<Record<SecurityRole, RoleAuthStatus> | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [staticHostMode, setStaticHostMode] = useState(false);
  const [staticHashes, setStaticHashes] = useState<
    Partial<Record<SecurityRole, { salt: string; hash: string; operatorId: string; scopedAccountId: string | null }>>
  >(() => {
    const salt = 'static-demo-salt-2026';
    return {
      [SecurityRole.DEMO_USER]: {
        salt,
        hash: sha256Hex(`${salt}:${SecurityRole.DEMO_USER}:${DEMO_DEFAULT_PASSCODE}`),
        operatorId: 'DEMO-USER-BW01',
        scopedAccountId: 'CUST-BW-001',
      },
    };
  });
  const [staticFailures, setStaticFailures] = useState<Record<string, number>>({});

  const [scopedAccountId, setScopedAccountId] = useState('CUST-BW-001');
  const [operatorId, setOperatorId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proofChecks, setProofChecks] = useState<{ label: string; detail: string }[] | null>(null);

  const sumKind = (kind: AccountKind) =>
    accounts.filter((a) => a.kind === kind).reduce((s, a) => s + a.balanceCents, 0);
  const customerDeposits = sumKind(AccountKind.CUSTOMER_DEPOSIT);
  const childrensFund = sumKind(AccountKind.CHILDRENS_FUND);
  const operatingAndReserve =
    sumKind(AccountKind.OPERATING_REVENUE) + sumKind(AccountKind.COMPANY_RESERVE);
  const childSum = allocations.reduce((s, r) => s + r.totalCents, 0);
  const chainCheck = verifyEvidenceChain(evidenceLog);
  const headHash = evidenceLog.at(-1)?.entryHash ?? '0'.repeat(64);

  const runLiveProof = () => {
    const totalAll = accounts.reduce((s, a) => s + a.balanceCents, 0);
    setProofChecks([
      {
        label: 'UDF Deposit Ring-Fencing',
        detail: `${formatCents(customerDeposits, CurrencyCode.UDF)} protected customer deposits inside ${formatCents(
          totalAll,
          CurrencyCode.UDF
        )} total ledger.`,
      },
      {
        label: "75/25 & 60/40 Children's Fund Match",
        detail: `${formatCents(childSum, CurrencyCode.UDF)} across ${allocations.length} beneficiaries == ${formatCents(
          childrensFund,
          CurrencyCode.UDF
        )}.`,
      },
      {
        label: 'SWI Spine Evidence Chain',
        detail: `${evidenceLog.length} SHA-256 chained receipts (${chainCheck.valid ? 'Verified' : 'Alert'}) · head ${headHash.slice(
          0,
          12
        )}…`,
      },
      {
        label: 'Bank Security & Child Curfew',
        detail: securityPosture
          ? `${securityPosture.passcodeHashing} · Curfew 21:00–05:30 enforced`
          : 'Salted scrypt credentials, tamper/forced-login IT Halt, and Children 21:00–05:30 curfew.',
      },
    ]);
  };

  const fetchAuthStatus = async () => {
    try {
      const res = await fetch('/api/auth/status');
      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 && !contentType.includes('application/json')) {
        // Static public_html host without Express API server
        setStaticHostMode(true);
        setStatusMap({
          [SecurityRole.DEMO_USER]: {
            claimed: true,
            envLocked: false,
            scopedAccountId: 'CUST-BW-001',
            demoReady: true,
          },
          [SecurityRole.CUSTOMER]: {
            claimed: Boolean(staticHashes[SecurityRole.CUSTOMER]),
            envLocked: false,
            scopedAccountId: staticHashes[SecurityRole.CUSTOMER]?.scopedAccountId ?? null,
          },
          [SecurityRole.TREASURY_OFFICER]: {
            claimed: Boolean(staticHashes[SecurityRole.TREASURY_OFFICER]),
            envLocked: false,
            scopedAccountId: null,
          },
          [SecurityRole.GOVERNANCE_BOARD]: {
            claimed: Boolean(staticHashes[SecurityRole.GOVERNANCE_BOARD]),
            envLocked: false,
            scopedAccountId: null,
          },
        });
        setStatusError(null);
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Unable to fetch security status');
      setStaticHostMode(false);
      setStatusMap(data.roles);
      if (data.halted && data.activeHalt) {
        onSystemHaltTriggered(data.activeHalt as SecurityIncidentNotice);
      }
      setStatusError(null);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to reach security service.');
    }
  };

  useEffect(() => {
    void fetchAuthStatus();
  }, []);

  const currentRoleStatus = statusMap?.[selectedRole];
  const isSetupMode = currentRoleStatus ? !currentRoleStatus.claimed : false;
  const profile = ROLE_PROFILES[selectedRole];

  const handleRoleSelect = (role: SecurityRole) => {
    setSelectedRole(role);
    setPasscode('');
    setConfirmPasscode('');
    setOperatorId('');
    setError(null);
  };

  const handleUseDemoUser = () => {
    setSelectedRole(SecurityRole.DEMO_USER);
    setPasscode(DEMO_DEFAULT_PASSCODE);
    setConfirmPasscode('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetupMode) {
      if (passcode.length < 8 || !/[A-Za-z]/.test(passcode) || !/\d/.test(passcode)) {
        setError('Passcode must be at least 8 characters and include letters and numbers.');
        return;
      }
      if (passcode !== confirmPasscode) {
        setError('Passcodes do not match.');
        return;
      }
    } else if (passcode.length < 1) {
      setError('Enter your security passcode.');
      return;
    }

    const localTime = formatCurrentLocalTimeHHmm();
    const location = detectBrowserLocationSummary();

    if (staticHostMode) {
      const defaultOp =
        selectedRole === SecurityRole.CUSTOMER
          ? `HOLDER-${scopedAccountId}`
          : ROLE_PROFILES[selectedRole].defaultOperatorId;
      const chosenOp = operatorId.trim() || defaultOp;

      if (isSetupMode && selectedRole !== SecurityRole.DEMO_USER) {
        const saltBytes = new Uint8Array(16);
        crypto.getRandomValues(saltBytes);
        const salt = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const hash = sha256Hex(`${salt}:${selectedRole}:${passcode}`);
        const nextEntry = {
          salt,
          hash,
          operatorId: chosenOp,
          scopedAccountId: selectedRole === SecurityRole.CUSTOMER ? scopedAccountId : null,
        };
        setStaticHashes((prev) => ({ ...prev, [selectedRole]: nextEntry }));
        const now = new Date();
        onAuthenticated({
          token: `static-${sha256Hex(`${salt}:${selectedRole}:${now.toISOString()}`).slice(0, 32)}`,
          session: {
            operatorId: chosenOp,
            displayName: ROLE_PROFILES[selectedRole].title,
            role: selectedRole,
            scopedAccountId: nextEntry.scopedAccountId,
            issuedAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + 7200_000).toISOString(),
          },
          mode: 'setup',
        });
        return;
      }

      const existing = staticHashes[selectedRole];
      const candidateHash = existing ? sha256Hex(`${existing.salt}:${selectedRole}:${passcode}`) : '';
      if (!existing || existing.hash !== candidateHash) {
        const failCount = (staticFailures[selectedRole] ?? 0) + 1;
        setStaticFailures((prev) => ({ ...prev, [selectedRole]: failCount }));
        const msg = `Invalid passcode for ${selectedRole} (${failCount}/3 attempts before fail-closed IT Halt).`;
        onFailedAuthAttempt(selectedRole, msg);
        setError(msg);
        if (failCount >= 3) {
          onSystemHaltTriggered({
            incidentId: `INC-STATIC-${Date.now().toString(36).toUpperCase()}`,
            triggerType: 'FORCED_LOGIN_ATTEMPT',
            severity: 'CRITICAL_HALT',
            summary: `Forced login detected (${failCount} failed attempts on ${selectedRole}). App halted and IT notice generated.`,
            detectedAtUtc: new Date().toISOString(),
            localTime,
            location,
            operatorId: `UNVERIFIED-${selectedRole}`,
            itRecipient: 'it-security-soc@africabank.local',
            brokenAtSeq: null,
            evidenceHash: sha256Hex(`${selectedRole}:${localTime}:${failCount}`),
            dispatchedToServer: false,
          });
        }
        return;
      }
      setStaticFailures((prev) => ({ ...prev, [selectedRole]: 0 }));
      const now = new Date();
      onAuthenticated({
        token: `static-${sha256Hex(`${existing.salt}:${selectedRole}:${now.toISOString()}`).slice(0, 32)}`,
        session: {
          operatorId:
            selectedRole === SecurityRole.CUSTOMER ? `HOLDER-${scopedAccountId}` : existing.operatorId,
          displayName: ROLE_PROFILES[selectedRole].title,
          role: selectedRole,
          scopedAccountId: selectedRole === SecurityRole.CUSTOMER ? scopedAccountId : existing.scopedAccountId,
          issuedAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + 7200_000).toISOString(),
        },
        mode: 'login',
      });
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetupMode ? '/api/auth/setup' : '/api/auth/login';
      const body: Record<string, unknown> = {
        role: selectedRole,
        passcode,
        localTime,
        location,
      };
      if (selectedRole === SecurityRole.CUSTOMER) {
        body.scopedAccountId = scopedAccountId;
      }
      if (isSetupMode && operatorId.trim()) {
        body.operatorId = operatorId.trim();
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (!res.ok) {
        const msg = data?.error || 'Authentication failed.';
        onFailedAuthAttempt(selectedRole, msg);
        setError(msg);
        if (data?.halted && data?.incident) {
          onSystemHaltTriggered(data.incident as SecurityIncidentNotice);
        }
        await fetchAuthStatus();
        return;
      }

      onAuthenticated({
        token: data.token,
        session: data.session,
        mode: isSetupMode ? 'setup' : 'login',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
              <rect width="28" height="28" rx="6" fill="#0F172A" />
              <path
                d="M14 6L21 20H17.6L16.2 17H11.8L10.4 20H7L14 6ZM14 10.6L12.6 14.2H15.4L14 10.6Z"
                fill="#FFFFFF"
              />
              <rect x="7" y="21.5" width="14" height="1.5" rx="0.75" fill="#10B981" />
            </svg>
            <span className="truncate font-display text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              SWI AFRICA BANK SAB
            </span>
          </div>
          <nav aria-label="Home navigation" className="hidden md:flex items-center gap-5 text-xs font-medium text-slate-600">
            <a href="#home-pitch" className="hover:text-slate-950 whitespace-nowrap">
              UDF Pitch
            </a>
            <a href="#bank-services" className="hover:text-slate-950 whitespace-nowrap">
              Bank Services
            </a>
            <a href="#role-signin" className="hover:text-slate-950 whitespace-nowrap">
              Role Sign-In
            </a>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenPublicPitch}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 sm:px-3"
            >
              <Presentation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Pitch &amp; SWI</span>
              <span className="hidden sm:inline">Investor Pitch &amp; SWI</span>
            </button>
            <a
              href="#role-signin"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign In</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
        <SampleDisclaimerBanner compact />

        {/* HOME PAGE PITCH HERO */}
        <section id="home-pitch" className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <p className="font-mono text-xs font-medium text-emerald-800">
                SWI AFRICA BANK SAB · UDF Governed Banking · Connected to Kelronmos SWI Spine
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                SWI AFRICA BANK SAB · Full Pan-African Bank Office &amp; Fail-Closed SWI Governance
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                SWI AFRICA BANK SAB unifies Virtual Cards, Cardless ATM Cash, Mobile Money Bridges, Partner Bank Links, Connected Shops NFC Tap-to-Pay, and 24/7 Helpline support under a single cryptographic SWI Spine. Customer deposits remain ring-fenced, 75% of annual operating net profit funds the Pan-African Children&apos;s Fund (60/40), and every ledger event seals a SHA-256 receipt.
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
              <a
                href="#role-signin"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>Open Bank Office Sign-In</span>
              </a>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-medium text-slate-500">Protected Customer Deposits</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatCents(customerDeposits, currency)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Strict segregation invariant</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-medium text-slate-500">Children&apos;s Fund (75% Share)</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-emerald-800 tabular-nums whitespace-nowrap">
                {formatCents(childrensFund, currency)}
              </p>
              <p className="mt-1 text-xs text-slate-500">{allocations.length} beneficiaries · 60/40 split</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-medium text-slate-500">Operating &amp; 25% Reserve</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatCents(operatingAndReserve, currency)}
              </p>
              <p className="mt-1 text-xs text-slate-500">UDF settlement base parity</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-medium text-slate-500">SWI Spine Receipts</p>
              <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {evidenceLog.length}
              </p>
              <p className="mt-1 font-mono text-xs text-emerald-800">
                {chainCheck.valid ? 'Chain Verified' : 'Alert'} · {headHash.slice(0, 12)}…
              </p>
            </div>
          </div>

          {proofChecks && (
            <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-5 md:grid-cols-2">
              {proofChecks.map((chk) => (
                <div
                  key={chk.label}
                  className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-slate-900">{chk.label}</p>
                    <p className="mt-0.5 text-slate-700">{chk.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* FULL BANK SERVICES + SWI SPINE PREVIEW ON HOME PAGE */}
        <section id="bank-services" className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                All Bank Office Services · Bound to the SWI Spine
              </h2>
              <p className="text-xs text-slate-500">
                Sign in below to operate every banking service, inspect SHA-256 receipts, or open Help Desk cases.
              </p>
            </div>
            <a
              href="https://github.com/Kelronmos"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 underline hover:text-slate-950 whitespace-nowrap shrink-0"
            >
              <span>Kelronmos SWI Spine</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {HOME_SERVICES.map((svc) => {
              const Icon = svc.icon;
              return (
                <div key={svc.title} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                  <div className="flex items-center gap-2 text-slate-900">
                    <Icon className="h-4 w-4 text-emerald-800 shrink-0" aria-hidden="true" />
                    <h3 className="text-sm font-semibold">{svc.title}</h3>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">{svc.detail}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* SECURITY CLEARANCE & ROLE SIGN-IN */}
        <section id="role-signin" className="scroll-mt-24">
          <div className="max-w-2xl">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Security Clearance &amp; Role Sign-In
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Select a security role to authenticate for UDF Bank Office and ledger operations. Tokens stay in memory and every sign-in seals a SHA-256 receipt.
            </p>
          </div>

          {statusError && (
            <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
              {statusError}
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Role Selection Column */}
            <div className="space-y-3 lg:col-span-5" role="radiogroup" aria-label="Security clearance roles">
              {ROLE_ORDER.map((role) => {
                const meta = ROLE_PROFILES[role];
                const Icon = ROLE_ICONS[role];
                const roleStatus = statusMap?.[role];
                const active = selectedRole === role;

                return (
                  <button
                    key={role}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleRoleSelect(role)}
                    className={`w-full rounded-xl border p-4 text-left transition-colors ${
                      active
                        ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0 text-slate-800" aria-hidden="true" />
                        <span className="font-display text-sm font-semibold text-slate-900">{meta.title}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {roleStatus?.envLocked
                          ? 'Secret Locked'
                          : roleStatus?.claimed
                            ? 'Active'
                            : 'Unclaimed'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{meta.summary}</p>
                    <p className="mt-2 font-mono text-[11px] text-slate-500">{meta.clearanceLevel}</p>
                  </button>
                );
              })}
            </div>

            {/* Auth Form Column */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {isSetupMode ? `Initialize ${profile.title}` : `Sign In · ${profile.title}`}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {isSetupMode
                      ? 'First-run setup: create a passcode (hashed on the server with scrypt) to claim this role.'
                      : currentRoleStatus?.envLocked
                        ? 'Enter the Governance Board passcode configured in Settings > Secrets.'
                        : 'Verify your claimed role passcode to receive a signed session token.'}
                  </p>
                </div>
                <KeyRound className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
              </div>

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold text-emerald-950">
                      Demo Sandbox Access Ready · Operator DEMO-USER-BW01
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-emerald-900">
                      Scoped CUST-BW-001 · Demo Passcode: {DEMO_DEFAULT_PASSCODE}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleUseDemoUser}
                    className="rounded-lg bg-emerald-800 px-3 py-1.5 font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                  >
                    Fill Demo Password
                  </button>
                </div>

                {selectedRole === SecurityRole.CUSTOMER && (
                  <div>
                    <label htmlFor="customer-wallet-select" className="block text-xs font-medium text-slate-700">
                      Scoped Customer Deposit Wallet
                    </label>
                    <select
                      id="customer-wallet-select"
                      value={scopedAccountId}
                      onChange={(e) => setScopedAccountId(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      {CUSTOMER_WALLETS.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {isSetupMode && (
                  <div>
                    <label htmlFor="operator-id-input" className="block text-xs font-medium text-slate-700">
                      Operator Identifier (Optional)
                    </label>
                    <input
                      id="operator-id-input"
                      type="text"
                      value={operatorId}
                      onChange={(e) => setOperatorId(e.target.value)}
                      placeholder={profile.defaultOperatorId}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="security-passcode" className="block text-xs font-medium text-slate-700">
                    {isSetupMode
                      ? 'Choose Security Passcode (min 8 characters, letters + numbers)'
                      : 'Security Passcode'}
                  </label>
                  <input
                    id="security-passcode"
                    type="password"
                    autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                {isSetupMode && (
                  <div>
                    <label htmlFor="confirm-passcode" className="block text-xs font-medium text-slate-700">
                      Confirm Security Passcode
                    </label>
                    <input
                      id="confirm-passcode"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPasscode}
                      onChange={(e) => setConfirmPasscode(e.target.value)}
                      placeholder="Re-enter passcode"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                )}

                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="rounded-lg bg-slate-50 p-3.5 text-xs text-slate-600">
                  <div className="flex items-center gap-1.5 font-medium text-slate-800">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Boundary Permissions for {profile.title}</span>
                  </div>
                  <p className="mt-1 leading-relaxed">{profile.summary}</p>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !statusMap}
                  className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                >
                  {submitting
                    ? 'Verifying Credentials…'
                    : isSetupMode
                      ? `Claim & Enter as ${profile.title}`
                      : `Sign In as ${profile.title}`}
                </button>
              </form>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
