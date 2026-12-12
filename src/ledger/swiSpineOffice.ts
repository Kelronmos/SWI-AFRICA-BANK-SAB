import {
  CurrencyCode,
  GovernanceDecision,
  GovernedWalletLedger,
  formatCents,
  mulDivHalfUp,
} from './governedLedger';
import {
  AuthSession,
  SecurityAction,
  SecurityRole,
  assertTransferAuthorized,
  canViewAccount,
  requiresStepUpConfirmation,
} from './securityPolicy';

export type SwiChannelKind =
  | 'VIRTUAL_CARD_SPEND'
  | 'CARDLESS_ISSUE'
  | 'MOBILE_MONEY_BRIDGE'
  | 'INTERBANK_SETTLEMENT'
  | 'NFC_SHOP_TAP';

export interface SwiSpineStage {
  module: string;
  gate: string;
  decision: GovernanceDecision;
  detail: string;
}

export interface SwiSpineExecutionResult {
  ok: boolean;
  channel: SwiChannelKind;
  txId: string | null;
  receiptHash: string | null;
  feeCents: number;
  stages: SwiSpineStage[];
  message: string;
}

export interface VirtualCard {
  cardId: string;
  walletId: string;
  holderName: string;
  network: 'UDF Virtual Visa' | 'UDF Pan-African Verve';
  maskedPan: string;
  expiry: string;
  limitCents: number;
  nfcEnabled: boolean;
  onlineEnabled: boolean;
  frozen: boolean;
  createdAt: string;
  spentCount?: number;
  totalSpentCents?: number;
}

export interface CardlessVoucher {
  voucherId: string;
  walletId: string;
  code: string;
  pinLastTwo: string;
  amountCents: number;
  channel: 'ATM Cash-Out' | 'Agent Kiosk';
  status: 'ACTIVE' | 'REDEEMED' | 'CANCELLED';
  txId: string;
  createdAt: string;
  expiresAt: string;
  redeemedAt?: string;
  cancelledAt?: string;
  redeemTerminal?: string;
}

export interface LinkedBankAccount {
  linkId: string;
  walletId: string;
  bankName: string;
  countryCode: string;
  swiftOrBranch: string;
  maskedAccount: string;
  status: 'PENDING_VERIFY' | 'VERIFIED' | 'REVOKED';
  verificationCode?: string;
  linkedAt: string;
  verifiedAt?: string;
}

export interface ConnectedShop {
  shopId: string;
  name: string;
  city: string;
  countryCode: string;
  category: string;
  nfcTerminalId: string;
  feeBps: number;
}

export interface MobileMoneyCorridor {
  id: string;
  provider: string;
  countryCode: string;
  displayCurrency: CurrencyCode;
  samplePrefix: string;
  dialCode: string;
  localPrefixHint: string;
  settlementWindow: string;
}

export interface HelpDeskTicket {
  ticketId: string;
  category:
    | 'Virtual Card Dispute'
    | 'Cardless Voucher Support'
    | 'Mobile Money Bridge'
    | 'Interbank Link Verification'
    | 'NFC Shop Terminal'
    | 'Fraud & Emergency Lock';
  subject: string;
  channel: string;
  relatedRef: string;
  priority: 'NORMAL' | 'URGENT' | 'SECURITY_FREEZE';
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
  createdBy: string;
  createdAt: string;
  evidenceHash?: string;
  resolutionNote?: string;
}

export interface HelplineDesk {
  region: string;
  deskName: string;
  tollFree: string;
  hours: string;
  specialty: string;
}

export interface ChannelSettlementRecord {
  id: string;
  channel: SwiChannelKind;
  walletId: string;
  counterparty: string;
  amountCents: number;
  feeCents: number;
  childrensFundProjectedCents: number;
  txId: string;
  receiptHash: string;
  recordedAt: string;
  operatorId: string;
}

export interface BankOfficeState {
  virtualCards: VirtualCard[];
  cardlessVouchers: CardlessVoucher[];
  linkedBanks: LinkedBankAccount[];
  tickets: HelpDeskTicket[];
  channelActivity?: ChannelSettlementRecord[];
}

export const MIN_CARD_LIMIT_CENTS = 10_000; // UDF 100.00
export const MAX_CARD_LIMIT_CENTS = 100_000_000; // UDF 1,000,000.00

