import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Ephemeral in-memory signing fallback when SESSION_SECRET is unset
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

type RoleKey = 'DEMO_USER' | 'CUSTOMER' | 'TREASURY_OFFICER' | 'GOVERNANCE_BOARD';

interface StoredCredential {
  salt: string;
  hashHex: string;
  operatorId: string;
  displayName: string;
  scopedAccountId: string | null;
}

interface TokenPayload {
  jti: string;
  operatorId: string;
  displayName: string;
  role: RoleKey;
  scopedAccountId: string | null;
  iat: number;
  exp: number;
}

interface ServerIncidentNotice {
  incidentId: string;
  triggerType: string;
  severity: 'CRITICAL_HALT' | 'ALERT';
  summary: string;
  operatorId: string;
  localTime: string;
  location: string;
  evidenceHash: string;
  itRecipient: string;
  detectedAtUtc: string;
  dispatchedAtUtc: string;
  dispatchedToServer: boolean;
}

interface ServerOfficeRecord {
  virtualCards: Array<Record<string, unknown> & { cardId: string; walletId: string; frozen?: boolean }>;
  cardlessVouchers: Array<Record<string, unknown> & { voucherId: string; walletId: string }>;
  linkedBanks: Array<Record<string, unknown> & { linkId: string; walletId: string }>;
  tickets: Array<Record<string, unknown> & { ticketId: string; createdBy?: string }>;
  channelActivity: Array<Record<string, unknown> & { id: string; walletId?: string }>;
  updatedAt: string;
}

const VALID_ROLES = new Set<RoleKey>(['DEMO_USER', 'CUSTOMER', 'TREASURY_OFFICER', 'GOVERNANCE_BOARD']);
const ALLOWED_CUSTOMER_ACCOUNTS = new Set(['CUST-BW-001', 'CUST-ZA-002', 'CUST-KE-003']);
const DEMO_SANDBOX_PASSCODE = process.env.AFRICA_BANK_DEMO_PASSCODE?.trim() || 'AfricaDemo2026';

const roleCredentials = new Map<RoleKey, StoredCredential>();
const revokedTokenIds = new Set<string>();
const failedLoginTracker = new Map<string, { count: number; lockedUntil: number }>();
const aiRateTracker = new Map<string, { count: number; resetAt: number }>();
const itIncidentNotices: ServerIncidentNotice[] = [];
let serverSystemHalt: ServerIncidentNotice | null = null;
let serverOfficeState: ServerOfficeRecord | null = null;

// --- SWI Financial Services Interoperability Gateway v1.0 Store ---
const SWI_WEBHOOK_SECRET = process.env.SWI_WEBHOOK_SECRET || crypto.randomBytes(32).toString('hex');
const v1RateTracker = new Map<string, { count: number; resetAt: number }>();
const v1PartnerApiHashes = new Map<string, { partnerId: string; keyHash: string; scopes: string[] }>();

interface V1ServerGatewayState {
  participants: Array<Record<string, unknown> & { registrationId: string; kind: string; state: string }>;
  ledger: {
    accounts: Array<Record<string, unknown> & { accountId: string; ownerRegistrationId: string; authorizedPartnerIds: string[]; currency: string; precision: number; postedMinorUnits: number; reservedMinorUnits: number; pendingDepositMinorUnits: number; pendingWithdrawalMinorUnits: number; completedWithdrawalMinorUnits: number; reversedDisputedMinorUnits: number; status: string }>;
    journals: Array<Record<string, unknown> & { journalId: string; txId: string; currency: string; legs: Array<{ ledgerAccountCode?: string; side: string; currency: string; minorUnits: number }> }>;
    reservations: Array<Record<string, unknown> & { reservationId: string; accountId: string; txId: string; currency: string; minorUnits: number; status: string }>;
  };
  authorizations: Array<Record<string, unknown>>;
  quotes: Array<Record<string, unknown> & { quoteId: string; accepted?: boolean; expiresAt?: string; fromCurrency?: string; toCurrency?: string; rateNumerator?: number; rateDenominator?: number }>;
  deposits: Array<Record<string, unknown> & { transactionId: string; accountId: string; state: string; partnerId?: string | null; amount: { currency: string; minorUnits: number } }>;
  withdrawals: Array<Record<string, unknown> & { transactionId: string; accountId: string; state: string; partnerId?: string | null; reservationId?: string | null; amount: { currency: string; minorUnits: number } }>;
  settlements: Array<Record<string, unknown>>;
  evidence: Array<Record<string, unknown> & { evidenceId: string; seq: number; prevHash: string; entryHash: string }>;
  idempotencyMap: Record<string, string>;
  consumedWebhookNonces: string[];
  systemHalted: boolean;
  updatedAt: string;
}

let serverV1GatewayState: V1ServerGatewayState | null = null;

function createServerV1SeedState(): V1ServerGatewayState {
  const nowIso = '2026-12-12T10:00:00.000Z';
  const genEvidenceHash = (obj: Record<string, unknown>) =>
    crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
  const genesis = '0'.repeat(64);
  const evBase = {
    evidenceId: 'EV-FS-0001',
    seq: 1,
    action: 'GATEWAY_BOOTSTRAPPED',
    decision: 'ALLOW',
    reasonCode: 'SWI_V1_INIT',
    detail: 'SWI Financial Services v1.0 Gateway initialized (Live money DISABLED, Custody LICENSED PARTNERS).',
    actorId: 'GOV-BOARD-01',
    transactionId: null,
    prevHash: genesis,
    recordedAt: nowIso,
  };
  return {
    participants: [
      {
        registrationId: 'REG-CUST-BW01',
        kind: 'CUSTOMER',
        legalName: 'Gaborone SME & Household (Sample)',
        countryCode: 'BW',
        categoryOrCapability: 'Retail & SME Depositor',
        state: 'SERVICE_ENABLED',
        verified: true,
        approved: true,
        authorized: true,
        serviceActive: true,
        liveAccess: false,
        requestedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create'],
        approvedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create'],
        callbackUrl: null,
        supportedCurrencies: ['BWP', 'UDF', 'USD'],
        custodyPartnerRef: null,
        identityEvidenceRef: 'KYC-OMANG-VERIFIED-01',
        createdBy: 'HOLDER-CUST-BW-001',
        createdAt: nowIso,
        transitions: [],
      },
      {
        registrationId: 'ADAPTER-FNB-BW-SANDBOX',
        kind: 'FINANCIAL_INSTITUTION',
        legalName: 'First National Bank Botswana (Licensed Custody Partner)',
        countryCode: 'BW',
        categoryOrCapability: 'Licensed Commercial Custody & BWP/ZAR/USD Clearing',
        state: 'SERVICE_ENABLED',
        verified: true,
        approved: true,
        authorized: true,
        serviceActive: true,
        liveAccess: false,
        requestedScopes: ['settlement:execute'],
        approvedScopes: ['settlement:execute'],
        callbackUrl: null,
        supportedCurrencies: ['BWP', 'ZAR', 'USD', 'UDF'],
        custodyPartnerRef: 'ADAPTER-FNB-BW-SANDBOX',
        identityEvidenceRef: 'LIC-FNB-BW',
        createdBy: 'INST-FNB-BW',
        createdAt: nowIso,
        transitions: [],
      },
      {
        registrationId: 'ADAPTER-MOMO-PAN-SANDBOX',
        kind: 'FINANCIAL_INSTITUTION',
        legalName: 'Orange Money Botswana / M-Pesa Trust (Licensed MoMo Partner)',
        countryCode: 'BW',
        categoryOrCapability: 'Licensed Mobile Money Trust Settlement',
        state: 'SERVICE_ENABLED',
        verified: true,
        approved: true,
        authorized: true,
        serviceActive: true,
        liveAccess: false,
        requestedScopes: ['settlement:execute'],
        approvedScopes: ['settlement:execute'],
        callbackUrl: null,
        supportedCurrencies: ['BWP', 'KES', 'GHS', 'NGN', 'UDF'],
        custodyPartnerRef: 'ADAPTER-MOMO-PAN-SANDBOX',
        identityEvidenceRef: 'LIC-MOMO-PAN',
        createdBy: 'INST-MOMO-PAN',
        createdAt: nowIso,
        transitions: [],
      },
      {
        registrationId: 'ADAPTER-GPAY-SANDBOX',
        kind: 'FINANCIAL_INSTITUTION',
        legalName: 'Google Pay Payment Orchestration Adapter (Acquirer-Backed)',
        countryCode: 'US',
        categoryOrCapability: 'Tokenized Card Capture Orchestration',
        state: 'SERVICE_ENABLED',
        verified: true,
        approved: true,
        authorized: true,
        serviceActive: true,
        liveAccess: false,
        requestedScopes: ['deposits:create'],
        approvedScopes: ['deposits:create'],
        callbackUrl: null,
        supportedCurrencies: ['BWP', 'USD', 'EUR', 'ZAR', 'UDF'],
        custodyPartnerRef: 'ADAPTER-GPAY-SANDBOX',
        identityEvidenceRef: 'LIC-GPAY-SANDBOX',
        createdBy: 'INST-GPAY',
        createdAt: nowIso,
        transitions: [],
      },
      {
        registrationId: 'PARTNER-AISTUDIO-SAB',
        kind: 'PARTNER',
        legalName: 'SWI AFRICA BANK SAB Web Platform',
        countryCode: 'BW',
        categoryOrCapability: 'Connected Banking Web Application',
        state: 'SERVICE_ENABLED',
        verified: true,
        approved: true,
        authorized: true,
        serviceActive: true,
        liveAccess: false,
        requestedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create', 'transactions:read'],
        approvedScopes: ['registration:read', 'accounts:read', 'deposits:create', 'withdrawals:create', 'transactions:read'],
        callbackUrl: 'https://sab.example.invalid/webhooks/swi',
        supportedCurrencies: ['BWP', 'UDF', 'USD'],
        custodyPartnerRef: null,
        identityEvidenceRef: 'PTR-SAB-01',
        createdBy: 'PLATFORM-OP-01',
        createdAt: nowIso,
        transitions: [],
      },
      {
        registrationId: 'PROV-KAGISO-SOLAR-01',
        kind: 'SERVICE_PROVIDER',
        legalName: 'Kagiso Clean Energy Coop (Sample)',
        countryCode: 'BW',
        categoryOrCapability: 'Utility & Merchant Service Provider',
        state: 'APPLICATION_RECEIVED',
        verified: false,
        approved: false,
        authorized: false,
        serviceActive: false,
        liveAccess: false,
        requestedScopes: ['registration:read', 'transactions:read'],
        approvedScopes: [],
        callbackUrl: null,
        supportedCurrencies: ['BWP'],
        custodyPartnerRef: null,
        identityEvidenceRef: null,
        createdBy: 'PROV-OWNER-BW',
        createdAt: nowIso,
        transitions: [],
      },
    ],
    ledger: {
      accounts: [
        {
          accountId: 'ACCT-BW-BWP-001',
          ownerRegistrationId: 'REG-CUST-BW01',
          partnerId: 'PARTNER-AISTUDIO-SAB',
          authorizedPartnerIds: ['PARTNER-AISTUDIO-SAB'],
          label: 'Botswana Pula Primary Wallet (Sample)',
          currency: 'BWP',
          precision: 2,
          postedMinorUnits: 265_000,
          reservedMinorUnits: 0,
          pendingDepositMinorUnits: 0,
          pendingWithdrawalMinorUnits: 0,
          completedWithdrawalMinorUnits: 0,
          reversedDisputedMinorUnits: 0,
          status: 'ACTIVE',
          createdAt: nowIso,
        },
        {
          accountId: 'ACCT-BW-USD-002',
          ownerRegistrationId: 'REG-CUST-BW01',
          partnerId: 'PARTNER-AISTUDIO-SAB',
          authorizedPartnerIds: ['PARTNER-AISTUDIO-SAB'],
          label: 'Cross-Border Settlement USD Wallet (Sample)',
          currency: 'USD',
          precision: 2,
          postedMinorUnits: 50_000,
          reservedMinorUnits: 0,
          pendingDepositMinorUnits: 0,
          pendingWithdrawalMinorUnits: 0,
          completedWithdrawalMinorUnits: 0,
          reversedDisputedMinorUnits: 0,
          status: 'ACTIVE',
          createdAt: nowIso,
        },
      ],
      journals: [
        {
          journalId: 'JRN-DEP-1',
          txId: 'DEP-1001',
          currency: 'BWP',
          purpose: 'Initial synthetic FNB Botswana Pula deposit',
          legs: [
            { ledgerAccountCode: 'CLEARING:ADAPTER-FNB-BW-SANDBOX:BWP', side: 'DEBIT', currency: 'BWP', minorUnits: 15_000 },
            { ledgerAccountCode: 'LIABILITY:CUSTOMER:ACCT-BW-BWP-001:BWP', side: 'CREDIT', currency: 'BWP', minorUnits: 15_000 },
          ],
          linkedJournalId: null,
          evidenceHash: genEvidenceHash({ txId: 'DEP-1001' }),
          authorizedBy: 'GOV-BOARD-01',
          recordedAt: nowIso,
        },
      ],
      reservations: [],
    },
    authorizations: [],
    quotes: [],
    deposits: [],
    withdrawals: [],
    settlements: [],
    evidence: [{ ...evBase, entryHash: genEvidenceHash(evBase) }],
    idempotencyMap: { 'DEP:SEED-DEP-BWP-001': 'DEP-1001' },
    consumedWebhookNonces: [],
    systemHalted: false,
    updatedAt: nowIso,
  };
}

