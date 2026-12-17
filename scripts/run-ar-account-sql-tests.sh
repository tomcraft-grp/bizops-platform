#!/bin/bash
# The AR receiving-account migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" AR_ACCOUNT_TESTS supabase/migrations/20261218100000_ar_receipt_account.sql supabase/tests/ar_receipt_account.sql
