// Where DIME PORT prices come from. Every source saves through the same dp_prices_save (one refresh = the stocks asked, the prices found, the rates),
// so a source can be replaced without touching the records or the screens.
//   phase 1 (now): 'manual'  — the owner types the latest prices and the THB rate in the REFRESH PRICE form.
//   phase 2:       'finnhub' — an Edge Function asks Finnhub for the quotes of the stocks held (one request per symbol, only when the button is pressed)
//                  and a daily THB rate; it returns { prices, fx, missing } for dp_prices_save. Not built yet.
export interface PriceProvider { id: string; label: string; automatic: boolean; note: string }

export const MANUAL_PROVIDER: PriceProvider = {
  id: 'manual', label: 'Typed by you', automatic: false,
  note: 'You type the latest price of each stock and the THB rate when you press REFRESH PRICE. No market-data service is used.',
};
export const PLANNED_PROVIDERS: PriceProvider[] = [
  { id: 'finnhub', label: 'Finnhub (US stocks)', automatic: true, note: 'Next phase: real-time US quotes fetched only when you press REFRESH PRICE (free plan, about 60 requests a minute).' },
];
export const providerLabel = (id: string) => (id === MANUAL_PROVIDER.id ? MANUAL_PROVIDER.label : PLANNED_PROVIDERS.find((p) => p.id === id)?.label ?? id);
