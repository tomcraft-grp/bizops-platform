-- DIME PORT ledger (owner 2026-12-19): the buys, sells and dividends are entered in one table, like Excel, and saved together; an old row can be edited;
-- a fee can carry VAT. On top of 20261219100000_dime_port.sql.
--   dp_trades.amount      the value of the shares (qty × price), or the money typed when the owner knows what was spent rather than the price (Dime! sells
--                         fractions: "200 USD of NVDA"); then price = amount ÷ qty, for information, and the amount is what counts
--   dp_trades.vat_*       VAT on the fee (never on the shares themselves): rate in %, 'excl' = the fee is before VAT (VAT added on top), 'incl' = the fee
--                         typed already contains VAT (VAT taken out of it). vat_amount is computed, or typed by the owner when the broker's note differs.
--                         BUY total = amount + fee (+ VAT when excl); SELL total = amount − fee (− VAT when excl)
--   dp_revisions          the row as it was before each edit or delete (a delete is a void: the row stays, archived)
--   dp_ledger_save(rows)  every row of the table in ONE transaction: all saved, or none (the error names the row). New stocks typed in the table are
--                         created once. After all rows, no stock may go below zero shares on any day.
-- Rollback: supabase/rollbacks/20261219150000_dime_port_ledger_down.sql.

alter table public.dp_trades
  add column amount numeric(20, 6),
  add column vat_rate numeric(7, 4) not null default 0 check (vat_rate >= 0 and vat_rate <= 100),
  add column vat_mode text not null default 'excl' check (vat_mode in ('excl', 'incl')),
  add column vat_amount numeric(20, 6) not null default 0 check (vat_amount >= 0),
  add column updated_at timestamptz;
update public.dp_trades set amount = round(qty * price, 6) where amount is null;
alter table public.dp_trades alter column amount set not null, add constraint dp_trades_amount_ok check (amount >= 0);
alter table public.dp_dividends add column updated_at timestamptz;

create table public.dp_revisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  kind text not null check (kind in ('trade', 'dividend')),
  row_id uuid not null,
  action text not null check (action in ('edit', 'delete')),
  before jsonb not null,
  after jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index dp_revisions_row_idx on public.dp_revisions (row_id, created_at);
alter table public.dp_revisions enable row level security;
revoke all on public.dp_revisions from public, anon, authenticated;

-- ======================================================================================================================================= JSON shapes
create or replace function public.dp_trade_json(t public.dp_trades) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', t.id, 'stock_id', t.stock_id, 'side', t.side, 'trade_date', t.trade_date, 'qty', t.qty, 'price', t.price, 'amount', t.amount,
    'fee', t.fee, 'vat_rate', t.vat_rate, 'vat_mode', t.vat_mode, 'vat_amount', t.vat_amount,
    'currency', t.currency, 'fx_rate', t.fx_rate, 'total', t.total, 'total_thb', t.total_thb, 'reason', t.reason, 'note', t.note,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'voided_at', t.voided_at, 'void_reason', t.void_reason)
$$;
create or replace function public.dp_dividend_json(d public.dp_dividends) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'stock_id', d.stock_id, 'announce_date', d.announce_date, 'ex_date', d.ex_date, 'record_date', d.record_date,
    'pay_date', d.pay_date, 'shares', d.shares, 'per_share', d.per_share, 'gross', d.gross, 'withholding_tax', d.withholding_tax, 'other_fees', d.other_fees,
    'net', d.net, 'currency', d.currency, 'fx_rate', d.fx_rate, 'net_thb', d.net_thb, 'note', d.note, 'created_at', d.created_at, 'updated_at', d.updated_at,
    'voided_at', d.voided_at, 'void_reason', d.void_reason)
$$;

