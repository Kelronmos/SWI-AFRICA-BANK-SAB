import { escapeHtml } from './auditReport';
import { sha256Hex } from './hash';

export type IncidentTriggerType =
  | 'FORCED_LOGIN_ATTEMPT'
  | 'LEDGER_CHAIN_TAMPER'
  | 'TOKEN_OR_RBAC_FORCED'
  | 'CURFEW_VIOLATION_ESCALATION'
  | 'MANUAL_PANIC_HALT';

export interface SecurityIncidentNotice {
  incidentId: string;
  triggerType: IncidentTriggerType;
  severity: 'CRITICAL_HALT' | 'ALERT';
  summary: string;
  detectedAtUtc: string;
  localTime: string;
  location: string;
  operatorId: string;
  itRecipient: string;
  brokenAtSeq: number | null;
  evidenceHash: string;
  dispatchedToServer: boolean;
}

export interface SystemHaltState {
  halted: boolean;
  activeIncident: SecurityIncidentNotice | null;
  incidents: SecurityIncidentNotice[];
}

export const IT_SECURITY_RECIPIENT = 'it-security-soc@africabank.local';

export function buildSecurityIncidentNotice(input: {
  triggerType: IncidentTriggerType;
  severity?: 'CRITICAL_HALT' | 'ALERT';
  summary: string;
  operatorId: string;
  localTime: string;
  location: string;
  brokenAtSeq?: number | null;
  headHash?: string;
  detectedAtUtc?: string;
  dispatchedToServer?: boolean;
}): SecurityIncidentNotice {
  const detectedAtUtc = input.detectedAtUtc ?? new Date().toISOString();
  const payload = {
    triggerType: input.triggerType,
    summary: input.summary,
    operatorId: input.operatorId,
    localTime: input.localTime,
    location: input.location,
    detectedAtUtc,
    brokenAtSeq: input.brokenAtSeq ?? null,
    headHash: input.headHash ?? 'GENESIS',
  };
  const evidenceHash = sha256Hex(JSON.stringify(payload));
  return {
    incidentId: `INC-${detectedAtUtc.slice(0, 10).replace(/-/g, '')}-${evidenceHash.slice(0, 8).toUpperCase()}`,
    triggerType: input.triggerType,
    severity: input.severity ?? 'CRITICAL_HALT',
    summary: input.summary,
    detectedAtUtc,
    localTime: input.localTime,
    location: input.location,
    operatorId: input.operatorId,
    itRecipient: IT_SECURITY_RECIPIENT,
    brokenAtSeq: input.brokenAtSeq ?? null,
    evidenceHash,
    dispatchedToServer: Boolean(input.dispatchedToServer),
  };
}

export function detectBrowserLocationSummary(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    return `Timezone ${tz} · Governed Corridor`;
  } catch {
    return 'UTC · Governed Corridor';
  }
}

export function formatCurrentLocalTimeHHmm(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function renderItIncidentNoticeHtml(incident: SecurityIncidentNotice): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>SWI AFRICA BANK SAB IT Security Incident Notice — ${escapeHtml(incident.incidentId)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #fef2f2; margin: 0; padding: 32px; }
    .box { max-width: 720px; margin: 0 auto; background: #fff; border: 2px solid #dc2626; border-radius: 12px; padding: 28px; }
    h1 { color: #991b1b; font-size: 20px; margin: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 13px; }
    th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid #f1f5f9; }
    th { width: 34%; color: #64748b; }
    .mono { font-family: ui-monospace, monospace; word-break: break-all; }
  </style>
</head>
<body>
  <div class="box">
    <h1>CRITICAL IT SECURITY INCIDENT &amp; APPLICATION HALT NOTICE</h1>
    <p style="font-size:13px;color:#475569;margin-top:6px;">Dispatched automatically by SWI AFRICA BANK SAB Security Monitor</p>
    <table>
      <tr><th>Incident ID</th><td class="mono">${escapeHtml(incident.incidentId)}</td></tr>
      <tr><th>Severity</th><td class="mono">${escapeHtml(incident.severity)}</td></tr>
      <tr><th>Trigger Type</th><td class="mono">${escapeHtml(incident.triggerType)}</td></tr>
      <tr><th>IT Recipient</th><td class="mono">${escapeHtml(incident.itRecipient)}</td></tr>
      <tr><th>Operator / Source</th><td class="mono">${escapeHtml(incident.operatorId)}</td></tr>
      <tr><th>Local Time</th><td class="mono">${escapeHtml(incident.localTime)}</td></tr>
      <tr><th>Location / Corridor</th><td>${escapeHtml(incident.location)}</td></tr>
      <tr><th>Detected UTC</th><td class="mono">${escapeHtml(incident.detectedAtUtc)}</td></tr>
      <tr><th>Summary</th><td>${escapeHtml(incident.summary)}</td></tr>
      <tr><th>Forensic SHA-256 Seal</th><td class="mono">${escapeHtml(incident.evidenceHash)}</td></tr>
    </table>
  </div>
</body>
</html>`;
}
