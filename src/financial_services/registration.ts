import {
  EntityKind,
  ISO4217Currency,
  RegisteredParticipant,
  RegistrationLifecycleState,
} from './contracts';

const ALLOWED_TRANSITIONS: Record<RegistrationLifecycleState, RegistrationLifecycleState[]> = {
  APPLICATION_RECEIVED: ['IDENTITY_PENDING', 'REJECTED', 'UNDER_REVIEW'],
  IDENTITY_PENDING: ['IDENTITY_VERIFIED', 'REJECTED', 'SUSPENDED', 'UNDER_REVIEW'],
  IDENTITY_VERIFIED: ['COMPLIANCE_REVIEW', 'REJECTED', 'SUSPENDED', 'UNDER_REVIEW'],
  COMPLIANCE_REVIEW: ['APPROVED', 'REJECTED', 'SUSPENDED', 'UNDER_REVIEW'],
  APPROVED: ['SERVICE_ENABLED', 'SUSPENDED', 'EXPIRED', 'REVOKED', 'UNDER_REVIEW'],
  SERVICE_ENABLED: ['SUSPENDED', 'EXPIRED', 'REVOKED', 'UNDER_REVIEW'],
  UNDER_REVIEW: ['IDENTITY_VERIFIED', 'COMPLIANCE_REVIEW', 'APPROVED', 'REJECTED', 'REVOKED'],
  REJECTED: [],
  SUSPENDED: ['UNDER_REVIEW', 'APPROVED', 'REVOKED'],
  EXPIRED: ['UNDER_REVIEW', 'REVOKED'],
  REVOKED: [],
};

const GOVERNANCE_AUTHORITIES = new Set(['GOVERNANCE_BOARD', 'TREASURY_OFFICER']);

export function createRegistrationApplication(input: {
  registrationId: string;
  kind: EntityKind;
  legalName: string;
  countryCode: string;
  categoryOrCapability: string;
  requestedScopes?: string[];
  callbackUrl?: string | null;
  supportedCurrencies?: ISO4217Currency[];
  custodyPartnerRef?: string | null;
  createdBy: string;
  nowIso?: string;
}): RegisteredParticipant {
  const nowIso = input.nowIso ?? new Date().toISOString();
  if (!input.legalName.trim()) {
    throw new Error('Legal name or applicant name is required for SWI registration.');
  }
  if (!input.categoryOrCapability.trim()) {
    throw new Error('Service category or capability declaration is required.');
  }

  return {
    registrationId: input.registrationId,
    kind: input.kind,
    legalName: input.legalName.trim(),
    countryCode: input.countryCode.trim().toUpperCase() || 'BW',
    categoryOrCapability: input.categoryOrCapability.trim(),
    state: 'APPLICATION_RECEIVED',
    verified: false,
    approved: false,
    authorized: false,
    serviceActive: false,
    liveAccess: false,
    requestedScopes: input.requestedScopes ? [...input.requestedScopes] : ['registration:read'],
    approvedScopes: [], // Registration never grants automatic scopes
    callbackUrl: input.callbackUrl?.trim() || null,
    supportedCurrencies: input.supportedCurrencies?.length ? [...input.supportedCurrencies] : ['BWP'],
    custodyPartnerRef: input.custodyPartnerRef ?? null,
    identityEvidenceRef: null,
    createdBy: input.createdBy,
    createdAt: nowIso,
    transitions: [
      {
        fromState: null,
        toState: 'APPLICATION_RECEIVED',
        authorityId: input.createdBy,
        authorityRole: 'APPLICANT',
        evidenceRef: `REG-INIT-${input.registrationId}`,
        reason: `Submitted ${input.kind} registration application (${input.legalName.trim()}). Registration alone grants zero payment authority.`,
        timestamp: nowIso,
      },
    ],
  };
}

