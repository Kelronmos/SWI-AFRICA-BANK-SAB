from decimal import Decimal
import pytest

from wallet_ledger import (
    AccountKind,
    ChildBeneficiary,
    DuplicateTransactionError,
    GovernedWalletLedger,
    LivePaymentDisabledError,
    SegregationViolationError,
)


def _build_ledger() -> GovernedWalletLedger:
    ledger = GovernedWalletLedger(live_payments_enabled=False)
    ledger.create_account("CUST-001", AccountKind.CUSTOMER_DEPOSIT, Decimal("500000.00"))
    ledger.create_account("REV-2026", AccountKind.OPERATING_REVENUE, Decimal("1000000.00"))
    ledger.create_account("CHILD-FUND", AccountKind.CHILDRENS_FUND, Decimal("0.00"))
    ledger.create_account("COMP-RES", AccountKind.COMPANY_RESERVE, Decimal("0.00"))
    return ledger


def test_75_25_annual_net_profit_split():
    ledger = _build_ledger()
    ledger.allocate_annual_net_profit(
        fiscal_year="FY2026",
        annual_net_profit=Decimal("1000000.00"),
        revenue_account="REV-2026",
        childrens_fund_account="CHILD-FUND",
        company_reserve_account="COMP-RES",
        authorized_by="GOV-BOARD-01",
    )
    assert ledger.balances["CHILD-FUND"] == Decimal("750000.00")
    assert ledger.balances["COMP-RES"] == Decimal("250000.00")
    assert ledger.balances["REV-2026"] == Decimal("0.00")
    assert ledger.reconcile_total_balance(Decimal("1500000.00"))


def test_customer_deposits_never_fund_childrens_fund():
    ledger = _build_ledger()
    with pytest.raises(SegregationViolationError):
        ledger.post_transfer(
            tx_id="TX-BAD-1",
            idempotency_key="IDEMP-BAD-1",
            debit_account="CUST-001",
            credit_account="CHILD-FUND",
            amount=Decimal("1000.00"),
            purpose="invalid deposit sweep",
            authorized_by="GOV-BOARD-01",
        )
    assert ledger.balances["CUST-001"] == Decimal("500000.00")
    assert ledger.balances["CHILD-FUND"] == Decimal("0.00")


def test_universal_child_eligibility_and_additional_needs_support():
    ledger = _build_ledger()
    children = [
        ChildBeneficiary("C-1", "BW", has_additional_needs=False, active=True),
        ChildBeneficiary("C-2", "BW", has_additional_needs=True, active=True),
        ChildBeneficiary("C-3", "ZA", has_additional_needs=False, active=True),
        ChildBeneficiary("C-4", "KE", has_additional_needs=True, active=True),
    ]
    allocs = ledger.compute_child_allocations(Decimal("750000.00"), children)
    assert allocs["C-1"] == Decimal("112500.00")
    assert allocs["C-3"] == Decimal("112500.00")
    assert allocs["C-2"] == Decimal("262500.00")
    assert allocs["C-4"] == Decimal("262500.00")
    assert sum(allocs.values()) == Decimal("750000.00")


def test_duplicate_transaction_blocked():
    ledger = _build_ledger()
    ledger.post_transfer(
        tx_id="TX-1",
        idempotency_key="KEY-1",
        debit_account="REV-2026",
        credit_account="CHILD-FUND",
        amount=Decimal("100.00"),
        purpose="first post",
        authorized_by="GOV-BOARD-01",
    )
    with pytest.raises(DuplicateTransactionError):
        ledger.post_transfer(
            tx_id="TX-2",
            idempotency_key="KEY-1",
            debit_account="REV-2026",
            credit_account="CHILD-FUND",
            amount=Decimal("100.00"),
            purpose="duplicate replay",
            authorized_by="GOV-BOARD-01",
        )
    assert ledger.balances["CHILD-FUND"] == Decimal("100.00")


def test_live_payment_execution_blocked():
    ledger = _build_ledger()
    with pytest.raises(LivePaymentDisabledError):
        ledger.trigger_live_payment("EXTERNAL_CARD_RAIL", "PAY-001")
