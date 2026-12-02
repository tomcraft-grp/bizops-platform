-- Rollback of 20261203110000_qr_slip_bank.sql: finance_submit_evidence exactly as it was live on 2026-12-02 (read from the database).
-- Slips already sent keep the bank account they were given (it is the account the QR pays into).
CREATE OR REPLACE FUNCTION public.finance_submit_evidence(p_invoice uuid, p_file_path text, p_sha256 text, p_file_type text, p_claimed_amount numeric, p_transfer_at timestamp with time zone, p_bank text, p_ref text, p_bank_account uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.finance_invoices; e uuid; req uuid; v_policy text; v_out numeric;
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
  insert into public.finance_payment_evidence (invoice_id, customer_id, request_id, file_path, file_sha256, file_type, claimed_amount,
      claimed_transfer_at, claimed_bank, claimed_ref, bank_account_id)
    values (p_invoice, i.customer_id, req, p_file_path, lower(p_sha256), p_file_type, p_claimed_amount, p_transfer_at, nullif(trim(p_bank), ''), nullif(trim(p_ref), ''), p_bank_account)
    returning id into e;
  perform public.finance_log('evidence', e, 'evidence.submit', jsonb_build_object('invoice', p_invoice, 'claimed_amount', p_claimed_amount, 'bank_account', p_bank_account));
  return e;
end $function$;
revoke execute on function public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid) from public, anon;
grant execute on function public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid) to authenticated;
