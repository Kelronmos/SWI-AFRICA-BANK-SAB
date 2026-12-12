import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SwiFinancialServicesEngine,
  createSeededFinancialServicesEngine,
} from './engine';
import {
  DoubleEntryFinancialLedger,
  DoubleEntryImbalanceError,
} from './ledger';
import {
  BUILTIN_ADAPTER_CAPABILITIES,
  GovernanceBypassError,
  createProviderAdapter,
} from './adapters';
import { parseMajorToMinorUnits } from './currency';

const BOARD = { actorId: 'GOV-BOARD-01', actorRole: 'GOVERNANCE_BOARD', partnerId: 'PARTNER-AISTUDIO-SAB' };

test('1 & 2. Duplicate deposit and duplicate withdrawal idempotency keys execute at most once', () => {
  const engine = createSeededFinancialServicesEngine();
  const beforeBalance = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!.postedMinorUnits;

  const dep1 = engine.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 10_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    idempotencyKey: 'UNIQUE-DEP-01',
    purpose: 'First BWP deposit',
    actor: BOARD,
  });
  assert.equal(dep1.decision, 'ALLOW');
  assert.equal(dep1.status, 'RECONCILED');

  const dep2 = engine.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 10_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    idempotencyKey: 'UNIQUE-DEP-01',
    purpose: 'Duplicate BWP deposit',
    actor: BOARD,
  });
  assert.equal(dep2.decision, 'REFUSE');
  assert.equal(dep2.reason_code, 'DUPLICATE_IDEMPOTENCY_KEY');

  const afterDepBalance = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!.postedMinorUnits;
  assert.equal(afterDepBalance, beforeBalance + 10_000);

  const wdr1 = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 5_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-BW-DEST-6204',
    idempotencyKey: 'UNIQUE-WDR-01',
    actor: BOARD,
  });
  assert.equal(wdr1.decision, 'ALLOW');

  const wdr2 = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 5_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-BW-DEST-6204',
    idempotencyKey: 'UNIQUE-WDR-01',
    actor: BOARD,
  });
  assert.equal(wdr2.decision, 'REFUSE');
  assert.equal(wdr2.reason_code, 'DUPLICATE_IDEMPOTENCY_KEY');
  assert.equal(
    engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!.postedMinorUnits,
    afterDepBalance - 5_000
  );
});

test('3. Two simultaneous withdrawals exceeding available balance allow at most one reservation', () => {
  const engine = createSeededFinancialServicesEngine();
  const acct = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!;
  const available = acct.postedMinorUnits - acct.reservedMinorUnits; // P 2,650.00 = 265,000 minor units
  const firstAmount = Math.floor(available * 0.7);
  const secondAmount = Math.floor(available * 0.7);

  // First withdrawal stays PENDING_PROVIDER -> funds remain atomically RESERVED
  const w1 = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: firstAmount,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-DEST-1',
    idempotencyKey: 'CONCURRENT-W1',
    simulateOutcome: 'PENDING_DELAYED_WEBHOOK',
    actor: BOARD,
  });
  assert.equal(w1.decision, 'HOLD');
  assert.equal(w1.status, 'PROVIDER_PENDING');

  const midAcct = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!;
  assert.equal(midAcct.reservedMinorUnits, firstAmount);
  assert.equal(midAcct.postedMinorUnits - midAcct.reservedMinorUnits, available - firstAmount);

  // Second concurrent withdrawal fails F5 available funds gate
  const w2 = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: secondAmount,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-DEST-2',
    idempotencyKey: 'CONCURRENT-W2',
    actor: BOARD,
  });
  assert.equal(w2.decision, 'REFUSE');
  assert.equal(w2.reason_code, 'FUNDS_VALIDATED');
});

