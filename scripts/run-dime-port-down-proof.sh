#!/bin/bash
# The migration, its rollback and the proof that nothing is left, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" DIME_PORT_DOWN_PROOF supabase/migrations/20261219100000_dime_port.sql supabase/rollbacks/20261219100000_dime_port_down.sql supabase/tests/dime_port_down_post.sql
