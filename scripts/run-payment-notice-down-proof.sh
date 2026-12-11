#!/bin/bash
# Proves supabase/rollbacks/20261212100000_payment_verified_notice_down.sql in ONE transaction that always rolls back.
exec bash "$(dirname "$0")/run-sql-tests.sh" PAYMENT_NOTICE_DOWN supabase/tests/payment_verified_notice_down_pre.sql supabase/migrations/20261212100000_payment_verified_notice.sql supabase/rollbacks/20261212100000_payment_verified_notice_down.sql supabase/tests/payment_verified_notice_down_post.sql
