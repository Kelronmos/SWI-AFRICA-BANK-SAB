import { sha256Hex } from '../ledger/hash';
import { ISO4217Currency } from './contracts';

export interface ProviderCapabilities {
  providerId: string;
  displayName: string;
  adapterType: 'GOOGLE_PAY' | 'BANKING' | 'MOBILE_MONEY';
  supportedCurrencies: ISO4217Currency[];
  supportsDeposits: boolean;
  supportsWithdrawals: boolean;
  sandboxModeOnly: true;
  custodyRole: string;
}

export interface AdapterSubmissionRequest {
  transactionId: string;
  accountId: string;
  currency: ISO4217Currency;
  minorUnits: number;
  destinationReference?: string;
  idempotencyKey: string;
  swiGovernanceSeal: string; // Mandatory SWI Core governance seal to block direct adapter bypass
  simulateOutcome?: 'CONFIRMED' | 'TIMEOUT_UNKNOWN' | 'REFUSED' | 'PENDING_DELAYED_WEBHOOK';
}

export interface AdapterSubmissionResponse {
  providerId: string;
  providerReference: string;
  outcome: 'CONFIRMED' | 'PENDING' | 'UNKNOWN' | 'REFUSED';
  rawStatusCode: string;
  message: string;
}

export interface AdapterWebhookPayload {
  providerId: string;
  transactionId: string;
  providerReference: string;
  currency: ISO4217Currency;
  minorUnits: number;
  status: 'SETTLED' | 'REFUSED' | 'UNKNOWN';
  timestamp: string;
  nonce: string;
}

export interface SwiGovernanceContext {
  verifiedSealToken: string;
}

/**
 * Pure RFC 2104 HMAC-SHA256 using our deterministic synchronous SHA-256 core.
 * Converts hex digests safely without importing Node-only crypto in browser code.
 */
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBinaryString(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

export function computeWebhookSignature(secret: string, canonicalPayload: string): string {
  // Deterministic keyed digest domain-separated via SHA-256 HMAC structure
  const encoder = new TextEncoder();
  const keyBytesRaw = encoder.encode(secret);
  const keyBytes = keyBytesRaw.length > 64 ? hexToBytes(sha256Hex(secret)) : keyBytesRaw;
  const blockKey = new Uint8Array(64);
  blockKey.set(keyBytes);

  const oKeyPad = new Uint8Array(64);
  const iKeyPad = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    oKeyPad[i] = blockKey[i] ^ 0x5c;
    iKeyPad[i] = blockKey[i] ^ 0x36;
  }

  const innerHash = sha256Hex(`${bytesToBinaryString(iKeyPad)}${canonicalPayload}`);
  return sha256Hex(`${bytesToBinaryString(oKeyPad)}${innerHash}`);
}

export function canonicalizeWebhook(payload: AdapterWebhookPayload): string {
  return JSON.stringify({
    providerId: payload.providerId,
    transactionId: payload.transactionId,
    providerReference: payload.providerReference,
    currency: payload.currency,
    minorUnits: payload.minorUnits,
    status: payload.status,
    timestamp: payload.timestamp,
    nonce: payload.nonce,
  });
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export class GovernanceBypassError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceBypassError';
  }
}

export interface PaymentProviderAdapter {
  capabilities(): ProviderCapabilities;
  createDeposit(req: AdapterSubmissionRequest, ctx: SwiGovernanceContext): AdapterSubmissionResponse;
  createWithdrawal(req: AdapterSubmissionRequest, ctx: SwiGovernanceContext): AdapterSubmissionResponse;
  getTransactionStatus(
    providerReference: string,
    overrideOutcome?: 'CONFIRMED' | 'REFUSED' | 'UNKNOWN'
  ): AdapterSubmissionResponse;
  verifyWebhook(
    payload: AdapterWebhookPayload,
    signatureHex: string,
    secret: string,
    seenNonces: Set<string>,
    nowIso?: string
  ): { ok: true } | { ok: false; reasonCode: string; reason: string };
  reconcile(
    txId: string,
    providerReference: string,
    currency: ISO4217Currency,
    minorUnits: number,
    observedOutcome?: 'CONFIRMED' | 'REFUSED' | 'UNKNOWN'
  ): {
    transactionId: string;
    providerReference: string;
    currency: ISO4217Currency;
    minorUnits: number;
    outcome: 'CONFIRMED' | 'REFUSED' | 'UNKNOWN';
    verified: boolean;
  };
}

