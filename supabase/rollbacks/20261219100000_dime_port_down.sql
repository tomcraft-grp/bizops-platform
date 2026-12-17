-- Rollback of 20261219100000_dime_port.sql. DELETES every DIME PORT record (stocks, trades, dividends, prices, rates, refreshes, snapshots):
-- export them first (DIME PORT → Settings → Export) if they matter. Nothing else in the database uses these tables.
-- Then delete version 20261219100000 from supabase_migrations.schema_migrations.
drop function if exists public.dp_snapshot_save(jsonb);
drop function if exists public.dp_prices_save(text, jsonb, jsonb, jsonb, text);
drop function if exists public.dp_dividend_void(uuid, text);
drop function if exists public.dp_dividend_add(uuid, date, text, text, text, text, text, text, date, date, date, text, uuid);
drop function if exists public.dp_trade_void(uuid, text);
drop function if exists public.dp_trade_add(uuid, text, date, text, text, text, text, text, text, uuid);
drop function if exists public.dp_stock_save(uuid, text, text, text, text);
drop function if exists public.dp_load();
drop function if exists public.dp_refresh_json(public.dp_refreshes);
drop function if exists public.dp_dividend_json(public.dp_dividends);
drop function if exists public.dp_trade_json(public.dp_trades);
drop function if exists public.dp_stock_json(public.dp_stocks);
drop function if exists public.dp_first_short(uuid);
drop function if exists public.dp_num(text, text);
drop function if exists public.dp_today();
drop function if exists public.dp_owner();
drop table if exists public.dp_snapshots;
drop table if exists public.dp_fx_rates;
drop table if exists public.dp_prices;
drop table if exists public.dp_refreshes;
drop table if exists public.dp_dividends;
drop table if exists public.dp_trades;
drop table if exists public.dp_stocks;
