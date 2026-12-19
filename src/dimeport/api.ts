// DIME PORT: the personal stock portfolio of the signed-in Super Admin. Contract: supabase/migrations/20261219100000_dime_port.sql and
// 20261219150000_dime_port_ledger.sql (tested by supabase/tests/dime_port.sql and dime_port_ledger.sql). Errors arrive as ShopError codes (DP_*). Everything is read in one call (dp_load); the screens compute with calc.ts.
import { rpc, WRITE_TIMEOUT_MS } from '../shop/api';

export type Side = 'BUY' | 'SELL';
export interface DpStock { id: string; symbol: string; name: string; exchange: string; currency: string; created_at: string }
export interface DpTrade {
  id: string; stock_id: string; side: Side; trade_date: string; qty: number; price: number; fee: number; currency: string; fx_rate: number;
  total: number; total_thb: number; reason: string | null; note: string | null; created_at: string; voided_at: string | null; void_reason: string | null;
  amount: number;                      // the value of the shares (qty × price, or the money typed)
  vat_rate: number; vat_mode: 'excl' | 'incl'; vat_amount: number;   // VAT on the fee only
  updated_at: string | null;           // last edited
}
export interface DpDividend {
  id: string; stock_id: string; announce_date: string | null; ex_date: string | null; record_date: string | null; pay_date: string;
  shares: number; per_share: number; gross: number; withholding_tax: number; other_fees: number; net: number; currency: string; fx_rate: number; net_thb: number;
  note: string | null; created_at: string; voided_at: string | null; void_reason: string | null; updated_at: string | null;
}
export interface DpPrice { stock_id: string; price: number; currency: string; market_at: string | null; provider: string; fetched_at: string }
export interface DpFx { currency: string; rate_thb: number; rate_at: string | null; provider: string; fetched_at: string }
export type RefreshStatus = 'success' | 'partial' | 'failed';
export interface DpRefresh { id: string; provider: string; status: RefreshStatus; asked: number; updated: number; missing: string[]; message: string | null; created_at: string }
export interface DpSnapshot {
  date: string; invested: number; market_value: number; unrealized: number; realized: number; dividends: number; total_return: number;
  cost_basis_all: number; return_pct: number | null; unpriced: number; saved_at: string;
}
export interface DpData { stocks: DpStock[]; trades: DpTrade[]; dividends: DpDividend[]; prices: DpPrice[]; fx: DpFx[]; refreshes: DpRefresh[]; snapshots: DpSnapshot[] }

export interface LedgerSaved { row: string; kind: 'BUY' | 'SELL' | 'DIVIDEND'; op: 'add' | 'edit'; id: string }
export interface NewDividend {
  stockId: string; payDate: string; shares: string; perShare: string; tax: string; fees: string; currency: string; fx: string;
  announce?: string | null; ex?: string | null; record?: string | null; note?: string; key: string;
}
export interface PriceIn { stock_id: string; price: number; market_at?: string | null }
export interface FxIn { currency: string; rate_thb: number; rate_at?: string | null }
export type SnapshotIn = Omit<DpSnapshot, 'date' | 'saved_at'>;

const blank = (s?: string | null) => (s && s.trim() ? s.trim() : null);

export const dimeport = {
  load: () => rpc<DpData>('dp_load'),
  saveStock: (id: string | null, symbol: string, name: string, exchange: string, currency: string) =>
    rpc<DpStock>('dp_stock_save', { p_id: id, p_symbol: symbol, p_name: name, p_exchange: exchange, p_currency: currency }, WRITE_TIMEOUT_MS),
  /** Every row of the ledger table in one transaction: all saved or none (ledgerRows.ts toPayload builds the rows). */
  saveLedger: (rows: Record<string, unknown>[]) => rpc<{ saved: LedgerSaved[] }>('dp_ledger_save', { p_rows: rows }, WRITE_TIMEOUT_MS),
  voidTrade: (id: string, reason: string) => rpc<DpTrade>('dp_trade_void', { p_id: id, p_reason: reason }, WRITE_TIMEOUT_MS),
  addDividend: (d: NewDividend) => rpc<DpDividend>('dp_dividend_add', {
    p_stock: d.stockId, p_pay_date: d.payDate, p_shares: d.shares, p_per_share: d.perShare, p_tax: d.tax || '0', p_fees: d.fees || '0',
    p_currency: d.currency, p_fx: d.fx, p_announce: d.announce || null, p_ex: d.ex || null, p_record: d.record || null, p_note: blank(d.note), p_key: d.key,
  }, WRITE_TIMEOUT_MS),
  voidDividend: (id: string, reason: string) => rpc<DpDividend>('dp_dividend_void', { p_id: id, p_reason: reason }, WRITE_TIMEOUT_MS),
  savePrices: (provider: string, asked: string[], prices: PriceIn[], fx: FxIn[], message?: string) =>
    rpc<DpRefresh>('dp_prices_save', { p_provider: provider, p_asked: asked, p_prices: prices, p_fx: fx, p_message: blank(message) }, WRITE_TIMEOUT_MS),
  saveSnapshot: (s: SnapshotIn) => rpc<{ date: string }>('dp_snapshot_save', { p: s }, WRITE_TIMEOUT_MS),
};

export const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));
