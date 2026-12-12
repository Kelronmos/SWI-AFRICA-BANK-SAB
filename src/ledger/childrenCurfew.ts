import { ChildBeneficiary, CurrencyCode, GovernanceDecision, formatCents } from './governedLedger';

export const CHILD_CURFEW_START_MINUTES = 21 * 60; // 21:00 (2100)
export const CHILD_CURFEW_END_MINUTES = 5 * 60 + 30; // 05:30 (0530)

export interface CorridorLocation {
  id: string;
  city: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

export const CORRIDOR_LOCATIONS: CorridorLocation[] = [
  { id: 'LOC-BW-GBE', city: 'Gaborone', countryCode: 'BW', latitude: -24.6282, longitude: 25.9231, timezone: 'Africa/Gaborone' },
  { id: 'LOC-BW-MUB', city: 'Maun', countryCode: 'BW', latitude: -19.9953, longitude: 23.4181, timezone: 'Africa/Gaborone' },
  { id: 'LOC-ZA-JNB', city: 'Johannesburg', countryCode: 'ZA', latitude: -26.2041, longitude: 28.0473, timezone: 'Africa/Johannesburg' },
  { id: 'LOC-KE-NBO', city: 'Nairobi', countryCode: 'KE', latitude: -1.2921, longitude: 36.8219, timezone: 'Africa/Nairobi' },
  { id: 'LOC-NG-LOS', city: 'Lagos', countryCode: 'NG', latitude: 6.5244, longitude: 3.3792, timezone: 'Africa/Lagos' },
  { id: 'LOC-GH-ACC', city: 'Accra', countryCode: 'GH', latitude: 5.6037, longitude: -0.187, timezone: 'Africa/Accra' },
  { id: 'LOC-RW-KGL', city: 'Kigali', countryCode: 'RW', latitude: -1.9441, longitude: 30.0619, timezone: 'Africa/Kigali' },
  { id: 'LOC-TZ-JRO', city: 'Arusha', countryCode: 'TZ', latitude: -3.3869, longitude: 36.683, timezone: 'Africa/Dar_es_Salaam' },
];

export interface ChildTransactionRecord {
  txId: string;
  childId: string;
  childName: string;
  amountCents: number;
  purpose: string;
  localTimeHHmm: string;
  locationLabel: string;
  countryCode: string;
  coordinates: string;
  decision: GovernanceDecision;
  reason: string;
  receiptHash: string;
  recordedAt: string;
}

export interface ChildGuardResult {
  allowed: boolean;
  decision: GovernanceDecision;
  violationType: 'NONE' | 'CURFEW_2100_0530' | 'LOCATION_MISMATCH' | 'INACTIVE_BENEFICIARY' | 'INVALID_TIME_OR_AMOUNT';
  reason: string;
  locationSummary: string;
  coordinates: string;
}

export function parseTimeHHmmToMinutes(localTimeHHmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(localTimeHHmm.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/**
 * Mandatory Children Transaction Curfew: 21:00 through 05:30 local corridor time.
 * Blocked when time >= 21:00 (1260m) or time < 05:30 (330m). Allowed 05:30 .. 20:59.
 */
export function isWithinChildCurfew(localTimeHHmm: string): boolean {
  const mins = parseTimeHHmmToMinutes(localTimeHHmm);
  if (mins === null) return true; // Fail closed on malformed time
  return mins >= CHILD_CURFEW_START_MINUTES || mins < CHILD_CURFEW_END_MINUTES;
}

export function evaluateChildTransactionGuard(input: {
  child: ChildBeneficiary;
  amountCents: number;
  localTimeHHmm: string;
  location: CorridorLocation;
}): ChildGuardResult {
  const coordinates = `${input.location.latitude.toFixed(4)}, ${input.location.longitude.toFixed(4)}`;
  const locationSummary = `${input.location.city}, ${input.location.countryCode} (${coordinates}) · ${input.location.timezone}`;

  const parsedMins = parseTimeHHmmToMinutes(input.localTimeHHmm);
  if (parsedMins === null || !Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    return {
      allowed: false,
      decision: GovernanceDecision.DENY,
      violationType: 'INVALID_TIME_OR_AMOUNT',
      reason: 'Child transaction rejected: valid HH:mm local time and positive UDF cents required.',
      locationSummary,
      coordinates,
    };
  }

  if (!input.child.active) {
    return {
      allowed: false,
      decision: GovernanceDecision.DENY,
      violationType: 'INACTIVE_BENEFICIARY',
      reason: `Beneficiary ${input.child.childId} (${input.child.fullName}) is paused and cannot receive disbursements.`,
      locationSummary,
      coordinates,
    };
  }

  if (isWithinChildCurfew(input.localTimeHHmm)) {
    return {
      allowed: false,
      decision: GovernanceDecision.HALT,
      violationType: 'CURFEW_2100_0530',
      reason: `Curfew HALT (21:00–05:30): Child transaction for ${input.child.fullName} (${input.child.childId}) blocked at ${input.localTimeHHmm} in ${locationSummary}. IT Security alerted.`,
      locationSummary,
      coordinates,
    };
  }

  if (input.location.countryCode !== input.child.countryCode) {
    return {
      allowed: false,
      decision: GovernanceDecision.DENY,
      violationType: 'LOCATION_MISMATCH',
      reason: `Geo-Boundary DENY: Terminal location ${input.location.city}, ${input.location.countryCode} mismatches beneficiary country ${input.child.countryCode} at ${input.localTimeHHmm}.`,
      locationSummary,
      coordinates,
    };
  }

  return {
    allowed: true,
    decision: GovernanceDecision.ALLOW,
    violationType: 'NONE',
    reason: `Approved daytime child disbursement (${formatCents(
      input.amountCents,
      CurrencyCode.UDF
    )}) at ${input.localTimeHHmm} in ${locationSummary}.`,
    locationSummary,
    coordinates,
  };
}

export function createSeededChildTransactions(): ChildTransactionRecord[] {
  return [
    {
      txId: 'TX-CH-SEED-001',
      childId: 'CH-BW-001',
      childName: 'Kabo Motsumi',
      amountCents: 35_000,
      purpose: 'Gaborone Primary STEM school tuition & nutrition (Sample)',
      localTimeHHmm: '10:15',
      locationLabel: 'Gaborone, BW',
      countryCode: 'BW',
      coordinates: '-24.6282, 25.9231',
      decision: GovernanceDecision.ALLOW,
      reason: 'Approved daytime child disbursement (UDF 350.00) at 10:15 in Gaborone, BW (-24.6282, 25.9231) · Africa/Gaborone.',
      receiptHash: 'seeded-child-curfew-verified-001',
      recordedAt: '2026-12-01T08:15:00.000Z',
    },
    {
      txId: 'TX-CH-SEED-002',
      childId: 'CH-KE-004',
      childName: 'Amina Wanjiku',
      amountCents: 45_000,
      purpose: 'Nairobi Special Education therapy & mobility grant (Sample)',
      localTimeHHmm: '14:40',
      locationLabel: 'Nairobi, KE',
      countryCode: 'KE',
      coordinates: '-1.2921, 36.8219',
      decision: GovernanceDecision.ALLOW,
      reason: 'Approved daytime child disbursement (UDF 450.00) at 14:40 in Nairobi, KE (-1.2921, 36.8219) · Africa/Nairobi.',
      receiptHash: 'seeded-child-curfew-verified-002',
      recordedAt: '2026-12-02T11:40:00.000Z',
    },
  ];
}
