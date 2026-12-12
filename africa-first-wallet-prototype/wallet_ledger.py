from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from enum import Enum
from typing import Dict, List, Optional, Tuple


CENT = Decimal("0.01")
CHILDREN_FUND_SHARE = Decimal("0.75")
COMPANY_SHARE = Decimal("0.25")
UNIVERSAL_CHILD_POOL_SHARE = Decimal("0.60")
ADDITIONAL_NEEDS_POOL_SHARE = Decimal("0.40")


def q_money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


class AccountKind(str, Enum):
    CUSTOMER_DEPOSIT = "CUSTOMER_DEPOSIT"
    OPERATING_REVENUE = "OPERATING_REVENUE"
    OPERATING_EXPENSE = "OPERATING_EXPENSE"
    COMPANY_RESERVE = "COMPANY_RESERVE"
    CHILDRENS_FUND = "CHILDRENS_FUND"
    SETTLEMENT_CLEARING = "SETTLEMENT_CLEARING"


class LivePaymentDisabledError(PermissionError):
    """Raised whenever any live payment or external rail execution is requested."""


class SegregationViolationError(ValueError):
    """Raised when customer deposits or unapproved funds violate ledger invariants."""


class DuplicateTransactionError(ValueError):
    """Raised when an idempotency key is replayed with conflicting or duplicate intent."""


@dataclass(frozen=True)
class LedgerEntry:
    tx_id: str
    idempotency_key: str
    debit_account: str
    credit_account: str
    amount: Decimal
    purpose: str
    authorized_by: str
    recorded_at: str


@dataclass(frozen=True)
class ChildBeneficiary:
    child_id: str
    country_code: str
    has_additional_needs: bool = False
    active: bool = True


