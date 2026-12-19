-- Rollback of 20261219120000_ar_debtors_credit.sql. Afterwards delete version 20261219120000 from supabase_migrations.schema_migrations.
-- Credit terms and opening-customer links are removed with their columns; every change of them stays in finance_events
-- (credit.terms, customer.opening_link / relink / unlink, credit.override), so they can be re-entered. No invoice, receipt or opening item is touched.
-- Roll the app back first (an app that calls ar_debtor_overview shows its error state without the functions, the old app does not call them).

drop function if exists public.ar_debtor_overview();
drop function if exists public.ar_debtor_history(uuid, uuid);
drop function if exists public.ar_set_credit_terms(uuid, boolean, numeric, integer, text, text, text);
drop function if exists public.ar_link_opening_customer(uuid, uuid, boolean, text, text);
drop function if exists public.finance_create_invoice(uuid, numeric, date, date, text, text, text);
drop function if exists public.ar_debtor_rows();

-- finance_create_invoice exactly as it was live before 20261219120000
create function public.finance_create_invoice(p_customer uuid, p_amount numeric, p_issue date, p_due date, p_description text, p_source_ref text)
 returns finance_invoices language plpgsql security definer set search_path to 'public' as $function$
declare i public.finance_invoices;
begin
  perform public.finance_require('invoice', 'issue invoices');
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'Invoice amount must be a positive amount in baht and satang'; end if;
  if p_source_ref is not null and exists (select 1 from public.finance_invoices where source_ref = trim(p_source_ref) and status = 'open') then
    raise exception 'An open invoice already exists for %', p_source_ref using errcode = '23505'; end if;
  insert into public.finance_invoices (invoice_no, customer_id, issue_date, due_date, amount, description, source_ref)
    values (public.next_doc_no('INVOICE', coalesce(p_issue, current_date)),
            p_customer, coalesce(p_issue, current_date), coalesce(p_due, coalesce(p_issue, current_date)), p_amount,
            nullif(trim(p_description), ''), nullif(trim(p_source_ref), ''))
    returning * into i;
  perform public.finance_log('invoice', i.id, 'invoice.issue', jsonb_build_object('no', i.invoice_no, 'amount', i.amount, 'customer', i.customer_id));
  return i;
end $function$;
revoke all on function public.finance_create_invoice(uuid, numeric, date, date, text, text) from public, anon;
grant execute on function public.finance_create_invoice(uuid, numeric, date, date, text, text) to authenticated, service_role;

drop index if exists public.customers_finance_customer_uq;
alter table public.customers drop column if exists finance_customer_id;
alter table public.finance_customers
  drop constraint if exists finance_customers_credit_limit_chk,
  drop constraint if exists finance_customers_credit_days_chk,
  drop constraint if exists finance_customers_credit_status_chk,
  drop constraint if exists finance_customers_credit_note_chk,
  drop column if exists credit_allowed,
  drop column if exists credit_limit,
  drop column if exists credit_days,
  drop column if exists credit_status,
  drop column if exists credit_note,
  drop column if exists credit_updated_at,
  drop column if exists credit_updated_by;