export const PARTNER_SHOPS: ConnectedShop[] = [
  {
    shopId: 'SHOP-BW-CHOPPIES',
    name: 'Choppies Superstore (Sample)',
    city: 'Gaborone',
    countryCode: 'BW',
    category: 'Groceries & Essentials',
    nfcTerminalId: 'NFC-BW-0419',
    feeBps: 50,
  },
  {
    shopId: 'SHOP-ZA-CHECKERS',
    name: 'Checkers Sandton Fresh (Sample)',
    city: 'Johannesburg',
    countryCode: 'ZA',
    category: 'Retail & Provisions',
    nfcTerminalId: 'NFC-ZA-2280',
    feeBps: 50,
  },
  {
    shopId: 'SHOP-KE-NAIVAS',
    name: 'Naivas Westlands Market (Sample)',
    city: 'Nairobi',
    countryCode: 'KE',
    category: 'Supermarket & Pharmacy',
    nfcTerminalId: 'NFC-KE-7105',
    feeBps: 50,
  },
  {
    shopId: 'SHOP-GH-MELCOM',
    name: 'Melcom Accra Central (Sample)',
    city: 'Accra',
    countryCode: 'GH',
    category: 'Household & Tech',
    nfcTerminalId: 'NFC-GH-3318',
    feeBps: 50,
  },
  {
    shopId: 'SHOP-NG-SHOPRITE',
    name: 'Shoprite Victoria Island (Sample)',
    city: 'Lagos',
    countryCode: 'NG',
    category: 'Merchant Goods',
    nfcTerminalId: 'NFC-NG-5591',
    feeBps: 50,
  },
];

export const MOBILE_MONEY_CORRIDORS: MobileMoneyCorridor[] = [
  {
    id: 'MPESA-KE',
    provider: 'M-Pesa Kenya (Sample)',
    countryCode: 'KE',
    displayCurrency: CurrencyCode.KES,
    samplePrefix: '+254 7',
    dialCode: '254',
    localPrefixHint: '+254 7xx / +254 1xx',
    settlementWindow: 'Instant Corridor Clearing',
  },
  {
    id: 'ORANGE-BW',
    provider: 'Orange Money Botswana (Sample)',
    countryCode: 'BW',
    displayCurrency: CurrencyCode.BWP,
    samplePrefix: '+267 7',
    dialCode: '267',
    localPrefixHint: '+267 7x xxx xxx',
    settlementWindow: 'Instant SADC Clearing',
  },
  {
    id: 'MTN-GH',
    provider: 'MTN MoMo Ghana (Sample)',
    countryCode: 'GH',
    displayCurrency: CurrencyCode.GHS,
    samplePrefix: '+233 24',
    dialCode: '233',
    localPrefixHint: '+233 24 / 54 / 55 / 59',
    settlementWindow: 'Sub-60s Bridge Release',
  },
  {
    id: 'VODACOM-ZA',
    provider: 'Vodacom M-Pesa Corridor (Sample)',
    countryCode: 'ZA',
    displayCurrency: CurrencyCode.ZAR,
    samplePrefix: '+27 82',
    dialCode: '27',
    localPrefixHint: '+27 6x / 7x / 8x',
    settlementWindow: 'Instant SADC Clearing',
  },
  {
    id: 'PAGA-NG',
    provider: 'Nigeria Instant MoMo (Sample)',
    countryCode: 'NG',
    displayCurrency: CurrencyCode.NGN,
    samplePrefix: '+234 80',
    dialCode: '234',
    localPrefixHint: '+234 70 / 80 / 81 / 90',
    settlementWindow: 'Instant West Africa Clearing',
  },
];

export const PARTNER_BANKS_DIRECTORY = [
  { bankName: 'First National Bank (FNB) — Sample', countryCode: 'BW / ZA', swiftOrBranch: 'FIRNBWGX' },
  { bankName: 'Standard Bank Group — Sample', countryCode: 'ZA / PAN-AFRICA', swiftOrBranch: 'SBZAZAJJ' },
  { bankName: 'Equity Bank Kenya — Sample', countryCode: 'KE', swiftOrBranch: 'EQBLKENA' },
  { bankName: 'Access Bank Plc — Sample', countryCode: 'NG / GH', swiftOrBranch: 'ABNGNGLA' },
  { bankName: 'Botswana Savings Bank — Sample', countryCode: 'BW', swiftOrBranch: 'BSBOBWGX' },
];

export const BANK_HELPLINES: HelplineDesk[] = [
  {
    region: 'Pan-African Fraud & Card Lock',
    deskName: '24/7 Emergency Freeze Helpline',
    tollFree: '+267 800 550 911 (Sample)',
    hours: '24/7 · Immediate SWI Lock',
    specialty: 'Instant card freeze, cardless cancellation, and HALT override audit',
  },
  {
    region: 'Botswana & SADC Desk',
    deskName: 'Gaborone Treasury Support',
    tollFree: '+267 390 0140 (Sample)',
    hours: '06:00 – 22:00 CAT',
    specialty: 'UDF clearing, Orange Money bridge, FNB / BSB interbank links',
  },
  {
    region: 'South Africa Corridor',
    deskName: 'Johannesburg Merchant & NFC Desk',
    tollFree: '+27 800 112 408 (Sample)',
    hours: '24/7 Automated + Live Desk',
    specialty: 'Shop NFC terminals, Standard Bank settlement, and corporate deposits',
  },
  {
    region: 'East & West Africa Desk',
    deskName: 'Nairobi / Accra / Lagos Help Desk',
    tollFree: '+254 800 721 309 (Sample)',
    hours: '24/7 Corridor Coverage',
    specialty: 'M-Pesa / MTN MoMo bridge tracking and Childrens Fund verification',
  },
];

