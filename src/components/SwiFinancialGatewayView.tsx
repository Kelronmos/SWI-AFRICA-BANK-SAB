import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Network,
  UserCheck,
  ArrowLeftRight,
  Webhook,
  Code2,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Lock,
  Terminal,
} from 'lucide-react';
import {
  ApiResponseEnvelope,
  EntityKind,
  FinancialGateResult,
  ISO4217Currency,
  RegisteredParticipant,
  RegistrationLifecycleState,
} from '../financial_services/contracts';
import { CURRENCY_REGISTRY, formatMinorUnits, parseMajorToMinorUnits } from '../financial_services/currency';
import {
  API_DOORS_CATALOG,
  ExecutionActor,
  SwiFinancialServicesEngine,
} from '../financial_services/engine';
import { AuthSession, SecurityRole } from '../ledger/securityPolicy';

interface SwiFinancialGatewayViewProps {
  engine: SwiFinancialServicesEngine;
  session: AuthSession;
  authToken: string | null;
  systemHalted: boolean;
  onUpdateEngine: (next: SwiFinancialServicesEngine) => void;
}

type GatewaySubtab = 'architecture' | 'registration' | 'transactions' | 'adapters' | 'api';

const GATEWAY_SUBTABS: {
  id: GatewaySubtab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'architecture', label: 'Architecture & F1–F12', icon: Network },
  { id: 'registration', label: 'Registration Hierarchy', icon: UserCheck },
  { id: 'transactions', label: 'Deposits, Withdrawals & FX', icon: ArrowLeftRight },
  { id: 'adapters', label: 'Adapters & Webhooks', icon: Webhook },
  { id: 'api', label: 'API Doors & OpenAPI', icon: Code2 },
];

const NEXT_STAGE_BY_STATE: Partial<Record<RegistrationLifecycleState, RegistrationLifecycleState>> = {
  APPLICATION_RECEIVED: 'IDENTITY_PENDING',
  IDENTITY_PENDING: 'IDENTITY_VERIFIED',
  IDENTITY_VERIFIED: 'COMPLIANCE_REVIEW',
  COMPLIANCE_REVIEW: 'APPROVED',
  APPROVED: 'SERVICE_ENABLED',
};

function decisionBadgeStyle(decision: string): string {
  if (decision === 'ALLOW' || decision === 'PASS' || decision === 'RECONCILED' || decision === 'SERVICE_ENABLED') {
    return 'border border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (decision === 'HOLD_INVESTIGATE' || decision === 'UNKNOWN' || decision === 'HOLD' || decision === 'PENDING') {
    return 'border border-amber-200 bg-amber-50 text-amber-800';
  }
  return 'border border-rose-200 bg-rose-50 text-rose-800';
}

