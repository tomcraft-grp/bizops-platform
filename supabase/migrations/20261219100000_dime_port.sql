-- DIME PORT (owner 2026-12-18): a personal stock portfolio inside the back office. The owner records every buy, sell and dividend by hand; the app works out
-- holdings, FIFO cost, realized / unrealized profit and returns (src/dimeport/calc.ts, docs/dime-port.md). Prices change only when the owner refreshes them.
--   dp_stocks      one stock of one owner (symbol + exchange + trading currency)
--   dp_trades      every BUY / SELL, never edited: a mistake is voided (kept, with the reason) and recorded again
--   dp_dividends   every dividend actually received (payment date not in the future), never edited, voided like trades; the same stock + payment day +
--                  amount per share can be recorded once (a second copy is refused)
--   dp_refreshes   each REFRESH PRICE: who asked for which stocks, how many got a price, which did not (success / partial / failed)
--   dp_prices      the prices a refresh brought (history kept; the newest one per stock is "the current price")
--   dp_fx_rates    the THB rate of a currency a refresh brought (to value foreign holdings in baht today)
--   dp_snapshots   the portfolio totals of one day, saved after a successful refresh (one row per owner and day, the last refresh of the day wins)
-- Phase 1 (this migration): prices are typed by the owner (provider 'manual'). Phase 2 adds a market-data provider through the same dp_prices_save.
-- Separate from the business books: no table here is read by accounting, finance or reports, and nothing is written to the shared activity log
-- (it is a person's private money). Who: an active SUPER_ADMIN (two-step sign-in is enforced for them by the PostgREST pre-request), and each owner sees
-- only their own rows. Every read and write goes through the functions below (RLS on, no table grants).
-- Rollback: supabase/rollbacks/20261219100000_dime_port_down.sql.

-- ======================================================================================================================================= tables
create table public.dp_stocks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  symbol text not null check (symbol ~ '^[A-Z0-9][A-Z0-9.\-]{0,14}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  exchange text not null check (exchange ~ '^[A-Z0-9]{2,12}$'),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, exchange, symbol)
);

create table public.dp_trades (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  stock_id uuid not null references public.dp_stocks (id) on delete restrict,
  side text not null check (side in ('BUY', 'SELL')),
  trade_date date not null,
  qty numeric(20, 8) not null check (qty > 0),
  price numeric(20, 6) not null check (price >= 0),
  fee numeric(20, 6) not null default 0 check (fee >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  fx_rate numeric(20, 6) not null check (fx_rate > 0),                         -- baht for 1 unit of the currency on the trade date, kept for ever
  total numeric(20, 6) not null,                                               -- BUY: qty × price + fee (paid); SELL: qty × price − fee (received)
  total_thb numeric(20, 4) not null,                                           -- total × fx_rate
  reason text check (reason is null or length(reason) <= 1000),                -- why (for the owner, and for an assistant later)
  note text check (note is null or length(note) <= 500),
  client_key uuid not null,                                                    -- one tap = one trade: the same key again returns the first one
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text check (void_reason is null or length(void_reason) <= 500),
  unique (owner_id, client_key),
  constraint dp_trades_total_ok check (total >= 0 and total_thb >= 0)
);
create index dp_trades_stock_idx on public.dp_trades (stock_id, trade_date);
create index dp_trades_owner_idx on public.dp_trades (owner_id, trade_date desc);

create table public.dp_dividends (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  stock_id uuid not null references public.dp_stocks (id) on delete restrict,
  announce_date date, ex_date date, record_date date,
  pay_date date not null,
  shares numeric(20, 8) not null check (shares > 0),
  per_share numeric(20, 8) not null check (per_share > 0),
  gross numeric(20, 6) not null check (gross >= 0),                            -- shares × per_share
  withholding_tax numeric(20, 6) not null default 0 check (withholding_tax >= 0),
  other_fees numeric(20, 6) not null default 0 check (other_fees >= 0),
  net numeric(20, 6) not null check (net >= 0),                                -- gross − tax − fees
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  fx_rate numeric(20, 6) not null check (fx_rate > 0),                         -- baht for 1 unit on the payment date
  net_thb numeric(20, 4) not null check (net_thb >= 0),
  note text check (note is null or length(note) <= 500),
  client_key uuid not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text check (void_reason is null or length(void_reason) <= 500),
  unique (owner_id, client_key)
);
create unique index dp_dividends_once on public.dp_dividends (stock_id, pay_date, per_share) where voided_at is null;
create index dp_dividends_owner_idx on public.dp_dividends (owner_id, pay_date desc);

create table public.dp_refreshes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  provider text not null check (provider ~ '^[a-z0-9_]{2,20}$'),
  status text not null check (status in ('success', 'partial', 'failed')),
  asked integer not null check (asked >= 0),
  updated integer not null check (updated >= 0),
  missing jsonb not null default '[]'::jsonb,                                  -- symbols that got no price
  message text check (message is null or length(message) <= 500),
  created_at timestamptz not null default clock_timestamp()        -- the real moment, so two refreshes keep their order
);
create index dp_refreshes_owner_idx on public.dp_refreshes (owner_id, created_at desc);

create table public.dp_prices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  stock_id uuid not null references public.dp_stocks (id) on delete restrict,
  refresh_id uuid not null references public.dp_refreshes (id) on delete restrict,
  price numeric(20, 6) not null check (price > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  market_at timestamptz,                                                       -- the time of the price at the market, when known
  provider text not null check (provider ~ '^[a-z0-9_]{2,20}$'),
  fetched_at timestamptz not null default clock_timestamp()
);
create index dp_prices_stock_idx on public.dp_prices (stock_id, fetched_at desc);

create table public.dp_fx_rates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  refresh_id uuid not null references public.dp_refreshes (id) on delete restrict,
  currency text not null check (currency ~ '^[A-Z]{3}$' and currency <> 'THB'),
  rate_thb numeric(20, 6) not null check (rate_thb > 0),
  rate_at timestamptz,
  provider text not null check (provider ~ '^[a-z0-9_]{2,20}$'),
  fetched_at timestamptz not null default clock_timestamp()
);
create index dp_fx_owner_idx on public.dp_fx_rates (owner_id, currency, fetched_at desc);

