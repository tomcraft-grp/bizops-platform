#!/bin/bash
# The ledger migration, its rollback and the proof that DIME PORT is back as it was, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" DIME_PORT_LEDGER_DOWN_PROOF supabase/migrations/20261219150000_dime_port_ledger.sql supabase/rollbacks/20261219150000_dime_port_ledger_down.sql supabase/tests/dime_port_ledger_down_post.sql
