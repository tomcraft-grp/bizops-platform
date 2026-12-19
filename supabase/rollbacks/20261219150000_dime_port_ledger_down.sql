-- Rollback of 20261219150000_dime_port_ledger.sql: back to the DIME PORT of 20261219100000 (one trade at a time, no edit, no VAT).
-- KEEPS the stocks, trades and dividends; LOSES the VAT of each trade, the typed amounts (the price stays), the edit history (dp_revisions) and the
-- "edited" time. A trade saved with VAT keeps its total (VAT included) but no longer shows the VAT apart. Then delete version 20261219150000 from
-- supabase_migrations.schema_migrations, and put back an app build from before the ledger (gh-pages 1697a68).
drop function if exists public.dp_ledger_save(jsonb);
-- the functions as they were (copied from 20261219100000_dime_port.sql) before the columns they no longer read go
create or replace function public.dp_trade_json(t public.dp_trades) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', t.id, 'stock_id', t.stock_id, 'side', t.side, 'trade_date', t.trade_date, 'qty', t.qty, 'price', t.price, 'fee', t.fee,
    'currency', t.currency, 'fx_rate', t.fx_rate, 'total', t.total, 'total_thb', t.total_thb, 'reason', t.reason, 'note', t.note,
    'created_at', t.created_at, 'voided_at', t.voided_at, 'void_reason', t.void_reason)
$$;

create or replace function public.dp_dividend_json(d public.dp_dividends) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'stock_id', d.stock_id, 'announce_date', d.announce_date, 'ex_date', d.ex_date, 'record_date', d.record_date,
    'pay_date', d.pay_date, 'shares', d.shares, 'per_share', d.per_share, 'gross', d.gross, 'withholding_tax', d.withholding_tax, 'other_fees', d.other_fees,
    'net', d.net, 'currency', d.currency, 'fx_rate', d.fx_rate, 'net_thb', d.net_thb, 'note', d.note, 'created_at', d.created_at,
    'voided_at', d.voided_at, 'void_reason', d.void_reason)
$$;

create or replace function public.dp_trade_add(p_stock uuid, p_side text, p_date date, p_qty text, p_price text, p_fee text, p_fx text,
                                               p_reason text default null, p_note text default null, p_key uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); s public.dp_stocks; t public.dp_trades; short jsonb;
        v_qty numeric := public.dp_num(p_qty, 'the quantity'); v_price numeric := public.dp_num(p_price, 'the price');
        v_fee numeric := coalesce(public.dp_num(p_fee, 'the fee'), 0); v_fx numeric := public.dp_num(p_fx, 'the exchange rate'); v_total numeric;
begin
  if p_key is null then raise exception 'DP_NO_KEY: the request has no key' using errcode = '22023'; end if;
  select * into t from public.dp_trades where owner_id = me and client_key = p_key;
  if found then return public.dp_trade_json(t); end if;                          -- a second tap or a retry: the same trade
  select * into s from public.dp_stocks where id = p_stock and owner_id = me for update;   -- one trade of a stock at a time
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
  v_total := case when p_side = 'BUY' then v_qty * v_price + v_fee else v_qty * v_price - v_fee end;
  if v_total < 0 then raise exception 'DP_FEE_TOO_HIGH: the fee is more than the sale' using errcode = '22023'; end if;
  insert into public.dp_trades (owner_id, stock_id, side, trade_date, qty, price, fee, currency, fx_rate, total, total_thb, reason, note, client_key)
    values (me, s.id, p_side, p_date, v_qty, v_price, v_fee, s.currency, v_fx, round(v_total, 6), round(v_total * v_fx, 4),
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

create or replace function public.dp_trade_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); t public.dp_trades; s public.dp_stocks; short jsonb;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'DP_NEED_REASON: say why it is voided' using errcode = '22023'; end if;
  if length(p_reason) > 500 then raise exception 'DP_TEXT_TOO_LONG: the reason is at most 500 characters' using errcode = '22023'; end if;
  select * into t from public.dp_trades where id = p_id and owner_id = me;
  if not found then raise exception 'DP_TRADE_NOT_FOUND: this trade is not in your portfolio' using errcode = '22023'; end if;
  select * into s from public.dp_stocks where id = t.stock_id for update;
  select * into t from public.dp_trades where id = p_id;                         -- again, under the lock of the stock
  if t.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this trade is already voided' using errcode = '22023'; end if;
  update public.dp_trades set voided_at = now(), void_reason = btrim(p_reason) where id = t.id returning * into t;
  short := public.dp_first_short(s.id);
  if short is not null then
    raise exception 'DP_VOID_BREAKS_SELLS: without this buy, on % you would hold % shares of %; void the later sell first', short ->> 'trade_date', short ->> 'held', s.symbol using errcode = '22023';
  end if;
  return public.dp_trade_json(t);
end $$;

create or replace function public.dp_dividend_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); d public.dp_dividends;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'DP_NEED_REASON: say why it is voided' using errcode = '22023'; end if;
  if length(p_reason) > 500 then raise exception 'DP_TEXT_TOO_LONG: the reason is at most 500 characters' using errcode = '22023'; end if;
  select * into d from public.dp_dividends where id = p_id and owner_id = me for update;
  if not found then raise exception 'DP_DIVIDEND_NOT_FOUND: this dividend is not in your portfolio' using errcode = '22023'; end if;
  if d.voided_at is not null then raise exception 'DP_ALREADY_VOIDED: this dividend is already voided' using errcode = '22023'; end if;
  update public.dp_dividends set voided_at = now(), void_reason = btrim(p_reason) where id = d.id returning * into d;
  return public.dp_dividend_json(d);
end $$;

drop table if exists public.dp_revisions;
alter table public.dp_dividends drop column if exists updated_at;
alter table public.dp_trades drop constraint if exists dp_trades_amount_ok;
alter table public.dp_trades drop column if exists amount, drop column if exists vat_rate, drop column if exists vat_mode, drop column if exists vat_amount, drop column if exists updated_at;