create table public.dp_snapshots (
  owner_id uuid not null references public.profiles (id) on delete restrict,
  snapshot_date date not null,
  invested numeric(20, 4) not null,           -- cost of the shares held now
  market_value numeric(20, 4) not null,       -- shares held × price × rate (priced stocks only)
  unrealized numeric(20, 4) not null,
  realized numeric(20, 4) not null,
  dividends numeric(20, 4) not null,
  total_return numeric(20, 4) not null,       -- realized + unrealized + dividends
  cost_basis_all numeric(20, 4) not null,     -- cost of every share ever bought (each share once): the base of the return %
  return_pct numeric(12, 6),
  unpriced integer not null default 0,        -- stocks held without a price (their value is not in market_value)
  currency text not null default 'THB' check (currency = 'THB'),
  saved_at timestamptz not null default now(),
  primary key (owner_id, snapshot_date)
);

alter table public.dp_stocks enable row level security;
alter table public.dp_trades enable row level security;
alter table public.dp_dividends enable row level security;
alter table public.dp_refreshes enable row level security;
alter table public.dp_prices enable row level security;
alter table public.dp_fx_rates enable row level security;
alter table public.dp_snapshots enable row level security;
revoke all on public.dp_stocks, public.dp_trades, public.dp_dividends, public.dp_refreshes, public.dp_prices, public.dp_fx_rates, public.dp_snapshots
  from public, anon, authenticated;

-- ======================================================================================================================================= helpers
-- the caller, when they may use DIME PORT (an active SUPER_ADMIN); everything else is refused
create or replace function public.dp_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid := auth.uid();
begin
  if v is null or not exists (select 1 from public.profiles p where p.id = v and p.status = 'active' and p.role = 'SUPER_ADMIN') then
    raise exception 'DP_NOT_ALLOWED: DIME PORT is for a Super Admin only' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public.dp_today() returns date language sql stable set search_path = public as $$ select (now() at time zone 'Asia/Bangkok')::date $$;

