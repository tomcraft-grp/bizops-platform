#!/bin/bash
# Apply 20261218120000, then its rollback, then check, in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_ACCOUNT_DOWN_PROOF supabase/migrations/20261218120000_expense_line_account.sql supabase/rollbacks/20261218120000_expense_line_account_down.sql supabase/tests/expense_line_account_down_post.sql
