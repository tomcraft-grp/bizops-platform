// Turning a report that is already on the screen into a CSV file (opens in Excel; toCSV adds the UTF-8 mark so Thai reads right).
// Only for reports whose tables show EVERY row (statements such as profit & loss, balance sheet, cash flow): a paged table shows one page,
// so those export from their data instead. Nothing here computes a number: the file holds exactly what the report shows.

/** The text of one cell: its real text (not as CSS draws it; headers are shown in capitals), line breaks and repeated spaces folded into one. */
const cellText = (c: Element): string => (c.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Every row of every table inside `root`, in screen order. A card title above a table becomes its own row, and a blank row separates tables. */
export function tablesToRows(root: Element): string[][] {
  const out: string[][] = [];
  root.querySelectorAll('table').forEach((table, i) => {
    if (i > 0) out.push([]);
    const title = table.closest('.card')?.querySelector(':scope > .card-h h2');
    if (title && root.querySelectorAll('table').length > 1) out.push([cellText(title)]);
    table.querySelectorAll('tr').forEach((tr) => {
      const row: string[] = [];
      tr.querySelectorAll('th, td').forEach((c) => {
        row.push(cellText(c));
        const span = Number((c as HTMLTableCellElement).colSpan) || 1;
        for (let k = 1; k < span; k++) row.push('');
      });
      if (row.some((x) => x !== '')) out.push(row);
    });
  });
  return out;
}

/** A file name a computer accepts: the report name and the day, e.g. "profit-loss-2026-12-08.csv". */
export function csvName(base: string, day = new Date()): string {
  const d = new Date(day.getTime() + 7 * 3600e3).toISOString().slice(0, 10);   // Bangkok date
  return `${base.toLowerCase().replace(/[^a-z0-9ก-๙]+/g, '-').replace(/^-|-$/g, '') || 'report'}-${d}.csv`;
}
