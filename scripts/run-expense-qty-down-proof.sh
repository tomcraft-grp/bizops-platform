#!/bin/bash
# The migration, then its rollback, then the proof that the database is as before, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" EXPENSE_QTY_DOWN_PROOF supabase/migrations/20261201100000_expense_line_qty.sql supabase/rollbacks/20261201100000_expense_line_qty_down.sql supabase/tests/expense_line_qty_down_post.sql
