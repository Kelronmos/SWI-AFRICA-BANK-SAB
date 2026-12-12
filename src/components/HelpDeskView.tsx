import React, { useMemo, useState } from 'react';
import { PhoneCall, LifeBuoy, ShieldAlert, CheckCircle2, Clock, Lock, Search } from 'lucide-react';
import { AuthSession, SecurityAction, hasRolePermission } from '../ledger/securityPolicy';
import { BANK_HELPLINES, HelpDeskTicket } from '../ledger/swiSpineOffice';

interface HelpDeskViewProps {
  session: AuthSession;
  tickets: HelpDeskTicket[];
  activeCardCount: number;
  onCreateTicket: (input: {
    category: HelpDeskTicket['category'];
    subject: string;
    channel: string;
    relatedRef: string;
    priority: HelpDeskTicket['priority'];
  }) => HelpDeskTicket | null | void;
  onUpdateTicketStatus: (
    ticketId: string,
    status: HelpDeskTicket['status'],
    resolutionNote?: string
  ) => void;
  onEmergencyFreezeAllCards: () => void;
}

const TICKET_CATEGORIES: HelpDeskTicket['category'][] = [
  'Virtual Card Dispute',
  'Cardless Voucher Support',
  'Mobile Money Bridge',
  'Interbank Link Verification',
  'NFC Shop Terminal',
  'Fraud & Emergency Lock',
];