-- a number from JSON / a text argument: null when empty, refused when not a number
create or replace function public.dp_num(p text, p_field text) returns numeric
language plpgsql immutable set search_path = public as $$
declare v numeric;
begin
  if p is null or btrim(p) = '' then return null; end if;
  begin v := btrim(p)::numeric; exception when others then raise exception 'DP_BAD_NUMBER: % is not a number', p_field using errcode = '22023'; end;
  if v = 'NaN'::numeric then raise exception 'DP_BAD_NUMBER: % is not a number', p_field using errcode = '22023'; end if;
  return v;
end $$;

-- the first day on which the shares of a stock would go below zero (buys of a day count before its sells), or null when never
create or replace function public.dp_first_short(p_stock uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(x) from (
    select trade_date, held from (
      select trade_date, sum(case when side = 'BUY' then qty else -qty end) over (order by trade_date, (side = 'SELL'), created_at, id) as held
        from public.dp_trades where stock_id = p_stock and voided_at is null) r
     where held < 0 order by trade_date limit 1) x
$$;

-- ======================================================================================================================================= JSON shapes
create or replace function public.dp_stock_json(s public.dp_stocks) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', s.id, 'symbol', s.symbol, 'name', s.name, 'exchange', s.exchange, 'currency', s.currency, 'created_at', s.created_at)
$$;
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
create or replace function public.dp_refresh_json(r public.dp_refreshes) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', r.id, 'provider', r.provider, 'status', r.status, 'asked', r.asked, 'updated', r.updated, 'missing', r.missing,
    'message', r.message, 'created_at', r.created_at)
$$;

-- ======================================================================================================================================= read everything
-- One call for the whole portfolio of the caller (a personal portfolio is small): the screens compute from it (src/dimeport/calc.ts).
create or replace function public.dp_load() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.dp_owner();
begin
  return jsonb_build_object(
    'stocks', coalesce((select jsonb_agg(public.dp_stock_json(s) order by s.symbol) from public.dp_stocks s where s.owner_id = me), '[]'::jsonb),
    'trades', coalesce((select jsonb_agg(public.dp_trade_json(t) order by t.trade_date, (t.side = 'SELL'), t.created_at, t.id) from public.dp_trades t where t.owner_id = me), '[]'::jsonb),
    'dividends', coalesce((select jsonb_agg(public.dp_dividend_json(d) order by d.pay_date, d.created_at) from public.dp_dividends d where d.owner_id = me), '[]'::jsonb),
    'prices', coalesce((select jsonb_agg(jsonb_build_object('stock_id', p.stock_id, 'price', p.price, 'currency', p.currency, 'market_at', p.market_at,
                                                             'provider', p.provider, 'fetched_at', p.fetched_at))
                          from (select distinct on (stock_id) * from public.dp_prices where owner_id = me order by stock_id, fetched_at desc, id) p), '[]'::jsonb),
    'fx', coalesce((select jsonb_agg(jsonb_build_object('currency', f.currency, 'rate_thb', f.rate_thb, 'rate_at', f.rate_at, 'provider', f.provider, 'fetched_at', f.fetched_at))
                      from (select distinct on (currency) * from public.dp_fx_rates where owner_id = me order by currency, fetched_at desc, id) f), '[]'::jsonb),
    'refreshes', coalesce((select jsonb_agg(public.dp_refresh_json(r) order by r.created_at desc)
                             from (select * from public.dp_refreshes where owner_id = me order by created_at desc limit 20) r), '[]'::jsonb),
    'snapshots', coalesce((select jsonb_agg(jsonb_build_object('date', n.snapshot_date, 'invested', n.invested, 'market_value', n.market_value, 'unrealized', n.unrealized,
                                                                'realized', n.realized, 'dividends', n.dividends, 'total_return', n.total_return, 'cost_basis_all', n.cost_basis_all,
                                                                'return_pct', n.return_pct, 'unpriced', n.unpriced, 'saved_at', n.saved_at) order by n.snapshot_date)
                             from public.dp_snapshots n where n.owner_id = me), '[]'::jsonb));
end $$;