export function createSeededBankOfficeState(): BankOfficeState {
  return {
    virtualCards: [
      {
        cardId: 'VC-BW-4812',
        walletId: 'CUST-BW-001',
        holderName: 'Gaborone SME Holder (Sample)',
        network: 'UDF Virtual Visa',
        maskedPan: '4592 •••• •••• 4812',
        expiry: '08/29',
        limitCents: 2_000_000, // UDF 20,000.00
        nfcEnabled: true,
        onlineEnabled: true,
        frozen: false,
        createdAt: '2026-11-18T08:00:00.000Z',
        spentCount: 0,
        totalSpentCents: 0,
      },
      {
        cardId: 'VC-ZA-9034',
        walletId: 'CUST-ZA-002',
        holderName: 'Johannesburg Corridor (Sample)',
        network: 'UDF Pan-African Verve',
        maskedPan: '5061 •••• •••• 9034',
        expiry: '11/29',
        limitCents: 3_500_000, // UDF 35,000.00
        nfcEnabled: true,
        onlineEnabled: true,
        frozen: false,
        createdAt: '2026-11-20T10:30:00.000Z',
        spentCount: 0,
        totalSpentCents: 0,
      },
      {
        cardId: 'VC-KE-7120',
        walletId: 'CUST-KE-003',
        holderName: 'Nairobi Mobility Desk (Sample)',
        network: 'UDF Virtual Visa',
        maskedPan: '4592 •••• •••• 7120',
        expiry: '04/30',
        limitCents: 1_500_000, // UDF 15,000.00
        nfcEnabled: true,
        onlineEnabled: true,
        frozen: false,
        createdAt: '2026-11-24T14:00:00.000Z',
        spentCount: 0,
        totalSpentCents: 0,
      },
    ],
    cardlessVouchers: [
      {
        voucherId: 'CL-2026-101',
        walletId: 'CUST-BW-001',
        code: 'AB-4829-1104',
        pinLastTwo: '42',
        amountCents: 25_000, // UDF 250.00
        channel: 'ATM Cash-Out',
        status: 'ACTIVE',
        txId: 'TX-SEED-CARDLESS-101',
        createdAt: '2026-12-02T09:15:00.000Z',
        expiresAt: '2030-12-31T23:59:59.000Z',
      },
    ],
    linkedBanks: [
      {
        linkId: 'LNK-FNB-BW-01',
        walletId: 'CUST-BW-001',
        bankName: 'First National Bank (FNB) — Sample',
        countryCode: 'BW',
        swiftOrBranch: 'FIRNBWGX',
        maskedAccount: '•••• •••• 6204',
        status: 'VERIFIED',
        verificationCode: 'SWI-FNB-6204',
        linkedAt: '2026-11-15T12:00:00.000Z',
        verifiedAt: '2026-11-15T12:05:00.000Z',
      },
      {
        linkId: 'LNK-BSB-BW-02',
        walletId: 'CUST-BW-001',
        bankName: 'Botswana Savings Bank — Sample',
        countryCode: 'BW',
        swiftOrBranch: 'BSBOBWGX',
        maskedAccount: '•••• •••• 3108',
        status: 'PENDING_VERIFY',
        verificationCode: 'SWI-BSB-3108',
        linkedAt: '2026-12-01T10:15:00.000Z',
      },
      {
        linkId: 'LNK-STD-ZA-02',
        walletId: 'CUST-ZA-002',
        bankName: 'Standard Bank Group — Sample',
        countryCode: 'ZA',
        swiftOrBranch: 'SBZAZAJJ',
        maskedAccount: '•••• •••• 8819',
        status: 'VERIFIED',
        verificationCode: 'SWI-STD-8819',
        linkedAt: '2026-11-19T16:10:00.000Z',
        verifiedAt: '2026-11-19T16:14:00.000Z',
      },
    ],
    tickets: [
      {
        ticketId: 'HD-2026-001',
        category: 'NFC Shop Terminal',
        subject: 'Confirm Choppies Gaborone NFC settlement clearing window',
        channel: 'NFC Tap-to-Pay',
        relatedRef: 'NFC-BW-0419',
        priority: 'NORMAL',
        status: 'RESOLVED',
        createdBy: 'HOLDER-CUST-BW-001',
        createdAt: '2026-12-01T11:20:00.000Z',
        evidenceHash: '09e6497715f4a1c38d2a9a7d6c4e1f90c3e8e4a8d2c6f1b4d8e2c7f3a1b90419',
        resolutionNote: 'Verified instant UDF clearing into SETTLE-SADC-01 with SHA-256 receipt.',
      },
    ],
    channelActivity: [],
  };
}

