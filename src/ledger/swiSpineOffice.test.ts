import assert from 'node:assert/strict';
import test from 'node:test';
import { CurrencyCode, GovernanceDecision, verifyEvidenceChain } from './governedLedger';
import { createSeededAfricaBankLedger } from './seedData';
import { AuthSession, SecurityRole } from './securityPolicy';
import {
  MOBILE_MONEY_CORRIDORS,
  PARTNER_SHOPS,
  calculateNfcSpreadBreakdown,
  cancelCardlessVoucher,
  createSeededBankOfficeState,
  executeSwiSpineChannelPayment,
  redeemCardlessVoucher,
  validateCardLimitCents,
  validateCorridorMsisdn,
  verifyPartnerBankLink,
} from './swiSpineOffice';

const BOARD_SESSION: AuthSession = {
  operatorId: 'GOV-BOARD-01',
  displayName: 'Governance Board & Auditor',
  role: SecurityRole.GOVERNANCE_BOARD,
  scopedAccountId: null,
  issuedAt: '2026-12-12T00:00:00.000Z',
  expiresAt: '2026-12-12T02:00:00.000Z',
};

const CUSTOMER_BW_SESSION: AuthSession = {
  operatorId: 'HOLDER-CUST-BW-001',
  displayName: 'Customer (CUST-BW-001)',
  role: SecurityRole.CUSTOMER,
  scopedAccountId: 'CUST-BW-001',
  issuedAt: '2026-12-12T00:00:00.000Z',
  expiresAt: '2026-12-12T02:00:00.000Z',
};

test('SWI Spine blocks frozen, online-disabled, and over-limit Virtual Cards while preserving balance', () => {
  const ledger = createSeededAfricaBankLedger();
  const office = createSeededBankOfficeState();
  const initialBalance = ledger.getAccount('CUST-BW-001')!.balanceCents;

  const frozenCard = { ...office.virtualCards[0], frozen: true };
  const frozenRes = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'VIRTUAL_CARD_SPEND',
    walletId: 'CUST-BW-001',
    amountCents: 10_000,
    purpose: 'Online card purchase test',
    idempotencyKey: 'TEST-FROZEN-CARD-1',
    card: frozenCard,
  });
  assert.equal(frozenRes.ok, false);

  const onlineDisabledCard = { ...office.virtualCards[0], onlineEnabled: false };
  const onlineRes = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'VIRTUAL_CARD_SPEND',
    walletId: 'CUST-BW-001',
    amountCents: 10_000,
    purpose: 'Online card disabled test',
    idempotencyKey: 'TEST-ONLINE-OFF-1',
    card: onlineDisabledCard,
  });
  assert.equal(onlineRes.ok, false);

  const overLimitCard = { ...office.virtualCards[0], limitCents: 10_000 };
  const overLimitRes = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'VIRTUAL_CARD_SPEND',
    walletId: 'CUST-BW-001',
    amountCents: 50_000,
    purpose: 'Over limit purchase test',
    idempotencyKey: 'TEST-LIMIT-CARD-1',
    card: overLimitCard,
  });
  assert.equal(overLimitRes.ok, false);
  assert.equal(validateCardLimitCents(5_000).ok, false);
  assert.equal(validateCardLimitCents(10_000).ok, true);

  assert.equal(ledger.getAccount('CUST-BW-001')!.balanceCents, initialBalance);
  assert.equal(verifyEvidenceChain(ledger.getEvidenceLog()).valid, true);
});

test('Cardless 8-digit cash-out vouchers enforce PIN, one-time replay lock, and exact-cent cancellation refund', () => {
  const ledger = createSeededAfricaBankLedger();
  const office = createSeededBankOfficeState();
  const voucher = office.cardlessVouchers[0]; // AB-4829-1104, pin 42, UDF 250.00

  const badPin = redeemCardlessVoucher({
    ledger,
    session: CUSTOMER_BW_SESSION,
    vouchers: office.cardlessVouchers,
    voucherCode: '48291104',
    pinLastTwo: '99',
  });
  assert.equal(badPin.ok, false);
  assert.equal(badPin.decision, GovernanceDecision.DENY);

  const redeemed = redeemCardlessVoucher({
    ledger,
    session: CUSTOMER_BW_SESSION,
    vouchers: office.cardlessVouchers,
    voucherCode: '48291104',
    pinLastTwo: '42',
    terminalId: 'ATM-GABORONE-09',
  });
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.voucher?.status, 'REDEEMED');

  // Second attempt on redeemed voucher must trigger replay protection DENY
  const replay = redeemCardlessVoucher({
    ledger,
    session: CUSTOMER_BW_SESSION,
    vouchers: [redeemed.voucher!],
    voucherCode: 'AB-4829-1104',
    pinLastTwo: '42',
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.decision, GovernanceDecision.DENY);
  assert.match(replay.message, /Replay protection blocked/);

  // Cancelling a fresh active voucher returns exact cents from SETTLE-SADC-01
  const bwBefore = ledger.getAccount('CUST-BW-001')!.balanceCents;
  const settleBefore = ledger.getAccount('SETTLE-SADC-01')!.balanceCents;
  const cancelled = cancelCardlessVoucher({
    ledger,
    session: CUSTOMER_BW_SESSION,
    voucher,
  });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.voucher?.status, 'CANCELLED');
  assert.equal(ledger.getAccount('CUST-BW-001')!.balanceCents, bwBefore + voucher.amountCents);
  assert.equal(ledger.getAccount('SETTLE-SADC-01')!.balanceCents, settleBefore - voucher.amountCents);
  assert.equal(verifyEvidenceChain(ledger.getEvidenceLog()).valid, true);
});

