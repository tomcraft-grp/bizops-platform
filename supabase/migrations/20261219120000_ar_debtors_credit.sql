-- Customer debtors in ONE list, and credit terms per customer.
--
-- Before: the Receivables page summed only the orders kept on the device, so the real debts were invisible. Two ledgers hold them:
--   * opening balances carried forward from the old workbook: public.customers + ar_open_items (+ ar_receipts against them)
--   * the central ledger: finance_customers + finance_invoices (+ finance_receipts / finance_allocations), online-shop and store invoices
-- and nothing said whether a customer may buy on credit (only the device's local customers had a credit limit).
--
-- This migration (additive; no existing row is changed, no amount is copied from one ledger into the other):
--   1. credit terms on the central customer (finance_customers): allowed yes/no, limit (empty = no limit), payment days, active/suspended, internal note
--   2. an opening-balance customer can be linked to ONE central customer (customers.finance_customer_id), so the same person is one debtor
--   3. ar_debtor_overview(): one row per debtor from both ledgers (a linked pair is one row; each document is counted once, in its own ledger)
--   4. ar_debtor_history(): the account statement of one debtor (opening items, invoices, payments; voided/cancelled shown, not counted)
--   5. ar_set_credit_terms() (finance manager, reason required, logged) and ar_link_opening_customer() (logged)
--   6. finance_create_invoice() checks the credit terms when the invoice gives the customer time to pay (due date after the issue date):
--      not allowed / suspended / over the limit is refused, unless a finance manager approves it with a reason (logged as credit.override).
--      An invoice due on its issue date (pay now) is not a credit sale and is not checked. Online-shop invoices are made elsewhere and are untouched.

-- ---------------------------------------------------------------------------------------------- 1. credit terms
alter table public.finance_customers
  add column credit_allowed    boolean not null default false,
  add column credit_limit      numeric(14, 2),
  add column credit_days       integer not null default 0,
  add column credit_status     text not null default 'active',
  add column credit_note       text,
  add column credit_updated_at timestamptz,
  add column credit_updated_by uuid references auth.users (id) on delete set null;
alter table public.finance_customers
  add constraint finance_customers_credit_limit_chk check (credit_limit is null or (credit_limit >= 0 and credit_limit = round(credit_limit, 2))),
  add constraint finance_customers_credit_days_chk check (credit_days between 0 and 365),
  add constraint finance_customers_credit_status_chk check (credit_status in ('active', 'suspended')),
  add constraint finance_customers_credit_note_chk check (credit_note is null or length(credit_note) <= 1000);
comment on column public.finance_customers.credit_allowed is 'May buy on credit (an invoice with time to pay). Changed only by ar_set_credit_terms (finance manager, logged).';
comment on column public.finance_customers.credit_limit is 'Most the customer may owe in total (opening balance + open invoices). NULL = no limit.';

-- ---------------------------------------------------------------------------------------------- 2. opening customer -> central customer
alter table public.customers add column finance_customer_id uuid references public.finance_customers (id) on delete restrict;
create unique index customers_finance_customer_uq on public.customers (finance_customer_id) where finance_customer_id is not null;
comment on column public.customers.finance_customer_id is 'The central customer this opening-balance customer is. Set only by ar_link_opening_customer (logged).';

-- ---------------------------------------------------------------------------------------------- 3. the debtor rows (internal)
-- One row per central customer (with its linked opening customer, if any) and one per opening customer not linked yet.
-- Central: invoices that are not cancelled; paid = active allocations of posted receipts; owing = amount - paid (never below 0).
-- Opening: ar_open_item_status (outstanding at import - posted receipts). Age counts from the document date (opening items have no due date).
create or replace function public.ar_debtor_rows()
returns table (
  key text, finance_customer_id uuid, opening_customer_id uuid, code text, opening_code text, name text, phone text, has_line boolean, kind text,
  credit_allowed boolean, credit_limit numeric, credit_days integer, credit_status text, credit_note text, credit_updated_at timestamptz,
  opening_balance numeric, opening_received numeric, opening_left numeric, opening_items integer,
  credit_sales numeric, central_paid numeric, central_outstanding numeric, confirmed_pending numeric, open_invoices integer, overdue numeric,
  outstanding numeric, payments numeric, available_credit numeric, over_limit boolean,
  age_0_30 numeric, age_31_60 numeric, age_61_90 numeric, age_90_plus numeric, age_unknown numeric,
  oldest_open_date date, last_payment_date date, last_activity_date date)
language sql stable security definer set search_path = public as $$
with inv as (
  select i.customer_id, i.issue_date, i.due_date, i.amount, i.created_at,
         coalesce((select sum(a.amount) from public.finance_allocations a join public.finance_receipts r on r.id = a.receipt_id
                    where a.invoice_id = i.id and a.active and r.status = 'posted'), 0) as paid,
         coalesce((select sum(e.confirmed_amount) from public.finance_payment_evidence e where e.invoice_id = i.id and e.status = 'confirmed'), 0) as pending
    from public.finance_invoices i where i.status = 'open'
), inv2 as (
  select inv.*, greatest(inv.amount - inv.paid, 0) as owing, current_date - inv.issue_date as age from inv
), cent as (
  select customer_id,
         sum(amount) as credit_sales, sum(paid) as paid, sum(owing) as owing, sum(pending) as pending,
         count(*) filter (where owing > 0) as open_n,
         coalesce(sum(owing) filter (where owing > 0 and due_date < current_date), 0) as overdue,
         coalesce(sum(owing) filter (where age <= 30), 0) as a1, coalesce(sum(owing) filter (where age between 31 and 60), 0) as a2,
         coalesce(sum(owing) filter (where age between 61 and 90), 0) as a3, coalesce(sum(owing) filter (where age > 90), 0) as a4,
         min(issue_date) filter (where owing > 0) as oldest, max(issue_date) as last_doc
    from inv2 group by customer_id
), cpay as (
  select customer_id, max((received_at at time zone 'Asia/Bangkok')::date) as last_pay from public.finance_receipts where status = 'posted' group by customer_id
), op as (
  select s.customer_id,
         sum(s.outstanding_amount) as bal, sum(s.received_amount) as rec, sum(s.balance_amount) as left_, count(*) filter (where s.balance_amount > 0) as items,
         coalesce(sum(s.balance_amount) filter (where s.age_days <= 30), 0) as a1, coalesce(sum(s.balance_amount) filter (where s.age_days between 31 and 60), 0) as a2,
         coalesce(sum(s.balance_amount) filter (where s.age_days between 61 and 90), 0) as a3, coalesce(sum(s.balance_amount) filter (where s.age_days > 90), 0) as a4,
         coalesce(sum(s.balance_amount) filter (where s.age_days is null), 0) as a0,
         min(s.doc_date) filter (where s.balance_amount > 0) as oldest, max(s.doc_date) as last_doc
    from public.ar_open_item_status s group by s.customer_id
), opay as (
  select customer_id, max(received_date) as last_pay from public.ar_receipts where status = 'posted' group by customer_id
), base as (
  select 'fc:' || fc.id as key, fc.id as fcid, oc.id as ocid, fc.code, oc.customer_code as opening_code, fc.name,
         coalesce(fc.phone, public.finance_norm_phone(p.phone)) as phone, fc.profile_id is not null as has_line,
         case when fc.profile_id is not null then 'line_member' else 'store' end as kind,
         fc.credit_allowed, fc.credit_limit, fc.credit_days, fc.credit_status, fc.credit_note, fc.credit_updated_at
    from public.finance_customers fc
    left join public.customers oc on oc.finance_customer_id = fc.id
    left join public.profiles p on p.id = fc.profile_id
  union all
  select 'op:' || oc.id, null, oc.id, oc.customer_code, oc.customer_code, oc.name, null, false, 'opening',
         false, null, 0, null, null, null
    from public.customers oc where oc.finance_customer_id is null
)
select b.key, b.fcid, b.ocid, b.code, b.opening_code, b.name, b.phone, b.has_line, b.kind,
       b.credit_allowed, b.credit_limit, b.credit_days, b.credit_status, b.credit_note, b.credit_updated_at,
       coalesce(op.bal, 0), coalesce(op.rec, 0), coalesce(op.left_, 0), coalesce(op.items, 0)::integer,
       coalesce(c.credit_sales, 0), coalesce(c.paid, 0), coalesce(c.owing, 0), coalesce(c.pending, 0), coalesce(c.open_n, 0)::integer, coalesce(c.overdue, 0),
       coalesce(op.left_, 0) + coalesce(c.owing, 0) as outstanding,
       coalesce(op.rec, 0) + coalesce(c.paid, 0) as payments,
       case when b.credit_allowed and b.credit_limit is not null then b.credit_limit - (coalesce(op.left_, 0) + coalesce(c.owing, 0)) end,
       coalesce(b.credit_allowed and b.credit_limit is not null and coalesce(op.left_, 0) + coalesce(c.owing, 0) > b.credit_limit, false),
       coalesce(op.a1, 0) + coalesce(c.a1, 0), coalesce(op.a2, 0) + coalesce(c.a2, 0), coalesce(op.a3, 0) + coalesce(c.a3, 0), coalesce(op.a4, 0) + coalesce(c.a4, 0), coalesce(op.a0, 0),
       least(op.oldest, c.oldest),
       greatest(opay.last_pay, cpay.last_pay),
       greatest(op.last_doc, c.last_doc, opay.last_pay, cpay.last_pay)
  from base b
  left join cent c on c.customer_id = b.fcid
  left join cpay on cpay.customer_id = b.fcid
  left join op on op.customer_id = b.ocid
  left join opay on opay.customer_id = b.ocid
$$;
revoke all on function public.ar_debtor_rows() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------- 4. read: the list and one statement
create or replace function public.ar_debtor_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.finance_require('view', 'see customer receivables');
  return coalesce((select jsonb_agg(to_jsonb(d) order by d.outstanding desc, d.name, d.key) from public.ar_debtor_rows() d), '[]'::jsonb);
end $$;

-- Lines: kind opening | opening_receipt | opening_receipt_voided | invoice | invoice_cancelled | payment | payment_reversed.
-- debit/credit count toward the balance; *_voided / *_cancelled / *_reversed lines carry their amount in "info" only.
-- Sum(debit - credit) = the debtor's outstanding (opening left + what the open invoices still owe).
create or replace function public.ar_debtor_history(p_customer uuid, p_opening uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_open uuid := p_opening;
begin
  perform public.finance_require('view', 'see customer receivables');
  if p_customer is null and p_opening is null then raise exception 'NOT_FOUND: customer'; end if;
  if p_customer is not null then
    if not exists (select 1 from public.finance_customers where id = p_customer) then raise exception 'NOT_FOUND: customer'; end if;
    v_open := (select id from public.customers where finance_customer_id = p_customer);
  elsif not exists (select 1 from public.customers where id = p_opening) then raise exception 'NOT_FOUND: customer';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.date nulls first, x.sort, x.ref) from (
      select s.doc_date as date, 1 as sort, 'opening' as kind, coalesce('#' || s.register_no, s.source_ref) as ref,
             s.business_line || coalesce(' · ' || s.source_sheet || ' row ' || s.source_row, '') as description, s.outstanding_amount as debit, 0::numeric as credit, null::numeric as info, null::text as method
        from public.ar_open_item_status s where s.customer_id = v_open
      union all
      select r.received_date, 3, case when r.status = 'posted' then 'opening_receipt' else 'opening_receipt_voided' end, r.receipt_no,
             coalesce(nullif(r.reference, ''), r.note, ''), 0, case when r.status = 'posted' then r.amount else 0 end, case when r.status = 'posted' then null else r.amount end, r.method
        from public.ar_receipts r where r.customer_id = v_open
      union all
      select i.issue_date, 2, case when i.status = 'cancelled' then 'invoice_cancelled' else 'invoice' end, i.invoice_no,
             coalesce(i.description, i.source_ref, ''), case when i.status = 'cancelled' then 0 else i.amount end, 0, case when i.status = 'cancelled' then i.amount end, null
        from public.finance_invoices i where p_customer is not null and i.customer_id = p_customer
      union all
      select (r.received_at at time zone 'Asia/Bangkok')::date, 3, case when r.status = 'posted' then 'payment' else 'payment_reversed' end, r.receipt_no,
             coalesce(r.bank_trans_ref, ''), 0, case when r.status = 'posted' then a.amt else 0 end, case when r.status = 'posted' then null else a.amt end, r.method
        from public.finance_receipts r
        join (select a.receipt_id, sum(a.amount) filter (where a.active) as amt_active, sum(a.amount) as amt_all from public.finance_allocations a
                join public.finance_invoices i on i.id = a.invoice_id where p_customer is not null and i.customer_id = p_customer and i.status = 'open' group by a.receipt_id) a0 on a0.receipt_id = r.id
        cross join lateral (select case when r.status = 'posted' then coalesce(a0.amt_active, 0) else a0.amt_all end as amt) a
       where r.status = 'reversed' or a.amt > 0
    ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------- 5. write: credit terms, opening link
create or replace function public.ar_set_credit_terms(p_customer uuid, p_allowed boolean, p_limit numeric, p_days integer, p_status text, p_note text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.finance_customers; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.finance_require('manage', 'change credit terms');
  select * into c from public.finance_customers where id = p_customer for update;
  if not found then raise exception 'NOT_FOUND: customer'; end if;
  if p_allowed is null then raise exception 'INVALID_CREDIT: say whether the customer may buy on credit'; end if;
  if p_limit is not null and (p_limit < 0 or p_limit <> round(p_limit, 2)) then raise exception 'INVALID_CREDIT_LIMIT: the credit limit must be 0 or more, in baht and satang'; end if;
  if p_days is null or p_days < 0 or p_days > 365 then raise exception 'INVALID_CREDIT_DAYS: payment terms are 0 to 365 days'; end if;
  if coalesce(p_status, '') not in ('active', 'suspended') then raise exception 'INVALID_CREDIT_STATUS: active or suspended'; end if;
  if v_note is not null and length(v_note) > 1000 then raise exception 'NOTE_TOO_LONG: 1000 characters at most'; end if;
  if (c.credit_allowed, c.credit_limit, c.credit_days, c.credit_status, c.credit_note) is not distinct from (p_allowed, p_limit, p_days, p_status, v_note) then
    return (select to_jsonb(d) from public.ar_debtor_rows() d where d.finance_customer_id = p_customer);
  end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED: say why the credit terms change (at least 3 characters)'; end if;
  update public.finance_customers set credit_allowed = p_allowed, credit_limit = p_limit, credit_days = p_days, credit_status = p_status, credit_note = v_note,
         credit_updated_at = now(), credit_updated_by = auth.uid()
   where id = p_customer;
  perform public.finance_log('customer', p_customer, 'credit.terms', jsonb_build_object(
    'before', jsonb_build_object('allowed', c.credit_allowed, 'limit', c.credit_limit, 'days', c.credit_days, 'status', c.credit_status, 'note', c.credit_note),
    'after', jsonb_build_object('allowed', p_allowed, 'limit', p_limit, 'days', p_days, 'status', p_status, 'note', v_note),
    'reason', v_reason));
  return (select to_jsonb(d) from public.ar_debtor_rows() d where d.finance_customer_id = p_customer);
end $$;

-- p_customer: link to this central customer. p_create: make a new central customer from the opening customer (code = the opening code when free).
-- Neither: unlink. Changing or removing an existing link needs a reason. Documents never move: the link only says they belong to one person.
create or replace function public.ar_link_opening_customer(p_opening uuid, p_customer uuid, p_create boolean default false, p_phone text default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare oc public.customers; fc public.finance_customers; v_reason text := btrim(coalesce(p_reason, '')); v_phone text; v_code text; v_other text;
begin
  perform public.finance_require('invoice', 'link customers');
  select * into oc from public.customers where id = p_opening for update;
  if not found then raise exception 'NOT_FOUND: opening-balance customer'; end if;
  if p_customer is not null and coalesce(p_create, false) then raise exception 'CHOOSE_ONE: choose an existing customer or create one'; end if;
  if p_customer is null and not coalesce(p_create, false) then                       -- unlink
    if oc.finance_customer_id is null then return (select to_jsonb(d) from public.ar_debtor_rows() d where d.opening_customer_id = p_opening); end if;
    if length(v_reason) < 3 then raise exception 'REASON_REQUIRED: say why the link is removed (at least 3 characters)'; end if;
    update public.customers set finance_customer_id = null, updated_at = now() where id = p_opening;
    perform public.finance_log('customer', oc.finance_customer_id, 'customer.opening_unlink', jsonb_build_object('opening_id', oc.id, 'opening_code', oc.customer_code, 'reason', v_reason));
    return (select to_jsonb(d) from public.ar_debtor_rows() d where d.opening_customer_id = p_opening);
  end if;
  if oc.finance_customer_id is not null and length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: this customer is already linked; say why the link changes (at least 3 characters)'; end if;
  if coalesce(p_create, false) then
    v_phone := public.finance_norm_phone(p_phone);
    if v_phone is not null and v_phone !~ '^0[0-9]{8,9}$' then raise exception 'INVALID_PHONE: enter a Thai phone number (9 or 10 digits)'; end if;
    if v_phone is not null then
      select c2.name || ' (' || c2.code || ')' into v_other from public.finance_customers c2 left join public.profiles p on p.id = c2.profile_id
       where c2.phone = v_phone or public.finance_norm_phone(p.phone) = v_phone limit 1;
      if found then raise exception 'PHONE_TAKEN: % already has this phone number; choose that customer instead', v_other using errcode = '23505'; end if;
    end if;
    v_code := left(oc.customer_code, 40);
    if exists (select 1 from public.finance_customers where code = v_code) then
      loop
        v_code := 'ST' || lpad(nextval('public.finance_customer_code_seq')::text, 5, '0');
        exit when not exists (select 1 from public.finance_customers where code = v_code);
      end loop;
    end if;
    insert into public.finance_customers (code, name, phone) values (v_code, left(oc.name, 200), v_phone) returning * into fc;
    perform public.finance_log('customer', fc.id, 'customer.create', jsonb_build_object('code', fc.code, 'name', fc.name, 'phone', fc.phone, 'from_opening', oc.customer_code));
  else
    select * into fc from public.finance_customers where id = p_customer;
    if not found then raise exception 'NOT_FOUND: customer'; end if;
    select customer_code || ' ' || name into v_other from public.customers where finance_customer_id = fc.id and id <> oc.id;
    if found then raise exception 'LINK_TAKEN: % is already linked to the opening-balance customer %', fc.name, v_other using errcode = '23505'; end if;
  end if;
  if oc.finance_customer_id is not distinct from fc.id then return (select to_jsonb(d) from public.ar_debtor_rows() d where d.finance_customer_id = fc.id); end if;
  update public.customers set finance_customer_id = fc.id, updated_at = now() where id = oc.id;
  perform public.finance_log('customer', fc.id, case when oc.finance_customer_id is null then 'customer.opening_link' else 'customer.opening_relink' end,
    jsonb_build_object('opening_id', oc.id, 'opening_code', oc.customer_code, 'opening_name', oc.name, 'previous_customer', oc.finance_customer_id, 'reason', nullif(v_reason, '')));
  return (select to_jsonb(d) from public.ar_debtor_rows() d where d.finance_customer_id = fc.id);
end $$;

-- ---------------------------------------------------------------------------------------------- 6. credit check on staff invoices
-- Same body as before (20261114190000), plus: the customer must exist, and an invoice with time to pay (due after issue) is a credit sale that must fit
-- the customer's credit terms. A finance manager may approve one outside the terms with a reason (p_credit_override), which is logged.
drop function public.finance_create_invoice(uuid, numeric, date, date, text, text);
create function public.finance_create_invoice(p_customer uuid, p_amount numeric, p_issue date, p_due date, p_description text, p_source_ref text, p_credit_override text default null)
returns public.finance_invoices language plpgsql security definer set search_path = public as $$
declare i public.finance_invoices; v_issue date := coalesce(p_issue, current_date); v_due date := coalesce(p_due, coalesce(p_issue, current_date));
        d record; v_problem text; v_override text := nullif(btrim(coalesce(p_credit_override, '')), '');
begin
  perform public.finance_require('invoice', 'issue invoices');
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'Invoice amount must be a positive amount in baht and satang'; end if;
  if not exists (select 1 from public.finance_customers where id = p_customer) then raise exception 'NOT_FOUND: customer'; end if;
  if p_source_ref is not null and exists (select 1 from public.finance_invoices where source_ref = trim(p_source_ref) and status = 'open') then
    raise exception 'An open invoice already exists for %', p_source_ref using errcode = '23505'; end if;
  if v_due > v_issue then
    perform pg_advisory_xact_lock(hashtext('ar_credit'), hashtext(p_customer::text));     -- two invoices at once cannot both use the last of the limit
    select * into d from public.ar_debtor_rows() r where r.finance_customer_id = p_customer;
    v_problem := case
      when not d.credit_allowed then format('CREDIT_NOT_ALLOWED: %s may not buy on credit; issue the invoice due today (pay now) or change the credit terms', d.name)
      when d.credit_status = 'suspended' then format('CREDIT_SUSPENDED: credit for %s is suspended', d.name)
      when d.credit_limit is not null and d.outstanding + p_amount > d.credit_limit then
        format('CREDIT_LIMIT: %s owes %s; with %s it would be %s, over the credit limit of %s', d.name, d.outstanding, p_amount, d.outstanding + p_amount, d.credit_limit)
    end;
    if v_problem is not null then
      if v_override is null then raise exception using message = v_problem; end if;
      if not public.finance_can('manage') then raise exception 'CREDIT_OVERRIDE_DENIED: only a finance manager can approve a sale outside the credit terms'; end if;
      if length(v_override) < 5 then raise exception 'REASON_REQUIRED: say why this sale is allowed outside the credit terms (at least 5 characters)'; end if;
    end if;
  end if;
  insert into public.finance_invoices (invoice_no, customer_id, issue_date, due_date, amount, description, source_ref)
    values (public.next_doc_no('INVOICE', v_issue), p_customer, v_issue, v_due, p_amount, nullif(trim(p_description), ''), nullif(trim(p_source_ref), ''))
    returning * into i;
  perform public.finance_log('invoice', i.id, 'invoice.issue', jsonb_build_object('no', i.invoice_no, 'amount', i.amount, 'customer', i.customer_id, 'credit', v_due > v_issue));
  if v_problem is not null then
    perform public.finance_log('customer', p_customer, 'credit.override', jsonb_build_object('invoice', i.invoice_no, 'amount', i.amount, 'owed_before', d.outstanding,
      'limit', d.credit_limit, 'allowed', d.credit_allowed, 'status', d.credit_status, 'problem', v_problem, 'reason', v_override));
  end if;
  return i;
end $$;

-- ---------------------------------------------------------------------------------------------- grants
revoke all on function public.ar_debtor_overview() from public, anon;
revoke all on function public.ar_debtor_history(uuid, uuid) from public, anon;
revoke all on function public.ar_set_credit_terms(uuid, boolean, numeric, integer, text, text, text) from public, anon;
revoke all on function public.ar_link_opening_customer(uuid, uuid, boolean, text, text) from public, anon;
revoke all on function public.finance_create_invoice(uuid, numeric, date, date, text, text, text) from public, anon;
grant execute on function public.ar_debtor_overview() to authenticated;
grant execute on function public.ar_debtor_history(uuid, uuid) to authenticated;
grant execute on function public.ar_set_credit_terms(uuid, boolean, numeric, integer, text, text, text) to authenticated;
grant execute on function public.ar_link_opening_customer(uuid, uuid, boolean, text, text) to authenticated;
grant execute on function public.finance_create_invoice(uuid, numeric, date, date, text, text, text) to authenticated, service_role;
