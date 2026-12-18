#!/bin/bash
# Apply 20261219110000, then its rollback, then check, in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_PAYMENT_DOWN_PROOF supabase/migrations/20261219110000_expense_line_payment.sql supabase/rollbacks/20261219110000_expense_line_payment_down.sql supabase/tests/expense_line_payment_down_post.sql
