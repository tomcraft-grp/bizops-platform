/** PostgREST / Postgres answer for a function this database does not have (yet): the app and the database are released one after the other. */
export const isMissingFunction = (e: { code?: string; message?: string } | null | undefined): boolean =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''));
