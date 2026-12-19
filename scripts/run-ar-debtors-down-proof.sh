#!/bin/bash
# Rollback proof: the debtors migration then its down file, in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" AR_DEBTORS_DOWN supabase/migrations/20261219120000_ar_debtors_credit.sql supabase/rollbacks/20261219120000_ar_debtors_credit_down.sql supabase/tests/ar_debtors_credit_down.sql