test('4 & 10. Forged webhooks and replay after restart are refused via durable state', () => {
  const engine = createSeededFinancialServicesEngine();
  const nowIso = new Date().toISOString();
  const wdr = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 12_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-DEST-3',
    idempotencyKey: 'WDR-WEBHOOK-01',
    simulateOutcome: 'PENDING_DELAYED_WEBHOOK',
    actor: BOARD,
    nowIso,
  });
  assert.equal(wdr.status, 'PROVIDER_PENDING');

  const payload = {
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    transactionId: wdr.transaction_id!,
    providerReference: wdr.data!.providerReference!,
    currency: 'BWP' as const,
    minorUnits: 12_000,
    status: 'SETTLED' as const,
    timestamp: nowIso,
    nonce: 'NONCE-WEBHOOK-101',
  };

  // Forged signature MUST be refused
  const forged = engine.processProviderWebhook({
    payload,
    signatureHex: 'deadbeef'.repeat(8),
    nowIso,
  });
  assert.equal(forged.decision, 'REFUSE');
  assert.equal(forged.reason_code, 'WEBHOOK_FORGED_SIGNATURE');

  // Valid signature reconciles withdrawal cleanly
  const validSig = engine.signWebhookPayload(payload);
  const ok = engine.processProviderWebhook({
    payload,
    signatureHex: validSig,
    nowIso,
  });
  assert.equal(ok.decision, 'ALLOW');
  assert.equal(ok.status, 'RECONCILED');

  // Simulate server restart by hydrating a fresh engine instance from snapshot
  const snapshot = engine.toSnapshot();
  const restarted = new SwiFinancialServicesEngine(snapshot);

  // Replaying the same signed webhook nonce after restart MUST be blocked
  const replayedWebhook = restarted.processProviderWebhook({
    payload,
    signatureHex: validSig,
    nowIso,
  });
  assert.equal(replayedWebhook.decision, 'REFUSE');
  assert.equal(replayedWebhook.reason_code, 'WEBHOOK_NONCE_REPLAY');

  // Replaying same idempotencyKey after restart MUST also be blocked
  const replayedWdr = restarted.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 12_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-DEST-3',
    idempotencyKey: 'WDR-WEBHOOK-01',
    actor: BOARD,
    nowIso,
  });
  assert.equal(replayedWdr.decision, 'REFUSE');
  assert.equal(replayedWdr.reason_code, 'DUPLICATE_IDEMPOTENCY_KEY');
});

test('5 & 7. Expired authorization and changed withdrawal destination trigger REFUSE & revalidation', () => {
  const engine = createSeededFinancialServicesEngine();
  const pastIso = '2026-01-01T00:00:00.000Z';
  const expiredAuth = engine.issueAuthorization({
    accountId: 'ACCT-BW-BWP-001',
    actionType: 'WITHDRAWAL',
    destinationReference: 'BSB-DEST-3108',
    currency: 'BWP',
    minorUnits: 5_000,
    authorizedBy: 'GOV-BOARD-01',
    ttlSeconds: 30,
    nowIso: pastIso,
  });

  const expiredRes = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 5_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'BSB-DEST-3108',
    idempotencyKey: 'WDR-EXPIRED-AUTH',
    authorizationId: expiredAuth.authorizationId,
    actor: BOARD,
    nowIso: '2026-12-12T10:00:00.000Z',
  });
  assert.equal(expiredRes.decision, 'REFUSE');
  assert.equal(expiredRes.reason_code, 'HUMAN_AUTHORITY_BOUND');

  // Valid fresh auth for destination A, then attempt withdrawal to destination B
  const freshAuth = engine.issueAuthorization({
    accountId: 'ACCT-BW-BWP-001',
    actionType: 'WITHDRAWAL',
    destinationReference: 'DEST-VERIFIED-A',
    currency: 'BWP',
    minorUnits: 5_000,
    authorizedBy: 'GOV-BOARD-01',
    ttlSeconds: 300,
  });
  const tamperedDest = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 5_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'DEST-UNAUTHORIZED-B',
    idempotencyKey: 'WDR-DEST-CHANGE-01',
    authorizationId: freshAuth.authorizationId,
    actor: BOARD,
  });
  assert.equal(tamperedDest.decision, 'REFUSE');
  assert.equal(tamperedDest.reason_code, 'HUMAN_AUTHORITY_BOUND');

  // Re-submitting with original destination after invalidation must STILL fail until revalidated
  const retrySameAuth = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 5_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'DEST-VERIFIED-A',
    idempotencyKey: 'WDR-DEST-CHANGE-02',
    authorizationId: freshAuth.authorizationId,
    actor: BOARD,
  });
  assert.equal(retrySameAuth.decision, 'REFUSE');
  assert.equal(retrySameAuth.reason_code, 'HUMAN_AUTHORITY_BOUND');
});

