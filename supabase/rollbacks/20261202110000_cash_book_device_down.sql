-- Rollback of 20261202110000_cash_book_device.sql. Nothing is deleted: one balancing ADJUSTMENT per wallet takes back the net of the
-- supplier payments (and their reversals) written by devices; then the two functions are removed. The widened types stay in the history.
drop function if exists public.finance_cash_device_move(uuid, text, numeric, date, text, text, text);
drop function if exists public.finance_cash_device_reverse(text, text);
do $$ declare r record; begin
  for r in select cash_wallet_id, round(sum(case when direction = 'in' then amount else -amount end), 2) net from public.finance_cash_transactions
            where txn_type in ('SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL') group by cash_wallet_id having round(sum(case when direction = 'in' then amount else -amount end), 2) <> 0 loop
    perform public.finance_cash_apply(r.cash_wallet_id, 'ADJUSTMENT', case when r.net > 0 then 'out' else 'in' end, abs(r.net), (now() at time zone 'Asia/Bangkok')::date,
      'manual', null, null, 'ROLLBACK:20261202110000:' || r.cash_wallet_id::text, null, null, 'Rollback of 20261202110000_cash_book_device: takes back supplier payments from devices');
  end loop;
end $$;
notify pgrst, 'reload schema';
