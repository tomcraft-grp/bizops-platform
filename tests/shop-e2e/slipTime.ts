// The transfer date and time is required with every customer slip (owner 2026-12-04). Specs that attach a slip fill it like a customer would: the minute they paid.
import type { Page } from '@playwright/test';

/** A datetime-local value (Bangkok wall clock) `minutesAgo` before `now`. */
export const slipWhenValue = (minutesAgo = 2, now = Date.now()) => new Date(now - minutesAgo * 60_000 + 7 * 3600e3).toISOString().slice(0, 16);

/** Fills the slip's transfer date and time when the screen shows the field and it is still empty (a slip the reader read surely is filled already). */
export async function fillSlipTime(page: Page, minutesAgo = 2): Promise<void> {
  const f = page.getByTestId('slip-when').last();
  if (await f.count() === 0) return;
  if (await f.inputValue()) return;
  await f.fill(slipWhenValue(minutesAgo, await page.evaluate(() => Date.now())));   // the page's clock: some specs fix it to a past day
}
