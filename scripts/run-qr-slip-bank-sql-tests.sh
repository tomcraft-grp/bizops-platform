#!/bin/bash
# The QR slip bank migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" QR_SLIP_BANK_TESTS supabase/migrations/20261203110000_qr_slip_bank.sql supabase/tests/qr_slip_bank.sql