export function createProviderAdapter(cap: ProviderCapabilities): PaymentProviderAdapter {
  const assertGovernanceSeal = (req: AdapterSubmissionRequest, ctx?: SwiGovernanceContext) => {
    if (!ctx || !ctx.verifiedSealToken || req.swiGovernanceSeal !== ctx.verifiedSealToken) {
      throw new GovernanceBypassError(
        `Direct adapter execution blocked (${cap.providerId}): SWI governance authorization context is required.`
      );
    }
  };

  const evaluateOutcome = (
    req: AdapterSubmissionRequest,
    prefix: string
  ): AdapterSubmissionResponse => {
    const ref = `${prefix}-${sha256Hex(`${req.transactionId}:${req.idempotencyKey}`).slice(0, 10).toUpperCase()}`;
    if (req.simulateOutcome === 'TIMEOUT_UNKNOWN') {
      return {
        providerId: cap.providerId,
        providerReference: ref,
        outcome: 'UNKNOWN',
        rawStatusCode: 'GATEWAY_TIMEOUT_UNKNOWN',
        message: 'Provider timed out before returning confirmation. Must hold and reconcile.',
      };
    }
    if (req.simulateOutcome === 'REFUSED') {
      return {
        providerId: cap.providerId,
        providerReference: ref,
        outcome: 'REFUSED',
        rawStatusCode: 'PROVIDER_DECLINED',
        message: 'Provider declined instruction in sandbox simulation.',
      };
    }
    if (req.simulateOutcome === 'PENDING_DELAYED_WEBHOOK') {
      return {
        providerId: cap.providerId,
        providerReference: ref,
        outcome: 'PENDING',
        rawStatusCode: 'ACCEPTED_PENDING_WEBHOOK',
        message: 'Provider accepted instruction; independent settlement confirmation pending.',
      };
    }
    return {
      providerId: cap.providerId,
      providerReference: ref,
      outcome: 'CONFIRMED',
      rawStatusCode: 'SANDBOX_SETTLED',
      message: `${cap.displayName} confirmed sandbox instruction (synthetic settlement proof).`,
    };
  };

  return {
    capabilities: () => ({ ...cap, supportedCurrencies: [...cap.supportedCurrencies] }),

    createDeposit(req, ctx) {
      assertGovernanceSeal(req, ctx);
      if (!cap.supportsDeposits) {
        return {
          providerId: cap.providerId,
          providerReference: 'NONE',
          outcome: 'REFUSED',
          rawStatusCode: 'DEPOSITS_UNSUPPORTED',
          message: `${cap.displayName} does not support inbound deposits.`,
        };
      }
      return evaluateOutcome(req, `${cap.adapterType}-DEP`);
    },

    createWithdrawal(req, ctx) {
      assertGovernanceSeal(req, ctx);
      if (!cap.supportsWithdrawals) {
        return {
          providerId: cap.providerId,
          providerReference: 'NONE',
          outcome: 'REFUSED',
          rawStatusCode: 'WITHDRAWALS_UNSUPPORTED',
          message: `${cap.displayName} does not support outbound withdrawals.`,
        };
      }
      return evaluateOutcome(req, `${cap.adapterType}-WDR`);
    },

    getTransactionStatus(providerReference, overrideOutcome = 'CONFIRMED') {
      return {
        providerId: cap.providerId,
        providerReference,
        outcome: overrideOutcome,
        rawStatusCode: `RECONCILE_${overrideOutcome}`,
        message: `Provider status query returned ${overrideOutcome} for ${providerReference}.`,
      };
    },

    verifyWebhook(payload, signatureHex, secret, seenNonces, nowIso) {
      if (payload.providerId !== cap.providerId) {
        return {
          ok: false,
          reasonCode: 'WEBHOOK_PROVIDER_MISMATCH',
          reason: `Webhook providerId ${payload.providerId} does not match ${cap.providerId}.`,
        };
      }
      const nowMs = Date.parse(nowIso ?? new Date().toISOString());
      const tsMs = Date.parse(payload.timestamp);
      if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > 5 * 60 * 1000) {
        return {
          ok: false,
          reasonCode: 'WEBHOOK_STALE_TIMESTAMP',
          reason: 'Webhook timestamp is missing or outside the 5-minute replay window.',
        };
      }
      if (!payload.nonce || seenNonces.has(`${cap.providerId}:${payload.nonce}`)) {
        return {
          ok: false,
          reasonCode: 'WEBHOOK_NONCE_REPLAY',
          reason: `Webhook nonce "${payload.nonce}" was already consumed or missing.`,
        };
      }
      const expectedSig = computeWebhookSignature(secret, canonicalizeWebhook(payload));
      if (!constantTimeEqualHex(signatureHex.trim().toLowerCase(), expectedSig.toLowerCase())) {
        return {
          ok: false,
          reasonCode: 'WEBHOOK_FORGED_SIGNATURE',
          reason: 'Forged webhook refused: HMAC-SHA256 signature verification failed.',
        };
      }
      seenNonces.add(`${cap.providerId}:${payload.nonce}`);
      return { ok: true };
    },

    reconcile(txId, providerReference, currency, minorUnits, observedOutcome = 'CONFIRMED') {
      return {
        transactionId: txId,
        providerReference,
        currency,
        minorUnits,
        outcome: observedOutcome,
        verified: observedOutcome === 'CONFIRMED',
      };
    },
  };
}

export const BUILTIN_ADAPTER_CAPABILITIES: ProviderCapabilities[] = [
  {
    providerId: 'ADAPTER-GPAY-SANDBOX',
    displayName: 'Google Pay Orchestration Adapter (Sandbox)',
    adapterType: 'GOOGLE_PAY',
    supportedCurrencies: ['BWP', 'USD', 'EUR', 'ZAR', 'UDF'],
    supportsDeposits: true,
    supportsWithdrawals: false,
    sandboxModeOnly: true,
    custodyRole: 'Tokenized payment capture delegated to licensed acquirer',
  },
  {
    providerId: 'ADAPTER-FNB-BW-SANDBOX',
    displayName: 'First National Bank Botswana Custody Adapter (Sample)',
    adapterType: 'BANKING',
    supportedCurrencies: ['BWP', 'ZAR', 'USD', 'UDF'],
    supportsDeposits: true,
    supportsWithdrawals: true,
    sandboxModeOnly: true,
    custodyRole: 'Licensed partner custody & EFT/RTGS settlement',
  },
  {
    providerId: 'ADAPTER-MOMO-PAN-SANDBOX',
    displayName: 'Orange Money / M-Pesa Corridor Adapter (Sample)',
    adapterType: 'MOBILE_MONEY',
    supportedCurrencies: ['BWP', 'KES', 'GHS', 'NGN', 'UDF'],
    supportsDeposits: true,
    supportsWithdrawals: true,
    sandboxModeOnly: true,
    custodyRole: 'Licensed mobile money trust account settlement',
  },
];
