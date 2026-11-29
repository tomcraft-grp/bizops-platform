#!/bin/bash
# Proves the rollback: migration, then its rollback, then checks, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" CASH_DOWN_PROOF supabase/migrations/20261130110000_cash_wallet_ledger.sql supabase/rollbacks/20261130110000_cash_wallet_ledger_down.sql supabase/tests/cash_wallet_ledger_down_post.sql
