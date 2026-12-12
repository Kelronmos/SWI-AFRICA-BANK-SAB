import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Smartphone,
  Banknote,
  Building2,
  Store,
  Wifi,
  Lock,
  Unlock,
  CheckCircle2,
  ShieldAlert,
  Receipt,
  GitBranch,
  Plus,
  KeyRound,
  RotateCcw,
  Globe,
} from 'lucide-react';
import {
  BankAccount,
  CurrencyCode,
  EvidenceEntry,
  GovernanceDecision,
  formatCents,
  parseCurrencyToCents,
} from '../ledger/governedLedger';
import {
  AuthSession,
  canViewAccount,
  requiresStepUpConfirmation,
} from '../ledger/securityPolicy';
import {
  BankOfficeState,
  CardlessVoucher,
  ConnectedShop,
  LinkedBankAccount,
  MOBILE_MONEY_CORRIDORS,
  MobileMoneyCorridor,
  PARTNER_BANKS_DIRECTORY,
  PARTNER_SHOPS,
  SwiChannelKind,
  SwiSpineExecutionResult,
  VirtualCard,
  calculateNfcSpreadBreakdown,
  validateCardLimitCents,
  validateCorridorMsisdn,
} from '../ledger/swiSpineOffice';

type ChannelTab = 'virtual-card' | 'cardless' | 'mobile-money' | 'other-banks' | 'shops-nfc';

interface BankOfficeViewProps {
  session: AuthSession;
  accounts: BankAccount[];
  currency: CurrencyCode;
  officeState: BankOfficeState;
  latestEvidence?: EvidenceEntry;
  onExecuteChannelPayment: (input: {
    channel: SwiChannelKind;
    walletId: string;
    amountCents: number;
    purpose: string;
    idempotencyKey: string;
    stepUpConfirmed: boolean;
    card?: VirtualCard;
    linkedBank?: LinkedBankAccount;
    shop?: ConnectedShop;
    corridor?: MobileMoneyCorridor;
    msisdn?: string;
  }) => SwiSpineExecutionResult;
  onIssueVirtualCard: (card: VirtualCard) => void;
  onUpdateVirtualCard: (cardId: string, patch: Partial<VirtualCard>) => void;
  onCreateCardlessVoucher: (voucher: CardlessVoucher) => void;
  onRedeemCardlessVoucher: (
    voucherCode: string,
    pinLastTwo: string,
    terminalId: string
  ) => { ok: boolean; decision: GovernanceDecision; message: string; receiptHash: string };
  onCancelCardlessVoucher: (voucherId: string) => { ok: boolean; message: string };
  onAddLinkedBank: (bank: LinkedBankAccount) => void;
  onVerifyLinkedBank: (linkId: string, submittedCode: string) => { ok: boolean; message: string };
  onUpdateLinkedBankStatus: (linkId: string, status: LinkedBankAccount['status']) => void;
  onOpenEvidenceReceipt: (entry: EvidenceEntry) => void;
  onNavigateHelpDesk: () => void;
}

const CHANNEL_TABS: {
  id: ChannelTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'virtual-card', label: 'Virtual Cards', icon: CreditCard },
  { id: 'cardless', label: 'Cardless Cash', icon: Banknote },
  { id: 'mobile-money', label: 'Mobile Money', icon: Smartphone },
  { id: 'other-banks', label: 'Other Banks', icon: Building2 },
  { id: 'shops-nfc', label: 'Shops & NFC Tap', icon: Store },
];