-- ======================================================================================================================================= stocks
-- p_id null: a new stock. Otherwise: change its name / exchange; the symbol and currency only while nothing is recorded on it.
create or replace function public.dp_stock_save(p_id uuid, p_symbol text, p_name text, p_exchange text, p_currency text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); s public.dp_stocks;
        v_sym text := upper(btrim(coalesce(p_symbol, ''))); v_name text := btrim(coalesce(p_name, ''));
        v_ex text := upper(btrim(coalesce(p_exchange, ''))); v_cur text := upper(btrim(coalesce(p_currency, '')));
begin
  if v_sym !~ '^[A-Z0-9][A-Z0-9.\-]{0,14}$' then raise exception 'DP_BAD_SYMBOL: the symbol is letters and numbers, up to 15 (e.g. NVDA)' using errcode = '22023'; end if;
  if length(v_name) not between 1 and 120 then raise exception 'DP_BAD_NAME: enter the company name' using errcode = '22023'; end if;
  if v_ex !~ '^[A-Z0-9]{2,12}$' then raise exception 'DP_BAD_EXCHANGE: choose the market (e.g. NASDAQ)' using errcode = '22023'; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception 'DP_BAD_CURRENCY: the currency is a 3-letter code (e.g. USD)' using errcode = '22023'; end if;
  if p_id is null then
    if exists (select 1 from public.dp_stocks where owner_id = me and exchange = v_ex and symbol = v_sym) then
      raise exception 'DP_STOCK_EXISTS: % on % is already in the portfolio', v_sym, v_ex using errcode = '23505';
    end if;
    insert into public.dp_stocks (owner_id, symbol, name, exchange, currency) values (me, v_sym, v_name, v_ex, v_cur) returning * into s;
  else
    select * into s from public.dp_stocks where id = p_id and owner_id = me for update;
    if not found then raise exception 'DP_STOCK_NOT_FOUND: this stock is not in your portfolio' using errcode = '22023'; end if;
    if (s.symbol <> v_sym or s.currency <> v_cur)
       and (exists (select 1 from public.dp_trades where stock_id = s.id) or exists (select 1 from public.dp_dividends where stock_id = s.id)) then
      raise exception 'DP_STOCK_IN_USE: the symbol and currency cannot change once something is recorded on the stock' using errcode = '22023';
    end if;
    if exists (select 1 from public.dp_stocks where owner_id = me and exchange = v_ex and symbol = v_sym and id <> s.id) then
      raise exception 'DP_STOCK_EXISTS: % on % is already in the portfolio', v_sym, v_ex using errcode = '23505';
    end if;
    update public.dp_stocks set symbol = v_sym, name = v_name, exchange = v_ex, currency = v_cur, updated_at = now() where id = s.id returning * into s;
  end if;
  return public.dp_stock_json(s);
end $$;

-- ======================================================================================================================================= trades
-- A buy or a sell in the stock's currency. p_fx: baht for 1 unit on the trade date (1 for a THB stock, whatever is sent). A sell may never take the
-- shares below zero on any day (the shares bought by then, minus the sells by then); the same p_key again returns the trade already recorded.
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

-- Void a trade (a mistake): it stays in the history, marked, with the reason. Voiding a buy that later sells needed is refused.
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

-- ======================================================================================================================================= dividends
-- A dividend received: gross = shares × per share, net = gross − tax − fees, net_thb = net × rate. Only what has been paid (date not after today).
create or replace function public.dp_dividend_add(p_stock uuid, p_pay_date date, p_shares text, p_per_share text, p_tax text, p_fees text, p_currency text, p_fx text,
                                                  p_announce date default null, p_ex date default null, p_record date default null, p_note text default null,
                                                  p_key uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); s public.dp_stocks; d public.dp_dividends;
        v_sh numeric := public.dp_num(p_shares, 'the shares'); v_ps numeric := public.dp_num(p_per_share, 'the dividend per share');
        v_tax numeric := coalesce(public.dp_num(p_tax, 'the withholding tax'), 0); v_fees numeric := coalesce(public.dp_num(p_fees, 'the other fees'), 0);
        v_fx numeric := public.dp_num(p_fx, 'the exchange rate'); v_cur text := upper(btrim(coalesce(p_currency, ''))); v_gross numeric; v_net numeric;
