-- Undo 20261219110000_expense_line_payment: the 18-argument save, expense_set_bill and the "enabled" flag go away; the app then hides
-- the by-line payment and saves with the 17-argument save again.
-- Money is not touched: each line keeps its own payment method, bank account and cash wallet, and anything posted stays in the bank and
-- cash books exactly as posted (reverse it with expense_reverse if needed, as always).
-- expense_claims.bill_id is KEPT on purpose: it only says which lines were typed as one bill. Without the column the sheet groups lines by
-- their header again, so a bill whose lines were paid from different accounts would show as several bills (display only). Older apps
-- never read it. To remove it as well, run the commented lines at the end.
drop function if exists public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text, uuid);
drop function if exists public.expense_set_bill(uuid[], uuid);
drop function if exists public.expense_line_payment_enabled();
-- drop index if exists public.expense_claims_bill_idx;
-- alter table public.expense_claims drop column if exists bill_id;
notify pgrst, 'reload schema';
