import { AccountKind, ChildBeneficiary, GovernedWalletLedger } from './governedLedger';

export const SEED_CHILDREN: ChildBeneficiary[] = [
  {
    childId: 'CH-BW-001',
    fullName: 'Kabo Motsumi',
    countryCode: 'BW',
    program: 'Gaborone Primary STEM & Nutrition',
    hasAdditionalNeeds: false,
    active: true,
  },
  {
    childId: 'CH-BW-002',
    fullName: 'Lorato Kgosi',
    countryCode: 'BW',
    program: 'Maun Inclusive Mobility & Braille',
    hasAdditionalNeeds: true,
    active: true,
  },
  {
    childId: 'CH-ZA-003',
    fullName: 'Thabo Ndlovu',
    countryCode: 'ZA',
    program: 'Soweto Secondary Digital Bursary',
    hasAdditionalNeeds: false,
    active: true,
  },
  {
    childId: 'CH-KE-004',
    fullName: 'Amina Wanjiku',
    countryCode: 'KE',
    program: 'Nairobi Special Education Therapy',
    hasAdditionalNeeds: true,
    active: true,
  },
  {
    childId: 'CH-NG-005',
    fullName: 'Chidi Okafor',
    countryCode: 'NG',
    program: 'Lagos Youth Engineering Access',
    hasAdditionalNeeds: false,
    active: true,
  },
  {
    childId: 'CH-GH-006',
    fullName: 'Ama Mensah',
    countryCode: 'GH',
    program: 'Accra Adaptive Learning Support',
    hasAdditionalNeeds: true,
    active: true,
  },
  {
    childId: 'CH-RW-007',
    fullName: 'Eric Habimana',
    countryCode: 'RW',
    program: 'Kigali Rural Connectivity Grant',
    hasAdditionalNeeds: false,
    active: true,
  },
  {
    childId: 'CH-TZ-008',
    fullName: 'Neema Juma',
    countryCode: 'TZ',
    program: 'Arusha Pediatric Care & Schooling',
    hasAdditionalNeeds: true,
    active: true,
  },
];

export function createSeededAfricaBankLedger(): GovernedWalletLedger {
  const ledger = new GovernedWalletLedger({
    livePaymentsEnabled: false,
    children: SEED_CHILDREN,
  });

  // Segregated Customer Deposit Wallets
  ledger.createAccount(
    'CUST-BW-001',
    AccountKind.CUSTOMER_DEPOSIT,
    42500000, // $425,000.00
    'Gaborone SME & Household Treasury',
    'BW · Gaborone'
  );
  ledger.createAccount(
    'CUST-ZA-002',
    AccountKind.CUSTOMER_DEPOSIT,
    68000000, // $680,000.00
    'Johannesburg Corridor Deposits',
    'ZA · Johannesburg'
  );
  ledger.createAccount(
    'CUST-KE-003',
    AccountKind.CUSTOMER_DEPOSIT,
    31500000, // $315,000.00
    'Nairobi Mobile Liquidity Pool',
    'KE · Nairobi'
  );

  // Settlement & Operating Accounts
  ledger.createAccount(
    'SETTLE-SADC-01',
    AccountKind.SETTLEMENT_CLEARING,
    18500000, // $185,000.00
    'SADC / AfCFTA Clearing Pool',
    'PAN-AFRICA'
  );
  ledger.createAccount(
    'REV-2026',
    AccountKind.OPERATING_REVENUE,
    120000000, // $1,200,000.00 ($1,000,000 allocated below + $200,000 remaining unallocated revenue)
    'Operating Fee & FX Spread Revenue',
    'PAN-AFRICA'
  );
  ledger.createAccount(
    'OPEX-001',
    AccountKind.OPERATING_EXPENSE,
    4500000, // $45,000.00
    'Infrastructure & Compliance Ops',
    'PAN-AFRICA'
  );

  // Segregated Governance & Impact Accounts
  ledger.createAccount(
    'CHILD-FUND',
    AccountKind.CHILDRENS_FUND,
    0,
    "Pan-African Children's Fund (75%)",
    'PAN-AFRICA'
  );
  ledger.createAccount(
    'COMP-RES',
    AccountKind.COMPANY_RESERVE,
    0,
    'Company Reserve & Capital Buffer (25%)',
    'PAN-AFRICA'
  );

  // Seed initial governed transactions & FY2025/Q1-2026 profit allocation
  ledger.postTransfer({
    txId: 'TX-2026-0001',
    idempotencyKey: 'SEED-CORRIDOR-BW-ZA',
    debitAccount: 'CUST-BW-001',
    creditAccount: 'SETTLE-SADC-01',
    amountCents: 2500000, // $25,000.00
    purpose: 'Cross-border SADC trade clearing settlement (BW -> ZA)',
    authorizedBy: 'TREASURY-OFFICER-KM',
    recordedAt: '2026-11-18T09:15:00.000Z',
  });

  ledger.postTransfer({
    txId: 'TX-2026-0002',
    idempotencyKey: 'SEED-OPEX-RECON',
    debitAccount: 'REV-2026',
    creditAccount: 'OPEX-001',
    amountCents: 3500000, // $35,000.00
    purpose: 'Q4 node audit & compliance infrastructure allocation',
    authorizedBy: 'GOV-BOARD-01',
    recordedAt: '2026-11-24T14:30:00.000Z',
  });

  ledger.allocateAnnualNetProfit({
    fiscalYear: 'FY2025',
    annualNetProfitCents: 100000000, // $1,000,000.00 -> $750,000 Children's Fund + $250,000 Reserve
    revenueAccount: 'REV-2026',
    childrensFundAccount: 'CHILD-FUND',
    companyReserveAccount: 'COMP-RES',
    authorizedBy: 'GOV-BOARD-01',
    recordedAt: '2026-12-01T10:00:00.000Z',
  });

  return ledger;
}