export function normalizeCardlessCode(rawCode: string): string {
  const digits = rawCode.replace(/[^\d]/g, '');
  if (digits.length !== 8) return rawCode.trim().toUpperCase();
  return `AB-${digits.slice(0, 4)}-${digits.slice(4, 8)}`;
}

export function isValidMsisdn(msisdn: string): boolean {
  const digits = msisdn.replace(/[^\d]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function validateCorridorMsisdn(
  msisdn: string,
  corridor?: MobileMoneyCorridor
): { ok: true; normalizedDigits: string } | { ok: false; reason: string } {
  const digits = msisdn.replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return { ok: false, reason: 'Enter a valid mobile money phone number (8–15 digits).' };
  }
  if (!corridor) {
    return { ok: true, normalizedDigits: digits };
  }
  if (digits.startsWith(corridor.dialCode)) {
    return { ok: true, normalizedDigits: digits };
  }
  // Allow national 0-prefixed local format (e.g. 07... or 024...) when unambiguous
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 11) {
    return { ok: true, normalizedDigits: `${corridor.dialCode}${digits.slice(1)}` };
  }
  return {
    ok: false,
    reason: `${corridor.provider} requires a number starting with +${corridor.dialCode} (or national 0-prefix), e.g. ${corridor.localPrefixHint}.`,
  };
}

export function calculateNfcSpreadBreakdown(amountCents: number, feeBps = 50): {
  grossCents: number;
  feeCents: number;
  merchantNetCents: number;
  childrensFundShareCents: number;
  companyReserveShareCents: number;
} {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return {
      grossCents: 0,
      feeCents: 0,
      merchantNetCents: 0,
      childrensFundShareCents: 0,
      companyReserveShareCents: 0,
    };
  }
  const feeCents = mulDivHalfUp(amountCents, feeBps, 10_000);
  const merchantNetCents = amountCents - feeCents;
  const childrensFundShareCents = mulDivHalfUp(feeCents, 75, 100);
  const companyReserveShareCents = feeCents - childrensFundShareCents;
  return {
    grossCents: amountCents,
    feeCents,
    merchantNetCents,
    childrensFundShareCents,
    companyReserveShareCents,
  };
}

export function validateCardLimitCents(limitCents: number): { ok: true } | { ok: false; reason: string } {
  if (!Number.isSafeInteger(limitCents) || limitCents < MIN_CARD_LIMIT_CENTS) {
    return {
      ok: false,
      reason: `Per-transaction card limit must be at least ${formatCents(MIN_CARD_LIMIT_CENTS, CurrencyCode.UDF)}.`,
    };
  }
  if (limitCents > MAX_CARD_LIMIT_CENTS) {
    return {
      ok: false,
      reason: `Per-transaction card limit cannot exceed ${formatCents(MAX_CARD_LIMIT_CENTS, CurrencyCode.UDF)}.`,
    };
  }
  return { ok: true };
}

