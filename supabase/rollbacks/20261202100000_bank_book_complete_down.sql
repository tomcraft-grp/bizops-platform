-- Rollback of 20261202100000_bank_book_complete.sql.
-- The bank book is append-only, so nothing is deleted: for each bank account, ONE balancing ADJUSTMENT takes back the net of every
-- movement this migration's code wrote (customer money from the queue, device movements and their reversals). The balances are then
-- what they were without it; the history keeps both. The widened movement types stay (rows of those types remain in the history).
-- The trigger and the new functions are removed: from then on only expenses, openings and adjustments move the book, as before.
drop trigger if exists finance_gl_queue_bank on public.finance_gl_queue;
drop function if exists public.finance_gl_queue_bank_trg();
drop function if exists public.finance_bank_from_queue(public.finance_gl_queue);
drop function if exists public.finance_bank_device_move(uuid, text, numeric, date, text, text, text);
drop function if exists public.finance_bank_device_reverse(text, text);
drop function if exists public.finance_bank_book_check();

do $$ declare r record; begin
  for r in select bank_account_id, round(sum(case when direction = 'in' then amount else -amount end), 2) net
             from public.finance_bank_transactions
            where txn_type in ('RECEIPT', 'RECEIPT_REVERSAL', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL', 'POS_RECEIPT', 'POS_RECEIPT_REVERSAL')
            group by bank_account_id having round(sum(case when direction = 'in' then amount else -amount end), 2) <> 0 loop
    perform public.finance_bank_apply(r.bank_account_id, 'ADJUSTMENT', case when r.net > 0 then 'out' else 'in' end, abs(r.net), (now() at time zone 'Asia/Bangkok')::date,
      'manual', null, null, 'ROLLBACK:20261202100000:' || r.bank_account_id::text, null, null, 'Rollback of 20261202100000_bank_book_complete: takes back customer money and device movements');
  end loop;
end $$;

notify pgrst, 'reload schema';
