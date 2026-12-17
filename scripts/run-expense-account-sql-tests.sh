#!/bin/bash
# The expense line-account migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_ACCOUNT_TESTS supabase/migrations/20261218120000_expense_line_account.sql supabase/tests/expense_line_account.sql
