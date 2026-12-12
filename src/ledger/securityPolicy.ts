export enum SecurityRole {
  DEMO_USER = 'DEMO_USER',
  CUSTOMER = 'CUSTOMER',
  TREASURY_OFFICER = 'TREASURY_OFFICER',
  GOVERNANCE_BOARD = 'GOVERNANCE_BOARD',
}

export enum SecurityAction {
  VIEW_ALL_ACCOUNTS = 'VIEW_ALL_ACCOUNTS',
  RECORD_DEPOSIT = 'RECORD_DEPOSIT',
  POST_TRANSFER = 'POST_TRANSFER',
  OPERATE_BANK_CHANNELS = 'OPERATE_BANK_CHANNELS',
  EXECUTE_CHILD_TX = 'EXECUTE_CHILD_TX',
  RESOLVE_SUPPORT_TICKET = 'RESOLVE_SUPPORT_TICKET',
  TEST_LIVE_RAIL = 'TEST_LIVE_RAIL',
  RUN_PROFIT_SPLIT = 'RUN_PROFIT_SPLIT',
  MANAGE_BENEFICIARIES = 'MANAGE_BENEFICIARIES',
  VIEW_EVIDENCE_AUDIT = 'VIEW_EVIDENCE_AUDIT',
  TAMPER_TEST_EVIDENCE = 'TAMPER_TEST_EVIDENCE',
  QUERY_AI_ADVISOR = 'QUERY_AI_ADVISOR',
}

export interface AuthSession {
  operatorId: string;
  displayName: string;
  role: SecurityRole;
  scopedAccountId: string | null;
  issuedAt: string;
  expiresAt: string;
}

export interface RoleProfileMeta {
  role: SecurityRole;
  title: string;
  defaultOperatorId: string;
  summary: string;
  clearanceLevel: string;
  allowedActions: SecurityAction[];
}

export class SecurityAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecurityAccessError';
  }
}

export const ROLE_PROFILES: Record<SecurityRole, RoleProfileMeta> = {
  [SecurityRole.DEMO_USER]: {
    role: SecurityRole.DEMO_USER,
    title: 'Demo User (Sandbox Wallet)',
    defaultOperatorId: 'DEMO-USER-BW01',
    summary: 'Pre-configured sandbox login for CUST-BW-001, Bank Office channels, Child Curfew checks, and Evidence audit view.',
    clearanceLevel: 'Demo Tier · Sandbox Review',
    allowedActions: [
      SecurityAction.RECORD_DEPOSIT,
      SecurityAction.POST_TRANSFER,
      SecurityAction.OPERATE_BANK_CHANNELS,
      SecurityAction.EXECUTE_CHILD_TX,
      SecurityAction.VIEW_EVIDENCE_AUDIT,
    ],
  },
  [SecurityRole.CUSTOMER]: {
    role: SecurityRole.CUSTOMER,
    title: 'Customer Wallet Access',
    defaultOperatorId: 'CUST-HOLDER-BW',
    summary: 'Scoped access to your deposit wallet, Virtual Cards, Cardless Cash, Mobile Money, Shop NFC, and Help Desk.',
    clearanceLevel: 'Tier 1 · Scoped Depositor',
    allowedActions: [
      SecurityAction.RECORD_DEPOSIT,
      SecurityAction.POST_TRANSFER,
      SecurityAction.OPERATE_BANK_CHANNELS,
    ],
  },
  [SecurityRole.TREASURY_OFFICER]: {
    role: SecurityRole.TREASURY_OFFICER,
    title: 'Treasury Officer',
    defaultOperatorId: 'TREASURY-OFFICER-KM',
    summary: 'Corridor accounts, clearing, bank links, merchant NFC ops, Child Curfew checks, Help Desk triage, and AI Advisor.',
    clearanceLevel: 'Tier 2 · Treasury Operations',
    allowedActions: [
      SecurityAction.VIEW_ALL_ACCOUNTS,
      SecurityAction.RECORD_DEPOSIT,
      SecurityAction.POST_TRANSFER,
      SecurityAction.OPERATE_BANK_CHANNELS,
      SecurityAction.EXECUTE_CHILD_TX,
      SecurityAction.RESOLVE_SUPPORT_TICKET,
      SecurityAction.TEST_LIVE_RAIL,
      SecurityAction.VIEW_EVIDENCE_AUDIT,
      SecurityAction.QUERY_AI_ADVISOR,
    ],
  },
  [SecurityRole.GOVERNANCE_BOARD]: {
    role: SecurityRole.GOVERNANCE_BOARD,
    title: 'Governance Board & Auditor',
    defaultOperatorId: 'GOV-BOARD-01',
    summary: 'Full authority: 75/25 profit allocation, Child Registry, bank office controls, audit reports, halt recovery, and AI Advisor.',
    clearanceLevel: 'Tier 3 · Governance Authority',
    allowedActions: [
      SecurityAction.VIEW_ALL_ACCOUNTS,
      SecurityAction.RECORD_DEPOSIT,
      SecurityAction.POST_TRANSFER,
      SecurityAction.OPERATE_BANK_CHANNELS,
      SecurityAction.EXECUTE_CHILD_TX,
      SecurityAction.RESOLVE_SUPPORT_TICKET,
      SecurityAction.TEST_LIVE_RAIL,
      SecurityAction.RUN_PROFIT_SPLIT,
      SecurityAction.MANAGE_BENEFICIARIES,
      SecurityAction.VIEW_EVIDENCE_AUDIT,
      SecurityAction.TAMPER_TEST_EVIDENCE,
      SecurityAction.QUERY_AI_ADVISOR,
    ],
  },
};