export const SwiFinancialGatewayView: React.FC<SwiFinancialGatewayViewProps> = ({
  engine,
  session,
  authToken,
  systemHalted,
  onUpdateEngine,
}) => {
  const [subtab, setSubtab] = useState<GatewaySubtab>('architecture');
  const [lastEnvelope, setLastEnvelope] = useState<ApiResponseEnvelope | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: 'ok' | 'warn' | 'err';
    title: string;
    detail: string;
  } | null>(null);

  // Architecture / F1-F12 Evaluator state
  const accounts = useMemo(() => engine.getAccounts(), [engine]);
  const participants = useMemo(() => engine.getParticipants(), [engine]);
  const journals = useMemo(() => engine.getJournals(), [engine]);
  const trialBalances = useMemo(() => engine.getTrialBalances(), [engine]);
  const quotes = useMemo(() => engine.getQuotes(), [engine]);
  const deposits = useMemo(() => engine.getDeposits(), [engine]);
  const withdrawals = useMemo(() => engine.getWithdrawals(), [engine]);
  const evidence = useMemo(() => engine.getEvidence(), [engine]);
  const adapters = useMemo(() => engine.getAdapterCapabilities(), [engine]);

  const [evalOp, setEvalOp] = useState<'DEPOSIT' | 'WITHDRAWAL'>('DEPOSIT');
  const [evalAccountId, setEvalAccountId] = useState<string>(accounts[0]?.accountId ?? 'ACCT-BW-BWP-001');
  const [evalCurrency, setEvalCurrency] = useState<ISO4217Currency>('BWP');
  const [evalProviderId, setEvalProviderId] = useState<string>('ADAPTER-FNB-BW-SANDBOX');
  const [evalSimResponse, setEvalSimResponse] = useState<'CONFIRMED' | 'UNKNOWN' | 'PENDING' | 'REFUSED'>('CONFIRMED');
  const [evalGates, setEvalGates] = useState<FinancialGateResult[] | null>(null);
  const [evalSummary, setEvalSummary] = useState<string>('');

  // Registration form state
  const [regKind, setRegKind] = useState<EntityKind>('SERVICE_PROVIDER');
  const [regName, setRegName] = useState('');
  const [regCountry, setRegCountry] = useState('BW');
  const [regCategory, setRegCategory] = useState('Merchant / Solar Utility Integration');
  const [regScopesText, setRegScopesText] = useState('registration:read, accounts:read, deposits:create');
  const [regCurrency, setRegCurrency] = useState<ISO4217Currency>('BWP');
  const [regError, setRegError] = useState('');

  // New Account state
  const [newAcctOwner, setNewAcctOwner] = useState<string>('REG-CUST-BW01');
  const [newAcctCurrency, setNewAcctCurrency] = useState<ISO4217Currency>('JPY');
  const [newAcctLabel, setNewAcctLabel] = useState('Settlement Corridor Wallet');

  // FX Quote state
  const [fxAccountId, setFxAccountId] = useState<string>(accounts[0]?.accountId ?? 'ACCT-BW-BWP-001');
  const [fxFrom, setFxFrom] = useState<ISO4217Currency>('USD');
  const [fxTo, setFxTo] = useState<ISO4217Currency>('BWP');

  // Deposit / Withdrawal state
  const [txDirection, setTxDirection] = useState<'DEPOSIT' | 'WITHDRAWAL'>('DEPOSIT');
  const [txAccountId, setTxAccountId] = useState<string>(accounts[0]?.accountId ?? 'ACCT-BW-BWP-001');
  const [txAmountInput, setTxAmountInput] = useState('125.00');
  const [txCurrency, setTxCurrency] = useState<ISO4217Currency>('BWP');
  const [txProviderId, setTxProviderId] = useState('ADAPTER-FNB-BW-SANDBOX');
  const [txDestination, setTxDestination] = useState('BW-FNB-99201440');
  const [txQuoteId, setTxQuoteId] = useState('');
  const [txIdempKey, setTxIdempKey] = useState(() => `KEY-${Date.now().toString(36).toUpperCase()}`);
  const [txOutcome, setTxOutcome] = useState<'CONFIRMED' | 'PENDING_DELAYED_WEBHOOK' | 'TIMEOUT_UNKNOWN' | 'REFUSED'>(
    'CONFIRMED'
  );
  const [tamperDestinationTest, setTamperDestinationTest] = useState(false);

  // Webhook test state
  const [whTxId, setWhTxId] = useState<string>('');
  const [whProviderId, setWhProviderId] = useState<string>('ADAPTER-FNB-BW-SANDBOX');
  const [whStatus, setWhStatus] = useState<'SETTLED' | 'REFUSED'>('SETTLED');
  const [lastWebhookAttempt, setLastWebhookAttempt] = useState<{
    payload: {
      providerId: string;
      transactionId: string;
      providerReference: string;
      currency: ISO4217Currency;
      minorUnits: number;
      status: 'SETTLED' | 'REFUSED' | 'UNKNOWN';
      timestamp: string;
      nonce: string;
    };
    signature: string;
  } | null>(null);

  // API Doors probe state
  const [apiProbePath, setApiProbePath] = useState<string>('/api/v1/openapi.json');
  const [apiProbeResponse, setApiProbeResponse] = useState<string>('');
  const [apiProbeStatus, setApiProbeStatus] = useState<string>('');
  const [apiProbeLoading, setApiProbeLoading] = useState(false);

  const actor: ExecutionActor = {
    actorId: session.operatorId,
    actorRole: session.role,
    partnerId: 'PARTNER-AISTUDIO-SAB',
  };

  const canGovern =
    session.role === SecurityRole.GOVERNANCE_BOARD || session.role === SecurityRole.TREASURY_OFFICER;

  const isSelectedAccountValid = accounts.some((a) => a.accountId === txAccountId);
  const effectiveTxAccountId = isSelectedAccountValid ? txAccountId : accounts[0]?.accountId ?? '';

  const showEnvelopeFeedback = (env: ApiResponseEnvelope, okTitle: string) => {
    setLastEnvelope(env);
    const tone =
      env.decision === 'ALLOW' ? 'ok' : env.decision === 'HOLD' || env.decision === 'HOLD_INVESTIGATE' ? 'warn' : 'err';
    setFeedbackBanner({
      tone,
      title: `${okTitle} — ${env.decision} (${env.status})`,
      detail: `Reason: ${env.reason_code ?? 'NONE'} · Evidence: ${env.evidence_reference?.slice(0, 16) ?? 'N/A'}…`,
    });
  };

  const handleEvaluateGates = () => {
    const next = engine.clone();
    const res = next.evaluateAuthorizationDoor({
      operation: evalOp,
      accountId: evalAccountId,
      currency: evalCurrency,
      minorUnits: 10_000,
      providerId: evalProviderId,
      partnerId: 'PARTNER-AISTUDIO-SAB',
      destinationReference: evalOp === 'WITHDRAWAL' ? 'BW-FNB-99201440' : undefined,
      simulatedProviderResponse: evalSimResponse,
      actor,
    });
    const data = res.data as { gates: FinancialGateResult[]; decision: string; blockingGate: FinancialGateResult | null } | undefined;
    if (data?.gates) {
      setEvalGates(data.gates);
      setEvalSummary(
        `${res.decision} — ${data.blockingGate ? `Blocked/Held at ${data.blockingGate.code} (${data.blockingGate.name}): ${data.blockingGate.detail}` : 'All F1–F12 governance gates passed.'}`
      );
    }
    onUpdateEngine(next);
    showEnvelopeFeedback(res, 'F1–F12 Gate Evaluation');
  };

  const handleSubmitRegistration = (e: React.FormEvent) => {
    e.preventDefault();
    setRegError('');
    if (!regName.trim()) {
      setRegError('Enter a legal or applicant name before registering.');
      return;
    }
    const scopes = regScopesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const next = engine.clone();
    const res = next.registerParticipant({
      kind: regKind,
      legalName: regName.trim(),
      countryCode: regCountry.trim() || 'BW',
      categoryOrCapability: regCategory.trim() || 'Financial Service Participant',
      requestedScopes: scopes.length > 0 ? scopes : ['registration:read'],
      supportedCurrencies: [regCurrency],
      actor: { actorId: `APPLICANT-${session.operatorId}`, actorRole: 'APPLICANT' },
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Registration (${regKind})`);
    if (res.decision === 'ALLOW') {
      setRegName('');
    }
  };

  const handleAdvanceRegistration = (p: RegisteredParticipant) => {
    const target = NEXT_STAGE_BY_STATE[p.state];
    if (!target) return;
    const next = engine.clone();
    const res = next.advanceRegistration({
      registrationId: p.registrationId,
      targetState: target,
      evidenceRef: `KYC-${p.registrationId}-${target}`,
      reason: `Verified transition to ${target} via SWI Gateway UI`,
      approvedScopes: target === 'SERVICE_ENABLED' ? p.requestedScopes : undefined,
      identityEvidenceRef: target === 'IDENTITY_VERIFIED' ? `ID-DOC-${p.registrationId}` : undefined,
      actor,
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Transition ${p.registrationId} -> ${target}`);
  };

  const handleTestSelfApproval = (p: RegisteredParticipant) => {
    const next = engine.clone();
    const res = next.advanceRegistration({
      registrationId: p.registrationId,
      targetState: 'APPROVED',
      evidenceRef: 'SELF-CLAIM-ATTEMPT',
      reason: 'Testing applicant self-approval block (REGISTERED != ACTIVE)',
      actor: { actorId: p.createdBy, actorRole: 'APPLICANT' },
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Self-Approval Guard on ${p.registrationId}`);
  };

  const handleOpenAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const next = engine.clone();
    const acctId = `ACCT-${newAcctCurrency}-${accounts.length + 101}`;
    const res = next.createAccount({
      accountId: acctId,
      ownerRegistrationId: newAcctOwner,
      partnerId: 'PARTNER-AISTUDIO-SAB',
      label: newAcctLabel.trim() || `${newAcctCurrency} Governed Wallet`,
      currency: newAcctCurrency,
      initialPostedMinorUnits: newAcctCurrency === 'JPY' ? 50_000 : 100_000,
      actor,
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Open ${newAcctCurrency} Account`);
    if (res.decision === 'ALLOW') {
      setTxAccountId(acctId);
      setTxCurrency(newAcctCurrency);
    }
  };

  const handleCreateFxQuote = (e: React.FormEvent) => {
    e.preventDefault();
    if (fxFrom === fxTo) {
      setFeedbackBanner({
        tone: 'err',
        title: 'FX Quote Refused',
        detail: 'Select two different ISO currencies to issue an explicit FX quote.',
      });
      return;
    }
    const next = engine.clone();
    const res = next.createAndOptionallyAcceptQuote({
      accountId: fxAccountId,
      fromCurrency: fxFrom,
      toCurrency: fxTo,
      acceptImmediately: false,
      actor,
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Explicit FX Quote ${fxFrom}/${fxTo}`);
  };

  const handleAcceptFxQuote = (quoteId: string) => {
    const next = engine.clone();
    const res = next.acceptFxQuote(quoteId, actor);
    onUpdateEngine(next);
    setTxQuoteId(quoteId);
    showEnvelopeFeedback(res, `Customer Accepted Quote ${quoteId}`);
  };

  const handleExecuteInstruction = (e: React.FormEvent) => {
    e.preventDefault();
    let minorUnits = 0;
    try {
      minorUnits = parseMajorToMinorUnits(txAmountInput, txCurrency);
      if (minorUnits <= 0) {
        throw new Error('Amount must be greater than zero.');
      }
    } catch (err: unknown) {
      setFeedbackBanner({
        tone: 'err',
        title: 'Invalid Instruction Amount',
        detail: err instanceof Error ? err.message : 'Enter a valid amount.',
      });
      return;
    }

    const next = engine.clone();
    if (txDirection === 'DEPOSIT') {
      const res = next.executeDeposit({
        accountId: effectiveTxAccountId,
        amountMinorUnits: minorUnits,
        currency: txCurrency,
        providerId: txProviderId,
        idempotencyKey: txIdempKey.trim() || `KEY-${Date.now()}`,
        purpose: 'SWI Gateway Controlled Deposit',
        fxQuoteId: txQuoteId.trim() || undefined,
        simulateOutcome: txOutcome,
        actor,
      });
      onUpdateEngine(next);
      showEnvelopeFeedback(res, 'Deposit Instruction');
      if (res.transaction_id) setWhTxId(res.transaction_id);
      return;
    }

    let authorizationId: string | undefined;
    if (tamperDestinationTest) {
      const auth = next.issueAuthorization({
        accountId: effectiveTxAccountId,
        actionType: 'WITHDRAWAL',
        destinationReference: txDestination,
        currency: txCurrency,
        minorUnits,
        authorizedBy: actor.actorId,
      });
      authorizationId = auth.authorizationId;
    }

    const finalDestination = tamperDestinationTest ? `${txDestination}-TAMPERED-ACCT` : txDestination;
    const res = next.executeWithdrawal({
      accountId: effectiveTxAccountId,
      amountMinorUnits: minorUnits,
      currency: txCurrency,
      providerId: txProviderId,
      destinationReference: finalDestination,
      idempotencyKey: txIdempKey.trim() || `KEY-${Date.now()}`,
      authorizationId,
      simulateOutcome: txOutcome,
      actor,
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, tamperDestinationTest ? 'Withdrawal Destination Tamper Test' : 'Withdrawal Instruction');
    if (res.transaction_id) setWhTxId(res.transaction_id);
  };

  const handleSendWebhook = async (mode: 'VALID' | 'FORGED' | 'REPLAY') => {
    const targetTxId =
      whTxId ||
      withdrawals.find((w) => w.state === 'UNKNOWN' || w.state === 'PROVIDER_PENDING')?.transactionId ||
      deposits.find((d) => d.state === 'UNKNOWN' || d.state === 'PENDING_PROVIDER')?.transactionId ||
      withdrawals[0]?.transactionId ||
      deposits[0]?.transactionId;

    if (!targetTxId) {
      setFeedbackBanner({
        tone: 'warn',
        title: 'No Transaction Selected',
        detail: 'Create a pending or timeout deposit/withdrawal first so a provider callback can target it.',
      });
      return;
    }

    if (mode === 'REPLAY' && !lastWebhookAttempt) {
      setFeedbackBanner({
        tone: 'warn',
        title: 'Send Valid Signed Webhook First',
        detail: 'Send a valid signed webhook once so its nonce can be replayed to verify F9 rejection.',
      });
      return;
    }

    const payload =
      mode === 'REPLAY' && lastWebhookAttempt
        ? lastWebhookAttempt.payload
        : {
            providerId: whProviderId,
            transactionId: targetTxId,
            providerReference: `WH-REF-${targetTxId}`,
            currency: 'BWP' as ISO4217Currency,
            minorUnits: 5000,
            status: whStatus,
            timestamp: new Date().toISOString(),
            nonce: `nonce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          };

    const next = engine.clone();
    let sigHex = 'deadbeef'.repeat(8);

    if (mode === 'VALID') {
      sigHex = next.signWebhookPayload(payload);
      setLastWebhookAttempt({ payload, signature: sigHex });
      if (authToken && !authToken.startsWith('static-')) {
        try {
          const signRes = await fetch('/api/v1/webhooks/sandbox-sign', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify(payload),
          });
          if (signRes.ok) {
            const signData = await signRes.json();
            const serverSig = signData?.data?.signature as string | undefined;
            if (serverSig) {
              await fetch(`/api/v1/webhooks/${encodeURIComponent(payload.providerId)}`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-SWI-Signature': serverSig,
                },
                body: JSON.stringify(payload),
              });
            }
          }
        } catch {
          // Hostinger static fallback keeps client engine verified
        }
      }
    } else if (mode === 'REPLAY' && lastWebhookAttempt) {
      sigHex = lastWebhookAttempt.signature;
    }

    const res = next.processProviderWebhook({ payload, signatureHex: sigHex });
    onUpdateEngine(next);
    showEnvelopeFeedback(
      res,
      mode === 'FORGED' ? 'Forged Webhook Test' : mode === 'REPLAY' ? 'Webhook Nonce Replay Test' : 'Signed Webhook'
    );
  };

  const handleReconcileTx = (txId: string, outcome: 'CONFIRMED' | 'REFUSED') => {
    const next = engine.clone();
    const res = next.reconcileTransaction({
      transactionId: txId,
      observedOutcome: outcome,
      actor,
    });
    onUpdateEngine(next);
    showEnvelopeFeedback(res, `Reconcile ${txId} (${outcome})`);
  };

  const handleProbeEndpoint = async (method: 'GET' | 'POST', path: string, bodyObj?: Record<string, unknown>) => {
    setApiProbePath(path);
    setApiProbeLoading(true);
    setApiProbeResponse('');
    setApiProbeStatus('');

    if (authToken?.startsWith('static-') || !authToken) {
      // Static Hostinger build simulation fallback
      const localRes =
        path === '/api/v1/authorization'
          ? engine.evaluateAuthorizationDoor({
              operation: 'DEPOSIT',
              accountId: accounts[0]?.accountId ?? 'ACCT-BW-BWP-001',
              currency: 'BWP',
              minorUnits: 5000,
              providerId: 'ADAPTER-FNB-BW-SANDBOX',
              actor,
            })
          : {
              request_id: 'req_static_preview',
              transaction_id: null,
              status: 'STATIC_HOSTINGER_BUNDLE',
              decision: 'ALLOW',
              reason_code: 'CLIENT_VERIFIED',
              evidence_reference: evidence.at(-1)?.entryHash ?? null,
              created_at: new Date().toISOString(),
              data: { endpoint: path, note: 'Live Node API Gateway runs when started with npm run start.' },
            };
      setApiProbeStatus('200 OK (Static Hostinger Preview)');
      setApiProbeResponse(JSON.stringify(localRes, null, 2));
      setApiProbeLoading(false);
      return;
    }

    try {
      const res = await fetch(path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: method === 'POST' ? JSON.stringify(bodyObj ?? {}) : undefined,
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setApiProbeStatus(`${res.status} (Static Host Fallback)`);
        setApiProbeResponse('Static host does not execute Express routes; deploy Node server with npm run start.');
      } else {
        const json = await res.json();
        setApiProbeStatus(`${res.status} ${res.statusText}`);
        setApiProbeResponse(JSON.stringify(json, null, 2));
      }
    } catch (err: unknown) {
      setApiProbeStatus('Network Error');
      setApiProbeResponse(err instanceof Error ? err.message : 'Unable to reach /api/v1 endpoint.');
    } finally {
      setApiProbeLoading(false);
    }
  };

  const pendingOrUnknownCount =
    deposits.filter((d) => d.state === 'UNKNOWN' || d.state === 'PENDING_PROVIDER').length +
    withdrawals.filter((w) => w.state === 'UNKNOWN' || w.state === 'PROVIDER_PENDING').length;

  return (
    <div className="space-y-6">
      {/* Header & Runtime Governance Status */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl">
            <p className="font-mono text-xs font-medium text-emerald-800">
              SWI Financial Services &amp; Interoperability Gateway · Spec v1.0
            </p>
            <h1 className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Platform-Independent Financial Architecture (JOE &amp; ALITA)
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
              Every customer onboarding, provider integration, multi-currency FX quote, deposit, atomic withdrawal reservation, and webhook reconciliation runs through SWI&apos;s 12 governance gates (F1–F12). Licensed financial institutions perform custody and settlement; live money execution remains strictly disabled.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs shrink-0">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Live Money</p>
              <p className="mt-0.5 font-mono font-semibold text-rose-700">DISABLED</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Production Deploy</p>
              <p className="mt-0.5 font-mono font-semibold text-amber-800">NOT AUTHORIZED</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Custody Layer</p>
              <p className="mt-0.5 font-mono font-semibold text-slate-900">LICENSED PARTNERS</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Primary Currency</p>
              <p className="mt-0.5 font-mono font-semibold text-emerald-800">BWP + Multi-ISO</p>
            </div>
          </div>
        </div>

        {/* Subtab Bar */}
        <div
          role="tablist"
          aria-label="SWI Financial Gateway workspaces"
          className="mt-6 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
        >
          {GATEWAY_SUBTABS.map((tab) => {
            const Icon = tab.icon;
            const active = subtab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setSubtab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.id === 'adapters' && pendingOrUnknownCount > 0 && (
                  <span className="rounded bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    {pendingOrUnknownCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Feedback Banner & Last API Envelope */}
      {feedbackBanner && (
        <div
          role="status"
          className={`rounded-xl border p-4 text-xs ${
            feedbackBanner.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : feedbackBanner.tone === 'warn'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="font-semibold">{feedbackBanner.title}</p>
            <p className="font-mono text-[11px]">{feedbackBanner.detail}</p>
          </div>
          {lastEnvelope && (
            <p className="mt-1.5 font-mono text-[11px] opacity-85">
              request_id={lastEnvelope.request_id} · transaction_id={lastEnvelope.transaction_id ?? 'null'} · decision=
              {lastEnvelope.decision} · reason_code={lastEnvelope.reason_code ?? 'null'}
            </p>
          )}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Registered Participants</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{participants.length}</p>
          <p className="mt-1 text-xs text-slate-500">
            {participants.filter((p) => p.serviceActive).length} service-enabled · 0 live money
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Multi-Currency Accounts</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{accounts.length}</p>
          <p className="mt-1 text-xs text-slate-500">
            {accounts.map((a) => a.currency).join(' · ')}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Balanced Double-Entry Journals</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-800 tabular-nums">{journals.length}</p>
          <p className="mt-1 text-xs text-slate-500">
            {Object.entries(trialBalances)
              .map(([cur, tb]) => `${cur}: ${tb.balanced ? 'BALANCED' : 'DRIFT'}`)
              .join(' · ') || 'No postings yet'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Gateway SHA-256 Evidence</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{evidence.length}</p>
          <p className="mt-1 font-mono text-xs text-slate-500">
            Head: {evidence.at(-1)?.entryHash.slice(0, 12) ?? 'GENESIS'}…
          </p>
        </div>
      </div>

      {/* SUBTAB 1: ARCHITECTURE & F1-F12 GATES */}
      {subtab === 'architecture' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Three-Layer SWI Financial Interoperability Architecture
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Clear separation between governance decision authority, platform financial workflows, and licensed partner rails.
            </p>
            <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Layer 1 · SWI Core Governance
                </p>
                <h3 className="mt-1 text-sm font-semibold text-slate-900">JOE &amp; ALITA Control Plane</h3>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <li>· JOE: Human authorization &amp; destination lock</li>
                  <li>· ALITA: Execution integrity &amp; replay protection</li>
                  <li>· UNKNOWN &amp; timeout never become ALLOW</li>
                  <li>· SHA-256 hash-chained evidence log</li>
                </ul>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Layer 2 · SWI Financial Platform
                </p>
                <h3 className="mt-1 text-sm font-semibold text-slate-900">API Doors &amp; Double-Entry Ledger</h3>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <li>· /api/v1/* identity, registration, deposits, withdrawals</li>
                  <li>· Atomic reservations: Available = Posted - Reserved</li>
                  <li>· Multi-currency ISO minor-unit ledger (BWP, JPY, USD…)</li>
                  <li>· Explicit time-bound FX quotes (100 BWP ≠ 100 USD)</li>
                </ul>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Layer 3 · External Ecosystem
                </p>
                <h3 className="mt-1 text-sm font-semibold text-slate-900">Licensed Custody &amp; Adapters</h3>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <li>· Licensed banks &amp; MoMo trusts hold custody</li>
                  <li>· Pluggable adapters require verified SWI seal</li>
                  <li>· HMAC-SHA256 webhook verification &amp; 5m replay guard</li>
                  <li>· Independent provider statement reconciliation</li>
                </ul>
              </div>
            </div>
          </section>

          {/* Interactive F1-F12 Gate Evaluator */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  F1–F12 Financial Governance Gate Evaluator
                </h2>
                <p className="text-xs text-slate-500">
                  Test how SWI resolves PASS, PENDING, UNKNOWN, and FAIL across all 12 financial gates.
                </p>
              </div>
              <button
                type="button"
                onClick={handleEvaluateGates}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Evaluate F1–F12 Gates</span>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label htmlFor="eval-op" className="block text-xs font-medium text-slate-700">
                  Operation
                </label>
                <select
                  id="eval-op"
                  value={evalOp}
                  onChange={(e) => setEvalOp(e.target.value as 'DEPOSIT' | 'WITHDRAWAL')}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="DEPOSIT">Deposit</option>
                  <option value="WITHDRAWAL">Withdrawal</option>
                </select>
              </div>
              <div>
                <label htmlFor="eval-acct" className="block text-xs font-medium text-slate-700">
                  Target Account
                </label>
                <select
                  id="eval-acct"
                  value={evalAccountId}
                  onChange={(e) => setEvalAccountId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                >
                  {accounts.map((a) => (
                    <option key={a.accountId} value={a.accountId}>
                      {a.accountId} ({a.currency})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="eval-curr" className="block text-xs font-medium text-slate-700">
                  Requested Currency
                </label>
                <select
                  id="eval-curr"
                  value={evalCurrency}
                  onChange={(e) => setEvalCurrency(e.target.value as ISO4217Currency)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                >
                  {Object.keys(CURRENCY_REGISTRY).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="eval-prov" className="block text-xs font-medium text-slate-700">
                  Receiving Institution
                </label>
                <select
                  id="eval-prov"
                  value={evalProviderId}
                  onChange={(e) => setEvalProviderId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                >
                  {adapters.map((ad) => (
                    <option key={ad.providerId} value={ad.providerId}>
                      {ad.providerId}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="eval-sim" className="block text-xs font-medium text-slate-700">
                  Provider Response
                </label>
                <select
                  id="eval-sim"
                  value={evalSimResponse}
                  onChange={(e) =>
                    setEvalSimResponse(e.target.value as 'CONFIRMED' | 'UNKNOWN' | 'PENDING' | 'REFUSED')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="CONFIRMED">CONFIRMED (Pass F11–F12)</option>
                  <option value="UNKNOWN">TIMEOUT / UNKNOWN (Hold Investigate)</option>
                  <option value="PENDING">PENDING (Hold)</option>
                  <option value="REFUSED">REFUSED (Fail)</option>
                </select>
              </div>
            </div>

            {evalSummary && (
              <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-800">
                {evalSummary}
              </p>
            )}

            {evalGates && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Gate</th>
                      <th className="py-2 pr-3">Question</th>
                      <th className="py-2 pr-3">Outcome</th>
                      <th className="py-2">Evidence Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {evalGates.map((g) => (
                      <tr key={g.code}>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {g.code} · {g.name}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">{g.question}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-block rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${decisionBadgeStyle(
                              g.outcome
                            )}`}
                          >
                            {g.outcome}
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-700">{g.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUBTAB 2: REGISTRATION HIERARCHY */}
      {subtab === 'registration' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
            <h2 className="text-base font-semibold text-slate-900">Onboard Participant</h2>
            <p className="mt-1 text-xs text-slate-500">
              Invariant: REGISTERED ≠ VERIFIED ≠ APPROVED ≠ AUTHORIZED ≠ ACTIVE. New entities start with empty approved scopes and zero live access.
            </p>
            <form onSubmit={handleSubmitRegistration} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label htmlFor="reg-kind" className="block font-medium text-slate-700">
                  Participant Type
                </label>
                <select
                  id="reg-kind"
                  value={regKind}
                  onChange={(e) => setRegKind(e.target.value as EntityKind)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                >
                  <option value="CUSTOMER">Customer / Depositor</option>
                  <option value="SERVICE_PROVIDER">Service Provider</option>
                  <option value="PARTNER">External Platform Partner</option>
                  <option value="FINANCIAL_INSTITUTION">Licensed Financial Institution</option>
                </select>
              </div>
              <div>
                <label htmlFor="reg-name" className="block font-medium text-slate-700">
                  Legal Name / Applicant
                </label>
                <input
                  id="reg-name"
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="e.g. Gaborone Solar Pay Ltd"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="reg-country" className="block font-medium text-slate-700">
                    Country (ISO-2)
                  </label>
                  <input
                    id="reg-country"
                    type="text"
                    maxLength={2}
                    value={regCountry}
                    onChange={(e) => setRegCountry(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono uppercase text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="reg-curr" className="block font-medium text-slate-700">
                    Currency
                  </label>
                  <select
                    id="reg-curr"
                    value={regCurrency}
                    onChange={(e) => setRegCurrency(e.target.value as ISO4217Currency)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
                  >
                    {Object.keys(CURRENCY_REGISTRY).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="reg-cat" className="block font-medium text-slate-700">
                  Category or Capability
                </label>
                <input
                  id="reg-cat"
                  type="text"
                  value={regCategory}
                  onChange={(e) => setRegCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="reg-scopes" className="block font-medium text-slate-700">
                  Requested Scopes (Pending Governance Review)
                </label>
                <input
                  id="reg-scopes"
                  type="text"
                  value={regScopesText}
                  onChange={(e) => setRegScopesText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[11px] text-slate-900"
                />
              </div>
              {regError && <p className="text-rose-700 font-medium">{regError}</p>}
              <button
                type="submit"
                disabled={systemHalted}
                className="w-full rounded-lg bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                Submit Registration Application
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8">
            <div className="flex flex-col gap-1 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Registration Directory &amp; Separation-of-Authority Guard
                </h2>
                <p className="text-xs text-slate-500">
                  Only Governance Board / Treasury Officer can step registrations through KYC, Compliance, Approval, and Activation.
                </p>
              </div>
            </div>
            <div className="mt-4 space-y-3">
              {participants.map((p) => {
                const nextStage = NEXT_STAGE_BY_STATE[p.state];
                return (
                  <div
                    key={p.registrationId}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{p.registrationId}</span>
                          <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700">
                            {p.kind}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${decisionBadgeStyle(
                              p.state
                            )}`}
                          >
                            {p.state}
                          </span>
                        </div>
                        <p className="mt-1.5 font-semibold text-slate-900">
                          {p.legalName} ({p.countryCode}) · {p.categoryOrCapability}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-slate-600">
                          Verified: {String(p.verified)} · Approved: {String(p.approved)} · Service Active:{' '}
                          {String(p.serviceActive)} · Live Access: {String(p.liveAccess)}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-slate-500">
                          Requested Scopes: [{p.requestedScopes.join(', ')}] · Approved Scopes: [
                          {p.approvedScopes.length > 0 ? p.approvedScopes.join(', ') : 'NONE'}]
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {nextStage && (
                          <button
                            type="button"
                            onClick={() => handleAdvanceRegistration(p)}
                            disabled={!canGovern || systemHalted}
                            title={
                              canGovern
                                ? `Advance to ${nextStage}`
                                : 'Requires Governance Board or Treasury Officer role'
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0"
                          >
                            <span>Advance -&gt; {nextStage}</span>
                          </button>
                        )}
                        {!p.approved && (
                          <button
                            type="button"
                            onClick={() => handleTestSelfApproval(p)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-50 whitespace-nowrap shrink-0"
                          >
                            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Test Self-Approval Guard</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SUBTAB 3: DEPOSITS, WITHDRAWALS, FX & DOUBLE-ENTRY LEDGER */}
      {subtab === 'transactions' && (
        <div className="space-y-6">
          {/* Account Buckets Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="space-y-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Governed Account Buckets (Available = Posted − Reserved)
                </h2>
                <p className="text-xs text-slate-500">
                  Tracks Pending Deposits, Confirmed Posted, Reserved Withdrawals, Completed Withdrawals, and Reversed/Disputed totals strictly per ISO currency.
                </p>
              </div>
              <form onSubmit={handleOpenAccount} className="flex flex-wrap items-end gap-3 text-xs">
                <div>
                  <label htmlFor="open-owner" className="block text-[11px] font-medium text-slate-600">
                    Owner Reg ID
                  </label>
                  <select
                    id="open-owner"
                    value={newAcctOwner}
                    onChange={(e) => setNewAcctOwner(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  >
                    {participants.map((p) => (
                      <option key={p.registrationId} value={p.registrationId}>
                        {p.registrationId} ({p.state})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="open-cur" className="block text-[11px] font-medium text-slate-600">
                    Currency
                  </label>
                  <select
                    id="open-cur"
                    value={newAcctCurrency}
                    onChange={(e) => setNewAcctCurrency(e.target.value as ISO4217Currency)}
                    className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  >
                    {Object.keys(CURRENCY_REGISTRY).map((c) => (
                      <option key={c} value={c}>
                        {c} (p={CURRENCY_REGISTRY[c as ISO4217Currency].precision})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="open-lbl" className="block text-[11px] font-medium text-slate-600">
                    Account Label
                  </label>
                  <input
                    id="open-lbl"
                    type="text"
                    value={newAcctLabel}
                    onChange={(e) => setNewAcctLabel(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Open Account
                </button>
              </form>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">ISO (Precision)</th>
                    <th className="py-2 pr-3 text-right">Posted</th>
                    <th className="py-2 pr-3 text-right">Reserved</th>
                    <th className="py-2 pr-3 text-right">Available</th>
                    <th className="py-2 pr-3 text-right">Pending Dep</th>
                    <th className="py-2 pr-3 text-right">Pending Wdr</th>
                    <th className="py-2 pr-3 text-right">Completed Wdr</th>
                    <th className="py-2 text-right">Reversed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {accounts.map((a) => {
                    const available = a.postedMinorUnits - a.reservedMinorUnits;
                    return (
                      <tr key={a.accountId}>
                        <td className="py-2.5 pr-3">
                          <span className="font-mono font-semibold text-slate-900">{a.accountId}</span>
                          <span className="block text-[11px] text-slate-500">{a.label}</span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-700">
                          {a.currency} (p={a.precision})
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-medium text-slate-900">
                          {formatMinorUnits(a.postedMinorUnits, a.currency)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-amber-800">
                          {formatMinorUnits(a.reservedMinorUnits, a.currency)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold text-emerald-800">
                          {formatMinorUnits(available, a.currency)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                          {formatMinorUnits(a.pendingDepositMinorUnits, a.currency)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                          {formatMinorUnits(a.pendingWithdrawalMinorUnits, a.currency)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                          {formatMinorUnits(a.completedWithdrawalMinorUnits, a.currency)}
                        </td>
                        <td className="py-2.5 text-right font-mono text-rose-700">
                          {formatMinorUnits(a.reversedDisputedMinorUnits, a.currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Controlled Instruction + Explicit FX Quote Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <h2 className="text-base font-semibold text-slate-900">
                Controlled Deposit &amp; Withdrawal Executor
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Enforces currency isolation, atomic reservations before withdrawal submission, idempotency replay blocks, and F7 destination lock.
              </p>

              <form onSubmit={handleExecuteInstruction} className="mt-4 space-y-3.5 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="tx-dir" className="block font-medium text-slate-700">
                      Instruction Type
                    </label>
                    <select
                      id="tx-dir"
                      value={txDirection}
                      onChange={(e) => setTxDirection(e.target.value as 'DEPOSIT' | 'WITHDRAWAL')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                    >
                      <option value="DEPOSIT">Inbound Deposit</option>
                      <option value="WITHDRAWAL">Outbound Withdrawal</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="tx-acct" className="block font-medium text-slate-700">
                      Account
                    </label>
                    <select
                      id="tx-acct"
                      value={effectiveTxAccountId}
                      onChange={(e) => {
                        setTxAccountId(e.target.value);
                        const match = accounts.find((a) => a.accountId === e.target.value);
                        if (match) setTxCurrency(match.currency);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
                    >
                      {accounts.map((a) => (
                        <option key={a.accountId} value={a.accountId}>
                          {a.accountId} ({a.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="tx-prov" className="block font-medium text-slate-700">
                      Licensed Provider
                    </label>
                    <select
                      id="tx-prov"
                      value={txProviderId}
                      onChange={(e) => setTxProviderId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
                    >
                      {adapters.map((ad) => (
                        <option key={ad.providerId} value={ad.providerId}>
                          {ad.providerId}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="tx-amt" className="block font-medium text-slate-700">
                      Amount ({txCurrency})
                    </label>
                    <input
                      id="tx-amt"
                      type="text"
                      value={txAmountInput}
                      onChange={(e) => setTxAmountInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="tx-cur" className="block font-medium text-slate-700">
                      Request Currency
                    </label>
                    <select
                      id="tx-cur"
                      value={txCurrency}
                      onChange={(e) => setTxCurrency(e.target.value as ISO4217Currency)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
                    >
                      {Object.keys(CURRENCY_REGISTRY).map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="tx-quote" className="block font-medium text-slate-700">
                      Accepted FX Quote (Optional)
                    </label>
                    <input
                      id="tx-quote"
                      type="text"
                      value={txQuoteId}
                      onChange={(e) => setTxQuoteId(e.target.value)}
                      placeholder="e.g. FXQ-101"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="tx-idemp" className="block font-medium text-slate-700">
                      Idempotency Key (Replay Guard)
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id="tx-idemp"
                        type="text"
                        value={txIdempKey}
                        onChange={(e) => setTxIdempKey(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setTxIdempKey(`KEY-${Date.now().toString(36).toUpperCase()}`)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        Fresh Key
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="tx-outcome" className="block font-medium text-slate-700">
                      Simulated Provider Outcome
                    </label>
                    <select
                      id="tx-outcome"
                      value={txOutcome}
                      onChange={(e) =>
                        setTxOutcome(
                          e.target.value as
                            | 'CONFIRMED'
                            | 'PENDING_DELAYED_WEBHOOK'
                            | 'TIMEOUT_UNKNOWN'
                            | 'REFUSED'
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                    >
                      <option value="CONFIRMED">Confirmed Settlement</option>
                      <option value="PENDING_DELAYED_WEBHOOK">Accepted (Delayed Webhook)</option>
                      <option value="TIMEOUT_UNKNOWN">Provider Timeout (UNKNOWN -&gt; HOLD)</option>
                      <option value="REFUSED">Provider Refused (Release Reservation)</option>
                    </select>
                  </div>
                </div>

                {txDirection === 'WITHDRAWAL' && (
                  <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                    <div>
                      <label htmlFor="tx-dest" className="block font-medium text-slate-700">
                        Verified Destination Reference
                      </label>
                      <input
                        id="tx-dest"
                        type="text"
                        value={txDestination}
                        onChange={(e) => setTxDestination(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={tamperDestinationTest}
                        onChange={(e) => setTamperDestinationTest(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>
                        Simulate mid-flight destination change tamper (tests JOE F7 mandatory revalidation REFUSE)
                      </span>
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <span>Execute Governed {txDirection === 'DEPOSIT' ? 'Deposit' : 'Withdrawal'}</span>
                </button>
              </form>
            </section>

            {/* Explicit Time-Bound FX Quotes */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="text-base font-semibold text-slate-900">Explicit Time-Bound FX Quote Desk</h2>
              <p className="mt-1 text-xs text-slate-500">
                100 BWP ≠ 100 USD. Cross-currency movements are refused unless an explicit customer-accepted quote exists.
              </p>

              <form onSubmit={handleCreateFxQuote} className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <label htmlFor="fx-from" className="block font-medium text-slate-700">
                    From
                  </label>
                  <select
                    id="fx-from"
                    value={fxFrom}
                    onChange={(e) => setFxFrom(e.target.value as ISO4217Currency)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                  >
                    {Object.keys(CURRENCY_REGISTRY).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="fx-to" className="block font-medium text-slate-700">
                    To
                  </label>
                  <select
                    id="fx-to"
                    value={fxTo}
                    onChange={(e) => setFxTo(e.target.value as ISO4217Currency)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                  >
                    {Object.keys(CURRENCY_REGISTRY).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-slate-900 px-3 py-2 font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Issue FX Quote
                  </button>
                </div>
              </form>

              <div className="mt-4 space-y-2.5">
                {quotes.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                    No FX quotes issued yet. Create a USD -&gt; BWP quote to test cross-currency deposits.
                  </p>
                ) : (
                  quotes.map((q) => (
                    <div
                      key={q.quoteId}
                      className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="font-mono font-semibold text-slate-900">
                          {q.quoteId} · {q.displayRate}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {q.rateSource} · Expires {q.expiresAt.slice(11, 19)}Z
                        </p>
                      </div>
                      {q.accepted ? (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                          ACCEPTED
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAcceptFxQuote(q.quoteId)}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                        >
                          Accept Quote
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Double-Entry Journals & Trial Balance */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Double-Entry Journal Ledger (DEBIT_TOTAL = CREDIT_TOTAL per ISO Currency)
                </h2>
                <p className="text-xs text-slate-500">
                  No direct balance edits or entry deletions. Reversals always append compensating journals.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(trialBalances).map(([cur, tb]) => (
                  <span
                    key={cur}
                    className={`rounded px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      tb.balanced
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {cur}: DR {tb.debits} / CR {tb.credits}
                  </span>
                ))}
              </div>
            </div>
            <div className="mt-4 space-y-2.5">
              {journals.slice().reverse().slice(0, 8).map((j) => (
                <div key={j.journalId} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900">
                      {j.journalId} · {j.txId} · {j.currency}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      Auth: {j.authorizedBy} · {j.evidenceHash.slice(0, 14)}…
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">{j.purpose}</p>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {j.legs.map((leg, idx) => (
                      <div
                        key={`${j.journalId}-${idx}`}
                        className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                      >
                        <span className="text-slate-700">{leg.ledgerAccountCode}</span>
                        <span className={leg.side === 'DEBIT' ? 'font-semibold text-slate-900' : 'font-semibold text-emerald-800'}>
                          {leg.side} {formatMinorUnits(leg.minorUnits, leg.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SUBTAB 4: ADAPTERS, SIGNED WEBHOOKS & RECONCILIATION */}
      {subtab === 'adapters' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {adapters.map((ad) => (
              <section key={ad.providerId} className="rounded-xl border border-slate-200 bg-white p-5 text-xs">
                <p className="font-mono text-[11px] font-semibold text-emerald-800">
                  {ad.adapterType} · SANDBOX ONLY
                </p>
                <h3 className="mt-1 text-sm font-semibold text-slate-900">{ad.displayName}</h3>
                <p className="mt-1 font-mono text-[11px] text-slate-500">{ad.providerId}</p>
                <p className="mt-2 text-slate-600">{ad.custodyRole}</p>
                <p className="mt-3 font-mono text-[11px] text-slate-700">
                  Deposits: {ad.supportsDeposits ? 'YES' : 'NO'} · Withdrawals: {ad.supportsWithdrawals ? 'YES' : 'NO'}
                </p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  Currencies: {ad.supportedCurrencies.join(', ')}
                </p>
              </section>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
              <h2 className="text-base font-semibold text-slate-900">
                Authenticated Webhook &amp; Replay Guard Tester
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Tests HMAC-SHA256 webhook signature verification, forged signature refusal, and 5-minute nonce replay protection.
              </p>

              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label htmlFor="wh-tx" className="block font-medium text-slate-700">
                    Target Transaction ID
                  </label>
                  <select
                    id="wh-tx"
                    value={whTxId}
                    onChange={(e) => setWhTxId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                  >
                    <option value="">Auto-select latest pending/unknown tx</option>
                    {[...withdrawals, ...deposits].map((tx) => (
                      <option key={tx.transactionId} value={tx.transactionId}>
                        {tx.transactionId} ({tx.state} · {tx.amount.currency})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="wh-prov" className="block font-medium text-slate-700">
                      Provider Adapter
                    </label>
                    <select
                      id="wh-prov"
                      value={whProviderId}
                      onChange={(e) => setWhProviderId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                    >
                      {adapters.map((a) => (
                        <option key={a.providerId} value={a.providerId}>
                          {a.providerId}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="wh-status" className="block font-medium text-slate-700">
                      Callback Status
                    </label>
                    <select
                      id="wh-status"
                      value={whStatus}
                      onChange={(e) => setWhStatus(e.target.value as 'SETTLED' | 'REFUSED')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    >
                      <option value="SETTLED">SETTLED</option>
                      <option value="REFUSED">REFUSED</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleSendWebhook('VALID')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Send Valid Signed Webhook</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendWebhook('FORGED')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 py-2 font-medium text-rose-800 hover:bg-rose-50 whitespace-nowrap shrink-0"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Send Forged Webhook</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendWebhook('REPLAY')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 font-medium text-amber-900 hover:bg-amber-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Replay Last Nonce</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Independent Reconciliation Queue */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
              <h2 className="text-base font-semibold text-slate-900">
                Held / Unknown Transaction Reconciliation Queue
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Timeouts stay in HOLD_INVESTIGATE with funds safely reserved until provider settlement proof is verified.
              </p>

              <div className="mt-4 space-y-2.5 text-xs">
                {[...withdrawals, ...deposits]
                  .filter((tx) => tx.state === 'UNKNOWN' || tx.state === 'PENDING_PROVIDER' || tx.state === 'PROVIDER_PENDING')
                  .map((tx) => (
                    <div
                      key={tx.transactionId}
                      className="flex flex-col gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="font-mono font-semibold text-slate-900">
                          {tx.transactionId} · {tx.state} · {formatMinorUnits(tx.amount.minorUnits, tx.amount.currency)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                          Provider: {tx.providerId} · Ref: {tx.providerReference ?? 'PENDING'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleReconcileTx(tx.transactionId, 'CONFIRMED')}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                        >
                          Confirm Settlement
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReconcileTx(tx.transactionId, 'REFUSED')}
                          className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-medium text-rose-800 hover:bg-rose-50 whitespace-nowrap shrink-0"
                        >
                          Refuse &amp; Release
                        </button>
                      </div>
                    </div>
                  ))}
                {pendingOrUnknownCount === 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-slate-600">
                    <Clock className="mb-1 h-4 w-4 text-slate-400" aria-hidden="true" />
                    No transactions currently awaiting reconciliation. Execute a deposit or withdrawal with outcome{' '}
                    <span className="font-mono font-semibold">TIMEOUT_UNKNOWN</span> to test hold-and-reconcile.
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SUBTAB 5: API DOORS & OPENAPI SPEC */}
      {subtab === 'api' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  SWI /api/v1/* Door Contracts &amp; OpenAPI 3.1 Gateway Probe
                </h2>
                <p className="text-xs text-slate-500">
                  Every API door enforces authentication, least-privilege partner scoping, canonical envelope responses, and SWI audit trails.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleProbeEndpoint('GET', '/api/v1/openapi.json')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>GET /api/v1/openapi.json</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleProbeEndpoint('GET', '/api/v1/accounts')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  GET /api/v1/accounts
                </button>
                <button
                  type="button"
                  onClick={() => handleProbeEndpoint('GET', '/api/v1/ledger')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  GET /api/v1/ledger
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleProbeEndpoint('POST', '/api/v1/authorization', {
                      account_id: accounts[0]?.accountId ?? 'ACCT-BW-BWP-001',
                      operation: 'DEPOSIT',
                      currency: 'BWP',
                      minor_units: 10000,
                      simulated_provider_response: 'CONFIRMED',
                    })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  POST /api/v1/authorization
                </button>
              </div>
            </div>

            {(apiProbeLoading || apiProbeResponse) && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-950 p-4 text-xs text-slate-100">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2 font-mono text-[11px] text-slate-400">
                  <span>{apiProbePath}</span>
                  <span>{apiProbeLoading ? 'Loading…' : apiProbeStatus}</span>
                </div>
                <pre className="mt-2 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed text-emerald-300">
                  {apiProbeResponse || 'Requesting endpoint…'}
                </pre>
              </div>
            )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Door</th>
                    <th className="py-2 pr-3">Endpoint Contract</th>
                    <th className="py-2 pr-3">Gates</th>
                    <th className="py-2 pr-3">Required Access</th>
                    <th className="py-2">Responsibility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {API_DOORS_CATALOG.map((d) => (
                    <tr key={d.endpoint}>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">{d.door}</td>
                      <td className="py-2.5 pr-3 font-mono text-slate-800 whitespace-nowrap">
                        {d.method} {d.endpoint}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-emerald-800 whitespace-nowrap">{d.gatesChecked}</td>
                      <td className="py-2.5 pr-3 text-slate-600">{d.requiredAccess}</td>
                      <td className="py-2.5 text-slate-700">{d.responsibility}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Financial Evidence Trail */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Immutable SWI Financial Evidence Chain (Latest 10 Entries)
            </h2>
            <div className="mt-4 space-y-2 text-xs">
              {evidence.slice().reverse().slice(0, 10).map((ev) => (
                <div
                  key={ev.evidenceId}
                  className="flex flex-col gap-1 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-mono font-semibold text-slate-900">
                      #{ev.seq} {ev.action} ·{' '}
                      <span className={ev.decision === 'ALLOW' ? 'text-emerald-800' : 'text-rose-800'}>
                        {ev.decision} ({ev.reasonCode})
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-600">{ev.detail}</p>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500 shrink-0">
                    {ev.actorId} · {ev.entryHash.slice(0, 14)}…
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
