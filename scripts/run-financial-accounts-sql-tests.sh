#!/bin/bash
# The financial-accounts migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
# The migration runs on top of everything already applied; every bank account, cash wallet, movement and event the tests write disappears with the rollback.
exec "$(dirname "$0")/run-sql-tests.sh" FINANCIAL_ACCOUNTS_TESTS supabase/migrations/20261130100000_financial_accounts.sql supabase/tests/financial_accounts.sql
