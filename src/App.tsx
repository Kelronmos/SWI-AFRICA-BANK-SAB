import React, { useEffect, useMemo, useState } from 'react';
import {
  Landmark,
  ArrowLeftRight,
  HeartHandshake,
  FileCheck2,
  Sparkles,
  Menu,
  X,
  LogOut,
  ShieldCheck,
  Presentation,
  Building2,
  LifeBuoy,
  Network,
} from 'lucide-react';
import {
  ChildBeneficiary,
  CurrencyCode,
  CURRENCY_RATES_FROM_USD,
  EvidenceEntry,
  GovernanceDecision,
  GovernedWalletLedger,
  LedgerEntry,
  LedgerSnapshot,
  verifyEvidenceChain,
} from './ledger/governedLedger';
import { sha256Hex } from './ledger/hash';
import { createSeededAfricaBankLedger } from './ledger/seedData';
import {
  AuthSession,
  ROLE_PROFILES,
  SecurityAction,
  SecurityRole,
  assertActionAuthorized,
  assertDepositAuthorized,
  assertTransferAuthorized,
  canViewAccount,
  hasRolePermission,
  requiresStepUpConfirmation,
} from './ledger/securityPolicy';
import {
  AuditReportData,
  ReceiptDocumentData,
  SecurityPostureInfo,
  buildAuditReport,
  buildReceiptFromEvidenceEntry,
  buildReceiptFromLedgerEntry,
} from './ledger/auditReport';
import {
  BankOfficeState,
  CardlessVoucher,
  ChannelSettlementRecord,
  ConnectedShop,
  HelpDeskTicket,
  LinkedBankAccount,
  MobileMoneyCorridor,
  SwiChannelKind,
  SwiSpineExecutionResult,
  VirtualCard,
  calculateNfcSpreadBreakdown,
  cancelCardlessVoucher,
  createSeededBankOfficeState,
  executeSwiSpineChannelPayment,
  redeemCardlessVoucher,
  verifyPartnerBankLink,
} from './ledger/swiSpineOffice';
import {
  CORRIDOR_LOCATIONS,
  ChildTransactionRecord,
  createSeededChildTransactions,
  evaluateChildTransactionGuard,
} from './ledger/childrenCurfew';
import {
  IncidentTriggerType,
  SecurityIncidentNotice,
  SystemHaltState,
  buildSecurityIncidentNotice,
  detectBrowserLocationSummary,
  formatCurrentLocalTimeHHmm,
} from './ledger/securityMonitor';
import { SecurityLoginView } from './components/SecurityLoginView';
import { OverviewView } from './components/OverviewView';
import { BankOfficeView } from './components/BankOfficeView';
import { HelpDeskView } from './components/HelpDeskView';
import { TransfersGuardrailsView } from './components/TransfersGuardrailsView';
import { ChildrensFundView } from './components/ChildrensFundView';
import { EvidenceAuditView } from './components/EvidenceAuditView';
import { TreasuryAdvisorView } from './components/TreasuryAdvisorView';
import { InvestorSwiView } from './components/InvestorSwiView';
import { SwiFinancialGatewayView } from './components/SwiFinancialGatewayView';
import {
  SwiEngineSnapshot,
  SwiFinancialServicesEngine,
  createSeededFinancialServicesEngine,
} from './financial_services/engine';
import { SampleDisclaimerBanner } from './components/SampleDisclaimerBanner';
import { ReceiptModal } from './components/ReceiptModal';
import { AuditReportModal } from './components/AuditReportModal';
import { SystemHaltOverlay } from './components/SystemHaltOverlay';

type TabId =
  | 'overview'
  | 'bank-office'
  | 'gateway'
  | 'help-desk'
  | 'transfers'
  | 'childrens-fund'
  | 'evidence'
  | 'advisor'
  | 'investor';

const STORAGE_KEY = 'africa-bank-governed-ledger-v1';
const OFFICE_STORAGE_KEY = 'africa-bank-office-v1';
const CHILD_TX_STORAGE_KEY = 'africa-bank-child-tx-v1';
const GATEWAY_STORAGE_KEY = 'africa-bank-swi-v1-gateway';

const NAV_ITEMS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Accounts & Treasury', icon: Landmark },
  { id: 'bank-office', label: 'Full Bank Office', icon: Building2 },
  { id: 'gateway', label: 'SWI Gateway & API', icon: Network },
  { id: 'help-desk', label: 'Help Desk & Helpline', icon: LifeBuoy },
  { id: 'transfers', label: 'Transfers & Guardrails', icon: ArrowLeftRight },
  { id: 'childrens-fund', label: "Children's Fund (75/25)", icon: HeartHandshake },
  { id: 'evidence', label: 'Evidence & Audit', icon: FileCheck2 },
  { id: 'advisor', label: 'Treasury AI Advisor', icon: Sparkles },
  { id: 'investor', label: 'Investor Pitch & SWI', icon: Presentation },
];

function loadInitialOfficeState(): BankOfficeState {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(OFFICE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BankOfficeState;
        if (parsed && Array.isArray(parsed.virtualCards) && Array.isArray(parsed.tickets)) {
          return {
            ...parsed,
            channelActivity: Array.isArray(parsed.channelActivity) ? parsed.channelActivity : [],
          };
        }
      }
    } catch {
      // Fallback to seeded office state
    }
  }
  return createSeededBankOfficeState();
}

function loadInitialLedger(): GovernedWalletLedger {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LedgerSnapshot;
        if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
          return new GovernedWalletLedger(parsed);
        }
      }
    } catch {
      // Fallback to seeded ledger if localStorage is invalid
    }
  }
  return createSeededAfricaBankLedger();
}

function loadInitialChildTransactions(): ChildTransactionRecord[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(CHILD_TX_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ChildTransactionRecord[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback to seeded child transactions
    }
  }
  return createSeededChildTransactions();
}

function loadInitialGatewayEngine(): SwiFinancialServicesEngine {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(GATEWAY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SwiEngineSnapshot;
        if (parsed && Array.isArray(parsed.participants) && parsed.ledger && Array.isArray(parsed.evidence)) {
          return new SwiFinancialServicesEngine(parsed);
        }
      }
    } catch {
      // Fallback to seeded gateway state
    }
  }
  return createSeededFinancialServicesEngine();
}