begin
  if p_key is null then raise exception 'DP_NO_KEY: the request has no key' using errcode = '22023'; end if;
  select * into d from public.dp_dividends where owner_id = me and client_key = p_key;
  if found then return public.dp_dividend_json(d); end if;
  select * into s from public.dp_stocks where id = p_stock and owner_id = me for update;
  if not found then raise exception 'DP_STOCK_NOT_FOUND: this stock is not in your portfolio' using errcode = '22023'; end if;
  if p_pay_date is null then raise exception 'DP_BAD_DATE: enter the payment date' using errcode = '22023'; end if;
  if p_pay_date > public.dp_today() then raise exception 'DP_NOT_PAID_YET: record a dividend once it is paid (the payment date cannot be after today)' using errcode = '22023'; end if;
  if (p_ex is not null and p_ex > p_pay_date) or (p_record is not null and p_record > p_pay_date) or (p_announce is not null and p_announce > p_pay_date) then
    raise exception 'DP_BAD_DATE: the announcement, ex-dividend and record dates come before the payment date' using errcode = '22023';
  end if;
  if v_sh is null or v_sh <= 0 or v_sh <> round(v_sh, 8) or v_sh > 1e10 then raise exception 'DP_BAD_QTY: the eligible shares must be more than 0' using errcode = '22023'; end if;
  if v_ps is null or v_ps <= 0 or v_ps <> round(v_ps, 8) or v_ps > 1e9 then raise exception 'DP_BAD_PRICE: enter the dividend per share' using errcode = '22023'; end if;
  if v_tax < 0 or v_fees < 0 or v_tax <> round(v_tax, 6) or v_fees <> round(v_fees, 6) then raise exception 'DP_BAD_FEE: the tax and fees cannot be negative' using errcode = '22023'; end if;
  if v_cur = '' then v_cur := s.currency; end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception 'DP_BAD_CURRENCY: the currency is a 3-letter code (e.g. USD)' using errcode = '22023'; end if;
  if v_cur = 'THB' then v_fx := 1; end if;
  if v_fx is null or v_fx <= 0 or v_fx <> round(v_fx, 6) or v_fx > 1e6 then raise exception 'DP_BAD_FX: enter the exchange rate to THB' using errcode = '22023'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'DP_TEXT_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  v_gross := round(v_sh * v_ps, 6);
  v_net := v_gross - v_tax - v_fees;
  if v_net < 0 then raise exception 'DP_FEE_TOO_HIGH: the tax and fees are more than the dividend' using errcode = '22023'; end if;
  if exists (select 1 from public.dp_dividends where stock_id = s.id and pay_date = p_pay_date and per_share = v_ps and voided_at is null) then
    raise exception 'DP_DUPLICATE_DIVIDEND: a dividend of % per share paid on % is already recorded for %', v_ps, p_pay_date, s.symbol using errcode = '23505';
  end if;
  insert into public.dp_dividends (owner_id, stock_id, announce_date, ex_date, record_date, pay_date, shares, per_share, gross, withholding_tax, other_fees, net,
                                   currency, fx_rate, net_thb, note, client_key)
    values (me, s.id, p_announce, p_ex, p_record, p_pay_date, v_sh, v_ps, v_gross, v_tax, v_fees, v_net, v_cur, v_fx, round(v_net * v_fx, 4),
            nullif(btrim(p_note), ''), p_key)
    returning * into d;
  return public.dp_dividend_json(d);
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

-- ======================================================================================================================================= prices
-- One REFRESH PRICE. p_asked: the stock ids the refresh was for (the stocks held). p_prices: [{stock_id, price, market_at?}] for those that got a price
-- (one per stock). p_fx: [{currency, rate_thb, rate_at?}]. The refresh is always logged; prices are added, never replaced, so a failed refresh
-- leaves the last good price in place. Status: success = every asked stock got a price, partial = some, failed = none.
create or replace function public.dp_prices_save(p_provider text, p_asked jsonb, p_prices jsonb, p_fx jsonb default '[]'::jsonb, p_message text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); r public.dp_refreshes; x jsonb; s public.dp_stocks; v_price numeric; v_rate numeric; v_at timestamptz;
        asked uuid[]; got uuid[] := '{}'; v_missing jsonb; v_status text;
