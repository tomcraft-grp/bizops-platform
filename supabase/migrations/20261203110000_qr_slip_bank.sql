-- A slip paid with the shop's QR gets the bank account the QR pays into.
--
-- Why: the customer pays an invoice either by transfer to a bank account they pick (the slip names that account) or with the shop's QR
-- (PromptPay). A QR slip named no bank account, so once confirmed its money could not go into any bank book: live PAY-000009 (430.00) sat in
-- "Not in a bank book" (20261203100000). The owner says the QR (KASIKORN BANK) pays into a Kasikorn account not yet set up in the app.
--
-- What changes
--   * finance_submit_evidence(): when the slip comes without a bank account (the QR path), it takes the bank account linked to the QR of
--     the invoice's payment request, else to the default QR (finance_payment_accounts.bank_account_id, set in Financial accounts). Only an
--     active bank account is used; not linked = no bank account, exactly as before. A slip that names a bank account is unchanged.
--     The submit log says bank_from_qr.
--   * Nothing else: slips already sent are not rewritten; a leftover is placed from the bank book check.
--
-- To use it the owner adds the Kasikorn account (Financial accounts → bank account) and links the QR to it. Until then nothing changes.
-- Rollback: supabase/rollbacks/20261203110000_qr_slip_bank_down.sql (the function exactly as before).

create or replace function public.finance_submit_evidence(p_invoice uuid, p_file_path text, p_sha256 text, p_file_type text, p_claimed_amount numeric, p_transfer_at timestamp with time zone, p_bank text, p_ref text, p_bank_account uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.finance_invoices; e uuid; req uuid; v_policy text; v_out numeric; v_bank uuid := p_bank_account; v_from_qr boolean := false;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  select * into i from public.finance_invoices where id = p_invoice for update;
  if not found or (i.customer_id is distinct from public.finance_my_customer() and not public.finance_can('invoice')) then
    raise exception 'Invoice not found' using errcode = '42501'; end if;
  if i.status <> 'open' then raise exception 'This invoice is %', i.status; end if;
  if p_claimed_amount is null or p_claimed_amount <= 0 or p_claimed_amount <> round(p_claimed_amount, 2) then raise exception 'INVALID_AMOUNT: enter the amount in baht and satang' using errcode = '22023'; end if;   -- POLICY (clear message)
  -- POLICY: a customer paying their own invoice under the full-payment policy sends the whole outstanding amount, once. (Staff entering a slip for a customer are not bound by it.)
  if i.customer_id is not distinct from public.finance_my_customer() then
    v_policy := coalesce((select c.payment_policy from public.finance_customers c where c.id = i.customer_id), 'partial');
    if v_policy = 'full' then
      v_out := (public.finance_invoice_state_raw(p_invoice) ->> 'outstanding')::numeric;
      if v_out <= 0 then raise exception 'NOTHING_OUTSTANDING: this invoice has nothing left to pay'; end if;
      if p_claimed_amount < v_out then        -- an excess is credited to the wallet by the owner's rule: only LESS than the whole amount is refused
        raise exception 'FULL_PAYMENT_REQUIRED: this account must pay the whole outstanding amount (%) in one payment', v_out using detail = v_out::text; end if;
      if exists (select 1 from public.finance_payment_evidence where invoice_id = p_invoice and status in ('submitted', 'confirmed')) then
        raise exception 'PAYMENT_ALREADY_PENDING: a payment for this invoice is already waiting to be checked'; end if;
    end if;
  end if;
  if p_bank_account is not null and not exists (select 1 from public.finance_bank_accounts where id = p_bank_account and active) then raise exception 'BANK_NOT_AVAILABLE'; end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> auth.uid()::text or p_file_path ~ '\.\.' then raise exception 'Invalid file' using errcode = '22023'; end if;
  if (select count(*) from public.finance_payment_evidence where invoice_id = p_invoice and status = 'submitted') >= 5 then
    raise exception 'Several slips for this invoice are already waiting to be checked'; end if;
  if exists (select 1 from public.finance_payment_evidence where file_sha256 = lower(p_sha256) and status <> 'rejected')
     or exists (select 1 from public.finance_wallet_deposits where file_sha256 = lower(p_sha256) and status not in ('rejected', 'cancelled')) then
    raise exception 'This slip was already submitted' using errcode = '23505'; end if;
  if p_transfer_at is not null and p_transfer_at > now() + interval '10 minutes' then raise exception 'The transfer time is in the future'; end if;
  select id into req from public.finance_payment_requests where invoice_id = p_invoice order by created_at desc limit 1;
  -- QR: a slip sent without a bank account was paid with the shop's QR. It went into the bank account that QR is linked to (Financial accounts):
  -- the QR of the invoice's payment request, else the default QR. Not linked (or that account is closed): stays without one, as before.
  if v_bank is null then
    select a.bank_account_id into v_bank from public.finance_payment_requests r join public.finance_payment_accounts a on a.id = r.account_id where r.id = req and a.active;
    if v_bank is null then select a.bank_account_id into v_bank from public.finance_payment_accounts a where a.is_default and a.active order by a.created_at limit 1; end if;
    if v_bank is not null and not exists (select 1 from public.finance_bank_accounts where id = v_bank and active) then v_bank := null; end if;
    v_from_qr := v_bank is not null;
  end if;
  insert into public.finance_payment_evidence (invoice_id, customer_id, request_id, file_path, file_sha256, file_type, claimed_amount,
      claimed_transfer_at, claimed_bank, claimed_ref, bank_account_id)
    values (p_invoice, i.customer_id, req, p_file_path, lower(p_sha256), p_file_type, p_claimed_amount, p_transfer_at, nullif(trim(p_bank), ''), nullif(trim(p_ref), ''), v_bank)
    returning id into e;
  perform public.finance_log('evidence', e, 'evidence.submit', jsonb_build_object('invoice', p_invoice, 'claimed_amount', p_claimed_amount, 'bank_account', v_bank, 'bank_from_qr', v_from_qr));
  return e;
end $function$;
revoke execute on function public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid) from public, anon;
grant execute on function public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid) to authenticated;