export const HelpDeskView: React.FC<HelpDeskViewProps> = ({
  session,
  tickets,
  activeCardCount,
  onCreateTicket,
  onUpdateTicketStatus,
  onEmergencyFreezeAllCards,
}) => {
  const canResolve = hasRolePermission(session, SecurityAction.RESOLVE_SUPPORT_TICKET);

  const [category, setCategory] = useState<HelpDeskTicket['category']>('Virtual Card Dispute');
  const [subject, setSubject] = useState('');
  const [channel, setChannel] = useState('Virtual Card / NFC');
  const [relatedRef, setRelatedRef] = useState('');
  const [priority, setPriority] = useState<HelpDeskTicket['priority']>('NORMAL');
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [freezeNotice, setFreezeNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | HelpDeskTicket['status']>('ALL');
  const [ticketQuery, setTicketQuery] = useState('');

  const filteredTickets = useMemo(() => {
    const q = ticketQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ticketId.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.relatedRef.toLowerCase().includes(q) ||
        t.channel.toLowerCase().includes(q)
      );
    });
  }, [tickets, statusFilter, ticketQuery]);

  const handleSubmitTicket = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmittedNotice(null);

    if (!subject.trim()) {
      setFormError('Enter a clear summary of the dispute or support request before submitting.');
      return;
    }

    onCreateTicket({
      category,
      subject: subject.trim(),
      channel: channel.trim() || 'Bank Office Desk',
      relatedRef: relatedRef.trim() || 'GENERAL',
      priority,
    });
    setSubmittedNotice(`Help Desk ticket logged and sealed onto SWI Evidence Spine (${category}).`);
    setSubject('');
    setRelatedRef('');
  };

  const handleEmergencyFreeze = () => {
    onEmergencyFreezeAllCards();
    setFreezeNotice(
      activeCardCount > 0
        ? `Emergency freeze sealed via SWI Spine across all active scoped virtual cards (${activeCardCount} card(s) locked).`
        : 'Emergency card lock check sealed onto SWI Spine (0 active unlocked cards remaining in scope).'
    );
  };

  const handleRouteHelplineDesk = (deskName: string, tollFree: string, region: string) => {
    setCategory(region.includes('Fraud') ? 'Fraud & Emergency Lock' : 'Virtual Card Dispute');
    setChannel(`${deskName} (${tollFree})`);
    setPriority(region.includes('Fraud') ? 'URGENT' : 'NORMAL');
    setFormError(null);
    setSubmittedNotice(`Loaded ${deskName} into the Help Desk case form below.`);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Bank Help Desk &amp; 24/7 Corridor Helpline
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Direct toll-free corridor support desks, emergency one-click virtual card freeze, and SWI-sealed dispute tickets.
          </p>
        </div>

        <button
          type="button"
          onClick={handleEmergencyFreeze}
          className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-900 hover:bg-red-100 whitespace-nowrap shrink-0"
        >
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Emergency Freeze All Cards ({activeCardCount} active)</span>
        </button>
      </div>

      {freezeNotice && (
        <div role="status" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-950">
          {freezeNotice}
        </div>
      )}

      {/* 24/7 Helpline Directory */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
          <PhoneCall className="h-4 w-4 text-emerald-800" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            24/7 Toll-Free &amp; Regional Bank Office Helplines
          </h2>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {BANK_HELPLINES.map((desk) => (
            <div key={desk.deskName} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-[11px] font-medium text-emerald-800">{desk.region}</p>
                  <h3 className="mt-0.5 text-sm font-semibold text-slate-900">{desk.deskName}</h3>
                </div>
                <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">{desk.tollFree}</span>
              </div>
              <p className="mt-2 text-xs text-slate-600">{desk.specialty}</p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                <p className="font-mono text-[11px] text-slate-500">Hours: {desk.hours}</p>
                <button
                  type="button"
                  onClick={() => handleRouteHelplineDesk(desk.deskName, desk.tollFree, desk.region)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  Open Desk Case
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Ticket Submission */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
            <LifeBuoy className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">Open Help Desk Case</h2>
          </div>

          <form onSubmit={handleSubmitTicket} className="mt-4 space-y-4">
            <div>
              <label htmlFor="hd-category" className="block text-xs font-medium text-slate-700">
                Service Category
              </label>
              <select
                id="hd-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as HelpDeskTicket['category'])}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {TICKET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="hd-channel" className="block text-xs font-medium text-slate-700">
                  Channel
                </label>
                <input
                  id="hd-channel"
                  type="text"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="hd-priority" className="block text-xs font-medium text-slate-700">
                  Priority
                </label>
                <select
                  id="hd-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as HelpDeskTicket['priority'])}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="URGENT">Urgent</option>
                  <option value="SECURITY_FREEZE">Security Freeze</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="hd-ref" className="block text-xs font-medium text-slate-700">
                Receipt / Voucher / Shop Terminal Reference (Optional)
              </label>
              <input
                id="hd-ref"
                type="text"
                value={relatedRef}
                onChange={(e) => setRelatedRef(e.target.value)}
                placeholder="e.g. NFC-BW-0419 or AB-4829-1104"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>

            <div>
              <label htmlFor="hd-subject" className="block text-xs font-medium text-slate-700">
                Case Summary
              </label>
              <textarea
                id="hd-subject"
                rows={3}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Describe the card, mobile money, bank link, NFC shop, or receipt question…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {formError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                {formError}
              </div>
            )}

            {submittedNotice && (
              <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
                {submittedNotice}
              </div>
            )}

            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Submit Case &amp; Seal SWI Log
            </button>
          </form>
        </section>

        {/* Active Help Desk Queue */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Service Desk Queue</h2>
              <p className="text-xs text-slate-500">
                {tickets.length} recorded support case(s) · Triage controlled by Treasury &amp; Board roles
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['ALL', 'OPEN', 'IN_REVIEW', 'RESOLVED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      statusFilter === status
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status === 'ALL' ? 'All' : status.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  value={ticketQuery}
                  onChange={(e) => setTicketQuery(e.target.value)}
                  placeholder="Search cases..."
                  aria-label="Search help desk tickets"
                  className="w-40 rounded-lg border border-slate-300 bg-white py-1 pl-8 pr-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 divide-y divide-slate-100">
            {filteredTickets.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No Help Desk tickets match the current filter.
              </div>
            ) : (
              filteredTickets.map((t) => (
                <div key={t.ticketId} className="py-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold text-slate-900">
                        {t.ticketId} · {t.category} · {t.priority}
                      </p>
                      <p className="mt-1 text-sm font-medium text-slate-900">{t.subject}</p>
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        Channel: {t.channel} · Ref: {t.relatedRef} · Operator: {t.createdBy}
                      </p>
                      {t.evidenceHash && (
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                          SWI Seal: {t.evidenceHash.slice(0, 18)}…
                        </p>
                      )}
                      {t.resolutionNote && (
                        <p className="mt-1.5 text-emerald-900">Resolution: {t.resolutionNote}</p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold ${
                          t.status === 'RESOLVED'
                            ? 'text-emerald-800'
                            : t.status === 'IN_REVIEW'
                              ? 'text-amber-800'
                              : 'text-slate-700'
                        }`}
                      >
                        {t.status === 'RESOLVED' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : t.status === 'IN_REVIEW' ? (
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {t.status}
                      </span>

                      {canResolve && t.status !== 'RESOLVED' && (
                        <div className="flex items-center gap-1.5">
                          {t.status === 'OPEN' && (
                            <button
                              type="button"
                              onClick={() => onUpdateTicketStatus(t.ticketId, 'IN_REVIEW')}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                            >
                              Review
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateTicketStatus(
                                t.ticketId,
                                'RESOLVED',
                                `Verified and closed by ${session.operatorId}.`
                              )
                            }
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                          >
                            Mark Resolved
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
