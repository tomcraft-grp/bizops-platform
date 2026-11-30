# Local working data: no silent overwrite, no silent failed save (M13)

The back office keeps its working data (orders, stock, journals, settings) in the browser's IndexedDB, key `db`, written as one
object after every action (`src/domain/store.ts`). Found in the Production review, fixed 2026-12-01.

## What was wrong

1. **Overwrite at start.** `src/lib/idb.ts` turned a failed read into `undefined`. `boot()` took that for "this computer has no
   data yet", built a new empty database and saved it over the real one. Reproduced in Chromium: a read error ("UnknownError: Failed
   to read large IndexedDB value", which Chrome raises for large values) replaced the saved data.
2. **Failed save looked saved.** `kvSet` returned true once the request succeeded. It ignored request errors and an aborted
   transaction (a full disk ends the transaction). `persist()` ignored the result too, so the screen said "Saved" while nothing
   reached the disk.

## What happens now

| Situation | Behaviour |
|---|---|
| Read fails at start | Tried 3 times (0, 0.3 s, 1 s). If it still fails, the back office stops with "The data saved on this computer could not be opened. Nothing was changed" and a **Try again** button (reloads). Nothing is written. Background syncs (SKU registry, central receivables, auto pictures) do not run, because they remember how far they got. Customer screens keep working. |
| Saved data comes from a newer app version | Stops the same way ("saved by a newer version"). Try again loads the newest app. |
| Saved data comes from an older version | Replaced only after its backup `db.backup.v<n>` is confirmed saved. If the backup cannot be saved, the app stops instead. |
| No saved data (the read worked and found nothing) | A new database is created and saved, as before. |
| A save fails | A red bar stays at the top of every back-office page ("The last change was NOT saved on this computer"), with the technical reason and **Try again**. An error toast appears once. Closing or reloading the tab asks first. The next save that works clears the bar: every save writes the whole database, so it also holds the change that failed. |
| Restore backup cannot be saved | The restore says so (error toast) instead of "Backup restored". |

A save counts only when its IndexedDB transaction has **completed** (`kvSave`). `kvRead` tells "found", "not there" and
"failed" apart. `kvGet` / `kvSet` keep the memory fallback for small caches (SKU sync cursor). `LIVE_DB_VERSION` is unchanged.

## Not changed / still true

- Two tabs of the back office still overwrite each other (whole-database write; the existing other-tab warning stays).
- The data lives only in that browser: export a backup from Settings regularly.

## Tests

- `tests/unit/localDbSafety.test.ts` (7): retry then open, stop and write nothing, newer version, backup before replace, empty start,
  failed save shown until a good save, restore not saved.
- `tests/shop-e2e/local-db-safety.spec.ts` (2), in a real browser with failures injected into IndexedDB. Both failed on the old code:
  the data was overwritten, and the save failed while the screen said "Saved".