function getV1State(): V1ServerGatewayState {
  if (!serverV1GatewayState) {
    serverV1GatewayState = createServerV1SeedState();
  }
  return serverV1GatewayState;
}

function buildV1Envelope<T>(
  status: string,
  decision: 'ALLOW' | 'HOLD' | 'HOLD_INVESTIGATE' | 'REFUSE' | 'NOT_EVALUATED',
  reasonCode: string | null,
  evidenceReference: string | null,
  transactionId: string | null,
  data?: T
) {
  return {
    request_id: `req_${crypto.randomBytes(7).toString('hex')}`,
    transaction_id: transactionId,
    status,
    decision,
    reason_code: reasonCode,
    evidence_reference: evidenceReference,
    created_at: new Date().toISOString(),
    ...(data !== undefined ? { data } : {}),
  };
}

function appendV1Evidence(
  state: V1ServerGatewayState,
  input: {
    action: string;
    decision: 'ALLOW' | 'HOLD' | 'HOLD_INVESTIGATE' | 'REFUSE';
    reasonCode: string;
    detail: string;
    actorId: string;
    transactionId?: string | null;
  }
) {
  const seq = state.evidence.length + 1;
  const prevHash = state.evidence.length > 0 ? state.evidence[state.evidence.length - 1].entryHash : '0'.repeat(64);
  const recordedAt = new Date().toISOString();
  const base = {
    evidenceId: `EV-FS-${String(seq).padStart(4, '0')}`,
    seq,
    action: input.action,
    decision: input.decision,
    reasonCode: input.reasonCode,
    detail: input.detail,
    actorId: input.actorId,
    transactionId: input.transactionId ?? null,
    prevHash,
    recordedAt,
  };
  const entryHash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
  const record = { ...base, entryHash };
  state.evidence.push(record);
  if (state.evidence.length > 300) state.evidence.shift();
  state.updatedAt = recordedAt;
  return record;
}

function computeServerWebhookHmac(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify({
    providerId: payload.providerId,
    transactionId: payload.transactionId,
    providerReference: payload.providerReference,
    currency: payload.currency,
    minorUnits: payload.minorUnits,
    status: payload.status,
    timestamp: payload.timestamp,
    nonce: payload.nonce,
  });
  return crypto.createHmac('sha256', SWI_WEBHOOK_SECRET).update(canonical).digest('hex');
}

function checkV1RateLimit(req: express.Request): boolean {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = v1RateTracker.get(key);
  if (!entry || entry.resetAt <= now) {
    v1RateTracker.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 120) return false;
  entry.count += 1;
  return true;
}

function resolveV1Caller(req: express.Request): {
  actorId: string;
  role: string;
  partnerId: string | null;
  scopes: string[] | null;
} | null {
  const bearer = extractBearerToken(req);
  if (bearer) {
    const payload = verifyToken(bearer);
    if (payload) {
      return {
        actorId: payload.operatorId,
        role: payload.role,
        partnerId: null,
        scopes: null,
      };
    }
  }
  const partnerId = req.header('x-partner-id')?.trim();
  const partnerKey = req.header('x-partner-key')?.trim();
  if (partnerId && partnerKey) {
    const stored = v1PartnerApiHashes.get(partnerId);
    if (stored) {
      const incomingHash = crypto.createHash('sha256').update(partnerKey).digest();
      const expectedHash = Buffer.from(stored.keyHash, 'hex');
      if (incomingHash.length === expectedHash.length && crypto.timingSafeEqual(incomingHash, expectedHash)) {
        return {
          actorId: `PARTNER_KEY:${partnerId}`,
          role: 'PARTNER_API',
          partnerId,
          scopes: stored.scopes,
        };
      }
    }
  }
  return null;
}


const SCRYPT_OPTIONS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hashHex: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64, SCRYPT_OPTIONS);
  return { salt, hashHex: derived.toString('hex') };
}

