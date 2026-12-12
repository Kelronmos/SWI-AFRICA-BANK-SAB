import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthSession,
  HIGH_VALUE_THRESHOLD_CENTS,
  SecurityAction,
  SecurityRole,
  assertActionAuthorized,
  assertDepositAuthorized,
  assertTransferAuthorized,
  canViewAccount,
  hasRolePermission,
  requiresStepUpConfirmation,
} from './securityPolicy';

const customerSession: AuthSession = {
  operatorId: 'CUST-HOLDER-BW',
  displayName: 'Gaborone Customer',
  role: SecurityRole.CUSTOMER,
  scopedAccountId: 'CUST-BW-001',
  issuedAt: '2026-12-09T00:00:00.000Z',
  expiresAt: '2026-12-09T02:00:00.000Z',
};

const treasurySession: AuthSession = {
  operatorId: 'TREASURY-OFFICER-KM',
  displayName: 'Treasury Officer',
  role: SecurityRole.TREASURY_OFFICER,
  scopedAccountId: null,
  issuedAt: '2026-12-09T00:00:00.000Z',
  expiresAt: '2026-12-09T02:00:00.000Z',
};

const boardSession: AuthSession = {
  operatorId: 'GOV-BOARD-01',
  displayName: 'Governance Board',
  role: SecurityRole.GOVERNANCE_BOARD,
  scopedAccountId: null,
  issuedAt: '2026-12-09T00:00:00.000Z',
  expiresAt: '2026-12-09T02:00:00.000Z',
};

test('customer login is strictly scoped to own deposit wallet and denied governance actions', () => {
  assert.equal(canViewAccount(customerSession, 'CUST-BW-001'), true);
  assert.equal(canViewAccount(customerSession, 'CUST-ZA-002'), false);
  assert.equal(canViewAccount(customerSession, 'REV-2026'), false);

  assert.equal(assertDepositAuthorized(customerSession, 'CUST-BW-001').ok, true);
  assert.equal(assertDepositAuthorized(customerSession, 'CUST-ZA-002').ok, false);

  assert.equal(assertTransferAuthorized(customerSession, 'CUST-BW-001').ok, true);
  assert.equal(assertTransferAuthorized(customerSession, 'REV-2026').ok, false);

  assert.equal(assertActionAuthorized(customerSession, SecurityAction.RUN_PROFIT_SPLIT).ok, false);
  assert.equal(assertActionAuthorized(customerSession, SecurityAction.MANAGE_BENEFICIARIES).ok, false);
  assert.equal(assertActionAuthorized(customerSession, SecurityAction.QUERY_AI_ADVISOR).ok, false);
});

test('treasury officer can operate clearing and AI advisor but cannot run 75/25 board splits', () => {
  assert.equal(canViewAccount(treasurySession, 'CUST-ZA-002'), true);
  assert.equal(canViewAccount(treasurySession, 'REV-2026'), true);
  assert.equal(hasRolePermission(treasurySession, SecurityAction.POST_TRANSFER), true);
  assert.equal(hasRolePermission(treasurySession, SecurityAction.QUERY_AI_ADVISOR), true);
  assert.equal(hasRolePermission(treasurySession, SecurityAction.RUN_PROFIT_SPLIT), false);
  assert.equal(hasRolePermission(treasurySession, SecurityAction.MANAGE_BENEFICIARIES), false);
});

test('governance board has full audit, profit allocation, and beneficiary registry access', () => {
  assert.equal(hasRolePermission(boardSession, SecurityAction.RUN_PROFIT_SPLIT), true);
  assert.equal(hasRolePermission(boardSession, SecurityAction.MANAGE_BENEFICIARIES), true);
  assert.equal(hasRolePermission(boardSession, SecurityAction.TAMPER_TEST_EVIDENCE), true);
  assert.equal(hasRolePermission(boardSession, SecurityAction.QUERY_AI_ADVISOR), true);
});

test('null session fails closed on all security checks', () => {
  assert.equal(canViewAccount(null, 'CUST-BW-001'), false);
  assert.equal(assertDepositAuthorized(null, 'CUST-BW-001').ok, false);
  assert.equal(assertTransferAuthorized(null, 'CUST-BW-001').ok, false);
  assert.equal(assertActionAuthorized(null, SecurityAction.POST_TRANSFER).ok, false);
});

test('high-value transfers >= 25,000 UDF require step-up attestation', () => {
  assert.equal(HIGH_VALUE_THRESHOLD_CENTS, 2500000);
  assert.equal(requiresStepUpConfirmation(2499999), false);
  assert.equal(requiresStepUpConfirmation(2500000), true);
  assert.equal(requiresStepUpConfirmation(75000000), true);
});
