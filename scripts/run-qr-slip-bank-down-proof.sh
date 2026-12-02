#!/bin/bash
# Live function remembered, the migration, the rollback and the proof, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" QR_SLIP_BANK_DOWN_PROOF supabase/tests/qr_slip_bank_down_pre.sql supabase/migrations/20261203110000_qr_slip_bank.sql supabase/rollbacks/20261203110000_qr_slip_bank_down.sql supabase/tests/qr_slip_bank_down_post.sql