export function redeemCardlessVoucher(input: {
  ledger: GovernedWalletLedger;
  session: AuthSession | null;
  vouchers: CardlessVoucher[];
  voucherCode: string;
  pinLastTwo: string;
  terminalId?: string;
  nowIso?: string;
}): {
  ok: boolean;
  decision: GovernanceDecision;
  message: string;
  voucher?: CardlessVoucher;
  receiptHash: string;
} {
  const { ledger, session, vouchers, voucherCode, pinLastTwo } = input;
  const operatorId = session?.operatorId ?? 'UNAUTHENTICATED';
  const normalizedCode = normalizeCardlessCode(voucherCode);
  const nowIso = input.nowIso ?? new Date().toISOString();
  const terminal = input.terminalId?.trim() || 'ATM-SADC-001';

  const deny = (action: string, reason: string, target?: CardlessVoucher) => {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action,
      reason,
      debitAccount: 'SETTLE-SADC-01',
      creditAccount: target?.walletId,
      amountCents: target?.amountCents ?? null,
      authorizedBy: operatorId,
    });
    return {
      ok: false,
      decision: GovernanceDecision.DENY,
      message: reason,
      voucher: target,
      receiptHash: ev.entryHash,
    };
  };

  if (!session) {
    return deny('CARDLESS_REDEEM_UNAUTH', 'Authentication required to redeem a cardless cash voucher.');
  }

  const target = vouchers.find((v) => v.code.toUpperCase() === normalizedCode);
  if (!target) {
    return deny(
      'CARDLESS_UNKNOWN_CODE',
      `Cardless voucher code ${normalizedCode || '(empty)'} was not found in active SETTLE-SADC-01 clearing.`
    );
  }

  if (!canViewAccount(session, target.walletId)) {
    return deny(
      'CARDLESS_SCOPE_DENY',
      `Scoped operator (${session.operatorId}) cannot redeem vouchers bound to ${target.walletId}.`,
      target
    );
  }

  if (target.status === 'REDEEMED') {
    return deny(
      'CARDLESS_REPLAY_BLOCKED',
      `Replay protection blocked ${target.code}: voucher already redeemed at ${target.redeemedAt ?? 'earlier session'}.`,
      target
    );
  }

  if (target.status === 'CANCELLED') {
    return deny(
      'CARDLESS_REPLAY_BLOCKED',
      `Replay protection blocked ${target.code}: voucher was cancelled and refunded to ${target.walletId}.`,
      target
    );
  }

  if (Date.parse(nowIso) > Date.parse(target.expiresAt)) {
    return deny(
      'CARDLESS_EXPIRED',
      `Cardless voucher ${target.code} expired at ${target.expiresAt}. Cancel to reclaim reserve.`,
      target
    );
  }

  if (pinLastTwo.trim() !== target.pinLastTwo) {
    return deny(
      'CARDLESS_INVALID_PIN',
      `2-digit PIN mismatch for voucher ${target.code}. Cash dispense blocked by SWI Spine.`,
      target
    );
  }

  const updated: CardlessVoucher = {
    ...target,
    status: 'REDEEMED',
    redeemedAt: nowIso,
    redeemTerminal: terminal,
  };

  const ev = ledger.recordGovernanceEvent({
    decision: GovernanceDecision.ALLOW,
    action: 'CARDLESS_REDEEMED',
    reason: `One-time 8-digit cash-out ${target.code} (${formatCents(
      target.amountCents,
      CurrencyCode.UDF
    )}) dispensed at ${terminal} [IDEMP-REDEEM-${target.voucherId}]. Replay lock sealed.`,
    debitAccount: 'SETTLE-SADC-01',
    creditAccount: target.walletId,
    amountCents: target.amountCents,
    txId: target.txId,
    authorizedBy: operatorId,
  });

  return {
    ok: true,
    decision: GovernanceDecision.ALLOW,
    message: `Redeemed ${target.code} (${formatCents(target.amountCents, CurrencyCode.UDF)}) via ${terminal}. Replay protection permanently locked.`,
    voucher: updated,
    receiptHash: ev.entryHash,
  };
}

export function cancelCardlessVoucher(input: {
  ledger: GovernedWalletLedger;
  session: AuthSession | null;
  voucher: CardlessVoucher;
  nowIso?: string;
}): {
  ok: boolean;
  message: string;
  voucher?: CardlessVoucher;
  receiptHash: string;
} {
  const { ledger, session, voucher } = input;
  const operatorId = session?.operatorId ?? 'UNAUTHENTICATED';
  const nowIso = input.nowIso ?? new Date().toISOString();

  if (!session || !canViewAccount(session, voucher.walletId)) {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'CARDLESS_CANCEL_DENY',
      reason: `Operator ${operatorId} not authorized to cancel voucher ${voucher.code}.`,
      debitAccount: 'SETTLE-SADC-01',
      creditAccount: voucher.walletId,
      amountCents: voucher.amountCents,
      authorizedBy: operatorId,
    });
    return {
      ok: false,
      message: `Not authorized to cancel voucher ${voucher.code}.`,
      receiptHash: ev.entryHash,
    };
  }

  if (voucher.status !== 'ACTIVE') {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'CARDLESS_CANCEL_REPLAY_DENY',
      reason: `Cannot cancel voucher ${voucher.code} in ${voucher.status} state.`,
      debitAccount: 'SETTLE-SADC-01',
      creditAccount: voucher.walletId,
      amountCents: voucher.amountCents,
      authorizedBy: operatorId,
    });
    return {
      ok: false,
      message: `Voucher ${voucher.code} is already ${voucher.status} and cannot be refunded.`,
      receiptHash: ev.entryHash,
    };
  }

  try {
    ledger.postTransfer({
      txId: `TX-CL-REFUND-${voucher.voucherId}`,
      idempotencyKey: `IDEMP-CANCEL-${voucher.voucherId}`,
      debitAccount: 'SETTLE-SADC-01',
      creditAccount: voucher.walletId,
      amountCents: voucher.amountCents,
      purpose: `Cardless voucher ${voucher.code} cancelled — reserve returned to ${voucher.walletId}`,
      authorizedBy: operatorId,
    });
    const head = ledger.getEvidenceLog().at(-1);
    return {
      ok: true,
      message: `Cancelled ${voucher.code} and returned ${formatCents(voucher.amountCents, CurrencyCode.UDF)} to ${voucher.walletId}.`,
      voucher: { ...voucher, status: 'CANCELLED', cancelledAt: nowIso },
      receiptHash: head?.entryHash ?? '',
    };
  } catch (err: unknown) {
    const head = ledger.getEvidenceLog().at(-1);
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to refund cardless clearing reserve.',
      receiptHash: head?.entryHash ?? '',
    };
  }
}

