-- Undo 20261218120000_expense_line_account: the 17-argument save and the "enabled" flag go away; the app then hides the account fields.
-- Accounts already chosen stay on their lines (account_override is the same column the review sets): posting keeps using them, and the
-- next save of such a line from the sheet clears it again, as before this migration.
drop function if exists public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text);
drop function if exists public.expense_line_account_enabled();
notify pgrst, 'reload schema';