-- ======================================================================================================================================= the old one-trade call
-- Kept for an app still open on the old version: the same as before, the amount filled in, no VAT.
create or replace function public.dp_trade_add(p_stock uuid, p_side text, p_date date, p_qty text, p_price text, p_fee text, p_fx text,
                                               p_reason text default null, p_note text default null, p_key uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); s public.dp_stocks; t public.dp_trades; short jsonb;
        v_qty numeric := public.dp_num(p_qty, 'the quantity'); v_price numeric := public.dp_num(p_price, 'the price');
        v_fee numeric := coalesce(public.dp_num(p_fee, 'the fee'), 0); v_fx numeric := public.dp_num(p_fx, 'the exchange rate'); v_total numeric; v_amount numeric;
begin
  if p_key is null then raise exception 'DP_NO_KEY: the request has no key' using errcode = '22023'; end if;
  select * into t from public.dp_trades where owner_id = me and client_key = p_key;
  if found then return public.dp_trade_json(t); end if;
  select * into s from public.dp_stocks where id = p_stock and owner_id = me for update;
  if not found then raise exception 'DP_STOCK_NOT_FOUND: this stock is not in your portfolio' using errcode = '22023'; end if;
  if p_side not in ('BUY', 'SELL') then raise exception 'DP_BAD_SIDE: a trade is BUY or SELL' using errcode = '22023'; end if;
  if p_date is null then raise exception 'DP_BAD_DATE: enter the date' using errcode = '22023'; end if;
  if p_date > public.dp_today() then raise exception 'DP_FUTURE_DATE: the date cannot be after today' using errcode = '22023'; end if;
  if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 8) or v_qty > 1e10 then raise exception 'DP_BAD_QTY: the quantity must be more than 0 (up to 8 decimals)' using errcode = '22023'; end if;
  if v_price is null or v_price < 0 or v_price <> round(v_price, 6) or v_price > 1e12 then raise exception 'DP_BAD_PRICE: enter the price per share' using errcode = '22023'; end if;
  if v_fee < 0 or v_fee <> round(v_fee, 6) or v_fee > 1e12 then raise exception 'DP_BAD_FEE: the fee cannot be negative' using errcode = '22023'; end if;
  if s.currency = 'THB' then v_fx := 1; end if;
  if v_fx is null or v_fx <= 0 or v_fx <> round(v_fx, 6) or v_fx > 1e6 then raise exception 'DP_BAD_FX: enter the exchange rate to THB' using errcode = '22023'; end if;
  if p_reason is not null and length(p_reason) > 1000 then raise exception 'DP_TEXT_TOO_LONG: the reason is at most 1000 characters' using errcode = '22023'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'DP_TEXT_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  v_amount := round(v_qty * v_price, 6);
  v_total := case when p_side = 'BUY' then v_amount + v_fee else v_amount - v_fee end;
  if v_total < 0 then raise exception 'DP_FEE_TOO_HIGH: the fee is more than the sale' using errcode = '22023'; end if;
  insert into public.dp_trades (owner_id, stock_id, side, trade_date, qty, price, amount, fee, currency, fx_rate, total, total_thb, reason, note, client_key)
    values (me, s.id, p_side, p_date, v_qty, v_price, v_amount, v_fee, s.currency, v_fx, v_total, round(v_total * v_fx, 4),
            nullif(btrim(p_reason), ''), nullif(btrim(p_note), ''), p_key)
    returning * into t;
  if p_side = 'SELL' then
    short := public.dp_first_short(s.id);
    if short is not null then
      raise exception 'DP_OVERSELL: on % you would hold % shares of %; you cannot sell more than you hold', short ->> 'trade_date', short ->> 'held', s.symbol using errcode = '22023';
    end if;
  end if;
  return public.dp_trade_json(t);
end $$;