export const BankOfficeView: React.FC<BankOfficeViewProps> = ({
  session,
  accounts,
  currency,
  officeState,
  latestEvidence,
  onExecuteChannelPayment,
  onIssueVirtualCard,
  onUpdateVirtualCard,
  onCreateCardlessVoucher,
  onRedeemCardlessVoucher,
  onCancelCardlessVoucher,
  onAddLinkedBank,
  onVerifyLinkedBank,
  onUpdateLinkedBankStatus,
  onOpenEvidenceReceipt,
  onNavigateHelpDesk,
}) => {
  const [activeChannel, setActiveChannel] = useState<ChannelTab>('virtual-card');
  const [lastTrace, setLastTrace] = useState<SwiSpineExecutionResult | null>(null);

  const depositorWallets = useMemo(
    () =>
      accounts.filter(
        (a) => a.id.startsWith('CUST-') && canViewAccount(session, a.id)
      ),
    [accounts, session]
  );

  const [selectedWalletId, setSelectedWalletId] = useState(
    () => session.scopedAccountId ?? depositorWallets[0]?.id ?? 'CUST-BW-001'
  );

  // 1. Virtual Card State
  const visibleCards = useMemo(
    () => officeState.virtualCards.filter((c) => canViewAccount(session, c.walletId)),
    [officeState.virtualCards, session]
  );
  const [selectedCardId, setSelectedCardId] = useState(() => visibleCards[0]?.cardId ?? '');
  const activeCard = visibleCards.find((c) => c.cardId === selectedCardId) ?? visibleCards[0] ?? null;

  const [newCardNetwork, setNewCardNetwork] = useState<VirtualCard['network']>('UDF Virtual Visa');
  const [newCardHolder, setNewCardHolder] = useState('Regional Operations Holder (Sample)');
  const [newCardLimit, setNewCardLimit] = useState('15000.00');
  const [issueCardError, setIssueCardError] = useState<string | null>(null);
  const [issueCardNotice, setIssueCardNotice] = useState<string | null>(null);

  const [editLimitInput, setEditLimitInput] = useState('');
  const [limitFeedback, setLimitFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [cardSpendAmount, setCardSpendAmount] = useState('450.00');
  const [cardSpendMerchant, setCardSpendMerchant] = useState('African Cloud & Trade SaaS (Sample)');
  const [cardStepUp, setCardStepUp] = useState(false);
  const [cardSpendError, setCardSpendError] = useState<string | null>(null);

  // 2. Cardless Cash State
  const visibleVouchers = useMemo(
    () => officeState.cardlessVouchers.filter((v) => canViewAccount(session, v.walletId)),
    [officeState.cardlessVouchers, session]
  );
  const [voucherFilter, setVoucherFilter] = useState<'ALL' | CardlessVoucher['status']>('ALL');
  const [cardlessAmount, setCardlessAmount] = useState('500.00');
  const [cardlessMode, setCardlessMode] = useState<CardlessVoucher['channel']>('ATM Cash-Out');
  const [cardlessStepUp, setCardlessStepUp] = useState(false);
  const [cardlessIssueError, setCardlessIssueError] = useState<string | null>(null);

  const [redeemCodeInput, setRedeemCodeInput] = useState('AB-4829-1104');
  const [redeemPinInput, setRedeemPinInput] = useState('42');
  const [redeemTerminalId, setRedeemTerminalId] = useState('ATM-GABORONE-09');
  const [redeemResult, setRedeemResult] = useState<{ ok: boolean; text: string } | null>(null);

  // 3. Mobile Money State
  const [momoCorridorId, setMomoCorridorId] = useState(MOBILE_MONEY_CORRIDORS[0].id);
  const [momoMsisdn, setMomoMsisdn] = useState('+254712345678');
  const [momoAmount, setMomoAmount] = useState('1200.00');
  const [momoStepUp, setMomoStepUp] = useState(false);
  const [momoError, setMomoError] = useState<string | null>(null);

  // 4. Other Banks State
  const visibleLinkedBanks = useMemo(
    () => officeState.linkedBanks.filter((b) => canViewAccount(session, b.walletId)),
    [officeState.linkedBanks, session]
  );
  const [selectedLinkId, setSelectedLinkId] = useState(() => visibleLinkedBanks[0]?.linkId ?? '');
  const activeLinkedBank =
    visibleLinkedBanks.find((b) => b.linkId === selectedLinkId) ?? visibleLinkedBanks[0] ?? null;
  const [newBankIdx, setNewBankIdx] = useState(0);
  const [newBankAccountTail, setNewBankAccountTail] = useState('4910');
  const [linkBankError, setLinkBankError] = useState<string | null>(null);
  const [verifyCodeInputs, setVerifyCodeInputs] = useState<Record<string, string>>({});
  const [bankVerifyFeedback, setBankVerifyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [bankAmount, setBankAmount] = useState('3500.00');
  const [bankStepUp, setBankStepUp] = useState(false);
  const [bankTransferError, setBankTransferError] = useState<string | null>(null);

  // 5. Connected Shops & NFC State
  const [selectedShopId, setSelectedShopId] = useState(PARTNER_SHOPS[0].shopId);
  const [nfcAmount, setNfcAmount] = useState('850.00');
  const [nfcStepUp, setNfcStepUp] = useState(false);
  const [nfcPulseActive, setNfcPulseActive] = useState(false);
  const [nfcError, setNfcError] = useState<string | null>(null);

  const selectedCorridor =
    MOBILE_MONEY_CORRIDORS.find((c) => c.id === momoCorridorId) ?? MOBILE_MONEY_CORRIDORS[0];
  const selectedShop = PARTNER_SHOPS.find((s) => s.shopId === selectedShopId) ?? PARTNER_SHOPS[0];

  const channelActivity = officeState.channelActivity ?? [];
  const momoSettlements = useMemo(
    () => channelActivity.filter((r) => r.channel === 'MOBILE_MONEY_BRIDGE').slice(0, 5),
    [channelActivity]
  );
  const nfcSettlements = useMemo(
    () => channelActivity.filter((r) => r.channel === 'NFC_SHOP_TAP'),
    [channelActivity]
  );
  const totalNfcVolumeCents = useMemo(
    () => nfcSettlements.reduce((s, r) => s + r.amountCents, 0),
    [nfcSettlements]
  );
  const totalNfcChildrenCents = useMemo(
    () => nfcSettlements.reduce((s, r) => s + r.childrensFundProjectedCents, 0),
    [nfcSettlements]
  );

  const filteredVouchers = useMemo(() => {
    if (voucherFilter === 'ALL') return visibleVouchers;
    return visibleVouchers.filter((v) => v.status === voucherFilter);
  }, [visibleVouchers, voucherFilter]);

  const makeIdempKey = (prefix: string) =>
    `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;

  const handleIssueCard = (e: React.FormEvent) => {
    e.preventDefault();
    setIssueCardError(null);
    setIssueCardNotice(null);

    if (!newCardHolder.trim()) {
      setIssueCardError('Enter a cardholder label before issuing.');
      return;
    }

    let limitCents = 0;
    try {
      limitCents = parseCurrencyToCents(newCardLimit);
    } catch (err: unknown) {
      setIssueCardError(err instanceof Error ? err.message : 'Enter a valid numeric per-transaction limit.');
      return;
    }

    const limitCheck = validateCardLimitCents(limitCents);
    if (!limitCheck.ok) {
      setIssueCardError(limitCheck.reason);
      return;
    }

    const last4 = String(Math.floor(1000 + Math.random() * 9000));
    const bin = newCardNetwork === 'UDF Virtual Visa' ? '4592' : '5061';
    const card: VirtualCard = {
      cardId: `VC-${selectedWalletId.split('-')[1] || 'AB'}-${last4}`,
      walletId: selectedWalletId,
      holderName: newCardHolder.trim(),
      network: newCardNetwork,
      maskedPan: `${bin} •••• •••• ${last4}`,
      expiry: '12/30',
      limitCents,
      nfcEnabled: true,
      onlineEnabled: true,
      frozen: false,
      createdAt: new Date().toISOString(),
      spentCount: 0,
      totalSpentCents: 0,
    };
    onIssueVirtualCard(card);
    setSelectedCardId(card.cardId);
    setIssueCardNotice(`Issued ${card.network} (${card.maskedPan}) bound to ${card.walletId}.`);
  };

  const handleUpdateCardLimit = (e: React.FormEvent) => {
    e.preventDefault();
    setLimitFeedback(null);
    if (!activeCard) return;

    let newLimitCents = 0;
    try {
      newLimitCents = parseCurrencyToCents(editLimitInput);
    } catch (err: unknown) {
      setLimitFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Enter a valid numeric limit.',
      });
      return;
    }
    const check = validateCardLimitCents(newLimitCents);
    if (!check.ok) {
      setLimitFeedback({ ok: false, text: check.reason });
      return;
    }
    onUpdateVirtualCard(activeCard.cardId, { limitCents: newLimitCents });
    setEditLimitInput('');
    setLimitFeedback({
      ok: true,
      text: `Updated per-tx limit on ${activeCard.maskedPan} to ${formatCents(newLimitCents, currency)} and sealed SWI receipt.`,
    });
  };

  const handleCardSpend = (e: React.FormEvent) => {
    e.preventDefault();
    setCardSpendError(null);
    let cents = 0;
    try {
      cents = parseCurrencyToCents(cardSpendAmount);
    } catch (err: unknown) {
      setCardSpendError(err instanceof Error ? err.message : 'Enter a valid UDF spend amount.');
      return;
    }
    if (cents <= 0) {
      setCardSpendError('Card charge amount must be greater than zero.');
      return;
    }
    if (!cardSpendMerchant.trim()) {
      setCardSpendError('Enter a merchant or settlement description.');
      return;
    }

    const res = onExecuteChannelPayment({
      channel: 'VIRTUAL_CARD_SPEND',
      walletId: activeCard?.walletId ?? selectedWalletId,
      amountCents: cents,
      purpose: `Virtual Card (${activeCard?.maskedPan ?? 'none'}): ${cardSpendMerchant.trim()}`,
      idempotencyKey: makeIdempKey('VCARD'),
      stepUpConfirmed: cardStepUp,
      card: activeCard ?? undefined,
    });
    setLastTrace(res);
    if (res.ok) setCardStepUp(false);
  };

  const handleCreateCardless = (e: React.FormEvent) => {
    e.preventDefault();
    setCardlessIssueError(null);
    setRedeemResult(null);

    let cents = 0;
    try {
      cents = parseCurrencyToCents(cardlessAmount);
    } catch (err: unknown) {
      setCardlessIssueError(err instanceof Error ? err.message : 'Enter a valid UDF voucher amount.');
      return;
    }
    if (cents <= 0) {
      setCardlessIssueError('Voucher amount must be greater than zero.');
      return;
    }

    const res = onExecuteChannelPayment({
      channel: 'CARDLESS_ISSUE',
      walletId: selectedWalletId,
      amountCents: cents,
      purpose: `Cardless ${cardlessMode} reserve lock from ${selectedWalletId}`,
      idempotencyKey: makeIdempKey('CLESS'),
      stepUpConfirmed: cardlessStepUp,
    });
    setLastTrace(res);
    if (res.ok && res.txId) {
      const code = `AB-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}`;
      const pinLastTwo = String(Math.floor(10 + Math.random() * 89));
      const now = new Date();
      onCreateCardlessVoucher({
        voucherId: `CL-${Date.now().toString(36).toUpperCase()}`,
        walletId: selectedWalletId,
        code,
        pinLastTwo,
        amountCents: cents,
        channel: cardlessMode,
        status: 'ACTIVE',
        txId: res.txId,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 24 * 3600_000).toISOString(),
      });
      setRedeemCodeInput(code);
      setRedeemPinInput(pinLastTwo);
      setCardlessStepUp(false);
    }
  };

  const handleRedeemVoucherSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setRedeemResult(null);
    if (!redeemCodeInput.trim()) {
      setRedeemResult({ ok: false, text: 'Enter the 8-digit cardless voucher code.' });
      return;
    }
    if (!/^\d{2}$/.test(redeemPinInput.trim())) {
      setRedeemResult({ ok: false, text: 'Enter the 2-digit voucher release PIN.' });
      return;
    }
    const res = onRedeemCardlessVoucher(
      redeemCodeInput,
      redeemPinInput,
      redeemTerminalId.trim() || 'ATM-SADC-001'
    );
    setRedeemResult({ ok: res.ok, text: res.message });
  };

  const handleCancelVoucherClick = (voucherId: string) => {
    const res = onCancelCardlessVoucher(voucherId);
    setRedeemResult({ ok: res.ok, text: res.message });
  };

  const handleMobileMoneySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setMomoError(null);

    const msisdnCheck = validateCorridorMsisdn(momoMsisdn, selectedCorridor);
    if (!msisdnCheck.ok) {
      setMomoError(msisdnCheck.reason);
      return;
    }

    let cents = 0;
    try {
      cents = parseCurrencyToCents(momoAmount);
    } catch (err: unknown) {
      setMomoError(err instanceof Error ? err.message : 'Enter a valid UDF bridge amount.');
      return;
    }
    if (cents <= 0) {
      setMomoError('Transfer amount must be greater than zero.');
      return;
    }

    const res = onExecuteChannelPayment({
      channel: 'MOBILE_MONEY_BRIDGE',
      walletId: selectedWalletId,
      amountCents: cents,
      purpose: `${selectedCorridor.provider} clearing dispatch (${momoMsisdn.trim()})`,
      idempotencyKey: makeIdempKey('MOMO'),
      stepUpConfirmed: momoStepUp,
      corridor: selectedCorridor,
      msisdn: momoMsisdn.trim(),
    });
    setLastTrace(res);
    if (res.ok) setMomoStepUp(false);
  };

  const handleLinkNewBank = (e: React.FormEvent) => {
    e.preventDefault();
    setLinkBankError(null);
    const digitsOnly = newBankAccountTail.replace(/\D/g, '');
    if (digitsOnly.length !== 4) {
      setLinkBankError('Enter exactly the last 4 digits of the external bank account.');
      return;
    }
    const bankMeta = PARTNER_BANKS_DIRECTORY[newBankIdx] ?? PARTNER_BANKS_DIRECTORY[0];
    const verificationCode = `SWI-${bankMeta.swiftOrBranch.slice(0, 3)}-${digitsOnly}`;
    const link: LinkedBankAccount = {
      linkId: `LNK-${Date.now().toString(36).toUpperCase()}`,
      walletId: selectedWalletId,
      bankName: bankMeta.bankName,
      countryCode: bankMeta.countryCode,
      swiftOrBranch: bankMeta.swiftOrBranch,
      maskedAccount: `•••• •••• ${digitsOnly}`,
      status: 'PENDING_VERIFY',
      verificationCode,
      linkedAt: new Date().toISOString(),
    };
    onAddLinkedBank(link);
    setSelectedLinkId(link.linkId);
    setBankVerifyFeedback({
      ok: true,
      text: `Linked ${bankMeta.bankName} (${link.maskedAccount}). Complete SWI verification gate using challenge ${verificationCode}.`,
    });
  };

  const handleVerifyChallengeSubmit = (link: LinkedBankAccount) => {
    const code = verifyCodeInputs[link.linkId] ?? '';
    if (!code.trim()) {
      setBankVerifyFeedback({ ok: false, text: 'Enter the SWI verification code before submitting.' });
      return;
    }
    const res = onVerifyLinkedBank(link.linkId, code);
    setBankVerifyFeedback({ ok: res.ok, text: res.message });
  };

  const handleInterbankTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setBankTransferError(null);
    let cents = 0;
    try {
      cents = parseCurrencyToCents(bankAmount);
    } catch (err: unknown) {
      setBankTransferError(err instanceof Error ? err.message : 'Enter a valid UDF settlement amount.');
      return;
    }
    if (cents <= 0) {
      setBankTransferError('Settlement amount must be greater than zero.');
      return;
    }
    const res = onExecuteChannelPayment({
      channel: 'INTERBANK_SETTLEMENT',
      walletId: activeLinkedBank?.walletId ?? selectedWalletId,
      amountCents: cents,
      purpose: `Interbank link settlement -> ${activeLinkedBank?.bankName ?? 'Partner Bank'} (${
        activeLinkedBank?.maskedAccount ?? ''
      })`,
      idempotencyKey: makeIdempKey('IBANK'),
      stepUpConfirmed: bankStepUp,
      linkedBank: activeLinkedBank ?? undefined,
    });
    setLastTrace(res);
    if (res.ok) setBankStepUp(false);
  };

  const handleNfcTapPay = (e: React.FormEvent) => {
    e.preventDefault();
    setNfcError(null);

    let cents = 0;
    try {
      cents = parseCurrencyToCents(nfcAmount);
    } catch (err: unknown) {
      setNfcError(err instanceof Error ? err.message : 'Enter a valid UDF contactless payment amount.');
      return;
    }
    if (cents <= 0) {
      setNfcError('Tap amount must be greater than zero.');
      return;
    }

    setNfcPulseActive(true);
    setTimeout(() => setNfcPulseActive(false), 650);

    const res = onExecuteChannelPayment({
      channel: 'NFC_SHOP_TAP',
      walletId: activeCard?.walletId ?? selectedWalletId,
      amountCents: cents,
      purpose: `NFC Contactless Terminal ${selectedShop.nfcTerminalId} @ ${selectedShop.name}`,
      idempotencyKey: makeIdempKey('NFC'),
      stepUpConfirmed: nfcStepUp,
      card: activeCard ?? undefined,
      shop: selectedShop,
    });
    setLastTrace(res);
    if (res.ok) setNfcStepUp(false);
  };

  const parsedCardCents = (() => {
    try {
      return parseCurrencyToCents(cardSpendAmount);
    } catch {
      return 0;
    }
  })();
  const parsedCardlessCents = (() => {
    try {
      return parseCurrencyToCents(cardlessAmount);
    } catch {
      return 0;
    }
  })();
  const parsedMomoCents = (() => {
    try {
      return parseCurrencyToCents(momoAmount);
    } catch {
      return 0;
    }
  })();
  const parsedBankCents = (() => {
    try {
      return parseCurrencyToCents(bankAmount);
    } catch {
      return 0;
    }
  })();
  const parsedNfcCents = (() => {
    try {
      return parseCurrencyToCents(nfcAmount);
    } catch {
      return 0;
    }
  })();
  const liveNfcBreakdown = calculateNfcSpreadBreakdown(parsedNfcCents, selectedShop.feeBps);

  return (
    <div className="space-y-6">
      {/* Header + Help Desk Action */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Full Bank Office &amp; SWI Payment Channels
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Every virtual card, 8-digit cardless voucher, mobile money bridge, partner bank link, and shop NFC tap settles in UDF through the 4-stage SWI Spine.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNavigateHelpDesk}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <span>Help Desk &amp; 24/7 Helpline</span>
          </button>
        </div>
      </div>

      {/* Wallet Selector + Channel Switcher */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Bank office services">
          {CHANNEL_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeChannel === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveChannel(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="office-wallet-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
            Active Wallet:
          </label>
          <select
            id="office-wallet-select"
            value={selectedWalletId}
            onChange={(e) => setSelectedWalletId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            {depositorWallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.id} ({formatCents(w.balanceCents, currency)})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 1. VIRTUAL CARDS */}
      {activeChannel === 'virtual-card' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Issued UDF Virtual Cards</h2>
                <p className="text-xs text-slate-500">
                  Manage freeze locks, NFC contactless tap, online spend switch, and per-tx UDF limits.
                </p>
              </div>
              <CreditCard className="h-4 w-4 text-slate-500" aria-hidden="true" />
            </div>

            {activeCard ? (
              <div className="rounded-xl bg-slate-900 p-5 text-white">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
                      {activeCard.network}
                    </p>
                    <p className="mt-3 font-mono text-lg font-semibold tracking-widest tabular-nums">
                      {activeCard.maskedPan}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-300 tabular-nums">
                    {activeCard.frozen ? 'FROZEN' : 'ACTIVE'} · EXP {activeCard.expiry}
                  </span>
                </div>
                <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-slate-800 pt-3 text-xs">
                  <div>
                    <p className="text-slate-300">{activeCard.holderName}</p>
                    <p className="mt-0.5 font-mono text-slate-200 tabular-nums">
                      Wallet {activeCard.walletId} · Limit {formatCents(activeCard.limitCents, currency)} ·{' '}
                      {activeCard.spentCount ?? 0} tx ({formatCents(activeCard.totalSpentCents ?? 0, currency)})
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onUpdateVirtualCard(activeCard.cardId, { frozen: !activeCard.frozen })}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 whitespace-nowrap"
                    >
                      {activeCard.frozen ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                      <span>{activeCard.frozen ? 'Unfreeze Card' : 'Freeze Card'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVirtualCard(activeCard.cardId, { nfcEnabled: !activeCard.nfcEnabled })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Wifi className="h-3 w-3" />
                      <span>NFC {activeCard.nfcEnabled ? 'On' : 'Off'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVirtualCard(activeCard.cardId, { onlineEnabled: !activeCard.onlineEnabled })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Globe className="h-3 w-3" />
                      <span>Online {activeCard.onlineEnabled ? 'On' : 'Off'}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">No virtual cards issued for your wallet yet.</p>
            )}

            {activeCard && (
              <form onSubmit={handleUpdateCardLimit} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label htmlFor="edit-card-limit" className="block text-xs font-medium text-slate-700">
                    Adjust Per-Transaction Limit on {activeCard.maskedPan} (UDF Base)
                  </label>
                  <input
                    id="edit-card-limit"
                    type="text"
                    value={editLimitInput}
                    onChange={(e) => setEditLimitInput(e.target.value)}
                    placeholder={`Current: ${(activeCard.limitCents / 100).toFixed(2)} (min 100.00)`}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Update Limit
                </button>
              </form>
            )}

            {limitFeedback && (
              <div
                role="status"
                className={`rounded-lg border px-3 py-2 text-xs ${
                  limitFeedback.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {limitFeedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {visibleCards.map((c) => (
                <button
                  key={c.cardId}
                  type="button"
                  onClick={() => {
                    setSelectedCardId(c.cardId);
                    setLimitFeedback(null);
                  }}
                  className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                    activeCard?.cardId === c.cardId
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold text-slate-900">{c.maskedPan}</span>
                    <span className={c.frozen ? 'text-red-700' : 'text-emerald-800'}>
                      {c.frozen ? 'Frozen' : 'Active'}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    {c.walletId} · NFC {c.nfcEnabled ? 'On' : 'Off'} · Online {c.onlineEnabled ? 'On' : 'Off'}
                  </p>
                </button>
              ))}
            </div>

            <form onSubmit={handleCardSpend} className="space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Execute Virtual Card Settlement
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="vcard-amount" className="block text-xs font-medium text-slate-700">
                    Charge Amount (UDF Base)
                  </label>
                  <input
                    id="vcard-amount"
                    type="text"
                    value={cardSpendAmount}
                    onChange={(e) => setCardSpendAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="vcard-merchant" className="block text-xs font-medium text-slate-700">
                    Merchant / Description
                  </label>
                  <input
                    id="vcard-merchant"
                    type="text"
                    value={cardSpendMerchant}
                    onChange={(e) => setCardSpendMerchant(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              {requiresStepUpConfirmation(parsedCardCents) && (
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={cardStepUp}
                    onChange={(e) => setCardStepUp(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Confirm High-Value Step-Up Dual Control (&ge; 25,000.00 UDF)</span>
                </label>
              )}
              {cardSpendError && (
                <p role="alert" className="text-xs text-red-700">
                  {cardSpendError}
                </p>
              )}
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Authorize Card Charge via SWI Spine
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Issue New Virtual Card</h2>
                <p className="text-xs text-slate-500">Bind an instant UDF virtual debit card to {selectedWalletId}.</p>
              </div>
              <Plus className="h-4 w-4 text-slate-500" aria-hidden="true" />
            </div>
            <form onSubmit={handleIssueCard} className="mt-4 space-y-4">
              <div>
                <label htmlFor="new-card-network" className="block text-xs font-medium text-slate-700">
                  Card Scheme
                </label>
                <select
                  id="new-card-network"
                  value={newCardNetwork}
                  onChange={(e) => setNewCardNetwork(e.target.value as VirtualCard['network'])}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="UDF Virtual Visa">UDF Virtual Visa</option>
                  <option value="UDF Pan-African Verve">UDF Pan-African Verve</option>
                </select>
              </div>
              <div>
                <label htmlFor="new-card-holder" className="block text-xs font-medium text-slate-700">
                  Sample Holder Label
                </label>
                <input
                  id="new-card-holder"
                  type="text"
                  value={newCardHolder}
                  onChange={(e) => setNewCardHolder(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="new-card-limit" className="block text-xs font-medium text-slate-700">
                  Per-Transaction Limit (UDF Base · min 100.00)
                </label>
                <input
                  id="new-card-limit"
                  type="text"
                  value={newCardLimit}
                  onChange={(e) => setNewCardLimit(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              {issueCardError && (
                <p role="alert" className="text-xs text-red-700">
                  {issueCardError}
                </p>
              )}
              {issueCardNotice && (
                <p role="status" className="text-xs text-emerald-800">
                  {issueCardNotice}
                </p>
              )}
              <button
                type="submit"
                className="w-full rounded-lg border border-slate-900 bg-white px-4 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Issue Virtual Card
              </button>
            </form>
          </section>
        </div>
      )}

      {/* 2. CARDLESS CASH */}
      {activeChannel === 'cardless' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900">Generate 8-Digit Cardless Cash Code</h2>
              <p className="mt-1 text-xs text-slate-500">
                Locks UDF funds in clearing (SETTLE-SADC-01) and issues a one-time 8-digit ATM or Agent pickup voucher.
              </p>
              <form onSubmit={handleCreateCardless} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="cardless-channel" className="block text-xs font-medium text-slate-700">
                    Pickup Channel
                  </label>
                  <select
                    id="cardless-channel"
                    value={cardlessMode}
                    onChange={(e) => setCardlessMode(e.target.value as CardlessVoucher['channel'])}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="ATM Cash-Out">ATM Cash-Out</option>
                    <option value="Agent Kiosk">Agent Kiosk</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="cardless-amount" className="block text-xs font-medium text-slate-700">
                    Voucher Amount (UDF Base)
                  </label>
                  <input
                    id="cardless-amount"
                    type="text"
                    value={cardlessAmount}
                    onChange={(e) => setCardlessAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                {requiresStepUpConfirmation(parsedCardlessCents) && (
                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={cardlessStepUp}
                      onChange={(e) => setCardlessStepUp(e.target.checked)}
                      className="h-4 w-4"
                    />
                    <span>Confirm High-Value Step-Up (&ge; 25,000.00 UDF)</span>
                  </label>
                )}
                {cardlessIssueError && (
                  <p role="alert" className="text-xs text-red-700">
                    {cardlessIssueError}
                  </p>
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Issue 8-Digit Voucher via SWI Spine
                </button>
              </form>
            </section>

            {/* ATM / Agent Redemption Terminal with Replay Protection */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">ATM &amp; Agent Kiosk Cash-Out Terminal</h2>
                  <p className="text-xs text-slate-500">
                    Redeem one-time 8-digit code. Re-submitting any redeemed or cancelled voucher triggers replay lock DENY.
                  </p>
                </div>
                <KeyRound className="h-4 w-4 text-slate-500" aria-hidden="true" />
              </div>

              <form onSubmit={handleRedeemVoucherSubmit} className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="redeem-code" className="block text-xs font-medium text-slate-700">
                      8-Digit Voucher Code
                    </label>
                    <input
                      id="redeem-code"
                      type="text"
                      value={redeemCodeInput}
                      onChange={(e) => setRedeemCodeInput(e.target.value)}
                      placeholder="AB-4829-1104"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="redeem-pin" className="block text-xs font-medium text-slate-700">
                      2-Digit PIN
                    </label>
                    <input
                      id="redeem-pin"
                      type="text"
                      maxLength={2}
                      value={redeemPinInput}
                      onChange={(e) => setRedeemPinInput(e.target.value)}
                      placeholder="42"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="redeem-terminal" className="block text-xs font-medium text-slate-700">
                    ATM / Agent Terminal ID
                  </label>
                  <input
                    id="redeem-terminal"
                    type="text"
                    value={redeemTerminalId}
                    onChange={(e) => setRedeemTerminalId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                {redeemResult && (
                  <div
                    role="status"
                    className={`rounded-lg border p-3 text-xs ${
                      redeemResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    {redeemResult.text}
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900"
                >
                  Verify 8-Digit Code &amp; Dispense Cash
                </button>
              </form>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Cardless Withdrawal Vouchers</h2>
                <p className="text-xs text-slate-500">
                  Clearing pool SETTLE-SADC-01 · Load a voucher into the ATM terminal or cancel to refund reserve.
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['ALL', 'ACTIVE', 'REDEEMED', 'CANCELLED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setVoucherFilter(status)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      voucherFilter === status
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status === 'ALL' ? `All (${visibleVouchers.length})` : status}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {filteredVouchers.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No cardless vouchers match the selected status filter.
                </p>
              ) : (
                filteredVouchers.map((v) => (
                  <div
                    key={v.voucherId}
                    className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {v.code} · {formatCents(v.amountCents, currency)}
                      </p>
                      <p className="text-xs text-slate-600">
                        {v.channel} · Wallet {v.walletId} · PIN {v.pinLastTwo} · Status:{' '}
                        <span
                          className={
                            v.status === 'ACTIVE'
                              ? 'font-semibold text-emerald-800'
                              : v.status === 'REDEEMED'
                                ? 'font-semibold text-slate-800'
                                : 'font-semibold text-red-700'
                          }
                        >
                          {v.status}
                        </span>
                      </p>
                      {v.redeemedAt && (
                        <p className="font-mono text-[11px] text-slate-500">
                          Dispensed at {v.redeemTerminal ?? 'ATM'} · Replay lock sealed
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setRedeemCodeInput(v.code);
                          setRedeemPinInput(v.pinLastTwo);
                          setRedeemResult(null);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Load into Terminal
                      </button>
                      {v.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => handleCancelVoucherClick(v.voucherId)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>Cancel &amp; Refund</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* 3. MOBILE MONEY BRIDGES */}
      {activeChannel === 'mobile-money' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <h2 className="text-base font-semibold text-slate-900">Pan-African Mobile Money Bridge</h2>
            <p className="mt-1 text-xs text-slate-500">
              Clear UDF into regional mobile money pools (M-Pesa Kenya, Orange Money Botswana, MTN MoMo Ghana, Vodacom, Nigeria Instant) with strict corridor MSISDN prefix verification.
            </p>
            <form onSubmit={handleMobileMoneySubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="momo-corridor" className="block text-xs font-medium text-slate-700">
                    Mobile Money Network
                  </label>
                  <select
                    id="momo-corridor"
                    value={momoCorridorId}
                    onChange={(e) => {
                      const next = MOBILE_MONEY_CORRIDORS.find((c) => c.id === e.target.value);
                      setMomoCorridorId(e.target.value);
                      setMomoError(null);
                      if (next) setMomoMsisdn(`${next.samplePrefix.replace(/\s+/g, '')}123456`);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {MOBILE_MONEY_CORRIDORS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.provider} ({c.countryCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="momo-msisdn" className="block text-xs font-medium text-slate-700">
                    Recipient Mobile Number ({selectedCorridor.localPrefixHint})
                  </label>
                  <input
                    id="momo-msisdn"
                    type="text"
                    value={momoMsisdn}
                    onChange={(e) => setMomoMsisdn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="momo-amount" className="block text-xs font-medium text-slate-700">
                  Transfer Amount (UDF Base)
                </label>
                <input
                  id="momo-amount"
                  type="text"
                  value={momoAmount}
                  onChange={(e) => setMomoAmount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
                {parsedMomoCents > 0 && (
                  <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                    Corridor Quote: {formatCents(parsedMomoCents, CurrencyCode.UDF)} ={' '}
                    {formatCents(parsedMomoCents, selectedCorridor.displayCurrency)} ·{' '}
                    {selectedCorridor.settlementWindow}
                  </p>
                )}
              </div>
              {requiresStepUpConfirmation(parsedMomoCents) && (
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={momoStepUp}
                    onChange={(e) => setMomoStepUp(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Confirm High-Value Step-Up Dual Control (&ge; 25,000.00 UDF)</span>
                </label>
              )}
              {momoError && (
                <p role="alert" className="text-xs text-red-700">
                  {momoError}
                </p>
              )}
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Settle Mobile Money Bridge via SWI Spine
              </button>
            </form>

            {momoSettlements.length > 0 && (
              <div className="mt-6 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Recent Mobile Money Bridge Settlements
                </h3>
                <div className="mt-2 divide-y divide-slate-100 text-xs">
                  {momoSettlements.map((rec) => (
                    <div key={rec.id} className="flex items-center justify-between gap-3 py-2">
                      <div>
                        <p className="font-medium text-slate-900">{rec.counterparty}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {rec.txId} · {rec.walletId}
                        </p>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatCents(rec.amountCents, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <h2 className="text-base font-semibold text-slate-900">Active Mobile Money Corridors</h2>
            <p className="mt-1 text-xs text-slate-500">
              Select a corridor below to load its prefix and live local currency parity quote.
            </p>
            <div className="mt-4 space-y-2.5 text-xs">
              {MOBILE_MONEY_CORRIDORS.map((c) => {
                const selected = c.id === momoCorridorId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setMomoCorridorId(c.id);
                      setMomoMsisdn(`${c.samplePrefix.replace(/\s+/g, '')}123456`);
                      setMomoError(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-slate-900 bg-slate-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="font-semibold text-slate-900">{c.provider}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {c.localPrefixHint} · {c.settlementWindow}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-emerald-800">{c.displayCurrency}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* 4. LINK OTHER BANKS */}
      {activeChannel === 'other-banks' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <h2 className="text-base font-semibold text-slate-900">
              Linked Partner Banks &amp; Verification Gates
            </h2>
            <p className="text-xs text-slate-500">
              FNB, Standard Bank, Equity Bank, Access Bank, and Botswana Savings Bank accounts must pass SWI verification before interbank payouts settle.
            </p>

            {bankVerifyFeedback && (
              <div
                role="status"
                className={`rounded-lg border p-3 text-xs ${
                  bankVerifyFeedback.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {bankVerifyFeedback.text}
              </div>
            )}

            <div className="space-y-3">
              {visibleLinkedBanks.map((b) => {
                const isSelected = activeLinkedBank?.linkId === b.linkId;
                const challengeHint =
                  b.verificationCode || `SWI-${b.swiftOrBranch.slice(0, 3)}-${b.maskedAccount.slice(-4)}`;
                return (
                  <div
                    key={b.linkId}
                    className={`rounded-lg border p-3.5 text-xs transition-colors ${
                      isSelected ? 'border-slate-900 bg-slate-50/70' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">{b.bankName}</p>
                        <p className="mt-0.5 font-mono text-slate-600">
                          {b.maskedAccount} · SWIFT {b.swiftOrBranch} · {b.walletId}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono font-semibold ${
                            b.status === 'VERIFIED'
                              ? 'text-emerald-800'
                              : b.status === 'PENDING_VERIFY'
                                ? 'text-amber-800'
                                : 'text-red-700'
                          }`}
                        >
                          {b.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedLinkId(b.linkId)}
                          className={`rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            isSelected
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </button>
                        {b.status === 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => onUpdateLinkedBankStatus(b.linkId, 'REVOKED')}
                            className="rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>

                    {b.status === 'PENDING_VERIFY' && (
                      <div className="mt-3 flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:items-end">
                        <div className="flex-1">
                          <label
                            htmlFor={`verify-code-${b.linkId}`}
                            className="block text-[11px] font-medium text-slate-700"
                          >
                            SWI Verification Challenge Code (Sandbox ref: <span className="font-mono">{challengeHint}</span>)
                          </label>
                          <input
                            id={`verify-code-${b.linkId}`}
                            type="text"
                            value={verifyCodeInputs[b.linkId] ?? ''}
                            onChange={(e) =>
                              setVerifyCodeInputs((prev) => ({ ...prev, [b.linkId]: e.target.value }))
                            }
                            placeholder={challengeHint}
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleVerifyChallengeSubmit(b)}
                          className="rounded border border-emerald-700 bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                        >
                          Verify Bank Gate
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleInterbankTransfer} className="space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Settle via Selected Partner Bank ({activeLinkedBank?.bankName ?? 'None'})
              </h3>
              <div>
                <label htmlFor="interbank-amount" className="block text-xs font-medium text-slate-700">
                  Settlement Amount (UDF Base)
                </label>
                <input
                  id="interbank-amount"
                  type="text"
                  value={bankAmount}
                  onChange={(e) => setBankAmount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              {requiresStepUpConfirmation(parsedBankCents) && (
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={bankStepUp}
                    onChange={(e) => setBankStepUp(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Confirm High-Value Step-Up (&ge; 25,000.00 UDF)</span>
                </label>
              )}
              {bankTransferError && (
                <p role="alert" className="text-xs text-red-700">
                  {bankTransferError}
                </p>
              )}
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Execute Interbank Clearing via SWI Spine
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <h2 className="text-base font-semibold text-slate-900">Link Another Partner Bank</h2>
            <p className="mt-1 text-xs text-slate-500">
              Account digits are masked before storage; SWI enforces challenge-code verification before payouts unlock.
            </p>
            <form onSubmit={handleLinkNewBank} className="mt-4 space-y-4">
              <div>
                <label htmlFor="new-bank-select" className="block text-xs font-medium text-slate-700">
                  Partner Bank Institution
                </label>
                <select
                  id="new-bank-select"
                  value={newBankIdx}
                  onChange={(e) => setNewBankIdx(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {PARTNER_BANKS_DIRECTORY.map((b, i) => (
                    <option key={b.swiftOrBranch} value={i}>
                      {b.bankName} ({b.countryCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="new-bank-tail" className="block text-xs font-medium text-slate-700">
                  Last 4 Digits of External Account
                </label>
                <input
                  id="new-bank-tail"
                  type="text"
                  maxLength={4}
                  value={newBankAccountTail}
                  onChange={(e) => setNewBankAccountTail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              {linkBankError && (
                <p role="alert" className="text-xs text-red-700">
                  {linkBankError}
                </p>
              )}
              <button
                type="submit"
                className="w-full rounded-lg border border-slate-900 bg-white px-4 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Link Bank Account (Pending Verify)
              </button>
            </form>
          </section>
        </div>
      )}

      {/* 5. CONNECTED SHOPS & NFC TAP-TO-PAY */}
      {activeChannel === 'shops-nfc' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">NFC Contactless Tap-to-Pay Terminal</h2>
                <p className="text-xs text-slate-500">
                  Settles in UDF with automatic 0.50% merchant spread routed into Operating Revenue (75% Children&apos;s Fund pool).
                </p>
              </div>
              <Wifi
                className={`h-5 w-5 transition-transform ${nfcPulseActive ? 'scale-125 text-emerald-700' : 'text-slate-600'}`}
                aria-hidden="true"
              />
            </div>

            <form onSubmit={handleNfcTapPay} className="mt-4 space-y-4">
              <div>
                <label htmlFor="nfc-shop-select" className="block text-xs font-medium text-slate-700">
                  Connected Partner Shop &amp; Terminal
                </label>
                <select
                  id="nfc-shop-select"
                  value={selectedShopId}
                  onChange={(e) => setSelectedShopId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {PARTNER_SHOPS.map((s) => (
                    <option key={s.shopId} value={s.shopId}>
                      {s.name} · {s.city} ({s.nfcTerminalId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="nfc-card-select" className="block text-xs font-medium text-slate-700">
                  Contactless Virtual Card
                </label>
                <select
                  id="nfc-card-select"
                  value={activeCard?.cardId ?? ''}
                  onChange={(e) => setSelectedCardId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                >
                  {visibleCards.map((c) => (
                    <option key={c.cardId} value={c.cardId}>
                      {c.maskedPan} · {c.walletId} · NFC {c.nfcEnabled ? 'On' : 'Off'} {c.frozen ? '(FROZEN)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="nfc-amount" className="block text-xs font-medium text-slate-700">
                  Tap Purchase Amount (UDF Base)
                </label>
                <input
                  id="nfc-amount"
                  type="text"
                  value={nfcAmount}
                  onChange={(e) => setNfcAmount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>

              {liveNfcBreakdown.grossCents > 0 && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <div>
                    <p className="text-slate-500">Merchant Clearing Net (99.50%)</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCents(liveNfcBreakdown.merchantNetCents, currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">0.50% Operating Spread -&gt; REV-2026</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCents(liveNfcBreakdown.feeCents, currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Projected 75% Children Fund</p>
                    <p className="font-mono font-semibold text-emerald-800 tabular-nums">
                      {formatCents(liveNfcBreakdown.childrensFundShareCents, currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Projected 25% Company Reserve</p>
                    <p className="font-mono font-semibold text-slate-800 tabular-nums">
                      {formatCents(liveNfcBreakdown.companyReserveShareCents, currency)}
                    </p>
                  </div>
                </div>
              )}

              {requiresStepUpConfirmation(parsedNfcCents) && (
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={nfcStepUp}
                    onChange={(e) => setNfcStepUp(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Confirm High-Value Step-Up (&ge; 25,000.00 UDF)</span>
                </label>
              )}

              {nfcError && (
                <p role="alert" className="text-xs text-red-700">
                  {nfcError}
                </p>
              )}

              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900"
              >
                <Wifi className="h-4 w-4" aria-hidden="true" />
                <span>Tap NFC Terminal to Pay ({selectedShop.nfcTerminalId})</span>
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Connected Pan-African Merchant Shops</h2>
                <p className="text-xs text-slate-500">
                  Sample retail &amp; grocery POS terminals bound to SWI AFRICA BANK SAB UDF clearing.
                </p>
              </div>
              <div className="text-right font-mono text-xs tabular-nums">
                <p className="text-slate-700">{nfcSettlements.length} live tap(s)</p>
                <p className="text-emerald-800">
                  Vol {formatCents(totalNfcVolumeCents, currency)} · Child 75%: {formatCents(totalNfcChildrenCents, currency)}
                </p>
              </div>
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {PARTNER_SHOPS.map((shop) => {
                const isSelected = shop.shopId === selectedShopId;
                return (
                  <div key={shop.shopId} className="flex items-center justify-between gap-4 py-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{shop.name}</p>
                      <p className="text-slate-500">
                        {shop.city}, {shop.countryCode} · {shop.category} · {(shop.feeBps / 100).toFixed(2)}% spread
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono text-slate-800">{shop.nfcTerminalId}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedShopId(shop.shopId)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                          isSelected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        {isSelected ? 'Active POS' : 'Select POS'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* LIVE 4-STAGE SWI SPINE VERIFICATION TRACE */}
      {lastTrace && (
        <section className="rounded-xl border border-slate-200 bg-white p-6" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              {lastTrace.ok ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-red-700" aria-hidden="true" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  SWI Spine Execution Result · {lastTrace.ok ? 'SETTLED' : 'BLOCKED'}
                </h2>
                <p className="text-xs text-slate-600">{lastTrace.message}</p>
              </div>
            </div>
            {latestEvidence && (
              <button
                type="button"
                onClick={() => onOpenEvidenceReceipt(latestEvidence)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap"
              >
                <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                <span>View Official Receipt</span>
              </button>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {lastTrace.stages.map((st, idx) => (
              <div
                key={`${st.module}-${idx}`}
                className={`rounded-lg border p-3.5 text-xs ${
                  st.decision === GovernanceDecision.ALLOW
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : 'border-red-200 bg-red-50/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                    <GitBranch className="h-3 w-3" aria-hidden="true" />
                    {st.module}
                  </span>
                  <span
                    className={
                      st.decision === GovernanceDecision.ALLOW ? 'font-bold text-emerald-800' : 'font-bold text-red-800'
                    }
                  >
                    {st.decision}
                  </span>
                </div>
                <p className="mt-1 font-medium text-slate-800">{st.gate}</p>
                <p className="mt-1 leading-relaxed text-slate-600">{st.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