export function hasRolePermission(session: AuthSession | null, action: SecurityAction): boolean {
  if (!session) return false;
  const profile = ROLE_PROFILES[session.role];
  if (!profile) return false;
  return profile.allowedActions.includes(action);
}

function isWalletScopedRole(role: SecurityRole): boolean {
  return role === SecurityRole.CUSTOMER || role === SecurityRole.DEMO_USER;
}

export function canViewAccount(session: AuthSession | null, accountId: string): boolean {
  if (!session) return false;
  if (hasRolePermission(session, SecurityAction.VIEW_ALL_ACCOUNTS)) {
    return true;
  }
  // Customer and Demo User roles can inspect their scoped deposit account
  return isWalletScopedRole(session.role) && session.scopedAccountId === accountId;
}

export function assertDepositAuthorized(
  session: AuthSession | null,
  targetAccountId: string
): { ok: true } | { ok: false; reason: string } {
  if (!session) {
    return { ok: false, reason: 'Authentication required to record a deposit.' };
  }
  if (!hasRolePermission(session, SecurityAction.RECORD_DEPOSIT)) {
    return { ok: false, reason: `Role ${session.role} is not authorized to record deposits.` };
  }
  if (isWalletScopedRole(session.role) && session.scopedAccountId !== targetAccountId) {
    return {
      ok: false,
      reason: `Scoped login (${session.scopedAccountId}) cannot deposit into ${targetAccountId}.`,
    };
  }
  return { ok: true };
}

export function assertTransferAuthorized(
  session: AuthSession | null,
  debitAccountId: string
): { ok: true } | { ok: false; reason: string } {
  if (!session) {
    return { ok: false, reason: 'Authentication required to execute a ledger transfer.' };
  }
  if (!hasRolePermission(session, SecurityAction.POST_TRANSFER)) {
    return { ok: false, reason: `Role ${session.role} cannot execute ledger transfers.` };
  }
  if (isWalletScopedRole(session.role) && session.scopedAccountId !== debitAccountId) {
    return {
      ok: false,
      reason: `Scoped login (${session.scopedAccountId}) cannot debit ${debitAccountId}.`,
    };
  }
  return { ok: true };
}

export const HIGH_VALUE_THRESHOLD_CENTS = 2_500_000; // 25,000.00 UDF

export function requiresStepUpConfirmation(amountCents: number): boolean {
  return Number.isSafeInteger(amountCents) && amountCents >= HIGH_VALUE_THRESHOLD_CENTS;
}

export function assertActionAuthorized(
  session: AuthSession | null,
  action: SecurityAction
): { ok: true } | { ok: false; reason: string } {
  if (!session) {
    return { ok: false, reason: `Authentication required for ${action}.` };
  }
  if (!hasRolePermission(session, action)) {
    return {
      ok: false,
      reason: `Access denied: ${ROLE_PROFILES[session.role].title} cannot perform ${action}.`,
    };
  }
  return { ok: true };
}