export function transitionRegistrationState(input: {
  participant: RegisteredParticipant;
  targetState: RegistrationLifecycleState;
  authorityId: string;
  authorityRole: string;
  evidenceRef: string;
  reason: string;
  approvedScopes?: string[];
  identityEvidenceRef?: string;
  nowIso?: string;
}): RegisteredParticipant {
  const { participant, targetState, authorityId, authorityRole, evidenceRef, reason } = input;
  const nowIso = input.nowIso ?? new Date().toISOString();

  // Invariant: Self-approval & privilege escalation strictly forbidden
  if (
    participant.createdBy === authorityId &&
    ['COMPLIANCE_REVIEW', 'APPROVED', 'SERVICE_ENABLED'].includes(targetState)
  ) {
    throw new Error(
      `Authority escalation blocked: registrant ${authorityId} cannot self-approve or activate ${participant.registrationId}.`
    );
  }

  if (
    !GOVERNANCE_AUTHORITIES.has(authorityRole) &&
    ['IDENTITY_VERIFIED', 'COMPLIANCE_REVIEW', 'APPROVED', 'SERVICE_ENABLED', 'REJECTED', 'REVOKED'].includes(
      targetState
    )
  ) {
    throw new Error(
      `Insufficient governance authority (${authorityRole}): only SWI Governance Board or Treasury Officer can advance registration to ${targetState}.`
    );
  }

  if (!evidenceRef.trim() || !reason.trim()) {
    throw new Error('Every registration state transition requires an evidence reference and explicit reason.');
  }

  const allowedTargets = ALLOWED_TRANSITIONS[participant.state];
  if (!allowedTargets.includes(targetState)) {
    throw new Error(
      `Invalid registration transition from ${participant.state} -> ${targetState}. Lifecycle hierarchy enforces sequential verification.`
    );
  }

  if (targetState === 'SERVICE_ENABLED' && participant.kind === 'PARTNER') {
    const requested = new Set(participant.requestedScopes);
    const nextScopes = input.approvedScopes ?? [];
    for (const sc of nextScopes) {
      if (!requested.has(sc)) {
        throw new Error(`Scope ${sc} was not declared in requested_scopes for ${participant.registrationId}.`);
      }
    }
  }

  const verified =
    targetState === 'IDENTITY_VERIFIED' ||
    targetState === 'COMPLIANCE_REVIEW' ||
    targetState === 'APPROVED' ||
    targetState === 'SERVICE_ENABLED' ||
    (participant.verified && !['REJECTED', 'REVOKED'].includes(targetState));

  const approved =
    targetState === 'APPROVED' ||
    targetState === 'SERVICE_ENABLED' ||
    (participant.approved && !['REJECTED', 'REVOKED', 'SUSPENDED', 'EXPIRED'].includes(targetState));

  const authorized = targetState === 'SERVICE_ENABLED';
  const serviceActive = targetState === 'SERVICE_ENABLED';

  const nextApprovedScopes =
    targetState === 'SERVICE_ENABLED'
      ? input.approvedScopes && input.approvedScopes.length > 0
        ? [...input.approvedScopes]
        : participant.approvedScopes.length > 0
        ? participant.approvedScopes
        : ['registration:read']
      : ['SUSPENDED', 'REVOKED', 'REJECTED', 'EXPIRED'].includes(targetState)
      ? []
      : participant.approvedScopes;

  return {
    ...participant,
    state: targetState,
    verified,
    approved,
    authorized,
    serviceActive,
    liveAccess: false, // Live custody/execution stays off in v1.0
    approvedScopes: nextApprovedScopes,
    identityEvidenceRef: input.identityEvidenceRef ?? participant.identityEvidenceRef,
    transitions: [
      ...participant.transitions,
      {
        fromState: participant.state,
        toState: targetState,
        authorityId,
        authorityRole,
        evidenceRef,
        reason,
        timestamp: nowIso,
      },
    ],
  };
}

export function canParticipantTransact(participant: RegisteredParticipant): boolean {
  return (
    participant.state === 'SERVICE_ENABLED' &&
    participant.verified &&
    participant.approved &&
    participant.authorized &&
    participant.serviceActive
  );
}