export function verifyPartnerBankLink(input: {
  ledger: GovernedWalletLedger;
  session: AuthSession | null;
  link: LinkedBankAccount;
  submittedCode: string;
  nowIso?: string;
}): {
  ok: boolean;
  message: string;
  link?: LinkedBankAccount;
  receiptHash: string;
} {
  const { ledger, session, link, submittedCode } = input;
  const operatorId = session?.operatorId ?? 'UNAUTHENTICATED';
  const nowIso = input.nowIso ?? new Date().toISOString();

  if (!session || !canViewAccount(session, link.walletId)) {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'PARTNER_BANK_VERIFY_DENY',
      reason: `Operator ${operatorId} is not authorized to verify link ${link.linkId}.`,
      debitAccount: link.walletId,
      authorizedBy: operatorId,
    });
    return { ok: false, message: 'Unauthorized partner bank verification attempt.', receiptHash: ev.entryHash };
  }

  if (link.status === 'REVOKED') {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'PARTNER_BANK_VERIFY_DENY',
      reason: `Partner bank link ${link.bankName} is REVOKED and cannot be verified.`,
      debitAccount: link.walletId,
      authorizedBy: operatorId,
    });
    return { ok: false, message: 'This bank link is revoked. Link a fresh account to verify.', receiptHash: ev.entryHash };
  }

  const expectedCode = (link.verificationCode || `SWI-${link.swiftOrBranch.slice(0, 3)}-${link.maskedAccount.slice(-4)}`).toUpperCase();
  if (submittedCode.trim().toUpperCase() !== expectedCode) {
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action: 'PARTNER_BANK_VERIFY_MISMATCH',
      reason: `Verification challenge mismatch on ${link.bankName} (${link.maskedAccount}).`,
      debitAccount: link.walletId,
      authorizedBy: operatorId,
    });
    return {
      ok: false,
      message: `Invalid micro-deposit challenge code for ${link.bankName}. Check the SWI verification code.`,
      receiptHash: ev.entryHash,
    };
  }

  const ev = ledger.recordGovernanceEvent({
    decision: GovernanceDecision.ALLOW,
    action: 'PARTNER_BANK_VERIFIED',
    reason: `Verified partner bank link ${link.bankName} (${link.maskedAccount} · ${link.swiftOrBranch}) for ${link.walletId}.`,
    debitAccount: link.walletId,
    authorizedBy: operatorId,
  });

  return {
    ok: true,
    message: `Partner bank ${link.bankName} (${link.maskedAccount}) verified and unlocked for UDF interbank clearing.`,
    link: {
      ...link,
      status: 'VERIFIED',
      verificationCode: expectedCode,
      verifiedAt: nowIso,
    },
    receiptHash: ev.entryHash,
  };
}

