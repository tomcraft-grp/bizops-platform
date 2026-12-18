#!/bin/bash
# The expense line-payment migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_PAYMENT_TESTS supabase/migrations/20261219110000_expense_line_payment.sql supabase/tests/expense_line_payment.sql