test('6, 12 & 13. Provider timeout holds reservation across restart & delayed reconciliation settles once', () => {
  const engine = createSeededFinancialServicesEngine();
  const acctBefore = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!;

  const timeoutWdr = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 20_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'FNB-DEST-TIMEOUT',
    idempotencyKey: 'WDR-TIMEOUT-1',
    simulateOutcome: 'TIMEOUT_UNKNOWN',
    actor: BOARD,
  });
  assert.equal(timeoutWdr.decision, 'HOLD_INVESTIGATE');
  assert.equal(timeoutWdr.status, 'UNKNOWN');

  // Timeout MUST NOT release reserved funds automatically
  const acctMid = engine.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!;
  assert.equal(acctMid.reservedMinorUnits, 20_000);
  assert.equal(acctMid.postedMinorUnits, acctBefore.postedMinorUnits);

  // Restart recovery preserves reservation and reconciles cleanly
  const recovered = new SwiFinancialServicesEngine(engine.toSnapshot());
  const rec = recovered.reconcileTransaction({
    transactionId: timeoutWdr.transaction_id!,
    observedOutcome: 'CONFIRMED',
    actor: BOARD,
  });
  assert.equal(rec.decision, 'ALLOW');
  assert.equal(rec.status, 'RECONCILED');

  // Calling reconciliation again does not double-debit
  const recAgain = recovered.reconcileTransaction({
    transactionId: timeoutWdr.transaction_id!,
    observedOutcome: 'CONFIRMED',
    actor: BOARD,
  });
  assert.equal(recAgain.reason_code, 'IDEMPOTENT_RECONCILED');

  const acctAfter = recovered.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!;
  assert.equal(acctAfter.reservedMinorUnits, 0);
  assert.equal(acctAfter.postedMinorUnits, acctBefore.postedMinorUnits - 20_000);

  // Delayed deposit webhook: deposit stays pending (balance NOT manufactured), then reconciliation credits once
  const delayedDep = recovered.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 15_000,
    currency: 'BWP',
    providerId: 'ADAPTER-GPAY-SANDBOX',
    idempotencyKey: 'DEP-DELAYED-1',
    purpose: 'Google Pay sandbox pending webhook test',
    simulateOutcome: 'PENDING_DELAYED_WEBHOOK',
    actor: BOARD,
  });
  assert.equal(delayedDep.decision, 'HOLD');
  assert.equal(
    recovered.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!.postedMinorUnits,
    acctAfter.postedMinorUnits
  );

  const recDep = recovered.reconcileTransaction({
    transactionId: delayedDep.transaction_id!,
    observedOutcome: 'CONFIRMED',
    actor: BOARD,
  });
  assert.equal(recDep.status, 'RECONCILED');
  assert.equal(
    recovered.getAccounts().find((a) => a.accountId === 'ACCT-BW-BWP-001')!.postedMinorUnits,
    acctAfter.postedMinorUnits + 15_000
  );
});

test('8. Partner isolation and registration self-approval prevention', () => {
  const engine = createSeededFinancialServicesEngine();

  // Pending service provider cannot operate or self-approve
  const selfApprove = engine.advanceRegistration({
    registrationId: 'PROV-KAGISO-SOLAR-01',
    targetState: 'APPROVED',
    evidenceRef: 'SELF-APPROVE',
    reason: 'Attempted self-approval',
    actor: { actorId: 'PROV-OWNER-BW', actorRole: 'APPLICANT' },
  });
  assert.equal(selfApprove.decision, 'REFUSE');
  assert.equal(selfApprove.reason_code, 'AUTHORITY_OR_LIFECYCLE_VIOLATION');

  // Register a second external partner (Partner B) and approve it
  engine.registerParticipant({
    registrationId: 'PARTNER-EXTERNAL-B',
    kind: 'PARTNER',
    legalName: 'External Marketplace B',
    countryCode: 'ZA',
    categoryOrCapability: 'Marketplace Integration',
    requestedScopes: ['accounts:read', 'deposits:create', 'withdrawals:create'],
    actor: { actorId: 'EXT-B-OP', actorRole: 'APPLICANT' },
  });
  for (const st of ['IDENTITY_PENDING', 'IDENTITY_VERIFIED', 'COMPLIANCE_REVIEW', 'APPROVED', 'SERVICE_ENABLED'] as const) {
    engine.advanceRegistration({
      registrationId: 'PARTNER-EXTERNAL-B',
      targetState: st,
      evidenceRef: `EXT-B-${st}`,
      reason: `Board step ${st}`,
      approvedScopes: ['accounts:read', 'deposits:create', 'withdrawals:create'],
      actor: BOARD,
    });
  }

  // Partner B tries to initiate withdrawal on Partner A's account ACCT-BW-BWP-001 -> REFUSED
  const crossPartner = engine.executeWithdrawal({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 2_000,
    currency: 'BWP',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    destinationReference: 'EXT-B-DEST',
    idempotencyKey: 'CROSS-PARTNER-1',
    actor: { actorId: 'EXT-B-OP', actorRole: 'TREASURY_OFFICER', partnerId: 'PARTNER-EXTERNAL-B' },
  });
  assert.equal(crossPartner.decision, 'REFUSE');
  assert.equal(crossPartner.reason_code, 'PARTNER_BOUND');
  assert.equal(engine.getAccounts('PARTNER-EXTERNAL-B').length, 0);
});

