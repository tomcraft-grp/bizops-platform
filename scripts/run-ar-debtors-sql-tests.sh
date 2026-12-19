#!/bin/bash
# The customer-debtors / credit-terms migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" AR_DEBTORS_TESTS supabase/migrations/20261219120000_ar_debtors_credit.sql supabase/tests/ar_debtors_credit.sql
