import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IT_SECURITY_RECIPIENT,
  buildSecurityIncidentNotice,
  renderItIncidentNoticeHtml,
} from './securityMonitor';

test('buildSecurityIncidentNotice seals SHA-256 hash and routes to IT Security', () => {
  const notice = buildSecurityIncidentNotice({
    triggerType: 'LEDGER_CHAIN_TAMPER',
    summary: 'Hash mismatch detected on receipt #2.',
    operatorId: 'DEMO-USER-BW01',
    localTime: '22:18',
    location: 'Timezone Africa/Gaborone · Governed Corridor',
    brokenAtSeq: 2,
    headHash: 'abc123',
    dispatchedToServer: true,
  });

  assert.ok(notice.incidentId.startsWith('INC-'));
  assert.equal(notice.itRecipient, IT_SECURITY_RECIPIENT);
  assert.equal(notice.severity, 'CRITICAL_HALT');
  assert.equal(notice.evidenceHash.length, 64);
  assert.equal(notice.brokenAtSeq, 2);
});

test('renderItIncidentNoticeHtml escapes untrusted summary and location strings', () => {
  const notice = buildSecurityIncidentNotice({
    triggerType: 'FORCED_LOGIN_ATTEMPT',
    summary: 'Forced access <script>alert(1)</script>',
    operatorId: 'ATTACKER<img src=x>',
    localTime: '02:14',
    location: 'Unknown <b>Node</b>',
  });

  const html = renderItIncidentNoticeHtml(notice);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('<img src=x>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
});