-- ======================================================================================================================================= delete = void, with the row kept
create or replace function public.dp_trade_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); t public.dp_trades; old public.dp_trades; s public.dp_stocks; short jsonb;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'DP_NEED_REASON: say why it is voided' using errcode = '22023'; end if;
  if length(p_reason) > 500 then raise exception 'DP_TEXT_TOO_LONG: the reason is at most 500 characters' using errcode = '22023'; end if;
  select * into t from public.dp_trades where id = p_id and owner_id = me;
  if not found then raise exception 'DP_TRADE_NOT_FOUND: this trade is not in your portfolio' using errcode = '22023'; end if;
  select * into s from public.dp_stocks where id = t.stock_id for update;
  select * into old from public.dp_trades where id = p_id;
  if old.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this trade is already voided' using errcode = '22023'; end if;
  update public.dp_trades set voided_at = now(), void_reason = btrim(p_reason) where id = old.id returning * into t;
  short := public.dp_first_short(s.id);
  if short is not null then
    raise exception 'DP_VOID_BREAKS_SELLS: without this buy, on % you would hold % shares of %; void the later sell first', short ->> 'trade_date', short ->> 'held', s.symbol using errcode = '22023';
  end if;
  insert into public.dp_revisions (owner_id, kind, row_id, action, before, after) values (me, 'trade', t.id, 'delete', public.dp_trade_json(old), public.dp_trade_json(t));
  return public.dp_trade_json(t);
end $$;

create or replace function public.dp_dividend_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); d public.dp_dividends; old public.dp_dividends;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'DP_NEED_REASON: say why it is voided' using errcode = '22023'; end if;
  if length(p_reason) > 500 then raise exception 'DP_TEXT_TOO_LONG: the reason is at most 500 characters' using errcode = '22023'; end if;
  select * into old from public.dp_dividends where id = p_id and owner_id = me for update;
  if not found then raise exception 'DP_DIVIDEND_NOT_FOUND: this dividend is not in your portfolio' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this dividend is already voided' using errcode = '22023'; end if;
  update public.dp_dividends set voided_at = now(), void_reason = btrim(p_reason) where id = old.id returning * into d;
  insert into public.dp_revisions (owner_id, kind, row_id, action, before, after) values (me, 'dividend', d.id, 'delete', public.dp_dividend_json(old), public.dp_dividend_json(d));
  return public.dp_dividend_json(d);
end $$;