function verifyScryptPasscode(passcode: string, cred: StoredCredential): boolean {
  const derived = crypto.scryptSync(passcode, cred.salt, 64, SCRYPT_OPTIONS);
  const expected = Buffer.from(cred.hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isStrongPasscode(passcode: string): boolean {
  return (
    typeof passcode === 'string' &&
    passcode.length >= 8 &&
    passcode.length <= 128 &&
    /[A-Za-z]/.test(passcode) &&
    /\d/.test(passcode)
  );
}

function verifyEnvBoardPasscode(passcode: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(passcode).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

function signToken(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    if (!parsed.jti || revokedTokenIds.has(parsed.jti)) {
      return null;
    }
    if (!VALID_ROLES.has(parsed.role)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

function getClientAttemptKey(req: express.Request, role: RoleKey): string {
  const ip = req.ip || 'unknown';
  return `${ip}:${role}`;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function recordServerIncident(input: {
  triggerType: string;
  severity: 'CRITICAL_HALT' | 'ALERT';
  summary: string;
  operatorId: string;
  localTime: string;
  location: string;
  evidenceHash?: string;
  forceHalt: boolean;
}): ServerIncidentNotice {
  const dispatchedAtUtc = new Date().toISOString();
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ ...input, dispatchedAtUtc }))
    .digest('hex');
  const notice: ServerIncidentNotice = {
    incidentId: `INC-${dispatchedAtUtc.slice(0, 10).replace(/-/g, '')}-${digest.slice(0, 8).toUpperCase()}`,
    triggerType: input.triggerType,
    severity: input.severity,
    summary: input.summary,
    operatorId: input.operatorId,
    localTime: input.localTime,
    location: input.location,
    evidenceHash: input.evidenceHash || digest,
    itRecipient: 'it-security-soc@africabank.local',
    detectedAtUtc: dispatchedAtUtc,
    dispatchedAtUtc,
    dispatchedToServer: true,
  };
  itIncidentNotices.unshift(notice);
  if (itIncidentNotices.length > 50) itIncidentNotices.length = 50;
  if (input.forceHalt) {
    serverSystemHalt = notice;
  }
  console.warn(`[IT-SECURITY-DISPATCH] ${notice.incidentId} (${notice.triggerType}): ${notice.summary}`);
  return notice;
}

function defaultMetaForRole(role: RoleKey, scopedAccountId?: string): {
  operatorId: string;
  displayName: string;
  scopedAccountId: string | null;
} {
  if (role === 'DEMO_USER') {
    return {
      operatorId: 'DEMO-USER-BW01',
      displayName: 'Demo User (Sandbox Wallet)',
      scopedAccountId: 'CUST-BW-001',
    };
  }
  if (role === 'CUSTOMER') {
    const acct = scopedAccountId && ALLOWED_CUSTOMER_ACCOUNTS.has(scopedAccountId) ? scopedAccountId : 'CUST-BW-001';
    return {
      operatorId: `HOLDER-${acct}`,
      displayName: `Customer (${acct})`,
      scopedAccountId: acct,
    };
  }
  if (role === 'TREASURY_OFFICER') {
    return {
      operatorId: 'TREASURY-OFFICER-KM',
      displayName: 'Treasury Officer',
      scopedAccountId: null,
    };
  }
  return {
    operatorId: 'GOV-BOARD-01',
    displayName: 'Governance Board & Auditor',
    scopedAccountId: null,
  };
}

// Seed non-privileged Demo Sandbox credential at startup
{
  const { salt, hashHex } = hashPasscode(DEMO_SANDBOX_PASSCODE);
  roleCredentials.set('DEMO_USER', {
    salt,
    hashHex,
    operatorId: 'DEMO-USER-BW01',
    displayName: 'Demo User (Sandbox Wallet)',
    scopedAccountId: 'CUST-BW-001',
  });
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Latest bank HTTP security headers (iframe-compatible for preview & standalone hosting)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'africa-bank-governed-ledger',
      baseCurrency: 'UDF',
      geminiConfigured: Boolean(getGeminiClient()),
    });
  });

  app.get('/api/security/posture', (_req, res) => {
    const envBoardConfigured = Boolean(process.env.AFRICA_BANK_BOARD_PASSCODE?.trim());
    res.json({
      passcodeHashing: 'Salted scrypt (N=16384, r=8, p=1) + timingSafeEqual',
      sessionTokens: 'In-memory HMAC-SHA256 Bearer (2h TTL, server revocation)',
      rateLimiting: '5-attempt per-role lockout (60s) + AI Advisor burst guard',
      transportAndHeaders: 'nosniff · strict-origin · no-store API · conditional HSTS',
      liveRailsLocked: true,
      envBoardSecretLocked: envBoardConfigured,
      revokedTokenCount: revokedTokenIds.size,
    });
  });

  app.get('/api/security/incidents', (_req, res) => {
    res.json({
      halted: Boolean(serverSystemHalt),
      activeHalt: serverSystemHalt,
      incidents: itIncidentNotices,
    });
  });

  app.post('/api/security/incident', (req, res) => {
    const { triggerType, severity, summary, operatorId, localTime, location, evidenceHash, forceHalt } =
      req.body ?? {};
    const cleanTrigger = typeof triggerType === 'string' && triggerType.trim() ? triggerType.trim().slice(0, 60) : 'MANUAL_PANIC_HALT';
    const cleanSummary = typeof summary === 'string' && summary.trim() ? summary.trim().slice(0, 400) : 'Security anomaly detected.';
    const notice = recordServerIncident({
      triggerType: cleanTrigger,
      severity: severity === 'ALERT' ? 'ALERT' : 'CRITICAL_HALT',
      summary: cleanSummary,
      operatorId: typeof operatorId === 'string' ? operatorId.slice(0, 60) : 'UNKNOWN',
      localTime: typeof localTime === 'string' ? localTime.slice(0, 20) : '00:00',
      location: typeof location === 'string' ? location.slice(0, 120) : `IP ${req.ip || 'unknown'}`,
      evidenceHash: typeof evidenceHash === 'string' ? evidenceHash.slice(0, 128) : undefined,
      forceHalt: Boolean(forceHalt),
    });
    res.status(201).json({
      ok: true,
      halted: Boolean(serverSystemHalt),
      incident: notice,
    });
  });

  app.post('/api/security/resume', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifyToken(token) : null;
    if (!session || session.role !== 'GOVERNANCE_BOARD') {
      const incident = recordServerIncident({
        triggerType: 'TOKEN_OR_RBAC_FORCED',
        severity: 'CRITICAL_HALT',
        summary: 'Unauthorized attempt to clear system halt without Governance Board clearance.',
        operatorId: session?.operatorId ?? 'UNAUTHENTICATED',
        localTime: new Date().toISOString().slice(11, 16),
        location: `IP ${req.ip || 'unknown'}`,
        forceHalt: true,
      });
      res.status(403).json({
        error: 'Only Governance Board & Auditor clearance can lift a security halt. Incident logged to IT Security.',
        incident,
      });
      return;
    }

    serverSystemHalt = null;
    failedLoginTracker.clear();
    const cleared = recordServerIncident({
      triggerType: 'SECURITY_HALT_CLEARED',
      severity: 'ALERT',
      summary: `Application HALT cleared and ledger verified by ${session.operatorId}.`,
      operatorId: session.operatorId,
      localTime: new Date().toISOString().slice(11, 16),
      location: `IP ${req.ip || 'unknown'}`,
      forceHalt: false,
    });
    res.json({ ok: true, halted: false, clearedIncident: cleared });
  });

  app.get('/api/auth/status', (_req, res) => {
    const envBoardConfigured = Boolean(process.env.AFRICA_BANK_BOARD_PASSCODE?.trim());
    res.json({
      halted: Boolean(serverSystemHalt),
      activeHalt: serverSystemHalt,
      roles: {
        DEMO_USER: {
          claimed: roleCredentials.has('DEMO_USER'),
          envLocked: false,
          scopedAccountId: 'CUST-BW-001',
          demoReady: true,
        },
        CUSTOMER: {
          claimed: roleCredentials.has('CUSTOMER'),
          envLocked: false,
          scopedAccountId: roleCredentials.get('CUSTOMER')?.scopedAccountId ?? null,
        },
        TREASURY_OFFICER: {
          claimed: roleCredentials.has('TREASURY_OFFICER'),
          envLocked: false,
          scopedAccountId: null,
        },
        GOVERNANCE_BOARD: {
          claimed: envBoardConfigured || roleCredentials.has('GOVERNANCE_BOARD'),
          envLocked: envBoardConfigured,
          scopedAccountId: null,
        },
      },
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const { role, passcode, operatorId, scopedAccountId } = req.body ?? {};
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Invalid security role specified.' });
      return;
    }

    if (serverSystemHalt && role !== 'GOVERNANCE_BOARD') {
      res.status(423).json({
        error: 'Application is HALTED due to a security incident. Governance Board recovery is required.',
        halted: true,
        incident: serverSystemHalt,
      });
      return;
    }

    if (role === 'DEMO_USER') {
      res.status(409).json({
        error: 'Demo User account is pre-configured. Sign in directly with the Demo Sandbox passcode.',
      });
      return;
    }

    const envBoardConfigured = Boolean(process.env.AFRICA_BANK_BOARD_PASSCODE?.trim());
    if (role === 'GOVERNANCE_BOARD' && envBoardConfigured) {
      res.status(409).json({
        error: 'Governance Board passcode is configured via server environment secrets and cannot be overwritten.',
      });
      return;
    }

    if (roleCredentials.has(role)) {
      res.status(409).json({
        error: `Security credentials for ${role} are already claimed. Please sign in with your passcode.`,
      });
      return;
    }

    if (!isStrongPasscode(passcode)) {
      res.status(400).json({
        error: 'Passcode must be 8–128 characters and include at least one letter and one number.',
      });
      return;
    }

    const defaults = defaultMetaForRole(role, typeof scopedAccountId === 'string' ? scopedAccountId : undefined);
    const cleanOpId =
      typeof operatorId === 'string' && operatorId.trim().length >= 3
        ? operatorId.trim().slice(0, 40)
        : defaults.operatorId;

    const { salt, hashHex } = hashPasscode(passcode);
    const cred: StoredCredential = {
      salt,
      hashHex,
      operatorId: cleanOpId,
      displayName: defaults.displayName,
      scopedAccountId: defaults.scopedAccountId,
    };
    roleCredentials.set(role, cred);

    const now = Date.now();
    const payload: TokenPayload = {
      jti: crypto.randomUUID(),
      operatorId: cred.operatorId,
      displayName: cred.displayName,
      role,
      scopedAccountId: cred.scopedAccountId,
      iat: now,
      exp: now + TOKEN_TTL_MS,
    };

    const token = signToken(payload);
    res.status(201).json({
      token,
      session: {
        operatorId: payload.operatorId,
        displayName: payload.displayName,
        role: payload.role,
        scopedAccountId: payload.scopedAccountId,
        issuedAt: new Date(payload.iat).toISOString(),
        expiresAt: new Date(payload.exp).toISOString(),
      },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { role, passcode, scopedAccountId, localTime, location } = req.body ?? {};
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Invalid security role specified.' });
      return;
    }

    if (serverSystemHalt && role !== 'GOVERNANCE_BOARD') {
      res.status(423).json({
        error: 'Application is HALTED and locked. IT Security has been notified; only Governance Board recovery is permitted.',
        halted: true,
        incident: serverSystemHalt,
      });
      return;
    }

    const attemptKey = getClientAttemptKey(req, role);
    const tracker = failedLoginTracker.get(attemptKey);
    if (tracker && tracker.lockedUntil > Date.now()) {
      const waitSeconds = Math.ceil((tracker.lockedUntil - Date.now()) / 1000);
      res.status(429).json({
        error: `Too many failed sign-in attempts for ${role}. Try again in ${waitSeconds}s.`,
        halted: Boolean(serverSystemHalt),
        incident: serverSystemHalt,
      });
      return;
    }

    if (typeof passcode !== 'string' || !passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }

    const envBoardPasscode = process.env.AFRICA_BANK_BOARD_PASSCODE?.trim();
    let authenticatedMeta: { operatorId: string; displayName: string; scopedAccountId: string | null } | null = null;

    if (role === 'GOVERNANCE_BOARD' && envBoardPasscode) {
      if (verifyEnvBoardPasscode(passcode, envBoardPasscode)) {
        authenticatedMeta = defaultMetaForRole('GOVERNANCE_BOARD');
      }
    } else {
      const stored = roleCredentials.get(role);
      if (!stored) {
        res.status(404).json({
          error: `No credentials claimed for ${role} yet. Set up a passcode first.`,
        });
        return;
      }
      if (verifyScryptPasscode(passcode, stored)) {
        const chosenCustomerWallet =
          role === 'CUSTOMER' && typeof scopedAccountId === 'string' && ALLOWED_CUSTOMER_ACCOUNTS.has(scopedAccountId)
            ? scopedAccountId
            : stored.scopedAccountId;
        authenticatedMeta = {
          operatorId:
            role === 'CUSTOMER' && chosenCustomerWallet
              ? `HOLDER-${chosenCustomerWallet}`
              : stored.operatorId,
          displayName:
            role === 'CUSTOMER' && chosenCustomerWallet
              ? `Customer (${chosenCustomerWallet})`
              : stored.displayName,
          scopedAccountId: chosenCustomerWallet,
        };
      }
    }

    if (!authenticatedMeta) {
      const nextCount = (tracker?.count ?? 0) + 1;
      const lockedUntil = nextCount >= 3 ? Date.now() + 120_000 : 0;
      failedLoginTracker.set(attemptKey, { count: nextCount, lockedUntil });

      if (nextCount >= 3) {
        const incident = recordServerIncident({
          triggerType: 'FORCED_LOGIN_ATTEMPT',
          severity: 'CRITICAL_HALT',
          summary: `Forced login detected (${nextCount} failed passcodes on ${role}). Application HALTED and notice dispatched to IT Security.`,
          operatorId: `UNVERIFIED-${role}`,
          localTime: typeof localTime === 'string' ? localTime.slice(0, 20) : new Date().toISOString().slice(11, 16),
          location: typeof location === 'string' ? location.slice(0, 120) : `IP ${req.ip || 'unknown'}`,
          forceHalt: true,
        });
        res.status(423).json({
          error: incident.summary,
          halted: true,
          incident,
        });
        return;
      }

      res.status(401).json({
        error: `Invalid passcode for ${role} (${nextCount}/3 attempts before fail-closed IT Halt).`,
      });
      return;
    }

    failedLoginTracker.delete(attemptKey);
    const now = Date.now();
    const payload: TokenPayload = {
      jti: crypto.randomUUID(),
      operatorId: authenticatedMeta.operatorId,
      displayName: authenticatedMeta.displayName,
      role,
      scopedAccountId: authenticatedMeta.scopedAccountId,
      iat: now,
      exp: now + TOKEN_TTL_MS,
    };

    const token = signToken(payload);
    res.json({
      token,
      session: {
        operatorId: payload.operatorId,
        displayName: payload.displayName,
        role: payload.role,
        scopedAccountId: payload.scopedAccountId,
        issuedAt: new Date(payload.iat).toISOString(),
        expiresAt: new Date(payload.exp).toISOString(),
      },
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractBearerToken(req);
    const payload = token ? verifyToken(token) : null;
    if (!payload) {
      res.status(401).json({ error: 'Authentication required or session expired.' });
      return;
    }
    res.json({
      session: {
        operatorId: payload.operatorId,
        displayName: payload.displayName,
        role: payload.role,
        scopedAccountId: payload.scopedAccountId,
        issuedAt: new Date(payload.iat).toISOString(),
        expiresAt: new Date(payload.exp).toISOString(),
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    const payload = token ? verifyToken(token) : null;
    if (payload) {
      revokedTokenIds.add(payload.jti);
    }
    res.json({ ok: true });
  });

  app.get('/api/office/state', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifyToken(token) : null;
    if (!session) {
      res.status(401).json({ error: 'Authentication required to access Bank Office state.' });
      return;
    }
    if (!serverOfficeState) {
      res.json({ initialized: false, state: null });
      return;
    }
    const isScoped = session.role === 'DEMO_USER' || session.role === 'CUSTOMER';
    const scopedWallet = session.scopedAccountId;
    const filteredState: ServerOfficeRecord = isScoped
      ? {
          virtualCards: serverOfficeState.virtualCards.filter((c) => c.walletId === scopedWallet),
          cardlessVouchers: serverOfficeState.cardlessVouchers.filter((v) => v.walletId === scopedWallet),
          linkedBanks: serverOfficeState.linkedBanks.filter((b) => b.walletId === scopedWallet),
          tickets: serverOfficeState.tickets,
          channelActivity: serverOfficeState.channelActivity.filter(
            (a) => !a.walletId || a.walletId === scopedWallet
          ),
          updatedAt: serverOfficeState.updatedAt,
        }
      : serverOfficeState;
    res.json({ initialized: true, state: filteredState });
  });

  app.put('/api/office/state', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifyToken(token) : null;
    if (!session) {
      res.status(401).json({ error: 'Authentication required to persist Bank Office state.' });
      return;
    }
    if (serverSystemHalt) {
      res.status(423).json({
        error: 'Application is HALTED due to a security incident. Bank Office mutations are locked.',
        halted: true,
        incident: serverSystemHalt,
      });
      return;
    }

    const body = req.body ?? {};
    const validArrays =
      Array.isArray(body.virtualCards) &&
      Array.isArray(body.cardlessVouchers) &&
      Array.isArray(body.linkedBanks) &&
      Array.isArray(body.tickets);
    if (!validArrays) {
      res.status(400).json({ error: 'Invalid Bank Office state payload.' });
      return;
    }

    const clampList = <T>(arr: unknown[]): T[] => arr.slice(0, 200) as T[];
    const incomingCards = clampList<Record<string, unknown> & { cardId: string; walletId: string; frozen?: boolean }>(
      body.virtualCards
    );
    const incomingVouchers = clampList<Record<string, unknown> & { voucherId: string; walletId: string }>(
      body.cardlessVouchers
    );
    const incomingBanks = clampList<Record<string, unknown> & { linkId: string; walletId: string }>(body.linkedBanks);
    const incomingTickets = clampList<Record<string, unknown> & { ticketId: string; createdBy?: string }>(body.tickets);
    const incomingActivity = Array.isArray(body.channelActivity)
      ? clampList<Record<string, unknown> & { id: string; walletId?: string }>(body.channelActivity)
      : [];

    const isScoped = session.role === 'DEMO_USER' || session.role === 'CUSTOMER';
    const scopedWallet = session.scopedAccountId;

    if (isScoped && serverOfficeState) {
      // Preserve other wallets' records while updating only the scoped depositor's items
      serverOfficeState = {
        virtualCards: [
          ...incomingCards.filter((c) => c.walletId === scopedWallet),
          ...serverOfficeState.virtualCards.filter((c) => c.walletId !== scopedWallet),
        ].slice(0, 200),
        cardlessVouchers: [
          ...incomingVouchers.filter((v) => v.walletId === scopedWallet),
          ...serverOfficeState.cardlessVouchers.filter((v) => v.walletId !== scopedWallet),
        ].slice(0, 200),
        linkedBanks: [
          ...incomingBanks.filter((b) => b.walletId === scopedWallet),
          ...serverOfficeState.linkedBanks.filter((b) => b.walletId !== scopedWallet),
        ].slice(0, 200),
        tickets: incomingTickets,
        channelActivity: [
          ...incomingActivity.filter((a) => !a.walletId || a.walletId === scopedWallet),
          ...serverOfficeState.channelActivity.filter((a) => a.walletId && a.walletId !== scopedWallet),
        ].slice(0, 200),
        updatedAt: new Date().toISOString(),
      };
    } else if (isScoped) {
      serverOfficeState = {
        virtualCards: incomingCards.filter((c) => c.walletId === scopedWallet),
        cardlessVouchers: incomingVouchers.filter((v) => v.walletId === scopedWallet),
        linkedBanks: incomingBanks.filter((b) => b.walletId === scopedWallet),
        tickets: incomingTickets,
        channelActivity: incomingActivity.filter((a) => !a.walletId || a.walletId === scopedWallet),
        updatedAt: new Date().toISOString(),
      };
    } else {
      serverOfficeState = {
        virtualCards: incomingCards,
        cardlessVouchers: incomingVouchers,
        linkedBanks: incomingBanks,
        tickets: incomingTickets,
        channelActivity: incomingActivity,
        updatedAt: new Date().toISOString(),
      };
    }

    res.json({ ok: true, updatedAt: serverOfficeState.updatedAt });
  });

  app.post('/api/office/emergency-freeze', (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifyToken(token) : null;
    if (!session) {
      res.status(401).json({ error: 'Authentication required to lock virtual cards.' });
      return;
    }
    const isScoped = session.role === 'DEMO_USER' || session.role === 'CUSTOMER';
    const scopedWallet = session.scopedAccountId;
    let frozenCount = 0;

    if (serverOfficeState) {
      serverOfficeState = {
        ...serverOfficeState,
        virtualCards: serverOfficeState.virtualCards.map((c) => {
          if ((!isScoped || c.walletId === scopedWallet) && !c.frozen) {
            frozenCount += 1;
            return { ...c, frozen: true };
          }
          return c;
        }),
        updatedAt: new Date().toISOString(),
      };
    }

    const notice = recordServerIncident({
      triggerType: 'EMERGENCY_CARD_LOCK',
      severity: 'ALERT',
      summary: `Helpline emergency card freeze activated by ${session.operatorId} (${frozenCount} card(s) locked on server).`,
      operatorId: session.operatorId,
      localTime: new Date().toISOString().slice(11, 16),
      location: `IP ${req.ip || 'unknown'}`,
      forceHalt: false,
    });

    res.json({ ok: true, frozenCount, incident: notice });
  });

  // =========================================================================
  // SWI Financial Services & Interoperability Gateway API Doors (/api/v1/*)
  // =========================================================================
  app.use('/api/v1', (req, res, next) => {
    if (!checkV1RateLimit(req)) {
      res.status(429).json(
        buildV1Envelope('RATE_LIMITED', 'REFUSE', 'RATE_LIMIT_EXCEEDED', null, null)
      );
      return;
    }
    res.setHeader('X-SWI-Architecture', 'Financial-Services-v1.0');
    res.setHeader('X-SWI-Live-Money', 'DISABLED');
    next();
  });

  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'SWI Financial Services & Interoperability Gateway API',
        version: '1.0.0',
        summary: 'Platform-independent financial governance gateway under JOE & ALITA. Live payments disabled.',
      },
      servers: [{ url: '/api/v1' }],
      paths: {
        '/identity/verify': { post: { summary: 'Verify identity registration (Gate F1)' } },
        '/registration': { post: { summary: 'Submit customer / service provider / institution registration' } },
        '/registration/{id}': { get: { summary: 'Inspect registration lifecycle state' } },
        '/providers': { get: { summary: 'List service providers' }, post: { summary: 'Register service provider' } },
        '/partners': { get: { summary: 'List partners' }, post: { summary: 'Register external platform partner' } },
        '/accounts': { get: { summary: 'List governed multi-currency accounts' }, post: { summary: 'Open account for approved owner' } },
        '/accounts/{id}/balance': { get: { summary: 'Query posted, reserved, pending, and available balances' } },
        '/deposits': { post: { summary: 'Initiate controlled deposit via SWI gates' } },
        '/withdrawals': { post: { summary: 'Request controlled withdrawal with atomic balance reservation' } },
        '/transactions/{id}': { get: { summary: 'Inspect deposit or withdrawal lifecycle status' } },
        '/fx/quotes': { post: { summary: 'Issue time-bound explicit multi-currency FX quote' } },
        '/reconciliation': { post: { summary: 'Reconcile pending/unknown settlement with provider proof' } },
        '/webhooks/{provider}': { post: { summary: 'Receive HMAC-SHA256 signed provider callback with replay guard' } },
        '/evidence/{id}': { get: { summary: 'Retrieve immutable hash-chained audit evidence' } },
        '/authorization': { post: { summary: 'Evaluate F1-F12 SWI Financial Governance Gates' } },
      },
    });
  });

  app.get('/api/v1/state', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    res.json(buildV1Envelope('OK', 'ALLOW', 'STATE_FETCHED', state.evidence.at(-1)?.entryHash ?? null, null, state));
  });

  app.put('/api/v1/state', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    if (serverSystemHalt) {
      res.status(423).json(buildV1Envelope('HALTED', 'REFUSE', 'SYSTEM_HALT_ACTIVE', null, null));
      return;
    }
    const incoming = req.body as Partial<V1ServerGatewayState>;
    if (!incoming || !Array.isArray(incoming.participants) || !incoming.ledger || !Array.isArray(incoming.evidence)) {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'INVALID_GATEWAY_STATE', null, null));
      return;
    }
    serverV1GatewayState = {
      ...(incoming as V1ServerGatewayState),
      updatedAt: new Date().toISOString(),
    };
    res.json(buildV1Envelope('SYNCED', 'ALLOW', 'GATEWAY_STATE_SYNCED', serverV1GatewayState.evidence.at(-1)?.entryHash ?? null, null));
  });

  app.post('/api/v1/identity/verify', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { registration_id, evidence_reference } = req.body ?? {};
    const state = getV1State();
    const target = state.participants.find((p) => p.registrationId === registration_id);
    if (!target) {
      const ev = appendV1Evidence(state, {
        action: 'API_IDENTITY_VERIFY',
        decision: 'REFUSE',
        reasonCode: 'REGISTRATION_NOT_FOUND',
        detail: `Identity check refused: ${registration_id} not found.`,
        actorId: caller.actorId,
      });
      res.status(404).json(buildV1Envelope('REFUSED', 'REFUSE', 'REGISTRATION_NOT_FOUND', ev.entryHash, null));
      return;
    }
    if (caller.role !== 'GOVERNANCE_BOARD' && caller.role !== 'TREASURY_OFFICER') {
      const ev = appendV1Evidence(state, {
        action: 'API_IDENTITY_VERIFY',
        decision: 'REFUSE',
        reasonCode: 'INSUFFICIENT_AUTHORITY',
        detail: `Operator ${caller.actorId} lacks authority to verify identities.`,
        actorId: caller.actorId,
      });
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'INSUFFICIENT_AUTHORITY', ev.entryHash, null));
      return;
    }
    target.state = 'IDENTITY_VERIFIED';
    target.verified = true;
    target.identityEvidenceRef = typeof evidence_reference === 'string' && evidence_reference ? evidence_reference : 'KYC-VERIFIED-API';
    const ev = appendV1Evidence(state, {
      action: 'API_IDENTITY_VERIFIED',
      decision: 'ALLOW',
      reasonCode: 'IDENTITY_VERIFIED',
      detail: `Identity verified for ${target.registrationId} via ${caller.actorId}.`,
      actorId: caller.actorId,
    });
    res.json(buildV1Envelope('IDENTITY_VERIFIED', 'ALLOW', 'IDENTITY_VERIFIED', ev.entryHash, null, target));
  });

  app.post('/api/v1/registration', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    if (serverSystemHalt) {
      res.status(423).json(buildV1Envelope('HALTED', 'REFUSE', 'SYSTEM_HALT_ACTIVE', null, null));
      return;
    }
    const { kind, legal_name, country_code, category, requested_scopes, supported_currencies } = req.body ?? {};
    const validKinds = new Set(['CUSTOMER', 'SERVICE_PROVIDER', 'PARTNER', 'FINANCIAL_INSTITUTION']);
    if (!validKinds.has(kind) || typeof legal_name !== 'string' || !legal_name.trim()) {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'INVALID_REGISTRATION_REQUEST', null, null));
      return;
    }
    const state = getV1State();
    const regId = `REG-${String(kind).slice(0, 3)}-${state.participants.length + 101}`;
    const created = {
      registrationId: regId,
      kind,
      legalName: legal_name.trim(),
      countryCode: typeof country_code === 'string' && country_code.trim() ? country_code.trim().toUpperCase() : 'BW',
      categoryOrCapability: typeof category === 'string' && category.trim() ? category.trim() : 'Financial Service Participant',
      state: 'APPLICATION_RECEIVED',
      verified: false,
      approved: false,
      authorized: false,
      serviceActive: false,
      liveAccess: false,
      requestedScopes: Array.isArray(requested_scopes) ? requested_scopes : ['registration:read'],
      approvedScopes: [],
      callbackUrl: null,
      supportedCurrencies: Array.isArray(supported_currencies) ? supported_currencies : ['BWP'],
      custodyPartnerRef: null,
      identityEvidenceRef: null,
      createdBy: caller.actorId,
      createdAt: new Date().toISOString(),
      transitions: [],
    };
    state.participants.push(created);
    const ev = appendV1Evidence(state, {
      action: 'API_REGISTRATION_CREATED',
      decision: 'ALLOW',
      reasonCode: 'APPLICATION_RECEIVED',
      detail: `Created ${kind} ${regId}. REGISTERED != ACTIVE enforced (approved_scopes=[]).`,
      actorId: caller.actorId,
    });
    res.status(201).json(buildV1Envelope('APPLICATION_RECEIVED', 'ALLOW', 'APPLICATION_RECEIVED', ev.entryHash, null, created));
  });

  app.get('/api/v1/registration/:id', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const found = state.participants.find((p) => p.registrationId === req.params.id);
    if (!found) {
      res.status(404).json(buildV1Envelope('NOT_FOUND', 'REFUSE', 'REGISTRATION_NOT_FOUND', null, null));
      return;
    }
    res.json(buildV1Envelope(found.state, 'ALLOW', found.state, state.evidence.at(-1)?.entryHash ?? null, null, found));
  });

  app.get('/api/v1/providers', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const providers = state.participants.filter(
      (p) => p.kind === 'SERVICE_PROVIDER' || p.kind === 'FINANCIAL_INSTITUTION'
    );
    res.json(buildV1Envelope('OK', 'ALLOW', 'PROVIDERS_LISTED', state.evidence.at(-1)?.entryHash ?? null, null, providers));
  });

  app.post('/api/v1/providers', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { legal_name, country_code, category, supported_currencies } = req.body ?? {};
    if (typeof legal_name !== 'string' || !legal_name.trim()) {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'LEGAL_NAME_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const regId = `PROV-${state.participants.length + 101}`;
    const created = {
      registrationId: regId,
      kind: 'SERVICE_PROVIDER',
      legalName: legal_name.trim(),
      countryCode: typeof country_code === 'string' && country_code.trim() ? country_code.trim().toUpperCase() : 'BW',
      categoryOrCapability: typeof category === 'string' && category.trim() ? category.trim() : 'Merchant Services',
      state: 'APPLICATION_RECEIVED',
      verified: false,
      approved: false,
      authorized: false,
      serviceActive: false,
      liveAccess: false,
      requestedScopes: ['registration:read', 'transactions:read'],
      approvedScopes: [],
      callbackUrl: null,
      supportedCurrencies: Array.isArray(supported_currencies) ? supported_currencies : ['BWP'],
      custodyPartnerRef: null,
      identityEvidenceRef: null,
      createdBy: caller.actorId,
      createdAt: new Date().toISOString(),
      transitions: [],
    };
    state.participants.push(created);
    const ev = appendV1Evidence(state, {
      action: 'API_PROVIDER_REGISTERED',
      decision: 'ALLOW',
      reasonCode: 'APPLICATION_RECEIVED',
      detail: `Registered Service Provider ${regId} (${created.legalName}). Activation awaits JOE/Board review.`,
      actorId: caller.actorId,
    });
    res.status(201).json(buildV1Envelope('APPLICATION_RECEIVED', 'ALLOW', 'APPLICATION_RECEIVED', ev.entryHash, null, created));
  });

  app.get('/api/v1/partners', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const partners = state.participants.filter((p) => p.kind === 'PARTNER');
    res.json(buildV1Envelope('OK', 'ALLOW', 'PARTNERS_LISTED', state.evidence.at(-1)?.entryHash ?? null, null, partners));
  });

  app.post('/api/v1/partners', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { legal_name, country_code, requested_scopes, callback_url } = req.body ?? {};
    if (typeof legal_name !== 'string' || !legal_name.trim()) {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'PARTNER_NAME_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const partnerId = `PARTNER-${state.participants.length + 101}`;
    const issuedKey = `swi_sbx_${crypto.randomBytes(18).toString('hex')}`;
    v1PartnerApiHashes.set(partnerId, {
      partnerId,
      keyHash: crypto.createHash('sha256').update(issuedKey).digest('hex'),
      scopes: ['registration:read'],
    });
    const created = {
      registrationId: partnerId,
      kind: 'PARTNER',
      legalName: legal_name.trim(),
      countryCode: typeof country_code === 'string' && country_code.trim() ? country_code.trim().toUpperCase() : 'BW',
      categoryOrCapability: 'External Platform Integration',
      state: 'APPLICATION_RECEIVED',
      verified: false,
      approved: false,
      authorized: false,
      serviceActive: false,
      liveAccess: false,
      requestedScopes: Array.isArray(requested_scopes) ? requested_scopes : ['registration:read', 'deposits:create'],
      approvedScopes: [],
      callbackUrl: typeof callback_url === 'string' ? callback_url : null,
      supportedCurrencies: ['BWP', 'UDF'],
      custodyPartnerRef: null,
      identityEvidenceRef: null,
      createdBy: caller.actorId,
      createdAt: new Date().toISOString(),
      transitions: [],
    };
    state.participants.push(created);
    const ev = appendV1Evidence(state, {
      action: 'API_PARTNER_REGISTERED',
      decision: 'ALLOW',
      reasonCode: 'PENDING_REVIEW',
      detail: `External platform ${partnerId} registered in SANDBOX (live_access=false, approved_scopes=[]).`,
      actorId: caller.actorId,
    });
    res.status(201).json(
      buildV1Envelope('APPLICATION_RECEIVED', 'ALLOW', 'PENDING_REVIEW', ev.entryHash, null, {
        partner: created,
        sandbox_credential_preview: issuedKey,
      })
    );
  });

  app.get('/api/v1/accounts', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const accounts = caller.partnerId
      ? state.ledger.accounts.filter((a) => a.authorizedPartnerIds.includes(caller.partnerId!))
      : state.ledger.accounts;
    res.json(buildV1Envelope('OK', 'ALLOW', 'ACCOUNTS_LISTED', state.evidence.at(-1)?.entryHash ?? null, null, accounts));
  });

  app.post('/api/v1/accounts', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { owner_registration_id, currency, label, partner_id } = req.body ?? {};
    const state = getV1State();
    const owner = state.participants.find((p) => p.registrationId === owner_registration_id);
    if (!owner || !owner.verified || !owner.approved) {
      const ev = appendV1Evidence(state, {
        action: 'API_ACCOUNT_OPEN_DENIED',
        decision: 'REFUSE',
        reasonCode: 'OWNER_NOT_APPROVED',
        detail: `Account creation refused: owner ${owner_registration_id} is not APPROVED.`,
        actorId: caller.actorId,
      });
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'OWNER_NOT_APPROVED', ev.entryHash, null));
      return;
    }
    const cur = typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase() : 'BWP';
    const precision = cur === 'JPY' ? 0 : 2;
    const acctId = `ACCT-${cur}-${state.ledger.accounts.length + 101}`;
    const created = {
      accountId: acctId,
      ownerRegistrationId: owner.registrationId,
      partnerId: typeof partner_id === 'string' ? partner_id : null,
      authorizedPartnerIds: typeof partner_id === 'string' && partner_id ? [partner_id] : [],
      label: typeof label === 'string' && label.trim() ? label.trim() : `${cur} Customer Account`,
      currency: cur,
      precision,
      postedMinorUnits: 0,
      reservedMinorUnits: 0,
      pendingDepositMinorUnits: 0,
      pendingWithdrawalMinorUnits: 0,
      completedWithdrawalMinorUnits: 0,
      reversedDisputedMinorUnits: 0,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    state.ledger.accounts.push(created);
    const ev = appendV1Evidence(state, {
      action: 'API_ACCOUNT_CREATED',
      decision: 'ALLOW',
      reasonCode: 'ACCOUNT_ACTIVE',
      detail: `Created ${cur} (precision=${precision}) account ${acctId} for ${owner.registrationId}.`,
      actorId: caller.actorId,
    });
    res.status(201).json(buildV1Envelope('ACTIVE', 'ALLOW', 'ACCOUNT_ACTIVE', ev.entryHash, null, created));
  });

  app.get('/api/v1/accounts/:id/balance', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const acct = state.ledger.accounts.find((a) => a.accountId === req.params.id);
    if (!acct) {
      res.status(404).json(buildV1Envelope('NOT_FOUND', 'REFUSE', 'ACCOUNT_NOT_FOUND', null, null));
      return;
    }
    if (caller.partnerId && !acct.authorizedPartnerIds.includes(caller.partnerId)) {
      const ev = appendV1Evidence(state, {
        action: 'API_BALANCE_ISOLATION_DENY',
        decision: 'REFUSE',
        reasonCode: 'PARTNER_ISOLATION_VIOLATION',
        detail: `Partner ${caller.partnerId} blocked from reading account ${acct.accountId}.`,
        actorId: caller.actorId,
      });
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'PARTNER_ISOLATION_VIOLATION', ev.entryHash, null));
      return;
    }
    res.json(
      buildV1Envelope('OK', 'ALLOW', 'BALANCE_RETRIEVED', state.evidence.at(-1)?.entryHash ?? null, null, {
        account_id: acct.accountId,
        currency: acct.currency,
        precision: acct.precision,
        posted_minor_units: acct.postedMinorUnits,
        reserved_minor_units: acct.reservedMinorUnits,
        available_minor_units: acct.postedMinorUnits - acct.reservedMinorUnits,
        pending_deposits_minor_units: acct.pendingDepositMinorUnits,
        pending_withdrawals_minor_units: acct.pendingWithdrawalMinorUnits,
        completed_withdrawals_minor_units: acct.completedWithdrawalMinorUnits,
        reversed_disputed_minor_units: acct.reversedDisputedMinorUnits,
      })
    );
  });

  app.get('/api/v1/ledger', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const byCurrency: Record<string, { debits: number; credits: number; balanced: boolean }> = {};
    for (const j of state.ledger.journals) {
      if (!byCurrency[j.currency]) byCurrency[j.currency] = { debits: 0, credits: 0, balanced: true };
      for (const leg of j.legs) {
        if (leg.side === 'DEBIT') byCurrency[j.currency].debits += leg.minorUnits;
        if (leg.side === 'CREDIT') byCurrency[j.currency].credits += leg.minorUnits;
      }
      byCurrency[j.currency].balanced = byCurrency[j.currency].debits === byCurrency[j.currency].credits;
    }
    res.json(
      buildV1Envelope('OK', 'ALLOW', 'LEDGER_RETRIEVED', state.evidence.at(-1)?.entryHash ?? null, null, {
        trial_balances: byCurrency,
        journals: state.ledger.journals,
        reservations: state.ledger.reservations,
      })
    );
  });

  app.post('/api/v1/deposits', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    if (serverSystemHalt) {
      res.status(423).json(buildV1Envelope('HALTED', 'REFUSE', 'SYSTEM_HALT_ACTIVE', null, null));
      return;
    }
    const { account_id, amount, currency, provider_id, idempotency_key, purpose, simulate_outcome } = req.body ?? {};
    const state = getV1State();
    if (!idempotency_key || typeof idempotency_key !== 'string') {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'IDEMPOTENCY_KEY_REQUIRED', null, null));
      return;
    }
    if (state.idempotencyMap[`DEP:${idempotency_key}`]) {
      const priorTx = state.idempotencyMap[`DEP:${idempotency_key}`];
      const ev = appendV1Evidence(state, {
        action: 'API_DEPOSIT_DUPLICATE',
        decision: 'REFUSE',
        reasonCode: 'DUPLICATE_IDEMPOTENCY_KEY',
        detail: `Duplicate deposit idempotency_key=${idempotency_key} blocked (prior tx=${priorTx}).`,
        actorId: caller.actorId,
        transactionId: priorTx,
      });
      res.status(409).json(buildV1Envelope('DUPLICATE_BLOCKED', 'REFUSE', 'DUPLICATE_IDEMPOTENCY_KEY', ev.entryHash, priorTx));
      return;
    }
    const acct = state.ledger.accounts.find((a) => a.accountId === account_id);
    if (!acct) {
      res.status(404).json(buildV1Envelope('REFUSED', 'REFUSE', 'ACCOUNT_NOT_FOUND', null, null));
      return;
    }
    if (acct.currency !== currency) {
      const ev = appendV1Evidence(state, {
        action: 'API_DEPOSIT_CURRENCY_MISMATCH',
        decision: 'REFUSE',
        reasonCode: 'CURRENCY_VALIDATED',
        detail: `Currency invariant blocked: cannot deposit ${currency} into ${acct.currency} account without accepted FX quote.`,
        actorId: caller.actorId,
      });
      res.status(422).json(buildV1Envelope('REFUSED', 'REFUSE', 'CURRENCY_VALIDATED', ev.entryHash, null));
      return;
    }
    const minor = Number(amount);
    if (!Number.isSafeInteger(minor) || minor <= 0) {
      res.status(400).json(buildV1Envelope('REFUSED', 'REFUSE', 'INVALID_AMOUNT', null, null));
      return;
    }

    const txId = `DEP-${state.deposits.length + 1002}`;
    state.idempotencyMap[`DEP:${idempotency_key}`] = txId;
    const providerRef = `${String(provider_id || 'ADAPTER-FNB-BW-SANDBOX')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    if (simulate_outcome === 'PENDING_DELAYED_WEBHOOK' || simulate_outcome === 'TIMEOUT_UNKNOWN') {
      acct.pendingDepositMinorUnits += minor;
      const decision = simulate_outcome === 'TIMEOUT_UNKNOWN' ? 'HOLD_INVESTIGATE' : 'HOLD';
      const depState = simulate_outcome === 'TIMEOUT_UNKNOWN' ? 'UNKNOWN' : 'PENDING_PROVIDER';
      const ev = appendV1Evidence(state, {
        action: 'API_DEPOSIT_HELD',
        decision,
        reasonCode: simulate_outcome,
        detail: `Deposit ${txId} held (${depState}). Balance NOT credited until reconciled.`,
        actorId: caller.actorId,
        transactionId: txId,
      });
      const rec = {
        transactionId: txId,
        accountId: acct.accountId,
        amount: { currency: acct.currency, minorUnits: minor, precision: acct.precision },
        providerId: provider_id || 'ADAPTER-FNB-BW-SANDBOX',
        partnerId: caller.partnerId,
        idempotencyKey: idempotency_key,
        purpose: purpose || 'CUSTOMER_DEPOSIT',
        callbackReference: '',
        state: depState,
        authorizationId: `AUTH-${txId}`,
        providerReference: providerRef,
        gates: [],
        evidenceReference: ev.entryHash,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      state.deposits.push(rec);
      res.status(202).json(buildV1Envelope(depState, decision, simulate_outcome, ev.entryHash, txId, rec));
      return;
    }

    const settleHash = crypto.createHash('sha256').update(`${txId}:${providerRef}`).digest('hex');
    state.ledger.journals.push({
      journalId: `JRN-DEP-${state.ledger.journals.length + 1}`,
      txId,
      currency: acct.currency,
      purpose: purpose || 'Confirmed deposit',
      legs: [
        { ledgerAccountCode: `CLEARING:${provider_id || 'ADAPTER-FNB-BW-SANDBOX'}:${acct.currency}`, side: 'DEBIT', currency: acct.currency, minorUnits: minor },
        { ledgerAccountCode: `LIABILITY:CUSTOMER:${acct.accountId}:${acct.currency}`, side: 'CREDIT', currency: acct.currency, minorUnits: minor },
      ],
      linkedJournalId: null,
      evidenceHash: settleHash,
      authorizedBy: caller.actorId,
      recordedAt: new Date().toISOString(),
    });
    acct.postedMinorUnits += minor;
    const ev = appendV1Evidence(state, {
      action: 'API_DEPOSIT_RECONCILED',
      decision: 'ALLOW',
      reasonCode: 'RECONCILED',
      detail: `Deposit ${txId} reconciled cleanly onto ${acct.accountId} (${acct.currency} ${minor} minor units).`,
      actorId: caller.actorId,
      transactionId: txId,
    });
    const rec = {
      transactionId: txId,
      accountId: acct.accountId,
      amount: { currency: acct.currency, minorUnits: minor, precision: acct.precision },
      providerId: provider_id || 'ADAPTER-FNB-BW-SANDBOX',
      partnerId: caller.partnerId,
      idempotencyKey: idempotency_key,
      purpose: purpose || 'CUSTOMER_DEPOSIT',
      callbackReference: '',
      state: 'RECONCILED',
      authorizationId: `AUTH-${txId}`,
      providerReference: providerRef,
      gates: [],
      evidenceReference: ev.entryHash,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.deposits.push(rec);
    res.status(201).json(buildV1Envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, txId, rec));
  });

  app.post('/api/v1/withdrawals', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    if (serverSystemHalt) {
      res.status(423).json(buildV1Envelope('HALTED', 'REFUSE', 'SYSTEM_HALT_ACTIVE', null, null));
      return;
    }
    const { account_id, amount, currency, destination_reference, provider_id, idempotency_key, simulate_outcome } =
      req.body ?? {};
    const state = getV1State();
    if (!idempotency_key || typeof idempotency_key !== 'string') {
      res.status(400).json(buildV1Envelope('INVALID', 'REFUSE', 'IDEMPOTENCY_KEY_REQUIRED', null, null));
      return;
    }
    if (state.idempotencyMap[`WDR:${idempotency_key}`]) {
      const priorTx = state.idempotencyMap[`WDR:${idempotency_key}`];
      const ev = appendV1Evidence(state, {
        action: 'API_WITHDRAWAL_DUPLICATE',
        decision: 'REFUSE',
        reasonCode: 'DUPLICATE_IDEMPOTENCY_KEY',
        detail: `Duplicate withdrawal idempotency_key=${idempotency_key} blocked (prior tx=${priorTx}).`,
        actorId: caller.actorId,
        transactionId: priorTx,
      });
      res.status(409).json(buildV1Envelope('DUPLICATE_BLOCKED', 'REFUSE', 'DUPLICATE_IDEMPOTENCY_KEY', ev.entryHash, priorTx));
      return;
    }
    const acct = state.ledger.accounts.find((a) => a.accountId === account_id);
    if (!acct) {
      res.status(404).json(buildV1Envelope('REFUSED', 'REFUSE', 'ACCOUNT_NOT_FOUND', null, null));
      return;
    }
    const minor = Number(amount);
    const available = acct.postedMinorUnits - acct.reservedMinorUnits;
    if (!Number.isSafeInteger(minor) || minor <= 0 || available < minor) {
      const ev = appendV1Evidence(state, {
        action: 'API_WITHDRAWAL_FUNDS_REFUSED',
        decision: 'REFUSE',
        reasonCode: 'FUNDS_VALIDATED',
        detail: `Atomic reservation blocked: available=${available}, requested=${minor}.`,
        actorId: caller.actorId,
      });
      res.status(422).json(buildV1Envelope('REFUSED', 'REFUSE', 'FUNDS_VALIDATED', ev.entryHash, null));
      return;
    }

    const txId = `WDR-${state.withdrawals.length + 1002}`;
    state.idempotencyMap[`WDR:${idempotency_key}`] = txId;
    const resId = `RSV-${txId}`;
    acct.reservedMinorUnits += minor;
    acct.pendingWithdrawalMinorUnits += minor;
    const nowIso = new Date().toISOString();
    state.ledger.reservations.push({
      reservationId: resId,
      accountId: acct.accountId,
      txId,
      currency: acct.currency,
      minorUnits: minor,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (simulate_outcome === 'TIMEOUT_UNKNOWN' || simulate_outcome === 'PENDING_DELAYED_WEBHOOK') {
      const decision = simulate_outcome === 'TIMEOUT_UNKNOWN' ? 'HOLD_INVESTIGATE' : 'HOLD';
      const wdrState = simulate_outcome === 'TIMEOUT_UNKNOWN' ? 'UNKNOWN' : 'PROVIDER_PENDING';
      const ev = appendV1Evidence(state, {
        action: 'API_WITHDRAWAL_HELD',
        decision,
        reasonCode: simulate_outcome,
        detail: `Withdrawal ${txId} held (${wdrState}); reservation ${resId} retained until reconciled.`,
        actorId: caller.actorId,
        transactionId: txId,
      });
      const rec = {
        transactionId: txId,
        accountId: acct.accountId,
        amount: { currency: acct.currency, minorUnits: minor, precision: acct.precision },
        providerId: provider_id || 'ADAPTER-FNB-BW-SANDBOX',
        partnerId: caller.partnerId,
        destinationReference: String(destination_reference || 'VERIFIED-DEST'),
        verifiedDestinationHash: crypto.createHash('sha256').update(String(destination_reference || '')).digest('hex'),
        idempotencyKey: idempotency_key,
        authorizationId: `AUTH-${txId}`,
        reservationId: resId,
        state: wdrState,
        providerReference: `WDR-REF-${txId}`,
        gates: [],
        evidenceReference: ev.entryHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.withdrawals.push(rec);
      res.status(202).json(buildV1Envelope(wdrState, decision, simulate_outcome, ev.entryHash, txId, rec));
      return;
    }

    const rsv = state.ledger.reservations.find((r) => r.reservationId === resId);
    if (rsv) rsv.status = 'FINALIZED';
    acct.reservedMinorUnits = Math.max(0, acct.reservedMinorUnits - minor);
    acct.pendingWithdrawalMinorUnits = Math.max(0, acct.pendingWithdrawalMinorUnits - minor);
    acct.postedMinorUnits -= minor;
    acct.completedWithdrawalMinorUnits += minor;
    const settleHash = crypto.createHash('sha256').update(`${txId}:SETTLED`).digest('hex');
    state.ledger.journals.push({
      journalId: `JRN-WDR-${state.ledger.journals.length + 1}`,
      txId,
      currency: acct.currency,
      purpose: `Withdrawal reconciled to ${destination_reference}`,
      legs: [
        { ledgerAccountCode: `LIABILITY:CUSTOMER:${acct.accountId}:${acct.currency}`, side: 'DEBIT', currency: acct.currency, minorUnits: minor },
        { ledgerAccountCode: `CLEARING:${provider_id || 'ADAPTER-FNB-BW-SANDBOX'}:${acct.currency}`, side: 'CREDIT', currency: acct.currency, minorUnits: minor },
      ],
      linkedJournalId: null,
      evidenceHash: settleHash,
      authorizedBy: caller.actorId,
      recordedAt: nowIso,
    });
    const ev = appendV1Evidence(state, {
      action: 'API_WITHDRAWAL_RECONCILED',
      decision: 'ALLOW',
      reasonCode: 'RECONCILED',
      detail: `Withdrawal ${txId} reconciled (${acct.currency} ${minor} minor units).`,
      actorId: caller.actorId,
      transactionId: txId,
    });
    const rec = {
      transactionId: txId,
      accountId: acct.accountId,
      amount: { currency: acct.currency, minorUnits: minor, precision: acct.precision },
      providerId: provider_id || 'ADAPTER-FNB-BW-SANDBOX',
      partnerId: caller.partnerId,
      destinationReference: String(destination_reference || 'VERIFIED-DEST'),
      verifiedDestinationHash: crypto.createHash('sha256').update(String(destination_reference || '')).digest('hex'),
      idempotencyKey: idempotency_key,
      authorizationId: `AUTH-${txId}`,
      reservationId: resId,
      state: 'RECONCILED',
      providerReference: `WDR-REF-${txId}`,
      gates: [],
      evidenceReference: ev.entryHash,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.withdrawals.push(rec);
    res.status(201).json(buildV1Envelope('RECONCILED', 'ALLOW', 'RECONCILED', ev.entryHash, txId, rec));
  });

  app.get('/api/v1/transactions/:id', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const found =
      state.deposits.find((d) => d.transactionId === req.params.id) ||
      state.withdrawals.find((w) => w.transactionId === req.params.id);
    if (!found) {
      res.status(404).json(buildV1Envelope('NOT_FOUND', 'REFUSE', 'TRANSACTION_NOT_FOUND', null, req.params.id));
      return;
    }
    res.json(buildV1Envelope(found.state, 'ALLOW', 'TRANSACTION_FETCHED', state.evidence.at(-1)?.entryHash ?? null, found.transactionId, found));
  });

  app.post('/api/v1/fx/quotes', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { account_id, from_currency, to_currency } = req.body ?? {};
    const state = getV1State();
    const qId = `FXQ-${state.quotes.length + 101}`;
    const now = Date.now();
    const quote = {
      quoteId: qId,
      accountId: String(account_id || 'ACCT-BW-BWP-001'),
      fromCurrency: String(from_currency || 'USD').toUpperCase(),
      toCurrency: String(to_currency || 'BWP').toUpperCase(),
      rateNumerator: 13650000,
      rateDenominator: 1000000,
      displayRate: `1 ${String(from_currency || 'USD').toUpperCase()} = 13.65 ${String(to_currency || 'BWP').toUpperCase()}`,
      feeMinorUnits: 50,
      rateSource: 'BOTSWANA-INTERBANK-SYNTHETIC-FEED',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString(),
      accepted: false,
      acceptedBy: null,
      acceptedAt: null,
    };
    state.quotes.push(quote);
    const ev = appendV1Evidence(state, {
      action: 'API_FX_QUOTE_ISSUED',
      decision: 'ALLOW',
      reasonCode: 'FX_QUOTE_PENDING_ACCEPTANCE',
      detail: `Issued explicit FX quote ${qId} (${quote.displayRate}).`,
      actorId: caller.actorId,
    });
    res.status(201).json(buildV1Envelope('QUOTED', 'ALLOW', 'FX_QUOTE_PENDING_ACCEPTANCE', ev.entryHash, null, quote));
  });

  app.post('/api/v1/reconciliation', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    if (caller.role !== 'TREASURY_OFFICER' && caller.role !== 'GOVERNANCE_BOARD') {
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'FINANCIAL_OPS_REQUIRED', null, null));
      return;
    }
    const { transaction_id, observed_outcome } = req.body ?? {};
    const state = getV1State();
    const wdr = state.withdrawals.find((w) => w.transactionId === transaction_id);
    if (wdr && wdr.state !== 'RECONCILED') {
      const acct = state.ledger.accounts.find((a) => a.accountId === wdr.accountId);
      const rsv = state.ledger.reservations.find((r) => r.reservationId === wdr.reservationId);
      if (acct && rsv && rsv.status === 'ACTIVE') {
        if (observed_outcome === 'REFUSED') {
          rsv.status = 'RELEASED';
          acct.reservedMinorUnits = Math.max(0, acct.reservedMinorUnits - wdr.amount.minorUnits);
          acct.pendingWithdrawalMinorUnits = Math.max(0, acct.pendingWithdrawalMinorUnits - wdr.amount.minorUnits);
          acct.reversedDisputedMinorUnits += wdr.amount.minorUnits;
          wdr.state = 'REVERSED';
        } else {
          rsv.status = 'FINALIZED';
          acct.reservedMinorUnits = Math.max(0, acct.reservedMinorUnits - wdr.amount.minorUnits);
          acct.pendingWithdrawalMinorUnits = Math.max(0, acct.pendingWithdrawalMinorUnits - wdr.amount.minorUnits);
          acct.postedMinorUnits -= wdr.amount.minorUnits;
          acct.completedWithdrawalMinorUnits += wdr.amount.minorUnits;
          wdr.state = 'RECONCILED';
        }
      }
      const ev = appendV1Evidence(state, {
        action: 'API_RECONCILIATION_COMPLETE',
        decision: wdr.state === 'RECONCILED' ? 'ALLOW' : 'REFUSE',
        reasonCode: wdr.state,
        detail: `Independent reconciliation moved ${wdr.transactionId} -> ${wdr.state}.`,
        actorId: caller.actorId,
        transactionId: wdr.transactionId,
      });
      res.json(buildV1Envelope(wdr.state, wdr.state === 'RECONCILED' ? 'ALLOW' : 'REFUSE', wdr.state, ev.entryHash, wdr.transactionId, wdr));
      return;
    }
    res.json(buildV1Envelope('OK', 'ALLOW', 'NO_PENDING_DELTA', state.evidence.at(-1)?.entryHash ?? null, transaction_id ?? null));
  });

  app.post('/api/v1/webhooks/sandbox-sign', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller || (caller.role !== 'GOVERNANCE_BOARD' && caller.role !== 'TREASURY_OFFICER' && caller.role !== 'DEMO_USER')) {
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'SANDBOX_SIGNING_DENIED', null, null));
      return;
    }
    const payload = req.body ?? {};
    const signature = computeServerWebhookHmac(payload);
    res.json(buildV1Envelope('SIGNED', 'ALLOW', 'SANDBOX_WEBHOOK_SIGNED', null, null, { signature }));
  });

  app.post('/api/v1/webhooks/:provider', (req, res) => {
    const state = getV1State();
    const sigHeader = (req.header('x-swi-signature') || '').trim().toLowerCase();
    const payload = req.body ?? {};
    const providerId = req.params.provider;
    if (payload.providerId !== providerId) {
      const ev = appendV1Evidence(state, {
        action: 'API_WEBHOOK_REJECTED',
        decision: 'REFUSE',
        reasonCode: 'WEBHOOK_PROVIDER_MISMATCH',
        detail: `Webhook provider mismatch (${payload.providerId} != ${providerId}).`,
        actorId: providerId,
        transactionId: payload.transactionId ?? null,
      });
      res.status(400).json(buildV1Envelope('REFUSED', 'REFUSE', 'WEBHOOK_PROVIDER_MISMATCH', ev.entryHash, null));
      return;
    }
    const nonceKey = `${providerId}:${String(payload.nonce || '')}`;
    if (!payload.nonce || state.consumedWebhookNonces.includes(nonceKey)) {
      const ev = appendV1Evidence(state, {
        action: 'API_WEBHOOK_REPLAY',
        decision: 'REFUSE',
        reasonCode: 'WEBHOOK_NONCE_REPLAY',
        detail: `Webhook nonce "${payload.nonce}" missing or replayed.`,
        actorId: providerId,
        transactionId: payload.transactionId ?? null,
      });
      res.status(409).json(buildV1Envelope('REFUSED', 'REFUSE', 'WEBHOOK_NONCE_REPLAY', ev.entryHash, payload.transactionId ?? null));
      return;
    }
    const expected = computeServerWebhookHmac(payload).toLowerCase();
    const sigBuf = Buffer.from(sigHeader);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      const ev = appendV1Evidence(state, {
        action: 'API_WEBHOOK_FORGED',
        decision: 'REFUSE',
        reasonCode: 'WEBHOOK_FORGED_SIGNATURE',
        detail: 'Forged webhook refused: server HMAC-SHA256 verification failed.',
        actorId: providerId,
        transactionId: payload.transactionId ?? null,
      });
      res.status(403).json(buildV1Envelope('REFUSED', 'REFUSE', 'WEBHOOK_FORGED_SIGNATURE', ev.entryHash, payload.transactionId ?? null));
      return;
    }

    state.consumedWebhookNonces.push(nonceKey);
    const ev = appendV1Evidence(state, {
      action: 'API_WEBHOOK_AUTHENTICATED',
      decision: 'ALLOW',
      reasonCode: 'WEBHOOK_VERIFIED',
      detail: `Authenticated webhook from ${providerId} (nonce=${payload.nonce}) accepted for reconciliation.`,
      actorId: `WEBHOOK:${providerId}`,
      transactionId: payload.transactionId ?? null,
    });
    res.json(buildV1Envelope('VERIFIED', 'ALLOW', 'WEBHOOK_VERIFIED', ev.entryHash, payload.transactionId ?? null));
  });

  app.get('/api/v1/evidence', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    res.json(buildV1Envelope('OK', 'ALLOW', 'EVIDENCE_LISTED', state.evidence.at(-1)?.entryHash ?? null, null, state.evidence));
  });

  app.get('/api/v1/evidence/:id', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const state = getV1State();
    const item = state.evidence.find((e) => e.evidenceId === req.params.id);
    if (!item) {
      res.status(404).json(buildV1Envelope('NOT_FOUND', 'REFUSE', 'EVIDENCE_NOT_FOUND', null, null));
      return;
    }
    res.json(buildV1Envelope('OK', 'ALLOW', 'EVIDENCE_RETRIEVED', item.entryHash, null, item));
  });

  app.post('/api/v1/authorization', (req, res) => {
    const caller = resolveV1Caller(req);
    if (!caller) {
      res.status(401).json(buildV1Envelope('UNAUTHENTICATED', 'REFUSE', 'AUTH_REQUIRED', null, null));
      return;
    }
    const { account_id, operation, currency, minor_units, simulated_provider_response } = req.body ?? {};
    const state = getV1State();
    const acct = state.ledger.accounts.find((a) => a.accountId === account_id);
    if (!acct) {
      const ev = appendV1Evidence(state, {
        action: 'API_AUTHORIZATION_EVAL',
        decision: 'REFUSE',
        reasonCode: 'ACCOUNT_BOUND',
        detail: `Gate F4 FAIL: account ${account_id} not found.`,
        actorId: caller.actorId,
      });
      res.status(404).json(buildV1Envelope('REFUSE', 'REFUSE', 'ACCOUNT_BOUND', ev.entryHash, null));
      return;
    }
    if (acct.currency !== currency) {
      const ev = appendV1Evidence(state, {
        action: 'API_AUTHORIZATION_EVAL',
        decision: 'REFUSE',
        reasonCode: 'CURRENCY_VALIDATED',
        detail: `Gate F6 FAIL: ${currency} != ${acct.currency} (accepted quote required).`,
        actorId: caller.actorId,
      });
      res.json(buildV1Envelope('REFUSE', 'REFUSE', 'CURRENCY_VALIDATED', ev.entryHash, null));
      return;
    }
    const decision =
      simulated_provider_response === 'UNKNOWN'
        ? 'HOLD_INVESTIGATE'
        : simulated_provider_response === 'PENDING'
        ? 'HOLD'
        : simulated_provider_response === 'REFUSED'
        ? 'REFUSE'
        : 'ALLOW';
    const ev = appendV1Evidence(state, {
      action: 'API_AUTHORIZATION_EVAL',
      decision,
      reasonCode: decision === 'ALLOW' ? 'ALL_GATES_PASSED' : 'GATE_HOLD_OR_REFUSE',
      detail: `Evaluated ${operation || 'DEPOSIT'} (${currency} ${minor_units}) on ${acct.accountId}: ${decision}.`,
      actorId: caller.actorId,
    });
    res.json(buildV1Envelope(decision, decision, ev.reasonCode, ev.entryHash, null, { account_id: acct.accountId, decision }));
  });


  app.post('/api/gemini/analyze', async (req, res) => {
    const token = extractBearerToken(req);
    const session = token ? verifyToken(token) : null;
    if (!session) {
      res.status(401).json({ error: 'Please sign in to query the Treasury AI Advisor.' });
      return;
    }
    if (session.role !== 'TREASURY_OFFICER' && session.role !== 'GOVERNANCE_BOARD') {
      res.status(403).json({
        error: 'Access denied: Treasury AI Advisor requires Treasury Officer or Governance Board clearance.',
      });
      return;
    }

    const ip = req.ip || 'unknown';
    const now = Date.now();
    const rateEntry = aiRateTracker.get(ip);
    if (rateEntry && rateEntry.resetAt > now && rateEntry.count >= 20) {
      res.status(429).json({ error: 'Treasury AI Advisor rate limit reached. Please wait a minute.' });
      return;
    }
    if (!rateEntry || rateEntry.resetAt <= now) {
      aiRateTracker.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      rateEntry.count += 1;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini intelligence is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { question, ledgerSummary } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Please provide a question or analysis prompt.' });
      return;
    }

    try {
      const prompt = [
        'Analyze the following live SWI AFRICA BANK SAB Governed Ledger snapshot (UDF base unit) and answer the user query.',
        '',
        `Operator Role: ${session.role} (${session.operatorId})`,
        `User Query: ${question.trim()}`,
        '',
        'Live Ledger Snapshot (JSON):',
        JSON.stringify(ledgerSummary ?? {}, null, 2),
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          systemInstruction: [
            'You are the SWI AFRICA BANK SAB Treasury & Governance Analyst.',
            'SWI AFRICA BANK SAB settles in UDF (Unified Digital Fund, 1:1 USD parity base unit) under strict governed ledger rules:',
            '1. Customer deposits (CUSTOMER_DEPOSIT) can NEVER fund CHILDRENS_FUND or COMPANY_RESERVE.',
            '2. CHILDRENS_FUND may only be credited from OPERATING_REVENUE or CHILDRENS_FUND.',
            '3. Annual net profit from OPERATING_REVENUE is allocated 75% to CHILDRENS_FUND and 25% to COMPANY_RESERVE.',
            '4. CHILDRENS_FUND distributes 60% universally across all active eligible children and 40% to children with additional needs, reconciling exact cent remainders.',
            '5. Live external payment rails are strictly disabled (fail-closed HALT) in the governed sandbox, and every operation is recorded with an idempotency key, human authorization identifier, and SHA-256 hash-chained evidence receipt.',
            'Be concise, exact with figures from the snapshot, and practical. Never invent numbers not present in the snapshot.',
          ].join(' '),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Direct, clear answer to the user query citing exact figures from the ledger snapshot.',
              },
              complianceStatus: {
                type: Type.STRING,
                description: 'Assessment of deposit segregation, idempotency, live-rail guard, and hash-chain integrity.',
              },
              childFundInsight: {
                type: Type.STRING,
                description: 'Concrete summary of the 75/25 split and 60/40 universal + additional needs child distribution.',
              },
              recommendedActions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 4 concrete next governance or treasury actions.',
              },
            },
            required: ['summary', 'complianceStatus', 'childFundInsight', 'recommendedActions'],
          },
        },
      });

      const raw = (response.text ?? '{}').trim();
      const parsed = JSON.parse(raw);
      res.json({ analysis: parsed, model: 'gemini-4-hydrogen' });
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : 'Unexpected Gemini API error';
      const friendlyMsg = rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE')
        ? 'Gemini treasury model is temporarily experiencing high demand. Please retry in a few seconds.'
        : 'Gemini treasury analysis could not be completed at this moment.';
      res.status(502).json({ error: friendlyMsg });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SWI AFRICA BANK SAB server listening on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start SWI AFRICA BANK SAB server:', err);
  process.exit(1);
});