export function executeSwiSpineChannelPayment(input: {
  ledger: GovernedWalletLedger;
  session: AuthSession | null;
  channel: SwiChannelKind;
  walletId: string;
  amountCents: number;
  purpose: string;
  idempotencyKey: string;
  stepUpConfirmed?: boolean;
  card?: VirtualCard;
  linkedBank?: LinkedBankAccount;
  shop?: ConnectedShop;
  corridor?: MobileMoneyCorridor;
  msisdn?: string;
}): SwiSpineExecutionResult {
  const stages: SwiSpineStage[] = [];
  const { ledger, session, channel, walletId, amountCents } = input;
  const operatorId = session?.operatorId ?? 'UNAUTHENTICATED';

  const failClosed = (
    module: string,
    gate: string,
    reason: string,
    action: string
  ): SwiSpineExecutionResult => {
    stages.push({
      module,
      gate,
      decision: GovernanceDecision.DENY,
      detail: reason,
    });
    const ev = ledger.recordGovernanceEvent({
      decision: GovernanceDecision.DENY,
      action,
      reason,
      debitAccount: walletId,
      creditAccount: 'SETTLE-SADC-01',
      amountCents: Number.isSafeInteger(amountCents) ? amountCents : null,
      authorizedBy: operatorId,
    });
    return {
      ok: false,
      channel,
      txId: null,
      receiptHash: ev.entryHash,
      feeCents: 0,
      stages,
      message: reason,
    };
  };

  // Stage 1: SWI-Node-Access-Boundary (RBAC & scoped wallet check)
  const authCheck = assertTransferAuthorized(session, walletId);
  if (!authCheck.ok) {
    return failClosed(
      'SWI-Node-Access-Boundary',
      'Role & Scoped Account Gate',
      authCheck.reason,
      `${channel}_ACCESS_DENIED`
    );
  }
  if (!session?.role || !(session.role in { DEMO_USER: 1, CUSTOMER: 1, TREASURY_OFFICER: 1, GOVERNANCE_BOARD: 1 })) {
    return failClosed(
      'SWI-Node-Access-Boundary',
      'Role Verification',
      'Invalid operator role clearance.',
      `${channel}_ACCESS_DENIED`
    );
  }
  if (
    session.role === SecurityRole.CUSTOMER &&
    !['RECORD_DEPOSIT', 'POST_TRANSFER', SecurityAction.OPERATE_BANK_CHANNELS].includes(
      SecurityAction.OPERATE_BANK_CHANNELS
    )
  ) {
    return failClosed('SWI-Node-Access-Boundary', 'Channel Permission', 'Channel access denied.', `${channel}_DENIED`);
  }
  stages.push({
    module: 'SWI-Node-Access-Boundary',
    gate: 'Role & Scoped Account Gate',
    decision: GovernanceDecision.ALLOW,
    detail: `Cleared ${session.operatorId} (${session.role}) for wallet ${walletId}.`,
  });

  // Stage 2: SWI-V2-Modules-11-22 (Channel policy & step-up isolation gates)
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return failClosed(
      'SWI-Rust-Exact-Cent-Core',
      'Exact-Cent Validation',
      'Transaction amount must be a positive integer in UDF cents.',
      `${channel}_INVALID_AMOUNT`
    );
  }

  if (requiresStepUpConfirmation(amountCents) && !input.stepUpConfirmed) {
    return failClosed(
      'SWI-V2-Modules-11-22',
      'High-Value Step-Up Dual Control',
      `Operations >= 25,000.00 UDF require explicit dual-control step-up confirmation (${formatCents(
        amountCents,
        CurrencyCode.UDF
      )}).`,
      `${channel}_STEP_UP_REQUIRED`
    );
  }

  if (channel === 'VIRTUAL_CARD_SPEND' || channel === 'NFC_SHOP_TAP') {
    if (!input.card) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Virtual Card Binding',
        'Select an issued Virtual Card for card or NFC settlement.',
        `${channel}_NO_CARD`
      );
    }
    if (input.card.walletId !== walletId) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Card-to-Wallet Ownership',
        `Card ${input.card.cardId} belongs to ${input.card.walletId}, not ${walletId}.`,
        `${channel}_OWNERSHIP_MISMATCH`
      );
    }
    if (input.card.frozen) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Card Freeze Guard',
        `Virtual card ${input.card.maskedPan} is frozen and blocked from settlement.`,
        `${channel}_CARD_FROZEN`
      );
    }
    if (channel === 'NFC_SHOP_TAP' && !input.card.nfcEnabled) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'NFC Tap Guard',
        `Contactless NFC is disabled on card ${input.card.maskedPan}.`,
        'NFC_DISABLED'
      );
    }
    if (channel === 'VIRTUAL_CARD_SPEND' && !input.card.onlineEnabled) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Card Online Spend Guard',
        `Online card spend is disabled on card ${input.card.maskedPan}.`,
        'CARD_ONLINE_DISABLED'
      );
    }
    if (amountCents > input.card.limitCents) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Per-Transaction Card Limit',
        `Requested ${formatCents(amountCents, CurrencyCode.UDF)} exceeds card limit (${formatCents(
          input.card.limitCents,
          CurrencyCode.UDF
        )}).`,
        `${channel}_LIMIT_EXCEEDED`
      );
    }
  }

  if (channel === 'MOBILE_MONEY_BRIDGE') {
    const msisdnCheck = validateCorridorMsisdn(input.msisdn ?? '', input.corridor);
    if (!msisdnCheck.ok) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'MSISDN Corridor Verification',
        msisdnCheck.reason,
        'MOMO_INVALID_MSISDN'
      );
    }
  }

  if (channel === 'INTERBANK_SETTLEMENT') {
    if (!input.linkedBank || input.linkedBank.status !== 'VERIFIED') {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Partner Bank Verification Gate',
        'Linked external bank account must be VERIFIED before settling funds.',
        'INTERBANK_UNVERIFIED'
      );
    }
    if (input.linkedBank.walletId !== walletId) {
      return failClosed(
        'SWI-V2-Modules-11-22',
        'Bank Link Ownership Gate',
        `Bank link ${input.linkedBank.linkId} is bound to ${input.linkedBank.walletId}, not ${walletId}.`,
        'INTERBANK_OWNERSHIP_MISMATCH'
      );
    }
  }

  stages.push({
    module: 'SWI-V2-Modules-11-22',
    gate: 'Channel Policy & Guardrails',
    decision: GovernanceDecision.ALLOW,
    detail: `All ${channel} channel guardrails verified cleanly.`,
  });

  // Stage 3: SWI-Rust-Exact-Cent-Core (Balance & fee math check)
  const wallet = ledger.getAccount(walletId);
  if (!wallet) {
    return failClosed(
      'SWI-Rust-Exact-Cent-Core',
      'Wallet Balance Check',
      `Unknown wallet ${walletId}.`,
      `${channel}_UNKNOWN_WALLET`
    );
  }
  const spread =
    channel === 'NFC_SHOP_TAP' && input.shop
      ? calculateNfcSpreadBreakdown(amountCents, input.shop.feeBps)
      : null;
  const feeCents = spread?.feeCents ?? 0;
  if (wallet.balanceCents < amountCents) {
    return failClosed(
      'SWI-Rust-Exact-Cent-Core',
      'Insufficient UDF Liquidity',
      `Wallet ${walletId} balance (${formatCents(wallet.balanceCents, CurrencyCode.UDF)}) is below ${formatCents(
        amountCents,
        CurrencyCode.UDF
      )}.`,
      `${channel}_INSUFFICIENT_FUNDS`
    );
  }
  stages.push({
    module: 'SWI-Rust-Exact-Cent-Core',
    gate: 'Exact-Cent Conservation',
    decision: GovernanceDecision.ALLOW,
    detail:
      spread && feeCents > 0
        ? `Confirmed UDF debit (${formatCents(amountCents, CurrencyCode.UDF)}): ${formatCents(
            spread.merchantNetCents,
            CurrencyCode.UDF
          )} merchant net + ${formatCents(feeCents, CurrencyCode.UDF)} spread (${formatCents(
            spread.childrensFundShareCents,
            CurrencyCode.UDF
          )} Children 75% share).`
        : `Confirmed UDF exact-cent debit (${formatCents(amountCents, CurrencyCode.UDF)}).`,
  });

  // Stage 4: swi-firefly-memory (Settle onto GovernedWalletLedger + hash chain)
  const txId = `TX-${Date.now().toString(36).toUpperCase()}`;
  try {
    const netClearingCents = amountCents - feeCents;
    if (feeCents > 0 && netClearingCents > 0) {
      ledger.postTransfer({
        txId: `${txId}-CLR`,
        idempotencyKey: `${input.idempotencyKey}-CLR`,
        debitAccount: walletId,
        creditAccount: 'SETTLE-SADC-01',
        amountCents: netClearingCents,
        purpose: `${input.purpose} (Net Merchant Settlement)`,
        authorizedBy: operatorId,
      });
      ledger.postTransfer({
        txId: `${txId}-FEE`,
        idempotencyKey: `${input.idempotencyKey}-FEE`,
        debitAccount: walletId,
        creditAccount: 'REV-2026',
        amountCents: feeCents,
        purpose: `${input.purpose} (Operating Spread · 75/25 eligible)`,
        authorizedBy: operatorId,
      });
    } else {
      ledger.postTransfer({
        txId,
        idempotencyKey: input.idempotencyKey,
        debitAccount: walletId,
        creditAccount: 'SETTLE-SADC-01',
        amountCents,
        purpose: input.purpose,
        authorizedBy: operatorId,
      });
    }

    const head = ledger.getEvidenceLog().at(-1);
    stages.push({
      module: 'swi-firefly-memory',
      gate: 'SHA-256 Receipt & Replay Lock',
      decision: GovernanceDecision.ALLOW,
      detail: `Sealed evidence #${head?.seq ?? 0} (${head?.entryHash.slice(0, 14)}…).`,
    });

    return {
      ok: true,
      channel,
      txId: feeCents > 0 ? `${txId}-CLR` : txId,
      receiptHash: head?.entryHash ?? null,
      feeCents,
      stages,
      message: `SWI Spine settled ${formatCents(amountCents, CurrencyCode.UDF)} via ${channel.replaceAll('_', ' ')}.`,
    };
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'Ledger settlement blocked by SWI invariant.';
    const head = ledger.getEvidenceLog().at(-1);
    stages.push({
      module: 'swi-firefly-memory',
      gate: 'SHA-256 Receipt & Replay Lock',
      decision: GovernanceDecision.DENY,
      detail: reason,
    });
    return {
      ok: false,
      channel,
      txId: null,
      receiptHash: head?.entryHash ?? null,
      feeCents: 0,
      stages,
      message: reason,
    };
  }
}
