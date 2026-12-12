import React, { useState } from 'react';
import { ShieldAlert, Download, Unlock, MailCheck, Clock, MapPin, RotateCcw } from 'lucide-react';
import { SecurityIncidentNotice, renderItIncidentNoticeHtml } from '../ledger/securityMonitor';
import { AuthSession, SecurityRole } from '../ledger/securityPolicy';

interface SystemHaltOverlayProps {
  incident: SecurityIncidentNotice;
  integrityBroken: boolean;
  session: AuthSession | null;
  onRecoverWithBoardPasscode: (passcode: string, resetTamperedLedger: boolean) => Promise<{ ok: boolean; error?: string }>;
  onRecoverSignedInBoard: (resetTamperedLedger: boolean) => Promise<{ ok: boolean; error?: string }>;
}

export const SystemHaltOverlay: React.FC<SystemHaltOverlayProps> = ({
  incident,
  integrityBroken,
  session,
  onRecoverWithBoardPasscode,
  onRecoverSignedInBoard,
}) => {
  const [boardPasscode, setBoardPasscode] = useState('');
  const [resetLedger, setResetLedger] = useState(integrityBroken);
  const [recovering, setRecovering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBoardSignedIn = session?.role === SecurityRole.GOVERNANCE_BOARD;

  const handleDownloadHtml = () => {
    const html = renderItIncidentNoticeHtml(incident);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${incident.incidentId.toLowerCase()}-it-notice.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(incident, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${incident.incidentId.toLowerCase()}-it-notice.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBoardRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRecovering(true);
    try {
      const res = isBoardSignedIn
        ? await onRecoverSignedInBoard(resetLedger || integrityBroken)
        : await onRecoverWithBoardPasscode(boardPasscode, resetLedger || integrityBroken);
      if (!res.ok) {
        setError(res.error || 'Governance Board recovery verification failed.');
      }
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="system-halt-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-xl border-2 border-red-600 bg-white shadow-2xl">
        <div className="flex items-start gap-3 border-b border-red-200 bg-red-50 px-6 py-5">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-red-700" aria-hidden="true" />
          <div>
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-red-800">
              Fail-Closed Security Lockout · {incident.incidentId}
            </p>
            <h1 id="system-halt-title" className="mt-1 text-xl font-bold text-slate-900">
              Application HALTED — Notice Dispatched to IT Security
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-red-950">{incident.summary}</p>
          </div>
        </div>

        <div className="space-y-5 p-6 text-xs">
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-amber-950">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                IT Security Notice Sent to {incident.itRecipient}
              </p>
              <p className="mt-0.5">
                Server Telemetry Dispatch: {incident.dispatchedToServer ? 'Confirmed (HTTP 201)' : 'Sealed Locally'} ·
                All fund movements, card issues, and disbursements are frozen.
              </p>
            </div>
          </div>

          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-4">
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Trigger Type</dt>
              <dd className="font-mono font-semibold text-red-800">{incident.triggerType}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="flex items-center gap-1 text-slate-500">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Detection Time</span>
              </dt>
              <dd className="font-mono text-slate-900">
                {incident.localTime} local · {incident.detectedAtUtc || 'UTC Sealed'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="flex items-center gap-1 text-slate-500">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Origin / Location</span>
              </dt>
              <dd className="font-mono text-slate-900 text-right">{incident.location}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-slate-500">Source / Operator</dt>
              <dd className="font-mono text-slate-900">{incident.operatorId}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-slate-500">Forensic SHA-256 Incident Seal</dt>
              <dd className="mt-1 font-mono break-all text-slate-800">{incident.evidenceHash}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download IT Security Notice (.html)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Incident JSON</span>
            </button>
          </div>

          <form onSubmit={handleBoardRecover} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <Unlock className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <span>IT Security &amp; Governance Board Recovery Unlock</span>
            </div>
            <p className="text-slate-600">
              {isBoardSignedIn
                ? `Authenticated as ${session.operatorId}. Confirm recovery to restore normal service.`
                : 'Enter Governance Board passcode to authenticate, audit the incident, and clear this application halt.'}
            </p>

            {!isBoardSignedIn && (
              <div>
                <label htmlFor="halt-board-passcode" className="block font-medium text-slate-700">
                  Governance Board Recovery Passcode
                </label>
                <input
                  id="halt-board-passcode"
                  type="password"
                  value={boardPasscode}
                  onChange={(e) => setBoardPasscode(e.target.value)}
                  placeholder="Enter Governance Board passcode"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                />
              </div>
            )}

            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={resetLedger || integrityBroken}
                disabled={integrityBroken}
                onChange={(e) => setResetLedger(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>
                {integrityBroken
                  ? 'Hash chain broken: restore clean verified ledger baseline during unlock (mandatory)'
                  : 'Re-seed clean verified ledger baseline upon unlock'}
              </span>
            </label>

            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={recovering}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{recovering ? 'Verifying Board Recovery…' : 'Verify Governance Board & Clear Halt'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
