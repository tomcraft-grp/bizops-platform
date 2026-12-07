// Buttons every report uses: "Print / PDF" (the browser's print dialog; choose "Save as PDF" there; styles.css @media print leaves only the report)
// and "Excel (CSV)" of what the report shows. See lib/exportTable.ts for which reports may export from the screen.
import type { MouseEvent } from 'react';
import { Download, Printer } from 'lucide-react';
import { download, toCSV } from '../lib/util';
import { csvName, tablesToRows } from '../lib/exportTable';
import { Button, Tx } from './kit';

export function PrintButton() {
  return <Button size="sm" className="no-print" onClick={() => window.print()} data-testid="report-print"><Printer size={14} />{' '}<Tx>Print / PDF</Tx></Button>;
}

/** CSV of the tables of the report this button sits in: the nearest element marked data-report, else the card. Only for reports that show every row. */
export function ScreenCsvButton({ name }: { name: string }) {
  const save = (e: MouseEvent<HTMLButtonElement>) => {
    const root = e.currentTarget.closest('[data-report]') ?? e.currentTarget.closest('.card');
    if (root) download(csvName(name), toCSV(tablesToRows(root)));
  };
  return <Button size="sm" className="no-print" onClick={save} data-testid="report-csv"><Download size={14} />{' '}<Tx>CSV</Tx></Button>;
}

/** CSV built from the report's data (for paged tables, so the file has every row, not only the page on screen). */
export function DataCsvButton({ name, rows }: { name: string; rows: () => (string | number | null | undefined)[][] }) {
  return <Button size="sm" className="no-print" onClick={() => download(csvName(name), toCSV(rows()))} data-testid="report-csv"><Download size={14} />{' '}<Tx>CSV</Tx></Button>;
}
