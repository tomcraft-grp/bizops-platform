#!/bin/bash
# The migration, two receipts, the rollback and the proof, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" AR_ACCOUNT_DOWN_PROOF supabase/migrations/20261218100000_ar_receipt_account.sql supabase/tests/ar_receipt_account_down_pre.sql supabase/rollbacks/20261218100000_ar_receipt_account_down.sql supabase/tests/ar_receipt_account_down_post.sql
