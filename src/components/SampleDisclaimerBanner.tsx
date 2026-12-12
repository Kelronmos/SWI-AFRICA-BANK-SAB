import React from 'react';
import { Info } from 'lucide-react';
import { SAMPLE_DATA_DISCLAIMER } from '../ledger/auditReport';

interface SampleDisclaimerBannerProps {
  compact?: boolean;
}

export const SampleDisclaimerBanner: React.FC<SampleDisclaimerBannerProps> = ({ compact = false }) => {
  return (
    <div
      role="note"
      aria-label="Sample data disclaimer"
      className={`flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 text-amber-950 ${
        compact ? 'px-4 py-2.5 text-xs' : 'px-5 py-3.5 text-xs leading-relaxed'
      }`}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" aria-hidden="true" />
      <p>
        <span className="font-semibold">Sample Names &amp; Balances Disclaimer:</span>{' '}
        {SAMPLE_DATA_DISCLAIMER.replace('Sample Sandbox Notice: ', '')}
      </p>
    </div>
  );
};
