import assert from 'node:assert/strict';
import test from 'node:test';
import { GovernanceDecision } from './governedLedger';
import { SEED_CHILDREN } from './seedData';
import {
  CORRIDOR_LOCATIONS,
  evaluateChildTransactionGuard,
  isWithinChildCurfew,
} from './childrenCurfew';

test('isWithinChildCurfew enforces mandatory 21:00 to 05:30 nightly curfew', () => {
  assert.equal(isWithinChildCurfew('20:59'), false);
  assert.equal(isWithinChildCurfew('21:00'), true);
  assert.equal(isWithinChildCurfew('22:15'), true);
  assert.equal(isWithinChildCurfew('00:00'), true);
  assert.equal(isWithinChildCurfew('04:45'), true);
  assert.equal(isWithinChildCurfew('05:29'), true);
  assert.equal(isWithinChildCurfew('05:30'), false);
  assert.equal(isWithinChildCurfew('14:20'), false);
});

test('evaluateChildTransactionGuard HALTs during curfew and DENYs geo-mismatch while ALLOWing valid daytime tx', () => {
  const childBw = SEED_CHILDREN[0]; // CH-BW-001 (BW)
  const gaborone = CORRIDOR_LOCATIONS.find((l) => l.countryCode === 'BW')!;
  const johannesburg = CORRIDOR_LOCATIONS.find((l) => l.countryCode === 'ZA')!;

  const curfewBlocked = evaluateChildTransactionGuard({
    child: childBw,
    amountCents: 15_000,
    localTimeHHmm: '21:45',
    location: gaborone,
  });
  assert.equal(curfewBlocked.allowed, false);
  assert.equal(curfewBlocked.decision, GovernanceDecision.HALT);
  assert.equal(curfewBlocked.violationType, 'CURFEW_2100_0530');
  assert.ok(curfewBlocked.locationSummary.includes('Gaborone, BW'));

  const geoDenied = evaluateChildTransactionGuard({
    child: childBw,
    amountCents: 15_000,
    localTimeHHmm: '11:00',
    location: johannesburg,
  });
  assert.equal(geoDenied.allowed, false);
  assert.equal(geoDenied.decision, GovernanceDecision.DENY);
  assert.equal(geoDenied.violationType, 'LOCATION_MISMATCH');

  const allowed = evaluateChildTransactionGuard({
    child: childBw,
    amountCents: 15_000,
    localTimeHHmm: '11:00',
    location: gaborone,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.decision, GovernanceDecision.ALLOW);
  assert.equal(allowed.violationType, 'NONE');
});