-- ======================================================================================================================================= the ledger table
-- p_rows: [{ row, op: 'add'|'edit', id (edit), key (add), kind: 'BUY'|'SELL'|'DIVIDEND', stock_id | stock: {symbol, name, exchange, currency}, currency,
--            date, qty, price, amount, fee, vat_rate, vat_mode, vat_amount, wht, fx, note }]   numbers as text, as typed (commas removed)
-- For a trade: qty and (price or amount). For a dividend: qty = eligible shares, price = dividend per share or amount = gross; fee = other fees;
-- wht = withholding tax; no VAT. currency, when sent, must be the stock's. Returns {saved: [{row, kind, op, id}]}.
-- An error inside a row ends with " [row n]" (n = the row number sent), so the screen can point at it; nothing of the batch is kept.
create or replace function public.dp_ledger_save(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); x jsonb; i integer; v_row text; out jsonb := '[]'::jsonb; touched uuid[] := '{}'; sid uuid; short jsonb;
        v_op text; v_kind text; v_id uuid; v_key uuid; s public.dp_stocks; t public.dp_trades; d public.dp_dividends; v_old_stock uuid;
        v_sym text; v_name text; v_ex text; v_cur text; v_date date;
        v_qty numeric; v_price numeric; v_amount numeric; v_fee numeric; v_vr numeric; v_vm text; v_vat numeric; v_wht numeric; v_fx numeric; v_total numeric; v_note text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'DP_NO_ROWS: there is nothing to save' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 200 then raise exception 'DP_TOO_MANY_ROWS: at most 200 rows at a time' using errcode = '22023'; end if;
  for i in 0 .. jsonb_array_length(p_rows) - 1 loop
    x := p_rows -> i;
    v_row := coalesce(nullif(x ->> 'row', ''), (i + 1)::text);
    begin
      if jsonb_typeof(x) <> 'object' then raise exception 'DP_BAD_ROW: a row is not valid' using errcode = '22023'; end if;
      v_op := coalesce(x ->> 'op', 'add');
      v_kind := upper(coalesce(x ->> 'kind', ''));
      if v_op not in ('add', 'edit') then raise exception 'DP_BAD_ROW: a row is added or edited' using errcode = '22023'; end if;
      if v_kind not in ('BUY', 'SELL', 'DIVIDEND') then raise exception 'DP_BAD_SIDE: a row is a buy, a sell or a dividend' using errcode = '22023'; end if;

      -- the stock: one already in the portfolio, or a new one typed in the table (created once, found again by the next rows)
      if nullif(x ->> 'stock_id', '') is not null then
        begin select * into s from public.dp_stocks where id = (x ->> 'stock_id')::uuid and owner_id = me for update;
        exception when invalid_text_representation then raise exception 'DP_STOCK_NOT_FOUND: this stock is not in your portfolio' using errcode = '22023'; end;
        if not found then raise exception 'DP_STOCK_NOT_FOUND: this stock is not in your portfolio' using errcode = '22023'; end if;
      else
        if jsonb_typeof(x -> 'stock') is distinct from 'object' then raise exception 'DP_STOCK_NOT_FOUND: choose the stock' using errcode = '22023'; end if;
        v_sym := upper(btrim(coalesce(x -> 'stock' ->> 'symbol', ''))); v_name := btrim(coalesce(x -> 'stock' ->> 'name', ''));
        v_ex := upper(btrim(coalesce(x -> 'stock' ->> 'exchange', ''))); v_cur := upper(btrim(coalesce(x -> 'stock' ->> 'currency', '')));
        if v_sym !~ '^[A-Z0-9][A-Z0-9.\-]{0,14}$' then raise exception 'DP_BAD_SYMBOL: the symbol is letters and numbers, up to 15 (e.g. NVDA)' using errcode = '22023'; end if;
        if v_ex !~ '^[A-Z0-9]{2,12}$' then raise exception 'DP_BAD_EXCHANGE: choose the market (e.g. NASDAQ)' using errcode = '22023'; end if;
        select * into s from public.dp_stocks where owner_id = me and exchange = v_ex and symbol = v_sym for update;
        if not found then
          if length(v_name) not between 1 and 120 then raise exception 'DP_BAD_NAME: enter the company name' using errcode = '22023'; end if;
          if v_cur !~ '^[A-Z]{3}$' then raise exception 'DP_BAD_CURRENCY: the currency is a 3-letter code (e.g. USD)' using errcode = '22023'; end if;
          insert into public.dp_stocks (owner_id, symbol, name, exchange, currency) values (me, v_sym, v_name, v_ex, v_cur) returning * into s;
        end if;
      end if;
      v_cur := upper(btrim(coalesce(x ->> 'currency', '')));
      if v_cur <> '' and v_cur <> s.currency then
        raise exception 'DP_CURRENCY_MISMATCH: % is recorded in %; a row of it is in % too', s.symbol, s.currency, s.currency using errcode = '22023';
      end if;

      begin v_date := nullif(x ->> 'date', '')::date;
      exception when others then raise exception 'DP_BAD_DATE: enter the date' using errcode = '22023'; end;
      if v_date is null then raise exception 'DP_BAD_DATE: enter the date' using errcode = '22023'; end if;
      if v_date > public.dp_today() then
        if v_kind = 'DIVIDEND' then raise exception 'DP_NOT_PAID_YET: record a dividend once it is paid (the payment date cannot be after today)' using errcode = '22023'; end if;
        raise exception 'DP_FUTURE_DATE: the date cannot be after today' using errcode = '22023';
      end if;

      v_qty := public.dp_num(x ->> 'qty', 'the quantity'); v_price := public.dp_num(x ->> 'price', 'the price'); v_amount := public.dp_num(x ->> 'amount', 'the amount');
      v_fee := coalesce(public.dp_num(x ->> 'fee', 'the fee'), 0); v_fx := public.dp_num(x ->> 'fx', 'the exchange rate');
      v_note := nullif(btrim(coalesce(x ->> 'note', '')), '');
      if v_note is not null and length(v_note) > 1000 then raise exception 'DP_TEXT_TOO_LONG: the note is at most 1000 characters' using errcode = '22023'; end if;
      if s.currency = 'THB' then v_fx := 1; end if;
      if v_fx is null or v_fx <= 0 or v_fx <> round(v_fx, 6) or v_fx > 1e6 then raise exception 'DP_BAD_FX: enter the exchange rate to THB' using errcode = '22023'; end if;
      if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 8) or v_qty > 1e10 then
        if v_kind = 'DIVIDEND' then raise exception 'DP_BAD_QTY: the eligible shares must be more than 0' using errcode = '22023'; end if;
        raise exception 'DP_BAD_QTY: the quantity must be more than 0 (up to 8 decimals)' using errcode = '22023';
      end if;
      if v_amount is not null and (v_amount < 0 or v_amount <> round(v_amount, 6) or v_amount > 1e13) then raise exception 'DP_BAD_AMOUNT: the amount is a number of 0 or more (up to 6 decimals)' using errcode = '22023'; end if;
      if v_fee < 0 or v_fee <> round(v_fee, 6) or v_fee > 1e12 then raise exception 'DP_BAD_FEE: the fee cannot be negative' using errcode = '22023'; end if;

      if v_kind = 'DIVIDEND' then
        -- ---------------------------------------------------------------------------------------------------------------- a dividend
        if v_price is null and v_amount is not null then v_price := round(v_amount / v_qty, 8); end if;
        if v_price is null or v_price <= 0 or v_price > 1e9 then raise exception 'DP_BAD_PRICE: enter the dividend per share' using errcode = '22023'; end if;
        if v_price <> round(v_price, 8) then raise exception 'DP_BAD_PRICE: enter the dividend per share (up to 8 decimals)' using errcode = '22023'; end if;
        v_amount := coalesce(v_amount, round(v_qty * v_price, 6));
        v_wht := coalesce(public.dp_num(x ->> 'wht', 'the withholding tax'), 0);
        if v_wht < 0 or v_wht <> round(v_wht, 6) then raise exception 'DP_BAD_FEE: the tax and fees cannot be negative' using errcode = '22023'; end if;
        if v_amount - v_wht - v_fee < 0 then raise exception 'DP_FEE_TOO_HIGH: the tax and fees are more than the dividend' using errcode = '22023'; end if;
        if v_op = 'add' then
          begin v_key := nullif(x ->> 'key', '')::uuid; exception when others then v_key := null; end;
          if v_key is null then raise exception 'DP_NO_KEY: the request has no key' using errcode = '22023'; end if;
          select * into d from public.dp_dividends where owner_id = me and client_key = v_key;
          if not found then
            if exists (select 1 from public.dp_dividends where stock_id = s.id and pay_date = v_date and per_share = v_price and voided_at is null) then
              raise exception 'DP_DUPLICATE_DIVIDEND: a dividend of % per share paid on % is already recorded for %', v_price, v_date, s.symbol using errcode = '23505';
            end if;
            insert into public.dp_dividends (owner_id, stock_id, pay_date, shares, per_share, gross, withholding_tax, other_fees, net, currency, fx_rate, net_thb, note, client_key)
              values (me, s.id, v_date, v_qty, v_price, v_amount, v_wht, v_fee, v_amount - v_wht - v_fee, s.currency, v_fx, round((v_amount - v_wht - v_fee) * v_fx, 4),
                      left(v_note, 500), v_key)
              returning * into d;
          end if;
        else
          begin v_id := nullif(x ->> 'id', '')::uuid; exception when others then v_id := null; end;
          select * into d from public.dp_dividends where id = v_id and owner_id = me for update;
          if not found then
            if exists (select 1 from public.dp_trades where id = v_id and owner_id = me) then raise exception 'DP_KIND_CHANGE: a purchase or sale cannot become a dividend: delete it and add the dividend' using errcode = '22023'; end if;
            raise exception 'DP_DIVIDEND_NOT_FOUND: this dividend is not in your portfolio' using errcode = '22023';
          end if;
          if d.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this dividend is already voided' using errcode = '22023'; end if;
          if exists (select 1 from public.dp_dividends where stock_id = s.id and pay_date = v_date and per_share = v_price and voided_at is null and id <> d.id) then
            raise exception 'DP_DUPLICATE_DIVIDEND: a dividend of % per share paid on % is already recorded for %', v_price, v_date, s.symbol using errcode = '23505';
          end if;
          insert into public.dp_revisions (owner_id, kind, row_id, action, before) values (me, 'dividend', d.id, 'edit', public.dp_dividend_json(d));
          update public.dp_dividends set stock_id = s.id, pay_date = v_date, shares = v_qty, per_share = v_price, gross = v_amount, withholding_tax = v_wht, other_fees = v_fee,
                 net = v_amount - v_wht - v_fee, currency = s.currency, fx_rate = v_fx, net_thb = round((v_amount - v_wht - v_fee) * v_fx, 4), note = left(v_note, 500),
                 ex_date = case when ex_date > v_date then null else ex_date end, record_date = case when record_date > v_date then null else record_date end,
                 announce_date = case when announce_date > v_date then null else announce_date end, updated_at = now()
           where id = d.id returning * into d;
          update public.dp_revisions set after = public.dp_dividend_json(d) where id = (select id from public.dp_revisions where row_id = d.id order by created_at desc limit 1);
        end if;
        out := out || jsonb_build_object('row', v_row, 'kind', v_kind, 'op', v_op, 'id', d.id);
      else
        -- ---------------------------------------------------------------------------------------------------------------- a buy or a sell
        if v_price is null and v_amount is null then raise exception 'DP_BAD_PRICE: enter the price per share or the amount' using errcode = '22023'; end if;
        if v_price is null then v_price := round(v_amount / v_qty, 6); end if;
        if v_price < 0 or v_price > 1e12 then raise exception 'DP_BAD_PRICE: enter the price per share' using errcode = '22023'; end if;
        if v_price <> round(v_price, 6) then raise exception 'DP_BAD_PRICE: the price per share has up to 6 decimals (or type the amount)' using errcode = '22023'; end if;
        v_amount := coalesce(v_amount, round(v_qty * v_price, 6));
        v_vr := coalesce(public.dp_num(x ->> 'vat_rate', 'the VAT rate'), 0);
        v_vm := coalesce(nullif(x ->> 'vat_mode', ''), 'excl');
        if v_vr < 0 or v_vr > 100 or v_vr <> round(v_vr, 4) then raise exception 'DP_BAD_VAT: the VAT rate is 0 to 100 %%' using errcode = '22023'; end if;
        if v_vm not in ('excl', 'incl') then raise exception 'DP_BAD_VAT: VAT is added to the fee or already in it' using errcode = '22023'; end if;
        v_vat := public.dp_num(x ->> 'vat_amount', 'the VAT amount');
        if v_vat is null then v_vat := case when v_vm = 'excl' then round(v_fee * v_vr / 100, 6) else round(v_fee * v_vr / (100 + v_vr), 6) end; end if;
        if v_vat < 0 or v_vat <> round(v_vat, 6) or v_vat > 1e12 then raise exception 'DP_BAD_VAT: the VAT amount cannot be negative' using errcode = '22023'; end if;
        if v_vm = 'incl' and v_vat > v_fee then raise exception 'DP_BAD_VAT: the VAT inside the fee cannot be more than the fee' using errcode = '22023'; end if;
        v_total := case when v_kind = 'BUY' then v_amount + v_fee + (case when v_vm = 'excl' then v_vat else 0 end)
                        else v_amount - v_fee - (case when v_vm = 'excl' then v_vat else 0 end) end;
        if v_total < 0 then raise exception 'DP_FEE_TOO_HIGH: the fee is more than the sale' using errcode = '22023'; end if;
        if v_op = 'add' then
          begin v_key := nullif(x ->> 'key', '')::uuid; exception when others then v_key := null; end;
          if v_key is null then raise exception 'DP_NO_KEY: the request has no key' using errcode = '22023'; end if;
          select * into t from public.dp_trades where owner_id = me and client_key = v_key;
          if not found then
            insert into public.dp_trades (owner_id, stock_id, side, trade_date, qty, price, amount, fee, vat_rate, vat_mode, vat_amount, currency, fx_rate, total, total_thb, reason, client_key)
              values (me, s.id, v_kind, v_date, v_qty, v_price, v_amount, v_fee, v_vr, v_vm, v_vat, s.currency, v_fx, v_total, round(v_total * v_fx, 4), v_note, v_key)
              returning * into t;
          end if;
        else
          begin v_id := nullif(x ->> 'id', '')::uuid; exception when others then v_id := null; end;
          select * into t from public.dp_trades where id = v_id and owner_id = me for update;
          if not found then
            if exists (select 1 from public.dp_dividends where id = v_id and owner_id = me) then raise exception 'DP_KIND_CHANGE: a dividend cannot become a purchase or sale: delete it and add the trade' using errcode = '22023'; end if;
            raise exception 'DP_TRADE_NOT_FOUND: this trade is not in your portfolio' using errcode = '22023';
          end if;
          if t.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this trade is already voided' using errcode = '22023'; end if;
          v_old_stock := t.stock_id;
          if v_old_stock <> s.id then perform 1 from public.dp_stocks where id = v_old_stock for update; touched := touched || v_old_stock; end if;
          insert into public.dp_revisions (owner_id, kind, row_id, action, before) values (me, 'trade', t.id, 'edit', public.dp_trade_json(t));
          update public.dp_trades set stock_id = s.id, side = v_kind, trade_date = v_date, qty = v_qty, price = v_price, amount = v_amount, fee = v_fee, vat_rate = v_vr,
                 vat_mode = v_vm, vat_amount = v_vat, currency = s.currency, fx_rate = v_fx, total = v_total, total_thb = round(v_total * v_fx, 4), reason = v_note, updated_at = now()
           where id = t.id returning * into t;
          update public.dp_revisions set after = public.dp_trade_json(t) where id = (select id from public.dp_revisions where row_id = t.id order by created_at desc limit 1);
        end if;
        touched := touched || s.id;
        out := out || jsonb_build_object('row', v_row, 'kind', v_kind, 'op', v_op, 'id', t.id);
      end if;
    exception when others then
      if sqlerrm like '%[row %]' then raise; end if;
      raise exception using message = sqlerrm || ' [row ' || v_row || ']', errcode = sqlstate;
    end;
  end loop;

  -- every stock touched: never below zero shares on any day (buys of a day count before its sells)
  for sid in select distinct u from unnest(touched) u loop
    short := public.dp_first_short(sid);
    if short is not null then
      raise exception 'DP_OVERSELL: on % you would hold % shares of %; you cannot sell more than you hold', short ->> 'trade_date', short ->> 'held',
        (select symbol from public.dp_stocks where id = sid) using errcode = '22023';
    end if;
  end loop;
  return jsonb_build_object('saved', out);
end $$;

-- ======================================================================================================================================= access
revoke all on function public.dp_ledger_save(jsonb) from public, anon, authenticated;
grant execute on function public.dp_ledger_save(jsonb) to authenticated;