test('SWI Spine NFC Shop Tap splits 50bps operating revenue spread, projects 75% Children Fund, and conserves cents', () => {
  const ledger = createSeededAfricaBankLedger();
  const office = createSeededBankOfficeState();
  const card = office.virtualCards[0];
  const shop = PARTNER_SHOPS[0];
  const initialBw = ledger.getAccount('CUST-BW-001')!.balanceCents;
  const initialSettle = ledger.getAccount('SETTLE-SADC-01')!.balanceCents;
  const initialRev = ledger.getAccount('REV-2026')!.balanceCents;

  const breakdown = calculateNfcSpreadBreakdown(100_000, 50);
  assert.equal(breakdown.feeCents, 500);
  assert.equal(breakdown.merchantNetCents, 99_500);
  assert.equal(breakdown.childrensFundShareCents, 375);
  assert.equal(breakdown.companyReserveShareCents, 125);

  const res = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'NFC_SHOP_TAP',
    walletId: 'CUST-BW-001',
    amountCents: 100_000, // UDF 1,000.00 -> 50 bps = UDF 5.00 (500 cents)
    purpose: `NFC tap at ${shop.name}`,
    idempotencyKey: 'TEST-NFC-TAP-1',
    card,
    shop,
  });

  assert.equal(res.ok, true);
  assert.equal(res.feeCents, 500);
  assert.equal(res.stages.length, 4);
  assert.equal(ledger.getAccount('CUST-BW-001')!.balanceCents, initialBw - 100_000);
  assert.equal(ledger.getAccount('SETTLE-SADC-01')!.balanceCents, initialSettle + 99_500);
  assert.equal(ledger.getAccount('REV-2026')!.balanceCents, initialRev + 500);
  assert.equal(verifyEvidenceChain(ledger.getEvidenceLog()).valid, true);
});

test('SWI Spine validates Mobile Money corridor MSISDN prefixes and blocks cross-wallet access', () => {
  const ledger = createSeededAfricaBankLedger();
  const mpesa = MOBILE_MONEY_CORRIDORS[0]; // KE (+254)
  assert.equal(validateCorridorMsisdn('+26771234567', mpesa).ok, false);
  assert.equal(validateCorridorMsisdn('+254712345678', mpesa).ok, true);

  const mismatch = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'MOBILE_MONEY_BRIDGE',
    walletId: 'CUST-BW-001',
    amountCents: 20_000,
    purpose: 'Wrong corridor prefix test',
    idempotencyKey: 'TEST-MOMO-PREFIX-1',
    corridor: mpesa,
    msisdn: '+26771234567',
  });
  assert.equal(mismatch.ok, false);

  const crossWallet = executeSwiSpineChannelPayment({
    ledger,
    session: CUSTOMER_BW_SESSION,
    channel: 'MOBILE_MONEY_BRIDGE',
    walletId: 'CUST-ZA-002',
    amountCents: 20_000,
    purpose: 'Unauthorized cross-wallet mobile money',
    idempotencyKey: 'TEST-MOMO-CROSS-1',
    corridor: mpesa,
    msisdn: '+254712345678',
  });
  assert.equal(crossWallet.ok, false);
  assert.equal(verifyEvidenceChain(ledger.getEvidenceLog()).valid, true);
});

test('Partner Bank Verification Gate requires challenge code and supports high-value step-up settlement', () => {
  const ledger = createSeededAfricaBankLedger();
  const office = createSeededBankOfficeState();
  const pendingLink = office.linkedBanks[1]; // LNK-BSB-BW-02 (PENDING_VERIFY, code SWI-BSB-3108)

  const blocked = executeSwiSpineChannelPayment({
    ledger,
    session: BOARD_SESSION,
    channel: 'INTERBANK_SETTLEMENT',
    walletId: 'CUST-BW-001',
    amountCents: 50_000,
    purpose: 'Unverified BSB payout',
    idempotencyKey: 'TEST-INTERBANK-PENDING',
    linkedBank: pendingLink,
  });
  assert.equal(blocked.ok, false);

  const wrongCode = verifyPartnerBankLink({
    ledger,
    session: CUSTOMER_BW_SESSION,
    link: pendingLink,
    submittedCode: 'WRONG-999',
  });
  assert.equal(wrongCode.ok, false);

  const verified = verifyPartnerBankLink({
    ledger,
    session: CUSTOMER_BW_SESSION,
    link: pendingLink,
    submittedCode: 'swi-bsb-3108',
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.link?.status, 'VERIFIED');

  const highValueNoStepUp = executeSwiSpineChannelPayment({
    ledger,
    session: BOARD_SESSION,
    channel: 'INTERBANK_SETTLEMENT',
    walletId: 'CUST-BW-001',
    amountCents: 2_600_000,
    purpose: 'FNB high-value transfer',
    idempotencyKey: 'TEST-INTERBANK-HV-BLOCK',
    linkedBank: verified.link,
    stepUpConfirmed: false,
  });
  assert.equal(highValueNoStepUp.ok, false);

  const highValueAllowed = executeSwiSpineChannelPayment({
    ledger,
    session: BOARD_SESSION,
    channel: 'INTERBANK_SETTLEMENT',
    walletId: 'CUST-BW-001',
    amountCents: 2_600_000,
    purpose: 'FNB high-value transfer',
    idempotencyKey: 'TEST-INTERBANK-HV-ALLOW',
    linkedBank: verified.link,
    stepUpConfirmed: true,
  });
  assert.equal(highValueAllowed.ok, true);
  assert.ok(CurrencyCode.UDF);
  assert.equal(verifyEvidenceChain(ledger.getEvidenceLog()).valid, true);
});