test('9 & 11. Ledger rejects imbalanced debit/credit & multi-currency requires explicit accepted FX quote + precision 0 for JPY', () => {
  const ledger = new DoubleEntryFinancialLedger();
  assert.throws(
    () =>
      ledger.postBalancedJournal({
        journalId: 'BAD-J1',
        txId: 'TX-BAD-1',
        currency: 'BWP',
        purpose: 'Single leg debit',
        legs: [{ ledgerAccountCode: 'CLEARING', side: 'DEBIT', currency: 'BWP', minorUnits: 1000 }],
        evidenceHash: 'abc',
        authorizedBy: 'GOV-BOARD-01',
      }),
    DoubleEntryImbalanceError
  );
  assert.throws(
    () =>
      ledger.postBalancedJournal({
        journalId: 'BAD-J2',
        txId: 'TX-BAD-2',
        currency: 'BWP',
        purpose: 'Mismatched debit and credit',
        legs: [
          { ledgerAccountCode: 'CLEARING', side: 'DEBIT', currency: 'BWP', minorUnits: 1000 },
          { ledgerAccountCode: 'LIABILITY', side: 'CREDIT', currency: 'BWP', minorUnits: 900 },
        ],
        evidenceHash: 'abc',
        authorizedBy: 'GOV-BOARD-01',
      }),
    DoubleEntryImbalanceError
  );

  // JPY precision = 0 rejects fractional amounts
  assert.equal(parseMajorToMinorUnits('1500', 'JPY'), 1500);
  assert.throws(() => parseMajorToMinorUnits('1500.25', 'JPY'));

  // Currency conversion without accepted quote is refused (100 BWP != 100 USD)
  const engine = createSeededFinancialServicesEngine();
  const noQuoteDeposit = engine.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 10_000, // 100.00 USD into a BWP account without FX quote
    currency: 'USD',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    idempotencyKey: 'DEP-NO-QUOTE-1',
    purpose: 'Unquoted USD into BWP account',
    actor: BOARD,
  });
  assert.equal(noQuoteDeposit.decision, 'REFUSE');
  assert.equal(noQuoteDeposit.reason_code, 'CURRENCY_VALIDATED');

  // With issued AND accepted FX quote, explicit conversion proceeds cleanly
  const quoteRes = engine.createAndOptionallyAcceptQuote({
    accountId: 'ACCT-BW-BWP-001',
    fromCurrency: 'USD',
    toCurrency: 'BWP',
    acceptImmediately: true,
    actor: BOARD,
  });
  const quotedDep = engine.executeDeposit({
    accountId: 'ACCT-BW-BWP-001',
    amountMinorUnits: 10_000,
    currency: 'USD',
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    idempotencyKey: 'DEP-QUOTED-1',
    purpose: 'Quoted USD to BWP deposit',
    fxQuoteId: quoteRes.data!.quoteId,
    actor: BOARD,
  });
  assert.equal(quotedDep.decision, 'ALLOW');
  assert.equal(quotedDep.data!.amount.currency, 'BWP');
});

test('14. Direct provider adapter call bypassing SWI governance seal throws GovernanceBypassError', () => {
  const adapter = createProviderAdapter(BUILTIN_ADAPTER_CAPABILITIES[1]);
  assert.throws(
    () =>
      adapter.createWithdrawal(
        {
          transactionId: 'BYPASS-1',
          accountId: 'ACCT-BW-BWP-001',
          currency: 'BWP',
          minorUnits: 1000,
          destinationReference: 'ATTACKER',
          idempotencyKey: 'BYPASS-KEY',
          swiGovernanceSeal: 'FAKE-SEAL',
        },
        { verifiedSealToken: 'REAL-SEAL-ONLY' }
      ),
    GovernanceBypassError
  );
});
