#!/bin/bash
# The message-dates migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" MESSAGE_DATES_TESTS supabase/migrations/20261218110000_message_dates_dmy.sql supabase/tests/message_dates_dmy.sql
