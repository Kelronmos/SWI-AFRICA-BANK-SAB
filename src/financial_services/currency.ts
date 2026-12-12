import { CurrencySpec, ExchangeQuote, ISO4217Currency, MonetaryAmount } from './contracts';

export const CURRENCY_REGISTRY: Record<ISO4217Currency, CurrencySpec> = {
  BWP: {
    code: 'BWP',
    name: 'Botswana Pula',
    symbol: 'P ',
    precision: 2,
    rateFromUsd: 13.65,
  },
  UDF: {
    code: 'UDF',
    name: 'Unified Digital Fund',
    symbol: 'UDF ',
    precision: 2,
    rateFromUsd: 1,
  },
  USD: {
    code: 'USD',
    name: 'US Dollar',
    symbol: '$',
    precision: 2,
    rateFromUsd: 1,
  },
  EUR: {
    code: 'EUR',
    name: 'Euro',
    symbol: '€',
    precision: 2,
    rateFromUsd: 0.92,
  },
  ZAR: {
    code: 'ZAR',
    name: 'South African Rand',
    symbol: 'R ',
    precision: 2,
    rateFromUsd: 18.12,
  },
  KES: {
    code: 'KES',
    name: 'Kenyan Shilling',
    symbol: 'KSh ',
    precision: 2,
    rateFromUsd: 129.4,
  },
  NGN: {
    code: 'NGN',
    name: 'Nigerian Naira',
    symbol: '₦',
    precision: 2,
    rateFromUsd: 1585,
  },
  GHS: {
    code: 'GHS',
    name: 'Ghanaian Cedi',
    symbol: '₵',
    precision: 2,
    rateFromUsd: 15.25,
  },
  JPY: {
    code: 'JPY',
    name: 'Japanese Yen',
    symbol: '¥',
    precision: 0,
    rateFromUsd: 153.2,
  },
};

export function getCurrencySpec(code: ISO4217Currency): CurrencySpec {
  const spec = CURRENCY_REGISTRY[code];
  if (!spec) {
    throw new Error(`Unsupported ISO currency: ${code}`);
  }
  return spec;
}

export function createMonetaryAmount(currency: ISO4217Currency, minorUnits: number): MonetaryAmount {
  const spec = getCurrencySpec(currency);
  if (!Number.isSafeInteger(minorUnits) || minorUnits < 0) {
    throw new Error(`Amount minorUnits for ${currency} must be a non-negative integer`);
  }
  return {
    currency,
    minorUnits,
    precision: spec.precision,
  };
}

export function parseMajorToMinorUnits(input: string | number, currency: ISO4217Currency): number {
  const spec = getCurrencySpec(currency);
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error(`Invalid numeric amount for ${currency}`);
    }
    const factor = 10 ** spec.precision;
    return Math.round(input * factor);
  }
  const cleaned = input.replace(/(?:BWP|UDF|USD|EUR|ZAR|KES|NGN|GHS|JPY)|[,$¥€₵₦\s]/gi, '').trim();
  if (spec.precision === 0) {
    if (!/^\d+$/.test(cleaned)) {
      throw new Error(`${currency} requires whole integer minor units (precision 0, no decimals).`);
    }
    return Number(cleaned);
  }
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Enter a valid ${currency} amount with up to 2 decimal places.`);
  }
  const [whole, frac = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

export function formatMinorUnits(minorUnits: number, currency: ISO4217Currency): string {
  const spec = getCurrencySpec(currency);
  const divisor = 10 ** spec.precision;
  const major = minorUnits / divisor;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: spec.precision,
    maximumFractionDigits: spec.precision,
  }).format(major);
  return `${spec.symbol}${formatted}`;
}

export function assertMatchingCurrency(
  expected: ISO4217Currency,
  actual: ISO4217Currency,
  context: string
): void {
  if (expected !== actual) {
    throw new Error(
      `Currency invariant violation (${context}): ${actual} cannot be silently treated as ${expected}. Explicit accepted FX quote required.`
    );
  }
}

export function createExplicitFxQuote(input: {
  quoteId: string;
  accountId: string;
  fromCurrency: ISO4217Currency;
  toCurrency: ISO4217Currency;
  rateSource?: string;
  ttlSeconds?: number;
  nowIso?: string;
}): ExchangeQuote {
  if (input.fromCurrency === input.toCurrency) {
    throw new Error('FX quote requires two distinct ISO currencies.');
  }
  const fromSpec = getCurrencySpec(input.fromCurrency);
  const toSpec = getCurrencySpec(input.toCurrency);
  const nowMs = Date.parse(input.nowIso ?? new Date().toISOString());
  const ttlMs = Math.max(30, input.ttlSeconds ?? 300) * 1000;

  // Convert minor unit ratio with explicit precision adjustment
  const fromFactor = 10 ** fromSpec.precision;
  const toFactor = 10 ** toSpec.precision;
  const majorRatio = toSpec.rateFromUsd / fromSpec.rateFromUsd;
  const scaledNumerator = Math.round(majorRatio * 1_000_000 * toFactor);
  const scaledDenominator = 1_000_000 * fromFactor;

  return {
    quoteId: input.quoteId,
    fromCurrency: input.fromCurrency,
    toCurrency: input.toCurrency,
    rateNumerator: scaledNumerator,
    rateDenominator: scaledDenominator,
    displayRate: `1 ${input.fromCurrency} = ${majorRatio.toFixed(toSpec.precision === 0 ? 2 : 4)} ${input.toCurrency}`,
    feeMinorUnits: 50,
    rateSource: input.rateSource ?? 'BOTSWANA-INTERBANK-SYNTHETIC-FEED',
    accountId: input.accountId,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    accepted: false,
    acceptedBy: null,
    acceptedAt: null,
  };
}

export function convertWithQuote(
  amountMinorUnits: number,
  quote: ExchangeQuote,
  nowIso?: string
): { convertedMinorUnits: number; feeMinorUnits: number } {
  if (!quote.accepted) {
    throw new Error(`FX quote ${quote.quoteId} must be explicitly accepted before currency conversion.`);
  }
  const nowMs = Date.parse(nowIso ?? new Date().toISOString());
  if (nowMs > Date.parse(quote.expiresAt)) {
    throw new Error(`FX quote ${quote.quoteId} expired at ${quote.expiresAt}.`);
  }
  if (!Number.isSafeInteger(amountMinorUnits) || amountMinorUnits <= 0) {
    throw new Error('Conversion amount must be positive minor units.');
  }
  const raw = (BigInt(amountMinorUnits) * BigInt(quote.rateNumerator)) / BigInt(quote.rateDenominator);
  return {
    convertedMinorUnits: Number(raw),
    feeMinorUnits: quote.feeMinorUnits,
  };
}
