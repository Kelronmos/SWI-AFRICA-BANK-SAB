Africa-first Digital Wallet — Local Prototype Only
==================================================

This package contains the governed local ledger prototype previously shared.

Files
-----
- wallet_ledger.py   : Exact Decimal arithmetic, account segregation, 
                       75/25 profit split, universal + needs-based 
                       child allocation, hard live-payment block.
- test_wallet_ledger.py : Required invariant tests.

Constraints (enforced in code)
------------------------------
- LIVE_PAYMENTS_ENABLED = False (hard raise on any external rail)
- Customer deposits can never fund CHILDRENS_FUND or COMPANY_RESERVE
- Idempotency keys block duplicate transactions
- Explicit authorized_by required on every transfer
- No production authority, no live payment rails, no link to SWI-V2

Status
------
DISCOVERED only. Not verified, not authorized, not executed.
Local prototype for examination and local pytest only.

Run tests (local):
  pip install pytest
  pytest -q test_wallet_ledger.py