begin
  if p_provider is null or p_provider !~ '^[a-z0-9_]{2,20}$' then raise exception 'DP_BAD_PROVIDER: unknown price source' using errcode = '22023'; end if;
  if p_asked is null or jsonb_typeof(p_asked) <> 'array' or jsonb_array_length(p_asked) > 200 then raise exception 'DP_BAD_REFRESH: the stocks to refresh are missing' using errcode = '22023'; end if;
  if p_prices is null or jsonb_typeof(p_prices) <> 'array' or jsonb_array_length(p_prices) > 200 then raise exception 'DP_BAD_REFRESH: the prices are missing' using errcode = '22023'; end if;
  if p_fx is null or jsonb_typeof(p_fx) <> 'array' or jsonb_array_length(p_fx) > 50 then raise exception 'DP_BAD_REFRESH: the exchange rates are not a list' using errcode = '22023'; end if;
  begin select array_agg(distinct (v #>> '{}')::uuid) into asked from jsonb_array_elements(p_asked) v;
  exception when others then raise exception 'DP_BAD_REFRESH: a stock to refresh is not valid' using errcode = '22023'; end;
  asked := coalesce(asked, '{}');
  if exists (select 1 from unnest(asked) a where not exists (select 1 from public.dp_stocks where id = a and owner_id = me)) then
    raise exception 'DP_STOCK_NOT_FOUND: a stock to refresh is not in your portfolio' using errcode = '22023';
  end if;
  insert into public.dp_refreshes (owner_id, provider, status, asked, updated, message) values (me, p_provider, 'failed', cardinality(asked), 0, left(nullif(btrim(p_message), ''), 500))
    returning * into r;
  for x in select value from jsonb_array_elements(p_prices) loop
    begin select * into s from public.dp_stocks where id = (x ->> 'stock_id')::uuid and owner_id = me;
    exception when others then raise exception 'DP_BAD_REFRESH: a price has no valid stock' using errcode = '22023'; end;
    if not found or not (s.id = any (asked)) then raise exception 'DP_BAD_REFRESH: a price is for a stock that was not asked for' using errcode = '22023'; end if;
    if s.id = any (got) then raise exception 'DP_BAD_REFRESH: two prices for % in one refresh', s.symbol using errcode = '22023'; end if;
    v_price := public.dp_num(x ->> 'price', 'the price of ' || s.symbol);
    if v_price is null or v_price <= 0 or v_price > 1e12 then raise exception 'DP_BAD_PRICE: the price of % must be more than 0', s.symbol using errcode = '22023'; end if;
    begin v_at := nullif(x ->> 'market_at', '')::timestamptz; exception when others then raise exception 'DP_BAD_DATE: the time of the price of % is not valid', s.symbol using errcode = '22023'; end;
    if v_at > now() + interval '1 hour' then raise exception 'DP_FUTURE_DATE: the time of the price of % is in the future', s.symbol using errcode = '22023'; end if;
    insert into public.dp_prices (owner_id, stock_id, refresh_id, price, currency, market_at, provider) values (me, s.id, r.id, round(v_price, 6), s.currency, v_at, p_provider);
    got := got || s.id;
  end loop;
  for x in select value from jsonb_array_elements(p_fx) loop
    if coalesce(x ->> 'currency', '') !~ '^[A-Z]{3}$' or x ->> 'currency' = 'THB' then raise exception 'DP_BAD_CURRENCY: an exchange rate has no valid currency' using errcode = '22023'; end if;
    v_rate := public.dp_num(x ->> 'rate_thb', 'the THB rate of ' || (x ->> 'currency'));
    if v_rate is null or v_rate <= 0 or v_rate > 1e6 then raise exception 'DP_BAD_FX: the THB rate of % must be more than 0', x ->> 'currency' using errcode = '22023'; end if;
    if exists (select 1 from public.dp_fx_rates where refresh_id = r.id and currency = x ->> 'currency') then raise exception 'DP_BAD_REFRESH: two rates for % in one refresh', x ->> 'currency' using errcode = '22023'; end if;
    begin v_at := nullif(x ->> 'rate_at', '')::timestamptz; exception when others then raise exception 'DP_BAD_DATE: the time of the % rate is not valid', x ->> 'currency' using errcode = '22023'; end;
    insert into public.dp_fx_rates (owner_id, refresh_id, currency, rate_thb, rate_at, provider) values (me, r.id, x ->> 'currency', round(v_rate, 6), v_at, p_provider);
  end loop;
  v_missing := coalesce((select jsonb_agg(s2.symbol order by s2.symbol) from public.dp_stocks s2 where s2.id = any (asked) and not (s2.id = any (got))), '[]'::jsonb);
  v_status := case when cardinality(got) = 0 then 'failed' when jsonb_array_length(v_missing) > 0 then 'partial' else 'success' end;
  update public.dp_refreshes set status = v_status, updated = cardinality(got), missing = v_missing where id = r.id returning * into r;
  return public.dp_refresh_json(r);
end $$;

-- ======================================================================================================================================= snapshots
-- The totals of today (Bangkok date), computed by the app from the same records right after a refresh; the last save of the day wins.
create or replace function public.dp_snapshot_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.dp_owner(); d date := public.dp_today(); k text; v numeric; vals jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'DP_BAD_SNAPSHOT: the totals are missing' using errcode = '22023'; end if;
  foreach k in array array['invested', 'market_value', 'unrealized', 'realized', 'dividends', 'total_return', 'cost_basis_all'] loop
    v := public.dp_num(p ->> k, k);
    if v is null or abs(v) > 1e14 then raise exception 'DP_BAD_SNAPSHOT: % is missing', k using errcode = '22023'; end if;
    vals := vals || jsonb_build_object(k, round(v, 4));
  end loop;
  v := public.dp_num(p ->> 'return_pct', 'return_pct');
  if v is not null and abs(v) > 1e5 then raise exception 'DP_BAD_SNAPSHOT: return_pct is out of range' using errcode = '22023'; end if;
  insert into public.dp_snapshots (owner_id, snapshot_date, invested, market_value, unrealized, realized, dividends, total_return, cost_basis_all, return_pct, unpriced, saved_at)
    values (me, d, (vals ->> 'invested')::numeric, (vals ->> 'market_value')::numeric, (vals ->> 'unrealized')::numeric, (vals ->> 'realized')::numeric,
            (vals ->> 'dividends')::numeric, (vals ->> 'total_return')::numeric, (vals ->> 'cost_basis_all')::numeric, round(v, 6),
            greatest(0, least(coalesce(public.dp_num(p ->> 'unpriced', 'unpriced'), 0), 10000))::integer, now())
    on conflict (owner_id, snapshot_date) do update set invested = excluded.invested, market_value = excluded.market_value, unrealized = excluded.unrealized,
      realized = excluded.realized, dividends = excluded.dividends, total_return = excluded.total_return, cost_basis_all = excluded.cost_basis_all,
      return_pct = excluded.return_pct, unpriced = excluded.unpriced, saved_at = now();
  return jsonb_build_object('date', d);
end $$;

-- ======================================================================================================================================= access
revoke all on function public.dp_owner(), public.dp_today(), public.dp_num(text, text), public.dp_first_short(uuid),
  public.dp_stock_json(public.dp_stocks), public.dp_trade_json(public.dp_trades), public.dp_dividend_json(public.dp_dividends), public.dp_refresh_json(public.dp_refreshes),
  public.dp_load(), public.dp_stock_save(uuid, text, text, text, text),
  public.dp_trade_add(uuid, text, date, text, text, text, text, text, text, uuid), public.dp_trade_void(uuid, text),
  public.dp_dividend_add(uuid, date, text, text, text, text, text, text, date, date, date, text, uuid), public.dp_dividend_void(uuid, text),
  public.dp_prices_save(text, jsonb, jsonb, jsonb, text), public.dp_snapshot_save(jsonb)
  from public, anon, authenticated;
grant execute on function public.dp_load(), public.dp_stock_save(uuid, text, text, text, text),
  public.dp_trade_add(uuid, text, date, text, text, text, text, text, text, uuid), public.dp_trade_void(uuid, text),
  public.dp_dividend_add(uuid, date, text, text, text, text, text, text, date, date, date, text, uuid), public.dp_dividend_void(uuid, text),
  public.dp_prices_save(text, jsonb, jsonb, jsonb, text), public.dp_snapshot_save(jsonb)
  to authenticated;
