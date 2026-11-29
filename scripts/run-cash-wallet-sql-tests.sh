#!/bin/bash
# The cash-wallet ledger migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
# Every wallet, cash movement, expense and ledger row the tests write disappears with the rollback.
exec "$(dirname "$0")/run-sql-tests.sh" CASH_WALLET_TESTS supabase/migrations/20261130110000_cash_wallet_ledger.sql supabase/tests/cash_wallet_ledger.sql