export default function App() {
  const [ledger, setLedger] = useState<GovernedWalletLedger>(() => loadInitialLedger());
  const [officeState, setOfficeState] = useState<BankOfficeState>(() => loadInitialOfficeState());
  const [childTransactions, setChildTransactions] = useState<ChildTransactionRecord[]>(() =>
    loadInitialChildTransactions()
  );
  const [gatewayEngine, setGatewayEngine] = useState<SwiFinancialServicesEngine>(() =>
    loadInitialGatewayEngine()
  );
  // Security credentials stay strictly in React memory (never persisted in localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [showPublicPitch, setShowPublicPitch] = useState(false);

  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [currency, setCurrency] = useState<CurrencyCode>(CurrencyCode.UDF);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [securityPosture, setSecurityPosture] = useState<SecurityPostureInfo | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocumentData | null>(null);
  const [activeAuditReport, setActiveAuditReport] = useState<AuditReportData | null>(null);
  const [haltState, setHaltState] = useState<SystemHaltState>({
    halted: false,
    activeIncident: null,
    incidents: [],
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger.toSnapshot()));
    } catch {
      // Ignore storage quota issues
    }
  }, [ledger]);

  useEffect(() => {
    try {
      window.localStorage.setItem(OFFICE_STORAGE_KEY, JSON.stringify(officeState));
    } catch {
      // Ignore storage quota issues
    }
  }, [officeState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHILD_TX_STORAGE_KEY, JSON.stringify(childTransactions));
    } catch {
      // Ignore storage quota issues
    }
  }, [childTransactions]);

  useEffect(() => {
    try {
      window.localStorage.setItem(GATEWAY_STORAGE_KEY, JSON.stringify(gatewayEngine.toSnapshot()));
    } catch {
      // Ignore storage quota issues
    }
  }, [gatewayEngine]);

  useEffect(() => {
    fetch('/api/security/posture')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.passcodeHashing) {
          setSecurityPosture(data as SecurityPostureInfo);
        }
      })
      .catch(() => {
        // Static public_html hosting does not expose /api/security/posture
      });

    fetch('/api/security/incidents')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.incidents)) {
          setHaltState((prev) => ({
            halted: Boolean(data.halted) || prev.halted,
            activeIncident: (data.activeHalt as SecurityIncidentNotice | null) ?? prev.activeIncident,
            incidents: data.incidents.length > 0 ? (data.incidents as SecurityIncidentNotice[]) : prev.incidents,
          }));
        }
      })
      .catch(() => {
        // Static public_html host fallback
      });
  }, []);

  const syncOfficeStateToServer = (nextState: BankOfficeState, tokenOverride?: string | null) => {
    const token = tokenOverride ?? authToken;
    if (!token || token.startsWith('static-')) return;
    void fetch('/api/office/state', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(nextState),
    }).catch(() => {
      // Hostinger static fallback or offline keeps localStorage synced
    });
  };

  useEffect(() => {
    if (!authToken || authToken.startsWith('static-')) return;
    let cancelled = false;
    fetch('/api/office/state', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (!data.initialized) {
          syncOfficeStateToServer(officeState, authToken);
          return;
        }
        if (data.state && Array.isArray(data.state.virtualCards)) {
          const srv = data.state as BankOfficeState;
          setOfficeState((prev) => ({
            virtualCards:
              srv.virtualCards.length > 0
                ? [
                    ...srv.virtualCards,
                    ...prev.virtualCards.filter(
                      (p) => !srv.virtualCards.some((s) => s.cardId === p.cardId)
                    ),
                  ]
                : prev.virtualCards,
            cardlessVouchers:
              srv.cardlessVouchers.length > 0
                ? [
                    ...srv.cardlessVouchers,
                    ...prev.cardlessVouchers.filter(
                      (p) => !srv.cardlessVouchers.some((s) => s.voucherId === p.voucherId)
                    ),
                  ]
                : prev.cardlessVouchers,
            linkedBanks:
              srv.linkedBanks.length > 0
                ? [
                    ...srv.linkedBanks,
                    ...prev.linkedBanks.filter(
                      (p) => !srv.linkedBanks.some((s) => s.linkId === p.linkId)
                    ),
                  ]
                : prev.linkedBanks,
            tickets: srv.tickets.length > 0 ? srv.tickets : prev.tickets,
            channelActivity:
              Array.isArray(srv.channelActivity) && srv.channelActivity.length > 0
                ? srv.channelActivity
                : prev.channelActivity ?? [],
          }));
        }
      })
      .catch(() => {
        // Static public_html fallback
      });
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  const syncGatewayStateToServer = (snapshot: SwiEngineSnapshot, tokenOverride?: string | null) => {
    const token = tokenOverride ?? authToken;
    if (!token || token.startsWith('static-')) return;
    void fetch('/api/v1/state', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(snapshot),
    }).catch(() => {
      // Static public_html fallback keeps localStorage synced
    });
  };

  useEffect(() => {
    if (!authToken || authToken.startsWith('static-')) return;
    let cancelled = false;
    fetch('/api/v1/state', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((env) => {
        if (cancelled || !env?.data) return;
        const srv = env.data as SwiEngineSnapshot;
        if (Array.isArray(srv.participants) && srv.ledger && Array.isArray(srv.evidence)) {
          setGatewayEngine((prev) => {
            const prevSnap = prev.toSnapshot();
            if (prevSnap.evidence.length >= srv.evidence.length) {
              syncGatewayStateToServer(prevSnap, authToken);
              return prev;
            }
            const next = new SwiFinancialServicesEngine(srv);
            next.setSystemHalted(haltState.halted);
            return next;
          });
        }
      })
      .catch(() => {
        // Static public_html fallback
      });
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  useEffect(() => {
    setGatewayEngine((prev) => {
      const next = prev.clone();
      next.setSystemHalted(haltState.halted);
      return next;
    });
  }, [haltState.halted]);

  const handleUpdateGatewayEngine = (next: SwiFinancialServicesEngine) => {
    next.setSystemHalted(haltState.halted);
    setGatewayEngine(next);
    syncGatewayStateToServer(next.toSnapshot());
  };

  const accounts = useMemo(() => ledger.getAccounts(), [ledger]);
  const entries = useMemo(() => ledger.getEntries(), [ledger]);
  const evidenceLog = useMemo(() => ledger.getEvidenceLog(), [ledger]);
  const childrenList = useMemo(() => ledger.getChildren(), [ledger]);

  const childrensFundAccount = useMemo(
    () => accounts.find((a) => a.id === 'CHILD-FUND'),
    [accounts]
  );
  const revenueAccount = useMemo(
    () => accounts.find((a) => a.id === 'REV-2026'),
    [accounts]
  );
  const companyReserveAccount = useMemo(
    () => accounts.find((a) => a.id === 'COMP-RES'),
    [accounts]
  );

  const childAllocations = useMemo(
    () => ledger.computeChildAllocations(childrensFundAccount?.balanceCents ?? 0),
    [ledger, childrensFundAccount]
  );

  const lastIdempotencyKey = useMemo(
    () => (entries.length > 0 ? entries[entries.length - 1].idempotencyKey : null),
    [entries]
  );

  const ledgerIntegrity = useMemo(() => verifyEvidenceChain(evidenceLog), [evidenceLog]);

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Accounts & Treasury';

  const dispatchItIncidentAndHalt = (input: {
    triggerType: IncidentTriggerType;
    severity?: 'CRITICAL_HALT' | 'ALERT';
    summary: string;
    operatorId?: string;
    localTime?: string;
    location?: string;
    brokenAtSeq?: number | null;
    forceHalt: boolean;
  }) => {
    const localTime = input.localTime ?? formatCurrentLocalTimeHHmm();
    const location = input.location ?? detectBrowserLocationSummary();
    const headHash = evidenceLog.at(-1)?.entryHash ?? 'GENESIS';
    const localNotice = buildSecurityIncidentNotice({
      triggerType: input.triggerType,
      severity: input.severity ?? (input.forceHalt ? 'CRITICAL_HALT' : 'ALERT'),
      summary: input.summary,
      operatorId: input.operatorId ?? session?.operatorId ?? 'SYSTEM_MONITOR',
      localTime,
      location,
      brokenAtSeq: input.brokenAtSeq ?? null,
      headHash,
      dispatchedToServer: false,
    });

    setHaltState((prev) => ({
      halted: input.forceHalt ? true : prev.halted,
      activeIncident: input.forceHalt ? localNotice : prev.activeIncident,
      incidents: [localNotice, ...prev.incidents].slice(0, 50),
    }));

    void fetch('/api/security/incident', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        triggerType: localNotice.triggerType,
        severity: localNotice.severity,
        summary: localNotice.summary,
        operatorId: localNotice.operatorId,
        localTime: localNotice.localTime,
        location: localNotice.location,
        evidenceHash: localNotice.evidenceHash,
        forceHalt: input.forceHalt,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        if (data?.incident) {
          const confirmed: SecurityIncidentNotice = {
            ...(data.incident as SecurityIncidentNotice),
            brokenAtSeq: localNotice.brokenAtSeq,
            dispatchedToServer: true,
          };
          setHaltState((prev) => ({
            halted: input.forceHalt ? true : prev.halted,
            activeIncident:
              input.forceHalt && prev.activeIncident?.incidentId === localNotice.incidentId
                ? confirmed
                : prev.activeIncident,
            incidents: prev.incidents.map((item) =>
              item.incidentId === localNotice.incidentId ? confirmed : item
            ),
          }));
        }
        return null;
      })
      .catch(() => {
        // Static public_html host fallback keeps local seal intact
      });
  };

  useEffect(() => {
    if (!ledgerIntegrity.valid && !haltState.halted) {
      dispatchItIncidentAndHalt({
        triggerType: 'LEDGER_CHAIN_TAMPER',
        severity: 'CRITICAL_HALT',
        summary: `Evidence hash-chain tampering detected at sequence #${ledgerIntegrity.brokenAtSeq}. Application HALTED and IT Security notified.`,
        operatorId: session?.operatorId ?? 'INTEGRITY_WATCHDOG',
        brokenAtSeq: ledgerIntegrity.brokenAtSeq,
        forceHalt: true,
      });
    }
  }, [ledgerIntegrity.valid, ledgerIntegrity.brokenAtSeq, haltState.halted]);

  const handleSystemHaltTriggered = (incident: SecurityIncidentNotice) => {
    const next = ledger.clone();
    if (verifyEvidenceChain(next.getEvidenceLog()).valid) {
      next.recordGovernanceEvent({
        decision: GovernanceDecision.HALT,
        action: `APP_HALT:${incident.triggerType}`,
        reason: `${incident.summary} [Time ${incident.localTime} | ${incident.location}] -> ${incident.itRecipient}`,
        authorizedBy: incident.operatorId,
      });
      setLedger(next);
    }
    setHaltState((prev) => ({
      halted: true,
      activeIncident: incident,
      incidents: [incident, ...prev.incidents.filter((i) => i.incidentId !== incident.incidentId)].slice(0, 50),
    }));
  };

  const handleTriggerTamperHalt = (triggerType: 'LEDGER_CHAIN_TAMPER' | 'MANUAL_PANIC_HALT') => {
    const summary =
      triggerType === 'LEDGER_CHAIN_TAMPER'
        ? `Live tampering anomaly flagged on SHA-256 chain by ${session?.operatorId ?? 'OPERATOR'}. Application HALTED and notice sent to IT Security.`
        : `Manual Security Panic HALT triggered by ${session?.operatorId ?? 'OPERATOR'}. Notice sent to IT Security.`;
    if (ledgerIntegrity.valid) {
      const next = ledger.clone();
      next.recordGovernanceEvent({
        decision: GovernanceDecision.HALT,
        action: `SECURITY_HALT:${triggerType}`,
        reason: summary,
        authorizedBy: session?.operatorId ?? 'OPERATOR',
      });
      setLedger(next);
    }
    dispatchItIncidentAndHalt({
      triggerType,
      severity: 'CRITICAL_HALT',
      summary,
      operatorId: session?.operatorId ?? 'OPERATOR',
      brokenAtSeq: triggerType === 'LEDGER_CHAIN_TAMPER' ? 1 : null,
      forceHalt: true,
    });
  };

  const finalizeRecovery = (recoveredToken: string, recoveredSession: AuthSession, resetTamperedLedger: boolean) => {
    const baseLedger =
      resetTamperedLedger || !ledgerIntegrity.valid ? createSeededAfricaBankLedger() : ledger.clone();
    baseLedger.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'SECURITY_HALT_CLEARED',
      reason: `Application HALT cleared and verified by ${recoveredSession.operatorId}.${
        resetTamperedLedger || !ledgerIntegrity.valid ? ' Verified ledger baseline restored.' : ''
      }`,
      authorizedBy: recoveredSession.operatorId,
    });
    setLedger(baseLedger);
    setAuthToken(recoveredToken);
    setSession(recoveredSession);
    setHaltState((prev) => ({
      halted: false,
      activeIncident: null,
      incidents: prev.incidents,
    }));
  };

  const handleRecoverWithBoardPasscode = async (
    boardPasscode: string,
    resetTamperedLedger: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!boardPasscode.trim()) {
      return { ok: false, error: 'Enter the Governance Board passcode to unlock.' };
    }
    const localTime = formatCurrentLocalTimeHHmm();
    const location = detectBrowserLocationSummary();

    try {
      const statusRes = await fetch('/api/auth/status');
      const contentType = statusRes.headers.get('content-type') || '';
      if (statusRes.status === 404 && !contentType.includes('application/json')) {
        if (boardPasscode.length < 8 || !/[A-Za-z]/.test(boardPasscode) || !/\d/.test(boardPasscode)) {
          return {
            ok: false,
            error: 'Governance Board recovery passcode requires at least 8 characters with letters and numbers.',
          };
        }
        const now = new Date();
        finalizeRecovery(
          `static-gov-${sha256Hex(now.toISOString()).slice(0, 24)}`,
          {
            operatorId: 'GOV-BOARD-01',
            displayName: ROLE_PROFILES[SecurityRole.GOVERNANCE_BOARD].title,
            role: SecurityRole.GOVERNANCE_BOARD,
            scopedAccountId: null,
            issuedAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + 7200_000).toISOString(),
          },
          resetTamperedLedger
        );
        return { ok: true };
      }

      const statusData = await statusRes.json();
      const boardClaimed = Boolean(statusData?.roles?.GOVERNANCE_BOARD?.claimed);
      const authEndpoint = boardClaimed ? '/api/auth/login' : '/api/auth/setup';
      const authRes = await fetch(authEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: SecurityRole.GOVERNANCE_BOARD,
          passcode: boardPasscode,
          localTime,
          location,
        }),
      });
      const authData = await authRes.json();
      if (!authRes.ok) {
        return { ok: false, error: authData?.error || 'Governance Board authentication failed.' };
      }

      const resumeRes = await fetch('/api/security/resume', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authData.token}` },
      });
      const resumeData = await resumeRes.json();
      if (!resumeRes.ok) {
        return { ok: false, error: resumeData?.error || 'Failed to clear server security halt.' };
      }

      finalizeRecovery(authData.token as string, authData.session as AuthSession, resetTamperedLedger);
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : 'Recovery request failed.' };
    }
  };

  const handleRecoverSignedInBoard = async (
    resetTamperedLedger: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!session || session.role !== SecurityRole.GOVERNANCE_BOARD || !authToken) {
      return { ok: false, error: 'Governance Board clearance required.' };
    }
    if (!authToken.startsWith('static-')) {
      try {
        const res = await fetch('/api/security/resume', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data?.error || 'Server refused security halt clearance.' };
        }
      } catch (err: unknown) {
        return { ok: false, error: err instanceof Error ? err.message : 'Unable to reach server resume API.' };
      }
    }
    finalizeRecovery(authToken, session, resetTamperedLedger);
    return { ok: true };
  };

  const recordRbacDeny = (next: GovernedWalletLedger, action: string, reason: string) => {
    next.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: `RBAC_ACCESS_DENY:${action}`,
      reason,
      authorizedBy: session?.operatorId ?? 'UNAUTHENTICATED',
    });
  };

  const handleAuthenticated = (payload: {
    token: string;
    session: AuthSession;
    mode: 'setup' | 'login';
  }) => {
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: payload.mode === 'setup' ? 'AUTH_ROLE_CLAIM' : 'AUTH_LOGIN',
      reason: `${ROLE_PROFILES[payload.session.role].title} authenticated (${ROLE_PROFILES[payload.session.role].clearanceLevel})${
        payload.session.scopedAccountId ? ` · scoped=${payload.session.scopedAccountId}` : ''
      }.`,
      authorizedBy: payload.session.operatorId,
    });
    setLedger(next);
    setAuthToken(payload.token);
    setSession(payload.session);
    setShowPublicPitch(false);
    setActiveTab('overview');
    setMobileNavOpen(false);
  };

  const handleFailedAuthAttempt = (role: SecurityRole, reason: string) => {
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'AUTH_LOGIN_DENY',
      reason: `${role}: ${reason}`,
      authorizedBy: `UNVERIFIED-${role}`,
    });
    setLedger(next);
  };

  const handleSwitchLogin = () => {
    const tokenSnapshot = authToken;
    const operatorSnapshot = session?.operatorId ?? 'UNKNOWN';
    const roleTitle = session ? ROLE_PROFILES[session.role].title : 'Operator';

    if (tokenSnapshot && !tokenSnapshot.startsWith('static-')) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenSnapshot}` },
      }).catch(() => {
        // Ignore network errors during local logout cleanup
      });
    }

    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'AUTH_LOGOUT',
      reason: `${roleTitle} signed out of active security session.`,
      authorizedBy: operatorSnapshot,
    });
    setLedger(next);
    setAuthToken(null);
    setSession(null);
    setShowPublicPitch(false);
    setActiveTab('overview');
    setMobileNavOpen(false);
  };

  const handleDepositToAccount = (
    accountId: string,
    amountCents: number,
    authorizedBy: string,
    note: string
  ) => {
    if (haltState.halted) return;
    const auth = assertDepositAuthorized(session, accountId);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'RECORD_DEPOSIT', auth.reason);
      setLedger(denied);
      return;
    }
    const next = ledger.clone();
    next.recordDeposit({
      txId: `TX-DEP-${next.getEntries().length + 1}`,
      idempotencyKey: `IDEMP-DEP-${Date.now().toString(36).toUpperCase()}`,
      creditAccount: accountId,
      amountCents,
      purpose: note,
      authorizedBy: authorizedBy || session?.operatorId || 'OPERATOR',
    });
    setLedger(next);
  };

  const handleExecuteTransfer = (input: {
    debitAccount: string;
    creditAccount: string;
    amountCents: number;
    purpose: string;
    authorizedBy: string;
    idempotencyKey: string;
    stepUpConfirmed: boolean;
  }):
    | { ok: true; txId: string; receiptHash: string }
    | { ok: false; errorType: string; message: string; receiptHash?: string } => {
    if (haltState.halted) {
      return {
        ok: false,
        errorType: 'SystemHaltError',
        message: 'Application is HALTED due to a security incident. All ledger movements are frozen.',
      };
    }
    const auth = assertTransferAuthorized(session, input.debitAccount);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'POST_TRANSFER', auth.reason);
      setLedger(denied);
      return {
        ok: false,
        errorType: 'SecurityAccessError',
        message: auth.reason,
        receiptHash: denied.getEvidenceLog().at(-1)?.entryHash,
      };
    }

    if (requiresStepUpConfirmation(input.amountCents) && !input.stepUpConfirmed) {
      const denied = ledger.clone();
      const reason = 'High-value transfer (>= 25,000.00 UDF) blocked without dual-control step-up attestation.';
      recordRbacDeny(denied, 'HIGH_VALUE_STEP_UP', reason);
      setLedger(denied);
      return {
        ok: false,
        errorType: 'StepUpRequiredError',
        message: reason,
        receiptHash: denied.getEvidenceLog().at(-1)?.entryHash,
      };
    }

    const next = ledger.clone();
    if (requiresStepUpConfirmation(input.amountCents) && input.stepUpConfirmed) {
      next.recordGovernanceEvent({
        decision: GovernanceDecision.ALLOW,
        action: 'HIGH_VALUE_ATTESTATION',
        reason: `Dual-control step-up verified for ${input.debitAccount} -> ${input.creditAccount}.`,
        debitAccount: input.debitAccount,
        creditAccount: input.creditAccount,
        amountCents: input.amountCents,
        authorizedBy: input.authorizedBy || session?.operatorId || 'OPERATOR',
      });
    }

    const txId = `TX-2026-${String(next.getEntries().length + 1).padStart(4, '0')}`;
    try {
      next.postTransfer({
        txId,
        idempotencyKey: input.idempotencyKey,
        debitAccount: input.debitAccount,
        creditAccount: input.creditAccount,
        amountCents: input.amountCents,
        purpose: input.purpose,
        authorizedBy: input.authorizedBy || session?.operatorId || 'OPERATOR',
      });
      setLedger(next);
      const latest = next.getEvidenceLog().at(-1);
      return {
        ok: true,
        txId,
        receiptHash: latest?.entryHash ?? '',
      };
    } catch (err: unknown) {
      setLedger(next);
      const latest = next.getEvidenceLog().at(-1);
      return {
        ok: false,
        errorType: err instanceof Error ? err.name : 'PolicyError',
        message: err instanceof Error ? err.message : 'Transfer rejected by ledger policy.',
        receiptHash: latest?.entryHash,
      };
    }
  };

  const handleTestLiveRail = (rail: string, reference: string, authorizedBy: string) => {
    const auth = assertActionAuthorized(session, SecurityAction.TEST_LIVE_RAIL);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'TEST_LIVE_RAIL', auth.reason);
      setLedger(denied);
      return {
        decision: 'HALT' as const,
        message: auth.reason,
        receiptHash: denied.getEvidenceLog().at(-1)?.entryHash,
      };
    }

    const next = ledger.clone();
    try {
      next.triggerLivePayment(rail, reference, authorizedBy || session?.operatorId || 'OPERATOR');
    } catch (err: unknown) {
      setLedger(next);
      const latest = next.getEvidenceLog().at(-1);
      return {
        decision: 'HALT' as const,
        message: err instanceof Error ? err.message : 'Live payment rail blocked.',
        receiptHash: latest?.entryHash,
      };
    }
    return {
      decision: 'HALT' as const,
      message: 'Live payment rail blocked.',
    };
  };

  const handleRunProfitSplit = (input: {
    fiscalYear: string;
    annualNetProfitCents: number;
    authorizedBy: string;
    stepUpConfirmed: boolean;
  }) => {
    if (haltState.halted) {
      return {
        ok: false as const,
        message: 'Application is HALTED. Governance Board recovery is required before allocating profit.',
      };
    }
    const auth = assertActionAuthorized(session, SecurityAction.RUN_PROFIT_SPLIT);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'RUN_PROFIT_SPLIT', auth.reason);
      setLedger(denied);
      return {
        ok: false as const,
        message: auth.reason,
      };
    }

    if (requiresStepUpConfirmation(input.annualNetProfitCents) && !input.stepUpConfirmed) {
      const denied = ledger.clone();
      const reason = 'High-value 75/25 profit allocation (>= 25,000.00 UDF) requires board step-up confirmation.';
      recordRbacDeny(denied, 'HIGH_VALUE_STEP_UP', reason);
      setLedger(denied);
      return {
        ok: false as const,
        message: reason,
      };
    }

    const next = ledger.clone();
    if (requiresStepUpConfirmation(input.annualNetProfitCents) && input.stepUpConfirmed) {
      next.recordGovernanceEvent({
        decision: GovernanceDecision.ALLOW,
        action: 'HIGH_VALUE_ATTESTATION',
        reason: `Governance Board dual-control step-up verified for ${input.fiscalYear} 75/25 profit allocation.`,
        debitAccount: 'REV-2026',
        creditAccount: 'CHILD-FUND',
        amountCents: input.annualNetProfitCents,
        authorizedBy: input.authorizedBy || session?.operatorId || 'GOV-BOARD-01',
      });
    }

    try {
      const [eChild, eComp] = next.allocateAnnualNetProfit({
        fiscalYear: input.fiscalYear,
        annualNetProfitCents: input.annualNetProfitCents,
        revenueAccount: 'REV-2026',
        childrensFundAccount: 'CHILD-FUND',
        companyReserveAccount: 'COMP-RES',
        authorizedBy: input.authorizedBy || session?.operatorId || 'GOV-BOARD-01',
      });
      setLedger(next);
      return {
        ok: true as const,
        childCents: eChild.amountCents,
        companyCents: eComp.amountCents,
      };
    } catch (err: unknown) {
      setLedger(next);
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : 'Unable to allocate annual net profit.',
      };
    }
  };

  const handleToggleChildActive = (childId: string) => {
    const auth = assertActionAuthorized(session, SecurityAction.MANAGE_BENEFICIARIES);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'TOGGLE_CHILD_ACTIVE', auth.reason);
      setLedger(denied);
      return;
    }
    const next = ledger.clone();
    next.toggleChildActive(childId);
    setLedger(next);
  };

  const handleToggleChildNeeds = (childId: string) => {
    const auth = assertActionAuthorized(session, SecurityAction.MANAGE_BENEFICIARIES);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'TOGGLE_CHILD_NEEDS', auth.reason);
      setLedger(denied);
      return;
    }
    const next = ledger.clone();
    next.toggleChildNeeds(childId);
    setLedger(next);
  };

  const handleAddChild = (child: ChildBeneficiary) => {
    const auth = assertActionAuthorized(session, SecurityAction.MANAGE_BENEFICIARIES);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'ADD_CHILD_BENEFICIARY', auth.reason);
      setLedger(denied);
      return;
    }
    const next = ledger.clone();
    next.addChildBeneficiary(child);
    setLedger(next);
  };

  const handleResetDemoLedger = () => {
    const auth = assertActionAuthorized(session, SecurityAction.TAMPER_TEST_EVIDENCE);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'RESET_LEDGER', auth.reason);
      setLedger(denied);
      return;
    }
    const fresh = createSeededAfricaBankLedger();
    if (session) {
      fresh.recordGovernanceEvent({
        decision: GovernanceDecision.ALLOW,
        action: 'LEDGER_SANDBOX_RESET',
        reason: `Sandbox ledger re-seeded by ${session.operatorId}.`,
        authorizedBy: session.operatorId,
      });
    }
    setLedger(fresh);
  };

  const handleOpenLedgerReceipt = (entry: LedgerEntry) => {
    setActiveReceipt(buildReceiptFromLedgerEntry(entry, evidenceLog, currency));
  };

  const handleOpenEvidenceReceipt = (entry: EvidenceEntry) => {
    setActiveReceipt(buildReceiptFromEvidenceEntry(entry, currency, evidenceLog));
  };

  const handleOpenAuditReport = () => {
    setActiveAuditReport(
      buildAuditReport({
        accounts,
        entries,
        evidenceLog,
        allocations: childAllocations,
        currency,
        session,
        securityPosture,
      })
    );
  };

  const handleExecuteChildTransaction = (input: {
    childId: string;
    amountCents: number;
    purpose: string;
    localTimeHHmm: string;
    locationId: string;
  }): {
    ok: boolean;
    decision: GovernanceDecision;
    message: string;
  } => {
    if (haltState.halted) {
      return {
        ok: false,
        decision: GovernanceDecision.HALT,
        message: 'Application is HALTED due to an active security incident. Child disbursements are frozen.',
      };
    }
    const auth = assertActionAuthorized(session, SecurityAction.EXECUTE_CHILD_TX);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'EXECUTE_CHILD_TX', auth.reason);
      setLedger(denied);
      return { ok: false, decision: GovernanceDecision.DENY, message: auth.reason };
    }

    const child = childrenList.find((c) => c.childId === input.childId);
    const location = CORRIDOR_LOCATIONS.find((l) => l.id === input.locationId) ?? CORRIDOR_LOCATIONS[0];
    if (!child) {
      return {
        ok: false,
        decision: GovernanceDecision.DENY,
        message: `Child beneficiary ${input.childId} not found.`,
      };
    }

    const guard = evaluateChildTransactionGuard({
      child,
      amountCents: input.amountCents,
      localTimeHHmm: input.localTimeHHmm,
      location,
    });

    const next = ledger.clone();
    const txId = `TX-CH-${String(childTransactions.length + 1).padStart(4, '0')}`;

    if (!guard.allowed) {
      next.recordGovernanceEvent({
        decision: guard.decision,
        action:
          guard.violationType === 'CURFEW_2100_0530' ? 'CHILD_CURFEW_HALT' : 'CHILD_TX_GEO_OR_POLICY_DENY',
        reason: guard.reason,
        debitAccount: 'CHILD-FUND',
        creditAccount: 'SETTLE-SADC-01',
        amountCents: input.amountCents,
        authorizedBy: session?.operatorId ?? 'OPERATOR',
      });
      setLedger(next);

      if (guard.violationType === 'CURFEW_2100_0530') {
        dispatchItIncidentAndHalt({
          triggerType: 'CURFEW_VIOLATION_ESCALATION',
          severity: 'ALERT',
          summary: guard.reason,
          operatorId: session?.operatorId ?? 'OPERATOR',
          localTime: input.localTimeHHmm,
          location: guard.locationSummary,
          forceHalt: false,
        });
      }

      const txRecord: ChildTransactionRecord = {
        txId,
        childId: child.childId,
        childName: child.fullName,
        amountCents: input.amountCents,
        purpose: input.purpose,
        localTimeHHmm: input.localTimeHHmm,
        locationLabel: `${location.city}, ${location.countryCode}`,
        countryCode: location.countryCode,
        coordinates: guard.coordinates,
        decision: guard.decision,
        reason: guard.reason,
        receiptHash: next.getEvidenceLog().at(-1)?.entryHash ?? '',
        recordedAt: new Date().toISOString(),
      };
      setChildTransactions((prev) => [txRecord, ...prev]);
      return { ok: false, decision: guard.decision, message: guard.reason };
    }

    try {
      const idempKey = `IDEMP-CH-${Date.now().toString(36).toUpperCase()}`;
      next.postTransfer({
        txId,
        idempotencyKey: idempKey,
        debitAccount: 'CHILD-FUND',
        creditAccount: 'SETTLE-SADC-01',
        amountCents: input.amountCents,
        purpose: `Child Disbursement (${child.childId}) [Time ${input.localTimeHHmm} | ${guard.locationSummary}] — ${input.purpose}`,
        authorizedBy: session?.operatorId ?? 'OPERATOR',
      });
      setLedger(next);
      const receiptHash = next.getEvidenceLog().at(-1)?.entryHash ?? '';
      const txRecord: ChildTransactionRecord = {
        txId,
        childId: child.childId,
        childName: child.fullName,
        amountCents: input.amountCents,
        purpose: input.purpose,
        localTimeHHmm: input.localTimeHHmm,
        locationLabel: `${location.city}, ${location.countryCode}`,
        countryCode: location.countryCode,
        coordinates: guard.coordinates,
        decision: GovernanceDecision.ALLOW,
        reason: guard.reason,
        receiptHash,
        recordedAt: new Date().toISOString(),
      };
      setChildTransactions((prev) => [txRecord, ...prev]);
      return { ok: true, decision: GovernanceDecision.ALLOW, message: guard.reason };
    } catch (err: unknown) {
      setLedger(next);
      const msg = err instanceof Error ? err.message : 'Unable to execute child disbursement.';
      return { ok: false, decision: GovernanceDecision.DENY, message: msg };
    }
  };

  const handleExecuteChannelPayment = (input: {
    channel: SwiChannelKind;
    walletId: string;
    amountCents: number;
    purpose: string;
    idempotencyKey: string;
    stepUpConfirmed: boolean;
    card?: VirtualCard;
    linkedBank?: LinkedBankAccount;
    shop?: ConnectedShop;
    corridor?: MobileMoneyCorridor;
    msisdn?: string;
  }): SwiSpineExecutionResult => {
    if (haltState.halted) {
      const haltMsg = 'Application is HALTED due to a security incident. All channel payments are frozen.';
      return {
        ok: false,
        channel: input.channel,
        txId: null,
        receiptHash: null,
        feeCents: 0,
        stages: [
          {
            module: 'swi-security-halt',
            gate: 'System Halt Lockout',
            decision: GovernanceDecision.HALT,
            detail: haltMsg,
          },
        ],
        message: haltMsg,
      };
    }
    const next = ledger.clone();
    const res = executeSwiSpineChannelPayment({
      ledger: next,
      session,
      ...input,
    });
    setLedger(next);

    if (res.ok && res.txId) {
      const spread =
        input.channel === 'NFC_SHOP_TAP' && input.shop
          ? calculateNfcSpreadBreakdown(input.amountCents, input.shop.feeBps)
          : null;
      const counterparty =
        input.shop?.name ??
        input.corridor?.provider ??
        input.linkedBank?.bankName ??
        input.card?.maskedPan ??
        'SETTLE-SADC-01';

      const record: ChannelSettlementRecord = {
        id: `CH-${Date.now().toString(36).toUpperCase()}`,
        channel: input.channel,
        walletId: input.walletId,
        counterparty,
        amountCents: input.amountCents,
        feeCents: res.feeCents,
        childrensFundProjectedCents: spread?.childrensFundShareCents ?? 0,
        txId: res.txId,
        receiptHash: res.receiptHash ?? '',
        recordedAt: new Date().toISOString(),
        operatorId: session?.operatorId ?? 'OPERATOR',
      };

      setOfficeState((prev) => {
        const nextState: BankOfficeState = {
          ...prev,
          virtualCards: input.card
            ? prev.virtualCards.map((c) =>
                c.cardId === input.card!.cardId
                  ? {
                      ...c,
                      spentCount: (c.spentCount ?? 0) + 1,
                      totalSpentCents: (c.totalSpentCents ?? 0) + input.amountCents,
                    }
                  : c
              )
            : prev.virtualCards,
          channelActivity: [record, ...(prev.channelActivity ?? [])].slice(0, 100),
        };
        syncOfficeStateToServer(nextState);
        return nextState;
      });
    }
    return res;
  };

  const handleIssueVirtualCard = (card: VirtualCard) => {
    if (haltState.halted || !canViewAccount(session, card.walletId)) return;
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'VIRTUAL_CARD_ISSUED',
      reason: `Issued ${card.network} (${card.maskedPan}) bound to ${card.walletId}.`,
      debitAccount: card.walletId,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        virtualCards: [card, ...prev.virtualCards],
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleUpdateVirtualCard = (cardId: string, patch: Partial<VirtualCard>) => {
    if (haltState.halted) return;
    const target = officeState.virtualCards.find((c) => c.cardId === cardId);
    if (!target || !canViewAccount(session, target.walletId)) return;
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'VIRTUAL_CARD_CONTROL',
      reason: `Updated card ${target.maskedPan} (${Object.entries(patch)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}).`,
      debitAccount: target.walletId,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        virtualCards: prev.virtualCards.map((c) => (c.cardId === cardId ? { ...c, ...patch } : c)),
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleCreateCardlessVoucher = (voucher: CardlessVoucher) => {
    if (haltState.halted) return;
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        cardlessVouchers: [voucher, ...prev.cardlessVouchers],
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleRedeemCardlessVoucher = (
    voucherCode: string,
    pinLastTwo: string,
    terminalId: string
  ): { ok: boolean; decision: GovernanceDecision; message: string; receiptHash: string } => {
    if (haltState.halted) {
      return {
        ok: false,
        decision: GovernanceDecision.HALT,
        message: 'Application is HALTED. ATM & Agent cash-out is frozen.',
        receiptHash: '',
      };
    }
    const next = ledger.clone();
    const res = redeemCardlessVoucher({
      ledger: next,
      session,
      vouchers: officeState.cardlessVouchers,
      voucherCode,
      pinLastTwo,
      terminalId,
    });
    setLedger(next);
    if (res.ok && res.voucher) {
      const updated = res.voucher;
      setOfficeState((prev) => {
        const nextState: BankOfficeState = {
          ...prev,
          cardlessVouchers: prev.cardlessVouchers.map((v) =>
            v.voucherId === updated.voucherId ? updated : v
          ),
        };
        syncOfficeStateToServer(nextState);
        return nextState;
      });
    }
    return {
      ok: res.ok,
      decision: res.decision,
      message: res.message,
      receiptHash: res.receiptHash,
    };
  };

  const handleCancelCardlessVoucher = (voucherId: string): { ok: boolean; message: string } => {
    if (haltState.halted) {
      return { ok: false, message: 'Application is HALTED. Cardless voucher refund is locked.' };
    }
    const target = officeState.cardlessVouchers.find((v) => v.voucherId === voucherId);
    if (!target) {
      return { ok: false, message: 'Cardless voucher not found.' };
    }
    const next = ledger.clone();
    const res = cancelCardlessVoucher({ ledger: next, session, voucher: target });
    setLedger(next);
    if (res.ok && res.voucher) {
      const updated = res.voucher;
      setOfficeState((prev) => {
        const nextState: BankOfficeState = {
          ...prev,
          cardlessVouchers: prev.cardlessVouchers.map((v) =>
            v.voucherId === voucherId ? updated : v
          ),
        };
        syncOfficeStateToServer(nextState);
        return nextState;
      });
    }
    return { ok: res.ok, message: res.message };
  };

  const handleAddLinkedBank = (bank: LinkedBankAccount) => {
    if (haltState.halted || !canViewAccount(session, bank.walletId)) return;
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'PARTNER_BANK_LINKED',
      reason: `Linked ${bank.bankName} (${bank.maskedAccount}) to ${bank.walletId} pending verification.`,
      debitAccount: bank.walletId,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        linkedBanks: [bank, ...prev.linkedBanks],
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleVerifyLinkedBank = (
    linkId: string,
    submittedCode: string
  ): { ok: boolean; message: string } => {
    if (haltState.halted) {
      return { ok: false, message: 'Application is HALTED. Partner bank verification is locked.' };
    }
    const target = officeState.linkedBanks.find((b) => b.linkId === linkId);
    if (!target) {
      return { ok: false, message: 'Partner bank link not found.' };
    }
    const next = ledger.clone();
    const res = verifyPartnerBankLink({
      ledger: next,
      session,
      link: target,
      submittedCode,
    });
    setLedger(next);
    if (res.ok && res.link) {
      const updated = res.link;
      setOfficeState((prev) => {
        const nextState: BankOfficeState = {
          ...prev,
          linkedBanks: prev.linkedBanks.map((b) => (b.linkId === linkId ? updated : b)),
        };
        syncOfficeStateToServer(nextState);
        return nextState;
      });
    }
    return { ok: res.ok, message: res.message };
  };

  const handleUpdateLinkedBankStatus = (linkId: string, status: LinkedBankAccount['status']) => {
    if (haltState.halted) return;
    const target = officeState.linkedBanks.find((b) => b.linkId === linkId);
    if (!target || !canViewAccount(session, target.walletId)) return;
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'PARTNER_BANK_STATUS',
      reason: `Partner bank link ${target.bankName} (${target.maskedAccount}) marked ${status}.`,
      debitAccount: target.walletId,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        linkedBanks: prev.linkedBanks.map((b) => (b.linkId === linkId ? { ...b, status } : b)),
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleCreateHelpTicket = (input: {
    category: HelpDeskTicket['category'];
    subject: string;
    channel: string;
    relatedRef: string;
    priority: HelpDeskTicket['priority'];
  }): HelpDeskTicket | null => {
    if (haltState.halted) return null;
    const ticketId = `HD-${Date.now().toString(36).toUpperCase()}`;
    const next = ledger.clone();
    const ev = next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'HELP_DESK_TICKET_OPENED',
      reason: `${ticketId} (${input.category}): ${input.subject}`,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    const ticket: HelpDeskTicket = {
      ticketId,
      category: input.category,
      subject: input.subject,
      channel: input.channel,
      relatedRef: input.relatedRef,
      priority: input.priority,
      status: 'OPEN',
      createdBy: session?.operatorId ?? 'OPERATOR',
      createdAt: new Date().toISOString(),
      evidenceHash: ev.entryHash,
    };
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        tickets: [ticket, ...prev.tickets],
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
    return ticket;
  };

  const handleUpdateTicketStatus = (
    ticketId: string,
    status: HelpDeskTicket['status'],
    resolutionNote?: string
  ) => {
    if (haltState.halted) return;
    const auth = assertActionAuthorized(session, SecurityAction.RESOLVE_SUPPORT_TICKET);
    if (!auth.ok) {
      const denied = ledger.clone();
      recordRbacDeny(denied, 'RESOLVE_SUPPORT_TICKET', auth.reason);
      setLedger(denied);
      return;
    }
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.ALLOW,
      action: 'HELP_DESK_TICKET_UPDATE',
      reason: `Ticket ${ticketId} moved to ${status}.`,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        tickets: prev.tickets.map((t) =>
          t.ticketId === ticketId ? { ...t, status, resolutionNote: resolutionNote ?? t.resolutionNote } : t
        ),
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
  };

  const handleEmergencyFreezeAllCards = () => {
    const next = ledger.clone();
    next.recordGovernanceEvent({
      decision: GovernanceDecision.HALT,
      action: 'EMERGENCY_CARD_FREEZE',
      reason: `Emergency Helpline Freeze executed by ${session?.operatorId ?? 'OPERATOR'} across scoped active virtual cards.`,
      authorizedBy: session?.operatorId ?? 'OPERATOR',
    });
    setLedger(next);
    setOfficeState((prev) => {
      const nextState: BankOfficeState = {
        ...prev,
        virtualCards: prev.virtualCards.map((c) =>
          canViewAccount(session, c.walletId) ? { ...c, frozen: true } : c
        ),
      };
      syncOfficeStateToServer(nextState);
      return nextState;
    });
    if (authToken && !authToken.startsWith('static-')) {
      void fetch('/api/office/emergency-freeze', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.incident) {
            setHaltState((prev) => ({
              ...prev,
              incidents: [data.incident as SecurityIncidentNotice, ...prev.incidents].slice(0, 50),
            }));
          }
        })
        .catch(() => {
          // Hostinger fallback keeps local freeze & evidence seal
        });
    }
  };

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  if (!session || !authToken) {
    if (showPublicPitch) {
      return (
        <div className="min-h-screen bg-slate-50 text-slate-900">
          <header className="border-b border-slate-200 bg-white px-6 py-4">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
              <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
                SWI AFRICA BANK SAB
              </span>
              <button
                type="button"
                onClick={() => setShowPublicPitch(false)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Role Sign-In
              </button>
            </div>
          </header>
          <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
            <InvestorSwiView
              accounts={accounts}
              evidenceLog={evidenceLog}
              allocations={childAllocations}
              currency={currency}
              securityPosture={securityPosture}
              onBackToLogin={() => setShowPublicPitch(false)}
            />
          </main>
        </div>
      );
    }

    return (
      <>
        <SecurityLoginView
          accounts={accounts}
          evidenceLog={evidenceLog}
          allocations={childAllocations}
          currency={currency}
          securityPosture={securityPosture}
          onAuthenticated={handleAuthenticated}
          onFailedAuthAttempt={handleFailedAuthAttempt}
          onSystemHaltTriggered={handleSystemHaltTriggered}
          onOpenPublicPitch={() => setShowPublicPitch(true)}
        />
        {haltState.halted && haltState.activeIncident && (
          <SystemHaltOverlay
            incident={haltState.activeIncident}
            integrityBroken={
              !ledgerIntegrity.valid || haltState.activeIncident.triggerType === 'LEDGER_CHAIN_TAMPER'
            }
            session={session}
            onRecoverWithBoardPasscode={handleRecoverWithBoardPasscode}
            onRecoverSignedInBoard={handleRecoverSignedInBoard}
          />
        )}
      </>
    );
  }

  const profile = ROLE_PROFILES[session.role];
  const canQueryAdvisor = hasRolePermission(session, SecurityAction.QUERY_AI_ADVISOR);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-6">
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect width="28" height="28" rx="6" fill="#0F172A" />
            <path d="M14 6L21 20H17.6L16.2 17H11.8L10.4 20H7L14 6ZM14 10.6L12.6 14.2H15.4L14 10.6Z" fill="#FFFFFF" />
            <rect x="7" y="21.5" width="14" height="1.5" rx="0.75" fill="#10B981" />
          </svg>
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            SWI AFRICA BANK SAB
          </span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-3 py-5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs text-slate-500">
          <div className="flex items-center gap-1.5 font-medium text-slate-900">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span className="truncate">{profile.title}</span>
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-700 truncate">{session.operatorId}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">{profile.clearanceLevel}</p>
          <button
            type="button"
            onClick={handleSwitchLogin}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Switch Login</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex w-64 flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
              <span className="font-display text-sm font-bold text-slate-900">SWI AFRICA BANK SAB</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 space-y-1 px-3 py-4">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-4 text-xs text-slate-500">
              <p className="font-medium text-slate-900 truncate">{profile.title}</p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-600 truncate">{session.operatorId}</p>
              <button
                type="button"
                onClick={handleSwitchLogin}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Switch Login</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 whitespace-nowrap lg:hidden">SWI AFRICA BANK SAB</span>
              <span className="text-slate-300 lg:hidden">/</span>
              <span className="truncate font-medium text-slate-600">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden xl:inline font-mono text-xs text-slate-500 whitespace-nowrap">
              {profile.clearanceLevel}
            </span>
            <label htmlFor="display-currency" className="sr-only">
              Display Currency
            </label>
            <select
              id="display-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
            >
              {Object.entries(CURRENCY_RATES_FROM_USD).map(([code, meta]) => (
                <option key={code} value={code}>
                  {code} · {meta.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleSwitchLogin}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Switch Login</span>
            </button>
            {canQueryAdvisor && (
              <button
                type="button"
                onClick={() => selectTab('advisor')}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Advisor</span>
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-8 sm:px-8">
          <SampleDisclaimerBanner compact />

          {activeTab === 'overview' && (
            <OverviewView
              session={session}
              accounts={accounts}
              entries={entries}
              evidenceLog={evidenceLog}
              currency={currency}
              onNavigate={selectTab}
              onDepositToAccount={handleDepositToAccount}
              onOpenReceipt={handleOpenLedgerReceipt}
            />
          )}

          {activeTab === 'bank-office' && (
            <BankOfficeView
              session={session}
              accounts={accounts}
              currency={currency}
              officeState={officeState}
              latestEvidence={evidenceLog.at(-1)}
              onExecuteChannelPayment={handleExecuteChannelPayment}
              onIssueVirtualCard={handleIssueVirtualCard}
              onUpdateVirtualCard={handleUpdateVirtualCard}
              onCreateCardlessVoucher={handleCreateCardlessVoucher}
              onRedeemCardlessVoucher={handleRedeemCardlessVoucher}
              onCancelCardlessVoucher={handleCancelCardlessVoucher}
              onAddLinkedBank={handleAddLinkedBank}
              onVerifyLinkedBank={handleVerifyLinkedBank}
              onUpdateLinkedBankStatus={handleUpdateLinkedBankStatus}
              onOpenEvidenceReceipt={handleOpenEvidenceReceipt}
              onNavigateHelpDesk={() => selectTab('help-desk')}
            />
          )}

          {activeTab === 'gateway' && (
            <SwiFinancialGatewayView
              engine={gatewayEngine}
              session={session}
              authToken={authToken}
              systemHalted={haltState.halted}
              onUpdateEngine={handleUpdateGatewayEngine}
            />
          )}

          {activeTab === 'help-desk' && (
            <HelpDeskView
              session={session}
              tickets={officeState.tickets}
              activeCardCount={
                officeState.virtualCards.filter(
                  (c) => !c.frozen && canViewAccount(session, c.walletId)
                ).length
              }
              onCreateTicket={handleCreateHelpTicket}
              onUpdateTicketStatus={handleUpdateTicketStatus}
              onEmergencyFreezeAllCards={handleEmergencyFreezeAllCards}
            />
          )}

          {activeTab === 'transfers' && (
            <TransfersGuardrailsView
              session={session}
              accounts={accounts}
              currency={currency}
              lastIdempotencyKey={lastIdempotencyKey}
              onExecuteTransfer={handleExecuteTransfer}
              onTestLiveRail={handleTestLiveRail}
              latestEvidence={evidenceLog.at(-1)}
              onOpenEvidenceReceipt={handleOpenEvidenceReceipt}
            />
          )}

          {activeTab === 'childrens-fund' && (
            <ChildrensFundView
              session={session}
              revenueAccount={revenueAccount}
              childrensFundAccount={childrensFundAccount}
              companyReserveAccount={companyReserveAccount}
              childrenList={childrenList}
              allocations={childAllocations}
              childTransactions={childTransactions}
              currency={currency}
              onRunProfitSplit={handleRunProfitSplit}
              onExecuteChildTransaction={handleExecuteChildTransaction}
              onToggleChildActive={handleToggleChildActive}
              onToggleChildNeeds={handleToggleChildNeeds}
              onAddChild={handleAddChild}
              onSwitchLogin={handleSwitchLogin}
            />
          )}

          {activeTab === 'evidence' && (
            <EvidenceAuditView
              session={session}
              evidenceLog={evidenceLog}
              itIncidents={haltState.incidents}
              currency={currency}
              onResetDemoLedger={handleResetDemoLedger}
              onTriggerTamperHalt={handleTriggerTamperHalt}
              onSwitchLogin={handleSwitchLogin}
              onOpenAuditReport={handleOpenAuditReport}
              onOpenEvidenceReceipt={handleOpenEvidenceReceipt}
            />
          )}

          {activeTab === 'advisor' && (
            <TreasuryAdvisorView
              session={session}
              authToken={authToken}
              accounts={accounts}
              entries={entries}
              evidenceLog={evidenceLog}
              allocations={childAllocations}
              currency={currency}
              onSwitchLogin={handleSwitchLogin}
            />
          )}

          {activeTab === 'investor' && (
            <InvestorSwiView
              accounts={accounts}
              evidenceLog={evidenceLog}
              allocations={childAllocations}
              currency={currency}
              securityPosture={securityPosture}
              onOpenAuditReport={
                hasRolePermission(session, SecurityAction.VIEW_EVIDENCE_AUDIT)
                  ? handleOpenAuditReport
                  : undefined
              }
            />
          )}
        </main>
      </div>

      <ReceiptModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
      <AuditReportModal
        report={activeAuditReport}
        accounts={accounts}
        allocations={childAllocations}
        onClose={() => setActiveAuditReport(null)}
      />
      {haltState.halted && haltState.activeIncident && (
        <SystemHaltOverlay
          incident={haltState.activeIncident}
          integrityBroken={
            !ledgerIntegrity.valid || haltState.activeIncident.triggerType === 'LEDGER_CHAIN_TAMPER'
          }
          session={session}
          onRecoverWithBoardPasscode={handleRecoverWithBoardPasscode}
          onRecoverSignedInBoard={handleRecoverSignedInBoard}
        />
      )}
    </div>
  );
}

