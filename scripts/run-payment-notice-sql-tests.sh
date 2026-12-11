#!/bin/bash
# "The shop confirmed your payment" (20261212100000), tested on the live database in ONE transaction that always rolls back.
#   scripts/run-payment-notice-sql-tests.sh [applied]
set -euo pipefail
cd "$(dirname "$0")/.."
M=supabase/migrations/20261212100000_payment_verified_notice.sql
if [ "${1:-}" = applied ]; then M=""; fi
exec bash scripts/run-sql-tests.sh PAYMENT_NOTICE_TESTS $M supabase/tests/payment_verified_notice.sql