@dataclass
class GovernedWalletLedger:
    live_payments_enabled: bool = False
    accounts: Dict[str, AccountKind] = field(default_factory=dict)
    balances: Dict[str, Decimal] = field(default_factory=dict)
    entries: List[LedgerEntry] = field(default_factory=list)
    seen_idempotency_keys: Dict[str, str] = field(default_factory=dict)

    def create_account(self, account_id: str, kind: AccountKind, initial_balance: Decimal = Decimal("0.00")) -> None:
        if account_id in self.accounts:
            raise ValueError(f"Account already exists: {account_id}")
        bal = q_money(initial_balance)
        if bal < Decimal("0.00"):
            raise ValueError("Initial balance cannot be negative")
        self.accounts[account_id] = kind
        self.balances[account_id] = bal

    def _assert_live_payments_blocked(self) -> None:
        if self.live_payments_enabled:
            raise LivePaymentDisabledError("Live payment rails are strictly disabled in local prototype.")

    def post_transfer(
        self,
        *,
        tx_id: str,
        idempotency_key: str,
        debit_account: str,
        credit_account: str,
        amount: Decimal,
        purpose: str,
        authorized_by: str,
    ) -> LedgerEntry:
        self._assert_live_payments_blocked()

        if not idempotency_key or not idempotency_key.strip():
            raise ValueError("idempotency_key is required")
        if idempotency_key in self.seen_idempotency_keys:
            raise DuplicateTransactionError(
                f"Duplicate idempotency_key={idempotency_key} (prior tx={self.seen_idempotency_keys[idempotency_key]})"
            )
        if not authorized_by or not authorized_by.strip():
            raise PermissionError("Explicit human/governance authorization identifier required")

        amt = q_money(amount)
        if amt <= Decimal("0.00"):
            raise ValueError("Transfer amount must be positive")

        if debit_account not in self.accounts or credit_account not in self.accounts:
            raise KeyError("Both debit_account and credit_account must exist")

        debit_kind = self.accounts[debit_account]
        credit_kind = self.accounts[credit_account]

        # Hard invariant: customer deposits may never be debited into the children's fund
        # or company reserve allocations.
        if debit_kind == AccountKind.CUSTOMER_DEPOSIT and credit_kind in {
            AccountKind.CHILDRENS_FUND,
            AccountKind.COMPANY_RESERVE,
        }:
            raise SegregationViolationError("Customer deposits cannot fund CHILDRENS_FUND or COMPANY_RESERVE")

        # Children's fund allocations may only originate from OPERATING_REVENUE or CHILDRENS_FUND
        if credit_kind == AccountKind.CHILDRENS_FUND and debit_kind not in {
            AccountKind.OPERATING_REVENUE,
            AccountKind.CHILDRENS_FUND,
        }:
            raise SegregationViolationError("CHILDRENS_FUND may only be credited from net profit / operating revenue")

        if self.balances[debit_account] < amt:
            raise ValueError(f"Insufficient balance in {debit_account}")

        self.balances[debit_account] = q_money(self.balances[debit_account] - amt)
        self.balances[credit_account] = q_money(self.balances[credit_account] + amt)
        self.seen_idempotency_keys[idempotency_key] = tx_id

        entry = LedgerEntry(
            tx_id=tx_id,
            idempotency_key=idempotency_key,
            debit_account=debit_account,
            credit_account=credit_account,
            amount=amt,
            purpose=purpose,
            authorized_by=authorized_by,
            recorded_at=datetime.now(timezone.utc).isoformat(),
        )
        self.entries.append(entry)
        return entry

    def allocate_annual_net_profit(
        self,
        *,
        fiscal_year: str,
        annual_net_profit: Decimal,
        revenue_account: str,
        childrens_fund_account: str,
        company_reserve_account: str,
        authorized_by: str,
    ) -> Tuple[LedgerEntry, LedgerEntry]:
        self._assert_live_payments_blocked()
        profit = q_money(annual_net_profit)
        if profit <= Decimal("0.00"):
            raise ValueError("Annual net profit must be positive for profit allocation")
        if self.accounts.get(revenue_account) != AccountKind.OPERATING_REVENUE:
            raise SegregationViolationError("Profit allocation must debit an OPERATING_REVENUE account")
        if self.accounts.get(childrens_fund_account) != AccountKind.CHILDRENS_FUND:
            raise SegregationViolationError("Target must be CHILDRENS_FUND")
        if self.accounts.get(company_reserve_account) != AccountKind.COMPANY_RESERVE:
            raise SegregationViolationError("Target must be COMPANY_RESERVE")

        child_amt = q_money(profit * CHILDREN_FUND_SHARE)
        company_amt = q_money(profit - child_amt)
        assert child_amt + company_amt == profit

        e_child = self.post_transfer(
            tx_id=f"TX-{fiscal_year}-CHILDFUND",
            idempotency_key=f"IDEMP-{fiscal_year}-CHILDFUND",
            debit_account=revenue_account,
            credit_account=childrens_fund_account,
            amount=child_amt,
            purpose=f"75% annual net profit allocation for children's fund ({fiscal_year})",
            authorized_by=authorized_by,
        )
        e_comp = self.post_transfer(
            tx_id=f"TX-{fiscal_year}-COMPANY",
            idempotency_key=f"IDEMP-{fiscal_year}-COMPANY",
            debit_account=revenue_account,
            credit_account=company_reserve_account,
            amount=company_amt,
            purpose=f"25% annual net profit company allocation ({fiscal_year})",
            authorized_by=authorized_by,
        )
        return e_child, e_comp

    def compute_child_allocations(
        self,
        childrens_fund_balance: Decimal,
        children: List[ChildBeneficiary],
    ) -> Dict[str, Decimal]:
        pool = q_money(childrens_fund_balance)
        if pool < Decimal("0.00"):
            raise ValueError("Children's fund balance cannot be negative")

        eligible = [c for c in children if c.active]
        if not eligible:
            return {}

        universal_pool = q_money(pool * UNIVERSAL_CHILD_POOL_SHARE)
        needs_pool = q_money(pool - universal_pool)

        base_share = q_money(universal_pool / Decimal(len(eligible)))
        needs_children = [c for c in eligible if c.has_additional_needs]
        needs_share = q_money(needs_pool / Decimal(len(needs_children))) if needs_children else Decimal("0.00")

        allocations: Dict[str, Decimal] = {}
        for child in eligible:
            amount = base_share + (needs_share if child.has_additional_needs else Decimal("0.00"))
            allocations[child.child_id] = amount

        # Reconcile any rounding remainder onto the first eligible child so total never exceeds pool
        allocated_sum = sum(allocations.values(), Decimal("0.00"))
        remainder = q_money(pool - allocated_sum)
        if remainder != Decimal("0.00") and eligible:
            first_id = eligible[0].child_id
            allocations[first_id] = q_money(allocations[first_id] + remainder)

        return allocations

    def trigger_live_payment(self, rail: str, reference: str) -> None:
        raise LivePaymentDisabledError(
            f"Blocked live payment attempt on rail={rail} ref={reference}: no live payment execution permitted."
        )

    def reconcile_total_balance(self, expected_total: Decimal) -> bool:
        actual = sum(self.balances.values(), Decimal("0.00"))
        return q_money(actual) == q_money(expected_total)
