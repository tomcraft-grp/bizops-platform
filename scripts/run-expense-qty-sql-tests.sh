#!/bin/bash
# The expense quantity × unit price migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_QTY_TESTS supabase/migrations/20261201100000_expense_line_qty.sql supabase/tests/expense_line_qty.sql
